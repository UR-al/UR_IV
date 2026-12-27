"""MOSS-Image layout boxes in the studio (pack 1.34.0): the prompt they make, who gets it, the image's text and back."""
import json
import random
import unittest
from unittest import mock

from comfy_custom_nodes.ai_studio_forge_parity import generation, sam3_nodes
from comfy_custom_nodes.ai_studio_forge_parity import studio_moss_layout as ml
from comfy_custom_nodes.ai_studio_forge_parity import studio_nodes as nodes
from comfy_custom_nodes.ai_studio_forge_parity import studio_state as ss
from comfy_custom_nodes.ai_studio_forge_parity import studio_wildcards as sw
from comfy_custom_nodes.ai_studio_forge_parity.studio_infotext import build_infotext
from comfy_custom_nodes.ai_studio_forge_parity.studio_infotext_read import parse_infotext
from comfy_custom_nodes.ai_studio_forge_parity.xyz_plan import plan_xyz

MOSS = "moss_image_base_bf16.safetensors"
NO_SCENE = {"meta": "", "canvas": "", "colors": []}


def box(kind="character", area=(100, 0, 500, 1000), desc="a man", **more):
    x0, y0, x1, y1 = area
    return {"kind": kind, "x0": x0, "y0": y0, "x1": x1, "y1": y1, "desc": desc, "text": "", "colors": [], **more}


def state(boxes=None, on=True, **more):
    return ss.normalize_state({"unet": MOSS, "prompt": "two men", "moss_layout": {"on": on, "boxes": [box()] if boxes is None else boxes}, **more})


def request(boxes, width=1024, height=1024, **scene):
    return json.dumps({"width": width, "height": height, "boxes": boxes, **scene})


def encode(text):
    """A stand-in for CLIPTextEncode: the conditioning is the text."""
    return [[text, {"pooled_output": None}]]


class SettingsTests(unittest.TestCase):
    def test_the_card_starts_off_and_empty(self):
        self.assertEqual(ss.normalize_state({})["moss_layout"], {"on": False, "boxes": [], **NO_SCENE})

    def test_a_box_is_cleaned(self):
        raw = {"on": True, "junk": 1, "boxes": [
            "bad", {"kind": "character"}, {"x0": 0, "y0": 0, "x1": True, "y1": 5},
            {"kind": "who", "x0": 900.4, "y0": -5, "x1": 100, "y1": 2000, "desc": 3, "text": None, "colors": ["#AABBCC", "red", 1]},
            {"kind": "text", "x0": 995, "y0": 500, "x1": 996, "y1": 501, "text": "HI"}]}
        self.assertEqual(ml.normalize_moss_layout(raw), {"on": True, "boxes": [
            box("object", (100, 0, 900, 1000), "", colors=["#aabbcc"]),
            box("text", (980, 500, 1000, 520), "", text="HI")], **NO_SCENE})
        got = ml.normalize_moss_layout({"meta": " poster, flyer ", "canvas": "collage", "colors": ["#ABCDEF", "red"]})
        self.assertEqual({key: got[key] for key in NO_SCENE}, {"meta": " poster, flyer ", "canvas": "collage", "colors": ["#abcdef"]})
        self.assertEqual(ml.normalize_moss_layout({"meta": 3, "canvas": "Single", "colors": "red"}), {"on": False, "boxes": [], **NO_SCENE})
        many = ml.normalize_moss_layout({"boxes": [box(colors=["#000000"] * 9)] * 70})["boxes"]
        self.assertEqual((len(many), len(many[0]["colors"])), (ml.MAX_BOXES, ml.MAX_COLORS))

    def test_a_box_that_says_nothing_stays_out(self):
        boxes = [box(desc=" "), box(desc="<lora:x:1>"), box("text", desc="blue"), box("text", desc="", text="HI"), box()]
        self.assertEqual(ml.usable_boxes(boxes), boxes[3:])

    def test_only_a_moss_run_with_the_card_on_uses_them(self):
        self.assertEqual(ss.effective_moss_layout(state()), [box()])
        self.assertEqual(ss.effective_moss_layout(state(on=False)), [])
        self.assertEqual(ss.effective_moss_layout(state(unet="anima.safetensors")), [])


