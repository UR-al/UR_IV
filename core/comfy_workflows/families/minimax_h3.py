"""Native MiniMax H3 API prompts, including Ref2VA and PersonSwap."""
from __future__ import annotations

from collections.abc import Mapping

from core.creator_workflows import (
    CreatorWorkflowError, _IMAGE_EXTENSIONS, _VIDEO_EXTENSIONS, _align_h3_frames,
    _boolean, _choice, _integer, _node, _normalize_params, _number, _ref,
    _relative_filename, _requested_frames, _resolve_model_preset, _size, _text,
    workflow_result,
)
from core.comfy_workflows.graph import (
    WorkflowGraph, apply_attention, choices_for, model_choice, resolve_creator_models, rewire_vae_compile,
)
from core.h3_conditioning_cache import DEFAULT_MAX_BYTES, DEFAULT_MAX_ENTRIES, split_workflow


_INPUTS = {
    "h3_t2v": ["prompt"],
    "h3_i2v": ["prompt", "input_image"],
    "h3_v2v": ["prompt", "input_video", "input_image?"],
    "h3_ref2va": ["prompt", "input_image?", "input_video?"],
    "h3_person_swap": ["prompt?", "input_video", "input_image"],
}
_REFERENCE = {"h3_v2v", "h3_ref2va", "h3_person_swap"}
_ALIASES = {
    "h3_singularity": "h3_ref2va", "h3_singularity_ref2va": "h3_ref2va",
    "h3_personswap": "h3_person_swap", "singularity_ref2va": "h3_ref2va",
    "person_swap": "h3_person_swap", "personswap": "h3_person_swap",
}
_CUSTOM = {
    "ApplyMiniMaxH3FirstBlockCache", "GemmaH3PDMDLoRA", "GemmaH3MotionBooster",
    "GemmaH3IdentityPriority", "GemmaH3RefinePose", "GemmaH3SaveConditioning",
    "GemmaH3LoadConditioning", "GemmaVideoReferencePreprocessor", "GemmaPersonSwapVideo",
    "GemmaPersonSwapAutoPrompt", "ForgeNeoH3ConditioningCachePrepare", "ForgeNeoH3ConditioningCacheLoad",
    "PathchSageAttentionKJ",
    "TorchCompileModelAdvanced",
    "TorchCompileVAE",
}


def _flag(params, name, default=False):
    return _boolean(params.get(name, params.get("h3_" + name, default)), name)


def _conditioning_file(params, key):
    value = params.get(key, params.get("h3_" + key, False))
    if value is False:
        return None
    name = _relative_filename(params.get("conditioning_filename", "h3") if value is True else value, key)
    if "/" in name or any(not (char.isalnum() or char in "-_.") for char in name):
        raise CreatorWorkflowError(f"{key} must be a cache filename without a directory")
    stem = name.removesuffix(".cond.pt")
    if not stem or stem in {".", ".."}:
        raise CreatorWorkflowError(f"{key} must include a cache basename")
    return stem if key == "save_conditioning" else stem + ".cond.pt"


def _video_inputs(graph, mode, params, file, width, height, seconds, audio, object_info):
    if mode == "h3_person_swap":
        graph["18"] = _node(
            "GemmaPersonSwapVideo", file=file, duration=_number(seconds, "PersonSwap duration", minimum=1, maximum=10),
            start_seconds=_number(params.get("start_seconds", 0), "start_seconds", minimum=0, maximum=86400),
            fast_preview=_flag(params, "fast_preview"), low_vram=_flag(params, "low_vram", True),
            include_audio=audio, detail_mode=_flag(params, "detail_mode", True),
        )
    elif object_info is None or "GemmaVideoReferencePreprocessor" in object_info:
        megapixels = _number(params.get("reference_megapixels", min(.2, width * height / 1024**2)),
                            "reference_megapixels", minimum=.01, maximum=1)
        graph["18"] = _node("GemmaVideoReferencePreprocessor", file=file, megapixels=megapixels,
                            fps=24, duration=min(15, seconds), include_audio=audio)
    else:
        graph["21"] = _node("LoadVideo", file=file)
        clip = _ref(21)
        if "Video Slice" in object_info:
            graph["32"] = _node("Video Slice", video=clip, start_time=0.0,
                                duration=min(15.0, seconds), strict_duration=False)
            clip = _ref(32)
        graph["18"] = _node("GetVideoComponents", video=clip)


