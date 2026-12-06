"""Google Gemini Generative Language API provider (SSE, thought parts, vision, responseSchema)."""

from __future__ import annotations

import json
from typing import Any
from urllib.parse import quote, urlsplit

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
    extract_system_and_messages,
    format_http_error,
    gemini_response_schema,
    prepare_schema,
    thinking_budget_for,
    validate_base_url,
)
from core.secrets_store import get_api_key


DEFAULT_GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta"
DEFAULT_GEMINI_MODELS: tuple[str, ...] = (
    "gemini-2.5-pro",
    "gemini-2.5-flash",
    "gemini-2.5-flash-lite",
)


def _normalize_gemini_base_url(base_url: str | None) -> str:
    root = validate_base_url(base_url, DEFAULT_GEMINI_BASE_URL, provider="gemini")
    parsed = urlsplit(root)
    if not parsed.path.rstrip("/"):
        return root + "/v1beta"
    return root


def _strip_model_prefix(model: str) -> str:
    cleaned = (model or "").strip()
    if cleaned.startswith("models/"):
        return cleaned[len("models/"):]
    return cleaned


def _normalize_finish_reason(raw: Any) -> str | None:
    if not raw:
        return None
    value = str(raw).strip().upper()
    if value == "STOP":
        return "stop"
    if value == "MAX_TOKENS":
        return "length"
    return value.lower()