class PromptTests(unittest.TestCase):
    def test_it_is_the_format_of_the_guide(self):
        """USERGUIDE.md, "Layout Prompts": pixels from the canvas centre, [y0, x0, y1, x1]."""
        text = ml.layout_prompt("a poster", [
            box("text", (125, 94, 875, 219), "Large title", text="EXPLORE\nNOW", colors=["#0000ff"]),
            box("object", (219, 312, 781, 875), "a blue mountain")], 1024, 1024)
        self.assertEqual(json.loads(text), {
            "summary": {"caption": "a poster"},
            "items": [
                {"label": "text", "caption": "Large title", "text": "EXPLORE\nNOW", "palette": ["#0000ff"], "bbox": [-416, -384, -287, 384]},
                {"label": "object", "caption": "a blue mountain", "bbox": [-193, -288, 384, 288]}],
            "bbox_coord_space": "abs_centralized", "bbox_format": "yxyx"})
        self.assertEqual(list(json.loads(text)["items"][0]), ["label", "caption", "text", "palette", "bbox"])
        self.assertNotIn('": ', text)  # one compact line, as the official compiler writes it
        self.assertNotIn("\n", text)

    def test_what_the_whole_picture_is_goes_into_the_summary(self):
        scene = {"meta": "poster, (big:1.2),, flat art ", "canvas": "multi_panel", "colors": ["#112233"]}
        text = ml.layout_prompt("two men", [box()], 1024, 1024, scene)
        self.assertEqual(list(json.loads(text)["summary"].items()), [("meta", ["poster", "(big:1.2)", "flat art"]), ("canvas", "multi_panel"),
                                                                     ("caption", "two men"), ("palette", ["#112233"])])
        self.assertEqual(ml.layout_prompt("two men", [box()], 1024, 1024, {"meta": " , ", "canvas": "", "colors": []}), ml.layout_prompt("two men", [box()], 1024, 1024))

    def test_the_whole_canvas_and_an_uneven_size(self):
        items = json.loads(ml.layout_prompt("", [box(area=(0, 0, 1000, 1000)), box(area=(0, 500, 333, 1000))], 832, 1216))["items"]
        self.assertEqual([item["bbox"] for item in items], [[-608, -416, 608, 416], [0, -416, 608, -138]])

    def test_a_text_box_without_a_description_and_other_languages(self):
        item = json.loads(ml.layout_prompt("", [box("text", desc="", text="안녕 \"둘\"")], 1024, 1024))["items"][0]
        self.assertEqual((item["caption"], item["text"]), ("text", "안녕 \"둘\""))
        self.assertIn("안녕", ml.layout_prompt("", [box("text", desc="", text="안녕")], 1024, 1024))

    def test_parentheses_reach_the_tokenizer_as_in_a_plain_prompt(self):
        r"""ComfyUI's tokenizer turns ``\(`` into ``(`` before anything else; what is left must be valid JSON."""
        text = ml.layout_prompt(r"wang \(arknights\), (sky:1.2)", [box(desc=r"ling \(arknights\)"), box("text", desc="", text="(a) \\(b\\)")], 1024, 1024)
        self.assertIn(r"wang \(arknights\), (sky:1.2)", text)
        read = json.loads(text.replace("\\)", ")").replace("\\(", "("))
        self.assertEqual(read["summary"]["caption"], "wang (arknights), (sky:1.2)")
        self.assertEqual([read["items"][0]["caption"], read["items"][1]["text"]], ["ling (arknights)", "(a) (b)"])
        self.assertIn(r'"text":"\(a\) \(b\)"', text)  # the lettering never holds a weight

    def test_a_smiley_does_not_open_a_weight_over_the_boxes_after_it(self):
        text = ml.layout_prompt("a", [box(desc=":( , (red:1.2)"), box(desc="b")], 1024, 1024)
        self.assertIn(r":\( , \(red:1.2\)", text)

    def test_lora_tags_of_a_box_are_dropped(self):
        self.assertEqual(json.loads(ml.layout_prompt("a", [box(desc="a man <lora:x:0.5>, red")], 1024, 1024))["items"][0]["caption"], "a man , red")


