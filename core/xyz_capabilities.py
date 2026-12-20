"""Backend-advertised XYZ controls intersected with executable app parameters."""
from __future__ import annotations

import copy
import hashlib
import itertools
import json
import math
import re
from concurrent.futures import ThreadPoolExecutor

# 샘플러 클래스 목록은 선택 화면·컴파일러와 한 곳에서 공유한다.
from core.comfy_node_classes import SAMPLER_NODES


LABELS = {"steps": "Steps", "cfg_scale": "CFG Scale", "seed": "Seed", "width": "Width",
          "height": "Height", "sampler_name": "Sampler", "scheduler": "Scheduler", "model": "Model",
          "prompt_sr": "Prompt S/R", "negative_sr": "Negative S/R", "distilled_cfg_scale": "Shift",
          "denoising_strength": "Hires denoising", "text_encoder": "Text Encoder",
          "routed_limit": "[Routed] 상한",
          "lora_mix_on": "[LoRA Mix] 켜기",
          "lora_mix_shares": "[LoRA Mix] 비중",
          "lora_mix_blocks": "[LoRA Mix] 블록 역할·구간 탐색",
          "lora_mix_norm": "[LoRA Mix] 정규화 방식",
          "lora_mix_limit": "[LoRA Mix] 상한",
          "lora_mix_equalize": "[LoRA Mix] ||ΔW|| 크기 맞춤",
          "lora_mix_emphasis": "[LoRA Mix] 프롬프트 강조 → 비중",
          "lora_mix_fit": "[LoRA Mix] 항상 상한 맞춤 (fit)",
          "lora_mix_dora": "[DoRA] 순서 무관 합산"}

BOOL_CHOICES = ("True", "False")
LORA_MIX_SHARE_PRESETS = (
    {"label": "3단계 (1:0·1:1·0:1)", "values": "1:0, 1:1, 0:1"},
    {"label": "5단계 그라데이션", "values": "1:0, 1:0.5, 1:1, 0.5:1, 0:1"},
    {"label": "비중 강조 (1.5:0.5~0.5:1.5)", "values": "1.5:0.5, 1:1, 0.5:1.5"},
)
LORA_MIX_BLOCK_PRESETS = (
    {"label": "🔍 전체 5구간 탐색 (all·b1~b5)", "values": "all, b1, b2, b3, b4, b5"},
    {"label": "🎭 역할 비교 (all·face·surface·micro)", "values": "all, face, surface, micro"},
)
LORA_MIX_AXIS_KEYS = frozenset({
    "lora_mix_on", "lora_mix_shares", "lora_mix_blocks", "lora_mix_norm", "lora_mix_limit", "lora_mix_equalize",
    "lora_mix_emphasis", "lora_mix_fit", "lora_mix_dora",
})
_PROMPT_LORA_TAG_RE = re.compile(r"<lora:([^:>]+):([^>]+)>", re.IGNORECASE)

# ── Text Encoder 축 (sam-extra 0.34.0 의 Forge XYZ '[Modules] Text Encoder' 축과 같은 뜻) ─────────────────────────────
# 칸마다 보통 생성이 쓸 모듈 목록에서 TE 만 그 파일로 바꾼다. VAE·그 밖의 모듈은 그대로다. 보통 생성이 쓸 목록은
# - 앱 VAE·TE 칩을 골랐으면 그 목록(요청의 forge_additional_modules) — 칸이 그 TE 칸을 바꾼 목록을 싣는다(replace_text_encoder).
# - 칩이 비었으면 Forge 는 요청에 모듈을 싣지 않아 Forge 드롭다운의 지금 목록을 쓴다(Anima 사용자 대부분 — 예: qwen_image_vae +
#   qwen_3_06b_base). 그래서 칸은 목록 대신 TE 선택만 비공개 키(FORGE_TE_CELL_KEY)로 싣고, WebUI 백엔드가 Forge 의 지금 목록
#   (앞 XYZ 가 바꿔 둔 채면 그 전 목록)에서 TE 만 바꾼다(forge_te_cell_modules). 칩이 빈 ComfyUI 는 보통 생성도 체크포인트 내장
#   VAE·TE 라 칸이 [그 TE](또는 'Use current' 면 빈 목록 = 내장)를 싣는 지금 길 그대로다.
# 앱 XYZ 는 칸마다 따로 생성하는 대기열이라 Forge·ComfyUI 모두 보통 생성과 같은 길로 간다: Forge 는 모듈이 바뀐 칸에서
# /sdapi/v1/options 로 모듈을 바꿔 모델을 다시 불러오고(드롭다운에서 고를 때와 같음 — backends/webui_backend.
# _switch_model_if_needed), ComfyUI 는 컴파일러가 그 파일을 CLIP 로더에 넣는다. 그래서 Forge XYZ 의 기본 'VAE' 축이 형식이 다른
# VAE 를 덮어써 검은 칸이 나던 문제(sam-extra 0.34.0 이 고침)는 앱 XYZ 에 없다 — 앱은 Forge XYZ 스크립트를 부르지 않는다.
TEXT_ENCODER = "text_encoder"
TEXT_ENCODER_CURRENT = "Use current"   # 칸에서 TE 를 바꾸지 않는다(보통 생성의 목록 그대로) — 확장의 'Use Forge current'
# 확장이 Forge XYZ 에 더한 축 라벨 — 앱 Text Encoder 축이 같은 일을 하므로 '실행하지 않는 확장 축' 목록에 넣지 않는다
FORGE_TEXT_ENCODER_AXIS = "[Modules] Text Encoder"
TEXT_ENCODER_NOTE = ("Text Encoder 축은 칸마다 보통 생성이 쓸 모듈 목록에서 TE 만 그 파일로 바꿉니다(VAE 등은 그대로 — 앱 VAE·TE "
                     "칩이 비었으면 Forge 는 Forge 에서 고른 목록, ComfyUI 는 체크포인트 내장). 바뀌는 칸마다 모델을 다시 "
                     "불러오므로 X 축(가장 바깥 반복)에 두면 가장 적게 다시 불러옵니다.")
