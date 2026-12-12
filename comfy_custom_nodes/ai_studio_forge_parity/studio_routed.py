"""The studio's Routed LoRA card (pack 1.28.0): card state -> final per-file coefficients and the ``<lora:...:rc=1:...>`` tag.

Pure Python (no torch / ComfyUI), the twin of the card's JS logic; both must give identical numbers, so the order of
operations is fixed:

1. per file that is switched on and has ``meta.triggers``: ``routed_lokr_weights.resolve_weights`` (the cap
   ``l2 <= limit`` inside the file only with ``cap == "auto"``); a file that resolves to off, or has strength 0, is
   dropped here;
2. parents: of the files left, one whose run is in another left file's ``meta.parents`` is skipped (the child file
   already holds the parent's experts);
3. siblings (files sharing a parent), in file order among the files left: the second and later get ``shared = 0`` so the
   shared adapter is not applied twice (an approximation, said in the file's note); one left with no expert is dropped;
4. ``cap == "auto"``: when ``sqrt(sum (S * a)^2) > limit`` over the files, every file strength S is scaled by
   ``limit / that``.

``limit`` is the card's cap (0.1..2, default 1; with 1 the numbers are the same as before it was adjustable).

Squares are ``s * s`` and sums a left-to-right loop (``_sum``), never ``** 2`` (the C ``pow()``, 1 ulp off on Windows) or
the builtin ``sum()`` (compensated from Python 3.12): the same floats on Python 3.11, 3.13 and JS. Numbers are written
with ``f"{v:g}"`` (JS ``formatG``).
"""
from __future__ import annotations

import math
import re
from dataclasses import dataclass
from typing import Optional

from .routed_lokr_weights import resolve_weights
from .studio_camera import _family

MAX_FILES = 8
ROUTED_DEFAULT = {"on": False, "cap": "auto", "limit": 1.0, "files": []}
SIBLING_NOTE = "공통이 두 번 걸리지 않게 공통 0 (근사)"

_RUN_SUFFIX = re.compile(r"-\d{6}$")
_EXPERT_KEY = re.compile(r"^e(\d+)$")
_MAX = 2.0
_LIMIT_MIN = 0.1


def run_of(name: str) -> str:
    """The run a file belongs to: its name without the trailing ``-NNNNNN`` epoch/step number."""
    return _RUN_SUFFIX.sub("", str(name or ""))


_LORA_EXTENSIONS = (".safetensors", ".ckpt", ".pt", ".bin", ".pth")


def run_key(name: str) -> str:
    """The run a ``<lora:...>`` tag name means, as the stack resolves it: a backslash as ``/``, only the part after the last
    ``/``, a LoRA extension dropped, the epoch number dropped, lower case (so ``Multi7-000012.safetensors`` and
    ``sub/multi7-000012`` are the run ``multi7``). studio_state compares card runs through this; routed_plan.js twins it."""
    text = str(name or "").strip().replace("\\", "/").rsplit("/", 1)[-1].strip().lower()
    for extension in _LORA_EXTENSIONS:
        if text.endswith(extension):
            text = text[: -len(extension)]
            break
    return run_of(text)


def _sum(values) -> float:
    total = 0.0
    for value in values:
        total += value
    return total


def _num(value) -> Optional[float]:
    if isinstance(value, bool):
        return None
    try:
        number = float(value)
    except (TypeError, ValueError, OverflowError):
        return None
    return number if math.isfinite(number) else None


def _strings(value) -> list:
    return [v for v in value if isinstance(v, str)] if isinstance(value, list) else []


