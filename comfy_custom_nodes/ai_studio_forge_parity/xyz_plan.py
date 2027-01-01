"""X/Y/Z planner for the Anima studio: one full studio state per grid cell, the generation order, labels and seeds.

Pure Python (no ComfyUI / torch).  Follows the behaviour of Forge Neo's X/Y/Z plot as described in the recon memo;
the pack carries no Forge code.

- Every cell starts from the normalized state with its prompt boxes and list LoRAs already rendered into the prompt,
  the LoRAs as ``<lora:name:strength>`` tags (``effective_prompt``; the cell's boxes and ``loras`` list are empty),
  so Prompt S/R can rewrite them.  A box that is switched off is not in that prompt, and a negative that is switched
  off is an empty negative in the cell: the axes read and write what the run uses.  Axes apply X, then Y, then Z.
- Prompt S/R: the first value is the search text and every value (the first included) is one column; plain,
  case-sensitive replace-all in the prompt and the negative prompt.  A search text found in neither aborts the plan.
  A value is whatever the value box gives as one field (``xyz_values.split_values``): quoted, it may hold commas,
  quotes and line breaks, so several tags are swapped at once (the panel's text blocks write it that way).  An empty
  search text aborts the plan too (Forge would put the replacement between every two characters).
- Prompt order: the given tokens are cut out of the positive prompt and put back into the same slots in each
  permutation's order.
- On/off switches (``xyz_switches``): most write the cell's state. The ones that decide the prompt's words are applied
  before the prompt is written into the cells, once per side; Prompt S/R then leaves a column without its text alone.
- LoRA: the axis has a block of settings instead of a value box; ``xyz_lora`` turns it into columns.
- Extension axes also turn on what their setting needs (``AxisSpec.switches``), before any axis writes its value, so a
  switch axis keeps its columns; a family that cannot run the extension aborts the plan.
- Wildcards: each cell's prompts are drawn from the cell's seed, after the axes, so Prompt S/R sees what was written and
  cells of one seed compare the same picks.
- Seeds: unless ``keep_minus1``, a state seed of -1 becomes one random seed shared by every cell, and each -1 of a
  Seed axis becomes its own random seed (listed in ``fixed`` and ``Fixed X Values``).  ``vary_x/y/z`` add the cell
  position on top (``ix``; ``iy * nx``; ``iz * nx * ny``, a factor only for the varied axes).
- Order: the dearest axis (strictly) loops outermost so model reloads happen least often; ties keep Z, Y, X.
- Cells are listed with X fastest (index ``ix + iy*nx + iz*nx*ny``); ``order`` lists those indices in generation
  order.  Each cell state is normalized again, so axis values are clamped like the control panel's.

A grid whose pictures come to more than ``MAX_GRID_MP`` is drawn smaller (``studio_routes.handle_grid``; ``grid_percent`` says
about how much), each picture itself keeps its size.

Validation problems (unparsable values, unknown checkpoint or DoRA mode, 3.8B mixed with 2.9B/base, more than
``MAX_PLAN_CELLS`` pictures, Prompt S/R or Prompt order text not found, an empty Prompt S/R search text, and - when ``loras`` is given - a ``<lora:...>`` tag of
any cell that matches no LoRA file) come back in ``errors`` with no cells; ``plan_xyz`` never raises for them.
The LoRA check exists because the LoRA node only logs a missing file and renders the cell without it: in an
epoch x strength grid a mistyped epoch would read as a bad epoch (Forge tells the user instead).
"""
from __future__ import annotations

import copy
import itertools
import math
import random
import re
from dataclasses import dataclass, field

from .dora_infer_mode import MODE_LABELS, mode_key
from .studio_lora_tags import collapse_duplicates, parse_lora_tags, resolve_lora_name
from .studio_camera import without_camera
from .studio_routed import without_routed
from .studio_choices import unet_family
from .studio_moss_layout import usable_boxes
from .studio_moss_pose import write_kind_column
from .studio_moss_slg import slg_mode, write_skip_column
from .studio_state import (ATTENTION_MODES, EXT_SCHEMA, NEGATIVE_SWITCH, effective_mix_block, effective_mix_group,
                           effective_mix_steps, effective_mix_weight, effective_moss_layout, effective_negative, effective_prompt,
                           generation_size, inpaint_by_detailer, normalize_state, single_prompt, without_pair_words)
from .studio_wildcards import expand_state, uses_wildcards
from . import xyz_lora, xyz_lora_mix, xyz_routed, xyz_switches
from .xyz_axes import AxisSpec, axis_by_id, ext_key
from .xyz_values import parse_axis_values

LETTERS = ("x", "y", "z")
SEED_RANGE = 4294967294  # random seeds are drawn from [0, SEED_RANGE)
MAX_GRID_MP = 100  # what a grid picture may hold of its cells' pixels: more is drawn smaller
MAX_PLAN_CELLS = 256  # a slip in a value box must not queue a thousand pictures
MIXED_FAMILIES = "모델 계열이 다르면 한 격자에 섞을 수 없음 (2.9B·base / 3.8B / MOSS / Krea2)"
SCRIPT_NAME = "X/Y/Z plot"
_CONTROL_AXIS_IDS = ("moss_pose_strength", "moss_pose_kind", "moss_pose_end")
_MOSS_AXIS_IDS = frozenset({"moss_skip", "moss_skip_mode", "moss_slg_scale", "moss_spectrum", "moss_spectrum_flex", *_CONTROL_AXIS_IDS})


