"""MOSS-Image SFT graphs for text, image, adapter references and spatial edits."""
from __future__ import annotations

import json
import math
from collections.abc import Mapping

from core.comfy_workflows import shared_edits
from core.comfy_workflows.graph import (
    WorkflowGraph, add_image_output, apply_attention, apply_vae_compile, choices_for, model_choice,
)
from core.creator_workflows import (
    CreatorWorkflowError, _choice, _integer, _number, _relative_filename, _text, workflow_result,
)

from ._image import (
    canvas, dimension_metadata, edit_source, flag, generated_image, linked, load_image,
    mode_inputs, number, references, sampler_controls, sampling_image, use_source_canvas,
)


def _layout(graph, params, prompt, width, height):
    """Layout Studio consumes normalized xywh. Its STRING output is the prompt."""
    boxes = params.get("layout_boxes", [])
    if not isinstance(boxes, (list, tuple)):
        raise CreatorWorkflowError("layout_boxes must be a list of pixel boxes")
    normalized = []
    for box in boxes:
        if not isinstance(box, Mapping):
            raise CreatorWorkflowError("layout_boxes requires x, y, width, height")
        x = _number(box.get("x"), "layout.x", minimum=0, maximum=width)
        y = _number(box.get("y"), "layout.y", minimum=0, maximum=height)
        w = _number(box.get("width"), "layout.width", minimum=1, maximum=width-x)
        h = _number(box.get("height"), "layout.height", minimum=1, maximum=height-y)
        kind = _choice(box.get("type", "object"), "layout.type", {"object", "character", "text"})
        normalized.append(dict(x=x/width, y=y/height, w=w/width, h=h/height, type=kind,
                               desc=_text(box.get("description", box.get("desc", "")), "layout.description", required=False),
                               text=_text(box.get("text", ""), "layout.text", required=False)))
    state = json.dumps({"enabled": True, "prompt": prompt, "boxes": normalized},
                       ensure_ascii=False, separators=(",", ":"))
    return linked(graph, "MOSSImageLayoutStudio", width=width, height=height, state_json=state)


def _snapref(graph, params, models, model, vae, filenames, object_info):
    cls = "SnapRefMossAdvanced"
    # The PRE1 node (0.1.0) has no `mode` and reads a v4 file as a style adapter without a word: the person is lost.
    pre1_node = bool(object_info) and cls in object_info and not choices_for(object_info, cls, "mode")
    default, patterns = (("snapref_moss_v1_pre1.safetensors", ("snapref_moss_v1*.safetensors",)) if pre1_node
                         else ("snapref_moss_v4.safetensors", ("snapref_moss_v4*.safetensors",)))
    adapter = model_choice(params, "moss_snapref", default, (*patterns, "*snapref*moss*.safetensors"),
                           object_info, cls, "adapter")
    if pre1_node and "moss_v4" in adapter.lower():
        raise CreatorWorkflowError(
            "SnapRef MOSS v4 가중치는 snapref_moss 노드 4.0 이상이 필요합니다: ComfyUI 의 노드를 업데이트하거나 "
            "snapref_moss_v1_pre1.safetensors 를 고르세요.")
    models["moss_snapref"] = adapter
    weights = params.get("reference_weights", [1.] * len(filenames))
    if not isinstance(weights, (list, tuple)) or len(weights) != len(filenames):
        raise CreatorWorkflowError("reference_weights requires one value for each reference image")
    inputs = dict(model=model, vae=vae, adapter=adapter, strength=number(params, "reference_strength", 1., 0., 2.),
                  fidelity=number(params, "reference_fidelity", 1., 0., 1.),
                  background=_choice(params.get("reference_background", "auto"), "reference_background",
                                     {"auto", "remove", "keep"}))
    if not pre1_node:                     # node 4.x: "Auto" reads a v4 file as a style adapter, so say what these are
        inputs["mode"] = "Character"
    for index, (name, weight) in enumerate(zip(filenames, weights), 1):
        image = load_image(graph, name)
        inputs[f"image_{index}"] = image
        inputs[f"mask_{index}"] = graph.link(image[0], 1)
        inputs[f"weight_{index}"] = _number(weight, "reference_weights", minimum=0., maximum=2.)
    return linked(graph, cls, **inputs)