# 칩이 빈 Forge 칸의 TE 선택 — {"value": 파일 | None('Use current'), "encoders": [TE 칩 선택지 = 축 값의 파일들]}. WebUI 백엔드가
# 떼어(_generate) Forge 의 지금 목록에서 그 TE 만 바꾼 목록을 옵션으로 보낸다. 목록 중 어느 것이 TE 인지는 파일을 읽지 않고
# 앱이 아는 TE 파일(텍스트 인코더 폴더 — TE 칩 선택지)과 파일 이름으로 가른다. 요청에 싣지 않는다(ComfyUI 대기열은
# ui/xyz_actions 가 뗀다).
FORGE_TE_CELL_KEY = "_forge_te_cell"
# Text Encoder 축을 쓴 칸의 비공개 표시 — Forge 는 칸의 모듈 목록을 옵션(config.json 에도 저장)으로 바꾸므로, WebUI 백엔드가
# 처음 바꾸기 전 목록을 기억했다가 모듈 키 없이 오는 다음 요청(VAE·TE 칩이 빈 보통 생성 등) 때 되돌린다
# (backends/webui_backend._switch_model_if_needed). 확장의 '[Modules] Text Encoder' 축이 칸의 로딩 파라미터만 바꾸고 칸이 끝나면
# 되돌려 config.json·드롭다운을 건드리지 않는 것과 같은 결과다. 요청에 싣지 않는다(WebUI 백엔드가 떼고, ComfyUI 대기열은
# ui/xyz_actions 가 뗀다 — 그래프는 칸마다 새로 만들어 남는 상태가 없다).
TRANSIENT_MODULES_KEY = "_forge_modules_transient"
# These are application execution/safety bounds, not invented server choices.
BOUNDS = {"steps": (1, 150, "integer"), "cfg_scale": (1, 30, "number"),
          "seed": (-1, 2**32 - 1, "integer"), "width": (64, 4096, "integer"),
          "height": (64, 4096, "integer"), "distilled_cfg_scale": (0, 100, "number"),
          "denoising_strength": (0, 1, "number"),
          "routed_limit": (0.1, 2.0, "number"),
          "lora_mix_limit": (0.05, 4.0, "number")}
MAX_JOBS = 256
KREA2_NOTE = "Krea2 전용 생성은 일반 XYZ 샘플링 축을 사용하지 않습니다."


def _krea2_result():
    return {"axes": [], "unsupported": [], "notes": [KREA2_NOTE]}


def backend_identity(kind, backend):
    # A transport-safe identifier; never broadcast private URLs/credentials.
    text = f"{kind}\n{backend.api_url.rstrip('/')}"
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:24]


def _axis(key, spec=None, *, choices=None, source=""):
    result = {"id": key, "label": LABELS[key], "source": source}
    if choices is not None:
        values = list(dict.fromkeys(x for x in choices if isinstance(x, str) and x))
        return {**result, "type": "choice", "choices": values} if values else None
    if key in {"prompt_sr", "negative_sr"}:
        return {**result, "type": "replace"}
    if key == "lora_mix_shares":
        return {
            **result,
            "type": "text",
            "placeholder": "순서대로 비율: 1:0, 1:0.5, 1:1, 0.5:1, 0:1 또는 작가A:1.5+작가B:0.5",
            "presets": [dict(p) for p in LORA_MIX_SHARE_PRESETS],
        }
    if key == "lora_mix_blocks":
        return {
            **result,
            "type": "text",
            "placeholder": "5구간 탐색: all, b1, b2, b3, b4, b5 또는 illus:surface+묵밥:face",
            "presets": [dict(p) for p in LORA_MIX_BLOCK_PRESETS],
        }
    if key not in BOUNDS:
        return None
    low, high, kind = BOUNDS[key]
    spec = spec if isinstance(spec, dict) else {}
    for candidate in (spec.get("minimum", spec.get("min")),):
        if isinstance(candidate, (int, float)):
            low = max(low, candidate)
    for candidate in (spec.get("maximum", spec.get("max")),):
        if isinstance(candidate, (int, float)):
            high = min(high, candidate)
    step = 8 if key in {"width", "height"} else (0.05 if key in {"routed_limit", "lora_mix_limit"} else (1 if kind == "integer" else 0.1))
    return {**result, "type": kind, "min": low, "max": high, "step": step} if low <= high else None


def text_encoder_axis(text_encoders, *, source):
    """TE 칩 선택지 → Text Encoder 축(값 '지금 TE 그대로' + 파일들). 선택지가 없으면 None(축 없음)."""
    files = [name for name in dict.fromkeys(str(item or "").strip() for item in text_encoders or ())
             if name and name != TEXT_ENCODER_CURRENT]
    if not files:
        return None
    return _axis(TEXT_ENCODER, choices=[TEXT_ENCODER_CURRENT, *files], source=source)


def encoders_of(definition):
    """Text Encoder 축 정의 → 앱이 아는 TE 파일들(축 값 = TE 칩 선택지, 'Use current' 빼고)."""
    return [name for name in (definition or {}).get("choices") or () if name != TEXT_ENCODER_CURRENT]


def replace_text_encoder(modules, current, value):
    """forge_additional_modules 에서 지금 TE(``current`` — TE 칩 값, 하나 이하) 칸을 ``value`` 로 바꾼 새 목록.

    TE 가 없으면 ``value`` 를 더한다(TE 칩에서 그 파일을 고른 것과 같다). VAE·다른 모듈은 자리 그대로. TE 가 둘 이상이면
    (Flux CLIP-L + T5 처럼) 어느 칸을 바꿀지 앱이 모르므로 ValueError — 확장 축은 파일 헤더로 자리를 보지만 앱은 파일을
    읽지 않는다.
    """
    current = [str(item).strip() for item in current or () if str(item or "").strip()]
    if len(current) > 1:
        raise ValueError(f"Text Encoder 축: 지금 TE 가 {len(current)}개({', '.join(current)})라 칸마다 어느 것을 바꿀지 "
                         "정할 수 없습니다 — TE 를 하나만 고르거나 이 축을 빼세요")
    out, replaced = [], False
    for item in modules or ():
        if not isinstance(item, str):
            continue
        if item.strip() in current:
            if not replaced:
                out.append(value)
                replaced = True
            continue
        out.append(item)
    if not replaced:
        out.append(value)
    return out


