"""Anima diffusion, native/expanded text conditioning and image references."""
from __future__ import annotations

import re

from core.comfy_workflows import shared_edits
from core.comfy_workflows.graph import (
    WorkflowGraph, add_image_output, apply_attention, apply_vae_compile, choices_for, model_choice,
)
from core.creator_workflows import (
    CreatorWorkflowError, _choice, _relative_filename, _text, workflow_result,
)
from ._image import (
    canvas, dimension_metadata, edit_source, flag, generated_image, linked, load_image,
    mode_inputs, number, references, sampler_controls, sampling_image,
)

_LORA_TAG_RE = re.compile(r"<lora:([^>]+)>", re.IGNORECASE)
_ROUTED_OPT_RE = re.compile(r":(?:rc|era|shared|e\d+|mix)=", re.IGNORECASE)


def _apply_anima_loras(graph, model, clip, positive_text, negative_text, object_info, lora_mix=None):
    """Apply ``<lora:...>`` tags (regular Anima LoRAs, LoRA Mix groups, and routed-LoKr files) before conditioning.

    When no ``<lora:...>`` tags appear in either prompt, the graph is left untouched.
    Prefer the bundled ``AIStudioLoraStack`` node (which handles both routed-LoKr, ``mix=`` groups,
    and standard Anima block-remapped LoRAs, plus trigger stripping); fall back to
    ``ForgeNeoAnimaLoraLoader`` or ``LoraLoader`` only for plain tags when ``AIStudioLoraStack`` is unavailable.
    """
    if not (_LORA_TAG_RE.search(positive_text) or _LORA_TAG_RE.search(negative_text)):
        return model, clip, positive_text, negative_text

    from core.lora_mix import lora_mix_stack_inputs, normalize_lora_mix

    mix_cfg = normalize_lora_mix(lora_mix) if isinstance(lora_mix, dict) else None
    mix_inputs = lora_mix_stack_inputs(mix_cfg) if mix_cfg else {}

    has_stack = object_info is None or "AIStudioLoraStack" in object_info
    if has_stack:
        stack_kwargs = {
            "model": model,
            "clip": clip,
            "positive": positive_text,
            "negative": negative_text,
            **mix_inputs,
        }
        stack_id = graph.add_node("AIStudioLoraStack", **stack_kwargs)
        model, clip, positive_text, negative_text = (
            [stack_id, 0], [stack_id, 1], [stack_id, 2], [stack_id, 3],
        )
        if mix_cfg and mix_cfg["on"] and mix_cfg["order_free_dora"]:
            if object_info is None or "ForgeNeoDoraInferenceMode" in object_info:
                dora_id = graph.add_node(
                    "ForgeNeoDoraInferenceMode",
                    model=model,
                    enabled=True,
                    mode="LyCORIS fp32 (as trained)",
                    multi_lora="order-free (each from W0)",
                )
                model = [dora_id, 0]
        return model, clip, positive_text, negative_text

    if _ROUTED_OPT_RE.search(positive_text) or _ROUTED_OPT_RE.search(negative_text) or (mix_cfg and mix_cfg["on"]):
        raise CreatorWorkflowError(
            "Routed LoRA / LoRA Mix를 사용하려면 ComfyUI에 AI Studio 노드 팩(AIStudioLoraStack)이 필요합니다."
        )

    from core.comfy_workflow_compiler import parse_lora_tags
    loras, (clean_pos, clean_neg) = parse_lora_tags(positive_text, negative_text)
    loader_cls = "ForgeNeoAnimaLoraLoader" if "ForgeNeoAnimaLoraLoader" in object_info else "LoraLoader"
    for spec in loras:
        node_id = graph.add_node(
            loader_cls,
            model=model,
            clip=clip,
            lora_name=spec.name,
            strength_model=spec.strength_model,
            strength_clip=spec.strength_clip,
        )
        model, clip = [node_id, 0], [node_id, 1]
    return model, clip, clean_pos, clean_neg


