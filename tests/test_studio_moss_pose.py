"""The studio's MOSS-Image control card (pack 1.35.0: a pose; 1.36.0: depth and outlines, and for how many of the steps): its
settings, the control picture, the prompts with it, the image's text."""
import json
import random
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest import mock

from comfy_custom_nodes.ai_studio_forge_parity import studio_moss_pose as mp
from comfy_custom_nodes.ai_studio_forge_parity import studio_pose_nodes as nodes
from comfy_custom_nodes.ai_studio_forge_parity import studio_state as ss
from comfy_custom_nodes.ai_studio_forge_parity.studio_infotext import build_infotext
from comfy_custom_nodes.ai_studio_forge_parity.studio_infotext_read import parse_infotext
from comfy_custom_nodes.ai_studio_forge_parity.studio_moss_layout import layout_prompt
from comfy_custom_nodes.ai_studio_forge_parity.xyz_plan import plan_xyz
from tests._optional_deps import bind_torch, requires_torch

torch = None  # filled by bind_torch()

MOSS = "moss_image_sft_bf16.safetensors"
ANIMA = "anima-2.9b.safetensors"


def state(pose=None, **more):
    return ss.normalize_state({"unet": MOSS, "prompt": "a man", "seed": 5, "moss_pose": {"on": True, "image": "p.png", **(pose or {})}, **more})


class SettingsTests(unittest.TestCase):
    def test_the_card_starts_off_as_the_lora_was_trained(self):
        self.assertEqual(ss.normalize_state({})["moss_pose"], {
            "on": False, "kind": "pose", "image": "", "source": "photo", "fit": "contain", "hands": True, "face": True, "low": 100, "high": 200,
            "strength": 1.0, "end": 100, "file": ""})

    def test_what_is_out_of_range_goes_back(self):
        got = mp.normalize_moss_pose({"on": 1, "image": 3, "source": "x", "fit": None, "hands": "no", "face": False, "strength": 9, "file": " a.safetensors ", "junk": 1})
        self.assertEqual(got, {**mp.MOSS_POSE_DEFAULT, "face": False, "strength": 2.0, "file": "a.safetensors"})
        for strength, want in ((True, 1.0), ("0.7", 0.7), (float("nan"), 1.0), (-1, 0.0), (None, 1.0)):
            self.assertEqual(mp.normalize_moss_pose({"strength": strength})["strength"], want, strength)
        got = mp.normalize_moss_pose({"kind": "canny", "low": 40.5, "high": 900, "end": 0})
        self.assertEqual([got[key] for key in ("kind", "low", "high", "end")], ["canny", 41, 255, 5])
        self.assertEqual(mp.normalize_moss_pose({"kind": "hed", "low": True, "high": "x", "end": None}), mp.MOSS_POSE_DEFAULT)

    def test_when_a_run_has_it(self):
        self.assertEqual(ss.effective_moss_pose(state())["image"], "p.png")
        for other in (state({"on": False}), state({"image": ""}), state(unet=ANIMA), state(reference={"on": True}),
                      state(tab="i2i", i2i_mode="inpaint", i2i={"image": "a.png"})):
            self.assertIsNone(ss.effective_moss_pose(other))  # beside a reference: SnapRef Moss refuses a second one


class InfotextTests(unittest.TestCase):
    def test_the_images_text_and_back(self):
        plain = build_infotext(state(), seed=5)
        self.assertIn('MOSS pose: "{\\"image\\":\\"p.png\\"}"', plain)
        self.assertEqual(parse_infotext(plain)["settings"]["moss_pose"], {**mp.MOSS_POSE_DEFAULT, "on": True, "image": "p.png"})
        changed = {"image": 'sub/그림, "1".png [output]', "source": "skeleton", "fit": "cover", "face": False, "strength": 0.7, "file": "x\\pose.safetensors"}
        self.assertEqual(parse_infotext(build_infotext(state(changed), seed=5))["settings"]["moss_pose"], {**mp.MOSS_POSE_DEFAULT, "on": True, **changed})
        changed = {"image": "a.png", "kind": "canny", "low": 60, "end": 40}
        self.assertEqual(parse_infotext(build_infotext(state(changed), seed=5))["settings"]["moss_pose"], {**mp.MOSS_POSE_DEFAULT, "on": True, **changed})

    def test_an_image_without_it(self):
        text = build_infotext(state({"on": False}), seed=5)
        self.assertNotIn("MOSS pose", text)
        self.assertEqual(parse_infotext(text)["settings"]["moss_pose"], {"on": False})
        self.assertEqual(mp.read_moss_pose({mp.POSE_KEY: "{broken"}), {"on": False})


