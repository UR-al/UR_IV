"""Pluggable CPU-safe image taggers and end-to-end prompt extraction."""

from core.taggers.base import (
    DEFAULT_MAX_CPU_THREADS,
    TaggerBackend,
    TaggerDependencyError,
    TaggerError,
    TaggerModelNotFoundError,
    TaggerResult,
    TaggerTag,
    TaggerValidationError,
    close_onnx_session,
    create_cpu_onnx_session,
    default_tagger_roots,
)
from core.taggers.caformer_backend import CAFormerBackend
from core.taggers.pixai_backend import (
    PIXAI_DEFAULT_SIZE,
    PIXAI_REPO_ID,
    PixAITaggerBackend,
    find_pixai_artifacts,
    load_pixai_tag_records,
    preprocess_pixai_image,
)
from core.taggers.prompt_extractor import (
    SUPPORTED_EXTRACT_MODES,
    SUPPORTED_TAGGER_IDS,
    TAGGER_FACTORIES,
    PromptExtractionResult,
    extract_generation_prompt,
    get_tagger,
    list_taggers,
)
from core.taggers.wd_swinv2_backend import (
    WD_DEFAULT_SIZE,
    WDSwinV2Backend,
    load_wd_selected_tags,
    preprocess_wd_image,
)

__all__ = [
    "CAFormerBackend",
    "DEFAULT_MAX_CPU_THREADS",
    "PIXAI_DEFAULT_SIZE",
    "PIXAI_REPO_ID",
    "PixAITaggerBackend",
    "PromptExtractionResult",
    "SUPPORTED_EXTRACT_MODES",
    "SUPPORTED_TAGGER_IDS",
    "TAGGER_FACTORIES",
    "TaggerBackend",
    "TaggerDependencyError",
    "TaggerError",
    "TaggerModelNotFoundError",
    "TaggerResult",
    "TaggerTag",
    "TaggerValidationError",
    "WD_DEFAULT_SIZE",
    "WDSwinV2Backend",
    "close_onnx_session",
    "create_cpu_onnx_session",
    "default_tagger_roots",
    "extract_generation_prompt",
    "find_pixai_artifacts",
    "get_tagger",
    "list_taggers",
    "load_pixai_tag_records",
    "load_wd_selected_tags",
    "preprocess_pixai_image",
    "preprocess_wd_image",
]
