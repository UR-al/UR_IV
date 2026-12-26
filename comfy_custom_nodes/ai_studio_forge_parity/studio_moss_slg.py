"""MOSS-Image's skip-layer guidance settings (pack 1.31.0): the panel's "레이어 스킵" row, the image's text and back.

OpenMOSS's user guide names two variants, one instead of the other: ``uncond`` leaves the blocks out of the negative's
pass (recommended, block 22), ``standard`` keeps the negative whole and adds ``(positive - positive without the blocks) *
scale`` from a pass of its own (scale 3, from 1 % of the schedule to its end). It says blocks 22, 24 and 26 can all help.
``moss_layer_skip`` in the state is the switch of either one. Pure Python; the JS twin is ``web/ai_studio/moss_slg_plan.js``.
"""
from __future__ import annotations

import math
import re
from itertools import combinations

MOSS_SKIP_LAYER = 22  # OpenMOSS's recommendation, also in its ComfyUI workflow and our trainer's sampler
MOSS_SKIP_LAYERS = (22, 24, 26)
MOSS_SLG_MODES = ("uncond", "standard")
MOSS_SLG_SCALE_MAX = 10.0
MOSS_SLG_DEFAULT = {"mode": MOSS_SLG_MODES[0], "layers": [MOSS_SKIP_LAYER], "scale": 3.0, "start": 0.01, "end": 1.0}
SKIP_AXIS_OFF = "끔"
# The X/Y/Z axes' values (xyz_axes): every combination of the layers, and the two ways by the panel's names.
SKIP_AXIS_VALUES = (SKIP_AXIS_OFF, *("+".join(map(str, layers)) for count in range(1, len(MOSS_SKIP_LAYERS) + 1)
                                     for layers in combinations(MOSS_SKIP_LAYERS, count)))
SLG_MODE_LABELS = {"uncond": "네거티브 스킵", "standard": "표준 SLG"}
SLG_PASS_KEY = "ai_studio_moss_slg_pass"  # transformer_options: this model call is standard SLG's own pass

LAYER_SKIP_KEY = "MOSS layer skip"  # the infotext: the blocks the negative's pass skipped (pack 1.20.0)
SLG_LAYERS_KEY = "MOSS SLG layers"  # standard SLG's three
SLG_SCALE_KEY = "MOSS SLG scale"
SLG_RANGE_KEY = "MOSS SLG range"


def _number(value, default: float, high: float) -> float:
    if isinstance(value, bool):
        return default
    try:
        number = float(value)
    except (TypeError, ValueError, OverflowError):
        return default
    return min(high, max(0.0, number)) if math.isfinite(number) else default


def normalize_moss_slg(raw) -> dict:
    """The complete settings: known layers in order (none = the default one), a window whose start comes first."""
    raw = raw if isinstance(raw, dict) else {}
    default = MOSS_SLG_DEFAULT
    named = raw.get("layers")
    named = [layer for layer in named if type(layer) in (int, float)] if isinstance(named, list) else []
    start, end = sorted(_number(raw.get(key), default[key], 1.0) for key in ("start", "end"))
    return {
        "mode": raw["mode"] if raw.get("mode") in MOSS_SLG_MODES else default["mode"],
        "layers": [layer for layer in MOSS_SKIP_LAYERS if layer in named] or list(default["layers"]),
        "scale": _number(raw.get("scale"), default["scale"], MOSS_SLG_SCALE_MAX),
        "start": start,
        "end": end,
    }


def layers_text(layers) -> str:
    """The layers as the MOSS node and the infotext write them: ``22, 24``."""
    return ", ".join(str(int(layer)) for layer in layers)


def parse_layers(text) -> list[int]:
    return sorted({int(number) for number in re.findall(r"\d+", str(text))})


def write_skip_column(state: dict, value: str) -> None:
    """One "[MOSS] 레이어 스킵" column: the switch, and the layers when it is on."""
    state["moss_layer_skip"] = value != SKIP_AXIS_OFF
    if state["moss_layer_skip"]:
        state["moss_slg"]["layers"] = parse_layers(value)


def slg_mode(label: str) -> str:
    """The mode of a "[MOSS] 스킵 방식" column."""
    return next(mode for mode, name in SLG_MODE_LABELS.items() if name == label)


def moss_slg_infotext(settings: dict) -> dict[str, str]:
    """The keys of a MOSS image made with the switch on (a scale of 0 ran no guidance: none)."""
    layers = layers_text(settings["layers"])
    if settings["mode"] != "standard":
        return {LAYER_SKIP_KEY: layers}
    if settings["scale"] <= 0:
        return {}
    return {SLG_LAYERS_KEY: layers, SLG_SCALE_KEY: f"{settings['scale']:g}",
            SLG_RANGE_KEY: f"{settings['start']:g}-{settings['end']:g}"}


def read_moss_slg(params: dict) -> dict:
    """What a MOSS image's infotext says: the switch, and the settings it ran with. An image without the keys was made
    without either variant; the panel's own settings then stay under the switched-off switch."""
    if SLG_LAYERS_KEY in params:
        start, _, end = params.get(SLG_RANGE_KEY, "").partition("-")
        read = normalize_moss_slg({"mode": "standard", "layers": parse_layers(params[SLG_LAYERS_KEY]),
                                   "scale": params.get(SLG_SCALE_KEY), "start": start, "end": end})
        return {"moss_layer_skip": True, "moss_slg": read}
    if LAYER_SKIP_KEY in params:
        read = normalize_moss_slg({"layers": parse_layers(params[LAYER_SKIP_KEY])})
        return {"moss_layer_skip": True, "moss_slg": {key: read[key] for key in ("mode", "layers")}}
    return {"moss_layer_skip": False}
