"""MOSS-Image in FP16 (pack 1.39.0): the loader a run gets in place of ComfyUI's while the panel's FP16 switch is on.

A GeForce runs bf16 matrix products at half the peak speed of fp16 ones with fp16 accumulation, and fp16 rounds eight times
finer. ComfyUI loads MOSS-Image in bf16 all the same, as its residual stream comes within a few percent of fp16's largest
number (62,000 of 65,504 at 1024x1024, KBlueLeaf/MOSS-Image-FP16-fixed). Under the fp32 stream (``AIStudioMossStream``)
only the blocks' own products are fp16, and those stay near 1,300. ``studio_state.effective_moss_fp16`` therefore allows it
under that stream alone, and not beside a reference or a control picture: their own pass runs outside it.

The weights are fp16 too, not just the arithmetic: a LoRA is merged into them, and bf16 weights would round it away.
The prompt gets the node when it is queued (``studio_logic.js loadFp16``), so a workflow saved before 1.39.0 has it as well.
"""
from __future__ import annotations

import importlib

from .compat import filename_choices, folder_paths_module, require_torch
from .moss_lora_layout import is_moss_model

CATEGORY = "AI Studio/모델"
FOLDER = "diffusion_models"
APPLY_MODEL_WRAPPERS = "apply_model"  # comfy.patcher_extension.WrappersMP.APPLY_MODEL
PRODUCTS_KEY = "ai_studio_moss_fp16_products"
ACCUMULATION = "allow_fp16_accumulation"  # torch.backends.cuda.matmul, from torch 2.7
PRECISION_KEY = "MOSS precision"  # the infotext: an image without it was made in bf16
FP16 = "fp16"


def moss_fp16_infotext(runs: bool) -> dict[str, str]:
    return {PRECISION_KEY: FP16} if runs else {}


def read_moss_fp16(params: dict) -> bool:
    return params.get(PRECISION_KEY) == FP16


def fp16_products(executor, *args, **kwargs):
    """One model call with torch's fp16 accumulation, every linear running its own forward.

    With that setting on, ComfyUI hands each block's ``ffn_down`` to comfy_kitchen's fp16 product instead, and torch.compile cannot trace
    that one: a run with a compile node stopped (comfy_kitchen 0.2.42). ``comfy_force_forward`` is ComfyUI's own mark for a linear to
    leave alone; bf16 runs are like that anyway. The setting is the whole process's and the modules are every clone's: both go back.
    """
    matmul = require_torch().backends.cuda.matmul
    switch_on = getattr(matmul, ACCUMULATION, None) is False  # True: started with --fast fp16_accumulation; None: a torch without it
    linears = [module for module in executor.class_obj.diffusion_model.modules() if getattr(module, "comfy_force_forward", None) is False]
    try:
        for linear in linears:
            linear.comfy_force_forward = True
        if switch_on:
            setattr(matmul, ACCUMULATION, True)
        return executor(*args, **kwargs)
    finally:
        for linear in linears:
            linear.comfy_force_forward = False
        if switch_on:
            setattr(matmul, ACCUMULATION, False)


def load_moss_fp16(path: str):
    """The MODEL of a MOSS-Image file in fp16; a quantized file, or another model, as ComfyUI loads it."""
    sd = importlib.import_module("comfy.sd")
    model = sd.load_diffusion_model(path, model_options={"dtype": require_torch().float16})
    if not is_moss_model(model) or model.model.model_config.quant_config is not None:
        return sd.load_diffusion_model(path)
    model.add_wrapper_with_key(APPLY_MODEL_WRAPPERS, PRODUCTS_KEY, fp16_products)
    return model


class AIStudioMossFP16Loader:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"unet_name": (filename_choices(FOLDER),)}}

    RETURN_TYPES = ("MODEL",)
    FUNCTION = "load"
    CATEGORY = CATEGORY
    DESCRIPTION = ("Loads a MOSS-Image file in fp16 with fp16 accumulation: faster on a GeForce than bf16 and closer to fp32. "
                   "Only under the fp32 stream (AI Studio MOSS fp32 Stream), and without reference pictures.")

    def load(self, unet_name):
        return (load_moss_fp16(folder_paths_module().get_full_path_or_raise(FOLDER, unet_name)),)


NODE_CLASS_MAPPINGS = {"AIStudioMossFP16Loader": AIStudioMossFP16Loader}
NODE_DISPLAY_NAME_MAPPINGS = {"AIStudioMossFP16Loader": "AI Studio MOSS FP16 Loader"}
