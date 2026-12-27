"""Anima studio nodes (the studio workflow's own helper nodes).

ComfyUI-dependent imports stay inside functions so this module imports in the app's test process.
"""
from __future__ import annotations

import json
import logging

from . import studio_upscale
from .compat import filename_choices, invoke_provider
from .studio_infotext import build_infotext
from .studio_lora_mix import INFOTEXT_KEY, board_root, file_trigger, infotext_for, plan_mix, remember, stack_key
from .lora_block_roles import role_late_percent
from .studio_adherence import LORA_SCHEDULE_KEY, lora_spans
from .studio_lora_phases import flat_lengths, load_span, lora_steps, with_step_plan
from .studio_lora_steps import STEPS_OPTION, plan_step_segments, segment_label, tag_steps
from .studio_lora_tags import MIX_NORMS, collapse_duplicates, parse_lora_tags, resolve_lora_name
from .studio_moss_layout import encode_layout, read_request
from .studio_prompt_schedule import schedule_prompt
from .studio_state import inpaint_by_detailer, normalize_state

CATEGORY = "AI Studio/Studio"
LOGGER = logging.getLogger("ai_studio_forge_parity")
_STACK_ROUTING_NOTED = []        # one console note per process (pack 1.25.0)


def _note_stack_routing_once() -> None:
    """The LoRA stack keeps the 1.23.1 routed rule; say once where the capped weights live."""
    if _STACK_ROUTING_NOTED:
        return
    _STACK_ROUTING_NOTED.append(True)
    LOGGER.warning("routed-lokr in the LoRA stack keeps the old rule (trigger weights scaled to sum to 1, the shared "
                   "adapter as trained); the weight cap (norm_mode / norm_limit) and the automatic shared strength "
                   "are in the 'AI Studio Routed LoRA' node")


def _available_loras() -> list[str]:
    """ComfyUI's LoRA file list.  A folder error is raised, not turned into "no LoRA found" for every tag."""
    from .compat import folder_paths_module

    return list(folder_paths_module().get_filename_list("loras"))


