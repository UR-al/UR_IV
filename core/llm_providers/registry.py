"""Unified 5-provider LLM router and model-specific JSON prompt extraction."""

from __future__ import annotations

import base64
import copy
import json
import os
import re
import time
from collections.abc import Iterable, Mapping, Sequence
from pathlib import Path
from typing import Any

import requests

from core.llm_providers.anthropic_provider import AnthropicProvider
from core.llm_providers.base import (
    LLMProvider,
    LLMProviderError,
    LLMRequest,
    LLMResponse,
    ProviderInfo,
    StopCallback,
    TokenCallback,
    detect_image_mime_and_b64,
    diagnose_http_error,
    extract_system_and_messages,
    prepare_schema,
    validate_base_url,
)
from core.llm_providers.gemini_provider import GeminiProvider
from core.llm_providers.openai_provider import OpenAIProvider
from core.lmstudio_client import LMStudioClient
from core.ollama_client import DEFAULT_OLLAMA_MODEL, DEFAULT_OLLAMA_URL, OllamaClient
from core.secrets_store import redact_secrets
from core.structured_output import validate_output


DEFAULT_LMSTUDIO_URL = "http://localhost:1234"
SUPPORTED_EXTRACTION_FAMILIES: tuple[str, ...] = ("anima", "moss", "krea2", "qwen", "h3")

_FAMILY_ALIASES: dict[str, str] = {
    "anima": "anima",
    "sdxl": "anima",
    "current": "anima",
    "moss": "moss",
    "krea2": "krea2",
    "krea": "krea2",
    "flux": "krea2",
    "qwen": "qwen",
    "qwen_image": "qwen",
    "qwen-image": "qwen",
    "h3": "h3",
    "video": "h3",
}


def normalize_extraction_family(family: str) -> str:
    """Normalize a target image/video family into one of the 5 schema keys."""
    key = str(family or "").strip().lower()
    resolved = _FAMILY_ALIASES.get(key)
    if not resolved:
        supported = ", ".join(SUPPORTED_EXTRACTION_FAMILIES)
        raise ValueError(f"지원하지 않는 프롬프트 대상 모델입니다: {family!r} (지원: {supported})")
    return resolved


# ---------------------------------------------------------------------------
# Model-specific Draft 2020-12 JSON Schemas for prompt extraction
# ---------------------------------------------------------------------------

