"""Pack 1.27.0 camera card: the weighted camera tags (the bsk camera LoRA's format, written anew), the prompt insertion,
the camera LoRA tag and the safety helpers (comfy_custom_nodes/ai_studio_forge_parity/studio_camera.py)."""
import unittest

from comfy_custom_nodes.ai_studio_forge_parity import studio_camera as cam


def _on(**changes):
    camera = {**cam.CAMERA_DEFAULT, "lora": dict(cam.CAMERA_DEFAULT["lora"]), "on": True}
    camera.update(changes)
    return camera


class CameraTagTests(unittest.TestCase):
    def test_front_eye_level_medium(self):
        self.assertEqual(cam.camera_tags(_on()), "(from front:5.00), (medium shot:3.00),")

    def test_sides_and_back(self):
        self.assertEqual(cam.camera_tag_parts(_on(azimuth=0.5))[0], ("from left", 5.0))
        self.assertEqual(cam.camera_tag_parts(_on(azimuth=-0.5))[0], ("from right", 5.0))
        self.assertEqual(cam.camera_tag_parts(_on(azimuth=1.0))[0], ("from behind", 5.0))
        self.assertEqual(cam.camera_tag_parts(_on(azimuth=-1.0))[0], ("from behind", 5.0))

    def test_diagonal_splits_weight(self):
        self.assertTrue(cam.camera_tags(_on(azimuth=0.25)).startswith("(from front:2.50), (from left:2.50), "))

    def test_elevation_bands(self):
        cases = {
            0.3: "(high angle:1.50), (from above:1.50)",
            0.8: "(directly above:4.00), (from above:4.00), (aerial view:4.00)",
            -0.5: "(low angle:2.50), (from below:2.50)",
            -0.9: "(directly below:4.50)",
            0.1: "(eye-level:0.50)",
        }
        for elevation, part in cases.items():
            with self.subTest(elevation=elevation):
                self.assertIn(part, cam.camera_tags(_on(elevation=elevation)))
        self.assertNotIn("eye-level", cam.camera_tags(_on(elevation=0.03)))      # 0.15 < 0.2: left out

    def test_pole_gate(self):
        self.assertFalse(any(t.startswith("from ") and t != "from above" for t, _w in cam.camera_tag_parts(_on(elevation=1.0))))
        self.assertIn(("from front", 2.5), cam.camera_tag_parts(_on(elevation=0.95)))

    def test_distance_bands(self):
        self.assertIn("(extreme close-up:2.33)", cam.camera_tags(_on(distance=0.8)))
        self.assertIn("(close-up:", cam.camera_tags(_on(distance=0.5)))
        self.assertIn("(full body:3.00)", cam.camera_tags(_on(distance=-0.45)))
        self.assertIn("(wide shot:3.67)", cam.camera_tags(_on(distance=-0.9)))

    def test_roll(self):
        self.assertTrue(cam.camera_tags(_on(roll=0.15)).endswith("(dutch angle:1.00),"))
        self.assertTrue(cam.camera_tags(_on(roll=-0.5)).endswith("(dutch angle:1.00),"))
        self.assertNotIn("dutch", cam.camera_tags(_on(roll=0.14)))

    def test_weight_clamp_and_rounding(self):
        self.assertIn("(from front:10.00)", cam.camera_tags(_on(w_azimuth=20)))
        self.assertEqual(cam.weight_text(4.045), "4.05")
        self.assertEqual(cam.weight_text(0.125), "0.13")
        self.assertEqual(cam.weight_text(2.0), "2.00")
        self.assertEqual(cam.weight_text(10.0), "10.00")

    def test_no_weights_mode(self):
        self.assertEqual(cam.camera_tags(_on(weights=False, azimuth=0.25, elevation=0.3)),
                         "from front, from left, high angle, from above,")
        self.assertEqual(cam.camera_tags(_on(weights=False)), "from front,")           # eye level and medium left out
        self.assertEqual(cam.camera_tag_parts(_on(weights=False, roll=0.5))[-1], ("dutch angle", None))


class CameraPromptTests(unittest.TestCase):
    UNET = "anima-preview.safetensors"

    def test_front_back_and_empty(self):
        self.assertEqual(cam.with_camera("1girl", _on(), self.UNET), "(from front:5.00), (medium shot:3.00), 1girl")
        self.assertEqual(cam.with_camera("1girl", _on(position="back"), self.UNET),
                         "1girl, (from front:5.00), (medium shot:3.00),")
        self.assertEqual(cam.with_camera("", _on(), self.UNET), "(from front:5.00), (medium shot:3.00),")

    def test_words_already_in_the_prompt_are_not_added_again(self):
        self.assertEqual(cam.with_camera("from front, 1girl", _on(), self.UNET), "(medium shot:3.00), from front, 1girl")
        self.assertEqual(cam.with_camera("(From Front:1.2), (medium shot:3.00), x", _on(), self.UNET),
                         "(From Front:1.2), (medium shot:3.00), x")

    def test_off_or_other_families_leave_the_prompt(self):
        for camera, unet in ((dict(cam.CAMERA_DEFAULT), self.UNET), (_on(), "moss_image.safetensors"),
                             (_on(), "krea2_raw.safetensors")):
            with self.subTest(unet=unet, on=camera["on"]):
                self.assertFalse(cam.camera_runs(camera, unet) and unet != self.UNET)
                self.assertEqual(cam.with_camera("1girl", camera, unet), "1girl")
        self.assertTrue(cam.camera_runs(_on(), "anima_3.8b.safetensors"))

    def test_lora_tag(self):
        camera = _on(lora={"on": True, "name": "cam", "strength": 0.8})
        self.assertEqual(cam.camera_lora_tag(camera, self.UNET, set()), "<lora:cam:0.8>")
        self.assertEqual(cam.camera_lora_tag(_on(lora={"on": True, "name": "cam", "strength": 1.0}), self.UNET, set()),
                         "<lora:cam:1>")
        for camera_, unet, tagged in (
            (_on(lora={"on": False, "name": "cam", "strength": 0.8}), self.UNET, set()),
            (_on(lora={"on": True, "name": "", "strength": 0.8}), self.UNET, set()),
            (camera, self.UNET, {"cam"}),
            (camera, "anima_3.8b.safetensors", set()),
            (camera, "moss_image.safetensors", set()),
            ({**camera, "on": False}, self.UNET, set()),
        ):
            with self.subTest(camera=camera_["lora"], unet=unet, tagged=tagged):
                self.assertEqual(cam.camera_lora_tag(camera_, unet, tagged), "")


class CameraHelperTests(unittest.TestCase):
    def test_infotext_text(self):
        self.assertEqual(cam.camera_infotext(_on(azimuth=0.25, elevation=0.3, distance=-0.3)),
                         "x 0.25 y 0.3 z -0.3 roll 0 w 5/5/5 front lora on")
        self.assertEqual(cam.camera_infotext(_on(weights=False, position="back", lora={"on": False, "name": "", "strength": 0.8})),
                         "x 0 y 0 z 0 roll 0 w off back lora off")

    def test_without_camera(self):
        state = {"camera": _on(), "prompt": "x"}
        out = cam.without_camera(state)
        self.assertIs(out["camera"]["on"], False)
        self.assertEqual(out["prompt"], "x")
        self.assertIs(state["camera"]["on"], True)                                     # input untouched
        self.assertEqual(cam.without_camera({"prompt": "x"}), {"prompt": "x"})


if __name__ == "__main__":
    unittest.main()
