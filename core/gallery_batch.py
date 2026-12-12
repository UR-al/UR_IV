# core/gallery_batch.py
"""갤러리·즐겨찾기 일괄 작업의 순수 백엔드 경계 (Qt 비의존).

기존 안전 계약을 그대로 재사용한다:
  - 경로 검증: ``core.path_safety`` (``safe_input_path``, ``safe_output_dir``, ``strip_file_url``)
  - 즐겨찾기: ``core.favorites`` (락 + 원자적 JSON 쓰기 + 분리된 드라이브 항목 보존)
  - 휴지통 삭제: ``core.image_delete.image_delete_result`` (+ 선택적 ``ImageTrashUndoManager``)
    — send2trash 전용이며 os.remove 영구 삭제 폴백은 절대 두지 않는다.
  - 이동: 덮어쓰기 절대 금지(``name_1.png`` 자동 충돌 회피 + 원자적 링크/배타적 생성 ``xb``).
"""
from __future__ import annotations

import logging
import os
import shutil
from collections.abc import Iterable, Sequence
from pathlib import Path
from typing import TYPE_CHECKING

from core.error_handler import sanitize_for_ui
from core.favorites import (
    FavoritesUnavailableError,
    _LOCK as _FAVORITES_LOCK,
    favorite_key,
    load_favorites,
    save_favorites,
)
from core.image_delete import REFUSED_PATH_MESSAGE, image_delete_result
from core.image_utils import TRASH_ALREADY_GONE_MESSAGE
from core.path_safety import (
    INPUT_BLOCKED_EXT,
    INPUT_EMPTY,
    INPUT_FORBIDDEN,
    INPUT_MISSING,
    INPUT_NOT_FILE,
    INPUT_OK,
    UnsafePathError,
    check_input_path,
    safe_output_dir,
    strip_file_url,
)

if TYPE_CHECKING:
    from core.image_trash_undo import ImageTrashUndoManager

logger = logging.getLogger(__name__)

# ui/vue_bridge.py _GALLERY_MEDIA_EXTS 와 동일한 허용 미디어 확장자 집합.
GALLERY_MEDIA_EXTS: frozenset[str] = frozenset({
    # still / animated image
    ".png", ".jpg", ".jpeg", ".webp", ".gif", ".apng", ".bmp", ".tif", ".tiff", ".avif",
    # video
    ".mp4", ".webm", ".mov", ".mkv", ".m4v", ".avi", ".ogv",
    # audio
    ".wav", ".mp3", ".ogg", ".flac", ".m4a", ".aac", ".opus",
})

_COPY_CHUNK_BYTES = 1024 * 1024
_MAX_COLLISION_ATTEMPTS = 10_000


def clean_local_path(raw: object) -> str:
    """``file://`` URL 은 스킴·퍼센트 인코딩 해제, 원시 경로는 구분자만 OS 규칙으로 정리."""
    if not isinstance(raw, str) or not raw.strip():
        return ""
    return strip_file_url(raw.strip()).replace("/", os.sep)


def _display_slash(path: str | Path) -> str:
    return str(path).replace("\\", "/")


def _dedupe_paths(paths: Iterable[object]) -> list[tuple[str, str]]:
    """입력 경로를 (원문, 로컬 경로) 쌍으로 정리하며 정규화 키 기준 중복을 제거한다."""
    out: list[tuple[str, str]] = []
    seen: set[str] = set()
    for raw in paths:
        if not isinstance(raw, str) or not raw.strip():
            continue
        raw_text = raw
        local = clean_local_path(raw_text)
        key = favorite_key(local) if local else raw_text.strip()
        if key in seen:
            continue
        seen.add(key)
        out.append((raw_text, local))
    return out


