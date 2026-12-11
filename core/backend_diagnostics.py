"""Read-only backend runtime diagnostics, model path checks, and node-pack sync helpers.

This module inspects ``BackendRuntimeManager`` state, linked/managed installations,
bundled ComfyUI node packs (``ai_studio_forge_parity`` and ``ur_iv_creator_pack``),
model directories, resolved launch arguments, and recent runtime logs without
mutating external installations or touching GPU/CUDA.
"""
from __future__ import annotations

import os
import shlex
from collections.abc import Callable, Mapping
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from core.backend_probe import probe_health_detail
from core.backend_runtime import (
    ENGINE_DEFINITIONS,
    MODEL_PATH_CATEGORIES,
    BackendRuntimeError,
    BackendRuntimeManager,
    get_backend_runtime_manager,
)
from core.comfy_node_pack import (
    PACK_ID as PARITY_PACK_ID,
    PACK_VERSION as PARITY_PACK_VERSION,
    inspect_bundled_node_pack_status,
)
from core.creator_node_pack import (
    PACK_ID as CREATOR_PACK_ID,
    PACK_VERSION as CREATOR_PACK_VERSION,
    inspect_creator_pack_status,
)
from core.path_sanitize import mask_local_paths

_MODEL_EXTENSIONS = frozenset({
    ".safetensors", ".ckpt", ".pt", ".pth", ".bin", ".gguf", ".sft", ".onnx",
})
_MAX_SCAN_DEPTH = 4
_MAX_SCAN_FILES = 5000

CATEGORY_LABELS: dict[str, str] = {
    "checkpoints": "체크포인트",
    "diffusion_models": "디퓨전 모델 (UNet)",
    "loras": "LoRA",
    "vae": "VAE",
    "text_encoders": "텍스트 인코더",
    "upscale_models": "업스케일러",
    "degrid": "VAE DeGrid",
}


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _count_model_files(directory: Path) -> tuple[int, bool]:
    """Count model files under ``directory`` with bounded depth and entry cap (read-only)."""
    if not directory.is_dir():
        return 0, False
    count = 0
    truncated = False
    stack: list[tuple[Path, int]] = [(directory, 0)]
    while stack:
        current, depth = stack.pop()
        try:
            with os.scandir(current) as it:
                for entry in it:
                    try:
                        if entry.is_dir(follow_symlinks=False):
                            if depth < _MAX_SCAN_DEPTH and not entry.name.startswith("."):
                                stack.append((Path(entry.path), depth + 1))
                        elif entry.is_file(follow_symlinks=False):
                            suffix = os.path.splitext(entry.name)[1].casefold()
                            if suffix in _MODEL_EXTENSIONS:
                                count += 1
                                if count >= _MAX_SCAN_FILES:
                                    return count, True
                    except OSError:
                        continue
        except OSError:
            continue
    return count, truncated


def _format_command(argv: list[str]) -> str:
    if not argv:
        return ""
    if os.name == "nt":
        parts = []
        for token in argv:
            if not token or any(ch in token for ch in ' \t"'):
                parts.append('"' + token.replace('"', '\\"') + '"')
            else:
                parts.append(token)
        return " ".join(parts)
    return shlex.join(argv)


def _redact_value(value: Any, *, mask_paths: bool) -> Any:
    if not mask_paths:
        return value
    if isinstance(value, str):
        return mask_local_paths(value)
    if isinstance(value, list):
        return [_redact_value(item, mask_paths=True) for item in value]
    if isinstance(value, dict):
        return {k: _redact_value(v, mask_paths=True) for k, v in value.items()}
    return value


