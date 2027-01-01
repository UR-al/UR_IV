"""Image-space editing shared by every image family. Coordinates are source pixels."""
from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass

from core.creator_workflows import CreatorWorkflowError, _IMAGE_EXTENSIONS, _boolean, _number, _parse_size, _relative_filename


@dataclass(frozen=True)
class RegionEditBox:
    x: int
    y: int
    width: int
    height: int

    def __post_init__(self):
        values = (self.x, self.y, self.width, self.height)
        if any(type(n) is not int for n in values) or min(self.x, self.y) < 0 or min(self.width, self.height) < 1:
            raise CreatorWorkflowError("A box needs nonnegative pixel coordinates and positive integer dimensions")

    def validate(self, image_width, image_height):
        if self.x + self.width > image_width or self.y + self.height > image_height:
            raise CreatorWorkflowError("Box extends beyond the source image")


@dataclass(frozen=True)
class ProtectedBox(RegionEditBox):
    """Pixels in this rectangle are excluded even when a brush or edit box overlaps."""


def reference_images(params):
    names = params.get("reference_images", ())
    if not isinstance(names, (list, tuple)) or len(names) > 4:
        raise CreatorWorkflowError("reference_images accepts at most four uploaded image filenames")
    return [_relative_filename(name, "reference_images", extensions=_IMAGE_EXTENSIONS) for name in names]


def _boxes(params, key, kind):
    boxes = params.get(key, ())
    if not isinstance(boxes, (list, tuple)):
        raise CreatorWorkflowError(f"{key} must be a sequence of pixel boxes")
    for item in boxes:
        if isinstance(item, Mapping):
            try:
                item = kind(**item)
            except TypeError as exc:
                raise CreatorWorkflowError(f"{key} requires x, y, width, height") from exc
        if not isinstance(item, kind):
            raise CreatorWorkflowError(f"Invalid {key} entry")
        size = params.get("source_size")
        if size is not None:
            item.validate(*_parse_size(size, "source_size", minimum=1, maximum=16384))
        yield item


def prepare_edit(graph, params, image_ref, object_info=None):
    """Union white brush pixels and edit boxes, then subtract all protection masks."""
    brush = params.get("brush_mask")
    edits = list(_boxes(params, "region_boxes", RegionEditBox))
    protected = list(_boxes(params, "protected_boxes", ProtectedBox))
    if not (brush or edits or protected):
        if params.get("clothing_mode") or params.get("lanpaint"):
            raise CreatorWorkflowError("clothing_mode and LanPaint need a brush_mask or region_boxes")
        return image_ref, None
    if image_ref is None:
        raise CreatorWorkflowError("Masked editing requires input_image")
    size_id = graph.add_node("GetImageSize", image=image_ref)
    width, height = graph.link(size_id), graph.link(size_id, 1)
    if brush:
        filename = _relative_filename(brush, "brush_mask", extensions=_IMAGE_EXTENSIONS)
        brush_id = graph.add_node("LoadImageMask", image=filename, channel="red")
        image = graph.add_node("MaskToImage", mask=graph.link(brush_id))
        resized = graph.add_node("ImageScale", image=graph.link(image), upscale_method="nearest-exact",
                                 width=width, height=height, crop="disabled")
        mask = graph.add_node("ImageToMask", image=graph.link(resized), channel="red")
    else:
        mask = graph.add_node("SolidMask", value=0.0 if edits else 1.0, width=width, height=height)
    for operation, boxes in (("add", edits), ("subtract", protected)):
        for box in boxes:
            tile = graph.add_node("SolidMask", value=1.0, width=box.width, height=box.height)
            mask = graph.add_node("MaskComposite", destination=graph.link(mask), source=graph.link(tile),
                                  x=box.x, y=box.y, operation=operation)
    return image_ref, graph.link(mask)


def apply_clothing_preservation(graph, original_img_ref, destination_img_ref, edited_img_ref,
                                mask_ref, mode="contour", strength=1.0, object_info=None):
    if mode not in ("contour", "color") or mask_ref is None:
        raise CreatorWorkflowError("Clothing preservation needs a mask and contour or color mode")
    strength = _number(strength, "clothing_strength", minimum=0, maximum=1)
    choices = ("URIVClothingComposite", "GemmaMossClothingComposite")
    cls = next((name for name in choices if object_info is None or name in object_info), None)
    if cls is None:
        raise CreatorWorkflowError("Clothing preservation requires " + " or ".join(choices))
    node = graph.add_node(cls, original=original_img_ref, destination=destination_img_ref,
                          edited=edited_img_ref, mask=mask_ref, mode=mode, strength=strength, auto_resize=True)
    return graph.link(node)


