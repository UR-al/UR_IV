"""Execute an image workspace through the normal generation worker and its backend lease."""
from __future__ import annotations

import copy
import inspect
import io
import secrets
from collections.abc import Mapping

from PIL import Image, ImageOps, PngImagePlugin

from backends.base import GenerationResult
from core.cancellable_call import call_with_optional_cancel
from core.comfy_choice_resolver import check_required_nodes, resolve_choices
from core.comfy_upload_names import upload_content
from core.comfy_workflows import build_family_workflow
from core.generation_family import WORKSPACE_FAMILIES, canonical_workspace_family
from core.image_payload import MAX_INPUT_BYTES, decode_base64_image, probe_image_bytes
from core.model_capabilities import AccelerationPolicy
from core.path_safety import safe_input_path
from core import anima_model_kind


def _anima_checkpoint(name):
    return anima_model_kind.classify(name, cached_only=True) in (anima_model_kind.KIND_ANIMA, anima_model_kind.KIND_V2)


def _other_workspace_checkpoint(name):
    compact = ''.join(c for c in anima_model_kind.checkpoint_key(name) if c.isalnum())
    return _anima_checkpoint(name) or any(marker in compact for marker in ("krea2", "mossimage", "qwenimage"))


def validated_workspace_params(raw):
    if not isinstance(raw, Mapping):
        raise ValueError("작업공간 설정을 읽을 수 없습니다.")
    family = canonical_workspace_family(raw.get("family", raw.get("workspace_family")))
    if family not in WORKSPACE_FAMILIES:
        raise ValueError("이미지 작업공간을 선택하세요.")
    refs = raw.get("reference_images", [])
    if not isinstance(refs, list) or len(refs) > 4:
        raise ValueError("레퍼런스 이미지는 최대 네 장입니다.")
    paths = []
    for ref in refs:
        path = safe_input_path(ref) if isinstance(ref, str) else None
        if not path:
            raise ValueError("레퍼런스 이미지 경로를 확인하세요.")
        paths.append(path)
    acceleration = raw.get("acceleration", {})
    if not isinstance(acceleration, Mapping):
        raise ValueError("가속 설정을 확인하세요.")
    fields = AccelerationPolicy.__dataclass_fields__
    acceleration = {**acceleration, **{k: raw[k] for k in fields if k in raw}}
    if set(acceleration) - fields.keys():
        raise ValueError("알 수 없는 가속 설정입니다.")
    AccelerationPolicy(**acceleration)
    if type(raw.get("preserve_alpha", True)) is not bool:
        raise ValueError("PNG 알파 보존 설정을 확인하세요.")
    keys = ("model_preset", "reference_method", "reference_engine", "use_i2i_reference",
            "preserve_alpha", "reference_strength", "reference_fidelity", "reference_weights",
            "reference_roles", "snapref_mode", "two_characters", "style_strength", "reference_cards", "prompt_formatter",
            "prompt", "negative_prompt", "steps", "cfg", "width", "height")
    result = {**{k: copy.deepcopy(raw[k]) for k in keys if k in raw}, "family": family,
              "reference_images": paths, "acceleration": acceleration}
    preset = result.get("model_preset", {})
    if not isinstance(preset, dict):
        raise ValueError("작업공간 모델 선택을 확인하세요.")
    if family == "sdxl" and _other_workspace_checkpoint(preset.get("checkpoint")):
        # Qt leaves the previous combo selection intact if the requested checkpoint list is empty.
        preset.pop("checkpoint", None)
    return result


def needs_workspace_graph(settings, *, checkpoint="", comfy=False):
    """Plain checkpoint jobs retain their configured graph, LoRAs, hires and postprocessing."""
    family = settings["family"]
    if not comfy and family == "anima" and not _anima_checkpoint(checkpoint):
        raise ValueError("Anima 체크포인트를 선택하거나 ComfyUI에서 Anima 작업공간을 여세요.")
    if family == "sdxl" and _other_workspace_checkpoint(checkpoint):
        if not comfy:
            raise ValueError("SDXL 작업공간에서 사용할 체크포인트를 선택하세요.")
        return True
    if family in ("moss", "qwen", "krea2") or settings["reference_images"]:
        return True
    acceleration = settings.get("acceleration", {})
    if acceleration.get("attention_mode", "sdpa") != "sdpa":
        return True
    if family == "anima":
        return bool(settings.get("model_preset") or acceleration.get("spectrum")
                    or acceleration.get("qwen2d_vae") is False or (comfy and not _anima_checkpoint(checkpoint)))
    return False