def _inspect_comfy_node_packs(
    comfy_engine: Mapping[str, Any],
    *,
    comfy_object_info: Mapping[str, Any] | None = None,
    mask_paths: bool = False,
) -> dict[str, Any]:
    extension_dir = str(comfy_engine.get("extensionDir") or "").strip()
    source_root = str(comfy_engine.get("sourceRoot") or "").strip()
    install_root = str(comfy_engine.get("installRoot") or "").strip()
    inspect_root = extension_dir or source_root or install_root
    writable = bool(comfy_engine.get("extensionWritable"))

    parity_raw: dict[str, Any]
    parity_error = ""
    try:
        parity_raw = inspect_bundled_node_pack_status(inspect_root)
    except Exception as exc:
        parity_error = str(exc)
        parity_raw = {
            "packId": PARITY_PACK_ID,
            "version": PARITY_PACK_VERSION,
            "installedVersion": None,
            "installed": False,
            "owned": False,
            "inSync": False,
            "runtimeInSync": False,
            "restartRequired": False,
            "status": "error",
            "syncNeeded": True,
            "target": None,
        }

    creator_raw: dict[str, Any]
    creator_error = ""
    try:
        creator_raw = inspect_creator_pack_status(inspect_root, object_info=comfy_object_info)
    except Exception as exc:
        creator_error = str(exc)
        creator_raw = {
            "packId": CREATOR_PACK_ID,
            "version": CREATOR_PACK_VERSION,
            "installedVersion": None,
            "installed": False,
            "owned": False,
            "inSync": False,
            "runtimeInSync": False,
            "restartRequired": False,
            "status": "error",
            "target": None,
            "features": {},
        }

    creator_features = creator_raw.get("features") if isinstance(creator_raw.get("features"), Mapping) else {}
    creator_available = sum(
        1 for feat in creator_features.values()
        if isinstance(feat, Mapping) and feat.get("available")
    )
    creator_status = str(creator_raw.get("status") or "unknown")
    creator_sync_needed = creator_status in {"missing", "outdated", "tampered"}

    parity_status = str(parity_raw.get("status") or "unknown")
    parity_sync_needed = bool(
        parity_raw.get("syncNeeded", parity_status in {"missing", "outdated", "tampered"})
    )

    packs = [
        {
            "packId": PARITY_PACK_ID,
            "label": "Forge Parity 노드 팩",
            "bundledVersion": str(parity_raw.get("version") or PARITY_PACK_VERSION),
            "installedVersion": parity_raw.get("installedVersion"),
            "installed": bool(parity_raw.get("installed")),
            "owned": bool(parity_raw.get("owned")),
            "inSync": bool(parity_raw.get("inSync")),
            "runtimeInSync": bool(parity_raw.get("runtimeInSync")),
            "syncNeeded": parity_sync_needed,
            "restartRequired": bool(parity_raw.get("restartRequired")),
            "status": parity_status,
            "target": None if mask_paths else parity_raw.get("target"),
            "error": mask_local_paths(parity_error) if mask_paths and parity_error else parity_error,
        },
        {
            "packId": CREATOR_PACK_ID,
            "label": "Creator 확장 노드 팩",
            "bundledVersion": str(creator_raw.get("version") or CREATOR_PACK_VERSION),
            "installedVersion": creator_raw.get("installedVersion"),
            "installed": bool(creator_raw.get("installed")),
            "owned": bool(creator_raw.get("owned")),
            "inSync": bool(creator_raw.get("inSync")),
            "runtimeInSync": bool(creator_raw.get("runtimeInSync")),
            "syncNeeded": creator_sync_needed,
            "restartRequired": bool(creator_raw.get("restartRequired")),
            "status": creator_status,
            "target": None if mask_paths else creator_raw.get("target"),
            "featureSummary": {
                "available": creator_available,
                "total": len(creator_features),
            },
            "error": mask_local_paths(creator_error) if mask_paths and creator_error else creator_error,
        },
    ]

    blocked_statuses = {"no_comfy_root", "unowned_conflict"}
    can_sync = bool(
        not mask_paths
        and writable
        and any(pack["status"] not in blocked_statuses for pack in packs)
    )
    return {
        "comfyCustomNodesDir": mask_local_paths(extension_dir) if mask_paths else extension_dir,
        "writable": writable,
        "canSync": can_sync,
        "anySyncNeeded": any(pack["syncNeeded"] for pack in packs),
        "anyRestartRequired": any(pack["restartRequired"] for pack in packs),
        "packs": packs,
    }


