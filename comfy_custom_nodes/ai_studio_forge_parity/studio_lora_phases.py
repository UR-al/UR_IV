"""LoRA step ranges, the MODEL side (pack 1.30.0): which patch entries each LoRA added, the patch lists of each step
segment, and the phases of a main-sampler run.  The rules are in ``studio_lora_steps``.

1. ``AIStudioLoraStack`` loads every LoRA as before and leaves a *raw* plan on the MODEL (``with_step_plan``): per
   LoRA the strength it was loaded with and the positions of its entries in each key's patch list (``load_span``;
   positions count the list with the DoRA node's order-free groups taken apart), per segment each LoRA's strength
   (None = off).
2. ``AIStudioLoraControl`` (after the DoRA node) *resolves* it (``resolve_lora_steps``): for every segment the patch
   lists with the LoRAs that are off taken out and the others' strengths set (``dora_infer_mode.regroup_edited``, so
   an order-free group keeps the members that stay).  The MODEL it returns has the LAST segment's lists: Hires, SAM3
   and the post passes sample with the LoRAs that reach the end of the run.  "Base 먼저" rides in the same record.
3. The main sampler (``generation._common_sample``) asks ``lora_step_phases`` for ``[(MODEL, end step)]`` and runs
   them as one sampling run cut at those steps (``studio_adherence_nodes.phased_lora_sample``).

Entries other nodes append later (the LoRA 블록 extension, a reference LoRA) stay in every segment.  A list that got
shorter after the stack is refused: the positions would point at other entries.  A node that puts its entry in FRONT
of a list (the routed-lokr node) moves the recorded positions along (``shift_step_plan``); a second LoRA stack adds
its ranges to the first one's (``with_step_plan``).
ComfyUI is not imported here (``clone_model`` is the MODEL's own ``clone``).
"""
from __future__ import annotations

import logging
import uuid
from typing import Any, Mapping, Optional, Sequence

from .compat import clone_model
from .dora_infer_mode import flat_patches, is_group_patch, regroup_edited, regroup_without
from .studio_adherence import LORA_SCHEDULE_KEY, base_steps
from .studio_lora_steps import LORA_STEPS_KEY, segment_label, step_cut

LOGGER = logging.getLogger("ai_studio_forge_parity")
LOG_PREFIX = "[AI Studio]"
FEATURE = "LoRA 스텝 구간"
CHANGED = (FEATURE + ": 이 MODEL 의 LoRA 패치가 LoRA 노드 뒤에서 바뀌어 구간을 나눌 수 없습니다 ({key}). "
           "LoRA Mix 카드의 스텝 구간을 끄거나, LoRA 스택과 샘플러 사이에서 패치를 바꾸는 노드를 빼 주세요.")


# ------------------------------------------------------------------------------------------------ the stack's plan

def flat_lengths(model: Any) -> dict[str, int]:
    """Per key, how many patch entries ``model`` has (order-free groups counted by their members)."""
    return {key: len(items) for key, items in flat_patches(getattr(model, "patches", None) or {}).items()
            if isinstance(items, list)}


def load_span(before: Mapping[str, int], after: Mapping[str, int]) -> dict[str, tuple[int, int]]:
    """The entries one LoRA load appended: ``{key: (start, end)}`` from the lengths before and after it."""
    return {key: (before.get(key, 0), end) for key, end in after.items() if end > before.get(key, 0)}


def with_step_plan(model: Any, loras: Sequence[Mapping], segments: Sequence[tuple]) -> Any:
    """A clone of ``model`` carrying the raw plan.  ``loras``: ``{"name", "loaded", "spans"}`` per LoRA that takes
    part; ``segments``: ``(start %, end %, strengths)`` with one strength (None = off) per LoRA."""
    loras = [{"name": str(lora["name"]), "loaded": float(lora["loaded"]), "spans": dict(lora["spans"])}
             for lora in loras]
    segments = [(float(start), float(end), tuple(strengths)) for start, end, strengths in segments]
    prior = lora_steps(model)
    if prior is not None and prior.get("raw"):       # a LoRA stack before this one: its LoRAs keep their ranges
        edges = sorted({edge for part in (prior["segments"], segments) for item in part for edge in item[:2]})

        def strengths_at(plan, start, end):
            return next(strengths for a, b, strengths in plan if a <= start and end <= b)

        segments = [(start, end, (*strengths_at(prior["segments"], start, end), *strengths_at(segments, start, end)))
                    for start, end in zip(edges, edges[1:])]
        loras = [*prior["loras"], *loras]
    lengths: dict[str, int] = {}
    for lora in loras:
        for key, (_start, end) in lora["spans"].items():
            lengths[key] = max(lengths.get(key, 0), int(end))
    out = clone_model(model, FEATURE)
    options = dict(out.model_options)
    options[LORA_STEPS_KEY] = {"raw": True, "loras": loras, "segments": segments, "lengths": lengths}
    out.model_options = options
    return out


