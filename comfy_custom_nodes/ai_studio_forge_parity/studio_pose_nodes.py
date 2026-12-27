"""The nodes of the studio's MOSS-Image control card (pack 1.35.0): the control picture, and the prompts that carry it.

``AIStudioPoseSkeleton`` turns a picture in the input folder into a skeleton on black (DWPose), its depth (Depth Anything V2,
near is white) or its outlines (Canny; the two since 1.36.0), all of comfyui_controlnet_aux, on a canvas of the generation's
size: the LoRAs were trained with a control picture as big as the image, and the model lays the two over each other from their
middles. ``AIStudioMossPose`` encodes both prompts with it through ComfyUI's own
``TextEncodeMOSSImageEdit``. The LoRA goes on the MODEL with ComfyUI's ``LoraLoaderModelOnly``. Every provider is asked by its
node name when it runs; none of their code is here.
"""
from __future__ import annotations

import hashlib
from pathlib import Path

from .compat import folder_paths_module, invoke_provider, provider_class, require_torch
from .studio_control_steps import AIStudioControlSteps
from .studio_moss_layout import encode_layout, read_request
from .studio_moss_pose import CONTROL_KINDS, POSE_FITS, POSE_SOURCES
from .studio_nodes import scheduled_encode

CATEGORY = "AI Studio/모델"
FEATURE = "MOSS pose"
AUX = f"{FEATURE} (comfyui_controlnet_aux)"
EDIT_FORMAT = "ai-toolkit"  # what the control LoRAs were trained with: the picture at t = 0, seen by the text encoder too
DETECT_SIZE = 1024          # the short side of the control picture (the LoRAs' own workflows): it sets how thick the bones are
BLANK = 0.05                # a canvas darker than this everywhere has no skeleton on it
DARK, DARK_SHARE = 0.1, 0.5  # a skeleton or an outline picture is black for the most part
COLOURED = 0.1              # how far a depth picture's channels may lie apart
NOTHING = {
    "pose": "포즈: 그림에서 사람을 찾지 못함. 몸이 잘 보이는 그림으로 바꾸기",
    "depth": "깊이: 그림에 앞뒤가 없음. 다른 그림으로 바꾸기",
    "canny": "윤곽선: 윤곽선이 잡히지 않음. 문턱값을 낮추기",
}
NOT_READY = {
    "pose": "포즈: 검은 바탕의 뼈대 그림이 아님",
    "depth": "깊이: 가까울수록 흰 흑백 깊이 그림이 아님",
    "canny": "윤곽선: 검은 바탕의 흰 선 그림이 아님",
}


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
    return invoke_provider("DWPreprocessor", method="estimate_pose", feature=AUX, kwargs={
        "image": image, "detect_body": "enable", "detect_hand": switch[bool(hands)], "detect_face": switch[bool(face)],
        "resolution": DETECT_SIZE, "bbox_detector": "yolox_l.onnx", "pose_estimator": "dw-ll_ucoco_384.onnx",
        "scale_stick_for_xinsr_cn": "disable",
    })[0][:1, :, :, :3]


def _depth(image):
    return invoke_provider("DepthAnythingV2Preprocessor", method="execute", feature=AUX, kwargs={
        "image": image, "ckpt_name": "depth_anything_v2_vitl.pth", "resolution": DETECT_SIZE})[0][:1, :, :, :3]


def _canny(image, low: int, high: int, width: int, height: int, fit: str):
    """Found on the picture at the size it is used at: outlines scaled afterwards would turn grey or thick."""
    image = _fitted(image, width, height, fit)
    return invoke_provider("CannyEdgePreprocessor", method="execute", feature=AUX, kwargs={
        "image": image, "low_threshold": int(low), "high_threshold": int(high), "resolution": min(image.shape[1:3])})[0][:1, :, :, :3]


def _fitted(picture, width: int, height: int, fit: str):
    """``picture`` as big as it is on a canvas of ``width`` x ``height``: whole on it (contain) or filling it (cover)."""
    rows, columns = picture.shape[1:3]
    scale = (max if fit == "cover" else min)(width / columns, height / rows)
    size = max(1, round(rows * scale)), max(1, round(columns * scale))
    if size == (rows, columns):
        return picture.float()
    return require_torch().nn.functional.interpolate(picture.movedim(-1, 1).float(), size=size, mode="bilinear", antialias=True).movedim(1, -1)


def on_canvas(picture, width: int, height: int, fit: str, beside: str = "black"):
    """``picture`` in the middle of a ``width`` x ``height``; what it does not cover is black, or goes on as its edge ("edge")."""
    torch = require_torch()
    scaled = _fitted(picture, width, height, fit)
    for dim, want in ((1, height), (2, width)):
        have = scaled.shape[dim]
        at = torch.arange(want, device=scaled.device) - int((want - have) / 2)
        scaled = scaled.index_select(dim, at.clamp(0, have - 1))
        if beside == "black":
            shape = [1, 1, 1, 1]
            shape[dim] = want
            scaled = scaled * ((at >= 0) & (at < have)).view(shape)
    return scaled.clamp(0.0, 1.0)


