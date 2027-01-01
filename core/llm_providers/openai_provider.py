"""OpenAI GPT REST provider (streaming chat, vision, strict JSON schema)."""

from __future__ import annotations

import json
import re
import time
from typing import Any
from urllib.parse import urlsplit

import requests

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
    format_http_error,
    prepare_schema,
    strict_openai_schema,
    validate_base_url,
)
from core.secrets_store import get_api_key, redact_secrets


DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1"
DEFAULT_OPENAI_MODELS: tuple[str, ...] = (
    "gpt-5.2",
    "gpt-4.1",
    "gpt-4.1-mini",
    "o4-mini",
    "gpt-4o",
)

_NON_CHAT_PREFIXES = (
    "text-embedding-",
    "tts-",
    "whisper-",
    "dall-e-",
    "omni-moderation-",
    "babbage-",
    "davinci-",
    "text-moderation-",
)


def _normalize_openai_base_url(base_url: str | None) -> str:
    root = validate_base_url(base_url, DEFAULT_OPENAI_BASE_URL, provider="openai")
    parsed = urlsplit(root)
    if not parsed.path.rstrip("/"):
        return root + "/v1"
    return root


def _safe_schema_name(name: str) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9_-]+", "_", (name or "").strip())
    return (cleaned or "structured_output")[:64]


def _is_o_series(model: str) -> bool:
    low = (model or "").strip().lower()
    return bool(re.match(r"^o[134](?:$|-)", low))


def _uses_max_completion_tokens(model: str) -> bool:
    low = (model or "").strip().lower()
    return _is_o_series(low) or bool(re.match(r"^gpt-[5-9](?:[.-]|$)", low))


def _reasoning_effort_for(think: bool | str | None) -> str | None:
    if think is None or think is False:
        return None
    if think is True:
        return "medium"
    level = str(think).strip().lower()
    mapping = {"low": "low", "medium": "medium", "high": "high", "max": "high"}
    if level in mapping:
        return mapping[level]
    raise ValueError(f"지원하지 않는 추론 설정입니다: {think!r}")