def module_basename(name):
    """옵션의 전체 경로든 TE 칩의 하위폴더 상대경로든 파일 이름만(Forge modules_change 도 파일 이름으로 찾는다)."""
    return str(name or "").replace("\\", "/").rsplit("/", 1)[-1].strip()


def forge_text_encoders(modules, encoders):
    """``modules`` 중 TE — 앱이 아는 TE 파일(``encoders`` — TE 칩 선택지)과 파일 이름(대소문자 무시)이 같은 것."""
    known = {module_basename(item).casefold() for item in encoders or () if module_basename(item)}
    return [item for item in modules or () if module_basename(item).casefold() in known]


class ForgeTextEncoderListError(ValueError):
    """Forge 의 VAE / Text Encoder 목록에 TE 가 둘 이상 — 칩이 빈 Forge 칸이 어느 것을 바꿀지 모른다(forge_te_cell_modules).

    목록은 Forge 에서 바뀌므로 시작 클릭(ui/xyz_actions)은 이 거절이 축 목록을 받을 때 읽어 둔 목록에서 나왔으면 Forge 의
    지금 목록을 다시 읽고 한 번 더 본다.
    """


def forge_te_cell_modules(forge_modules, encoders, value):
    """칩이 빈 Forge 칸의 모듈 목록(파일 이름) — Forge 의 목록 ``forge_modules`` 에서 TE 만 ``value`` 로 바꾼다.

    ``value`` 가 None·'Use current' 면 목록 그대로. TE 가 없으면 ``value`` 를 더하고, VAE·다른 모듈은 그대로 둔다. Forge 목록에
    TE 가 둘 이상이면 어느 것을 바꿀지 앱이 모르므로 ForgeTextEncoderListError(ValueError — replace_text_encoder 의 칩 규칙과
    같다).
    """
    names = [module_basename(item) for item in forge_modules or () if isinstance(item, str) and module_basename(item)]
    if value is None or value == TEXT_ENCODER_CURRENT:
        return names
    current = forge_text_encoders(names, [*(encoders or ()), value])
    if len(current) > 1:
        raise ForgeTextEncoderListError(
            f"Text Encoder 축: Forge 에서 고른 VAE / Text Encoder 목록에 TE 가 {len(current)}개({', '.join(current)})라 "
            "칸마다 어느 것을 바꿀지 정할 수 없습니다 — Forge 에서 TE 를 하나만 고르거나 이 축을 빼세요")
    return replace_text_encoder(names, current, module_basename(value))


def _fields(schema, node):
    info = schema.get(node, {}).get("input", {})
    return {**info.get("required", {}), **info.get("optional", {})} if isinstance(info, dict) else {}