class PlotTests(unittest.TestCase):
    def plan(self, given, *axes):
        return plan_xyz(given, [{"axis": axis, "text": text} for axis, text in axes], {}, rng=random.Random(1), families={MOSS: "moss", ANIMA: "2.9b"})

    def test_the_switches_and_the_strength(self):
        out = self.plan(state({"on": False}), ("sw.moss_pose.on", "True, False"))
        self.assertEqual((out.errors, [cell.state["moss_pose"]["on"] for cell in out.cells]), ([], [True, False]))
        out = self.plan(state({"on": False}), ("moss_pose_strength", "0.7, 1"))
        self.assertEqual([(cell.state["moss_pose"]["on"], cell.state["moss_pose"]["strength"]) for cell in out.cells], [(True, 0.7), (True, 1.0)])
        out = self.plan(state(), ("sw.moss_pose.face", "True, False"))
        self.assertEqual([cell.state["moss_pose"]["face"] for cell in out.cells], [True, False])

    def test_the_kinds_and_the_steps(self):
        given = state({"on": False, "file": "x\\pose.safetensors"})
        out = self.plan(given, ("moss_pose_kind", "포즈, 깊이, 윤곽선"), ("moss_pose_end", "40, 100"))
        self.assertEqual(out.errors, [])
        self.assertEqual([[cell.state["moss_pose"][key] for key in ("on", "kind", "file", "end")] for cell in out.cells], [
            [True, kind, file, end] for end in (40, 100) for kind, file in (("pose", "x\\pose.safetensors"), ("depth", ""), ("canny", ""))])

    def test_columns_that_would_be_the_same_are_refused(self):
        for given, axis, values, says in ((state({"source": "skeleton"}), "moss_pose_kind", "포즈, 깊이", "사진"), (state({"image": ""}), "moss_pose_end", "40, 100", "그림"),
                                          (state({"kind": "depth"}), "sw.moss_pose.hands", "True, False", "포즈"), (state(unet=ANIMA), "moss_pose_kind", "포즈, 깊이", "못 씀")):
            out = self.plan(given, (axis, values))
            self.assertEqual(out.cells, [], axis)
            self.assertIn(says, out.errors[0])
        for given, axis, says in ((state({"image": ""}), "sw.moss_pose.on", "그림"), (state({"image": ""}), "moss_pose_strength", "그림"),
                                  (state({"source": "skeleton"}), "sw.moss_pose.hands", "뼈대"), (state(unet=ANIMA), "sw.moss_pose.on", "못 씀"),
                                  (state(unet=ANIMA), "moss_pose_strength", "못 씀"), (state(reference={"on": True}), "sw.moss_pose.on", "레퍼런스")):
            out = self.plan(given, (axis, "0.5, 1" if axis.endswith("strength") else "True, False"))
            self.assertEqual(out.cells, [], axis)
            self.assertIn(says, out.errors[0])


