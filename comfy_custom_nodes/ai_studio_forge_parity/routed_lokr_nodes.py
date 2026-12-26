"""ComfyUI side of the routed-lokr native LoRA: weight adapter, file cache, model patching and a node.

The adapter computes each patched weight from the file's factors at load time (no 10 GiB pre-baked diff):
``W0 + s * (DoRA(W0 + dW_shared + sum c_e dW_e) - W0)`` in fp32 (see ``routed_lokr``).  It is a ComfyUI
``WeightAdapterBase`` so normal, lowvram and dynamic-VRAM loading all call it; ``__init__(loaded_keys, weights)``
and all state inside ``weights`` are required by ComfyUI's prefetch (it rebuilds the object from those two).
Its patch goes FIRST in each key's patch list, so DoRA normalises the base weight as in training and in the
trainer's bake, and LoRAs stacked before or after it simply add on top (order-independent, like the bake).

ComfyUI/torch imports stay inside functions so the app's test process can import the pack.
"""
from __future__ import annotations

import functools
import importlib
import logging
import os
import re
import threading
from collections import OrderedDict
from dataclasses import dataclass
from typing import Any, Iterable, Optional

from .compat import filename_choices, folder_paths_module
from .routed_lokr import (
    Route, RoutedLokrError, RoutedSpec, branch_shape, describe_selection, is_routed_metadata, module_names, module_plan,
    parse_spec, read_safetensors_metadata, route_prompt, selection_weights, strip_triggers, unrecognized_triggers,
)
from .routed_lokr_weights import NORM_MODES, SHARED_MODES, describe_resolved, resolve_weights

CATEGORY = "AI Studio/LoRA"
LOGGER = logging.getLogger("ai_studio_forge_parity")
ROUTED_ADAPTER_NAME = "routed_lokr"
_ADAPTER_CLASS = None
_BLOCK_RE = re.compile(r"^lora_unet_blocks_(\d+)_")
_CACHE_SIZE = 2                      # routed files kept in RAM (about 1.8 GB each for Anima 2.9B)


def adapter_class():
    """The ``WeightAdapterBase`` subclass (defined on first use, inside ComfyUI)."""
    global _ADAPTER_CLASS
    if _ADAPTER_CLASS is not None:
        return _ADAPTER_CLASS
    import torch
    from comfy.weight_adapter.base import WeightAdapterBase

    from .routed_lokr import effective_delta

    class RoutedLokrAdapter(WeightAdapterBase):
        name = ROUTED_ADAPTER_NAME

        def __init__(self, loaded_keys, weights):
            self.loaded_keys = loaded_keys
            # one part per routed file on this key: ((strength, shared_branch, ((coef, branch, dora_row), ...),
            # dora_scale[, (shared_magnitude, magnitude_factor)]), ...) — every part is computed from the same incoming
            # weight and the deltas are summed, like each file's bake diff against W0 (two routed files never
            # re-normalise each other); the optional last item is the node's magnitude rule (routed_lokr_weights)
            self.weights = weights

        def calculate_weight(self, weight, key, strength, strength_model, offset, function,
                             intermediate_dtype=torch.float32, original_weight=None):
            if offset is not None:
                raise RoutedLokrError(f"{key}: routed-lokr cannot patch an offset (fused) weight")
            if not float(strength):
                return weight
            delta = None
            for part_strength, shared, experts, dora_scale, *rest in self.weights:
                if not float(part_strength):
                    continue
                shared_magnitude, magnitude_factor = rest[0] if rest and rest[0] is not None else (None, 1.0)
                part = float(part_strength) * effective_delta(weight, shared, experts, dora_scale, torch,
                                                              shared_magnitude=shared_magnitude,
                                                              magnitude_factor=magnitude_factor)
                delta = part if delta is None else delta + part
            if delta is None:
                return weight
            delta = float(strength) * delta
            if function is not None:
                delta = function(delta)
            # Full load passes an fp16/fp32 copy with intermediate fp32: return fp32 so ComfyUI rounds once to the
            # stored dtype (exact bake values).  Lowvram/dynamic pass intermediate = the weight's dtype.
            out_dtype = intermediate_dtype if intermediate_dtype is not None else weight.dtype
            return (weight.to(torch.float32) + delta).to(out_dtype)

    _ADAPTER_CLASS = RoutedLokrAdapter
    return _ADAPTER_CLASS


