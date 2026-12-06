"""PixAI Tagger v0.9 (``pixai-labs/pixai-tagger-v0.9``) CPU-only ONNX backend."""

from __future__ import annotations

import csv
import json
import os
from collections.abc import Callable, Iterable, Mapping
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
    sigmoid,
    unique_paths,
)


PIXAI_REPO_ID = "pixai-labs/pixai-tagger-v0.9"
PIXAI_DEFAULT_SIZE = 448
PIXAI_LOCAL_DIR_NAMES = (
    "pixai-tagger-v0.9",
    "pixai_tagger_v0.9",
    "pixai-v0.9",
    "pixai",
)
PIXAI_LOCAL_PREFIXES = ("pixai",)
PIXAI_HF_CACHE_NAMES = ("models--pixai-labs--pixai-tagger-v0.9",)

PIXAI_ONNX_CANDIDATES = ("model.onnx", "pixai-tagger-v0.9.onnx")
PIXAI_METADATA_CANDIDATES = ("tags_v0.9_13k.json", "tag_mapping.json", "selected_tags.csv")

_PIXAI_CATEGORY_BY_ID: dict[int, str] = {
    0: "general",
    1: "artist",
    3: "copyright",
    4: "character",
    5: "meta",
    9: "rating",
}


@dataclass(frozen=True)
class _PixAITagRecord:
    name: str
    category: str


def _normalize_pixai_category(raw: Any) -> str:
    value = str(raw or "").strip().lower()
    if value in {"general", "character", "copyright", "rating", "artist", "meta"}:
        return value
    if value in {"ip", "series", "franchise"}:
        return "copyright"
    if value in {"char", "characters"}:
        return "character"
    if value in {"gen", "tag"}:
        return "general"
    try:
        cat_id = int(float(value))
        return _PIXAI_CATEGORY_BY_ID.get(cat_id, "general")
    except ValueError:
        return "general"


def find_pixai_artifacts(folder: Path) -> tuple[Path | None, Path | None]:
    """Return ``(onnx_path, metadata_path)`` if present in ``folder``."""
    if not folder.is_dir():
        return None, None
    onnx_path: Path | None = None
    for name in PIXAI_ONNX_CANDIDATES:
        candidate = folder / name
        if candidate.is_file():
            onnx_path = candidate
            break
    if onnx_path is None:
        onnx_files = sorted(p for p in folder.iterdir() if p.is_file() and p.suffix.lower() == ".onnx")
        if len(onnx_files) == 1:
            onnx_path = onnx_files[0]

    meta_path: Path | None = None
    for name in PIXAI_METADATA_CANDIDATES:
        candidate = folder / name
        if candidate.is_file():
            meta_path = candidate
            break
    return onnx_path, meta_path


def _load_pixai_csv(csv_path: Path) -> tuple[_PixAITagRecord, ...]:
    try:
        with csv_path.open("r", encoding="utf-8-sig", newline="") as handle:
            reader = csv.DictReader(handle)
            fields = {f.strip() for f in (reader.fieldnames or []) if f}
            if "name" not in fields:
                raise TaggerValidationError("PixAI selected_tags.csv에 'name' 컬럼이 없습니다.")
            records: list[_PixAITagRecord] = []
            for row_num, row in enumerate(reader, start=2):
                name = (row.get("name") or "").strip()
                if not name:
                    raise TaggerValidationError(
                        f"PixAI selected_tags.csv {row_num}행의 태그 이름이 비어 있습니다."
                    )
                category = _normalize_pixai_category(row.get("category", "general"))
                records.append(_PixAITagRecord(name=name, category=category))
    except TaggerValidationError:
        raise
    except OSError as exc:
        raise TaggerValidationError(f"PixAI CSV 파일을 읽지 못했습니다: {exc}") from exc

    if not records:
        raise TaggerValidationError("PixAI selected_tags.csv에 태그가 없습니다.")
    return tuple(records)


