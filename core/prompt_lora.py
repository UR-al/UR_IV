"""Small, local-only LoRA details for the final prompt inspector."""

from __future__ import annotations

import base64
from io import BytesIO
import json
from pathlib import Path
import re

_SUFFIX = re.compile(r"\.(safetensors|sft|pt|pth|ckpt)$", re.I)
_DISK_ID = re.compile(r"(?:forge|comfyui):loras:[a-f0-9]{20}")


def _key(value):
    return _SUFFIX.sub("", str(value or "").strip().replace("\\", "/")).casefold()


def _match(name, catalog):
    target = _key(name)
    if not target or len(target) > 512:
        return None, "missing"
    exact, by_file = [], []
    for item in catalog:
        names = {_key(item.get(k)) for k in ("runtimeName", "name", "label")}
        if target in names:
            exact.append(item)
        elif any(s.rsplit("/", 1)[-1] == target for s in names):
            by_file.append(item)
    candidates = exact or by_file
    if not candidates:
        return None, "missing"
    if len(candidates) > 1 or (candidates[0].get("nameConflict") and "/" not in target):
        return None, "ambiguous"
    return candidates[0], "found"


def _sibling(model: Path, suffix: str, max_bytes: int):
    """The browser provides a name only. Never open an API path, URL or sidecar link."""
    path = model.with_name(model.stem + suffix)
    if path.is_symlink() or not path.is_file() or path.resolve().parent != model.parent:
        return None
    if path.stat().st_size > max_bytes:
        return None
    return path


def _thumbnail(path: Path):
    from PIL import Image, ImageOps

    with Image.open(path, formats=("JPEG", "PNG", "WEBP")) as im:
        if im.width * im.height > 16_000_000:
            return None
        im.thumbnail((320, 320), Image.Resampling.LANCZOS)
        with BytesIO() as buf:
            ImageOps.exif_transpose(im).convert("RGB").save(buf, format="JPEG", quality=85)
            return "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode("ascii")


def _words(words):
    if isinstance(words, str):
        words = words.split(",")
    if not isinstance(words, list):
        return []
    return [w.strip()[:100] for w in words if isinstance(w, str) and w.strip()][:8]


def prompt_lora_details(name: str, catalog) -> dict:
    item, status = _match(name, catalog)
    if item is None:
        return {"status": status}
    info = {
        "status": status,
        "title": str(item.get("label") or item.get("name") or name)[:256],
        "source": str(item.get("sourceName") or "")[:80],
        "triggers": _words(item.get("triggerWords")),
        "images": [],
    }
    # Only disk entries of the inventory have a path we may use. Backend-only items
    # (api:...) can carry arbitrary path strings, even when the backend is remote.
    if not _DISK_ID.fullmatch(str(item.get("id"))) or not item.get("path"):
        return info
    model = Path(item["path"])
    if not model.is_absolute() or not _SUFFIX.search(model.name) or not model.is_file():
        return info
    if model.resolve() != model:
        return info
    info.update(size=model.stat().st_size, filename=model.name)
    for suffix in (".json", ".civitai.info"):
        try:
            path = _sibling(model, suffix, 1_048_576)
            if not path:
                continue
            meta = json.loads(path.read_text(encoding="utf-8-sig"))
            if not isinstance(meta, dict):
                continue
            base = meta.get("baseModel") or meta.get("sd version") or meta.get("base_model")
            if isinstance(base, str) and base.strip():
                info["base"] = base.strip()[:90]
            if not info["triggers"]:
                info["triggers"] = _words(meta.get("activation text") or meta.get("trainedWords"))
        except (ValueError, OSError, RecursionError):
            continue
    for ending in (".preview", "", ".1", ".2", ".preview.1"):
        for ext in (".png", ".jpg", ".jpeg", ".webp"):
            try:
                path = _sibling(model, ending + ext, 12_582_912)
                if path:
                    thumbnail = _thumbnail(path)
                    if thumbnail:
                        info["images"].append(thumbnail)
            except (OSError, ValueError, SyntaxError, RuntimeError):
                continue
            if len(info["images"]) == 2:
                return info
    return info
