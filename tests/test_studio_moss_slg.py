"""MOSS-Image's skip-layer guidance (pack 1.31.0): which blocks (22, 24, 26), in the negative's pass alone or as standard
SLG with a pass of its own, from the panel's state to the MODEL, the image's text and back."""
import unittest
from unittest import mock

from comfy_custom_nodes.ai_studio_forge_parity import studio_infotext
from comfy_custom_nodes.ai_studio_forge_parity import studio_model_nodes as nodes
from comfy_custom_nodes.ai_studio_forge_parity import studio_moss_slg as slg
from comfy_custom_nodes.ai_studio_forge_parity import studio_state as ss
from comfy_custom_nodes.ai_studio_forge_parity.studio_infotext_read import parse_infotext
from tests.test_studio_model_nodes import FakeMossModel, Rows, _dit_patches

MOSS = "moss_image_sft.safetensors"
OFFICIAL = {"mode": "uncond", "layers": [22], "scale": 3.0, "start": 0.01, "end": 1.0}


class MossSlgStateTests(unittest.TestCase):
    def test_the_default_is_openmoss_recommendation_with_its_standard_slg_numbers_ready(self):
        self.assertEqual(ss.DEFAULT_STATE["moss_slg"], OFFICIAL)
        self.assertEqual(ss.normalize_state({})["moss_slg"], OFFICIAL)  # a panel saved before 1.31.0 runs as it did
        self.assertIsNot(ss.normalize_state({})["moss_slg"]["layers"], ss.DEFAULT_STATE["moss_slg"]["layers"])

    def test_layers_are_the_three_the_guide_names_in_order_and_never_none(self):
        layers = lambda value: ss.normalize_state({"moss_slg": {"layers": value}})["moss_slg"]["layers"]
        self.assertEqual(layers([26, 22, 24, 22]), [22, 24, 26])
        self.assertEqual(layers([24]), [24])
        for bad in ([], None, "24", 24, [7, True, "22", 24.5], {}):
            with self.subTest(bad=bad):
                self.assertEqual(layers(bad), [22])

    def test_the_numbers_are_clamped_and_a_reversed_window_is_turned_round(self):
        got = ss.normalize_state({"moss_slg": {"mode": "standard", "scale": 99, "start": 0.8, "end": 0.2, "x": 1}})["moss_slg"]
        self.assertEqual(got, {"mode": "standard", "layers": [22], "scale": 10.0, "start": 0.2, "end": 0.8})
        got = ss.normalize_state({"moss_slg": {"mode": "??", "scale": "no", "start": None, "end": True}})["moss_slg"]
        self.assertEqual(got, OFFICIAL)
        self.assertEqual(ss.normalize_state({"moss_slg": "bad"})["moss_slg"], OFFICIAL)


class MossSlgInfotextTests(unittest.TestCase):
    def _text(self, **raw):
        return studio_infotext.build_infotext(ss.normalize_state({"prompt": "x", "unet": MOSS, **raw}), seed=1)

    def _back(self, **raw):
        return parse_infotext(self._text(**raw))["settings"]

    def test_the_official_setting_is_written_as_before(self):
        self.assertIn("MOSS layer skip: 22", self._text())
        self.assertNotIn("MOSS SLG", self._text())

    def test_several_layers_are_named_and_come_back(self):
        raw = {"moss_slg": {"layers": [22, 26]}}
        self.assertIn('MOSS layer skip: "22, 26"', self._text(**raw))
        back = self._back(**raw)
        self.assertIs(back["moss_layer_skip"], True)
        self.assertEqual(back["moss_slg"], {"mode": "uncond", "layers": [22, 26]})

    def test_standard_slg_writes_its_own_keys_and_comes_back(self):
        raw = {"moss_slg": {"mode": "standard", "layers": [22, 24], "scale": 2.5, "start": 0.05, "end": 0.9}}
        text = self._text(**raw)
        self.assertNotIn("MOSS layer skip", text)  # the negative ran every block
        self.assertIn('MOSS SLG layers: "22, 24", MOSS SLG scale: 2.5, MOSS SLG range: 0.05-0.9', text)
        back = self._back(**raw)
        self.assertIs(back["moss_layer_skip"], True)
        self.assertEqual(back["moss_slg"], {"mode": "standard", "layers": [22, 24], "scale": 2.5, "start": 0.05, "end": 0.9})

    def test_off_or_another_family_writes_neither(self):
        standard = {"mode": "standard"}
        for raw in ({"moss_layer_skip": False, "moss_slg": standard}, {"unet": "anima.safetensors", "moss_slg": standard}):
            with self.subTest(raw=raw):
                self.assertNotIn("MOSS", self._text(**raw).split("\n")[-1].replace("Model: moss_image_sft", ""))
        back = self._back(moss_layer_skip=False, moss_slg=standard)
        self.assertIs(back["moss_layer_skip"], False)
        self.assertNotIn("moss_slg", back)  # the panel's own numbers stay

    def test_a_scale_of_zero_ran_no_guidance_and_says_so(self):
        text = self._text(moss_slg={"mode": "standard", "scale": 0})
        self.assertNotIn("MOSS SLG", text)
        self.assertIs(parse_infotext(text)["settings"]["moss_layer_skip"], False)

    def test_a_broken_text_brings_no_setting_that_fails(self):
        line = "x\nSteps: 50, Model: MOSS-Image, MOSS SLG layers: 7, MOSS SLG scale: nan, MOSS SLG range: zz"
        back = parse_infotext(line)["settings"]
        self.assertEqual(ss.normalize_state({"moss_slg": back["moss_slg"]})["moss_slg"], {**OFFICIAL, "mode": "standard"})


