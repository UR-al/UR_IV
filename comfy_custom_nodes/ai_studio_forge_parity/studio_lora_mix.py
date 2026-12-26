"""Mix groups of plain LoRAs, pack 1.26.0: size matching by ||dW||, trigger emphasis as a share, then the 1.25.0 cap.

A ``mix=<group>`` tag joins a group (``studio_lora_tags.cap_mix_groups``).  ``AIStudioLoraStack`` runs, per group:

1. ``mix_equalize``: every member's strengths times ``ref / ||dW_i||``, ``ref`` = the geometric mean of the members'
   ``||dW||`` (so the group's overall size stays about the same).  ``||dW||`` = sqrt of the sum over modules of the
   squared Frobenius norm of the direction delta at strength 1, alpha/scale included, DoRA magnitudes left out — the
   number ``_chains/20261130_f8_check/f8_approx.py`` measured (LoKr ``||kron(w1, w2)|| = ||w1|| * ||w2||``; LoRA via
   r x r Gram matrices).  Cached per file (path, size, mtime).
2. ``mix_emphasis``: ``(@trigger:w)`` in the positive prompt multiplies that member's strengths by ``w``; the token is
   written back as the plain trigger (weight 1), so the weight acts once, as a share.  The trigger is the tag's
   ``trigger=`` option, else ``lora_index.trigger_of`` (the board run's trigger, else the first ``@`` training tag).
   LoRAs are never loaded from a trigger: only members already in the stack count.
3. The cap (``mix_norm`` / ``mix_limit``); ``mix_fit`` also scales a group that is under the limit up to it, so an
   emphasis always works as a share.

Routed-lokr files keep their own trigger weights: they are capped with their group but not measured or emphasised.
All three switches default to off, which is exactly 1.25.0.  No torch / ComfyUI import at module level.
"""
from __future__ import annotations

import logging
import math
import os
import threading
from collections import OrderedDict
from dataclasses import dataclass, field
from typing import Any, Callable, Iterable, Mapping, Optional

from .routed_lokr_weights import canonical_trigger, split_trigger_token
from .studio_lora_tags import LoraTag, cap_mix_groups, mix_group

LOGGER = logging.getLogger("ai_studio_forge_parity")
TRIGGER_OPTION = "trigger"
INFOTEXT_KEY = "LoRA mix"


# ----------------------------------------------------------------------------------------------- ||dW||

_LOKR = ("lokr_w1", "lokr_w1_a", "lokr_w1_b", "lokr_w2", "lokr_w2_a", "lokr_w2_b", "lokr_t2")
_LORA = ("lora_up.weight", "lora_down.weight", "lora_B.weight", "lora_A.weight", "lora_mid.weight")
_LOHA = ("hada_w1_a", "hada_w1_b", "hada_w2_a", "hada_w2_b", "hada_t1", "hada_t2")
_SUFFIXES = tuple(sorted(_LOKR + _LORA + _LOHA + ("alpha",), key=len, reverse=True))


def _modules(keys: Iterable[str]) -> dict[str, set[str]]:
    out: dict[str, set[str]] = {}
    for key in keys:
        for suffix in _SUFFIXES:
            if key.endswith("." + suffix):
                out.setdefault(key[: -len(suffix) - 1], set()).add(suffix)
                break
    return out


def _sq(t) -> float:
    return float((t.double() ** 2).sum())


def _product_sq(a, b) -> float:
    """``||a @ b||_F^2`` through the r x r Gram matrices (a: [m, r, ...], b: [r, n, ...])."""
    rank = int(b.shape[0])
    a2 = a.double().reshape(-1, rank) if a.ndim != 2 else a.double()
    b2 = b.double().reshape(rank, -1)
    return float(((a2.T @ a2) * (b2 @ b2.T)).sum())


