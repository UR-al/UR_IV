"""Studio nodes over optional third-party packs: MOSS-Image's fp32 stream, the references of Anima (two), MOSS and Krea2.

The packs stay separate installs with their own licences and updates, and their weights are never bundled. A node here
only dispatches: a missing pack stops the run that needed it with ``compat.MissingComfyProvider``'s message, and the
panel greys the switch (``web/ai_studio/reference_view.js``). Off, each of these is bypassed in the graph (R7).

The MOSS node also carries MOSS-Image's layer skip (pack 1.20.0), which needs no other pack: ``moss_layer_skip``, or in
its place standard SLG (1.31.0): ``moss_standard_slg``; and it keeps the stream's fp32 text blocks away from backends that
refuse fp32 (1.30.1): ``moss_fp32_text_attention``.
"""
from __future__ import annotations

import importlib
import json
import sys

from .compat import clone_model, filename_choices, folder_paths_module, invoke_provider, provider_class, require_torch
from .guidance_common import ASYM_REFERENCE_KEY
from .moss_lora_layout import is_moss_model
from .moss_spectrum import SpectrumSettings, apply_moss_spectrum, is_moss_model as has_moss_head
from .reference_layout import adapter_for_model
from .snapref_style import BRANCH_MODES as SNAPREF_BRANCH_MODES, adapter_modes, balance_images, mode_error
from .studio_nodes import scheduled_encode
from .studio_moss_reference import (MOSS_BACKGROUNDS, MOSS_REFERENCE_DEFAULT, MOSS_REFERENCE_METHOD, guard_moss_read,
                                    moss_reference)
from .studio_moss_slg import (MOSS_SKIP_LAYER, MOSS_SLG_DEFAULT, MOSS_SLG_MODES, MOSS_SLG_SCALE_MAX, SLG_PASS_KEY, layers_text,
                              parse_layers)
from .studio_moss_spectrum import MOSS_SPECTRUM_DEFAULT, MOSS_SPECTRUM_FLEX_MAX
from .studio_state import (ATTENTION_MODES, KREA2_POSITIONS, REFERENCE_CORRECTIONS, REFERENCE_LAYOUTS,
                           REFERENCE_METHODS, REFERENCE_MODES)

CATEGORY = "AI Studio/모델"
TE_TYPES = ("stable_diffusion", "moss_image", "krea2")
SPLIT_WRAPPER_KEY = "ai_studio_snapref_split"
TEXT_ATTENTION_WRAPPER_KEY = "ai_studio_moss_fp32_text"
APPLY_MODEL_WRAPPERS = "apply_model"  # comfy.patcher_extension.WrappersMP.APPLY_MODEL
ATTENTION_MODULE = "comfy.ldm.modules.attention"
ATTENTION_OVERRIDE = "optimized_attention_override"  # transformer_options: the attention of a call (``wrap_attn``)
HALF_ONLY_ATTENTION = ("sage", "flash")  # take fp16 / bf16 alone: an fp32 call logs an error, then runs PyTorch's
DIFFUSION_MODEL_WRAPPERS = "diffusion_model"  # comfy.patcher_extension.WrappersMP.DIFFUSION_MODEL
KREA2_LATENT_CHANNELS = 16
KREA2_LATENT_SCALE = 8
KREA2_NEGATIVE_GROUNDING = 768  # both of the packs' example workflows ground the empty negative at 768
DIT_PATCHES = "dit"  # transformer_options["patches_replace"] name MOSS-Image's forward reads
SINGLE_BLOCK = "single_block"
UNCOND = 1  # the negative's flag in transformer_options["cond_or_uncond"] (comfy.samplers.calc_cond_batch)
SKIP_ROWS_SEEN = "ai_studio_uncond_skip_rows"  # transformer_options, per block: rows of this forward its skip has seen


def _read_moss_te(path):
    """The Qwen3.5 weights under the prefixes core's detection reads; the moss-image node's single file has bare ones."""
    utils = importlib.import_module("comfy.utils")
    state, metadata = utils.load_torch_file(path, safe_load=True, return_metadata=True)
    state, _ = utils.convert_old_quants(state, model_prefix="", metadata=metadata)
    return utils.state_dict_prefix_replace(state, {"language_model.": "model.language_model.", "visual.": "model.visual."})


def load_moss_te(path, disable_dynamic=False):
    sd = importlib.import_module("comfy.sd")
    clip = sd.load_text_encoder_state_dicts(
        [_read_moss_te(path)], embedding_directory=folder_paths_module().get_folder_paths("embeddings"),
        clip_type=sd.CLIPType.MOSS_IMAGE, disable_dynamic=disable_dynamic)
    clip.patcher.cached_patcher_init = (load_moss_te_patcher, (path,))  # how dynamic VRAM rebuilds it after eviction
    return clip


