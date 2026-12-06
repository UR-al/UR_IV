"""Common image-family canvas, sampling controls and source-pixel compositing."""
from __future__ import annotations

from core.comfy_workflows import shared_edits
from core.creator_workflows import (
    CreatorWorkflowError, _IMAGE_EXTENSIONS, _align, _boolean, _integer,
    _number, _parse_size, _relative_filename, _size, _text,
)


def linked(graph, class_type, **inputs):
    return graph.link(graph.add_node(class_type, **inputs))


def load_image(graph, name):
    return linked(graph, "LoadImage", image=_relative_filename(
        name, "image", extensions=_IMAGE_EXTENSIONS))


def flag(params, key, default=False):
    return _boolean(params.get(key, default), key)


def number(params, key, default, low, high):
    return _number(params.get(key, default), key, minimum=low, maximum=high)


def sampler_controls(params, *, steps, cfg, sampler, scheduler, denoise):
    return {
        "seed": _integer(params.get("seed", 1), "seed", minimum=0, maximum=(1 << 64) - 1),
        "steps": _integer(params.get("steps", steps), "steps", minimum=1, maximum=10000),
        "cfg": number(params, "cfg", cfg, 0, 100),
        "sampler_name": _text(params.get("sampler", sampler), "sampler", required=True),
        "scheduler": _text(params.get("scheduler", scheduler), "scheduler", required=True),
        "denoise": number(params, "denoise", denoise, 0, 1),
    }


def canvas(params):
    if all(params.get(key) is None for key in ("size", "width", "height")) and params.get("source_size"):
        params = {**params, "size": params["source_size"]}
    width, height = _size(params, default=(1024, 1024), minimum=64, maximum=8192)
    return width, height, _align(width, 16), _align(height, 16)


def use_source_canvas(source, params):
    return source is not None and all(params.get(key) is None for key in ("width", "height", "size", "source_size"))


def sampling_image(graph, params, source, dims):
    if use_source_canvas(source, params):
        return source
    return linked(graph, "ImageScale", image=source, width=dims[2], height=dims[3],
                  upscale_method="lanczos", crop="disabled")


def dimension_metadata(params, dims, source, mask):
    width, height, internal_width, internal_height = dims
    if use_source_canvas(source, params):
        width = height = internal_width = internal_height = None
    if mask is not None:
        known_size = params.get("source_size")
        width, height = (_parse_size(known_size, "source_size", minimum=1, maximum=16384)
                         if known_size is not None else (None, None))
    return dict(width=width, height=height, internal_width=internal_width, internal_height=internal_height,
                output_uses_source_size=mask is not None or use_source_canvas(source, params))


def edit_source(graph, params, mode, object_info):
    """Build masks in source pixels, retaining the original for compositing."""
    if mode not in ("i2i", "regional_edit"):
        if any(params.get(k) for k in ("region_boxes", "brush_mask", "protected_boxes", "clothing_mode")):
            raise CreatorWorkflowError("Image-space editing requires i2i or regional_edit mode and input_image")
        return None, None
    image = load_image(graph, params.get("input_image"))
    source, mask = shared_edits.prepare_edit(graph, params, image, object_info=object_info)
    if mode == "regional_edit" and mask is None:
        raise CreatorWorkflowError("regional_edit requires an edit mask or region")
    return source, mask


def generated_image(graph, params, sample, vae, source, mask, dims, object_info, *, fit_canvas=False):
    image = linked(graph, "VAEDecode", samples=graph.link(sample), vae=vae)
    width, height, internal_width, internal_height = dims
    source_canvas = use_source_canvas(source, params)
    if source_canvas and mask is None:
        size = graph.add_node("GetImageSize", image=source)
        image = linked(graph, "ImageScale", image=image, width=graph.link(size), height=graph.link(size, 1),
                       upscale_method="lanczos", crop="disabled")
    if fit_canvas and not source_canvas:
        image = linked(graph, "ImageScale", image=image, width=internal_width, height=internal_height,
                       upscale_method="lanczos", crop="disabled")
    if not source_canvas and (width, height) != (internal_width, internal_height):
        if source is None:
            image = linked(graph, "ImageCrop", image=image, width=width, height=height, x=0, y=0)
        else:
            # Invert sampling_image's full-frame resize before applying source-pixel masks.
            image = linked(graph, "ImageScale", image=image, width=width, height=height,
                           upscale_method="lanczos", crop="disabled")
    if mask is not None:
        return shared_edits.finish_edit(graph, params, source, image, mask, object_info=object_info)
    return image


def mode_inputs(mode):
    return {
        "t2i": ["prompt"],
        "reference": ["prompt", "reference_images"],
        "i2i": ["prompt", "input_image"],
        "regional_edit": ["prompt", "input_image", "mask_or_boxes"],
    }[mode]


def references(params, mode):
    filenames = shared_edits.reference_images(params)
    if not filenames and params.get("reference_image"):
        filenames = [params["reference_image"]]
    if mode == "reference" and not filenames:
        if not params.get("input_image"):
            raise CreatorWorkflowError("reference requires reference_images or input_image")
        filenames = [params["input_image"]]
    return filenames