def module_delta_sq(get: Callable[[str], Any], prefix: str, parts: set[str]) -> Optional[float]:
    """``||dW||_F^2`` of one module at strength 1 (alpha/scale in, DoRA magnitude out), None for a layout it cannot read
    (Tucker ``lokr_t2`` / ``hada_t*`` / ``lora_mid``)."""
    def tensor(name: str):
        return get(f"{prefix}.{name}")

    alpha = float(tensor("alpha").float().item()) if "alpha" in parts else None
    if "lokr_w1" in parts or "lokr_w1_a" in parts:
        if "lokr_t2" in parts:
            return None
        full1, full2 = "lokr_w1" in parts, "lokr_w2" in parts
        if not full2 and not {"lokr_w2_a", "lokr_w2_b"} <= parts:
            return None
        w1 = _sq(tensor("lokr_w1")) if full1 else _product_sq(tensor("lokr_w1_a"), tensor("lokr_w1_b"))
        w2 = _sq(tensor("lokr_w2")) if full2 else _product_sq(tensor("lokr_w2_a"), tensor("lokr_w2_b"))
        dim = None if full2 else int(tensor("lokr_w2_b").shape[0])
        if dim is None and not full1:
            dim = int(tensor("lokr_w1_b").shape[0])
        scale = 1.0 if (full1 and full2) else ((alpha / dim) if (alpha is not None and dim) else 1.0)
        return w1 * w2 * scale * scale
    up_name = "lora_up.weight" if "lora_up.weight" in parts else ("lora_B.weight" if "lora_B.weight" in parts else None)
    down_name = "lora_down.weight" if "lora_down.weight" in parts else ("lora_A.weight" if "lora_A.weight" in parts else None)
    if up_name and down_name:
        if "lora_mid.weight" in parts:
            return None
        down = tensor(down_name)
        rank = int(down.shape[0])
        scale = (alpha / rank) if (alpha is not None and rank) else 1.0
        return _product_sq(tensor(up_name), down) * scale * scale
    if {"hada_w1_a", "hada_w1_b", "hada_w2_a", "hada_w2_b"} <= parts and not ({"hada_t1", "hada_t2"} & parts):
        w1b = tensor("hada_w1_b")
        dim = int(w1b.shape[0])
        first = tensor("hada_w1_a").double().reshape(-1, dim) @ w1b.double().reshape(dim, -1)
        rank2 = int(tensor("hada_w2_b").shape[0])
        second = tensor("hada_w2_a").double().reshape(-1, rank2) @ tensor("hada_w2_b").double().reshape(rank2, -1)
        scale = (alpha / dim) if (alpha is not None and dim) else 1.0
        return _sq(first * second) * scale * scale
    return None


def delta_norm(get: Callable[[str], Any], keys: Iterable[str]) -> Optional[float]:
    """``||dW||`` of a whole LoRA (all modules it can read); None when it reads none."""
    total, read = 0.0, 0
    for prefix, parts in _modules(keys).items():
        value = module_delta_sq(get, prefix, parts)
        if value is not None:
            total += value
            read += 1
    return math.sqrt(total) if read else None


_NORM_LOCK = threading.Lock()
_NORMS: "OrderedDict[tuple, Optional[float]]" = OrderedDict()
_NORM_CACHE_SIZE = 256


def file_delta_norm(path: str) -> Optional[float]:
    """``delta_norm`` of a safetensors LoRA file, cached by (path, size, mtime); None when unreadable."""
    try:
        st = os.stat(path)
    except OSError:
        return None
    stamp = (os.path.normcase(os.path.abspath(path)), int(st.st_size), int(st.st_mtime_ns))
    with _NORM_LOCK:
        if stamp in _NORMS:
            _NORMS.move_to_end(stamp)
            return _NORMS[stamp]
    value: Optional[float]
    try:
        from safetensors import safe_open  # type: ignore[import-not-found]

        with safe_open(path, framework="pt", device="cpu") as handle:
            value = delta_norm(handle.get_tensor, list(handle.keys()))
    except Exception as exc:                         # a broken / non-safetensors file: no matching for it
        LOGGER.warning("LoRA mix: cannot measure ||dW|| of %s (%s)", os.path.basename(path), exc)
        value = None
    with _NORM_LOCK:
        _NORMS[stamp] = value
        while len(_NORMS) > _NORM_CACHE_SIZE:
            _NORMS.popitem(last=False)
    return value