def load_moss_te_patcher(path, disable_dynamic=False):
    return load_moss_te(path, disable_dynamic).patcher


class AIStudioTextEncoderLoader:
    """``CLIPLoader`` of the studio's families, which also reads a MOSS text encoder saved with bare key prefixes."""

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"clip_name": (filename_choices("text_encoders"),), "type": (list(TE_TYPES),)}}

    RETURN_TYPES = ("CLIP",)
    FUNCTION = "load"
    CATEGORY = CATEGORY
    DESCRIPTION = "Loads a text encoder for Anima, MOSS-Image or Krea2."

    def load(self, clip_name, type="stable_diffusion"):
        if type != "moss_image":
            return invoke_provider("CLIPLoader", method="load_clip", feature="Text encoder", args=(clip_name, type))[:1]
        return (load_moss_te(folder_paths_module().get_full_path_or_raise("text_encoders", clip_name)),)


def _fp32_to_pytorch(function, pytorch):
    """``function`` for the dtypes it takes; an fp32 call (MOSS's text blocks under the stream) is ``pytorch``'s."""
    fp32 = require_torch().float32

    def attention(q, *args, **kwargs):
        return (pytorch if q.dtype == fp32 else function)(q, *args, **kwargs)

    return attention


class AIStudioAttention:
    """The attention function of this MODEL, for every pass after it; ``launch`` keeps what ComfyUI was started with."""

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"model": ("MODEL",), "mode": (list(ATTENTION_MODES),)}}

    RETURN_TYPES = ("MODEL",)
    FUNCTION = "patch"
    CATEGORY = CATEGORY
    DESCRIPTION = "Picks the attention backend without restarting ComfyUI (launch = ComfyUI's own)."

    def patch(self, model, mode):
        if mode == "launch":
            return (model,)
        known = importlib.import_module(ATTENTION_MODULE).get_attention_function
        function = known(mode, None)
        if function is None:
            raise ValueError(f"Attention backend {mode} is not available in this ComfyUI.")
        if mode in HALF_ONLY_ATTENTION:
            function = _fp32_to_pytorch(function, known("pytorch"))
        patched = model.clone()
        patched.set_model_optimized_attention(function)
        return (patched,)


def _dit_replace(model, key):
    """The block replace a MODEL already carries under ``key``, else None."""
    options = getattr(model, "model_options", None) or {}
    return (((options.get("transformer_options") or {}).get("patches_replace") or {}).get(DIT_PATCHES) or {}).get(key)


def _rows_in_batch(options, conds, count, layer):
    """``(rows per cond, first row)`` of a block call with ``count`` rows, in the batch its ``cond_or_uncond`` describes.

    ComfyUI's own DiT runs the block once for the whole batch. The moss-image loader's DiT and MOSS-Toolkit's reference
    pass run it one sample at a time with the whole batch's flags: ``sigmas`` (one per row of a cond) gives the batch's
    size, and the rows that went before are counted in the options, the forward's own copy.
    """
    shape = getattr(options.get("sigmas"), "shape", None)
    total = int(shape[0]) * conds if shape else 0
    if count < total:
        seen = (SKIP_ROWS_SEEN, layer)  # a sample goes through every block before the next one comes
        first = options.get(seen, 0) % total
        options[seen] = first + count
        return total // conds, first
    if count % conds:
        raise RuntimeError(
            f"MOSS layer skip: {count} rows for {conds} conds, so the negative's rows cannot be told apart in this "
            f"model call. Turn the layer skip (스킵 {layer}) off for this model.")
    return count // conds, 0


def uncond_block_skip(previous=None, layer=MOSS_SKIP_LAYER):
    """A block replace (``patches_replace["dit"]``) that leaves the block out of the uncond pass only.

    ComfyUI runs the positive and the negative as one batch when memory allows, and then the block cannot be left out:
    it runs for the whole batch (through ``previous``, a replace that was already on the block, when there is one) and
    the uncond rows get the values they came in with back. A block maps each row by itself, so that is the pass without
    the block. The rows are copied first: MOSS-Image's blocks write the stream in place. A DiT that runs the block one
    sample at a time gets the same answer per call (``_rows_in_batch``), and a call whose rows cannot be told apart
    stops the run: running the block for the negative too would be no layer skip, silently.
    """

    def replace(args, extra):
        def run():
            return previous(args, extra) if previous is not None else extra["original_block"](args)

        options = args.get("transformer_options") or {}
        flags = list(options.get("cond_or_uncond") or [])
        if UNCOND not in flags:
            return run()
        if all(flag == UNCOND for flag in flags):
            return args  # the whole call is the uncond pass
        img = args["img"]
        count = img.shape[0]
        rows, first = _rows_in_batch(options, len(flags), count, layer)
        spans = [(max(index * rows - first, 0), min((index + 1) * rows - first, count))
                 for index, flag in enumerate(flags) if flag == UNCOND]
        chunks = [slice(start, stop) for start, stop in spans if start < stop]
        if not chunks:
            return run()
        if sum(chunk.stop - chunk.start for chunk in chunks) == count:
            return args  # every row of this call is the negative's
        kept = [img[chunk].clone() for chunk in chunks]
        out = run()
        for chunk, before in zip(chunks, kept):
            out["img"][chunk] = before
        return out

    replace.ai_studio_uncond_skip = True
    return replace


