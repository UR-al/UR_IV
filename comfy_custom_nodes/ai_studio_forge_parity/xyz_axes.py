"""X/Y/Z axis list for the Anima studio (pure data; labels and order follow Forge Neo's plot).

``field`` is a dotted path into the studio state (``studio_state.DEFAULT_STATE``); several paths are
comma separated (``Size`` sets width and height), ``Nothing`` has none.  ``choices`` names the studio
route that lists the allowed values.  ``fmt`` says how a cell label is built: ``label_value`` is
"Label: value", ``value`` the value alone, ``basename`` the file name of a path, ``joined`` the tokens
joined with ", " and ``empty`` no label.  ``cost`` orders the loops: the dearest axis goes outermost so
heavy model reloads happen least often.

``EXT_AXES`` are not Forge's: one axis per setting of the extension table (``web/ai_studio/ext_schema.json``), which
``studio_ext.js extAxes`` lists the same way.  ``values`` are a choice axis' fixed values.  ``switches`` are the state
keys a value turns on as well, so a column never shows a setting whose switch is off. ``SWITCH_AXES`` are the panel's
on/off switches (``xyz_switches``).
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Literal, Optional

from .studio_adherence import CROSS_ATTN_MODES
from .studio_lora_tags import MIX_NORMS
from .studio_moss_pose import CONTROL_KINDS
from .studio_moss_slg import SKIP_AXIS_VALUES, SLG_MODE_LABELS
from .studio_state import EXT_SCHEMA
from .xyz_switches import SWITCH_GROUP, SWITCHES

Fmt = Literal["label_value", "value", "basename", "joined", "empty"]


@dataclass(frozen=True)
class AxisSpec:
    id: str
    label: str
    kind: str
    field: str
    cost: float
    fmt: Fmt
    choices: Optional[str] = None
    values: tuple = ()
    switches: tuple = ()  # ((dotted state path, value), ...)
    group: str = ""


def _axis(id, label, kind, field, cost=0.0, fmt="label_value", choices=None, values=(), switches=()) -> AxisSpec:
    return AxisSpec(id, label, kind, field, cost, fmt, choices, tuple(values), tuple(switches))


_MIX_ON = (("lora_mix.on", True),)
_MIX_STEPS_ON = _MIX_ON + (("lora_mix.steps_on", True),)
_SKIP_ON = (("moss_layer_skip", True),)
_SLG_ON = _SKIP_ON + (("moss_slg.mode", "standard"),)
_CONTROL_ON = (("moss_pose.on", True),)
_SKIP_COST = 0.2  # a model patch to redo, no file to load


AXES: tuple[AxisSpec, ...] = (
    _axis("nothing", "Nothing", "nothing", "", fmt="empty"),
    _axis("seed", "Seed", "int", "seed"),
    _axis("steps", "Steps", "int", "steps"),
    _axis("hires_steps", "Hires steps", "int", "hires.steps"),
    _axis("size", "Size", "size", "width,height"),
    _axis("cfg", "CFG Scale", "float", "cfg"),
    _axis("shift", "Shift", "float", "shift"),
    _axis("prompt_sr", "Prompt S/R", "str", "prompt", 0.1, "value"),
    _axis("prompt_order", "Prompt order", "permutations", "prompt", 0.1, "joined"),
    _axis("lora", "LoRA", "lora", "prompt", 0.5, "value"),
    _axis("sampler", "Sampler", "choice", "sampler", fmt="value", choices="samplers"),
    _axis("hires_sampler", "Hires sampler", "choice", "hires.sampler", choices="samplers"),
    _axis("scheduler", "Schedule type", "choice", "scheduler", choices="schedulers"),
    _axis("checkpoint", "Checkpoint name", "choice", "unet", 2.0, "basename", "unets"),
    _axis("vae", "VAE", "choice", "vae", 0.7, choices="vaes"),
    _axis("denoising", "Denoising", "float", "i2i.denoise"),
    _axis("hires_upscaler", "Hires upscaler", "choice", "hires.upscaler", choices="upscalers"),
    _axis("text_encoder", "[Modules] Text Encoder", "choice", "te", 0.9, choices="tes"),
    _axis("dora_mode", "[DoRA] Inference mode", "choice", "dora_mode", 0.8, choices="dora_modes"),
    _axis("attention", "[Attention] Backend", "choice", "attention", 0.3, choices="attentions"),
    _axis("sam3_enable", "[SAM3] Enable", "bool", "sam3.on"),
    _axis("sam3_checkpoint", "[SAM3] Checkpoint", "choice", "sam3.checkpoint", 0.9, "basename", "sam3"),
    _axis("sam3_prompt", "[SAM3] Detect Prompt", "str", "sam3.prompt"),
    _axis("sam3_denoise", "[SAM3] Denoising Strength", "float", "sam3.denoise"),
    _axis("sam3_steps", "[SAM3] Steps", "int", "sam3.steps"),
    _axis("sam3_cfg", "[SAM3] CFG Scale", "float", "sam3.cfg"),
    # Not Forge's (pack 1.17.0): the LoRA card's adherence settings. A column changes the MODEL's patches (a re-merge).
    _axis("lora_base", "[LoRA] Base 먼저 %", "int", "lora_base", 0.5),
    _axis("lora_cross_attn", "[LoRA] 교차 어텐션 제외", "choice", "lora_cross_attn", 0.5, values=CROSS_ATTN_MODES),
    # not Forge's (pack 1.28.0): the Routed LoRA card's artists per column (xyz_routed)
    _axis("routed_artist", "[Routed] 작가", "str", "routed", 0.5, "value"),
    _axis("routed_limit", "[Routed] 상한", "float", "routed.limit", 0.5),
    # LoRA Mix card settings & order-free DoRA multi-LoRA merge
    _axis("lora_mix_on", "[LoRA Mix] 켜기", "bool", "lora_mix.on", 0.5),
    _axis("lora_mix_shares", "[LoRA Mix] 비중", "str", "lora_mix.shares", 0.5, "value", switches=_MIX_ON),
    _axis("lora_mix_blocks", "[LoRA Mix] 블록 역할·구간 탐색", "str", "lora_mix.blocks", 0.5, "value", switches=_MIX_ON),
    _axis("lora_mix_norm", "[LoRA Mix] 정규화 방식", "choice", "lora_mix.norm", 0.5, values=MIX_NORMS, switches=_MIX_ON),
    _axis("lora_mix_limit", "[LoRA Mix] 상한", "float", "lora_mix.limit", 0.5, switches=_MIX_ON),
    _axis("lora_mix_equalize", "[LoRA Mix] ||ΔW|| 크기 맞춤", "bool", "lora_mix.equalize", 0.5, switches=_MIX_ON),
    _axis("lora_mix_emphasis", "[LoRA Mix] 프롬프트 강조 → 비중", "bool", "lora_mix.emphasis", 0.5, switches=_MIX_ON),
    _axis("lora_mix_fit", "[LoRA Mix] 항상 상한 맞춤 (fit)", "bool", "lora_mix.fit", 0.5, switches=_MIX_ON),
    _axis("lora_mix_dora", "[DoRA] 순서 무관 합산", "bool", "lora_mix.order_free_dora", 0.5, switches=_MIX_ON),
    # pack 1.30.0: per-LoRA step ranges of the main sampler per column (xyz_lora_mix)
    _axis("lora_mix_steps", "[LoRA Mix] 스텝 구간", "str", "lora_mix.steps", 0.5, "value", switches=_MIX_STEPS_ON),
    # pack 1.31.0: MOSS's skip-layer guidance (studio_moss_slg); a scale is standard SLG's, so its column runs that way
    _axis("moss_skip", "[MOSS] 레이어 스킵", "choice", "moss_slg.layers", _SKIP_COST, values=SKIP_AXIS_VALUES),
    _axis("moss_skip_mode", "[MOSS] 스킵 방식", "choice", "moss_slg.mode", _SKIP_COST, values=SLG_MODE_LABELS.values(), switches=_SKIP_ON),
    _axis("moss_slg_scale", "[MOSS] SLG 세기", "float", "moss_slg.scale", _SKIP_COST, switches=_SLG_ON),
    # pack 1.33.0: MOSS Spectrum, off against on and how far it goes (studio_moss_spectrum)
    _axis("moss_spectrum", "[MOSS] Spectrum 켜기", "bool", "moss_spectrum.on", _SKIP_COST),
    _axis("moss_spectrum_flex", "[MOSS] Spectrum 강도", "float", "moss_spectrum.flex", _SKIP_COST, switches=(("moss_spectrum.on", True),)),
    # pack 1.35.0: how strictly MOSS follows the control picture (studio_moss_pose); 1.36.0: which kind, and for how many steps
    _axis("moss_pose_strength", "[MOSS] 구도 세기", "float", "moss_pose.strength", 0.5, switches=_CONTROL_ON),
    _axis("moss_pose_kind", "[MOSS] 구도 종류", "choice", "moss_pose.kind", 0.5, values=CONTROL_KINDS.values(), switches=_CONTROL_ON),
    _axis("moss_pose_end", "[MOSS] 구도 거는 구간 %", "int", "moss_pose.end", 0.1, switches=_CONTROL_ON),
)

SWITCH_AXES = tuple(AxisSpec(switch.id, switch.label, "bool", switch.field, switch.cost, "label_value", group=SWITCH_GROUP)
                    for switch in SWITCHES)

EXT_COST = 0.2  # as _SKIP_COST
_S2_MODE = "Stochastic (S²)"
_LEFT_OUT_TEXT = re.compile(r"prompt|path|clip_model")  # text boxes that hold prompts or file paths
# The guidance suite's table has one switch per section, some features share a section.
_SECTION_SWITCHES = {
    "PAG·SEG": {"guid_enabled": True}, "스케줄": {"guid_enabled": True}, "SLG·S²": {"guid_slg_on": True},
    "APG": {"guid_apg_enabled": True}, "ADG": {"guid_adg_enabled": True}, "SMC": {"guid_smc_master_enabled": True},
    "CWM": {"guid_cwm_enabled": True}, "DCW·RDC": {"guid_dcw_enabled": True}, "DAVE": {"guid_dave_enabled": True},
    "CNS": {"guid_cns_enabled": True}, "Mod": {"guid_mod_enabled": True}, "TSR": {"guid_tsr_enabled": True},
    "MG": {"guid_mg_enabled": True}, "HiGS": {"guid_higs_enabled": True}, "HiFlow": {"guid_hiflow_enabled": True},
}
_FIELD_SWITCHES = (  # (key prefix, what those settings need beyond the section's)
    ("guid_s2_", {"guid_slg_mode": _S2_MODE}),
    ("guid_rdc_", {"guid_rdc_enabled": True, "guid_dcw_enabled": True}),
)
_SWITCH_ENDS = ("_enabled", "_on")


def _field_switches(key: str, field: dict) -> tuple:
    own = field["key"]
    wanted = {"on": True}
    if not own.endswith(_SWITCH_ENDS):  # an axis of a switch compares it: its section's other switch must not stay on
        wanted.update(_SECTION_SWITCHES.get(field.get("section"), {}))
    for prefix, more in _FIELD_SWITCHES:
        if own.startswith(prefix):
            wanted.update(more)
    wanted.pop(own, None)
    return tuple((f"ext.{key}.{name}", value) for name, value in wanted.items())


def _ext_field_axis(item: dict, field: dict) -> Optional[AxisSpec]:
    kind = field["kind"]
    if kind == "choice" and not field["choices"]:  # a file list of the user's ComfyUI
        return None
    if kind == "text" and _LEFT_OUT_TEXT.search(field["key"]):
        return None
    section = f" {field['section']}" if field.get("section") else ""
    return AxisSpec(f"ext.{item['key']}.{field['key']}", f"[{item['label']}{section}] {field['label']}",
                    "lines" if kind == "text" else kind, f"ext.{item['key']}.{field['key']}", EXT_COST, "label_value",
                    values=tuple(field.get("choices") or ()), switches=_field_switches(item["key"], field), group=item["label"])


def _ext_axes() -> tuple[AxisSpec, ...]:
    axes = []
    for item in EXT_SCHEMA["extensions"]:
        axes.append(AxisSpec(f"ext.{item['key']}.on", f"[{item['label']}] 켜기", "bool", f"ext.{item['key']}.on", EXT_COST,
                             "label_value", group=item["label"]))
        axes += filter(None, (_ext_field_axis(item, field) for field in item["fields"]))
    return tuple(axes)


EXT_AXES = _ext_axes()
_BY_ID = {axis.id: axis for axis in (*AXES, *SWITCH_AXES, *EXT_AXES)}


def ext_key(axis: AxisSpec) -> Optional[str]:
    """The extension an axis belongs to, None for the other axes."""
    return axis.id.split(".")[1] if axis.id.startswith("ext.") else None


def axis_by_id(axis_id: str) -> AxisSpec:
    """The axis with this id; ``KeyError`` for an unknown id."""
    return _BY_ID[axis_id]
