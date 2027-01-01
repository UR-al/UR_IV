"""Isolated H3 Motion Booster inference; never modifies base model weights."""
import logging
import math
import os

import torch
import torch.nn.functional as F
import comfy.lora
import comfy.lora_convert
import comfy.utils
from comfy.patcher_extension import PatcherInjection
from comfy.weight_adapter import BypassInjectionManager
from comfy.weight_adapter.lora import LoRAAdapter
import folder_paths

LORA_NAME = "H3_Motion_BoosterV2.safetensors"


def mlp_forward(module, x):
    # H3's fused linear_input_act reads fc2.weight directly, bypassing its
    # forward method. Use ordinary module calls ONLY on this injected clone
    # so the fc2 adapter is actually evaluated; each base linear stays quantized.
    gate, up = module.fc1(x).chunk(2, dim=-1)
    return module.fc2(F.silu(gate) * up)


def build_injection(model, loaded, strength):
    manager = BypassInjectionManager()
    mlps = {}
    for key, adapter in loaded.items():
        if not isinstance(key, str) or not key.endswith('.weight') or not isinstance(adapter, LoRAAdapter):
            raise ValueError("Motion Booster: unsupported adapter; no partial application allowed")
        up, down, alpha, mid, dora, reshape = adapter.weights
        if up.ndim != 2 or down.ndim != 2 or any(v is not None for v in (mid, dora, reshape)):
            raise ValueError("Motion Booster requires plain linear LoRA adapters")
        module = model.get_submodule(key[:-7])
        # ComfyUI MixedPrecisionOps.Linear inherits nn.Module, not nn.Linear.
        # Validate its logical dimensions, not inheritance or packed storage.
        dimensions = (getattr(module, 'out_features', None), getattr(module, 'in_features', None))
        expected = (up.shape[0], down.shape[1])
        if not isinstance(module, torch.nn.Module) or dimensions != expected or up.shape[1] != down.shape[0]:
            raise ValueError(f"Motion Booster layer shape mismatch: {key}: model={dimensions}, LoRA={expected}, ranks={up.shape[1]}/{down.shape[0]}")
        manager.add_adapter(key, adapter, strength)
        if key.endswith('mlp.fc2.weight'):
            parent = model.get_submodule(key[:-len('.fc2.weight')])
            mlps[id(parent)] = parent
    manager.create_injections(model)
    if not loaded or manager.get_hook_count() != len(loaded):
        raise ValueError("Motion Booster: not all adapters could be attached")
    originals = []

    def eject(patcher):
        for module, had_forward, forward in reversed(originals):
            if had_forward:
                module.forward = forward
            else:
                del module.forward
        originals.clear()
        for hook in reversed(manager.hooks):
            hook.eject()
            hook._move_adapter_weights_to_device(torch.device('cpu'))

    def inject(patcher):
        try:
            for hook in manager.hooks:
                hook.inject()
            for module in mlps.values():
                originals.append((module, 'forward' in module.__dict__, module.forward))
                module.forward = lambda x, m=module: mlp_forward(m, x)
        except Exception:
            eject(patcher)
            raise

    return PatcherInjection(inject=inject, eject=eject)


def stack_injections(injections):
    """Nested forward wrappers must be removed in reverse application order."""
    active = []

    def eject(patcher):
        while active:
            active.pop().eject(patcher)

    def inject(patcher):
        if active:
            return
        try:
            for injection in injections:
                injection.inject(patcher)
                active.append(injection)
        except Exception:
            eject(patcher)
            raise

    return PatcherInjection(inject=inject, eject=eject)


class GemmaH3MotionBooster:
    @classmethod
    def INPUT_TYPES(cls):
        return {'required': {'model': ('MODEL',), 'strength': ('FLOAT', {'default': 0.7, 'min': 0, 'max': 2, 'step': 0.05})}}

    RETURN_TYPES = ('MODEL',)
    FUNCTION = 'apply'
    CATEGORY = 'GemmaStudio/video'

    def apply(self, model, strength=0.7):
        strength = float(strength)
        if not math.isfinite(strength) or not 0 <= strength <= 2:
            raise ValueError('Motion Booster strength must be between 0 and 2')
        if strength == 0:
            return (model,)
        filename = folder_paths.get_full_path_or_raise('loras', LORA_NAME)
        # Cache CPU file data, not patched full-size weights or GPU model copies.
        signature = (filename, os.stat(filename).st_mtime_ns, os.stat(filename).st_size)
        if getattr(self, '_signature', None) != signature:
            self._lora = comfy.utils.load_torch_file(filename, safe_load=True)
            self._signature = signature
        key_map = comfy.lora.model_lora_keys_unet(model.model, {})
        converted = comfy.lora_convert.convert_lora(self._lora)
        loaded = comfy.lora.load_lora(converted, key_map, log_missing=False)
        recognized = set().union(*(a.loaded_keys for a in loaded.values() if isinstance(a, LoRAAdapter)))
        if set(converted) - recognized:
            raise ValueError('Motion Booster file has unmatched weights; refusing partial application')
        patched = model.clone()
        # Turbo may already wrap the same linear layers. Keep its wrappers and
        # unwind Booster before Turbo; ComfyUI otherwise ejects in insertion order.
        inherited = [inj for group in patched.injections.values() for inj in group]
        patched.injections = {}
        inherited.append(build_injection(patched.model, loaded, strength))
        patched.set_injections('gemma_h3_motion_booster', [stack_injections(inherited)])
        logging.info('Motion Booster: %d low-rank adapters, strength %.2f; base weights unchanged', len(loaded), strength)
        return (patched,)


NODE_CLASS_MAPPINGS = {'GemmaH3MotionBooster': GemmaH3MotionBooster}
NODE_DISPLAY_NAME_MAPPINGS = {'GemmaH3MotionBooster': 'H3 Motion Booster (isolated)'}
