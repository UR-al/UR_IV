"""routed-lokr native LoRA: metadata, prompt trigger routing, expert weights, and the fp32 math pinned to golden
values computed with the trainer's own export functions (tests/fixtures/routed_lokr_golden.json, make_golden.py)."""
import json
import struct
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

from comfy_custom_nodes.ai_studio_forge_parity import routed_lokr as rl
from comfy_custom_nodes.ai_studio_forge_parity import routed_lokr_nodes as rln
from comfy_custom_nodes.ai_studio_forge_parity import routed_lokr_weights as rlw
from comfy_custom_nodes.ai_studio_forge_parity import studio_lora_tags as slt
from comfy_custom_nodes.ai_studio_forge_parity import studio_nodes
from tests._optional_deps import load_torch, requires_torch

GOLDEN = Path(__file__).resolve().parent / "fixtures" / "routed_lokr_golden.json"


def _golden():
    return json.loads(GOLDEN.read_text(encoding="utf-8"))


def _spec():
    return rl.parse_spec(_golden()["metadata"])


def _ototo_meta(**overrides):
    cfg = {
        "version": 1, "triggers": ["otera_ka", "otera_ki", "otera_ku", "otodoodle"],
        "knots": [
            {"display": 1, "expert": 0, "label": "~2021-09", "trigger": "otera_ka", "axis": "era"},
            {"display": 2, "expert": 1, "label": "2021-10~2025-04", "trigger": "otera_ki", "axis": "era"},
            {"display": 3, "expert": 2, "label": "2025-05~", "trigger": "otera_ku", "axis": "era"},
            {"display": 4, "expert": 3, "label": "sketch", "trigger": "otodoodle", "axis": "style"},
        ],
        "strip_trigger": True, "dora_mode": "per_expert", "dora_formula": "lycoris", "artist": "otototo",
    }
    cfg.update(overrides)
    return {"ss_saved_format": "routed-lokr-native", "ss_lycoris_algo": "routed-lokr", "ss_routed_lokr": json.dumps(cfg),
            "ss_network_args": json.dumps({"routed_separator": "|||"})}


class SpecTests(unittest.TestCase):
    def test_real_layout(self):
        spec = rl.parse_spec(_ototo_meta())
        self.assertEqual(spec.triggers, ("otera_ka", "otera_ki", "otera_ku", "otodoodle"))
        self.assertEqual(spec.era_experts, (0, 1, 2))           # sketch (axis style) is not on the era axis
        self.assertEqual(spec.separator, "|||")
        self.assertEqual(spec.label(1), "2021-10~2025-04")

    def test_detection(self):
        self.assertTrue(rl.is_routed_metadata(_ototo_meta()))
        self.assertTrue(rl.is_routed_metadata({"ss_saved_format": "routed-lokr-native+other"}))
        self.assertFalse(rl.is_routed_metadata({"ss_network_module": "lycoris.kohya"}))
        self.assertFalse(rl.is_routed_metadata(None))

    def test_rejects_what_it_cannot_apply(self):
        bad = [
            {"ss_saved_format": "routed-lokr-native"},                       # no routing table
            _ototo_meta(version=2),
            _ototo_meta(dora_formula="comfy"),
            _ototo_meta(dora_mode="weird"),
            _ototo_meta(triggers=["a", "a", "b", "c"]),
            _ototo_meta(triggers=["a", " b", "c", "d"]),
            _ototo_meta(knots=[{"expert": 0}, {"expert": 0}, {"expert": 2}, {"expert": 3}]),
        ]
        for meta in bad:
            with self.subTest(meta=str(meta)[:80]):
                with self.assertRaises(rl.RoutedLokrError):
                    rl.parse_spec(meta)

    def test_header_metadata_reader(self):
        meta = _ototo_meta()
        header = json.dumps({"__metadata__": meta}).encode("utf-8")
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "r.safetensors"
            path.write_bytes(struct.pack("<Q", len(header)) + header)
            self.assertEqual(rl.read_safetensors_metadata(str(path)), meta)
            (Path(tmp) / "junk.safetensors").write_bytes(b"\x01")
            self.assertEqual(rl.read_safetensors_metadata(str(Path(tmp) / "junk.safetensors")), {})


class RoutePromptTests(unittest.TestCase):
    def setUp(self):
        self.spec = rl.parse_spec(_ototo_meta())

    def check(self, prompt, expert, text):
        route = rl.route_prompt(prompt, self.spec)
        self.assertEqual((route.expert, route.text), (expert, text))

    def test_positions_in_a_line(self):
        self.check("1boy, otera_ki, smile", 1, "1boy, smile")
        self.check("otera_ka, 1boy, smile", 0, "1boy, smile")
        self.check("1boy, smile, otera_ku", 2, "1boy, smile")
        self.check("otodoodle", 3, "")

    def test_lines_and_repeats(self):
        self.check("otera_ki\n1boy, smile", 1, "1boy, smile")
        self.check("1boy,\notera_ki,\nsmile", 1, "1boy,\nsmile")
        self.check("otera_ki, 1boy\notera_ki, smile", 1, "1boy\nsmile")
        self.check("masterpiece, otera_ki, 1boy,\n\nlooking at viewer", 1, "masterpiece, 1boy,\n\nlooking at viewer")

    def test_no_trigger_is_shared_only_and_text_unchanged(self):
        self.check("1boy, smile", -1, "1boy, smile")
        self.check("1boy, otera_kii, [otera_ki], Otera_ki", -1, "1boy, otera_kii, [otera_ki], Otera_ki")
        self.check("", -1, "")

    def test_only_the_head_before_the_separator(self):
        self.check("tags, otera_ki ||| a man, otera_ku", 1, "tags ||| a man, otera_ku")
        self.check("otera_ki ||| a man", 1, "||| a man")
        self.check("tags ||| otera_ki", -1, "tags ||| otera_ki")

    def weights(self, prompt):
        route = rl.route_prompt(prompt, self.spec)
        return [(e, round(w, 6)) for e, w in route.weights], route.text

    def test_one_trigger_is_that_expert(self):
        self.assertEqual(self.weights("otera_ki, 1boy"), ([(1, 1.0)], "1boy"))
        self.assertEqual(self.weights("(otera_ki:1.3), 1boy"), ([(1, 1.0)], "1boy"))      # one trigger: weight is relative
        self.assertEqual(self.weights("1boy"), ([], "1boy"))

    def test_several_triggers_blend_to_a_sum_of_one(self):
        self.assertEqual(self.weights("otera_ka, otera_ku, 1boy"), ([(0, 0.5), (2, 0.5)], "1boy"))
        self.assertEqual(self.weights("(otera_ka:0.7), (otera_ku:0.3), 1boy"), ([(0, 0.7), (2, 0.3)], "1boy"))
        self.assertEqual(self.weights("1boy, (otera_ku:3), otodoodle"), ([(2, 0.75), (3, 0.25)], "1boy"))
        self.assertEqual(self.weights("otera_ku\n(otera_ka), 1boy"), ([(0, 0.5), (2, 0.5)], "1boy"))
        route = rl.route_prompt("otera_ka, otera_ku, 1boy", self.spec)
        self.assertEqual((route.expert, route.trigger), (0, "otera_ka, otera_ku"))

    def test_repeats_zero_weights_and_the_separator(self):
        self.assertEqual(self.weights("otera_ka, (otera_ka:2), otera_ku"), ([(0, round(2 / 3, 6)), (2, round(1 / 3, 6))], ""))
        self.assertEqual(self.weights("(otera_ka:0), otera_ku, 1boy"), ([(2, 1.0)], "1boy"))
        self.assertEqual(self.weights("(otera_ka:0), 1boy"), ([], "1boy"))              # all <= 0: shared only, still removed
        self.assertEqual(self.weights("otera_ka, x ||| otera_ku"), ([(0, 1.0)], "x ||| otera_ku"))

    def test_strip_off_keeps_text(self):
        spec = rl.parse_spec(_ototo_meta(strip_trigger=False))
        route = rl.route_prompt("1boy, otera_ki", spec)
        self.assertEqual((route.expert, route.text), (1, "1boy, otera_ki"))


class WeightsTests(unittest.TestCase):
    def test_selections_match_golden(self):
        spec, golden = _spec(), _golden()
        for name, expected in golden["selections"].items():
            with self.subTest(name=name):
                if name == "shared":
                    got = rl.selection_weights(spec)
                elif name.startswith("expert"):
                    got = rl.selection_weights(spec, expert=int(name[6:]))
                else:
                    got = rl.selection_weights(spec, position=float(name[3:]))
                self.assertEqual([[e, round(w, 12)] for e, w in got], [[e, round(w, 12)] for e, w in expected])

    def test_position_range_and_style_never_interpolated(self):
        spec = rl.parse_spec(_ototo_meta())
        self.assertEqual(rl.selection_weights(spec, position=2.5), ((1, 0.5), (2, 0.5)))
        self.assertEqual(rl.selection_weights(spec, expert=-1), ())
        for bad in (0.9, 3.1, float("nan")):
            with self.assertRaises(rl.RoutedLokrError):
                rl.selection_weights(spec, position=bad)
        with self.assertRaises(rl.RoutedLokrError):
            rl.selection_weights(spec, expert=4)


