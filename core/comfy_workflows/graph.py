"""CPU-only ComfyUI API prompt construction and server-side model selection."""
from __future__ import annotations

from collections.abc import Mapping
from copy import deepcopy
from fnmatch import fnmatchcase
import math

from core.creator_workflows import CreatorWorkflowError, _relative_filename


def _norm(name):
    return name.replace("\\", "/").casefold()


def resolve_installed_model(preferred, available_choices, fallback_patterns=()):
    """Return the server's spelling. Patterns are ordered, basename-relative globs.

    Pass an empty pattern tuple for a user selection. An ambiguous basename or
    an unavailable selection fails before queueing.
    """
    choices = sorted((s for s in available_choices if isinstance(s, str)), key=lambda s: (_norm(s), s))
    if preferred in choices:
        return preferred
    requested = _norm(preferred)
    same_path = [name for name in choices if _norm(name) == requested]
    if len(same_path) == 1:
        return same_path[0]
    if same_path:
        raise CreatorWorkflowError(f"Ambiguous model {preferred!r}: {same_path}")
    if "/" not in requested:
        matches = [s for s in choices if _norm(s).rsplit("/", 1)[-1] == requested]
        if len(matches) == 1:
            return matches[0]
        if len(matches) > 1:
            raise CreatorWorkflowError(f"Ambiguous model {preferred!r}: {matches}")
    for pattern in fallback_patterns:
        for name in choices:
            if fnmatchcase(_norm(name).rsplit("/", 1)[-1], _norm(pattern)):
                return name
    raise CreatorWorkflowError(f"Model {preferred!r} is unavailable in /object_info")


def choices_for(object_info, class_type, input_name):
    sections = (object_info or {}).get(class_type, {}).get("input", {})
    spec = {**sections.get("required", {}), **sections.get("optional", {})}.get(input_name)
    if spec and isinstance(spec[0], (tuple, list)):
        return spec[0]
    if spec and spec[0] == "COMBO" and len(spec) > 1:
        return spec[1].get("options")
    return None


def model_choice(params, key, default, patterns, object_info, class_type, input_name):
    preset = params.get("model_preset") or {}
    explicit = key in params or key in preset
    preferred = _relative_filename(params.get(key, preset.get(key, default)), key)
    choices = choices_for(object_info, class_type, input_name)
    if choices is None:
        return preferred
    try:
        return resolve_installed_model(preferred, choices, () if explicit else patterns)
    except CreatorWorkflowError as exc:
        raise CreatorWorkflowError(f"{class_type}.{input_name}: {exc}") from exc


# Patterns are specific to a model's role. In particular, a text encoder tail,
# image-only H3 checkpoint, or ordinary Krea diffusion model cannot stand in for
# the full text encoder, video model, or Turbo model respectively.
_CREATOR_MODELS = {
    "h3_unet": ("UNETLoader", "unet_name", ("10Eros_Max_h3_hybrid*.safetensors", "DasiwaMinimaxH3_dasiwaHybrid*.safetensors")),
    "h3_ref_unet": ("UNETLoader", "unet_name", ("*Singularity_ref2va*.safetensors", "DasiwaMinimaxH3*REF2VA*.safetensors")),
    "h3_singularity_unet": ("UNETLoader", "unet_name", ("*Singularity_ref2va*.safetensors",)),
    "h3_clip": ("CLIPLoader", "clip_name", ("qwen3vl_32b_minimax_h3_bf16*.safetensors", "qwen3vl_32b_minimax_h3_ultra*.safetensors")),
    "h3_video_vae": ("VAELoader", "vae_name", ("minimax*h3*video*vae*.safetensors",)),
    "h3_audio_vae": ("VAELoader", "vae_name", ("minimax*h3*audio*vae*.safetensors",)),
    "h3_turbo_lora": ("LoraLoaderModelOnly", "lora_name", ("minimax_h3_turbo*.safetensors", "minimax_h3_fl2v_turbo*.safetensors")),
    "h3_ref_turbo_lora": ("LoraLoaderModelOnly", "lora_name", ("minimax_h3_ref2v_turbo*comfyui*.safetensors",)),
    "h3_pdmd_lora": ("LoraLoaderModelOnly", "lora_name", ("minimax*h3*pdmd*4nfe*.safetensors",)),
    "krea2_unet": ("UNETLoader", "unet_name", ("krea2_turbo_bf16*.safetensors", "krea2_turbo*.safetensors")),
    "krea2_clip": ("CLIPLoader", "clip_name", ("qwen3vl_4b_bf16*.safetensors", "qwen3vl_4b*.safetensors")),
    "krea2_vae": ("VAELoader", "vae_name", ("qwen_image_vae.safetensors",)),
    "krea2_identity_lora": ("LoraLoaderModelOnly", "lora_name", ("krea2_identity_edit_v2*.safetensors", "krea2_identity_edit*.safetensors")),
    "krea2_textfusion_lora": ("LoraLoaderModelOnly", "lora_name", ("krea2*textfusion*.safetensors",)),
    "krea2_upscaler": ("UpscaleModelLoader", "model_name", ("RealESRGAN_x4plus.*", "4x-UltraSharp.pth", "4x-UltraSharpV2.safetensors")),
}