def _inspect_model_paths(
    engines_snap: Mapping[str, Mapping[str, Any]],
    *,
    mask_paths: bool = False,
) -> dict[str, Any]:
    categories_out: list[dict[str, Any]] = []
    for category in MODEL_PATH_CATEGORIES:
        dir_map: dict[str, dict[str, Any]] = {}
        order: list[str] = []
        for engine_key in ("forge", "comfyui"):
            engine_data = engines_snap.get(engine_key) or {}
            model_paths = engine_data.get("modelPaths") or {}
            for raw_dir in model_paths.get(category) or []:
                text = str(raw_dir or "").strip()
                if not text:
                    continue
                norm_key = os.path.normcase(os.path.normpath(text))
                if norm_key not in dir_map:
                    path_obj = Path(text)
                    exists = path_obj.is_dir()
                    file_count, truncated = _count_model_files(path_obj) if exists else (0, False)
                    dir_map[norm_key] = {
                        "path": mask_local_paths(text) if mask_paths else text,
                        "exists": exists,
                        "fileCount": file_count,
                        "truncated": truncated,
                        "engines": [engine_key],
                    }
                    order.append(norm_key)
                elif engine_key not in dir_map[norm_key]["engines"]:
                    dir_map[norm_key]["engines"].append(engine_key)

        directories = [dir_map[k] for k in order]
        total_files = sum(item["fileCount"] for item in directories)
        categories_out.append({
            "category": category,
            "label": CATEGORY_LABELS.get(category, category),
            "totalFiles": total_files,
            "hasFiles": total_files > 0,
            "directoryCount": len(directories),
            "directories": directories,
        })

    extra_files: list[dict[str, Any]] = []
    comfy_data = engines_snap.get("comfyui") or {}
    source_root = str(comfy_data.get("sourceRoot") or "").strip()
    data_root = str(comfy_data.get("dataRoot") or "").strip()
    if source_root:
        linked_yaml = Path(source_root) / "extra_model_paths.yaml"
        extra_files.append({
            "engine": "comfyui",
            "kind": "linked_extra_model_paths",
            "label": "기존 ComfyUI extra_model_paths.yaml",
            "path": mask_local_paths(str(linked_yaml)) if mask_paths else str(linked_yaml),
            "exists": linked_yaml.is_file(),
        })
    if data_root:
        managed_yaml = Path(data_root) / "aistudio_extra_model_paths.yaml"
        extra_files.append({
            "engine": "comfyui",
            "kind": "managed_extra_model_paths",
            "label": "앱 공유 모델 경로 YAML",
            "path": mask_local_paths(str(managed_yaml)) if mask_paths else str(managed_yaml),
            "exists": managed_yaml.is_file(),
        })

    return {
        "categories": categories_out,
        "extraModelPathsFiles": extra_files,
    }


