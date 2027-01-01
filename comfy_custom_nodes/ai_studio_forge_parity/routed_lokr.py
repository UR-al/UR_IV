"""Routed-LoKr native LoRA (one file: a shared adapter + one expert per era/style) — pure helpers.

A routed-lokr file (``ss_saved_format = routed-lokr-native``, ``ss_lycoris_algo = routed-lokr``) holds, per Linear
module, ``<m>.shared.*`` (LoKr), ``<m>.experts.<e>.*`` (LoKr or LoRA), ``<m>.dora_scale`` [out,1] and
``<m>.expert_dora_delta`` [K,out,1].  Training picked one expert from a trigger word in the caption and stripped
the word before the text encoder; inference does the same here.

The effective weight follows the trainer's lossless bake (``routed_lokr_export.py --mode bake-point --format diff
--formula lycoris``), all in fp32:

    delta = dW_shared + sum_e c_e * dW_e
    m     = dora_scale + sum_e c_e * expert_dora_delta[e]        (when the file has DoRA)
    V     = W0 + delta
    W'    = V * m / (||V||_row + eps_fp32)                        (norm over each output row)
    dW    = W' - W0                 strength s gives  W0 + s * dW

Expert selection ``c``: none (shared only), one expert (``c = 1``), an era position ``p`` between the era knots
(linearly between the two neighbouring experts), or several trigger words blended with coefficients summing to 1.  Style experts (``axis == "style"``, e.g. sketch) are selected by
trigger only and never interpolated.  The ``AIStudioRoutedLora`` node (1.25.0) instead keeps the trigger weights as
written under a cap, scales the shared adapter by ``a`` and takes the magnitude as
``||W0|| + a * (dora_scale - ||W0||) + sum_e c_e / max(1, sum c) * expert_dora_delta[e]`` (``routed_lokr_weights``).

No torch or ComfyUI import at module level (the app's tests import the pack); math functions take ``torch``.
The math is the LyCORIS DoRA formula as used by the trainer, written from the formula (no LyCORIS code copied).
"""
from __future__ import annotations

import json
import math
import re
import struct
from dataclasses import dataclass
from typing import Any, Iterable, Mapping, Optional, Sequence

from .routed_lokr_weights import canonical_trigger, match_token, trigger_lookup

FORMAT = "routed-lokr-native"
ALGO = "routed-lokr"
SUPPORTED_VERSION = 1
DEFAULT_SEPARATOR = "|||"

_MODULE_RE = re.compile(r"^(?P<m>.+)\.(shared|experts|dora_scale|expert_dora_delta)(\.|$)")


class RoutedLokrError(ValueError):
    """A routed-lokr file or request the loader cannot honour (shown to the user in ComfyUI)."""


@dataclass(frozen=True)
class Knot:
    expert: int
    trigger: str
    label: str
    axis: str


@dataclass(frozen=True)
class RoutedSpec:
    triggers: tuple[str, ...]
    knots: tuple[Knot, ...]
    era_experts: tuple[int, ...]      # interpolation axis, in display order
    strip_trigger: bool
    separator: str
    dora_mode: str
    artist: str

    @property
    def num_experts(self) -> int:
        return len(self.triggers)

    def label(self, expert: int) -> str:
        for knot in self.knots:
            if knot.expert == expert:
                return knot.label
        return str(expert)


# ----------------------------------------------------------------------------------------------- metadata

def _formats(meta: Mapping[str, Any]) -> set[str]:
    return {part.strip() for part in str(meta.get("ss_saved_format", "") or "").split("+") if part.strip()}


def is_routed_metadata(meta: Optional[Mapping[str, Any]]) -> bool:
    """True for a routed-lokr native file (by its safetensors metadata)."""
    if not meta:
        return False
    return FORMAT in _formats(meta) or str(meta.get("ss_lycoris_algo", "")).strip().lower() == ALGO


def _network_args(meta: Mapping[str, Any]) -> dict:
    raw = meta.get("ss_network_args")
    if isinstance(raw, Mapping):
        return dict(raw)
    try:
        parsed = json.loads(raw) if raw else {}
    except (TypeError, ValueError):
        return {}
    return parsed if isinstance(parsed, dict) else {}