def resolve_creator_models(models, explicit_models, object_info):
    """Discover portable defaults before building. Unused optional assets may be absent."""
    result = dict(models)
    for key, preferred in models.items():
        class_type, field, patterns = _CREATOR_MODELS[key]
        choices = choices_for(object_info, class_type, field)
        if choices is None:
            continue
        try:
            result[key] = resolve_installed_model(preferred, choices, () if key in (explicit_models or {}) else patterns)
        except CreatorWorkflowError:
            # Only the model keys the selected mode actually wires are required.
            pass
    return result


def check_model_inputs(graph, object_info):
    model_fields = {(cls, key) for cls, key, _ in _CREATOR_MODELS.values()}
    for node in graph.values():
        for cls, key in model_fields:
            if node["class_type"] == cls and key in node["inputs"]:
                choices = choices_for(object_info, cls, key)
                value = node["inputs"][key]
                if choices is not None and value not in choices:
                    raise CreatorWorkflowError(f"{cls}.{key}: model {value!r} unavailable in /object_info")


def apply_vae_compile(graph, vae_ref, params, object_info=None):
    """Lossless VAE torch.compile (KJNodes TorchCompileVAE). Unaffected by LoRA weight changes."""
    if not params.get("compile_vae", False):
        return vae_ref
    name = "TorchCompileVAE"
    if object_info is not None and name not in object_info:
        raise CreatorWorkflowError(f"VAE torch.compile requires {name}")
    return graph.link(graph.add_node(
        name,
        vae=vae_ref,
        backend="inductor",
        fullgraph=False,
        mode="default",
        compile_encoder=True,
        compile_decoder=True,
    ))


def rewire_vae_compile(prompt_dict, vae_node_id, params, object_info=None):
    """Insert TorchCompileVAE after an existing VAELoader node in a template graph."""
    if not params.get("compile_vae", False):
        return prompt_dict
    vae_id = str(vae_node_id)
    if vae_id not in prompt_dict:
        return prompt_dict
    extended = WorkflowGraph(prompt_dict)
    compiled = apply_vae_compile(extended, [vae_id, 0], params, object_info)
    compile_id = compiled[0]
    updated = extended.to_prompt()
    for node_id, node in updated.items():
        if node_id == compile_id:
            continue
        inputs = node.get("inputs")
        if not isinstance(inputs, dict):
            continue
        for key, value in list(inputs.items()):
            if isinstance(value, list) and len(value) == 2 and str(value[0]) == vae_id and value[1] == 0:
                inputs[key] = list(compiled)
    return updated


