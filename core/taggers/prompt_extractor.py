"""End-to-end image-to-generation-prompt extraction pipeline (Tagger + Schema-Hardened LLM)."""

from __future__ import annotations

import os
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass, field
from functools import partial
from pathlib import Path
from typing import Any

from core.llm_providers.base import StopCallback, TokenCallback
from core.llm_providers.registry import (
    ProviderRegistry,
    get_registry,
    normalize_extraction_family,
)
from core.taggers.base import TaggerBackend, TaggerResult, TaggerTag
from core.taggers.caformer_backend import CAFormerBackend
from core.taggers.pixai_backend import PixAITaggerBackend
from core.taggers.wd_swinv2_backend import WDSwinV2Backend


ProgressCallback = Callable[[dict[str, Any]], None]

TAGGER_FACTORIES: dict[str, type[TaggerBackend]] = {
    "pixai": PixAITaggerBackend,
    "wd_swinv2": WDSwinV2Backend,
    "caformer": CAFormerBackend,
}

SUPPORTED_TAGGER_IDS: tuple[str, ...] = ("pixai", "wd_swinv2", "caformer")
SUPPORTED_EXTRACT_MODES: tuple[str, ...] = ("fast", "detailed")


def get_tagger(tagger_id: str = "pixai", **kwargs: Any) -> TaggerBackend:
    """Instantiate a registered pluggable tagger backend by id."""
    key = str(tagger_id or "pixai").strip().lower()
    factory = TAGGER_FACTORIES.get(key)
    if factory is None:
        supported = ", ".join(SUPPORTED_TAGGER_IDS)
        raise ValueError(f"지원하지 않는 태거 백엔드입니다: {tagger_id!r} (지원: {supported})")
    return factory(**kwargs)


def list_taggers(
    *,
    search_roots: Iterable[str | os.PathLike[str]] | None = None,
) -> list[dict[str, Any]]:
    """Return metadata and local model availability for all registered taggers."""
    items: list[dict[str, Any]] = []
    for tagger_id in SUPPORTED_TAGGER_IDS:
        backend = TAGGER_FACTORIES[tagger_id](search_roots=search_roots)
        model_dir = ""
        available = False
        try:
            model_dir = str(backend.discover_model(search_roots=search_roots))
            available = True
        except Exception:
            available = False
        items.append(
            {
                "id": backend.name,
                "label": backend.label,
                "available": available,
                "modelDir": model_dir,
            }
        )
    return items


@dataclass(frozen=True)
class PromptExtractionResult:
    """Structured result of :func:`extract_generation_prompt`."""

    ok: bool
    target_family: str
    mode: str
    tagger: str
    provider: str
    model: str
    prompt: str = ""
    negative_prompt: str = ""
    structured: dict[str, Any] = field(default_factory=dict)
    tags: tuple[TaggerTag, ...] = field(default_factory=tuple)
    thinking: str = ""
    stopped: bool = False
    device: str = "cpu"

    @property
    def tag_text(self) -> str:
        return ", ".join(tag.name for tag in self.tags)

    def to_dict(self) -> dict[str, Any]:
        return {
            "ok": self.ok,
            "stopped": self.stopped,
            "targetFamily": self.target_family,
            "mode": self.mode,
            "tagger": self.tagger,
            "provider": self.provider,
            "model": self.model,
            "prompt": self.prompt,
            "negativePrompt": self.negative_prompt,
            "structured": dict(self.structured),
            "tags": [tag.to_dict() for tag in self.tags],
            "tagText": self.tag_text,
            "thinking": self.thinking,
            "device": self.device,
        }