def shift_step_plan(model: Any, keys, count: int = 1) -> None:
    """``count`` entries were put in FRONT of these keys' patch lists on ``model`` (a clone the caller owns): the
    recorded positions there move along, the raw step plan's (a resolved one refuses the change itself) and those of
    a split on the MODEL (``LORA_SCHEDULE_KEY``: the stack's late block role, Base 먼저)."""
    keys = set(keys)
    options = dict(getattr(model, "model_options", None) or {})
    changed = False
    record = lora_steps(model)
    moved = {key for key in keys if key in record["lengths"]} if record is not None and record.get("raw") else set()
    if moved:
        loras = [{**lora, "spans": {key: ((start + count, end + count) if key in moved else (start, end))
                                    for key, (start, end) in lora["spans"].items()}} for lora in record["loras"]]
        lengths = {key: size + count if key in moved else size for key, size in record["lengths"].items()}
        options[LORA_STEPS_KEY] = {**record, "loras": loras, "lengths": lengths}
        changed = True
    schedule = options.get(LORA_SCHEDULE_KEY)
    if isinstance(schedule, dict) and keys.intersection(schedule.get("spans") or ()):
        options[LORA_SCHEDULE_KEY] = {**schedule, "spans": {
            key: ((start + count, end + count) if key in keys else (start, end))
            for key, (start, end) in schedule["spans"].items()}}
        changed = True
    if changed:
        model.model_options = options


def lora_steps(model: Any) -> Optional[dict]:
    """The step-range record on ``model`` (raw or resolved), or None."""
    record = (getattr(model, "model_options", None) or {}).get(LORA_STEPS_KEY)
    return record if isinstance(record, dict) and record.get("segments") else None


# ------------------------------------------------------------------------------------------------ resolving

def _same_value(a, b) -> bool:
    if a is b:
        return True
    numbers = (int, float)
    return (isinstance(a, numbers) and isinstance(b, numbers) and not isinstance(a, bool) and not isinstance(b, bool)
            and a == b)


def _same_patch(a, b) -> bool:
    """The same patch entry: the same object, or tuples with the same strengths around the same adapter object (an
    entry rescaled twice by the same factor, an order-free group rebuilt from the same members)."""
    if a is b:
        return True
    if not (isinstance(a, tuple) and isinstance(b, tuple)) or len(a) != len(b):
        return False
    if is_group_patch(a) and is_group_patch(b):
        mine, theirs = tuple(a[1].weights), tuple(b[1].weights)
        return (type(a[1]) is type(b[1]) and _same_value(a[0], b[0]) and _same(mine, theirs)
                and all(_same_value(x, y) for x, y in zip(a[2:], b[2:])))
    return all(_same_value(x, y) for x, y in zip(a, b))


def _same(a: Sequence, b: Sequence) -> bool:
    return len(a) == len(b) and all(_same_patch(x, y) for x, y in zip(a, b))


def _same_lists(a: Mapping[str, list], b: Mapping[str, list]) -> bool:
    return a.keys() == b.keys() and all(_same(a[key], b[key]) for key in a)


def _set_patches(model: Any, lists: Mapping[str, list]) -> None:
    for key, items in lists.items():
        if items:
            model.patches[key] = list(items)
        else:
            model.patches.pop(key, None)
    if lists:
        model.patches_uuid = uuid.uuid4()            # ComfyUI re-merges only when this changes


def resolve_lora_steps(model: Any, *, base_spans: Optional[Mapping[str, tuple[int, int]]] = None,
                       base_percent: int = 0) -> Any:
    """A clone of ``model`` with the last segment's patch lists and the resolved record (``model`` itself when it has
    no raw plan).  ``base_spans`` / ``base_percent``: the LoRA control's "Base 먼저" (the LoRA entries of the MODEL as
    it is now, and the percent of the main steps that run without them)."""
    record = lora_steps(model)
    if record is None or not record.get("raw"):
        return model
    out = clone_model(model, FEATURE)
    loras = record["loras"]
    flat = flat_lengths(out)
    live = []
    for key, want in record["lengths"].items():
        have = flat.get(key, 0)
        first = min(lora["spans"][key][0] for lora in loras if key in lora["spans"])
        if have >= want:
            live.append(key)                         # as the stack left it (later entries only come after)
        elif have > first:
            raise RuntimeError(CHANGED.format(key=key))
        # else: the LoRA entries of this key are gone (교차 어텐션 제외): it keeps the base weights throughout
    per_segment = []
    for _start, _end, strengths in record["segments"]:
        lists = {}
        for key in live:
            drop: set = set()
            scale: dict = {}
            for lora, strength in zip(loras, strengths):
                span = lora["spans"].get(key)
                if span is None:
                    continue
                if strength is None:
                    drop.update(range(*span))
                elif lora["loaded"] and strength != lora["loaded"]:
                    factor = float(strength) / lora["loaded"]
                    scale.update((position, factor) for position in range(*span))
            if drop or scale:
                lists[key] = regroup_edited(out.patches[key], drop, scale)
        per_segment.append(lists)
    base_lists = None
    if base_spans and int(base_percent) > 0:
        base_lists = {key: regroup_without(list(out.patches.get(key) or ()), range(*span))
                      for key, span in base_spans.items()}
    touched = set().union(*per_segment, base_lists or ())
    current = {key: list(out.patches.get(key) or ()) for key in touched}
    final = {key: per_segment[-1].get(key, current[key]) for key in touched}

    def against_final(lists: Mapping[str, list]) -> dict:
        return {key: lists.get(key, current[key]) for key in touched
                if not _same(lists.get(key, current[key]), final[key])}

    _set_patches(out, {key: items for key, items in final.items() if not _same(items, current[key])})
    options = dict(out.model_options)
    options.pop(LORA_SCHEDULE_KEY, None)
    options[LORA_STEPS_KEY] = {
        "segments": [(start, end) for start, end, _strengths in record["segments"]],
        "lists": [against_final(lists) for lists in per_segment],
        "final": final,
        "base": against_final(base_lists) if base_lists is not None else None,
        "base_percent": int(base_percent) if base_lists is not None else 0,
    }
    out.model_options = options
    return out