def moss_layer_skip(model, layers=(MOSS_SKIP_LAYER,)):
    """A clone of a MOSS-Image MODEL whose uncond pass skips the blocks ``layers``, over the whole schedule (what core
    ``SkipLayerGuidanceDiTSimple`` does with ``single_layers="22"``, 0..1); any other MODEL as it is.

    The core node takes ``sampler_calc_cond_batch_function``, a single slot the guidance suite's Adaptive Guidance and
    PAG use too. This sits on the block instead, in ``model_options``, so every pass that samples with a clone of this
    MODEL has it (main, Hires, the detailers, Base 먼저's base run) beside NegPiP, the fp32 stream and Spectrum.
    """
    if not is_moss_model(model):
        return model
    patched = None
    for layer in layers:
        previous = _dit_replace(model, (SINGLE_BLOCK, layer))
        if getattr(previous, "ai_studio_uncond_skip", False):
            continue
        patched = patched or clone_model(model, "MOSS layer skip")
        patched.set_model_patch_replace(uncond_block_skip(previous, layer), DIT_PATCHES, SINGLE_BLOCK, layer)
    return patched or model


def _left_out(args, _extra):
    return args


def moss_standard_slg(model, layers, scale, start, end):
    """A clone of a MOSS-Image MODEL with standard SLG: a pass of the positive without the blocks ``layers`` on every step
    from ``start`` to ``end`` (fractions of the schedule), and ``(positive - that pass) * scale`` on top of the CFG result
    (what core ``SkipLayerGuidanceDiT`` does with ``rescaling_scale=0``); any other MODEL, or a scale of 0, as it is.

    The window becomes sigmas while the model samples: this node sits before the shift node, and the core node would read
    the sigmas of the shift the file came with. The pass is marked (``SLG_PASS_KEY``): it carries the positive's own flags,
    and MOSS Spectrum would otherwise answer it with the positive's forecast, which is no guidance at all.
    """
    if scale <= 0 or not is_moss_model(model):
        return model

    def guide(args):
        base, sigma = args["model"], float(args["sigma"][0])
        window = base.model_sampling.percent_to_sigma
        if not float(window(end)) <= sigma <= float(window(start)):
            return args["denoised"]
        options = dict(args["model_options"])
        transformer = dict(options.get("transformer_options") or {})
        replaces = dict(transformer.get("patches_replace") or {})
        replaces[DIT_PATCHES] = {**(replaces.get(DIT_PATCHES) or {}), **{(SINGLE_BLOCK, layer): _left_out for layer in layers}}
        options["transformer_options"] = {**transformer, "patches_replace": replaces, SLG_PASS_KEY: True}
        calc = importlib.import_module("comfy.samplers").calc_cond_batch
        (weak,) = calc(base, [args["cond"]], args["input"], args["sigma"], options)
        return args["denoised"] + (args["cond_denoised"] - weak) * scale

    patched = clone_model(model, "MOSS SLG")
    patched.set_model_sampler_post_cfg_function(guide)
    return patched


def _node_layers(model, text):
    """The blocks ``skip_layers`` names; a text without one, or a block this MODEL does not have, stops the run."""
    layers = parse_layers(text)
    count = len(getattr(getattr(getattr(model, "model", None), "diffusion_model", None), "layers", None) or ())
    if not layers or (count and layers[-1] >= count):
        raise ValueError(f"skip_layers must name blocks of the model{f' (0-{count - 1})' if count else ''}, as 22, 24: {text!r}")
    return layers


