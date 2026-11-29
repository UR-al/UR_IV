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

    def _run(self, positive, tmp, negative="", extra_files=("a.safetensors",)):
        files = {
            "routed.safetensors": str(_routed_file(tmp, _ototo_meta())),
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


if __name__ == "__main__":
    unittest.main()
