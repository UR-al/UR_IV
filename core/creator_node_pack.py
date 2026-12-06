"""Ownership-marked sync and capability inspection for UR_IV's Creator ComfyUI pack.

Mirrors the atomic, ownership-checked installation discipline of
``core/comfy_node_pack.py`` for the independent companion pack
``comfy_custom_nodes/ur_iv_creator_pack``.  An existing directory without our
ownership marker (``.ur_iv_creator_pack_owner.json``) is never overwritten.
"""
from __future__ import annotations

import hashlib
import json
import logging
import os
import shutil
import uuid
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any

_logger = logging.getLogger(__name__)


PACK_ID = "ur_iv_creator_pack"
# Must equal ``comfy_custom_nodes/ur_iv_creator_pack/__init__.__version__``
# (tests/test_creator_node_pack.py guards the pair).
PACK_VERSION = "1.0.0"
OWNER_ID = "ur-iv.bundled-creator-comfy-nodes"
OWNER_MARKER = ".ur_iv_creator_pack_owner.json"

# Files included in the pack fingerprint vs. files that affect ComfyUI runtime
# execution (triggering ``restart_required=True`` when changed).
_PACK_SUFFIXES = frozenset(
    {".py", ".json", ".yaml", ".yml", ".md", ".txt", ".js", ".css", ".html", ".toml"}
)
_PACK_EXACT_NAMES = frozenset({"LICENSE", "NOTICE"})
_RUNTIME_SUFFIXES = frozenset({".py", ".json", ".yaml", ".yml"})
_DEV_ONLY_DIRS = frozenset({"js_tests", "tests"})

# Feature -> (submodule relative entrypoint, core required node IDs, optional companion node IDs).
FEATURE_SPECS: dict[str, dict[str, Any]] = {
    "moss_clothing": {
        "entry": "moss_clothing/__init__.py",
        "required_nodes": (
            "GemmaMossClothingComposite",
            "GemmaMossClothingMask",
        ),
        "extra_nodes": ("URIVClothingComposite",),
    },
    "h3_pdmd": {
        "entry": "h3_pdmd/__init__.py",
        "required_nodes": ("GemmaH3PDMDLoRA",),
        "extra_nodes": (),
    },
    "h3_motion_booster": {
        "entry": "motion_booster/__init__.py",
        "required_nodes": ("GemmaH3MotionBooster",),
        "extra_nodes": (),
    },
    "h3_cond_cache": {
        "entry": "h3_conditioning_cache/__init__.py",
        "required_nodes": (
            "GemmaH3IdentityPriority",
            "GemmaH3RefinePose",
            "GemmaH3SaveConditioning",
            "GemmaH3LoadConditioning",
            "GemmaH3SavePose",
            "GemmaH3LoadPose",
            "GemmaH3PreparedControlNet",
        ),
        "extra_nodes": (),
    },
    "h3_video_preproc": {
        "entry": "video_preprocessor/__init__.py",
        "required_nodes": (
            "GemmaVideoReferencePreprocessor",
            "GemmaIdentityPersonCrop",
            "GemmaIdentityAppearanceCrop",
        ),
        "extra_nodes": (),
    },
    "h3_person_swap": {
        "entry": "person_swap/__init__.py",
        "required_nodes": (
            "GemmaPersonSwapPrompt",
            "GemmaPersonSwapVideo",
            "GemmaPersonSwapAutoPrompt",
        ),
        "extra_nodes": (),
    },
    "anima_siglip2": {
        "entry": "anima_reference/__init__.py",
        "required_nodes": (
            "GemmaAnimaIPAdapterLoader",
            "GemmaAnimaIPAdapterApply",
            "GemmaAnimaIPAdapterVisualize",
        ),
        "extra_nodes": (),
    },
    "lanpaint": {
        "entry": "lanpaint/src/LanPaint/nodes.py",
        "required_nodes": (
            "LanPaint_KSampler",
            "LanPaint_KSamplerAdvanced",
            "LanPaint_SamplerCustom",
            "LanPaint_SamplerCustomAdvanced",
            "LanPaint_MaskBlend",
            "LanPaint_MiniMaxAudioEncode",
            "LanPaint_MiniMaxAudioDecode",
            "LanPaint_VideoMaskEditor",
            "LanPaint_AVEncode",
            "LanPaint_AVDecode",
            "LanPaint_ImageEncode",
            "LanPaint_ImageDecode",
        ),
        "extra_nodes": (),
    },
    "krea_reference": {
        "entry": "krea_reference/__init__.py",
        "required_nodes": (
            "KGKrea2ImageGuideCardV9",
            "KGTextEncodeKreaImageReferencesV9",
            "KGKrea2ImageGuideCardV10",
            "KGTextEncodeKreaImageReferencesV10",
            "KGKrea2ConceptSliderCardV1",
            "KGKrea2ConceptSliderStackV1",
        ),
        "extra_nodes": (),
    },
}

