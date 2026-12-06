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
                                                                    normalize_state)
from comfy_custom_nodes.ai_studio_forge_parity.xyz_plan import missing_loras

FIXTURE = (Path(__file__).resolve().parent.parent / "comfy_custom_nodes" / "ai_studio_forge_parity"
           / "js_tests" / "fixtures" / "studio_logic_golden.json")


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


if __name__ == "__main__":
    unittest.main()