def parse_spec(meta: Mapping[str, Any]) -> RoutedSpec:
    """The routing table of a routed-lokr file; raises ``RoutedLokrError`` for anything this loader cannot apply."""
    if not is_routed_metadata(meta):
        raise RoutedLokrError("not a routed-lokr file (ss_saved_format/ss_lycoris_algo)")
    raw = meta.get("ss_routed_lokr")
    if not raw:
        raise RoutedLokrError("routed-lokr file has no ss_routed_lokr routing table; re-save it with the trainer")
    try:
        cfg = raw if isinstance(raw, Mapping) else json.loads(raw)
    except (TypeError, ValueError) as exc:
        raise RoutedLokrError(f"ss_routed_lokr is not valid JSON: {exc}") from exc
    if int(cfg.get("version", -1)) != SUPPORTED_VERSION:
        raise RoutedLokrError(f"unsupported routed-lokr version {cfg.get('version')!r} (this loader reads {SUPPORTED_VERSION})")
    formula = str(cfg.get("dora_formula", "lycoris") or "lycoris")
    if formula != "lycoris":
        raise RoutedLokrError(f"unsupported DoRA formula {formula!r} (only 'lycoris')")
    dora_mode = str(cfg.get("dora_mode", "per_expert") or "per_expert")
    if dora_mode not in ("per_expert", "shared", "none"):
        raise RoutedLokrError(f"unsupported dora_mode {dora_mode!r}")
    triggers = tuple(str(t) for t in (cfg.get("triggers") or ()))
    if not triggers or any(not t or t != t.strip() for t in triggers) or len(set(triggers)) != len(triggers) \
            or len({canonical_trigger(t) for t in triggers}) != len(triggers):     # "\(" and "(" read the same
        raise RoutedLokrError(f"routed-lokr triggers must be distinct non-empty words, got {list(triggers)}")
    knots_raw = cfg.get("knots") or [{"expert": i, "trigger": t, "label": t, "axis": "era"} for i, t in enumerate(triggers)]
    knots = []
    for i, kn in enumerate(knots_raw):
        expert = int(kn.get("expert", i))
        if not 0 <= expert < len(triggers):
            raise RoutedLokrError(f"knot {i} points at expert {expert}, outside 0..{len(triggers) - 1}")
        knots.append(Knot(expert, str(kn.get("trigger", triggers[expert])), str(kn.get("label", "")), str(kn.get("axis", "era"))))
    if sorted(k.expert for k in knots) != list(range(len(triggers))):
        raise RoutedLokrError("routed-lokr knots must name every expert exactly once")
    era = tuple(k.expert for k in knots if k.axis != "style")
    args = _network_args(meta)
    separator = str(cfg.get("separator") or args.get("routed_separator") or DEFAULT_SEPARATOR)
    return RoutedSpec(
        triggers=triggers, knots=tuple(knots), era_experts=era,
        strip_trigger=bool(cfg.get("strip_trigger", True)), separator=separator,
        dora_mode=dora_mode, artist=str(cfg.get("artist", "") or ""),
    )


def read_safetensors_metadata(path: str) -> dict:
    """``__metadata__`` of a .safetensors file from its header only (no tensor data, no torch)."""
    with open(path, "rb") as handle:
        head = handle.read(8)
        if len(head) != 8:
            return {}
        (size,) = struct.unpack("<Q", head)
        if size <= 0 or size > 512 * 1024 * 1024:
            return {}
        try:
            header = json.loads(handle.read(size).decode("utf-8"))
        except (UnicodeDecodeError, ValueError):
            return {}
    meta = header.get("__metadata__") if isinstance(header, dict) else None
    return dict(meta) if isinstance(meta, dict) else {}


# ----------------------------------------------------------------------------------------------- prompt routing

@dataclass(frozen=True)
class Route:
    expert: int                 # -1 = shared only; with several triggers the first one's expert
    trigger: Optional[str]      # the trigger(s) found, comma-joined (also ones weighted <= 0); None = none written
    text: str                   # the prompt with the triggers removed (when the file strips triggers)
    # ((expert, coefficient), ...): summing to 1 by default, the weights as written (> 0) with normalize=False;
    # () = shared only
    weights: tuple[tuple[int, float], ...] = ()

    @property
    def matched(self) -> bool:
        """A trigger of the file was written (even when every weight is <= 0)."""
        return self.trigger is not None