# ----------------------------------------------------------------------------------------------- files

def lora_path(lora_name: str) -> str:
    folder_paths = folder_paths_module()
    resolve = getattr(folder_paths, "get_full_path_or_raise", None)
    if callable(resolve):
        return str(resolve("loras", lora_name))
    path = str(folder_paths.get_full_path("loras", lora_name) or "")
    if not path or not os.path.isfile(path):
        raise FileNotFoundError(f"LoRA not found: {lora_name}")
    return path


def _stamp(path: str) -> tuple[str, int, int]:
    st = os.stat(path)
    return (os.path.normcase(os.path.abspath(path)), int(st.st_mtime_ns), int(st.st_size))


@dataclass
class _Loaded:
    stamp: tuple
    tensors: dict
    metadata: dict
    spec: RoutedSpec


_LOCK = threading.Lock()
_SPECS: dict[tuple, Optional[RoutedSpec]] = {}
_FILES: "OrderedDict[tuple, _Loaded]" = OrderedDict()
_SEEN_TRIGGERS: set[str] = set()         # every routing trigger of a routed file this process applied


def routed_spec(path: str) -> Optional[RoutedSpec]:
    """The routing table when ``path`` is a routed-lokr file, else None (header only, cached per file version)."""
    if not str(path).lower().endswith((".safetensors", ".sft")) or not os.path.isfile(path):
        return None
    stamp = _stamp(path)
    with _LOCK:
        if stamp in _SPECS:
            return _SPECS[stamp]
    meta = read_safetensors_metadata(path)
    spec = parse_spec(meta) if is_routed_metadata(meta) else None
    with _LOCK:
        _SPECS[stamp] = spec
    return spec


def load_routed(path: str, *, register_triggers: bool = True) -> _Loaded:
    """The routed file's tensors (one shared LRU of ``_CACHE_SIZE`` files for every node in the process)."""
    stamp = _stamp(path)
    with _LOCK:
        hit = _FILES.get(stamp)
        if hit is not None:
            _FILES.move_to_end(stamp)
            if register_triggers and hit.spec.strip_trigger:     # cached earlier by a card load that did not register
                _SEEN_TRIGGERS.update(hit.spec.triggers)
            return hit
    comfy_utils = importlib.import_module("comfy.utils")
    tensors, metadata = comfy_utils.load_torch_file(path, safe_load=True, return_metadata=True)
    metadata = dict(metadata or {})
    loaded = _Loaded(stamp, tensors, metadata, parse_spec(metadata))
    with _LOCK:
        _FILES[stamp] = loaded
        _FILES.move_to_end(stamp)
        while len(_FILES) > _CACHE_SIZE:
            _FILES.popitem(last=False)
        if register_triggers and loaded.spec.strip_trigger:        # a file that keeps its trigger (packed independent LoRAs) was trained on it
            _SEEN_TRIGGERS.update(loaded.spec.triggers)
    return loaded


def clear_routed_cache() -> None:
    """Drop cached routed files (models patched from them keep their own references)."""
    with _LOCK:
        _FILES.clear()


class RoutedLokrFiles:
    """Kept for callers/tests: thin access to the shared, process-wide routed-file cache."""

    def spec_for(self, path: str) -> Optional[RoutedSpec]:
        return routed_spec(path)

    def load(self, path: str, register_triggers: bool = True) -> _Loaded:
        return load_routed(path, register_triggers=register_triggers)


_UNLOAD_HOOK_MARK = "_aistudio_releases_routed_lokr_cache"