class AIStudioLoraStack:
    """Strips Forge ``<lora:...>`` tags from both prompts and applies them to MODEL and CLIP in order."""

    def __init__(self) -> None:
        self._loader = None

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "model": ("MODEL",),
                "clip": ("CLIP",),
                "positive": ("STRING", {"multiline": True, "default": ""}),
                "negative": ("STRING", {"multiline": True, "default": ""}),
            },
            "optional": {
                "mix_norm": (list(MIX_NORMS), {
                    "default": "l2",
                    "tooltip": "Cap for LoRAs tagged mix=<group> (e.g. <lora:artist:te=0:unet=1:mix=style>), like a base "
                               "model blending artist tags: l2 = sqrt(sum w^2), l1 = sum w, off = as written. Above "
                               "mix_limit every member is scaled down, ratios kept. Tags without mix= are never touched."}),
                "mix_limit": ("FLOAT", {"default": 1.0, "min": 0.05, "max": 4.0, "step": 0.05,
                                        "tooltip": "The cap for mix_norm (1 = one LoRA at full strength)"}),
                # 1.26.0, after the 1.25.0 inputs (saved graphs keep their widget order); all off = 1.25.0
                "mix_equalize": ("BOOLEAN", {"default": False, "tooltip": (
                    "Match the mix= LoRAs' sizes first: each one's strengths x (group geometric mean of ||dW|| / its "
                    "own ||dW||), ||dW|| = the LoRA's weight change at strength 1 (DoRA magnitude left out)")}),
                "mix_emphasis": ("BOOLEAN", {"default": False, "tooltip": (
                    "(@trigger:w) in the prompt multiplies that mix= LoRA's strengths by w, so a heavier artist takes "
                    "a bigger share of the cap; the token goes on as the plain trigger (weight 1). The trigger is the "
                    "tag's trigger=@name, else the board run / first @ training tag. No LoRA is loaded from a trigger")}),
                "mix_fit": ("BOOLEAN", {"default": False, "tooltip": (
                    "Always fit each mix= group to mix_limit: a group under the cap is scaled up to it too, so an "
                    "emphasis only moves shares")}),
            },
        }

    RETURN_TYPES = ("MODEL", "CLIP", "STRING", "STRING")
    RETURN_NAMES = ("model", "clip", "positive", "negative")
    FUNCTION = "apply"
    CATEGORY = CATEGORY
    DESCRIPTION = ("Applies <lora:name:strength> tags from the prompts (Forge rules) and returns the cleaned prompts. "
                   "LoRAs tagged mix=<group> share a strength cap (mix_norm / mix_limit, ratios kept); optionally "
                   "matched by ||dW|| (mix_equalize), weighted by (@trigger:w) (mix_emphasis) and fitted to the cap "
                   "(mix_fit), in that order. st=a-b keeps a LoRA to that percent range of the main sampler's steps "
                   "(the cap is worked out per stretch of steps); AI Studio LoRA Control after the LoRA nodes hands "
                   "the later passes the LoRAs that reach the end.")

    def _get_loader(self):
        # One loader per node object: its state cache survives between runs of the same queue.
        if self._loader is None:
            from .anima_lora_nodes import ForgeNeoAnimaLoraLoader

            self._loader = ForgeNeoAnimaLoraLoader()
        return self._loader

    def _routed_path(self, file_name):
        """Full path when ``file_name`` is a routed-lokr file (header check), else None.

        A name that does not resolve to a file is left to the normal loader, which reports it."""
        import os

        from .compat import folder_paths_module

        folder_paths = folder_paths_module()
        resolve = getattr(folder_paths, "get_full_path", None)
        path = resolve("loras", file_name) if callable(resolve) else None
        if not path or not os.path.isfile(str(path)):
            return None
        from .routed_lokr_nodes import routed_spec

        path = str(path)
        return path if routed_spec(path) is not None else None

    def _apply_routed(self, model, path, tag, positive_text, route_text, keep=frozenset()):
        """Routed-lokr: the tag's ``era=`` position, else the trigger word in the prompt as written (``route_text``)
        picks the expert; the file's triggers are removed from ``positive_text`` (training never encoded them).
        The file has no text-encoder part."""
        from .routed_lokr import RoutedLokrError
        from .routed_lokr_nodes import route_and_apply

        era = tag.option("era")
        position = None
        if era is not None:
            try:
                position = float(era)
            except ValueError as exc:
                raise RoutedLokrError(f"<lora:{tag.name}:...:era={era}> needs a number (e.g. era=1.5)") from exc
        kwargs = {}
        shared = tag.option("shared")
        if shared is not None:                    # shared=0.5: scale only the shared adapter (1 = as trained)
            try:
                kwargs["shared_scale"] = float(shared)
            except ValueError as exc:
                raise RoutedLokrError(f"<lora:{tag.name}:...:shared={shared}> needs a number (e.g. shared=0.5)") from exc
        if keep:                                  # triggers a packed card file uses stay
            kwargs["keep"] = keep
        _note_stack_routing_once()
        result = route_and_apply(model, path, positive_text, tag.strength_model, position=position,
                                 route_text=route_text, first=False, **kwargs)
        return result.model, result.text

    def _plan_cards(self, resolved):
        """``({id(tag): CardOptions}, keep)`` for the ``rc=1`` tags of routed files.  ``keep`` = the triggers a packed
        file (``strip_trigger`` false) uses through its card experts: no other file removes them."""
        from .routed_lokr import RoutedLokrError
        from .routed_lokr_nodes import routed_spec
        from .studio_routed import parse_card_options

        cards: dict = {}
        keep: set = set()
        for tag, _file_name, routed_path in resolved:
            if routed_path is None:
                continue
            try:
                card = parse_card_options(tag.options)
            except ValueError as exc:
                raise RoutedLokrError(f"<lora:{tag.name}:...:rc=1> {exc}") from exc
            if card is None:
                continue
            cards[id(tag)] = card
            spec = routed_spec(routed_path)
            if spec is None or spec.strip_trigger:
                continue
            for index, _coef in card.coefs:
                if not 0 <= index < len(spec.triggers):
                    raise RoutedLokrError(f"<lora:{tag.name}:...> expert e{index} is outside 0..{len(spec.triggers) - 1}")
                keep.add(spec.triggers[index])
        return cards, frozenset(keep)

    def _locate(self, available):
        """``tag -> (file list entry, full path, is routed)`` for the mix steps (None when the file is not there)."""
        import os

        from .compat import folder_paths_module

        def locate(tag):
            file_name = resolve_lora_name(tag.name, available)
            if file_name is None:
                return None
            path = folder_paths_module().get_full_path("loras", file_name)
            if not path or not os.path.isfile(str(path)):
                return None
            return file_name, str(path), self._routed_path(file_name) is not None

        return locate

    def apply(self, model, clip, positive, negative, mix_norm="l2", mix_limit=1.0, mix_equalize=False,
              mix_emphasis=False, mix_fit=False):
        key = stack_key({"positive": positive, "negative": negative, "mix_norm": mix_norm, "mix_limit": mix_limit,
                         "mix_equalize": mix_equalize, "mix_emphasis": mix_emphasis, "mix_fit": mix_fit})
        info = ""
        tags, (positive_text, negative_text) = parse_lora_tags(positive, negative)
        if tags:
            available = _available_loras()
            route_text = positive_text            # every routed file routes on the prompt as written
            resolved = []
            board: list = []

            def trigger(file_name, path):
                if not board:
                    board.append(board_root())
                return file_trigger(file_name, path, board[0])

            plan = plan_mix(collapse_duplicates(tags), positive_text, norm=mix_norm, limit=mix_limit, fit=bool(mix_fit),
                            emphasis=bool(mix_emphasis), equalize=bool(mix_equalize), locate=self._locate(available),
                            trigger_of=trigger)
            positive_text = plan.prompt
            for group, members, size, factor in plan.groups:
                LOGGER.info("LoRA mix=%s: %d LoRA(s), %s %.3f, limit %.3f -> x%.3f", group, members, mix_norm, size,
                            float(mix_limit), factor)
            if plan.changed:
                for line in plan.lines():
                    LOGGER.info("LoRA mix=%s", line)
            info = plan.infotext()
            ranges = []                           # 1.30.0 st=a-b per tag of the plan (None = the whole run)
            for index, tag in enumerate(plan.tags):
                try:
                    steps = tag_steps(tag)
                except ValueError as exc:
                    raise ValueError(f"<lora:{tag.name}:...:{STEPS_OPTION}={tag.option(STEPS_OPTION)}> {exc}") from exc
                file_name = resolve_lora_name(tag.name, available)
                routed_path = self._routed_path(file_name) if file_name is not None else None
                if steps is not None and routed_path is not None:
                    LOGGER.warning("routed-lokr %s: st=%s ignored (a routed file runs the whole way)", tag.name,
                                   tag.option(STEPS_OPTION))
                    steps = None
                ranges.append(steps)
                if file_name is None:
                    LOGGER.warning("LoRA not found, skipped: %s", tag.name)
                    continue
                resolved.append((tag, file_name, routed_path, index))
            # A late block role (hatch_late) keeps its LoRA out of the first steps with the Base 먼저 split; step
            # ranges cut the same run another way.  One MODEL takes one of the two, never both.
            # Tags that load nothing (a missing file, strength 0) are on neither side.
            loading = [(tag, index) for tag, _file_name, routed_path, index in resolved
                       if routed_path is None and tag.strength_model != 0]
            late_tags = [tag for tag, _index in loading if role_late_percent(tag.option("blk")) > 0]
            cuts = any(ranges[index] is not None for _tag, index in loading)
            # ... and ranges on nothing but such tags cut nothing: the MODEL then takes no step plan at all
            step_plan = plan_step_segments(plan.uncapped, ranges, norm=mix_norm, limit=mix_limit,
                                           fit=bool(mix_fit)) if cuts else []
            options = getattr(model, "model_options", None) or {}
            split_before = isinstance(options.get(LORA_SCHEDULE_KEY), dict)     # an earlier stack's late role, Base 먼저
            earlier = lora_steps(model)
            ranged_before = earlier is not None                                  # step ranges, resolved or not
            names = ", ".join(f"<lora:{tag.name}>" for tag in late_tags)
            if late_tags and (cuts or ranged_before):
                raise ValueError(
                    "LoRA 스텝 구간(st=)은 블록 역할 hatch_late(사선 해칭 47%후반)와 같이 못 씁니다: "
                    f"{names} 의 역할을 hatch_attn(사선 해칭 고정 Attn)으로 바꾸고 st=47-100 을 주면 "
                    "같은 블록 비율로 뒤 53 % 에만 들어갑니다.")
            if cuts and ranged_before and not earlier.get("raw"):
                raise ValueError(
                    "LoRA 스텝 구간(st=)이 있는 LoRA 스택은 LoRA 제어 노드(AI Studio LoRA Control)보다 앞에 두세요: 이 MODEL 은 "
                    "앞 LoRA 스택의 구간이 이미 그 노드에서 정해져, 여기서 더하면 앞 스택의 구간이 사라집니다.")
            if cuts and split_before:
                raise ValueError(
                    "LoRA 스텝 구간(st=)은 이 MODEL 에 이미 걸린 앞 스텝 분리(앞 LoRA 스택의 블록 역할 hatch_late, 또는 "
                    "LoRA Base 먼저)와 같이 못 씁니다: 둘 중 하나만 쓰세요.")
            if late_tags and split_before:
                raise ValueError(
                    f"블록 역할 hatch_late 인 LoRA({names})는 한 LoRA 스택에 모아 주세요: 이 MODEL 에는 이미 앞 스텝 "
                    "분리(앞 스택의 hatch_late, 또는 LoRA Base 먼저)가 걸려 있습니다.")
            # Routed files first: their DoRA normalises the weight the MODEL came with, and the other LoRAs then add
            # on top (the result a bake gives, whatever the tag order); their patches still end the lists, which is
            # what AIStudioLoraControl's LoRA spans expect.
            cards, keep = self._plan_cards([item[:3] for item in resolved])
            for tag, _file_name, routed_path, _index in resolved:
                if routed_path is not None:
                    from .routed_lokr import strip_triggers
                    from .routed_lokr_nodes import apply_card, routed_spec

                    spec = routed_spec(routed_path)
                    card = cards.get(id(tag))
                    if card is not None:          # the panel's card: its numbers are final
                        result = apply_card(model, routed_path, positive_text, tag.strength_model, card, keep=keep)
                        model, positive_text = result.model, result.text
                        if spec is not None and spec.strip_trigger:
                            negative_text = strip_triggers(negative_text, [t for t in spec.triggers if t not in keep],
                                                           spec.separator)
                        continue
                    model, positive_text = self._apply_routed(model, routed_path, tag, positive_text, route_text, keep)
                    if spec is not None and spec.strip_trigger:   # packed independent LoRAs keep their trigger
                        negative_text = strip_triggers(negative_text, [t for t in spec.triggers if t not in keep],
                                                       spec.separator)
            tracked = []                          # with step ranges: which patch entries each LoRA added
            lengths = flat_lengths(model) if step_plan else {}
            plain = [(tag, file_name, index) for tag, file_name, routed_path, index in resolved if routed_path is None]
            late_items = [item for item in plain if role_late_percent(item[0].option("blk")) > 0]
            for tag, file_name, index in plain:
                if role_late_percent(tag.option("blk")) > 0:
                    continue                      # after the others: its entries end the lists (below)
                blk_role = tag.option("blk")
                if blk_role:
                    model, clip = self._get_loader().load_lora_role(
                        model, clip, file_name, tag.strength_model, tag.strength_clip, blk_role
                    )
                else:
                    model, clip = self._get_loader().load_lora(
                        model, clip, file_name, tag.strength_model, tag.strength_clip
                    )
                if step_plan:
                    after = flat_lengths(model)
                    tracked.append({"name": tag.name, "loaded": tag.strength_model, "index": index,
                                    "spans": load_span(lengths, after)})
                    lengths = after
            segments = [(segment.start, segment.end, tuple(segment.strengths[lora["index"]] for lora in tracked))
                        for segment in step_plan]
            if any(lora["spans"] and (strength is None or strength != lora["loaded"])   # a LoRA without a patch
                   for _start, _end, strengths in segments for lora, strength in zip(tracked, strengths)):  # cuts nothing
                # the text encoder keeps every LoRA at its whole-run strength: the prompt is encoded once
                model = with_step_plan(model, tracked, segments)
                parts = []
                for start, end, strengths in segments:
                    on = "+".join(f"{lora['name']} {strength:.3g}" for lora, strength in zip(tracked, strengths)
                                  if strength is not None) or "-"
                    parts.append(f"{segment_label(start, end)} {on}")
                    LOGGER.info("LoRA 스텝 구간 %s: %s", segment_label(start, end), on)
                info = "; ".join(part for part in (info, "steps " + " | ".join(parts)) if part)
            if late_items:
                from .dora_infer_mode import flat_patches

                before_late = flat_patches(getattr(model, "patches", None) or {})
                late_pct = max(role_late_percent(tag.option("blk")) for tag, _file_name, _index in late_items)
                for tag, file_name, _index in late_items:
                    model, clip = self._get_loader().load_lora_role(
                        model, clip, file_name, tag.strength_model, tag.strength_clip, tag.option("blk")
                    )
                late_spans = lora_spans(before_late, flat_patches(getattr(model, "patches", None) or {}))
                if late_spans:
                    options = dict(getattr(model, "model_options", None) or {})
                    options[LORA_SCHEDULE_KEY] = {"base_percent": int(late_pct), "spans": dict(late_spans),
                                                  "late_role": "hatch_late"}   # the sampler's refusals name it
                    model.model_options = options
                    LOGGER.info("LoRA late-role split: first %d %% steps without %d late-role patch keys",
                                int(late_pct), len(late_spans))
        remember(key, info)                        # for AIStudioSaveForge's infotext (this node may be cached)
        return (model, clip, positive_text, negative_text)


