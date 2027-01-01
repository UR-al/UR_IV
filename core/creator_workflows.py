"""MiniMax H3 / Krea 2 ComfyUI workflow builder.

The legacy :func:`build` entry point delegates to the workspace family builders.
The JSON-safe result includes the API prompt, required node classes, output
IDs and effective model names. Pass the server's ``object_info`` snapshot
while building, or bind it later using ``comfy_choice_resolver``.

Supported modes
---------------
``h3_t2v``
    Text-to-video.
``h3_i2v``
    Image-to-video.  Requires ``input_image``.
``h3_v2v``
    Reference-video generation.  Requires ``input_video`` and optionally uses
    ``input_image`` as an identity reference.
``krea2_edit``
    Krea 2 Identity Edit.  Requires ``input_image``.
``krea2_t2i``
    Krea 2 Turbo text-to-image.
``krea2_hires``
    Krea 2 latent hires pass.  Requires ``input_image``.

``params["model_preset"]`` may be a partial mapping over
:data:`DEFAULT_MODEL_PRESET`; filenames are validated before being placed in a
graph.  No filesystem access is performed here.
"""

from __future__ import annotations

from copy import deepcopy
import math
import re
from collections.abc import Mapping, Sequence
from pathlib import PurePosixPath
from typing import Any


class CreatorWorkflowError(ValueError):
    """Raised when a creator workflow cannot be built from the supplied input."""


class CreatorWorkflow(dict[str, Any]):
    """JSON-safe result mapping with adapter-friendly attribute access."""

    _pending_request = None

    def bind_server(self, object_info, *, classes_only=False):
        """Complete a legacy build whose caller fetches /object_info after building.

        Keep the request outside the serialized API envelope. All model names,
        optional node replacements and cache descriptors are built together.
        """
        if self._pending_request is None:
            return
        mode, params = self._pending_request
        bound = build(mode, params, object_info)
        self.update(bound)
        if not classes_only:
            self._pending_request = None

    @property
    def workflow(self) -> dict[str, dict[str, Any]]:
        return self["workflow"]

    @property
    def required_node_types(self) -> list[str]:
        return self["required_node_types"]

    @property
    def custom_node_types(self) -> list[str]:
        return self["custom_node_types"]


SUPPORTED_MODES: tuple[str, ...] = (
    "h3_t2v",
    "h3_i2v",
    "h3_v2v",
    "h3_ref2va",
    "h3_person_swap",
    "krea2_t2i",
    "krea2_edit",
    "krea2_hires",
)

_MODE_ALIASES: dict[str, str] = {
    "krea2": "krea2_edit",
    "krea_edit": "krea2_edit",
    "krea_hires": "krea2_hires",
}


DEFAULT_MODEL_PRESET: dict[str, str] = {
    "h3_unet": "minimax_h3_fl2va_pruned_int8_convrot.safetensors",
    "h3_singularity_unet": "Minimax-h3_Singularity_ref2va_Pruned_v1.3_int8.safetensors",
    "h3_pdmd_lora": "minimax_h3_pdmd_4nfe_lora_bf16.safetensors",
    "h3_ref_turbo_lora": "minimax_h3_ref2v_turbo_4step_v0.1_comfyui_bf16.safetensors",
    "h3_ref_unet": "minimax_h3_ref2va_pruned_int8_convrot.safetensors",
    "h3_clip": "qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors",
    "h3_video_vae": "minimax_h3_video_vae_fp16.safetensors",
    "h3_audio_vae": "minimax_h3_audio_vae_fp32.safetensors",
    "h3_turbo_lora": "minimax_h3_turbo_v4_step600_ema.safetensors",
    "krea2_unet": "krea2_turbo_int8_convrot.safetensors",
    "krea2_clip": "qwen3vl_4b_fp8_scaled.safetensors",
    "krea2_vae": "qwen_image_vae.safetensors",
    "krea2_identity_lora": "Krea2/krea2_identity_edit_v1_2.safetensors",
    "krea2_textfusion_lora": "Krea2/Krea2_TextFusion_Refusal_Reduction.safetensors",
    "krea2_upscaler": "RealESRGAN_x4plus.safetensors",
}