@requires_torch
class GoldenMathTests(unittest.TestCase):
    """The fp32 effective delta equals the trainer's routed_lokr_export functions on the golden tensors."""

    def test_every_module_and_selection(self):
        torch = load_torch()
        golden, spec = _golden(), _spec()
        dtypes = {"float16": torch.float16, "float32": torch.float32, "bfloat16": torch.bfloat16}
        tensors = {k: torch.tensor(v["values"], dtype=torch.float32).to(dtypes[v["dtype"]]).reshape(v["shape"])
                   for k, v in golden["tensors"].items()}
        for module, base in golden["bases"].items():
            w0 = torch.tensor(base["values"], dtype=torch.float32).to(torch.bfloat16)
            for name, sel in golden["selections"].items():
                with self.subTest(module=module, selection=name):
                    shared, experts, dora = rl.module_plan(tensors, module, spec, [(e, w) for e, w in sel])
                    got = rl.effective_delta(w0, shared, experts, dora, torch)
                    want = torch.tensor(golden["expected_delta"][module][name], dtype=torch.float32)
                    self.assertEqual(got.dtype, torch.float32)
                    torch.testing.assert_close(got, want, rtol=1e-6, atol=1e-7)

    def test_module_names_and_branch_shapes(self):
        golden = _golden()
        names = rl.module_names(golden["tensors"].keys())
        self.assertEqual(names, ["m_full", "m_fact", "m_lora"])

    def test_shared_scale_scales_only_the_shared_branch(self):
        """shared=s: delta = s*dW_shared + sum c*dW_e; the DoRA magnitude and the experts are unchanged."""
        torch = load_torch()
        golden, spec = _golden(), _spec()
        dtypes = {"float16": torch.float16, "float32": torch.float32, "bfloat16": torch.bfloat16}
        tensors = {k: torch.tensor(v["values"], dtype=torch.float32).to(dtypes[v["dtype"]]).reshape(v["shape"])
                   for k, v in golden["tensors"].items()}
        sel = [(0, 1.0)]
        for module, base in golden["bases"].items():
            w0 = torch.tensor(base["values"], dtype=torch.float32).to(torch.bfloat16)
            full = rl.module_plan(tensors, module, spec, sel)
            for s in (0.0, 0.5, 1.0):
                with self.subTest(module=module, shared=s):
                    shared, experts, dora = rl.module_plan(tensors, module, spec, sel, shared_scale=s)
                    self.assertEqual(shared[1], full[0][1] * s)                     # only the shared branch scale moves
                    self.assertEqual([b for _c, b, _r in experts], [b for _c, b, _r in full[1]])
                    self.assertIs(dora, full[2])
                    shape = tuple(w0.shape)
                    delta = s * rl.branch_delta(full[0], shape, torch, w0.device)
                    for coef, branch, _row in full[1]:
                        delta = delta + coef * rl.branch_delta(branch, shape, torch, w0.device)
                    want = delta
                    if dora is not None:
                        mag = dora.to(torch.float32).clone()
                        for coef, _b, row in full[1]:
                            if row is not None:
                                mag = mag + coef * row.to(torch.float32)
                        v = w0.to(torch.float32) + delta
                        want = v * (mag / (torch.linalg.vector_norm(v, dim=1, keepdim=True) + torch.finfo(torch.float32).eps)) \
                            - w0.to(torch.float32)
                    torch.testing.assert_close(rl.effective_delta(w0, shared, experts, dora, torch), want, rtol=1e-6, atol=1e-7)
            torch.testing.assert_close(                                                 # shared=1 is the golden path
                rl.effective_delta(w0, *rl.module_plan(tensors, module, spec, sel, shared_scale=1.0), torch),
                rl.effective_delta(w0, *full, torch), rtol=0, atol=0)



class _FakeSpecFiles:
    def __init__(self, spec, tensors=None):
        self.spec = spec
        self.tensors = tensors or {}

    def load(self, path):
        return SimpleNamespace(spec=self.spec, tensors=self.tensors, metadata={})


class RouteAndApplyTests(unittest.TestCase):
    def setUp(self):
        self.spec = rl.parse_spec(_ototo_meta())
        self.files = _FakeSpecFiles(self.spec)
        self.calls = []

        def fake_apply(model, tensors, spec, weights, strength, metadata=None, first=True, shared_scale=1.0):
            self.calls.append((tuple(weights), strength))
            self.shared_scales.append(shared_scale)
            return f"{model}+routed"

        self.shared_scales = []

        patcher = mock.patch.object(rln, "apply_routed", side_effect=fake_apply)
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_trigger_picks_the_expert_and_is_removed(self):
        result = rln.route_and_apply("M", "x.safetensors", "1boy, otera_ki, smile", 0.8, files=self.files)
        self.assertEqual(self.calls, [(((1, 1.0),), 0.8)])
        self.assertEqual((result.model, result.text), ("M+routed", "1boy, smile"))

    def test_no_trigger_is_shared_only(self):
        rln.route_and_apply("M", "x.safetensors", "1boy", 1.0, files=self.files)
        self.assertEqual(self.calls, [((), 1.0)])

    def test_explicit_position_wins_and_trigger_is_still_removed(self):
        with self.assertLogs("ai_studio_forge_parity", level="WARNING"):
            result = rln.route_and_apply("M", "x.safetensors", "otera_ka, 1boy", 1.0, position=1.5, files=self.files)
        self.assertEqual(self.calls, [(((0, 0.5), (1, 0.5)), 1.0)])
        self.assertEqual(result.text, "1boy")

    def test_two_triggers_blend_and_warn(self):
        with self.assertLogs("ai_studio_forge_parity", level="WARNING") as logs:
            result = rln.route_and_apply("M", "x.safetensors", "(otera_ka:0.25), otera_ki, 1boy", 1.0, files=self.files)
        self.assertEqual(self.calls, [(((0, 0.2), (1, 0.8)), 1.0)])
        self.assertEqual(result.text, "1boy")
        self.assertTrue(any("blend" in line for line in logs.output))

    def test_route_text_picks_the_expert_when_an_earlier_file_already_stripped_it(self):
        result = rln.route_and_apply("M", "x.safetensors", "1boy", 1.0, route_text="otera_ku, 1boy", files=self.files)
        self.assertEqual(self.calls, [(((2, 1.0),), 1.0)])
        self.assertEqual(result.text, "1boy")

    def test_shared_scale_reaches_the_patch_and_the_description(self):
        result = rln.route_and_apply("M", "x.safetensors", "otera_ki, 1boy", 1.0, files=self.files, shared_scale=0.5)
        self.assertEqual(self.shared_scales, [0.5])
        self.assertIn("shared 0.5", result.description)
        rln.route_and_apply("M", "x.safetensors", "otera_ki, 1boy", 1.0, files=self.files)
        self.assertEqual(self.shared_scales, [0.5, 1.0])

    def test_a_file_that_keeps_its_triggers_routes_and_keeps_the_text(self):
        # the stack's (uncapped) path for packed independent LoRAs, which were trained with the trigger in the prompt
        files = _FakeSpecFiles(rl.parse_spec(_ototo_meta(strip_trigger=False)))
        result = rln.route_and_apply("M", "x.safetensors", "1boy, otera_ki, smile", 0.8, files=files)
        self.assertEqual(self.calls, [(((1, 1.0),), 0.8)])
        self.assertEqual((result.model, result.text), ("M+routed", "1boy, otera_ki, smile"))

    def test_unrecognized_trigger_forms_warn_and_stay_shared(self):
        with self.assertLogs("ai_studio_forge_parity", level="WARNING") as logs:
            rln.route_and_apply("M", "x.safetensors", "OTERA_KI, 1boy", 1.0, files=self.files)
        self.assertEqual(self.calls, [((), 1.0)])
        self.assertTrue(any("otera_ki" in line for line in logs.output))


def _routed_file(tmp, meta, name="routed.safetensors"):
    header = json.dumps({"__metadata__": meta}).encode("utf-8")
    path = Path(tmp) / name
    path.write_bytes(struct.pack("<Q", len(header)) + header)
    return path


class LoraTagOptionTests(unittest.TestCase):
    def test_extra_named_arguments_are_kept(self):
        tags, texts = slt.parse_lora_tags("<lora:r:1:era=1.5> 1boy, <lora:n:te=0:unet=0.7>")
        self.assertEqual([(t.name, t.strength_model, t.strength_clip) for t in tags], [("r", 1.0, 1.0), ("n", 0.7, 0.0)])
        self.assertEqual(tags[0].option("era"), "1.5")
        self.assertIsNone(tags[1].option("era"))
        self.assertEqual(texts, ["1boy"])