def equalize_factors(norms: list[Optional[float]]) -> list[float]:
    """``ref / n_i`` with ``ref`` the geometric mean of the measured norms; 1 for a member without a norm."""
    measured = [n for n in norms if n is not None and math.isfinite(n) and n > 0]
    if not measured:
        return [1.0] * len(norms)
    mean_log = sum(math.log(n) for n in measured) / len(measured)
    return [math.exp(mean_log - math.log(n)) if (n is not None and math.isfinite(n) and n > 0) else 1.0 for n in norms]


# ----------------------------------------------------------------------------------------------- emphasis

SEPARATOR = "|||"


def prompt_emphasis(prompt: str, triggers: Iterable[str]) -> tuple[dict[str, float], str]:
    """``({canonical trigger: w}, prompt)``: the ``(trigger:w)`` weights written for ``triggers`` (the largest when
    repeated; ``\\(`` and ``(`` spell one trigger, see ``routed_lokr_weights.canonical_trigger``) and the prompt with each
    of those tokens written back as the plain trigger.  A token is a comma-separated word on any line, also next to
    ``|||``.  ``t`` / ``(t)`` carry no weight here."""
    wanted = {canonical_trigger(t) for t in triggers if t and str(t).strip()}
    if not wanted:
        return {}, prompt
    found: dict[str, float] = {}

    def rewrite(token: str) -> str:
        name, weight = split_trigger_token(token)
        key = canonical_trigger(name)
        if weight is None or key not in wanted:
            return token
        found[key] = max(found.get(key, weight), weight)
        lead = token[: len(token) - len(token.lstrip())]
        tail = token[len(token.rstrip()):]
        return f"{lead}{name}{tail}"

    lines = str(prompt or "").split("\n")
    for li, line in enumerate(lines):
        new = ",".join(SEPARATOR.join(rewrite(part) for part in segment.split(SEPARATOR)) for segment in line.split(","))
        lines[li] = new
    return found, "\n".join(lines)


# ----------------------------------------------------------------------------------------------- plan

@dataclass
class MemberNote:
    name: str
    group: str
    written: float                   # the tag's UNet strength as written
    final: float = 0.0               # after every step (UNet; TE got the same factors)
    final_clip: float = 0.0
    norm: Optional[float] = None     # ||dW|| when measured
    equalize: float = 1.0
    trigger: str = ""
    emphasis: float = 1.0
    cap: float = 1.0


@dataclass
class MixPlan:
    tags: list[LoraTag]
    prompt: str
    groups: list[tuple[str, int, float, float]] = field(default_factory=list)   # cap notes (group, n, size, factor)
    members: list[MemberNote] = field(default_factory=list)
    changed: bool = False            # a 1.26.0 step was on or the cap moved a strength
    uncapped: list[LoraTag] = field(default_factory=list)   # the tags before the cap (1.30.0: capped per step segment)

    def lines(self) -> list[str]:
        out = []
        for m in self.members:
            steps = []
            if m.norm is not None:
                steps.append(f"dW {m.norm:.2f} x{m.equalize:.3f}")
            if m.emphasis != 1.0:
                steps.append(f"emphasis {m.trigger} x{m.emphasis:g}")
            if m.cap != 1.0:
                steps.append(f"cap x{m.cap:.3f}")
            detail = f" ({', '.join(steps)})" if steps else ""
            out.append(f"{m.group}: {m.name} {m.written:g}->{m.final:.3f}{detail}")
        return out

    def infotext(self) -> str:
        """One value for the ``LoRA mix`` infotext key, '' when nothing moved."""
        return "; ".join(self.lines()) if self.changed else ""


def _scaled(tag: LoraTag, factor: float) -> LoraTag:
    return LoraTag(tag.name, tag.strength_model * factor, tag.strength_clip * factor, tag.options)


Locate = Callable[[LoraTag], Optional[tuple[str, str, bool]]]   # tag -> (file list entry, full path, is routed)