class OpenAIProvider(LLMProvider):
    """REST client for OpenAI ``/v1/chat/completions`` and ``/v1/models``."""

    info = ProviderInfo(
        id="openai",
        label="OpenAI GPT",
        is_local=False,
        requires_api_key=True,
        default_base_url=DEFAULT_OPENAI_BASE_URL,
        default_models=DEFAULT_OPENAI_MODELS,
        supports_vision=True,
        supports_thinking=True,
        supports_structured_output=True,
    )

    def _resolve_key(self, explicit_key: str = "") -> str:
        return (explicit_key or "").strip() or get_api_key("openai")

    def list_models(
        self,
        *,
        base_url: str = "",
        api_key: str = "",
        timeout: int = 15,
    ) -> list[str]:
        url = _normalize_openai_base_url(base_url)
        key = self._resolve_key(api_key)
        if not key:
            return list(DEFAULT_OPENAI_MODELS)
        try:
            with requests.get(
                f"{url}/models",
                headers={"Authorization": f"Bearer {key}"},
                allow_redirects=False,
                timeout=(5, timeout),
            ) as response:
                if response.status_code != 200:
                    return list(DEFAULT_OPENAI_MODELS)
                data = response.json()
        except Exception:
            return list(DEFAULT_OPENAI_MODELS)

        if not isinstance(data, dict) or not isinstance(data.get("data"), list):
            return list(DEFAULT_OPENAI_MODELS)

        discovered = list(
            dict.fromkeys(
                item["id"].strip()
                for item in data["data"]
                if isinstance(item, dict)
                and isinstance(item.get("id"), str)
                and item["id"].strip()
                and not item["id"].strip().lower().startswith(_NON_CHAT_PREFIXES)
            )
        )
        return discovered or list(DEFAULT_OPENAI_MODELS)

    def get_model_info(
        self,
        model: str,
        *,
        base_url: str = "",
        api_key: str = "",
    ) -> dict[str, Any]:
        cleaned = (model or "").strip() or DEFAULT_OPENAI_MODELS[0]
        supports_think = _uses_max_completion_tokens(cleaned)
        return {
            "architecture": "openai",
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
                    ("vision", True),
                    ("thinking", supports_think),
                    ("structured", True),
                )
                if enabled
            ],
            "thinkingMode": "levels" if supports_think else "none",
            "vision": True,
        }

    def test_connection(
        self,
        *,
        base_url: str = "",
        model: str = "",
        api_key: str = "",
        timeout: int = 15,
    ) -> dict[str, Any]:
        started = time.monotonic()
        chosen_model = (model or "").strip() or DEFAULT_OPENAI_MODELS[0]
        try:
            url = _normalize_openai_base_url(base_url)
        except Exception as exc:
            return {
                "ok": False,
                "provider": "openai",
                "model": chosen_model,
                "latencyMs": max(1, int((time.monotonic() - started) * 1000)),
                "modelCount": 0,
                "message": "",
                "error": redact_secrets(str(exc), extra_secrets=(api_key,) if api_key else ()),
            }
        key = self._resolve_key(api_key)
        if not key:
            return {
                "ok": False,
                "provider": "openai",
                "model": chosen_model,
                "latencyMs": max(1, int((time.monotonic() - started) * 1000)),
                "modelCount": 0,
                "message": "",
                "error": "OpenAI API 키가 설정되지 않았습니다. 설정에서 API 키를 입력하거나 OPENAI_API_KEY 환경변수를 설정해 주세요.",
            }
        try:
            with requests.get(
                f"{url}/models",
                headers={"Authorization": f"Bearer {key}"},
                allow_redirects=False,
                timeout=(5, timeout),
            ) as response:
                latency_ms = max(1, int((time.monotonic() - started) * 1000))
                if response.status_code != 200:
                    return {
                        "ok": False,
                        "provider": "openai",
                        "model": chosen_model,
                        "latencyMs": latency_ms,
                        "modelCount": 0,
                        "message": "",
                        "error": diagnose_http_error(
                            "OpenAI",
                            response.status_code,
                            getattr(response, "text", ""),
                            secrets=(key,),
                        ),
                    }
                data = response.json()
        except requests.Timeout:
            return {
                "ok": False,
                "provider": "openai",
                "model": chosen_model,
                "latencyMs": max(1, int((time.monotonic() - started) * 1000)),
                "modelCount": 0,
                "message": "",
                "error": f"OpenAI 응답 시간 초과 ({timeout}초)",
            }
        except requests.RequestException as exc:
            return {
                "ok": False,
                "provider": "openai",
                "model": chosen_model,
                "latencyMs": max(1, int((time.monotonic() - started) * 1000)),
                "modelCount": 0,
                "message": "",
                "error": redact_secrets(f"OpenAI 연결 오류: {exc}", extra_secrets=(key,)),
            }
        except ValueError:
            return {
                "ok": False,
                "provider": "openai",
                "model": chosen_model,
                "latencyMs": max(1, int((time.monotonic() - started) * 1000)),
                "modelCount": 0,
                "message": "",
                "error": "OpenAI 모델 목록 응답(JSON)을 해석하지 못했습니다.",
            }
        items = data.get("data") if isinstance(data, dict) and isinstance(data.get("data"), list) else []
        models = list(
            dict.fromkeys(
                item["id"].strip()
                for item in items
                if isinstance(item, dict)
                and isinstance(item.get("id"), str)
                and item["id"].strip()
                and not item["id"].strip().lower().startswith(_NON_CHAT_PREFIXES)
            )
        )
        return {
            "ok": True,
            "provider": "openai",
            "model": chosen_model,
            "latencyMs": latency_ms,
            "modelCount": len(models),
            "message": f"OpenAI 연결 성공 · {len(models)}개 모델 ({latency_ms}ms)",
            "error": "",
        }

    @staticmethod
    def _build_messages(
        messages: list[dict[str, Any]],
        system_prompt: str = "",
    ) -> list[dict[str, Any]]:
        system_text, turns = extract_system_and_messages(messages, system_prompt)
        out: list[dict[str, Any]] = []
        if system_text:
            out.append({"role": "system", "content": system_text})
        for turn in turns:
            content = turn.get("content", "")
            images = turn.get("images") or []
            if images:
                parts: list[dict[str, Any]] = [{"type": "text", "text": content}]
                for raw_img in images:
                    mime, b64 = detect_image_mime_and_b64(raw_img)
                    parts.append(
                        {
                            "type": "image_url",
                            "image_url": {"url": f"data:{mime};base64,{b64}"},
                        }
                    )
                out.append({"role": turn["role"], "content": parts})
            else:
                out.append({"role": turn["role"], "content": content})
        return out

    def stream_chat(
        self,
        request: LLMRequest,
        *,
        on_token: TokenCallback | None = None,
        on_thinking: TokenCallback | None = None,
        should_stop: StopCallback | None = None,
    ) -> LLMResponse:
        schema_obj = prepare_schema(request.schema)
        url = _normalize_openai_base_url(request.base_url)
        key = self._resolve_key(request.api_key)
        model = (request.model or "").strip() or DEFAULT_OPENAI_MODELS[0]
        if not key:
            raise LLMProviderError(
                "OpenAI API 키가 설정되지 않았습니다. 설정에서 API 키를 입력해 주세요.",
                provider="openai",
            )

        stopped = lambda: should_stop is not None and bool(should_stop())
        if stopped():
            return LLMResponse(stopped=True, provider="openai", model=model)

        uses_completion_cap = _uses_max_completion_tokens(model)
        effort = _reasoning_effort_for(request.think)

        payload: dict[str, Any] = {
            "model": model,
            "messages": self._build_messages(request.messages, request.system_prompt),
            "stream": True,
            "stream_options": {"include_usage": True},
        }
        # GPT-5.1/5.2 accept sampling controls only at their default (none) effort.
        samples_by_default = re.match(r"^gpt-5\.[12](?:-\d{4}-\d{2}-\d{2})?$", model, re.I)
        if not uses_completion_cap or (samples_by_default and effort is None):
            if request.temperature is not None:
                payload["temperature"] = float(request.temperature)
            if request.top_p is not None:
                payload["top_p"] = float(request.top_p)

        if effort is not None and uses_completion_cap:
            payload["reasoning_effort"] = effort

        if request.max_tokens is not None and int(request.max_tokens) > 0:
            cap_key = "max_completion_tokens" if uses_completion_cap else "max_tokens"
            payload[cap_key] = int(request.max_tokens)

        if schema_obj is not None:
            payload["response_format"] = {
                "type": "json_schema",
                "json_schema": {
                    "name": _safe_schema_name(request.schema_name),
                    "strict": True,
                    "schema": strict_openai_schema(schema_obj),
                },
            }
            if "max_tokens" not in payload and "max_completion_tokens" not in payload:
                cap_key = "max_completion_tokens" if uses_completion_cap else "max_tokens"
                payload[cap_key] = 4096

        headers = {
            "Authorization": f"Bearer {key}",
            "Content-Type": "application/json",
        }

        pieces: list[str] = []
        thoughts: list[str] = []
        done_reason: str | None = None
        eval_count: int | None = None

        def build_response(*, is_stopped: bool) -> LLMResponse:
            return LLMResponse(
                content="".join(pieces),
                thinking="".join(thoughts),
                stopped=is_stopped,
                done_reason=done_reason,
                eval_count=eval_count,
                provider="openai",
                model=model,
            )

        try:
            with requests.post(
                f"{url}/chat/completions",
                headers=headers,
                json=payload,
                allow_redirects=False,
                stream=True,
                timeout=(10, request.timeout),
            ) as response:
                if response.status_code != 200:
                    raise format_http_error(
                        "OpenAI",
                        response.status_code,
                        getattr(response, "text", ""),
                        secrets=(key,),
                    )
                response.encoding = "utf-8"
                for line in response.iter_lines(decode_unicode=True):
                    if stopped():
                        return build_response(is_stopped=True)
                    if not line:
                        continue
                    if not line.startswith("data:"):
                        continue
                    raw = line[5:].strip()
                    if not raw:
                        continue
                    if raw == "[DONE]":
                        if done_reason is None:
                            raise LLMProviderError(
                                "OpenAI가 완료 사유 없이 응답을 종료했습니다.",
                                provider="openai",
                                secrets=(key,),
                            )
                        return build_response(is_stopped=False)
                    try:
                        data = json.loads(raw)
                    except ValueError:
                        continue
                    if isinstance(data, dict) and data.get("error"):
                        err = data["error"]
                        msg = err.get("message", str(err)) if isinstance(err, dict) else str(err)
                        raise LLMProviderError(
                            f"OpenAI 스트림 오류: {msg}",
                            provider="openai",
                            secrets=(key,),
                        )
                    usage = data.get("usage") if isinstance(data, dict) else None
                    if isinstance(usage, dict) and usage.get("completion_tokens") is not None:
                        eval_count = int(usage["completion_tokens"])
                    for choice in (data.get("choices") or []) if isinstance(data, dict) else []:
                        if not isinstance(choice, dict) or choice.get("index", 0) != 0:
                            continue
                        delta = choice.get("delta") or {}
                        if isinstance(delta, dict):
                            thought = delta.get("reasoning_content")
                            if isinstance(thought, str) and thought:
                                thoughts.append(thought)
                                if on_thinking:
                                    on_thinking(thought)
                            token = delta.get("content")
                            if isinstance(token, str) and token:
                                pieces.append(token)
                                if on_token:
                                    on_token(token)
                        finish = choice.get("finish_reason")
                        if finish:
                            done_reason = str(finish)
        except LLMProviderError:
            raise
        except requests.Timeout as exc:
            raise LLMProviderError(
                f"OpenAI 응답 시간 초과 ({request.timeout}초)",
                provider="openai",
                retryable=True,
                secrets=(key,),
            ) from exc
        except requests.RequestException as exc:
            raise LLMProviderError(
                f"OpenAI 연결 오류: {exc}",
                provider="openai",
                retryable=True,
                secrets=(key,),
            ) from exc

        if stopped():
            return build_response(is_stopped=True)
        if done_reason is not None:
            return build_response(is_stopped=False)
        raise LLMProviderError(
            "OpenAI 응답 완료 신호 전에 연결이 끊어졌습니다. 받은 내용은 유지됩니다.",
            provider="openai",
            retryable=True,
            secrets=(key,),
        )


__all__ = [
    "DEFAULT_OPENAI_BASE_URL",
    "DEFAULT_OPENAI_MODELS",
    "OpenAIProvider",
]