class StackRoutingTests(unittest.TestCase):
    """AIStudioLoraStack: routed files go to route_and_apply with the prompt as written; others to the normal loader."""

    def _run(self, positive, tmp, negative="", extra_files=("a.safetensors",), routed_meta=None):
        files = {
            "routed.safetensors": str(_routed_file(tmp, routed_meta or _ototo_meta())),
            "twin.safetensors": str(_routed_file(tmp, _ototo_meta(), "twin.safetensors")),
        }
        node = studio_nodes.AIStudioLoraStack()
        calls = []

        class Loader:
            def load_lora(self, model, clip, name, sm, sc):
                calls.append(("normal", name, sm, sc))
                return model + "+" + name, clip

        node._loader = Loader()
        folder = SimpleNamespace(
            get_filename_list=lambda kind: [*files, *extra_files],
            get_full_path=lambda kind, name: files.get(name),
        )

        def fake_route(model, path, text, strength, position=None, route_text=None, files=None, first=True,
                       shared_scale=1.0):
            assert first is False                    # the stack appends routed patches (applied before other tags)
            calls.append(("routed", Path(path).name, text, strength, position, route_text))
            if shared_scale != 1.0:
                calls.append(("shared", shared_scale))
            return rln.RoutedResult(model + "+R", rl.strip_triggers(text, ["otera_ka", "otera_ki", "otera_ku"]), "x")

        with mock.patch.dict(sys.modules, {"folder_paths": folder}), \
                mock.patch.object(rln, "route_and_apply", side_effect=fake_route):
            result = node.apply("M", "C", positive, negative)
        return calls, result

    def test_routed_and_normal_loras(self):
        with tempfile.TemporaryDirectory() as tmp:
            calls, result = self._run("<lora:routed:0.9> otera_ki, 1boy <lora:a:0.5>", tmp)
        self.assertEqual(calls, [("routed", "routed.safetensors", "otera_ki, 1boy", 0.9, None, "otera_ki, 1boy"),
                                 ("normal", "a.safetensors", 0.5, 0.5)])
        self.assertEqual(result, ("M+R+a.safetensors", "C", "1boy", ""))

    def test_era_option_becomes_a_position(self):
        with tempfile.TemporaryDirectory() as tmp:
            calls, _ = self._run("<lora:routed:1:era=2.5> 1boy", tmp)
        self.assertEqual(calls, [("routed", "routed.safetensors", "1boy", 1.0, 2.5, "1boy")])

    def test_shared_option_sets_the_shared_scale(self):
        with tempfile.TemporaryDirectory() as tmp:
            calls, _ = self._run("<lora:routed:1:shared=0.5> otera_ki, 1boy", tmp)
        self.assertEqual(calls, [("routed", "routed.safetensors", "otera_ki, 1boy", 1.0, None, "otera_ki, 1boy"),
                                 ("shared", 0.5)])
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaises(rl.RoutedLokrError):
                self._run("<lora:routed:1:shared=half> 1boy", tmp)

    def test_bad_era_value_is_an_error(self):
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaises(rl.RoutedLokrError):
                self._run("<lora:routed:1:era=late> 1boy", tmp)

    def test_two_routed_files_route_on_the_prompt_as_written(self):
        with tempfile.TemporaryDirectory() as tmp:
            calls, result = self._run("<lora:routed:0.5> <lora:twin:0.5> otera_ki, 1boy", tmp)
        self.assertEqual([c[5] for c in calls], ["otera_ki, 1boy", "otera_ki, 1boy"])   # both route on the trigger
        self.assertEqual([c[2] for c in calls], ["otera_ki, 1boy", "1boy"])             # removal accumulates
        self.assertEqual(result[2], "1boy")

    def test_routed_files_are_applied_before_other_loras_whatever_the_tag_order(self):
        with tempfile.TemporaryDirectory() as tmp:
            calls, result = self._run("<lora:a:0.5> 1boy, otera_ki <lora:routed:1>", tmp)
        self.assertEqual([c[0] for c in calls], ["routed", "normal"])
        self.assertEqual(result[:3], ("M+R+a.safetensors", "C", "1boy"))

    def test_triggers_are_removed_from_the_negative_too(self):
        with tempfile.TemporaryDirectory() as tmp:
            _calls, result = self._run("<lora:routed:1> otera_ki, 1boy", tmp, negative="otera_ku, lowres")
        self.assertEqual(result[3], "lowres")

    def test_a_file_that_keeps_its_triggers_keeps_them_in_the_negative(self):
        # packed independent LoRAs (tools/routed_lokr_pack.py in the trainer) were trained with the trigger
        with tempfile.TemporaryDirectory() as tmp:
            _calls, result = self._run("<lora:routed:1> otera_ki, 1boy", tmp, negative="otera_ku, lowres",
                                       routed_meta=_ototo_meta(strip_trigger=False))
        self.assertEqual(result[3], "otera_ku, lowres")

    def setUp(self):
        patcher = mock.patch.object(studio_nodes, "_STACK_ROUTING_NOTED", [True])   # the console note is tested below
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_the_stack_keeps_the_old_rule_and_says_so_once(self):
        with mock.patch.object(studio_nodes, "_STACK_ROUTING_NOTED", []):
            with tempfile.TemporaryDirectory() as tmp:
                with self.assertLogs("ai_studio_forge_parity", level="WARNING") as logs:
                    self._run("<lora:routed:1> otera_ki, 1boy", tmp)
                    self._run("<lora:routed:1> otera_ki, 1boy", tmp)
        self.assertEqual(sum("keeps the old rule" in line for line in logs.output), 1)


class StripHelpersTests(unittest.TestCase):
    def test_strip_triggers_any_line_and_after_separator(self):
        self.assertEqual(rl.strip_triggers("a, otera_ki ||| b, otera_ki", ["otera_ki"]), "a ||| b")
        self.assertEqual(rl.strip_triggers("otera_ki\nx", ["otera_ki"]), "x")
        self.assertEqual(rl.strip_triggers("keep otera_kii", ["otera_ki"]), "keep otera_kii")
        self.assertEqual(rl.strip_triggers("(otera_ki:0.5), lowres", ["otera_ki"]), "lowres")
        # the space after the separator stays when the removed trigger opened that side
        self.assertEqual(rl.strip_triggers("otodoodle, 1girl ||| otera_ku, desc", ["otodoodle", "otera_ku"]),
                         "1girl ||| desc")
        self.assertEqual(rl.route_prompt("x ||| y", rl.parse_spec(_ototo_meta())).text, "x ||| y")

    def test_unrecognized_triggers(self):
        spec = rl.parse_spec(_ototo_meta())
        self.assertEqual(rl.unrecognized_triggers("(otera_ki:1.1), x", spec), [])         # a weight is read now
        self.assertEqual(rl.unrecognized_triggers("[otera_ki], x", spec), ["otera_ki"])
        self.assertEqual(rl.unrecognized_triggers("OTERA_KU, x", spec), ["otera_ku"])
        self.assertEqual(rl.unrecognized_triggers("otera_ki, x", spec), [])
        self.assertEqual(rl.unrecognized_triggers("otera_kii", spec), [])

    def test_only_files_that_strip_their_triggers_add_them_to_the_seen_set(self):
        for strip, want in ((True, {"otera_ka", "otera_ki", "otera_ku", "otodoodle"}), (False, set())):
            with self.subTest(strip=strip), tempfile.TemporaryDirectory() as tmp:
                meta = _ototo_meta(strip_trigger=strip)
                path = str(_routed_file(tmp, meta))
                fake_utils = SimpleNamespace(load_torch_file=lambda p, safe_load, return_metadata: ({}, meta))
                with mock.patch.dict(sys.modules, {"comfy.utils": fake_utils}),                         mock.patch.object(rln, "_SEEN_TRIGGERS", set()) as seen,                         mock.patch.object(rln, "_FILES", rln.OrderedDict()):
                    rln.load_routed(path)
                    self.assertEqual(seen, want)

    def test_seen_triggers_are_removed_from_side_prompts(self):
        with mock.patch.object(rln, "_SEEN_TRIGGERS", {"otera_ki"}):
            self.assertEqual(rln.strip_seen_triggers("otera_ki, close-up"), "close-up")
        with mock.patch.object(rln, "_SEEN_TRIGGERS", set()):
            self.assertEqual(rln.strip_seen_triggers("otera_ki, close-up"), "otera_ki, close-up")


class XyzKeepsOptionsTests(unittest.TestCase):
    def test_strength_column_keeps_era(self):
        from comfy_custom_nodes.ai_studio_forge_parity import xyz_lora

        column = xyz_lora.Column("run-000002", 0.8, "")
        out = xyz_lora._swap_tags("<lora:run:1:era=2.5> 1boy", slt._EXTRA_NET_RE, "run", column)
        self.assertEqual(out, "<lora:run-000002:0.8:era=2.5> 1boy")
        out = xyz_lora._swap_tags("<lora:run:te=0:unet=1> 1boy", slt._EXTRA_NET_RE, "run", column)
        self.assertEqual(out, "<lora:run-000002:0.8> 1boy")


class PlainLoaderRefusesRoutedTests(unittest.TestCase):
    def test_prepare_selected_lora_refuses_a_routed_file(self):
        from comfy_custom_nodes.ai_studio_forge_parity import anima_lora_nodes

        cache = SimpleNamespace(load=lambda name: ({}, _ototo_meta()))
        with self.assertRaises(rl.RoutedLokrError):
            anima_lora_nodes.prepare_selected_lora(object(), "routed.safetensors", cache=cache)