def _input_error_message(reason: str) -> str:
    if reason == INPUT_MISSING:
        return TRASH_ALREADY_GONE_MESSAGE
    if reason == INPUT_NOT_FILE:
        return "일반 파일이 아닌 경로는 처리할 수 없습니다"
    if reason == INPUT_BLOCKED_EXT:
        return "지원하지 않는 파일 형식입니다"
    if reason in (INPUT_EMPTY, INPUT_FORBIDDEN):
        return REFUSED_PATH_MESSAGE
    return REFUSED_PATH_MESSAGE


def _is_same_dir(dir_a: Path, dir_b: Path) -> bool:
    try:
        return os.path.samefile(dir_a, dir_b)
    except OSError:
        return os.path.normcase(os.path.normpath(str(dir_a))) == os.path.normcase(
            os.path.normpath(str(dir_b))
        )


def _candidate_dest_path(dest_dir: Path, filename: str, index: int) -> Path:
    if index == 0:
        return dest_dir / filename
    stem = Path(filename).stem
    suffix = Path(filename).suffix
    return dest_dir / f"{stem}_{index}{suffix}"


def _move_file_no_overwrite(src: Path, dest_dir: Path) -> Path:
    """``src`` 를 ``dest_dir`` 로 덮어쓰기 없이 안전하게 이동한다.

    같은 이름의 파일(또는 심볼릭 링크)이 있으면 ``name_1.png``, ``name_2.png`` … 로 비껴 간다.
    1차로 ``os.link`` + ``os.unlink`` (동일 파일시스템: 원자적 비덮어쓰기·복사 비용 0) 를 시도하고,
    다른 드라이브/FS 이거나 하드링크가 지원되지 않으면 ``open(..., 'xb')`` 배타적 생성으로
    복사·fsync·타임스탬프 보존 후 원본을 제거한다. 복사 중 오류가 나면 부분 출력본을 지워 원본을 지킨다.
    """
    filename = src.name
    for index in range(_MAX_COLLISION_ATTEMPTS):
        candidate = _candidate_dest_path(dest_dir, filename, index)
        if candidate.exists() or candidate.is_symlink():
            continue

        # 1) 동일 파일시스템: os.link 는 대상이 이미 있으면 원자적으로 FileExistsError 를 낸다.
        try:
            os.link(src, candidate)
        except FileExistsError:
            continue
        except OSError:
            # EXDEV(다른 드라이브) · FAT/SMB 등 하드링크 미지원 — 배타적 복사 경로로 진행.
            pass
        else:
            try:
                src.unlink()
            except OSError:
                # 원본이 잠겼거나 읽기 전용이라 제거할 수 없으면 사본을 되돌려 중복을 남기지 않는다.
                try:
                    candidate.unlink(missing_ok=True)
                except OSError:
                    logger.warning("rollback unlink failed after link move: %s", candidate)
                raise
            return candidate

        # 2) 교차 드라이브 / 하드링크 불가: 'xb'(O_CREAT | O_EXCL)로 절대 덮어쓰지 않고 복사.
        created = False
        try:
            src_stat = src.stat()
            with src.open("rb") as reader, candidate.open("xb") as writer:
                created = True
                while chunk := reader.read(_COPY_CHUNK_BYTES):
                    writer.write(chunk)
                writer.flush()
                os.fsync(writer.fileno())
            try:
                os.utime(candidate, ns=(src_stat.st_atime_ns, src_stat.st_mtime_ns))
            except OSError:
                pass
            src.unlink()
            return candidate
        except FileExistsError:
            continue
        except OSError:
            if created:
                try:
                    candidate.unlink(missing_ok=True)
                except OSError:
                    logger.warning("cleanup failed for partial move output: %s", candidate)
            raise

    raise FileExistsError(f"사용 가능한 파일 이름을 찾지 못했습니다: {filename}")


