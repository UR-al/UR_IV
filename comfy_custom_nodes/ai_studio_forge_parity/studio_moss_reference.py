"""MOSS-Image's reference in the studio (pack 1.32.0): the card's settings through ArcAnima's SnapRef Moss (Advanced) node.

The node is a separate install (``custom_nodes/snapref_moss``, 4.0 or newer) and its adapter lies in ``models/snapref_moss``.
``AIStudioAnimaReference`` calls ``moss_reference`` for its method ``snapref_moss``, so a workflow opened before 1.32.0 runs
it too. The mode always goes out by name: the node's own "Auto" reads a v4 file as a style adapter and the person is lost.
No torch or ComfyUI import at module level; the JS twin of the settings is ``web/ai_studio/moss_reference_plan.js``.
"""
from __future__ import annotations

import re

from .compat import MissingComfyProvider, clone_model, folder_paths_module, invoke_provider, provider_class
from .snapref_style import adapter_info

MOSS_REFERENCE_METHOD = "snapref_moss"  # AIStudioAnimaReference's method on MOSS
MOSS_REFERENCE_MODES = ("char", "cs", "style_only", "mix")  # the card's
MOSS_BACKGROUNDS = ("auto", "remove", "keep")  # character pictures only: a style is read whole
MOSS_REFERENCE_DEFAULT = {"file": "", "mode": MOSS_REFERENCE_MODES[0], "strength": 1.0, "fidelity": 1.0, "weight_1": 1.0,
                          "weight_2": 1.0, "weight_3": 1.0, "style_share": 0.5, "background": MOSS_BACKGROUNDS[0]}

PROVIDER = "SnapRefMossAdvanced"
FEATURE = "SnapRef Moss"
FOLDER = "snapref_moss"
LORA_PREFIX = "loras/"  # how the node lists an adapter somebody put into models/loras
NODE_MODES = {"char": "Character", "cs": "Character & Style", "style": "Style", "mix": "Mix"}
SLOTS = 4  # the node's sockets; the studio feeds three
DIFFUSION_MODEL_WRAPPERS = "diffusion_model"  # comfy.patcher_extension.WrappersMP.DIFFUSION_MODEL
READ_KEY = "snapref_moss"  # the node's own wrapper
ENTER_KEY = "ai_studio_snapref_moss_enter"
LEAVE_KEY = "ai_studio_snapref_moss_leave"
STREAM_KEY = "ai_studio_snapref_moss_stream"  # transformer_options: the latent as the DiT gets it


def _newest_first(name: str):
    stem = name.replace("\\", "/").rsplit("/", 1)[-1].lower()
    version = re.search(r"v(\d+)", stem)
    return -int(version.group(1)) if version else 0, "fp8" in stem, name


def moss_adapters() -> list[str]:
    """The adapter files the node offers, newest first and full files before FP8; none without the node."""
    try:
        names = provider_class(PROVIDER, feature=FEATURE).INPUT_TYPES()["required"]["adapter"][0]
    except MissingComfyProvider:
        return []
    return sorted((str(name) for name in names if str(name).lower().endswith(".safetensors")), key=_newest_first)


def _adapter_path(name: str):
    paths = folder_paths_module()
    if name.startswith(LORA_PREFIX):
        return paths.get_full_path("loras", name[len(LORA_PREFIX):])
    return paths.get_full_path(FOLDER, name)


def _check_file(file: str, style: bool, multi: bool) -> None:
    """Stops a run whose file lacks what it asks for: the node reads two people as one without a word. A header that cannot
    be read is the node's to report."""
    info = adapter_info(_adapter_path(file)) if style or multi else None
    if info is None:
        return
    if style and not (info.get("arm") == "v4_style" and (info.get("branch") or {}).get("base_sha256")):
        raise RuntimeError(f"그림체를 쓰는 모드에는 SnapRef Moss v4 파일이 필요합니다: {file} 에는 그림체가 없음")
    if multi and not info.get("multi"):
        raise RuntimeError(f"2인에는 SnapRef Moss v4 파일이 필요합니다: {file} 는 한 명만 읽음")