def install_unload_release_hook(management: Any = None) -> bool:
    """Make ComfyUI's ``unload_all_models`` (``/free``, OOM recovery) also drop the routed-file cache. Idempotent."""
    if management is None:
        try:
            import comfy.model_management as management
        except Exception:
            return False
    original = getattr(management, "unload_all_models", None)
    if not callable(original) or getattr(original, _UNLOAD_HOOK_MARK, False):
        return False

    @functools.wraps(original)
    def unload_all_models(*args, **kwargs):
        try:
            return original(*args, **kwargs)
        finally:
            clear_routed_cache()

    for mark in dir(original):                 # keep other packs' hook marks visible on the wrapper
        if mark.startswith("_aistudio_releases_"):
            setattr(unload_all_models, mark, True)
    setattr(unload_all_models, _UNLOAD_HOOK_MARK, True)
    management.unload_all_models = unload_all_models
    return True


def strip_seen_triggers(text: str) -> str:
    """``text`` without the routing triggers of any routed file applied in this process — for prompts encoded
    outside the LoRA stack (Hires override, SAM3 detailer): those words were never encoded in training."""
    with _LOCK:
        triggers = sorted(_SEEN_TRIGGERS)
    return strip_triggers(text, triggers) if triggers and text else text


# ----------------------------------------------------------------------------------------------- patching

def _block_count(names: Iterable[str]) -> int:
    blocks = [int(m.group(1)) for m in (_BLOCK_RE.match(n) for n in names) if m]
    return (max(blocks) + 1) if blocks else 0


def build_patches(model, tensors: dict, spec: RoutedSpec, weights, metadata: Optional[dict] = None,
                  strength: float = 1.0, shared_scale: float = 1.0, magnitude: Optional[tuple] = None) -> dict:
    """``{model_key: part}`` for every routed module, ``part = (strength, shared, experts, dora_scale)`` (one part of a
    RoutedLokrAdapter) plus ``magnitude`` = ``(shared_magnitude, magnitude_factor)`` when given; the model must be the
    file's base layout."""
    comfy_lora = importlib.import_module("comfy.lora")
    key_map = comfy_lora.model_lora_keys_unet(model.model, {})
    state = model.model.state_dict()
    modules = module_names(tensors.keys())
    base_name = str((metadata or {}).get("ss_sd_model_name", "") or "")
    hint = f" (trained on {base_name})" if base_name else ""
    file_blocks = _block_count(modules)
    model_blocks = _block_count(k for k in key_map if isinstance(k, str))
    if file_blocks and model_blocks and file_blocks != model_blocks:
        raise RoutedLokrError(
            f"this model has {model_blocks} blocks, the routed-lokr file was trained on a {file_blocks}-block model"
            f"{hint}; it cannot be used here — 다른 베이스 모델용 파일입니다"
        )
    patches: dict = {}
    missing: list[str] = []
    for module in modules:
        target = key_map.get(module)
        if target is None or target not in state:
            missing.append(module)
            continue
        plan = module_plan(tensors, module, spec, weights, shared_scale=shared_scale)
        want = tuple(int(d) for d in state[target].shape)
        for branch in (plan[0], *(b for _c, b, _r in plan[1])):
            if branch_shape(branch) != want:
                raise RoutedLokrError(f"{module}: factor shape {branch_shape(branch)} does not match the model weight {want}{hint}")
        if plan[2] is not None and int(plan[2].shape[0]) != want[0]:
            raise RoutedLokrError(f"{module}.dora_scale has {int(plan[2].shape[0])} rows, the model weight has {want[0]}")
        patches[target] = (float(strength), *plan) + ((tuple(float(v) for v in magnitude),) if magnitude else ())
    if missing:
        raise RoutedLokrError(
            f"{len(missing)} routed-lokr modules have no matching weight in this model (e.g. {missing[:3]}){hint}; "
            "the file was trained for a different base model — 다른 베이스 모델용 파일입니다"
        )
    if not patches:
        raise RoutedLokrError("routed-lokr file has no modules")
    return patches


def _routed_entry(entries) -> Optional[int]:
    for index, entry in enumerate(entries or ()):
        if getattr(entry[1], "name", None) == ROUTED_ADAPTER_NAME:
            return index
    return None