def _pose_reference(graph, params, width, height, object_info):
    # Comfy's SDPose blueprint loads a joint checkpoint (MODEL slot 0, VAE slot 2).
    # Its keypoints contain per-frame, absolute pixel coordinates as RefinePose expects.
    checkpoint = model_choice(params, "pose_checkpoint", "sdpose_wholebody_fp16.safetensors",
                              ("sdpose*wholebody*.safetensors",), object_info, "CheckpointLoaderSimple", "ckpt_name")
    graph["25"] = _node("CheckpointLoaderSimple", ckpt_name=checkpoint)
    graph["26"] = _node("SDPoseKeypointExtractor", model=_ref(25), vae=_ref(25, 2),
                        image=_ref(18), batch_size=1)
    graph["27"] = _node("GemmaH3RefinePose", keypoints=_ref(26), apply_refinement=True,
                        target_width=width, target_height=height)
    graph["28"] = _node("SDPoseDrawKeypoints", keypoints=_ref(27), draw_body=True, draw_hands=True,
                        draw_face=True, draw_feet=False, stick_width=4, face_point_size=3,
                        score_threshold=.3, draw_head=True)
    return _ref(28)


def _model_chain(graph, params, models, explicit_models, fast, reference, object_info):
    model = _ref(1)
    choices = choices_for(object_info, "LoraLoaderModelOnly", "lora_name")
    if fast:
        strength = _number(params.get("turbo_lora_strength", 1), "turbo_lora_strength", minimum=0, maximum=2)
        native_key = "h3_ref_turbo_lora" if reference else "h3_turbo_lora"
        # The bundled converter is necessary for the diffusers PDMD weights.
        # It resolves a fixed root-relative filename internally and has no filename socket.
        fixed_name = "minimax_h3_pdmd_4nfe_lora_bf16.safetensors"
        pdmd = models["h3_pdmd_lora"]
        converter = object_info is None or "GemmaH3PDMDLoRA" in object_info
        use_pdmd = converter and pdmd == fixed_name and (choices is None or fixed_name in choices)
        if not reference and use_pdmd and native_key not in explicit_models:
            graph["16"] = _node("GemmaH3PDMDLoRA", model=model, strength=strength)
        else:
            native = models[native_key]
            if "h3_pdmd_lora" in explicit_models and not reference and native_key not in explicit_models:
                if pdmd.replace("\\", "/").split("/")[-1] == fixed_name:
                    raise CreatorWorkflowError(f"GemmaH3PDMDLoRA requires {fixed_name} in the LoRA root")
                native = pdmd
            graph["16"] = _node("LoraLoaderModelOnly", model=model, lora_name=native,
                                strength_model=strength)
        model = _ref(16)
    if _flag(params, "motion_booster"):
        if choices is not None and "H3_Motion_BoosterV2.safetensors" not in choices:
            raise CreatorWorkflowError("GemmaH3MotionBooster requires H3_Motion_BoosterV2.safetensors in the LoRA root")
        strength = _number(params.get("motion_booster_strength", .7), "motion_booster_strength", minimum=0, maximum=2)
        graph["22"] = _node("GemmaH3MotionBooster", model=model, strength=strength)
        model = _ref(22)
    if _boolean(params.get("block_cache", params.get("h3_first_block_cache", True)), "block_cache"):
        # Explicit thresholds only take effect with the installed pack's Custom mode.
        manual = "cache_threshold" in params
        preset = "H3 Fast — 0.10 / max 2" if fast else "H3 Safe — 0.08 / max 2"
        graph["19"] = _node("ApplyMiniMaxH3FirstBlockCache", model=model,
                            mode="Custom — manual values" if manual else preset,
                            threshold=_number(params.get("cache_threshold", .10 if fast else .08), "cache_threshold", minimum=0, maximum=1),
                            start_percent=.1, end_percent=.95, max_consecutive_hits=2, temporal_guard=False)
        model = _ref(19)
    return model