def _parse_state(text: str) -> dict:
    try:
        raw = json.loads(text)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"studio_state is not valid JSON: {exc}") from exc
    return normalize_state(raw)


def _uint8_image(image):
    """One ``[H, W, C]`` float image in 0..1 (torch tensor or array) -> PIL image, as ComfyUI's SaveImage does."""
    import numpy as np
    from PIL import Image

    array = image.detach().cpu().numpy() if hasattr(image, "detach") else np.asarray(image)
    return Image.fromarray(np.clip(255.0 * array, 0, 255).astype(np.uint8))


class AIStudioSaveForge:
    """Saves PNGs with a Forge-style ``parameters`` chunk next to ComfyUI's ``prompt`` / ``workflow`` chunks."""

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "images": ("IMAGE",),
                "studio_state": ("STRING", {"multiline": True, "default": "{}"}),
                "seed": ("INT", {"default": 0, "min": 0, "max": 2**63 - 1}),
                "filename_prefix": ("STRING", {"default": "AIStudio/anima"}),
            },
            "hidden": {"prompt": "PROMPT", "extra_pnginfo": "EXTRA_PNGINFO", "unique_id": "UNIQUE_ID"},
        }

    RETURN_TYPES = ()
    FUNCTION = "save"
    OUTPUT_NODE = True
    CATEGORY = CATEGORY
    DESCRIPTION = "Saves images as PNG with Forge-style generation info (parameters) plus the ComfyUI workflow."

    def save(self, images, studio_state, seed, filename_prefix, prompt=None, extra_pnginfo=None, unique_id=None):
        from PIL import PngImagePlugin

        from .compat import folder_paths_module

        state = _parse_state(studio_state)
        # Forge-like noise drew image i of a batch from seed + i, and Forge writes each image's own seed. The inpaint
        # detailer draws a batch from one seed.
        per_image = state["forge_like"]["master"] and state["forge_like"]["noise"] and not inpaint_by_detailer(state)
        folder_paths = folder_paths_module()
        full_folder, stem, counter, subfolder, _ = folder_paths.get_save_image_path(
            filename_prefix, folder_paths.get_output_directory(), images[0].shape[1], images[0].shape[0]
        )
        results = []
        mix = infotext_for(prompt, unique_id)      # the mix= steps of the LoRA stack these images come from
        extra = {INFOTEXT_KEY: mix} if mix else None
        for batch_index, image in enumerate(images):
            pnginfo = PngImagePlugin.PngInfo()
            image_seed = int(seed) + batch_index if per_image else int(seed)
            pnginfo.add_text("parameters", build_infotext(state, seed=image_seed, extra=extra))
            if prompt is not None:
                pnginfo.add_text("prompt", json.dumps(prompt))
            for key, value in (extra_pnginfo or {}).items():
                pnginfo.add_text(str(key), json.dumps(value))
            file_name = f"{stem.replace('%batch_num%', str(batch_index))}_{counter:05}_.png"
            _uint8_image(image).save(f"{full_folder}/{file_name}", pnginfo=pnginfo, compress_level=4)
            results.append({"filename": file_name, "subfolder": subfolder, "type": "output"})
            counter += 1
        return {"ui": {"images": results}}


