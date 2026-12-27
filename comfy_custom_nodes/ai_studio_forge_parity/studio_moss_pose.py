"""The studio's MOSS-Image control card (pack 1.35.0; the setting is still named ``moss_pose``): its settings, the image's
text and back.

A control LoRA follows a picture's skeleton, its depth or its outlines (1.36.0), for the first ``end`` percent of the steps;
the nodes are ``studio_pose_nodes`` and ``studio_control_steps``. The panel puts them in front of the main sampler when it
queues (``web/ai_studio/moss_pose_plan.js``, also this module's JS twin), so Hires, SAM3 and the inpaint detailer sample
without the LoRA. Pure Python.
"""
from __future__ import annotations

import json
import math

CONTROL_KINDS = {"pose": "포즈", "depth": "깊이", "canny": "윤곽선"}  # and their names on the card and in the X/Y/Z axis
POSE_SOURCES = ("photo", "skeleton")  # the control picture is drawn from it, or it is one (of any kind)
POSE_FITS = ("contain", "cover")      # on a canvas of another shape: black beside it, or cut off
STRENGTH_MAX = 2.0
MOSS_POSE_DEFAULT = {"on": False, "kind": "pose", "image": "", "source": "photo", "fit": "contain", "hands": True, "face": True,
                     "low": 100, "high": 200, "strength": 1.0, "end": 100, "file": ""}
_WHOLE = {"low": (0, 255), "high": (0, 255), "end": (5, 100)}  # Canny's thresholds, and the percent of the steps
POSE_KEY = "MOSS pose"  # the infotext: the picture and what differs from the defaults


def _number(raw: dict, key: str, low: float, high: float) -> float:
    value = raw.get(key)
    try:
        number = float(value) if not isinstance(value, bool) else math.nan
    except (TypeError, ValueError, OverflowError):
        number = math.nan
    return min(high, max(low, number)) if math.isfinite(number) else MOSS_POSE_DEFAULT[key]


def normalize_moss_pose(raw) -> dict:
    raw = raw if isinstance(raw, dict) else {}
    out = dict(MOSS_POSE_DEFAULT)
    out.update({key: raw[key] for key in ("on", "hands", "face") if isinstance(raw.get(key), bool)})
    out.update({key: raw[key].strip() for key in ("image", "file") if isinstance(raw.get(key), str)})
    out.update({key: raw[key] for key, known in (("kind", tuple(CONTROL_KINDS)), ("source", POSE_SOURCES), ("fit", POSE_FITS)) if raw.get(key) in known})
    out.update({key: math.floor(_number(raw, key, *span) + 0.5) for key, span in _WHOLE.items()})
    return {**out, "strength": _number(raw, "strength", 0.0, STRENGTH_MAX)}


def write_kind_column(state: dict, label: str) -> None:
    """One column of the "[MOSS] 구도 종류" axis; a LoRA picked by hand belongs to the kind it was picked for."""
    control = state["moss_pose"]
    kind = next(kind for kind, name in CONTROL_KINDS.items() if name == label)
    if kind != control["kind"]:
        control.update(kind=kind, file="")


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
