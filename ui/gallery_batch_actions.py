# ui/gallery_batch_actions.py
"""갤러리·즐겨찾기 일괄 작업 액션 핸들러 (``generator_main.py`` 배선용 독립 헬퍼).

``@integrator`` 는 ``ui/generator_main.py`` 의 ``_handle_vue_action`` 상단에
``if handle_gallery_batch_action(self, action, payload): return`` 한 줄만 추가하고,
``ui/vue_bridge.py`` 에 ``galleryBatchResult = pyqtSignal(str)`` 시그널을 등록하면 된다.

액션 목록 (``tests/test_bridge_contract.py`` AST 가 리터럴 상수를 읽는다):
  - ``gallery_batch_move``     : ``{paths: str[], dest_dir?: str, request_id?: str}``
  - ``gallery_batch_favorite`` : ``{paths: str[], add: bool, request_id?: str}``
  - ``gallery_batch_trash``    : ``{paths: str[], undoable?: bool, request_id?: str}``
  - ``gallery_batch_restore``  : ``{undo_tokens: str[], request_id: str}``

시그널 (``galleryBatchResult``):
  JSON ``{action, request_id, ok, ...}`` — 프론트가 목록·선택·즐겨찾기 상태를 동기화한다.
"""
from __future__ import annotations

import json
import os
from collections.abc import Callable
from typing import Any

from core.gallery_batch import (
    GALLERY_MEDIA_EXTS,
    batch_favorite_images,
    batch_move_images,
    batch_trash_images,
    clean_local_path,
    remap_moved_favorites,
)
from core.web_action_policy import HOST_DIALOG_MESSAGE, host_dialogs_blocked

GALLERY_BATCH_ACTIONS = (
    "gallery_batch_move",
    "gallery_batch_favorite",
    "gallery_batch_trash",
    "gallery_batch_restore",
)


def _emit_batch_result(owner: Any, data: dict) -> None:
    bridge = getattr(owner, "vue_bridge", None)
    signal = getattr(bridge, "galleryBatchResult", None)
    if signal is not None:
        try:
            signal.emit(json.dumps(data, ensure_ascii=False))
        except RuntimeError:
            pass


def _emit_delete_item(owner: Any, result: dict) -> None:
    bridge = getattr(owner, "vue_bridge", None)
    signal = getattr(bridge, "imageDeleteResult", None)
    if signal is not None:
        try:
            signal.emit(json.dumps(result, ensure_ascii=False))
        except RuntimeError:
            pass


def _notify(owner: Any, level: str, message: str) -> None:
    bridge = getattr(owner, "vue_bridge", None)
    signal = getattr(bridge, "showNotification", None)
    if signal is not None:
        try:
            signal.emit(level, message)
        except RuntimeError:
            pass


def _show_status(owner: Any, message: str) -> None:
    fn = getattr(owner, "show_status", None)
    if callable(fn):
        try:
            fn(message)
        except Exception:
            pass


def _is_host_dialog_blocked(owner: Any) -> bool:
    web_mode = bool(getattr(owner, "web_mode", False))
    remote = bool(getattr(owner, "web_remote", True))
    return host_dialogs_blocked(web_mode=web_mode, remote=remote)


def _initial_move_dir(owner: Any, paths: list[str]) -> str:
    for raw in paths:
        local = clean_local_path(raw)
        if local:
            parent = os.path.dirname(local)
            if parent and os.path.isdir(parent):
                return parent
    bridge = getattr(owner, "vue_bridge", None)
    getter = getattr(bridge, "getLastGalleryFolder", None)
    if callable(getter):
        try:
            last = getter()
            if isinstance(last, str) and last and os.path.isdir(last):
                return last
        except Exception:
            pass
    try:
        from config import OUTPUT_DIR
        return str(OUTPUT_DIR)
    except Exception:
        return ""


def _pick_dest_folder(owner: Any, initial_dir: str) -> str:
    from PyQt6.QtWidgets import QFileDialog, QWidget

    parent = owner if isinstance(owner, QWidget) else None
    return QFileDialog.getExistingDirectory(parent, "이동할 폴더 선택", initial_dir) or ""


def _extract_paths(payload: dict) -> list[str]:
    raw = payload.get("paths")
    if not isinstance(raw, list):
        return []
    return [str(p) for p in raw if isinstance(p, str) and p.strip()]


