"""Shared provider interfaces, request/response models, and safe helpers."""

from __future__ import annotations

import base64
import copy
import json
import re
from abc import ABC, abstractmethod
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any
from urllib.parse import urlsplit

from core.secrets_store import redact_secrets


TokenCallback = Callable[[str], None]
StopCallback = Callable[[], bool]


class LLMProviderError(RuntimeError):
    """Provider failure whose message automatically redacts secrets."""

    def __init__(
        self,
        message: str,
        *,
        provider: str = "",
        status_code: int | None = None,
        retryable: bool = False,
        secrets: Iterable[str] = (),
    ) -> None:
        safe_message = redact_secrets(message, extra_secrets=secrets)
        super().__init__(safe_message)
        self.provider = provider
        self.status_code = status_code
        self.retryable = retryable


@dataclass(frozen=True)
class ProviderInfo:
    """Static metadata describing one registered LLM provider."""

    id: str
    label: str
    is_local: bool
    requires_api_key: bool
    default_base_url: str
    default_models: tuple[str, ...] = ()
    supports_vision: bool = True
    supports_thinking: bool = False
    supports_structured_output: bool = True

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "label": self.label,
            "isLocal": self.is_local,
            "requiresApiKey": self.requires_api_key,
            "defaultBaseUrl": self.default_base_url,
            "defaultModels": list(self.default_models),
            "supportsVision": self.supports_vision,
            "supportsThinking": self.supports_thinking,
            "supportsStructuredOutput": self.supports_structured_output,
        }


@dataclass
class LLMRequest:
    """Normalized chat/vision/structured-output request across all providers."""

    messages: list[dict[str, Any]]
    model: str = ""
    system_prompt: str = ""
    temperature: float | None = None
    top_p: float | None = None
    max_tokens: int | None = None
    think: bool | str | None = None
    schema: dict[str, Any] | str | None = None
    schema_name: str = "structured_output"
    base_url: str = ""
    api_key: str = ""
    timeout: int = 300
    extra_options: dict[str, Any] = field(default_factory=dict)


@dataclass(frozen=True)
class LLMChunk:
    """One incremental token or reasoning delta produced by a streaming call."""

    text: str = ""
    thinking: str = ""
    done: bool = False
    done_reason: str | None = None
    eval_count: int | None = None


@dataclass
class LLMResponse:
    """Final aggregated response returned by :meth:`LLMProvider.stream_chat`."""

    content: str = ""
    thinking: str = ""
    stopped: bool = False
    done_reason: str | None = None
    eval_count: int | None = None
    provider: str = ""
    model: str = ""

    def to_chat_result(self) -> dict[str, Any]:
        """Return the dict shape expected by ``workers.chat_worker.ChatWorker``."""
        return {
            "content": self.content,
            "thinking": self.thinking,
            "stopped": self.stopped,
            "done_reason": self.done_reason,
            "eval_count": self.eval_count,
        }


class LLMProvider(ABC):
    """Abstract base interface for local and cloud LLM backends."""

    info: ProviderInfo

    @abstractmethod
    def list_models(
        self,
        *,
        base_url: str = "",
        api_key: str = "",
        timeout: int = 15,
    ) -> list[str]:
        """Return available model identifiers (or fallback defaults)."""

    @abstractmethod
    def stream_chat(
        self,
        request: LLMRequest,
        *,
        on_token: TokenCallback | None = None,
        on_thinking: TokenCallback | None = None,
        should_stop: StopCallback | None = None,
    ) -> LLMResponse:
        """Stream a chat completion and return the aggregated :class:`LLMResponse`."""

    def complete_chat(
        self,
        request: LLMRequest,
        *,
        should_stop: StopCallback | None = None,
    ) -> LLMResponse:
        """Convenience non-callback wrapper around :meth:`stream_chat`."""
        return self.stream_chat(request, should_stop=should_stop)

    def get_model_info(
        self,
        model: str,
        *,
        base_url: str = "",
        api_key: str = "",
    ) -> dict[str, Any]:
        """Return bounded capability metadata compatible with ChatView."""
        return {
            "architecture": self.info.id,
            "parameterSize": "",
            "quantization": "",
            "contextLength": None,
            "experts": None,
            "activeExperts": None,
            "moe": None,
            "capabilities": [
                cap
                for cap, enabled in (
                    ("completion", True),
                    ("vision", self.info.supports_vision),
                    ("thinking", self.info.supports_thinking),
                )
                if enabled
            ],
            "thinkingMode": "levels" if self.info.supports_thinking else "none",
            "vision": self.info.supports_vision,
        }