def comfy_capabilities(schema, *, workflow=None, hires=False, family="standard", text_encoders=()):
    if not isinstance(schema, dict):
        raise ValueError("ComfyUI 기능 응답이 올바르지 않습니다")
    if family == "krea2":
        return _krea2_result()
    used = set(schema)
    custom_sampler = None
    if workflow:
        candidates = [(str(key), node) for key, node in workflow.items()
                      if node.get("class_type") in SAMPLER_NODES]
        if len(candidates) == 1:
            node_id, node = candidates[0]
            custom_sampler = node["class_type"]
            visited = set()
            def visit(key):
                if key in visited or key not in workflow:
                    return
                visited.add(key)
                for value in workflow[key].get("inputs", {}).values():
                    if isinstance(value, list) and len(value) == 2 and isinstance(value[1], int):
                        visit(str(value[0]))
            visit(node_id)
            used = {workflow[key]["class_type"] for key in visited}
        else:
            used = set()
    sampler = next((name for name in ("KSampler", "KSamplerAdvanced", "ForgeNeoKSamplerCNS")
                    if name in used and name in schema and (not workflow or name == custom_sampler)), None)
    if workflow and not sampler:
        return {"axes": [], "unsupported": [], "notes": ["선택한 사용자 워크플로의 샘플러를 앱의 XYZ 설정에 안전하게 연결할 수 없습니다. KSampler/KSamplerAdvanced 워크플로가 필요합니다."]}
    axes = []
    def add(key, definition, source):
        if not isinstance(definition, (list, tuple)) or not definition:
            return
        choice = definition[0] if isinstance(definition[0], list) else None
        axis = _axis(key, definition[1] if len(definition) > 1 else {}, choices=choice, source=source)
        if axis:
            axes.append(axis)
    if sampler:
        fields = _fields(schema, sampler)
        for key, field in (("seed", "noise_seed" if sampler == "KSamplerAdvanced" else "seed"),
                           ("steps", "steps"), ("cfg_scale", "cfg"),
                           ("sampler_name", "sampler_name"), ("scheduler", "scheduler")):
            if field in fields:
                add(key, fields[field], f"{sampler}.{field}")
        if hires and "denoise" in fields:
            add("denoising_strength", fields["denoise"], f"{sampler}.denoise")
    for kind in ("ForgeNeoLatentInput", "EmptyLatentImage"):
        if kind in used:
            fields = _fields(schema, kind)
            for key in ("width", "height"):
                if key in fields and not any(axis["id"] == key for axis in axes):
                    add(key, fields[key], f"{kind}.{key}")
    text_node = next((kind for kind, field in (("CLIPTextEncode", "text"), ("CLIPTextEncodeSDXL", "text_g"),
        ("ForgeNeoAnimaQwen35Prompt", "prompt"), ("ForgeNeoAnima38V2Prompt", "prompt"))
        if kind in used and field in _fields(schema, kind)), None)
    if text_node:
        axes.extend(_axis(key, source=f"{text_node} text") for key in ("prompt_sr", "negative_sr"))
    choices = []
    for kind, field in (("CheckpointLoaderSimple", "ckpt_name"), ("UNETLoader", "unet_name"),
                        ("ForgeNeoAnima38V2Loader", "model_name")):
        if kind in used:
            definition = _fields(schema, kind).get(field, [])
            if definition and isinstance(definition[0], list):
                choices.extend(definition[0])
    if choices:
        axes.append(_axis("model", choices=choices, source="ComfyUI model loader choices"))
    if "ForgeNeoModelSamplingShift" in used and "shift" in _fields(schema, "ForgeNeoModelSamplingShift"):
        add("distilled_cfg_scale", _fields(schema, "ForgeNeoModelSamplingShift")["shift"], "ForgeNeoModelSamplingShift.shift")
    notes = ["현재 앱의 T2I 실행 경로에 적용 가능한 서버 필드만 표시합니다."]
    # Text Encoder: 앱이 그래프를 만들 때만(컴파일러가 forge_additional_modules 를 CLIP 로더에 넣는다) — 사용자 워크플로는
    # 그 그래프의 로더를 그대로 쓰므로 앱 TE 선택이 닿지 않는다
    te_axis = text_encoder_axis(text_encoders, source="forge_additional_modules → CLIPLoader") if not workflow else None
    if te_axis:
        axes.append(te_axis)
        notes.append(TEXT_ENCODER_NOTE)
    if not workflow and "AIStudioLoraStack" in schema:
        stack_fields = _fields(schema, "AIStudioLoraStack")
        norm_def = stack_fields.get("mix_norm")
        norm_choices = norm_def[0] if isinstance(norm_def, (list, tuple)) and norm_def and isinstance(norm_def[0], list) else ["l2", "l1", "off"]
        limit_spec = stack_fields.get("mix_limit", [None, {}])
        limit_meta = limit_spec[1] if isinstance(limit_spec, (list, tuple)) and len(limit_spec) > 1 and isinstance(limit_spec[1], dict) else {}
        axes.append(_axis("routed_limit", {"min": 0.1, "max": 2.0}, source="AIStudioLoraStack routed cap"))
        axes.append(_axis("lora_mix_on", choices=BOOL_CHOICES, source="AIStudioLoraStack mix"))
        axes.append(_axis("lora_mix_shares", source="AIStudioLoraStack mix shares"))
        axes.append(_axis("lora_mix_blocks", source="AIStudioLoraStack mix block roles"))
        axes.append(_axis("lora_mix_norm", choices=norm_choices, source="AIStudioLoraStack.mix_norm"))
        axes.append(_axis("lora_mix_limit", limit_meta, source="AIStudioLoraStack.mix_limit"))
        axes.append(_axis("lora_mix_equalize", choices=BOOL_CHOICES, source="AIStudioLoraStack.mix_equalize"))
        axes.append(_axis("lora_mix_emphasis", choices=BOOL_CHOICES, source="AIStudioLoraStack.mix_emphasis"))
        axes.append(_axis("lora_mix_fit", choices=BOOL_CHOICES, source="AIStudioLoraStack.mix_fit"))
    if not workflow and "ForgeNeoDoraInferenceMode" in schema:
        axes.append(_axis("lora_mix_dora", choices=BOOL_CHOICES, source="ForgeNeoDoraInferenceMode.multi_lora"))
    return {"axes": axes, "unsupported": [], "notes": notes}


def forge_capabilities(openapi, *, scripts=(), samplers=(), schedulers=(), models=(), hires=False, family="standard",
                       text_encoders=()):
    if not isinstance(openapi, dict):
        raise ValueError("Forge API schema 응답이 올바르지 않습니다")
    if family == "krea2":
        return _krea2_result()
    try:
        body = openapi["paths"]["/sdapi/v1/txt2img"]["post"]["requestBody"]["content"]["application/json"]["schema"]
        if "$ref" in body:
            body = openapi["components"]["schemas"][body["$ref"].rsplit("/", 1)[-1]]
        fields = body["properties"]
    except (KeyError, TypeError):
        raise ValueError("Forge txt2img API schema를 확인할 수 없습니다") from None
    axes = []
    for key in BOUNDS:
        if key in fields and (key != "denoising_strength" or hires):
            axis = _axis(key, fields[key], source=f"txt2img.{key}")
            if axis:
                axes.append(axis)
    for key, field in (("prompt_sr", "prompt"), ("negative_sr", "negative_prompt")):
        if field in fields:
            axes.append(_axis(key, source=f"txt2img.{field}"))
    for key, values in (("sampler_name", [x.get("name") for x in samplers if isinstance(x, dict)]),
                        ("scheduler", [x.get("label") or x.get("name") for x in schedulers if isinstance(x, dict)])):
        if key in fields:
            axis = _axis(key, choices=values, source=f"sdapi/v1/{'samplers' if key == 'sampler_name' else 'schedulers'}")
            if axis:
                axes.append(axis)
    model_axis = _axis("model", choices=[x.get("title") for x in models if isinstance(x, dict)], source="sdapi/v1/sd-models")
    if model_axis:
        axes.append(model_axis)
    te_axis = text_encoder_axis(text_encoders, source="forge_additional_modules")
    if te_axis:
        axes.append(te_axis)
    advertised = []
    for script in scripts if isinstance(scripts, list) else ():
        if (isinstance(script, dict) and not script.get("is_img2img")
                and str(script.get("name", "")).replace(" ", "").casefold() in {"x/y/zplot", "xyzplot"}):
            for arg in script.get("args", []):
                if str(arg.get("label", "")).casefold() == "x type":
                    advertised = [x for x in arg.get("choices", []) if isinstance(x, str)]
    mapped = {axis["label"] for axis in axes} | {"Nothing", "Schedule type", "Checkpoint name", "Size", "Distilled CFG Scale"}
    if te_axis:
        mapped.add(FORGE_TEXT_ENCODER_AXIS)
    notes = ["Forge XYZ 스크립트의 임의 확장 축은 실행하지 않습니다. API와 앱이 함께 지원하는 축만 사용합니다."]
    if te_axis:
        notes.append(TEXT_ENCODER_NOTE)
    return {"axes": axes, "unsupported": [label for label in advertised if label not in mapped], "notes": notes}


