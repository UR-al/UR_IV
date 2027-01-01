# -*- coding: utf-8 -*-
"""갤러리·즐겨찾기 일괄 작업(이동 · 즐겨찾기 · 휴지통) 단위 테스트.

모든 테스트는 임시 폴더(``tempfile.TemporaryDirectory``)와 모킹된 휴지통 경계만 사용해
실제 사용자 폴더·휴지통·``user_data/favorites.json`` 에 어떤 영향도 주지 않는다.
"""
from __future__ import annotations

import errno
import json
import os
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

from core.favorites import FavoritesUnavailableError, load_favorites, save_favorites
from core.gallery_batch import (
    batch_favorite_images,
    batch_move_images,
    batch_trash_images,
    remap_moved_favorites,
)
from core.image_trash_undo import ImageTrashUndoManager
from core.web_action_policy import HOST_DIALOG_MESSAGE
from ui.gallery_batch_actions import (
    handle_gallery_batch_action,
    run_gallery_batch_favorite,
    run_gallery_batch_move,
    run_gallery_batch_trash,
)


def _write_png(path: Path, payload: bytes = b"\x89PNG\r\n\x1a\nTEST") -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(payload)
    return path


class BatchMoveImagesTests(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory(prefix="uriv-batch-move-")
        self.root = Path(self._tmp.name)
        self.src_dir = self.root / "src"
        self.dst_dir = self.root / "dst"
        self.src_dir.mkdir()

    def tearDown(self):
        self._tmp.cleanup()

    def test_moves_multiple_files_and_creates_dest_dir(self):
        a = _write_png(self.src_dir / "a.png", b"img-A")
        b = _write_png(self.src_dir / "b.webp", b"img-B")

        res = batch_move_images([str(a), str(b)], str(self.dst_dir))

        self.assertTrue(res["ok"])
        self.assertEqual(res["failed"], [])
        self.assertEqual(len(res["moved"]), 2)
        self.assertFalse(a.exists())
        self.assertFalse(b.exists())
        self.assertEqual((self.dst_dir / "a.png").read_bytes(), b"img-A")
        self.assertEqual((self.dst_dir / "b.webp").read_bytes(), b"img-B")
        self.assertEqual(res["moved"][0]["old"], str(a))
        self.assertTrue(res["moved"][0]["new"].endswith("/dst/a.png"))

    def test_collision_renames_incrementally_and_never_overwrites(self):
        existing_0 = _write_png(self.dst_dir / "hero.png", b"KEEP-ORIG")
        existing_1 = _write_png(self.dst_dir / "hero_1.png", b"KEEP-1")
        incoming = _write_png(self.src_dir / "hero.png", b"NEW-CONTENT")

        res = batch_move_images([str(incoming)], str(self.dst_dir))

        self.assertTrue(res["ok"])
        self.assertEqual(len(res["moved"]), 1)
        self.assertEqual(existing_0.read_bytes(), b"KEEP-ORIG")
        self.assertEqual(existing_1.read_bytes(), b"KEEP-1")
        new_path = Path(res["moved"][0]["new"])
        self.assertEqual(new_path.name, "hero_2.png")
        self.assertEqual(new_path.read_bytes(), b"NEW-CONTENT")
        self.assertFalse(incoming.exists())

    def test_cross_device_exdev_fallback_copies_without_overwrite(self):
        existing = _write_png(self.dst_dir / "pic.png", b"EXISTING")
        incoming = _write_png(self.src_dir / "pic.png", b"MOVED-EXDEV")

        with mock.patch("core.gallery_batch.os.link", side_effect=OSError(errno.EXDEV, "cross-device")):
            res = batch_move_images([str(incoming)], str(self.dst_dir))

        self.assertTrue(res["ok"])
        self.assertEqual(existing.read_bytes(), b"EXISTING")
        moved_file = Path(res["moved"][0]["new"])
        self.assertEqual(moved_file.name, "pic_1.png")
        self.assertEqual(moved_file.read_bytes(), b"MOVED-EXDEV")
        self.assertFalse(incoming.exists())

    def test_preserves_literal_percent_in_raw_path_and_decodes_file_url(self):
        literal_pct = _write_png(self.src_dir / "img%20(1).png", b"LITERAL")
        spaced = _write_png(self.src_dir / "img (1).png", b"SPACED")
        spaced_url = spaced.as_uri()

        res = batch_move_images([str(literal_pct), spaced_url], str(self.dst_dir))

        self.assertTrue(res["ok"])
        self.assertEqual(len(res["moved"]), 2)
        self.assertEqual((self.dst_dir / "img%20(1).png").read_bytes(), b"LITERAL")
        self.assertEqual((self.dst_dir / "img (1).png").read_bytes(), b"SPACED")

    def test_refuses_forbidden_destination_and_root_dir(self):
        a = _write_png(self.src_dir / "a.png", b"SAFE")
        forbidden_dest = "C:\\Windows\\System32" if os.name == "nt" else "/etc/uriv_test"

        res = batch_move_images([str(a)], forbidden_dest)

        self.assertFalse(res["ok"])
        self.assertEqual(res["moved"], [])
        self.assertEqual(len(res["failed"]), 1)
        self.assertTrue(a.exists())

    def test_partial_failure_blocks_disallowed_ext_same_dir_and_missing(self):
        good = _write_png(self.src_dir / "ok.png", b"OK")
        bad_ext = self.src_dir / "script.py"
        bad_ext.write_text("print(1)", encoding="utf-8")
        missing = self.src_dir / "gone.png"
        already_in_dst = _write_png(self.dst_dir / "stay.png", b"STAY")

        res = batch_move_images(
            [str(good), str(bad_ext), str(missing), str(already_in_dst)],
            str(self.dst_dir),
        )

        self.assertFalse(res["ok"])
        self.assertEqual(len(res["moved"]), 1)
        self.assertEqual(res["moved"][0]["old"], str(good))
        self.assertEqual(len(res["failed"]), 3)
        self.assertTrue(bad_ext.exists())
        self.assertTrue(already_in_dst.exists())
        self.assertFalse((self.dst_dir / "stay_1.png").exists())

    def test_deduplicates_identical_input_paths(self):
        a = _write_png(self.src_dir / "dup.png", b"DUP")
        res = batch_move_images([str(a), str(a).replace("\\", "/")], str(self.dst_dir))
        self.assertTrue(res["ok"])
        self.assertEqual(len(res["moved"]), 1)
        self.assertEqual(res["failed"], [])


class BatchFavoriteImagesTests(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory(prefix="uriv-batch-fav-")
        self.root = Path(self._tmp.name)
        self.fav_file = str(self.root / "favorites.json")

    def tearDown(self):
        self._tmp.cleanup()

    def test_bulk_add_and_remove_preserves_unrelated_and_offline_entries(self):
        offline = str(self.root / "offline_drive" / "keep.png")
        save_favorites([offline], self.fav_file)

        p1 = str(self.root / "one.png")
        p2 = str(self.root / "two.png")
        add_res = batch_favorite_images([p1, p2, offline.replace("\\", "/")], add=True, favorites_file=self.fav_file)

        self.assertTrue(add_res["ok"])
        self.assertTrue(add_res["add"])
        self.assertEqual(add_res["changed"], [p1, p2])
        self.assertEqual(len(add_res["unchanged"]), 1)
        self.assertEqual(len(load_favorites(self.fav_file)), 3)

        rem_res = batch_favorite_images(
            [p1.replace("\\", "/"), str(self.root / "not_in_fav.png")],
            add=False,
            favorites_file=self.fav_file,
        )
        self.assertTrue(rem_res["ok"])
        self.assertFalse(rem_res["add"])
        self.assertEqual(len(rem_res["changed"]), 1)
        self.assertEqual(len(rem_res["unchanged"]), 1)
        remaining = load_favorites(self.fav_file)
        self.assertEqual(len(remaining), 2)
        self.assertIn(offline, remaining)

    def test_handles_unavailable_favorites_file_safely(self):
        with mock.patch("core.gallery_batch.load_favorites", side_effect=FavoritesUnavailableError("locked")):
            res = batch_favorite_images([str(self.root / "a.png")], add=True, favorites_file=self.fav_file)
        self.assertFalse(res["ok"])
        self.assertIn("locked", res["error"])
        self.assertEqual(res["changed"], [])

    def test_remap_moved_favorites_updates_only_moved_entries(self):
        old_a = str(self.root / "src" / "a.png")
        new_a = str(self.root / "dst" / "a.png")
        untouched = str(self.root / "other" / "keep.png")
        save_favorites([old_a, untouched], self.fav_file)

        updated = remap_moved_favorites([{"old": old_a, "new": new_a}], favorites_file=self.fav_file)
        self.assertTrue(updated)
        loaded = load_favorites(self.fav_file)
        self.assertEqual(len(loaded), 2)
        self.assertIn(untouched, loaded)
        self.assertTrue(any(Path(x).name == "a.png" and "dst" in x for x in loaded))


class BatchTrashImagesTests(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory(prefix="uriv-batch-trash-")
        self.root = Path(self._tmp.name)

    def tearDown(self):
        self._tmp.cleanup()

    def test_delegates_to_trash_and_preserves_undo_manager_restore(self):
        a = _write_png(self.root / "a.png", b"PNG-DATA-A")
        b = _write_png(self.root / "b.png", b"PNG-DATA-B")
        trashed_calls: list[str] = []

        def fake_trash(path: str) -> dict:
            trashed_calls.append(path)
            Path(path).unlink()
            return {"ok": True, "removed": True, "level": "info", "message": "휴지통으로 이동됨"}

        undo = ImageTrashUndoManager(max_entries=10)
        try:
            with mock.patch("core.image_delete.move_to_trash_result", side_effect=fake_trash):
                res = batch_trash_images([str(a), str(b)], undo_manager=undo)

            self.assertTrue(res["ok"])
            self.assertEqual(len(res["trashed"]), 2)
            self.assertEqual(len(res["removed"]), 2)
            self.assertEqual(len(res["undo_tokens"]), 2)
            self.assertEqual(len(trashed_calls), 2)
            self.assertFalse(a.exists())
            self.assertFalse(b.exists())

            # 세션 되돌리기로 두 파일 모두 원위치 복원 확인
            for token in res["undo_tokens"]:
                restored = undo.restore(token)
                self.assertTrue(restored["ok"], restored)
                self.assertTrue(restored["restored"])
            self.assertEqual(a.read_bytes(), b"PNG-DATA-A")
            self.assertEqual(b.read_bytes(), b"PNG-DATA-B")
        finally:
            undo.close()

    def test_trash_failure_keeps_files_and_does_not_mark_removed(self):
        a = _write_png(self.root / "stay.png", b"KEEP")

        def fail_trash(_path: str) -> dict:
            return {"ok": False, "removed": False, "level": "error", "message": "send2trash unavailable"}

        with mock.patch("core.image_delete.move_to_trash_result", side_effect=fail_trash):
            res = batch_trash_images([str(a)])

        self.assertFalse(res["ok"])
        self.assertEqual(res["removed"], [])
        self.assertEqual(res["trashed"], [])
        self.assertEqual(len(res["failed"]), 1)
        self.assertTrue(a.exists())

    def test_missing_file_marks_removed_but_blocked_ext_is_refused(self):
        missing = self.root / "already_gone.png"
        blocked = self.root / "bad.exe"
        blocked.write_bytes(b"MZ")

        res = batch_trash_images([str(missing), str(blocked)])

        self.assertFalse(res["ok"])
        self.assertEqual(res["removed"], [str(missing)])
        self.assertEqual(res["trashed"], [])
        self.assertEqual(len(res["failed"]), 1)
        self.assertEqual(res["failed"][0]["path"], str(blocked))
        self.assertTrue(blocked.exists())


class GalleryBatchActionsUiHelperTests(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory(prefix="uriv-batch-ui-")
        self.root = Path(self._tmp.name)

    def tearDown(self):
        self._tmp.cleanup()

    def _make_owner(self, *, web_mode: bool = False, web_remote: bool = False):
        events: list[dict] = []
        deletes: list[dict] = []
        notes: list[tuple[str, str]] = []
        statuses: list[str] = []
        bridge = SimpleNamespace(
            galleryBatchResult=SimpleNamespace(emit=lambda raw: events.append(json.loads(raw))),
            imageDeleteResult=SimpleNamespace(emit=lambda raw: deletes.append(json.loads(raw))),
            showNotification=SimpleNamespace(emit=lambda level, msg: notes.append((level, msg))),
            getLastGalleryFolder=lambda: str(self.root),
        )
        owner = SimpleNamespace(
            web_mode=web_mode,
            web_remote=web_remote,
            vue_bridge=bridge,
            show_status=lambda msg: statuses.append(msg),
        )
        return owner, events, deletes, notes, statuses

    def test_dispatcher_ignores_unrelated_action(self):
        owner, events, _deletes, notes, _statuses = self._make_owner()
        self.assertFalse(handle_gallery_batch_action(owner, "generate", {}))
        self.assertEqual(events, [])
        self.assertEqual(notes, [])

    def test_move_canceled_dialog_emits_canceled_without_error_toast(self):
        src = _write_png(self.root / "a.png")
        owner, events, _deletes, notes, _statuses = self._make_owner()

        out = run_gallery_batch_move(
            owner,
            {"paths": [str(src)], "request_id": "req-1"},
            ask_dir=lambda _start: "",
            sync_favorites=False,
        )

        self.assertTrue(out["canceled"])
        self.assertFalse(out["ok"])
        self.assertEqual(notes, [])
        self.assertEqual(len(events), 1)
        self.assertEqual(events[0]["request_id"], "req-1")
        self.assertTrue(src.exists())

    def test_move_blocks_host_dialog_in_remote_web_mode(self):
        src = _write_png(self.root / "a.png")
        owner, events, _deletes, notes, _statuses = self._make_owner(web_mode=True, web_remote=True)

        out = run_gallery_batch_move(owner, {"paths": [str(src)]}, sync_favorites=False)

        self.assertTrue(out["canceled"])
        self.assertEqual(notes, [("warning", HOST_DIALOG_MESSAGE)])
        self.assertEqual(len(events), 1)
        self.assertTrue(src.exists())

    def test_favorite_action_emits_result_and_toast(self):
        fav_file = str(self.root / "favorites.json")
        owner, events, _deletes, notes, _statuses = self._make_owner()
        p1 = str(self.root / "fav1.png")

        out = run_gallery_batch_favorite(
            owner,
            {"paths": [p1], "add": True, "request_id": "fav-1"},
            favorites_file=fav_file,
        )

        self.assertTrue(out["ok"])
        self.assertEqual(len(events), 1)
        self.assertEqual(events[0]["action"], "gallery_batch_favorite")
        self.assertEqual(events[0]["request_id"], "fav-1")
        self.assertEqual(notes[0][0], "success")

    def test_restore_group_uses_live_tokens_only_and_never_overwrites(self):
        paths = [_write_png(self.root / f"test-{i}.png", bytes([i]) * 4) for i in range(3)]
        owner, events, deletes, notes, _statuses = self._make_owner()
        restores = []
        owner.vue_bridge.imageRestoreResult = SimpleNamespace(emit=lambda raw: restores.append(json.loads(raw)))
        undo = owner._history_trash_undo = ImageTrashUndoManager(max_entries=30, max_bytes=8)
        self.addCleanup(undo.close)

        def fake_trash(path):
            target = Path(path)
            self.assertEqual(target.parent, self.root)
            target.unlink()
            return {"ok": True, "removed": True, "message": "test"}

        with mock.patch("core.image_delete.move_to_trash_result", side_effect=fake_trash):
            result = run_gallery_batch_trash(owner, {"paths": list(map(str, paths)), "request_id": "del"})
        self.assertEqual(len(result["undo_tokens"]), 2)
        self.assertEqual(len(deletes), 3)
        paths[2].write_bytes(b"new")
        self.assertTrue(handle_gallery_batch_action(owner, "gallery_batch_restore", {
            "undo_tokens": result["undo_tokens"], "request_id": "restore", "paths": [str(paths[0])],
        }))
        self.assertFalse(paths[0].exists())
        self.assertEqual(paths[1].read_bytes(), bytes([1]) * 4)
        self.assertEqual(paths[2].read_bytes(), b"new")
        self.assertEqual(len(restores), 1)
        self.assertEqual(restores[0]["path"], str(paths[1]))
        self.assertEqual(events[-1]["request_id"], "restore")
        self.assertEqual(events[-1]["retry_tokens"], [result["undo_tokens"][-1]])
        paths[2].unlink()
        handle_gallery_batch_action(owner, "gallery_batch_restore", {
            "undo_tokens": events[-1]["retry_tokens"], "request_id": "retry",
        })
        self.assertEqual(paths[2].read_bytes(), bytes([2]) * 4)
        self.assertTrue(events[-1]["ok"])
        self.assertEqual(len(notes), 3)

    def test_trash_action_emits_batch_and_per_item_delete_events(self):
        p1 = _write_png(self.root / "t1.png", b"T1")
        p2 = _write_png(self.root / "t2.png", b"T2")
        owner, events, deletes, notes, _statuses = self._make_owner()

        def fake_trash(path: str) -> dict:
            Path(path).unlink()
            return {"ok": True, "removed": True, "level": "info", "message": "휴지통으로 이동됨"}

        try:
            with mock.patch("core.image_delete.move_to_trash_result", side_effect=fake_trash):
                out = run_gallery_batch_trash(owner, {"paths": [str(p1), str(p2)], "request_id": "tr-1"})

            self.assertTrue(out["ok"])
            self.assertEqual(len(events), 1)
            self.assertEqual(events[0]["action"], "gallery_batch_trash")
            self.assertEqual(len(events[0]["undo_tokens"]), 2)
            self.assertEqual(len(deletes), 2)
            self.assertEqual(len(notes), 1)
            self.assertEqual(notes[0][0], "success")
        finally:
            undo = getattr(owner, "_history_trash_undo", None)
            if undo is not None:
                undo.close()


if __name__ == "__main__":
    unittest.main()