def moss_reference(model, vae, file, mode, images, masks, weights, *, strength, fidelity, background, style_share,
                   two_characters):
    """A MOSS-Image MODEL that reads ``images`` (three slots, None = empty). ``mode``: a key of ``NODE_MODES``; Mix reads
    the first picture as the character (the first two with ``two_characters``) and the rest as art styles."""
    if mode not in NODE_MODES:
        raise ValueError(f"mode must be one of {', '.join(NODE_MODES)} on MOSS: {mode!r}")
    if "mode" not in (provider_class(PROVIDER, feature=FEATURE).INPUT_TYPES().get("optional") or {}):
        raise RuntimeError("SnapRef Moss 노드가 옛 버전임: 4.0 이상으로 새로 받으세요")
    file = file or next(iter(moss_adapters()), "")
    if not file:
        raise RuntimeError("SnapRef Moss 파일이 없음: ComfyUI/models/snapref_moss 에 snapref_moss_v4.safetensors 를 넣으세요")
    used = {slot: image for slot, image in enumerate(images, 1) if image is not None}
    if not any(weights[slot - 1] > 0 for slot in used):
        raise RuntimeError("레퍼런스 그림의 세기(비중)가 모두 0: 하나 이상 0 보다 크게")
    two = bool(two_characters) and mode != "style"
    people = 2 if two else 1
    roles = ["char" if mode != "mix" or slot < people else "style" for slot in range(SLOTS)]
    _check_file(file, style=mode != "char", multi=two and 2 in used)
    pictures = {f"image_{slot}": image for slot, image in used.items()}
    pictures.update({f"weight_{slot}": weights[slot - 1] for slot in used})
    pictures.update({f"mask_{slot}": masks[slot - 1] for slot in used if masks[slot - 1] is not None})
    patched = invoke_provider(PROVIDER, method="apply", feature=FEATURE, kwargs={
        "model": model, "vae": vae, "adapter": file, "strength": strength, "fidelity": fidelity, "background": background,
        "mode": NODE_MODES[mode], "style_share": style_share, "multi_character": two,
        # outside Mix the names do nothing, but with them given a weight is absolute (0.5 = half, also for a lone picture),
        # as in the node's own panel; without them it only counts against the other pictures
        "mix_roles": ",".join(roles), **pictures,
    })[0]
    return guard_moss_read(patched)


def _plain_blocks(dit) -> dict:
    """Puts the blocks behind torch.compile's modules back into ``dit.layers``; ``{index: compiled module}``."""
    compiled = {}
    for index, layer in enumerate(dit.layers):
        block = getattr(layer, "_modules", {}).get("_orig_mod")
        if block is not None:
            compiled[index] = layer
            dit.layers[index] = block
    return compiled


def guard_moss_read(model):
    """A clone whose SnapRef Moss read runs beside the fp32 stream and torch.compile; a MODEL it left alone (strength 0) as
    it is. The node itself stays as its author wrote it: two wrappers go around its own.

    The fp32 stream (``AIStudioMossStream``) gives the DiT an fp32 latent and casts what the blocks attend with back to
    the compute dtype. SnapRef Moss keeps its pictures' keys and values in the latent's dtype, so its attention met bf16
    queries with fp32 keys and stopped. Around its wrapper the latent is therefore a compute-dtype copy, which it only
    asks for shape, device and dtype; the DiT gets the fp32 one. That is also how the toolkit treats a separate
    reference: from a stream in the compute dtype. Without the stream both dtypes are the same and nothing is done.

    torch.compile's wrapper (core's and KJNodes') puts compiled modules into ``dm.layers`` for each call. SnapRef Moss
    patched those as if they were blocks: the run stopped ("missing the required forward function"), and as the compiled
    module hands attributes on to its block, every later run of the model recursed. A call of a reference run therefore
    gets the plain blocks (1.32.1): it runs without the compile speed-up, the runs without a reference keep it.
    """
    if READ_KEY not in (getattr(model, "wrappers", None) or {}).get(DIFFUSION_MODEL_WRAPPERS, {}):
        return model
    compute = model.model.get_dtype_inference()

    def enter(executor, x, timestep, context, transformer_options={}, **kwargs):
        if x.dtype != compute:
            transformer_options = {**transformer_options, STREAM_KEY: x}
            x = x.to(compute)
        dit = executor.class_obj
        compiled = _plain_blocks(dit)
        try:
            return executor(x, timestep, context, transformer_options, **kwargs)
        finally:
            for index, layer in compiled.items():
                dit.layers[index] = layer

    def leave(executor, x, timestep, context, transformer_options={}, **kwargs):
        if STREAM_KEY not in transformer_options:
            return executor(x, timestep, context, transformer_options, **kwargs)
        options = dict(transformer_options)
        return executor(options.pop(STREAM_KEY), timestep, context, options, **kwargs)

    patched = clone_model(model, FEATURE)
    patched.add_wrapper_with_key(DIFFUSION_MODEL_WRAPPERS, ENTER_KEY, enter)
    patched.add_wrapper_with_key(DIFFUSION_MODEL_WRAPPERS, LEAVE_KEY, leave)
    wrappers = patched.wrappers[DIFFUSION_MODEL_WRAPPERS]  # the first key runs first
    first = {key: wrappers.pop(key) for key in (ENTER_KEY, READ_KEY, LEAVE_KEY)}
    patched.wrappers[DIFFUSION_MODEL_WRAPPERS] = {**first, **wrappers}
    return patched