def apply_routed(model, tensors: dict, spec: RoutedSpec, weights, strength: float, metadata: Optional[dict] = None,
                 *, first: bool = True, shared_scale: float = 1.0, magnitude: Optional[tuple] = None):
    """A clone of ``model`` with the routed LoRA applied at ``strength``; ``model`` itself is untouched.

    A key that already has a routed adapter (another routed file) gets this file as one more part of that same adapter,
    so both are computed from the same weight and summed.  A new adapter goes to the front of the key's list when
    ``first`` (its DoRA then sees the weight before any LoRA already on the MODEL), else to the end (the LoRA stack
    applies routed files before its other tags, so the end is right after the entries the MODEL came with).
    The patch strength is 1.0; each part carries its own strength.
    """
    if float(strength) == 0.0:
        return model
    parts = build_patches(model, tensors, spec, weights, metadata, strength, shared_scale, magnitude)
    adapter = adapter_class()
    patched = model.clone()
    fresh: dict = {}
    merged = 0
    for key, part in parts.items():
        entries = patched.patches.get(key)
        index = _routed_entry(entries)
        if index is None:
            fresh[key] = adapter(set(), (part,))
            continue
        old = entries[index]
        entries = list(entries)
        entries[index] = (old[0], adapter(set(), tuple(old[1].weights) + (part,)), *old[2:])
        patched.patches[key] = entries
        merged += 1
    if fresh:
        accepted = patched.add_patches(fresh, 1.0)
        if len(accepted) != len(fresh):
            raise RoutedLokrError(f"ComfyUI accepted {len(accepted)} of {len(fresh)} routed-lokr patches")
        if first:
            for key in accepted:
                entries = patched.patches[key]
                entries.insert(0, entries.pop())
            from .studio_lora_phases import shift_step_plan

            shift_step_plan(patched, accepted)     # a LoRA stack's step ranges (1.30.0): its positions move along
    if merged:
        import uuid

        patched.patches_uuid = uuid.uuid4()        # changed entries without add_patches: weights must be redone
    return patched


@dataclass(frozen=True)
class RoutedResult:
    model: Any
    text: str
    description: str


def _selection_source(position: Optional[float], expert: Optional[int]) -> str:
    if position is not None:
        return "era position"
    if expert is not None:
        return "shared only" if int(expert) < 0 else "expert index"
    return "trigger"