def batch_move_images(
    paths: Sequence[str] | Iterable[str],
    dest_dir: str,
    *,
    allowed_exts: frozenset[str] | None = GALLERY_MEDIA_EXTS,
) -> dict:
    """여러 미디어 파일을 지정 폴더로 안전하게 이동한다.

    반환: ``{ok, dest_dir, moved: [{old, new}], failed: [{path, error}], error?}``
    """
    deduped = _dedupe_paths(paths)
    if not deduped:
        return {
            "ok": False,
            "dest_dir": _display_slash(dest_dir) if dest_dir else "",
            "moved": [],
            "failed": [],
            "error": "이동할 파일이 없습니다",
        }

    try:
        clean_dest = safe_output_dir(dest_dir, create=True)
    except UnsafePathError as exc:
        err = f"대상 폴더가 허용되지 않았습니다: {sanitize_for_ui(str(exc))}"
        return {
            "ok": False,
            "dest_dir": _display_slash(dest_dir) if dest_dir else "",
            "moved": [],
            "failed": [{"path": raw, "error": err} for raw, _local in deduped],
            "error": err,
        }

    dest_path = Path(clean_dest)
    moved: list[dict[str, str]] = []
    failed: list[dict[str, str]] = []

    for raw_path, local_path in deduped:
        clean_src, reason = check_input_path(local_path, allowed_exts=allowed_exts)
        if reason != INPUT_OK or not clean_src:
            failed.append({"path": raw_path, "error": _input_error_message(reason)})
            continue

        src_path = Path(clean_src)
        if _is_same_dir(src_path.parent, dest_path):
            failed.append({"path": raw_path, "error": "이미 대상 폴더에 있는 파일입니다"})
            continue

        try:
            final_dest = _move_file_no_overwrite(src_path, dest_path)
        except Exception as exc:
            logger.warning("batch_move_images failed for %s: %s", src_path, exc)
            failed.append({
                "path": raw_path,
                "error": f"이동 실패: {sanitize_for_ui(str(exc))}",
            })
            continue

        moved.append({
            "old": raw_path,
            "new": _display_slash(final_dest),
        })

    return {
        "ok": len(failed) == 0 and len(moved) > 0,
        "dest_dir": _display_slash(dest_path),
        "moved": moved,
        "failed": failed,
    }


def remap_moved_favorites(
    moved: Sequence[dict[str, str]],
    *,
    favorites_file: str | None = None,
) -> bool:
    """이동된 파일 중 즐겨찾기에 있던 항목의 경로를 새 위치로 갱신한다(없으면 파일 미수정)."""
    if not moved:
        return False
    mapping: dict[str, str] = {}
    for item in moved:
        old_local = clean_local_path(item.get("old", ""))
        new_local = clean_local_path(item.get("new", ""))
        if old_local and new_local:
            mapping[favorite_key(old_local)] = new_local
    if not mapping:
        return False
    try:
        with _FAVORITES_LOCK:
            entries = load_favorites(favorites_file)
            changed = False
            updated: list[str] = []
            for entry in entries:
                key = favorite_key(entry)
                if key in mapping:
                    updated.append(mapping[key])
                    changed = True
                else:
                    updated.append(entry)
            if changed:
                save_favorites(updated, favorites_file)
            return changed
    except (FavoritesUnavailableError, OSError) as exc:
        logger.warning("remap_moved_favorites skipped: %s", exc)
        return False


