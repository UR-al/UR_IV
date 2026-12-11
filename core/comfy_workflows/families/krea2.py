"""Krea 2 Turbo, image edit, hires and reference workflows for ComfyUI."""
from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from core.creator_workflows import (
    CreatorWorkflowError, _IMAGE_EXTENSIONS, _SAMPLERS, _align, _boolean, _choice,
    _hires_size, _integer, _node, _normalize_params, _number, _ref,
    _relative_filename, _resolve_model_preset, _size, _text, workflow_result,
)
from core.comfy_workflows.graph import (
    WorkflowGraph, apply_attention, resolve_creator_models, rewire_vae_compile,
)
from core.generation_family import KREA2_SEED_MAX
from core.comfy_workflows import shared_edits


_GUIDE_CARD = "KGKrea2ImageGuideCardV10"
_GUIDE_STACK = "KGTextEncodeKreaImageReferencesV10"
_SLIDER_CARD = "KGKrea2ConceptSliderCardV1"
_SLIDER_STACK = "KGKrea2ConceptSliderStackV1"


def _guide_inputs(image, options):
    return {
        "Reference image": image,
        "How strongly this image guides": _number(options.get("strength", 0.2), "guide strength",
                                                  minimum=0, maximum=3),
        "Use image for": _text(options.get("purpose", "balanced"), "guide purpose", required=True),
        "Manual mode borrows": "overall image",
        "Prepare image by": "use image as-is",
        "Color kept": 1.0,
        "Small details kept": 1.0,
        "Study this image at": "use stack setting",
        "Frame this reference by": "use stack setting",
        "Subject copying": "recipe decides",
        "Early layout guidance": 1.0,
        "Final detail copying": 1.0,
        "Maximum image pull": 3.0,
        "Shape copied": 1.0,
        "Overall style reach": 1.0,
        "Guide direction": "toward this image",
        "When this card guides": "recipe decides",
        "Structure layers pull": 1.0,
        "Finish layers pull": 1.0,
    }


def _packet_options(raw, name, limit):
    if not isinstance(raw, (list, tuple)) or len(raw) > limit or not all(isinstance(x, Mapping) for x in raw):
        raise CreatorWorkflowError(f"{name} must be a list of up to {limit} objects")
    return raw


def _reference_conditioning(graph, params, filenames, prompt, loaded=None):
    cards = _packet_options(params.get("reference_cards", []), "reference_cards", len(filenames))
    sliders = _packet_options(params.get("concept_sliders", []), "concept_sliders", 8)
    if not filenames and not sliders:
        raise CreatorWorkflowError("krea2_reference needs reference_images or concept_sliders")
    guides = {}
    for i, filename in enumerate(filenames):
        image = (loaded or {}).get(filename) or graph.add_node("LoadImage", image=filename)
        inputs = _guide_inputs(graph.link(image), cards[i] if i < len(cards) else {})
        card = graph.add_node(_GUIDE_CARD, **inputs)
        guides[f"Reference {i + 1} guide card"] = graph.link(card)

    guide_conditioning = None
    if guides:
        stack = graph.add_node(_GUIDE_STACK, **{
            "Krea CLIP": _ref(2),
            "Final image prompt": prompt,
            "Written prompt strength": 1.0,
            "Image slider feel": "artist friendly - soft at low values",
            "Image detail level": "medium - balanced default (384)",
            "Image framing": "keep full image shape",
            "When images guide": "smart per-card timing",
            "Early-to-final handoff": 0.40,
            "Text/logo guard prompt handling": "gentle guard - keep my prompt words",
            "Balance strong cards": "off - use my values",
            "Reuse image studies": "reuse between runs - faster tuning",
            **guides,
        })
        guide_conditioning = graph.link(stack)
    if not sliders:
        return guide_conditioning

    axes = {}
    for i, slider in enumerate(sliders, 1):
        card = graph.add_node(_SLIDER_CARD, **{
            "What this slider changes": _text(slider.get("description"), "slider description", required=True),
            "Slider value": _number(slider.get("value", 0), "slider value", minimum=-6, maximum=6),
            "What +6 looks like (optional)": _text(slider.get("increase", ""), "increase", required=False),
            "What -6 looks like (optional)": _text(slider.get("decrease", ""), "decrease", required=False),
        })
        axes[f"Slider {i}"] = graph.link(card)
    stack = graph.add_node(_SLIDER_STACK, **{
        "Krea CLIP": _ref(2),
        "Final image prompt": prompt,
        "Overall slider reach": 1.0,
        "Reuse slider studies": "reuse between runs - faster tuning",
        **axes,
    })
    if guide_conditioning is None:
        return graph.link(stack)
    # Keep the V10 stack's early/final schedule. Combining conditioning
    # entries lets Comfy apply each entry over its own timestep range.
    combined = graph.add_node("ConditioningCombine", conditioning_1=guide_conditioning,
                              conditioning_2=graph.link(stack))
    return graph.link(combined)


