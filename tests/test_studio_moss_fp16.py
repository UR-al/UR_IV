"""The studio's FP16 switch for MOSS-Image (pack 1.39.0): when a run has it, the loader it gets, the image's text, its axis.

The loader on the real ComfyUI (CPU, a toy MOSS-Image): ``tests/test_studio_moss_fp16_runtime.py``.
"""
import json
import random
import types
import unittest
from pathlib import Path
from unittest import mock

from comfy_custom_nodes.ai_studio_forge_parity import studio_moss_fp16 as fp16
from comfy_custom_nodes.ai_studio_forge_parity import studio_state as ss
from comfy_custom_nodes.ai_studio_forge_parity.studio_infotext import build_infotext
from comfy_custom_nodes.ai_studio_forge_parity.studio_infotext_read import parse_infotext
from comfy_custom_nodes.ai_studio_forge_parity.xyz_axes import axis_by_id
from comfy_custom_nodes.ai_studio_forge_parity.xyz_plan import plan_xyz

GOLDEN = json.loads((Path(__file__).resolve().parent.parent / "comfy_custom_nodes" / "ai_studio_forge_parity" / "js_tests"
                     / "fixtures" / "studio_logic_golden.json").read_text(encoding="utf-8"))
MOSS = "moss_image_base_bf16.safetensors"
HALF = "fp16"


class MOSSImage:
    """ComfyUI's MODEL class of this name is what tells a MOSS-Image MODEL (``moss_lora_layout.is_moss_model``)."""


class OtherModel:
    pass


class Patcher:
    def __init__(self, options, inner=MOSSImage, quant=None):
        self.options = options
        self.model = inner()
        self.model.model_config = types.SimpleNamespace(quant_config=quant)
        self.wrappers = []

    def add_wrapper_with_key(self, kind, key, wrapper):
        self.wrappers.append((kind, key, wrapper))


class LoaderTests(unittest.TestCase):
    def load(self, **model):
        """The node with ComfyUI faked: what it returns and the options of every file load."""
        loads = []
        sd = types.SimpleNamespace(load_diffusion_model=lambda path, model_options={}: loads.append((path, model_options)) or Patcher(model_options, **model))
        paths = types.SimpleNamespace(get_full_path_or_raise=lambda folder, name: f"{folder}/{name}")
        with mock.patch.object(fp16, "require_torch", return_value=types.SimpleNamespace(float16=HALF)), \
                mock.patch.object(fp16, "folder_paths_module", return_value=paths), \
                mock.patch.object(fp16.importlib, "import_module", return_value=sd):
            (out,) = fp16.AIStudioMossFP16Loader().load(MOSS)
        return out, loads

    def test_the_file_is_read_once_as_fp16_with_the_fast_products(self):
        out, loads = self.load()
        self.assertEqual(loads, [(f"diffusion_models/{MOSS}", {"dtype": HALF})])
        self.assertEqual([(kind, key) for kind, key, _ in out.wrappers], [("apply_model", fp16.PRODUCTS_KEY)])
        self.assertIs(out.wrappers[0][2], fp16.fp16_products)

    def test_a_quantized_file_and_another_model_load_as_comfyui_does(self):
        for model in ({"quant": {"mixed_ops": True}}, {"inner": OtherModel}):
            with self.subTest(**model):
                out, loads = self.load(**model)
                self.assertEqual([options for _, options in loads], [{"dtype": HALF}, {}])
                self.assertEqual((out.options, out.wrappers), ({}, []))

    def test_the_node_takes_the_file_alone(self):
        self.assertEqual(list(fp16.AIStudioMossFP16Loader.INPUT_TYPES()["required"]), ["unet_name"])
        self.assertEqual(fp16.AIStudioMossFP16Loader.RETURN_TYPES, ("MODEL",))
        self.assertIs(fp16.NODE_CLASS_MAPPINGS["AIStudioMossFP16Loader"], fp16.AIStudioMossFP16Loader)


class ProductsTests(unittest.TestCase):
    """torch's setting is the whole process's, and the modules are every clone's: both change for the model call alone."""

    def setUp(self):
        self.linears = [types.SimpleNamespace(comfy_force_forward=False), types.SimpleNamespace(comfy_force_forward=True)]  # a LoRA hook set the second
        modules = [types.SimpleNamespace(), *self.linears]  # the first is no ComfyUI op
        self.base = types.SimpleNamespace(diffusion_model=types.SimpleNamespace(modules=lambda: iter(modules)))

    def call(self, matmul, run):
        torch = types.SimpleNamespace(backends=types.SimpleNamespace(cuda=types.SimpleNamespace(matmul=matmul)))
        executor = mock.Mock(side_effect=run, class_obj=self.base)
        with mock.patch.object(fp16, "require_torch", return_value=torch):
            return fp16.fp16_products(executor, 1, key=2)

    def forced(self):
        return [linear.comfy_force_forward for linear in self.linears]

    def test_every_linear_runs_its_own_forward_during_the_call(self):
        """comfy_kitchen's fp16 product in its place stops a compiled run, whoever turned the accumulation on."""
        for on in (False, True):
            self.assertEqual(self.call(types.SimpleNamespace(allow_fp16_accumulation=on), lambda *args, **kwargs: self.forced()), [True, True])
            self.assertEqual(self.forced(), [False, True])
        with self.assertRaises(InterruptedError):
            self.call(types.SimpleNamespace(allow_fp16_accumulation=False), InterruptedError)
        self.assertEqual(self.forced(), [False, True])

    def test_on_during_the_call_and_back_afterwards(self):
        matmul = types.SimpleNamespace(allow_fp16_accumulation=False)
        seen = self.call(matmul, lambda *args, **kwargs: (matmul.allow_fp16_accumulation, args, kwargs))
        self.assertEqual(seen, (True, (1,), {"key": 2}))
        self.assertIs(matmul.allow_fp16_accumulation, False)

    def test_back_when_the_run_stops(self):
        matmul = types.SimpleNamespace(allow_fp16_accumulation=False)
        with self.assertRaises(InterruptedError):
            self.call(matmul, InterruptedError)
        self.assertIs(matmul.allow_fp16_accumulation, False)

    def test_a_comfyui_started_with_it_keeps_it(self):
        matmul = types.SimpleNamespace(allow_fp16_accumulation=True)
        self.assertTrue(self.call(matmul, lambda *args, **kwargs: matmul.allow_fp16_accumulation))
        self.assertIs(matmul.allow_fp16_accumulation, True)

    def test_a_torch_without_the_setting_runs_as_it_is(self):
        matmul = types.SimpleNamespace()
        self.assertEqual(self.call(matmul, lambda *args, **kwargs: "ran"), "ran")
        self.assertEqual(vars(matmul), {})


