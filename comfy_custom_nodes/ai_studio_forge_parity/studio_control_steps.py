"""A control LoRA and its control picture for the first steps of the main sampler only (pack 1.36.0).

The composition is set early; a control that goes on to the last step also holds what the prompt should draw. The studio puts
``AIStudioControlSteps`` right before the sampler: the MODEL with the control LoRA carries the MODEL and the prompts without
it. ``generation._common_sample`` then cuts the run at that step the way LoRA step ranges are cut
(``studio_adherence_nodes.phased_lora_sample``): one schedule and one noise, each stretch with its own MODEL and prompts.
Step ranges and "Base 먼저" of the LoRA cards go on through the cut. ComfyUI is not imported here.
"""
from __future__ import annotations

import logging
from typing import Any, Callable, Optional

from .compat import clone_model
from .studio_adherence_nodes import base_model_of, planned_split
from .studio_lora_phases import lora_step_phases
from .studio_lora_steps import step_cut

LOGGER = logging.getLogger("ai_studio_forge_parity")
CONTROL_END_KEY = "aistudio_control_end"
LABEL = "구도 제어 거는 구간"
REFUSED = "구도 제어의 거는 구간은 {what} 과 같이 못 씁니다: 구간을 100 % 로 두거나 그것을 끄세요."


def control_end(model: Any) -> Optional[dict]:
    record = (getattr(model, "model_options", None) or {}).get(CONTROL_END_KEY)
    return record if isinstance(record, dict) else None


def _with_record(model: Any, record: Optional[dict]) -> Any:
    out = clone_model(model, LABEL)
    options = {key: value for key, value in out.model_options.items() if key != CONTROL_END_KEY}
    out.model_options = options if record is None else {**options, CONTROL_END_KEY: record}
    return out


def with_control_end(model: Any, after: Any, positive: Any, negative: Any, percent) -> Any:
    """``model`` for the first ``percent`` % of the steps, then ``after`` with these prompts."""
    return _with_record(model, {"after": after, "positive": positive, "negative": negative, "percent": float(percent)})


def on_both(model: Any, change: Callable[[Any], Any]) -> Any:
    """``change(MODEL)`` on ``model`` and on the MODEL it goes over to."""
    record = control_end(model)
    changed = change(model)
    return changed if record is None else _with_record(changed, {**record, "after": change(record["after"])})


def _own_phases(model: Any, steps: int, latent: dict) -> list[tuple[Any, int]]:
    """``[(MODEL, end step)]`` of a run of ``model`` alone: its LoRA step ranges, its Base 먼저, or one stretch."""
    ranged = lora_step_phases(model, steps, latent)
    if ranged is not None:
        return ranged
    schedule, split = planned_split(model, steps, latent)
    if not split:
        return [(model, steps)]
    base = (base_model_of(model, schedule), min(split, steps))
    return [base] if split >= steps else [base, (model, steps)]


def cut_step(model: Any, steps, latent: Optional[dict], *, warn: bool = False) -> Optional[int]:
    """The step after which the control is off (0 = never on, ``steps`` = never off); None without a record."""
    record = control_end(model)
    if record is None:
        return None
    cut = step_cut(record["percent"], int(steps))
    if 0 < cut < int(steps) and (latent or {}).get("noise_mask") is not None:  # as LoRA step ranges: the kept area would drift
        if warn:
            LOGGER.warning("[AI Studio] %s: 마스크가 있는 latent 에는 나누지 않습니다 (끝까지 겁니다)", LABEL)
        return int(steps)
    return cut


def control_phases(model: Any, steps, latent: dict, positive: Any, negative: Any) -> Optional[list[tuple]]:
    """``[(MODEL, end step, positive, negative)]`` of a main-sampler run; None when ``model`` has no record."""
    record, total = control_end(model), int(steps)
    cut = cut_step(model, total, latent, warn=True)
    if cut is None:
        return None
    out = []
    if cut > 0:
        start = 0
        for part, end in _own_phases(_with_record(model, None), total, latent):
            if start < cut:
                out.append((part, min(end, cut), positive, negative))
            start = end
    if cut < total:
        out += [(part, end, record["positive"], record["negative"])
                for part, end in _own_phases(record["after"], total, latent) if end > cut]
    return out


class AIStudioControlSteps:
    """The control LoRA and its picture for the first steps, then the MODEL and the prompts without them."""

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "model": ("MODEL", {"tooltip": "The MODEL with the control LoRA."}),
            "after_model": ("MODEL", {"tooltip": "The MODEL without it."}),
            "after_positive": ("CONDITIONING",),
            "after_negative": ("CONDITIONING",),
            "end_percent": ("INT", {"default": 50, "min": 0, "max": 100, "step": 5,
                                    "tooltip": "The control is on for this % of the steps, from the first one."}),
        }}

    RETURN_TYPES = ("MODEL",)
    FUNCTION = "cut"
    CATEGORY = "AI Studio/모델"
    DESCRIPTION = "Right before the main sampler (ForgeNeoKSamplerCNS): a control LoRA and its prompts for the first steps only."

    def cut(self, model, after_model, after_positive, after_negative, end_percent):
        return (with_control_end(model, after_model, after_positive, after_negative, end_percent),)


__all__ = ["AIStudioControlSteps", "CONTROL_END_KEY", "LABEL", "REFUSED", "control_end", "control_phases", "cut_step", "on_both", "with_control_end"]
