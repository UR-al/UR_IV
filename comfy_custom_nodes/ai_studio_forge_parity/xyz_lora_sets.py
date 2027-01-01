"""The settings a LoRA axis compares beside its epochs (pack 1.37.0), and the table its pictures are laid out in.

Pure Python (no ComfyUI / torch); ``xyz_lora`` makes the columns with this. The panel's block carries

    "sets": {"strength": [0.6, 1], "more": "0.85, 1.35", "steps": ["0-100", "60-100"], "word": ["on", "off"],
             "block": ["all", "face"]},
    "bare": bool, "flip": bool

Every picked epoch runs with every combination of the values. An empty (or missing) list keeps what the prompt has:

- ``strength`` and the typed ones of ``more``: written into the tag. A row's own strengths (``own``: numbers with commas) stand in for these.
- ``steps``: the part of the main sampler's steps the LoRA is on for, in percent (the tag's ``st=``); ``0-100`` takes the
  option out of the tag.
- ``word``: the trigger as it is, or taken out of the prompt.
- ``block``: the tag's block role (``blk=``, Anima only); ``all`` takes it out.

``bare``: one more picture without the base LoRA's tag. ``flip``: the settings go down and the epochs across.
"""
from __future__ import annotations

import math
import re
from collections import Counter
from dataclasses import dataclass
from itertools import product
from typing import Optional

from .lora_block_roles import BLOCK_OPTION, BLOCK_ROLE_CHOICES, is_valid_block_role_token, sanitize_block_role
from .studio_lora_steps import STEPS_OPTION, parse_steps

MAX_STRENGTH = 10.0
WHOLE_RUN = "0-100"
ALL_BLOCKS = "all"
WORDS = ("on", "off")
BARE_LABEL = "LoRA 없이"
STEP_NAMES = {WHOLE_RUN: "끝까지", "0-40": "앞 40%", "30-70": "중간 40%", "60-100": "뒤 40%"}
WORD_NAMES = {"on": "트리거 있음", "off": "트리거 없음"}
BLOCK_NAMES = {ALL_BLOCKS: "블록 전체", "face": "블록 얼굴·구조", "surface": "블록 표면·광택", "micro": "블록 해칭"}
SET_NAMES = {"strength": "강도", "steps": "거는 때", "word": "트리거", "block": "블록"}


class LoraAxisError(Exception):
    """Why the axis cannot run; each argument is one line for the user."""


@dataclass(frozen=True)
class Setting:
    strength: Optional[float] = None  # None, here and below: what the prompt has
    steps: Optional[str] = None
    word: Optional[str] = None
    block: Optional[str] = None


def strength_of(value) -> Optional[float]:
    if isinstance(value, bool):
        return None
    try:
        number = float(value)
    except (TypeError, ValueError, OverflowError):
        return None
    return max(-MAX_STRENGTH, min(MAX_STRENGTH, number)) if math.isfinite(number) else None


def digits(value: float) -> str:
    return f"{value:g}"


def own_strengths(text, where: str) -> list[float]:
    """Typed strengths, a row's own or the shared ones: numbers with commas or spaces between them."""
    out = []
    for word in re.split(r"[,\s]+", str(text if text is not None else "").strip()):
        if not word:
            continue
        number = strength_of(word)
        if number is None:
            raise LoraAxisError(f"{where}: 강도 {word} 은 숫자가 아닙니다. 0.6, 0.8 처럼 적어 주세요")
        out.append(number)
    return sorted(set(out))


def _step_range(value) -> Optional[str]:
    if not isinstance(value, str) or not value.strip():
        return None
    try:
        pair = parse_steps(value)
    except ValueError as exc:
        raise LoraAxisError(f"LoRA 축: 거는 때 {exc}") from exc
    return WHOLE_RUN if pair is None else f"{pair[0]:g}-{pair[1]:g}"


def _step_order(text: str) -> tuple:
    start, end = (float(part) for part in text.split("-"))
    return (text != WHOLE_RUN, start, end)


def _role(value) -> Optional[str]:
    if not isinstance(value, str) or not is_valid_block_role_token(value):
        return None
    return sanitize_block_role(value) or ALL_BLOCKS


def read_sets(settings: dict, *, blocks: bool = True) -> dict[str, list]:
    """The block's ``sets``, each list without what it cannot hold, in the order the columns take. ``blocks``: whether the
    checkpoint has block roles; the panel hides them where it has none, so a saved pick is left out there."""
    raw = settings.get("sets")
    raw = raw if isinstance(raw, dict) else {}

    def values(key: str, read) -> set:
        items = raw.get(key)
        return {read(item) for item in items} - {None} if isinstance(items, list) else set()

    roles = [ALL_BLOCKS, *(role for role in BLOCK_ROLE_CHOICES if role)]
    picked = values("block", _role) if blocks else set()
    return {
        "strength": sorted(values("strength", strength_of) | set(own_strengths(raw.get("more"), "LoRA 축"))),
        "steps": sorted(values("steps", _step_range), key=_step_order),
        "word": [word for word in WORDS if word in values("word", lambda item: item if isinstance(item, str) else None)],
        "block": [role for role in roles if role in picked],
    }