def batch_favorite_images(
    paths: Sequence[str] | Iterable[str],
    *,
    add: bool,
    favorites_file: str | None = None,
) -> dict:
    """여러 경로를 ``core/favorites.py`` 에 일괄 추가하거나 제거한다.

    단일 락·단일 atomic_write_json 으로 처리하며, 파일이 잠겼거나 격리할 수 없으면
    ``FavoritesUnavailableError`` 를 잡아 안전하게 실패 응답을 돌려준다(목록 덮어쓰기 금지).
    """
    deduped = _dedupe_paths(paths)
    if not deduped:
        return {
            "ok": False,
            "add": bool(add),
            "changed": [],
            "unchanged": [],
            "failed": [],
            "favorites": [],
            "error": "선택된 항목이 없습니다",
        }

    try:
        with _FAVORITES_LOCK:
            entries = load_favorites(favorites_file)
            existing_keys = {favorite_key(item) for item in entries}
            changed: list[str] = []
            unchanged: list[str] = []

            if add:
                for raw_path, local_path in deduped:
                    key = favorite_key(local_path)
                    if key in existing_keys:
                        unchanged.append(raw_path)
                    else:
                        entries.append(local_path)
                        existing_keys.add(key)
                        changed.append(raw_path)
                saved = save_favorites(entries, favorites_file) if changed else entries
            else:
                target_keys: dict[str, str] = {}
                for raw_path, local_path in deduped:
                    key = favorite_key(local_path)
                    target_keys[key] = raw_path
                    if key in existing_keys:
                        changed.append(raw_path)
                    else:
                        unchanged.append(raw_path)
                if changed:
                    kept = [item for item in entries if favorite_key(item) not in target_keys]
                    saved = save_favorites(kept, favorites_file)
                else:
                    saved = entries
    except (FavoritesUnavailableError, OSError) as exc:
        err = sanitize_for_ui(str(exc))
        return {
            "ok": False,
            "add": bool(add),
            "changed": [],
            "unchanged": [],
            "failed": [{"path": raw, "error": err} for raw, _local in deduped],
            "favorites": [],
            "error": err,
        }

    return {
        "ok": True,
        "add": bool(add),
        "changed": changed,
        "unchanged": unchanged,
        "failed": [],
        "favorites": [_display_slash(item) for item in saved],
    }


def batch_trash_images(
    paths: Sequence[str] | Iterable[str],
    *,
    allowed_exts: frozenset[str] | None = GALLERY_MEDIA_EXTS,
    undo_manager: ImageTrashUndoManager | None = None,
) -> dict:
    """여러 미디어 파일을 기존 안전한 휴지통 경계(``core.image_delete``)로 일괄 이동한다.

    ``undo_manager`` 를 넘기면 세션 내 복원 사본과 ``undo_token`` 도 그대로 유지된다.
    """
    deduped = _dedupe_paths(paths)
    if not deduped:
        return {
            "ok": False,
            "removed": [],
            "trashed": [],
            "failed": [],
            "results": [],
            "undo_tokens": [],
            "error": "삭제할 파일이 없습니다",
        }

    results: list[dict] = []
    removed: list[str] = []
    trashed: list[str] = []
    failed: list[dict[str, str]] = []
    undo_tokens: list[str] = []

    for raw_path, local_path in deduped:
        try:
            res = image_delete_result(
                raw_path,
                local_path,
                allowed_exts=allowed_exts,
                undo_manager=undo_manager,
            )
        except Exception as exc:
            logger.exception("batch_trash_images unexpected error for %s", raw_path)
            res = {
                "path": raw_path,
                "ok": False,
                "removed": False,
                "level": "error",
                "message": f"휴지통으로 옮기지 못했습니다: {sanitize_for_ui(str(exc))}",
            }
        results.append(res)
        if res.get("removed"):
            removed.append(res["path"])
        else:
            failed.append({"path": res["path"], "error": str(res.get("message") or "")})
        if res.get("ok"):
            trashed.append(res["path"])
        token = res.get("undo_token")
        if isinstance(token, str) and token:
            undo_tokens.append(token)

    if undo_tokens and undo_manager is not None:
        undo_tokens = undo_manager.retained_tokens(undo_tokens)
        retained = set(undo_tokens)
        for item in results:
            if item.get("undo_token") not in retained:
                item.pop("undo_token", None)

    return {
        "ok": len(failed) == 0 and len(results) > 0,
        "removed": removed,
        "trashed": trashed,
        "failed": failed,
        "results": results,
        "undo_tokens": undo_tokens,
    }
