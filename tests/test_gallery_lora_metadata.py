"""갤러리 표시 전용 LoRA 정보. 모델을 실행하지 않고 임시 PNG만 사용한다."""
import json
import tempfile
import unittest
from pathlib import Path

from PIL import Image, PngImagePlugin

from core.comfy_metadata import parse_comfy_metadata
from core.image_metadata import extract_from_file, metadata_ui_fields
from tests.test_image_metadata import graph_fixture


class GalleryLoraMetadataTests(unittest.TestCase):
    def test_png_reports_only_the_model_chain_in_load_order(self):
        graph = graph_fixture()
        graph["11"] = {"class_type": "LoraLoader", "inputs": {
            "model": ["1", 0], "clip": ["1", 1], "lora_name": "sea.safetensors",
            "strength_model": 0.7, "strength_clip": 0.25}}
        graph["12"] = {"class_type": "ForgeNeoAnimaLoraLoaderModelOnly", "inputs": {
            "model": ["11", 0], "lora_name": "cloud.safetensors", "strength_model": -0.4}}
        graph["13"] = {"class_type": "LoraLoaderModelOnly", "inputs": {
            "model": ["11", 0], "lora_name": "unused", "strength_model": 1}}
        graph["3"]["inputs"].update(model=["12", 0], seed=18446744073709551615)
        graph["7"]["inputs"]["clip"] = ["11", 1]
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "fixture.png"
            info = PngImagePlugin.PngInfo()
            info.add_text("prompt", json.dumps(graph))
            Image.new("RGB", (4, 4)).save(path, pnginfo=info)
            payload = metadata_ui_fields(extract_from_file(path))
        self.assertEqual(payload["prompt_candidates"][0]["display_loras"],
                         ["sea.safetensors:0.7:0.25", "cloud.safetensors:-0.4"])
        self.assertEqual(payload["prompt"], "a blue bird")
        self.assertNotIn("display_loras", payload["parameters"])
        self.assertNotIn("cloud.safetensors", payload["params_line"])
        self.assertIn("18446744073709551615", payload["params_line"])

    def test_disconnected_muted_invalid_or_dynamic_chain_is_not_guessed(self):
        graph = graph_fixture()
        inputs = {"model": ["1", 0], "lora_name": "sky", "strength_model": 0}
        graph["11"] = {"class_type": "LoraLoaderModelOnly", "inputs": inputs}
        graph["3"]["inputs"]["model"] = ["11", 0]
        for changes in ({}, {"strength_model": ["14", 0]}, {"strength_model": 1, "model": ["11", 0]}):
            inputs.update(changes)
            candidate = parse_comfy_metadata(graph)["candidates"][0]
            self.assertFalse(candidate.get("display_loras"))
        inputs.update(strength_model=1, model=["1", 0])
        graph["3"]["inputs"]["model"] = ["11", 1]
        self.assertFalse(parse_comfy_metadata(graph)["candidates"][0].get("display_loras"))

    def test_routed_stack_retains_written_options_without_injecting_loader_tags(self):
        graph = graph_fixture()
        inputs = {"model": ["1", 0], "clip": ["1", 1], "positive": (
            "<lora:sky:0.65:mix=color>, <lora:leaf:rc=1:e1=0.5>"), "negative": "<lora:sharp:0.2>"}
        graph["11"] = {"class_type": "AIStudioLoraStack", "inputs": inputs}
        graph["12"] = {"class_type": "LoraLoaderModelOnly", "inputs": {
            "model": ["11", 0], "lora_name": "outline", "strength_model": 0.4}}
        graph["3"]["inputs"]["model"] = ["12", 0]
        metadata = parse_comfy_metadata(graph)
        self.assertEqual(metadata["candidates"][0]["display_loras"], [
            "sky:0.65:mix=color", "leaf:rc=1:e1=0.5", "sharp:0.2", "outline:0.4"])
        self.assertEqual(metadata["prompt"], "a blue bird")
        self.assertNotIn("display_loras", metadata["parameters"])
        inputs.update(positive=["42", 0], negative="")
        self.assertEqual(parse_comfy_metadata(graph)["candidates"][0]["display_loras"], ["outline:0.4"])

    def test_workflow_only_respects_widget_layout_and_bypass(self):
        loader = {"id": 11, "type": "LoraLoader", "widgets_values": ["test", 1, 1]}
        workflow = {"nodes": [loader, {"id": 3, "type": "KSampler", "inputs": [{"name": "model", "link": 10}]}],
                    "links": [[10, 11, 0, 3, 0, "MODEL"]]}
        self.assertEqual(parse_comfy_metadata(workflow=workflow)["candidates"][0]["display_loras"], ["test:1"])
        loader["mode"] = 4
        self.assertFalse(parse_comfy_metadata(workflow=workflow)["candidates"][0].get("display_loras"))
        loader.update(type="AIStudioLoraStack", mode=0, widgets_values=[
            "<lora:paper:mix=fine>", "", "l2", 1, False, False, False])
        self.assertEqual(parse_comfy_metadata(workflow=workflow)["candidates"][0]["display_loras"],
                         ["paper:mix=fine"])