def _save_video(graph, prefix, fps, audio, params, object_info):
    inputs = {"images": _ref(12), "fps": fps}
    if audio is not None:
        inputs["audio"] = audio
    graph["14"] = _node("CreateVideo", **inputs)
    # V3 expands format's active dynamic combo as dotted keys in API prompts.
    # Older releases advertised two independent COMBO fields.
    schema = (object_info or {}).get("SaveVideo", {}).get("input", {}).get("required", {})
    format_spec = schema.get("format", [])
    legacy = format_spec and format_spec[0] != "COMFY_DYNAMICCOMBO_V3"
    codec_key = "codec" if legacy else "format.codec"
    graph["15"] = _node("SaveVideo", video=_ref(14), filename_prefix=prefix, format="mp4", **{codec_key: "auto"})
    outputs = ["15"]
    if _flag(params, "save_webp", True):
        graph["20"] = _node(
            "SaveAnimatedWEBP", images=_ref(12), filename_prefix=f"{prefix}_preview", fps=fps,
            lossless=_flag(params, "webp_lossless"),
            quality=_integer(params.get("webp_quality", 82), "webp_quality", minimum=0, maximum=100),
            method=_choice(params.get("webp_method", "default"), "webp_method", {"default", "fastest", "slowest"}),
        )
        outputs.append("20")
    return outputs


def _swap_prompt(graph, params, models, prompt, ref_audio):
    changes = _text(params.get("changes", prompt), "changes", required=False)
    appearance = _text(params.get("appearance"), "appearance", required=False)
    auto = dict(picture_1=_ref(5), video=_ref(18), clip_sound=ref_audio, changes=changes,
                appearance=appearance, target=_text(params.get("target"), "target", required=False))
    if changes or not appearance:
        graph["23"] = _node("CLIPLoader", clip_name=models["krea2_clip"], type="krea2", device="default")
        auto["clip"] = _ref(23)
    if ref_audio:
        auto["video_sound"] = _ref(18, 1)
    graph["24"] = _node("GemmaPersonSwapAutoPrompt", **auto)
    return _ref(24)


def _conditioning(graph, mode, params, models, geometry, image, video, ref_audio,
                  prompt, auto_prompt, load_file, object_info):
    reference = mode in _REFERENCE
    swap = mode == "h3_person_swap"
    if load_file:
        graph["6"] = _node("GemmaH3LoadConditioning", file_name=load_file)
        graph["17"] = _node("EmptyMiniMaxH3LatentAV", **geometry)
        return _ref(17)
    graph["2"] = _node("CLIPLoader", clip_name=models["h3_clip"], type="minimax", device="default")
    if image and (reference or mode == "h3_i2v"):
        graph["5"] = _node("LoadImage", image=_relative_filename(image, "input_image", extensions=_IMAGE_EXTENSIONS))
    if not image and (mode == "h3_i2v" or swap):
        raise CreatorWorkflowError(f"{mode} requires input_image")
    cond = dict(geometry, clip=_ref(2), vae=_ref(3), prompt=prompt)
    if reference:
        if (mode == "h3_v2v" or ref_audio) and not video:
            raise CreatorWorkflowError(f"{mode} requires input_video")
        if not (image or video):
            raise CreatorWorkflowError("h3_ref2va requires input_image or input_video")
        cond["ref_image_size"] = _choice(params.get("ref_image_size", "max"), "ref_image_size", {"max", "match"})
        if image:
            cond["ref_images.ref_image_0"] = _ref(5)
        if video:
            cond["ref_videos.ref_video_0"] = _ref(18)
        if ref_audio:
            cond["audio_vae"] = _ref(4)
            cond["ref_video_audios.ref_video_audio_0"] = _ref(18, 1)
        if auto_prompt:
            cond["prompt"] = _swap_prompt(graph, params, models, prompt, ref_audio)
        if _flag(params, "refine_pose"):
            if not video:
                raise CreatorWorkflowError("refine_pose requires a reference video")
            cond["ref_videos.ref_video_0"] = _pose_reference(graph, params, geometry["width"], geometry["height"], object_info)
        graph["6"] = _node("MiniMaxH3ReferenceToVideo", **cond)
    else:
        if _flag(params, "refine_pose"):
            raise CreatorWorkflowError("refine_pose requires a reference video")
        if image and mode == "h3_i2v":
            cond["first_frame"] = _ref(5)
        graph["6"] = _node("MiniMaxH3ImageToVideo", **cond)
    return _ref(6, 1)


