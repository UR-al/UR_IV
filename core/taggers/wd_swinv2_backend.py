"""Isolated CPU-only WD 1.4 SwinV2 / WD v3 ONNX tagger backend (0 VRAM)."""

from __future__ import annotations

import csv
import os
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image

from core.taggers.base import (
    DEFAULT_MAX_CPU_THREADS,
    TaggerBackend,
    TaggerError,
    TaggerModelNotFoundError,
    TaggerResult,
    TaggerTag,
    TaggerValidationError,
    close_onnx_session,
    create_cpu_onnx_session,
    default_tagger_roots,
    hf_snapshot_candidates,
    open_rgb_on_white,
    pad_to_white_square,
    sigmoid,
    unique_paths,
)


WD_DEFAULT_SIZE = 448
WD_REQUIRED_FILES = ("model.onnx", "selected_tags.csv")

WD_LOCAL_DIR_NAMES = (
    "wd-v1-4-swinv2-tagger-v2",
    "wd-swinv2-tagger-v3",
    "wd_swinv2",
    "wd-eva02-large-tagger-v3",
    "wd-vit-tagger-v3",
    "wd-convnext-tagger-v3",
)
WD_LOCAL_PREFIXES = ("wd-v1-4", "wd-swinv2", "wd_swinv2", "wd-eva02", "wd-vit", "wd-convnext")
WD_HF_CACHE_NAMES = (
    "models--SmilingWolf--wd-v1-4-swinv2-tagger-v2",
    "models--SmilingWolf--wd-swinv2-tagger-v3",
    "models--SmilingWolf--wd-eva02-large-tagger-v3",
    "models--SmilingWolf--wd-vit-tagger-v3",
    "models--SmilingWolf--wd-convnext-tagger-v3",
)

_WD_CATEGORY_MAP: dict[int, str] = {
    0: "general",
    1: "artist",
    3: "copyright",
    4: "character",
    5: "meta",
    9: "rating",
}


@dataclass(frozen=True)
class _WDTagRecord:
    name: str
    category: str


def _parse_wd_category(raw: str) -> str:
    value = str(raw or "").strip().lower()
    if value in {"general", "character", "rating", "copyright", "artist", "meta"}:
        return value
    try:
        cat_id = int(float(value))
    except ValueError as exc:
        raise TaggerValidationError(f"알 수 없는 WD 태그 카테고리입니다: {raw!r}") from exc
    return _WD_CATEGORY_MAP.get(cat_id, "general")


def load_wd_selected_tags(csv_path: Path) -> tuple[_WDTagRecord, ...]:
    """Load SmilingWolf ``selected_tags.csv`` (``tag_id,name,category,count``)."""
    try:
        with csv_path.open("r", encoding="utf-8-sig", newline="") as handle:
            reader = csv.DictReader(handle)
            fields = {f.strip() for f in (reader.fieldnames or []) if f}
            if not {"name", "category"}.issubset(fields):
                raise TaggerValidationError(
                    "WD selected_tags.csv에 필수 컬럼(name, category)이 없습니다."
                )
            records: list[_WDTagRecord] = []
            for row_num, row in enumerate(reader, start=2):
                name = (row.get("name") or "").strip()
                if not name:
                    raise TaggerValidationError(
                        f"WD selected_tags.csv {row_num}행의 태그 이름이 비어 있습니다."
                    )
                category = _parse_wd_category(row.get("category") or "")
                records.append(_WDTagRecord(name=name, category=category))
    except TaggerValidationError:
        raise
    except OSError as exc:
        raise TaggerValidationError(f"selected_tags.csv를 읽지 못했습니다: {exc}") from exc

    if not records:
        raise TaggerValidationError("WD selected_tags.csv에 태그가 없습니다.")
    return tuple(records)


def preprocess_wd_image(
    image_path: str | os.PathLike[str],
    *,
    size: int = WD_DEFAULT_SIZE,
    layout: str = "NHWC",
) -> np.ndarray:
    """Apply SmilingWolf WD1.4/v3 preprocessing (white square pad, BGR float32 0..255)."""
    rgb = open_rgb_on_white(image_path)
    squared = pad_to_white_square(rgb)
    resized = squared.resize((size, size), Image.Resampling.BICUBIC)
    arr = np.asarray(resized, dtype=np.float32)
    # SmilingWolf WD models expect BGR channel order in 0..255 float32.
    bgr = arr[:, :, ::-1].copy()
    if layout.upper() == "NCHW":
        return np.transpose(bgr, (2, 0, 1))[None, ...].astype(np.float32, copy=False)
    return bgr[None, ...].astype(np.float32, copy=False)


def _infer_input_spec(session: Any) -> tuple[str, int, str]:
    inputs = session.get_inputs()
    if not inputs:
        raise TaggerError("WD ONNX 모델에 입력 텐서가 없습니다.")
    inp = inputs[0]
    name = str(inp.name)
    shape = getattr(inp, "shape", None) or ()
    size = WD_DEFAULT_SIZE
    layout = "NHWC"
    if len(shape) == 4:
        if shape[1] == 3 and isinstance(shape[2], int) and shape[2] > 0:
            layout = "NCHW"
            size = int(shape[2])
        elif shape[3] == 3 and isinstance(shape[1], int) and shape[1] > 0:
            layout = "NHWC"
            size = int(shape[1])
    return name, size, layout