class _FakePatcher:
    def __init__(self, keys, patches=None):
        self.keys = keys
        self.patches = patches or {}
        self.model = SimpleNamespace(state_dict=lambda: {k: SimpleNamespace(shape=s) for k, s in keys.items()})

        self.patches_uuid = object()

    def clone(self):
        twin = _FakePatcher(self.keys, {k: list(v) for k, v in self.patches.items()})
        twin.patches_uuid = self.patches_uuid
        return twin

    def add_patches(self, patches, strength_patch=1.0, strength_model=1.0):
        for key, value in patches.items():
            self.patches.setdefault(key, []).append((strength_patch, value, strength_model, None, None))
        self.patches_uuid = object()
        return list(patches)


@requires_torch
class ApplyRoutedTests(unittest.TestCase):
    """Patch order and base checks with ComfyUI replaced by small fakes (key map, adapter base class)."""

    def setUp(self):
        torch = load_torch()
        golden = _golden()
        dtypes = {"float16": torch.float16, "float32": torch.float32, "bfloat16": torch.bfloat16}
        src = {k: torch.tensor(v["values"], dtype=torch.float32).to(dtypes[v["dtype"]]).reshape(v["shape"])
               for k, v in golden["tensors"].items() if k.startswith("m_full.")}
        # the golden module as the q weight of a two-block file
        self.tensors = {k.replace("m_full.", f"lora_unet_blocks_{b}_q."): v for k, v in src.items() for b in (0, 1)}
        self.spec = _spec()

        class Base:
            def __init__(self, loaded_keys, weights):
                self.loaded_keys, self.weights = loaded_keys, weights

        saved = rln._ADAPTER_CLASS
        rln._ADAPTER_CLASS = None
        self.addCleanup(setattr, rln, "_ADAPTER_CLASS", saved)
        fakes = {"comfy": SimpleNamespace(), "comfy.weight_adapter": SimpleNamespace(),
                 "comfy.weight_adapter.base": SimpleNamespace(WeightAdapterBase=Base)}
        patcher = mock.patch.dict(sys.modules, fakes)
        patcher.start()
        self.addCleanup(patcher.stop)

    def _model(self, blocks):
        keys = {f"diffusion_model.blocks.{b}.q.weight": (8, 12) for b in range(blocks)}
        key_map = {f"lora_unet_blocks_{b}_q": f"diffusion_model.blocks.{b}.q.weight" for b in range(blocks)}
        lora = SimpleNamespace(model_lora_keys_unet=lambda model, to_load: dict(key_map))
        return _FakePatcher(keys), lora

    def test_append_mode_puts_the_routed_patch_last(self):
        model, lora = self._model(2)
        model.patches["diffusion_model.blocks.0.q.weight"] = [(1.0, ("diff", ("before",)), 1.0, None, None)]
        with mock.patch.dict(sys.modules, {"comfy.lora": lora}):
            patched = rln.apply_routed(model, self.tensors, self.spec, ((1, 1.0),), 1.0, first=False)
        entries = patched.patches["diffusion_model.blocks.0.q.weight"]
        self.assertEqual(entries[0][1], ("diff", ("before",)))
        self.assertEqual(type(entries[1][1]).__name__, "RoutedLokrAdapter")

    def test_a_second_routed_file_becomes_a_part_of_the_same_adapter(self):
        torch = load_torch()
        golden = _golden()
        model, lora = self._model(2)
        with mock.patch.dict(sys.modules, {"comfy.lora": lora}):
            one = rln.apply_routed(model, self.tensors, self.spec, ((1, 1.0),), 0.5)
            two = rln.apply_routed(one, self.tensors, self.spec, ((2, 1.0),), 0.25)
        entries = two.patches["diffusion_model.blocks.0.q.weight"]
        self.assertEqual(len(entries), 1)
        self.assertEqual(len(entries[0][1].weights), 2)
        self.assertEqual(len(one.patches["diffusion_model.blocks.0.q.weight"][0][1].weights), 1)   # input untouched
        self.assertIsNot(two.patches_uuid, one.patches_uuid)                                     # weights redone
        w0 = torch.tensor(golden["bases"]["m_full"]["values"], dtype=torch.float32).to(torch.bfloat16)
        out = entries[0][1].calculate_weight(w0.clone(), "k", 1.0, 1.0, None, None, torch.float32)
        d = golden["expected_delta"]["m_full"]
        want = w0.float() + 0.5 * torch.tensor(d["expert1"]) + 0.25 * torch.tensor(d["expert2"])
        torch.testing.assert_close(out, want, rtol=1e-6, atol=1e-6)

    def test_routed_patch_goes_first_even_after_other_loras(self):
        model, lora = self._model(2)
        model.patches["diffusion_model.blocks.0.q.weight"] = [(1.0, ("diff", ("other",)), 1.0, None, None)]
        with mock.patch.dict(sys.modules, {"comfy.lora": lora}):
            patched = rln.apply_routed(model, self.tensors, self.spec, ((1, 1.0),), 0.8)
        entries = patched.patches["diffusion_model.blocks.0.q.weight"]
        self.assertEqual(type(entries[0][1]).__name__, "RoutedLokrAdapter")
        self.assertEqual(entries[1][1], ("diff", ("other",)))
        self.assertEqual(len(model.patches["diffusion_model.blocks.0.q.weight"]), 1)   # the input model untouched

    def test_more_blocks_than_the_file_is_refused(self):
        model, lora = self._model(3)
        with mock.patch.dict(sys.modules, {"comfy.lora": lora}):
            with self.assertRaisesRegex(rl.RoutedLokrError, "3 blocks"):
                rln.apply_routed(model, self.tensors, self.spec, (), 1.0)

    def test_fewer_blocks_than_the_file_is_refused(self):
        model, lora = self._model(1)
        with mock.patch.dict(sys.modules, {"comfy.lora": lora}):
            with self.assertRaises(rl.RoutedLokrError):
                rln.apply_routed(model, self.tensors, self.spec, (), 1.0)

    def test_adapter_math_matches_golden_and_returns_intermediate_dtype(self):
        torch = load_torch()
        golden = _golden()
        model, lora = self._model(2)
        with mock.patch.dict(sys.modules, {"comfy.lora": lora}):
            patched = rln.apply_routed(model, self.tensors, self.spec, ((1, 1.0),), 0.5)
        entry = patched.patches["diffusion_model.blocks.0.q.weight"][0]
        self.assertEqual(entry[0], 1.0)                      # patch strength 1; the part carries 0.5
        adapter = entry[1]
        w0 = torch.tensor(golden["bases"]["m_full"]["values"], dtype=torch.float32).to(torch.bfloat16)
        out = adapter.calculate_weight(w0.clone(), "k", 1.0, 1.0, None, None, torch.float32)
        want = w0.float() + 0.5 * torch.tensor(golden["expected_delta"]["m_full"]["expert1"])
        self.assertEqual(out.dtype, torch.float32)
        torch.testing.assert_close(out, want, rtol=1e-6, atol=1e-6)
        same = adapter.calculate_weight(w0.clone(), "k", 0.0, 1.0, None, None, torch.float32)
        self.assertTrue(torch.equal(same, w0))

    def test_stack_and_node_parts_share_one_adapter_and_survive_a_rebuild(self):
        torch = load_torch()
        golden = _golden()
        model, lora = self._model(2)
        with mock.patch.dict(sys.modules, {"comfy.lora": lora}):
            one = rln.apply_routed(model, self.tensors, self.spec, ((1, 1.0),), 0.5, first=False)
            two = rln.apply_routed(one, self.tensors, self.spec, ((2, 0.5),), 1.0, shared_scale=0.5,
                                   magnitude=(0.5, 1.0))
        adapter = two.patches["diffusion_model.blocks.0.q.weight"][0][1]
        self.assertEqual([len(p) for p in adapter.weights], [4, 5])
        w0 = torch.tensor(golden["bases"]["m_full"]["values"], dtype=torch.float32).to(torch.bfloat16)
        out = adapter.calculate_weight(w0.clone(), "k", 1.0, 1.0, None, None, torch.float32)
        p4, p5 = adapter.weights
        want = w0.float() + 0.5 * rl.effective_delta(w0, *p4[1:], torch) \
            + rl.effective_delta(w0, *p5[1:4], torch, shared_magnitude=0.5, magnitude_factor=1.0)
        torch.testing.assert_close(out, want, rtol=1e-6, atol=1e-6)
        rebuilt = type(adapter)(adapter.loaded_keys, adapter.weights)         # LowVramPatch / prefetch rebuild
        torch.testing.assert_close(rebuilt.calculate_weight(w0.clone(), "k", 1.0, 1.0, None, None, torch.float32), out,
                                   rtol=0, atol=0)

    def test_the_node_magnitude_rule_rides_in_the_part(self):
        torch = load_torch()
        golden = _golden()
        model, lora = self._model(2)
        with mock.patch.dict(sys.modules, {"comfy.lora": lora}):
            patched = rln.apply_routed(model, self.tensors, self.spec, ((1, 0.5),), 1.0, shared_scale=0.5,
                                       magnitude=(0.5, 1.0))
        adapter = patched.patches["diffusion_model.blocks.0.q.weight"][0][1]
        part = adapter.weights[0]
        self.assertEqual(len(part), 5)
        self.assertEqual(part[4], (0.5, 1.0))
        w0 = torch.tensor(golden["bases"]["m_full"]["values"], dtype=torch.float32).to(torch.bfloat16)
        out = adapter.calculate_weight(w0.clone(), "k", 1.0, 1.0, None, None, torch.float32)
        want = w0.float() + rl.effective_delta(w0, part[1], part[2], part[3], torch, shared_magnitude=0.5,
                                               magnitude_factor=1.0)
        torch.testing.assert_close(out, want, rtol=1e-6, atol=1e-6)