PROMPT_EXTRACTION_SCHEMAS: dict[str, dict[str, Any]] = {
    "anima": {
        "type": "object",
        "properties": {
            "prompt": {
                "type": "string",
                "description": (
                    "Comma-separated Danbooru-style positive prompt tags ordered by "
                    "subject count, character/series, hair/eyes, outfit, pose/action, "
                    "background, lighting, composition, and quality."
                ),
            },
            "negative_prompt": {
                "type": "string",
                "description": "Comma-separated negative prompt tags avoiding defects.",
            },
            "style_tags": {
                "type": "array",
                "items": {"type": "string"},
                "description": "Key aesthetic, lighting, and rendering style tags.",
            },
            "aspect_ratio": {
                "type": "string",
                "enum": ["1:1", "2:3", "3:2", "3:4", "4:3", "9:16", "16:9"],
            },
            "summary": {
                "type": "string",
                "description": "Brief 1-sentence summary of the extracted scene.",
            },
        },
        "required": ["prompt", "negative_prompt", "style_tags", "aspect_ratio", "summary"],
        "additionalProperties": False,
    },
    "moss": {
        "type": "object",
        "properties": {
            "prompt": {
                "type": "string",
                "description": (
                    "Rich natural-language English scene prompt for MOSS Image covering "
                    "subject, appearance, wardrobe, pose, environment, lighting, and framing."
                ),
            },
            "negative_prompt": {
                "type": "string",
                "description": "Concise unwanted visual artifacts or defects to avoid.",
            },
            "lighting": {
                "type": "string",
                "description": "Primary light direction, color temperature, and shadow mood.",
            },
            "composition": {
                "type": "string",
                "description": "Camera framing, angle, lens depth of field, and focal point.",
            },
            "aspect_ratio": {
                "type": "string",
                "enum": ["1:1", "2:3", "3:2", "3:4", "4:3", "9:16", "16:9"],
            },
        },
        "required": ["prompt", "negative_prompt", "lighting", "composition", "aspect_ratio"],
        "additionalProperties": False,
    },
    "krea2": {
        "type": "object",
        "properties": {
            "prompt": {
                "type": "string",
                "description": (
                    "Vivid natural-language Flux.2 / Krea2 prose prompt with concrete visual "
                    "details, surface textures, lighting, and palette. No booru underscores "
                    "or LoRA/weight syntax."
                ),
            },
            "camera": {
                "type": "string",
                "description": "Camera/lens look and shot framing.",
            },
            "mood": {
                "type": "string",
                "description": "Overall tonal mood and color grading.",
            },
            "aspect_ratio": {
                "type": "string",
                "enum": ["1:1", "2:3", "3:2", "3:4", "4:3", "9:16", "16:9"],
            },
        },
        "required": ["prompt", "camera", "mood", "aspect_ratio"],
        "additionalProperties": False,
    },
    "qwen": {
        "type": "object",
        "properties": {
            "prompt": {
                "type": "string",
                "description": (
                    "Clear, spatially precise prompt for Qwen-Image describing subject "
                    "identity, layout, pose, clothing, background, and any visible text."
                ),
            },
            "edit_instruction": {
                "type": "string",
                "description": (
                    "Optional edit or multi-image composite instruction; empty string if "
                    "pure text-to-image."
                ),
            },
            "negative_prompt": {
                "type": "string",
                "description": "Concise artifacts or unwanted changes to avoid.",
            },
            "aspect_ratio": {
                "type": "string",
                "enum": ["1:1", "2:3", "3:2", "3:4", "4:3", "9:16", "16:9"],
            },
        },
        "required": ["prompt", "edit_instruction", "negative_prompt", "aspect_ratio"],
        "additionalProperties": False,
    },
    "h3": {
        "type": "object",
        "properties": {
            "prompt": {
                "type": "string",
                "description": (
                    "Motion-first cinematic video generation prompt for MiniMax H3 covering "
                    "subject movement, camera motion, environment dynamics, and lighting."
                ),
            },
            "camera_motion": {
                "type": "string",
                "description": "Explicit camera trajectory (e.g. slow dolly-in, gentle pan).",
            },
            "subject_motion": {
                "type": "string",
                "description": "Primary subject action and continuous motion.",
            },
            "duration_sec": {
                "type": "number",
                "minimum": 1,
                "maximum": 15,
            },
            "aspect_ratio": {
                "type": "string",
                "enum": ["1:1", "2:3", "3:2", "3:4", "4:3", "9:16", "16:9"],
            },
        },
        "required": ["prompt", "camera_motion", "subject_motion", "duration_sec", "aspect_ratio"],
        "additionalProperties": False,
    },
}

PROMPT_EXTRACTION_SYSTEM_PROMPTS: dict[str, str] = {
    "anima": (
        "You are an expert prompt engineer for Anima / Danbooru-native anime image models. "
        "Synthesize the provided visual tags (and image if attached) into a clean, well-ordered "
        "Danbooru-style prompt without hallucinating unseen characters or unrelated elements. "
        "Always reply strictly with the requested JSON object."
    ),
    "moss": (
        "You are an expert prompt engineer for MOSS Image natural-language generation. "
        "Convert the provided visual tags (and image if attached) into vivid, faithful natural "
        "English prose describing subject, attire, pose, background, lighting, and composition. "
        "Always reply strictly with the requested JSON object."
    ),
    "krea2": (
        "You are an expert prompt engineer for Flux.2 Krea2. "
        "Write crisp, concrete natural-language photography or illustration prose without "
        "Danbooru underscores, weights, or <lora:...> tags. Focus on visible texture, lens, "
        "light, and color. Always reply strictly with the requested JSON object."
    ),
    "qwen": (
        "You are an expert prompt engineer for Qwen-Image and Qwen-Image-Edit. "
        "Produce clear, spatially accurate visual descriptions preserving subject identity, "
        "exact positioning, and any readable text. Always reply strictly with the requested JSON object."
    ),
    "h3": (
        "You are an expert video prompt director for MiniMax H3 video generation. "
        "Transform the static image cues and tags into a coherent, physically plausible motion "
        "prompt specifying subject action, camera movement, and ambient environment dynamics. "
        "Always reply strictly with the requested JSON object."
    ),
}