class MossLayersNodeTests(unittest.TestCase):
    def test_the_new_inputs_come_after_the_two_switches_and_default_to_what_a_saved_graph_ran(self):
        optional = nodes.AIStudioMossStream.INPUT_TYPES()["optional"]
        self.assertEqual(list(optional), ["stream", "layer_skip", "skip_layers", "slg_mode", "slg_scale", "slg_start", "slg_end",
                                          "spectrum", "spectrum_flex"])
        self.assertEqual(optional["skip_layers"][1]["default"], "22")
        self.assertEqual((optional["slg_mode"][0], optional["slg_mode"][1]["default"]), (["uncond", "standard"], "uncond"))
        self.assertEqual([optional[key][1]["default"] for key in ("slg_scale", "slg_start", "slg_end")], [3.0, 0.01, 1.0])

    def test_the_node_says_that_layer_skip_is_the_switch_of_both_ways(self):
        """Wired by hand, slg_mode=standard with layer_skip at its default (off, for old graphs) does nothing."""
        optional = nodes.AIStudioMossStream.INPUT_TYPES()["optional"]
        self.assertIn("slg_mode", optional["layer_skip"][1]["tooltip"])
        self.assertIn("layer_skip", optional["slg_mode"][1]["tooltip"])
        model = FakeMossModel()
        self.assertIs(nodes.AIStudioMossStream().patch(model, stream=False, slg_mode="standard")[0], model)

    def _patch(self, model=None, **inputs):
        model = model or FakeMossModel()
        return model, nodes.AIStudioMossStream().patch(model, stream=False, layer_skip=True, **inputs)[0]

    def test_every_named_layer_is_left_out_of_the_negative(self):
        _, patched = self._patch(skip_layers="22, 24, 26")
        self.assertEqual(sorted(_dit_patches(patched)), [("single_block", 22), ("single_block", 24), ("single_block", 26)])
        self.assertEqual(patched.post_cfg, [])

    def test_no_layer_or_one_the_model_does_not_have_stops_the_run(self):
        for text in ("", "none", "22, 99"):
            with self.subTest(text=text), self.assertRaisesRegex(ValueError, "skip_layers"):
                self._patch(FakeMossModel(blocks=42), skip_layers=text)

    def test_one_sample_at_a_time_counts_the_rows_of_each_layer_by_itself(self):
        """The moss-image loader's DiT takes a sample through every block before the next one."""
        _, patched = self._patch(skip_layers="22, 24, 26")
        options = {"cond_or_uncond": [0, 1], "sigmas": Rows([0.5])}
        out = []
        for row in (1, 2):
            img = Rows([row])
            for layer in (22, 24, 26):
                block = lambda args: {"img": Rows([value + 10 for value in args["img"].rows])}
                img = _dit_patches(patched)[("single_block", layer)]({"img": img, "transformer_options": options}, {"original_block": block})["img"]
            out += img.rows
        self.assertEqual(out, [31, 2])  # the positive ran all three, the negative none

    def test_standard_mode_leaves_the_negative_whole(self):
        model, patched = self._patch(slg_mode="standard")
        self.assertEqual(_dit_patches(patched), {})
        self.assertEqual((len(patched.post_cfg), model.post_cfg), (1, []))

    def test_standard_mode_with_no_scale_or_on_another_family_changes_nothing(self):
        model, patched = self._patch(slg_mode="standard", slg_scale=0.0)
        self.assertIs(patched, model)
        model, patched = self._patch(FakeMossModel("Anima"), slg_mode="standard")
        self.assertIs(patched, model)

    def test_an_unknown_mode_stops_the_run(self):
        with self.assertRaisesRegex(ValueError, "slg_mode"):
            self._patch(slg_mode="both")


