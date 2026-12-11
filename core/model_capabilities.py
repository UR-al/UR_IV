"""Workspace routing and CPU-only capability discovery for the Settings/Creator UI."""
from __future__ import annotations

from dataclasses import dataclass

from core.generation_family import WORKSPACE_FAMILIES, canonical_workspace_family, family_display_label


TORCH_COMPILE_MODES = ("off", "inductor_dynamic", "inductor_static")


@dataclass(frozen=True)
class AccelerationPolicy:
    attention_mode: str = "sdpa"
    torch_compile: str = "off"
    compile_vae: bool = False
    fast_png_transfer: bool = False
    disable_live_preview: bool = False
    fp32_stream: bool = True
    spectrum: bool = False
    qwen2d_vae: bool = True
    h3_first_block_cache: bool = True
    h3_pdmd_4step: bool = False
    h3_motion_booster: bool = False

    def __post_init__(self):
        if self.attention_mode not in ("sdpa", "sage", "sageattention"):
            raise ValueError("attention_mode must be sdpa or sage")
        if self.torch_compile not in TORCH_COMPILE_MODES:
            raise ValueError("torch_compile must be off, inductor_dynamic or inductor_static")
        for name, value in vars(self).items():
            if name not in ("attention_mode", "torch_compile") and type(value) is not bool:
                raise ValueError(f"{name} must be a boolean")


def lossless_acceleration_payload_from_prefs(prefs) -> dict:
    """Extract lossless ComfyUI acceleration toggles stored in ui_prefs['workspaceAcceleration']."""
    if not isinstance(prefs, dict):
        return {}
    stored = prefs.get("workspaceAcceleration")
    if not isinstance(stored, dict):
        return {}
    out = {}
    if stored.get("torch_compile") in TORCH_COMPILE_MODES and stored["torch_compile"] != "off":
        out["torch_compile"] = stored["torch_compile"]
    for key in ("compile_vae", "fast_png_transfer", "disable_live_preview"):
        if stored.get(key) is True:
            out[key] = True
    return out


@dataclass(frozen=True)
class ModelFamilyCapabilities:
    family: str
    display_label: str
    modes: tuple[str, ...]
    regional_box_editing: bool
    protected_region_zero_diff: bool
    clothing_modes: tuple[str, ...]
    brush_mask: bool
    lanpaint: bool
    reference_slots: tuple[int, ...]
    acceleration: AccelerationPolicy
    node_features: tuple[str, ...]


_MODES = {
    "anima": ("t2i", "i2i", "reference", "regional_edit"),
    "moss": ("t2i", "i2i", "reference", "regional_edit"),
    "krea2": ("t2i", "edit", "reference", "hires", "regional_edit"),
    "qwen": ("t2i", "edit", "multi", "regional_edit"),
    "sdxl": ("t2i", "i2i", "reference", "regional_edit"),
    "minimax_h3": ("t2v", "i2v", "v2v", "ref2va", "person_swap"),
}

# Alternatives are OR-ed; each alternative lists every node needed together.
_IMAGE_EDIT_FEATURES = {
    "clothing_preservation": (("URIVClothingComposite",), ("GemmaMossClothingComposite",)),
    "lanpaint": (("LanPaint_KSampler",),),
}
_FAMILY_FEATURES = {
    "anima": {"siglip2": (("GemmaAnimaIPAdapterLoader", "GemmaAnimaIPAdapterApply"),),
              "snapref": (("SnapRef",),), "snapref_mix": (("SnapRefMixSockets",),),
              "spectrum": (("SpectrumKSampler",),), "prompt_formatter": (("AnimaPromptFormatter",),)},
    "moss": {"fp32_stream": (("MOSSStreamFP32",),), "reference_edit": (("MOSSi2iReference",),),
             "snapref": (("SnapRefMossAdvanced",),), "layout": (("MOSSImageLayoutStudio",),),
             "spectrum": (("MossSpectrumKSampler",),)},
    "krea2": {"identity_edit": (("Krea2EditModelPatch", "Krea2EditGroundedEncode"),),
              "reference_cards": (("KGKrea2ImageGuideCardV10", "KGTextEncodeKreaImageReferencesV10"),),
              "concept_sliders": (("KGKrea2ConceptSliderCardV1", "KGKrea2ConceptSliderStackV1"),)},
    "qwen": {"multi": (("TextEncodeQwenImage21",),), "restore_png_alpha": (("JoinImageWithAlpha",),)},
    "sdxl": {"reference": (("CLIPVisionLoader", "CLIPVisionEncode", "unCLIPConditioning"),)},
    "minimax_h3": {"first_block_cache": (("ApplyMiniMaxH3FirstBlockCache",),),
                   "pdmd_4step": (("GemmaH3PDMDLoRA",), ("LoraLoaderModelOnly",)),
                   "motion_booster": (("GemmaH3MotionBooster",),),
                   "video_reference": (("GemmaVideoReferencePreprocessor",), ("LoadVideo", "GetVideoComponents")),
                   "person_swap": (("GemmaPersonSwapVideo", "GemmaPersonSwapAutoPrompt"),)},
}


def _node_features(key):
    common = _IMAGE_EDIT_FEATURES if key in WORKSPACE_FAMILIES else {}
    return {
        **common,
        "sage_attention": (("PathchSageAttentionKJ",),),
        "torch_compile": (("TorchCompileModelAdvanced",), ("TorchCompileModel",)),
        "torch_compile_vae": (("TorchCompileVAE",),),
        **_FAMILY_FEATURES[key],
    }


def get_family_capabilities(family) -> ModelFamilyCapabilities:
    key = canonical_workspace_family(family)
    image = key in WORKSPACE_FAMILIES
    policy = AccelerationPolicy(fp32_stream=key == "moss", qwen2d_vae=key == "anima",
                                h3_first_block_cache=key == "minimax_h3")
    return ModelFamilyCapabilities(key, family_display_label(key), _MODES[key], image, image,
                                   ("contour", "color") if image else (), image, image,
                                   (1, 2, 3, 4) if image else (), policy, tuple(_node_features(key)))


def list_workspace_families() -> tuple[str, ...]:
    """Ordered image-workspace IDs. MiniMax H3 is available in the video workspace."""
    return WORKSPACE_FAMILIES


def check_family_availability(family, object_info) -> dict:
    """Check the default generation path against registered classes and loader choices."""
    from core.comfy_workflows import build_family_workflow
    from core.comfy_workflows.graph import WorkflowGraph

    cap = get_family_capabilities(family)
    mode = cap.modes[0]
    result = {"family": cap.family, "available": False, "missing_nodes": [], "schema_errors": [], "reason": "",
              "registered_features": {
                  key: None if object_info is None else any(all(n in object_info for n in group) for group in alternatives)
                  for key, alternatives in _node_features(cap.family).items()
              },
              "checked": object_info is not None}
    if object_info is None:
        result["reason"] = "Server /object_info has not been supplied"
        return result
    try:
        built = build_family_workflow(cap.family, mode, {"prompt": "preview"}, object_info)
        result["missing_nodes"] = sorted(set(built["required_node_types"]) - object_info.keys())
        if result["missing_nodes"]:
            result["reason"] = "Missing nodes: " + ", ".join(result["missing_nodes"])
        elif all("output" in object_info[n] and "input" in object_info[n] for n in built.required_node_types):
            result["schema_errors"] = WorkflowGraph(built.workflow).validate_against_object_info(object_info)
            result["reason"] = "; ".join(result["schema_errors"])
        result["available"] = not result["reason"]
    except ValueError as exc:
        result["reason"] = str(exc)
    return result
