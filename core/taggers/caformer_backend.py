"""CAFormer S18 DBv4 pluggable tagger backend (CPU default + explicit VRAM unload)."""

from __future__ import annotations

import os
from collections.abc import Callable, Iterable, Mapping
from pathlib import Path
from typing import Any

from core.image_captioning import (
    CAFORMER_CACHE_NAME,
    CAFormerOptions,
    CAFormerTagger,
    ModelDiscoveryError,
    ModelValidationError,
    discover_caformer_model,
    missing_caformer_files,
)
from core.taggers.base import (
    DEFAULT_MAX_CPU_THREADS,
    TaggerBackend,
    TaggerModelNotFoundError,
    TaggerResult,
    TaggerTag,
    TaggerValidationError,
    default_tagger_roots,
    hf_snapshot_candidates,
    unique_paths,
)


_LOCAL_DIR_NAMES = (
    "caformer_s18.dbv4-full",
    "caformer-s18",
    "caformer",
)
_LOCAL_PREFIXES = ("caformer",)


class CAFormerBackend(TaggerBackend):
    """Wraps :class:`core.image_captioning.CAFormerTagger` with CPU default & auto-unload."""

    name = "caformer"
    label = "CAFormer S18 (DBv4)"

    def __init__(
        self,
        model_dir: str | os.PathLike[str] | None = None,
        *,
        search_roots: Iterable[str | os.PathLike[str]] | None = None,
        session_factory: Callable[[Path], Any] | None = None,
        max_cpu_threads: int = DEFAULT_MAX_CPU_THREADS,
    ) -> None:
        self._configured_model_dir = model_dir
        self._search_roots = tuple(search_roots) if search_roots is not None else None
        self._session_factory = session_factory
        self._max_cpu_threads = max(1, min(DEFAULT_MAX_CPU_THREADS, int(max_cpu_threads)))
        self._tagger: CAFormerTagger | None = None

    def discover_model(
        self,
        model_dir: str | os.PathLike[str] | None = None,
        *,
        search_roots: Iterable[str | os.PathLike[str]] | None = None,
    ) -> Path:
        explicit = model_dir if model_dir is not None else self._configured_model_dir
        if explicit is not None and str(explicit).strip():
            try:
                return discover_caformer_model(explicit)
            except ModelValidationError as exc:
                raise TaggerValidationError(str(exc)) from exc
            except ModelDiscoveryError as exc:
                raise TaggerModelNotFoundError(str(exc)) from exc

        roots = (
            unique_paths(search_roots)
            if search_roots is not None
            else unique_paths(self._search_roots)
            if self._search_roots is not None
            else default_tagger_roots()
        )
        for root in roots:
            for candidate in hf_snapshot_candidates(
                root,
                local_dir_names=_LOCAL_DIR_NAMES,
                local_prefixes=_LOCAL_PREFIXES,
                hf_cache_names=(CAFORMER_CACHE_NAME,),
            ):
                if not missing_caformer_files(candidate):
                    return candidate.resolve()

        try:
            return discover_caformer_model(cache_roots=roots)
        except ModelDiscoveryError as exc:
            raise TaggerModelNotFoundError(str(exc)) from exc

    def _build_tagger(self, resolved_dir: Path, *, device: str) -> CAFormerTagger:
        if (
            self._tagger is not None
            and self._tagger.device == device
            and self._tagger._configured_model_dir == resolved_dir
        ):
            return self._tagger
        if self._tagger is not None:
            self._tagger.unload_session()
        self._tagger = CAFormerTagger(
            resolved_dir,
            session_factory=self._session_factory,
            device=device,
            max_cpu_threads=self._max_cpu_threads,
            unload_after=False,
        )
        return self._tagger

    def tag_image(
        self,
        image_path: str | os.PathLike[str],
        *,
        device: str = "cpu",
        unload_after: bool = True,
        options: CAFormerOptions | Mapping[str, Any] | None = None,
        include_characters: bool | None = None,
        include_rating: bool | None = None,
        threshold_mode: str | None = None,
        general_threshold: float | None = None,
        character_threshold: float | None = None,
        rating_threshold: float | None = None,
        max_tags: int | None = None,
        **_extra: Any,
    ) -> TaggerResult:
        resolved = self.discover_model()
        normalized_device = str(device or "cpu").strip().lower()
        tagger = self._build_tagger(resolved, device=normalized_device)

        if isinstance(options, CAFormerOptions):
            opts = options
        else:
            raw_opts: dict[str, Any] = dict(options or {})
            if include_characters is not None:
                raw_opts["include_characters"] = bool(include_characters)
            if include_rating is not None:
                raw_opts["include_rating"] = bool(include_rating)
            if threshold_mode is not None:
                raw_opts["threshold_mode"] = threshold_mode
            if general_threshold is not None:
                raw_opts["general_threshold"] = float(general_threshold)
            if character_threshold is not None:
                raw_opts["character_threshold"] = float(character_threshold)
            if rating_threshold is not None:
                raw_opts["rating_threshold"] = float(rating_threshold)
            opts = CAFormerOptions.from_mapping(raw_opts)

        try:
            predictions = tagger.tag_image(image_path, opts, unload_after=unload_after)
        finally:
            if unload_after:
                tagger.unload_session()

        tags = [
            TaggerTag(name=pred.name, score=pred.score, category=pred.category)
            for pred in predictions
        ]
        if max_tags is not None and max_tags > 0:
            tags = tags[: int(max_tags)]
        return TaggerResult(
            tagger=self.name,
            tags=tuple(tags),
            model_dir=str(resolved),
            device=normalized_device,
            unloaded=bool(unload_after),
        )

    def unload_session(self) -> bool:
        evicted = False
        if self._tagger is not None:
            evicted = bool(self._tagger.unload_session())
        evicted = bool(CAFormerTagger.unload_all_sessions()) or evicted
        return evicted


__all__ = ["CAFormerBackend"]
