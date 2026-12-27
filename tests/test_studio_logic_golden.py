"""Golden cases shared with the studio JS (``web/ai_studio/studio_logic.js``).

``js_tests/fixtures/studio_logic_golden.json`` is read by this test and by ``js_tests/studio_logic.test.mjs``
(``cd frontend && npm run test:pack``), so the JS mirror of the state defaults, the effective prompt, the unet
family rule, the infotext reader and the missing-LoRA check cannot drift from the Python they copy.
"""
import json
import unittest
from pathlib import Path

from comfy_custom_nodes.ai_studio_forge_parity.studio_choices import unet_family
from comfy_custom_nodes.ai_studio_forge_parity.studio_infotext import build_infotext
from comfy_custom_nodes.ai_studio_forge_parity.studio_state import (DEFAULT_STATE, effective_negative, effective_prompt,
                                                                    normalize_lora_mix, normalize_state)
from comfy_custom_nodes.ai_studio_forge_parity.studio_lora_steps import (StepSegment, plan_step_segments, step_cut,
                                                                         tag_steps)
from comfy_custom_nodes.ai_studio_forge_parity.studio_lora_tags import cap_mix_groups, parse_lora_tags
from comfy_custom_nodes.ai_studio_forge_parity.xyz_plan import missing_loras

FIXTURE = (Path(__file__).resolve().parent.parent / "comfy_custom_nodes" / "ai_studio_forge_parity"
           / "js_tests" / "fixtures" / "studio_logic_golden.json")


def step_segments(raw_state: dict, steps: int) -> list:
    """What the LoRA stack plans for a panel state (pack 1.30.0 step ranges, no size matching or emphasis): per
    segment its percent range, its first and last step of a ``steps``-step run, and each LoRA's UNet strength."""
    state = normalize_state(raw_state)
    mix = state["lora_mix"]
    tags, _texts = parse_lora_tags(effective_prompt(state))
    plan = plan_step_segments(tags, [tag_steps(tag) for tag in tags], norm=mix["norm"], limit=mix["limit"],
                              fit=mix["fit"])
    if not plan:                                       # no range: one segment, the whole run
        capped, _notes = cap_mix_groups(tags, mix["norm"], mix["limit"], fit=mix["fit"])
        plan = [StepSegment(0.0, 100.0, tuple(tag.strength_model for tag in capped))]
    return [{"start": int(segment.start), "end": int(segment.end), "first": step_cut(segment.start, steps) + 1,
             "last": step_cut(segment.end, steps),
             "members": {tag.name: round(strength, 6) for tag, strength in zip(tags, segment.strengths)
                         if strength is not None}}
            for segment in plan]


class StudioLogicGoldenTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.golden = json.loads(FIXTURE.read_text(encoding="utf-8"))

    def test_default_state_matches(self):
        self.assertEqual(self.golden["default_state"], DEFAULT_STATE)

    def test_effective_prompt_cases(self):
        for case in self.golden["effective_prompt"]:
            with self.subTest(state=case["state"]):
                self.assertEqual(effective_prompt(normalize_state(case["state"])), case["expected"])

    def test_lora_mix_steps_normalize_cases(self):
        self.assertGreaterEqual(len(self.golden["lora_mix_steps_normalize"]), 5)
        for case in self.golden["lora_mix_steps_normalize"]:
            with self.subTest(raw=case["raw"]):
                mix = normalize_lora_mix(case["raw"])
                self.assertEqual((mix["steps_on"], mix["steps"]), (case["steps_on"], case["steps"]))

    def test_lora_mix_segments_cases(self):
        self.assertGreaterEqual(len(self.golden["lora_mix_segments"]), 8)
        for case in self.golden["lora_mix_segments"]:
            with self.subTest(case=case["name"]):
                self.assertEqual(step_segments(case["state"], case["steps"]), case["expected"])

    def test_reference_normalize_cases(self):
        # 1.23.0 review: the JS twin cleans the reference keys a run's plan reads the same way
        for case in self.golden["reference_normalize"]:
            with self.subTest(case["reference"]):
                self.assertEqual(normalize_state({"reference": case["reference"]})["reference"], case["expected"])

    def test_effective_negative_cases(self):
        for case in self.golden["effective_negative"]:
            with self.subTest(state=case["state"]):
                self.assertEqual(effective_negative(normalize_state(case["state"])), case["expected"])

    def test_unet_family_cases(self):
        for case in self.golden["unet_family"]:
            with self.subTest(name=case["name"]):
                self.assertEqual(unet_family(case["name"]), case["expected"])

    def test_missing_loras_cases(self):
        for case in self.golden["missing_loras"]:
            with self.subTest(state=case["state"]):
                self.assertEqual(missing_loras([normalize_state(case["state"])], case["available"]), case["missing"])

    def test_infotext_text(self):
        case = self.golden["infotext"]
        self.assertEqual(build_infotext(normalize_state(case["state"]), seed=case["seed"]), case["text"])

    def test_camera_cases(self):
        """1.27.0 camera card: the tags and the normalizer, the same text as web/ai_studio/camera_plan.js."""
        from comfy_custom_nodes.ai_studio_forge_parity.studio_camera import camera_tags, normalize_camera

        for case in self.golden["camera_tags"]:
            with self.subTest(camera=case["camera"]):
                self.assertEqual(camera_tags(normalize_camera(case["camera"])), case["expected"])
        for case in self.golden["camera_normalize"]:
            with self.subTest(camera=case["camera"]):
                self.assertEqual(normalize_camera(case["camera"]), case["expected"])

    def test_moss_slg_cases(self):
        """1.31.0 MOSS skip-layer guidance: the normalizer, the same as web/ai_studio/moss_slg_plan.js."""
        self.assertGreater(len(self.golden["moss_slg_normalize"]), 20)
        for case in self.golden["moss_slg_normalize"]:
            with self.subTest(moss_slg=case["moss_slg"]):
                self.assertEqual(normalize_state({"moss_slg": case["moss_slg"]})["moss_slg"], case["expected"])

    def test_moss_spectrum_cases(self):
        """1.33.0 MOSS Spectrum: the normalizer and how many steps run the model, as web/ai_studio/moss_spectrum_plan.js."""
        from comfy_custom_nodes.ai_studio_forge_parity.moss_spectrum import SpectrumSettings, planned_actual_steps

        for case in self.golden["moss_spectrum_normalize"]:
            with self.subTest(moss_spectrum=case["moss_spectrum"]):
                self.assertEqual(normalize_state({"moss_spectrum": case["moss_spectrum"]})["moss_spectrum"], case["expected"])
        self.assertGreater(len(self.golden["moss_spectrum_steps"]), 50)
        for steps, flex, count in self.golden["moss_spectrum_steps"]:
            self.assertEqual(len(planned_actual_steps(steps, SpectrumSettings(flex_window=flex))), count, (steps, flex))

    def test_moss_layout_cases(self):
        """1.34.0 MOSS layout boxes: the normalizer, the boxes a run sends and their text, as web/ai_studio/moss_layout_plan.js."""
        from comfy_custom_nodes.ai_studio_forge_parity.studio_moss_layout import (
            layout_prompt, layout_scene, moss_layout_infotext, normalize_moss_layout, usable_boxes)
        from comfy_custom_nodes.ai_studio_forge_parity.studio_state import effective_moss_layout

        self.assertGreater(len(self.golden["moss_layout_normalize"]), 12)
        for case in self.golden["moss_layout_normalize"]:
            with self.subTest(moss_layout=case["moss_layout"]):
                self.assertEqual(normalize_state({"moss_layout": case["moss_layout"]})["moss_layout"], case["expected"])
        for case in self.golden["moss_layout_boxes"]:
            with self.subTest(state=case["state"]):
                boxes = effective_moss_layout(normalize_state(case["state"]))
                layout = normalize_state(case["state"])["moss_layout"]
                self.assertEqual((boxes, moss_layout_infotext(boxes, layout)), (case["boxes"], case["infotext"]))
        for case in self.golden["moss_layout_json"]:  # the JSON the card shows is the one a run sends
            with self.subTest(moss_layout_json=case["caption"]):
                layout = normalize_moss_layout(case["layout"])
                text = layout_prompt(case["caption"], usable_boxes(layout["boxes"]), case["width"], case["height"], layout_scene(layout))
                self.assertEqual(json.dumps(json.loads(text)), json.dumps(case["json"]))  # the order of the keys as well

    def test_moss_pose_cases(self):
        """1.35.0 MOSS pose: the normalizer, when a run follows it and its text, as web/ai_studio/moss_pose_plan.js."""
        from comfy_custom_nodes.ai_studio_forge_parity.studio_moss_pose import moss_pose_infotext
        from comfy_custom_nodes.ai_studio_forge_parity.studio_state import effective_moss_pose

        self.assertGreater(len(self.golden["moss_pose_normalize"]), 12)
        for case in self.golden["moss_pose_normalize"]:
            with self.subTest(moss_pose=case["moss_pose"]):
                self.assertEqual(normalize_state({"moss_pose": case["moss_pose"]})["moss_pose"], case["expected"])
        for case in self.golden["moss_pose_runs"]:
            with self.subTest(state=case["state"]):
                pose = effective_moss_pose(normalize_state(case["state"]))
                self.assertEqual((pose, moss_pose_infotext(pose)), (case["pose"], case["infotext"]))

    def test_fixed_axis_values(self):
        """The X/Y/Z axes whose values are a list of their own: xyz_view.js lists the same ones."""
        from comfy_custom_nodes.ai_studio_forge_parity.xyz_axes import AXES

        self.assertEqual(self.golden["axis_values"], {axis.id: list(axis.values) for axis in AXES if axis.values})

    def test_routed_cases(self):
        """1.28.0 Routed card: the normalizer, the per-file plan (floats exactly), the tags, the packed triggers, the
        runs that leave the prompt and the "실제 적용" text, the same as web/ai_studio/routed_plan.js."""
        from comfy_custom_nodes.ai_studio_forge_parity.studio_routed import (
            card_runs_for, normalize_routed, packed_triggers, routed_infotext, routed_lora_tag, routed_plan)

        def plan_json(plan):  # routed_plan.js's plan object
            return {"name": plan.name, "run": plan.run, "strength": plan.strength, "shared": plan.shared,
                    "magnitudeFactor": plan.magnitude_factor, "coefs": [[e, c] for e, c in plan.coefs],
                    "labels": list(plan.labels), "triggers": list(plan.triggers), "stripTrigger": plan.strip_trigger,
                    "note": plan.note}

        for case in self.golden["routed_normalize"]:
            with self.subTest(routed=case["routed"]):
                self.assertEqual(normalize_routed(case["routed"]), case["expected"])
        self.assertGreater(len(self.golden["routed_plan"]), 20)
        for case in self.golden["routed_plan"]:
            with self.subTest(case=case["name"]):
                plans = routed_plan(case["routed"], case["unet"])
                self.assertEqual([plan_json(p) for p in plans], case["plans"])
                self.assertEqual([routed_lora_tag(p) for p in plans], case["tags"])
                self.assertEqual(packed_triggers(plans), case["packed"])
                self.assertEqual(sorted(card_runs_for(case["routed"], case["unet"])), case["runs"])
                self.assertEqual(routed_infotext(plans), case["summary"])


if __name__ == "__main__":
    unittest.main()