class StateTests(unittest.TestCase):
    def test_it_starts_on_and_keeps_only_booleans(self):
        self.assertIs(ss.normalize_state({})["moss_fp16"], True)
        self.assertIs(ss.normalize_state({"moss_fp16": False})["moss_fp16"], False)
        self.assertIs(ss.normalize_state({"moss_fp16": "no"})["moss_fp16"], True)

    def test_which_runs_have_it(self):
        self.assertGreater(len(GOLDEN["moss_fp16_runs"]), 9)
        for case in GOLDEN["moss_fp16_runs"]:
            with self.subTest(state=case["state"]):
                self.assertIs(ss.effective_moss_fp16(ss.normalize_state(case["state"])), case["runs"])

    def test_the_images_text_says_it_and_reads_back(self):
        text = lambda **state: build_infotext(ss.normalize_state({"unet": MOSS, "prompt": "a", **state}), seed=7)
        self.assertIn("MOSS precision: fp16", text())
        self.assertIs(parse_infotext(text())["settings"]["moss_fp16"], True)
        for off in ({"moss_fp16": False}, {"reference": {"on": True}}, {"unet": "anima.safetensors"}):
            self.assertNotIn("MOSS precision", text(**off))
        self.assertIs(parse_infotext(text(moss_fp16=False))["settings"]["moss_fp16"], False)
        # an image from before 1.39.0 was made in bf16; another family's says nothing about it
        self.assertIs(parse_infotext("x\nSteps: 50, Model: MOSS-Image-Base")["settings"]["moss_fp16"], False)
        self.assertNotIn("moss_fp16", parse_infotext(text(unet="anima.safetensors"))["settings"])


class AxisTests(unittest.TestCase):
    def plan(self, state, *axes):
        entries = [{"axis": axis, "text": text} for axis, text in axes]
        return plan_xyz({"prompt": "park", "seed": 5, "unet": MOSS, **state}, entries, {}, rng=random.Random(1), families={MOSS: "moss"})

    def test_both_columns_run_under_the_fp32_stream(self):
        out = self.plan({"moss_stream": False, "moss_fp16": False}, ("sw.moss_fp16", "True, False"))
        self.assertEqual(out.errors, [])
        self.assertEqual([(cell.state["moss_fp16"], cell.state["moss_stream"]) for cell in out.cells], [(True, True), (False, True)])
        self.assertEqual(out.labels["x"], ["[MOSS] FP16 연산: True", "[MOSS] FP16 연산: False"])

    def test_the_file_is_loaded_again_as_seldom_as_possible(self):
        """Cells run with this axis outermost, inside a checkpoint's only."""
        cost = axis_by_id("sw.moss_fp16").cost
        self.assertTrue(axis_by_id("text_encoder").cost < cost < axis_by_id("checkpoint").cost)
        out = self.plan({}, ("sw.moss_fp16", "True, False"), ("cfg", "3, 4"))
        self.assertEqual([out.cells[index].state["moss_fp16"] for index in out.order], [True, True, False, False])

    def test_switches_that_take_it_away_wait_for_the_outer_loop_too(self):
        """Each of them off and on is a bf16 and an fp16 run, so the file is loaded again with every change."""
        for axis in ("sw.moss_stream", "sw.reference.on"):
            for fp16_on, order in ((True, [True, True, False, False]), (False, [True, False, True, False])):
                out = self.plan({"moss_fp16": fp16_on}, (axis, "True, False"), ("text_encoder", "a.safetensors, b.safetensors"))
                self.assertEqual(out.errors, [])
                field = (lambda state: state["moss_stream"]) if axis == "sw.moss_stream" else (lambda state: state["reference"]["on"])
                self.assertEqual([field(out.cells[index].state) for index in out.order], order, (axis, fp16_on))

    def test_columns_that_would_be_the_same_are_refused(self):
        for state, says in (({"reference": {"on": True}}, "bf16"), ({"moss_pose": {"on": True, "image": "p.png"}}, "bf16"),
                            ({"unet": "anima.safetensors"}, "못 씀")):
            out = self.plan(state, ("sw.moss_fp16", "True, False"))
            self.assertEqual(out.cells, [], state)
            self.assertIn(says, out.errors[0])


if __name__ == "__main__":
    unittest.main()
