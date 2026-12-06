"""PDMD 4-NFE LoRA (diffusers MiniMax-H3 naming) applied to ComfyUI's native H3 model."""
import logging
import os

import torch
import comfy.lora
import comfy.utils
import folder_paths

LORA_NAME = "minimax_h3_pdmd_4nfe_lora_bf16.safetensors"
QKV = {"to_q": 0, "to_k": 1, "to_v": 2}


def convert(lora):
    """Rename diffusers keys to ComfyUI H3 modules. q/k/v stay separate and are
    patched into slices of the fused qkv_proj; fc1 halves are swapped back because
    the diffusers converter stores swiglu as [value; gate] while ComfyUI uses [gate; value]."""
    converted, key_map = {}, {}
    for key, weight in lora.items():
        name = key.removeprefix("transformer.")
        name = name.replace("token_refiner.refiner_blocks.", "token_refiner.blocks.", 1)
        name = name.replace("transformer_blocks.", "blocks.", 1)
        name = name.replace(".attn.to_out.0.", ".attn.out_proj.").replace(".ff.net.0.proj.", ".mlp.fc1.").replace(".ff.net.2.", ".mlp.fc2.")
        module, suffix = name.rsplit(".lora_", 1)
        if module.endswith(".mlp.fc1") and suffix == "B.weight":
            weight = torch.cat(weight.chunk(2, dim=0)[::-1], dim=0)
        converted[name] = weight
        parent, leaf = module.rsplit(".", 1)
        if leaf in QKV:
            if suffix == "B.weight":
                size = weight.shape[0]
                key_map[module] = ("diffusion_model.{}.qkv_proj.weight".format(parent), (0, QKV[leaf] * size, size))
        else:
            key_map[module] = "diffusion_model.{}.weight".format(module)
    return converted, key_map


class GemmaH3PDMDLoRA:
    @classmethod
    def INPUT_TYPES(cls):
        return {'required': {'model': ('MODEL',), 'strength': ('FLOAT', {'default': 1.0, 'min': 0, 'max': 2, 'step': 0.05})}}

    RETURN_TYPES = ('MODEL',)
    FUNCTION = 'apply'
    CATEGORY = 'GemmaStudio/video'

    def apply(self, model, strength=1.0):
        filename = folder_paths.get_full_path_or_raise('loras', LORA_NAME)
        signature = (filename, os.stat(filename).st_mtime_ns, os.stat(filename).st_size)
        if getattr(self, '_signature', None) != signature:
            self._converted, self._key_map = convert(comfy.utils.load_torch_file(filename, safe_load=True))
            self._signature = signature
        loaded = comfy.lora.load_lora(self._converted, self._key_map, log_missing=False)
        if len(loaded) != len(self._key_map):
            raise ValueError('PDMD LoRA: {} of {} layers matched; refusing partial application'.format(len(loaded), len(self._key_map)))
        patched = model.clone()
        applied = patched.add_patches(loaded, float(strength))
        if len(applied) != len(loaded):
            raise ValueError('PDMD LoRA: model accepted {} of {} layers; refusing partial application'.format(len(applied), len(loaded)))
        logging.info('PDMD LoRA: %d layers patched, strength %.2f', len(applied), strength)
        return (patched,)


NODE_CLASS_MAPPINGS = {'GemmaH3PDMDLoRA': GemmaH3PDMDLoRA}
NODE_DISPLAY_NAME_MAPPINGS = {'GemmaH3PDMDLoRA': 'H3 PDMD 4-step LoRA'}