def add_image_output(graph, image_ref, prefix, params):
    """Emit PreviewImage (compress_level=1, no duplicate output/ write) when fast_png_transfer is enabled."""
    if params.get("fast_png_transfer", False):
        return graph.add_node("PreviewImage", images=image_ref)
    return graph.add_node("SaveImage", images=image_ref, filename_prefix=prefix)


def apply_torch_compile(graph, model_ref, params, object_info=None):
    """Lossless torch.compile kernel fusion (Inductor). Prefers KJNodes TorchCompileModelAdvanced."""
    mode = params.get("torch_compile", "off")
    if mode == "off":
        return model_ref
    if mode not in ("inductor_dynamic", "inductor_static"):
        raise CreatorWorkflowError("torch_compile must be off, inductor_dynamic or inductor_static")
    advanced = "TorchCompileModelAdvanced"
    builtin = "TorchCompileModel"
    use_advanced = object_info is None or advanced in object_info
    if use_advanced:
        is_dynamic = mode == "inductor_dynamic"
        return graph.link(graph.add_node(
            advanced,
            model=model_ref,
            backend="inductor",
            fullgraph=False,
            mode="default" if is_dynamic else "max-autotune-no-cudagraphs",
            dynamic="true" if is_dynamic else "false",
            compile_transformer_blocks_only=True,
            dynamo_cache_size_limit=64,
            debug_compile_keys=False,
            disable_dynamic_vram=True,
        ))
    if builtin in object_info:
        return graph.link(graph.add_node(builtin, model=model_ref, backend="inductor"))
    raise CreatorWorkflowError(f"torch.compile requires {advanced} or {builtin}")


def apply_attention(graph, model_ref, params, object_info=None):
    """SageAttention requires an explicit Settings opt-in and an installed KJ patch."""
    mode = params.get("attention_mode", "sdpa")
    compile_enabled = params.get("torch_compile", "off") != "off"
    if mode == "sdpa":
        return apply_torch_compile(graph, model_ref, params, object_info)
    if mode not in ("sage", "sageattention"):
        raise CreatorWorkflowError("attention_mode must be sdpa or sage")
    name = "PathchSageAttentionKJ"
    if object_info is not None and name not in object_info:
        raise CreatorWorkflowError(f"SageAttention requires {name}")
    patched = graph.link(graph.add_node(name, model=model_ref, sage_attention="auto", allow_compile=compile_enabled))
    return apply_torch_compile(graph, patched, params, object_info)


class WorkflowGraph:
    """Numeric string IDs are stable across copies and API prompt serialization."""

    def __init__(self, prompt=None):
        self._nodes = deepcopy(prompt or {})
        self._next = max((int(k) for k in self._nodes if k.isdecimal()), default=0) + 1

    def add_node(self, class_type, **inputs):
        node_id = str(self._next)
        self._next += 1
        self._nodes[node_id] = {"class_type": class_type, "inputs": inputs}
        return node_id

    def link(self, node_id, slot=0):
        if str(node_id) not in self._nodes or type(slot) is not int or slot < 0:
            raise ValueError(f"Invalid workflow output {node_id!r}[{slot!r}]")
        return [str(node_id), slot]

    def set_input(self, node_id, name, value):
        self._nodes[str(node_id)]["inputs"][name] = value

    def to_prompt(self):
        return deepcopy(self._nodes)

    def required_classes(self):
        return sorted({node["class_type"] for node in self._nodes.values()})

    def validate_against_object_info(self, object_info):
        """Return diagnostics for schema, combo, graph link, output type and cycle errors."""
        errors = []
        dependencies = {key: [] for key in self._nodes}
        for key, node in self._nodes.items():
            cls, values = node["class_type"], node["inputs"]
            label = f"{key} {cls}"
            if cls not in object_info:
                errors.append(f"{label}: missing node class")
                continue
            sections = object_info[cls].get("input", {})
            fields, required = _expanded_fields(sections, values)
            for name in sorted(required - values.keys()):
                errors.append(f"{label}.{name}: required input missing")
            for name, value in values.items():
                spec = fields.get(name)
                if spec is None:
                    errors.append(f"{label}.{name}: unknown input")
                if isinstance(value, list) and len(value) == 2 and isinstance(value[0], str):
                    source, slot = value
                    if source not in self._nodes or type(slot) is not int or slot < 0:
                        errors.append(f"{label}.{name}: invalid link {value}")
                        continue
                    dependencies[key].append(source)
                    outputs = object_info.get(self._nodes[source]["class_type"], {}).get("output")
                    if outputs is not None and slot >= len(outputs):
                        errors.append(f"{label}.{name}: invalid output {value}")
                    elif outputs and spec and isinstance(spec[0], str) and spec[0] not in ("*", "COMBO"):
                        if outputs[slot] != "*" and not set(outputs[slot].split(",")).intersection(spec[0].split(",")):
                            errors.append(f"{label}.{name}: expected {spec[0]}, linked {outputs[slot]}")
                elif spec:
                    issue = _invalid_literal(spec, value, (cls, name) in _UPLOAD_FIELDS)
                    if issue:
                        errors.append(f"{label}.{name}: {issue}")
        visited, active = set(), set()

        def visit(key):
            if key in active:
                errors.append(f"{key}: cyclic link")
            elif key not in visited:
                active.add(key)
                for dependency in dependencies[key]:
                    visit(dependency)
                active.remove(key)
                visited.add(key)

        for key in self._nodes:
            visit(key)
        return errors