def _read_reference(path):
    # Recheck queued paths immediately before reading, with the same policy as web /file.
    resolved = safe_input_path(path)
    if not resolved:
        raise ValueError("레퍼런스 이미지 파일을 열 수 없습니다.")
    with open(resolved, "rb") as handle:
        return handle.read(MAX_INPUT_BYTES + 1)


def _as_png(data, *, preserve_alpha=True):
    """Source coordinates follow browser EXIF orientation. Keep unassociated RGB and opacity."""
    probe_image_bytes(data)
    with Image.open(io.BytesIO(data)) as image:
        if (image.format == "PNG" and (image.mode == "RGB" or (image.mode == "RGBA" and preserve_alpha))
                and "transparency" not in image.info
                and image.getexif().get(274, 1) == 1):
            return data
        upright = ImageOps.exif_transpose(image)
        has_alpha = "A" in upright.getbands() or "transparency" in upright.info
        converted = upright.convert("RGBA" if preserve_alpha and has_alpha else "RGB")
        if not preserve_alpha:
            converted.info.pop("transparency", None)
        out = io.BytesIO()
        converted.save(out, "PNG")
        return out.getvalue()


def restore_protected_pixels(source, generated, boxes):
    """Copy source pixel bytes, including hidden RGB, even after a server-side VAE round trip."""
    if not boxes:
        return generated
    with Image.open(io.BytesIO(source)) as original, Image.open(io.BytesIO(generated)) as result:
        if result.size != original.size:
            raise ValueError("보호 박스를 복원하려면 결과와 원본 크기가 같아야 합니다.")
        image = result.convert(original.mode)
        for box in boxes:
            x, y = box["x"], box["y"]
            bounds = (x, y, x + box["width"], y + box["height"])
            image.paste(original.crop(bounds), (x, y))
        metadata = PngImagePlugin.PngInfo()
        for name, value in result.info.items():
            if isinstance(value, str):
                metadata.add_text(name, value)
        out = io.BytesIO()
        image.save(out, "PNG", pnginfo=metadata)
        return out.getvalue()


def _embed_workspace_infotext(image_data: bytes, *, prompt: str, negative_prompt: str,
                              settings: Mapping, info: Mapping, models: Mapping | None = None,
                              routed_summary: str = "", lora_mix_summary: str = "") -> bytes:
    """Losslessly add A1111/Forge ``parameters`` PNG chunk without re-encoding pixels."""
    from core.infotext import format_infotext, format_parameters_line
    from core.png_chunks import PNG_SIGNATURE, replace_text_chunk

    if not isinstance(image_data, (bytes, bytearray)) or not image_data.startswith(PNG_SIGNATURE):
        return image_data
    model_map = models if isinstance(models, Mapping) else {}
    preset = settings.get("model_preset") if isinstance(settings.get("model_preset"), Mapping) else {}
    model_name = (
        model_map.get("anima_unet") or model_map.get("moss_unet") or model_map.get("krea2_unet")
        or model_map.get("qwen21_unet") or model_map.get("checkpoint")
        or preset.get("anima_unet") or preset.get("moss_unet") or preset.get("krea2_unet")
        or preset.get("qwen21_unet") or preset.get("checkpoint") or ""
    )
    vae_name = (
        model_map.get("anima_vae") or model_map.get("moss_vae") or model_map.get("krea2_vae")
        or model_map.get("qwen21_vae") or preset.get("anima_vae") or preset.get("moss_vae")
        or preset.get("krea2_vae") or preset.get("qwen21_vae") or ""
    )
    width = info.get("width") or settings.get("width")
    height = info.get("height") or settings.get("height")
    param_dict = {
        "Steps": info.get("steps") or settings.get("steps"),
        "Sampler": info.get("sampler_name") or settings.get("sampler"),
        "Schedule type": info.get("scheduler") or settings.get("scheduler"),
        "CFG scale": info.get("cfg") if info.get("cfg") is not None else settings.get("cfg"),
        "Seed": info.get("seed") if info.get("seed") is not None else settings.get("seed"),
        "Size": f"{width}x{height}" if width and height else None,
        "Model": str(model_name) if model_name else None,
        "VAE": str(vae_name) if vae_name else None,
        "Denoising strength": (
            info.get("denoise")
            if isinstance(info.get("denoise"), (int, float)) and float(info.get("denoise")) < 1.0
            else None
        ),
        "Routed": routed_summary or None,
        "LoRA mix": lora_mix_summary or None,
    }
    params_line = format_parameters_line(param_dict)
    infotext = format_infotext(prompt, negative_prompt, params_line)
    if not infotext:
        return image_data
    try:
        return replace_text_chunk(bytes(image_data), "parameters", infotext)
    except Exception:
        return image_data


