"""LoRA Mix settings normalization and ComfyUI AIStudioLoraStack / ForgeNeoDoraInferenceMode wiring (pure Python).

Mirrors the bundled ComfyUI node pack's ``AIStudioLoraStack`` 1.25.0–1.26.0 inputs
(``mix_norm``, ``mix_limit``, ``mix_equalize``, ``mix_emphasis``, ``mix_fit``) and
``ForgeNeoDoraInferenceMode`` 1.24.0 ``multi_lora="order-free (each from W0)"``.
"""
from __future__ import annotations

import math
import re
from typing import Any, Iterable, Mapping

MIX_NORMS = ("l2", "l1", "off")
LIMIT_MIN = 0.05
LIMIT_MAX = 4.0
SHARE_MIN = 0.0
SHARE_MAX = 5.0
DEFAULT_GROUP = "style"
BLOCK_ROLE_ALIASES: dict[str, str] = {
    "": "",
    "all": "",
    "full": "",
    "전체": "",
    "face": "face",
    "얼굴": "face",
    "얼굴·구조": "face",
    "얼굴·구도": "face",
    "surface": "surface",
    "gloss": "surface",
    "광택": "surface",
    "표면": "surface",
    "표면·광택": "surface",
    "micro": "micro",
    "hatch": "micro",
    "해칭": "micro",
    "미세해칭": "micro",
    "b1": "b1",
    "b2": "b2",
    "b3": "b3",
    "b4": "b4",
    "b5": "b5",
}

DEFAULT_LORA_MIX: dict[str, Any] = {
    "on": False,
    "norm": "l2",
    "limit": 1.0,
    "equalize": False,
    "emphasis": False,
    "fit": False,
    "order_free_dora": True,
    "apply_all": True,
}

_GROUP_SAFE_RE = re.compile(r"[^a-zA-Z0-9_-]+")


def _finite_float(value: Any, default: float) -> float:
    if isinstance(value, bool):
        return default
    try:
        num = float(value)
    except (TypeError, ValueError, OverflowError):
        return default
    return num if math.isfinite(num) else default


def sanitize_mix_group(value: Any) -> str:
    """Return a clean ``mix=<group>`` token, ``'off'`` for explicit exclusion, or ``''``."""
    text = str(value or "").strip().casefold()
    if not text:
        return ""
    if text in ("off", "none", "exclude", "-"):
        return "off"
    cleaned = _GROUP_SAFE_RE.sub("", text)
    return cleaned[:24]


def sanitize_mix_share(value: Any) -> float:
    """Return a clamped per-LoRA mix share multiplier in ``0.0 .. 5.0`` (default ``1.0``)."""
    num = _finite_float(value, 1.0)
    return round(max(SHARE_MIN, min(SHARE_MAX, num)), 4)


def sanitize_mix_block(value: Any) -> str:
    """Return a canonical ``blk=<role>`` token (``'face'``, ``'surface'``, ``'micro'``, ``'b1'..'b5'``) or ``''``."""
    text = str(value or "").strip().casefold()
    return BLOCK_ROLE_ALIASES.get(text, "")


def normalize_lora_mix(raw: Any) -> dict[str, Any]:
    """Normalize arbitrary UI/prefs payload into a safe ``loraMix`` dict."""
    if not isinstance(raw, Mapping):
        return dict(DEFAULT_LORA_MIX)
    norm = str(raw.get("norm") or "l2").strip().lower()
    if norm not in MIX_NORMS:
        norm = "l2"
    limit = _finite_float(raw.get("limit"), 1.0)
    limit = round(max(LIMIT_MIN, min(LIMIT_MAX, limit)), 4)
    return {
        "on": raw.get("on") is True,
        "norm": norm,
        "limit": limit,
        "equalize": raw.get("equalize") is True,
        "emphasis": raw.get("emphasis") is True,
        "fit": raw.get("fit") is True,
        "order_free_dora": raw.get("order_free_dora") is not False,
        "apply_all": raw.get("apply_all") is not False,
    }


def apply_mix_groups_to_entries(
    entries: Iterable[Mapping[str, Any]] | None,
    lora_mix: Mapping[str, Any] | None,
) -> list[dict[str, Any]]:
    """Copy LoRA entries and attach resolved ``mixGroup`` when LoRA Mix is enabled."""
    cfg = normalize_lora_mix(lora_mix)
    out: list[dict[str, Any]] = []
    for raw in entries or []:
        if not isinstance(raw, Mapping):
            continue
        item = dict(raw)
        if cfg["on"]:
            explicit = sanitize_mix_group(item.get("mixGroup"))
            if explicit == "off":
                item["mixGroup"] = ""
            elif explicit:
                item["mixGroup"] = explicit
            elif cfg["apply_all"]:
                item["mixGroup"] = DEFAULT_GROUP
            else:
                item["mixGroup"] = ""
            if item["mixGroup"]:
                share = sanitize_mix_share(item.get("mixShare"))
                base_weight = _finite_float(item.get("weight"), 1.0)
                item["weight"] = round(base_weight * share, 4)
                blk = sanitize_mix_block(item.get("mixBlock"))
                if blk:
                    item["mixBlock"] = blk
                else:
                    item.pop("mixBlock", None)
            else:
                item.pop("mixBlock", None)
        else:
            item.pop("mixGroup", None)
            item.pop("mixBlock", None)
        out.append(item)
    return out


def lora_mix_stack_inputs(lora_mix: Mapping[str, Any] | None) -> dict[str, Any]:
    """Optional keyword inputs for ComfyUI's ``AIStudioLoraStack`` node when LoRA Mix is enabled."""
    cfg = normalize_lora_mix(lora_mix)
    if not cfg["on"]:
        return {}
    return {
        "mix_norm": cfg["norm"],
        "mix_limit": cfg["limit"],
        "mix_equalize": cfg["equalize"],
        "mix_emphasis": cfg["emphasis"],
        "mix_fit": cfg["fit"],
    }


def lora_mix_infotext(lora_mix: Mapping[str, Any] | None) -> str:
    """Concise summary for PNG ``parameters`` metadata when LoRA Mix is active."""
    cfg = normalize_lora_mix(lora_mix)
    if not cfg["on"]:
        return ""
    parts = [f"{cfg['norm']}<={cfg['limit']:g}" if cfg["norm"] != "off" else "cap off"]
    if cfg["equalize"]:
        parts.append("equalize")
    if cfg["emphasis"]:
        parts.append("emphasis")
    if cfg["fit"]:
        parts.append("fit")
    if cfg["order_free_dora"]:
        parts.append("order-free DoRA")
    return ", ".join(parts)