def _token_trigger(token: str, triggers: Iterable[str]) -> Optional[tuple[str, float]]:
    """``(trigger, weight)`` when ``token`` is a trigger written as ``t``, ``(t)`` or ``(t:w)``, else None.  The
    trigger may hold brackets (``@na-eun \\(x\\)``; ``\\(`` and ``(`` match each other), see ``routed_lokr_weights``."""
    return match_token(token, trigger_lookup(triggers))


def _strip_token(line: str, trigger: str) -> Optional[str]:
    """``line`` (no line break) without the comma-separated ``trigger`` tokens (plain or ``(t:w)``); None when nothing
    else is left."""
    segments = line.split(",")
    kept = [s for s in segments if _token_trigger(s, (trigger,)) is None]
    if len(kept) == len(segments):
        return line
    if not any(s.strip() for s in kept):
        return None
    if _token_trigger(segments[0], (trigger,)) is not None:   # the line started with the trigger: no leading ", "
        first = segments[0]                                   # but keep its own leading space (e.g. after "|||")
        lead = first[: len(first) - len(first.lstrip(" \t"))]
        kept[0] = lead + kept[0].lstrip(" \t")
    return ",".join(kept)


def route_prompt(prompt: str, spec: RoutedSpec, *, normalize: bool = True) -> Route:
    """The experts a prompt asks for and the prompt without the triggers.

    Like training, only the part before the first separator (``|||``) is searched and a trigger is a whole
    comma-separated token (on any line), case-sensitive; ``(trigger:w)`` / ``(trigger)`` give it a weight (default 1).
    One trigger: that expert, as trained.  Several different triggers (era or style alike): a blend whose
    coefficients are the weights scaled to sum to 1 (``otera_ka, otera_ku`` = half and half) — a mix training never
    saw.  ``normalize=False`` returns the weights as written instead (the node caps them, ``routed_lokr_weights``).
    The same trigger repeated counts once (its largest weight); weights <= 0 drop that trigger.  No trigger:
    shared adapter only.  Removing the triggers keeps everything else as written (a line holding only triggers
    disappears).
    """
    text = str(prompt or "")
    sep = spec.separator
    if sep and sep in text:
        head, tail = text.split(sep, 1)
        has_sep = True
    else:
        head, tail, has_sep = text, "", False
    trig_index = {t: i for i, t in enumerate(spec.triggers)}
    lookup = trigger_lookup(spec.triggers)
    lines = head.splitlines(keepends=True)
    found: dict[str, float] = {}
    for line in lines:
        for seg in line.split(","):
            hit = match_token(seg, lookup)
            if hit is not None:
                name, weight = hit
                found[name] = max(found.get(name, weight), weight)
    if not found:
        return Route(-1, None, text)
    positive = {name: w for name, w in found.items() if w > 0}
    total = sum(positive.values()) if normalize else 1.0
    weights = tuple(sorted(((trig_index[n], w / total) for n, w in positive.items()), key=lambda ew: ew[0])) if total else ()
    first = next((n for n, w in found.items() if w > 0), None)       # the first trigger that selects an expert
    expert = trig_index[first] if weights and first is not None else -1
    label = ", ".join(found)
    if not spec.strip_trigger:
        return Route(expert, label, text, weights)
    new_head = head
    for trigger in found:
        out: list[str] = []
        current = new_head.splitlines(keepends=True)
        for line in current:
            body = line.rstrip("\r\n")
            eol = line[len(body):]
            trailing = body[len(body.rstrip()):] if has_sep and line is current[-1] else ""
            stripped = _strip_token(body[: len(body) - len(trailing)] if trailing else body, trigger)
            if stripped is None:
                continue
            out.append(stripped + trailing + eol)
        new_head = "".join(out)
    if has_sep:
        if new_head.strip():
            gap = "" if new_head[-1:].isspace() else " "
            new_text = f"{new_head}{gap}{sep}{tail}"
        else:
            new_text = f"{sep}{tail}"
    else:
        new_text = new_head.rstrip("\r\n") if not text.endswith(("\n", "\r")) else new_head
    return Route(expert, label, new_text, weights)