class StandardSlgTests(unittest.TestCase):
    """prediction + (positive - positive without the blocks) * scale, inside the window."""

    def setUp(self):
        self.calls = []
        samplers = mock.Mock()
        samplers.calc_cond_batch.side_effect = lambda model, conds, x, sigma, options: (
            self.calls.append({"conds": conds, "x": x, "options": options}) or (6.0,))
        modules = {"comfy.samplers": samplers}
        patch = mock.patch.object(nodes.importlib, "import_module", side_effect=modules.__getitem__)
        patch.start()
        self.addCleanup(patch.stop)

    @staticmethod
    def _args(sigma, shift=5.0, options=None):
        def percent_to_sigma(percent):
            t = 1.0 - percent
            return shift * t / (1.0 + (shift - 1.0) * t)
        return {"denoised": 20.0, "cond_denoised": 10.0, "cond": ["cond"], "input": "x", "sigma": [sigma],
                "model": mock.Mock(model_sampling=mock.Mock(percent_to_sigma=percent_to_sigma)),
                "model_options": options if options is not None else {"transformer_options": {}}}

    def _run(self, sigma, layers=(22,), scale=3.0, start=0.01, end=1.0, **args):
        patched = nodes.moss_standard_slg(FakeMossModel(), layers, scale, start, end)
        return patched.post_cfg[0](self._args(sigma, **args))

    def test_the_guidance_is_added_to_the_cfg_result(self):
        self.assertEqual(self._run(0.5), 20.0 + (10.0 - 6.0) * 3.0)
        self.assertEqual((self.calls[0]["conds"], self.calls[0]["x"]), ([["cond"]], "x"))

    def test_the_extra_pass_runs_none_of_the_layers_even_where_another_patch_sits(self):
        other = lambda args, extra: extra["original_block"](args)
        options = {"transformer_options": {"patches_replace": {"dit": {("single_block", 24): other, ("single_block", 3): other}}}}
        self._run(0.5, layers=(22, 24), options=options)
        patches = self.calls[0]["options"]["transformer_options"]["patches_replace"]["dit"]
        self.assertEqual(sorted(patches), [("single_block", 3), ("single_block", 22), ("single_block", 24)])
        self.assertIs(patches[("single_block", 3)], other)
        args = {"img": "as it came"}
        for layer in (22, 24):
            self.assertIs(patches[("single_block", layer)](args, {"original_block": None}), args)
        # the run's own options are not touched
        self.assertEqual(sorted(options["transformer_options"]["patches_replace"]["dit"]), [("single_block", 3), ("single_block", 24)])
        self.assertNotIn(slg.SLG_PASS_KEY, options["transformer_options"])
        self.assertIs(self.calls[0]["options"]["transformer_options"][slg.SLG_PASS_KEY], True)

    def test_the_window_is_read_with_the_shift_the_run_samples_with(self):
        """The MOSS node sits before the shift node: 0.01 is sigma 0.998 at shift 5 and 0.99 without it."""
        self.assertEqual(self._run(1.0), 20.0)  # the first step, before 0.01
        self.assertEqual(self.calls, [])
        self.assertNotEqual(self._run(0.9959), 20.0)  # the second of 50 steps at shift 5
        self.assertEqual(self._run(0.9959, shift=1.0), 20.0)

    def test_the_window_ends_where_it_says(self):
        self.assertEqual(self._run(0.1, end=0.5), 20.0)
        self.assertNotEqual(self._run(0.9, end=0.5), 20.0)
        self.assertNotEqual(self._run(0.0), 20.0)  # 1.0 = to the last step


if __name__ == "__main__":
    unittest.main()
