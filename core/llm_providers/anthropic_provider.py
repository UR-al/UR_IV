"""Anthropic Claude Messages API provider (SSE text + thinking, vision, JSON hardening)."""

from __future__ import annotations

import json
import re
import time
from typing import Any

import requests

from core.llm_providers.base import (
    LLMProvider,
    LLMProviderError,
    LLMRequest,
    LLMResponse,
    ProviderInfo,
    StopCallback,
    TokenCallback,
    anthropic_output_schema,
    detect_image_mime_and_b64,
    diagnose_http_error,
    extract_system_and_messages,
    format_http_error,
    prepare_schema,
    thinking_budget_for,
    validate_base_url,
)
from core.secrets_store import get_api_key, redact_secrets


DEFAULT_ANTHROPIC_BASE_URL = "https://api.anthropic.com"
ANTHROPIC_VERSION = "2023-06-01"
DEFAULT_ANTHROPIC_MODELS: tuple[str, ...] = (
    "claude-sonnet-4-6",
    "claude-opus-4-6",
    "claude-haiku-4-5",
)


def _normalize_anthropic_v1_url(base_url: str | None) -> str:
    root = validate_base_url(base_url, DEFAULT_ANTHROPIC_BASE_URL, provider="anthropic")
    if root.endswith("/v1"):
        return root
    return root + "/v1"


def _safe_tool_name(name: str) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9_-]+", "_", (name or "").strip())
    return (cleaned or "structured_output")[:64]


def _normalize_stop_reason(raw: Any) -> str | None:
    if not raw:
        return None
    value = str(raw).strip().lower()
    if value in {"end_turn", "tool_use", "stop_sequence"}:
        return "stop"
    if value == "max_tokens":
        return "length"
    return value


