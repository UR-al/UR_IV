"""Public workspace workflow builder. No ComfyUI imports or model loads."""
from __future__ import annotations

from collections.abc import Mapping
from dataclasses import asdict
from importlib import import_module

from core.creator_workflows import DEFAULT_MODEL_PRESET, CreatorWorkflowError
from core.generation_family import canonical_workspace_family
from core.model_capabilities import AccelerationPolicy
from .graph import check_model_inputs


def build_family_workflow(family, mode, params, object_info=None):
    """Build a CreatorWorkflow envelope. Input media are uploaded ComfyUI names.

    Settings may send an AccelerationPolicy (or dict) as params['acceleration'].
    Explicit top-level options take precedence. object_info is the server's
    /object_info response, not a local filesystem manifest.
    """
    family = canonical_workspace_family(family)
    if params is not None and not isinstance(params, Mapping):
        raise TypeError("params must be a mapping")
    params = dict(params or {})
    policy = params.pop("acceleration", {})
    if isinstance(policy, AccelerationPolicy):
        policy = asdict(policy)
    if not isinstance(policy, Mapping):
        raise CreatorWorkflowError("acceleration must be a Settings mapping or AccelerationPolicy")
    unknown = set(policy) - AccelerationPolicy.__dataclass_fields__.keys()
    if unknown:
        raise CreatorWorkflowError(f"Unknown acceleration settings: {', '.join(sorted(unknown))}")
    values = {**policy, **params}
    if family in ("krea2", "minimax_h3"):
        direct = {key: values[key] for key in DEFAULT_MODEL_PRESET if key in values}
        if direct:
            preset = values.get("model_preset", values.get("modelPreset")) or {}
            if not isinstance(preset, Mapping):
                raise CreatorWorkflowError("model_preset must be a mapping")
            values["model_preset"] = {**preset, **direct}
    AccelerationPolicy(**{key: values[key] for key in AccelerationPolicy.__dataclass_fields__ if key in values})
    if not isinstance(mode, str) or not mode.strip():
        raise CreatorWorkflowError("mode must be a non-empty string")
    mode = mode.casefold().strip().replace("-", "_")
    prefix = {"qwen": "qwen21", "minimax_h3": "h3"}.get(family, family)
    for alias in (family + "_", prefix + "_"):
        if mode.startswith(alias):
            mode = mode[len(alias):]
            break
    if family == "qwen" and mode == "multi_composite":
        mode = "multi"
    if family in ("anima", "moss") and mode == "edit":
        mode = "i2i"
    if family in ("qwen", "krea2") and mode == "i2i":
        mode = "edit"
    if family in ("krea2", "qwen") and mode == "regional_edit":
        if not any(values.get(k) for k in ("region_boxes", "protected_boxes", "brush_mask")):
            raise CreatorWorkflowError("regional_edit requires region_boxes, protected_boxes or brush_mask")
        mode = "edit"
        if family == "qwen":
            from .shared_edits import reference_images
            if len(reference_images(values)) + bool(values.get("input_image")) > 1:
                mode = "multi"
    builder = import_module("." + {"qwen": "qwen21"}.get(family, family), __name__ + ".families")
    result = builder.build(prefix + "_" + mode, values, object_info)
    if object_info is not None:
        for stage in result.get("stages") or (result,):
            check_model_inputs(stage["workflow"], object_info)
    return result
