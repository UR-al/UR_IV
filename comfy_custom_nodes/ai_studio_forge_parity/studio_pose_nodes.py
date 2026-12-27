"""The nodes of the studio's MOSS-Image pose card (pack 1.35.0): the skeleton picture, and the prompts that carry it.

``AIStudioPoseSkeleton`` turns a picture in the input folder into a skeleton on black (DWPose of comfyui_controlnet_aux) on a
canvas of the generation's size: the LoRA was trained with a control picture as big as the image, and the model lays the two
over each other from their middles. ``AIStudioMossPose`` encodes both prompts with it through ComfyUI's own
``TextEncodeMOSSImageEdit``. The LoRA goes on the MODEL with ComfyUI's ``LoraLoaderModelOnly``. Every provider is asked by its
node name when it runs; none of their code is here.
"""
from __future__ import annotations

import hashlib
from pathlib import Path

from .compat import folder_paths_module, invoke_provider, provider_class, require_torch
from .studio_moss_layout import encode_layout, read_request
from .studio_moss_pose import POSE_FITS, POSE_SOURCES
from .studio_nodes import scheduled_encode

CATEGORY = "AI Studio/모델"
FEATURE = "MOSS pose"
EDIT_FORMAT = "ai-toolkit"  # what the pose LoRA was trained with: the skeleton at t = 0, seen by the text encoder too
DETECT_SIZE = 1024          # the short side DWPose draws at (the LoRA's own workflow): it sets how thick the bones are
BLANK = 0.05                # a canvas darker than this everywhere has no skeleton on it
DARK, DARK_SHARE = 0.1, 0.5  # a skeleton picture is black for the most part


def _picture(name: str, backdrop: float):
    """The input picture; what is transparent in it becomes ``backdrop`` (its hidden colours may be anything)."""
    image, mask = invoke_provider("LoadImage", method="load_image", feature=FEATURE, args=(name,))[:2]
    image = image[:1, :, :, :3]
    if mask is not None and tuple(mask.shape[-2:]) == tuple(image.shape[1:3]):
        hidden = mask.reshape(-1, *mask.shape[-2:])[:1].unsqueeze(-1).to(image)
        image = image * (1.0 - hidden) + backdrop * hidden
    return image


def _dwpose(image, hands: bool, face: bool):
    switch = {True: "enable", False: "disable"}
    return invoke_provider("DWPreprocessor", method="estimate_pose", feature=f"{FEATURE} (comfyui_controlnet_aux)", kwargs={
        "image": image, "detect_body": "enable", "detect_hand": switch[bool(hands)], "detect_face": switch[bool(face)],
        "resolution": DETECT_SIZE, "bbox_detector": "yolox_l.onnx", "pose_estimator": "dw-ll_ucoco_384.onnx",
        "scale_stick_for_xinsr_cn": "disable",
    })[0][:1, :, :, :3]