class EncodeTests(unittest.TestCase):
    def setUp(self):
        for module, name in ((nodes, "_plain_encode"), (sam3_nodes, "_encode_prompt")):
            patcher = mock.patch.object(module, name, side_effect=lambda clip, text: encode(text))
            patcher.start()
            self.addCleanup(patcher.stop)

    def test_the_prompt_node_writes_the_layout(self):
        node = nodes.AIStudioPromptEncode()
        (cond,), = node.encode("clip", "two men", 30, False, request([box()])),
        self.assertEqual(cond[0][0], ml.layout_prompt("two men", [box()], 1024, 1024))
        self.assertEqual(node.encode("clip", "two men", 30, False), (encode("two men"),))
        self.assertEqual(node.encode("clip", "two men", 30, False, ""), (encode("two men"),))
        with self.assertRaises(ValueError):
            node.encode("clip", "two men", 30, False, "{broken")
        scene = {"meta": "poster", "canvas": "single", "colors": []}
        (cond,) = node.encode("clip", "two men", 30, False, request([box()], **scene))
        self.assertEqual(cond[0][0], ml.layout_prompt("two men", [box()], 1024, 1024, scene))
        self.assertEqual(ml.layout_for_size(cond, encode, 1536, 1536)[0][0], ml.layout_prompt("two men", [box()], 1536, 1536, scene))

    def test_the_new_input_is_last_optional_and_out_of_sight(self):
        spec = nodes.AIStudioPromptEncode.INPUT_TYPES()
        self.assertEqual(list(spec["required"]), ["clip", "text", "steps", "forge_syntax"])
        kind, options = spec["optional"]["layout"]
        self.assertEqual((kind, options["default"], options["socketless"], options["dynamicPrompts"]), ("STRING", "", True, False))

    def test_prompt_editing_works_inside(self):
        ranges = lambda *a, args, **k: ([[t, {**m, "start_percent": args[1], "end_percent": args[2]}] for t, m in args[0]],)
        with mock.patch.object(nodes, "invoke_provider", side_effect=ranges):
            cond, = nodes.AIStudioPromptEncode().encode("clip", "[day:night:0.5] sky", 10, True, request([box()]))
        self.assertEqual([json.loads(text)["summary"]["caption"] for text, _ in cond], ["day sky", "night sky"])
        again = ml.layout_for_size(cond, encode, 2048, 2048)
        self.assertEqual([(json.loads(text)["summary"]["caption"], meta["start_percent"], meta["end_percent"]) for text, meta in again],
                         [("day sky", 0.0, 0.5), ("night sky", 0.5, 1.0)])
        self.assertEqual(json.loads(again[0][0])["items"][0]["bbox"], [-1024, -820, 1024, 0])

    def layout(self, width=1024, height=1024):
        return ml.encode_layout(encode, "two men", {"width": width, "height": height, "boxes": [box()]})

    def test_another_size_moves_the_boxes_along(self):
        cond = self.layout()
        self.assertIs(ml.layout_for_size(cond, encode, 1024, 1024), cond)
        bigger = ml.layout_for_size(cond, encode, 1536, 1536)
        self.assertEqual(bigger[0][0], ml.layout_prompt("two men", [box()], 1536, 1536))
        self.assertEqual(ml.layout_for_size(bigger, encode, 1024, 1024)[0][0], cond[0][0])
        plain = encode("two men")
        self.assertIs(ml.layout_for_size(plain, encode, 9, 9), plain)

    def test_a_crop_gets_the_words_alone(self):
        self.assertEqual(ml.without_layout(self.layout(), encode), encode("two men"))
        plain = encode("two men")
        self.assertIs(ml.without_layout(plain, encode), plain)

    def test_conditioning_of_another_shape_is_left_alone(self):
        """Every Hires and SAM3 pass asks, on any model and after any node: the question must not be what stops it."""
        for other in (None, [], "positive", ["positive"], [["tensor"]], [["tensor", None]], [("tensor", {}, 1)], object()):
            self.assertIs(ml.layout_for_size(other, encode, 64, 64), other)
            self.assertIs(ml.without_layout(other, encode), other)

    def test_an_encoder_that_answers_several_entries_is_asked_once(self):
        two = lambda text: [[text, {"n": 1}], [text, {"n": 2}]]
        cond = ml.encode_layout(two, "x", {"width": 64, "height": 64, "boxes": [box()]})
        self.assertEqual([meta["n"] for _, meta in ml.without_layout(cond, two)], [1, 2])

    def test_the_detailers_crop_gets_no_layout_and_a_whole_inpaint_keeps_it(self):
        cond = self.layout()
        self.assertEqual(sam3_nodes.ForgeNeoSAM3Detailer()._pass_positive(cond, "clip", True), encode("two men"))
        self.assertEqual(sam3_nodes.ForgeNeoSAM3Detailer()._pass_positive(cond, "clip", False), encode("two men"))
        self.assertIs(sam3_nodes.AIStudioInpaintDetailer()._pass_positive(cond, "clip", False), cond)
        self.assertEqual(sam3_nodes.AIStudioInpaintDetailer()._pass_positive(cond, "clip", True), encode("two men"))

    def test_hires_asks_for_its_own_size(self):
        with mock.patch.object(generation, "invoke_provider", side_effect=lambda *a, args, **k: (encode(args[1]),)):
            out = generation.hires_layout(self.layout(), "clip", 1536, 1536)
            self.assertEqual(out[0][0], ml.layout_prompt("two men", [box()], 1536, 1536))
            with self.assertRaisesRegex(RuntimeError, "CLIP"):
                generation.hires_layout(self.layout(), None, 1536, 1536)
            self.assertEqual(generation.hires_layout(encode("a"), None, 1536, 1536), encode("a"))