def unrecognized_triggers(prompt: str, spec: RoutedSpec) -> list[str]:
    """Triggers written in a form routing does not read (``OTERA_KI``, ``otera_ki BREAK``, ``[otera_ki]``, after the
    separator): they go to the text encoder as plain words and pick no expert."""
    text = str(prompt or "")
    route_head = text.split(spec.separator, 1)[0] if spec.separator else text
    lookup = trigger_lookup(spec.triggers)
    read = {hit[0] for line in route_head.splitlines() for seg in line.split(",")
            if (hit := match_token(seg, lookup)) is not None}
    lowered = canonical_trigger(text).casefold()
    edge = r"\s,()\[\]{}:|"                 # what can sit next to a misspelt trigger; "-" / "." are part of a word

    def written(trigger: str) -> bool:
        word = re.escape(canonical_trigger(trigger).casefold())
        return re.search(rf"(?<![^{edge}])" + word + rf"(?![^{edge}])", lowered) is not None

    return [t for t in spec.triggers if t not in read and written(t)]


def _strip_in_line(body: str, trigger: str, separator: str) -> Optional[str]:
    """One line without ``trigger`` tokens, on both sides of ``separator``; None when nothing is left."""
    parts = body.split(separator) if separator and separator in body else [body]
    out = []
    for part in parts:
        core = part.rstrip()
        trailing = part[len(core):]
        stripped = _strip_token(core, trigger)
        out.append("" if stripped is None else stripped + (trailing if stripped else ""))
    if not any(p.strip() for p in out):
        return None
    return separator.join(out) if len(parts) > 1 else out[0]


def strip_triggers(text: str, triggers: Iterable[str], separator: str = DEFAULT_SEPARATOR) -> str:
    """``text`` without any of ``triggers`` as whole comma tokens, on every line and on both sides of ``separator``
    (for negatives and prompts encoded outside the stack); other text stays as written."""
    out = str(text or "")
    for trigger in triggers:
        kept = []
        for line in out.splitlines(keepends=True):
            body = line.rstrip("\r\n")
            stripped = _strip_in_line(body, trigger, separator)
            if stripped is not None:
                kept.append(stripped + line[len(body):])
        new = "".join(kept)
        out = new.rstrip("\r\n") if not out.endswith(("\n", "\r")) else new
    return out


# ----------------------------------------------------------------------------------------------- expert weights

def interpolation_weights(position: float, count: int, *, allow_extrapolate: bool = False) -> list[tuple[int, float]]:
    """Knot index weights for a 1-based position on ``count`` knots (the trainer's interpolation_weights_for_pos)."""
    if count < 1:
        raise RoutedLokrError("routed-lokr file has no era experts to interpolate")
    pos = float(position)
    lo = 0.5 if allow_extrapolate else 1.0
    hi = (count + 0.5) if allow_extrapolate else float(count)
    if not math.isfinite(pos) or not lo <= pos <= hi:
        raise RoutedLokrError(f"era position {position} is outside {lo:g}..{hi:g}")
    if count == 1:
        return [(0, 1.0)]
    k = min(max(int(math.floor(pos - 1.0)), 0), count - 2)
    tau = pos - float(k + 1)
    if abs(tau) <= 1e-12:
        return [(k, 1.0)]
    if abs(tau - 1.0) <= 1e-12:
        return [(k + 1, 1.0)]
    return [(k, 1.0 - tau), (k + 1, tau)]


def selection_weights(spec: RoutedSpec, *, expert: Optional[int] = None, position: Optional[float] = None,
                      allow_extrapolate: bool = False) -> tuple[tuple[int, float], ...]:
    """``((expert, coefficient), ...)`` for shared only (nothing given / expert -1), one expert, or an era position."""
    if position is not None:
        idx = interpolation_weights(position, len(spec.era_experts), allow_extrapolate=allow_extrapolate)
        return tuple((spec.era_experts[i], float(w)) for i, w in idx)
    if expert is None or int(expert) < 0:
        return ()
    if not 0 <= int(expert) < spec.num_experts:
        raise RoutedLokrError(f"expert {expert} is outside 0..{spec.num_experts - 1}")
    return ((int(expert), 1.0),)


def describe_selection(spec: RoutedSpec, weights: Sequence[tuple[int, float]]) -> str:
    if not weights:
        return "shared only"
    return " + ".join(f"{spec.triggers[e]} ({spec.label(e)}) x{w:g}" for e, w in weights)


# ----------------------------------------------------------------------------------------------- file layout

