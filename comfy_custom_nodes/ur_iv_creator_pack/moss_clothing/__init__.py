"""Clothing compositing: source silhouette confinement and optional colour-only lock.

Ported from GemmaStudio-MossClothing and generalized with a model-agnostic
helper & companion node (``URIVClothingComposite``) while preserving the exact
``GemmaMossClothingComposite`` and ``GemmaMossClothingMask`` node IDs and
default behavior for MOSS, Anima, Krea2, and Qwen workflows.

This is an opt-in image-space constraint, not an identity model. GrabCut estimates
foreground inside the user's mask; it cannot semantically identify every garment.
"""
from __future__ import annotations

import os
import sys

import numpy as np
import torch


def _dependencies():
    try:
        import folder_paths
    except ImportError:
        folder_paths = None
    if folder_paths is not None:
        extra = os.path.join(folder_paths.base_path, "gemma-motion-deps")
        if os.path.isdir(extra) and extra not in sys.path:
            sys.path.append(extra)
    try:
        import cv2
        from scipy.ndimage import binary_fill_holes
    except ImportError as error:
        raise ValueError(
            "의상 윤곽 보정 구성요소가 없습니다. 일반 영역 편집을 선택하거나 앱 구성요소를 복구해 주세요."
        ) from error
    return cv2, binary_fill_holes


def foreground(image, allowed, cv2, fill_holes):
    if allowed.sum() < 32 or np.all(allowed):
        raise ValueError(
            "의상 보정에는 배경을 남긴 부분 사각형이 필요합니다. 옷 주위로 사각형을 좁혀 주세요."
        )
    labels = np.where(allowed, cv2.GC_PR_FGD, cv2.GC_BGD).astype(np.uint8)
    cv2.setRNGSeed(0)
    cv2.grabCut(
        image,
        labels,
        None,
        np.zeros((1, 65)),
        np.zeros((1, 65)),
        5,
        cv2.GC_INIT_WITH_MASK,
    )
    selected = ((labels == cv2.GC_FGD) | (labels == cv2.GC_PR_FGD)) & allowed
    selected = fill_holes(selected) & allowed
    if selected.sum() < max(32, allowed.sum() * 0.03):
        raise ValueError(
            "사각형에서 의상 윤곽을 찾지 못했습니다. 사각형을 조정하거나 일반 영역 편집을 사용해 주세요."
        )
    return selected


def process(original, generated, allowed, mode, cv2, fill_holes):
    h, w = original.shape[:2]
    factor = min(1.0, 768 / max(h, w))
    work_size = (max(1, round(w * factor)), max(1, round(h * factor)))
    src = cv2.resize(original, work_size, interpolation=cv2.INTER_AREA)
    edit = cv2.resize(generated, work_size, interpolation=cv2.INTER_AREA)
    support = (
        cv2.resize(allowed.astype(np.uint8), work_size, interpolation=cv2.INTER_NEAREST)
        > 0
    )
    source_mask = foreground(src, support, cv2, fill_holes)
    native_mask = (
        cv2.resize(source_mask.astype(np.uint8), (w, h), interpolation=cv2.INTER_NEAREST)
        > 0
    ) & allowed
    if mode == "color":
        # Transfer only the dominant generated chroma. All original geometry,
        # luminance, seams and folds remain at their original pixel coordinates.
        generated_lab = cv2.cvtColor(edit.astype(np.float32) / 255, cv2.COLOR_RGB2Lab)
        saturation = cv2.cvtColor(edit, cv2.COLOR_RGB2HSV)[:, :, 1] / 255.0
        samples = generated_lab[source_mask & (saturation > 0.2)]
        if len(samples) < 32:
            samples = generated_lab[source_mask]
        target = np.median(samples[:, 1:3], axis=0)
        lab = cv2.cvtColor(original.astype(np.float32) / 255, cv2.COLOR_RGB2Lab)
        lab[:, :, 1:3] = target
        transformed = cv2.cvtColor(lab, cv2.COLOR_Lab2RGB)
        transformed = np.clip(np.rint(transformed * 255), 0, 255).astype(np.uint8)
        original_sat = cv2.cvtColor(original, cv2.COLOR_RGB2HSV)[:, :, 1] / 255.0
        # White lettering, metal fittings and black shadows are not recoloured.
        alpha = np.clip((original_sat - 0.10) / 0.20, 0, 1) * native_mask
    else:
        # No geometry warp: real-photo regression showed stretched seams/buttons.
        transformed = generated
        alpha = native_mask.astype(np.float32)
    # Feather inward only: not one pixel outside the allowed/source region changes.
    distance = cv2.distanceTransform(native_mask.astype(np.uint8), cv2.DIST_L2, 3)
    alpha = alpha * np.clip(distance / 1.5, 0, 1)
    if mode == "contour":
        boundary = cv2.distanceTransform(allowed.astype(np.uint8), cv2.DIST_L2, 3)
        alpha *= np.clip(boundary / 8, 0, 1)
    return transformed, alpha, native_mask


