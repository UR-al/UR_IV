"""CPU-only unit tests for ``core.creator_node_pack`` and ``comfy_custom_nodes.ur_iv_creator_pack``."""
from __future__ import annotations

import ast
import importlib
import json
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest import mock

from core.creator_node_pack import (
    EXPECTED_CREATOR_PACK_NODES,
    FEATURE_KEYS,
    FEATURE_NODES,
    OWNER_ID,
    OWNER_MARKER,
    PACK_ID,
    PACK_VERSION,
    CreatorNodePackError,
    bundled_creator_pack_path,
    creator_pack_fingerprint,
    inspect_creator_pack_status,
    pack_files,
    resolve_custom_nodes_dir,
    sync_creator_node_pack,
)
from tests._optional_deps import load_torch, requires_torch

REPO_ROOT = Path(__file__).resolve().parent.parent
PACK_ROOT = bundled_creator_pack_path(REPO_ROOT)


def _make_stub_source(root: Path, body: str = '__version__ = "1.0.0"\nVALUE = 1\n') -> Path:
    source = root / "source_pack"
    source.mkdir(parents=True, exist_ok=True)
    (source / "__init__.py").write_text(body, encoding="utf-8")
    return source


def _read_pack_init_constants(init_path: Path) -> dict[str, object]:
    tree = ast.parse(init_path.read_text(encoding="utf-8"), filename=str(init_path))
    found: dict[str, object] = {}
    for node in tree.body:
        if isinstance(node, ast.Assign) and len(node.targets) == 1:
            target = node.targets[0]
            if isinstance(target, ast.Name) and isinstance(node.value, ast.Constant):
                found[target.id] = node.value.value
    return found


