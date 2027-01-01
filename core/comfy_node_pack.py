"""Installation and capability checks for AI Studio's bundled ComfyUI nodes.

The node sources live with the application so Forge/Comfy feature parity is
versioned together with the workflow compiler.  A linked ComfyUI installation
is never overwritten blindly: only a directory carrying our ownership marker
may be refreshed.
"""
from __future__ import annotations

import hashlib
import json
import logging
import os
import shutil
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Any

_logger = logging.getLogger(__name__)


PACK_ID = "ai_studio_forge_parity"
# Must equal ``comfy_custom_nodes/ai_studio_forge_parity/__init__.__version__``
# (tests/test_comfy_node_pack.py guards the pair).
# 1.4.0: Detail Daemon = the original ComfyUI node (×0.1 always, no presets). Packs before it
# read the same settings 10× stronger; their ForgeNeoAnimaDetailDaemon lacks the
# ``cfg_scale_override`` input, so the compiler's /object_info check refuses them.
# Same (unreleased) 1.4.0: ForgeNeoAnimaTileRepair and the SAM3 detailer's Anima
# ControlNet-LLLite slot (kohya ComfyUI-Anima-LLLite node, vendored). Older packs have
# no ForgeNeoAnimaTileRepair in /object_info and hand an LLLite to ControlNetLoader.
# 1.4.1: DAVE judges its steps by the sigma before Detail Daemon scaled it (optional
# ``pre_dd_sigma`` input / suite ``guid_dave_pre_dd``, default on); inputs a 1.4.0 pack
# accepts are unchanged, so the compiler needs no gate.
# 1.4.2: SAM3 mask preview/convex hull hand OpenCV C-contiguous arrays (OpenCV 5.0 refused
# VAEDecode's movedim view, so every in-generation SAM3 failed) and DAVE/SLG wrap the
# ModelPatcher's original block ``forward`` instead of a previous run's wrapper; node
# inputs are unchanged, so the compiler needs no gate.
# 1.5.0: new ForgeNeoAnimaVAEDeGrid (sam-extra "Anima VAE DeGrid (NAFNet)" as a node, local
# implementation checked against the extension's own numbers) and a ``degrid`` model folder.
# Older packs lack the class: the compiler leaves DeGrid out of the graph and the backend
# tells the user (core/comfy_workflow_compiler._add_degrid) — the generation itself runs.
# 1.6.0: sam-extra v0.30.0's detail guidance in the suite — S² (SLG mode Stochastic), Adaptive SMC
# (SMC controller), TSR, Momentum Guidance, HiGS and HiFlow (Hires.fix) — plus the new
# ForgeNeoAnimaOptimalScale node. The suite's settings_json hides the new keys from the input
# contract check, so the compiler refuses a graph that turns one on when /object_info lacks
# ForgeNeoAnimaOptimalScale (``_DETAIL_SUITE_MARKER``) instead of letting a 1.5.0 pack ignore it.
# 1.7.0: four sam-extra features (v0.33.0 samplers/schedulers/SPEED, v0.32.1 Colorcraft), much of it sam-extra's
# own code under its author's MIT grant (THIRD_PARTY_NOTICES.md), checked bit for bit against the extension on
# CPU (the installed extension is the test oracle; the pack never imports it):
# Extra Schedulers: nine KSampler schedulers (cosine, cosine_exponential, phi, laplace,
# karras_dynamic, custom, react_cosinusoidal_dynsf, flow_cosmos_rho7, flow_cosmos_dynamic) and ForgeNeoExtraSchedulers
# (values on a model_sampling copy: custom, Laplace mu/beta and the rho / sigma~ max / sigma~ min Flow Cosmos rho7 and
# Flow Cosmos Dynamic share — the extension's eight-value block); older packs lack the class and the names -> the
# compiler refuses (owner
# check, ``owned_names``).
# Extra Samplers: thirteen KSampler samplers (er_sde_reverse_time/ode/tunable, dpmpp_4m_sde,
# euler_dy(_cfg_pp), euler_smea_dy(_cfg_pp), dpmpp_2m/2m_heun/3m_flow_ode, restart_flow, and ipndm_v_fixed — sam-extra
# 0.33.1's IPNDM_V, whose fourth-order weight fix ComfyUI core's ipndm_v lacks) and
# ForgeNeoExtraSamplerSettings (ER SDE values in model_options); older packs lack the class and
# the names -> the compiler refuses (owner check, ``owned_names``).
# Anima SPEED: ForgeNeoAnimaSpeed (coarse-to-fine sampling, a SAMPLER_SAMPLE wrapper ahead of
# Detail Daemon); Detail Daemon follows SPEED's re-published sigma list; Anima LLLite marks its
# MODEL. Older packs lack the class -> the compiler refuses the graph (validate missing class).
# Colorcraft: ForgeNeoColorcraft (sampling-time colour grading, the last post-CFG function on the
# sampler's MODEL); the MIT upstream's library files and basis vectors are vendored under
# vendor/comfyui_colorcraft*/ (".safetensors" now fingerprinted). Older packs lack the class ->
# the compiler refuses the graph with the 1.7.0 hint.
# Shared: ForgeNeoHiresFix re-applies the features to a checkpoint/UNET override (``hires_carry``) and
# prepares Colorcraft again with a Hires VAE-only override (``hires_carry.apply_vae_change``),
# the pack's flow shift keeps carried ``model_sampling`` values, and Euler (SMEA) Dy CFG++
# sub-steps leave the guidance suite's step state alone.
# 1.8.0: SAM3 "search inside faces only" (sam-extra v0.34.0 face crop with the v0.34.1 crop growth as fixed
# before its release, sam-extra b815f68) in ForgeNeoSAM3Mask: optional inputs
# ``face_crop``/``face_crop_model``/``face_crop_confidence`` and the informational ``face_crop_detector`` COMBO
# (whether ComfyUI can import ultralytics). sam-extra's own code (``sam3_face_crop*.py``, ``sam3_face_detect.py``)
# under its author's MIT grant, checked against the extension on CPU (tests/test_comfy_sam3_face_crop.py); one
# image backbone per crop like the extension, and a missing face detector leaves no mask instead of failing the
# prompt. Without ``face_crop`` the node and the graphs are unchanged (``invert`` is now decided per batch row); the
# compiler sends the inputs only for a request with face crop on and refuses an older pack (no such input) or a
# ComfyUI without ultralytics with the reason (core/sam3_face_crop.comfy_support).
# 1.9.0: new ForgeNeoMossSpectrum (custom workflows only; MODEL -> MODEL): the Spectrum feature forecasting of
# sorryhyun/ComfyUI-Spectrum-KSampler's MOSS-Image patch (MIT, ff25e70) with MOSS-Image's head restated from the
# moss-image node (Apache-2.0). APPLY_MODEL + OUTER_SAMPLE wrappers: a fresh state per sampling run, the step count
# and index from the run's sigma list (Detail Daemon's noted sigma first), off-grid calls run the model, every
# forecast tensor released when the run ends; other models are returned unchanged. The SPEED and Euler (SMEA) Dy
# guards also find Spectrum patcher wrappers. The compiler emits no new node, so it needs no gate.
# Same (unreleased) 1.9.0: new ForgeNeoDoraInferenceMode (custom workflows only; MODEL -> MODEL after the LoRA
# loaders): sam-extra's "DoRA Inference Mode" (LyCORIS fp32 / Forge-Comfy fp32 / stock / DoRA off) for the DoRA
# patches already on the MODEL - a clone whose LoRA/LoHa/LoKr/GLoRA DoRA adapters are mode subclasses of their
# ComfyUI classes, with a new patches_uuid and an OUTER_SAMPLE wrapper that reports each sampling run; no ComfyUI
# function is patched. Adapted from sam-extra's own ``decompose`` under its author's MIT grant (the LyCORIS mode takes
# LyCORIS' own operations, bit for bit with its training merge). The compiler emits no new node, so it needs no gate.
# 1.10.0: the Anima studio (custom workflows only; the compiler emits none of it): eight AIStudio* nodes (LoRA tags,
# Forge-info save, upscale, Forge prompt syntax, the panel / result / X/Y/Z UI nodes, a lazy two-way switch), an
# optional forge_noise input on ForgeNeoKSamplerCNS / ForgeNeoHiresFix, the web extension under web/ai_studio (.js/.css
# now installed and fingerprinted, js_tests/ never), HTTP routes under /aistudio/studio, the X/Y/Z grid (Roboto legend
# font, .ttf installed; the prompt tag list tags/danbooru_tags.csv, .csv installed), SAM3.1 multiplex files in the SAM3 picker, and example_workflows/AI Studio Anima.json.
# 1.11.0: the studio picks its model family from the checkpoint name (Anima, MOSS-Image, Krea2): TE type, default
# settings, extensions per family; four AIStudio* nodes (a text encoder loader, and three over optional packs: MOSS fp32
# stream, Anima and Krea2 references; web/ai_studio/reference_view.js); ForgeNeoModelSamplingShift keeps a flux-type
# predictor (Krea2); moss_lora_layout.py.
# 1.12.0: the studio's EXIF panel (AIStudioExifView, web/ai_studio/exif_view.js + studio_exif.js), 갤러리 자동 비우기 and
# 걸린 시간 in the result column.
# 1.13.0: the studio's post-processing settings (studio_post_schema.py, web/ai_studio/post_view.js + studio_post.js): SAM3 in
# full, Hires' own CFG / Shift / scheduler / size / VAE / prompts, Extras' Scale to, second upscaler, colour correction and
# tiles (studio_upscale.py); a SAM3 file in the transformers layout is refused, an empty mask is told.
# 1.14.0: the X/Y/Z plot's LoRA axis (xyz_lora.py, web/ai_studio/xyz_lora_view.js): other LoRAs in the place of one tag, with
# their triggers and epoch ranges; the prompt card's sections, joined in the app's order (studio_state.assembled_prompt).
# 1.15.0: the studio picks its attention (AIStudioAttention), inpaints only the masked area (the detailer as the inpaint_detailer
# role, a lazy switch keeps the main sampler out), plots any extension setting (xyz_axes.EXT_AXES) and draws wildcards
# (studio_wildcards.py); NegPiP runs on MOSS too.
# 1.16.0: the studio's EXIF panel pulls an image's settings back into the panels (web/ai_studio/studio_settings.js,
# studio_infotext_read.py), and the gallery keeps its scroll.
# 1.17.0: the studio's prompt adherence controls (studio_adherence.py, studio_adherence_nodes.py): LoRA Base 먼저 (the main
# sampler's first steps without the LoRAs), LoRA 교차 어텐션 제외, CFG 스케줄 and 단어 주목, each with an X/Y/Z axis.
# 1.18.0: SnapRef v2a stable: its node fits 2.9B itself (the original file, no __40b copy), a third reference picture
# (reference_image_3) and the multi-picture layout (separate / stitch).
# 1.19.0: the studio's LoRA picker (search, artist folder tree, run cards, epoch chips with training-sample previews, XYZ).
# 1.20.0: the studio's 스텝 row switches: MOSS-Image's official layer skip (block 22 in the uncond pass, on AIStudioMossStream)
# and on/off for the 선행 고정 / 후행 고정 prompt boxes.
# 1.21.0: the studio's prompt-box presets (studio_presets.py, preset_routes.py, web/ai_studio/preset_*.js: a box's name opens
# its quick list, "프리셋 관리…" the preset window), the X/Y/Z value boxes as blocks (xyz_chips.js for list axes, xyz_blocks.js
# for Prompt S/R / Prompt order: one text block a value, commas included), sampler / scheduler lists with similar names
# together (studio_choices_order.py), ←/→ in the gallery, and panels that keep their scroll when redrawn.
# 1.21.1: the studio's LoRA picker reads a model folder above the algorithm folders (D:\LoRA\ANIMA\LoKr\<group>\<run>, 11-16):
# the runs of one group are separate cards again (not one card with every epoch repeated) and the run key is
# model/algo/group/run (lora_index.parse_lora_path and web/ai_studio/lora_names.js parseLoraPath, golden lora_names_golden.json);
# a manifest line to a folder that is gone no longer hides the run's training samples (lora_samples.run_dirs).
# Picker follow-ups: tree by model/algo folder, family from the model folder, search without the model folder, label suffixes.
# 1.22.0: routed-lokr native LoRA without baking (routed_lokr.py, routed_lokr_nodes.py): AIStudioLoraStack applies a
# routed file's shared adapter + the expert its trigger word asks for (the trigger is removed before encoding), <lora:..:era=p>
# for an era position between experts, and the AIStudioRoutedLora node for other graphs; weights are computed in fp32 at load.
# 1.23.0: SnapRef v2s in the studio's reference card (studio_reference_pair.py, snapref_style.py, web/ai_studio/reference_plan.js,
# reference_pair_view.js, reference_style_view.js): 2인 = left and right pictures stitched into one reference with the prompt's
# count tag and left / right clauses; 그림체 (v2s) = up to three art style pictures (SnapRef mode "style", balanced sizes),
# used only while no character picture is set; AIStudioAnimaReference checks the file's modes in its header.
# 1.23.1: routed-lokr: several trigger words blend their experts (coefficients = the weights scaled to sum to 1,
# `(trigger:w)` gives a weight) instead of an error; one trigger is still that expert.
# 1.24.0: ForgeNeoDoraInferenceMode merges several LoRAs on one weight order-free by default (multi_lora): each from the
# same W0, W0 + sum s_f (W_f - W0), so the load order no longer matters and a later DoRA no longer replaces an earlier
# one's magnitude; "sequential (Forge/Comfy)" keeps ComfyUI's order.
# 1.25.0: routed-lokr: AIStudioRoutedLora keeps the trigger weights as written under a cap (norm_mode l2 / l1 / off,
# norm_limit), (@artist:0.5) = that artist at 0.5, shared_mode auto / fixed_1 / manual also moves the DoRA magnitude
# toward the base weight, and triggers holding brackets (@na-eun \(x\)) are read (routed_lokr_weights.py); the LoRA
# stack keeps the 1.23.1 rule. Same (unreleased) 1.25.0: AIStudioLoraStack caps plain LoRAs tagged mix=<group> together
# (optional inputs mix_norm l2 / l1 / off, mix_limit; ratios kept; studio_lora_tags.cap_mix_groups); tags without mix=
# and graphs without the inputs are unchanged, so the compiler needs no gate.
# 1.26.0: AIStudioLoraStack mix= groups (studio_lora_mix.py), all off by default: mix_equalize matches the members'
# ||dW|| (geometric-mean reference), mix_emphasis turns (@trigger:w) in the prompt into that LoRA's share (the token
# goes on as the plain trigger), mix_fit scales a group under mix_limit up to it; order equalize -> emphasis -> cap;
# AIStudioSaveForge writes the steps as "LoRA mix" in the parameters.
# 1.27.0: the studio's 카메라 card (studio_camera.py / camera_plan.js): a 3D widget, presets and four axes turn into
# weighted camera tags in the format the bsk Anima camera LoRA was trained on, in front of the prompt or after it, plus
# that LoRA's tag (its own switch; tags only on 3.8B); Anima only, off by default; a regenerate or an X/Y/Z cell runs
# with the card off (the words are already in the prompt); the parameters get a "Camera" key.
# 1.28.0: the studio's Routed LoRA card (studio_routed.py / routed_plan.js / routed_view.js): routed files with an
# on/off and strength per artist, shared strength and caps, several files at once; the card computes the final
# coefficients and the LoRA stack applies its <lora:...:rc=1:...> tags as written (routed_lokr_nodes.apply_card);
# off by default; parameters get a "Routed" key; route /loras/routed. Also: routed files with strip_trigger false keep
# their trigger, and the routed loader's DoRA magnitude floor (1e-6) is gone (trained negative magnitudes as trained).
# 1.29.0: SnapRef V3 native two-character references, explicit Style and Mix in the Anima card.
# 1.30.0: LoRA step ranges. The LoRA Mix card's "스텝 구간" option gives each LoRA a part of the main sampler's steps
# (<lora:name:w:st=0-40>): the stack plans the segments (the cap again per segment), AIStudioLoraControl builds each
# segment's patch lists and hands the later passes the LoRAs that reach the end, the main sampler runs one phase per
# segment. X/Y/Z axis "[LoRA Mix] 스텝 구간".
# 1.30.1: MOSS's fp32 stream on SageAttention / Flash: its two fp32 text blocks, which those backends refuse with an
# error line per model call, attend through PyTorch from the start (AIStudioMossStream, AIStudioAttention); same picture.
# 1.31.0: MOSS skip-layer guidance: layers 22 / 24 / 26 in any combination, and OpenMOSS's standard SLG (scale 3, 0.01-1.0)
# as the alternative to the uncond skip. AIStudioMossStream gets skip_layers, slg_mode, slg_scale, slg_start, slg_end; the
# default is the uncond skip of 22 as before. MOSS Spectrum forecasts standard SLG's pass as a branch of its own.
# X/Y/Z axes "[MOSS] 레이어 스킵", "[MOSS] 스킵 방식", "[MOSS] SLG 세기".
# 1.32.0: the studio's 레퍼런스 card runs on MOSS-Image through ArcAnima's SnapRef Moss (custom_nodes/snapref_moss 4.0+, not
# bundled): AIStudioAnimaReference gets the method snapref_moss and the inputs mask_1..3, background and style_share.
# AIStudioMossReferenceStream lets a SnapRef Moss node run beside the fp32 stream; the app's MOSS workspace graph uses it.
# 1.32.1: a MOSS reference beside torch.compile (KJNodes TorchCompileModelAdvanced): SnapRef Moss patched the compiled modules
# and broke the model until a restart. A reference run now gets the plain blocks; runs without one stay compiled.
# 1.33.0: MOSS Spectrum in the studio (AIStudioMossStream spectrum, spectrum_flex) and on ComfyUI's own MOSS-Image model, also in
# ForgeNeoMossSpectrum; X/Y/Z axes for every on/off switch of the panel (xyz_switches), "[MOSS] Spectrum 켜기" and "강도".
# 1.34.0: MOSS-Image layout boxes in the studio (배치 박스 card, studio_moss_layout): AIStudioPromptEncode gets the input layout and
# writes OpenMOSS's layout JSON; Hires encodes it again for its size, a crop pass gets the plain prompt. Axis "[MOSS] 배치 박스".
# 1.35.0: MOSS-Image pose control in the studio (포즈 card, studio_moss_pose, studio_pose_nodes): AIStudioPoseSkeleton (DWPose of
# comfyui_controlnet_aux) and AIStudioMossPose, written before the main sampler when a run is queued. Axes "[MOSS] 포즈", "포즈: 손",
# "포즈: 얼굴", "포즈 세기". The pose control LoRA is not bundled.
# 1.36.0: the 포즈 card is the 구도 제어 card: depth (Depth Anything V2) and outlines (Canny) beside the pose, each with its own
# control LoRA (not bundled), and for the first steps only (AIStudioControlSteps, studio_control_steps). Axes "[MOSS] 구도 종류",
# "구도 거는 구간 %". The 배치 박스 card shows, copies, saves and reads the layout JSON; summary.meta, canvas and palette.
# 1.36.1: the X/Y/Z grid's legend cuts a label of more than six lines (a whole prompt as a value) to three, with its number.
# 1.37.0: the X/Y/Z plot's LoRA axis picks any epochs of a run and compares settings with each (xyz_lora_sets: strength, step range,
# trigger, block role, none), drawn as a table; a grid over 100 megapixels is drawn smaller instead of refused.
# 1.38.0: the prompt autocomplete finds tags for a Korean phrase by meaning (studio_tag_meaning: embeddinggemma-2 as ONNX on the CPU,
# files in models/tag_search written by tools/build_tag_search.py); without the files it is the letter search as before.
# 1.39.0: MOSS-Image in fp16 under the fp32 stream (studio_moss_fp16: AIStudioMossFP16Loader in place of UNETLoader when a run is
# queued), on by default. Axis "[MOSS] FP16 연산", infotext "MOSS precision". A reference or a control picture keeps bf16.
# 1.40.0: two buttons on the panel take models out of VRAM (studio_unload, POST /unload): ComfyUI's image models, and the LLMs in
# this PC's Ollama and Strata. A switch takes the LLMs out before every run.
# 1.41.0: the panel takes a list of prompts and draws them one after the other (web only: prompt_list, prompt_line), an LLM's answer
# is pasted into it; size presets, the time left, pictures grouped by prompt, folded settings, nodes as tall as the window.
# 1.41.1: "LLM 내리기" finds the models that Strata's app has started too (each with a port and an API key of its own).
# 1.41.2: the Hires settings fold under their switch in the 후처리 card, like the upscale and SAM3 (web only).
PACK_VERSION = "1.41.2"
OWNER_ID = "ai-studio-pro.bundled-comfy-nodes"
OWNER_MARKER = ".aistudio-owned.json"

