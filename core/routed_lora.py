"""Routed LoRA metadata discovery, state normalization, and prompt application (pure Python, no torch/Qt).

Shares the exact math and tag contract with the bundled ComfyUI node pack
(``comfy_custom_nodes/ai_studio_forge_parity/studio_routed.py`` and ``routed_lokr.py``)
so the desktop/web UR_IV Routed LoRA card produces identical coefficients, ``rc=1`` tags,
deduplication, and infotext to the ComfyUI studio panel.
"""
from __future__ import annotations

import json
import os
import re
import threading
from pathlib import Path
from typing import Any, Iterable, Mapping, Optional
from urllib.parse import quote

from comfy_custom_nodes.ai_studio_forge_parity.routed_lokr import (
    RoutedLokrError,
    is_routed_metadata,
    parse_spec,
    read_safetensors_metadata,
    strip_triggers,
)
from comfy_custom_nodes.ai_studio_forge_parity.studio_routed import (
    MAX_FILES,
    ROUTED_DEFAULT,
    SIBLING_NOTE,
    FilePlan,
    card_runs_for,
    normalize_routed,
    packed_triggers,
    routed_infotext,
    routed_lora_tag,
    routed_plan,
    run_key,
    run_of,
)
from core.prompt_comments import append_prompt_text, strip_prompt_comments

__all__ = [
    "MAX_FILES",
    "ROUTED_DEFAULT",
    "SIBLING_NOTE",
    "FilePlan",
    "apply_routed_card_to_prompt",
    "card_runs_for",
    "get_routed_lora_meta",
    "inspect_routed_file",
    "list_routed_loras",
    "normalize_routed",
    "packed_triggers",
    "routed_infotext",
    "routed_lora_tag",
    "routed_plan",
    "run_key",
    "run_of",
]

# Cache header inspection by (resolved_path, mtime_ns, size) -> meta dict or None.
_CACHE_LOCK = threading.Lock()
_HEADER_CACHE: dict[tuple[str, int, int], Optional[dict[str, Any]]] = {}
_LORA_TAG_RE = re.compile(r"<lora:([^:>]+)(?::[^>]*)?>", re.IGNORECASE)
_SYNTHETIC_ANIMA_UNET = "Anima-2.9B.safetensors"


def _parent_runs_from_meta(meta: Mapping[str, Any]) -> list[str]:
    """Extract parent runs from ``ss_routed_parent`` metadata without loading weights."""
    raw = meta.get("ss_routed_parent")
    if isinstance(raw, str):
        try:
            parent = json.loads(raw)
        except (TypeError, ValueError):
            return []
    elif isinstance(raw, Mapping):
        parent = raw
    else:
        return []
    if not isinstance(parent, Mapping):
        return []
    files = [parent.get("file")]
    lineage = parent.get("lineage")
    if isinstance(lineage, list):
        files.extend(item.get("file") for item in lineage if isinstance(item, Mapping))
    runs: list[str] = []
    for item in files:
        if isinstance(item, str) and item.strip():
            stem = os.path.basename(item.replace("\\", "/"))
            if stem.lower().endswith(".safetensors"):
                stem = stem[: -len(".safetensors")]
            run = run_of(stem)
            if run and run not in runs:
                runs.append(run)
    return runs


def inspect_routed_file(path: str, name: str = "") -> Optional[dict[str, Any]]:
    """Inspect a local ``.safetensors`` header and return routed LoRA metadata, or None if not routed."""
    if not path or not str(path).lower().endswith(".safetensors"):
        return None
    try:
        st = os.stat(path)
    except OSError:
        return None
    cache_key = (os.path.abspath(path), int(st.st_mtime_ns), int(st.st_size))
    with _CACHE_LOCK:
        cached = _HEADER_CACHE.get(cache_key, False)
    if cached is not False:
        if cached is None:
            return None
        result = dict(cached)
        if name:
            result["name"] = name
            result["run"] = run_of(Path(name.replace("\\", "/")).stem)
        return result

    meta_dict: Optional[dict[str, Any]] = None
    try:
        header = read_safetensors_metadata(path)
        if header and is_routed_metadata(header):
            spec = parse_spec(header)
            if spec is not None:
                display_name = name or Path(path).name
                meta_dict = {
                    "name": display_name,
                    "run": run_of(Path(display_name.replace("\\", "/")).stem),
                    "triggers": list(spec.triggers),
                    "labels": [spec.label(e) for e in range(spec.num_experts)],
                    "axis": spec.knots[0].axis if spec.knots else "",
                    "strip_trigger": bool(spec.strip_trigger),
                    "separator": spec.separator,
                    "num_experts": int(spec.num_experts),
                    "parents": _parent_runs_from_meta(header),
                }
    except (OSError, ValueError, TypeError, KeyError, AttributeError, RoutedLokrError):
        meta_dict = None

    with _CACHE_LOCK:
        if len(_HEADER_CACHE) > 4096:
            _HEADER_CACHE.clear()
        _HEADER_CACHE[cache_key] = dict(meta_dict) if meta_dict is not None else None
    return dict(meta_dict) if meta_dict is not None else None