def build_prompt_extraction_schema(target_family: str) -> dict[str, Any]:
    """Return a deep copy of the Draft 2020-12 JSON schema for ``target_family``."""
    family = normalize_extraction_family(target_family)
    return copy.deepcopy(PROMPT_EXTRACTION_SCHEMAS[family])


# ---------------------------------------------------------------------------
# Local provider adapters delegating directly to existing UR_IV clients
# ---------------------------------------------------------------------------

def _normalize_local_messages(
    messages: Sequence[Mapping[str, Any]],
    system_prompt: str = "",
) -> list[dict[str, Any]]:
    system_text, turns = extract_system_and_messages(messages, system_prompt)
    out: list[dict[str, Any]] = []
    if system_text:
        out.append({"role": "system", "content": system_text})
    for turn in turns:
        item: dict[str, Any] = {"role": turn["role"], "content": turn.get("content", "")}
        if turn.get("images"):
            item["images"] = [detect_image_mime_and_b64(img)[1] for img in turn["images"]]
        out.append(item)
    return out


def _build_local_options(request: LLMRequest) -> dict[str, Any]:
    opts = dict(request.extra_options or {})
    if request.temperature is not None:
        opts["temperature"] = float(request.temperature)
    if request.top_p is not None:
        opts["top_p"] = float(request.top_p)
    if request.max_tokens is not None and int(request.max_tokens) > 0:
        opts["num_predict"] = int(request.max_tokens)
    return opts


class OllamaProviderAdapter(LLMProvider):
    """Adapter around existing :class:`core.ollama_client.OllamaClient`."""

    info = ProviderInfo(
        id="ollama",
        label="Ollama (Local)",
        is_local=True,
        requires_api_key=False,
        default_base_url=DEFAULT_OLLAMA_URL,
        default_models=(DEFAULT_OLLAMA_MODEL,),
        supports_vision=True,
        supports_thinking=True,
        supports_structured_output=True,
    )

    def list_models(
        self,
        *,
        base_url: str = "",
        api_key: str = "",
        timeout: int = 15,
    ) -> list[str]:
        client = OllamaClient(base_url=(base_url or DEFAULT_OLLAMA_URL))
        return client.list_models()

    def test_connection(
        self,
        *,
        base_url: str = "",
        model: str = "",
        api_key: str = "",
        timeout: int = 15,
    ) -> dict[str, Any]:
        """Read-only /api/tags ping (never loads any model into VRAM)."""
        started = time.monotonic()
        chosen_model = (model or "").strip() or DEFAULT_OLLAMA_MODEL
        try:
            url = validate_base_url(base_url, DEFAULT_OLLAMA_URL, provider="ollama")
            with requests.get(
                f"{url}/api/tags",
                allow_redirects=False,
                timeout=(3, timeout),
            ) as response:
                latency_ms = max(1, int((time.monotonic() - started) * 1000))
                if response.status_code != 200:
                    return {
                        "ok": False,
                        "provider": "ollama",
                        "model": chosen_model,
                        "latencyMs": latency_ms,
                        "modelCount": 0,
                        "message": "",
                        "error": diagnose_http_error(
                            "Ollama", response.status_code, getattr(response, "text", "")
                        ),
                    }
                data = response.json()
        except requests.Timeout:
            return {
                "ok": False,
                "provider": "ollama",
                "model": chosen_model,
                "latencyMs": max(1, int((time.monotonic() - started) * 1000)),
                "modelCount": 0,
                "message": "",
                "error": f"Ollama 응답 시간 초과 ({timeout}초) — 서버 상태를 확인해 주세요.",
            }
        except Exception as exc:
            return {
                "ok": False,
                "provider": "ollama",
                "model": chosen_model,
                "latencyMs": max(1, int((time.monotonic() - started) * 1000)),
                "modelCount": 0,
                "message": "",
                "error": redact_secrets(f"Ollama 서버에 연결할 수 없습니다: {exc}"),
            }
        raw_models = data.get("models") if isinstance(data, dict) else []
        models = [
            m.get("name", "")
            for m in (raw_models if isinstance(raw_models, list) else [])
            if isinstance(m, dict) and m.get("name")
        ]
        return {
            "ok": True,
            "provider": "ollama",
            "model": chosen_model,
            "latencyMs": latency_ms,
            "modelCount": len(models),
            "message": f"Ollama 연결 성공 · {len(models)}개 모델 ({latency_ms}ms)",
            "error": "",
        }

    def get_model_info(
        self,
        model: str,
        *,
        base_url: str = "",
        api_key: str = "",
    ) -> dict[str, Any]:
        return OllamaClient(base_url=(base_url or DEFAULT_OLLAMA_URL), model=model).get_model_info()

    def stream_chat(
        self,
        request: LLMRequest,
        *,
        on_token: TokenCallback | None = None,
        on_thinking: TokenCallback | None = None,
        should_stop: StopCallback | None = None,
    ) -> LLMResponse:
        model = (request.model or "").strip() or DEFAULT_OLLAMA_MODEL
        client = OllamaClient(base_url=(request.base_url or DEFAULT_OLLAMA_URL), model=model)
        messages = _normalize_local_messages(request.messages, request.system_prompt)
        options = _build_local_options(request)
        kwargs: dict[str, Any] = {}
        if request.schema is not None:
            kwargs["schema"] = request.schema
        raw = client.chat_stream(
            messages,
            model=model,
            options=options or None,
            think=request.think,
            on_token=on_token,
            on_thinking=on_thinking,
            should_stop=should_stop,
            timeout=request.timeout,
            **kwargs,
        )
        return LLMResponse(
            content=str(raw.get("content") or ""),
            thinking=str(raw.get("thinking") or ""),
            stopped=bool(raw.get("stopped")),
            done_reason=raw.get("done_reason"),
            eval_count=raw.get("eval_count"),
            provider="ollama",
            model=model,
        )


