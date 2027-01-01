"""X/Y/Z axes of the panel's on/off switches (pack 1.33.0): every switch has one, and a column shows it off and on."""
import json
import random
import unittest
from pathlib import Path

from comfy_custom_nodes.ai_studio_forge_parity import studio_state as ss
from comfy_custom_nodes.ai_studio_forge_parity import xyz_switches as sw
from comfy_custom_nodes.ai_studio_forge_parity.xyz_axes import AXES, EXT_AXES, SWITCH_AXES, axis_by_id
from comfy_custom_nodes.ai_studio_forge_parity.xyz_plan import plan_xyz

FIXTURE = (Path(__file__).resolve().parent.parent / "comfy_custom_nodes" / "ai_studio_forge_parity"
           / "js_tests" / "fixtures" / "studio_logic_golden.json")
ANIMA, MOSS, KREA2 = "anima-2.9b.safetensors", "moss_x.safetensors", "krea2_x.safetensors"
FAMILIES = {ANIMA: "2.9b", MOSS: "moss", KREA2: "krea2"}


def plan(state, *axes, **options):
    entries = [{"axis": axis, "text": text} for axis, text in axes]
    return plan_xyz({"prompt": "park", "seed": 5, "unet": ANIMA, **state}, entries, options, rng=random.Random(1), families=FAMILIES)


def switches(node, path=""):
    for key, value in node.items():
        if isinstance(value, dict):
            yield from switches(value, f"{path}{key}.")
        elif isinstance(value, bool):
            yield f"{path}{key}"


class EverySwitchTests(unittest.TestCase):
    def test_a_switch_of_the_panel_has_an_axis_or_a_reason(self):
        """The user's rule: whatever can be switched on and off goes into X/Y/Z. A new switch fails here until it does."""
        axes = {axis.field for axis in (*AXES, *SWITCH_AXES, *EXT_AXES)}
        left = [path for path in switches(ss.DEFAULT_STATE) if path not in axes and path not in sw.WITHOUT_AXIS]
        self.assertEqual(left, [])
        self.assertTrue(all(sw.WITHOUT_AXIS.values()))
        self.assertFalse(set(sw.WITHOUT_AXIS) & axes)

    def test_the_axes_are_yes_no_and_the_js_list_is_the_same(self):
        self.assertTrue(all(axis.kind == "bool" and axis.group == sw.SWITCH_GROUP for axis in SWITCH_AXES))
        self.assertEqual(len({axis.id for axis in SWITCH_AXES}), len(SWITCH_AXES))
        golden = json.loads(FIXTURE.read_text(encoding="utf-8"))
        self.assertEqual(golden["switch_axes"], [[axis.id, axis.label] for axis in SWITCH_AXES])
        for axis in SWITCH_AXES:
            self.assertIs(axis_by_id(axis.id), axis)


class PlainSwitchTests(unittest.TestCase):
    def values(self, state, axis, path):
        out = plan(state, (axis, "True, False"))
        self.assertEqual(out.errors, [])
        node = [cell.state for cell in out.cells]
        for part in path.split("."):
            node = [item[part] for item in node]
        return node, out

    def test_each_column_has_its_side(self):
        for unet, axis, path in ((ANIMA, "sw.hires.on", "hires.on"), (ANIMA, "sw.upscale.on", "upscale.on"), (MOSS, "sw.moss_stream", "moss_stream"),
                                 (ANIMA, "sw.negpip", "negpip"), (MOSS, "sw.negpip", "moss_negpip"), (MOSS, "moss_spectrum", "moss_spectrum.on")):
            got, out = self.values({"unet": unet}, axis, path)
            self.assertEqual(got, [True, False], axis)
        self.assertEqual(out.labels["x"], ["[MOSS] Spectrum 켜기: True", "[MOSS] Spectrum 켜기: False"])

    def test_a_setting_under_a_switch_turns_that_on(self):
        _, out = self.values({}, "sw.forge_like.noise", "forge_like.noise")
        self.assertEqual({cell.state["forge_like"]["master"] for cell in out.cells}, {True})
        _, out = self.values({}, "sw.sam3.cn_pixel_perfect", "sam3.cn_pixel_perfect")
        self.assertEqual({(cell.state["sam3"]["on"], cell.state["sam3"]["cn_enable"]) for cell in out.cells}, {(True, True)})
        flex = plan({"unet": MOSS}, ("moss_spectrum_flex", "0.25, 0.5"))
        self.assertEqual([cell.state["moss_spectrum"] for cell in flex.cells], [{"on": True, "flex": 0.25}, {"on": True, "flex": 0.5}])
        both = plan({"unet": MOSS}, ("moss_spectrum", "True, False"), ("moss_spectrum_flex", "0.25, 0.5"))
        self.assertEqual([cell.state["moss_spectrum"]["on"] for cell in both.cells], [True, False, True, False])

    def test_the_step_range_switch_reaches_the_tags(self):
        state = {"loras": [{"name": "a", "strength": 1.0}, {"name": "b", "strength": 1.0}],
                 "lora_mix": {"on": True, "steps_on": True, "steps": {"a": [0, 40]}}}
        got, out = self.values(state, "sw.lora_mix.steps_on", "lora_mix.steps_on")
        self.assertEqual(got, [True, False])
        self.assertIn("st=0-40", out.cells[0].state["prompt"])
        self.assertNotIn("st=", out.cells[1].state["prompt"])

    def test_a_column_that_could_change_nothing_is_refused(self):
        for state, axis, says in (({"unet": ANIMA}, "sw.moss_stream", "못 씀"), ({"unet": KREA2}, "sw.negpip", "못 씀"),
                                  ({"unet": MOSS}, "sw.camera.on", "못 씀"), ({"unet": ANIMA}, "moss_spectrum", "못 씀"),
                                  ({"tab": "i2i"}, "sw.hires.on", "i2i"), ({}, "sw.prompt_artist_on", "비어"),
                                  ({}, "sw.negative_on", "비어"), ({}, "sw.routed.on", "Routed")):
            out = plan({"negative": "", **state}, (axis, "True, False"))
            self.assertEqual(out.cells, [], axis)
            self.assertIn(says, out.errors[0])