def _normalize_rel_name(name: str) -> str:
    return str(name or "").strip().replace("\\", "/").casefold()


def _resolve_local_lora_path(name: str, *, active_engine: str | None = None) -> Optional[str]:
    """Resolve a LoRA display/runtime name to a local ``.safetensors`` path via ModelInventory."""
    clean = str(name or "").strip()
    if not clean:
        return None
    if os.path.isfile(clean):
        return clean
    try:
        from core.model_inventory import get_model_inventory
        inv = get_model_inventory(active_engine=active_engine)
        entries = inv._catalog("loras")
    except Exception:
        return None
    target_rel = _normalize_rel_name(clean)
    target_base = target_rel.rsplit("/", 1)[-1]
    target_stem = target_base[:-len(".safetensors")] if target_base.endswith(".safetensors") else target_base
    fallback_path: Optional[str] = None
    for entry in entries:
        path = str(entry.get("path") or "")
        if not path or not os.path.isfile(path):
            continue
        rel = _normalize_rel_name(entry.get("runtimeName") or entry.get("name") or "")
        if rel == target_rel:
            return path
        p_norm = _normalize_rel_name(path)
        if p_norm.endswith("/" + target_rel) or p_norm == target_rel:
            return path
        p_base = p_norm.rsplit("/", 1)[-1]
        p_stem = p_base[:-len(".safetensors")] if p_base.endswith(".safetensors") else p_base
        if p_base == target_base or p_stem == target_stem:
            fallback_path = fallback_path or path
    return fallback_path


def _fetch_routed_meta_from_comfy(name: str, backend: Any) -> Optional[dict[str, Any]]:
    """Fallback to ComfyUI's ``/aistudio/studio/loras/routed`` endpoint when local path isn't available."""
    if backend is None:
        return None
    if str(getattr(backend, "get_backend_type", lambda: "")()).casefold() != "comfyui":
        return None
    api_url = str(getattr(backend, "api_url", "") or "").rstrip("/")
    if not api_url:
        return None
    try:
        import requests
        resp = requests.get(
            f"{api_url}/aistudio/studio/loras/routed?name={quote(name)}",
            timeout=5,
        )
        if resp.status_code == 200:
            data = resp.json()
            if isinstance(data, dict) and isinstance(data.get("triggers"), list):
                return data
    except Exception:
        return None
    return None


def get_routed_lora_meta(name: str, *, backend: Any = None, active_engine: str | None = None) -> dict[str, Any]:
    """Look up routed-LoKr metadata for ``name`` (local safetensors header first, ComfyUI route fallback)."""
    clean = str(name or "").strip()
    if not clean:
        return {"ok": False, "name": "", "error": "LoRA 이름을 지정하세요."}
    local_path = _resolve_local_lora_path(clean, active_engine=active_engine)
    if local_path:
        meta = inspect_routed_file(local_path, name=clean)
        if meta is not None:
            return {"ok": True, "name": clean, "meta": meta}
        return {"ok": False, "name": clean, "error": "Routed LoRA 메타데이터가 없는 파일입니다."}
    remote = _fetch_routed_meta_from_comfy(clean, backend)
    if remote is not None:
        return {"ok": True, "name": clean, "meta": remote}
    return {"ok": False, "name": clean, "error": "Routed LoRA 파일을 찾을 수 없거나 메타데이터가 없습니다."}