@dataclass
class Cell:
    ix: int
    iy: int
    iz: int
    state: dict


@dataclass
class XyzPlan:
    cells: list = field(default_factory=list)
    order: list = field(default_factory=list)
    labels: dict = field(default_factory=dict)
    fixed: dict = field(default_factory=dict)
    infotext_extra: dict = field(default_factory=dict)
    errors: list = field(default_factory=list)
    lora_preview: dict = field(default_factory=dict)  # letter -> the LoRA axis' columns, for the panel's list
    lora_table: dict = field(default_factory=dict)  # letter -> where the LoRA axis' pictures go (xyz_lora_sets.build_table)
    grid_percent: int = 100  # about how large the pictures are in the grid picture
    wildcards_missing: list = field(default_factory=list)  # wildcard names no file has: they stay as written


class _PlanError(Exception):
    pass


@dataclass
class _Axis:
    spec: AxisSpec
    text: str
    values: list
    block: dict = field(default_factory=dict)  # the LoRA axis' settings


# ---------------------------------------------------------------------------------------------- reading the axes

def _read_axes(axes) -> list[_Axis]:
    entries = list(axes or [])[:3]
    entries += [{}] * (3 - len(entries))
    out, errors = [], []
    for entry in entries:
        entry = entry if isinstance(entry, dict) else {}
        axis_id = entry.get("axis") or "nothing"
        text = entry.get("text") if isinstance(entry.get("text"), str) else ""
        try:
            spec = axis_by_id(axis_id)
        except (KeyError, TypeError):
            errors.append(f"Unknown axis: {axis_id}")
            continue
        try:
            values = parse_axis_values(spec.kind, text)
        except ValueError as exc:
            errors.append(f"{spec.label}: {exc}")
            continue
        if not values:
            errors.append(f"{spec.label}: no values")
            continue
        out.append(_Axis(spec, text, values, entry.get("lora") if isinstance(entry.get("lora"), dict) else {}))
    if errors:
        raise _PlanError(*errors)
    return out


def _lora_file_list(loras):
    def read() -> list:
        if loras is None:
            raise xyz_lora.LoraAxisError("LoRA 축: LoRA 목록을 읽지 못했습니다")
        try:
            return list(loras() if callable(loras) else loras)
        except Exception as exc:  # the LoRA folder could not be listed
            raise xyz_lora.LoraAxisError(f"LoRA 축: LoRA 목록을 읽지 못했습니다: {exc}") from exc

    return read


def _lora_tables(axes: list[_Axis], counts: tuple, prompt: str, negative: str, family: str) -> dict:
    """letter -> the LoRA axis' table. The grid lays one axis out as a table, and only with no other axis in front of it: with
    X in use, a LoRA axis on Y keeps its values down the side."""
    tables = {}
    for index, (letter, axis) in enumerate(zip(LETTERS, axes)):
        if axis.spec.id == "lora":
            tables[letter] = xyz_lora.axis_table(axis.block, axis.values, prompt, negative, blocks=family == "anima")
            tables[letter]["flat"] = tables[letter]["flat"] or any(count > 1 for count in counts[:index])
    return tables


def _expand_lora_axes(axes: list[_Axis], prompt: str, base: dict, family: str, loras, lora_epoch) -> None:
    """A LoRA axis' columns need the prompt and the file list, so they come after the value boxes."""
    lora_axes = [axis for axis in axes if axis.spec.id == "lora"]
    for axis in lora_axes:
        axis.values = xyz_lora.lora_columns(axis.block, prompt, base["negative"], _lora_file_list(loras), lora_epoch,
                                            blocks=family == "anima")
        if len({column.steps for column in axis.values if not column.bare}) > 1 and inpaint_by_detailer(base):
            raise xyz_lora.LoraAxisError("LoRA 축: 거는 때 는 인페인트에서 듣지 않음 (메인 샘플러를 안 씀)")
        axis.text = ", ".join(column.label for column in axis.values)
    names = [xyz_lora.base_lora(axis.block).casefold() for axis in lora_axes]
    if len(set(names)) < len(names):
        raise xyz_lora.LoraAxisError("LoRA 축: 같은 LoRA 를 두 축에서 찾을 수 없습니다")


def _match_checkpoint(text: str, names) -> str:
    """Exact file name, else the shortest name containing the text (Forge's closest-checkpoint rule)."""
    if text in names:
        return text
    hits = sorted((name for name in names if text in name), key=lambda name: (len(name), name))
    if not hits:
        raise _PlanError(f"Unknown Checkpoint: {text}")
    return hits[0]


def _dora_mode(text: str) -> str:
    """A ``[DoRA] Inference mode`` value (sam-extra label, node label or key) as the node's COMBO label."""
    try:
        return MODE_LABELS[mode_key(text)]
    except ValueError:
        pass
    wanted = text.strip().casefold()
    for label in MODE_LABELS.values():
        plain = label.replace("/Comfy", "").casefold()  # sam-extra says "Forge" where the node says "Forge/Comfy"
        if wanted and (plain == wanted or plain.startswith(wanted + " (")):
            return label
    raise _PlanError(f"Unknown DoRA mode: {text}")