def plan_mix(tags: Iterable[LoraTag], prompt: str, *, norm: str = "l2", limit: float = 1.0, fit: bool = False,
             emphasis: bool = False, equalize: bool = False, locate: Optional[Locate] = None,
             norm_of: Callable[[str], Optional[float]] = file_delta_norm,
             trigger_of: Optional[Callable[[str, str], str]] = None) -> MixPlan:
    """The stack's LoRA tags after the mix steps, and the positive prompt (rewritten only by ``emphasis``)."""
    out = list(tags)
    members = [i for i, tag in enumerate(out) if mix_group(tag) is not None]
    notes = {i: MemberNote(out[i].name, mix_group(out[i]) or "", out[i].strength_model) for i in members}
    text = prompt
    located: dict[int, Optional[tuple[str, str, bool]]] = {}
    if (equalize or emphasis) and members and locate is not None:
        located = {i: locate(out[i]) for i in members}

    def plain(i: int) -> Optional[tuple[str, str]]:
        hit = located.get(i)
        return (hit[0], hit[1]) if hit and not hit[2] else None

    if equalize:
        groups: dict[str, list[int]] = {}
        for i in members:
            groups.setdefault(notes[i].group, []).append(i)
        for group_members in groups.values():
            norms = []
            for i in group_members:
                where = plain(i)
                notes[i].norm = norm_of(where[1]) if where else None
                norms.append(notes[i].norm)
            for i, factor in zip(group_members, equalize_factors(norms)):
                notes[i].equalize = factor
                if factor != 1.0:
                    out[i] = _scaled(out[i], factor)
    if emphasis and members:
        triggers = {}
        for i in members:
            where = plain(i)
            trigger = (out[i].option(TRIGGER_OPTION) or "").strip()
            if not trigger and where and trigger_of is not None:
                trigger = trigger_of(where[0], where[1]) or ""
            if trigger and where:
                triggers[i] = trigger
                notes[i].trigger = trigger
        weights, text = prompt_emphasis(text, triggers.values())
        for i, trigger in triggers.items():
            w = weights.get(canonical_trigger(trigger))
            if w is None:
                continue
            factor = max(0.0, float(w))
            notes[i].emphasis = factor
            out[i] = _scaled(out[i], factor)
    uncapped = list(out)
    out, cap_notes = cap_mix_groups(out, norm, limit, fit=fit)
    cap_by_group = {group: factor for group, _n, _size, factor in cap_notes}
    for i in members:
        note = notes[i]
        note.cap = cap_by_group.get(note.group, 1.0)
        note.final, note.final_clip = out[i].strength_model, out[i].strength_clip
    changed = bool(members) and (equalize or emphasis or fit or any(n.cap != 1.0 for n in notes.values()))
    return MixPlan(out, text, cap_notes, [notes[i] for i in members], changed, uncapped)


# ----------------------------------------------------------------------------------------------- triggers

_TRIGGERS_LOCK = threading.Lock()
_TRIGGERS: "OrderedDict[tuple, str]" = OrderedDict()


def file_trigger(file_name: str, path: str, board_root: Optional[str]) -> str:
    """``lora_index.trigger_of`` for one file: the board run's trigger, else the first ``@`` training tag ('' if none)."""
    from .degrid_files import safetensors_header
    from .lora_index import header_summary, load_board, parse_lora_path, trigger_of

    try:
        st = os.stat(path)
        board_file = os.path.join(board_root, "board_db.json") if board_root else ""
        board_mtime = os.stat(board_file).st_mtime_ns if board_file and os.path.isfile(board_file) else 0
    except OSError:
        return ""
    stamp = (os.path.normcase(os.path.abspath(path)), int(st.st_size), int(st.st_mtime_ns), str(board_root or ""),
             int(board_mtime), str(file_name))
    with _TRIGGERS_LOCK:
        if stamp in _TRIGGERS:
            return _TRIGGERS[stamp]
    try:
        summary = header_summary(safetensors_header(path))
        runs = load_board(board_root).get("runs") or {}
        trigger = trigger_of(summary, runs.get(parse_lora_path(file_name)["run"]))
    except Exception as exc:                         # an unreadable header / board: no emphasis for this LoRA
        LOGGER.warning("LoRA mix: no trigger for %s (%s)", file_name, exc)
        trigger = ""
    with _TRIGGERS_LOCK:
        _TRIGGERS[stamp] = trigger
        while len(_TRIGGERS) > 512:
            _TRIGGERS.popitem(last=False)
    return trigger