# Everything copied/verified as part of the pack (tamper detection covers docs
# and licenses too) versus what ComfyUI actually imports or reads at runtime.
# .safetensors: the Colorcraft basis vectors under vendor/ (1.7.0) are read at run
# time, so a vectors-only change must change the fingerprint and ask for a restart.
# .js/.css (web/ai_studio): ComfyUI serves them from disk, so a change refreshes the
# install (fingerprinted) but needs only a browser reload, not a restart.
# .ttf (fonts/): the X/Y/Z grid legend font is read when a grid is drawn (never imported), so like
# .js/.css a change refreshes the install without a restart.
# .csv (tags/): the studio's prompt autocomplete list is read on the first /tags request (never imported), so it
# too refreshes the install without a restart.
_PACK_SUFFIXES = frozenset({".py", ".json", ".md", ".txt", ".safetensors", ".js", ".css", ".ttf", ".csv"})
_RUNTIME_SUFFIXES = frozenset({".py", ".json", ".safetensors"})
# Repo-only folders: never copied into ComfyUI nor fingerprinted.  js_tests/ holds the
# pack's node:test files and their golden .json fixture (a copied .json would count as a
# runtime file and ask for a restart whenever a fixture changed).
_DEV_ONLY_DIRS = frozenset({"js_tests"})