def _attention(text: str) -> str:
    wanted = text.strip().casefold()
    if wanted in ATTENTION_MODES:
        return wanted
    raise _PlanError(f"Unknown attention: {text}")


def _model_family(family: str) -> str:
    return family if family in ("moss", "krea2") else "anima"


def _check_ext_family(base: dict, axes: list[_Axis], families: dict) -> None:
    """An extension axis on a family that cannot run it would draw the same picture in every column."""
    unet = base["unet"]
    family = _model_family(families.get(unet) or unet_family(unet)) if unet else "anima"
    runs_on = {item["key"]: item["families"] for item in EXT_SCHEMA["extensions"]}
    for axis in axes:
        key = ext_key(axis.spec)
        if key and family not in runs_on[key]:
            raise _PlanError(f"{axis.spec.label}: 이 모델 계열에서는 못 씀")


def _base_family(base: dict, families: dict) -> str:
    unet = base["unet"]
    return _model_family(families.get(unet) or unet_family(unet)) if unet else "anima"


def _check_moss(base: dict, axes: list[_Axis], families: dict) -> None:
    """MOSS's own axes on another family would draw the same picture in every column."""
    family = _base_family(base, families)
    for axis in axes:
        if axis.spec.id in _MOSS_AXIS_IDS and family != "moss":
            raise _PlanError(f"{axis.spec.label}: 이 모델 계열에서는 못 씀 (MOSS 전용)")
        if axis.spec.id in _CONTROL_AXIS_IDS and (reason := xyz_switches.pose_refusal(base)):
            raise _PlanError(f"{axis.spec.label}: {reason}")
        if axis.spec.id == "moss_pose_kind" and base["moss_pose"]["source"] == "skeleton":
            raise _PlanError(f"{axis.spec.label}: 넣은 그림이 이미 한 종류의 구도 그림임. 카드에서 '사진·그림' 을 고르고 원본 그림을 넣기")


def _check_switches(raw: dict, axes: list[_Axis], families: dict) -> None:
    """A switch that cannot act on this panel; ``raw``: the panel's state, its boxes not joined yet."""
    ids = [axis.spec.id for axis in axes]
    for axis in axes:
        why = xyz_switches.refusal(axis.spec.id, raw, _base_family(raw, families), ids)
        if why:
            raise _PlanError(f"{axis.spec.label}: {why}")


def _check_adherence(base: dict, axes: list[_Axis], families: dict) -> None:
    """The adherence settings that cannot act on this panel would draw the same picture in every column."""
    unet = base["unet"]
    family = (families.get(unet) or unet_family(unet)) if unet else "2.9b"
    for axis in axes:
        key = ext_key(axis.spec)
        if axis.spec.id == "lora_base" and inpaint_by_detailer(base):
            raise _PlanError(f"{axis.spec.label}: 인페인트는 메인 샘플러를 안 써서 듣지 않음")
        if axis.spec.id == "lora_cross_attn" and _model_family(family) != "anima":
            raise _PlanError(f"{axis.spec.label}: 이 모델 계열에서는 못 씀")
        if axis.spec.id == "routed_limit" and _model_family(family) != "anima":
            raise _PlanError(f"{axis.spec.label}: 이 모델 계열에서는 못 씀")
        if key == "emphasis" and family == "3.8b":
            raise _PlanError(f"{axis.spec.label}: 3.8B 에서는 듣지 않음")


def _check_panel_family(base: dict, axes: list[_Axis], resolved: list[list], families: dict) -> None:
    """A checkpoint axis stays in the panel's family: a cell takes only its UNET from the axis, the TE, VAE, sampler and
    extensions stay the panel's."""
    unet = base["unet"]
    if not unet:
        return
    panel = _model_family(families.get(unet) or unet_family(unet))
    for axis, values in zip(axes, resolved):
        if axis.spec.id == "checkpoint" and any(_model_family(families[value]) != panel for value in values):
            raise _PlanError(MIXED_FAMILIES)


def _resolve(axes: list[_Axis], families: dict) -> list[list]:
    """Per axis the values a cell writes (checkpoint names matched, DoRA labels mapped); labels keep the text."""
    resolved, errors, seen = [], [], set()
    for axis in axes:
        values = axis.values
        try:
            if axis.spec.id == "checkpoint":
                values = [_match_checkpoint(v, families) for v in values]
                seen.update(families[v] for v in values)
            elif axis.spec.id == "dora_mode":
                values = [_dora_mode(v) for v in values]
            elif axis.spec.id == "attention":
                values = [_attention(v) for v in values]
            elif axis.spec.values:
                unknown = [v for v in values if v not in axis.spec.values]
                if unknown:
                    raise _PlanError(f"{axis.spec.label}: {', '.join(unknown)} 없음")
        except _PlanError as exc:
            errors.extend(exc.args)
        resolved.append(values)
    if errors:
        raise _PlanError(*errors)
    if len({"anima" if family in ("2.9b", "base") else family for family in seen}) > 1:
        raise _PlanError(MIXED_FAMILIES)
    return resolved


# ---------------------------------------------------------------------------------------------- seeds and order