class AroundTheRunTests(unittest.TestCase):
    def test_the_images_text_says_it_and_reads_back(self):
        boxes = [box(desc='red, "tall": man'), box("text", (0, 0, 1000, 200), "", text="A\nB", colors=["#112233"]), box(desc="")]
        text = build_infotext(state(boxes), seed=7)
        self.assertIn("MOSS layout: ", text)
        self.assertEqual(text.count("\n"), 1)  # the prompt's line and the settings' one
        self.assertEqual(parse_infotext(text)["settings"]["moss_layout"], {"on": True, "boxes": boxes[:2], **NO_SCENE})
        scene = {"meta": 'poster, "A"', "canvas": "collage", "colors": ["#112233"]}
        given = state(boxes)
        given["moss_layout"].update(scene)
        self.assertEqual(parse_infotext(build_infotext(given, seed=7))["settings"]["moss_layout"], {"on": True, "boxes": boxes[:2], **scene})
        self.assertTrue(text.startswith("two men\n"))  # the prompt itself stays readable
        for other in (state(on=False), state([]), state(unet="anima.safetensors")):
            self.assertNotIn("MOSS layout", build_infotext(other, seed=7))
        self.assertEqual(parse_infotext(build_infotext(state(on=False), seed=7))["settings"]["moss_layout"], {"on": False})
        self.assertEqual(ml.read_moss_layout({ml.LAYOUT_TEXT_KEY: "[broken"}), {"on": False})

    def test_wildcards_of_a_box_are_drawn_with_the_images_seed(self):
        lookup = {"hair": [["red hair"]]}.get
        given = state([box(desc="{a|b} man, __hair__"), box("text", desc="x", text="{a|b}")])
        self.assertTrue(sw.uses_wildcards(given))
        out, missing = sw.expand_state(given, 5, lookup)
        self.assertIn(out["moss_layout"]["boxes"][0]["desc"], ("a man, red hair", "b man, red hair"))
        self.assertEqual(out["moss_layout"]["boxes"][1]["text"], "{a|b}")  # the lettering is what was typed
        self.assertEqual(missing, [])
        self.assertEqual(sw.expand_state(given, 5, lookup)[0], out)
        self.assertFalse(sw.uses_wildcards({**given, "moss_layout": {**given["moss_layout"], "on": False}}))

    def plan(self, given, *axes):
        return plan_xyz(given, [{"axis": axis, "text": text} for axis, text in axes], {}, rng=random.Random(1), families={MOSS: "moss"})

    def test_the_xyz_switch(self):
        out = self.plan(state(on=False, seed=5), ("sw.moss_layout.on", "True, False"))
        self.assertEqual(out.errors, [])
        self.assertEqual([cell.state["moss_layout"]["on"] for cell in out.cells], [True, False])
        self.assertEqual({cell.state["prompt"] for cell in out.cells}, {"two men"})
        self.assertIn("박스", self.plan(state([box(desc="")], seed=5), ("sw.moss_layout.on", "True, False")).errors[0])

    def test_prompt_sr_reaches_the_boxes_of_a_run_that_has_them(self):
        given = state([box(desc="red hair"), box("text", desc="", text="red")], seed=5)
        out = self.plan(given, ("prompt_sr", "red, blue"))
        self.assertEqual(out.errors, [])
        self.assertEqual([[b["desc"] or b["text"] for b in cell.state["moss_layout"]["boxes"]] for cell in out.cells],
                         [["red hair", "red"], ["blue hair", "blue"]])
        beside = self.plan(given, ("sw.moss_layout.on", "True, False"), ("prompt_sr", "red, blue"))
        self.assertEqual((beside.errors, len(beside.cells)), ([], 4))  # the column without the boxes stays as it is
        off = {**given, "moss_layout": {**given["moss_layout"], "on": False}}
        self.assertIn("did not find", self.plan(off, ("prompt_sr", "red, blue")).errors[0])


if __name__ == "__main__":
    unittest.main()