def _tensor_to_rgb_u8(image_tensor: torch.Tensor) -> np.ndarray:
    return np.clip(
        np.rint(image_tensor[0, :, :, :3].detach().cpu().numpy() * 255), 0, 255
    ).astype(np.uint8)


def _resize_rgb_if_needed(
    rgb: np.ndarray, target_h: int, target_w: int, cv2
) -> np.ndarray:
    if rgb.shape[0] == target_h and rgb.shape[1] == target_w:
        return rgb
    interp = (
        cv2.INTER_AREA
        if (rgb.shape[0] > target_h or rgb.shape[1] > target_w)
        else cv2.INTER_LINEAR
    )
    return cv2.resize(rgb, (target_w, target_h), interpolation=interp)


def _resize_image_tensor_if_needed(
    image: torch.Tensor, target_h: int, target_w: int
) -> torch.Tensor:
    if image.shape[1] == target_h and image.shape[2] == target_w:
        return image
    nchw = image[:1].detach().cpu().float().movedim(-1, 1)
    resized = torch.nn.functional.interpolate(
        nchw, size=(target_h, target_w), mode="bilinear", align_corners=False
    ).movedim(1, -1)
    return resized.clamp(0.0, 1.0)


def composite_clothing(
    original: torch.Tensor,
    edited: torch.Tensor,
    mask: torch.Tensor,
    mode: str,
    *,
    destination: torch.Tensor | None = None,
    strength: float = 1.0,
    auto_resize: bool = False,
) -> tuple[torch.Tensor, torch.Tensor]:
    """Model-agnostic clothing silhouette/colour composite helper.

    Used by both ``GemmaMossClothingComposite`` (strict MOSS contract by default)
    and ``URIVClothingComposite`` (universal Anima/MOSS/Krea2/Qwen node).
    """
    if mode not in ("color", "contour"):
        raise ValueError("의상 보정 방식을 확인해 주세요.")
    dest = original if destination is None else destination
    strength_f = max(0.0, min(1.0, float(strength)))

    if not auto_resize:
        if (
            original.shape != edited.shape
            or original.shape != dest.shape
            or original.shape[0] != 1
        ):
            raise ValueError(
                "의상 보정은 동일 크기의 원본·생성 이미지 한 장을 사용합니다."
            )
        if tuple(mask.shape[-2:]) != tuple(original.shape[1:3]):
            raise ValueError("의상 마스크 크기가 원본과 다릅니다.")
    else:
        if original.ndim != 4 or edited.ndim != 4 or dest.ndim != 4:
            raise ValueError("의상 보정은 [B, H, W, C] 이미지 텐서가 필요합니다.")

    cv2, fill_holes = _dependencies()
    orig_h, orig_w = int(original.shape[1]), int(original.shape[2])
    orig_rgb = _tensor_to_rgb_u8(original)
    edit_rgb = _tensor_to_rgb_u8(edited)
    if auto_resize:
        edit_rgb = _resize_rgb_if_needed(edit_rgb, orig_h, orig_w, cv2)

    allowed_raw = mask.reshape(-1, *mask.shape[-2:])[0].detach().cpu().numpy()
    if auto_resize and tuple(allowed_raw.shape) != (orig_h, orig_w):
        allowed_raw = cv2.resize(
            allowed_raw.astype(np.float32),
            (orig_w, orig_h),
            interpolation=cv2.INTER_NEAREST,
        )
    allowed = allowed_raw > 0.5

    transformed, alpha, support = process(
        orig_rgb, edit_rgb, allowed, mode, cv2, fill_holes
    )
    if strength_f != 1.0:
        alpha = alpha * strength_f

    # Compose against the previous region's result so disjoint edits accumulate.
    base_dest = (
        _resize_image_tensor_if_needed(dest, orig_h, orig_w)
        if auto_resize
        else dest.detach().cpu().clone()
    )
    result = base_dest[:1].detach().cpu().clone()
    a = torch.from_numpy(alpha.astype(np.float32))[None, :, :, None]
    rgb = torch.from_numpy(transformed.astype(np.float32) / 255)[None]
    result[:, :, :, :3] = result[:, :, :, :3] * (1 - a) + rgb * a
    return (result, torch.from_numpy(support.astype(np.float32))[None])