# ---------------------------------------------------------------------------
# Shared URL, media, message, and JSON-schema helpers
# ---------------------------------------------------------------------------

def validate_base_url(url: str | None, default: str, *, provider: str = "") -> str:
    """Validate an http(s) base URL and strip any trailing slash."""
    candidate = (url or "").strip() or default
    candidate = candidate.rstrip("/")
    if any(ch.isspace() or ord(ch) < 0x20 or ord(ch) == 0x7F for ch in candidate):
        raise LLMProviderError(
            "서버 주소에 공백이나 제어 문자를 포함할 수 없습니다.",
            provider=provider,
        )
    parsed = urlsplit(candidate)
    if parsed.scheme not in {"http", "https"} or not parsed.hostname or parsed.query or parsed.fragment:
        raise LLMProviderError(
            f"올바른 http(s) API 주소가 아닙니다: {candidate!r}",
            provider=provider,
        )
    if parsed.username or parsed.password:
        raise LLMProviderError(
            "API 주소에 인증 정보(user:pass@)를 포함할 수 없습니다.",
            provider=provider,
        )
    return candidate


_DATA_URL_RE = re.compile(r"^data:(image/[a-zA-Z0-9.+-]+);base64,(.+)$", re.DOTALL)


def detect_image_mime_and_b64(raw: str) -> tuple[str, str]:
    """Return ``(mime_type, raw_base64)`` from either a data URL or raw base64."""
    text = (raw or "").strip()
    match = _DATA_URL_RE.match(text)
    if match:
        mime = match.group(1).lower()
        if mime == "image/jpg":
            mime = "image/jpeg"
        return mime, match.group(2).strip()

    b64 = text
    mime = "image/jpeg"
    try:
        # Decode only the prefix bytes needed to identify magic headers.
        sample = b64[:32]
        pad = (-len(sample)) % 4
        header = base64.b64decode(sample + ("=" * pad))
        if header.startswith(b"\x89PNG"):
            mime = "image/png"
        elif header.startswith(b"RIFF") and b"WEBP" in header[:16]:
            mime = "image/webp"
        elif header.startswith(b"GIF8"):
            mime = "image/gif"
        elif header.startswith(b"\xff\xd8\xff"):
            mime = "image/jpeg"
    except Exception:
        mime = "image/jpeg"
    return mime, b64


def extract_system_and_messages(
    messages: Sequence[Mapping[str, Any]],
    system_prompt: str = "",
) -> tuple[str, list[dict[str, Any]]]:
    """Separate system instructions from conversational user/assistant turns."""
    system_parts: list[str] = []
    if system_prompt and system_prompt.strip():
        system_parts.append(system_prompt.strip())

    turns: list[dict[str, Any]] = []
    for raw in messages or ():
        if not isinstance(raw, Mapping):
            continue
        role = str(raw.get("role") or "").strip().lower()
        content = str(raw.get("content") or "")
        if role == "system":
            if content.strip():
                system_parts.append(content.strip())
            continue
        if role not in {"user", "assistant"}:
            continue
        item: dict[str, Any] = {"role": role, "content": content}
        images = raw.get("images")
        if isinstance(images, (list, tuple)):
            kept = [str(img) for img in images if isinstance(img, str) and img.strip()]
            if kept:
                item["images"] = kept
        turns.append(item)

    return "\n\n".join(system_parts), turns


def prepare_schema(schema: dict[str, Any] | str | None) -> dict[str, Any] | None:
    """Validate an inline Draft 2020-12 JSON schema using UR_IV's strict validator."""
    if schema is None:
        return None
    from core.structured_output import parse_schema

    return parse_schema(schema)