# ----------------------------------------------------------------------------------------------- 1.25.0 node rules

_BRACKET = "@na-eun \\(ejdbvaaqup08jfy\\)"


def _artist_meta(triggers=("@A", "@B", "@C", "@D", _BRACKET), **overrides):
    knots = [{"display": i + 1, "expert": i, "label": t, "trigger": t, "axis": "style"} for i, t in enumerate(triggers)]
    return _ototo_meta(triggers=list(triggers), knots=knots, artist="mix", **overrides)


class TriggerTokenTests(unittest.TestCase):
    def test_token_forms(self):
        cases = {
            "@A": ("@A", None), " @A ": ("@A", None), "(@A)": ("@A", None), "(@A:1.2)": ("@A", 1.2),
            "( @A : 1.2 )": ("@A", 1.2), "(@A:.5)": ("@A", 0.5), "(@A:+1.2)": ("@A", 1.2), "(@A:-0.5)": ("@A", -0.5),
            "(@A:abc)": ("@A:abc", None), "(@A:nan)": ("@A:nan", None), "(@A:inf)": ("@A:inf", None),
            "(@A:1.2) x": ("(@A:1.2) x", None), "(@A) (@B)": ("(@A) (@B)", None),
            "(@artist (a:b):1.2)": ("@artist (a:b)", 1.2), "((@A:1.2))": ("(@A:1.2)", None),
        }
        for token, want in cases.items():
            with self.subTest(token=token):
                self.assertEqual(rlw.split_trigger_token(token), want)

    def test_triggers_holding_brackets(self):
        plain = "@na-eun (ejdbvaaqup08jfy)"
        for stored in (_BRACKET, plain):
            lookup = rlw.trigger_lookup([stored, "@A"])
            for token, weight in ((_BRACKET, 1.0), (plain, 1.0), (f"({_BRACKET})", 1.0), (f"({_BRACKET}:1.2)", 1.2),
                                  (f"({plain}:0.5)", 0.5), (f"( {_BRACKET} : 2 )", 2.0)):
                with self.subTest(stored=stored, token=token):
                    self.assertEqual(rlw.match_token(token, lookup), (stored, weight))
            self.assertIsNone(rlw.match_token("@na-eun", lookup))
            self.assertIsNone(rlw.match_token("(@na-eun:1.2)", lookup))

    def test_a_trigger_that_is_itself_in_brackets(self):
        lookup = rlw.trigger_lookup(["(style)", "@A"])
        self.assertEqual(rlw.match_token("(style)", lookup), ("(style)", 1.0))
        self.assertEqual(rlw.match_token("((style):1.2)", lookup), ("(style)", 1.2))
        self.assertEqual(rlw.match_token("(@A)", lookup), ("@A", 1.0))

    def test_escaped_and_plain_spellings_of_one_trigger_are_refused(self):
        with self.assertRaises(rl.RoutedLokrError):
            rl.parse_spec(_artist_meta(triggers=(_BRACKET, "@na-eun (ejdbvaaqup08jfy)", "@C", "@D")))


class NodePromptTests(unittest.TestCase):
    """route_prompt(normalize=False): the weights as written for the node; the stack's default still sums to 1."""

    def setUp(self):
        self.spec = rl.parse_spec(_artist_meta())

    def route(self, prompt, **kw):
        route = rl.route_prompt(prompt, self.spec, normalize=False, **kw)
        return [(e, round(w, 6)) for e, w in route.weights], route.matched, route.text

    def test_bracket_trigger_weight_and_removal(self):
        self.assertEqual(self.route(f"({_BRACKET}:1.2), 1girl"), ([(4, 1.2)], True, "1girl"))
        self.assertEqual(self.route(f"1girl, {_BRACKET}, smile"), ([(4, 1.0)], True, "1girl, smile"))
        self.assertEqual(self.route("(@na-eun (ejdbvaaqup08jfy):0.5), 1girl"), ([(4, 0.5)], True, "1girl"))
        stack = rl.route_prompt(f"({_BRACKET}:1.2), 1girl", self.spec)
        self.assertEqual((stack.weights, stack.text), (((4, 1.0),), "1girl"))
        self.assertEqual(rl.unrecognized_triggers(f"({_BRACKET}:1.2), 1girl", self.spec), [])
        self.assertEqual(rl.unrecognized_triggers("[@na-eun (ejdbvaaqup08jfy)], 1girl", self.spec), [_BRACKET])

    def test_weights_as_written(self):
        self.assertEqual(self.route("(@A:1.5), @B, 1girl"), ([(0, 1.5), (1, 1.0)], True, "1girl"))
        self.assertEqual(self.route("(@A:0.3), (@B:0.2)"), ([(0, 0.3), (1, 0.2)], True, ""))
        self.assertEqual(self.route("@A, @B, @C, @D, 1girl"), ([(0, 1.0), (1, 1.0), (2, 1.0), (3, 1.0)], True, "1girl"))

    def test_repeats_zero_negative_and_order(self):
        for prompt in ("(@A:0.6), (@A:1.2)", "(@A:1.2), (@A:0.6)", "(@A:1.2), (@A:0)", "(@A:0), (@A:1.2)"):
            with self.subTest(prompt=prompt):
                self.assertEqual(self.route(prompt + ", x"), ([(0, 1.2)], True, "x"))
        self.assertEqual(self.route("(@A:0), 1girl"), ([], True, "1girl"))
        self.assertEqual(self.route("(@A:-0.5), 1girl"), ([], True, "1girl"))
        route = rl.route_prompt("(@A:0), (@B:1.0), 1girl", self.spec, normalize=False)
        self.assertEqual((route.expert, route.weights), (1, ((1, 1.0),)))          # the expert that is on, not @A

    def test_unrecognized_warning_word_edges(self):
        spec = rl.parse_spec(_artist_meta(triggers=("@na", "@B")))
        for prompt in ("@na-eun, 1girl", "1girl, @na.v2", "@nab"):
            with self.subTest(prompt=prompt):
                self.assertEqual(rl.unrecognized_triggers(prompt, spec), [])
        for prompt in ("@NA, 1girl", "@na BREAK, 1girl", "[@na], x", "1girl ||| @na", "x:@na"):
            with self.subTest(prompt=prompt):
                self.assertEqual(rl.unrecognized_triggers(prompt, spec), ["@na"])

    def test_no_trigger_unknown_words_and_bad_numbers_keep_the_text(self):
        for prompt in ("1girl, smile", "@base_artist, (@base_artist:1.3), 1girl", "(@A:abc), (@A:nan), (@A:inf), x", ""):
            with self.subTest(prompt=prompt):
                self.assertEqual(self.route(prompt), ([], False, prompt))

    def test_separator_and_strip_off(self):
        self.assertEqual(self.route("(@A:0.5), x ||| @B"), ([(0, 0.5)], True, "x ||| @B"))
        self.assertEqual(self.route("x ||| (@B:2)"), ([], False, "x ||| (@B:2)"))
        spec = rl.parse_spec(_artist_meta(strip_trigger=False))
        route = rl.route_prompt("(@A:0.5), 1girl", spec, normalize=False)
        self.assertEqual((route.weights, route.text), (((0, 0.5),), "(@A:0.5), 1girl"))