def _check_ready(kind: str, picture) -> None:
    """A picture given as a control picture has to look like one of its kind."""
    if kind == "depth":
        wrong = float((picture.amax(dim=-1) - picture.amin(dim=-1)).mean()) > COLOURED
    else:
        wrong = float((picture.amax(dim=-1) < DARK).float().mean()) < DARK_SHARE
    if wrong:
        raise ValueError(f"{NOT_READY[kind]}. 사진이나 일반 그림이면 '사진·그림' 을 고르기")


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
    """A picture's pose, depth or outlines at the generation's size."""

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "image": ("STRING", {"default": "", "tooltip": "a picture in ComfyUI's input folder, or \"name [output]\""}),
            "source": (list(POSE_SOURCES), {"tooltip": "photo: the control picture is drawn from it. skeleton: it is one already."}),
            "hands": ("BOOLEAN", {"default": True}),
            "face": ("BOOLEAN", {"default": True}),
            "fit": (list(POSE_FITS),),
            "width": ("INT", {"default": 1024, "min": 64, "max": 16384, "step": 8}),
            "height": ("INT", {"default": 1024, "min": 64, "max": 16384, "step": 8}),
        }, "optional": {
            "kind": (list(CONTROL_KINDS), {"tooltip": "pose: DWPose. depth: Depth Anything V2 Large, near is white. canny: outlines."}),
            "low": ("INT", {"default": 100, "min": 0, "max": 255, "tooltip": "canny: the lower threshold"}),
            "high": ("INT", {"default": 200, "min": 0, "max": 255, "tooltip": "canny: the upper threshold; higher drops the fainter lines"}),
        }}

    RETURN_TYPES = ("IMAGE",)
    RETURN_NAMES = ("skeleton",)
    FUNCTION = "build"
    OUTPUT_NODE = True  # the card's 미리 보기 queues this node alone
    CATEGORY = CATEGORY
    DESCRIPTION = "The pose, depth or outlines of a picture (comfyui_controlnet_aux), for MOSS-Image's control LoRA of that kind."

    @classmethod
    def IS_CHANGED(cls, image, **_inputs):
        return provider_class("LoadImage").IS_CHANGED(image)

    @classmethod
    def VALIDATE_INPUTS(cls, image):
        return True if image is None else provider_class("LoadImage").VALIDATE_INPUTS(image)

    def build(self, image, source, hands, face, fit, width, height, kind="pose", low=100, high=200):
        width, height = int(width), int(height)
        if source == "skeleton":
            control = _picture(image, 0.0)
            _check_ready(kind, control)
        elif kind == "depth":
            control = _depth(_picture(image, 1.0))
        elif kind == "canny":
            control = _canny(_picture(image, 1.0), low, high, width, height, fit)
        else:
            control = _dwpose(_picture(image, 1.0), hands, face)
        # Black beside a depth picture would be a wall far away with a hard edge.
        canvas = on_canvas(control, width, height, fit, "edge" if kind == "depth" else "black")
        if float(canvas.max()) < BLANK:
            raise ValueError(NOTHING[kind] if source != "skeleton" else f"{CONTROL_KINDS[kind]}: 넣은 그림이 비어 있음")
        shown = {**_shown(canvas), "image": image, "kind": kind, "source": source, "hands": bool(hands), "face": bool(face), "low": int(low),
                 "high": int(high), "fit": fit, "width": width, "height": height}  # the card shows it while a run would draw the same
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
    """Both prompts with the control picture, for a MOSS-Image model that has the control LoRA of its kind."""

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
    DESCRIPTION = ("Prompts with a control picture for MOSS-Image (ComfyUI's Text Encode MOSS-Image Edit, format ai-toolkit). "
                   "The MODEL needs the control LoRA of its kind.")

    def encode(self, clip, vae, skeleton, text, negative_text, steps, forge_syntax=True, layout=""):
        once = _EncodedOnce(vae)

        def encode_one(prompt):
            return invoke_provider("TextEncodeMOSSImageEdit", method="execute", feature=FEATURE, kwargs={
                "clip": clip, "prompt": prompt, "edit_format": EDIT_FORMAT, "images": {"image_0": skeleton}, "vae": once})[0]

        request = read_request(layout)
        with_boxes = (lambda prompt: encode_layout(encode_one, prompt, request)) if request else encode_one
        return (scheduled_encode(with_boxes, text, steps, forge_syntax), scheduled_encode(encode_one, negative_text, steps, forge_syntax))


NODE_CLASS_MAPPINGS = {"AIStudioPoseSkeleton": AIStudioPoseSkeleton, "AIStudioMossPose": AIStudioMossPose, "AIStudioControlSteps": AIStudioControlSteps}
NODE_DISPLAY_NAME_MAPPINGS = {"AIStudioPoseSkeleton": "AI Studio Control Picture (Pose / Depth / Canny)", "AIStudioMossPose": "AI Studio MOSS Control Prompts",
                              "AIStudioControlSteps": "AI Studio Control Steps"}