def run_gallery_batch_move(
    owner: Any,
    payload: dict,
    *,
    ask_dir: Callable[[str], str] | None = None,
    favorites_file: str | None = None,
    sync_favorites: bool = True,
) -> dict:
    """선택한 이미지들을 다른 폴더로 안전하게 일괄 이동한다."""
    request_id = payload.get("request_id") if isinstance(payload.get("request_id"), str) else ""
    paths = _extract_paths(payload)
    if not paths:
        out = {
            "action": "gallery_batch_move",
            "request_id": request_id,
            "ok": False,
            "canceled": False,
            "dest_dir": "",
            "moved": [],
            "failed": [],
            "error": "이동할 이미지가 선택되지 않았습니다",
        }
        _notify(owner, "warning", out["error"])
        _emit_batch_result(owner, out)
        return out

    dest_dir = str(payload.get("dest_dir") or "").strip()
    if not dest_dir:
        if ask_dir is None and _is_host_dialog_blocked(owner):
            out = {
                "action": "gallery_batch_move",
                "request_id": request_id,
                "ok": False,
                "canceled": True,
                "dest_dir": "",
                "moved": [],
                "failed": [],
                "error": HOST_DIALOG_MESSAGE,
            }
            _notify(owner, "warning", HOST_DIALOG_MESSAGE)
            _emit_batch_result(owner, out)
            return out
        picker = ask_dir if ask_dir is not None else (lambda start: _pick_dest_folder(owner, start))
        dest_dir = str(picker(_initial_move_dir(owner, paths)) or "").strip()
        if not dest_dir:
            out = {
                "action": "gallery_batch_move",
                "request_id": request_id,
                "ok": False,
                "canceled": True,
                "dest_dir": "",
                "moved": [],
                "failed": [],
            }
            _emit_batch_result(owner, out)
            return out

    result = batch_move_images(paths, dest_dir, allowed_exts=GALLERY_MEDIA_EXTS)
    if sync_favorites and result["moved"]:
        remap_moved_favorites(result["moved"], favorites_file=favorites_file)

    moved_count = len(result["moved"])
    failed_count = len(result["failed"])
    if moved_count > 0 and failed_count == 0:
        _notify(owner, "success", f"{moved_count}개 파일을 이동했습니다")
        _show_status(owner, f"Moved {moved_count} file(s).")
    elif moved_count > 0 and failed_count > 0:
        _notify(owner, "warning", f"{moved_count}개 이동 완료, {failed_count}개 실패")
        _show_status(owner, f"Moved {moved_count}, failed {failed_count}.")
    else:
        first_err = result.get("error") or (result["failed"][0]["error"] if result["failed"] else "이동 실패")
        _notify(owner, "error", f"파일을 이동하지 못했습니다: {first_err}")

    out = {
        "action": "gallery_batch_move",
        "request_id": request_id,
        "canceled": False,
        **result,
    }
    _emit_batch_result(owner, out)
    return out


def run_gallery_batch_favorite(
    owner: Any,
    payload: dict,
    *,
    favorites_file: str | None = None,
) -> dict:
    """선택한 이미지들을 즐겨찾기에 일괄 추가하거나 해제한다."""
    request_id = payload.get("request_id") if isinstance(payload.get("request_id"), str) else ""
    paths = _extract_paths(payload)
    add = bool(payload.get("add", True))
    if not paths:
        out = {
            "action": "gallery_batch_favorite",
            "request_id": request_id,
            "ok": False,
            "add": add,
            "changed": [],
            "unchanged": [],
            "failed": [],
            "favorites": [],
            "error": "선택된 이미지가 없습니다",
        }
        _notify(owner, "warning", out["error"])
        _emit_batch_result(owner, out)
        return out

    result = batch_favorite_images(paths, add=add, favorites_file=favorites_file)
    changed_count = len(result["changed"])
    if not result["ok"]:
        err = result.get("error") or "즐겨찾기 저장 실패"
        verb = "추가" if add else "해제"
        _notify(owner, "error", f"즐겨찾기 일괄 {verb} 실패: {err}")
    elif changed_count == 0:
        _notify(owner, "info", "이미 즐겨찾기에 포함되어 있습니다" if add else "해제할 즐겨찾기 항목이 없습니다")
    elif add:
        _notify(owner, "success", f"{changed_count}개 항목을 즐겨찾기에 추가했습니다")
        _show_status(owner, f"Added {changed_count} favorite(s).")
    else:
        _notify(owner, "success", f"{changed_count}개 항목을 즐겨찾기에서 해제했습니다")
        _show_status(owner, f"Removed {changed_count} favorite(s).")

    out = {
        "action": "gallery_batch_favorite",
        "request_id": request_id,
        **result,
    }
    _emit_batch_result(owner, out)
    return out