FEATURE_KEYS: tuple[str, ...] = tuple(FEATURE_SPECS.keys())
FEATURE_NODES: dict[str, tuple[str, ...]] = {
    key: spec["required_nodes"] for key, spec in FEATURE_SPECS.items()
}
EXPECTED_CREATOR_PACK_NODES: frozenset[str] = frozenset(
    node_id
    for spec in FEATURE_SPECS.values()
    for node_id in (*spec["required_nodes"], *spec["extra_nodes"])
)


class CreatorNodePackError(RuntimeError):
    """Raised when the creator node pack cannot be synced safely."""


@dataclass(frozen=True)
class CreatorNodePackSyncResult:
    target: Path
    fingerprint: str
    changed: bool
    restart_required: bool = True
    version: str = PACK_VERSION


def bundled_creator_pack_path(project_root: Path | str | None = None) -> Path:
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
    raise CreatorNodePackError(f"ComfyUI custom_nodes 폴더를 찾을 수 없습니다: {root}")


def _is_pack_file(path: Path, source_path: Path, *, runtime_only: bool) -> bool:
    if not path.is_file():
        return False
    if "__pycache__" in path.parts:
        return False
    if _DEV_ONLY_DIRS.intersection(path.relative_to(source_path).parts):
        return False
    if path.name == OWNER_MARKER:
        return False
    if runtime_only:
        return path.suffix.casefold() in _RUNTIME_SUFFIXES
    return (
        path.suffix.casefold() in _PACK_SUFFIXES
        or path.name in _PACK_EXACT_NAMES
    )


def pack_files(source: Path | str, *, runtime_only: bool = False) -> list[Path]:
    """Return fingerprinted pack files in deterministic POSIX-path order."""
    source_path = Path(source)
    return sorted(
        (
            path
            for path in source_path.rglob("*")
            if _is_pack_file(path, source_path, runtime_only=runtime_only)
        ),
        key=lambda path: path.relative_to(source_path).as_posix(),
    )


def creator_pack_fingerprint(
    source: Path | str,
    *,
    runtime_only: bool = False,
    max_files: int | None = None,
    max_file_bytes: int | None = None,
) -> str:
    """Compute a deterministic SHA-256 content digest for the creator pack."""
    source_path = Path(source).resolve()
    if not source_path.is_dir():
        raise CreatorNodePackError(f"크리에이터 ComfyUI 노드 폴더가 없습니다: {source_path}")
    digest = hashlib.sha256()
    files = pack_files(source_path, runtime_only=runtime_only)
    if not files:
        raise CreatorNodePackError(f"크리에이터 ComfyUI 노드가 비어 있습니다: {source_path}")
    if max_files is not None and len(files) > int(max_files):
        raise CreatorNodePackError(f"ComfyUI 노드 파일이 너무 많습니다: {len(files)}개")
    for path in files:
        if max_file_bytes is not None and path.stat().st_size > int(max_file_bytes):
            raise CreatorNodePackError(f"ComfyUI 노드 파일이 너무 큽니다: {path.name}")
        relative = path.relative_to(source_path).as_posix().encode("utf-8")
        digest.update(len(relative).to_bytes(4, "big"))
        digest.update(relative)
        data = path.read_bytes()
        digest.update(len(data).to_bytes(8, "big"))
        digest.update(data)
    return digest.hexdigest()


def _safe_fingerprint(target: Path, *, runtime_only: bool = False) -> str:
    try:
        return creator_pack_fingerprint(target, runtime_only=runtime_only)
    except (CreatorNodePackError, OSError):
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
    if data.get("packId") not in (None, PACK_ID):
        return None
    return data


