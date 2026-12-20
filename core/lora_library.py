"""User-owned LoRA combinations. Stored weights are always integer percent.

Only explicit saves change this file. A cover references an existing picture, never
image data. Mutations target one revision so an older web tab cannot overwrite an edit.
"""
from __future__ import annotations

import json
import math
from pathlib import Path
import re
import secrets
import threading

from core.lora_mix import normalize_lora_mix, sanitize_mix_block, sanitize_mix_group, sanitize_mix_share
from core.path_safety import safe_input_path
from core.storage_paths import config_file
from utils.atomic_json import atomic_write_json

_lock = threading.RLock()
_ID = re.compile(r"[a-f0-9]{24}")
_IMAGE = re.compile(r"\.(?:png|jpe?g|webp|bmp|gif|tiff)$", re.I)
_MAX_ITEM = 512 * 1024
_MAX_FILE = 16 * 1024 * 1024


def _text(value, limit, *, required=False):
    if not isinstance(value, str) or len(value) > limit or "\x00" in value:
        raise ValueError("조합의 텍스트 형식이나 길이를 확인하세요.")
    if required and not value.strip():
        raise ValueError("조합과 LoRA의 이름을 입력하세요.")
    return value


def _number(value, low, high):
    if type(value) not in (int, float) or not low <= value <= high or not math.isfinite(value):
        raise ValueError("LoRA 강도와 비중을 확인하세요.")
    return value


def stack_snapshot(value):
    """Validate the same Stack/Mix data for a library card and a detached XYZ run."""
    if not isinstance(value, dict) or not isinstance(value.get("mix"), dict):
        raise ValueError("LoRA Mix 설정을 확인하세요.")
    raw = value.get("stack")
    if not isinstance(raw, list) or not raw or len(raw) > 1024:
        raise ValueError("조합에 저장할 LoRA 목록을 확인하세요.")
    stack = []
    for entry in raw:
        if not isinstance(entry, dict):
            raise ValueError("LoRA 항목이 올바르지 않습니다.")
        name = _text(entry.get("name"), 2048, required=True).strip()
        if any(c in name for c in "<>:\r\n"):
            raise ValueError("LoRA 파일 이름을 확인하세요.")
        if not isinstance(entry.get("enabled", True), bool):
            raise ValueError("LoRA 활성 상태를 확인하세요.")
        words = entry.get("triggerWords", [])
        if not isinstance(words, list):
            raise ValueError("트리거 단어 목록이 올바르지 않습니다.")
        weight = _number(entry.get("weight"), -100000, 100000)
        if weight != int(weight):
            raise ValueError("LoRA 강도는 정수 퍼센트로 저장해야 합니다.")
        item = {"name": name, "weight": int(weight), "enabled": entry.get("enabled") is not False,
                "triggerWords": [_text(word, 8192) for word in words]}
        if entry.get("mixGroup"):
            item["mixGroup"] = sanitize_mix_group(_text(entry["mixGroup"], 128))
        if "mixShare" in entry:
            item["mixShare"] = sanitize_mix_share(_number(entry["mixShare"], 0, 5))
        if entry.get("mixBlock"):
            block = sanitize_mix_block(_text(entry["mixBlock"], 128))
            if block:
                item["mixBlock"] = block
        stack.append(item)
    return stack, normalize_lora_mix(value["mix"])


def _combination(data):
    stack, mix = stack_snapshot(data)
    cover = _text(data.get("cover", ""), 8192)
    if cover and (not Path(cover).is_absolute() or cover.replace("\\", "/").startswith("//")
                  or not _IMAGE.search(cover)):
        raise ValueError("로컬 이미지 파일을 대표 이미지로 선택하세요.")
    return {"name": _text(data.get("name"), 80, required=True).strip(),
            "model": _text(data.get("model", ""), 2048).strip(),
            "family": _text(data.get("family", ""), 64).strip(),
            "favorite": data.get("favorite") is True, "cover": cover,
            "stack": stack, "mix": mix}


def _load(path):
    if not path.exists():
        return []
    if path.stat().st_size > _MAX_FILE:
        raise ValueError("조합 파일이 너무 큽니다. 파일을 확인하세요.")
    try:
        doc = json.loads(path.read_text(encoding="utf-8"))
        if type(doc["version"]) is not int or doc["version"] != 1 or not isinstance(doc["items"], list):
            raise ValueError
        seen = set()
        items = []
        for item in doc["items"]:
            if (not _ID.fullmatch(item["id"]) or not _ID.fullmatch(item["revision"])
                    or item["id"] in seen):
                raise ValueError
            seen.add(item["id"])
            items.append({**_combination(item), "id": item["id"], "revision": item["revision"]})
        return items
    except (KeyError, TypeError, ValueError, RecursionError) as exc:
        raise ValueError("조합 파일을 읽을 수 없어 원본을 유지했습니다. config/lora_library.json을 확인하세요.") from exc


def library_request(payload: str, *, path: Path | None = None) -> dict:
    if not isinstance(payload, str) or len(payload) > _MAX_ITEM:
        raise ValueError("조합 데이터가 너무 큽니다.")
    request = json.loads(payload)
    if not isinstance(request, dict):
        raise ValueError("조합 요청을 확인하세요.")
    op = request.get("op")
    with _lock:
        target = path if path is not None else config_file("lora_library.json")
        items = _load(target)
        if op == "list":
            return {"ok": True, "items": items}
        if op not in ("save", "favorite", "delete"):
            raise ValueError("지원하지 않는 조합 작업입니다.")
        key = request.get("id")
        old = next((item for item in items if item["id"] == key), None)
        if key is not None or op != "save":
            if old is None or request.get("revision") != old["revision"]:
                return {"ok": False, "conflict": True, "items": items,
                        "error": "다른 화면에서 조합이 변경됐습니다. 편집본은 새 조합으로 저장할 수 있습니다."}
        if op == "delete":
            items.remove(old)
        else:
            if op == "favorite":
                item = {**old, "favorite": request.get("favorite") is True}
            else:
                item = _combination(request.get("item"))
                if any(p["id"] != key and p["name"].casefold() == item["name"].casefold()
                       and p["model"].casefold() == item["model"].casefold()
                       and p["family"] == item["family"] for p in items):
                    raise ValueError("이 모델에 같은 이름의 조합이 있습니다.")
                if item["cover"] and item["cover"] != (old or {}).get("cover"):
                    path_checked = safe_input_path(item["cover"])
                    if not path_checked:
                        raise ValueError("대표 이미지를 찾을 수 없습니다. 다른 이미지를 선택하세요.")
                    item["cover"] = path_checked
            key = key or secrets.token_hex(12)
            item.update(id=key, revision=secrets.token_hex(12))
            if old is None:
                items.insert(0, item)
            else:
                items[items.index(old)] = item
        doc = {"version": 1, "items": items}
        if len(json.dumps(doc, ensure_ascii=False).encode("utf-8")) > _MAX_FILE:
            raise ValueError("조합 저장 용량을 초과했습니다.")
        atomic_write_json(target, doc, indent=None)
        return {"ok": True, "id": key, "items": items}
