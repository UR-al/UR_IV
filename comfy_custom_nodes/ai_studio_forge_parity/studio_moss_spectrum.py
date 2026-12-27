"""The studio's MOSS Spectrum switch (pack 1.33.0): its settings, the image's text and back.

Spectrum itself is ``moss_spectrum``; ``AIStudioMossStream`` puts it on the MODEL. ``flex`` is upstream's ``flex_window``:
how fast the stretches of forecast steps grow. At 50 steps 0.25 / 0.5 / 1.0 run the model on 22 / 19 / 16 of them. The
studio starts at 0.25, the most careful of the three. Pure Python; the JS twin is ``web/ai_studio/moss_spectrum_plan.js``.
"""
from __future__ import annotations

import math

MOSS_SPECTRUM_FLEX_MAX = 2.0
MOSS_SPECTRUM_DEFAULT = {"on": False, "flex": 0.25}
SPECTRUM_KEY = "MOSS Spectrum"  # the infotext: the flex window of a run with it


def _flex(value) -> float:
    if isinstance(value, bool):
        return MOSS_SPECTRUM_DEFAULT["flex"]
    try:
        number = float(value)
    except (TypeError, ValueError, OverflowError):
        return MOSS_SPECTRUM_DEFAULT["flex"]
    return min(MOSS_SPECTRUM_FLEX_MAX, max(0.0, number)) if math.isfinite(number) else MOSS_SPECTRUM_DEFAULT["flex"]


def normalize_moss_spectrum(raw) -> dict:
    raw = raw if isinstance(raw, dict) else {}
    return {"on": raw["on"] if isinstance(raw.get("on"), bool) else MOSS_SPECTRUM_DEFAULT["on"], "flex": _flex(raw.get("flex"))}


def moss_spectrum_infotext(raw) -> dict[str, str]:
    """The key of a MOSS image sampled with it."""
    settings = normalize_moss_spectrum(raw)
    return {SPECTRUM_KEY: f"{settings['flex']:g}"} if settings["on"] else {}


def read_moss_spectrum(params: dict) -> dict:
    """What a MOSS image's text says; without the key it was made without (the panel's flex stays under the switch)."""
    if SPECTRUM_KEY not in params:
        return {"on": False}
    return normalize_moss_spectrum({"on": True, "flex": params[SPECTRUM_KEY]})