class ComfyNodePackError(RuntimeError):
    """Raised when the bundled node pack cannot be installed safely."""


@dataclass(frozen=True)
class NodePackInstallResult:
    target: Path
    fingerprint: str
    changed: bool
    # False when only documentation/licence files differed: the files are
    # refreshed, but the running ComfyUI already executes identical code.
    restart_required: bool = True


def bundled_node_pack_path(project_root: Path | str | None = None) -> Path:
    root = (
        Path(project_root).resolve()
        if project_root is not None
        else Path(__file__).resolve().parent.parent
    )
    return root / "comfy_custom_nodes" / PACK_ID


def resolve_custom_nodes_dir(comfy_root: Path | str) -> Path:
    """Resolve ``custom_nodes`` from a ComfyUI root, portable root, or custom_nodes path."""
    root = Path(comfy_root).expanduser().resolve()
    if root.name.casefold() == "custom_nodes" and root.is_dir():
        return root
    direct = root / "custom_nodes"
    if direct.is_dir():
        return direct
    nested = root / "ComfyUI" / "custom_nodes"
    if nested.is_dir():
        return nested
    raise ComfyNodePackError(f"ComfyUI custom_nodes 폴더를 찾을 수 없습니다: {root}")


def pack_files(source: Path | str, *, runtime_only: bool = False) -> list[Path]:
    """Return the fingerprinted pack files in a stable, platform-neutral order."""

    source_path = Path(source)
    suffixes = _RUNTIME_SUFFIXES if runtime_only else _PACK_SUFFIXES
    return sorted(
        (
            path
            for path in source_path.rglob("*")
            if path.is_file()
            and "__pycache__" not in path.parts
            and not _DEV_ONLY_DIRS.intersection(path.relative_to(source_path).parts)
            and path.name != OWNER_MARKER
            and path.suffix.casefold() in suffixes
        ),
        key=lambda path: path.relative_to(source_path).as_posix(),
    )