def _fix_seed_axes(axes: list[_Axis], resolved: list[list], rng: random.Random, keep_minus1: bool) -> dict:
    """Give every -1 of a Seed axis its own random seed (in place: values and labels show it); returns them."""
    fixed = {}
    for letter, axis, values in zip(LETTERS, axes, resolved):
        if axis.spec.id != "seed" or keep_minus1:
            continue
        values[:] = [rng.randrange(SEED_RANGE) if v == -1 else v for v in values]
        axis.values = values
        fixed[letter] = list(values)
    return fixed


def _loop_letters(costs: dict) -> tuple[str, str, str]:
    """Outer, middle, inner axis letters."""
    cx, cy, cz = costs["x"], costs["y"], costs["z"]
    if cx > cy and cx > cz:
        return ("x", "y", "z") if cy > cz else ("x", "z", "y")
    if cy > cx and cy > cz:
        return ("y", "x", "z") if cx > cz else ("y", "z", "x")
    if cz > cx and cz > cy:
        return ("z", "x", "y") if cx > cy else ("z", "y", "x")
    return ("z", "y", "x")


def _order(counts: dict, costs: dict) -> list[int]:
    nx, ny = counts["x"], counts["y"]
    outer, middle, inner = _loop_letters(costs)
    order = []
    for a in range(counts[outer]):
        for b in range(counts[middle]):
            for c in range(counts[inner]):
                pos = {outer: a, middle: b, inner: c}
                order.append(pos["x"] + pos["y"] * nx + pos["z"] * nx * ny)
    return order


def _seed_offset(ix: int, iy: int, iz: int, counts: dict, options: dict) -> int:
    vx, vy, vz = (bool(options.get(f"vary_{letter}")) for letter in LETTERS)
    nx = counts["x"] if vx else 1
    ny = counts["y"] if vy else 1
    return (ix if vx else 0) + (iy * nx if vy else 0) + (iz * nx * ny if vz else 0)


# ---------------------------------------------------------------------------------------------- applying values

_set_path = xyz_switches.set_path


def _search_replace(state: dict, search: str, value: str, elsewhere: bool = False) -> None:
    """``elsewhere``: another column's prompt holds the text (a prompt box switched per column); this one stays."""
    if not search:
        raise _PlanError("Prompt S/R: the first value (the text to search for) is empty")
    boxes = effective_moss_layout(state)  # the card's own dicts: a box's words are part of the prompt
    in_boxes = [(box, key) for box in boxes for key in ("desc", "text") if search in box[key]]
    if search not in state["prompt"] and search not in state["negative"] and not in_boxes:
        if elsewhere:
            return
        raise _PlanError(f'Prompt S/R did not find "{search}" in either prompt or negative prompt')
    state["prompt"] = state["prompt"].replace(search, value)
    state["negative"] = state["negative"].replace(search, value)
    for box, key in in_boxes:
        box[key] = box[key].replace(search, value)


def _reorder(prompt: str, tokens: tuple) -> str:
    """Cut ``tokens`` out of the prompt and put them back into the same slots, in the given order."""
    by_position = []
    for token in tokens:
        at = prompt.find(token)
        if at < 0:
            raise _PlanError(f'Prompt order did not find "{token}" in the prompt')
        by_position.append((at, token))
    by_position.sort(key=lambda item: item[0])
    gaps, rest = [], prompt
    for _at, token in by_position:
        cut = rest.find(token)
        if cut < 0:
            raise _PlanError(f'Prompt order did not find "{token}" in the prompt')
        gaps.append(rest[:cut])
        rest = rest[cut + len(token):]
    return "".join(gap + token for gap, token in zip(gaps, tokens)) + rest


def _apply(state: dict, axis: _Axis, value, search, elsewhere: bool = False) -> None:
    spec = axis.spec
    if spec.kind == "nothing" or xyz_switches.bakes(spec.id):  # a baked switch is in the cell's state already
        return
    if spec.id == "prompt_sr":
        _search_replace(state, search, value, elsewhere)
    elif spec.id.startswith(xyz_switches.ID_PREFIX):
        xyz_switches.write(state, spec.id, value, _model_family(unet_family(state["unet"])))
    elif spec.id == "prompt_order":
        state["prompt"] = _reorder(state["prompt"], value)
    elif spec.id == "lora":
        xyz_lora.apply_column(state, axis.block, value)
    elif spec.id == xyz_routed.AXIS_ID:
        xyz_routed.apply_column(state, value)
    elif spec.id == xyz_lora_mix.AXIS_ID:
        members = axis.block.get("_members")
        if members is None:
            members = xyz_lora_mix.mixed_members(axis.block.get("_base") or state)
        xyz_lora_mix.apply_column(state, members, value)
    elif spec.id == xyz_lora_mix.BLOCKS_AXIS_ID:
        members = axis.block.get("_members")
        if members is None:
            members = xyz_lora_mix.mixed_members(axis.block.get("_base") or state)
        xyz_lora_mix.apply_block_column(state, members, value)
    elif spec.id == xyz_lora_mix.STEPS_AXIS_ID:
        members = axis.block.get("_members")
        if members is None:
            members = xyz_lora_mix.step_members(axis.block.get("_base") or state)
        xyz_lora_mix.apply_steps_column(state, members, value)
    elif spec.id == "denoising":
        _set_path(state, "hires.denoise" if state["tab"] == "t2i" else "i2i.denoise", value)
    elif spec.id == "dora_mode":
        state["dora_mode"] = value
        state["forge_like"]["dora"] = False  # otherwise "Forge처럼" would mask the axis value
    elif spec.id == "attention":
        state["attention"] = value
        state["forge_like"]["attention"] = False  # the same
    elif spec.id == "moss_skip":
        write_skip_column(state, value)
    elif spec.id == "moss_pose_kind":
        write_kind_column(state, value)
    elif spec.id == "moss_skip_mode":
        state["moss_slg"]["mode"] = slg_mode(value)
    else:
        paths = spec.field.split(",")
        if spec.kind == "size" and state["tab"] == "i2i":
            paths = ["i2i.width", "i2i.height"]
        parts = value if len(paths) > 1 else (value,)
        for path, part in zip(paths, parts):
            _set_path(state, path, part)