@requires_torch
class SkeletonTests(unittest.TestCase):
    """The provider nodes are stand-ins; the drawing on the canvas is the real code."""

    @classmethod
    def setUpClass(cls):
        bind_torch(globals())

    def setUp(self):
        self.calls = []
        self.picture = torch.zeros(1, 100, 50, 3)
        self.picture[:, 40:60, 20:30] = 1.0
        self.mask = torch.zeros(1, 64, 64)  # LoadImage's answer for a file without transparency
        self.drawn = None
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.temp = Path(temp.name)

        def provide(name, *, method=None, feature=None, args=(), kwargs=None):
            self.calls.append((name, kwargs or args))
            if name == "LoadImage":
                return self.picture, self.mask
            return (self.drawn if self.drawn is not None else self.picture,)

        folders = types.SimpleNamespace(get_temp_directory=lambda: str(self.temp))
        for name, value in (("invoke_provider", provide), ("folder_paths_module", lambda: folders)):
            patcher = mock.patch.object(nodes, name, side_effect=value)
            patcher.start()
            self.addCleanup(patcher.stop)

    def build(self, **more):
        given = {"image": "p.png", "source": "photo", "hands": True, "face": True, "fit": "contain", "width": 200, "height": 200, **more}
        out = nodes.AIStudioPoseSkeleton().build(**given)
        return out["result"][0], out["ui"]["aistudio_pose"][0]

    def test_a_photo_goes_through_dwpose_as_the_lora_was_trained(self):
        self.build(face=False)
        name, given = self.calls[1]
        self.assertEqual(name, "DWPreprocessor")
        self.assertEqual({key: given[key] for key in ("detect_body", "detect_hand", "detect_face", "resolution", "bbox_detector", "pose_estimator")}, {
            "detect_body": "enable", "detect_hand": "enable", "detect_face": "disable", "resolution": 1024, "bbox_detector": "yolox_l.onnx",
            "pose_estimator": "dw-ll_ucoco_384.onnx"})

    def test_a_ready_skeleton_is_only_put_on_the_canvas(self):
        canvas, shown = self.build(source="skeleton")
        self.assertEqual([name for name, _ in self.calls], ["LoadImage"])
        self.assertEqual(tuple(canvas.shape), (1, 200, 200, 3))
        self.assertEqual(float(canvas[0, :, :45].max()), 0.0)  # 50x100 on 200x200: twice as big in the middle, black beside it
        self.assertAlmostEqual(float(canvas[0, 100, 100, 0]), 1.0, places=3)
        self.assertEqual({key: value for key, value in shown.items() if key != "filename"}, {
            "subfolder": "", "type": "temp", "image": "p.png", "kind": "pose", "source": "skeleton", "hands": True, "face": True, "low": 100, "high": 200,
            "fit": "contain", "width": 200, "height": 200})
        self.assertTrue((self.temp / shown["filename"]).is_file())

    def test_cover_fills_the_canvas(self):
        self.picture[:] = 0
        self.picture[:, :10] = 1.0  # the top edge: cut off when the picture fills a square
        self.picture[:, 50, 25] = 1.0
        self.assertGreater(float(self.build(source="skeleton")[0][0, :15].max()), 0.9)
        self.assertEqual(float(self.build(source="skeleton", fit="cover")[0][0, :40].max()), 0.0)

    def test_transparency_is_black_under_a_skeleton_and_white_under_a_photo(self):
        self.picture[:] = 0.5
        self.mask = torch.ones(1, 100, 50)
        self.mask[:, 45:55, 20:30] = 0.0
        canvas, _ = self.build(source="skeleton")
        self.assertEqual(float(canvas[0, 10, 100, 0]), 0.0)
        self.drawn = self.picture * 0
        self.drawn[:, 45:55, 20:30] = 1.0
        self.calls.clear()
        self.build()
        self.assertEqual(float(self.calls[1][1]["image"][0, 0, 0, 0]), 1.0)

    def test_nobody_found_or_the_wrong_kind_of_picture_stops_the_run(self):
        self.drawn = self.picture * 0
        with self.assertRaisesRegex(ValueError, "사람을 찾지 못함"):
            self.build()
        self.picture[:] = 0.8
        with self.assertRaisesRegex(ValueError, "뼈대"):
            self.build(source="skeleton")

    def test_depth_is_drawn_by_depth_anything_and_goes_on_beside_the_picture(self):
        self.drawn = torch.full((1, 100, 50, 3), 0.25)
        self.drawn[:, :, 40:] = 0.75
        canvas, shown = self.build(kind="depth")
        name, given = self.calls[1]
        self.assertEqual((name, given["ckpt_name"], given["resolution"]), ("DepthAnythingV2Preprocessor", "depth_anything_v2_vitl.pth", 1024))
        self.assertEqual(shown["kind"], "depth")
        left, right = float(canvas[0, 100, 5, 0]), float(canvas[0, 100, 195, 0])
        self.assertAlmostEqual(left, 0.25, places=3)  # black there would be a far wall with a hard edge
        self.assertAlmostEqual(right, 0.75, places=3)

    def test_outlines_are_found_at_the_size_they_are_used_at(self):
        self.picture[:, 0] = 1.0
        canvas, _ = self.build(kind="canny", low=60, high=120, fit="cover")
        name, given = self.calls[1]
        self.assertEqual((name, given["low_threshold"], given["high_threshold"], given["resolution"]), ("CannyEdgePreprocessor", 60, 120, 200))
        self.assertEqual(tuple(given["image"].shape), (1, 400, 200, 3))  # fills the canvas: no later scaling greys the lines
        self.assertEqual(tuple(canvas.shape), (1, 200, 200, 3))

    def test_what_a_kind_cannot_use_is_said_in_its_own_words(self):
        self.drawn = self.picture * 0
        with self.assertRaisesRegex(ValueError, "윤곽선이 잡히지 않음"):
            self.build(kind="canny")
        with self.assertRaisesRegex(ValueError, "깊이"):
            self.build(kind="depth")
        self.picture[:] = 0.8
        self.build(kind="depth", source="skeleton")  # grey all over is a depth picture's look
        with self.assertRaisesRegex(ValueError, "검은 바탕"):
            self.build(kind="canny", source="skeleton")
        self.picture[..., 0] = 0.1
        with self.assertRaisesRegex(ValueError, "흑백"):
            self.build(kind="depth", source="skeleton")

    def test_a_changed_file_is_read_again_and_a_missing_one_is_said_at_once(self):
        class LoadImage:
            IS_CHANGED = classmethod(lambda cls, image: f"hash of {image}")
            VALIDATE_INPUTS = classmethod(lambda cls, image: True if image == "p.png" else f"Invalid image file: {image}")

        with mock.patch.object(nodes, "provider_class", return_value=LoadImage):
            self.assertEqual(nodes.AIStudioPoseSkeleton.IS_CHANGED("p.png", source="photo"), "hash of p.png")
            self.assertIs(nodes.AIStudioPoseSkeleton.VALIDATE_INPUTS("p.png"), True)
            self.assertIn("gone.png", nodes.AIStudioPoseSkeleton.VALIDATE_INPUTS("gone.png"))
            self.assertIs(nodes.AIStudioPoseSkeleton.VALIDATE_INPUTS(None), True)  # linked