def fetch_capabilities(backend, kind, *, hires=False, family="standard", text_encoders=()):
    if kind not in {"comfyui", "webui"}:
        raise ValueError("지원하지 않는 XYZ 백엔드입니다")
    if family == "krea2":
        # Krea2는 어차피 빈 축이므로 서버 스키마를 받으러 네트워크를 타지 않는다.
        result = _krea2_result()
    elif kind == "comfyui":
        workflow = backend._load_configured_workflow("txt2img")
        result = comfy_capabilities(backend.get_object_info(), workflow=workflow, hires=hires, family=family,
                                    text_encoders=text_encoders)
    elif kind == "webui":
        import requests
        endpoints = {"openapi": "/openapi.json", "scripts": "/sdapi/v1/script-info",
                     "samplers": "/sdapi/v1/samplers", "schedulers": "/sdapi/v1/schedulers",
                     "models": "/sdapi/v1/sd-models"}
        def read(pair):
            name, path = pair
            response = requests.get(backend.api_url.rstrip("/") + path, timeout=15)
            if response.status_code == 404 and name != "openapi":
                return name, []
            response.raise_for_status()
            data = response.json()
            if not isinstance(data, dict if name == "openapi" else list):
                raise ValueError("백엔드 기능 응답 형식이 올바르지 않습니다")
            return name, data
        with ThreadPoolExecutor(max_workers=5) as executor:
            data = dict(executor.map(read, endpoints.items()))
        result = forge_capabilities(data.pop("openapi"), **data, hires=hires, family=family, text_encoders=text_encoders)
    result.update(backend=kind, backendId=backend_identity(kind, backend), maxJobs=MAX_JOBS)
    result["capabilityId"] = hashlib.sha256(json.dumps(result, sort_keys=True, ensure_ascii=False).encode()).hexdigest()[:24]
    return result


def _extract_mix_members_from_prompt(prompt: str, mix_cfg: dict, lora_entries=None) -> list[dict]:
    """Ordered mixed LoRAs in `prompt` for `[LoRA Mix] 비중` / `블록 역할` validation and mapping."""
    from comfy_custom_nodes.ai_studio_forge_parity.xyz_lora_mix import _short_stem, enrich_member_aliases
    from core.lora_mix import DEFAULT_GROUP, sanitize_mix_block, sanitize_mix_group, sanitize_mix_share

    apply_all = mix_cfg.get("apply_all") is not False
    entry_map: dict[str, dict] = {}
    for entry in lora_entries or ():
        if isinstance(entry, dict):
            raw_name = str(entry.get("name") or "").strip()
            for candidate in (raw_name.casefold(), _short_stem(raw_name).casefold()):
                if candidate and candidate not in entry_map:
                    entry_map[candidate] = entry

    members: list[dict] = []
    seen: set[str] = set()
    for match in _PROMPT_LORA_TAG_RE.finditer(str(prompt or "")):
        name, rest = match.group(1).strip(), match.group(2)
        parts = rest.split(":")
        if any(p.lower().startswith("rc=") for p in parts):
            continue
        key = name.casefold()
        if not key or key in seen:
            continue
        entry = entry_map.get(key, {})
        override = sanitize_mix_group(entry.get("mixGroup"))
        if override == "off":
            continue
        explicit_mix = next((p.split("=", 1)[1] for p in parts if p.lower().startswith("mix=") and "=" in p), "")
        explicit_blk = next(
            (sanitize_mix_block(p.split("=", 1)[1]) for p in parts if p.lower().startswith(("blk=", "block=")) and "=" in p),
            "",
        )
        group = override or explicit_mix or (DEFAULT_GROUP if apply_all else "")
        if not group:
            continue
        clean_parts = [p for p in parts if not p.lower().startswith(("mix=", "blk=", "block="))]
        try:
            tag_w = float(clean_parts[0]) if clean_parts else 1.0
        except ValueError:
            tag_w = 1.0
        raw_w = entry.get("weight")
        base_w = float(raw_w) if isinstance(raw_w, (int, float)) and not isinstance(raw_w, bool) and math.isfinite(raw_w) else tag_w
        seen.add(key)
        full_entry = str(entry.get("path") or entry.get("file") or entry.get("name") or name).strip()
        members.append(enrich_member_aliases({
            "name": name,
            "stem": _short_stem(name),
            "strength": base_w,
            "group": group,
            "default_share": sanitize_mix_share(entry.get("mixShare")),
            "default_block": sanitize_mix_block(entry.get("mixBlock")) or explicit_blk,
        }, full_entry=full_entry))
    return members