def _load_pixai_json(json_path: Path) -> tuple[_PixAITagRecord, ...]:
    try:
        raw = json.loads(json_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise TaggerValidationError(f"PixAI 태그 JSON을 읽지 못했습니다: {exc}") from exc

    # Format 1: Official tags_v0.9_13k.json -> {"tag_map": {name: idx}, "tag_split": {...}}
    if isinstance(raw, Mapping) and isinstance(raw.get("tag_map"), Mapping):
        tag_map = raw["tag_map"]
        split = raw.get("tag_split") if isinstance(raw.get("tag_split"), Mapping) else {}
        gen_count = int(split.get("gen_tag_count", len(tag_map)) or 0)
        char_count = int(split.get("character_tag_count", 0) or 0)
        explicit_cats = (
            raw.get("tag_categories")
            if isinstance(raw.get("tag_categories"), Mapping)
            else {}
        )
        indexed: dict[int, _PixAITagRecord] = {}
        for name, raw_idx in tag_map.items():
            if not isinstance(name, str) or not name.strip():
                continue
            idx = int(raw_idx)
            if name in explicit_cats:
                category = _normalize_pixai_category(explicit_cats[name])
            elif idx < gen_count:
                category = "general"
            elif idx < gen_count + char_count:
                category = "character"
            else:
                category = "copyright"
            indexed[idx] = _PixAITagRecord(name=name.strip(), category=category)
        if not indexed:
            raise TaggerValidationError("PixAI tag_map에 유효한 태그가 없습니다.")
        max_idx = max(indexed)
        if len(indexed) != max_idx + 1:
            raise TaggerValidationError("PixAI tag_map 인덱스가 연속적이지 않습니다.")
        return tuple(indexed[i] for i in range(max_idx + 1))

    # Format 2: {"tags": [{"name": ..., "category": ...}, ...]}
    if isinstance(raw, Mapping) and isinstance(raw.get("tags"), list):
        records: list[_PixAITagRecord] = []
        for entry in raw["tags"]:
            if isinstance(entry, str) and entry.strip():
                records.append(_PixAITagRecord(name=entry.strip(), category="general"))
            elif isinstance(entry, Mapping) and str(entry.get("name") or "").strip():
                records.append(
                    _PixAITagRecord(
                        name=str(entry["name"]).strip(),
                        category=_normalize_pixai_category(entry.get("category", "general")),
                    )
                )
        if not records:
            raise TaggerValidationError("PixAI tags 목록이 비어 있습니다.")
        return tuple(records)

    # Format 3: Category-keyed {"general": [... or {tag: idx}], "character": [...], "copyright": [...]}
    if isinstance(raw, Mapping) and any(k in raw for k in ("general", "character", "copyright")):
        indexed_cat: dict[int, _PixAITagRecord] = {}
        ordered_cat: list[_PixAITagRecord] = []
        for cat in ("general", "character", "copyright", "rating"):
            bucket = raw.get(cat)
            if isinstance(bucket, Mapping):
                for name, raw_idx in bucket.items():
                    if isinstance(name, str) and name.strip():
                        indexed_cat[int(raw_idx)] = _PixAITagRecord(name=name.strip(), category=cat)
            elif isinstance(bucket, list):
                for entry in bucket:
                    if isinstance(entry, str) and entry.strip():
                        ordered_cat.append(_PixAITagRecord(name=entry.strip(), category=cat))
                    elif isinstance(entry, Mapping) and str(entry.get("name") or "").strip():
                        ordered_cat.append(
                            _PixAITagRecord(name=str(entry["name"]).strip(), category=cat)
                        )
        if indexed_cat:
            return tuple(indexed_cat[i] for i in sorted(indexed_cat))
        if ordered_cat:
            return tuple(ordered_cat)

    # Format 4: Index-keyed {"0": {"name": ..., "category": ...}} or {"0": "1girl"}
    if isinstance(raw, Mapping) and raw and all(str(k).isdigit() for k in raw.keys()):
        records_by_idx: list[_PixAITagRecord] = []
        for key in sorted(raw.keys(), key=lambda item: int(str(item))):
            val = raw[key]
            if isinstance(val, str) and val.strip():
                records_by_idx.append(_PixAITagRecord(name=val.strip(), category="general"))
            elif isinstance(val, Mapping) and str(val.get("name") or "").strip():
                records_by_idx.append(
                    _PixAITagRecord(
                        name=str(val["name"]).strip(),
                        category=_normalize_pixai_category(val.get("category", "general")),
                    )
                )
        if records_by_idx:
            return tuple(records_by_idx)

    # Format 5: Plain JSON list
    if isinstance(raw, list) and raw:
        plain_records: list[_PixAITagRecord] = []
        for entry in raw:
            if isinstance(entry, str) and entry.strip():
                plain_records.append(_PixAITagRecord(name=entry.strip(), category="general"))
            elif isinstance(entry, Mapping) and str(entry.get("name") or "").strip():
                plain_records.append(
                    _PixAITagRecord(
                        name=str(entry["name"]).strip(),
                        category=_normalize_pixai_category(entry.get("category", "general")),
                    )
                )
        if plain_records:
            return tuple(plain_records)

    raise TaggerValidationError(f"지원하지 않는 PixAI 태그 메타데이터 형식입니다: {json_path.name}")


def load_pixai_tag_records(metadata_path: Path) -> tuple[_PixAITagRecord, ...]:
    """Load PixAI tag metadata from ``tags_v0.9_13k.json``, ``tag_mapping.json``, or CSV."""
    if metadata_path.suffix.lower() == ".csv":
        return _load_pixai_csv(metadata_path)
    return _load_pixai_json(metadata_path)


def preprocess_pixai_image(
    image_path: str | os.PathLike[str],
    *,
    size: int = PIXAI_DEFAULT_SIZE,
    layout: str = "NCHW",
) -> np.ndarray:
    """Apply PixAI v0.9 Eva02 preprocessing: 448x448 RGB normalized to ``[-1, 1]``."""
    rgb = open_rgb_on_white(image_path)
    resized = rgb.resize((size, size), Image.Resampling.BICUBIC)
    arr = np.asarray(resized, dtype=np.float32) / np.float32(255.0)
    # Eva02 / PixAI v0.9 normalization: mean=(0.5, 0.5, 0.5), std=(0.5, 0.5, 0.5) -> [-1, 1]
    arr = (arr - np.float32(0.5)) / np.float32(0.5)
    if layout.upper() == "NHWC":
        return arr[None, ...].astype(np.float32, copy=False)
    return np.transpose(arr, (2, 0, 1))[None, ...].astype(np.float32, copy=False)


def _infer_pixai_input_spec(session: Any) -> tuple[str, int, str]:
    inputs = session.get_inputs()
    if not inputs:
        raise TaggerError("PixAI ONNX 모델에 입력 텐서가 없습니다.")
    inp = inputs[0]
    name = str(inp.name)
    shape = getattr(inp, "shape", None) or ()
    size = PIXAI_DEFAULT_SIZE
    layout = "NCHW"
    if len(shape) == 4:
        if shape[1] == 3 and isinstance(shape[2], int) and shape[2] > 0:
            layout = "NCHW"
            size = int(shape[2])
        elif shape[3] == 3 and isinstance(shape[1], int) and shape[1] > 0:
            layout = "NHWC"
            size = int(shape[1])
    return name, size, layout


def _read_pixai_scores(
    session: Any,
    input_feed: Mapping[str, np.ndarray],
    expected_count: int,
) -> np.ndarray:
    try:
        output_infos = list(session.get_outputs())
    except (AttributeError, TypeError):
        output_infos = []

    outputs = list(session.run(None, input_feed))
    if not outputs:
        raise TaggerError("PixAI ONNX 추론 출력이 비어 있습니다.")

    chosen_name = "output_0"
    chosen_array = None
    for index, raw in enumerate(outputs):
        arr = np.asarray(raw, dtype=np.float32).reshape(-1)
        if arr.size == expected_count:
            chosen_array = arr
            if index < len(output_infos):
                chosen_name = str(getattr(output_infos[index], "name", chosen_name))
            break

    if chosen_array is None:
        sizes = ", ".join(str(np.asarray(o).size) for o in outputs)
        raise TaggerValidationError(
            f"PixAI 출력 크기({sizes})가 태그 메타데이터({expected_count})와 일치하지 않습니다."
        )

    is_prob_name = chosen_name.strip().lower() in {
        "prediction",
        "predictions",
        "probability",
        "probabilities",
        "probs",
    }
    if is_prob_name and np.all(chosen_array >= 0.0) and np.all(chosen_array <= 1.0):
        return chosen_array
    return sigmoid(chosen_array)


class PixAITaggerBackend(TaggerBackend):
    """CPU-only ONNX backend for ``pixai-labs/pixai-tagger-v0.9`` (0 VRAM)."""

    name = "pixai"
    label = "PixAI Tagger v0.9 (CPU)"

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
        self._records: tuple[_PixAITagRecord, ...] | None = None

    def discover_model(
        self,
        model_dir: str | os.PathLike[str] | None = None,
        *,
        search_roots: Iterable[str | os.PathLike[str]] | None = None,
    ) -> Path:
        explicit = model_dir if model_dir is not None else self._configured_model_dir
        if explicit is not None and str(explicit).strip():
            folder = Path(explicit).expanduser()
            onnx_path, meta_path = find_pixai_artifacts(folder)
            if onnx_path is None or meta_path is None:
                missing: list[str] = []
                if onnx_path is None:
                    missing.append("model.onnx")
                if meta_path is None:
                    missing.append("tags_v0.9_13k.json | tag_mapping.json | selected_tags.csv")
                raise TaggerValidationError(
                    f"PixAI v0.9 모델 폴더가 불완전합니다: {folder} (누락: {', '.join(missing)})"
                )
            return folder.resolve()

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
                local_dir_names=PIXAI_LOCAL_DIR_NAMES,
                local_prefixes=PIXAI_LOCAL_PREFIXES,
                hf_cache_names=PIXAI_HF_CACHE_NAMES,
            ):
                onnx_path, meta_path = find_pixai_artifacts(candidate)
                if onnx_path is not None and meta_path is not None:
                    return candidate.resolve()

        raise TaggerModelNotFoundError(
            "PixAI Tagger v0.9 모델(model.onnx + tags_v0.9_13k.json / selected_tags.csv)을 "
            "찾지 못했습니다. Editor_models/pixai-tagger-v0.9 또는 models/taggers/ 에 배치해 주세요."
        )

    def _get_records(self, model_dir: Path) -> tuple[_PixAITagRecord, ...]:
        if self._records is None or self._model_dir != model_dir:
            _, meta_path = find_pixai_artifacts(model_dir)
            if meta_path is None:
                raise TaggerValidationError(f"PixAI 태그 메타데이터 파일을 찾지 못했습니다: {model_dir}")
            self._records = load_pixai_tag_records(meta_path)
            self._model_dir = model_dir
        return self._records

    def _open_session(self, model_dir: Path) -> Any:
        if self._session is not None:
            return self._session
        onnx_path, _ = find_pixai_artifacts(model_dir)
        if onnx_path is None:
            raise TaggerValidationError(f"PixAI ONNX 모델 파일을 찾지 못했습니다: {model_dir}")
        if self._session_factory is not None:
            self._session = self._session_factory(onnx_path.resolve())
        else:
            self._session = create_cpu_onnx_session(
                onnx_path.resolve(),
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
        general_threshold: float = 0.30,
        character_threshold: float = 0.85,
        copyright_threshold: float = 0.50,
        rating_threshold: float = 0.50,
        include_characters: bool = True,
        include_copyright: bool = True,
        include_rating: bool = False,
        max_tags: int | None = None,
        **_extra: Any,
    ) -> TaggerResult:
        # PixAI backend runs strictly on CPU (0 VRAM).
        _ = device
        model_dir = self.discover_model()
        records = self._get_records(model_dir)

        try:
            session = self._open_session(model_dir)
            input_name, size, layout = _infer_pixai_input_spec(session)
            tensor = preprocess_pixai_image(image_path, size=size, layout=layout)
            scores = _read_pixai_scores(
                session,
                {input_name: tensor},
                expected_count=len(records),
            )
        finally:
            if unload_after:
                self.unload_session()

        thresholds = {
            "general": float(general_threshold),
            "character": float(character_threshold),
            "copyright": float(copyright_threshold),
            "rating": float(rating_threshold),
            "artist": float(general_threshold),
            "meta": float(general_threshold),
        }
        selected: list[TaggerTag] = []
        for record, score_val in zip(records, scores, strict=True):
            if record.category == "character" and not include_characters:
                continue
            if record.category == "copyright" and not include_copyright:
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
    "PIXAI_DEFAULT_SIZE",
    "PIXAI_HF_CACHE_NAMES",
    "PIXAI_LOCAL_DIR_NAMES",
    "PIXAI_METADATA_CANDIDATES",
    "PIXAI_ONNX_CANDIDATES",
    "PIXAI_REPO_ID",
    "PixAITaggerBackend",
    "find_pixai_artifacts",
    "load_pixai_tag_records",
    "preprocess_pixai_image",
]