def _snapref_adapter(params, object_info, variant, cls, mode):
    """Original weights fit base and 2.9B. The 3.8B loader needs the pack's 52-block copy."""
    expanded = variant == "3.8b"
    if expanded:
        default = "snapref_v3-3.8B__52b.safetensors"
        patterns = ("snapref_v3__52b.safetensors", "snapref_v3_fp8-3.8b__52b.safetensors", "snapref_v3_fp8__52b.safetensors",
                    "snapref_v3*52b*.safetensors", "snapref_v3*3.8b*.safetensors",
                    "*snapref*v2s*52b*.safetensors", "*snapref*v2s*3.8b*.safetensors")
        if cls == "SnapRef" and mode != "style":
            patterns += ("snapref_v2a*52b.safetensors",)
    else:
        default = "snapref_v3.safetensors"
        # Older installs may have only another V2s preview. Exclude converted layout copies.
        choices = choices_for(object_info, cls, "adapter") or ()
        previews = {s.replace("\\", "/").rsplit("/", 1)[-1].casefold() for s in choices if isinstance(s, str)}
        patterns = ("snapref_v3_fp8.safetensors", "snapref_v2s_pre1.safetensors") + tuple(
            sorted(s for s in previews if re.fullmatch(r"snapref_v2s_pre\d+(?:_fp8)?\.safetensors", s)))
    name = model_choice(params, "anima_snapref", default, patterns, object_info, cls, "adapter")
    base = name.replace("\\", "/").rsplit("/", 1)[-1].casefold()
    if expanded and re.fullmatch(r"snapref_(?:v3|v2s_pre\d+|v2a)(?:_fp8)?\.safetensors", base):
        raise CreatorWorkflowError("Anima 3.8B requires a SnapRef adapter trained or converted for 52 blocks")
    if not expanded and base.endswith("__52b.safetensors"):
        raise CreatorWorkflowError("Anima 2.9B에는 52블록 변환본 대신 원본 SnapRef 파일을 선택하세요.")
    return name


def _reference(graph, params, assets, object_info, variant, model, clip, vae, filenames):
    engine = _choice(params.get("reference_engine", "snapref"), "reference_engine",
                     {"snapref", "snapref_mix", "siglip2"})
    strength = number(params, "reference_strength", 1., 0., 2.)
    fidelity = number(params, "reference_fidelity", 1., 0., 1.)
    imgs = [load_image(graph, name) for name in filenames]
    if engine == "siglip2":
        if len(imgs) != 1:
            raise CreatorWorkflowError("SigLIP2 takes one reference image")
        name = model_choice(params, "anima_ip_adapter", "anima_ip_adapter.safetensors",
                            ("*anima*ip*adapter*.safetensors", "*ip*adapter*.safetensors"),
                            object_info, "GemmaAnimaIPAdapterLoader", "ip_adapter_name")
        assets["anima_ip_adapter"] = name
        adapter = linked(graph, "GemmaAnimaIPAdapterLoader", ip_adapter_name=name, auto_download=False)
        model = linked(graph, "GemmaAnimaIPAdapterApply", model=model, ip_adapter=adapter,
                       ref_image=imgs[0], strength=strength, ref_image_size=512, siglip_layer=-1,
                       ip_cfg_scale=number(params, "ip_cfg_scale", 4., 1., 10.),
                       ip_cfg_separate=False, gray_null=False, use_lora=True)
        heatmap = None
        if flag(params, "visualize_reference"):
            heatmap = linked(graph, "GemmaAnimaIPAdapterVisualize", ip_adapter=adapter,
                             ref_image=imgs[0], mode="combined", opacity=.6)
        return model, heatmap

    snapref_mode = _choice(params.get("snapref_mode", "cs"), "snapref_mode", {"cs", "char", "style"})
    two = flag(params, "two_characters") and snapref_mode != "style"
    use_mix = engine == "snapref_mix" or params.get("reference_roles") is not None
    if two and not use_mix and len(imgs) > 2:
        raise CreatorWorkflowError("SnapRef 2인은 인물당 한 장씩 사용합니다. 그림체를 추가하려면 Mix를 선택하세요.")
    if not use_mix and len(imgs) > 3 and "snapref_mode" in params:
        raise CreatorWorkflowError("SnapRef 참조 네 장을 함께 쓰려면 Mix를 선택하세요.")
    # Four references in a saved workspace used the Mix sockets before there was a mode picker.
    use_mix = use_mix or len(imgs) == 4
    cls = "SnapRefMixSockets" if use_mix else "SnapRef"
    name = _snapref_adapter(params, object_info, variant, cls, snapref_mode)
    assets["anima_snapref"] = name
    inputs = dict(model=model, clip=clip, vae=vae, adapter=name, fidelity=fidelity)
    if two:
        spec = (object_info or {}).get(cls, {}).get("input", {})
        if spec and not any("two_characters" in spec.get(group, {}) for group in ("optional", "required")):
            raise CreatorWorkflowError(f"{cls}에 2인 입력이 없습니다. SnapRef 노드를 V3로 업데이트하세요.")
        if re.search(r"(?:^|[/\\])snapref_v[12]", name, re.I):
            raise CreatorWorkflowError("2인 참조에는 SnapRef V3 가중치가 필요합니다.")
        inputs["two_characters"] = True
    if use_mix:
        default_slots = (("character", "character_2", "style", "style_2") if two
                         else ("character", "style", "character_2", "style_2"))
        slots = params.get("reference_roles", default_slots[:len(imgs)])
        allowed = {"character", "character_2", "style", "style_2"}
        if (not isinstance(slots, (tuple, list)) or len(slots) != len(imgs)
                or any(not isinstance(role, str) or role not in allowed for role in slots)
                or len(set(slots)) != len(slots)):
            raise CreatorWorkflowError("reference_roles must assign a unique Mix socket to each picture")
        style_strength = number(params, "style_strength", 1., 0., 2.)
        if not any((strength if role.startswith("character") else style_strength) > 0 for role in slots):
            raise CreatorWorkflowError("연결된 캐릭터나 그림체 중 하나 이상의 세기를 0보다 높이세요.")
        inputs.update(zip(slots, imgs))
        character_mode = "Character & Style" if params.get("snapref_mode") == "cs" else "Character"
        inputs.update(character_mode=character_mode, character_strength=strength, style_strength=style_strength)
    else:
        if strength <= 0:
            raise CreatorWorkflowError("SnapRef 참조 세기를 0보다 높이세요.")
        inputs.update(image=imgs[0], mode=snapref_mode, ref_in_uncond=False, ref_megapixels=1.)
        if two:
            inputs["multi_layout"] = "separate"
        for index, img in enumerate(imgs, 1):
            if index > 1:
                inputs[f"image_{index}"] = img
            inputs[f"weight_{index}"] = strength
    return linked(graph, cls, **inputs), None