def _sync_prompt_lora_mix(
    prompt: str,
    mix_cfg: dict,
    lora_entries=None,
    share_overrides: dict[str, float] | None = None,
    block_overrides: dict[str, str] | None = None,
) -> str:
    """Keep `<lora:...>` tags in `prompt` synchronized with `mix_cfg` (attaching or stripping `:mix=<group>` / `:blk=<role>`)."""
    from comfy_custom_nodes.ai_studio_forge_parity.xyz_lora_mix import _short_stem
    from core.lora_mix import DEFAULT_GROUP, sanitize_mix_block, sanitize_mix_group, sanitize_mix_share

    mix_on = bool(mix_cfg.get("on"))
    apply_all = mix_cfg.get("apply_all") is not False
    overrides_cf = {k.strip().casefold(): float(v) for k, v in (share_overrides or {}).items()}
    blocks_cf = (
        {k.strip().casefold(): sanitize_mix_block(v) for k, v in block_overrides.items()}
        if block_overrides is not None
        else None
    )
    entry_groups: dict[str, str] = {}
    entry_weights: dict[str, tuple[float, float]] = {}
    entry_blocks: dict[str, str] = {}
    for entry in lora_entries or ():
        if isinstance(entry, dict):
            raw_name = str(entry.get("name") or "").strip()
            if not raw_name:
                continue
            grp = sanitize_mix_group(entry.get("mixGroup"))
            blk = sanitize_mix_block(entry.get("mixBlock"))
            raw_w = entry.get("weight")
            has_w = isinstance(raw_w, (int, float)) and not isinstance(raw_w, bool) and math.isfinite(raw_w)
            for candidate in (raw_name.casefold(), _short_stem(raw_name).casefold()):
                if not candidate:
                    continue
                if grp and candidate not in entry_groups:
                    entry_groups[candidate] = grp
                if blk and candidate not in entry_blocks:
                    entry_blocks[candidate] = blk
                if has_w and candidate not in entry_weights:
                    entry_weights[candidate] = (float(raw_w), sanitize_mix_share(entry.get("mixShare")))

    def rewrite(match: re.Match) -> str:
        name, rest = match.group(1), match.group(2)
        parts = rest.split(":")
        if any(part.lower().startswith("rc=") for part in parts):
            return match.group(0)
        explicit_mix = next((part for part in parts if part.lower().startswith("mix=")), "")
        explicit_blk = next(
            (sanitize_mix_block(part.split("=", 1)[1]) for part in parts if part.lower().startswith(("blk=", "block=")) and "=" in part),
            "",
        )
        clean_parts = [part for part in parts if not part.lower().startswith(("mix=", "blk=", "block="))]
        key = name.strip().casefold()
        has_entry_w = key in entry_weights and len(clean_parts) == 1
        if not mix_on:
            if has_entry_w:
                clean_parts = [f"{entry_weights[key][0]:.2f}"]
            return f"<lora:{name}:{':'.join(clean_parts)}>"
        override = entry_groups.get(key, "")
        if override == "off":
            if has_entry_w:
                clean_parts = [f"{entry_weights[key][0]:.2f}"]
            return f"<lora:{name}:{':'.join(clean_parts)}>"
        group = override or (explicit_mix.split("=", 1)[1] if "=" in explicit_mix else (DEFAULT_GROUP if apply_all else ""))
        if not group:
            if has_entry_w:
                clean_parts = [f"{entry_weights[key][0]:.2f}"]
            return f"<lora:{name}:{':'.join(clean_parts)}>"
        if key in overrides_cf and len(clean_parts) == 1:
            if has_entry_w:
                base_w = entry_weights[key][0]
            else:
                try:
                    base_w = float(clean_parts[0])
                except ValueError:
                    base_w = 1.0
            eff_w = base_w * overrides_cf[key]
            if eff_w == 0.0:
                return ""
            clean_parts = [f"{eff_w:.2f}"]
        elif has_entry_w:
            base_w, share = entry_weights[key]
            if base_w * share == 0.0:
                return ""
            clean_parts = [f"{base_w * share:.2f}"]
        suffix = [explicit_mix] if (explicit_mix and not override) else [f"mix={group}"]
        if blocks_cf is not None and key in blocks_cf:
            blk_role = blocks_cf[key]
        else:
            blk_role = entry_blocks.get(key, "") or explicit_blk
        if blk_role:
            suffix.append(f"blk={blk_role}")
        return f"<lora:{name}:{':'.join(clean_parts + suffix)}>"

    updated = _PROMPT_LORA_TAG_RE.sub(rewrite, str(prompt or ""))
    updated = re.sub(r"(?:\s*,\s*){2,}", ", ", updated)
    return updated.strip(" \t,")