def on_canvas(picture, width: int, height: int, fit: str):
    """``picture`` in the middle of a black ``width`` x ``height``, whole (contain) or filling it (cover)."""
    torch = require_torch()
    rows, columns = picture.shape[1:3]
    scale = (max if fit == "cover" else min)(width / columns, height / rows)
    size = max(1, round(rows * scale)), max(1, round(columns * scale))
    scaled = torch.nn.functional.interpolate(picture.movedim(-1, 1).float(), size=size, mode="bilinear", antialias=True).movedim(1, -1)
    canvas = torch.zeros((1, height, width, 3), dtype=scaled.dtype, device=scaled.device)
    spans = []
    for have, want in zip(size, (height, width)):
        length = min(have, want)
        spans.append((slice((have - length) // 2, (have - length) // 2 + length), slice((want - length) // 2, (want - length) // 2 + length)))
    (row_from, row_to), (column_from, column_to) = spans
    canvas[:, row_to, column_to] = scaled[:, row_from, column_from]
    return canvas.clamp(0.0, 1.0)


def _shown(canvas) -> dict:
    """The skeleton as a temp file, for the card."""
    from PIL import Image

    pixels = (canvas[0].cpu().numpy() * 255.0).round().astype("uint8")
    name = f"aistudio_pose_{hashlib.sha256(pixels.tobytes()).hexdigest()[:16]}.png"
    folder = Path(folder_paths_module().get_temp_directory())
    folder.mkdir(parents=True, exist_ok=True)
    Image.fromarray(pixels).save(folder / name, compress_level=1)
    return {"filename": name, "subfolder": "", "type": "temp"}


class AIStudioPoseSkeleton:
    """A picture's pose as a skeleton on black, at the generation's size."""

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "image": ("STRING", {"default": "", "tooltip": "a picture in ComfyUI's input folder, or \"name [output]\""}),
            "source": (list(POSE_SOURCES), {"tooltip": "photo: DWPose draws the skeleton. skeleton: the picture is one already (on black)."}),
            "hands": ("BOOLEAN", {"default": True}),
            "face": ("BOOLEAN", {"default": True}),
            "fit": (list(POSE_FITS),),
            "width": ("INT", {"default": 1024, "min": 64, "max": 16384, "step": 8}),
            "height": ("INT", {"default": 1024, "min": 64, "max": 16384, "step": 8}),
        }}

    RETURN_TYPES = ("IMAGE",)
    RETURN_NAMES = ("skeleton",)
    FUNCTION = "build"
    OUTPUT_NODE = True  # the card's 뼈대 보기 queues this node alone
    CATEGORY = CATEGORY
    DESCRIPTION = "The pose of a picture as a DWPose skeleton (comfyui_controlnet_aux), for MOSS-Image's pose control LoRA."

    @classmethod
    def IS_CHANGED(cls, image, **_inputs):
        return provider_class("LoadImage").IS_CHANGED(image)

    @classmethod
    def VALIDATE_INPUTS(cls, image):
        return True if image is None else provider_class("LoadImage").VALIDATE_INPUTS(image)

    def build(self, image, source, hands, face, fit, width, height):
        if source == "skeleton":
            skeleton = _picture(image, 0.0)
            if float((skeleton.amax(dim=-1) < DARK).float().mean()) < DARK_SHARE:
                raise ValueError("포즈: 검은 바탕의 뼈대 그림이 아님. 사진이나 일반 그림이면 '사진·그림' 을 고르기")
        else:
            skeleton = _dwpose(_picture(image, 1.0), hands, face)
        canvas = on_canvas(skeleton, int(width), int(height), fit)
        if float(canvas.max()) < BLANK:
            raise ValueError("포즈: 그림에서 사람을 찾지 못함. 몸이 잘 보이는 그림으로 바꾸기" if source != "skeleton" else "포즈: 뼈대 그림이 비어 있음")
        shown = {**_shown(canvas), "image": image, "source": source, "hands": bool(hands), "face": bool(face),
                 "fit": fit, "width": int(width), "height": int(height)}  # the card shows it while a run would draw the same
        return {"ui": {"aistudio_pose": [shown]}, "result": (canvas,)}


class _EncodedOnce:
    """The VAE for several prompts with one picture: the same latent each time, so the model batches the two sides."""

    def __init__(self, vae):
        self._vae, self._latent = vae, None

    def encode(self, pixels):
        if self._latent is None:
            self._latent = self._vae.encode(pixels)
        return self._latent

    def __getattr__(self, name):
        return getattr(self._vae, name)


class AIStudioMossPose:
    """Both prompts with the skeleton, for a MOSS-Image model that has the pose control LoRA."""

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "clip": ("CLIP",),
            "vae": ("VAE",),
            "skeleton": ("IMAGE",),
            "text": ("STRING", {"forceInput": True}),
            "negative_text": ("STRING", {"forceInput": True}),
            "steps": ("INT", {"default": 30, "min": 1, "max": 10000}),
            "forge_syntax": ("BOOLEAN", {"default": True}),
        }, "optional": {
            "layout": ("STRING", {"default": "", "hidden": True, "socketless": True, "dynamicPrompts": False}),  # as AIStudioPromptEncode's
        }}

    RETURN_TYPES = ("CONDITIONING", "CONDITIONING")
    RETURN_NAMES = ("positive", "negative")
    FUNCTION = "encode"
    CATEGORY = CATEGORY
    DESCRIPTION = ("Prompts with a pose skeleton for MOSS-Image (ComfyUI's Text Encode MOSS-Image Edit, format ai-toolkit). "
                   "The MODEL needs the pose control LoRA.")

    def encode(self, clip, vae, skeleton, text, negative_text, steps, forge_syntax=True, layout=""):
        once = _EncodedOnce(vae)

        def encode_one(prompt):
            return invoke_provider("TextEncodeMOSSImageEdit", method="execute", feature=FEATURE, kwargs={
                "clip": clip, "prompt": prompt, "edit_format": EDIT_FORMAT, "images": {"image_0": skeleton}, "vae": once})[0]

        request = read_request(layout)
        with_boxes = (lambda prompt: encode_layout(encode_one, prompt, request)) if request else encode_one
        return (scheduled_encode(with_boxes, text, steps, forge_syntax), scheduled_encode(encode_one, negative_text, steps, forge_syntax))


NODE_CLASS_MAPPINGS = {"AIStudioPoseSkeleton": AIStudioPoseSkeleton, "AIStudioMossPose": AIStudioMossPose}
NODE_DISPLAY_NAME_MAPPINGS = {"AIStudioPoseSkeleton": "AI Studio Pose Skeleton", "AIStudioMossPose": "AI Studio MOSS Pose Prompts"}