def build(mode, params=None, object_info=None):
    """Build a CPU-only API prompt description using the target's registered nodes."""
    mode = str(mode).strip().lower().replace("-", "_")
    mode = _ALIASES.get(mode, mode)
    if mode not in _INPUTS:
        raise CreatorWorkflowError(f"unsupported MiniMax H3 mode: {mode}")
    if params is not None and not isinstance(params, Mapping):
        raise TypeError("params must be a mapping")
    reference = mode in _REFERENCE
    swap = mode == "h3_person_swap"
    params = _normalize_params("h3_v2v" if reference else mode, params or {})
    explicit = params.get("model_preset") or {}
    models = resolve_creator_models(_resolve_model_preset(params.get("model_preset")), explicit, object_info)
    load_file = _conditioning_file(params, "load_conditioning")
    save_file = _conditioning_file(params, "save_conditioning")
    auto_prompt = swap and _flag(params, "person_swap_auto_prompt", True)
    prompt = _text(params.get("prompt"), "prompt", required=not auto_prompt and not load_file)
    quality = _choice(params.get("quality", "fast" if _flag(params, "pdmd_4step") else "quality"),
                      "quality", {"quality", "turbo", "fast", "pdmd"})
    fast = quality != "quality"
    if mode == "h3_v2v" and fast:
        raise CreatorWorkflowError("h3_v2v requires quality mode. Select h3_ref2va for the four-step reference LoRA.")
    seed = _integer(params.get("seed", 1), "seed", minimum=0, maximum=2**64-1)
    width, height = _size(params, default=(608, 352), minimum=64, maximum=4096)
    if width % 32 or height % 32:
        raise CreatorWorkflowError("MiniMax H3 width and height must be multiples of 32")
    fps = _number(params.get("fps", 24), "fps", minimum=24, maximum=24)
    requested_frames = _requested_frames(params, fps)
    frames = _align_h3_frames(requested_frames)
    seconds = requested_frames / fps
    if frames > 3600 or seconds > 149:
        raise CreatorWorkflowError("MiniMax H3 frame count exceeds the maximum duration (149 seconds)")
    ref_audio = _flag(params, "include_reference_audio", swap)
    if ref_audio and not reference:
        raise CreatorWorkflowError("include_reference_audio requires a reference video")
    generate_audio = _flag(params, "generate_audio", ref_audio)
    prefix = _relative_filename(params.get("output_prefix", "Creator/MiniMaxH3"), "output_prefix")
    unet_key = {"h3_ref2va": "h3_singularity_unet", "h3_v2v": "h3_ref_unet", "h3_person_swap": "h3_ref_unet"}.get(mode, "h3_unet")
    graph = {"1": _node("UNETLoader", unet_name=models[unet_key], weight_dtype="default"),
             "3": _node("VAELoader", vae_name=models["h3_video_vae"])}
    image = params.get("input_image") or params.get("reference_image")
    video = params.get("input_video")
    geometry = {"width": width, "height": height, "length": frames}
    if swap or (reference and video and not load_file):
        file = _relative_filename(video, "input_video", extensions=_VIDEO_EXTENSIONS)
        _video_inputs(graph, mode, params, file, width, height, seconds, ref_audio, object_info)
    if swap:
        # Trimming floors the actual available frame count onto the 17k+5 grid.
        # Use the same returned count for the latent and the original audio.
        geometry["length"] = _ref(18, 4)
        if all(params.get(key) is None for key in ("size", "width", "height")):
            geometry.update(width=_ref(18, 2), height=_ref(18, 3))
    decode_audio = (generate_audio or ref_audio) and not (swap and ref_audio)
    if decode_audio or (ref_audio and not load_file):
        graph["4"] = _node("VAELoader", vae_name=models["h3_audio_vae"])
    latent = _conditioning(graph, mode, params, models, geometry, image, video, ref_audio,
                           prompt, auto_prompt, load_file, object_info)
    positive = _ref(6)
    if _flag(params, "identity_priority"):
        if not load_file and not (reference and image):
            raise CreatorWorkflowError("identity_priority requires a Ref2VA identity image")
        graph["29"] = _node("GemmaH3IdentityPriority", conditioning=positive)
        positive = _ref(29)
    model = _model_chain(graph, params, models, explicit, fast, reference, object_info)
    steps = 4 if fast else _integer(params.get("steps", 20), "steps", minimum=1, maximum=150)
    graph.update({
        "7": _node("RandomNoise", noise_seed=seed), "8": _node("BasicGuider", model=model, conditioning=positive),
        "9": _node("KSamplerSelect", sampler_name="res_multistep"),
        "10": _node("BasicScheduler", model=model, scheduler="simple", steps=steps, denoise=1),
        "11": _node("SamplerCustomAdvanced", noise=_ref(7), guider=_ref(8), sampler=_ref(9),
                    sigmas=_ref(10), latent_image=latent),
        "12": _node("VAEDecode", samples=_ref(11), vae=_ref(3)),
    })
    audio = None
    if swap and ref_audio:
        audio = _ref(18, 1)
    elif decode_audio:
        graph["13"] = _node("VAEDecodeAudio", samples=_ref(11), vae=_ref(4))
        audio = _ref(13)
    outputs = _save_video(graph, prefix, fps, audio, params, object_info)
    if save_file:
        graph["30"] = _node("GemmaH3SaveConditioning", filename=save_file, conditioning=positive)
        outputs.append("30")
    if params.get("attention_mode", "sdpa") != "sdpa" or params.get("torch_compile", "off") != "off":
        prompt_graph = WorkflowGraph(graph)
        patched = apply_attention(prompt_graph, model, params, object_info)
        prompt_graph.set_input("8", "model", patched)
        prompt_graph.set_input("10", "model", patched)
        graph = prompt_graph.to_prompt()
    graph = rewire_vae_compile(graph, "3", params, object_info)
    metadata = dict(width=width, height=height, frames=frames, requested_frames=requested_frames,
                    duration=seconds, fps=fps, quality=quality, steps=steps, seed=seed, audio=audio is not None)
    if swap:
        metadata["source_geometry"] = geometry.copy()
    stages = []
    if _flag(params, "conditioning_cache") and not load_file:
        metadata["conditioning_cache"] = True
        stages = split_workflow(graph, {"mode": mode, **metadata},
                                max_bytes=params.get("conditioning_cache_max_bytes", DEFAULT_MAX_BYTES),
                                max_entries=params.get("conditioning_cache_max_entries", DEFAULT_MAX_ENTRIES))
        if swap:
            # The sample stage still needs the actual trimmed length and original soundtrack.
            stages[-1]["workflow"]["18"] = graph["18"]
            stages[-1]["workflow"]["17"]["inputs"].update(geometry)
        graph = stages[-1]["workflow"]
    return workflow_result(mode, graph, outputs, metadata, models=models, stages=stages, family="minimax_h3",
                           inputs=_INPUTS[mode], outputs=["video/mp4"] + (["image/webp"] if "20" in outputs else []),
                           custom_node_types=_CUSTOM)