def run_workspace_generation(backend, operation, payload, progress_callback=None, cancel_check=None):
    """One brush pass and one pass per captioned box, in drawing order, under the worker lease."""
    settings = dict(payload["_workspace_params"])
    family = settings.pop("family")
    method = settings.pop("reference_method", "")
    if backend.get_backend_type() != "comfyui":
        raise ValueError("이 작업공간의 생성에는 ComfyUI 백엔드가 필요합니다.")
    refs = settings.pop("reference_images", [])
    if family == "qwen" and operation == "i2i" and len(refs) > 3:
        raise ValueError("Qwen은 원본 <image1> 외에 참조를 최대 세 장 받습니다.")
    if family == "anima" and settings.get("reference_engine") == "siglip2" and len(refs) > 1:
        raise ValueError("Anima SigLIP2 참조는 한 장만 선택하세요.")
    if family == "krea2" and payload.get("krea2_reference_image") and len(refs) > 3:
        raise ValueError("Krea2는 아이덴티티 참조를 포함해 네 장까지 받습니다. 작업공간 참조를 세 장 이하로 줄여 주세요.")

    def check_cancelled():
        if cancel_check and cancel_check():
            raise ValueError("생성이 취소되었습니다.")

    def upload(data, prefix):
        check_cancelled()
        return upload_content(backend, data, prefix, "png", "image/png", cancel_check=cancel_check)

    check_cancelled()
    schema = backend.get_object_info()
    if not isinstance(schema, dict) or not schema:
        raise ValueError("ComfyUI /object_info에서 사용 가능한 노드를 확인하지 못했습니다.")
    preserve_alpha = settings.get("preserve_alpha", True)
    refs = [upload(_as_png(_read_reference(path), preserve_alpha=preserve_alpha), "workspace_ref") for path in refs]
    if family == "krea2" and payload.get("krea2_reference_image"):
        identity = _as_png(decode_base64_image(payload["krea2_reference_image"], label="Krea2 아이덴티티"),
                           preserve_alpha=preserve_alpha)
        settings["reference_image"] = upload(identity, "workspace_identity")
    if family == "krea2" and "krea2_fidelity" in payload:
        settings["fidelity"] = payload["krea2_fidelity"]
    seed = int(payload.get("seed", -1))
    if seed < 0:
        seed = secrets.randbits(32)
    settings.update(prompt=payload.get("prompt", ""), negative_prompt=payload.get("negative_prompt", ""),
                    steps=payload["steps"], cfg=payload["cfg_scale"], width=payload["width"], height=payload["height"],
                    seed=seed, reference_images=refs)
    if isinstance(payload.get("_lora_mix"), Mapping) and payload["_lora_mix"].get("on") is True:
        settings["lora_mix"] = dict(payload["_lora_mix"])
    if payload.get("sampler_name"):
        from core.comfy_workflow_compiler import ComfyWorkflowCompiler
        from core.krea2_generation import normalise_sampler
        settings["sampler"] = (normalise_sampler(payload["sampler_name"]) if family in ("qwen", "krea2")
                               else ComfyWorkflowCompiler._comfy_sampler(payload["sampler_name"]))
        if payload.get("scheduler"):
            settings["scheduler"] = ComfyWorkflowCompiler._comfy_scheduler(payload["scheduler"],
                                                                           sampler_text=payload["sampler_name"])
    edit = payload.get("_inpaint_edit", {})
    if edit.get("lanpaint") and "LanPaint_KSampler" not in schema:
        raise ValueError("ComfyUI 서버에 LanPaint v2.1 샘플러가 없습니다.")
    boxes = edit.get("region_boxes", [])
    protected = edit.get("protected_boxes", [])
    if edit:
        settings.update(protected_boxes=protected, lanpaint=edit.get("lanpaint", False))
        if edit.get("clothing_mode") in ("color", "contour"):
            settings["clothing_mode"] = edit["clothing_mode"]
    source = None
    if operation == "i2i":
        source = _as_png(decode_base64_image(payload["init_images"][0], label="원본"))
        probe = probe_image_bytes(source)
        settings["source_size"] = (probe.width, probe.height)
        settings["denoise"] = payload.get("denoising_strength", .75)
        mode = "regional_edit" if edit or payload.get("mask") else "i2i"
    else:
        mode = "t2i"
        if refs:
            if family == "qwen" or (family, method) in {("krea2", "edit"), ("moss", "i2i")}:
                settings["input_image"] = refs.pop(0)
                mode = "multi" if family == "qwen" and refs else "i2i"
            else:
                mode = "reference"
    passes = []
    if payload.get("mask"):
        brush = _as_png(decode_base64_image(payload["mask"], label="마스크"))
        passes.append({"brush_mask": upload(brush, "workspace_brush")})
    for box in boxes:
        geometry = {k: box[k] for k in ("x", "y", "width", "height")}
        passes.append({"region_boxes": [geometry], "prompt": box["caption"] or settings["prompt"],
                       "denoise": box["denoise"]})
    if not passes:
        passes.append({})
    current = source
    result = None
    last_models = None
    for item in passes:
        check_cancelled()
        params = {**settings, **item}
        if current is not None:
            if params.get("denoise") == 0:
                continue
            params["input_image"] = upload(current, "workspace_source")
        built = build_family_workflow(family, mode, params, object_info=schema)
        check_required_nodes(built, set(schema))
        resolve_choices(built, schema)
        last_models = (built.get("metadata") or {}).get("models")
        check_cancelled()
        disable_preview = bool((settings.get("acceleration") or {}).get("disable_live_preview", False))
        run_fn = backend.run_workflow
        if disable_preview:
            try:
                sig = inspect.signature(run_fn)
                if "disable_preview" in sig.parameters or any(
                    p.kind == inspect.Parameter.VAR_KEYWORD for p in sig.parameters.values()
                ):
                    def _run_no_preview(wf, cb=None, cc=None):
                        return backend.run_workflow(wf, cb, cc, disable_preview=True)
                    run_fn = _run_no_preview
            except (TypeError, ValueError):
                pass
        result = call_with_optional_cancel(run_fn, built["workflow"], progress_callback,
                                           cancel_check=cancel_check)
        if not result.success:
            return result
        if not result.image_data:
            raise ValueError("ComfyUI가 이미지 결과를 반환하지 않았습니다.")
        current = restore_protected_pixels(source, result.image_data, protected)
        result.info = {**built.get("metadata", {}), **(result.info or {})}
    info = dict(result.info) if result else {}
    info.update(generation_family=family, seed=seed, prompt=settings["prompt"],
                negative_prompt=settings["negative_prompt"], steps=settings["steps"], cfg_scale=settings["cfg"])
    if isinstance(current, (bytes, bytearray)):
        from core.lora_mix import lora_mix_infotext
        current = _embed_workspace_infotext(
            current,
            prompt=str(settings.get("prompt") or ""),
            negative_prompt=str(settings.get("negative_prompt") or ""),
            settings=settings,
            info=info,
            models=last_models,
            routed_summary=str(payload.get("_routed_summary") or ""),
            lora_mix_summary=lora_mix_infotext(payload.get("_lora_mix")),
        )
    return GenerationResult(success=True, image_data=current, info=info)