def build(mode, params, object_info=None):
    """Build a Creator envelope, retaining the legacy node IDs for saved jobs."""
    params = _normalize_params(mode, params)
    preset = params.get("model_preset")
    models = resolve_creator_models(_resolve_model_preset(preset), preset, object_info)
    refs = shared_edits.reference_images(params)
    if mode == "krea2_edit":
        explicit_identity = params.get("reference_image")
        reference_count = len(refs) + int(bool(explicit_identity and explicit_identity not in refs))
        if reference_count > 4:
            raise CreatorWorkflowError("krea2_edit supports at most four reference images")
        if refs and not explicit_identity:
            params["reference_image"] = refs[0]
        prompt, outputs, metadata = _build_krea2_edit(params, models, object_info)
        if len(refs) > 1 or (explicit_identity and refs) or params.get("reference_cards") or params.get("concept_sliders"):
            extended = WorkflowGraph(prompt)
            loaded = {node["inputs"]["image"]: key for key, node in prompt.items() if node["class_type"] == "LoadImage"}
            guidance = _reference_conditioning(extended, params, refs, prompt["8"]["inputs"]["prompt"], loaded)
            combined = extended.add_node("ConditioningCombine", conditioning_1=_ref(8), conditioning_2=guidance)
            extended.set_input("11", "positive", extended.link(combined))
            prompt = extended.to_prompt()
        metadata["reference_count"] = reference_count
    elif mode == "krea2_hires":
        prompt, outputs, metadata = _build_krea2_hires(params, models)
    elif mode in ("krea2_t2i", "krea2_reference"):
        if mode == "krea2_reference":
            for name in ("input_image", "reference_image"):
                if params.get(name):
                    filename = _relative_filename(params[name], name, extensions=_IMAGE_EXTENSIONS)
                    refs = [filename, *refs] if name == "input_image" else [*refs, filename]
            if len(refs) > 4:
                raise CreatorWorkflowError("krea2_reference supports at most four images")
        prompt, outputs, metadata = _build_krea2_t2i(params, models)
        if mode == "krea2_reference" or refs or params.get("concept_sliders"):
            text = prompt.pop("4")["inputs"]["text"]
            extended = WorkflowGraph(prompt)
            conditioning = _reference_conditioning(extended, params, refs, text)
            extended.set_input("5", "conditioning", conditioning)
            extended.set_input("8", "positive", conditioning)
            prompt = extended.to_prompt()
            metadata.update(reference_count=len(refs), concept_slider_count=len(params.get("concept_sliders", [])))
    else:
        raise CreatorWorkflowError(f"Unsupported Krea 2 mode {mode!r}")
    if params.get("attention_mode", "sdpa") != "sdpa" or params.get("torch_compile", "off") != "off":
        extended = WorkflowGraph(prompt)
        sampler = "11" if mode == "krea2_edit" else "12" if mode == "krea2_hires" else "8"
        model = apply_attention(extended, prompt[sampler]["inputs"]["model"], params, object_info)
        extended.set_input(sampler, "model", model)
        prompt = extended.to_prompt()
    prompt = rewire_vae_compile(prompt, "3", params, object_info)
    if params.get("fast_png_transfer", False):
        for out_id in outputs:
            node = prompt.get(str(out_id))
            if isinstance(node, dict) and node.get("class_type") == "SaveImage":
                node["class_type"] = "PreviewImage"
                node["inputs"] = {"images": node["inputs"]["images"]}
    return workflow_result(mode, prompt, outputs, metadata, models=models, family="krea2",
                           inputs=["prompt", "reference_images?"], outputs=["image"],
                           custom_node_types=(_GUIDE_CARD, _GUIDE_STACK, _SLIDER_CARD, _SLIDER_STACK,
                                              "Krea2EditGroundedEncode", "Krea2EditModelPatch",
                                              "LanPaint_KSampler", "URIVClothingComposite", "GemmaMossClothingComposite",
                                              "PathchSageAttentionKJ", "TorchCompileModelAdvanced", "TorchCompileVAE"))


