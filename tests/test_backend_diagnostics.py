"""Unit tests for backend diagnostics, runtime fixes, node-pack inspection, and UI actions.

100% CPU-only and mock-backed — never touches GPU/CUDA or real user backend installs.
"""
from __future__ import annotations

import json
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

from core.backend_diagnostics import (
    collect_backend_diagnostics,
    sync_comfy_node_packs_for_diagnostics,
)
from core.backend_probe import probe_health_detail
from core.backend_runtime import (
    COMFYUI_REPOSITORY,
    FORGE_REPOSITORY,
    BackendRuntimeError,
    BackendRuntimeManager,
    CommandResult,
    parse_comfy_extra_model_paths,
    read_log_file_tail,
)
from core.comfy_node_pack import (
    PACK_ID as PARITY_PACK_ID,
    inspect_bundled_node_pack_status,
    install_bundled_node_pack,
)
from core.creator_node_pack import (
    PACK_ID as CREATOR_PACK_ID,
    sync_creator_node_pack,
)
from tests.test_backend_runtime import (
    FakeRuntimeAdapter,
    write_local_git_repository,
    write_windows_venv_python,
)
from ui.backend_diagnostics_actions import BackendDiagnosticsActionsMixin


def _make_stub_pack(root: Path, name: str, version: str = "1.0.0", body: str = "X = 1\n") -> Path:
    src = root / f"src_{name}"
    src.mkdir(parents=True, exist_ok=True)
    (src / "__init__.py").write_text(f'__version__ = "{version}"\n{body}', encoding="utf-8")
    return src


def _make_linked_portable_comfy(root: Path) -> tuple[Path, Path]:
    portable = root / "ComfyUI_windows_portable"
    comfy = portable / "ComfyUI"
    (comfy / "custom_nodes").mkdir(parents=True, exist_ok=True)
    (comfy / "models" / "checkpoints").mkdir(parents=True, exist_ok=True)
    (comfy / "models" / "loras").mkdir(parents=True, exist_ok=True)
    (comfy / "main.py").write_text("# comfy", encoding="utf-8")
    py = portable / "python_embeded" / "python.exe"
    py.parent.mkdir(parents=True, exist_ok=True)
    py.write_bytes(b"py")
    write_local_git_repository(comfy, repository=COMFYUI_REPOSITORY, branch="master")
    return portable, comfy


def _make_linked_forge(root: Path) -> Path:
    forge = root / "sd-webui-forge-classic"
    (forge / "extensions").mkdir(parents=True, exist_ok=True)
    (forge / "models" / "Stable-diffusion").mkdir(parents=True, exist_ok=True)
    (forge / "models" / "Lora").mkdir(parents=True, exist_ok=True)
    (forge / "models" / "VAE").mkdir(parents=True, exist_ok=True)
    (forge / "models" / "text_encoder").mkdir(parents=True, exist_ok=True)
    (forge / "launch.py").write_text("# forge", encoding="utf-8")
    write_windows_venv_python(forge, "venv")
    write_local_git_repository(forge, repository=FORGE_REPOSITORY, branch="neo")
    return forge