class LMStudioProviderAdapter(LLMProvider):
    """Adapter around existing :class:`core.lmstudio_client.LMStudioClient`."""

    info = ProviderInfo(
        id="lmstudio",
        label="LM Studio (Local)",
        is_local=True,
        requires_api_key=False,
        default_base_url=DEFAULT_LMSTUDIO_URL,
        default_models=(),
        supports_vision=True,
        supports_thinking=True,
        supports_structured_output=True,
    )

    def list_models(
        self,
        *,
        base_url: str = "",
        api_key: str = "",
        timeout: int = 15,
    ) -> list[str]:
        client = LMStudioClient(base_url=(base_url or DEFAULT_LMSTUDIO_URL))
        return client.list_models()

    def test_connection(
        self,
        *,
        base_url: str = "",
        model: str = "",
        api_key: str = "",
        timeout: int = 15,
    ) -> dict[str, Any]:
        """Read-only /v1/models ping (never loads any model into VRAM)."""
        started = time.monotonic()
        chosen_model = (model or "").strip()
        try:
            client = LMStudioClient(base_url=(base_url or DEFAULT_LMSTUDIO_URL), model=chosen_model)
            with requests.get(
                f"{client.base_url}/models",
                allow_redirects=False,
                timeout=(3, timeout),
            ) as response:
                latency_ms = max(1, int((time.monotonic() - started) * 1000))
                if response.status_code != 200:
                    return {
                        "ok": False,
                        "provider": "lmstudio",
                        "model": chosen_model,
                        "latencyMs": latency_ms,
                        "modelCount": 0,
                        "message": "",
                        "error": diagnose_http_error(
                            "LM Studio", response.status_code, getattr(response, "text", "")
                        ),
                    }
                data = response.json()
        except requests.Timeout:
            return {
                "ok": False,
                "provider": "lmstudio",
                "model": chosen_model,
                "latencyMs": max(1, int((time.monotonic() - started) * 1000)),
                "modelCount": 0,
                "message": "",
                "error": f"LM Studio 응답 시간 초과 ({timeout}초) — 로컬 서버를 확인해 주세요.",
            }
        except Exception as exc:
            return {
                "ok": False,
                "provider": "lmstudio",
                "model": chosen_model,
                "latencyMs": max(1, int((time.monotonic() - started) * 1000)),
                "modelCount": 0,
                "message": "",
                "error": redact_secrets(f"LM Studio 서버에 연결할 수 없습니다: {exc}"),
            }
        raw_data = data.get("data") if isinstance(data, dict) else []
        models = [
            item["id"]
            for item in (raw_data if isinstance(raw_data, list) else [])
            if isinstance(item, dict) and isinstance(item.get("id"), str) and item["id"]
        ]
        return {
            "ok": True,
            "provider": "lmstudio",
            "model": chosen_model or (models[0] if models else ""),
            "latencyMs": latency_ms,
            "modelCount": len(models),
            "message": f"LM Studio 연결 성공 · {len(models)}개 모델 ({latency_ms}ms)",
            "error": "",
        }

    def get_model_info(
        self,
        model: str,
        *,
        base_url: str = "",
        api_key: str = "",
    ) -> dict[str, Any]:
        return LMStudioClient(base_url=(base_url or DEFAULT_LMSTUDIO_URL), model=model).get_model_info()

    def stream_chat(
        self,
        request: LLMRequest,
        *,
        on_token: TokenCallback | None = None,
        on_thinking: TokenCallback | None = None,
        should_stop: StopCallback | None = None,
    ) -> LLMResponse:
        model = (request.model or "").strip()
        client = LMStudioClient(base_url=(request.base_url or DEFAULT_LMSTUDIO_URL), model=model)
        messages = _normalize_local_messages(request.messages, request.system_prompt)
        options = _build_local_options(request)
        kwargs: dict[str, Any] = {}
        if request.schema is not None:
            kwargs["schema"] = request.schema
        raw = client.chat_stream(
            messages,
            model=model,
            options=options or None,
            think=request.think,
            on_token=on_token,
            on_thinking=on_thinking,
            should_stop=should_stop,
            timeout=request.timeout,
            **kwargs,
        )
        return LLMResponse(
            content=str(raw.get("content") or ""),
            thinking=str(raw.get("thinking") or ""),
            stopped=bool(raw.get("stopped")),
            done_reason=raw.get("done_reason"),
            eval_count=raw.get("eval_count"),
            provider="lmstudio",
            model=model,
        )