def _normalize_file(raw) -> Optional[dict]:
    if not isinstance(raw, dict):
        return None
    name = raw.get("name")
    if not isinstance(name, str) or not name.strip():
        return None
    name = name.strip()
    meta_in = raw.get("meta") if isinstance(raw.get("meta"), dict) else {}
    triggers = _strings(meta_in.get("triggers"))
    run = meta_in.get("run")
    meta = {
        "triggers": triggers,
        "labels": _strings(meta_in.get("labels")),
        "strip_trigger": meta_in.get("strip_trigger") is not False,
        "run": run if isinstance(run, str) and run else run_of(name),
        "parents": _strings(meta_in.get("parents")),
    }
    strength = _num(raw.get("strength"))
    shared = raw.get("shared")
    shared_number = _num(shared)
    artists = {}
    if isinstance(raw.get("artists"), dict):
        for trigger, value in raw["artists"].items():
            number = _num(value)
            if trigger in triggers and number is not None and number > 0:
                artists[trigger] = min(_MAX, number)
    return {
        "on": raw.get("on") is not False,
        "name": name,
        "strength": 1.0 if strength is None else max(0.0, min(_MAX, strength)),
        "shared": "auto" if shared_number is None else max(0.0, min(_MAX, shared_number)),
        "artists": artists,
        "meta": meta,
    }


def normalize_routed(raw) -> dict:
    """The card state with unknown keys, bad values, unknown artists and files past the 8th dropped."""
    if not isinstance(raw, dict):
        return {"on": False, "cap": "auto", "limit": 1.0, "files": []}
    files = []
    if isinstance(raw.get("files"), list):
        for item in raw["files"]:
            normalized = _normalize_file(item)
            if normalized is not None:
                files.append(normalized)
    limit = _num(raw.get("limit"))
    return {
        "on": raw.get("on") is True,
        "cap": "off" if raw.get("cap") == "off" else "auto",
        "limit": 1.0 if limit is None else max(_LIMIT_MIN, min(_MAX, limit)),
        "files": files[:MAX_FILES],
    }


@dataclass(frozen=True)
class FilePlan:
    name: str
    run: str
    strength: float
    shared: float
    magnitude_factor: float
    coefs: tuple
    labels: tuple
    triggers: tuple
    strip_trigger: bool
    note: str


def routed_plan(routed: dict, unet: str) -> list:
    """One ``FilePlan`` per file the card applies; ``[]`` for a card that is off or a non-Anima checkpoint."""
    card = normalize_routed(routed)
    if not card["on"] or _family(unet) != "anima":
        return []
    auto = card["cap"] == "auto"
    limit = card["limit"]
    files = [f for f in card["files"] if f["on"] and f["meta"]["triggers"]]

    resolved_files = []
    for f in files:
        triggers = f["meta"]["triggers"]
        weights = sorted((triggers.index(t), w) for t, w in f["artists"].items())
        manual = f["shared"] != "auto"
        resolved = resolve_weights(
            weights, matched=bool(weights), norm_mode="l2" if auto else "off", norm_limit=limit,
            shared_mode="manual" if manual else "auto", shared_strength=f["shared"] if manual else 1.0)
        if not resolved.off and f["strength"] > 0:
            resolved_files.append((f, resolved))
    child_parents = {p for f, _r in resolved_files for p in f["meta"]["parents"]}

    entries = []
    seen_parents: set = set()
    for f, resolved in resolved_files:
        parents = set(f["meta"]["parents"])
        if f["meta"]["run"] in child_parents:
            continue
        shared, note = resolved.shared, ""
        if parents:
            if parents & seen_parents:
                shared, note = 0.0, SIBLING_NOTE
            seen_parents |= parents
        if not resolved.coefs and shared == 0.0:
            continue
        entries.append((f, resolved, shared, note))

    scale = 1.0
    if auto and entries:
        scaled = [f["strength"] * shared for f, _r, shared, _n in entries]
        norm = math.sqrt(_sum(s * s for s in scaled))
        if norm > limit:
            scale = limit / norm
    plans = []
    for f, resolved, shared, note in entries:
        meta = f["meta"]
        plans.append(FilePlan(
            name=f["name"], run=meta["run"], strength=f["strength"] * scale, shared=shared,
            magnitude_factor=resolved.magnitude_factor, coefs=resolved.coefs, labels=tuple(meta["labels"]),
            triggers=tuple(meta["triggers"]), strip_trigger=meta["strip_trigger"], note=note))
    return plans