class GeminiProvider(LLMProvider):
    """REST client for Google Gemini ``streamGenerateContent?alt=sse``."""

    info = ProviderInfo(
        id="gemini",
        label="Google Gemini",
        is_local=False,
        requires_api_key=True,
        default_base_url=DEFAULT_GEMINI_BASE_URL,
        default_models=DEFAULT_GEMINI_MODELS,
        supports_vision=True,
        supports_thinking=True,
        supports_structured_output=True,
    )

    def _resolve_key(self, explicit_key: str = "") -> str:
        return (explicit_key or "").strip() or get_api_key("gemini")

    def _headers(self, api_key: str) -> dict[str, str]:
        # Pass key via header instead of query string so URLs never carry secrets.
        return {
            "x-goog-api-key": api_key,
            "Content-Type": "application/json",
        }

    def list_models(
        self,
        *,
        base_url: str = "",
        api_key: str = "",
        timeout: int = 15,
    ) -> list[str]:
        url = _normalize_gemini_base_url(base_url)
        key = self._resolve_key(api_key)
        if not key:
            return list(DEFAULT_GEMINI_MODELS)
        try:
            with requests.get(
                f"{url}/models",
                headers=self._headers(key),
                allow_redirects=False,
                timeout=(5, timeout),
            ) as response:
                if response.status_code != 200:
                    return list(DEFAULT_GEMINI_MODELS)
                data = response.json()
        except Exception:
            return list(DEFAULT_GEMINI_MODELS)

        if not isinstance(data, dict) or not isinstance(data.get("models"), list):
            return list(DEFAULT_GEMINI_MODELS)

        discovered: list[str] = []
        seen: set[str] = set()
        for item in data["models"]:
            if not isinstance(item, dict):
                continue
            methods = item.get("supportedGenerationMethods")
            if isinstance(methods, list) and "generateContent" not in methods:
                continue
            raw_name = item.get("name")
            if not isinstance(raw_name, str) or not raw_name.strip():
                continue
            model_id = _strip_model_prefix(raw_name)
            if model_id and model_id not in seen:
                seen.add(model_id)
                discovered.append(model_id)
        return discovered or list(DEFAULT_GEMINI_MODELS)

    @staticmethod
    def _build_contents(turns: list[dict[str, Any]]) -> list[dict[str, Any]]:
        contents: list[dict[str, Any]] = []
        for turn in turns:
            role = "model" if turn.get("role") == "assistant" else "user"
            parts: list[dict[str, Any]] = []
            for raw_img in turn.get("images") or ():
                mime, b64 = detect_image_mime_and_b64(raw_img)
                parts.append({"inlineData": {"mimeType": mime, "data": b64}})
            text = str(turn.get("content") or "")
            if text or not parts:
                parts.append({"text": text})
            contents.append({"role": role, "parts": parts})
        return contents

    def stream_chat(
        self,
        request: LLMRequest,
        *,
        on_token: TokenCallback | None = None,
        on_thinking: TokenCallback | None = None,
        should_stop: StopCallback | None = None,
    ) -> LLMResponse:
        schema_obj = prepare_schema(request.schema)
        url = _normalize_gemini_base_url(request.base_url)
        key = self._resolve_key(request.api_key)
        model = _strip_model_prefix(request.model) or DEFAULT_GEMINI_MODELS[0]
        if not key:
            raise LLMProviderError(
                "Google Gemini API 키가 설정되지 않았습니다. 설정에서 API 키를 입력해 주세요.",
                provider="gemini",
            )

        stopped = lambda: should_stop is not None and bool(should_stop())
        if stopped():
            return LLMResponse(stopped=True, provider="gemini", model=model)

        system_text, turns = extract_system_and_messages(
            request.messages, request.system_prompt
        )
        payload: dict[str, Any] = {
            "contents": self._build_contents(turns),
        }
        if system_text:
            payload["systemInstruction"] = {"parts": [{"text": system_text}]}

        gen_config: dict[str, Any] = {}
        if request.temperature is not None:
            gen_config["temperature"] = float(request.temperature)
        if request.top_p is not None:
            gen_config["topP"] = float(request.top_p)
        if request.max_tokens is not None and int(request.max_tokens) > 0:
            gen_config["maxOutputTokens"] = int(request.max_tokens)

        thinking_budget = thinking_budget_for(request.think)
        if thinking_budget is not None:
            gen_config["thinkingConfig"] = {
                "includeThoughts": True,
                "thinkingBudget": thinking_budget,
            }

        if schema_obj is not None:
            gen_config["responseMimeType"] = "application/json"
            gen_config["responseSchema"] = gemini_response_schema(schema_obj)
            gen_config.setdefault("maxOutputTokens", 4096)

        if gen_config:
            payload["generationConfig"] = gen_config

        endpoint = f"{url}/models/{quote(model, safe='.-_:')}:streamGenerateContent?alt=sse"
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
                provider="gemini",
                model=model,
            )

        try:
            with requests.post(
                endpoint,
                headers=self._headers(key),
                json=payload,
                allow_redirects=False,
                stream=True,
                timeout=(10, request.timeout),
            ) as response:
                if response.status_code != 200:
                    raise format_http_error(
                        "Gemini",
                        response.status_code,
                        getattr(response, "text", ""),
                        secrets=(key,),
                    )
                response.encoding = "utf-8"
                for line in response.iter_lines(decode_unicode=True):
                    if stopped():
                        return build_response(is_stopped=True)
                    if not line or not line.startswith("data:"):
                        continue
                    raw = line[5:].strip()
                    if not raw or raw == "[DONE]":
                        continue
                    try:
                        data = json.loads(raw)
                    except ValueError:
                        continue
                    if not isinstance(data, dict):
                        continue
                    if data.get("error"):
                        err = data["error"]
                        msg = (
                            err.get("message", str(err))
                            if isinstance(err, dict)
                            else str(err)
                        )
                        raise LLMProviderError(
                            f"Gemini 스트림 오류: {msg}",
                            provider="gemini",
                            secrets=(key,),
                        )
                    usage = data.get("usageMetadata")
                    if isinstance(usage, dict) and usage.get("candidatesTokenCount") is not None:
                        eval_count = int(usage["candidatesTokenCount"])
                    candidates = data.get("candidates")
                    if not isinstance(candidates, list) or not candidates:
                        continue
                    cand = candidates[0]
                    if not isinstance(cand, dict):
                        continue
                    content = cand.get("content") or {}
                    parts = content.get("parts") if isinstance(content, dict) else None
                    if isinstance(parts, list):
                        for part in parts:
                            if not isinstance(part, dict):
                                continue
                            text = part.get("text")
                            if not isinstance(text, str) or not text:
                                continue
                            if part.get("thought") is True:
                                thoughts.append(text)
                                if on_thinking:
                                    on_thinking(text)
                            else:
                                pieces.append(text)
                                if on_token:
                                    on_token(text)
                    finish = cand.get("finishReason")
                    if finish:
                        done_reason = _normalize_finish_reason(finish)
        except LLMProviderError:
            raise
        except requests.Timeout as exc:
            raise LLMProviderError(
                f"Gemini 응답 시간 초과 ({request.timeout}초)",
                provider="gemini",
                retryable=True,
                secrets=(key,),
            ) from exc
        except requests.RequestException as exc:
            raise LLMProviderError(
                f"Gemini 연결 오류: {exc}",
                provider="gemini",
                retryable=True,
                secrets=(key,),
            ) from exc

        if stopped():
            return build_response(is_stopped=True)
        if done_reason is not None:
            return build_response(is_stopped=False)
        raise LLMProviderError(
            "Gemini 응답 완료 신호 전에 연결이 끊어졌습니다. 받은 내용은 유지됩니다.",
            provider="gemini",
            retryable=True,
            secrets=(key,),
        )


__all__ = [
    "DEFAULT_GEMINI_BASE_URL",
    "DEFAULT_GEMINI_MODELS",
    "GeminiProvider",
]