_UPLOAD_FIELDS = {("LoadImage", "image"), ("LoadImageMask", "image"), ("LoadVideo", "file")}


def _expanded_fields(sections, values):
    """Expand the same named/prefix slots and active combo branch as Comfy V3."""
    required = set(sections.get("required", ()))
    fields = {**sections.get("required", {}), **sections.get("optional", {})}
    queue = list(fields.items())
    for name, spec in queue:
        if not spec or len(spec) < 2 or not isinstance(spec[1], Mapping):
            continue
        config = spec[1]
        if "autogrow" in str(spec[0]).lower() and "template" in config:
            template = config["template"]
            names = template.get("names")
            if names is None:
                names = [f"{template['prefix']}{i}" for i in range(template["max"])]
            required.discard(name)
            fields.pop(name)
            for section, items in template["input"].items():
                for child_spec in items.values():
                    for i, child in enumerate(names):
                        dotted = f"{name}.{child}"
                        fields[dotted] = child_spec
                        if i < template.get("min", 0) and section == "required":
                            required.add(dotted)
        for option in config.get("options") or ():
            if not isinstance(option, Mapping) or option.get("key") != values.get(name):
                continue
            for section, children in option.get("inputs", {}).items():
                for child, child_spec in children.items():
                    dotted = f"{name}.{child}"
                    fields[dotted] = child_spec
                    if section == "required":
                        required.add(dotted)
                    queue.append((dotted, child_spec))
    return fields, required


def _invalid_literal(spec, value, is_upload):
    kind = spec[0]
    config = spec[1] if len(spec) > 1 and isinstance(spec[1], Mapping) else {}
    choices = kind if isinstance(kind, (list, tuple)) else config.get("options")
    if choices is not None:
        if not is_upload and value not in [o.get("key") if isinstance(o, Mapping) else o for o in choices]:
            return f"unavailable choice {value!r}"
        return None
    primitives = {"INT": (int,), "FLOAT": (float, int), "BOOLEAN": (bool,), "STRING": (str,)}
    if kind in primitives and type(value) not in primitives[kind]:
        return f"expected {kind}, received {value!r}"
    if kind in ("INT", "FLOAT"):
        if not math.isfinite(value) or not config.get("min", -math.inf) <= value <= config.get("max", math.inf):
            return f"value {value!r} outside schema bounds"
    elif kind not in primitives and kind not in ("*", "COMBO"):
        return f"expected a linked {kind} output"
    return None