def build_jobs(base_payload, model, axes, capability, *, text_encoders=(), forge_modules=None,
               lora_entries=None, routed_state=None, lora_mix_state=None, library_trial=False):
    """Validate a bounded Cartesian product and preserve the full generation snapshot.

    ``text_encoders``: 지금 앱 TE 선택(TE 칩 값 — base_payload 의 forge_additional_modules 중 TE 칸). Text Encoder 축이 그
    칸을 칸마다 바꾼다(replace_text_encoder).

    ``forge_modules``: Forge(``capability["backend"] == "webui"``)에서 앱 VAE·TE 칩이 비었을 때(베이스에 모듈 없음) 보통 생성이
    쓸 Forge 의 목록(WebUIBackend.forge_module_base — 축 목록을 받을 때 읽은 것). 알면 그 목록에 TE 가 둘 이상인지 첫 칸을
    만들기 전에 본다(ForgeTextEncoderListError — 호출자는 그 뒤 Forge 에서 고쳤을 수 있으니 지금 목록으로 다시 본다). 칸은
    목록 대신 TE 선택(FORGE_TE_CELL_KEY)을 싣고, 백엔드가 칸을 보낼 때의 Forge 목록으로 다시 계산한다.
    """
    if not isinstance(axes, list) or not 1 <= len(axes) <= 3:
        raise ValueError("XYZ 축을 1–3개 선택하세요")
    # 칩이 빈 Forge — 보통 생성은 Forge 의 목록을 쓰므로 칸도 그 목록에서 TE 만 바꾼다(ComfyUI 는 빈 칩 = 체크포인트 내장)
    forge_current = capability.get("backend") == "webui" and not base_payload.get("forge_additional_modules")
    definitions = {axis["id"]: axis for axis in capability.get("axes", [])}
    normalized = []
    seen = set()
    total = 1
    for axis in axes:
        key = axis.get("id") if isinstance(axis, dict) else None
        if key not in definitions or key in seen:
            raise ValueError("현재 백엔드가 지원하지 않거나 중복된 XYZ 축입니다")
        seen.add(key)
        definition = definitions[key]
        values = axis.get("values")
        if not isinstance(values, list) or not values:
            raise ValueError("각 XYZ 축에 값을 입력하세요")
        total *= len(values)
        if total > MAX_JOBS:
            raise ValueError(f"XYZ 조합은 최대 {MAX_JOBS}개입니다")
        checked = []
        for value in values:
            kind = definition["type"]
            if kind in {"integer", "number"}:
                try:
                    number = float(value)
                except (ValueError, TypeError, OverflowError):
                    raise ValueError(f"{definition['label']}: 숫자를 입력하세요") from None
                if (isinstance(value, bool) or not math.isfinite(number) or
                        number < definition["min"] or number > definition["max"] or
                        (kind == "integer" and not number.is_integer()) or
                        (key in {"width", "height"} and number % 8)):
                    raise ValueError(f"{definition['label']}: 허용 범위/간격을 확인하세요")
                checked.append(int(number) if kind == "integer" else number)
            elif kind == "choice":
                if value not in definition["choices"]:
                    raise ValueError(f"{definition['label']}: 서버 목록에 없는 값입니다")
                checked.append(value)
            elif kind == "text":
                if not isinstance(value, str) or not value.strip() or len(value) > 1000:
                    raise ValueError(f"{definition['label']}: 값을 입력하세요")
                checked.append(value.strip())
            else:
                search = axis.get("search")
                if not isinstance(search, str) or not search or len(search) > 8000:
                    raise ValueError("S/R 검색어를 입력하세요")
                if not isinstance(value, str) or len(value) > 8000:
                    raise ValueError("S/R 대체값이 올바르지 않습니다")
                checked.append(value)
        picked = [value for value in checked if value != TEXT_ENCODER_CURRENT] if key == TEXT_ENCODER else []
        if picked and not forge_current:
            replace_text_encoder((), text_encoders, "")   # TE 가 둘 이상이면 첫 칸을 만들기 전에 거절한다
        elif picked and forge_modules is not None:
            forge_te_cell_modules(forge_modules, encoders_of(definition), picked[0])   # Forge 목록에 TE 가 둘 이상이면
        normalized.append({"id": key, "label": definition["label"], "search": axis.get("search"), "values": checked})
    used_ids = {axis["id"] for axis in normalized}
    has_mix_axis = bool(used_ids & LORA_MIX_AXIS_KEYS)
    has_mix_shares = "lora_mix_shares" in used_ids
    if library_trial and "lora_mix_on" in used_ids:
        raise ValueError("조합 비중 실험에서는 Mix 켜기/끄기 축을 함께 사용할 수 없습니다.")
    has_mix_blocks = "lora_mix_blocks" in used_ids
    has_routed_limit = "routed_limit" in used_ids
    mix_members: list[dict] = []
    if has_mix_shares or has_mix_blocks:
        from comfy_custom_nodes.ai_studio_forge_parity.xyz_lora_mix import (
            LoraMixAxisError,
            parse_block_column,
            parse_column,
        )
        from core.lora_mix import normalize_lora_mix

        seed_mix = normalize_lora_mix(lora_mix_state if isinstance(lora_mix_state, dict) else base_payload.get("_lora_mix"))
        seed_mix["on"] = True
        mix_members = _extract_mix_members_from_prompt(str(base_payload.get("prompt", "")), seed_mix, lora_entries)
        if library_trial:
            # A positional ratio may not silently apply to a different LoRA when a
            # hand-written prompt tag precedes the stack or Routed LoRA replaces one.
            from core.lora_mix import apply_mix_groups_to_entries
            expected = [item["name"] for item in apply_mix_groups_to_entries(lora_entries, seed_mix)
                        if item.get("enabled") is not False and item.get("mixGroup")]
            if len(expected) < 2 or expected != [member["name"] for member in mix_members]:
                raise ValueError("조합의 Mix 목록과 생성 프롬프트가 다릅니다. 수동 LoRA 태그와 Routed LoRA를 확인하세요.")
        if not mix_members:
            axis_title = "[LoRA Mix] 비중" if has_mix_shares else "[LoRA Mix] 블록 역할·구간 탐색"
            raise ValueError(f"{axis_title}: LoRA 스택에 믹스할 활성 LoRA를 최소 1개 이상 켜 주세요")
        if has_mix_shares:
            shares_axis = next(ax for ax in normalized if ax["id"] == "lora_mix_shares")
            try:
                for col_val in shares_axis["values"]:
                    parse_column(col_val, mix_members)
            except LoraMixAxisError as exc:
                raise ValueError(str(exc)) from None
        if has_mix_blocks:
            blocks_axis = next(ax for ax in normalized if ax["id"] == "lora_mix_blocks")
            try:
                for col_val in blocks_axis["values"]:
                    parse_block_column(col_val, mix_members)
            except LoraMixAxisError as exc:
                raise ValueError(str(exc)) from None
    if has_routed_limit:
        card = routed_state if isinstance(routed_state, dict) else None
        active_files = [f for f in (card.get("files") or ()) if isinstance(f, dict) and f.get("on")] if card else []
        if not card or not card.get("on") or not active_files:
            raise ValueError("[Routed] 상한: Routed LoRA 카드를 켜고 파일을 추가한 뒤 실행하세요")
    jobs = []
    text_encoder_axis_used = any(axis["id"] == TEXT_ENCODER for axis in normalized)
    encoders = encoders_of(definitions[TEXT_ENCODER]) if text_encoder_axis_used and forge_current else []
    for values in itertools.product(*(axis["values"] for axis in normalized)):
        payload = copy.deepcopy(base_payload)
        if text_encoder_axis_used:
            payload[TRANSIENT_MODULES_KEY] = True
        selected_model = model
        metadata = {}
        cell_mix = None
        if has_mix_axis:
            from core.lora_mix import normalize_lora_mix
            seed_mix = lora_mix_state if isinstance(lora_mix_state, dict) else payload.get("_lora_mix")
            cell_mix = normalize_lora_mix(seed_mix)
            if "lora_mix_on" not in used_ids:
                cell_mix["on"] = True
        cell_routed_limit = None
        cell_share_overrides = None
        cell_block_overrides = None
        pending_sr: list[tuple[str, str, str]] = []
        for axis, value in zip(normalized, values):
            key = axis["id"]
            if key in {"prompt_sr", "negative_sr"}:
                pending_sr.append((key, axis["search"], value))
            elif key == "model":
                selected_model = value
            elif key == "routed_limit":
                cell_routed_limit = float(value)
            elif key == "lora_mix_shares":
                from comfy_custom_nodes.ai_studio_forge_parity.xyz_lora_mix import parse_column
                cell_share_overrides = parse_column(str(value), mix_members)
            elif key == "lora_mix_blocks":
                from comfy_custom_nodes.ai_studio_forge_parity.xyz_lora_mix import parse_block_column
                cell_block_overrides = parse_block_column(str(value), mix_members)
            elif key == "lora_mix_on" and cell_mix is not None:
                cell_mix["on"] = (value == "True")
            elif key == "lora_mix_norm" and cell_mix is not None:
                cell_mix["norm"] = str(value)
            elif key == "lora_mix_limit" and cell_mix is not None:
                cell_mix["limit"] = float(value)
            elif key == "lora_mix_equalize" and cell_mix is not None:
                cell_mix["equalize"] = (value == "True")
            elif key == "lora_mix_emphasis" and cell_mix is not None:
                cell_mix["emphasis"] = (value == "True")
            elif key == "lora_mix_fit" and cell_mix is not None:
                cell_mix["fit"] = (value == "True")
            elif key == "lora_mix_dora" and cell_mix is not None:
                cell_mix["order_free_dora"] = (value == "True")
            elif key == TEXT_ENCODER and forge_current:
                # 목록은 싣지 않는다 — 모듈 키가 없어야 Forge 의 목록을 쓰는 보통 생성과 같다. WebUI 백엔드가 칸을 보낼 때
                # Forge 의 목록에서 TE 만 바꾼다('Use current' = 그 목록 그대로 — 앞 칸이 바꿔 둔 TE 를 되돌린다)
                te_value = None if value == TEXT_ENCODER_CURRENT else value
                payload[FORGE_TE_CELL_KEY] = {"value": te_value, "encoders": list(encoders)}
                # TE 를 고른 칸은 1패스 목록이 있으니 Hires 도 그 목록을 쓴다(아래 칩 칸과 같은 규칙). 'Use current' 칸은
                # 보통 생성과 같다(Hires 'Built-in' 그대로)
                if te_value and payload.get("enable_hr") and payload.get("hr_additional_modules") == []:
                    payload["hr_additional_modules"] = ["Use same choices"]
            elif key == TEXT_ENCODER:
                modules = [item for item in payload.get("forge_additional_modules") or () if isinstance(item, str)]
                if value != TEXT_ENCODER_CURRENT:
                    modules = replace_text_encoder(modules, text_encoders, value)
                # 칸마다 목록을 늘 싣는다 — 'Use current' 칸이 키 없이 가면 Forge 에는 앞 칸이 옵션으로 바꿔 둔 TE 가 남는다.
                # 칩이 빈 ComfyUI 면 빈 목록(체크포인트 내장 VAE·TE — 보통 생성과 같은 뜻)이다(칩이 빈 Forge 는 위 갈래).
                payload["forge_additional_modules"] = modules
                # 베이스에 모듈이 없어 Hires 가 'Built-in'(빈 목록)이었으면 1패스와 같은 목록을 쓰게 한다(보통 생성과
                # 같은 규칙 — ui/generator_generation: 모듈이 있으면 'Use same choices')
                if modules and payload.get("enable_hr") and payload.get("hr_additional_modules") == []:
                    payload["hr_additional_modules"] = ["Use same choices"]
            else:
                payload[key] = value
            metadata[axis["label"]] = value
        if cell_routed_limit is not None and isinstance(routed_state, dict):
            from core.routed_lora import apply_routed_card_to_prompt
            updated_card = {**copy.deepcopy(routed_state), "limit": cell_routed_limit}
            new_prompt, _, summary = apply_routed_card_to_prompt(
                str(payload.get("prompt", "")), [], updated_card, is_anima=True,
            )
            payload["prompt"] = new_prompt
            if summary:
                payload["_routed_summary"] = summary
        if cell_mix is not None:
            from core.lora_mix import normalize_lora_mix
            cell_mix = normalize_lora_mix(cell_mix)
            payload["prompt"] = _sync_prompt_lora_mix(
                str(payload.get("prompt", "")),
                cell_mix,
                lora_entries,
                share_overrides=cell_share_overrides,
                block_overrides=cell_block_overrides,
            )
            if cell_mix["on"]:
                payload["_lora_mix"] = cell_mix
            else:
                payload.pop("_lora_mix", None)
        # 작업실 전용 그래프는 체크포인트·TE 위젯 대신 family별 preset에서 로더 파일을 읽는다.
        workspace = payload.get("_workspace_params")
        if isinstance(workspace, dict):
            family = workspace.get("family")
            prefix = "qwen21" if family == "qwen" else family
            if "model" in used_ids:
                key = "checkpoint" if family == "sdxl" else f"{prefix}_unet"
                workspace.setdefault("model_preset", {})[key] = selected_model
            if text_encoder_axis_used and family in ("anima", "moss", "qwen"):
                selected_te = metadata[definitions[TEXT_ENCODER]["label"]]
                if selected_te != TEXT_ENCODER_CURRENT:
                    workspace.setdefault("model_preset", {})[f"{prefix}_clip"] = selected_te
        for sr_key, sr_search, sr_value in pending_sr:
            field = "prompt" if sr_key == "prompt_sr" else "negative_prompt"
            previous = str(payload.get(field, ""))
            replaced = previous.replace(sr_search, sr_value)
            if library_trial and field == "prompt" and _PROMPT_LORA_TAG_RE.findall(previous) != _PROMPT_LORA_TAG_RE.findall(replaced):
                raise ValueError("조합 비중 실험 중에는 Prompt S/R로 LoRA 태그를 변경할 수 없습니다.")
            payload[field] = replaced
        payload["_xyz_info"] = {"axes": metadata, "label": ", ".join(f"{k}={v}" for k, v in metadata.items())}
        # 그대로 보관해야 스택의 순서가 바뀌어도 XYZ에서 해석한 이름별 비중·역할을 적용할 수 있다.
        if cell_share_overrides is not None:
            payload["_xyz_info"]["shares"] = cell_share_overrides
        if cell_block_overrides is not None:
            payload["_xyz_info"]["blocks"] = cell_block_overrides
        payload["_xyz_model"] = selected_model
        jobs.append(payload)
    return jobs