class CapTests(unittest.TestCase):
    """resolve_weights: the cap table of the 11-30 spec (norm_limit 1 unless noted)."""

    def coefs(self, weights, mode, limit=1.0, matched=True):
        got = rlw.resolve_weights(weights, matched=matched, norm_mode=mode, norm_limit=limit)
        return [round(c, 3) for _e, c in got.coefs], round(got.shared, 3), round(got.magnitude_factor, 6)

    def test_table(self):
        rows = [   # weights, l2, l1, off
            ([1.0], [1.0], [1.0], [1.0]),
            ([0.5], [0.5], [0.5], [0.5]),
            ([1.5], [1.0], [1.0], [1.5]),
            ([1.5, 1.0], [0.832, 0.555], [0.6, 0.4], [1.5, 1.0]),
            ([1.0] * 4, [0.5] * 4, [0.25] * 4, [1.0] * 4),
            ([0.3, 0.2], [0.3, 0.2], [0.3, 0.2], [0.3, 0.2]),
            ([], [], [], []),
        ]
        for weights, *wants in rows:
            pairs = list(enumerate(weights))
            for mode, want in zip(("l2", "l1", "off"), wants):
                with self.subTest(weights=weights, mode=mode):
                    self.assertEqual(self.coefs(pairs, mode)[0], want)

    def test_a_higher_limit(self):
        self.assertEqual(self.coefs([(0, 1.5)], "l2", 1.5)[0], [1.5])
        self.assertEqual(self.coefs(list(enumerate([1.0] * 4)), "l2", 1.5)[0], [0.75] * 4)
        self.assertEqual(self.coefs(list(enumerate([1.0] * 4)), "l1", 2.0)[0], [0.5] * 4)
        capped = rlw.resolve_weights([(0, 1.5), (1, 1.0)], matched=True, norm_mode="l2", norm_limit=1.0)
        self.assertTrue(capped.capped)
        self.assertAlmostEqual(capped.coefs[0][1] / capped.coefs[1][1], 1.5)        # the ratio is kept

    def test_huge_weights_do_not_overflow(self):
        self.assertEqual(rlw.cap_weights([(0, 1e200)], "l2", 1.0), (((0, 1.0),), True))
        coefs, capped = rlw.cap_weights([(0, 1e308), (1, 1e308)], "l1", 1.0)
        self.assertTrue(capped)
        self.assertEqual([round(c, 6) for _e, c in coefs], [0.5, 0.5])
        coefs, _ = rlw.cap_weights([(0, 1e200), (1, 1.0)], "l2", 1.0)
        self.assertEqual([round(c, 6) for _e, c in coefs], [1.0, 0.0])
        self.assertFalse(rlw.resolve_weights([(0, 1e200)], matched=True).off)

    def test_automatic_shared_strength(self):
        self.assertEqual(self.coefs([], "l2", matched=False)[1:], (1.0, 1.0))          # no trigger: shared only
        off = rlw.resolve_weights([], matched=True, norm_mode="l2")
        self.assertEqual((off.coefs, off.shared, off.off), ((), 0.0, True))           # (@A:0): the LoRA is off
        self.assertEqual(self.coefs([(0, 0.5)], "l2")[1], 0.5)
        self.assertEqual(self.coefs([(0, 0.3), (1, 0.2)], "l2")[1], 0.5)
        self.assertEqual(self.coefs(list(enumerate([1.0] * 4)), "l2")[1], 1.0)         # sum 2 > 1

    def test_fixed_and_manual_shared_strength(self):
        for weights, matched in (([(0, 0.5)], True), ([], True), ([], False)):
            with self.subTest(weights=weights, matched=matched):
                fixed = rlw.resolve_weights(weights, matched=matched, shared_mode="fixed_1")
                self.assertEqual(fixed.shared, 1.0)
                manual = rlw.resolve_weights(weights, matched=matched, shared_mode="manual", shared_strength=0.3)
                self.assertEqual(manual.shared, 0.3)
        self.assertFalse(rlw.resolve_weights([], matched=True, shared_mode="fixed_1").off)

    def test_magnitude_factor_keeps_the_magnitude_mix_at_most_one(self):
        for weights, mode, total in (([(0, 0.5)], "l2", 0.5), ([(0, 0.3), (1, 0.2)], "l1", 0.5),
                                     (list(enumerate([1.0] * 4)), "l2", 1.0), (list(enumerate([1.0] * 4)), "off", 1.0),
                                     ([(0, 1.5), (1, 1.0)], "l2", 1.0)):
            with self.subTest(weights=weights, mode=mode):
                got = rlw.resolve_weights(weights, matched=True, norm_mode=mode)
                self.assertAlmostEqual(sum(c * got.magnitude_factor for _e, c in got.coefs), total)

    def test_the_total_is_added_left_to_right(self):
        # 12-12 ruling: the same floats on Python 3.11, 3.13 and routed_plan.js — Python 3.12+'s sum() is compensated
        # (0.3 and 1.0999999999999999 here), so the module adds in a plain loop like the JS twin
        three = rlw.resolve_weights([(0, 0.05), (1, 0.1), (2, 0.15)], matched=True)
        self.assertEqual(three.shared, 0.30000000000000004)
        self.assertEqual(rlw.resolve_weights([(0, 0.05), (1, 0.1), (2, 0.95)], matched=True).magnitude_factor, 1 / 1.1)

    def test_no_version_dependent_float_builtins(self):
        """No builtin sum() (compensated from Python 3.12) and no ** (the C pow(), not the exact square on Windows)."""
        import ast
        import inspect
        for module in (rlw, __import__("comfy_custom_nodes.ai_studio_forge_parity.studio_routed", fromlist=["x"])):
            tree = ast.parse(inspect.getsource(module))
            with self.subTest(module=module.__name__):
                self.assertFalse([n.lineno for n in ast.walk(tree) if isinstance(n, ast.Call)
                                  and isinstance(n.func, ast.Name) and n.func.id == "sum"])
                self.assertFalse([n.lineno for n in ast.walk(tree) if isinstance(n, ast.BinOp) and isinstance(n.op, ast.Pow)])

    def test_bad_settings(self):
        for kw in ({"norm_mode": "softmax"}, {"norm_limit": 0.0}, {"norm_limit": float("nan")}, {"shared_mode": "half"},
                   {"shared_mode": "manual", "shared_strength": -1.0}):
            with self.subTest(kw=kw):
                with self.assertRaises(ValueError):
                    rlw.resolve_weights([(0, 1.0)], matched=True, **kw)

    def test_selection_line(self):
        triggers = ("@A", "@B")

        def line(weights, matched=True, mode="l2", source="trigger", **kw):
            got = rlw.resolve_weights(weights, matched=matched, norm_mode=mode, **kw)
            return rlw.describe_resolved(triggers, source, weights, got, matched=matched, norm_mode=mode, norm_limit=1.0)

        self.assertEqual(line([(0, 1.5), (1, 1.0)]), "trigger | l2<=1.0 | shared=1.00 | @A:1.50->0.83, @B:1.00->0.55")
        self.assertEqual(line([(0, 1.001)]), "trigger | l2<=1.0 | shared=1.00 | @A:1.00")   # no arrow between equal numbers
        self.assertEqual(line([(0, 0.3), (1, 0.2)], mode="off"), "trigger | off | shared=0.50 | @A:0.30, @B:0.20")
        self.assertEqual(line([], matched=False), "shared only (no trigger) | shared=1.00")
        self.assertEqual(line([], matched=False, source="shared only"), "shared only | shared=1.00")
        self.assertEqual(line([]), "disabled (all <= 0) | shared=0.00")
        self.assertEqual(line([], shared_mode="fixed_1"), "no expert (all <= 0) | shared=1.00")


