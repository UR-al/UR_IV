"""Saved cards, detached XYZ jobs and persistence. No backend, inference or user config."""
import copy
import json
import threading
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest import mock

from core.lora_library import library_request
from core.settings_backup import CONFIG_EXPORT_FILES, CONFIG_IMPORT_FILES


def example():
    return {"name": "잔광", "family": "anima", "model": "Anima 3.8B", "cover": "", "favorite": False,
            "stack": [{"name": "A", "weight": -45, "enabled": True, "triggerWords": ["파란 별", "moon"],
                       "mixGroup": "style", "mixBlock": "face", "mixShare": 0},
                      {"name": "B", "weight": 75, "enabled": True, "triggerWords": [], "mixBlock": "b2"},
                      {"name": "C", "weight": 80, "enabled": True, "triggerWords": [], "mixGroup": "off"},
                      {"name": "D", "weight": 0, "enabled": False, "triggerWords": ["off"]}],
            "mix": {"on": True, "norm": "l1", "limit": 1.2, "fit": True, "equalize": True, "emphasis": True,
                    "order_free_dora": False, "apply_all": True}}


class LibraryTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name, "lora_library.json")

    def request(self, op, **kwargs):
        return library_request(json.dumps({"op": op, **kwargs}, ensure_ascii=False), path=self.path)

    def test_roundtrip_preserves_stack_order_percent_trigger_words_zero_and_mix(self):
        self.assertEqual(self.request("list")["items"], [])
        self.assertFalse(self.path.exists())
        value = example()
        created = self.request("save", item=value)
        reloaded = self.request("list")["items"][0]
        self.assertEqual(reloaded["id"], created["id"])
        self.assertEqual({k: reloaded[k] for k in value}, value)
        self.assertIn(self.path.name, CONFIG_EXPORT_FILES)
        self.assertIn(self.path.name, CONFIG_IMPORT_FILES)

    def test_star_overwrite_and_delete_are_revision_checked_and_do_not_touch_cover(self):
        cover = self.path.parent / "달 100% #1.png"
        cover.write_bytes(b"external file")
        first = self.request("save", item={**example(), "cover": str(cover)})["items"][0]
        key = first["id"]
        current = self.request("favorite", id=key, revision=first["revision"], favorite=True)["items"][0]
        self.assertTrue(current["favorite"])
        self.assertNotEqual(first["revision"], current["revision"])
        for op in ("save", "delete", "favorite"):
            reply = self.request(op, id=key, revision=first["revision"], item=first)
            self.assertFalse(reply["ok"])
            self.assertTrue(reply["conflict"])
            self.assertEqual(reply["items"], [current])
        changed = self.request("save", id=key, revision=current["revision"], item={**current, "name": "수정"})
        self.assertEqual([c["name"] for c in changed["items"]], ["수정"])
        self.assertEqual(self.request("delete", id=key, revision=changed["items"][0]["revision"])["items"], [])
        self.assertEqual(cover.read_bytes(), b"external file")

    def test_a_missing_cover_does_not_prevent_loading_or_repair(self):
        p = self.path.parent / "moved.jpg"
        p.touch()
        self.request("save", item={**example(), "cover": str(p)})
        p.unlink()
        old = self.request("list")["items"][0]
        self.assertEqual(old["cover"], str(p))
        fixed = self.request("save", id=old["id"], revision=old["revision"], item=example())
        self.assertEqual(fixed["items"][0]["cover"], "")

    def test_duplicate_name_within_one_model_only(self):
        self.request("save", item=example())
        with self.assertRaises(ValueError):
            self.request("save", item={**example(), "name": " 잔광 "})
        self.request("save", item={**example(), "model": "Anima 2.9B"})
        self.assertEqual(len(self.request("list")["items"]), 2)

    def test_corrupt_and_future_files_never_get_replaced(self):
        for data in (b"{", b"null", b'{"version":2,"items":[]}', b'{"version":1,"items":[null]}'):
            self.path.write_bytes(data)
            with self.assertRaises(ValueError):
                self.request("save", item=example())
            self.assertEqual(self.path.read_bytes(), data)

    def test_invalid_request_and_failed_write_keep_previous_file(self):
        self.request("save", item=example())
        original = self.path.read_bytes()
        for change in ({"stack": []}, {"stack": [{"name": "a", "weight": 0.2}]},
                       {"cover": "https://example.invalid/x.png"}, {"cover": "file:///x.png"},
                       {"cover": "data:image/png;base64,a"}, {"name": ""}, {"mix": "incorrect"},
                       {"cover": str(self.path)}, {"cover": str(self.path.parent / "missing.png")},
                       {"stack": [{"name": "x", "weight": float("nan")}]},
                       {"stack": [{"name": "x", "weight": 10, "enabled": "false"}]},
                       {"stack": [{"name": "x", "weight": 10, "mixShare": -1}]},
                       {"stack": [{"name": "x:1:mix=y", "weight": 10}]},
                       {"stack": [{"name": "x><lora:b", "weight": 80}]}):
            with self.subTest(change=change), self.assertRaises(ValueError):
                self.request("save", item={**example(), "name": "잘못된 조합", **change})
        with mock.patch("utils.atomic_json.os.replace", side_effect=PermissionError), self.assertRaises(PermissionError):
            self.request("save", item={**example(), "name": "쓰지 못함"})
        self.assertEqual(self.path.read_bytes(), original)
        self.assertFalse(self.path.with_suffix(".json.tmp").exists())

    def test_loading_validates_and_supplies_optional_fields_before_returning_to_views(self):
        created = self.request("save", item=example())["items"][0]
        copy_on_disk = {"id": created["id"], "revision": created["revision"], "name": "다시 열기",
                        "mix": {}, "stack": [{"name": "example", "weight": 0}]}
        self.path.write_text(json.dumps({"version": 1, "items": [copy_on_disk]}), encoding="utf-8")
        card = self.request("list")["items"][0]
        self.assertEqual(card["stack"], [{"name": "example", "weight": 0, "enabled": True, "triggerWords": []}])
        self.assertEqual(card["model"], "")
        self.assertFalse(card["mix"]["on"])

    def test_qt_slot_uses_config_path_and_reports_failure(self):
        from ui.vue_bridge import VueBridge
        with mock.patch("core.lora_library.config_file", return_value=self.path) as path:
            reply = json.loads(VueBridge.loraLibrary(None, json.dumps({"op": "save", "item": example()})))
            self.assertTrue(reply["ok"], reply)
            path.assert_called_with("lora_library.json")
            self.assertFalse(json.loads(VueBridge.loraLibrary(None, "{"))["ok"])
            with mock.patch("core.lora_library.atomic_write_json", side_effect=PermissionError):
                failure = VueBridge.loraLibrary(None, json.dumps({"op": "save", "item": {**example(), "name": "B"}}))
                self.assertFalse(json.loads(failure)["ok"])
            self.assertEqual(self.request("list")["items"], reply["items"])