_MODEL_EXTENSIONS: dict[str, frozenset[str]] = {
    **{
        key: frozenset({".safetensors"})
        for key in DEFAULT_MODEL_PRESET
        if key != "krea2_upscaler"
    },
    "krea2_upscaler": frozenset({".pth", ".pt", ".safetensors"}),
}

_IMAGE_EXTENSIONS = frozenset({".png", ".jpg", ".jpeg", ".webp", ".bmp", ".tif", ".tiff"})
_VIDEO_EXTENSIONS = frozenset({".mp4", ".webm", ".mov", ".mkv", ".avi", ".m4v"})
_WINDOWS_RESERVED_NAMES = frozenset(
    {"CON", "PRN", "AUX", "NUL"}
    | {f"COM{i}" for i in range(1, 10)}
    | {f"LPT{i}" for i in range(1, 10)}
)
_INVALID_FILENAME_CHARS = re.compile(r'[<>:"|?*\x00-\x1f]')
_SAMPLERS = frozenset({"euler", "heun", "dpmpp_sde", "dpmpp_2m_sde"})

_CUSTOM_NODE_TYPES = frozenset(
    {
        "PathchSageAttentionKJ",
        "URIVClothingComposite",
        "GemmaMossClothingComposite",
        "LanPaint_KSampler",
        "LanPaint_SamplerCustomAdvanced",
        "GemmaVideoReferencePreprocessor",
        "ApplyMiniMaxH3FirstBlockCache",
        "GemmaH3PDMDLoRA",
        "GemmaH3MotionBooster",
        "Krea2EditGroundedEncode",
        "Krea2EditModelPatch",
        "ForgeNeoH3ConditioningCachePrepare",
        "ForgeNeoH3ConditioningCacheLoad",
    }
)

_CAPABILITIES: dict[str, dict[str, Any]] = {
    "h3_t2v": {
        "family": "minimax_h3",
        "description": "MiniMax H3 text-to-video with MP4 and animated WebP outputs.",
        "inputs": ["prompt"],
        "outputs": ["video/mp4", "image/webp"],
    },
    "h3_i2v": {
        "family": "minimax_h3",
        "description": "MiniMax H3 image-to-video with a first-frame image.",
        "inputs": ["prompt", "input_image"],
        "outputs": ["video/mp4", "image/webp"],
    },
    "h3_v2v": {
        "family": "minimax_h3",
        "description": "MiniMax H3 reference-video generation with an optional identity image.",
        "inputs": ["prompt", "input_video", "input_image?"],
        "outputs": ["video/mp4", "image/webp"],
    },
    "h3_ref2va": {
        "family": "minimax_h3",
        "description": "Singularity Ref2VA with a reference image, video, or both.",
        "inputs": ["prompt", "input_image?", "input_video?"],
        "outputs": ["video/mp4", "image/webp"],
    },
    "h3_person_swap": {
        "family": "minimax_h3",
        "description": "Video person replacement with an identity image.",
        "inputs": ["prompt?", "input_video", "input_image"],
        "outputs": ["video/mp4", "image/webp"],
    },
    "krea2_t2i": {
        "family": "krea2",
        "description": "Krea 2 Turbo text-to-image generation.",
        "inputs": ["prompt"],
        "outputs": ["image"],
    },
    "krea2_edit": {
        "family": "krea2",
        "description": "Krea 2 identity-preserving image edit.",
        "inputs": ["prompt", "input_image", "reference_image?"],
        "outputs": ["image"],
    },
    "krea2_hires": {
        "family": "krea2",
        "description": "Krea 2 model-guided hires pass after pixel upscaling.",
        "inputs": ["input_image", "prompt?"],
        "outputs": ["image"],
    },
}


def build(mode: str, params: Mapping[str, Any] | None = None, object_info=None) -> CreatorWorkflow:
    """Legacy Creator entry point. Supply the server schema for model discovery and node fallbacks."""
    mode = _canonical_mode(mode)
    from core.comfy_workflows import build_family_workflow

    result = build_family_workflow(_CAPABILITIES[mode]["family"], mode, params, object_info)
    if object_info is None:
        result._pending_request = (mode, deepcopy(params))
    return result