class TestCreatorNodePackSync(unittest.TestCase):
    def test_pack_version_and_id_match_package_init(self):
        constants = _read_pack_init_constants(PACK_ROOT / "__init__.py")
        self.assertEqual(constants.get("__version__"), PACK_VERSION)
        self.assertEqual(PACK_VERSION, "1.0.0")
        self.assertEqual(constants.get("PACK_ID"), PACK_ID)
        self.assertEqual(PACK_ID, "ur_iv_creator_pack")
        self.assertEqual(constants.get("WEB_DIRECTORY"), "./web")

    def test_sync_is_owned_atomic_and_idempotent(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            comfy_root = tmp_path / "ComfyUI"
            (comfy_root / "custom_nodes").mkdir(parents=True)
            source = _make_stub_source(tmp_path)

            first = sync_creator_node_pack(comfy_root, source=source)
            second = sync_creator_node_pack(comfy_root, source=source)

            self.assertTrue(first.changed)
            self.assertTrue(first.restart_required)
            self.assertEqual(first.version, PACK_VERSION)
            self.assertFalse(second.changed)
            self.assertFalse(second.restart_required)
            self.assertEqual(first.target, comfy_root / "custom_nodes" / PACK_ID)

            marker_path = first.target / OWNER_MARKER
            self.assertTrue(marker_path.is_file())
            marker = json.loads(marker_path.read_text(encoding="utf-8"))
            self.assertEqual(marker["owner"], OWNER_ID)
            self.assertEqual(marker["packId"], PACK_ID)
            self.assertEqual(marker["version"], PACK_VERSION)
            self.assertEqual(marker["fingerprint"], creator_pack_fingerprint(source))
            self.assertEqual(
                marker["runtimeFingerprint"],
                creator_pack_fingerprint(source, runtime_only=True),
            )

    def test_resolve_custom_nodes_accepts_portable_comfy_and_direct_roots(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            portable = tmp_path / "ComfyUI_windows_portable"
            comfy_root = portable / "ComfyUI"
            custom_nodes = comfy_root / "custom_nodes"
            custom_nodes.mkdir(parents=True)

            self.assertEqual(resolve_custom_nodes_dir(portable), custom_nodes.resolve())
            self.assertEqual(resolve_custom_nodes_dir(comfy_root), custom_nodes.resolve())
            self.assertEqual(resolve_custom_nodes_dir(custom_nodes), custom_nodes.resolve())

            with self.assertRaises(CreatorNodePackError):
                resolve_custom_nodes_dir(tmp_path / "missing_dir")

    def test_sync_refuses_unowned_collision(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            custom_nodes = tmp_path / "custom_nodes"
            target = custom_nodes / PACK_ID
            target.mkdir(parents=True)
            (target / "user_node.py").write_text("# user owned\n", encoding="utf-8")
            source = _make_stub_source(tmp_path)

            with self.assertRaisesRegex(CreatorNodePackError, "덮어쓰지"):
                sync_creator_node_pack(custom_nodes, source=source)

            self.assertTrue((target / "user_node.py").is_file())

    def test_sync_refreshes_owned_target_and_repairs_tampered_files(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            custom_nodes = tmp_path / "custom_nodes"
            custom_nodes.mkdir()
            source = _make_stub_source(tmp_path)

            installed = sync_creator_node_pack(custom_nodes, source=source)
            # Simulate source upgrade
            (source / "__init__.py").write_text('__version__ = "1.0.0"\nVALUE = 2\n', encoding="utf-8")
            upgraded = sync_creator_node_pack(custom_nodes, source=source)
            self.assertTrue(upgraded.changed)
            self.assertTrue(upgraded.restart_required)
            self.assertIn("VALUE = 2", (installed.target / "__init__.py").read_text(encoding="utf-8"))

            # Simulate on-disk tamper while marker stays identical
            (installed.target / "__init__.py").write_text("# tampered\n", encoding="utf-8")
            repaired = sync_creator_node_pack(custom_nodes, source=source)
            self.assertTrue(repaired.changed)
            self.assertTrue(repaired.restart_required)
            self.assertIn("VALUE = 2", (installed.target / "__init__.py").read_text(encoding="utf-8"))

    def test_docs_web_and_license_refresh_requires_no_restart_but_yaml_does(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            custom_nodes = tmp_path / "custom_nodes"
            custom_nodes.mkdir()
            source = _make_stub_source(tmp_path)
            (source / "README.md").write_text("v1\n", encoding="utf-8")
            (source / "LICENSE").write_text("MIT\n", encoding="utf-8")
            (source / "web").mkdir()
            (source / "web" / "ui.js").write_text("export const v = 1;\n", encoding="utf-8")

            first = sync_creator_node_pack(custom_nodes, source=source)
            self.assertTrue(first.changed)
            self.assertTrue(first.restart_required)

            # Non-runtime changes refresh on disk without asking for restart
            (source / "README.md").write_text("v2\n", encoding="utf-8")
            (source / "web" / "ui.js").write_text("export const v = 2;\n", encoding="utf-8")
            docs_only = sync_creator_node_pack(custom_nodes, source=source)
            self.assertTrue(docs_only.changed)
            self.assertFalse(docs_only.restart_required)
            self.assertEqual(
                (docs_only.target / "web" / "ui.js").read_text(encoding="utf-8"),
                "export const v = 2;\n",
            )

            # Runtime recipe YAML change DOES require restart
            (source / "custom_recipes").mkdir()
            (source / "custom_recipes" / "r.yaml").write_text("label: test\n", encoding="utf-8")
            yaml_change = sync_creator_node_pack(custom_nodes, source=source)
            self.assertTrue(yaml_change.changed)
            self.assertTrue(yaml_change.restart_required)

    def test_dev_only_dirs_ignored_in_fingerprint_and_sync(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            custom_nodes = tmp_path / "custom_nodes"
            custom_nodes.mkdir()
            source = _make_stub_source(tmp_path)
            before = creator_pack_fingerprint(source)
            (source / "js_tests").mkdir()
            (source / "js_tests" / "spec.js").write_text("// ignored\n", encoding="utf-8")
            (source / "tests").mkdir()
            (source / "tests" / "t.py").write_text("# ignored\n", encoding="utf-8")
            self.assertEqual(creator_pack_fingerprint(source), before)

            synced = sync_creator_node_pack(custom_nodes, source=source)
            self.assertFalse((synced.target / "js_tests").exists())
            self.assertFalse((synced.target / "tests").exists())


class TestCreatorPackInspection(unittest.TestCase):
    def test_inspect_all_lifecycle_states_and_feature_availability(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            comfy_root = tmp_path / "ComfyUI"
            (comfy_root / "custom_nodes").mkdir(parents=True)

            # 1. Missing comfy root
            no_root = inspect_creator_pack_status(tmp_path / "nonexistent")
            self.assertEqual(no_root["status"], "no_comfy_root")
            self.assertFalse(no_root["installed"])
            self.assertEqual(tuple(no_root["features"].keys()), FEATURE_KEYS)
            self.assertTrue(all(not f["available"] for f in no_root["features"].values()))

            # 2. Missing pack
            missing = inspect_creator_pack_status(comfy_root)
            self.assertEqual(missing["status"], "missing")
            self.assertFalse(missing["installed"])

            # 3. Sync the real creator pack into temp ComfyUI
            res = sync_creator_node_pack(comfy_root)
            self.assertTrue(res.changed)

            synced = inspect_creator_pack_status(comfy_root)
            self.assertEqual(synced["status"], "up_to_date")
            self.assertTrue(synced["installed"])
            self.assertTrue(synced["owned"])
            self.assertTrue(synced["inSync"])
            self.assertTrue(synced["runtimeInSync"])
            self.assertFalse(synced["restartRequired"])
            self.assertFalse(synced["objectInfoChecked"])
            for key in (
                "moss_clothing",
                "h3_pdmd",
                "h3_motion_booster",
                "h3_cond_cache",
                "h3_video_preproc",
                "h3_person_swap",
                "anima_siglip2",
                "lanpaint",
                "krea_reference",
            ):
                with self.subTest(feature=key):
                    self.assertTrue(synced["features"][key]["available"])
                    self.assertTrue(synced["features"][key]["installed"])
                    self.assertIsNone(synced["features"][key]["registered"])

            # 4. Partial object_info reports exact per-feature registration
            partial_object_info = {
                "GemmaMossClothingComposite": {},
                "GemmaMossClothingMask": {},
                "GemmaH3PDMDLoRA": {},
                "LanPaint_KSampler": {},  # incomplete lanpaint set -> unavailable
            }
            partial = inspect_creator_pack_status(comfy_root, object_info=partial_object_info)
            self.assertTrue(partial["objectInfoChecked"])
            self.assertTrue(partial["features"]["moss_clothing"]["available"])
            self.assertTrue(partial["features"]["moss_clothing"]["registered"])
            self.assertTrue(partial["features"]["h3_pdmd"]["available"])
            self.assertFalse(partial["features"]["lanpaint"]["available"])
            self.assertIn("LanPaint_KSampler", partial["features"]["lanpaint"]["presentNodes"])
            self.assertIn("LanPaint_MaskBlend", partial["features"]["lanpaint"]["missingNodes"])
            self.assertFalse(partial["features"]["krea_reference"]["available"])

            # 5. Complete object_info marks every feature available
            full_object_info = {nid: {} for nid in EXPECTED_CREATOR_PACK_NODES}
            full = inspect_creator_pack_status(comfy_root, object_info=full_object_info)
            for key in FEATURE_KEYS:
                with self.subTest(full_feature=key):
                    self.assertTrue(full["features"][key]["available"])
                    self.assertTrue(full["features"][key]["registered"])
                    self.assertEqual(full["features"][key]["missingNodes"], [])

            # 6. Tamper on disk detected by inspect
            (res.target / "h3_pdmd" / "__init__.py").write_text("# tampered\n", encoding="utf-8")
            tampered = inspect_creator_pack_status(comfy_root)
            self.assertEqual(tampered["status"], "tampered")
            self.assertFalse(tampered["inSync"])
            self.assertTrue(tampered["restartRequired"])

            # 7. Unowned conflict detected
            (res.target / OWNER_MARKER).unlink()
            conflict = inspect_creator_pack_status(comfy_root)
            self.assertEqual(conflict["status"], "unowned_conflict")
            self.assertFalse(conflict["owned"])


class TestCreatorPackStaticIntegrity(unittest.TestCase):
    def test_required_files_licenses_recipes_and_web_assets_ship(self):
        shipped = {p.relative_to(PACK_ROOT).as_posix() for p in pack_files(PACK_ROOT)}
        expected_files = (
            "__init__.py",
            "README.md",
            "THIRD_PARTY_NOTICES.md",
            "LanPaint-LICENSE.txt",
            "KREA_REFERENCE_LICENSE.txt",
            "moss_clothing/__init__.py",
            "h3_pdmd/__init__.py",
            "motion_booster/__init__.py",
            "h3_conditioning_cache/__init__.py",
            "video_preprocessor/__init__.py",
            "person_swap/__init__.py",
            "person_swap/auto_prompt.py",
            "person_swap/node_h3_prompt_writer.py",
            "person_swap/video.py",
            "person_swap/_h3_cast_helpers.py",
            "person_swap/_h3_prompt_helpers.py",
            "person_swap/_h3_script_helpers.py",
            "person_swap/_route_errors.py",
            "person_swap/upstream-v1.1.json",
            "person_swap/LICENSE",
            "person_swap/NOTICE",
            "anima_reference/__init__.py",
            "anima_reference/nodes.py",
            "anima_reference/LICENSE",
            "anima_reference/NOTICE",
            "lanpaint/__init__.py",
            "lanpaint/LICENSE",
            "lanpaint/UPSTREAM.json",
            "lanpaint/src/LanPaint/nodes.py",
            "lanpaint/src/LanPaint/lanpaint.py",
            "lanpaint/src/LanPaint/videomask.py",
            "lanpaint/src/LanPaint/videometa.py",
            "krea_reference/__init__.py",
            "krea_reference/LICENSE",
            "krea_reference/UPSTREAM.json",
            "krea_reference/custom_recipes/starter-pack.yaml",
            "krea_reference/custom_recipes/edit-composite-pack.yaml",
            "krea_reference/custom_recipes/designer-artwork-pack.yaml",
            "krea_reference/custom_recipes/finev4-appearance.json",
            "web/lanpaint_info.js",
            "web/lanpaint_mask_math.js",
            "web/lanpaint_video_mask_editor.js",
            "web/krea_reference_stack_v9_ui.js",
            "web/recipe-builder.html",
        )
        for rel in expected_files:
            with self.subTest(rel=rel):
                self.assertIn(rel, shipped)
        # GemmaStudio-Krea2Edit must NOT be bundled (user already has comfyui-krea2edit)
        self.assertFalse(any("krea2edit" in p.lower() for p in shipped))
        self.assertNotIn("web/js/example.js", shipped)

    def test_all_python_sources_are_utf8_no_bom_and_parse_cleanly(self):
        py_files = [
            REPO_ROOT / "core" / "creator_node_pack.py",
            *sorted(PACK_ROOT.rglob("*.py")),
        ]
        self.assertGreater(len(py_files), 30)
        for path in py_files:
            if "__pycache__" in path.parts:
                continue
            with self.subTest(file=str(path.relative_to(REPO_ROOT))):
                raw = path.read_bytes()
                self.assertFalse(raw.startswith(b"\xef\xbb\xbf"), "UTF-8 BOM forbidden")
                text = raw.decode("utf-8")
                ast.parse(text, filename=str(path))

    def test_expected_node_count_and_no_overlap_with_forge_parity_pack(self):
        self.assertEqual(len(EXPECTED_CREATOR_PACK_NODES), 39)
        self.assertEqual(len(FEATURE_NODES), 9)
        # Static AST check against ai_studio_forge_parity without importing torch
        parity_dir = REPO_ROOT / "comfy_custom_nodes" / "ai_studio_forge_parity"
        parity_ids: set[str] = set()
        for py in parity_dir.rglob("*.py"):
            if "__pycache__" in py.parts:
                continue
            tree = ast.parse(py.read_text(encoding="utf-8"), filename=str(py))
            for node in ast.walk(tree):
                if isinstance(node, ast.Assign):
                    for tgt in node.targets:
                        if (
                            isinstance(tgt, ast.Name)
                            and tgt.id == "NODE_CLASS_MAPPINGS"
                            and isinstance(node.value, ast.Dict)
                        ):
                            for k in node.value.keys:
                                if isinstance(k, ast.Constant) and isinstance(k.value, str):
                                    parity_ids.add(k.value)
        self.assertEqual(EXPECTED_CREATOR_PACK_NODES & parity_ids, frozenset())

    def test_person_swap_pure_python_helpers_work_without_torch(self):
        # Load person_swap helper modules directly by path so non-torch quick runs
        # never trigger ur_iv_creator_pack/__init__.py (which imports moss_clothing -> torch).
        import importlib.util

        ps_dir = PACK_ROOT / "person_swap"
        pkg_name = "_uriv_test_ps_helpers"
        pkg = types.ModuleType(pkg_name)
        pkg.__path__ = [str(ps_dir)]
        with mock.patch.dict(sys.modules, {pkg_name: pkg}):
            def _load(mod_name: str):
                spec = importlib.util.spec_from_file_location(
                    f"{pkg_name}.{mod_name}", str(ps_dir / f"{mod_name}.py")
                )
                mod = importlib.util.module_from_spec(spec)
                sys.modules[f"{pkg_name}.{mod_name}"] = mod
                spec.loader.exec_module(mod)
                return mod

            route_errors = _load("_route_errors")
            _load("_h3_cast_helpers")
            script_helpers = _load("_h3_script_helpers")

            self.assertEqual(route_errors.safe_route_error(ValueError("bad input")), "bad input")
            self.assertEqual(
                route_errors.safe_route_error(ValueError(r"Cannot open C:\secret\video.mp4")),
                "The request failed.",
            )
            report = script_helpers.script_report(
                "Replace the man with @1.\n@1 looks like a young man.",
                8,
                {1: "person"},
                "swap the person",
            )
            self.assertIsInstance(report, dict)

    def test_krea_reference_custom_recipe_files_parse_cleanly_without_torch(self):
        import yaml

        recipes_dir = PACK_ROOT / "krea_reference" / "custom_recipes"
        parsed = 0
        for path in sorted(recipes_dir.iterdir()):
            if path.name.startswith(("_", ".")) or not path.is_file():
                continue
            if path.suffix.lower() in (".yaml", ".yml"):
                data = yaml.safe_load(path.read_text(encoding="utf-8"))
                self.assertIsNotNone(data, str(path.name))
                parsed += 1
            elif path.suffix.lower() == ".json":
                data = json.loads(path.read_text(encoding="utf-8"))
                self.assertIsNotNone(data, str(path.name))
                parsed += 1
        self.assertGreaterEqual(parsed, 4)


@requires_torch
class TestCreatorPackRuntimeCPU(unittest.TestCase):
    def test_pack_degrades_gracefully_outside_comfy_without_polluting_sys_modules(self):
        load_torch()
        had_comfy = "comfy" in sys.modules
        had_nodes = "nodes" in sys.modules
        pack = importlib.import_module("comfy_custom_nodes.ur_iv_creator_pack")

        self.assertEqual(pack.__version__, PACK_VERSION)
        self.assertEqual(pack.WEB_DIRECTORY, "./web")
        self.assertEqual(set(pack.SUBMODULE_STATUS.keys()), set(FEATURE_KEYS))
        # moss_clothing has no ComfyUI import dependency, so it loads even standalone
        self.assertTrue(pack.SUBMODULE_STATUS["moss_clothing"]["loaded"])
        self.assertIn("GemmaMossClothingComposite", pack.NODE_CLASS_MAPPINGS)
        self.assertIn("GemmaMossClothingMask", pack.NODE_CLASS_MAPPINGS)
        self.assertIn("URIVClothingComposite", pack.NODE_CLASS_MAPPINGS)
        # LanPaint CI stubs must NOT have polluted sys.modules outside ComfyUI
        if not had_comfy:
            self.assertNotIn("comfy", sys.modules)
        if not had_nodes:
            self.assertNotIn("nodes", sys.modules)

    def test_graceful_degradation_when_optional_submodule_raises_import_error(self):
        load_torch()
        pack = importlib.import_module("comfy_custom_nodes.ur_iv_creator_pack")
        real_import = importlib.import_module

        def flaky_import(name, package=None):
            if name == ".moss_clothing":
                raise ImportError("No module named 'mediapipe'")
            return real_import(name, package)

        saved_classes = dict(pack.NODE_CLASS_MAPPINGS)
        saved_displays = dict(pack.NODE_DISPLAY_NAME_MAPPINGS)
        saved_status = dict(pack.SUBMODULE_STATUS)
        try:
            pack.NODE_CLASS_MAPPINGS.clear()
            pack.NODE_DISPLAY_NAME_MAPPINGS.clear()
            pack.SUBMODULE_STATUS.clear()
            with mock.patch.object(pack.importlib, "import_module", side_effect=flaky_import):
                pack._load_submodules()
            self.assertFalse(pack.SUBMODULE_STATUS["moss_clothing"]["loaded"])
            self.assertIn("mediapipe", pack.SUBMODULE_STATUS["moss_clothing"]["error"])
            self.assertEqual(set(pack.SUBMODULE_STATUS.keys()), set(FEATURE_KEYS))
        finally:
            pack.NODE_CLASS_MAPPINGS.clear()
            pack.NODE_CLASS_MAPPINGS.update(saved_classes)
            pack.NODE_DISPLAY_NAME_MAPPINGS.clear()
            pack.NODE_DISPLAY_NAME_MAPPINGS.update(saved_displays)
            pack.SUBMODULE_STATUS.clear()
            pack.SUBMODULE_STATUS.update(saved_status)

    def test_moss_clothing_composite_mask_and_universal_helper_cpu(self):
        torch = load_torch()
        from comfy_custom_nodes.ur_iv_creator_pack.moss_clothing import (
            GemmaMossClothingComposite,
            GemmaMossClothingMask,
            URIVClothingComposite,
        )

        # Synthetic 128x128 RGB scene: dark neutral background + bright blue garment center
        orig = torch.full((1, 128, 128, 3), 0.12, dtype=torch.float32)
        orig[:, 34:94, 38:90, 0] = 0.15
        orig[:, 34:94, 38:90, 1] = 0.25
        orig[:, 34:94, 38:90, 2] = 0.85

        # Edited image turns the garment warm crimson
        edited = orig.clone()
        edited[:, 34:94, 38:90, 0] = 0.88
        edited[:, 34:94, 38:90, 1] = 0.18
        edited[:, 34:94, 38:90, 2] = 0.18

        mask = torch.zeros((1, 128, 128), dtype=torch.float32)
        mask[:, 24:104, 28:100] = 1.0

        # 1. Source silhouette mask preparation
        (prep_mask,) = GemmaMossClothingMask().prepare(orig, mask)
        self.assertEqual(tuple(prep_mask.shape), (1, 128, 128))
        self.assertGreater(float(prep_mask.max()), 0.5)
        self.assertEqual(float(prep_mask[0, 0, 0]), 0.0)

        # 2. Strict GemmaMossClothingComposite in both 'contour' and 'color' modes
        comp = GemmaMossClothingComposite()
        for mode in ("contour", "color"):
            out_img, out_mask = comp.apply(orig, orig, edited, mask, mode)
            self.assertEqual(tuple(out_img.shape), (1, 128, 128, 3))
            self.assertEqual(tuple(out_mask.shape), (1, 128, 128))
            # Outside allowed box MUST stay bit-for-bit identical to original
            self.assertTrue(torch.equal(out_img[:, :20, :, :], orig[:, :20, :, :]))
            # Inside garment center red channel must move strongly toward crimson
            self.assertGreater(float(out_img[0, 64, 64, 0]), float(orig[0, 64, 64, 0]) + 0.25)

        # 3. Strict shape check still rejects mismatched edited size when auto_resize=False
        edited_small = edited[:, ::2, ::2, :].contiguous()
        with self.assertRaises(ValueError):
            comp.apply(orig, orig, edited_small, mask, "contour")

        # 4. Generalized URIVClothingComposite works without destination & auto-resizes edited
        univ = URIVClothingComposite()
        out_u, mask_u = univ.apply(orig, edited_small, mask, "contour", strength=0.8, auto_resize=True)
        self.assertEqual(tuple(out_u.shape), (1, 128, 128, 3))
        self.assertEqual(tuple(mask_u.shape), (1, 128, 128))
        self.assertTrue(torch.equal(out_u[:, :20, :, :], orig[:, :20, :, :]))
        self.assertGreater(float(out_u[0, 64, 64, 0]), float(orig[0, 64, 64, 0]) + 0.2)

    def test_h3_pdmd_convert_cpu_with_mocked_comfy(self):
        torch = load_torch()
        fake_comfy = types.ModuleType("comfy")
        fake_comfy.lora = types.ModuleType("comfy.lora")
        fake_comfy.utils = types.ModuleType("comfy.utils")
        fake_fp = types.ModuleType("folder_paths")
        with mock.patch.dict(
            sys.modules,
            {
                "comfy": fake_comfy,
                "comfy.lora": fake_comfy.lora,
                "comfy.utils": fake_comfy.utils,
                "folder_paths": fake_fp,
            },
        ):
            mod = importlib.import_module("comfy_custom_nodes.ur_iv_creator_pack.h3_pdmd")
            b_fc1 = torch.tensor([[1.0, 2.0], [3.0, 4.0], [5.0, 6.0], [7.0, 8.0]])
            lora = {
                "transformer.transformer_blocks.0.attn.to_q.lora_A.weight": torch.zeros(2, 4),
                "transformer.transformer_blocks.0.attn.to_q.lora_B.weight": torch.ones(4, 2),
                "transformer.transformer_blocks.0.ff.net.0.proj.lora_B.weight": b_fc1,
            }
            converted, key_map = mod.convert(lora)
            self.assertIn("blocks.0.attn.to_q", key_map)
            self.assertEqual(
                key_map["blocks.0.attn.to_q"],
                ("diffusion_model.blocks.0.attn.qkv_proj.weight", (0, 0, 4)),
            )
            self.assertEqual(
                key_map["blocks.0.mlp.fc1"],
                "diffusion_model.blocks.0.mlp.fc1.weight",
            )
            swapped = converted["blocks.0.mlp.fc1.lora_B.weight"]
            self.assertTrue(torch.equal(swapped[:2], b_fc1[2:]))
            self.assertTrue(torch.equal(swapped[2:], b_fc1[:2]))

    def test_h3_identity_priority_and_pose_refinement_cpu(self):
        torch = load_torch()
        fake_fp = types.ModuleType("folder_paths")
        fake_fp.get_output_directory = lambda: tempfile.gettempdir()
        with mock.patch.dict(sys.modules, {"folder_paths": fake_fp}):
            mod = importlib.import_module(
                "comfy_custom_nodes.ur_iv_creator_pack.h3_conditioning_cache"
            )
            emb = torch.zeros((1, 4, 8))
            refs = [
                {"kind": "video", "id": "src_vid"},
                {"kind": "image", "id": "ref_face"},
            ]
            cond = [[emb, {"minimax_refs": refs}]]
            (filtered,) = mod.GemmaH3IdentityPriority().filter(cond)
            self.assertEqual(filtered[0][1]["minimax_refs"], [{"kind": "image", "id": "ref_face"}])
            # Original cached conditioning must never be mutated
            self.assertEqual(len(cond[0][1]["minimax_refs"]), 2)

            # Empty pose sequence returns cleanly
            self.assertEqual(mod.refine_pose_sequence([]), [])

    def test_identity_person_and_appearance_crop_cpu(self):
        torch = load_torch()
        fake_comfy = types.ModuleType("comfy")
        fake_comfy.utils = types.ModuleType("comfy.utils")
        fake_comfy.model_management = types.ModuleType("comfy.model_management")
        fake_fp = types.ModuleType("folder_paths")
        with mock.patch.dict(
            sys.modules,
            {
                "comfy": fake_comfy,
                "comfy.utils": fake_comfy.utils,
                "comfy.model_management": fake_comfy.model_management,
                "folder_paths": fake_fp,
            },
        ):
            mod = importlib.import_module(
                "comfy_custom_nodes.ur_iv_creator_pack.video_preprocessor"
            )
            img = torch.zeros((1, 200, 200, 3), dtype=torch.float32)
            (cropped,) = mod.GemmaIdentityPersonCrop().crop(
                img, [[{"x": 40, "y": 30, "width": 80, "height": 120}]]
            )
            self.assertEqual(cropped.shape[0], 1)
            self.assertGreaterEqual(cropped.shape[1], 120)
            self.assertGreaterEqual(cropped.shape[2], 80)

            face_pts = []
            for idx in range(70):
                fx = 70.0 + (idx % 10) * 5.0
                fy = 60.0 + (idx // 10) * 6.0
                face_pts.extend([fx, fy, 0.9])
            kp = [{"canvas_width": 200, "canvas_height": 200, "people": [{"face_keypoints_2d": face_pts}]}]
            (face_crop,) = mod.GemmaIdentityAppearanceCrop().crop(img, kp)
            self.assertEqual(face_crop.shape[0], 1)
            self.assertGreater(face_crop.shape[1], 20)
            self.assertGreater(face_crop.shape[2], 20)

    def test_krea_reference_custom_recipes_schema_validation_cpu(self):
        load_torch()
        fake_comfy = types.ModuleType("comfy")
        fake_comfy.utils = types.ModuleType("comfy.utils")
        with mock.patch.dict(
            sys.modules,
            {"comfy": fake_comfy, "comfy.utils": fake_comfy.utils},
        ):
            mod = importlib.import_module(
                "comfy_custom_nodes.ur_iv_creator_pack.krea_reference.kg_krea_v10.custom_recipes"
            )
            loaded, errors = mod.refresh(reserved_labels=frozenset())
            self.assertEqual(errors, [])
            self.assertGreater(len(loaded), 0)


if __name__ == "__main__":
    unittest.main()