class TrialTests(unittest.TestCase):
    def setUp(self):
        from backends import BackendType
        from tests.test_chat_generation_snapshot import SnapshotHost
        from ui.xyz_actions import XYZActionsMixin

        class Host(SnapshotHost, XYZActionsMixin):
            pass

        self.host = h = Host()
        h._vue_lora_mix = {"on": False}
        self.old = copy.deepcopy(h._vue_lora_entries)
        self.queue = []
        backend = SimpleNamespace(api_url="offline")
        self.kind = mock.Mock(return_value=BackendType.COMFYUI)
        for p in (mock.patch("backends.get_backend", return_value=backend),
                  mock.patch("backends.get_backend_type", self.kind),
                  mock.patch("core.ui_prefs.read_ui_prefs", return_value={}),
                  mock.patch("ui.comfy_workflow_actions.quality_preset_payload", return_value={}),
                  mock.patch("core.comfy_workflow_controls.snapshot_comfy_payload", side_effect=lambda _b, p, _m: p)):
            p.start()
            self.addCleanup(p.stop)
        h._xyz_lock = threading.RLock()
        h._xyz_seen_requests = set()
        h._xyz_emit = mock.Mock()
        h._xyz_capabilities = {"backend": backend, "context": h._xyz_context(), "data": {"backend": "comfyui",
            "capabilityId": "library", "axes": [{"id": "lora_mix_shares", "label": "비중", "type": "text"}]}}
        h.queue_panel = SimpleNamespace(add_single_item=self.queue.append)
        h.queue_manager = SimpleNamespace(is_running=True, total_count=0)
        self.request = {"requestId": "experiment", "capabilityId": "library",
                        "loraCombination": example(), "axes": [{"id": "lora_mix_shares", "values": ["0:1", "1:1", "1:0"]}]}

    def run_trial(self):
        self.host._xyz_start_plot(self.request)
        self.assertEqual(self.host._vue_lora_entries, self.old)
        self.assertEqual(self.host._vue_lora_mix, {"on": False})
        return self.host._xyz_emit.call_args.args[1]

    def test_detached_experiment_keeps_live_state_and_freezes_exact_names(self):
        before = copy.deepcopy(self.request)
        result = self.run_trial()
        self.assertTrue(result["ok"], result)
        self.assertEqual(before, self.request)
        self.assertEqual(len(self.queue), 3)
        first, both, last = self.queue
        self.assertNotIn("<lora:A:", first["prompt"])
        self.assertIn("<lora:A:-0.45:mix=style:blk=face>", both["prompt"])
        self.assertIn("<lora:B:0.75:mix=style:blk=b2>", both["prompt"])
        self.assertIn("<lora:C:0.80>", both["prompt"])
        self.assertNotIn("<lora:B:", last["prompt"])
        for job in self.queue:
            self.assertIn("T2I remains unchanged", job["prompt"])
            self.assertNotIn("<lora:style:", job["prompt"])
            self.assertNotIn("<lora:D:", job["prompt"])
            self.assertEqual(job["_lora_mix"], example()["mix"])
        self.assertEqual(first["_xyz_info"]["shares"], {"A": 0, "B": 1})
        self.assertEqual(last["_xyz_info"]["shares"], {"A": 1, "B": 0})
        self.request["loraCombination"]["stack"][0]["weight"] = 500
        self.assertIn("-0.45", self.host._xyz_prepare_queue_generation(last)[0]["prompt"])
        plain, error = self.host._build_generation_payload(snapshot=True)
        self.assertIsNone(error)
        self.assertIn("<lora:style:0.70>", plain["prompt"])
        self.assertNotIn("_lora_mix", plain)

    def test_mismatched_order_or_extra_manual_member_never_queues_wrong_ratios(self):
        for prompt in ("<lora:other:0.4>", "<lora:B:1>"):
            self.host.total_prompt_display.value = prompt
            result = self.run_trial()
            self.assertFalse(result["ok"], result)
            self.assertIn("Mix 목록", result["error"])
            self.assertEqual(self.queue, [])

    def test_third_zero_share_is_not_reinserted_or_assigned_to_disabled_member(self):
        stack = self.request["loraCombination"]["stack"]
        stack[2].update({"mixGroup": "style", "mixShare": 0})
        self.request["axes"][0]["values"] = ["0:1:0", "1:0.5:0"]
        result = self.run_trial()
        self.assertTrue(result["ok"], result)
        self.assertEqual(len(self.queue), 2)
        for job in self.queue:
            self.assertNotIn("<lora:C:", job["prompt"])
            self.assertNotIn("<lora:D:", job["prompt"])
        self.assertEqual(self.queue[1]["_xyz_info"]["shares"], {"A": 1, "B": 0.5, "C": 0})

    def test_mix_disabling_and_prompt_replacement_cannot_break_a_trial(self):
        self.host._xyz_capabilities["data"]["axes"].extend([
            {"id": "lora_mix_on", "label": "Mix", "type": "choice", "choices": ["off", "on"]},
            {"id": "prompt_sr", "label": "Prompt S/R", "type": "replace"},
        ])
        self.request["axes"].append({"id": "lora_mix_on", "values": ["off"]})
        self.assertFalse(self.run_trial()["ok"])
        self.request["axes"][1] = {"id": "prompt_sr", "search": "<lora:B:", "values": ["<lora:other:"]}
        self.assertFalse(self.run_trial()["ok"])
        self.assertEqual(self.queue, [])
        self.request["axes"][1] = {"id": "prompt_sr", "search": "T2I", "values": ["sunrise"]}
        self.assertTrue(self.run_trial()["ok"])
        self.assertIn("sunrise", self.queue[0]["prompt"])

    def test_unsupported_backend_and_missing_axis_cannot_apply_trial(self):
        from backends import BackendType
        self.request["axes"] = []
        self.assertFalse(self.run_trial()["ok"])
        self.kind.return_value = BackendType.WEBUI
        self.assertFalse(self.run_trial()["ok"])
        self.assertEqual(self.queue, [])