def build(mode, params, object_info=None):
    params = dict(params or {})
    mode = mode.removeprefix("anima_")
    if mode not in {"t2i", "i2i", "reference", "regional_edit"}:
        raise CreatorWorkflowError(f"Unknown Anima mode: {mode}")
    chosen_model = params.get("anima_unet", (params.get("model_preset") or {}).get("anima_unet", ""))
    default_variant = "3.8b" if "3.8b" in str(chosen_model).casefold() else "2.9b"
    variant = _choice(params.get("anima_variant", default_variant), "anima_variant", {"2.9b", "3.8b"})
    expanded = variant == "3.8b"
    graph = WorkflowGraph()
    assets = {}

    def asset(key, default, patterns, cls, field):
        assets[key] = model_choice(params, key, default, patterns, object_info, cls, field)
        return assets[key]

    if expanded:
        cls = "ForgeNeoAnima38V2Loader"
        model = linked(graph, cls, model_name=asset("anima_unet", "Anima-3.8B-v1.1.safetensors",
                       ("anima-3.8b-v1*.safetensors",), cls, "model_name"))
        cls = "ForgeNeoAnimaQwen35Loader"
        expanded_clip = linked(graph, cls, qwen35_model=asset("anima_qwen35", "qwen35_4b.safetensors",
                               ("qwen35_4b*.safetensors",), cls, "qwen35_model"))
    else:
        model = linked(graph, "UNETLoader", unet_name=asset("anima_unet",
                       "Anima-2.9B-preview-v1.safetensors", ("anima-2.9b*.safetensors",),
                       "UNETLoader", "unet_name"), weight_dtype="default")
    clip = linked(graph, "CLIPLoader", clip_name=asset("anima_clip", "qwen_3_06b_base.safetensors",
                  ("qwen_3_06b_base*.safetensors",), "CLIPLoader", "clip_name"),
                  type="stable_diffusion", device="default")
    if flag(params, "qwen2d_vae", True):
        vae_default = "Qwen2D-Anime-dense-440k_ema_epoch_1.safetensors"
        vae_patterns = ("qwen2d-anime*.safetensors", "qwen_image_vae.safetensors")
    else:
        vae_default, vae_patterns = "qwen_image_vae.safetensors", ()
    vae = linked(graph, "VAELoader", vae_name=asset("anima_vae", vae_default, vae_patterns,
                                                    "VAELoader", "vae_name"))
    vae = apply_vae_compile(graph, vae, params, object_info)
    dims = canvas(params)
    _, _, iw, ih = dims
    source, mask = edit_source(graph, params, mode, object_info)

    raw_positive = _text(params.get("prompt"), "prompt", required=True)
    raw_negative = _text(params.get("negative_prompt", ""), "negative_prompt", required=False)
    model, clip, raw_positive, raw_negative = _apply_anima_loras(
        graph, model, clip, raw_positive, raw_negative, object_info,
        lora_mix=params.get("lora_mix"),
    )

    def conditioning(text):
        if flag(params, "prompt_formatter"):
            text = linked(graph, "AnimaPromptFormatter", text=text)
        if expanded:
            return linked(graph, "ForgeNeoAnima38V2Prompt", model=model, native_clip=clip,
                          qwen35_clip=expanded_clip, prompt=text)
        return linked(graph, "CLIPTextEncode", clip=clip, text=text)

    positive = conditioning(raw_positive)
    negative = conditioning(raw_negative)
    model = apply_attention(graph, model, params, object_info)
    filenames = references(params, mode)
    heatmap = None
    if filenames:
        model, heatmap = _reference(graph, params, assets, object_info, variant,
                                    model, clip, vae, filenames)
    if source:
        latent = linked(graph, "VAEEncode", pixels=sampling_image(graph, params, source, dims), vae=vae)
    else:
        latent = linked(graph, "EmptyLatentImage", width=iw, height=ih, batch_size=1)
    if mask is not None:
        latent = linked(graph, "SetLatentNoiseMask", samples=latent, mask=mask)
    controls = sampler_controls(params, steps=30, cfg=4.5, sampler="er_sde", scheduler="simple",
                                denoise=.65 if source else 1.)
    sampler_inputs = dict(controls, model=model, positive=positive, negative=negative, latent_image=latent)
    spectrum = flag(params, "spectrum")
    lanpaint = flag(params, "lanpaint")
    if lanpaint and (mask is None or spectrum):
        raise CreatorWorkflowError("LanPaint requires a masked edit and its own sampler")
    if spectrum:
        sample = graph.add_node("SpectrumKSampler", **sampler_inputs, mod_w_profile="off",
                                quality_tags="", quality_neg="", refresh_ratio=0., adaptive_smc_alpha=0.,
                                xattn_boost=1., fsg=False)
    else:
        sample = shared_edits.apply_lanpaint_sampler(graph, sampler_inputs, enabled=lanpaint,
                                                     object_info=object_info)
    image = generated_image(graph, params, sample, vae, source, mask, dims, object_info)
    prefix = _relative_filename(params.get("output_prefix", "Creator/Anima"), "output_prefix")
    output_ids = [add_image_output(graph, image, prefix, params)]
    if heatmap:
        output_ids.append(add_image_output(graph, heatmap, prefix + "_attention", params))
    metadata = dict(controls, **dimension_metadata(params, dims, source, mask),
                    anima_variant=variant, uses_reference_image=bool(filenames))
    custom = ("AIStudioLoraStack", "ForgeNeoAnimaLoraLoader", "ForgeNeoDoraInferenceMode",
              "ForgeNeoAnima38V2Loader", "ForgeNeoAnimaQwen35Loader", "ForgeNeoAnima38V2Prompt",
              "GemmaAnimaIPAdapterLoader", "GemmaAnimaIPAdapterApply", "GemmaAnimaIPAdapterVisualize",
              "SnapRef", "SnapRefMixSockets", "SpectrumKSampler", "AnimaPromptFormatter",
              "PathchSageAttentionKJ", "TorchCompileModelAdvanced", "TorchCompileVAE",
              "LanPaint_KSampler", "URIVClothingComposite", "GemmaMossClothingComposite")
    return workflow_result("anima_" + mode, graph.to_prompt(), output_ids, metadata, models=assets,
                           family="anima", inputs=mode_inputs(mode), custom_node_types=custom)