def moss_fp32_text_attention(model):
    """A clone of a MOSS-Image MODEL whose text blocks attend through PyTorch while they run in fp32, for a ComfyUI
    started on SageAttention or Flash; any other MODEL as it is.

    The fp32 stream casts the image blocks' attention back to the compute dtype, but the two blocks of the text embedder
    run in fp32 throughout. SageAttention refuses fp32: ComfyUI logs an error per block and model call and then runs
    PyTorch's attention, so naming that one from the start gives the same picture without the lines. The options are
    changed for the text embedder's call alone (a pre-hook, there only while the model runs): the image blocks keep their
    backend. An override already on the MODEL (NegPiP's) still runs, over PyTorch's; a file that names the attention of
    these blocks itself keeps it. A ComfyUI started on a backend that takes fp32 needs none of this and gets its MODEL
    back as it is; a backend picked in the panel is ``AIStudioAttention``'s (``_fp32_to_pytorch``).
    """
    if not is_moss_model(model):
        return model
    known = importlib.import_module(ATTENTION_MODULE).get_attention_function
    if known("optimized") not in [known(name, None) for name in HALF_ONLY_ATTENTION]:
        return model
    pytorch = known("pytorch")
    fp32 = require_torch().float32

    def on_text(embedder, inputs):
        if len(inputs) < 3 or inputs[0].dtype != fp32 or any(block.comfy_attention.function for block in embedder.blocks):
            return None
        x, pe, options, *rest = inputs
        previous = options.get(ATTENTION_OVERRIDE)

        def override(_backend, *args, **kwargs):
            return previous(pytorch, *args, **kwargs) if previous is not None else pytorch(*args, **kwargs)

        return (x, pe, {**options, ATTENTION_OVERRIDE: override}, *rest)

    def text_attention(executor, *args, **kwargs):
        hook = executor.class_obj.diffusion_model.text_embedder.register_forward_pre_hook(on_text)
        try:
            return executor(*args, **kwargs)
        finally:
            hook.remove()

    patched = clone_model(model, "MOSS fp32 stream")
    patched.remove_wrappers_with_key(APPLY_MODEL_WRAPPERS, TEXT_ATTENTION_WRAPPER_KEY)
    patched.add_wrapper_with_key(APPLY_MODEL_WRAPPERS, TEXT_ATTENTION_WRAPPER_KEY, text_attention)
    return patched


class AIStudioMossStream:
    """MOSS-Image's own two switches for a core-loaded MODEL: the fp32 residual stream (ComfyUI-MOSS-Toolkit
    ``MOSSStreamFP32``) and the layer skip of its official sampling (``moss_layer_skip``), or standard SLG in its place
    (``moss_standard_slg``)."""

    @classmethod
    def INPUT_TYPES(cls):
        # The switches came with 1.20.0, after the socket: a workflow saved before has neither and runs as it did
        # (the stream on, no layer skip) until the panel writes them. 1.31.0 added the rest, with 1.20.0's block 22.
        slg = MOSS_SLG_DEFAULT
        return {"required": {"model": ("MODEL",)}, "optional": {
            "stream": ("BOOLEAN", {"default": True, "tooltip": "the fp32 residual stream (needs ComfyUI-MOSS-Toolkit)"}),
            "layer_skip": ("BOOLEAN", {"default": False, "tooltip": (
                "the switch of the layer skip, whichever way slg_mode picks; off, the inputs below do nothing. As they "
                f"come, the uncond pass skips block {MOSS_SKIP_LAYER}: OpenMOSS's sampling, as core "
                f"SkipLayerGuidanceDiTSimple with single_layers={MOSS_SKIP_LAYER}, 0..1")}),
            "skip_layers": ("STRING", {"default": layers_text(slg["layers"]), "tooltip": (
                "the blocks, from 0: 22 is OpenMOSS's recommendation, 22, 24 and 26 can all help")}),
            "slg_mode": (list(MOSS_SLG_MODES), {"default": slg["mode"], "tooltip": (
                "needs layer_skip on. uncond: leave the blocks out of the negative's pass. standard: a pass of its own "
                "instead (slower), guided by slg_scale from slg_start to slg_end")}),
            "slg_scale": ("FLOAT", {"default": slg["scale"], "min": 0.0, "max": MOSS_SLG_SCALE_MAX, "step": 0.1}),
            "slg_start": ("FLOAT", {"default": slg["start"], "min": 0.0, "max": 1.0, "step": 0.01}),
            "slg_end": ("FLOAT", {"default": slg["end"], "min": 0.0, "max": 1.0, "step": 0.01}),
            "spectrum": ("BOOLEAN", {"default": MOSS_SPECTRUM_DEFAULT["on"], "tooltip": (
                "MOSS Spectrum (1.33.0): after a warmup most steps are forecast instead of run, about twice as fast; the "
                "picture's details are drawn anew")}),
            "spectrum_flex": ("FLOAT", {"default": MOSS_SPECTRUM_DEFAULT["flex"], "min": 0.0, "max": MOSS_SPECTRUM_FLEX_MAX,
                                        "step": 0.05, "tooltip": "At 50 steps 0.25 / 0.5 / 1.0 run the model on 22 / 19 / 16 steps"}),
        }}

    RETURN_TYPES = ("MODEL",)
    FUNCTION = "patch"
    CATEGORY = CATEGORY
    DESCRIPTION = ("MOSS-Image: the fp32 stream around its block GEMMs (ComfyUI-MOSS-Toolkit) and the official layer skip "
                   f"(block {MOSS_SKIP_LAYER}, uncond pass only) or standard SLG, and MOSS Spectrum.")

    def patch(self, model, stream=True, layer_skip=False, skip_layers=str(MOSS_SKIP_LAYER), slg_mode=MOSS_SLG_MODES[0],
              slg_scale=MOSS_SLG_DEFAULT["scale"], slg_start=MOSS_SLG_DEFAULT["start"], slg_end=MOSS_SLG_DEFAULT["end"],
              spectrum=False, spectrum_flex=MOSS_SPECTRUM_DEFAULT["flex"]):
        if stream:
            model = invoke_provider("MOSSStreamFP32", method="patch", feature="MOSS fp32 stream", args=(model,))[0]
            model = moss_fp32_text_attention(model)
        if layer_skip:
            if slg_mode not in MOSS_SLG_MODES:
                raise ValueError(f"slg_mode must be one of {', '.join(MOSS_SLG_MODES)}: {slg_mode!r}")
            layers = _node_layers(model, skip_layers)
            model = (moss_layer_skip(model, layers) if slg_mode == "uncond"
                     else moss_standard_slg(model, layers, float(slg_scale), float(slg_start), float(slg_end)))
        if spectrum and has_moss_head(model):  # after the stream: its wrapper then holds the head's fp32 casts for a forecast
            model = apply_moss_spectrum(model, SpectrumSettings(flex_window=float(spectrum_flex)))
        return (model,)