class AIStudioUpscaleImage:
    """Forge's Extras upscale (scripts/postprocessing_upscale.py): one or two upscalers, by a factor or to a size."""

    @classmethod
    def INPUT_TYPES(cls):
        files = studio_upscale.model_files()
        return {
            "required": {
                "image": ("IMAGE",),
                "enabled": ("BOOLEAN", {"default": False}),
                "model_name": ([*files, *studio_upscale.PIXEL_RESIZERS],),
                "scale_by": ("FLOAT", {"default": 2.0, "min": 1.0, "max": 8.0, "step": 0.05}),
            },
            "optional": {
                "resize_mode": (["Scale by", studio_upscale.SCALE_TO],),
                "max_side_length": ("INT", {"default": 0, "min": 0, "max": 8192, "step": 8}),
                "width": ("INT", {"default": 1024, "min": 64, "max": 8192, "step": 8}),
                "height": ("INT", {"default": 1024, "min": 64, "max": 8192, "step": 8}),
                "crop": ("BOOLEAN", {"default": True}),
                "model_name_2": ([studio_upscale.NO_SECOND_MODEL, *files, *studio_upscale.PIXEL_RESIZERS],),
                "upscaler_2_visibility": ("FLOAT", {"default": 0.0, "min": 0.0, "max": 1.0, "step": 0.05}),
                "color_correction": ("BOOLEAN", {"default": False}),
                "tile_size": ("INT", {"default": studio_upscale.DEFAULT_TILE, "min": 0, "max": 4096, "step": 16}),
                "tile_overlap": ("INT", {"default": studio_upscale.DEFAULT_OVERLAP, "min": 0, "max": 512, "step": 4}),
            },
        }

    RETURN_TYPES = ("IMAGE",)
    RETURN_NAMES = ("image",)
    FUNCTION = "upscale"
    CATEGORY = CATEGORY
    DESCRIPTION = "Forge's Extras upscale: by a factor or to a size, a second upscaler, colour correction (off = unchanged)."

    def upscale(self, image, enabled, model_name, scale_by, resize_mode="Scale by", max_side_length=0, width=1024, height=1024,
                crop=True, model_name_2=studio_upscale.NO_SECOND_MODEL, upscaler_2_visibility=0.0, color_correction=False,
                tile_size=studio_upscale.DEFAULT_TILE, tile_overlap=studio_upscale.DEFAULT_OVERLAP):
        if not enabled:
            return (image,)
        if not model_name:
            raise ValueError("Upscale is on but no upscale model is chosen.")
        if color_correction:
            studio_upscale.require_opencv()
        plan = studio_upscale.extras_plan(
            int(image.shape[2]), int(image.shape[1]), resize_mode, float(scale_by), int(max_side_length),
            int(width), int(height), bool(crop),
        )

        def upscaled(name):
            result = studio_upscale.upscale(image, name, plan.scale, int(tile_size), int(tile_overlap))
            return studio_upscale.paste_centered(result, *plan.crop_to) if plan.crop_to else result

        result = upscaled(model_name)
        if model_name_2 not in ("", studio_upscale.NO_SECOND_MODEL) and float(upscaler_2_visibility) > 0:
            result = studio_upscale.blend(result, upscaled(model_name_2), float(upscaler_2_visibility))
        return (studio_upscale.match_colors(result, image) if color_correction else result,)


