"""The studio's camera card (pack 1.27.0): weighted camera tags, their place in the prompt and the camera LoRA tag.

Pure Python, the twin of ``web/ai_studio/camera_plan.js``; the golden cases in ``js_tests/fixtures/studio_logic_golden.json``
bind the two to the same text.  The tags follow the format the bsk Anima camera LoRA was trained on (one weight per
comma word, e.g. ``(from front:4.04), (high angle:1.50), (from above:1.50),``); the rules were written anew from that
format (no code was taken from the AGPL camera nodes).

Axes, each -1..1: ``azimuth`` (0 front, +0.5 from the character's left, -0.5 from the right, +-1 behind), ``elevation``
(+1 straight above), ``distance`` (+1 closest), ``roll`` (|roll| >= 0.15 tilts the frame).
"""
from __future__ import annotations

import math
from typing import Optional

from .studio_reference_pair import prompt_tags

CAMERA_POSITIONS = ("front", "back")
CAMERA_DEFAULT = {
    "on": False,
    "azimuth": 0.0,
    "elevation": 0.0,
    "distance": 0.0,
    "roll": 0.0,
    "weights": True,
    "w_azimuth": 5.0,
    "w_elevation": 5.0,
    "w_distance": 5.0,
    "position": "front",
    "lora": {"on": True, "name": "", "strength": 0.8},
}

_W_MIN, _W_MAX, _DEADZONE, _ROLL_MIN = 0.1, 10.0, 0.2, 0.15
_DIRECTION = {"front": "from front", "back": "from behind", "pos": "from left", "neg": "from right"}
_ELEVATION = (  # (lower bound, words), first match from the top
    (0.7, "directly above, from above, aerial view", "gt"),
    (0.2, "high angle, from above", "gt"),
    (-0.2, "eye-level", "ge"),
    (-0.7, "low angle, from below", "ge"),
    (-1.0, "directly below", "any"),
)
_DISTANCE = (  # (name, lower, upper, words, closer_is_stronger)
    ("ecu", 0.7, 1.0, "extreme close-up", True),
    ("cu", 0.2, 0.7, "close-up", True),
    ("medium", -0.2, 0.2, "medium shot", False),
    ("full", -0.7, -0.2, "full body", False),
    ("wide", -1.0, -0.7, "wide shot", False),
)


def _num(value, default: float = 0.0) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError, OverflowError):
        return default
    return number if math.isfinite(number) else default


def _clamp(value: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, value))


def weight_text(w: float) -> str:
    """``w`` to two decimals, halves up, the same digits as the JS twin (integer steps, no float formatting)."""
    micro = math.floor(w * 1_000_000 + 0.5)
    hundredths = (micro + 5_000) // 10_000
    return f"{hundredths // 100}.{hundredths % 100:02d}"


def _rounded(w: float) -> float:
    return float(weight_text(w))


def _words(text: str) -> list:
    return [part.strip() for part in text.split(",") if part.strip()]


def _elevation_words(elevation: float) -> tuple:
    for bound, words, rule in _ELEVATION:
        if rule == "any" or (elevation > bound if rule == "gt" else elevation >= bound):
            return words, words == "eye-level"
    return "directly below", False


def _distance_band(distance: float) -> tuple:
    for name, lower, upper, words, closer in _DISTANCE:
        if name == "wide" or (distance > lower if closer else distance >= lower):
            return name, lower, upper, words, closer
    return _DISTANCE[-1]


def camera_tag_parts(camera: dict) -> list:
    """``[(word, weight), ...]`` in output order; the weight is ``None`` with the card's "no weights" switch."""
    weighted = camera.get("weights") is not False
    azimuth, elevation = _num(camera.get("azimuth")), _num(camera.get("elevation"))
    distance, roll = _num(camera.get("distance")), _num(camera.get("roll"))
    parts: list = []

    def add(text: str, weight: Optional[float]) -> None:
        for word in _words(text):
            parts.append((word, _rounded(_clamp(weight, _W_MIN, _W_MAX)) if weighted and weight is not None else None))

    angle = azimuth * math.pi
    ratio = {"front": max(0.0, math.cos(angle)), "back": max(0.0, -math.cos(angle)),
             "pos": max(0.0, math.sin(angle)), "neg": max(0.0, -math.sin(angle))}
    total = sum(ratio.values()) or 1.0
    ratio = {key: value / total for key, value in ratio.items()}
    if weighted:
        gate = _clamp((1.0 - abs(elevation)) / 0.1, 0.0, 1.0)
        budget = _clamp(_num(camera.get("w_azimuth"), 5.0), _W_MIN, _W_MAX) * gate
        for key in ("front", "back", "neg", "pos"):
            weight = ratio[key] * budget
            if ratio[key] > 0 and weight >= _DEADZONE:
                add(_DIRECTION[key], weight)
    elif abs(elevation) < 1.0:
        order = ("front", "back", "pos", "neg")
        top = max(order, key=lambda key: ratio[key])                 # the first of equal ratios wins
        add(_DIRECTION[top], None)
        for key in order:
            if key != top and ratio[key] >= 0.5:
                add(_DIRECTION[key], None)

    words, eye = _elevation_words(elevation)
    weight = abs(elevation) * _clamp(_num(camera.get("w_elevation"), 5.0), _W_MIN, _W_MAX)
    if (weight >= _DEADZONE) if weighted else not eye:
        add(words, weight)

    name, lower, upper, words, closer = _distance_band(distance)
    frac = _clamp(((distance - lower) if closer else (upper - distance)) / (upper - lower), 0.0, 1.0)
    weight = 1.0 + frac * max(0.0, _clamp(_num(camera.get("w_distance"), 5.0), _W_MIN, _W_MAX) - 1.0)
    if weighted or name != "medium":
        add(words, weight)

    if abs(roll) >= _ROLL_MIN:
        add("dutch angle", 1.0)
    return parts