def _phase_model(model: Any, record: Mapping, lists: Mapping[str, list]) -> Any:
    """A clone of the resolved ``model`` with ``lists`` in place of the last segment's; entries appended to a key
    since the record was made stay behind them."""
    out = clone_model(model, FEATURE)
    changed = {}
    for key, items in lists.items():
        now = list(out.patches.get(key) or ())
        final = record["final"].get(key) or []
        if len(now) < len(final) or not _same(now[:len(final)], final):
            raise RuntimeError(CHANGED.format(key=key))
        changed[key] = list(items) + now[len(final):]
    _set_patches(out, changed)
    options = dict(out.model_options)
    options.pop(LORA_STEPS_KEY, None)
    options.pop(LORA_SCHEDULE_KEY, None)
    out.model_options = options
    return out


def segment_model(model: Any, record: Mapping, index: int) -> Any:
    """The MODEL of segment ``index``: ``model`` itself when the segment has the last one's lists (it already has
    them: no second merge of the weights)."""
    lists = record["lists"][index]
    return _phase_model(model, record, lists) if lists else model


def base_model(model: Any, record: Mapping) -> Any:
    """The MODEL without the LoRAs ("Base 먼저" of a run with step ranges)."""
    return _phase_model(model, record, record.get("base") or {})


# ------------------------------------------------------------------------------------------------ the run

def lora_step_phases(model: Any, steps, latent: Optional[Mapping], *, warn: bool = True
                     ) -> Optional[list[tuple[Any, int]]]:
    """``[(MODEL, end step)]`` of a main-sampler run with LoRA step ranges, in order (the last one ends at
    ``steps``); neighbours with the same patch lists are one phase.  None when ``model`` has no step ranges.  A masked
    latent is not cut (the kept area would be blended from the previous phase's latent, not from the image): the
    whole run samples with the last segment's LoRAs, None when ``model`` already has those lists."""
    record = lora_steps(model)
    if record is None:
        return None
    total = max(0, int(steps))
    if (latent or {}).get("noise_mask") is not None:
        if warn:
            LOGGER.warning("%s %s: 마스크가 있는 latent 에는 나누지 않습니다 (끝 구간의 LoRA 로 전체를 샘플링)",
                           LOG_PREFIX, FEATURE)
        return [(resolve_lora_steps(model), total)] if record.get("raw") else None
    if record.get("raw"):                            # no LoRA control node after the stack
        model = resolve_lora_steps(model)
        record = lora_steps(model)
    out: list[tuple[Any, int]] = []
    done = 0
    split = base_steps(record.get("base_percent", 0), total) if record.get("base_percent") else 0
    if split:
        out.append((base_model(model, record), split))
        done = split
    before = None                                    # the segment the last phase came from
    for index, (_start, end) in enumerate(record["segments"]):
        cut = total if index == len(record["segments"]) - 1 else step_cut(end, total)
        if cut <= done:
            continue
        if before is not None and _same_lists(record["lists"][before], record["lists"][index]):
            out[-1] = (out[-1][0], cut)              # the same LoRAs go on: nothing to cut here
        else:
            out.append((segment_model(model, record, index), cut))
            before = index
        done = cut
    return out


def phase_lines(phases: Sequence[tuple[Any, int]]) -> str:
    """``1-13, 14-19, 20-32`` for the log."""
    spans, first = [], 1
    for _model, end in phases:
        spans.append(f"{first}-{end}")
        first = end + 1
    return ", ".join(spans)


__all__ = [
    "CHANGED", "FEATURE", "base_model", "flat_lengths", "load_span", "lora_step_phases", "lora_steps", "phase_lines",
    "resolve_lora_steps", "segment_label", "segment_model", "shift_step_plan", "with_step_plan",
]
