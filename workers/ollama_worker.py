# workers/ollama_worker.py
"""AI Assist 비동기 Worker — Ollama + 5-LLM(LM Studio·Gemini·OpenAI·Anthropic) 공용"""
from __future__ import annotations

import json
import re
import threading
from collections.abc import Mapping, Sequence
from typing import Any

from PyQt6.QtCore import QThread, pyqtSignal


SUPPORTED_AI_ASSIST_PROVIDERS: tuple[str, ...] = (
    "ollama",
    "lmstudio",
    "gemini",
    "openai",
    "anthropic",
)


def _normalize_provider(raw: Any) -> str:
    value = str(raw or "").strip().lower()
    return value if value in SUPPORTED_AI_ASSIST_PROVIDERS else "ollama"


def resolve_ai_assist_config(
    extra: Mapping[str, Any] | None = None,
    prefs: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    """Resolve effective ``{provider, url, model, images}`` from request ``extra`` + ``ui_prefs``.

    Backwards-compatible rule:
    - If ``extra`` specifies an explicit ``provider``, its ``url``/``model`` take precedence.
    - If ``extra`` omits ``provider`` (legacy callers sending ``ollamaUrl``/``ollamaModel``),
      consult ``prefs['aiAssistProvider']``. When that is a non-Ollama provider, prefer
      the configured ``aiAssistProfiles[provider]`` / ``aiAssistUrl`` / ``aiAssistModel``
      rather than leaking Ollama's localhost URL or local model tag to a cloud backend.
    """
    from core.llm_providers import get_registry
    from core.ollama_client import DEFAULT_OLLAMA_URL

    extra_map = extra if isinstance(extra, Mapping) else {}
    prefs_map = prefs if isinstance(prefs, Mapping) else {}

    explicit_provider = str(extra_map.get("provider") or "").strip().lower()
    if explicit_provider in SUPPORTED_AI_ASSIST_PROVIDERS:
        provider = explicit_provider
        extra_scoped = True
    else:
        pref_provider = str(prefs_map.get("aiAssistProvider") or "").strip().lower()
        provider = pref_provider if pref_provider in SUPPORTED_AI_ASSIST_PROVIDERS else "ollama"
        extra_scoped = provider == "ollama"

    raw_images = extra_map.get("images")
    images = (
        [str(img).strip() for img in raw_images if isinstance(img, str) and img.strip()]
        if isinstance(raw_images, (list, tuple))
        else []
    )

    if provider == "ollama":
        url = (
            str(extra_map.get("url") or "").strip()
            or str(prefs_map.get("ollamaUrl") or "").strip()
            or DEFAULT_OLLAMA_URL
        )
        model = (
            str(extra_map.get("model") or "").strip()
            or str(prefs_map.get("ollamaModel") or "").strip()
        )
        return {"provider": "ollama", "url": url, "model": model, "images": images}

    info = get_registry().get_provider(provider).info
    profiles = prefs_map.get("aiAssistProfiles")
    profile = profiles.get(provider) if isinstance(profiles, Mapping) else None
    profile_map = profile if isinstance(profile, Mapping) else {}

    url_candidate = str(extra_map.get("url") or "").strip() if extra_scoped else ""
    if not url_candidate:
        url_candidate = str(profile_map.get("url") or "").strip()
    if not url_candidate and str(prefs_map.get("aiAssistProvider") or "").strip().lower() == provider:
        url_candidate = str(prefs_map.get("aiAssistUrl") or "").strip()
    if not url_candidate or url_candidate.rstrip("/") == DEFAULT_OLLAMA_URL.rstrip("/"):
        url_candidate = info.default_base_url

    model_candidate = str(extra_map.get("model") or "").strip() if extra_scoped else ""
    if not model_candidate:
        model_candidate = str(profile_map.get("model") or "").strip()
    if not model_candidate and str(prefs_map.get("aiAssistProvider") or "").strip().lower() == provider:
        model_candidate = str(prefs_map.get("aiAssistModel") or "").strip()
    if not model_candidate and info.default_models:
        model_candidate = info.default_models[0]

    return {
        "provider": provider,
        "url": url_candidate,
        "model": model_candidate,
        "images": images,
    }


def _postprocess_assist_output(raw_text: str, mode: str) -> str:
    """Apply the same channel stripping & NL/tag normalization as ``OllamaClient.enhance``."""
    from core.ollama_client import (
        NL_MODES,
        _clean_creative_tags,
        _enforce_nl_style,
        _extract_final_nl,
        _format_creative,
        _strip_channels,
    )

    response = _strip_channels(raw_text or "")
    if mode in NL_MODES:
        clean_nl = re.sub(r"^```[a-zA-Z0-9]*\s*", "", response).strip()
        clean_nl = re.sub(r"\s*```\s*$", "", clean_nl).strip().strip('"').strip()
        if not clean_nl:
            raise RuntimeError("AI가 빈 응답을 반환했습니다 (모델 응답 확인 필요)")
        if mode == "creative":
            clean_nl = _clean_creative_tags(clean_nl)
            clean_nl = _format_creative(clean_nl)
        elif mode in ("nl_caption", "nl_scene"):
            clean_nl = _extract_final_nl(clean_nl)
            clean_nl = _enforce_nl_style(clean_nl)
        return clean_nl

    response = re.sub(r"```(?:[a-zA-Z0-9_-]+[ \t]*\r?\n)?([\s\S]*?)```", r"\1", response).strip()
    response = re.sub(r"^\d+[\.\)]\s*", "", response, flags=re.MULTILINE)
    lines = response.replace("\n", ", ").split(",")
    clean = [
        t.strip().strip("-").strip("*").strip('"').strip("'").strip()
        for t in lines
        if t.strip()
    ]
    if not clean:
        raise RuntimeError("AI가 유효한 태그를 반환하지 않았습니다")
    return ", ".join(clean)


class OllamaWorker(QThread):
    finished = pyqtSignal(str)  # JSON {tags, mode}
    error = pyqtSignal(str)

    def __init__(
        self,
        base_url: str,
        model: str,
        tags: str,
        mode: str,
        extra_prompt: str = "",
        parent=None,
        *,
        instruction_feature=None,
        instructions=None,
        resolve_installed: bool = False,
        provider: str = "ollama",
        images: Sequence[str] | None = None,
        api_key: str = "",
        timeout: int = 90,
    ):
        super().__init__(parent)
        from core.ai_assist_instructions import load_instructions, normalize_instructions

        self._provider = _normalize_provider(provider)
        self._base_url = base_url
        self._model = model
        self._tags = tags
        self._mode = mode
        self._extra = extra_prompt
        self._images = [str(img).strip() for img in (images or ()) if isinstance(img, str) and img.strip()]
        self._api_key = (api_key or "").strip()
        self._timeout = max(5, int(timeout or 90))
        self._stop = threading.Event()
        # 설치 모델 대조(/api/tags)를 run() 안에서 — GUI 스레드에서 동기 HTTP 를 하지 않게.
        # 옵트인이라 모델을 직접 넘기는 테스트·호출은 GET 을 보내지 않는다.
        self._resolve_installed = bool(resolve_installed)
        # Snapshot at request creation, not after the worker starts. Settings
        # edits or mutations of a caller's dict cannot change an in-flight job.
        self._instructions = (
            load_instructions()
            if instructions is None
            else normalize_instructions(instructions)
        )
        self._instruction_feature = instruction_feature

    def stop(self) -> None:
        """Signal cooperative cancellation for streaming provider calls."""
        self._stop.set()

    def _run_registry_provider(self) -> str:
        from core.ai_assist_instructions import compose_system_prompt
        from core.chat_store import inline_image_paths
        from core.llm_providers import get_registry
        from core.ollama_client import DEFAULT_OLLAMA_URL, NL_MODES, SYSTEM_PROMPTS

        tags = self._tags
        system = SYSTEM_PROMPTS.get(self._mode, SYSTEM_PROMPTS["expand"])
        system = compose_system_prompt(
            system,
            self._mode,
            self._instructions,
            feature=self._instruction_feature,
        )
        if self._mode == "nl_caption":
            from core.prompt_for_nl import clean_tags_for_nl

            tags = clean_tags_for_nl(tags)
        user_msg = tags
        if self._extra:
            user_msg = f"{self._extra}\n\nCurrent tags: {tags}" if tags else self._extra

        user_turn: dict[str, Any] = {"role": "user", "content": user_msg}
        if self._images:
            user_turn["images"] = list(self._images)
        messages = inline_image_paths([user_turn])

        registry = get_registry()
        backend = registry.get_provider(self._provider)
        model = (self._model or "").strip() or (
            backend.info.default_models[0] if backend.info.default_models else ""
        )
        base_url = (self._base_url or "").strip()
        if not base_url or base_url.rstrip("/") == DEFAULT_OLLAMA_URL.rstrip("/"):
            base_url = backend.info.default_base_url

        is_nl = self._mode in NL_MODES
        options = {
            "temperature": 0.8 if is_nl else 0.7,
            "max_tokens": 1024 if is_nl else 500,
        }
        # Disable thinking on Gemini flash models so short tag/NL replies stay fast;
        # GeminiProvider omits thinkingConfig on 2.5-pro and non-thinking models.
        think = False if self._provider == "gemini" else None

        response = registry.stream_chat(
            self._provider,
            messages,
            model=model,
            base_url=base_url,
            api_key=self._api_key,
            system_prompt=system,
            options=options,
            think=think,
            should_stop=self._stop.is_set,
            timeout=self._timeout,
        )
        if response.stopped or self._stop.is_set():
            raise InterruptedError("AI 어시스트 요청이 취소되었습니다.")
        if not (response.content or "").strip():
            raise RuntimeError(
                f"AI가 빈 응답을 반환했습니다 — 모델 '{model or self._provider}'의 응답을 확인해 주세요."
            )
        return _postprocess_assist_output(response.content, self._mode)

    def run(self):
        try:
            if self._stop.is_set():
                return
            if self._provider == "ollama":
                from core.ollama_client import (
                    DEFAULT_OLLAMA_MODEL,
                    OllamaClient,
                    resolve_installed_model,
                )

                if self._resolve_installed:
                    model = resolve_installed_model(self._base_url, self._model)
                else:
                    model = (self._model or "").strip() or DEFAULT_OLLAMA_MODEL
                client = OllamaClient(self._base_url, model)
                result = client.enhance(
                    self._tags,
                    self._mode,
                    self._extra,
                    instructions=self._instructions,
                    instruction_feature=self._instruction_feature,
                )
            else:
                result = self._run_registry_provider()
            if self._stop.is_set():
                return
            self.finished.emit(json.dumps({"tags": result, "mode": self._mode}, ensure_ascii=False))
        except InterruptedError as exc:
            self.error.emit(str(exc))
        except Exception as exc:
            from core.error_handler import sanitize_for_ui
            from core.secrets_store import redact_secrets

            secrets = (self._api_key,) if self._api_key else ()
            safe = sanitize_for_ui(redact_secrets(exc, extra_secrets=secrets), 2000)
            self.error.emit(safe)


def detach_result_signals(worker) -> None:
    """교체되는 이전 워커의 결과 연결만 끊고 스트리밍 취소 신호를 보낸다.

    진행 중인 동기 Ollama HTTP 는 취소할 수 없고, run() 만 오버라이드한 QThread 에 quit() 은
    효과가 없으며 wait() 은 GUI 스레드만 막는다. 인자 없는 ``QObject.disconnect()`` 는 스레드
    종료 뒤 정리(:func:`release_when_done`) 연결까지 끊으므로 쓰지 않는다. 연결이 없으면 TypeError 가 난다.
    """
    if worker is None:
        return
    if getattr(worker, "_provider", "ollama") != "ollama" and hasattr(worker, "stop") and callable(worker.stop):
        try:
            worker.stop()
        except Exception:
            pass
    for signal in (worker.finished, worker.error):
        try:
            signal.disconnect()
        except (TypeError, RuntimeError):
            pass


def release_when_done(worker, owner, attr: str) -> None:
    """스레드가 실제로 끝나면(QThread 기본 finished) ``owner.attr`` 참조를 비우고 deleteLater.

    ``OllamaWorker.finished`` 는 run() 안에서 쏘는 결과 시그널이라 여기에 deleteLater 를 걸면
    스레드가 아직 도는 중에 지워질 수 있다 — 그래서 가려진 기본 시그널을 명시적으로 꺼내 쓴다.
    참조를 먼저 비워야 다음 요청의 isRunning() 이 지워진 객체를 건드리지 않는다.
    """
    def _cleanup():
        if getattr(owner, attr, None) is worker:
            setattr(owner, attr, None)
        worker.deleteLater()

    QThread.finished.__get__(worker, QThread).connect(_cleanup)
