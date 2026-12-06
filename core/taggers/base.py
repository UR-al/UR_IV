"""Base interfaces and shared CPU-safe ONNX helpers for pluggable image taggers."""

from __future__ import annotations

import gc
import importlib
import os
from abc import ABC, abstractmethod
from collections.abc import Iterable, Iterator, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image, ImageOps

from core.image_captioning import default_hf_cache_roots
from core.storage_paths import PROJECT_ROOT


DEFAULT_MAX_CPU_THREADS = 4


class TaggerError(RuntimeError):
    """Base error for local image taggers."""


class TaggerModelNotFoundError(FileNotFoundError, TaggerError):
    """Raised when a tagger model directory cannot be discovered locally."""


class TaggerValidationError(ValueError, TaggerError):
    """Raised when model artifacts, CSV/JSON metadata, or ONNX outputs are invalid."""


class TaggerDependencyError(ImportError, TaggerError):
    """Raised when an optional runtime dependency such as ``onnxruntime`` is missing."""


@dataclass(frozen=True)
class TaggerTag:
    """One predicted tag with confidence score and normalized category."""

    name: str
    score: float
    category: str = "general"

    def to_dict(self) -> dict[str, Any]:
        return {
            "name": self.name,
            "score": round(float(self.score), 4),
            "category": self.category,
        }


@dataclass(frozen=True)
class TaggerResult:
    """Structured output returned by any :class:`TaggerBackend`."""

    tagger: str
    tags: tuple[TaggerTag, ...] = field(default_factory=tuple)
    model_dir: str = ""
    device: str = "cpu"
    unloaded: bool = True

    @property
    def tag_names(self) -> tuple[str, ...]:
        return tuple(tag.name for tag in self.tags)

    @property
    def tag_text(self) -> str:
        return ", ".join(tag.name for tag in self.tags)

    @property
    def by_category(self) -> dict[str, tuple[TaggerTag, ...]]:
        grouped: dict[str, list[TaggerTag]] = {
            "general": [],
            "character": [],
            "copyright": [],
            "rating": [],
        }
        for tag in self.tags:
            grouped.setdefault(tag.category, []).append(tag)
        return {key: tuple(items) for key, items in grouped.items()}

    def to_dict(self) -> dict[str, Any]:
        return {
            "tagger": self.tagger,
            "tags": [tag.to_dict() for tag in self.tags],
            "tagText": self.tag_text,
            "byCategory": {
                category: [tag.name for tag in items]
                for category, items in self.by_category.items()
                if items
            },
            "modelDir": self.model_dir,
            "device": self.device,
            "unloaded": self.unloaded,
        }


class TaggerBackend(ABC):
    """Pluggable local image-tagger contract."""

    name: str
    label: str

    @abstractmethod
    def discover_model(
        self,
        model_dir: str | os.PathLike[str] | None = None,
        *,
        search_roots: Iterable[str | os.PathLike[str]] | None = None,
    ) -> Path:
        """Locate and validate the tagger's local model directory."""

    def is_available(
        self,
        model_dir: str | os.PathLike[str] | None = None,
        *,
        search_roots: Iterable[str | os.PathLike[str]] | None = None,
    ) -> bool:
        try:
            self.discover_model(model_dir, search_roots=search_roots)
            return True
        except Exception:
            return False

    @abstractmethod
    def tag_image(
        self,
        image_path: str | os.PathLike[str],
        *,
        device: str = "cpu",
        unload_after: bool = True,
        **options: Any,
    ) -> TaggerResult:
        """Tag a local image file and return a :class:`TaggerResult`."""

    @abstractmethod
    def unload_session(self) -> bool:
        """Release any held ONNX/model session from memory/VRAM."""


# ---------------------------------------------------------------------------
# Shared discovery, image preprocessing, and CPU-only ONNX helpers
# ---------------------------------------------------------------------------

def unique_paths(paths: Iterable[str | os.PathLike[str]]) -> list[Path]:
    result: list[Path] = []
    seen: set[str] = set()
    for raw in paths:
        expanded = Path(raw).expanduser()
        key = os.path.normcase(os.path.abspath(str(expanded)))
        if key not in seen:
            seen.add(key)
            result.append(expanded)
    return result


def default_tagger_roots(project_root: Path | None = None) -> list[Path]:
    """Return local model folders plus standard Hugging Face hub cache roots."""
    root = Path(project_root).expanduser() if project_root is not None else PROJECT_ROOT
    return unique_paths(
        [
            root / "Editor_models",
            root / "models" / "taggers",
            *default_hf_cache_roots(),
        ]
    )