def combinations(sets: dict[str, list], strengths: list, words: list) -> list[Setting]:
    """Every setting one epoch runs with: the strengths outermost."""
    keep = [None]
    return [Setting(*picked) for picked in product(strengths or keep, sets["steps"] or keep, words or keep, sets["block"] or keep)]


def varied(sets: dict[str, list]) -> list[str]:
    """The settings that differ between columns: only those are worth a name. The strength is not among them: rows can have
    their own."""
    return [key for key in ("steps", "word", "block") if len(sets[key]) > 1]


def setting_names(setting: Setting, sets: dict[str, list]) -> list[str]:
    """The names of a column's settings, those that differ between the columns."""
    out = []
    for key in varied(sets):
        value = getattr(setting, key)
        if key == "steps":
            out.append(STEP_NAMES.get(value) or "{}~{}%".format(*str(value).split("-")))
        elif key == "word":
            out.append(WORD_NAMES[value or "on"])
        else:
            out.append(BLOCK_NAMES.get(value) or f"블록 {value}")
    return out


def with_options(args: str, steps: Optional[str], block: Optional[str]) -> str:
    """A ``<lora:...>`` tag's arguments with this step range and block role; None leaves the option as it is."""
    parts = args.split(":")
    for key, value, nothing in ((STEPS_OPTION, steps, WHOLE_RUN), (BLOCK_OPTION, block, ALL_BLOCKS)):
        if value is None:
            continue
        parts = [part for part in parts if part.split("=", 1)[0].strip() != key or "=" not in part]
        if value != nothing:
            parts.append(f"{key}={value}")
    return ":".join(parts)


# ---------------------------------------------------------------------------------------------- the table

def _head(text: str, *, run: str = "", short: str = "", parts=()) -> dict:
    return {"text": text, "run": run, "short": short, "parts": list(parts)}


def _pick_heads(columns: list, trigger_text) -> tuple[list, list[dict]]:
    """The picked epochs (row, file) in column order and their heads."""
    first = {}
    for column in columns:
        first.setdefault((column.row, column.entry), column)
    many = len({column.run for column in first.values()}) > 1
    texts = {key: f"{column.run} {column.epoch}".strip() if many else column.epoch or column.run for key, column in first.items()}
    counts = Counter(texts.values())
    heads = []
    for key, column in first.items():
        text = texts[key]
        if counts[text] > 1:
            text = f"{text} / {trigger_text(column.own_trigger)}"
        heads.append(_head(text, run=column.run if many else "", short=column.epoch))
    return list(first), heads


def _sum(columns: list, picks: int, sets: dict[str, list], own: bool) -> str:
    """How the number of pictures comes about: "에폭 4 x 강도 3", or just the count when the rows differ."""
    sizes = [("strength", len(sets["strength"])), *((key, len(sets[key])) for key in varied(sets))]
    factors = [(SET_NAMES[key], size) for key, size in sizes if size > 1]
    if own or picks * math.prod(size for _name, size in factors) != len(columns):
        return f"LoRA {len(columns)}"
    rows = len({column.row for column in columns})
    return " × ".join(f"{name} {size}" for name, size in [("LoRA·에폭" if rows > 1 else "에폭", picks), *factors])


def build_table(columns: list, sets: dict[str, list], *, own: bool, flip: bool, kept_strength: str, trigger_text) -> dict:
    """Where each column's picture goes: ``{"rows", "cols": heads, "at": [[row, column], ...], "flat", "sum"}``. The epochs go
    down and the settings across. ``flat``: one row or one column of pictures, or no epoch with two settings; the plot then
    stays the strip it always was. ``kept_strength``: the number of a strength that stays as the tag has it."""
    bare = [column for column in columns if column.bare]
    made = [column for column in columns if not column.bare]
    picks, rows = _pick_heads(made, trigger_text)

    def kind(column) -> tuple:
        setting = column.setting
        return (float(digits(setting.strength) if setting.strength is not None else kept_strength),
                sets["steps"].index(setting.steps) if setting.steps else 0, WORDS.index(setting.word or "on"),
                sets["block"].index(setting.block) if setting.block else 0)

    kinds = {kind(column): column.setting for column in made}
    order = sorted(kinds)
    strengths = {key[0] for key in order}
    cols = []
    for key in order:
        names = setting_names(kinds[key], sets)
        power = [digits(key[0])] if len(strengths) > 1 or not names else []
        cols.append(_head(" · ".join([*(f"강도 {item}" for item in power), *names]), parts=[*power, *names]))
    at = [[picks.index((column.row, column.entry)), order.index(kind(column))] for column in made]
    flat = len(picks) < 2 or len(order) < 2 or len(made) <= max(len(picks), len(order))
    if flip:
        rows, cols, at = cols, rows, [[down, across] for across, down in at]
    text = _sum(made, len(picks), sets, own)
    if bare:
        rows = [*rows, _head(BARE_LABEL)]
        at.append([len(rows) - 1, 0])
        text += f" + {BARE_LABEL} 1"
    return {"rows": rows, "cols": cols, "at": at, "flat": flat, "sum": text}