class PromptSwitchTests(unittest.TestCase):
    """These switches decide the words of the prompt, which the planner writes into every cell beforehand."""

    def prompts(self, state, *axes):
        out = plan(state, *axes)
        self.assertEqual(out.errors, [])
        return [cell.state["prompt"] for cell in out.cells], out

    def test_a_box_leaves_and_enters_the_prompt(self):
        state = {"prompt_artist": "@ena", "prompt_prefix": "best"}
        self.assertEqual(self.prompts(state, ("sw.prompt_artist_on", "True, False"))[0], ["best, @ena, park", "best, park"])
        off = {**state, "prompt_artist_on": False}  # a box that is off in the panel is still compared
        self.assertEqual(self.prompts(off, ("sw.prompt_artist_on", "False, True"))[0], ["best, park", "best, @ena, park"])
        both, _ = self.prompts(state, ("sw.prompt_artist_on", "True, False"), ("sw.prompt_prefix_on", "True, False"))
        self.assertEqual(both, ["best, @ena, park", "best, park", "@ena, park", "park"])

    def test_the_negative(self):
        _, out = self.prompts({"negative": "blurry", "negative_on": False}, ("sw.negative_on", "True, False"))
        self.assertEqual([cell.state["negative"] for cell in out.cells], ["blurry", ""])

    def test_the_camera_card(self):
        camera = {"on": False, "azimuth": 90.0}
        got, out = self.prompts({"camera": camera}, ("sw.camera.on", "True, False"))
        self.assertEqual(got[1], "park")
        self.assertNotEqual(got[0], "park")
        self.assertEqual(got[0], ss.effective_prompt(ss.normalize_state({"prompt": "park", "unet": ANIMA, "camera": {**camera, "on": True}})))
        self.assertEqual([cell.state["camera"]["on"] for cell in out.cells], [False, False])  # its words are in the prompt already

    def test_the_reference_and_its_two_people(self):
        reference = {"on": True, "characters": "two", "image": "l.png", "image_right": "r.png", "pair": {"count_tag": True}}
        for unet in (ANIMA, MOSS):
            got, out = self.prompts({"unet": unet, "reference": reference}, ("sw.reference.on", "True, False"))
            self.assertEqual(got, ["2girls, park", "park"])
            self.assertEqual([cell.state["reference"]["on"] for cell in out.cells], [True, False])
            self.assertEqual(ss.effective_prompt(out.cells[0].state), "2girls, park")  # not a second time

    def test_prompt_sr_skips_the_columns_without_the_box(self):
        got, _ = self.prompts({"prompt_artist": "@ena"}, ("sw.prompt_artist_on", "True, False"), ("prompt_sr", "@ena, @wil"))
        self.assertEqual(got, ["@ena, park", "park", "@wil, park", "park"])
        out = plan({"prompt_artist": "@ena"}, ("sw.prompt_artist_on", "True, False"), ("prompt_sr", "@none, @wil"))
        self.assertIn("did not find", out.errors[0])

    def test_the_seed_is_one_for_all_columns(self):
        out = plan({"prompt_artist": "@ena", "seed": -1}, ("sw.prompt_artist_on", "True, False"))
        self.assertEqual(len({cell.state["seed"] for cell in out.cells}), 1)
        self.assertGreaterEqual(out.cells[0].state["seed"], 0)

    def test_routed_switch_beside_a_routed_axis_is_refused(self):
        state = {"routed": {"on": True, "files": [{"on": True, "name": "r"}]}}
        out = plan(state, ("sw.routed.on", "True, False"), ("routed_artist", "a, b"))
        self.assertIn("같이", out.errors[0])


if __name__ == "__main__":
    unittest.main()
