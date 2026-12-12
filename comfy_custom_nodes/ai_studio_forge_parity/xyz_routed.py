"""X/Y/Z "[Routed] 작가" axis (pack 1.28.0): one column = which artists of the Routed LoRA card are on, and how strong.

A value is ``작가[:세기]`` items joined by ``+`` (``ena``, ``ena+oro9``, ``ena:0.5+oro9:0.3``), or ``없음`` / ``none``
for no artist (the shared adapter only). An artist is a label or a trigger of one of the card's switched-on files
(case is ignored); a parent file whose append child is on is not searched (the child holds its artists), and of two
sibling append files the first in card order has the parent's artists. The column turns those artists on - at the
written strength, else the card's, else 1 - and every other artist of the card off; a strength of 0 is off. A file
with none of the column's artists is switched off for that column, so its shared adapter does not run with another
file's artist (``없음`` keeps every file on, shared only). The card then computes the rest (its cap, the shared
strength, the magnitude) for the cell as in the panel, so the plan keeps the card on in the cells (``xyz_plan``).

Pure Python (no ComfyUI / torch).
"""
from __future__ import annotations

import math

AXIS_ID = "routed_artist"
NONE_WORDS = frozenset({"없음", "none", "-"})
_PREFIX = "[Routed] 작가"


class RoutedAxisError(ValueError):
    pass


def parse_column(text: str) -> tuple:
    """``((name, strength or None), ...)`` of one value; ``()`` for 없음. Raises ``RoutedAxisError``."""
    value = str(text or "").strip()
    if value.casefold() in NONE_WORDS:
        return ()
    if not value:
        raise RoutedAxisError(f"{_PREFIX}: 빈 값 (작가가 없으면 '없음')")
    picks = []
    for item in value.split("+"):
        name, colon, strength = item.strip().rpartition(":") if ":" in item else (item.strip(), "", "")
        name = name.strip()
        if not name:
            raise RoutedAxisError(f'{_PREFIX}: "{value}" 에 작가 이름이 비었어요')
        weight = None
        if colon:
            try:
                weight = float(strength)
            except ValueError:
                raise RoutedAxisError(f'{_PREFIX}: "{item.strip()}" 의 세기가 숫자가 아니에요') from None
            if not math.isfinite(weight) or weight < 0:
                raise RoutedAxisError(f'{_PREFIX}: "{item.strip()}" 의 세기는 0 이상이어야 해요')
        picks.append((name, weight))
    return tuple(picks)


def _card_files(state: dict) -> list:
    """The card's switched-on files with triggers, a parent left out when one of its append children is on."""
    card = state.get("routed")
    card = card if isinstance(card, dict) else {}
    files = [f for f in card.get("files") or [] if f.get("on") and f.get("meta", {}).get("triggers")]
    if not card.get("on") or not files:
        raise RoutedAxisError(f"{_PREFIX}: Routed LoRA 카드를 켜고 routed 파일을 넣어 주세요")
    return files


def _searched(files: list) -> list:
    child_parents = {p for f in files for p in f["meta"].get("parents") or []}
    return [f for f in files if f["meta"].get("run") not in child_parents]


def _find(files: list, name: str):
    """``(file, trigger)`` of the switched-on card file whose label or trigger is ``name``."""
    key = name.casefold()
    hits = []
    for f in _searched(files):
        triggers, labels = f["meta"]["triggers"], f["meta"].get("labels") or []
        for k, trigger in enumerate(triggers):
            label = labels[k] if k < len(labels) else ""
            if key in (trigger.casefold(), str(label).casefold()):
                hits.append((f, trigger))
                break
    if not hits:
        raise RoutedAxisError(f'{_PREFIX}: "{name}" 는 카드에 켠 파일의 작가가 아니에요')
    first_parents = set(hits[0][0]["meta"].get("parents") or [])
    others = [f for f, _trigger in hits[1:] if not first_parents & set(f["meta"].get("parents") or [])]
    if others:  # not siblings of one parent: two unrelated files hold the same artist
        raise RoutedAxisError(f'{_PREFIX}: "{name}" 가 켠 파일 여러 개에 있어요 (한 파일만 켜 두세요)')
    return hits[0]


def apply_column(state: dict, value: str) -> None:
    """Set the card's artists (and which files run) of ``state``, a normalized studio state, to the column ``value``."""
    files = _card_files(state)
    picks = parse_column(value)
    picked: dict = {}
    for name, weight in picks:
        f, trigger = _find(files, name)
        picked.setdefault(id(f), {})[trigger] = weight
    for f in files:
        chosen = picked.get(id(f))
        if chosen is None:
            f["artists"] = {}
            if picks:  # another file has this column's artists: this one does not run in it
                f["on"] = False
            continue
        old = f.get("artists") or {}
        strengths = {trigger: old.get(trigger, 1.0) if weight is None else weight for trigger, weight in chosen.items()}
        f["artists"] = {trigger: weight for trigger, weight in strengths.items() if weight > 0}


def check_columns(state: dict, values: list) -> None:
    """Refuse the axis before any cell is built: every column must parse and name artists of the card."""
    files = _card_files(state)
    for value in values:
        for name, _weight in parse_column(value):
            _find(files, name)


def check_other_axes(state: dict, lora_axis_files: list) -> None:
    """A LoRA axis cannot sweep a card file: the cells' prompts do not hold the card's tags, the card adds them."""
    from .studio_routed import card_runs_for, run_key

    runs = {run_key(run) for run in card_runs_for(state.get("routed"), state.get("unet", ""))}
    for name in lora_axis_files:
        if name and run_key(name) in runs:
            raise RoutedAxisError(f"{_PREFIX}: LoRA 축으로 카드의 파일({name})은 바꿀 수 없어요 (카드에서 파일을 바꿔 주세요)")