def sync_creator_node_pack(
    comfy_root: Path | str,
    *,
    source: Path | str | None = None,
) -> CreatorNodePackSyncResult:
    """Atomically sync ``ur_iv_creator_pack`` into ComfyUI's ``custom_nodes``.

    ``comfy_root`` may be ComfyUI's root directory (containing ``custom_nodes``),
    a portable root (containing ``ComfyUI/custom_nodes``), or ``custom_nodes``
    itself. Existing non-owned directories at ``ur_iv_creator_pack`` are never
    overwritten.
    """
    custom_nodes = resolve_custom_nodes_dir(comfy_root)
    source_path = (
        Path(source).resolve() if source is not None else bundled_creator_pack_path()
    )
    if not (source_path / "__init__.py").is_file():
        raise CreatorNodePackError(
            f"크리에이터 노드 진입점을 찾을 수 없습니다: {source_path / '__init__.py'}"
        )

    fingerprint = creator_pack_fingerprint(source_path)
    runtime_fingerprint = creator_pack_fingerprint(source_path, runtime_only=True)
    target = custom_nodes / PACK_ID
    existing = _read_marker(target) if target.exists() else None
    if target.exists() and existing is None:
        raise CreatorNodePackError(
            f"앱 소유가 아닌 같은 이름의 ComfyUI 확장이 있어 덮어쓰지 않았습니다: {target}"
        )

    if existing and existing.get("fingerprint") == fingerprint:
        installed_fp = _safe_fingerprint(target)
        if installed_fp == fingerprint:
            return CreatorNodePackSyncResult(
                target=target,
                fingerprint=fingerprint,
                changed=False,
                restart_required=False,
                version=PACK_VERSION,
            )

    restart_required = (
        existing is None
        or _safe_fingerprint(target, runtime_only=True) != runtime_fingerprint
    )

    for stale in custom_nodes.glob(f".{PACK_ID}.backup-*"):
        if stale.is_dir():
            shutil.rmtree(stale, ignore_errors=True)

    suffix = uuid.uuid4().hex[:10]
    staging = custom_nodes / f".{PACK_ID}.staging-{suffix}"
    backup = custom_nodes / f".{PACK_ID}.backup-{suffix}"
    try:
        shutil.copytree(
            source_path,
            staging,
            ignore=shutil.ignore_patterns(
                "__pycache__", "*.pyc", OWNER_MARKER, *_DEV_ONLY_DIRS
            ),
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
                _logger.warning(
                    "이전 크리에이터 노드 팩 백업 폴더 정리 실패(설치 완료): %s (%s)",
                    backup,
                    exc,
                )
    finally:
        if staging.exists():
            shutil.rmtree(staging, ignore_errors=True)

    return CreatorNodePackSyncResult(
        target=target,
        fingerprint=fingerprint,
        changed=True,
        restart_required=restart_required,
        version=PACK_VERSION,
    )


def inspect_creator_pack_status(
    comfy_root: Path | str | None,
    object_info: Mapping[str, Any] | None = None,
    *,
    source: Path | str | None = None,
) -> dict[str, Any]:
    """Inspect install/sync status and per-feature availability of ``ur_iv_creator_pack``.

    When ``object_info`` (ComfyUI ``/object_info`` response mapping) is supplied,
    each feature's ``available`` flag reflects actual ComfyUI node registration
    in addition to on-disk installation state.
    """
    source_path = (
        Path(source).resolve() if source is not None else bundled_creator_pack_path()
    )
    source_fp = _safe_fingerprint(source_path)
    source_runtime_fp = _safe_fingerprint(source_path, runtime_only=True)

    custom_nodes: Path | None = None
    if comfy_root is not None and str(comfy_root).strip():
        try:
            custom_nodes = resolve_custom_nodes_dir(comfy_root)
        except CreatorNodePackError:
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

    has_object_info = isinstance(object_info, Mapping)
    registered_keys = set(object_info.keys()) if has_object_info else set()

    features: dict[str, dict[str, Any]] = {}
    for feature_key, spec in FEATURE_SPECS.items():
        required_nodes = tuple(spec["required_nodes"])
        extra_nodes = tuple(spec["extra_nodes"])
        entry_present = bool(
            installed and target is not None and (target / spec["entry"]).is_file()
        )
        if has_object_info:
            present = [n for n in required_nodes if n in registered_keys]
            missing = [n for n in required_nodes if n not in registered_keys]
            extra_present = [n for n in extra_nodes if n in registered_keys]
            registered = len(missing) == 0
            available = registered
        else:
            present = []
            missing = []
            extra_present = []
            registered = None
            available = entry_present

        features[feature_key] = {
            "available": available,
            "installed": entry_present,
            "registered": registered,
            "requiredNodes": list(required_nodes),
            "extraNodes": list(extra_nodes),
            "presentNodes": present,
            "extraPresentNodes": extra_present,
            "missingNodes": missing,
        }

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
        "objectInfoChecked": has_object_info,
        "features": features,
    }