class PromptTests(unittest.TestCase):
    def setUp(self):
        self.encoded, self.asked = [], []

        class Vae:
            other = "kept"

            def encode(_self, pixels):
                self.encoded.append(pixels)
                return f"latent of {pixels}"

        def provide(name, *, method=None, feature=None, args=(), kwargs=None):
            if name == "ConditioningSetTimestepRange":
                cond, start, end = args
                return ([[text, {**meta, "start_percent": start, "end_percent": end}] for text, meta in cond],)
            self.asked.append((name, method, kwargs))
            return ([[kwargs["prompt"], {"reference_latents": [kwargs["vae"].encode("pixels")], "vae": kwargs["vae"].other}]],)

        self.vae = Vae()
        for module in (nodes, sys.modules["comfy_custom_nodes.ai_studio_forge_parity.studio_nodes"]):
            patcher = mock.patch.object(module, "invoke_provider", side_effect=provide)
            patcher.start()
            self.addCleanup(patcher.stop)

    def encode(self, text="a man", negative="bad", **more):
        return nodes.AIStudioMossPose().encode("clip", self.vae, "skeleton", text, negative, 10, **more)

    def test_both_prompts_get_the_skeleton_in_the_format_it_was_trained_with(self):
        positive, negative = self.encode()
        self.assertEqual([positive[0][0], negative[0][0]], ["a man", "bad"])
        for name, method, given in self.asked:
            self.assertEqual((name, method), ("TextEncodeMOSSImageEdit", "execute"))
            self.assertEqual((given["edit_format"], given["images"], given["clip"]), ("ai-toolkit", {"image_0": "skeleton"}, "clip"))
        self.assertIs(positive[0][1]["reference_latents"][0], negative[0][1]["reference_latents"][0])
        self.assertEqual((len(self.encoded), positive[0][1]["vae"]), (1, "kept"))  # one encode for every prompt

    def test_prompt_editing_and_layout_boxes_still_work(self):
        box = {"kind": "character", "x0": 0, "y0": 0, "x1": 500, "y1": 1000, "desc": "a man", "text": "", "colors": []}
        layout = json.dumps({"width": 1024, "height": 1024, "boxes": [box]})
        positive, negative = self.encode("[day:night:0.5]", forge_syntax=True, layout=layout)
        self.assertEqual([text for text, _ in positive], [layout_prompt(word, [box], 1024, 1024) for word in ("day", "night")])
        self.assertEqual([(meta["start_percent"], meta["end_percent"]) for _, meta in positive], [(0.0, 0.5), (0.5, 1.0)])
        self.assertEqual(negative[0][0], "bad")


if __name__ == "__main__":
    unittest.main()