# ---------------------------------------------------------------------------------------------- labels, infotext

def _basename(text: str) -> str:
    return re.split(r"[\\/]", text)[-1]


def _value_text(value) -> str:
    if isinstance(value, float):
        return str(round(value, 8))
    if isinstance(value, tuple) and len(value) == 2 and all(isinstance(v, int) for v in value):
        return f"{value[0]}x{value[1]}"
    return str(value)


def _label(spec: AxisSpec, value) -> str:
    if spec.fmt == "empty":
        return ""
    if spec.id == "lora":
        return value.label
    if spec.fmt == "value":
        return _value_text(value)
    if spec.fmt == "basename":
        return _basename(str(value))
    if spec.fmt == "joined":
        return ", ".join(value)
    if spec.id == "text_encoder":  # sam-extra's label: "Text Encoder: <file stem>"
        return f"Text Encoder: {re.sub(r'[.][^.]*$', '', _basename(str(value)))}"
    return f"{spec.label}: {_value_text(value)}"


def _infotext(axes: list[_Axis], fixed: dict) -> dict:
    extra = {"Script": SCRIPT_NAME}
    for letter, axis in zip(LETTERS, axes):
        if axis.spec.kind == "nothing":
            continue
        key = letter.upper()
        extra[f"{key} Type"] = axis.spec.label
        extra[f"{key} Values"] = axis.text
        if letter in fixed:
            extra[f"Fixed {key} Values"] = ", ".join(str(v) for v in fixed[letter])
    return extra


# ---------------------------------------------------------------------------------------------- LoRA files

def missing_loras(states, available) -> list[str]:
    """Tag names (first appearance order) of the ``<lora:...>`` tags the states load that match no file of
    ``available`` (``resolve_lora_name``, the LoRA node's rule).  ``available`` may be a zero-argument callable; it is
    only called when some state has a tag, and its error propagates."""
    names: list[str] = []
    for state in states:
        tags, _ = parse_lora_tags(effective_prompt(state), effective_negative(state))
        names += [tag.name for tag in tags if tag.name not in names]
    if not names:
        return []
    files = list(available() if callable(available) else available)
    return [name for name in names if resolve_lora_name(name, files) is None]


def _check_loras(cells: list, loras) -> None:
    try:
        missing = missing_loras([cell.state for cell in cells], loras)
    except Exception as exc:  # the LoRA folder could not be listed: do not report every tag as missing
        raise _PlanError(f"LoRA list could not be read: {exc}") from exc
    if missing:
        raise _PlanError(f"LoRA not found: {', '.join(missing)}")


# ---------------------------------------------------------------------------------------------- the plan

def _refusal(errors, axes) -> list:
    """A LoRA axis' panel lists its columns; without any, the last line says that nothing will run."""
    lora_axis = any(isinstance(entry, dict) and entry.get("axis") == "lora" for entry in list(axes or [])[:3])
    return [*errors, xyz_lora.NOT_MADE] if lora_axis else list(errors)


def _check_late_roles(cells) -> None:
    """A cell whose LoRA tags carry both a step range and a late block role (hatch_late) would stop at the LoRA
    stack: refuse the plan instead, naming the LoRA and what to pick."""
    from .lora_block_roles import role_late_percent
    from .studio_lora_steps import tag_steps

    def ranged(tag) -> bool:
        try:
            return tag_steps(tag) is not None
        except ValueError:
            return True                               # a range the stack will refuse by itself

    hit = 0
    names: list[str] = []
    for cell in cells:
        tags, _texts = parse_lora_tags(cell.state.get("prompt") or "", cell.state.get("negative") or "")
        # as in the stack: the last tag of a name counts, and strength 0 loads nothing (on neither side)
        tags = [tag for tag in collapse_duplicates(tags) if tag.strength_model != 0]
        late = [tag.name for tag in tags if role_late_percent(tag.option("blk")) > 0]
        if late and any(ranged(tag) for tag in tags):
            hit += 1
            names.extend(name for name in late if name not in names)
    if hit:
        tagged = ", ".join(f"<lora:{name}>" for name in names)
        raise _PlanError(
            f"LoRA 스텝 구간은 블록 역할 hatch_late(사선 해칭 47%후반)와 같이 못 씁니다 ({hit}칸): {tagged} 의 역할을 "
            "hatch_attn(사선 해칭 고정 Attn)으로 바꾸고 구간 47-100 을 주면 같은 블록 비율로 뒤쪽에만 들어갑니다.")