def prepare_clothing_mask(
    original: torch.Tensor,
    mask: torch.Tensor,
    *,
    expand_ratio: float = 0.015,
    feather_px: float = 8.0,
    auto_resize: bool = False,
) -> tuple[torch.Tensor]:
    cv2, fill_holes = _dependencies()
    rgb = _tensor_to_rgb_u8(original)
    orig_h, orig_w = rgb.shape[:2]
    allowed_raw = mask.reshape(-1, *mask.shape[-2:])[0].detach().cpu().numpy()
    if auto_resize and tuple(allowed_raw.shape) != (orig_h, orig_w):
        allowed_raw = cv2.resize(
            allowed_raw.astype(np.float32),
            (orig_w, orig_h),
            interpolation=cv2.INTER_NEAREST,
        )
    allowed = allowed_raw > 0.5
    h, w = allowed.shape
    scale = min(1.0, 768 / max(h, w))
    size = (max(1, round(w * scale)), max(1, round(h * scale)))
    support = foreground(
        cv2.resize(rgb, size, interpolation=cv2.INTER_AREA),
        cv2.resize(allowed.astype(np.uint8), size, interpolation=cv2.INTER_NEAREST) > 0,
        cv2,
        fill_holes,
    )
    support = (
        cv2.resize(support.astype(np.uint8), (w, h), interpolation=cv2.INTER_NEAREST)
        > 0
    ) & allowed
    # Reuse the same source boundary during denoising, not only at export.
    ratio = max(0.0, float(expand_ratio))
    if ratio > 0.0:
        radius = max(2, round(min(w, h) * ratio))
        expanded = (
            cv2.dilate(
                support.astype(np.uint8),
                cv2.getStructuringElement(
                    cv2.MORPH_ELLIPSE, (radius * 2 + 1, radius * 2 + 1)
                ),
            )
            > 0
        )
    else:
        expanded = support
    distance = cv2.distanceTransform(
        (expanded & allowed).astype(np.uint8), cv2.DIST_L2, 3
    )
    divisor = max(1e-4, float(feather_px))
    return (torch.from_numpy(np.clip(distance / divisor, 0, 1).astype(np.float32))[None],)


class GemmaMossClothingComposite:
    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "original": ("IMAGE",),
                "destination": ("IMAGE",),
                "edited": ("IMAGE",),
                "mask": ("MASK",),
                "mode": (["color", "contour"],),
            },
            "optional": {
                "strength": (
                    "FLOAT",
                    {"default": 1.0, "min": 0.0, "max": 1.0, "step": 0.05},
                ),
                "auto_resize": ("BOOLEAN", {"default": False}),
            },
        }

    RETURN_TYPES = ("IMAGE", "MASK")
    FUNCTION = "apply"
    CATEGORY = "MOSS/edit"

    def apply(
        self,
        original,
        destination,
        edited,
        mask,
        mode,
        strength=1.0,
        auto_resize=False,
    ):
        return composite_clothing(
            original,
            edited,
            mask,
            mode,
            destination=destination,
            strength=strength,
            auto_resize=auto_resize,
        )


class GemmaMossClothingMask:
    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {"original": ("IMAGE",), "mask": ("MASK",)},
            "optional": {
                "expand_ratio": (
                    "FLOAT",
                    {"default": 0.015, "min": 0.0, "max": 0.1, "step": 0.005},
                ),
                "feather_px": (
                    "FLOAT",
                    {"default": 8.0, "min": 1.0, "max": 64.0, "step": 1.0},
                ),
                "auto_resize": ("BOOLEAN", {"default": False}),
            },
        }

    RETURN_TYPES = ("MASK",)
    FUNCTION = "prepare"
    CATEGORY = "MOSS/edit"

    def prepare(
        self,
        original,
        mask,
        expand_ratio=0.015,
        feather_px=8.0,
        auto_resize=False,
    ):
        return prepare_clothing_mask(
            original,
            mask,
            expand_ratio=expand_ratio,
            feather_px=feather_px,
            auto_resize=auto_resize,
        )


class URIVClothingComposite:
    """Universal clothing silhouette/color composite for Anima, MOSS, Krea2, and Qwen."""

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "original": ("IMAGE",),
                "edited": ("IMAGE",),
                "mask": ("MASK",),
                "mode": (["contour", "color"],),
            },
            "optional": {
                "destination": ("IMAGE",),
                "strength": (
                    "FLOAT",
                    {"default": 1.0, "min": 0.0, "max": 1.0, "step": 0.05},
                ),
                "auto_resize": ("BOOLEAN", {"default": True}),
            },
        }

    RETURN_TYPES = ("IMAGE", "MASK")
    RETURN_NAMES = ("image", "clothing_mask")
    FUNCTION = "apply"
    CATEGORY = "UR_IV/edit"

    def apply(
        self,
        original,
        edited,
        mask,
        mode,
        destination=None,
        strength=1.0,
        auto_resize=True,
    ):
        return composite_clothing(
            original,
            edited,
            mask,
            mode,
            destination=destination,
            strength=strength,
            auto_resize=auto_resize,
        )


NODE_CLASS_MAPPINGS = {
    "GemmaMossClothingComposite": GemmaMossClothingComposite,
    "GemmaMossClothingMask": GemmaMossClothingMask,
    "URIVClothingComposite": URIVClothingComposite,
}
NODE_DISPLAY_NAME_MAPPINGS = {
    "GemmaMossClothingComposite": "MOSS Clothing: Preserve Source Outline",
    "GemmaMossClothingMask": "MOSS Clothing: Source Silhouette Mask",
    "URIVClothingComposite": "UR_IV Clothing Composite (Universal)",
}
