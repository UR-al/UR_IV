"""Qwen Image 2.1 T2I, image editing and multi-reference composition."""
from __future__ import annotations

import re
from collections.abc import Mapping

from core.comfy_workflows import shared_edits
from core.comfy_workflows.shared_edits import restore_png_alpha
from core.comfy_workflows.graph import (
    WorkflowGraph, add_image_output, apply_attention, apply_vae_compile, model_choice,
)
from core.creator_workflows import (
    CreatorWorkflowError, _IMAGE_EXTENSIONS, _SAMPLERS, _align, _boolean,
    _choice, _integer, _normalize_params, _number, _relative_filename, _size,
    _text, workflow_result,
)


_MODELS = {
    "qwen21_unet": ("UNETLoader", "unet_name", "qwen_image_2.1_int8_convrot.safetensors",
                    ("qwen_image_2.1_bf16*.safetensors", "qwen_image_2.1_fp8*.safetensors")),
    "qwen21_clip": ("CLIPLoader", "clip_name", "qwen3vl_8b_int8_convrot.safetensors",
                    ("qwen3vl_8b_bf16*.safetensors", "qwen3vl_8b_fp8*.safetensors")),
    "qwen21_vae": ("VAELoader", "vae_name", "qwen_image_2.1_vae_bf16.safetensors",
                   ("qwen_image_2.1_vae*.safetensors",)),
}


def _input_images(mode, params):
    refs = list(shared_edits.reference_images(params))
    if params.get("input_image"):
        first = _relative_filename(params["input_image"], "input_image", extensions=_IMAGE_EXTENSIONS)
        refs.insert(0, first)
    if mode == "qwen21_t2i" and refs:
        raise CreatorWorkflowError("qwen21_t2i takes only text")
    if mode == "qwen21_edit" and not 1 <= len(refs) <= 4:
        raise CreatorWorkflowError("qwen21_edit needs 1 to 4 input images in order")
    if mode == "qwen21_multi" and not 2 <= len(refs) <= 4:
        raise CreatorWorkflowError("qwen21_multi needs 2 to 4 input images in order")
    return refs


def _edit_prompt(params, count):
    swap = _boolean(params.get("clothing_swap", "clothing_scope" in params), "clothing_swap")
    prompt = _text(params.get("prompt"), "prompt", required=not swap)
    if swap:
        if count < 2:
            raise CreatorWorkflowError("clothing_swap requires the wearer in <image1> and clothing in <image2>")
        note = _text(params.get("custom_note", ""), "custom_note", required=False)
        prompt = shared_edits.build_qwen_clothing_swap_prompt(
            params.get("clothing_scope", "full"), " ".join(filter(None, (prompt, note))),
        )
        if count > 2:
            extra = ", ".join(f"<image{i}>" for i in range(3, count + 1))
            prompt += f" Use {extra} as additional visual references."
    for index in re.findall(r"<image(\d+)>", prompt):
        if not 1 <= int(index) <= count:
            raise CreatorWorkflowError(f"<image{index}> has no matching input image")
    if count > 1 and not swap:
        labels = ", ".join(f"<image{i}>" for i in range(2, count + 1))
        prompt = f"Edit <image1> using {labels} as references. {prompt}"
    return prompt


def _masked_latent(graph, image, target, vae, mask):
    # The encoder rounds each axis to 32 pixels after applying its reference
    # resolution. Match those exact dimensions even for odd-sized source PNGs.
    dims = graph.add_node("GetLatentSize", latent=target)
    px = [
        graph.link(graph.add_node("ComfyMathExpression", expression="a * 16",
                                  **{"values.a": graph.link(dims, axis)}), 1)
        for axis in (0, 1)
    ]
    resized = graph.add_node("ImageScale", image=image, width=px[0], height=px[1],
                             upscale_method="lanczos", crop="disabled")
    encoded = graph.add_node("VAEEncode", pixels=graph.link(resized), vae=vae)
    masked = graph.add_node("SetLatentNoiseMask", samples=graph.link(encoded), mask=mask)
    return graph.link(masked)