def _split_mixed_batch(executor, x, timesteps, context, fps=None, padding_mask=None, **kwargs):
    """One call per cond / uncond chunk, kwargs included. SnapRef splits a mixed batch itself but leaves per-batch kwargs
    whole, so NegPiP's mask for both rows would meet one row of context."""
    torch = require_torch()
    options = kwargs.get("transformer_options") or {}
    flags = options.get("cond_or_uncond") or [0]
    if len(set(flags)) < 2 or x.shape[0] % len(flags):
        return executor(x, timesteps, context, fps, padding_mask, **kwargs)
    rows = x.shape[0] // len(flags)
    outs = []
    for index, flag in enumerate(flags):
        part = slice(index * rows, (index + 1) * rows)
        chunk = {key: value[part] if torch.is_tensor(value) and value.shape[:1] == x.shape[:1] else value
                 for key, value in kwargs.items()}
        chunk["transformer_options"] = {**options, "cond_or_uncond": [flag]}
        if len(options.get("uuids") or ()) == len(flags):
            chunk["transformer_options"]["uuids"] = [options["uuids"][index]]
        outs.append(executor(x[part], timesteps[part], context[part], fps, padding_mask, **chunk))
    return torch.cat(outs, 0)


def _outermost_wrapper(model, key, wrapper):
    """A clone with ``wrapper`` around every other diffusion-model wrapper (the first key runs first)."""
    patched = model.clone()
    patched.add_wrapper_with_key(DIFFUSION_MODEL_WRAPPERS, key, wrapper)
    wrappers = patched.wrappers[DIFFUSION_MODEL_WRAPPERS]
    patched.wrappers[DIFFUSION_MODEL_WRAPPERS] = {key: wrappers.pop(key), **wrappers}
    return patched


def _snapref_native_layouts() -> frozenset:
    """``(adapter blocks, model blocks)`` pairs the installed SnapRef node fits by itself. The v2a release node (11-09) maps a
    28-block adapter onto Anima 2.9B's 40 blocks (``_INSERTED_29B``: the inserted blocks run without it), so 2.9B takes the
    original file; 3.8B still needs our lineage copy. An older node maps nothing, and then the copy is used as before."""
    try:
        cls = provider_class("SnapRef", feature="SnapRef")
    except Exception:
        return frozenset()
    module = sys.modules.get(getattr(cls, "__module__", ""))
    return frozenset({(28, 40)}) if getattr(module, "_INSERTED_29B", None) else frozenset()


def _adapter_is_asym(path) -> bool:
    """Whether a Ref Adapter file runs the blocks itself (``arch`` in its metadata, as the pack reads it)."""
    try:
        safetensors = importlib.import_module("safetensors")
        with safetensors.safe_open(path, "pt") as handle:
            return json.loads((handle.metadata() or {}).get("anima_ref_adapter", "{}")).get("arch") == "asym"
    except Exception:
        return False


def _check_snapref_mode(file, mode) -> None:
    """Check branch modes against the resolved file. Every adapter runs plain cs / char."""
    if mode not in SNAPREF_BRANCH_MODES:
        return
    modes = adapter_modes(folder_paths_module().get_full_path_or_raise("loras", file))
    if modes is None or mode not in modes:
        raise RuntimeError(mode_error(file, mode, modes))


def _check_snapref_weights(weights) -> None:
    """SnapRef drops every picture of weight 0 and stops (in English) when none is left: say it here instead."""
    if weights and all(weight <= 0 for weight in weights):
        raise RuntimeError("레퍼런스 그림의 세기(비중)가 모두 0: 하나 이상 0 보다 크게")