def restore_png_alpha(graph, image_ref, alpha_mask_ref, *, save_size=None):
    """Join RGB and LoadImage's inverted opacity mask; preserve 8-bit PNG alpha on save.

    For a final PNG, pass its source-aligned (width, height) as values or graph
    links. During reference encoding leave save_size unset to retain raw RGBA.
    """
    if save_size is not None:
        # Comfy SaveImage truncates. Two float inversions can move an original
        # byte just below its bin. One eighth of a code corrects fp16/fp32
        # truncation and remains in the original bin for nearest rounding.
        epsilon = graph.add_node("SolidMask", value=0.125 / 255, width=save_size[0], height=save_size[1])
        adjusted = graph.add_node("MaskComposite", destination=alpha_mask_ref, source=graph.link(epsilon),
                                  x=0, y=0, operation="subtract")
        alpha_mask_ref = graph.link(adjusted)
    return graph.link(graph.add_node("JoinImageWithAlpha", image=image_ref, alpha=alpha_mask_ref))


def finish_edit(graph, params, original_img_ref, edited_img_ref, mask_ref, object_info=None,
                *, restore_source_alpha=True):
    """Composite in original pixel coordinates, retaining source PNG opacity at save."""
    if mask_ref is None:
        return edited_img_ref
    if params.get("clothing_mode"):
        image = apply_clothing_preservation(graph, original_img_ref, original_img_ref, edited_img_ref,
                                            mask_ref, params["clothing_mode"],
                                            params.get("clothing_strength", 1.0), object_info)
    else:
        node = graph.add_node("ImageCompositeMasked", destination=original_img_ref, source=edited_img_ref,
                              mask=mask_ref, x=0, y=0, resize_source=True)
        image = graph.link(node)
    preserve_alpha = _boolean(params.get("preserve_alpha", True), "preserve_alpha")
    if restore_source_alpha and preserve_alpha and str(params.get("input_image", "")).casefold().endswith(".png"):
        size = graph.add_node("GetImageSize", image=original_img_ref)
        return restore_png_alpha(graph, image, graph.link(original_img_ref[0], 1),
                                 save_size=(graph.link(size), graph.link(size, 1)))
    return image


def apply_lanpaint_sampler(graph, sampler_inputs, *, enabled=True, object_info=None, class_type="KSampler"):
    """Use the installed LanPaint v2.1 counterpart, otherwise retain the stock sampler."""
    nodes = {"KSampler": "LanPaint_KSampler", "SamplerCustomAdvanced": "LanPaint_SamplerCustomAdvanced"}
    target = nodes[class_type]
    if not enabled or (object_info is not None and target not in object_info):
        return graph.add_node(class_type, **sampler_inputs)
    defaults = {"LanPaint_NumSteps": 5, "LanPaint_PromptMode": "Image First", "LanPaint_Info": ""}
    if class_type == "KSampler":
        defaults["Inpainting_mode"] = "🖼️ Image Inpainting"
    else:
        defaults.update(LanPaint_Lambda=5.0, LanPaint_StepSize=0.2)
    return graph.add_node(target, **{**defaults, **sampler_inputs})


def build_qwen_clothing_swap_prompt(scope="full", custom_note=""):
    garments = {"full": "entire outfit", "top": "upper-body clothing", "bottom": "lower-body clothing"}
    if scope not in garments:
        raise CreatorWorkflowError("clothing scope must be full, top, or bottom")
    prompt = (f"Replace the {garments[scope]} of the person in <image1> with the corresponding clothing "
              "from <image2>. Match the garment color, fabric, pattern, and silhouette to <image2>. "
              "Keep the person's face, hair, body shape, pose, and all other clothing from <image1>. "
              "Preserve the background, lighting, framing, and aspect ratio of <image1>.")
    return (prompt + " " + str(custom_note).strip()).rstrip()