def module_names(keys: Iterable[str]) -> list[str]:
    """Routed module prefixes in first-seen order (``lora_unet_blocks_0_mlp_layer1`` ...)."""
    seen: dict[str, None] = {}
    for key in keys:
        match = _MODULE_RE.match(key)
        if match:
            seen.setdefault(match.group("m"), None)
    return list(seen)


def pack_branch(tensors: Mapping[str, Any], prefix: str) -> tuple:
    """One ``shared`` / ``experts.<e>`` branch as a tuple the ComfyUI adapter can carry (and prefetch).

    ``("lokr", scale, (w1,) | (w1_a, w1_b), (w2,) | (w2_a, w2_b))`` or ``("lora", scale, (up,), (down,))``;
    the scale rules are the trainer's ``_branch_delta_fp32``.
    """
    def has(name: str) -> bool:
        return f"{prefix}.{name}" in tensors

    def get(name: str):
        return tensors[f"{prefix}.{name}"]

    alpha = float(get("alpha").float().item()) if has("alpha") else None
    if has("lora_up.weight") or has("lora_down.weight"):
        if not (has("lora_up.weight") and has("lora_down.weight")):
            raise RoutedLokrError(f"{prefix}: incomplete LoRA expert (needs lora_up.weight and lora_down.weight)")
        up, down = get("lora_up.weight"), get("lora_down.weight")
        rank = int(down.shape[0])
        scale = (alpha / rank) if (alpha is not None and rank > 0) else 1.0
        return ("lora", float(scale), (up,), (down,))
    if has("lokr_w1"):
        w1, full1, dim1 = (get("lokr_w1"),), True, None
    elif has("lokr_w1_a") and has("lokr_w1_b"):
        w1, full1, dim1 = (get("lokr_w1_a"), get("lokr_w1_b")), False, int(get("lokr_w1_b").shape[0])
    else:
        raise RoutedLokrError(f"{prefix}: missing lokr_w1 (or lokr_w1_a/b)")
    if has("lokr_w2"):
        w2, full2, dim2 = (get("lokr_w2"),), True, None
    elif has("lokr_w2_a") and has("lokr_w2_b"):
        w2, full2, dim2 = (get("lokr_w2_a"), get("lokr_w2_b")), False, int(get("lokr_w2_b").shape[0])
    else:
        raise RoutedLokrError(f"{prefix}: missing lokr_w2 (or lokr_w2_a/b)")
    dim = dim2 if dim2 is not None else dim1
    scale = 1.0 if (full1 and full2) else ((alpha / dim) if (alpha is not None and dim) else 1.0)
    return ("lokr", float(scale), w1, w2)


def branch_shape(branch: tuple) -> tuple[int, int]:
    kind, _scale, a, b = branch
    def mat_shape(parts):
        return (int(parts[0].shape[0]), int(parts[-1].shape[-1])) if len(parts) == 2 else (int(parts[0].shape[0]), int(parts[0].shape[1]))
    (a0, a1), (b0, b1) = mat_shape(a), mat_shape(b)
    if kind == "lora":
        return (a0, b1)
    return (a0 * b0, a1 * b1)


# ----------------------------------------------------------------------------------------------- fp32 math

def _matrix(parts, torch, device):
    mats = [p.to(device=device, dtype=torch.float32) for p in parts]
    return mats[0] @ mats[1] if len(mats) == 2 else mats[0]


def branch_delta(branch: tuple, shape: Sequence[int], torch, device) -> Any:
    """Dense fp32 ``dW`` of one packed branch (the trainer's ``_branch_delta_fp32``)."""
    kind, scale, a, b = branch
    out_dim, in_dim = int(shape[0]), int(shape[1])
    if kind == "lora":
        up, down = _matrix(a, torch, device), _matrix(b, torch, device)
        rank = int(down.shape[0])
        delta = (up.reshape(out_dim, rank) @ down.reshape(rank, in_dim)) * scale
        return delta.reshape(out_dim, in_dim)
    kron = torch.kron(_matrix(a, torch, device), _matrix(b, torch, device))
    if kron.numel() != out_dim * in_dim:
        raise RoutedLokrError(f"Kronecker shape {tuple(kron.shape)} does not match the model weight {(out_dim, in_dim)}")
    return kron.reshape(out_dim, in_dim) * scale