def _missing_wd_files(folder: Path) -> tuple[str, ...]:
    return tuple(name for name in WD_REQUIRED_FILES if not (folder / name).is_file())


class WDSwinV2Backend(TaggerBackend):
    """Isolated CPU-only ONNX backend for WD 1.4 SwinV2 and compatible WD v3 models."""

    name = "wd_swinv2"
    label = "WD 1.4 SwinV2 Tagger (CPU)"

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
        self._session: Any = None
        self._model_dir: Path | None = None
        self._records: tuple[_WDTagRecord, ...] | None = None

    def discover_model(
        self,
        model_dir: str | os.PathLike[str] | None = None,
        *,
        search_roots: Iterable[str | os.PathLike[str]] | None = None,
    ) -> Path:
        explicit = model_dir if model_dir is not None else self._configured_model_dir
        if explicit is not None and str(explicit).strip():
            folder = Path(explicit).expanduser()
            missing = _missing_wd_files(folder)
            if missing:
                raise TaggerValidationError(
                    f"WD SwinV2 모델 폴더가 불완전합니다: {folder} (누락: {', '.join(missing)})"
                )
            return folder.resolve()

        roots = (
            unique_paths(search_roots)
            if search_roots is not None
            else unique_paths(self._search_roots)
            if self._search_roots is not None
            else default_tagger_roots()
        )
        searched: list[str] = []
        for root in roots:
            for candidate in hf_snapshot_candidates(
                root,
                local_dir_names=WD_LOCAL_DIR_NAMES,
                local_prefixes=WD_LOCAL_PREFIXES,
                hf_cache_names=WD_HF_CACHE_NAMES,
            ):
                searched.append(str(candidate))
                if not _missing_wd_files(candidate):
                    return candidate.resolve()

        raise TaggerModelNotFoundError(
            "WD SwinV2 태거 모델(model.onnx, selected_tags.csv)을 찾지 못했습니다. "
            "Editor_models/wd-v1-4-swinv2-tagger-v2 또는 models/taggers/ 에 배치해 주세요."
        )

    def _get_records(self, model_dir: Path) -> tuple[_WDTagRecord, ...]:
        if self._records is None or self._model_dir != model_dir:
            self._records = load_wd_selected_tags(model_dir / "selected_tags.csv")
            self._model_dir = model_dir
        return self._records

    def _open_session(self, model_dir: Path) -> Any:
        if self._session is not None:
            return self._session
        model_path = (model_dir / "model.onnx").resolve()
        if self._session_factory is not None:
            self._session = self._session_factory(model_path)
        else:
            self._session = create_cpu_onnx_session(
                model_path,
                max_cpu_threads=self._max_cpu_threads,
            )
        return self._session

    def unload_session(self) -> bool:
        if self._session is None:
            return False
        session = self._session
        self._session = None
        close_onnx_session(session)
        return True

    def tag_image(
        self,
        image_path: str | os.PathLike[str],
        *,
        device: str = "cpu",
        unload_after: bool = True,
        general_threshold: float = 0.35,
        character_threshold: float = 0.85,
        rating_threshold: float = 0.50,
        include_characters: bool = False,
        include_rating: bool = False,
        max_tags: int | None = None,
        **_extra: Any,
    ) -> TaggerResult:
        # WD backend is strictly isolated to CPU (0 VRAM).
        _ = device
        model_dir = self.discover_model()
        records = self._get_records(model_dir)

        try:
            session = self._open_session(model_dir)
            input_name, size, layout = _infer_input_spec(session)
            tensor = preprocess_wd_image(image_path, size=size, layout=layout)
            outputs = session.run(None, {input_name: tensor})
            if not outputs:
                raise TaggerError("WD ONNX 추론 출력이 비어 있습니다.")
            scores = np.asarray(outputs[0], dtype=np.float32).reshape(-1)
            if scores.size != len(records):
                raise TaggerValidationError(
                    f"WD 출력 크기({scores.size})가 selected_tags.csv({len(records)})와 일치하지 않습니다."
                )
            if np.any(scores < 0.0) or np.any(scores > 1.0):
                scores = sigmoid(scores)
        finally:
            if unload_after:
                self.unload_session()

        thresholds = {
            "general": float(general_threshold),
            "character": float(character_threshold),
            "rating": float(rating_threshold),
            "copyright": float(general_threshold),
            "artist": float(general_threshold),
            "meta": float(general_threshold),
        }
        selected: list[TaggerTag] = []
        for record, score_val in zip(records, scores, strict=True):
            if record.category == "character" and not include_characters:
                continue
            if record.category == "rating" and not include_rating:
                continue
            score = float(score_val)
            if score >= thresholds.get(record.category, float(general_threshold)):
                selected.append(TaggerTag(name=record.name, score=score, category=record.category))

        selected.sort(key=lambda item: item.score, reverse=True)
        if max_tags is not None and max_tags > 0:
            selected = selected[: int(max_tags)]

        return TaggerResult(
            tagger=self.name,
            tags=tuple(selected),
            model_dir=str(model_dir),
            device="cpu",
            unloaded=bool(unload_after),
        )


__all__ = [
    "WD_DEFAULT_SIZE",
    "WD_HF_CACHE_NAMES",
    "WD_LOCAL_DIR_NAMES",
    "WD_REQUIRED_FILES",
    "WDSwinV2Backend",
    "load_wd_selected_tags",
    "preprocess_wd_image",
]