class AnthropicProvider(LLMProvider):
    """REST client for Anthropic Messages API (``/v1/messages`` + ``/v1/models``)."""

    info = ProviderInfo(
        id="anthropic",
        label="Anthropic Claude",
        is_local=False,
        requires_api_key=True,
        default_base_url=DEFAULT_ANTHROPIC_BASE_URL,
        default_models=DEFAULT_ANTHROPIC_MODELS,
        supports_vision=True,
        supports_thinking=True,
        supports_structured_output=True,
    )

    def _resolve_key(self, explicit_key: str = "") -> str:
        return (explicit_key or "").strip() or get_api_key("anthropic")

    def _headers(self, api_key: str) -> dict[str, str]:
        return {
            "x-api-key": api_key,
            "anthropic-version": ANTHROPIC_VERSION,
            "content-type": "application/json",
        }

    def list_models(
        self,
        *,
        base_url: str = "",
        api_key: str = "",
        timeout: int = 15,
    ) -> list[str]:
        v1_url = _normalize_anthropic_v1_url(base_url)
        key = self._resolve_key(api_key)
        if not key:
            return list(DEFAULT_ANTHROPIC_MODELS)
        try:
            with requests.get(
                f"{v1_url}/models",
                headers=self._headers(key),
                allow_redirects=False,
                timeout=(5, timeout),
            ) as response:
                if response.status_code != 200:
                    return list(DEFAULT_ANTHROPIC_MODELS)
                data = response.json()
        except Exception:
            return list(DEFAULT_ANTHROPIC_MODELS)

        if not isinstance(data, dict) or not isinstance(data.get("data"), list):
            return list(DEFAULT_ANTHROPIC_MODELS)

        discovered = list(
            dict.fromkeys(
                item["id"].strip()
                for item in data["data"]
                if isinstance(item, dict)
                and isinstance(item.get("id"), str)
                and item["id"].strip()
            )
        )
        return discovered or list(DEFAULT_ANTHROPIC_MODELS)

    def test_connection(
        self,
        *,
        base_url: str = "",
        model: str = "",
        api_key: str = "",
        timeout: int = 15,
    ) -> dict[str, Any]:
        started = time.monotonic()
        chosen_model = (model or "").strip() or DEFAULT_ANTHROPIC_MODELS[0]
        try:
            v1_url = _normalize_anthropic_v1_url(base_url)
        except Exception as exc:
            return {
                "ok": False,
                "provider": "anthropic",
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
                "provider": "anthropic",
                "model": chosen_model,
                "latencyMs": max(1, int((time.monotonic() - started) * 1000)),
                "modelCount": 0,
                "message": "",
                "error": "Anthropic API 키가 설정되지 않았습니다. 설정에서 API 키를 입력하거나 ANTHROPIC_API_KEY 환경변수를 설정해 주세요.",
            }
        try:
            with requests.get(
                f"{v1_url}/models",
                headers=self._headers(key),
                allow_redirects=False,
                timeout=(5, timeout),
            ) as response:
                latency_ms = max(1, int((time.monotonic() - started) * 1000))
                if response.status_code != 200:
                    return {
                        "ok": False,
                        "provider": "anthropic",
                        "model": chosen_model,
                        "latencyMs": latency_ms,
                        "modelCount": 0,
                        "message": "",
                        "error": diagnose_http_error(
                            "Anthropic",
                            response.status_code,
                            getattr(response, "text", ""),
                            secrets=(key,),
                        ),
                    }
                data = response.json()
        except requests.Timeout:
            return {
                "ok": False,
                "provider": "anthropic",
                "model": chosen_model,
                "latencyMs": max(1, int((time.monotonic() - started) * 1000)),
                "modelCount": 0,
                "message": "",
                "error": f"Anthropic 응답 시간 초과 ({timeout}초)",
            }
        except requests.RequestException as exc:
            return {
                "ok": False,
                "provider": "anthropic",
                "model": chosen_model,
                "latencyMs": max(1, int((time.monotonic() - started) * 1000)),
                "modelCount": 0,
                "message": "",
                "error": redact_secrets(f"Anthropic 연결 오류: {exc}", extra_secrets=(key,)),
            }
        except ValueError:
            return {
                "ok": False,
                "provider": "anthropic",
                "model": chosen_model,
                "latencyMs": max(1, int((time.monotonic() - started) * 1000)),
                "modelCount": 0,
                "message": "",
                "error": "Anthropic 모델 목록 응답(JSON)을 해석하지 못했습니다.",
            }
        items = data.get("data") if isinstance(data, dict) and isinstance(data.get("data"), list) else []
        models = list(
            dict.fromkeys(
                item["id"].strip()
                for item in items
                if isinstance(item, dict)
                and isinstance(item.get("id"), str)
                and item["id"].strip()
            )
        )
        return {
            "ok": True,
            "provider": "anthropic",
            "model": chosen_model,
            "latencyMs": latency_ms,
            "modelCount": len(models),
            "message": f"Anthropic 연결 성공 · {len(models)}개 모델 ({latency_ms}ms)",
            "error": "",
        }

    @staticmethod
    def _build_messages(turns: list[dict[str, Any]]) -> list[dict[str, Any]]:
        out: list[dict[str, Any]] = []
        for turn in turns:
            content = turn.get("content", "")
            images = turn.get("images") or []
            if images:
                blocks: list[dict[str, Any]] = []
                for raw_img in images:
                    mime, b64 = detect_image_mime_and_b64(raw_img)
                    blocks.append(
                        {
                            "type": "image",
                            "source": {
                                "type": "base64",
                                "media_type": mime,
                                "data": b64,
                            },
                        }
                    )
                if content:
                    blocks.append({"type": "text", "text": content})
                out.append({"role": turn["role"], "content": blocks})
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
        v1_url = _normalize_anthropic_v1_url(request.base_url)
        key = self._resolve_key(request.api_key)
        model = (request.model or "").strip() or DEFAULT_ANTHROPIC_MODELS[0]
        if not key:
            raise LLMProviderError(
                "Anthropic API 키가 설정되지 않았습니다. 설정에서 API 키를 입력해 주세요.",
                provider="anthropic",
            )

        stopped = lambda: should_stop is not None and bool(should_stop())
        if stopped():
            return LLMResponse(stopped=True, provider="anthropic", model=model)

        system_text, turns = extract_system_and_messages(
            request.messages, request.system_prompt
        )
        thinking_budget = thinking_budget_for(request.think)
        # 4.7+ and Mythos Preview reject manual thinking budgets and sampling controls.
        version = re.match(r"^claude-[a-z]+-(\d+)(?:-(\d{1,2})(?=-|$))?", model)
        adaptive_only = (bool(version and (int(version[1]), int(version[2] or 0)) >= (4, 7))
                         or model.startswith("claude-mythos-preview"))
        max_tokens = (
            int(request.max_tokens)
            if request.max_tokens is not None and int(request.max_tokens) > 0
            else 4096
        )

        payload: dict[str, Any] = {
            "model": model,
            "messages": self._build_messages(turns),
            "max_tokens": max_tokens,
            "stream": True,
        }

        if adaptive_only and thinking_budget is not None:
            payload["thinking"] = {"type": "adaptive", "display": "summarized"}
            effort = request.think if isinstance(request.think, str) else "medium"
            payload["output_config"] = {"effort": "high" if effort == "max" else effort}
        elif thinking_budget is not None:
            payload["thinking"] = {
                "type": "enabled",
                "budget_tokens": thinking_budget,
            }
            if payload["max_tokens"] <= thinking_budget:
                payload["max_tokens"] = thinking_budget + 2048
        elif not adaptive_only:
            if request.temperature is not None:
                payload["temperature"] = float(request.temperature)
            elif request.top_p is not None:
                payload["top_p"] = float(request.top_p)

        if schema_obj is not None:
            tool_name = _safe_tool_name(request.schema_name)
            if thinking_budget is None and not adaptive_only:
                # Older models can return the schema as the input of a single forced tool.
                payload["tools"] = [
                    {
                        "name": tool_name,
                        "description": "Emit the final structured JSON response matching this schema.",
                        "input_schema": schema_obj,
                    }
                ]
                payload["tool_choice"] = {"type": "tool", "name": tool_name}
            else:
                grammar = anthropic_output_schema(schema_obj)
                payload.setdefault("output_config", {})["format"] = {"type": "json_schema", "schema": grammar}
                if grammar != schema_obj:
                    # The server grammar omits e.g. numeric bounds. Preserve all user
                    # constraints in the instruction and validate the original on receipt.
                    system_text = (f"{system_text}\n\nReturn JSON satisfying this JSON Schema:\n"
                                   f"{json.dumps(schema_obj, ensure_ascii=False)}").strip()

        if system_text:
            payload["system"] = system_text

        pieces: list[str] = []
        thoughts: list[str] = []
        done_reason: str | None = None
        eval_count: int | None = None
        completed = False

        def build_response(*, is_stopped: bool) -> LLMResponse:
            return LLMResponse(
                content="".join(pieces),
                thinking="".join(thoughts),
                stopped=is_stopped,
                done_reason=done_reason,
                eval_count=eval_count,
                provider="anthropic",
                model=model,
            )

        try:
            with requests.post(
                f"{v1_url}/messages",
                headers=self._headers(key),
                json=payload,
                allow_redirects=False,
                stream=True,
                timeout=(10, request.timeout),
            ) as response:
                if response.status_code != 200:
                    raise format_http_error(
                        "Anthropic",
                        response.status_code,
                        getattr(response, "text", ""),
                        secrets=(key,),
                    )
                response.encoding = "utf-8"
                current_event = ""
                for line in response.iter_lines(decode_unicode=True):
                    if stopped():
                        return build_response(is_stopped=True)
                    if not line:
                        current_event = ""
                        continue
                    if line.startswith("event:"):
                        current_event = line[6:].strip()
                        continue
                    if not line.startswith("data:"):
                        continue
                    raw = line[5:].strip()
                    if not raw:
                        continue
                    try:
                        data = json.loads(raw)
                    except ValueError:
                        continue
                    if not isinstance(data, dict):
                        continue
                    ev_type = str(data.get("type") or current_event)

                    if ev_type == "error":
                        err = data.get("error") or data
                        msg = (
                            err.get("message", str(err))
                            if isinstance(err, dict)
                            else str(err)
                        )
                        raise LLMProviderError(
                            f"Anthropic 스트림 오류: {msg}",
                            provider="anthropic",
                            secrets=(key,),
                        )
                    elif ev_type == "content_block_delta":
                        delta = data.get("delta") or {}
                        if not isinstance(delta, dict):
                            continue
                        delta_type = delta.get("type")
                        if delta_type == "text_delta":
                            text = delta.get("text")
                            if isinstance(text, str) and text:
                                pieces.append(text)
                                if on_token:
                                    on_token(text)
                        elif delta_type == "thinking_delta":
                            thought = delta.get("thinking")
                            if isinstance(thought, str) and thought:
                                thoughts.append(thought)
                                if on_thinking:
                                    on_thinking(thought)
                        elif delta_type == "input_json_delta":
                            partial = delta.get("partial_json")
                            if isinstance(partial, str) and partial:
                                pieces.append(partial)
                                if on_token:
                                    on_token(partial)
                    elif ev_type == "message_delta":
                        delta = data.get("delta") or {}
                        if isinstance(delta, dict) and delta.get("stop_reason"):
                            done_reason = _normalize_stop_reason(delta["stop_reason"])
                        usage = data.get("usage")
                        if isinstance(usage, dict) and usage.get("output_tokens") is not None:
                            eval_count = int(usage["output_tokens"])
                    elif ev_type == "message_stop":
                        completed = True
                        return build_response(is_stopped=False)
        except LLMProviderError:
            raise
        except requests.Timeout as exc:
            raise LLMProviderError(
                f"Anthropic 응답 시간 초과 ({request.timeout}초)",
                provider="anthropic",
                retryable=True,
                secrets=(key,),
            ) from exc
        except requests.RequestException as exc:
            raise LLMProviderError(
                f"Anthropic 연결 오류: {exc}",
                provider="anthropic",
                retryable=True,
                secrets=(key,),
            ) from exc

        if stopped():
            return build_response(is_stopped=True)
        if completed or done_reason is not None:
            return build_response(is_stopped=False)
        raise LLMProviderError(
            "Anthropic 응답 완료 신호 전에 연결이 끊어졌습니다. 받은 내용은 유지됩니다.",
            provider="anthropic",
            retryable=True,
            secrets=(key,),
        )


__all__ = [
    "ANTHROPIC_VERSION",
    "DEFAULT_ANTHROPIC_BASE_URL",
    "DEFAULT_ANTHROPIC_MODELS",
    "AnthropicProvider",
]