def build(mode, params, object_info=None):
    if mode not in {"qwen21_t2i", "qwen21_edit", "qwen21_multi"}:
        raise CreatorWorkflowError(f"Unsupported Qwen Image 2.1 mode {mode!r}")
    params = _normalize_params(mode, params)
    if not isinstance(params.get("model_preset", {}), Mapping):
        raise CreatorWorkflowError("model_preset must be a mapping")
    filenames = _input_images(mode, params)
    prompt = _edit_prompt(params, len(filenames))
    negative = _text(params.get("negative_prompt", ""), "negative_prompt", required=False)
    steps = _integer(params.get("steps", 40), "steps", minimum=1, maximum=100)
    cfg = _number(params.get("cfg", 1), "cfg", minimum=0, maximum=30)
    seed = _integer(params.get("seed", 1), "seed", minimum=0, maximum=2**64 - 1)
    sampler = _choice(params.get("sampler", "euler"), "sampler", _SAMPLERS)
    prefix = _relative_filename(params.get("output_prefix", "Creator/Qwen21"), "output_prefix")
    resolution = _integer(params.get("resolution", 0 if filenames else 1024),
                          "resolution", minimum=0, maximum=4096)
    if resolution % 32:
        raise CreatorWorkflowError("resolution must be zero or a multiple of 32")
    models = {key: model_choice(params, key, default, patterns, object_info, cls, field)
              for key, (cls, field, default, patterns) in _MODELS.items()}
    graph = WorkflowGraph()
    if not filenames:
        shared_edits.prepare_edit(graph, params, None, object_info)
    model = graph.add_node("UNETLoader", unet_name=models["qwen21_unet"], weight_dtype="default")
    clip = graph.add_node("CLIPLoader", clip_name=models["qwen21_clip"], type="qwen_image", device="default")
    vae = graph.link(graph.add_node("VAELoader", vae_name=models["qwen21_vae"]))
    vae = apply_vae_compile(graph, vae, params, object_info)
    encode_inputs = dict(clip=graph.link(clip), prompt=prompt, negative_prompt=negative, resolution=resolution)
    original = alpha = mask = None
    for index, filename in enumerate(filenames, 1):
        loader = graph.add_node("LoadImage", image=filename)
        rgb = graph.link(loader)
        image = rgb
        if filename.casefold().endswith(".png"):
            # LoadImage returns unassociated RGB and 1-opacity. This node
            # accepts that mask convention and reconstructs RGBA for the VAE.
            image = restore_png_alpha(graph, rgb, graph.link(loader, 1))
        encode_inputs[f"images.image_{index}"] = image
        if index == 1:
            original, mask = shared_edits.prepare_edit(graph, params, rgb, object_info)
            alpha = graph.link(loader, 1) if image != rgb else None
    if filenames:
        encode_inputs["vae"] = vae
    encoded = graph.add_node("TextEncodeQwenImage21", **encode_inputs)
    metadata = dict(seed=seed, steps=steps, cfg=cfg, sampler=sampler, scheduler="simple",
                    reference_count=len(filenames), resolution=resolution)
    if filenames:
        latent = graph.link(encoded, 2)
        if mask is not None:
            latent = _masked_latent(graph, encode_inputs["images.image_1"], latent, vae, mask)
        metadata["aspect_ratio_source"] = "image1"
    else:
        width, height = _size(params, default=(1024, 1024), minimum=64, maximum=4096)
        latent = graph.link(graph.add_node("EmptyLatentImage", width=_align(width, 32),
                                           height=_align(height, 32), batch_size=1))
        metadata.update(width=width, height=height)
    lanpaint = _boolean(params.get("lanpaint", False), "lanpaint")
    if lanpaint and mask is None:
        raise CreatorWorkflowError("lanpaint requires an edit mask")
    sample = shared_edits.apply_lanpaint_sampler(
        graph, dict(model=apply_attention(graph, graph.link(model), params, object_info),
                    seed=seed, steps=steps, cfg=cfg,
                    sampler_name=sampler, scheduler="simple",
                    denoise=_number(params.get("denoise", 1), "denoise", minimum=0, maximum=1),
                    positive=graph.link(encoded, 0), negative=graph.link(encoded, 1), latent_image=latent),
        enabled=lanpaint, object_info=object_info,
    )
    edited = graph.link(graph.add_node("VAEDecode", samples=graph.link(sample), vae=vae))
    if filenames:
        size = graph.add_node("GetImageSize", image=original)
        edited = graph.link(graph.add_node("ImageScale", image=edited, width=graph.link(size, 0),
                                           height=graph.link(size, 1), upscale_method="lanczos", crop="disabled"))
        edited = shared_edits.finish_edit(graph, params, original, edited, mask, object_info,
                                         restore_source_alpha=False)
        preserve_alpha = _boolean(params.get("preserve_alpha", True), "preserve_alpha")
        if alpha is not None and preserve_alpha:
            edited = restore_png_alpha(graph, edited, alpha, save_size=(graph.link(size), graph.link(size, 1)))
        metadata["preserved_source_alpha"] = alpha is not None and preserve_alpha
    elif width % 32 or height % 32:
        edited = graph.link(graph.add_node("ImageCrop", image=edited, width=width, height=height,
                                           x=(_align(width, 32) - width) // 2,
                                           y=(_align(height, 32) - height) // 2))
    output = add_image_output(graph, edited, prefix, params)
    return workflow_result(mode, graph.to_prompt(), [output], metadata, models=models,
                           family="qwen", inputs=["prompt", "input_image?", "reference_images?"]
                           if filenames else ["prompt"], outputs=["image"],
                           custom_node_types=("LanPaint_KSampler", "URIVClothingComposite",
                                              "GemmaMossClothingComposite", "PathchSageAttentionKJ",
                                              "TorchCompileModelAdvanced", "TorchCompileVAE"))