def route_and_apply(model, path: str, text: str, strength: float, *, position: Optional[float] = None,
                    expert: Optional[int] = None, route_text: Optional[str] = None,
                    files: Optional[RoutedLokrFiles] = None, first: bool = True,
                    shared_scale: float = 1.0, norm_mode: Optional[str] = None, norm_limit: float = 1.0,
                    shared_mode: str = "auto", shared_strength: float = 1.0,
                    keep: frozenset = frozenset()) -> RoutedResult:
    """Pick the expert (explicit position/expert, else the trigger in ``route_text`` — default ``text``), remove the
    file's triggers from ``text``, patch the model.

    ``norm_mode`` None (the LoRA stack): several triggers blend with coefficients summing to 1 and ``shared_scale``
    scales only the shared adapter's branch (1 = as trained).  ``norm_mode`` l2 / l1 / off (the node, pack 1.25.0):
    the weights as written, capped at ``norm_limit``; ``shared_mode`` / ``shared_strength`` set the shared adapter's
    factor, which also moves the DoRA magnitude toward the base weight's norm (``routed_lokr_weights``).  When nothing
    is left to apply (every trigger <= 0 with the automatic shared factor) the model comes back unpatched.  The node
    removes triggers only before the file's first separator, like the trainer (``parse_caption_trigger``); the stack
    removes them everywhere (1.22.0).

    An explicit ``position``/``expert`` wins over a trigger; the trigger is still removed so it never reaches the
    text encoder (training never encoded it).  ``route_text`` lets a stack route several files on the original prompt
    while their triggers are removed cumulatively.  ``keep`` (the stack path only) = triggers a packed card file uses:
    they stay in ``text``.
    """
    loaded = (files or RoutedLokrFiles()).load(path)
    spec = loaded.spec
    name = os.path.basename(path)
    source = text if route_text is None else route_text
    capped = norm_mode is not None
    route: Route = route_prompt(source, spec, normalize=not capped)
    for missed in unrecognized_triggers(source, spec):
        LOGGER.warning("routed-lokr %s: '%s' is written in a form that does not select an expert (case, brackets other "
                       "than (t) / (t:w), BREAK or after '%s'); write it as its own comma-separated word",
                       name, missed, spec.separator)
    if position is not None or expert is not None:
        weights = selection_weights(spec, expert=expert, position=position)
        matched = bool(weights)
        if route.trigger is not None:
            LOGGER.warning("routed-lokr %s: '%s' in the prompt is ignored, the tag/node selection wins", name, route.trigger)
    else:
        weights = route.weights               # one trigger: that expert; several: a blend
        matched = route.matched
        if len(weights) > 1:
            LOGGER.warning("routed-lokr %s: several triggers (%s) blend their experts — a mix training never saw",
                           name, ", ".join(spec.triggers[e] for e, _w in weights))
    if not capped:
        stripped = (strip_triggers(text, [t for t in spec.triggers if t not in keep], spec.separator)
                    if spec.strip_trigger else text)
        description = describe_selection(spec, weights)
        if float(shared_scale) != 1.0:
            description += f", shared {float(shared_scale):g}"
        LOGGER.info("routed-lokr %s: %s, strength %g", name, description, float(strength))
        patched = apply_routed(model, loaded.tensors, spec, weights, strength, loaded.metadata, first=first,
                               shared_scale=float(shared_scale))
        return RoutedResult(patched, stripped, description)
    stripped = (route if route_text is None else route_prompt(text, spec, normalize=False)).text
    resolved = resolve_weights(weights, matched=matched, norm_mode=norm_mode, norm_limit=norm_limit,
                               shared_mode=shared_mode, shared_strength=shared_strength)
    description = describe_resolved(spec.triggers, _selection_source(position, expert), weights, resolved,
                                    matched=matched, norm_mode=norm_mode, norm_limit=norm_limit)
    LOGGER.info("routed-lokr %s: %s, strength %g", name, description, float(strength))
    if resolved.off:
        return RoutedResult(model, stripped, description)
    magnitude = None
    if resolved.shared != 1.0 or resolved.magnitude_factor != 1.0:
        magnitude = (resolved.shared, resolved.magnitude_factor)
    patched = apply_routed(model, loaded.tensors, spec, resolved.coefs, strength, loaded.metadata, first=first,
                           shared_scale=resolved.shared, magnitude=magnitude)
    return RoutedResult(patched, stripped, description)


def apply_card(model, path: str, text: str, strength: float, card, *, keep: frozenset = frozenset(),
               files: Optional[RoutedLokrFiles] = None) -> RoutedResult:
    """Apply a routed file exactly as the panel's Routed LoRA card computed it (``card`` = parsed ``rc=1`` tag options).

    The numbers are final: no routing from the prompt, no cap, no automatic shared factor.  The file's triggers are
    removed from ``text`` when it strips them, except those in ``keep`` (triggers a packed file also uses).  The file
    is not added to the seen-trigger set: the card owns which triggers stay in the prompt."""
    loaded = (files or RoutedLokrFiles()).load(path, register_triggers=False)
    spec = loaded.spec
    name = os.path.basename(path)
    for index, _coef in card.coefs:
        if not 0 <= int(index) < spec.num_experts:
            raise RoutedLokrError(f"{name}: card expert e{index} is outside 0..{spec.num_experts - 1}")
    stripped = text
    if spec.strip_trigger:
        stripped = strip_triggers(text, [t for t in spec.triggers if t not in keep], spec.separator)
    experts = ", ".join(f"{spec.triggers[k]} {c:g}" for k, c in card.coefs) or "no expert"
    description = f"card {experts}, shared {card.shared:g}"
    LOGGER.info("routed-lokr %s: %s, strength %g", name, description, float(strength))
    patched = apply_routed(model, loaded.tensors, spec, card.coefs, strength, loaded.metadata, first=False,
                           shared_scale=card.shared, magnitude=(card.shared, card.magnitude_factor))
    return RoutedResult(patched, stripped, description)


# ----------------------------------------------------------------------------------------------- node

_MODES = ("trigger in text", "shared only", "expert index", "era position")


