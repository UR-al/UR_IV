"""The studio's MOSS-Image pose card (pack 1.35.0): its settings, the image's text and back.

A pose control LoRA follows the skeleton of a picture; the nodes are ``studio_pose_nodes``. The panel puts them in front of
the main sampler when it queues (``web/ai_studio/moss_pose_plan.js``, also this module's JS twin), so Hires, SAM3 and the
inpaint detailer sample without the LoRA. Pure Python.
"""
from __future__ import annotations

import json
import math

POSE_SOURCES = ("photo", "skeleton")  # DWPose draws the skeleton, or the picture is one
POSE_FITS = ("contain", "cover")      # on a canvas of another shape: black beside it, or cut off
STRENGTH_MAX = 2.0
MOSS_POSE_DEFAULT = {"on": False, "image": "", "source": "photo", "fit": "contain", "hands": True, "face": True, "strength": 1.0, "file": ""}
POSE_KEY = "MOSS pose"  # the infotext: the picture and what differs from the defaults


def _strength(value) -> float:
    try:
        number = float(value) if not isinstance(value, bool) else math.nan
    except (TypeError, ValueError, OverflowError):
        number = math.nan
    return min(STRENGTH_MAX, max(0.0, number)) if math.isfinite(number) else MOSS_POSE_DEFAULT["strength"]


def normalize_moss_pose(raw) -> dict:
    raw = raw if isinstance(raw, dict) else {}
    out = dict(MOSS_POSE_DEFAULT)
    out.update({key: raw[key] for key in ("on", "hands", "face") if isinstance(raw.get(key), bool)})
    out.update({key: raw[key].strip() for key in ("image", "file") if isinstance(raw.get(key), str)})
    out.update({key: raw[key] for key, known in (("source", POSE_SOURCES), ("fit", POSE_FITS)) if raw.get(key) in known})
    return {**out, "strength": _strength(raw.get("strength"))}


def moss_pose_infotext(pose: dict | None) -> dict[str, str]:
    """The key of a MOSS image made with ``pose`` (``studio_state.effective_moss_pose``)."""
    if not pose:
        return {}
    told = {key: value for key, value in pose.items() if key != "on" and (key == "image" or value != MOSS_POSE_DEFAULT[key])}
    return {POSE_KEY: json.dumps(told, ensure_ascii=False, separators=(",", ":"))}


def read_moss_pose(params: dict) -> dict:
    """What a MOSS image's text says; without the key it was made without (the panel's picture stays under the switch)."""
    try:
        pose = normalize_moss_pose(json.loads(params.get(POSE_KEY) or "null"))
    except (ValueError, TypeError):
        return {"on": False}
    return {**pose, "on": True} if pose["image"] else {"on": False}