def workflow_result(mode, graph, output_node_ids, metadata, *, models=None, stages=None,
                    family=None, inputs=None, outputs=None, custom_node_types=()):
    """Package a prompt (or a staged H3 prompt) in the stable Creator/API envelope."""
    stages = stages or []
    required = sorted(
        {
            str(node.get("class_type", ""))
            for stage_graph in ([stage["workflow"] for stage in stages] or [graph])
            for node in stage_graph.values()
            if isinstance(node, Mapping) and node.get("class_type")
        }
    )
    custom = [node_type for node_type in required if node_type in _CUSTOM_NODE_TYPES or node_type in custom_node_types]
    capability = dict(_CAPABILITIES.get(mode, {"family": family, "inputs": inputs or [], "outputs": outputs or ["image"]}))
    capability.update(
        {
            "id": mode,
            "required_node_types": list(required),
            "missing_node_error": (
                f"{mode} cannot run because ComfyUI is missing required node types. "
                "Compare required_node_types with /object_info before queueing the workflow."
            ),
        }
    )
    metadata = {
        "mode": mode,
        "models": dict(models or {}),
        **metadata,
    }
    result = CreatorWorkflow({
        "workflow": graph,
        "required_node_types": required,
        "custom_node_types": custom,
        "capability": capability,
        "output_node_ids": output_node_ids,
        "metadata": metadata,
    })
    if stages:
        result["stages"] = stages
        result["metadata"]["conditioning_cache"] = True
    return result


def _normalize_params(mode: str, params: Mapping[str, Any]) -> dict[str, Any]:
    """Accept transport-friendly aliases while keeping one canonical graph contract."""

    values = dict(params)

    def alias(canonical: str, *alternatives: str) -> None:
        if values.get(canonical) is not None:
            return
        for name in alternatives:
            if values.get(name) is not None:
                values[canonical] = values[name]
                return

    alias("model_preset", "modelPreset")
    alias("output_prefix", "outputPrefix")
    alias("save_webp", "saveWebp", "saveAnimatedWebp")
    alias("generate_audio", "include_audio", "includeAudio", "generateAudio")
    alias("include_reference_audio", "includeReferenceAudio")
    alias("reference_megapixels", "referenceMegapixels")
    alias("ref_image_size", "refImageSize")
    alias("block_cache", "blockCache")
    alias("conditioning_cache", "h3ConditioningCache", "h3ConditioningCacheEnabled")
    alias("low_vram", "lowVram")
    alias("webp_lossless", "webpLossless")
    alias("webp_quality", "webpQuality")
    alias("webp_method", "webpMethod")
    alias("use_textfusion", "useTextFusion", "useTextFusionLora")
    alias("textfusion_strength", "textFusionStrength")
    alias("source_size", "sourceSize")
    alias("scale", "hiresScale")
    if mode == "krea2_hires":
        alias("denoise", "hiresDenoise")
    alias("reference_image", "referenceImage")

    # The action adapter historically names uploaded media source_image/source_video.
    # In V2V, a generic source_image field may actually contain an uploaded video;
    # detect that by extension so the pure builder remains transport-independent.
    if mode == "h3_v2v":
        alias("input_video", "source_video", "sourceVideo")
        source = values.get("source_image", values.get("sourceImage"))
        if values.get("input_video") is None and _has_extension(source, _VIDEO_EXTENSIONS):
            values["input_video"] = source
        elif values.get("input_image") is None and source is not None:
            values["input_image"] = source
        if "include_reference_audio" not in values and "includeAudio" in values:
            values["include_reference_audio"] = values["includeAudio"]
    else:
        alias("input_image", "source_image", "sourceImage")
        alias("input_video", "source_video", "sourceVideo")
    return values


def _has_extension(raw: Any, extensions: frozenset[str]) -> bool:
    if not isinstance(raw, str):
        return False
    return PurePosixPath(raw.replace("\\", "/")).suffix.lower() in extensions


def canonical_mode(mode: Any) -> str:
    """요청 mode 문자열 → build() 가 쓰는 정규 mode (별칭·대소문자·'-' 처리).

    호출부(Creator 액션 등)가 별칭 표를 따로 들고 있다 갈라지지 않게 이 함수만 쓴다.
    지원하지 않는 mode 는 CreatorWorkflowError.
    """
    return _canonical_mode(mode)