def extract_generation_prompt(
    image_path: str | os.PathLike[str],
    target_family: str,
    *,
    tagger_id: str = "pixai",
    mode: str = "fast",
    provider: str = "ollama",
    model: str = "",
    base_url: str = "",
    api_key: str = "",
    instruction: str = "",
    device: str = "cpu",
    tagger: TaggerBackend | None = None,
    tagger_options: Mapping[str, Any] | None = None,
    llm_registry: ProviderRegistry | None = None,
    on_progress: ProgressCallback | None = None,
    on_token: TokenCallback | None = None,
    on_thinking: TokenCallback | None = None,
    should_stop: StopCallback | None = None,
    timeout: int = 180,
) -> PromptExtractionResult:
    """Extract a target-model generation prompt from an image via Tagger + LLM.

    Stages reported through ``on_progress``:
    1. ``prepare`` — ``모델 준비``
    2. ``tagging`` — ``이미지 태그 분석``
    3. ``writing`` — ``프롬프트 작성``
    4. ``complete`` — ``완료`` (or ``stopped`` — ``중지됨`` on cancellation)
    """
    family = normalize_extraction_family(target_family)
    normalized_mode = str(mode or "fast").strip().lower()
    if normalized_mode not in SUPPORTED_EXTRACT_MODES:
        raise ValueError(
            f"추출 모드는 'fast' 또는 'detailed' 여야 합니다: {mode!r}"
        )

    source = Path(image_path).expanduser()
    if not source.is_file():
        raise FileNotFoundError(f"프롬프트 추출 대상 이미지를 찾을 수 없습니다: {source}")

    registry = llm_registry or get_registry()
    stopped = lambda: should_stop is not None and bool(should_stop())

    def emit(stage: str, label: str, percent: int, **extra: Any) -> None:
        if on_progress is not None:
            on_progress({"stage": stage, "label": label, "percent": percent, **extra})

    def make_stopped(
        *,
        active_name: str,
        tags: tuple[TaggerTag, ...] = (),
        thinking: str = "",
    ) -> PromptExtractionResult:
        emit("stopped", "중지됨", 0)
        return PromptExtractionResult(
            ok=False,
            target_family=family,
            mode=normalized_mode,
            tagger=active_name,
            provider=provider,
            model=model,
            tags=tags,
            thinking=thinking,
            stopped=True,
            device=device,
        )

    vision_only = tagger_id == "vlm"
    active_name = "vlm" if vision_only else getattr(tagger, "name", tagger_id)

    if stopped():
        return make_stopped(active_name=active_name)

    # Stage 1: Prepare tagger model and verify availability before tagging.
    emit("prepare", "모델 준비", 10, tagger=active_name, targetFamily=family)
    tag_result = TaggerResult(tagger=active_name, device=device)
    if vision_only:
        emit("tagging", "이미지 분석", 40, tagger=active_name)
    else:
        active_tagger = tagger if tagger is not None else get_tagger(tagger_id)
        active_tagger.discover_model()
        if stopped():
            return make_stopped(active_name=active_name)

        emit("tagging", "이미지 태그 분석", 40, tagger=active_name)
        tag_kwargs = dict(tagger_options or {})
        tag_kwargs.pop("device", None)
        tag_kwargs.pop("unload_after", None)
        try:
            tag_result = active_tagger.tag_image(source, device=device, unload_after=True, **tag_kwargs)
        finally:
            try:
                active_tagger.unload_session()
            except Exception:
                pass

    if stopped():
        return make_stopped(active_name=active_name, tags=tag_result.tags)

    writing = False

    def start_writing():
        nonlocal writing
        if not writing and not stopped():
            writing = True
            emit("writing", "프롬프트 작성", 75, provider=provider,
                 targetFamily=family, tagCount=len(tag_result.tags))

    def forward_vision_delta(callback, piece):
        start_writing()
        if callback is not None:
            callback(piece)

    if not vision_only:
        start_writing()
    include_image = vision_only or normalized_mode == "detailed"
    llm_result = registry.extract_prompt_with_llm(
        provider,
        target_family=family,
        tags=[tag.name for tag in tag_result.tags],
        image_path=source if include_image else None,
        include_image=include_image,
        instruction=instruction,
        model=model,
        base_url=base_url,
        api_key=api_key,
        on_token=partial(forward_vision_delta, on_token) if vision_only else on_token,
        on_thinking=partial(forward_vision_delta, on_thinking) if vision_only else on_thinking,
        should_stop=should_stop,
        timeout=timeout,
    )

    if llm_result.get("stopped") or stopped():
        return make_stopped(
            active_name=active_name,
            tags=tag_result.tags,
            thinking=str(llm_result.get("thinking") or ""),
        )

    start_writing()  # A provider can return a final response without incremental deltas.
    emit("complete", "완료", 100, targetFamily=family)
    return PromptExtractionResult(
        ok=True,
        target_family=family,
        mode=normalized_mode,
        tagger=active_name,
        provider=str(llm_result.get("provider") or provider),
        model=str(llm_result.get("model") or model),
        prompt=str(llm_result.get("prompt") or ""),
        negative_prompt=str(llm_result.get("negative_prompt") or ""),
        structured=dict(llm_result.get("data") or {}),
        tags=tag_result.tags,
        thinking=str(llm_result.get("thinking") or ""),
        stopped=False,
        device=tag_result.device,
    )


__all__ = [
    "ProgressCallback",
    "PromptExtractionResult",
    "SUPPORTED_EXTRACT_MODES",
    "SUPPORTED_TAGGER_IDS",
    "TAGGER_FACTORIES",
    "extract_generation_prompt",
    "get_tagger",
    "list_taggers",
]