class AIStudioAnimaReference:
    """One Anima reference: SnapRef or ElectronGirl's Anima Ref Adapter, picked by ``method``. On MOSS-Image the panel
    writes the method ``snapref_moss`` (pack 1.32.0, ``studio_moss_reference``): the same place in the graph, so a
    workflow opened before it needs no new node."""

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "model": ("MODEL",),
            "clip": ("CLIP",),
            "vae": ("VAE",),
            "image": ("IMAGE",),
            "method": ([*REFERENCE_METHODS, MOSS_REFERENCE_METHOD],),
            "file": ("STRING", {"default": "", "tooltip": "the adapter's file in the LoRA folders"}),
            "mode": (list(REFERENCE_MODES), {"tooltip": "SnapRef: cs = character and style, char = character only, "
                                                        "style = art style only. Mix: character(s) first, then style. "
                                                        "mix_cs keeps the character's original style too."}),
            "strength": ("FLOAT", {"default": 0.0, "min": -3.0, "max": 3.0, "step": 0.05,
                                   "tooltip": "SnapRef: log scale, 0 = as trained. Ref Adapter: LoRA strength"}),
            "guidance_on": ("BOOLEAN", {"default": True, "tooltip": "SnapRef only; Ref Adapter always uses guidance"}),
            "guidance": ("FLOAT", {"default": 4.5, "min": 0.0, "max": 20.0, "step": 0.1}),
            "correction": (list(REFERENCE_CORRECTIONS),),
            "ref_end": ("FLOAT", {"default": 1.0, "min": 0.0, "max": 1.0, "step": 0.01}),
            "megapixels": ("FLOAT", {"default": 1.0, "min": 0.25, "max": 2.0, "step": 0.05}),
            "caption": ("STRING", {"default": "", "multiline": True, "tooltip": "SnapRef: the reference's appearance tags"}),
        }, "optional": {
            "image_2": ("IMAGE", {"tooltip": "SnapRef: another view of this character or the second character in V3"}),
            "weight_1": ("FLOAT", {"default": 1.0, "min": 0.0, "max": 2.0, "step": 0.05, "tooltip": "SnapRef: weight of image, or character strength in Mix"}),
            "weight_2": ("FLOAT", {"default": 1.0, "min": 0.0, "max": 2.0, "step": 0.05, "tooltip": "SnapRef: weight of image_2, or style strength in Mix"}),
            "fidelity": ("FLOAT", {"default": 1.0, "min": 0.0, "max": 1.0, "step": 0.05,
                                   "tooltip": "SnapRef: 1 keeps the picture's details, lower follows the prompt; off with guidance_on"}),
            # SnapRef v2a (11-09): after the older inputs, so saved workflows keep their widget values in place
            "image_3": ("IMAGE", {"tooltip": "SnapRef: third reference. In Mix this is a style picture."}),
            "weight_3": ("FLOAT", {"default": 1.0, "min": 0.0, "max": 2.0, "step": 0.05, "tooltip": "SnapRef: how much image_3 counts"}),
            "multi_layout": (list(REFERENCE_LAYOUTS), {"tooltip": "SnapRef, several pictures: separate = each encoded on its own "
                                                                  "(sharper, slower); stitch = side by side in one picture"}),
            "two_characters": ("BOOLEAN", {"default": False, "tooltip": "SnapRef V3: one image per character. "
                                                                         "With one image, describe the other person in the prompt."}),
            # SnapRef Moss (1.32.0): what LoadImage says is transparent, per picture
            **{f"mask_{slot}": ("MASK", {"tooltip": f"SnapRef Moss: the transparent part of picture {slot}, not read"})
               for slot in (1, 2, 3)},
            "background": (list(MOSS_BACKGROUNDS), {"tooltip": "SnapRef Moss, character pictures: auto = the person only where "
                                                               "it can be cut out, remove = stop when it cannot, keep = whole"}),
            "style_share": ("FLOAT", {"default": MOSS_REFERENCE_DEFAULT["style_share"], "min": 0.0, "max": 1.0, "step": 0.05,
                                      "tooltip": "SnapRef Moss, character and style together: 0 = character, 1 = style"}),
        }}

    RETURN_TYPES = ("MODEL",)
    FUNCTION = "apply"
    CATEGORY = CATEGORY
    DESCRIPTION = "Character / style reference for Anima (SnapRef or Anima Ref Adapter) and MOSS-Image (SnapRef Moss)."

    def apply(self, model, clip, vae, image, method, file, mode, strength, guidance_on, guidance, correction, ref_end,
              megapixels, caption, image_2=None, weight_1=1.0, weight_2=1.0, fidelity=1.0, image_3=None, weight_3=1.0,
              multi_layout=REFERENCE_LAYOUTS[0], two_characters=False, mask_1=None, mask_2=None, mask_3=None,
              background=MOSS_REFERENCE_DEFAULT["background"], style_share=MOSS_REFERENCE_DEFAULT["style_share"]):
        if method == MOSS_REFERENCE_METHOD:
            return (moss_reference(
                model, vae, file, mode, (image, image_2, image_3), (mask_1, mask_2, mask_3), (weight_1, weight_2, weight_3),
                strength=strength, fidelity=fidelity, background=background, style_share=style_share,
                two_characters=two_characters),)
        if not file:
            raise ValueError("레퍼런스 파일이 비어 있음")
        file = adapter_for_model(model, file, native=_snapref_native_layouts() if method == "snapref" else frozenset())
        if method == "snapref":
            two_characters = two_characters and mode != "style"
            if two_characters:
                _check_snapref_mode(file, "duo")
                multi_layout = "separate"
            if mode in ("mix", "mix_cs"):
                _check_snapref_mode(file, "style")
                # In Mix the two strength controls apply to whole roles. The third socket is always style.
                slots = ({"character_2": image_2, "style": image_3, "two_characters": True} if two_characters
                         else {"style": image_2, "style_2": image_3})
                has_style = slots["style"] is not None or slots.get("style_2") is not None
                _check_snapref_weights([weight_1, weight_2] if has_style else [weight_1])
                return invoke_provider("SnapRefMixSockets", method="apply", feature="SnapRef Mix", kwargs={
                    "model": model, "clip": clip, "vae": vae, "adapter": file, "character": image,
                    "character_mode": "Character" if mode == "mix" else "Character & Style",
                    "character_strength": weight_1, "style_strength": weight_2, "fidelity": fidelity, **slots,
                })
            _check_snapref_mode(file, mode)
            if mode == "style":  # small pictures count as much as big ones: every one at the same area
                image, image_2, image_3 = balance_images((image, image_2, image_3), megapixels)
            # defaults stay out of the call, so an older SnapRef node keeps working
            newer = {"two_characters": True} if two_characters else {}
            # style: the weight of a lone picture counts too (SnapRef adds log w to its keys), and the card shows it
            if mode == "style" or image_2 is not None or image_3 is not None:
                newer["weight_1"] = weight_1
                if image_2 is not None:
                    newer.update(image_2=image_2, weight_2=weight_2)
                if image_3 is not None:
                    newer.update(image_3=image_3, weight_3=weight_3)
                if multi_layout != REFERENCE_LAYOUTS[0]:
                    newer["multi_layout"] = multi_layout
            if fidelity < 1.0:
                newer["fidelity"] = fidelity
            _check_snapref_weights([newer.get(f"weight_{slot}", 1.0) for slot, picture in ((1, image), (2, image_2), (3, image_3))
                                    if picture is not None])
            try:
                patched = invoke_provider("SnapRef", method="apply", feature="SnapRef", kwargs={
                    "model": model, "clip": clip, "vae": vae, "image": image, "adapter": file, "mode": mode,
                    "ref_in_uncond": False, "ref_megapixels": megapixels, "strength": strength, "ref_caption": caption,
                    "ref_guidance_on": guidance_on, "ref_guidance": guidance, "correction": correction, "ref_end": ref_end,
                    **newer,
                })[0]
            except TypeError as error:
                if two_characters and "unexpected keyword argument 'two_characters'" in str(error):
                    raise RuntimeError("2인 기능을 사용하려면 SnapRef 노드를 V3로 업데이트하세요") from error
                if newer and "unexpected keyword" in str(error):
                    raise RuntimeError("SnapRef 노드가 옛 버전이라 충실도·두·세 번째 이미지·배치 방식을 못 씀: 노드를 새로 받으세요") from error
                raise
            # with its guidance on SnapRef keeps the batch whole; off, only the positive row reads the reference
            return (patched if guidance_on else _outermost_wrapper(patched, SPLIT_WRAPPER_KEY, _split_mixed_batch),)
        patched = invoke_provider("AnimaRefAdapter", method="apply", feature="Anima Ref Adapter", kwargs={
            "model": model, "vae": vae, "image": image, "lora_name": file, "ref_guidance": guidance,
            "correction": correction, "strength": strength, "ref_end": ref_end, "ref_megapixels": megapixels,
        })[0]
        if _adapter_is_asym(folder_paths_module().get_full_path_or_raise("loras", file)):
            patched = patched.clone()
            patched.model_options["transformer_options"][ASYM_REFERENCE_KEY] = True  # read by the guidance suite
        return (patched,)