def _build_krea2_t2i(
    params: Mapping[str, Any],
    models: Mapping[str, str],
) -> tuple[dict[str, dict[str, Any]], list[str], dict[str, Any]]:
    """Build the native ComfyUI Krea 2 Turbo text-to-image graph.

    This mirrors Comfy's official Turbo template: eight distilled Euler/simple
    steps at CFG 1, with the positive conditioning zeroed for the unconditional
    branch.  The optional TextFusion LoRA is deliberately off by default so the
    three official Krea model files are sufficient for T2I.
    """

    prompt = _text(params.get("prompt"), "prompt", required=True)
    width, height = _size(params, default=(1024, 1024), minimum=256, maximum=4096)
    internal_width = _align(width, 8)
    internal_height = _align(height, 8)
    seed = _integer(params.get("seed", 1), "seed", minimum=0, maximum=KREA2_SEED_MAX)
    steps = _integer(params.get("steps", 8), "steps", minimum=1, maximum=80)
    cfg = _number(params.get("cfg", 1), "cfg", minimum=1, maximum=10)
    sampler = _choice(params.get("sampler", "euler"), "sampler", _SAMPLERS)
    output_prefix = _relative_filename(
        params.get("output_prefix", "Krea2/T2I"),
        "output_prefix",
    )
    use_textfusion = _boolean(params.get("use_textfusion", False), "use_textfusion")
    textfusion_strength = _number(
        params.get("textfusion_strength", 0.35),
        "textfusion_strength",
        minimum=0,
        maximum=1.5,
    )

    graph: dict[str, dict[str, Any]] = {
        "1": _node("UNETLoader", unet_name=models["krea2_unet"], weight_dtype="default"),
        "2": _node("CLIPLoader", clip_name=models["krea2_clip"], type="krea2", device="default"),
        "3": _node("VAELoader", vae_name=models["krea2_vae"]),
        "4": _node("CLIPTextEncode", text=prompt, clip=_ref(2)),
        "5": _node("ConditioningZeroOut", conditioning=_ref(4)),
        "6": _node(
            "EmptyLatentImage",
            width=internal_width,
            height=internal_height,
            batch_size=1,
        ),
    }
    model_ref = _ref(1)
    if use_textfusion:
        graph["7"] = _node(
            "LoraLoaderModelOnly",
            model=model_ref,
            lora_name=models["krea2_textfusion_lora"],
            strength_model=textfusion_strength,
        )
        model_ref = _ref(7)
    graph["8"] = _node(
        "KSampler",
        seed=seed,
        steps=steps,
        cfg=cfg,
        sampler_name=sampler,
        scheduler="simple",
        denoise=1,
        model=model_ref,
        positive=_ref(4),
        negative=_ref(5),
        latent_image=_ref(6),
    )
    graph["9"] = _node("VAEDecode", samples=_ref(8), vae=_ref(3))
    image_ref = _ref(9)
    if (internal_width, internal_height) != (width, height):
        graph["10"] = _node(
            "ImageCrop",
            width=width,
            height=height,
            x=(internal_width - width) // 2,
            y=(internal_height - height) // 2,
            image=image_ref,
        )
        image_ref = _ref(10)
    graph["11"] = _node("SaveImage", filename_prefix=output_prefix, images=image_ref)
    return graph, ["11"], {
        "width": width,
        "height": height,
        "internal_width": internal_width,
        "internal_height": internal_height,
        "seed": seed,
        "steps": steps,
        "cfg": cfg,
        "sampler": sampler,
        "scheduler": "simple",
    }