def media_inputs(mode: Any) -> frozenset[str]:
    """mode 의 그래프가 읽는 업로드 입력 키(``input_image``/``input_video``/``reference_image``).

    ``_CAPABILITIES`` 의 ``inputs`` 에서 ``prompt`` 를 뺀 것(선택 입력의 ``?`` 제거). Creator
    액션은 이 집합 밖의 미디어(t2v 의 원본, i2v 에 남은 아이덴티티 등)를 올리지 않는다.
    지원하지 않는 mode 는 CreatorWorkflowError.
    """
    names = (str(name).rstrip("?") for name in _CAPABILITIES[_canonical_mode(mode)]["inputs"])
    return frozenset(name for name in names if name != "prompt")


def _canonical_mode(mode: Any) -> str:
    if not isinstance(mode, str) or not mode.strip():
        raise CreatorWorkflowError("mode must be a non-empty string")
    canonical = mode.strip().lower().replace("-", "_")
    canonical = _MODE_ALIASES.get(canonical, canonical)
    if canonical not in SUPPORTED_MODES:
        choices = ", ".join(SUPPORTED_MODES)
        raise CreatorWorkflowError(f"unsupported creator mode '{mode}'; expected one of: {choices}")
    return canonical


def _resolve_model_preset(raw_preset: Any) -> dict[str, str]:
    models = dict(DEFAULT_MODEL_PRESET)
    if raw_preset is None:
        return models
    if not isinstance(raw_preset, Mapping):
        raise CreatorWorkflowError("model_preset must be a mapping of model key to relative filename")
    unknown = sorted(set(raw_preset) - set(DEFAULT_MODEL_PRESET))
    if unknown:
        raise CreatorWorkflowError(f"unknown model_preset keys: {', '.join(map(str, unknown))}")
    for key, value in raw_preset.items():
        models[str(key)] = _relative_filename(
            value,
            f"model_preset.{key}",
            extensions=_MODEL_EXTENSIONS[str(key)],
        )
    return models


def _hires_size(params: Mapping[str, Any]) -> tuple[int, int, float | None]:
    if params.get("size") is not None or (params.get("width") is not None and params.get("height") is not None):
        width, height = _size(params, default=(2048, 2048), minimum=256, maximum=8192)
        return width, height, None
    source_raw = params.get("source_size")
    if source_raw is None:
        return 2048, 2048, None
    source_width, source_height = _parse_size(source_raw, "source_size", minimum=64, maximum=4096)
    scale = _number(params.get("scale", 2), "scale", minimum=1, maximum=4)
    width = max(256, int(round(source_width * scale)))
    height = max(256, int(round(source_height * scale)))
    if width > 8192 or height > 8192:
        raise CreatorWorkflowError("krea2_hires target size must not exceed 8192 on either side")
    return width, height, scale


def _requested_frames(params: Mapping[str, Any], fps: float) -> int:
    has_frames = params.get("frames") is not None
    has_duration = params.get("duration") is not None
    if has_frames and has_duration:
        raise CreatorWorkflowError("provide frames or duration, not both")
    if has_duration:
        duration = _number(params.get("duration"), "duration", minimum=5 / fps, maximum=149)
        return max(5, int(round(duration * fps)))
    return _integer(params.get("frames", 124), "frames", minimum=5, maximum=3600)


def _align_h3_frames(frames: int) -> int:
    """Snap up to MiniMax H3's required ``17k + 5`` frame grid."""

    return frames + ((5 - (frames % 17)) + 17) % 17


def _size(
    params: Mapping[str, Any],
    *,
    default: tuple[int, int],
    minimum: int,
    maximum: int,
) -> tuple[int, int]:
    raw = params.get("size")
    if raw is None and (params.get("width") is not None or params.get("height") is not None):
        if params.get("width") is None or params.get("height") is None:
            raise CreatorWorkflowError("width and height must be provided together")
        raw = (params.get("width"), params.get("height"))
    if raw is None:
        return default
    return _parse_size(raw, "size", minimum=minimum, maximum=maximum)