def node_pack_fingerprint(
    source: Path | str,
    *,
    runtime_only: bool = False,
    max_files: int | None = None,
    max_file_bytes: int | None = None,
) -> str:
    """The single pack digest used by the installer and the compatibility UI.

    ``runtime_only`` restricts it to the files ComfyUI imports/reads, which
    decides whether a refreshed pack needs a ComfyUI restart.  The optional
    limits bound a read of an arbitrary installed directory.
    """

    source_path = Path(source).resolve()
    if not source_path.is_dir():
        raise ComfyNodePackError(f"번들 ComfyUI 노드 폴더가 없습니다: {source_path}")
    digest = hashlib.sha256()
    files = pack_files(source_path, runtime_only=runtime_only)
    if not files:
        raise ComfyNodePackError(f"번들 ComfyUI 노드가 비어 있습니다: {source_path}")
    if max_files is not None and len(files) > int(max_files):
        raise ComfyNodePackError(f"ComfyUI 노드 파일이 너무 많습니다: {len(files)}개")
    for path in files:
        if max_file_bytes is not None and path.stat().st_size > int(max_file_bytes):
            raise ComfyNodePackError(f"ComfyUI 노드 파일이 너무 큽니다: {path.name}")
        relative = path.relative_to(source_path).as_posix().encode("utf-8")
        digest.update(len(relative).to_bytes(4, "big"))
        digest.update(relative)
        data = path.read_bytes()
        digest.update(len(data).to_bytes(8, "big"))
        digest.update(data)
    return digest.hexdigest()