def effective_delta(w0, shared: tuple, experts: Sequence[tuple], dora_scale, torch, *,
                    shared_magnitude: Optional[float] = None, magnitude_factor: float = 1.0) -> Any:
    """fp32 ``W' - W0`` for one module.  ``experts`` = ``((coef, branch, dora_delta_row_or_None), ...)``.

    The DoRA magnitude is ``base + sum coef * magnitude_factor * row``, ``base`` = ``dora_scale`` (the trained shared
    magnitude), or with ``shared_magnitude`` = a the base row norm moved a of the way to it,
    ``||W0|| + a * (dora_scale - ||W0||)`` (a = 0: the base weight's own norm).  No floor, like the trainer
    (``_rebuild_routed_lokr``) and LyCORIS: DoRA training leaves some magnitudes negative (adaLN modulation rows), which
    flips that row as trained, and m = 0 zeroes it (pack 1.25.0-1.27.0 clamped at 1e-6 and changed those rows)."""
    device = w0.device
    w0f = w0.to(dtype=torch.float32)
    shape = tuple(w0f.shape)
    delta = branch_delta(shared, shape, torch, device).clone()
    for coef, branch, _row in experts:
        delta = delta + float(coef) * branch_delta(branch, shape, torch, device)
    if dora_scale is None:
        return delta
    magnitude = dora_scale.to(device=device, dtype=torch.float32).clone()
    if shared_magnitude is not None and float(shared_magnitude) != 1.0:
        base = torch.linalg.vector_norm(w0f, dim=1, keepdim=True)
        magnitude = base + float(shared_magnitude) * (magnitude - base)
    for coef, _branch, row in experts:
        if row is not None:
            magnitude = magnitude + (float(coef) * float(magnitude_factor)) * row.to(device=device, dtype=torch.float32)
    combined = w0f + delta
    denom = torch.linalg.vector_norm(combined, dim=1, keepdim=True) + torch.finfo(torch.float32).eps
    return combined * (magnitude / denom) - w0f


def module_plan(tensors: Mapping[str, Any], module: str, spec: RoutedSpec,
                weights: Sequence[tuple[int, float]], *, shared_scale: float = 1.0) -> tuple:
    """``(shared_branch, ((coef, branch, row), ...), dora_scale)`` for one module and expert selection.

    ``shared_scale`` multiplies only the shared branch (``delta = s*dW_shared + sum c*dW_e``); the experts and the
    DoRA magnitude are unchanged.  1.0 is the trained file; other values are an inference-time experiment."""
    shared = pack_branch(tensors, f"{module}.shared")
    if float(shared_scale) != 1.0:
        shared = (shared[0], shared[1] * float(shared_scale), *shared[2:])
    dora_scale = tensors.get(f"{module}.dora_scale") if spec.dora_mode != "none" else None
    delta_rows = tensors.get(f"{module}.expert_dora_delta") if spec.dora_mode == "per_expert" else None
    if dora_scale is not None and (dora_scale.ndim != 2 or int(dora_scale.shape[1]) != 1):
        raise RoutedLokrError(f"{module}.dora_scale: expected [out, 1], got {tuple(dora_scale.shape)}")
    if delta_rows is not None and (delta_rows.ndim != 3 or int(delta_rows.shape[0]) != spec.num_experts):
        raise RoutedLokrError(f"{module}.expert_dora_delta: expected [{spec.num_experts}, out, 1], got {tuple(delta_rows.shape)}")
    for name, values in (("dora_scale", dora_scale), ("expert_dora_delta", delta_rows)):
        if values is not None and not bool(values.isfinite().all()):      # a damaged file, not a trained value
            raise RoutedLokrError(f"{module}.{name} holds NaN/Inf; the file is damaged")
    experts = tuple(
        (float(coef), pack_branch(tensors, f"{module}.experts.{e}"), (delta_rows[e] if delta_rows is not None else None))
        for e, coef in weights
    )
    return (shared, experts, dora_scale)


__all__ = [
    "ALGO", "DEFAULT_SEPARATOR", "FORMAT", "Knot", "Route", "RoutedLokrError", "RoutedSpec", "SUPPORTED_VERSION",
    "branch_delta", "branch_shape", "describe_selection", "effective_delta", "interpolation_weights",
    "is_routed_metadata", "module_names", "module_plan", "pack_branch", "parse_spec", "read_safetensors_metadata",
    "route_prompt", "selection_weights", "strip_triggers", "unrecognized_triggers",
]