def _plain_encode(clip, text: str):
    return invoke_provider("CLIPTextEncode", method="encode", feature="Studio prompt", args=(clip, text))[0]


def scheduled_encode(encode_one, text, steps, forge_syntax=True):
    """``encode_one(text)`` as Forge reads the prompt: each ``[a:b:w]`` / ``[a|b]`` segment on its own timestep range."""
    if not forge_syntax:
        return encode_one(text)
    steps = int(steps)
    segments = schedule_prompt(text, steps)
    if len(segments) == 1:
        return encode_one(segments[0][1])
    encoded: dict = {}
    combined = []
    start = 0
    for end, segment in segments:
        if segment not in encoded:
            encoded[segment] = encode_one(segment)
        combined += invoke_provider(
            "ConditioningSetTimestepRange", method="set_range", feature="Studio prompt editing",
            args=(encoded[segment], start / steps, end / steps),
        )[0]
        start = end
    return combined


class AIStudioPromptEncode:
    """CLIPTextEncode with Forge prompt editing: each ``[a:b:w]`` / ``[a|b]`` segment becomes a timestep range."""

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "clip": ("CLIP",),
                # dynamicPrompts off: the frontend must not rewrite {a|b} before Forge's [a|b] rules run.
                "text": ("STRING", {"multiline": True, "default": "", "dynamicPrompts": False}),
                "steps": ("INT", {"default": 32, "min": 1, "max": 10000}),
                "forge_syntax": ("BOOLEAN", {"default": True}),
            },
            "optional": {
                # The studio's 배치 박스 card (MOSS-Image only), written at queue time: studio_moss_layout.read_request
                "layout": ("STRING", {"default": "", "hidden": True, "socketless": True, "dynamicPrompts": False}),
            },
        }

    RETURN_TYPES = ("CONDITIONING",)
    FUNCTION = "encode"
    CATEGORY = CATEGORY
    DESCRIPTION = ("Encodes a prompt; with forge_syntax on, Forge's [a:b:step] / [a|b] prompt editing becomes timestep "
                   "ranges over the given steps (off = the same as CLIP Text Encode).")

    def encode(self, clip, text, steps, forge_syntax=True, layout=""):
        request = read_request(layout)

        def plain(segment):
            return _plain_encode(clip, segment)

        encode_one = (lambda segment: encode_layout(plain, segment, request)) if request else plain
        return (scheduled_encode(encode_one, text, steps, forge_syntax),)