@requires_torch
class NodeMagnitudeTests(unittest.TestCase):
    """effective_delta with the node's magnitude rule, on small fp32 tensors (4x4, LoRA rank 2)."""

    def setUp(self):
        torch = self.torch = load_torch()
        gen = torch.Generator().manual_seed(7)

        def lora():
            return ("lora", 1.0, (torch.randn(4, 2, generator=gen) * 0.2,), (torch.randn(2, 4, generator=gen) * 0.2,))

        self.w0 = torch.randn(4, 4, generator=gen)
        self.shared = lora()
        self.experts = [lora() for _ in range(4)]
        base = torch.linalg.vector_norm(self.w0, dim=1, keepdim=True)
        self.m_s = base * 1.1
        self.rows = [base * (0.05 * (i + 1)) * (-1) ** i for i in range(4)]

    def delta(self, coefs, alpha=1.0, factor=1.0, shared_magnitude="alpha"):
        shared = (self.shared[0], self.shared[1] * alpha, *self.shared[2:])
        experts = [(c, self.experts[e], self.rows[e]) for e, c in coefs]
        mag = alpha if shared_magnitude == "alpha" else shared_magnitude
        return rl.effective_delta(self.w0, shared, experts, self.m_s, self.torch, shared_magnitude=mag,
                                  magnitude_factor=factor)

    def norms(self, delta):
        return self.torch.linalg.vector_norm(self.w0 + delta, dim=1, keepdim=True)

    def test_one_trigger_at_one_is_the_trained_formula(self):
        torch = self.torch
        got = self.delta([(0, 1.0)])
        old = rl.effective_delta(self.w0, self.shared, [(1.0, self.experts[0], self.rows[0])], self.m_s, torch)
        torch.testing.assert_close(got, old, rtol=0, atol=0)
        v = self.w0 + rl.branch_delta(self.shared, (4, 4), torch, "cpu") + rl.branch_delta(self.experts[0], (4, 4), torch, "cpu")
        want = v * ((self.m_s + self.rows[0]) / (torch.linalg.vector_norm(v, dim=1, keepdim=True) + torch.finfo(torch.float32).eps)) - self.w0
        torch.testing.assert_close(got, want, rtol=1e-6, atol=1e-6)

    def test_nothing_selected_and_no_shared_is_the_base_weight(self):
        self.torch.testing.assert_close(self.delta([], alpha=0.0), self.torch.zeros(4, 4), rtol=0, atol=1e-5)

    def test_half_strength_moves_the_magnitude_half_way(self):
        torch = self.torch
        base = torch.linalg.vector_norm(self.w0, dim=1, keepdim=True)
        want = base + 0.5 * (self.m_s - base) + 0.5 * self.rows[0]
        torch.testing.assert_close(self.norms(self.delta([(0, 0.5)], alpha=0.5)), want, rtol=1e-5, atol=1e-5)
        manual = self.delta([(0, 0.5)], alpha=0.0)                          # manual shared 0: base norm + experts
        torch.testing.assert_close(self.norms(manual), base + 0.5 * self.rows[0], rtol=1e-5, atol=1e-5)

    def test_blends_over_one_keep_the_magnitude_between_the_experts(self):
        torch = self.torch
        trained = torch.cat([self.m_s + r for r in self.rows], dim=1)
        low, high = trained.min(dim=1, keepdim=True).values, trained.max(dim=1, keepdim=True).values
        for mode in ("l2", "off"):
            got = rlw.resolve_weights(list(enumerate([1.0] * 4)), matched=True, norm_mode=mode)
            with self.subTest(mode=mode):
                norms = self.norms(self.delta(got.coefs, alpha=got.shared, factor=got.magnitude_factor))
                self.assertTrue(bool(((norms >= low - 1e-5) & (norms <= high + 1e-5)).all()))

    def test_a_negative_trained_magnitude_flips_the_row_like_the_trainer(self):
        # DoRA training leaves some magnitudes negative (adaLN modulation rows); trainer and LyCORIS use them as they are
        torch = self.torch
        self.rows = [-(self.m_s * 3) for _ in self.rows]          # m = -2 * m_s
        delta = self.delta([(0, 1.0)])
        v = self.w0 + rl.branch_delta(self.shared, (4, 4), torch, "cpu") + rl.branch_delta(self.experts[0], (4, 4), torch, "cpu")
        want = v * ((self.m_s + self.rows[0]) / (torch.linalg.vector_norm(v, dim=1, keepdim=True) + torch.finfo(torch.float32).eps)) - self.w0
        torch.testing.assert_close(delta, want, rtol=1e-6, atol=1e-6)
        torch.testing.assert_close(self.norms(delta), 2 * self.m_s, rtol=1e-5, atol=1e-5)
        self.assertTrue(bool((torch.sign(self.w0 + delta) == -torch.sign(v)).all()))

    def test_a_zero_magnitude_zeroes_the_row(self):
        self.rows = [-self.m_s for _ in self.rows]
        self.torch.testing.assert_close(self.norms(self.delta([(0, 1.0)])), self.torch.zeros(4, 1), rtol=0, atol=1e-6)

    def test_a_damaged_magnitude_is_refused(self):
        torch = self.torch
        spec = rl.parse_spec(_ototo_meta())
        tensors = {}
        for branch in ("shared", *(f"experts.{e}" for e in range(4))):
            tensors[f"m.{branch}.lora_up.weight"] = torch.zeros(4, 2)
            tensors[f"m.{branch}.lora_down.weight"] = torch.zeros(2, 4)
        tensors["m.expert_dora_delta"] = torch.zeros(4, 4, 1)
        tensors["m.dora_scale"] = torch.ones(4, 1)
        rl.module_plan(tensors, "m", spec, [(0, 1.0)])
        for bad in (float("nan"), float("-inf")):
            tensors["m.dora_scale"] = torch.full((4, 1), bad)
            with self.subTest(bad=bad), self.assertRaises(rl.RoutedLokrError):
                rl.module_plan(tensors, "m", spec, [(0, 1.0)])


class NodeRouteTests(unittest.TestCase):
    """route_and_apply with norm_mode (the node): coefficients, shared factor, magnitude rule and the selection line."""

    def setUp(self):
        self.spec = rl.parse_spec(_ototo_meta())
        self.files = _FakeSpecFiles(self.spec)
        self.calls = []

        def fake_apply(model, tensors, spec, weights, strength, metadata=None, first=True, shared_scale=1.0,
                       magnitude=None):
            self.calls.append(([(e, round(c, 4)) for e, c in weights], round(shared_scale, 4),
                               None if magnitude is None else tuple(round(v, 4) for v in magnitude)))
            return f"{model}+routed"

        patcher = mock.patch.object(rln, "apply_routed", side_effect=fake_apply)
        patcher.start()
        self.addCleanup(patcher.stop)

    def run_node(self, text, **kw):
        kw.setdefault("norm_mode", "l2")
        return rln.route_and_apply("M", "x.safetensors", text, 1.0, files=self.files, **kw)

    def test_one_weighted_trigger_is_that_strength(self):
        result = self.run_node("(otera_ki:0.5), 1boy")
        self.assertEqual(self.calls, [([(1, 0.5)], 0.5, (0.5, 1.0))])
        self.assertEqual((result.model, result.text), ("M+routed", "1boy"))
        self.assertIn("shared=0.50", result.description)

    def test_a_trigger_at_one_is_the_trained_file(self):
        self.run_node("otera_ki, 1boy")
        self.assertEqual(self.calls, [([(1, 1.0)], 1.0, None)])

    def test_blend_over_the_cap(self):
        with self.assertLogs("ai_studio_forge_parity", level="WARNING"):
            result = self.run_node("(otera_ka:1.5), otera_ki, 1boy")
        self.assertEqual(self.calls, [([(0, 0.8321), (1, 0.5547)], 1.0, (1.0, round(1 / (0.83205 + 0.5547), 4)))])
        self.assertIn("otera_ka:1.50->0.83", result.description)

    def test_all_zero_turns_the_lora_off_and_no_trigger_is_shared_only(self):
        result = self.run_node("(otera_ka:0), 1boy")
        self.assertEqual((self.calls, result.model, result.text), ([], "M", "1boy"))
        self.assertTrue(result.description.startswith("disabled"))
        self.run_node("1boy")
        self.assertEqual(self.calls, [([], 1.0, None)])

    def test_explicit_selections(self):
        self.run_node("1boy", position=2.5)
        self.run_node("1boy", expert=-1)
        self.run_node("1boy", expert=3, norm_limit=0.5)
        self.assertEqual(self.calls, [([(1, 0.5), (2, 0.5)], 1.0, None), ([], 1.0, None), ([(3, 0.5)], 0.5, (0.5, 1.0))])

    def test_text_after_the_separator_stays_as_written_like_the_trainer(self):
        with self.assertLogs("ai_studio_forge_parity", level="WARNING") as logs:     # written where it routes nothing
            result = self.run_node("(otera_ka:0.5), x ||| otera_ki, y")
            self.assertEqual((self.calls[0][0], result.text), ([(0, 0.5)], "x ||| otera_ki, y"))
            result = self.run_node("x ||| (otera_ki:2)")
            self.assertEqual(result.text, "x ||| (otera_ki:2)")
        self.assertTrue(all("otera_ki" in line for line in logs.output if "does not select" in line))
        self.assertEqual(self.run_node("1boy, otera_ki\notera_ki, smile").text, "1boy\nsmile")

    def test_the_files_own_separator(self):
        spec = rl.parse_spec(_ototo_meta(separator=":::"))
        files = _FakeSpecFiles(spec)
        node = rln.route_and_apply("M", "x.safetensors", "1boy, (otera_ka:0.5) ::: caption", 1.0, files=files,
                                   norm_mode="l2")
        self.assertEqual(node.text, "1boy ::: caption")
        with mock.patch.object(rln, "apply_routed", side_effect=lambda model, *a, **k: model),                 self.assertLogs("ai_studio_forge_parity", level="WARNING"):
            stack = rln.route_and_apply("M", "x.safetensors", "1boy, otera_ka ::: caption, otera_ki", 1.0, files=files)
        self.assertEqual(stack.text, "1boy ::: caption")                                # the stack strips both sides

    def test_strip_off_keeps_the_text(self):
        files = _FakeSpecFiles(rl.parse_spec(_ototo_meta(strip_trigger=False)))
        result = rln.route_and_apply("M", "x.safetensors", "(otera_ka:0.5), 1boy", 1.0, files=files, norm_mode="l2")
        self.assertEqual((self.calls, result.text), ([([(0, 0.5)], 0.5, (0.5, 1.0))], "(otera_ka:0.5), 1boy"))

    def test_manual_shared_zero_without_a_trigger_applies_nothing(self):
        result = self.run_node("1boy", shared_mode="manual", shared_strength=0.0)
        self.assertEqual((self.calls, result.model), ([], "M"))

    def test_shared_modes(self):
        self.run_node("(otera_ki:0.5), 1boy", shared_mode="fixed_1")
        self.run_node("(otera_ki:0.5), 1boy", shared_mode="manual", shared_strength=0.25)
        self.assertEqual(self.calls, [([(1, 0.5)], 1.0, None), ([(1, 0.5)], 0.25, (0.25, 1.0))])

    def test_the_node_passes_its_widgets(self):
        seen = {}

        def fake_route(model, path, text, strength, **kw):
            seen.update(kw)
            return rln.RoutedResult(model, text, "sel")

        node = rln.AIStudioRoutedLora()
        with mock.patch.object(rln, "lora_path", return_value="x.safetensors"), \
                mock.patch.object(rln, "routed_spec", return_value=self.spec), \
                mock.patch.object(rln, "route_and_apply", side_effect=fake_route):
            node.apply("M", "x", 1.0, "trigger in text", 0, 1.0, "otera_ki", 0.7, "l1", 1.5, "manual")
            self.assertEqual(seen, {"norm_mode": "l1", "norm_limit": 1.5, "shared_mode": "manual", "shared_strength": 0.7})
            seen.clear()
            node.apply("M", "x", 1.0, "trigger in text", 0, 1.0, "otera_ki")          # an old workflow: defaults
            self.assertEqual(seen, {"norm_mode": "l2", "norm_limit": 1.0, "shared_mode": "auto", "shared_strength": 1.0})

    def test_new_widgets_come_after_the_old_ones(self):
        types = rln.AIStudioRoutedLora.INPUT_TYPES()
        self.assertEqual(list(types["required"]), ["model", "lora_name", "strength", "mode", "expert_index",
                                                   "era_position", "text"])
        self.assertEqual(list(types["optional"]), ["shared_strength", "norm_mode", "norm_limit", "shared_mode"])
        self.assertEqual(types["optional"]["norm_mode"][0], ["l2", "l1", "off"])
        self.assertEqual(types["optional"]["shared_mode"][0], ["auto", "fixed_1", "manual"])
        limit = types["optional"]["norm_limit"][1]
        self.assertEqual((limit["default"], limit["min"], limit["max"], limit["step"]), (1.0, 0.05, 4.0, 0.05))
        strength = types["required"]["strength"][1]
        self.assertEqual((strength["min"], strength["max"]), (-4.0, 4.0))