def _installed_runtime_fingerprint(target: Path) -> str:
    try:
        return node_pack_fingerprint(target, runtime_only=True)
    except (ComfyNodePackError, OSError):
        return ""


def _read_marker(target: Path) -> dict[str, Any] | None:
    marker = target / OWNER_MARKER
    if not marker.is_file():
        return None
    try:
        data = json.loads(marker.read_text(encoding="utf-8"))
    except (OSError, ValueError, TypeError):
        return None
    if not isinstance(data, dict) or data.get("owner") != OWNER_ID:
        return None
    return data


def install_bundled_node_pack(
    custom_nodes_root: Path | str,
    *,
    source: Path | str | None = None,
) -> NodePackInstallResult:
    """Atomically copy the bundled pack into one explicit ``custom_nodes`` root.

    The root itself must already exist.  Existing third-party content at the
    reserved pack name is treated as a conflict.  A previous app-owned copy is
    refreshed only when its content fingerprint changes.  ``restart_required``
    is False only when the replaced copy already had byte-identical runtime
    (``.py``/``.json``) files, i.e. a documentation-only refresh.
    """

    root = Path(custom_nodes_root).expanduser().resolve()
    if not root.is_dir():
        raise ComfyNodePackError(f"ComfyUI custom_nodes 폴더가 없습니다: {root}")
    source_path = Path(source).resolve() if source is not None else bundled_node_pack_path()
    if not (source_path / "__init__.py").is_file():
        raise ComfyNodePackError(
            f"번들 ComfyUI 노드 진입점을 찾을 수 없습니다: {source_path / '__init__.py'}"
        )
    fingerprint = node_pack_fingerprint(source_path)
    runtime_fingerprint = node_pack_fingerprint(source_path, runtime_only=True)
    target = root / PACK_ID
    existing = _read_marker(target) if target.exists() else None
    if target.exists() and existing is None:
        raise ComfyNodePackError(
            f"앱 소유가 아닌 같은 이름의 ComfyUI 확장이 있어 덮어쓰지 않았습니다: {target}"
        )
    if existing and existing.get("fingerprint") == fingerprint:
        try:
            installed_fingerprint = node_pack_fingerprint(target)
        except ComfyNodePackError:
            installed_fingerprint = ""
        if installed_fingerprint == fingerprint:
            return NodePackInstallResult(
                target=target, fingerprint=fingerprint, changed=False,
                restart_required=False,
            )
    # Measured on disk, not trusted from the marker: a tampered .py must
    # still force the restart that reloads the repaired code.
    restart_required = (
        existing is None
        or _installed_runtime_fingerprint(target) != runtime_fingerprint
    )

    # Clean up stale backup directories left behind by previous locked installs.
    for stale in root.glob(f".{PACK_ID}.backup-*"):
        if stale.is_dir():
            shutil.rmtree(stale, ignore_errors=True)

    suffix = uuid.uuid4().hex[:10]
    staging = root / f".{PACK_ID}.staging-{suffix}"
    backup = root / f".{PACK_ID}.backup-{suffix}"
    try:
        shutil.copytree(
            source_path,
            staging,
            ignore=shutil.ignore_patterns("__pycache__", "*.pyc", OWNER_MARKER, *_DEV_ONLY_DIRS),
        )
        marker = {
            "owner": OWNER_ID,
            "packId": PACK_ID,
            "version": PACK_VERSION,
            "fingerprint": fingerprint,
            "runtimeFingerprint": runtime_fingerprint,
        }
        (staging / OWNER_MARKER).write_text(
            json.dumps(marker, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
        if target.exists():
            os.replace(target, backup)
        try:
            os.replace(staging, target)
        except Exception:
            if backup.exists() and not target.exists():
                os.replace(backup, target)
            raise
        if backup.exists():
            try:
                shutil.rmtree(backup)
            except OSError as exc:
                _logger.warning("이전 노드 팩 백업 폴더 정리 실패(설치 완료): %s (%s)", backup, exc)
    finally:
        if staging.exists():
            shutil.rmtree(staging, ignore_errors=True)
    return NodePackInstallResult(
        target=target, fingerprint=fingerprint, changed=True,
        restart_required=restart_required,
    )


def _safe_fingerprint(target: Path, *, runtime_only: bool = False) -> str:
    try:
        return node_pack_fingerprint(target, runtime_only=runtime_only)
    except (ComfyNodePackError, OSError):
        return ""


def inspect_bundled_node_pack_status(
    comfy_root: Path | str | None,
    *,
    source: Path | str | None = None,
) -> dict[str, Any]:
    """Read-only inspection of ``ai_studio_forge_parity`` install and sync status."""
    source_path = Path(source).resolve() if source is not None else bundled_node_pack_path()
    source_fp = _safe_fingerprint(source_path)
    source_runtime_fp = _safe_fingerprint(source_path, runtime_only=True)

    custom_nodes: Path | None = None
    if comfy_root is not None and str(comfy_root).strip():
        try:
            custom_nodes = resolve_custom_nodes_dir(comfy_root)
        except ComfyNodePackError:
            custom_nodes = None

    target = (custom_nodes / PACK_ID) if custom_nodes is not None else None
    installed = bool(target is not None and target.is_dir())
    marker = _read_marker(target) if installed and target is not None else None
    owned = marker is not None
    installed_fp = _safe_fingerprint(target) if installed and target is not None else ""
    installed_runtime_fp = (
        _safe_fingerprint(target, runtime_only=True)
        if installed and target is not None
        else ""
    )
    in_sync = bool(owned and source_fp and installed_fp == source_fp)
    runtime_in_sync = bool(
        owned and source_runtime_fp and installed_runtime_fp == source_runtime_fp
    )

    if custom_nodes is None:
        status = "no_comfy_root"
    elif not installed:
        status = "missing"
    elif not owned:
        status = "unowned_conflict"
    elif in_sync:
        status = "up_to_date"
    elif marker and marker.get("fingerprint") == source_fp:
        status = "tampered"
    else:
        status = "outdated"

    return {
        "packId": PACK_ID,
        "version": PACK_VERSION,
        "installedVersion": marker.get("version") if marker else None,
        "source": str(source_path),
        "target": str(target) if target is not None else None,
        "installed": installed,
        "owned": owned,
        "inSync": in_sync,
        "runtimeInSync": runtime_in_sync,
        "restartRequired": bool(installed and owned and not runtime_in_sync),
        "sourceFingerprint": source_fp or None,
        "installedFingerprint": installed_fp or None,
        "status": status,
        "syncNeeded": status in {"missing", "outdated", "tampered"},
    }