# ---------------------------------------------------------------------------
# Unified Provider Registry
# ---------------------------------------------------------------------------

def _unwrap_json_text(raw: str) -> str:
    text = (raw or "").strip()
    if not text:
        return ""
    fenced = re.fullmatch(
        r"```(?:json|javascript|js)?\s*(.*?)\s*```",
        text,
        flags=re.IGNORECASE | re.DOTALL,
    )
    if fenced:
        return fenced.group(1).strip()
    return text


def _encode_image_for_llm(image_path: str | os.PathLike[str], max_pixels: int = 1_000_000) -> str:
    """Read and resize an image safely into a data URL for vision LLMs."""
    from core.image_captioning import _limited_image_path

    with _limited_image_path(image_path, max_pixels) as limited:
        raw = Path(limited).read_bytes()
    b64 = base64.b64encode(raw).decode("ascii")
    mime, _ = detect_image_mime_and_b64(b64)
    return f"data:{mime};base64,{b64}"


class ProviderRegistry:
    """Router across Ollama, LM Studio, OpenAI GPT, Anthropic Claude, and Google Gemini."""

    def __init__(self, providers: Mapping[str, LLMProvider] | None = None) -> None:
        if providers is not None:
            self._providers: dict[str, LLMProvider] = {
                k.strip().lower(): v for k, v in providers.items()
            }
        else:
            defaults: tuple[LLMProvider, ...] = (
                OllamaProviderAdapter(),
                LMStudioProviderAdapter(),
                OpenAIProvider(),
                AnthropicProvider(),
                GeminiProvider(),
            )
            self._providers = {prov.info.id: prov for prov in defaults}

    def register(self, provider: LLMProvider) -> None:
        self._providers[provider.info.id.strip().lower()] = provider

    def list_providers(self) -> list[ProviderInfo]:
        return [prov.info for prov in self._providers.values()]

    def get_provider(self, provider_id: str) -> LLMProvider:
        key = str(provider_id or "").strip().lower()
        prov = self._providers.get(key)
        if prov is None:
            supported = ", ".join(self._providers.keys())
            raise ValueError(f"지원하지 않는 LLM 공급자입니다: {provider_id!r} (지원: {supported})")
        return prov

    def fetch_models(
        self,
        provider: str,
        *,
        base_url: str = "",
        api_key: str = "",
        timeout: int = 15,
    ) -> list[str]:
        backend = self.get_provider(provider)
        return backend.list_models(base_url=base_url, api_key=api_key, timeout=timeout)

    def get_model_info(
        self,
        provider: str,
        model: str,
        *,
        base_url: str = "",
        api_key: str = "",
    ) -> dict[str, Any]:
        backend = self.get_provider(provider)
        return backend.get_model_info(model, base_url=base_url, api_key=api_key)

    def test_connection(
        self,
        provider: str,
        *,
        base_url: str = "",
        model: str = "",
        api_key: str = "",
        timeout: int = 15,
    ) -> dict[str, Any]:
        """Run a lightweight zero-token connection & auth test for ``provider``."""
        started = time.monotonic()
        try:
            backend = self.get_provider(provider)
        except Exception as exc:
            return {
                "ok": False,
                "provider": str(provider or "").strip().lower(),
                "model": (model or "").strip(),
                "latencyMs": max(1, int((time.monotonic() - started) * 1000)),
                "modelCount": 0,
                "message": "",
                "error": redact_secrets(str(exc), extra_secrets=(api_key,) if api_key else ()),
            }
        result = backend.test_connection(
            base_url=base_url,
            model=model,
            api_key=api_key,
            timeout=timeout,
        )
        secrets = (api_key,) if api_key else ()
        return {
            "ok": bool(result.get("ok")),
            "provider": str(result.get("provider") or backend.info.id),
            "model": str(result.get("model") or model or ""),
            "latencyMs": int(result.get("latencyMs") or max(1, int((time.monotonic() - started) * 1000))),
            "modelCount": int(result.get("modelCount") or 0),
            "message": redact_secrets(str(result.get("message") or ""), extra_secrets=secrets),
            "error": redact_secrets(str(result.get("error") or ""), extra_secrets=secrets),
        }

    def stream_chat(
        self,
        provider: str,
        messages: list[dict[str, Any]],
        *,
        model: str = "",
        base_url: str = "",
        api_key: str = "",
        system_prompt: str = "",
        options: Mapping[str, Any] | None = None,
        think: bool | str | None = None,
        schema: dict[str, Any] | str | None = None,
        schema_name: str = "structured_output",
        on_token: TokenCallback | None = None,
        on_thinking: TokenCallback | None = None,
        should_stop: StopCallback | None = None,
        timeout: int = 300,
    ) -> LLMResponse:
        backend = self.get_provider(provider)
        opts = dict(options or {})
        temperature = opts.pop("temperature", None)
        top_p = opts.pop("top_p", None)
        max_tokens = opts.pop("max_tokens", None)
        if max_tokens is None and "num_predict" in opts:
            val = int(opts["num_predict"])
            if val > 0:
                max_tokens = opts.pop("num_predict")
            elif not backend.info.is_local:
                opts.pop("num_predict")
        req = LLMRequest(
            messages=list(messages or []),
            model=model,
            system_prompt=system_prompt,
            temperature=float(temperature) if temperature is not None else None,
            top_p=float(top_p) if top_p is not None else None,
            max_tokens=int(max_tokens) if max_tokens is not None else None,
            think=think,
            schema=schema,
            schema_name=schema_name,
            base_url=base_url,
            api_key=api_key,
            timeout=timeout,
            extra_options=opts,
        )
        return backend.stream_chat(
            req,
            on_token=on_token,
            on_thinking=on_thinking,
            should_stop=should_stop,
        )

    def extract_prompt_with_llm(
        self,
        provider: str,
        *,
        target_family: str,
        tags: Iterable[str] = (),
        image_path: str | os.PathLike[str] | None = None,
        include_image: bool = False,
        instruction: str = "",
        model: str = "",
        base_url: str = "",
        api_key: str = "",
        temperature: float = 0.35,
        on_token: TokenCallback | None = None,
        on_thinking: TokenCallback | None = None,
        should_stop: StopCallback | None = None,
        timeout: int = 180,
    ) -> dict[str, Any]:
        """Run a schema-hardened LLM call to generate a target-family prompt."""
        family = normalize_extraction_family(target_family)
        schema = prepare_schema(build_prompt_extraction_schema(family))
        assert schema is not None
        system_prompt = PROMPT_EXTRACTION_SYSTEM_PROMPTS[family]

        tag_list = [str(tag).strip() for tag in (tags or ()) if str(tag).strip()]
        sections = [f"Target model family: {family}"]
        if tag_list:
            sections.append("Detected image tags:\n" + ", ".join(tag_list))
        extra = (instruction or "").strip()
        if extra:
            sections.append(f"Additional user instructions:\n{extra}")
        sections.append(
            "Return ONLY a JSON object strictly conforming to the schema. "
            "No markdown fences or extra commentary."
        )
        user_message: dict[str, Any] = {
            "role": "user",
            "content": "\n\n".join(sections),
        }
        if include_image and image_path:
            user_message["images"] = [_encode_image_for_llm(image_path)]

        response = self.stream_chat(
            provider,
            [user_message],
            model=model,
            base_url=base_url,
            api_key=api_key,
            system_prompt=system_prompt,
            options={"temperature": temperature, "max_tokens": 2048},
            schema=schema,
            schema_name=f"extract_prompt_{family}",
            on_token=on_token,
            on_thinking=on_thinking,
            should_stop=should_stop,
            timeout=timeout,
        )
        if response.stopped:
            return {
                "ok": False,
                "stopped": True,
                "target_family": family,
                "prompt": "",
                "negative_prompt": "",
                "data": {},
                "raw": response.content,
                "thinking": response.thinking,
                "provider": response.provider,
                "model": response.model,
            }
        if response.done_reason not in ("stop", None):
            raise LLMProviderError("프롬프트 생성이 정상적으로 완료되지 않았습니다.",
                                   provider=provider)

        cleaned = _unwrap_json_text(response.content)
        try:
            validate_output(cleaned, schema)
            parsed = json.loads(cleaned)
        except Exception as exc:
            raise LLMProviderError(
                f"프롬프트 추출 JSON 스키마 검증 실패 ({family}): {exc}",
                provider=provider,
                secrets=(api_key,) if api_key else (),
            ) from exc

        return {
            "ok": True,
            "stopped": False,
            "target_family": family,
            "prompt": str(parsed.get("prompt") or "").strip(),
            "negative_prompt": str(parsed.get("negative_prompt") or "").strip(),
            "data": parsed,
            "raw": response.content,
            "thinking": response.thinking,
            "provider": response.provider,
            "model": response.model,
        }