class AIStudioRoutedLora:
    """One routed-lokr file: shared adapter + the expert chosen by trigger word, index or era position."""

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "model": ("MODEL",),
                "lora_name": (filename_choices("loras"),),
                "strength": ("FLOAT", {"default": 1.0, "min": -4.0, "max": 4.0, "step": 0.01}),
                "mode": (list(_MODES), {"default": _MODES[0]}),
                "expert_index": ("INT", {"default": 0, "min": 0, "max": 63}),
                "era_position": ("FLOAT", {"default": 1.0, "min": 1.0, "max": 64.0, "step": 0.05}),
                "text": ("STRING", {"multiline": True, "default": ""}),
            },
            "optional": {
                # used when shared_mode is manual (1 = as trained)
                "shared_strength": ("FLOAT", {"default": 1.0, "min": 0.0, "max": 2.0, "step": 0.05,
                                              "tooltip": "Shared adapter factor when shared_mode is manual (1 = as trained)"}),
                # 1.25.0, after the old widgets so saved workflows keep their widget order
                "norm_mode": (list(NORM_MODES), {"default": NORM_MODES[0], "tooltip": (
                    "Cap on the trigger weights: l2 = sqrt(sum w^2), l1 = sum w, off = as written. Under the cap the "
                    "weights stay as written; over it they shrink and keep their ratios")}),
                "norm_limit": ("FLOAT", {"default": 1.0, "min": 0.05, "max": 4.0, "step": 0.05,
                                         "tooltip": "The cap for norm_mode (1 = one artist at full strength)"}),
                "shared_mode": (list(SHARED_MODES), {"default": SHARED_MODES[0], "tooltip": (
                    "auto: 1 with no trigger, 0 when every trigger is <= 0, else min(1, sum of the experts); "
                    "fixed_1: always 1; manual: shared_strength. Moves the DoRA magnitude toward the base weight too")}),
            },
        }

    RETURN_TYPES = ("MODEL", "STRING", "STRING")
    RETURN_NAMES = ("model", "text", "selection")
    FUNCTION = "apply"
    CATEGORY = CATEGORY
    DESCRIPTION = (
        "Applies a routed-lokr LoRA (one file, shared + per-era/artist experts) without baking. 'trigger in text' picks "
        "the experts from their trigger words, (@artist:0.5) = that artist at 0.5, and returns the text without them; "
        "wire that text to the prompt encoder. norm_mode/norm_limit cap the weights (ratios kept). "
        "'era position' runs 1..(number of era experts) between neighbouring eras."
    )

    def apply(self, model, lora_name, strength, mode, expert_index, era_position, text, shared_strength=1.0,
              norm_mode=NORM_MODES[0], norm_limit=1.0, shared_mode=SHARED_MODES[0]):
        path = lora_path(lora_name)
        if routed_spec(path) is None:
            raise RoutedLokrError(f"{lora_name} is not a routed-lokr file; use a normal LoRA loader")
        kwargs: dict = {}
        if mode == "shared only":
            kwargs["expert"] = -1
        elif mode == "expert index":
            kwargs["expert"] = int(expert_index)
        elif mode == "era position":
            kwargs["position"] = float(era_position)
        result = route_and_apply(model, path, text, strength, norm_mode=str(norm_mode), norm_limit=float(norm_limit),
                                 shared_mode=str(shared_mode), shared_strength=float(shared_strength), **kwargs)
        return (result.model, result.text, result.description)


NODE_CLASS_MAPPINGS = {"AIStudioRoutedLora": AIStudioRoutedLora}
NODE_DISPLAY_NAME_MAPPINGS = {"AIStudioRoutedLora": "AI Studio Routed LoRA (era experts)"}

__all__ = [
    "AIStudioRoutedLora", "NODE_CLASS_MAPPINGS", "NODE_DISPLAY_NAME_MAPPINGS", "RoutedLokrFiles", "RoutedResult",
    "adapter_class", "apply_routed", "build_patches", "clear_routed_cache", "install_unload_release_hook", "load_routed",
    "lora_path", "route_and_apply", "routed_spec", "strip_seen_triggers",
]