def _schema_nodes(node: Any):
    """Visit subschemas, never property-name dictionaries or literal enum/default values."""
    if not isinstance(node, dict):
        return
    yield node
    for key in ("properties", "patternProperties", "$defs", "definitions", "dependentSchemas"):
        for child in node.get(key, {}).values():
            yield from _schema_nodes(child)
    for key in ("items", "contains", "if", "then", "else", "not", "propertyNames",
                "additionalProperties", "unevaluatedProperties", "unevaluatedItems"):
        yield from _schema_nodes(node.get(key))
    for key in ("prefixItems", "anyOf", "oneOf", "allOf"):
        for child in node.get(key, []):
            yield from _schema_nodes(child)


def strict_openai_schema(schema: Mapping[str, Any]) -> dict[str, Any]:
    """OpenAI's strict grammar requires every declared object member to be required."""
    copied = copy.deepcopy(dict(schema))
    for node in _schema_nodes(copied):
        node.pop("$schema", None)
        if node.get("type") == "object" or "properties" in node:
            node.setdefault("additionalProperties", False)
            node["required"] = list(dict.fromkeys([*node.get("required", []), *node.get("properties", {})]))
    return copied


def anthropic_output_schema(schema: Mapping[str, Any]) -> dict[str, Any]:
    """Prepare Claude's JSON grammar; the original constraints still govern local validation."""
    copied = copy.deepcopy(dict(schema))
    for node in _schema_nodes(copied):
        for keyword in ("$schema", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum",
                        "multipleOf", "minLength", "maxLength", "maxItems"):
            node.pop(keyword, None)
        if node.get("minItems", 0) > 1:
            del node["minItems"]
        if node.get("type") == "object" or "properties" in node:
            node.setdefault("additionalProperties", False)
    return copied


_GEMINI_UNSUPPORTED_SCHEMA_KEYS = frozenset(
    {"$schema", "additionalProperties", "$defs", "definitions", "default", "title"}
)


def gemini_response_schema(schema: Mapping[str, Any]) -> dict[str, Any]:
    """Convert Draft 2020-12 JSON Schema to Gemini ``responseSchema`` subset."""
    copied = copy.deepcopy(dict(schema))

    for node in _schema_nodes(copied):
        for keyword in _GEMINI_UNSUPPORTED_SCHEMA_KEYS:
            node.pop(keyword, None)
    return copied


def thinking_budget_for(think: bool | str | None, *, default_budget: int = 2048) -> int | None:
    """Map UR_IV ``think`` flag/level to a bounded token budget."""
    if think is None or think is False:
        return None
    if think is True:
        return default_budget
    level = str(think).strip().lower()
    budgets = {
        "low": 1024,
        "medium": 2048,
        "high": 4096,
        "max": 8192,
    }
    if level in budgets:
        return budgets[level]
    raise ValueError(f"지원하지 않는 추론 설정입니다: {think!r}")


def format_http_error(
    provider: str,
    status_code: int,
    body_text: str,
    *,
    secrets: Iterable[str] = (),
) -> LLMProviderError:
    """Build a secret-redacted :class:`LLMProviderError` from an HTTP error response."""
    detail = ""
    try:
        parsed = json.loads(body_text)
        if isinstance(parsed, dict):
            err = parsed.get("error")
            if isinstance(err, dict):
                detail = str(err.get("message") or err.get("status") or err)
            elif isinstance(err, str):
                detail = err
            elif parsed.get("message"):
                detail = str(parsed["message"])
    except Exception:
        pass
    if not detail:
        detail = (body_text or "").strip() or "API 요청 실패"
    detail = redact_secrets(detail, extra_secrets=secrets)[:600]
    retryable = status_code in {408, 429, 500, 502, 503, 504}
    return LLMProviderError(
        f"{provider} HTTP {status_code}: {detail}",
        provider=provider,
        status_code=status_code,
        retryable=retryable,
        secrets=secrets,
    )


__all__ = [
    "LLMChunk",
    "LLMProvider",
    "LLMProviderError",
    "LLMRequest",
    "LLMResponse",
    "ProviderInfo",
    "StopCallback",
    "TokenCallback",
    "detect_image_mime_and_b64",
    "extract_system_and_messages",
    "format_http_error",
    "gemini_response_schema",
    "prepare_schema",
    "strict_openai_schema",
    "thinking_budget_for",
    "validate_base_url",
]