def routed_lora_tag(plan: FilePlan) -> str:
    experts = "".join(f":e{k}={c:g}" for k, c in plan.coefs)
    return f"<lora:{plan.name}:{plan.strength:g}:rc=1:sh={plan.shared:g}:mf={plan.magnitude_factor:g}{experts}>"


def packed_triggers(plans) -> list:
    """The triggers of the artists switched on in files that keep their triggers in the prompt (``strip_trigger`` false)."""
    out: list = []
    for plan in plans:
        if plan.strip_trigger:
            continue
        for k, _c in plan.coefs:
            if 0 <= k < len(plan.triggers) and plan.triggers[k] not in out:
                out.append(plan.triggers[k])
    return out


def card_runs_for(routed, unet: str) -> set:
    """The runs whose LoRA rows and typed ``<lora:...>`` tags leave the prompt while the card runs: every switched-on
    card file with a meta, applied or not (a parent the plan skips, a file that resolves off), and the runs it was
    appended onto (an append file supersedes its parent); empty for a card that is off or a non-Anima checkpoint."""
    card = normalize_routed(routed)
    if not card["on"] or _family(unet) != "anima":
        return set()
    runs: set = set()
    for f in card["files"]:
        if f["on"] and f["meta"]["triggers"]:
            runs.add(f["meta"]["run"])
            runs.update(f["meta"]["parents"])
    return runs


def _label(plan: FilePlan, k: int) -> str:
    if 0 <= k < len(plan.labels):
        return plan.labels[k]
    return plan.triggers[k] if 0 <= k < len(plan.triggers) else f"e{k}"


def routed_infotext(plans) -> str:
    lines = []
    for plan in plans:
        parts = [f"{_label(plan, k)} {c:.3g}" for k, c in plan.coefs] + [f"shared {plan.shared:.3g}"]
        line = f"{plan.name}: {', '.join(parts)}"
        if plan.note:
            line += f" ({plan.note})"
        lines.append(line)
    return " | ".join(lines)


def without_routed(state: dict) -> dict:
    """A copy of the studio state with the card switched off (for the second pass / checks that must not use it)."""
    routed = state.get("routed") if isinstance(state.get("routed"), dict) else {}
    return {**state, "routed": {**routed, "on": False}}


@dataclass(frozen=True)
class CardOptions:
    coefs: tuple
    shared: float
    magnitude_factor: float


def _option_number(key: str, value) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError, OverflowError):
        raise ValueError(f"routed option {key}={value!r} is not a number") from None
    if not math.isfinite(number) or number < 0:
        raise ValueError(f"routed option {key}={value!r} must be a finite number of 0 or more")
    return number


def parse_card_options(options) -> Optional[CardOptions]:
    """The ``rc=1:sh=..:mf=..:eK=..`` options of a LoRA tag; None when the tag is not a card tag (no ``rc=1``)."""
    table = {str(k): v for k, v in options}
    if table.get("rc") != "1":
        return None
    coefs = []
    for key, value in table.items():
        match = _EXPERT_KEY.match(key)
        if match:
            number = _option_number(key, value)
            if number > 0:
                coefs.append((int(match.group(1)), number))
    shared = _option_number("sh", table["sh"]) if "sh" in table else 1.0
    factor = _option_number("mf", table["mf"]) if "mf" in table else 1.0
    return CardOptions(tuple(sorted(coefs)), shared, factor)


__all__ = [
    "CardOptions", "FilePlan", "MAX_FILES", "ROUTED_DEFAULT", "card_runs_for", "normalize_routed", "packed_triggers",
    "parse_card_options", "routed_infotext", "routed_lora_tag", "routed_plan", "run_of", "without_routed",
]