class ExtraModelPathsAndLogTailTests(unittest.TestCase):
    def test_parse_comfy_extra_model_paths_reads_multiline_and_multiple_sections(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            d_models = root / "D_Models"
            (d_models / "Stable-diffusion").mkdir(parents=True)
            (d_models / "text_encoder").mkdir(parents=True)
            (d_models / "VAE").mkdir(parents=True)
            d_lora = root / "D_LoRA"
            d_lora.mkdir(parents=True)
            forge_lora = root / "forge" / "models" / "Lora"
            forge_lora.mkdir(parents=True)

            yaml_path = root / "extra_model_paths.yaml"
            yaml_path.write_text(
                f"forge_neo:\n"
                f"    base_path: {(root / 'forge').as_posix()}/\n"
                f"    loras: |\n"
                f"        models/Lora\n"
                f"        {d_lora.as_posix()}\n"
                f"d_models:\n"
                f"    base_path: {d_models.as_posix()}/\n"
                f"    checkpoints: Stable-diffusion\n"
                f"    diffusion_models: Stable-diffusion\n"
                f"    vae: VAE\n"
                f"    text_encoders: text_encoder\n"
                f"    missing_section: does_not_exist\n",
                encoding="utf-8",
            )
            parsed = parse_comfy_extra_model_paths(yaml_path)
            self.assertIn((d_models / "Stable-diffusion").resolve(), parsed["checkpoints"])
            self.assertIn((d_models / "Stable-diffusion").resolve(), parsed["diffusion_models"])
            self.assertIn((d_models / "VAE").resolve(), parsed["vae"])
            self.assertIn((d_models / "text_encoder").resolve(), parsed["text_encoders"])
            self.assertIn(forge_lora.resolve(), parsed["loras"])
            self.assertIn(d_lora.resolve(), parsed["loras"])

    def test_read_log_file_tail_cleans_ansi_cp949_and_carriage_returns(self):
        with tempfile.TemporaryDirectory() as tmp:
            log_file = Path(tmp) / "run.log"
            raw = (
                b"\x1b[32m[INFO]\x1b[0m Model ready\n"
                b"  0%|          | 0/2\r 50%|#####     | 1/2\r100%|##########| 2/2\n"
                + "한글 CP949 로그 줄\n".encode("cp949")
            )
            log_file.write_bytes(raw)
            lines = read_log_file_tail(log_file, limit=10)
            self.assertEqual(
                lines,
                [
                    "[INFO] Model ready",
                    "100%|##########| 2/2",
                    "한글 CP949 로그 줄",
                ],
            )


class BundledNodePackInspectionTests(unittest.TestCase):
    def test_inspect_bundled_node_pack_status_all_states(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            source = _make_stub_pack(root, "parity", version="1.27.0")
            portable = root / "ComfyUI_windows_portable"
            custom_nodes = portable / "ComfyUI" / "custom_nodes"
            custom_nodes.mkdir(parents=True)

            # 1. Missing root
            no_root = inspect_bundled_node_pack_status(root / "missing", source=source)
            self.assertEqual(no_root["status"], "no_comfy_root")
            self.assertFalse(no_root["syncNeeded"])

            # 2. Missing pack
            missing = inspect_bundled_node_pack_status(portable, source=source)
            self.assertEqual(missing["status"], "missing")
            self.assertFalse(missing["installed"])
            self.assertTrue(missing["syncNeeded"])

            # 3. Unowned collision
            unowned_dir = custom_nodes / PARITY_PACK_ID
            unowned_dir.mkdir()
            (unowned_dir / "custom.py").write_text("# user", encoding="utf-8")
            conflict = inspect_bundled_node_pack_status(portable, source=source)
            self.assertEqual(conflict["status"], "unowned_conflict")
            self.assertFalse(conflict["owned"])
            self.assertFalse(conflict["syncNeeded"])

            # Clean unowned dir and install cleanly
            (unowned_dir / "custom.py").unlink()
            unowned_dir.rmdir()
            install_bundled_node_pack(custom_nodes, source=source)
            synced = inspect_bundled_node_pack_status(portable, source=source)
            self.assertEqual(synced["status"], "up_to_date")
            self.assertTrue(synced["inSync"])
            self.assertFalse(synced["syncNeeded"])
            self.assertFalse(synced["restartRequired"])

            # 4. Tampered on disk
            (custom_nodes / PARITY_PACK_ID / "__init__.py").write_text("# modified\n", encoding="utf-8")
            tampered = inspect_bundled_node_pack_status(portable, source=source)
            self.assertEqual(tampered["status"], "tampered")
            self.assertTrue(tampered["syncNeeded"])
            self.assertTrue(tampered["restartRequired"])

            # 5. Outdated after source changes
            install_bundled_node_pack(custom_nodes, source=source)
            (source / "__init__.py").write_text('__version__ = "1.27.0"\nX = 2\n', encoding="utf-8")
            outdated = inspect_bundled_node_pack_status(portable, source=source)
            self.assertEqual(outdated["status"], "outdated")
            self.assertTrue(outdated["syncNeeded"])


class BackendRuntimeFixesTests(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.temp = Path(self._tmp.name)
        self.adapter = FakeRuntimeAdapter()
        self.config_path = self.temp / "backend_runtime.json"
        self.runtime_root = self.temp / "managed_backends"
        self.model_root = self.temp / "app_models"
        self.forge_paths = {
            "checkpoint_dir": self.model_root / "Stable-diffusion",
            "lora_dir": self.model_root / "Lora",
            "vae_dir": self.model_root / "VAE",
            "text_encoder_dir": self.model_root / "text_encoder",
        }
        for folder in self.forge_paths.values():
            folder.mkdir(parents=True, exist_ok=True)
        self._patch_paths = mock.patch("core.forge_modules.get_forge_paths", return_value=self.forge_paths)
        self._patch_root = mock.patch("core.forge_modules.get_forge_root", return_value=self.model_root)
        self._patch_paths.start()
        self._patch_root.start()
        self.manager = BackendRuntimeManager(
            config_path=self.config_path,
            runtime_root=self.runtime_root,
            adapter=self.adapter,
            health_timeout=2.0,
        )

    def tearDown(self):
        self.manager.stop_all_owned()
        self._patch_root.stop()
        self._patch_paths.stop()
        self._tmp.cleanup()

    def test_linked_comfy_extra_model_paths_yaml_shared_with_both_engines_and_preview_is_read_only(self):
        portable, comfy = _make_linked_portable_comfy(self.temp)
        forge = _make_linked_forge(self.temp)
        d_models = self.temp / "D_Models"
        (d_models / "Stable-diffusion").mkdir(parents=True)
        (d_models / "Stable-diffusion" / "anima.safetensors").write_bytes(b"ckpt")
        (d_models / "text_encoder").mkdir(parents=True)
        (d_models / "text_encoder" / "qwen.safetensors").write_bytes(b"te")
        (d_models / "VAE").mkdir(parents=True)
        (d_models / "VAE" / "wan.safetensors").write_bytes(b"vae")

        (comfy / "extra_model_paths.yaml").write_text(
            f"d_models:\n"
            f"    base_path: {d_models.as_posix()}/\n"
            f"    checkpoints: Stable-diffusion\n"
            f"    diffusion_models: Stable-diffusion\n"
            f"    text_encoders: text_encoder\n"
            f"    vae: VAE\n",
            encoding="utf-8",
        )
        self.manager.execute("forge", "set_install_root", {"existingRoot": str(forge)})
        self.manager.execute("comfyui", "set_install_root", {"existingRoot": str(portable)})

        # Preview must be 100% read-only (does not create aistudio_extra_model_paths.yaml or forge config.json)
        comfy_yaml = self.runtime_root / "comfyui" / "data" / "aistudio_extra_model_paths.yaml"
        forge_cfg = self.runtime_root / "forge" / "data" / "config.json"
        self.assertFalse(comfy_yaml.exists())
        self.assertFalse(forge_cfg.exists())

        forge_argv = self.manager.preview_launch_argv("forge")
        comfy_argv = self.manager.preview_launch_argv("comfyui")

        self.assertFalse(comfy_yaml.exists())
        self.assertFalse(forge_cfg.exists())
        self.assertIn(str((d_models / "Stable-diffusion").resolve()), forge_argv)
        self.assertIn(str((d_models / "text_encoder").resolve()), forge_argv)
        self.assertIn(str((d_models / "VAE").resolve()), forge_argv)
        self.assertIn("--windows-standalone-build", comfy_argv)
        self.assertIn("-s", comfy_argv)

        # Actual ComfyUI launch writes aistudio_extra_model_paths.yaml containing D_Models
        self.manager.execute("comfyui", "start")
        self.assertTrue(comfy_yaml.is_file())
        written = json.loads(comfy_yaml.read_text(encoding="utf-8"))
        self.assertIn(str((d_models / "Stable-diffusion").resolve()), written["aistudio_shared"]["checkpoints"])
        self.assertIn(str((d_models / "text_encoder").resolve()), written["aistudio_shared"]["text_encoders"])

    def test_uv_venv_failure_falls_back_to_host_python_in_managed_install(self):
        class _UvFailingAdapter(FakeRuntimeAdapter):
            def __init__(self):
                super().__init__()
                self.uv_path = "C:\\fake\\uv.exe"

            def run(self, argv, *, cwd=None, env=None, timeout=None, on_line=None):
                args = [str(item) for item in argv]
                if args[:2] == [self.uv_path, "venv"]:
                    self.calls.append({"argv": args, "cwd": cwd, "env": dict(env or {}), "timeout": timeout})
                    return CommandResult(1, "uv python 3.13 unavailable offline")
                return super().run(argv, cwd=cwd, env=env, timeout=timeout, on_line=on_line)

        adapter = _UvFailingAdapter()
        mgr = BackendRuntimeManager(
            config_path=self.temp / "uv_fallback.json",
            runtime_root=self.temp / "uv_fallback_root",
            adapter=adapter,
            health_timeout=2.0,
        )
        try:
            res = mgr.execute("comfyui", "install")
            self.assertTrue(res["ok"])
            self.assertTrue(mgr.snapshot()["engines"]["comfyui"]["installed"])
            self.assertTrue(
                any(call["argv"][1:3] == ["-m", "venv"] for call in adapter.calls),
                "uv venv failure should fall back to sys.executable -m venv",
            )
        finally:
            mgr.stop_all_owned()

    def test_managed_comfy_install_auto_syncs_bundled_packs_when_enabled_and_sync_action_enforces_approval(self):
        stub_parity = _make_stub_pack(self.temp, "parity_auto", version="1.27.0")
        stub_creator = _make_stub_pack(self.temp, "creator_auto", version="1.0.0")

        mgr = BackendRuntimeManager(
            config_path=self.temp / "managed_packs.json",
            runtime_root=self.temp / "managed_packs_root",
            adapter=FakeRuntimeAdapter(),
            health_timeout=2.0,
            sync_bundled_packs=True,
        )
        try:
            with mock.patch("core.comfy_node_pack.bundled_node_pack_path", return_value=stub_parity), \
                 mock.patch("core.creator_node_pack.bundled_creator_pack_path", return_value=stub_creator):
                mgr.execute("comfyui", "install")
                shared_cn = self.temp / "managed_packs_root" / "comfyui" / "shared" / "custom_nodes"
                self.assertTrue((shared_cn / PARITY_PACK_ID / "__init__.py").is_file())
                self.assertTrue((shared_cn / CREATOR_PACK_ID / "__init__.py").is_file())

                # Running sync_node_packs again should be idempotent (changed=False)
                again = mgr.execute("comfyui", "sync_node_packs")
                self.assertTrue(again["ok"])
                self.assertFalse(again["changed"])
        finally:
            mgr.stop_all_owned()

        # Unapproved external custom_nodes must be rejected by sync_node_packs
        portable, comfy = _make_linked_portable_comfy(self.temp)
        self.manager.execute("comfyui", "set_install_root", {"existingRoot": str(portable)})
        with self.assertRaises(BackendRuntimeError) as caught:
            self.manager.execute("comfyui", "sync_node_packs")
        self.assertEqual(caught.exception.code, "EXTENSION_WRITE_NOT_APPROVED")

        # Approving extensionDir allows sync_node_packs cleanly
        self.manager.execute("comfyui", "save_extension_dir", {"extensionDir": str(comfy / "custom_nodes")})
        with mock.patch("core.comfy_node_pack.bundled_node_pack_path", return_value=stub_parity), \
             mock.patch("core.creator_node_pack.bundled_creator_pack_path", return_value=stub_creator):
            synced = self.manager.execute("comfyui", "sync_node_packs")
        self.assertTrue(synced["ok"])
        self.assertTrue(synced["changed"])
        self.assertTrue(synced["restartRequired"])

    def test_log_buffer_records_operations_and_dead_process_clears_pid_file(self):
        self.manager.execute("forge", "install")
        self.manager.execute("forge", "start")
        pid_file = self.runtime_root / "forge" / "app_process.pid"
        self.assertTrue(pid_file.is_file())

        # Simulate process crashing externally
        proc = self.adapter.start_calls[-1]["process"]
        proc.running = False
        proc.returncode = 1
        stop_res = self.manager.execute("forge", "stop")
        self.assertTrue(stop_res["owned"])
        self.assertFalse(pid_file.exists(), "stale PID file must be cleared after dead child stop")

        logs = self.manager.recent_logs("forge", limit=50, include_file_tail=False)
        self.assertGreater(len(logs), 0)
        self.assertTrue(any("[start]" in item["text"] for item in logs))


class DiagnosticsCollectorAndActionsTests(unittest.TestCase):
    def test_probe_health_detail_mocked(self):
        ok_resp = SimpleNamespace(status_code=200)
        detail_ok = probe_health_detail("http://127.0.0.1:18188", "comfyui", get=lambda *_a, **_k: ok_resp)
        self.assertTrue(detail_ok["reachable"])
        self.assertEqual(detail_ok["path"], "/system_stats")
        self.assertGreaterEqual(detail_ok["latencyMs"], 0)

        def boom(*_a, **_k):
            raise ConnectionRefusedError("refused")

        detail_fail = probe_health_detail("http://127.0.0.1:18188", "comfyui", get=boom)
        self.assertFalse(detail_fail["reachable"])

    def test_collect_and_sync_diagnostics_and_mask_paths(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            portable, comfy = _make_linked_portable_comfy(root)
            forge = _make_linked_forge(root)
            (forge / "models" / "Stable-diffusion" / "test_model.safetensors").write_bytes(b"abc")
            stub_parity = _make_stub_pack(root, "parity_d", version="1.27.0")
            stub_creator = _make_stub_pack(root, "creator_d", version="1.0.0")

            adapter = FakeRuntimeAdapter()
            model_root = root / "app_models"
            forge_paths = {
                "checkpoint_dir": forge / "models" / "Stable-diffusion",
                "lora_dir": forge / "models" / "Lora",
                "vae_dir": forge / "models" / "VAE",
                "text_encoder_dir": forge / "models" / "text_encoder",
            }
            with mock.patch("core.forge_modules.get_forge_paths", return_value=forge_paths), \
                 mock.patch("core.forge_modules.get_forge_root", return_value=model_root), \
                 mock.patch("core.comfy_node_pack.bundled_node_pack_path", return_value=stub_parity), \
                 mock.patch("core.creator_node_pack.bundled_creator_pack_path", return_value=stub_creator):
                mgr = BackendRuntimeManager(
                    config_path=root / "runtime.json",
                    runtime_root=root / "managed",
                    adapter=adapter,
                    health_timeout=2.0,
                )
                self.addCleanup(mgr.stop_all_owned)
                mgr.execute("forge", "set_install_root", {"existingRoot": str(forge)})
                mgr.execute("comfyui", "set_install_root", {"existingRoot": str(portable)})
                mgr.execute("comfyui", "save_extension_dir", {"extensionDir": str(comfy / "custom_nodes")})

                # Write fallback log file
                log_dir = root / "managed" / "comfyui" / "logs"
                log_dir.mkdir(parents=True, exist_ok=True)
                (log_dir / "20261211-010101.log").write_text("[INFO] Prompt executed\n", encoding="utf-8")

                diag = collect_backend_diagnostics(
                    manager=mgr,
                    active_backend_kind="comfyui",
                    active_backend_url="http://127.0.0.1:18188",
                    active_backend_connected=True,
                    probe_live=True,
                    probe_fn=lambda url, eng: {"engine": eng, "url": url, "reachable": True, "latencyMs": 7},
                )
                self.assertTrue(diag["ok"])
                self.assertEqual(diag["engines"]["comfyui"]["liveProbe"]["latencyMs"], 7)
                self.assertTrue(diag["nodePacks"]["canSync"])
                self.assertTrue(diag["nodePacks"]["anySyncNeeded"])
                self.assertEqual(len(diag["nodePacks"]["packs"]), 2)
                self.assertTrue(any(cat["category"] == "checkpoints" and cat["totalFiles"] >= 1 for cat in diag["modelPaths"]["categories"]))
                self.assertTrue(any("Prompt executed" in item["text"] for item in diag["logs"]))
                self.assertTrue(any(issue["code"] == "NODE_PACK_SYNC_NEEDED" for issue in diag["issues"]))

                # Masked diagnostics for web mode
                masked = collect_backend_diagnostics(manager=mgr, mask_paths=True)
                self.assertFalse(masked["nodePacks"]["canSync"])
                self.assertNotIn(str(portable), masked["engines"]["comfyui"]["installRoot"])

                # Sync via diagnostics helper
                sync_res = sync_comfy_node_packs_for_diagnostics(manager=mgr)
                self.assertTrue(sync_res["ok"])
                self.assertTrue(sync_res["changed"])
                self.assertFalse(sync_res["diagnostics"]["nodePacks"]["anySyncNeeded"])

    def test_backend_diagnostics_actions_mixin_refresh_sync_and_web_mode(self):
        class _Host(BackendDiagnosticsActionsMixin):
            def __init__(self, *, web_mode: bool = False):
                self.web_mode = web_mode
                self._backend_connected = True
                self.events: list[dict] = []
                self.done = threading.Event()
                self.vue_bridge = SimpleNamespace(
                    backendDiagnosticsResult=SimpleNamespace(emit=self._capture)
                )
                self._backend_diagnostics_collector = lambda **_kw: {"ok": True, "masked": _kw.get("mask_paths")}
                self._backend_diagnostics_sync_fn = lambda **_kw: {
                    "ok": True,
                    "changed": True,
                    "restartRequired": True,
                    "message": "synced",
                    "packs": {},
                    "diagnostics": {"ok": True},
                }

            def _capture(self, raw: str):
                self.events.append(json.loads(raw))
                self.done.set()

        # Unknown action returns False
        host = _Host(web_mode=False)
        self.assertFalse(host._handle_backend_diagnostics_action("unrelated_action", {}))

        # Refresh emits payload
        self.assertTrue(host._handle_backend_diagnostics_action("backend_diagnostics_refresh", {"requestId": "r1"}))
        self.assertTrue(host.done.wait(2.0))
        self.assertEqual(host.events[-1]["requestId"], "r1")
        self.assertTrue(host.events[-1]["ok"])
        self.assertFalse(host.events[-1]["diagnostics"]["masked"])

        # Sync works in desktop mode
        host.done.clear()
        self.assertTrue(host._handle_backend_diagnostics_action("backend_diagnostics_sync_packs", {"requestId": "s1"}))
        self.assertTrue(host.done.wait(2.0))
        self.assertTrue(host.events[-1]["ok"])
        self.assertTrue(host.events[-1]["changed"])

        # Web mode masks paths on refresh and blocks sync
        web_host = _Host(web_mode=True)
        self.assertTrue(web_host._handle_backend_diagnostics_action("backend_diagnostics_refresh", {"requestId": "w1"}))
        self.assertTrue(web_host.done.wait(2.0))
        self.assertTrue(web_host.events[-1]["ok"])
        self.assertTrue(web_host.events[-1]["diagnostics"]["masked"])

        web_host.done.clear()
        self.assertTrue(web_host._handle_backend_diagnostics_action("backend_diagnostics_sync_packs", {"requestId": "w2"}))
        self.assertTrue(web_host.done.wait(2.0))
        self.assertFalse(web_host.events[-1]["ok"])
        self.assertIn("데스크톱", web_host.events[-1]["error"])

        # Shutdown prevents further emits
        host._shutdown_backend_diagnostics()
        host.events.clear()
        host._backend_diagnostics_emit({"ok": True})
        self.assertEqual(host.events, [])


if __name__ == "__main__":
    unittest.main()