class StackCardTests(unittest.TestCase):
    """AIStudioLoraStack: ``rc=1`` tags go to apply_card with the panel's numbers; other tags keep today's path."""

    def setUp(self):
        patcher = mock.patch.object(studio_nodes, "_STACK_ROUTING_NOTED", [True])
        patcher.start()
        self.addCleanup(patcher.stop)

    def _run(self, positive, tmp, negative="", metas=None):
        metas = metas or {"routed": _ototo_meta(), "twin": _ototo_meta()}
        files = {f"{n}.safetensors": str(_routed_file(tmp, m, f"{n}.safetensors")) for n, m in metas.items()}
        node = studio_nodes.AIStudioLoraStack()
        calls = []
        node._loader = SimpleNamespace(load_lora=lambda model, clip, name, sm, sc: (model, clip))
        folder = SimpleNamespace(get_filename_list=lambda kind: list(files),
                                 get_full_path=lambda kind, name: files.get(name))

        def fake_card(model, path, text, strength, card, *, keep=frozenset(), files=None):
            name = Path(path).name
            spec = rln.routed_spec(path)
            calls.append(("card", name, strength, card, text, keep))
            drop = [t for t in spec.triggers if t not in keep] if spec.strip_trigger else []
            return rln.RoutedResult(model + "+C", rl.strip_triggers(text, drop, spec.separator), "x")

        def fake_route(model, path, text, strength, **kw):
            calls.append(("route", Path(path).name, text, kw.get("route_text")))
            spec = rln.routed_spec(path)
            drop = [t for t in spec.triggers if t not in kw.get("keep", ())] if spec.strip_trigger else []
            return rln.RoutedResult(model + "+R", rl.strip_triggers(text, drop, spec.separator), "x")

        with mock.patch.dict(sys.modules, {"folder_paths": folder}), \
                mock.patch.object(rln, "apply_card", side_effect=fake_card), \
                mock.patch.object(rln, "route_and_apply", side_effect=fake_route):
            result = node.apply("M", "C", positive, negative)
        return calls, result

    def test_card_tag_goes_to_apply_card_and_ignores_the_prompt_trigger(self):
        from comfy_custom_nodes.ai_studio_forge_parity.studio_routed import CardOptions

        with tempfile.TemporaryDirectory() as tmp:
            calls, result = self._run("<lora:routed:1:rc=1:sh=1:mf=1:e1=1> otera_ka, 1boy", tmp)
        self.assertEqual(len(calls), 1)
        self.assertEqual(calls[0][:4], ("card", "routed.safetensors", 1.0, CardOptions(((1, 1.0),), 1.0, 1.0)))
        self.assertEqual(result[2], "1boy")

    def test_a_tag_without_rc_takes_the_old_path(self):
        with tempfile.TemporaryDirectory() as tmp:
            calls, _ = self._run("<lora:routed:1> otera_ka, 1boy", tmp)
        self.assertEqual(calls, [("route", "routed.safetensors", "otera_ka, 1boy", "otera_ka, 1boy")])

    def test_a_trigger_a_packed_card_file_uses_survives_in_both_prompts(self):
        packed = _ototo_meta(strip_trigger=False)
        with tempfile.TemporaryDirectory() as tmp:
            calls, result = self._run(
                "<lora:routed:1:rc=1:e0=1> <lora:twin:1:rc=1:e0=1:e1=0.5> otera_ka, otera_ki, 1boy", tmp,
                negative="otera_ka, otera_ki, lowres", metas={"routed": packed, "twin": _ototo_meta()})
        self.assertEqual(calls[0][5], frozenset({"otera_ka"}))
        self.assertEqual(calls[1][5], frozenset({"otera_ka"}))
        self.assertEqual(result[2], "otera_ka, 1boy")
        self.assertEqual(result[3], "otera_ka, lowres")

    def test_a_card_files_packed_trigger_survives_an_old_path_routed_tag(self):
        packed = _ototo_meta(strip_trigger=False)
        with tempfile.TemporaryDirectory() as tmp:
            calls, result = self._run(
                "<lora:routed:1:rc=1:e0=1> <lora:twin:1> otera_ka, otera_ki, 1boy", tmp,
                negative="otera_ka, otera_ki, lowres", metas={"routed": packed, "twin": _ototo_meta()})
        self.assertEqual([c[0] for c in calls], ["card", "route"])
        self.assertEqual(result[2], "otera_ka, 1boy")
        self.assertEqual(result[3], "otera_ka, lowres")

    def test_malformed_card_tag_is_an_error_naming_the_tag(self):
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaisesRegex(rl.RoutedLokrError, "routed"):
                self._run("<lora:routed:1:rc=1:e0=lots> 1boy", tmp)


class ApplyCardTests(unittest.TestCase):
    def _loaded(self, tmp, meta):
        path = str(_routed_file(tmp, meta))
        fake_utils = SimpleNamespace(load_torch_file=lambda p, safe_load, return_metadata: ({}, meta))
        return path, fake_utils

    def test_expert_out_of_range_is_an_error(self):
        from comfy_custom_nodes.ai_studio_forge_parity.studio_routed import CardOptions

        with tempfile.TemporaryDirectory() as tmp:
            path, utils = self._loaded(tmp, _ototo_meta())
            with mock.patch.dict(sys.modules, {"comfy.utils": utils}), \
                    mock.patch.object(rln, "_SEEN_TRIGGERS", set()), mock.patch.object(rln, "_FILES", rln.OrderedDict()):
                with self.assertRaises(rl.RoutedLokrError):
                    rln.apply_card("M", path, "1boy", 1.0, CardOptions(((9, 1.0),), 1.0, 1.0))

    def test_card_path_applies_the_panels_numbers_and_leaves_the_seen_set_alone(self):
        from comfy_custom_nodes.ai_studio_forge_parity.studio_routed import CardOptions

        card = CardOptions(((1, 0.5),), 0.8, 0.7)
        with tempfile.TemporaryDirectory() as tmp:
            path, utils = self._loaded(tmp, _ototo_meta())
            with mock.patch.dict(sys.modules, {"comfy.utils": utils}), \
                    mock.patch.object(rln, "_SEEN_TRIGGERS", set()) as seen, \
                    mock.patch.object(rln, "_FILES", rln.OrderedDict()), \
                    mock.patch.object(rln, "apply_routed", return_value="P") as applied:
                out = rln.apply_card("M", path, "otera_ki, otera_ka, 1boy", 0.9, card, keep=frozenset({"otera_ka"}))
            self.assertEqual(seen, set())
        self.assertEqual((out.model, out.text), ("P", "otera_ka, 1boy"))
        args, kwargs = applied.call_args
        self.assertEqual(args[3:5], (((1, 0.5),), 0.9))
        self.assertEqual((kwargs["first"], kwargs["shared_scale"], kwargs["magnitude"]), (False, 0.8, (0.8, 0.7)))

    def test_a_card_load_then_a_normal_load_still_registers_the_triggers(self):
        with tempfile.TemporaryDirectory() as tmp:
            path, utils = self._loaded(tmp, _ototo_meta())
            with mock.patch.dict(sys.modules, {"comfy.utils": utils}),                     mock.patch.object(rln, "_SEEN_TRIGGERS", set()) as seen,                     mock.patch.object(rln, "_FILES", rln.OrderedDict()):
                rln.load_routed(path, register_triggers=False)
                self.assertEqual(seen, set())
                rln.load_routed(path)                      # cache hit
                self.assertEqual(seen, {"otera_ka", "otera_ki", "otera_ku", "otodoodle"})


if __name__ == "__main__":
    unittest.main()
