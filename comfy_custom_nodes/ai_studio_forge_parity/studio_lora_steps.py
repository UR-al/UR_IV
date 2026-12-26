"""LoRA step ranges, pack 1.30.0: ``<lora:name:w:st=0-40>`` keeps a LoRA to a part of the main sampler's steps.

``st=a-b`` is a range in percent of the steps (``0-100`` = the whole run = no option).  The ranges cut the run into
segments; in each segment the LoRAs whose range covers it are on, and a ``mix=<group>`` group is capped again over the
members that are on there (``studio_lora_tags.cap_mix_groups``: same norm, limit and fit as the whole run), so a LoRA
that stays keeps its strength when another one leaves unless the cap moves it.

Pure Python (no ComfyUI / torch): ``AIStudioLoraStack`` plans with this, ``studio_lora_phases`` builds the MODELs.
Twin of the card's preview, ``web/ai_studio/lora_mix_plan.js`` ``loraMixSegments`` (golden ``lora_mix_segments``).
"""
from __future__ import annotations

import math
import re
from dataclasses import dataclass
from typing import Iterable, Optional, Sequence

from .studio_lora_tags import LoraTag, cap_mix_groups

STEPS_OPTION = "st"
LORA_STEPS_KEY = "ai_studio_lora_steps"      # model_options key: the stack's plan, then the resolved segments
Range = tuple[float, float]
_RANGE_RE = re.compile(r"^\s*(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)\s*$")


def parse_steps(text) -> Optional[Range]:
    """``"0-40"`` -> ``(0.0, 40.0)``; None for no text and for the whole run (``0-100``).  A range that is not
    ``start-end`` with ``0 <= start < end <= 100`` is a ValueError naming the text."""
    if text is None or not str(text).strip():
        return None
    raw = str(text).strip()
    match = _RANGE_RE.match(raw)
    if match is None:
        raise ValueError(f'st={raw}: 스텝 구간은 "시작-끝" (0~100 %, 예: st=0-40) 으로 적어 주세요')
    start, end = float(match.group(1)), float(match.group(2))
    if not (math.isfinite(start) and math.isfinite(end)) or start < 0.0 or end > 100.0 or end <= start:
        raise ValueError(f"st={raw}: 스텝 구간은 0 <= 시작 < 끝 <= 100 이어야 해요")
    return None if (start, end) == (0.0, 100.0) else (start, end)


def tag_steps(tag: LoraTag) -> Optional[Range]:
    """The tag's ``st=`` range, None when it runs the whole way."""
    return parse_steps(tag.option(STEPS_OPTION))


def step_cut(percent: float, steps: int) -> int:
    """The step a percent boundary falls on: ``floor(steps * percent / 100 + 0.5)`` inside ``0..steps`` (the panel
    rounds the same way).  A LoRA with the range ``a-b`` is on for the steps ``step_cut(a) + 1 .. step_cut(b)``."""
    total = max(0, int(steps))
    return max(0, min(total, int(math.floor(total * float(percent) / 100.0 + 0.5))))


def percent_segments(ranges: Iterable[Optional[Range]]) -> list[Range]:
    """The run cut at every range edge, in order: ``[(0, 40), (40, 60), (60, 100)]``."""
    edges = {0.0, 100.0}
    for item in ranges:
        if item is not None:
            edges.update((float(item[0]), float(item[1])))
    cuts = sorted(edge for edge in edges if 0.0 <= edge <= 100.0)
    return list(zip(cuts, cuts[1:]))


@dataclass(frozen=True)
class StepSegment:
    start: float                                  # percent
    end: float
    strengths: tuple[Optional[float], ...]        # per tag: the UNet strength in this segment, None = off
    groups: tuple[tuple[str, int, float, float], ...] = ()   # cap notes (group, members, size, factor)


def plan_step_segments(tags: Sequence[LoraTag], ranges: Sequence[Optional[Range]], *, norm: str = "l2",
                       limit: float = 1.0, fit: bool = False) -> list[StepSegment]:
    """One segment per stretch between range edges, [] when no tag has a range.  ``tags`` carry the strengths before
    the cap (after size matching and emphasis); ``ranges[i]`` is tag i's range, None = the whole run."""
    tags = list(tags)
    ranges = list(ranges)
    if len(ranges) != len(tags):
        raise ValueError(f"step ranges: {len(ranges)} ranges for {len(tags)} LoRA tags")
    if all(item is None for item in ranges):
        return []
    out = []
    for start, end in percent_segments(ranges):
        on = [i for i, item in enumerate(ranges) if item is None or (item[0] <= start and end <= item[1])]
        capped, notes = cap_mix_groups([tags[i] for i in on], norm, limit, fit=fit)
        strengths: list[Optional[float]] = [None] * len(tags)
        for i, tag in zip(on, capped):
            strengths[i] = tag.strength_model
        out.append(StepSegment(start, end, tuple(strengths), tuple(notes)))
    return out


def step_spans(segments: Sequence[StepSegment], steps: int) -> list[tuple[int, int, int]]:
    """``(segment index, first step, end step)`` (0-based, end exclusive) for the segments that get a step of a
    ``steps``-step run."""
    out = []
    for index, segment in enumerate(segments):
        first, end = step_cut(segment.start, steps), step_cut(segment.end, steps)
        if end > first:
            out.append((index, first, end))
    return out


def segment_label(start: float, end: float) -> str:
    return f"{start:g}-{end:g}%"


__all__ = [
    "LORA_STEPS_KEY", "STEPS_OPTION", "StepSegment", "parse_steps", "percent_segments", "plan_step_segments",
    "segment_label", "step_cut", "step_spans", "tag_steps",
]