def build(mode, params, object_info=None):
    params = dict(params or {})
    mode = mode.removeprefix("moss_")
    if mode not in {"t2i", "i2i", "reference", "regional_edit"}:
        raise CreatorWorkflowError(f"Unknown MOSS mode: {mode}")
    graph = WorkflowGraph()
    models = {}

    def asset(key, default, patterns, cls, field):
        models[key] = model_choice(params, key, default, patterns, object_info, cls, field)
        return models[key]

    model = linked(graph, "UNETLoader", unet_name=asset("moss_unet", "moss_image_sft_bf16.safetensors",
                   ("moss_image_sft*.safetensors",), "UNETLoader", "unet_name"),
                   weight_dtype="default")
    if object_info is not None and "AIStudioTextEncoderLoader" in object_info:
        clip_name = asset("moss_clip", "qwen3.5_9b_moss_image_sft_bf16.safetensors",
                          ("*9b*moss*image*.safetensors",), "AIStudioTextEncoderLoader", "clip_name")
        clip = linked(graph, "AIStudioTextEncoderLoader", clip_name=clip_name, type="moss_image")
    else:
        clip = linked(graph, "CLIPLoader", clip_name=asset("moss_clip", "qwen3.5_9b_moss_image_sft_bf16.safetensors",
                      ("*9b*moss*image*.safetensors",), "CLIPLoader", "clip_name"), type="moss_image", device="default")
    vae = linked(graph, "VAELoader", vae_name=asset("moss_vae", "moss_image_vae_fp32.safetensors",
                 ("moss*vae*.safetensors",), "VAELoader", "vae_name"))
    vae = apply_vae_compile(graph, vae, params, object_info)
    fp32_stream = flag(params, "fp32_stream", True)
    if fp32_stream:
        model = linked(graph, "MOSSStreamFP32", model=model)
    model = apply_attention(graph, model, params, object_info)

    dims = canvas(params)
    width, height, iw, ih = dims
    source, mask = edit_source(graph, params, mode, object_info)
    scaled = None
    if source:
        scaled = sampling_image(graph, params, source, dims)
    filenames = references(params, mode)
    if filenames:
        model = _snapref(graph, params, models, model, vae, filenames, object_info)
        if fp32_stream:  # SnapRef Moss alone would meet the stream's fp32 latent and stop on a dtype mismatch
            model = linked(graph, "AIStudioMossReferenceStream", model=model)

    adapter_edit = flag(params, "use_i2i_reference") or bool(
        params.get("moss_i2i_lora") or (params.get("model_preset") or {}).get("moss_i2i_lora"))
    resolution = _integer(params.get("edit_resolution", min(2048, max(256, math.ceil(math.sqrt(iw * ih))))),
                          "edit_resolution", minimum=256, maximum=2048)
    if adapter_edit:
        if scaled is None:
            raise CreatorWorkflowError("MOSSi2iReference requires an i2i or regional_edit input image")
        cls = "MOSSi2iReference"
        lora = asset("moss_i2i_lora", "moss_image_edit.safetensors",
                     ("moss*edit*.safetensors", "moss*i2i*.safetensors"), cls, "lora_name")
        ref = graph.add_node(cls, model=model, vae=vae, image=scaled, lora_name=lora,
                             strength=number(params, "i2i_lora_strength", 1., -4., 4.),
                             resolution=resolution, ref_scale=1, task="auto", ref_cache="cpu")
        model, latent = graph.link(ref), graph.link(ref, 1)
    elif scaled:
        latent = linked(graph, "VAEEncode", vae=vae, pixels=scaled)
    else:
        latent = linked(graph, "EmptyFlux2LatentImage", width=iw, height=ih, batch_size=1)
    if mask is not None:
        latent = linked(graph, "SetLatentNoiseMask", samples=latent, mask=mask)

    task = _choice(params.get("caption_task", "default"), "caption_task",
                   {"default", "layout", "colorize", "sanitize", "decensor"})
    text = _text(params.get("prompt"), "prompt", required=task not in {"sanitize", "decensor"})
    if params.get("layout_boxes") or flag(params, "layout_studio"):
        if task not in {"layout", "default"}:
            raise CreatorWorkflowError("Layout Studio takes a layout or default caption task")
        if params.get("layout_boxes") and use_source_canvas(source, params):
            raise CreatorWorkflowError("Pixel layout_boxes in an image edit require source_size or size")
        text = _layout(graph, params, text, width, height)
    use_caption_helper = (
        task != "default"
        or object_info is None
        or "MOSSCaptionHelper" in object_info
    )
    if use_caption_helper:
        caption_inputs = dict(caption=text, task=task, resolution=resolution)
        if task == "colorize":
            if scaled is None:
                raise CreatorWorkflowError("colorize requires an input image")
            caption_inputs["image"] = scaled
        caption = linked(graph, "MOSSCaptionHelper", **caption_inputs)
    else:
        caption = text
    negative_text = _text(params.get("negative_prompt", ""), "negative_prompt", required=False)
    if flag(params, "i2i_vision_prompt"):
        if scaled is None:
            raise CreatorWorkflowError("i2i_vision_prompt requires an input image")
        positive = linked(graph, "MOSSi2iTextEncode", clip=clip, image=scaled, text=caption, resolution=resolution)
    else:
        positive = linked(graph, "CLIPTextEncode", clip=clip, text=caption)
    negative = linked(graph, "CLIPTextEncode", clip=clip, text=negative_text)
    controls = sampler_controls(params, steps=50, cfg=3., sampler="euler", scheduler="sgm_uniform",
                                denoise=.65 if scaled and not adapter_edit else 1.)
    sampler_inputs = dict(controls, model=model, positive=positive, negative=negative, latent_image=latent)
    shift = number(params, "shift", 5., 0., 100.)
    spectrum = flag(params, "spectrum")
    lanpaint = flag(params, "lanpaint")
    if lanpaint and (mask is None or spectrum):
        raise CreatorWorkflowError("LanPaint requires a masked edit and its own sampler")
    if spectrum:
        sample = graph.add_node("MossSpectrumKSampler", **sampler_inputs, shift=shift,
                                uncond_skip_layers="22", spectrum=True, flex_window=.5, compile=False)
    else:
        # Native MOSS expects timestep sigma. ModelSamplingSD3's 1000*sigma is for the other DiT.
        model = linked(graph, "ModelSamplingAuraFlow", model=model, shift=shift)
        sampler_inputs["model"] = linked(graph, "SkipLayerGuidanceDiTSimple", model=model,
                                         double_layers="", single_layers="22", start_percent=0., end_percent=1.)
        sample = shared_edits.apply_lanpaint_sampler(graph, sampler_inputs, enabled=lanpaint,
                                                     object_info=object_info)
    image = generated_image(graph, params, sample, vae, source, mask, dims, object_info, fit_canvas=adapter_edit)
    prefix = _relative_filename(params.get("output_prefix", "Creator/MOSS"), "output_prefix")
    output = add_image_output(graph, image, prefix, params)
    metadata = dict(controls, **dimension_metadata(params, dims, source, mask),
                    uses_reference_image=bool(filenames), i2i_reference=adapter_edit)
    custom = ("AIStudioTextEncoderLoader", "MOSSStreamFP32", "MOSSi2iReference", "MOSSi2iTextEncode", "MOSSCaptionHelper",
              "SnapRefMossAdvanced", "AIStudioMossReferenceStream", "MOSSImageLayoutStudio", "MossSpectrumKSampler",
              "PathchSageAttentionKJ", "TorchCompileModelAdvanced", "TorchCompileVAE",
              "LanPaint_KSampler", "URIVClothingComposite", "GemmaMossClothingComposite")
    return workflow_result("moss_" + mode, graph.to_prompt(), [output], metadata, models=models,
                           family="moss", inputs=mode_inputs(mode), custom_node_types=custom)