def board_root() -> Optional[str]:
    """The LoRA picker's board folder setting (``lora_store``), None when ComfyUI's user folder is unknown."""
    try:
        from pathlib import Path

        from .compat import folder_paths_module
        from .lora_store import load_settings, store_dir

        return load_settings(store_dir(Path(folder_paths_module().get_user_directory())))["board_root"] or None
    except Exception:
        return None


# ----------------------------------------------------------------------------------------------- infotext hand-over

STACK_CLASS = "AIStudioLoraStack"
_STACK_WIDGETS = ("positive", "negative", "mix_norm", "mix_limit", "mix_equalize", "mix_emphasis", "mix_fit")
_STACK_DEFAULTS = {"mix_norm": "l2", "mix_limit": 1.0, "mix_equalize": False, "mix_emphasis": False, "mix_fit": False}
_INFO_LOCK = threading.Lock()
_INFO: "OrderedDict[tuple, str]" = OrderedDict()


def stack_key(values: Mapping[str, object]) -> Optional[tuple]:
    """The stack's widget values as a key (None when a prompt is linked from another node, not written)."""
    out = []
    for name in _STACK_WIDGETS:
        value = values.get(name, _STACK_DEFAULTS.get(name, ""))
        if isinstance(value, (list, tuple, dict)):
            return None
        if name == "mix_limit":
            try:
                value = round(float(value), 6)
            except (TypeError, ValueError):
                return None
        elif name in ("mix_equalize", "mix_emphasis", "mix_fit"):
            value = bool(value)
        else:
            value = str(value)
        out.append(value)
    return tuple(out)


_INFO_SIZE = 1024                    # short strings; only runs whose mix= steps moved a strength are kept


def remember(key: Optional[tuple], info: str) -> None:
    """Keep the stack's ``LoRA mix`` line for the save node of the same run (ComfyUI may cache the stack node, so the
    line is looked up by the stack's widget values, not by the run); an empty line forgets the key."""
    if key is None:
        return
    with _INFO_LOCK:
        if not info:
            _INFO.pop(key, None)
            return
        _INFO[key] = info
        _INFO.move_to_end(key)
        while len(_INFO) > _INFO_SIZE:
            _INFO.popitem(last=False)


def _upstream(prompt: Mapping, node_id) -> set:
    """Ids of the nodes ``node_id`` takes an input from, directly or not (API prompt links are ``[id, slot]``)."""
    seen: set = set()
    todo = [str(node_id)]
    while todo:
        node = prompt.get(todo.pop())
        if not isinstance(node, Mapping):
            continue
        for value in (node.get("inputs") or {}).values():
            if isinstance(value, (list, tuple)) and len(value) == 2 and isinstance(value[1], int):
                source = str(value[0])
                if source not in seen:
                    seen.add(source)
                    todo.append(source)
    return seen


def infotext_for(prompt: Optional[Mapping], node_id=None) -> str:
    """The ``LoRA mix`` value for an API prompt: the line each ``AIStudioLoraStack`` left ('' when none).  With
    ``node_id`` (the save node) only the stacks its images come from count, so a save fed by something else (the
    gallery's post-processing route) writes none."""
    lines = []
    graph = prompt or {}
    upstream = _upstream(graph, node_id) if node_id is not None else None
    for stack_id, node in graph.items():
        if not isinstance(node, Mapping) or node.get("class_type") != STACK_CLASS:
            continue
        if upstream is not None and str(stack_id) not in upstream:
            continue
        key = stack_key(node.get("inputs") or {})
        with _INFO_LOCK:
            info = _INFO.get(key, "") if key is not None else ""
        if info:
            lines.append(info)
    return " / ".join(lines)


__all__ = [
    "INFOTEXT_KEY", "MemberNote", "MixPlan", "TRIGGER_OPTION", "board_root", "delta_norm", "equalize_factors",
    "file_delta_norm", "file_trigger", "infotext_for", "module_delta_sq", "plan_mix", "prompt_emphasis", "remember",
    "stack_key",
]