_CELL_LORA_TAG = re.compile(r"<lora:([^:>]+):([^>]+)>")
_LORA_MIX_AXIS_IDS = frozenset({
    "lora_mix_on", "lora_mix_shares", "lora_mix_blocks", "lora_mix_norm", "lora_mix_limit", "lora_mix_equalize",
    "lora_mix_emphasis", "lora_mix_fit", "lora_mix_dora", "lora_mix_steps",
}) | xyz_switches.MIX_AXIS_IDS
_DERIVED_TAG_PARTS = ("mix=", "blk=", "st=")  # what the LoRA Mix card writes after a list LoRA's strength


def _sync_cell_lora_mix(cell: dict, base_strengths: dict[str, float] | None = None,
                        renamed: dict[str, tuple[str, float | None]] | None = None) -> None:
    """Keep baked `<lora:...>` tags in `cell['prompt']` aligned with `cell['lora_mix']` across XYZ columns.
    ``renamed``: the tags a LoRA axis wrote in this cell, ``{new name (casefold): (the list LoRA it stands for, the
    column's own strength or None)}``: such a tag takes the list LoRA's group, share, block and step range."""
    mix = cell.get("lora_mix") or {}
    mix_on = bool(mix.get("on"))
    strengths = base_strengths or {}
    listed = {name.casefold(): name for name in strengths}

    def rewrite(match: re.Match) -> str:
        name, rest = match.group(1), match.group(2)
        parts = rest.split(":")
        if any(part.lower().startswith("rc=") for part in parts):
            return match.group(0)
        explicit_mix = next((part for part in parts if part.lower().startswith("mix=")), "")
        explicit_blk = next((part for part in parts if part.lower().startswith("blk=")), "")
        explicit_st = next((part for part in parts if part.lower().startswith("st=")), "")
        clean_parts = [part for part in parts if not part.lower().startswith(_DERIVED_TAG_PARTS)]
        key = name.strip()
        own_strength = None
        if key.casefold() in (renamed or {}):          # a LoRA axis column in place of a list LoRA
            base_name, own_strength = renamed[key.casefold()]
            key = listed.get(base_name.strip().casefold(), key)
        has_base = key in strengths and len(clean_parts) == 1
        base_strength = (strengths[key] if own_strength is None else own_strength) if has_base else None
        # a list LoRA's step range is the card's (1.30.0); a range typed in the prompt stays as written
        typed_st = [explicit_st] if explicit_st and not has_base else []
        if not mix_on:
            if has_base:
                clean_parts = [f"{base_strength:g}"]
            return f"<lora:{name}:{':'.join(clean_parts + typed_st)}>"
        override = (mix.get("groups") or {}).get(key, "")
        if explicit_mix and not override and not has_base:
            extra = [explicit_mix] + ([explicit_blk] if explicit_blk else [])
            return f"<lora:{name}:{':'.join(clean_parts + extra + typed_st)}>"
        group = effective_mix_group(key, mix)
        blk = effective_mix_block(key, mix) if group else ""
        steps = effective_mix_steps(key, mix) if has_base else None
        if has_base:
            if steps and steps[1] <= steps[0]:
                return ""  # an empty range: this LoRA is not applied in this cell
            w = effective_mix_weight(base_strength, key, mix) if group else base_strength
            if group and w == 0.0:
                return ""
            clean_parts = [f"{w:g}"]
        suffix = ([f"mix={group}"] if group else []) + ([f"blk={blk}"] if blk else [])
        suffix += [f"st={steps[0]}-{steps[1]}"] if steps else typed_st
        return f"<lora:{name}:{':'.join(clean_parts + suffix)}>"

    updated = _CELL_LORA_TAG.sub(rewrite, cell.get("prompt") or "")
    cell["prompt"] = re.sub(r" {2,}", " ", updated).strip()


def _expand_wildcards(cells: list, wildcards, rng: random.Random) -> list:
    missing: list = []
    for cell in cells:
        if not uses_wildcards(cell.state):
            continue
        if cell.state["seed"] < 0:  # keep_minus1: the seed the picks came from must be the one the cell runs with
            cell.state["seed"] = rng.randrange(SEED_RANGE)
        cell.state, names = expand_state(cell.state, cell.state["seed"], wildcards)
        missing += [name for name in names if name not in missing]
    return missing


def _written_prompt(base: dict, *, keep_routed: bool, has_mix_axis: bool) -> str:
    """The prompt the cells start from. "[Routed] 작가" / "[Routed] 상한" (``keep_routed``): the cells keep the card on and
    add its tags themselves, so the other axes see the prompt without them (the card runs' rows and typed tags still
    leave)."""
    baked = base
    if has_mix_axis:  # a LoRA whose card range is empty keeps its tag here: a column may give it a range or
        live = {name: pair for name, pair in base["lora_mix"]["steps"].items() if pair[1] > pair[0]}
        baked = {**base, "lora_mix": {**base["lora_mix"], "steps": live}}  # switch the card off; else its cell drops it
    return effective_prompt(baked, card_additions=not keep_routed)