def run_gallery_batch_trash(owner: Any, payload: dict) -> dict:
    """선택한 이미지들을 기존 휴지통 경계(되돌리기 사본 포함)로 일괄 삭제한다."""
    request_id = payload.get("request_id") if isinstance(payload.get("request_id"), str) else ""
    paths = _extract_paths(payload)
    if not paths:
        out = {
            "action": "gallery_batch_trash",
            "request_id": request_id,
            "ok": False,
            "removed": [],
            "trashed": [],
            "failed": [],
            "results": [],
            "undo_tokens": [],
            "error": "삭제할 이미지가 선택되지 않았습니다",
        }
        _notify(owner, "warning", out["error"])
        _emit_batch_result(owner, out)
        return out

    undo_manager = None
    if payload.get("undoable", True) is True:
        from core.image_trash_undo import ImageTrashUndoManager

        undo_manager = getattr(owner, "_history_trash_undo", None)
        if undo_manager is None:
            undo_manager = ImageTrashUndoManager(max_entries=30)
            try:
                setattr(owner, "_history_trash_undo", undo_manager)
            except Exception:
                pass

    result = batch_trash_images(
        paths,
        allowed_exts=GALLERY_MEDIA_EXTS,
        undo_manager=undo_manager,
    )

    # 히스토리 등 다른 뷰가 이미 구독 중인 imageDeleteResult 도 제거된 항목별로 동기화한다
    # (알림 토스트는 아래 일괄 요약 한 건만 띄워 도배를 막는다).
    for item_res in result["results"]:
        if item_res.get("removed") or item_res.get("expired_undo_tokens"):
            _emit_delete_item(owner, item_res)

    trashed_count = len(result["trashed"])
    removed_count = len(result["removed"])
    failed_count = len(result["failed"])
    undo_count = len(result["undo_tokens"])
    undo_hint = f" · Ctrl+Z 복구 {undo_count}개" if undo_count else ""
    if undo_count < trashed_count:
        undo_hint += f" · 나머지 {trashed_count - undo_count}개는 시스템 휴지통에서 복원하세요"
    if trashed_count > 0 and failed_count == 0:
        _notify(owner, "success", f"{trashed_count}개 파일을 휴지통으로 이동했습니다" + undo_hint)
        _show_status(owner, f"Moved {trashed_count} file(s) to trash.")
    elif removed_count > 0 and failed_count == 0:
        _notify(owner, "warning", f"{removed_count}개 파일이 이미 없어 목록에서 정리했습니다")
    elif removed_count > 0 and failed_count > 0:
        _notify(owner, "warning", f"{trashed_count}개 휴지통 이동, {failed_count}개 실패" + undo_hint)
        _show_status(owner, f"Trashed {trashed_count}, failed {failed_count}.")
    else:
        first_err = result["failed"][0]["error"] if result["failed"] else "휴지통으로 옮기지 못했습니다"
        _notify(owner, "error", first_err)

    out = {
        "action": "gallery_batch_trash",
        "request_id": request_id,
        **result,
    }
    _emit_batch_result(owner, out)
    return out


def run_gallery_batch_restore(owner: Any, payload: dict) -> dict:
    """Restore one group from this session. Only opaque tokens select destinations."""
    raw = payload.get("undo_tokens")
    request_id = payload.get("request_id") if isinstance(payload.get("request_id"), str) else ""
    manager = getattr(owner, "_history_trash_undo", None)
    signal = getattr(getattr(owner, "vue_bridge", None), "imageRestoreResult", None)
    restored, retry = [], []
    tokens = list(dict.fromkeys(k for k in raw if isinstance(k, str) and k)) if isinstance(raw, list) else []
    if not 1 <= len(tokens) <= 30:
        tokens = []
    for token in reversed(tokens):
        try:
            result = manager.restore(token) if manager is not None else {}
        except OSError:
            retry.append(token)
            continue
        if result.get("ok") and result.get("restored"):
            restored.append(result["path"])
            if signal is not None:
                try:
                    signal.emit(json.dumps({**result, "request_id": request_id}, ensure_ascii=False))
                except RuntimeError:
                    pass
        elif result.get("retryable"):
            retry.append(token)
    expired = len(tokens) - len(restored) - len(retry)
    ok = bool(tokens) and len(restored) == len(tokens)
    message = f"{len(restored)}개 파일 복원" if tokens else "복구할 항목을 확인할 수 없습니다"
    if retry:
        message += f" · {len(retry)}개는 원래 폴더와 같은 이름의 파일을 확인한 뒤 다시 시도하세요"
    if expired:
        message += f" · 보관이 끝난 {expired}개는 시스템 휴지통에서 복원하세요"
    out = {"action": "gallery_batch_restore", "request_id": request_id, "ok": ok,
           "restored": restored, "retry_tokens": retry[::-1], "expired": expired}
    _notify(owner, "success" if ok else "warning", message)
    _emit_batch_result(owner, out)
    return out


def handle_gallery_batch_action(owner: Any, action: str, payload: dict) -> bool:
    """``GeneratorMainUI._handle_vue_action`` 에서 부르는 일괄 액션 진입점."""
    if action not in GALLERY_BATCH_ACTIONS:
        return False
    data = payload if isinstance(payload, dict) else {}
    if action == "gallery_batch_move":
        run_gallery_batch_move(owner, data)
    elif action == "gallery_batch_favorite":
        run_gallery_batch_favorite(owner, data)
    elif action == "gallery_batch_trash":
        run_gallery_batch_trash(owner, data)
    elif action == "gallery_batch_restore":
        run_gallery_batch_restore(owner, data)
    return True