def _ui_node(class_name: str, widget: str, description: str) -> type:
    """A node the studio JS draws as a DOM widget: one hidden, socketless STRING (its saved state), no outputs.

    Not an output node and nothing reads it, so ComfyUI never executes or validates it.
    """

    def input_types(cls):
        return {"required": {widget: ("STRING", {"default": "{}", "hidden": True, "socketless": True})}}

    return type(class_name, (), {
        "INPUT_TYPES": classmethod(input_types),
        "RETURN_TYPES": (),
        "FUNCTION": "noop",
        "OUTPUT_NODE": False,
        "CATEGORY": CATEGORY,
        "DESCRIPTION": description,
        "noop": lambda self, **_: (),
    })


AIStudioPanel = _ui_node("AIStudioPanel", "state", "Anima studio control panel (drawn by the studio JS; never runs).")
AIStudioResultView = _ui_node("AIStudioResultView", "view", "Anima studio result / gallery view (drawn by the studio JS).")
AIStudioXYZView = _ui_node("AIStudioXYZView", "xyz", "Anima studio X/Y/Z plot panel (drawn by the studio JS).")
AIStudioExifView = _ui_node("AIStudioExifView", "exif", "Anima studio EXIF panel (drawn by the studio JS; never runs).")


class AIStudioSwitch:
    """Passes ``a`` (select 0) or ``b`` (select 1); only the selected input is evaluated (lazy), so the other model
    family's loaders never run."""

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {"select": ("INT", {"default": 0, "min": 0, "max": 1})},
            "optional": {"a": ("*", {"lazy": True}), "b": ("*", {"lazy": True})},
        }

    RETURN_TYPES = ("*",)
    FUNCTION = "switch"
    CATEGORY = CATEGORY
    DESCRIPTION = "Outputs input a (select 0) or b (select 1); the other input is not evaluated."

    def check_lazy_status(self, select, a=None, b=None):
        return ["b"] if int(select) == 1 else ["a"]

    def switch(self, select, a=None, b=None):
        return (b if int(select) == 1 else a,)