def _start_cell(base: dict, prompt: str, *, keep_routed: bool) -> dict:
    """``base`` with ``prompt`` written in, and the cards whose words it holds quiet."""
    cell = {**base, **single_prompt(prompt), "loras": []}
    cell = without_pair_words(cell)  # the 2인 words are in the baked prompt: the cells add none again
    cell = without_camera(cell)  # so are the camera card's words and LoRA tag (pack 1.27.0)
    # and the Routed card's tags and packed triggers (pack 1.28.0), unless its own axis keeps the card on
    return cell if keep_routed else without_routed(cell)


def plan_xyz(state: dict, axes: list, options: dict, *, rng: random.Random, families: dict, loras=None, lora_epoch=None,
             wildcards=None) -> XyzPlan:
    """Plan an X/Y/Z grid: ``axes`` is ``[{"axis": AxisSpec.id, "text": value box, "lora": LoRA axis settings}]`` for X, Y, Z (missing = Nothing),
    ``families`` maps every UNET file to ``"2.9b" | "base" | "3.8b" | "moss" | "krea2"``, ``loras`` is the LoRA file list (or a callable
    returning it; None skips the LoRA check, and a LoRA axis then cannot plan), ``lora_epoch`` tells a LoRA file's epoch
    number (None if it cannot), ``wildcards`` gives a wildcard's groups by name (None leaves wildcards as written).
    See the module docstring for the rules."""
    options = options if isinstance(options, dict) else {}
    keep_minus1 = bool(options.get("keep_minus1"))
    try:
        parsed = _read_axes(axes)
        routed_axis = sum(axis.spec.id == xyz_routed.AXIS_ID for axis in parsed)
        mix_shares_axis = sum(axis.spec.id == xyz_lora_mix.AXIS_ID for axis in parsed)
        mix_blocks_axis = sum(axis.spec.id == xyz_lora_mix.BLOCKS_AXIS_ID for axis in parsed)
        mix_steps_axis = sum(axis.spec.id == xyz_lora_mix.STEPS_AXIS_ID for axis in parsed)
        routed_limit_axis = any(axis.spec.id == "routed_limit" for axis in parsed)
        keep_routed = bool(routed_axis or routed_limit_axis)
        has_mix_axis = any(axis.spec.id in _LORA_MIX_AXIS_IDS for axis in parsed)
        if routed_axis > 1:
            raise _PlanError("[Routed] 작가: 한 축에만 쓸 수 있어요")
        if mix_shares_axis > 1:
            raise _PlanError("[LoRA Mix] 비중: 한 축에만 쓸 수 있어요")
        if mix_blocks_axis > 1:
            raise _PlanError("[LoRA Mix] 블록 역할·구간 탐색: 한 축에만 쓸 수 있어요")
        if mix_steps_axis > 1:
            raise _PlanError("[LoRA Mix] 스텝 구간: 한 축에만 쓸 수 있어요")
        base = normalize_state(state)
        base_lora_strengths = {
            item["name"].strip(): item["strength"]
            for item in base.get("loras") or []
            if item.get("on") and item.get("name")
        }
        raw = copy.deepcopy(base)  # the panel's own boxes and switches: what a baked switch axis starts from
        family = _base_family(raw, families or {})
        writing = {"keep_routed": keep_routed, "has_mix_axis": has_mix_axis}
        prompt = _written_prompt(base, **writing)
        if keep_routed:
            xyz_routed.check_other_axes(base, [xyz_lora.base_lora(axis.block) for axis in parsed if axis.spec.id == "lora"])
        if routed_limit_axis:
            card = base.get("routed") or {}
            live_files = [f for f in card.get("files") or [] if f.get("on") and f.get("meta", {}).get("triggers")]
            if not card.get("on") or not live_files:
                raise _PlanError("[Routed] 상한: Routed LoRA 카드를 켜고 routed 파일을 넣어 주세요")
        base.update(negative=effective_negative(base), **{NEGATIVE_SWITCH: True})
        _expand_lora_axes(parsed, prompt, base, family, loras, lora_epoch)
        counts = {letter: len(axis.values) for letter, axis in zip(LETTERS, parsed)}
        nx, ny, nz = counts["x"], counts["y"], counts["z"]
        resolved = _resolve(parsed, families or {})
        _check_panel_family(base, parsed, resolved, families or {})
        _check_ext_family(base, parsed, families or {})
        _check_moss(base, parsed, families or {})
        _check_switches(raw, parsed, families or {})
        _check_adherence(base, parsed, families or {})
        width, height = generation_size(base)
        if nx * ny * nz > MAX_PLAN_CELLS:
            raise _PlanError(f"{nx * ny * nz}장은 너무 많음 (한 번에 {MAX_PLAN_CELLS}장까지)")
        grid_mp = nx * ny * nz * width * height / 1e6
        if base["seed"] == -1 and not keep_minus1:
            base["seed"] = rng.randrange(SEED_RANGE)
        fixed = _fix_seed_axes(parsed, resolved, rng, keep_minus1)
        if mix_shares_axis or mix_blocks_axis or mix_steps_axis:
            base_snapshot = copy.deepcopy(base)
            for axis, values in zip(parsed, resolved):
                if axis.spec.id == xyz_lora_mix.AXIS_ID:
                    members = xyz_lora_mix.check_columns(base_snapshot, values, loras=loras)
                    axis.block = {**axis.block, "_base": base_snapshot, "_members": members}
                elif axis.spec.id == xyz_lora_mix.BLOCKS_AXIS_ID:
                    members = xyz_lora_mix.check_block_columns(base_snapshot, values, loras=loras)
                    axis.block = {**axis.block, "_base": base_snapshot, "_members": members}
                elif axis.spec.id == xyz_lora_mix.STEPS_AXIS_ID:
                    members = xyz_lora_mix.check_steps_columns(base_snapshot, values, loras=loras)
                    axis.block = {**axis.block, "_base": base_snapshot, "_members": members}
        base = _start_cell(base, prompt, keep_routed=keep_routed)
        if routed_axis:  # the cells keep the card on, each with its column's artists (xyz_routed)
            xyz_routed.check_columns(base, next(values for axis, values in zip(parsed, resolved)
                                                if axis.spec.id == xyz_routed.AXIS_ID))
        # The switches that decide the prompt's words: one written prompt per combination of their sides
        baked_axes = [index for index, axis in enumerate(parsed) if xyz_switches.bakes(axis.spec.id)]
        starts = {}
        for sides in itertools.product(*(dict.fromkeys(resolved[index]) for index in baked_axes)):
            start = base
            if baked_axes:
                start = copy.deepcopy(raw)
                for index, side in zip(baked_axes, sides):
                    xyz_switches.write(start, parsed[index].spec.id, side, family)
                start["seed"] = base["seed"]
                words = _written_prompt(start, **writing)
                start.update(negative=effective_negative(start), **{NEGATIVE_SWITCH: True})
                start = _start_cell(start, words, keep_routed=keep_routed)
            starts[sides] = start
        searches = [values[0] if axis.spec.id == "prompt_sr" else None for axis, values in zip(parsed, resolved)]
        texts = [start[key] for start in starts.values() for key in ("prompt", "negative")]
        if any(axis.spec.id == xyz_switches.MOSS_LAYOUT for axis in parsed):  # the columns with the boxes hold their words
            texts += [box[key] for box in usable_boxes(base["moss_layout"]["boxes"]) for key in ("desc", "text")]
        found = [bool(search) and any(search in text for text in texts) for search in searches]
        find_file = xyz_lora.file_finder(_lora_file_list(loras)()) if any(axis.spec.id == "lora" for axis in parsed) else None
        cells = []
        for iz in range(nz):
            for iy in range(ny):
                for ix in range(nx):
                    at = (ix, iy, iz)
                    cell = copy.deepcopy(starts[tuple(resolved[index][at[index]] for index in baked_axes)])
                    for axis in parsed:
                        for path, switch in axis.spec.switches:
                            _set_path(cell, path, switch)
                    for axis, values, search, elsewhere, i in zip(parsed, resolved, searches, found, at):
                        _apply(cell, axis, values[i], search, elsewhere)
                    if has_mix_axis:
                        renamed = {values[i].name.casefold(): (xyz_lora.base_lora(axis.block), values[i].strength)
                                   for axis, values, i in zip(parsed, resolved, (ix, iy, iz)) if axis.spec.id == "lora"}
                        _sync_cell_lora_mix(cell, base_lora_strengths, renamed)
                        cell["prompt"] = xyz_lora.restore_options(
                            cell["prompt"], [values[i] for axis, values, i in zip(parsed, resolved, at) if axis.spec.id == "lora"])
                    if find_file:
                        picked = [values[i] for axis, values, i in zip(parsed, resolved, (ix, iy, iz)) if axis.spec.id == "lora"]
                        xyz_lora.check_cell(cell, picked, find_file)
                    cell["seed"] += _seed_offset(ix, iy, iz, counts, options)
                    cells.append(Cell(ix, iy, iz, normalize_state(cell)))
        wildcards_missing = _expand_wildcards(cells, wildcards, rng) if wildcards is not None else []
        _check_late_roles(cells)                      # on the prompts the cells run with
        if loras is not None:
            _check_loras(cells, loras)
    except (_PlanError, xyz_lora.LoraAxisError, xyz_routed.RoutedAxisError, xyz_lora_mix.LoraMixAxisError) as exc:
        return XyzPlan(errors=_refusal(exc.args, axes))
    return XyzPlan(
        cells=cells,
        order=_order(counts, {letter: xyz_switches.run_cost(axis.spec.id, axis.spec.cost, base, family) for letter, axis in zip(LETTERS, parsed)}),
        labels={letter: [_label(axis.spec, v) for v in axis.values] for letter, axis in zip(LETTERS, parsed)},
        fixed=fixed,
        infotext_extra=_infotext(parsed, fixed),
        errors=[],
        lora_preview={letter: [xyz_lora.column_preview(column, axis.block, prompt, base["negative"]) for column in axis.values]
                      for letter, axis in zip(LETTERS, parsed) if axis.spec.id == "lora"},
        lora_table=_lora_tables(parsed, (nx, ny, nz), prompt, base["negative"], family),
        grid_percent=round(100 * math.sqrt(MAX_GRID_MP / grid_mp)) if grid_mp > MAX_GRID_MP else 100,
        wildcards_missing=wildcards_missing,
    )