class AIStudioMossReferenceStream:
    """For a graph with its own SnapRef Moss node: right after it, the read runs beside the fp32 stream and torch.compile
    (the app's MOSS workspace graph). ``AIStudioAnimaReference`` does the same for the studio's."""

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"model": ("MODEL",)}}

    RETURN_TYPES = ("MODEL",)
    FUNCTION = "patch"
    CATEGORY = CATEGORY
    DESCRIPTION = ("Put it right after a SnapRef Moss node. With MOSS-Image fp32 Stream it keeps the reference in the "
                   "model's own dtype, with torch.compile the reference run uses the plain blocks; without it both stop the run.")

    def patch(self, model):
        return (guard_moss_read(model),)


class AIStudioKrea2Reference:
    """Krea2 reference: an edit LoRA (identity, general, QuadView, ...), then comfyui-krea2edit's patch and prompts.

    Sockets start ``model, positive, negative`` so a bypassed node hands each output its own input. Running, it writes
    both prompts itself, so those two inputs stay lazy and are never evaluated.
    """

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "model": ("MODEL",),
            "positive": ("CONDITIONING", {"lazy": True}),
            "negative": ("CONDITIONING", {"lazy": True}),
            "clip": ("CLIP",),
            "vae": ("VAE",),
            "image": ("IMAGE",),
            "text": ("STRING", {"forceInput": True}),
            "negative_text": ("STRING", {"forceInput": True}),
            "file": ("STRING", {"default": "", "tooltip": "the edit LoRA's file in the LoRA folders"}),
            "strength": ("FLOAT", {"default": 1.0, "min": -10.0, "max": 10.0, "step": 0.05}),
            "grounding_px": ("INT", {"default": 768, "min": 0, "max": 4096, "step": 64,
                                     "tooltip": "the reference's long side in the text encoder"}),
            "boost": ("FLOAT", {"default": 1.0, "min": 0.0, "max": 1000.0, "step": 0.01}),
            "position": (list(KREA2_POSITIONS),),
            "width": ("INT", {"default": 1024, "min": 16, "max": 16384, "step": 8}),
            "height": ("INT", {"default": 1024, "min": 16, "max": 16384, "step": 8}),
            "steps": ("INT", {"default": 32, "min": 1, "max": 10000}),
            "forge_syntax": ("BOOLEAN", {"default": True}),
        }}

    RETURN_TYPES = ("MODEL", "CONDITIONING", "CONDITIONING")
    RETURN_NAMES = ("model", "positive", "negative")
    FUNCTION = "apply"
    CATEGORY = CATEGORY
    DESCRIPTION = "Reference image for Krea2 through comfyui-krea2edit and an edit LoRA."

    def check_lazy_status(self, **_inputs):
        return []

    def apply(self, model, clip, vae, image, text, negative_text, file, strength, grounding_px, boost, position, width,
              height, steps=32, forge_syntax=True, positive=None, negative=None):
        if not file:
            raise ValueError("레퍼런스 파일이 비어 있음")
        torch = require_torch()
        feature = "Krea2 reference"
        patched = invoke_provider(
            "LoraLoaderModelOnly", method="load_lora_model_only", feature=feature, args=(model, file, strength))[0]
        # Only the shape counts: with vae + source_image the patch encodes the image itself at this size, before
        # sampling, and never reads source_latent.
        target = {"samples": torch.zeros(
            (1, KREA2_LATENT_CHANNELS, int(height) // KREA2_LATENT_SCALE, int(width) // KREA2_LATENT_SCALE))}
        patched = invoke_provider("Krea2EditModelPatch", method="patch", feature=feature, kwargs={
            "model": patched, "source_latent": target, "vae": vae, "source_image": image, "fit_mode": "fit",
            "target_latent": target, "ref_boost": boost, "ref_position": position,
        })[0]

        def encode(prompt, pixels):
            return scheduled_encode(
                lambda segment: invoke_provider("Krea2EditGroundedEncode", method="encode", feature=feature, kwargs={
                    "clip": clip, "prompt": segment, "image": image, "grounding_px": pixels})[0],
                prompt, steps, forge_syntax)

        return patched, encode(text, grounding_px), encode(negative_text, KREA2_NEGATIVE_GROUNDING)


NODE_CLASS_MAPPINGS = {
    "AIStudioTextEncoderLoader": AIStudioTextEncoderLoader,
    "AIStudioAttention": AIStudioAttention,
    "AIStudioMossStream": AIStudioMossStream,
    "AIStudioAnimaReference": AIStudioAnimaReference,
    "AIStudioMossReferenceStream": AIStudioMossReferenceStream,
    "AIStudioKrea2Reference": AIStudioKrea2Reference,
}
NODE_DISPLAY_NAME_MAPPINGS = {
    "AIStudioTextEncoderLoader": "AI Studio Text Encoder Loader",
    "AIStudioAttention": "AI Studio Attention",
    "AIStudioMossStream": "AI Studio MOSS fp32 Stream",
    "AIStudioAnimaReference": "AI Studio Anima Reference",
    "AIStudioMossReferenceStream": "AI Studio MOSS Reference + fp32 Stream",
    "AIStudioKrea2Reference": "AI Studio Krea2 Reference",
}