def list_routed_loras(*, active_engine: str | None = None) -> list[dict[str, Any]]:
    """Scan disk LoRA catalog headers (cached by mtime+size) and return all routed-LoKr files."""
    try:
        from core.model_inventory import get_model_inventory
        inv = get_model_inventory(active_engine=active_engine)
        entries = inv._catalog("loras")
    except Exception:
        return []
    found: list[dict[str, Any]] = []
    seen_names: set[str] = set()
    for entry in entries:
        path = str(entry.get("path") or "")
        if not path or not path.lower().endswith(".safetensors"):
            continue
        runtime_name = str(entry.get("runtimeName") or entry.get("name") or "").strip()
        if not runtime_name:
            continue
        key = runtime_name.casefold()
        if key in seen_names:
            continue
        meta = inspect_routed_file(path, name=runtime_name)
        if meta is None:
            continue
        seen_names.add(key)
        found.append({
            **meta,
            "label": str(entry.get("label") or Path(runtime_name.replace("\\", "/")).stem),
            "source": str(entry.get("source") or ""),
            "sourceName": str(entry.get("sourceName") or ""),
            "backendAvailable": entry.get("backendAvailable") is not False,
        })
    found.sort(key=lambda item: (str(item.get("label") or item.get("name") or "").casefold(),))
    return found


def _strip_card_run_tags(prompt: str, runs: set[str]) -> str:
    """Remove manually typed ``<lora:NAME:...>`` tags whose run matches ``runs``."""
    if not prompt or not runs:
        return prompt

    def repl(match: re.Match[str]) -> str:
        name = match.group(1).strip()
        return "" if run_key(name) in runs else match.group(0)

    cleaned = _LORA_TAG_RE.sub(repl, prompt)
    cleaned = re.sub(r",\s*,+", ", ", cleaned)
    cleaned = re.sub(r"^\s*,\s*|\s*,\s*$", "", cleaned)
    return cleaned.strip()


def apply_routed_card_to_prompt(
    prompt: str,
    lora_entries: Iterable[Mapping[str, Any]] | None,
    routed_state: Mapping[str, Any] | None,
    *,
    is_anima: bool,
) -> tuple[str, list[dict[str, Any]], str]:
    """Apply the Routed LoRA card to ``prompt`` and filter duplicate runs out of ``lora_entries``.

    Returns ``(updated_prompt, filtered_lora_entries, infotext_summary)``.
    When the card is off or the active model/workspace is not Anima, returns inputs untouched.
    """
    entries_list = [dict(e) for e in (lora_entries or []) if isinstance(e, Mapping)]
    if not is_anima or not isinstance(routed_state, Mapping):
        return str(prompt or ""), entries_list, ""
    card = normalize_routed(routed_state)
    if not card["on"]:
        return str(prompt or ""), entries_list, ""

    plans = routed_plan(card, _SYNTHETIC_ANIMA_UNET)
    runs = card_runs_for(card, _SYNTHETIC_ANIMA_UNET)
    filtered = [
        entry for entry in entries_list
        if run_key(str(entry.get("name") or "")) not in runs
    ]
    base = _strip_card_run_tags(str(prompt or ""), runs)
    if not plans:
        return base, filtered, ""

    keep_triggers = packed_triggers(plans)
    keep_lower = {t.casefold() for t in keep_triggers}

    # Prepend packed triggers (strip_trigger == False) not already written in the prompt
    existing_clean = strip_prompt_comments(base).casefold()
    missing_triggers = [t for t in keep_triggers if t.casefold() not in existing_clean]
    if missing_triggers:
        prefix = ", ".join(missing_triggers)
        base = f"{prefix}, {base}" if base.strip() else prefix

    # Strip triggers belonging to strip_trigger == True routed files (unless kept by another file)
    for plan in plans:
        if plan.strip_trigger:
            to_strip = [t for t in plan.triggers if t.casefold() not in keep_lower]
            if to_strip:
                base = strip_triggers(base, to_strip, ", ")

    tags = ", ".join(routed_lora_tag(plan) for plan in plans)
    updated = append_prompt_text(base, tags) if tags else base
    return updated, filtered, routed_infotext(plans)