def hf_snapshot_candidates(
    root: Path,
    *,
    local_dir_names: Sequence[str] = (),
    local_prefixes: Sequence[str] = (),
    hf_cache_names: Sequence[str] = (),
) -> Iterator[Path]:
    """Yield candidate model folders under ``root`` without deep recursive disk scans."""
    yield root
    for name in local_dir_names:
        yield root / name

    if root.is_dir() and local_prefixes:
        try:
            children = [child for child in root.iterdir() if child.is_dir()]
        except OSError:
            children = []
        lower_prefixes = tuple(p.lower() for p in local_prefixes)
        for child in sorted(children, key=lambda p: p.name.lower()):
            if child.name.lower().startswith(lower_prefixes):
                yield child

    for cache_name in hf_cache_names:
        for repo_root in (root / cache_name, root / "hub" / cache_name):
            yield repo_root
            snapshots = repo_root / "snapshots"
            if snapshots.is_dir():
                try:
                    snaps = [child for child in snapshots.iterdir() if child.is_dir()]
                except OSError:
                    snaps = []
                snaps.sort(key=lambda item: item.stat().st_mtime, reverse=True)
                yield from snaps


def open_rgb_on_white(image_path: str | os.PathLike[str]) -> Image.Image:
    """Open an image with EXIF transpose and composite alpha onto solid white RGB."""
    try:
        with Image.open(image_path) as source:
            transposed = ImageOps.exif_transpose(source)
            if transposed.mode == "RGB":
                return transposed.copy()
            if transposed.mode in {"RGBA", "LA"} or "transparency" in transposed.info:
                rgba = transposed.convert("RGBA")
                bg = Image.new("RGBA", rgba.size, (255, 255, 255, 255))
                return Image.alpha_composite(bg, rgba).convert("RGB")
            return transposed.convert("RGB")
    except Exception as exc:
        raise TaggerError(f"이미지를 열 수 없습니다: {image_path}: {exc}") from exc


def pad_to_white_square(image: Image.Image) -> Image.Image:
    """Center-pad a rectangular RGB image onto a white square without cropping."""
    width, height = image.size
    if width == height:
        return image
    side = max(width, height)
    canvas = Image.new("RGB", (side, side), (255, 255, 255))
    canvas.paste(image, ((side - width) // 2, (side - height) // 2))
    return canvas


def sigmoid(values: np.ndarray) -> np.ndarray:
    """Numerically stable float32 sigmoid."""
    arr = np.asarray(values, dtype=np.float32)
    return 1.0 / (1.0 + np.exp(-np.clip(arr, -60.0, 60.0)))


def create_cpu_onnx_session(
    model_path: Path,
    *,
    max_cpu_threads: int = DEFAULT_MAX_CPU_THREADS,
) -> Any:
    """Create an isolated CPU-only ONNX Runtime session capped to <= 4 threads."""
    try:
        ort = importlib.import_module("onnxruntime")
    except ModuleNotFoundError as exc:
        raise TaggerDependencyError(
            "ONNX 태거를 실행하려면 'onnxruntime' 패키지가 필요합니다."
        ) from exc

    threads = max(1, min(DEFAULT_MAX_CPU_THREADS, int(max_cpu_threads)))
    kwargs: dict[str, Any] = {"providers": ["CPUExecutionProvider"]}
    if hasattr(ort, "SessionOptions"):
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = threads
        opts.inter_op_num_threads = 1
        if hasattr(ort, "ExecutionMode"):
            opts.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
        if hasattr(ort, "GraphOptimizationLevel"):
            opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        kwargs["sess_options"] = opts
    return ort.InferenceSession(str(model_path), **kwargs)


def close_onnx_session(session: Any) -> None:
    """Explicitly dispose of an ONNX session and trigger GC to release memory."""
    if session is None:
        return
    close_fn = getattr(session, "close", None)
    if callable(close_fn):
        try:
            close_fn()
        except Exception:
            pass
    del session
    gc.collect()


__all__ = [
    "DEFAULT_MAX_CPU_THREADS",
    "TaggerBackend",
    "TaggerDependencyError",
    "TaggerError",
    "TaggerModelNotFoundError",
    "TaggerResult",
    "TaggerTag",
    "TaggerValidationError",
    "close_onnx_session",
    "create_cpu_onnx_session",
    "default_tagger_roots",
    "hf_snapshot_candidates",
    "open_rgb_on_white",
    "pad_to_white_square",
    "sigmoid",
    "unique_paths",
]