_DEFAULT_REGISTRY = ProviderRegistry()


def get_registry() -> ProviderRegistry:
    return _DEFAULT_REGISTRY


def list_providers() -> list[ProviderInfo]:
    return _DEFAULT_REGISTRY.list_providers()


def fetch_models(
    provider: str,
    *,
    base_url: str = "",
    api_key: str = "",
    timeout: int = 15,
) -> list[str]:
    return _DEFAULT_REGISTRY.fetch_models(
        provider, base_url=base_url, api_key=api_key, timeout=timeout
    )


def stream_chat(
    provider: str,
    messages: list[dict[str, Any]],
    **kwargs: Any,
) -> LLMResponse:
    return _DEFAULT_REGISTRY.stream_chat(provider, messages, **kwargs)


def extract_prompt_with_llm(provider: str, **kwargs: Any) -> dict[str, Any]:
    return _DEFAULT_REGISTRY.extract_prompt_with_llm(provider, **kwargs)


def test_connection(
    provider: str,
    *,
    base_url: str = "",
    model: str = "",
    api_key: str = "",
    timeout: int = 15,
) -> dict[str, Any]:
    return _DEFAULT_REGISTRY.test_connection(
        provider,
        base_url=base_url,
        model=model,
        api_key=api_key,
        timeout=timeout,
    )


LLMRegistry = ProviderRegistry


__all__ = [
    "DEFAULT_LMSTUDIO_URL",
    "LLMRegistry",
    "LMStudioProviderAdapter",
    "OllamaProviderAdapter",
    "PROMPT_EXTRACTION_SCHEMAS",
    "PROMPT_EXTRACTION_SYSTEM_PROMPTS",
    "ProviderRegistry",
    "SUPPORTED_EXTRACTION_FAMILIES",
    "build_prompt_extraction_schema",
    "extract_prompt_with_llm",
    "fetch_models",
    "get_registry",
    "list_providers",
    "normalize_extraction_family",
    "stream_chat",
    "test_connection",
]