def _build_krea2_edit(
    params: Mapping[str, Any],
    models: Mapping[str, str],
    object_info=None,
) -> tuple[dict[str, dict[str, Any]], list[str], dict[str, Any]]:
    prompt = _text(params.get("prompt"), "prompt", required=True)
    input_image = _relative_filename(
        params.get("input_image"),
        "input_image",
        extensions=_IMAGE_EXTENSIONS,
    )
    reference_image = ""
    if params.get("reference_image"):
        reference_image = _relative_filename(
            params.get("reference_image"),
            "reference_image",
            extensions=_IMAGE_EXTENSIONS,
        )
    width, height = _size(params, default=(1024, 1024), minimum=256, maximum=4096)
    internal_width = _align(width, 16)
    internal_height = _align(height, 16)
    seed = _integer(params.get("seed", 1), "seed", minimum=0, maximum=KREA2_SEED_MAX)
    fidelity = _number(params.get("fidelity", 4), "fidelity", minimum=0.5, maximum=12)
    steps = _integer(params.get("steps", 15), "steps", minimum=1, maximum=80)
    # KSampler creates int(steps / denoise) intermediate sigmas. Use the
    # same positive floor as hires so a tiny edit does not create a huge schedule.
    denoise = _number(params.get("denoise", 1), "denoise", minimum=0.05, maximum=1)
    cfg = _number(params.get("cfg", 1), "cfg", minimum=1, maximum=10)
    sampler = _choice(params.get("sampler", "euler"), "sampler", _SAMPLERS)
    grounding_px = _integer(params.get("grounding_px", 768), "grounding_px", minimum=256, maximum=2048)
    output_prefix = _relative_filename(
        params.get("output_prefix", "Creator/Krea2Edit"),
        "output_prefix",
    )
    use_textfusion = _boolean(params.get("use_textfusion", False), "use_textfusion")
    textfusion_strength = _number(
        params.get("textfusion_strength", 0.35),
        "textfusion_strength",
        minimum=0,
        maximum=1.5,
    )

    graph: dict[str, dict[str, Any]] = {
        "1": _node("UNETLoader", unet_name=models["krea2_unet"], weight_dtype="default"),
        "2": _node("CLIPLoader", clip_name=models["krea2_clip"], type="krea2", device="default"),
        "3": _node("VAELoader", vae_name=models["krea2_vae"]),
        "5": _node("LoadImage", image=input_image),
        "6": _node("VAEEncode", pixels=_ref(5), vae=_ref(3)),
        "7": _node(
            "EmptySD3LatentImage",
            width=internal_width,
            height=internal_height,
            batch_size=1,
        ),
        "8": _node(
            "Krea2EditGroundedEncode",
            clip=_ref(2),
            prompt=prompt,
            image=_ref(5),
            grounding_px=grounding_px,
            system_prompt="",
        ),
        "9": _node(
            "Krea2EditGroundedEncode",
            clip=_ref(2),
            prompt="",
            image=_ref(5),
            grounding_px=grounding_px,
            system_prompt="",
        ),
    }
    if reference_image:
        graph["16"] = _node("LoadImage", image=reference_image)
        graph["17"] = _node("VAEEncode", pixels=_ref(16), vae=_ref(3))
        graph["8"]["inputs"]["image_b"] = _ref(16)
        graph["9"]["inputs"]["image_b"] = _ref(16)
    base_model_ref = _ref(1)
    if use_textfusion:
        graph["15"] = _node(
            "LoraLoaderModelOnly",
            model=base_model_ref,
            lora_name=models["krea2_textfusion_lora"],
            strength_model=textfusion_strength,
        )
        base_model_ref = _ref(15)
    graph["4"] = _node(
        "LoraLoaderModelOnly",
        model=base_model_ref,
        lora_name=models["krea2_identity_lora"],
        strength_model=1,
    )
    patch_inputs: dict[str, Any] = {
        "model": _ref(4),
        "source_latent": _ref(6),
        "ref_boost": fidelity,
        "ref_boost_a": 1,
        "fit_mode": "fit",
        "vae": _ref(3),
        "source_image": _ref(5),
        "target_latent": _ref(7),
    }
    if reference_image:
        patch_inputs["source_latent_b"] = _ref(17)
        patch_inputs["source_image_b"] = _ref(16)
    graph["10"] = _node(
        "Krea2EditModelPatch",
        **patch_inputs,
    )
    graph["11"] = _node(
        "KSampler",
        seed=seed,
        steps=steps,
        cfg=cfg,
        sampler_name=sampler,
        scheduler="simple",
        denoise=denoise,
        model=_ref(10),
        positive=_ref(8),
        negative=_ref(9),
        latent_image=_ref(7),
    )
    graph["12"] = _node("VAEDecode", samples=_ref(11), vae=_ref(3))
    image_ref = _ref(12)
    if (internal_width, internal_height) != (width, height):
        graph["13"] = _node(
            "ImageCrop",
            width=width,
            height=height,
            x=(internal_width - width) // 2,
            y=(internal_height - height) // 2,
            image=image_ref,
        )
        image_ref = _ref(13)
    graph["14"] = _node("SaveImage", filename_prefix=output_prefix, images=image_ref)
    extended = WorkflowGraph(graph)
    original, mask = shared_edits.prepare_edit(extended, params, _ref(5), object_info)
    if denoise < 1 or mask is not None:
        resized = extended.add_node("ImageScale", image=original, width=internal_width,
                                    height=internal_height, upscale_method="lanczos", crop="disabled")
        encoded = extended.add_node("VAEEncode", pixels=extended.link(resized), vae=_ref(3))
        latent = extended.link(encoded)
        if mask is not None:
            masked = extended.add_node("SetLatentNoiseMask", samples=latent, mask=mask)
            latent = extended.link(masked)
        extended.set_input("11", "latent_image", latent)
    lanpaint = _boolean(params.get("lanpaint", False), "lanpaint")
    if lanpaint:
        sampler_inputs = extended.to_prompt()["11"]["inputs"]
        sampler_id = shared_edits.apply_lanpaint_sampler(
            extended, sampler_inputs, object_info=object_info,
        )
    final = shared_edits.finish_edit(extended, params, original, image_ref, mask, object_info)
    extended.set_input("14", "images", final)
    graph = extended.to_prompt()
    if lanpaint:
        graph["11"] = graph.pop(sampler_id)
    return graph, ["14"], {
        "width": width,
        "height": height,
        "internal_width": internal_width,
        "internal_height": internal_height,
        "seed": seed,
        "fidelity": fidelity,
        "steps": steps,
        "cfg": cfg,
        "sampler": sampler,
        "scheduler": "simple",
        "denoise": denoise,
        "uses_reference_image": bool(reference_image),
    }