def collect_backend_diagnostics(
    *,
    manager: BackendRuntimeManager | None = None,
    active_backend_kind: str = "",
    active_backend_url: str = "",
    active_backend_connected: bool | None = None,
    probe_live: bool = False,
    probe_fn: Callable[[str, str], dict[str, Any]] | None = None,
    log_limit: int = 120,
    mask_paths: bool = False,
    comfy_object_info: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    """Collect a comprehensive, 100% read-only backend diagnostic report."""
    mgr = manager or get_backend_runtime_manager()
    snap = mgr.snapshot()
    engines_snap = snap.get("engines") or {}

    engines_out: dict[str, dict[str, Any]] = {}
    log_files: dict[str, str] = {}
    issues: list[dict[str, str]] = []

    for key in ENGINE_DEFINITIONS:
        raw = engines_snap.get(key) or {}
        python_path = str(raw.get("pythonPath") or "")
        install_root = str(raw.get("installRoot") or "")
        source_root = str(raw.get("sourceRoot") or "")
        extension_dir = str(raw.get("extensionDir") or "")
        detected_source = str(raw.get("detectedArgsSource") or "")
        api_url = str(raw.get("apiUrl") or "")

        argv = mgr.preview_launch_argv(key) if raw.get("installed") else []
        resolved_cmd = _format_command(argv)
        latest_log = mgr.latest_log_path(key)
        log_path_str = str(raw.get("logPath") or (str(latest_log) if latest_log else ""))
        log_files[key] = mask_local_paths(log_path_str) if mask_paths and log_path_str else log_path_str

        live_probe = None
        if probe_live and api_url:
            try:
                if probe_fn is not None:
                    live_probe = dict(probe_fn(api_url, key))
                else:
                    live_probe = probe_health_detail(api_url, key, timeout=1.5)
            except Exception as exc:
                live_probe = {
                    "engine": key,
                    "url": api_url,
                    "reachable": False,
                    "latencyMs": 0,
                    "error": str(exc)[:200],
                }

        extensions_list = raw.get("extensions") if isinstance(raw.get("extensions"), list) else []
        engines_out[key] = {
            "engine": key,
            "name": str(raw.get("name") or ENGINE_DEFINITIONS[key].name),
            "protocol": str(raw.get("protocol") or ENGINE_DEFINITIONS[key].protocol),
            "sourceMode": str(raw.get("sourceMode") or "managed"),
            "installed": bool(raw.get("installed")),
            "running": bool(raw.get("running")),
            "healthy": bool(raw.get("healthy")),
            "owned": bool(raw.get("owned")),
            "busy": bool(raw.get("busy")),
            "active": bool(raw.get("active")),
            "autoStart": bool(raw.get("autoStart")),
            "portable": bool(raw.get("portable")),
            "port": int(raw.get("port") or ENGINE_DEFINITIONS[key].preferred_port),
            "apiUrl": api_url,
            "version": str(raw.get("version") or ""),
            "branch": str(raw.get("branch") or ENGINE_DEFINITIONS[key].branch),
            "installRoot": mask_local_paths(install_root) if mask_paths else install_root,
            "sourceRoot": mask_local_paths(source_root) if mask_paths else source_root,
            "pythonPath": mask_local_paths(python_path) if mask_paths else python_path,
            "pythonExists": bool(python_path and Path(python_path).is_file()),
            "extensionDir": mask_local_paths(extension_dir) if mask_paths else extension_dir,
            "extensionWritable": bool(raw.get("extensionWritable")),
            "extensionDirApproved": bool(raw.get("extensionDirApproved")),
            "extensionCount": len(extensions_list),
            "detectedArgsSource": mask_local_paths(detected_source) if mask_paths else detected_source,
            "detectedArgs": str(raw.get("detectedArgs") or ""),
            "detectedArgsDropped": str(raw.get("detectedArgsDropped") or ""),
            "extraArgs": str(raw.get("extraArgs") or ""),
            "importLaunchArgs": bool(raw.get("importLaunchArgs", True)),
            "fastFp16": bool(raw.get("fastFp16", False)),
            "resolvedLaunchArgs": _redact_value(argv, mask_paths=mask_paths),
            "resolvedLaunchCommand": mask_local_paths(resolved_cmd) if mask_paths else resolved_cmd,
            "logPath": log_files[key],
            "message": mask_local_paths(str(raw.get("message") or "")) if mask_paths else str(raw.get("message") or ""),
            "liveProbe": live_probe,
        }

        if raw.get("sourceMode") == "existing" and not raw.get("installed"):
            issues.append({
                "severity": "error",
                "code": "LINKED_INSTALL_MISSING",
                "engine": key,
                "message": f"{engines_out[key]['name']} 연결 설치 경로를 확인할 수 없습니다. 설정에서 경로를 다시 지정하거나 관리형 설치로 전환하세요.",
            })

    node_packs = _inspect_comfy_node_packs(
        engines_snap.get("comfyui") or {},
        comfy_object_info=comfy_object_info,
        mask_paths=mask_paths,
    )
    for pack in node_packs["packs"]:
        if pack["status"] == "unowned_conflict":
            issues.append({
                "severity": "error",
                "code": "NODE_PACK_CONFLICT",
                "engine": "comfyui",
                "message": f"{pack['label']}({pack['packId']}) 폴더가 앱 소유가 아니어서 자동 덮어쓰기를 건너뜁니다.",
            })
        elif pack["syncNeeded"]:
            hint = (
                " '노드 팩 동기화' 버튼으로 바로 맞출 수 있습니다."
                if node_packs["canSync"]
                else " 설정에서 ComfyUI 확장 폴더 쓰기를 먼저 승인하세요."
            )
            issues.append({
                "severity": "warn",
                "code": "NODE_PACK_SYNC_NEEDED",
                "engine": "comfyui",
                "message": f"{pack['label']}({pack['packId']}) 동기화가 필요합니다 (상태: {pack['status']}).{hint}",
            })

    model_paths = _inspect_model_paths(engines_snap, mask_paths=mask_paths)
    by_cat = {item["category"]: item for item in model_paths["categories"]}
    has_primary_models = bool(
        (by_cat.get("checkpoints") or {}).get("hasFiles")
        or (by_cat.get("diffusion_models") or {}).get("hasFiles")
    )
    if not has_primary_models:
        issues.append({
            "severity": "warn",
            "code": "NO_GENERATION_MODELS",
            "engine": "shared",
            "message": "체크포인트 또는 디퓨전 모델 폴더에서 모델 파일을 찾지 못했습니다. 모델 경로 설정을 확인하세요.",
        })

    raw_logs = mgr.recent_logs(limit=max(20, min(500, int(log_limit or 120))), include_file_tail=True)
    logs_out = [
        {
            "ts": str(entry.get("ts") or ""),
            "engine": str(entry.get("engine") or "system"),
            "level": str(entry.get("level") or "info"),
            "source": str(entry.get("source") or "buffer"),
            "text": mask_local_paths(str(entry.get("text") or "")) if mask_paths else str(entry.get("text") or ""),
        }
        for entry in raw_logs
    ]

    return {
        "ok": True,
        "collectedAt": _utc_now(),
        "activeEngine": str(snap.get("activeEngine") or ""),
        "primaryModelEngine": str(snap.get("primaryModelEngine") or "forge"),
        "activeBackend": {
            "kind": str(active_backend_kind or ""),
            "url": str(active_backend_url or ""),
            "connected": active_backend_connected,
        },
        "engines": engines_out,
        "nodePacks": node_packs,
        "modelPaths": model_paths,
        "logs": logs_out,
        "logFiles": log_files,
        "issues": issues,
    }


def sync_comfy_node_packs_for_diagnostics(
    *,
    manager: BackendRuntimeManager | None = None,
    active_backend_kind: str = "",
    active_backend_url: str = "",
    active_backend_connected: bool | None = None,
    log_limit: int = 120,
    mask_paths: bool = False,
    comfy_object_info: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    """Run approved ComfyUI node-pack sync and return updated diagnostics."""
    if mask_paths:
        raise BackendRuntimeError(
            "FORBIDDEN",
            "노드 팩 동기화는 호스트 데스크톱 앱에서만 실행할 수 있습니다",
            stage="node_packs",
        )
    mgr = manager or get_backend_runtime_manager()
    result = mgr.execute("comfyui", "sync_node_packs")
    diagnostics = collect_backend_diagnostics(
        manager=mgr,
        active_backend_kind=active_backend_kind,
        active_backend_url=active_backend_url,
        active_backend_connected=active_backend_connected,
        probe_live=False,
        log_limit=log_limit,
        mask_paths=False,
        comfy_object_info=comfy_object_info,
    )
    return {
        "ok": True,
        "changed": bool(result.get("changed")),
        "restartRequired": bool(result.get("restartRequired")),
        "message": str(result.get("message") or "ComfyUI 노드 팩 동기화를 완료했습니다"),
        "packs": result.get("packs") or {},
        "diagnostics": diagnostics,
    }


__all__ = [
    "CATEGORY_LABELS",
    "collect_backend_diagnostics",
    "sync_comfy_node_packs_for_diagnostics",
]