def _parse_size(raw: Any, name: str, *, minimum: int, maximum: int) -> tuple[int, int]:
    if isinstance(raw, str):
        match = re.fullmatch(r"\s*(\d+)\s*[xX×]\s*(\d+)\s*", raw)
        if not match:
            raise CreatorWorkflowError(f"{name} must look like WIDTHxHEIGHT")
        width = int(match.group(1))
        height = int(match.group(2))
    elif isinstance(raw, Sequence) and not isinstance(raw, (str, bytes)) and len(raw) == 2:
        width = _integer(raw[0], f"{name}.width", minimum=minimum, maximum=maximum)
        height = _integer(raw[1], f"{name}.height", minimum=minimum, maximum=maximum)
    else:
        raise CreatorWorkflowError(f"{name} must be WIDTHxHEIGHT or a two-item sequence")
    if not minimum <= width <= maximum or not minimum <= height <= maximum:
        raise CreatorWorkflowError(f"{name} sides must be between {minimum} and {maximum}")
    return width, height


def _relative_filename(
    raw: Any,
    name: str,
    *,
    extensions: frozenset[str] | None = None,
) -> str:
    if not isinstance(raw, str) or not raw.strip():
        raise CreatorWorkflowError(f"{name} must be a non-empty relative filename")
    value = raw.strip().replace("\\", "/")
    if value.startswith("/") or re.match(r"^[A-Za-z]:", value) or "://" in value:
        raise CreatorWorkflowError(f"{name} must be relative to the ComfyUI model/input/output directory")
    parts = value.split("/")
    if any(part in {"", ".", ".."} for part in parts):
        raise CreatorWorkflowError(f"{name} must not contain empty or traversal path segments")
    for part in parts:
        if _INVALID_FILENAME_CHARS.search(part):
            raise CreatorWorkflowError(f"{name} contains characters that are invalid on Windows")
        if part.endswith((" ", ".")):
            raise CreatorWorkflowError(f"{name} path segments must not end in a space or dot")
        stem = part.split(".", 1)[0].upper()
        if stem in _WINDOWS_RESERVED_NAMES:
            raise CreatorWorkflowError(f"{name} contains reserved Windows filename '{part}'")
    if extensions is not None:
        suffix = PurePosixPath(value).suffix.lower()
        if suffix not in extensions:
            choices = ", ".join(sorted(extensions))
            raise CreatorWorkflowError(f"{name} must use one of these extensions: {choices}")
    return value


def _text(raw: Any, name: str, *, required: bool) -> str:
    if not isinstance(raw, str):
        if raw is None:
            raw = ""
        else:
            raise CreatorWorkflowError(f"{name} must be a string")
    value = raw.strip()
    if required and not value:
        raise CreatorWorkflowError(f"{name} must not be empty")
    return value


def _boolean(raw: Any, name: str) -> bool:
    if not isinstance(raw, bool):
        raise CreatorWorkflowError(f"{name} must be a boolean")
    return raw


def _integer(raw: Any, name: str, *, minimum: int, maximum: int) -> int:
    if isinstance(raw, bool) or not isinstance(raw, int):
        raise CreatorWorkflowError(f"{name} must be an integer")
    if not minimum <= raw <= maximum:
        raise CreatorWorkflowError(f"{name} must be between {minimum} and {maximum}")
    return raw


def _number(raw: Any, name: str, *, minimum: float, maximum: float) -> float:
    if isinstance(raw, bool) or not isinstance(raw, (int, float)):
        raise CreatorWorkflowError(f"{name} must be a number")
    value = float(raw)
    if not math.isfinite(value) or not minimum <= value <= maximum:
        raise CreatorWorkflowError(f"{name} must be between {minimum} and {maximum}")
    if isinstance(raw, int):
        return raw
    return value


def _choice(raw: Any, name: str, choices: set[str] | frozenset[str]) -> str:
    if not isinstance(raw, str):
        raise CreatorWorkflowError(f"{name} must be one of: {', '.join(sorted(choices))}")
    value = raw.strip().lower()
    if value not in choices:
        raise CreatorWorkflowError(f"{name} must be one of: {', '.join(sorted(choices))}")
    return value


def _align(value: int, multiple: int) -> int:
    return ((value + multiple - 1) // multiple) * multiple


def _node(class_type: str, **inputs: Any) -> dict[str, Any]:
    return {"class_type": class_type, "inputs": inputs}


def _ref(node_id: int | str, slot: int = 0) -> list[Any]:
    return [str(node_id), slot]