def _build_krea2_hires(
    params: Mapping[str, Any],
    models: Mapping[str, str],
) -> tuple[dict[str, dict[str, Any]], list[str], dict[str, Any]]:
    prompt = _text(params.get("prompt", ""), "prompt", required=False)
    input_image = _relative_filename(
        params.get("input_image"),
        "input_image",
        extensions=_IMAGE_EXTENSIONS,
    )
    width, height, scale = _hires_size(params)
    internal_width = _align(width, 16)
    internal_height = _align(height, 16)
    seed = _integer(params.get("seed", 1), "seed", minimum=0, maximum=KREA2_SEED_MAX)
    steps = _integer(params.get("steps", 6), "steps", minimum=1, maximum=80)
    cfg = _number(params.get("cfg", 2), "cfg", minimum=1, maximum=10)
    denoise = _number(params.get("denoise", 0.45), "denoise", minimum=0.05, maximum=1)
    sampler = _choice(params.get("sampler", "euler"), "sampler", _SAMPLERS)
    output_prefix = _relative_filename(
        params.get("output_prefix", "Creator/Krea2Hires"),
        "output_prefix",
    )
    use_textfusion = _boolean(params.get("use_textfusion", False), "use_textfusion")
    textfusion_strength = _number(
        params.get("textfusion_strength", 0.35),
        "textfusion_strength",
        minimum=0,
        maximum=1.5,
    )

    graph: dict[str, dict[str, Any]] = {
        "1": _node("UNETLoader", unet_name=models["krea2_unet"], weight_dtype="default"),
        "2": _node("CLIPLoader", clip_name=models["krea2_clip"], type="krea2", device="default"),
        "3": _node("VAELoader", vae_name=models["krea2_vae"]),
        "4": _node("CLIPTextEncode", text=prompt, clip=_ref(2)),
        "5": _node("ConditioningZeroOut", conditioning=_ref(4)),
        "6": _node("LoadImage", image=input_image),
        "7": _node("UpscaleModelLoader", model_name=models["krea2_upscaler"]),
        "8": _node("ImageUpscaleWithModel", upscale_model=_ref(7), image=_ref(6)),
        "9": _node(
            "ImageScale",
            image=_ref(8),
            upscale_method="lanczos",
            width=internal_width,
            height=internal_height,
            crop="disabled",
        ),
        "10": _node("VAEEncode", pixels=_ref(9), vae=_ref(3)),
    }
    model_ref = _ref(1)
    if use_textfusion:
        graph["11"] = _node(
            "LoraLoaderModelOnly",
            model=model_ref,
            lora_name=models["krea2_textfusion_lora"],
            strength_model=textfusion_strength,
        )
        model_ref = _ref(11)
    graph["12"] = _node(
        "KSampler",
        seed=seed,
        steps=steps,
        cfg=cfg,
        sampler_name=sampler,
        scheduler="simple",
        denoise=denoise,
        model=model_ref,
        positive=_ref(4),
        negative=_ref(5),
        latent_image=_ref(10),
    )
    graph["13"] = _node("VAEDecode", samples=_ref(12), vae=_ref(3))
    image_ref = _ref(13)
    if (internal_width, internal_height) != (width, height):
        graph["14"] = _node(
            "ImageCrop",
            width=width,
            height=height,
            x=(internal_width - width) // 2,
            y=(internal_height - height) // 2,
            image=image_ref,
        )
        image_ref = _ref(14)
    graph["15"] = _node("SaveImage", filename_prefix=output_prefix, images=image_ref)
    return graph, ["15"], {
        "width": width,
        "height": height,
        "internal_width": internal_width,
        "internal_height": internal_height,
        "scale": scale,
        "seed": seed,
        "steps": steps,
        "cfg": cfg,
        "denoise": denoise,
    }
