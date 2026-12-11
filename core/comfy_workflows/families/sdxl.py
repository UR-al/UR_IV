"""SDXL checkpoint workflow with source-space masks and optional ReVision references."""
from core.creator_workflows import (
    CreatorWorkflowError, _IMAGE_EXTENSIONS, _boolean, _integer, _number,
    _relative_filename, _size, workflow_result,
)
from ..graph import WorkflowGraph, add_image_output, apply_attention, apply_vae_compile, model_choice
from ..shared_edits import apply_lanpaint_sampler, finish_edit, prepare_edit, reference_images


def build(mode, params, object_info=None):
    mode = mode.removeprefix("sdxl_")
    if mode not in ("t2i", "i2i", "edit", "regional_edit", "reference"):
        raise CreatorWorkflowError(f"Unsupported SDXL mode {mode!r}")
    refs = reference_images(params)
    if mode == "reference" and not refs:
        raise CreatorWorkflowError("SDXL reference mode requires reference_images")
    checkpoint = model_choice(params, "checkpoint", "sd_xl_base_1.0.safetensors",
                              ("sd_xl_base*.safetensors", "animagine*xl*.safetensors",
                               "illustrious*xl*.safetensors", "noobai*xl*.safetensors"),
                              object_info, "CheckpointLoaderSimple", "ckpt_name")
    graph = WorkflowGraph()
    loader = graph.add_node("CheckpointLoaderSimple", ckpt_name=checkpoint)
    model = apply_attention(graph, graph.link(loader), params, object_info)
    clip, vae = graph.link(loader, 1), apply_vae_compile(graph, graph.link(loader, 2), params, object_info)
    pos = graph.link(graph.add_node("CLIPTextEncode", clip=clip, text=params.get("prompt", "")))
    neg = graph.link(graph.add_node("CLIPTextEncode", clip=clip, text=params.get("negative_prompt", "")))
    if refs:
        vision = model_choice(params, "clip_vision", "CLIP-ViT-bigG-14-laion2B-39B-b160k.safetensors",
                              ("*bigg*14*.safetensors", "clip_vision_g.safetensors"), object_info,
                              "CLIPVisionLoader", "clip_name")
        encoder = graph.link(graph.add_node("CLIPVisionLoader", clip_name=vision))
        for name in refs:
            image = graph.link(graph.add_node("LoadImage", image=name))
            embedding = graph.add_node("CLIPVisionEncode", clip_vision=encoder, image=image, crop="center")
            pos = graph.link(graph.add_node("unCLIPConditioning", conditioning=pos,
                                            clip_vision_output=graph.link(embedding),
                                            strength=1.0 / len(refs), noise_augmentation=0.0))

    original = None
    if params.get("input_image") or mode in ("edit", "i2i", "regional_edit"):
        image = _relative_filename(params.get("input_image"), "input_image", extensions=_IMAGE_EXTENSIONS)
        original = graph.link(graph.add_node("LoadImage", image=image))
    original, mask = prepare_edit(graph, params, original, object_info)
    if mode == "regional_edit" and mask is None:
        raise CreatorWorkflowError("regional_edit requires region_boxes, protected_boxes or brush_mask")
    if original:
        latent = graph.link(graph.add_node("VAEEncode", pixels=original, vae=vae))
    else:
        width, height = _size(params, default=(1024, 1024), minimum=64, maximum=8192)
        latent = graph.link(graph.add_node("EmptyLatentImage", width=width, height=height, batch_size=1))
    if mask:
        latent = graph.link(graph.add_node("SetLatentNoiseMask", samples=latent, mask=mask))
    sampler_inputs = dict(model=model, positive=pos, negative=neg, latent_image=latent,
                          cfg=_number(params.get("cfg", 7.0), "cfg", minimum=0, maximum=100),
                          seed=_integer(params.get("seed", 1), "seed", minimum=0, maximum=2**64 - 1),
                          steps=_integer(params.get("steps", 30), "steps", minimum=1, maximum=1000),
                          sampler_name=params.get("sampler", "euler"), scheduler=params.get("scheduler", "normal"),
                          denoise=_number(params.get("denoise", 0.65 if original else 1.0),
                                          "denoise", minimum=0.01, maximum=1))
    sampler = apply_lanpaint_sampler(graph, sampler_inputs, enabled=_boolean(params.get("lanpaint", False), "lanpaint"),
                                     object_info=object_info)
    decoded = graph.link(graph.add_node("VAEDecode", samples=graph.link(sampler), vae=vae))
    image = finish_edit(graph, params, original, decoded, mask, object_info)
    prefix = _relative_filename(params.get("output_prefix", "SDXL/image"), "output_prefix")
    save = add_image_output(graph, image, prefix, params)
    return workflow_result("sdxl_" + mode, graph.to_prompt(), [save],
                           {"seed": sampler_inputs["seed"], "steps": sampler_inputs["steps"]},
                           models={"checkpoint": checkpoint}, family="sdxl")