def _format(parts: list) -> str:
    return ", ".join(word if weight is None else f"({word}:{weight_text(weight)})" for word, weight in parts)


def camera_tags(camera: dict) -> str:
    """The card's tags as one prompt piece ending with a comma (the format the camera LoRA learned); "" for none."""
    text = _format(camera_tag_parts(camera))
    return f"{text}," if text else ""


def _family(unet: str) -> str:
    lowered = (unet or "").lower()
    return "moss" if "moss" in lowered else "krea2" if "krea" in lowered else "anima"


def camera_runs(camera, unet: str) -> bool:
    """The card adds its tags: switched on and an Anima checkpoint (by name, as the prompt builders decide)."""
    return isinstance(camera, dict) and camera.get("on") is True and _family(unet) == "anima"


def with_camera(prompt: str, camera, unet: str) -> str:
    """``prompt`` with the card's tags in front of it or after it; words the prompt already holds are not added again."""
    if not camera_runs(camera, unet):
        return prompt
    have = prompt_tags(prompt or "")
    parts = [(word, weight) for word, weight in camera_tag_parts(camera) if word.lower() not in have]
    if not parts:
        return prompt
    text = f"{_format(parts)},"
    if not prompt:
        return text
    if camera.get("position") == "back":
        base = prompt.rstrip()
        return f"{base}{' ' if base.endswith(',') else ', '}{text}"
    return f"{text} {prompt}"


def camera_lora_tag(camera, unet: str, tagged) -> str:
    """``<lora:name:strength>`` for the card's camera LoRA, or "" (switched off, no file, already tagged or listed, or a
    3.8B checkpoint: the LoRA was trained on Anima 2.9B)."""
    if not camera_runs(camera, unet):
        return ""
    from .studio_choices import unet_family  # here: studio_choices imports studio_state, which imports this module

    lora = camera.get("lora") if isinstance(camera.get("lora"), dict) else {}
    name = str(lora.get("name") or "")
    if lora.get("on") is not True or not name or name in tagged or unet_family(unet or "") == "3.8b":
        return ""
    return f"<lora:{name}:{_num(lora.get('strength'), 0.8):g}>"


def camera_infotext(camera: dict) -> str:
    """The card's settings for the ``Camera`` infotext key, e.g. ``x 0.25 y 0.3 z -0.3 roll 0 w 5/5/5 front lora on``."""
    g = lambda key, default=0.0: f"{_num(camera.get(key), default):g}"   # noqa: E731
    weights = (f"{g('w_azimuth', 5.0)}/{g('w_elevation', 5.0)}/{g('w_distance', 5.0)}"
               if camera.get("weights") is not False else "off")
    lora = camera.get("lora") if isinstance(camera.get("lora"), dict) else {}
    return (f"x {g('azimuth')} y {g('elevation')} z {g('distance')} roll {g('roll')} w {weights} "
            f"{camera.get('position', 'front')} lora {'on' if lora.get('on') is True else 'off'}")


def _float(value, default: float, lo: float, hi: float) -> float:
    """studio_state._float's twin (kept here: studio_state imports this module)."""
    if isinstance(value, bool):
        return default
    try:
        number = float(value)
    except (TypeError, ValueError, OverflowError):
        return default
    return _clamp(number, lo, hi) if math.isfinite(number) else default


def _bool(value, default: bool) -> bool:
    return value if isinstance(value, bool) else default


def normalize_camera(raw) -> dict:
    """A complete, clean camera section: unknown keys dropped, axes -1..1, tag weights 0.1..10, LoRA strength -10..10."""
    raw = raw if isinstance(raw, dict) else {}
    d = CAMERA_DEFAULT
    lora: dict = raw.get("lora") if isinstance(raw.get("lora"), dict) else {}
    out: dict = {"on": _bool(raw.get("on"), d["on"])}
    for key in ("azimuth", "elevation", "distance", "roll"):
        out[key] = _float(raw.get(key), d[key], -1.0, 1.0)
    out["weights"] = _bool(raw.get("weights"), d["weights"])
    for key in ("w_azimuth", "w_elevation", "w_distance"):
        out[key] = _float(raw.get(key), d[key], _W_MIN, _W_MAX)
    out["position"] = raw.get("position") if raw.get("position") in CAMERA_POSITIONS else d["position"]
    out["lora"] = {
        "on": _bool(lora.get("on"), d["lora"]["on"]),
        "name": lora.get("name") if isinstance(lora.get("name"), str) else d["lora"]["name"],
        "strength": _float(lora.get("strength"), d["lora"]["strength"], -10.0, 10.0),
    }
    return out


def without_camera(state: dict) -> dict:
    """``state`` with the card switched off, for a state whose prompt already holds the camera tags (an X/Y/Z base)."""
    camera = state.get("camera")
    if not isinstance(camera, dict):
        return state
    return {**state, "camera": {**camera, "on": False}}


__all__ = [
    "CAMERA_DEFAULT", "CAMERA_POSITIONS", "camera_infotext", "camera_lora_tag", "camera_runs", "camera_tag_parts",
    "camera_tags", "normalize_camera", "weight_text", "with_camera", "without_camera",
]