NODE_CLASS_MAPPINGS = {
    "AIStudioLoraStack": AIStudioLoraStack,
    "AIStudioSaveForge": AIStudioSaveForge,
    "AIStudioUpscaleImage": AIStudioUpscaleImage,
    "AIStudioPromptEncode": AIStudioPromptEncode,
    "AIStudioPanel": AIStudioPanel,
    "AIStudioResultView": AIStudioResultView,
    "AIStudioXYZView": AIStudioXYZView,
    "AIStudioExifView": AIStudioExifView,
    "AIStudioSwitch": AIStudioSwitch,
}
NODE_DISPLAY_NAME_MAPPINGS = {
    "AIStudioLoraStack": "AI Studio LoRA Stack",
    "AIStudioSaveForge": "AI Studio Save (Forge info)",
    "AIStudioUpscaleImage": "AI Studio Upscale Image",
    "AIStudioPromptEncode": "AI Studio Prompt Encode (Forge syntax)",
    "AIStudioPanel": "AI Studio Panel",
    "AIStudioResultView": "AI Studio Result View",
    "AIStudioXYZView": "AI Studio XYZ View",
    "AIStudioExifView": "AI Studio EXIF View",
    "AIStudioSwitch": "AI Studio Switch",
}

__all__ = [
    "AIStudioExifView", "AIStudioLoraStack", "AIStudioPanel", "AIStudioPromptEncode", "AIStudioResultView", "AIStudioSaveForge",
    "AIStudioSwitch", "AIStudioUpscaleImage", "AIStudioXYZView",
    "NODE_CLASS_MAPPINGS", "NODE_DISPLAY_NAME_MAPPINGS",
]
