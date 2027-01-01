"""SnapRef V3 and V2s: check the adapter's modes and balance style pictures.

``adapter_modes`` reads only the safetensors header (8-byte little-endian length + JSON), as SnapRef's own
``adapter_info.read_meta`` does: ``__metadata__["snapref"]`` or ``["anima_ref_kv"]`` holds ``modes`` (v2a files
``["cs", "char"]``, v2s ``["cs", "char", "style"]``). ``balance_images`` brings every picture to the same area, since
SnapRef only shrinks (never enlarges) a reference: a small picture would otherwise count less than a big one.
"""
from __future__ import annotations

import importlib
import json
import struct

MAX_HEADER_BYTES = 64 * 1024 * 1024  # real adapter headers are well under 1 MB
AREA_UNIT = 1024 * 1024  # SnapRef's megapixel (``_encode_image``)
SIDE_STEP = 16  # SnapRef rounds a reference's sides down to this
BRANCH_MODES = ("style", "duo")  # char_duo uses the char embedding and the duo branches


def adapter_info(path) -> dict | None:
    """The SnapRef metadata block of an adapter file's header, or None when it cannot be read or has none."""
    try:
        with open(path, "rb") as handle:
            head = handle.read(8)
            (size,) = struct.unpack("<Q", head)
            if size > MAX_HEADER_BYTES:
                return None
            raw = handle.read(size)
        header = json.loads(raw)
        meta = (header.get("__metadata__") or {}) if isinstance(header, dict) else {}
        text = meta.get("snapref") or meta.get("anima_ref_kv")
        info = json.loads(text) if text else None
    except (OSError, TypeError, ValueError, struct.error):
        return None
    return info if isinstance(info, dict) else None


def adapter_modes(path) -> tuple | None:
    """The modes an adapter file lists, or None when its header cannot be read or carries no SnapRef metadata. A
    SnapRef metadata block without ``modes`` is a cs-only adapter (as SnapRef reads it)."""
    info = adapter_info(path)
    if info is None:
        return None
    modes = info.get("modes", ["cs"])
    return tuple(str(mode) for mode in modes) if isinstance(modes, list) else None


def mode_error(file: str, mode: str, modes) -> str:
    """The run's message when ``file`` lacks ``mode``; ``modes`` None = its header lists no SnapRef modes."""
    need = ("2인 모드에는 SnapRef v3(snapref_v3.safetensors)가 필요합니다" if mode == "duo"
            else "그림체는 SnapRef v3(snapref_v3.safetensors) 또는 v2s(snapref_v2s_pre1.safetensors)가 필요합니다")
    if modes is None:
        return f"SnapRef 파일 {file} 의 헤더에 SnapRef 모드 정보가 없음: {need}"
    return f"SnapRef 파일 {file} 에 '{mode}' 모드가 없음 (있는 모드: {', '.join(modes)}): {need}"


def balanced_size(width: int, height: int, megapixels: float) -> tuple[int, int]:
    """``(width, height)`` of the same aspect with an area of ``megapixels``, enlarging too; sides rounded down to
    multiples of 16 like SnapRef's, so its own shrink leaves the picture as it is."""
    scale = (megapixels * AREA_UNIT / (width * height)) ** 0.5
    return (max(SIDE_STEP, int(width * scale) // SIDE_STEP * SIDE_STEP),
            max(SIDE_STEP, int(height * scale) // SIDE_STEP * SIDE_STEP))


def balance_images(images, megapixels: float) -> list:
    """Each IMAGE ``[B, H, W, C]`` (None stays None) at ``balanced_size``, lanczos (``comfy.utils.common_upscale``)."""
    utils = None
    out = []
    for image in images:
        if image is None:
            out.append(None)
            continue
        height, width = int(image.shape[1]), int(image.shape[2])
        target = balanced_size(width, height, megapixels)
        if target == (width, height):
            out.append(image)
            continue
        utils = utils or importlib.import_module("comfy.utils")
        pixels = utils.common_upscale(image.movedim(-1, 1), target[0], target[1], "lanczos", "disabled")
        out.append(pixels.movedim(1, -1))
    return out
