"""Unit tests for sampler step progress, workspace PNG parameters metadata, Anima LoRA & Routed LoRA."""
from __future__ import annotations

import io
import json
import struct
import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock

from PIL import Image

from backends.base import GenerationResult
from backends.comfyui_backend import ComfyUIBackend
from backends.comfyui_progress import ProgressTracker
from core.comfy_workflow_compiler import ComfyWorkflowCompiler, parse_lora_tags
from core.comfy_workflows import build_family_workflow
from core.creator_workflows import CreatorWorkflowError
from core.image_metadata import extract_from_pil
from core.png_chunks import read_text_chunks
from core.routed_lora import (
    apply_routed_card_to_prompt,
    inspect_routed_file,
    normalize_routed,
    routed_lora_tag,
    routed_plan,
)
from core.workspace_generation import run_workspace_generation, validated_workspace_params


def _make_png_bytes(color=(12, 34, 56, 255)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGBA", (64, 64), color).save(buf, format="PNG")
    return buf.getvalue()


def _make_routed_safetensors(path: Path, *, triggers=("@alpha", "@beta"), strip_trigger=True) -> None:
    routing = {
        "version": 1,
        "format": "routed-lokr-native",
        "num_experts": len(triggers),
        "triggers": list(triggers),
        "strip_trigger": strip_trigger,
        "separator": ", ",
        "knots": [
            {"expert": idx, "trigger": trig, "label": trig.lstrip("@"), "axis": "artist", "position": float(idx)}
            for idx, trig in enumerate(triggers)
        ],
    }
    header = {
        "__metadata__": {
            "ss_saved_format": "routed-lokr-native",
            "ss_lycoris_algo": "routed-lokr",
            "ss_routed_lokr": json.dumps(routing),
        }
    }
    raw = json.dumps(header).encode("utf-8")
    path.write_bytes(struct.pack("<Q", len(raw)) + raw)


class SamplerStepProgressTests(unittest.TestCase):
    def test_tracker_exposes_planned_and_live_sampler_steps_without_breaking_percent(self):
        workflow = {
            "1": {"class_type": "UNETLoader", "inputs": {"unet_name": "Anima-2.9B.safetensors"}},
            "2": {"class_type": "KSampler", "inputs": {"steps": 32}},
            "3": {"class_type": "VAEDecode", "inputs": {}},
        }
        tracker = ProgressTracker(workflow)
        self.assertEqual(tracker.planned_sampler_steps, 32)

        u0 = tracker.consume({"type": "executing", "data": {"node": "1"}})
        self.assertEqual((u0.step, u0.total), (0, 100))
        self.assertEqual((u0.sampler_step, u0.sampler_total), (None, 32))

        u1 = tracker.consume({"type": "progress", "data": {"node": "2", "value": 8, "max": 32}})
        self.assertEqual(u1.total, 100)
        self.assertEqual((u1.sampler_step, u1.sampler_total), (8, 32))

        u2 = tracker.consume({"type": "execution_success", "data": {}})
        self.assertEqual((u2.step, u2.total), (100, 100))
        self.assertEqual((u2.sampler_step, u2.sampler_total), (32, 32))

    def test_wait_for_result_emits_sampler_steps_when_opted_in(self):
        workflow = {
            "1": {"class_type": "UNETLoader", "inputs": {}},
            "2": {"class_type": "KSampler", "inputs": {"steps": 32}},
            "3": {"class_type": "PreviewImage", "inputs": {}},
        }
        messages = [
            json.dumps({"type": "executing", "data": {"prompt_id": "p1", "node": "1"}}),
            json.dumps({"type": "progress", "data": {"prompt_id": "p1", "node": "2", "value": 1, "max": 32}}),
            json.dumps({"type": "progress", "data": {"prompt_id": "p1", "node": "2", "value": 16, "max": 32}}),
            json.dumps({"type": "execution_success", "data": {"prompt_id": "p1"}}),
        ]

        class FakeWS:
            def __init__(self, items):
                self._items = iter(items)
            def settimeout(self, _t):
                pass
            def recv(self):
                return next(self._items)

        backend = ComfyUIBackend("http://127.0.0.1:8188")
        backend._fetch_result_artifacts = MagicMock(return_value=GenerationResult(success=True, image_data=b"ok"))

        seen_steps = []
        def on_steps(step, total, preview):
            seen_steps.append((step, total))
        on_steps._prefer_sampler_steps = True

        res = backend._wait_for_result(FakeWS(messages), "p1", on_steps, tracker=ProgressTracker(workflow))
        self.assertTrue(res.success)
        self.assertEqual(seen_steps, [(0, 32), (1, 32), (16, 32), (32, 32)])

        # Plain callback without _prefer_sampler_steps keeps 0..100 contract
        seen_pct = []
        res2 = backend._wait_for_result(
            FakeWS(messages), "p1", lambda s, t, _p: seen_pct.append((s, t)), tracker=ProgressTracker(workflow)
        )
        self.assertTrue(res2.success)
        self.assertTrue(all(total == 100 for _step, total in seen_pct))


class WorkspaceMetadataAndAnimaLoraTests(unittest.TestCase):
    def test_workspace_generation_embeds_a1111_parameters_chunk_losslessly(self):
        built = build_family_workflow("anima", "t2i", {"prompt": "blue sky"})
        schema = dict.fromkeys(built.required_node_types, {})

        class DummyBackend:
            def get_backend_type(self):
                return "comfyui"
            def get_object_info(self):
                return schema
            def run_workflow(self, _graph, _cb=None):
                return GenerationResult(success=True, image_data=_make_png_bytes((7, 8, 9, 255)))

        payload = {
            "_workspace_params": validated_workspace_params({"workspace_family": "anima"}),
            "prompt": "1girl, blue sky",
            "negative_prompt": "blurry",
            "steps": 32,
            "cfg_scale": 4.5,
            "seed": 12345,
            "width": 832,
            "height": 1216,
            "sampler_name": "ER SDE",
            "scheduler": "Simple",
            "_routed_summary": "multi7: alpha 0.707, beta 0.707, shared 1",
        }
        result = run_workspace_generation(DummyBackend(), "t2i", payload)
        self.assertTrue(result.success)
        chunks = read_text_chunks(io.BytesIO(result.image_data))
        self.assertIn("parameters", chunks)
        self.assertIn("1girl, blue sky", chunks["parameters"])
        self.assertIn("Negative prompt: blurry", chunks["parameters"])
        self.assertIn("Steps: 32", chunks["parameters"])
        self.assertIn("Seed: 12345", chunks["parameters"])
        self.assertIn("Routed:", chunks["parameters"])

        with Image.open(io.BytesIO(result.image_data)) as img:
            self.assertEqual(img.getpixel((0, 0)), (7, 8, 9, 255))
            meta = extract_from_pil(img)
            self.assertEqual(meta.prompt, "1girl, blue sky")
            self.assertEqual(meta.negative_prompt, "blurry")

    def test_anima_workspace_wires_ai_studio_lora_stack_when_lora_tags_present(self):
        built = build_family_workflow(
            "anima", "t2i",
            {"prompt": "1girl, @alpha, <lora:multi7_routed:1.0:rc=1:sh=1:mf=1:e0=1>"},
            object_info={"AIStudioLoraStack": {}, "UNETLoader": {}, "CLIPLoader": {}, "VAELoader": {}},
        )
        graph = built.workflow
        stacks = [(nid, node["inputs"]) for nid, node in graph.items() if node["class_type"] == "AIStudioLoraStack"]
        self.assertEqual(len(stacks), 1)
        stack_id, stack_inputs = stacks[0]
        self.assertIn("<lora:multi7_routed:1.0:rc=1:sh=1:mf=1:e0=1>", stack_inputs["positive"])
        encoders = [node["inputs"] for node in graph.values() if node["class_type"] == "CLIPTextEncode"]
        self.assertTrue(any(enc["text"] == [stack_id, 2] for enc in encoders))
        self.assertTrue(any(enc["text"] == [stack_id, 3] for enc in encoders))

    def test_anima_workspace_rejects_routed_tags_if_stack_node_missing(self):
        with self.assertRaisesRegex(CreatorWorkflowError, "AIStudioLoraStack"):
            build_family_workflow(
                "anima", "t2i",
                {"prompt": "1girl, <lora:multi7_routed:1.0:rc=1:sh=1:mf=1:e0=1>"},
                object_info={"UNETLoader": {}, "CLIPLoader": {}, "VAELoader": {}, "LoraLoader": {}},
            )

    def test_compiler_routes_rc1_tags_through_ai_studio_lora_stack(self):
        loras, cleaned = parse_lora_tags("1girl, <lora:multi7:1:rc=1:sh=1:mf=1:e0=0.8>, <lora:plain:0.6>")
        self.assertEqual(cleaned[0], "1girl")
        self.assertEqual(len(loras), 2)
        self.assertTrue(loras[0].is_routed_tag)
        self.assertFalse(loras[1].is_routed_tag)

        compiler = ComfyWorkflowCompiler(object_info=None)
        graph = compiler.compile("txt2img", "anima.safetensors", {
            "prompt": "1girl, <lora:multi7:1:rc=1:sh=1:mf=1:e0=0.8>, <lora:plain:0.6>",
            "negative_prompt": "",
            "steps": 20, "cfg_scale": 4.5, "width": 832, "height": 1216,
            "sampler_name": "Euler", "scheduler": "Normal", "seed": 7,
        })
        stacks = [n for n in graph.values() if n["class_type"] == "AIStudioLoraStack"]
        self.assertEqual(len(stacks), 1)
        self.assertIn("rc=1", stacks[0]["inputs"]["positive"])
        plain_loaders = [n for n in graph.values() if n["class_type"] in ("ForgeNeoAnimaLoraLoader", "LoraLoader")]
        self.assertEqual(len(plain_loaders), 1)
        self.assertEqual(plain_loaders[0]["inputs"]["lora_name"], "plain")


class RoutedLoraCoreTests(unittest.TestCase):
    def test_inspect_routed_safetensors_and_apply_card(self):
        with tempfile.TemporaryDirectory() as tmp:
            fp = Path(tmp) / "multi7-000010.safetensors"
            _make_routed_safetensors(fp, triggers=("@alpha", "@beta"), strip_trigger=True)
            meta = inspect_routed_file(str(fp), name="ANIMA\\multi7-000010.safetensors")
            self.assertIsNotNone(meta)
            self.assertEqual(meta["run"], "multi7")
            self.assertEqual(meta["triggers"], ["@alpha", "@beta"])
            self.assertEqual(meta["labels"], ["alpha", "beta"])
            self.assertTrue(meta["strip_trigger"])

            state = normalize_routed({
                "on": True,
                "cap": "auto",
                "files": [{
                    "on": True,
                    "name": "ANIMA\\multi7-000010.safetensors",
                    "strength": 1.0,
                    "shared": "auto",
                    "artists": {"@alpha": 1.0, "@beta": 1.0},
                    "meta": meta,
                }],
            })
            plans = routed_plan(state, "Anima-2.9B.safetensors")
            self.assertEqual(len(plans), 1)
            tag = routed_lora_tag(plans[0])
            self.assertIn(":rc=1:sh=1:mf=0.707107:e0=0.707107:e1=0.707107>", tag)

            prompt, filtered, summary = apply_routed_card_to_prompt(
                "1girl, @alpha, <lora:multi7-000010:0.9>",
                [
                    {"name": "ANIMA\\multi7-000010.safetensors", "weight": 1.0, "enabled": True},
                    {"name": "other_style.safetensors", "weight": 0.5, "enabled": True},
                ],
                state,
                is_anima=True,
            )
            self.assertEqual([e["name"] for e in filtered], ["other_style.safetensors"])
            self.assertNotIn("@alpha", prompt)
            self.assertNotIn("<lora:multi7-000010:0.9>", prompt)
            self.assertIn(tag, prompt)
            self.assertIn("alpha", summary)

            # Non-Anima model leaves prompt and LoRA entries untouched
            p2, f2, s2 = apply_routed_card_to_prompt(
                "1girl, @alpha", [{"name": "ANIMA\\multi7-000010.safetensors", "weight": 1.0, "enabled": True}],
                state, is_anima=False,
            )
            self.assertEqual(p2, "1girl, @alpha")
            self.assertEqual(len(f2), 1)
            self.assertEqual(s2, "")

            # Adjustable routed limit=1.5 keeps 1.0 + 1.0 uncapped (sqrt(2) <= 1.5)
            state15 = normalize_routed({**state, "limit": 1.5})
            self.assertEqual(state15["limit"], 1.5)
            plans15 = routed_plan(state15, "Anima-2.9B.safetensors")
            self.assertAlmostEqual(plans15[0].coefs[0][1], 1.0, places=5)
            self.assertAlmostEqual(plans15[0].coefs[1][1], 1.0, places=5)


class LoraMixTests(unittest.TestCase):
    def test_lora_mix_decorates_tags_and_wires_anima_and_compiler(self):
        from core.lora_mix import apply_mix_groups_to_entries, lora_mix_infotext, normalize_lora_mix
        from core.lora_stack import UNIT_MULTIPLIER, append_lora_stack_to_prompt

        mix = normalize_lora_mix({
            "on": True,
            "norm": "l2",
            "limit": 1.5,
            "equalize": True,
            "emphasis": True,
            "fit": True,
            "order_free_dora": True,
            "apply_all": True,
        })
        self.assertEqual(mix["limit"], 1.5)
        self.assertIn("l2<=1.5", lora_mix_infotext(mix))
        self.assertIn("equalize", lora_mix_infotext(mix))

        entries = apply_mix_groups_to_entries([
            {"name": "style_a.safetensors", "weight": 1.0, "enabled": True, "mixShare": 1.5},
            {"name": "style_b.safetensors", "weight": 0.8, "enabled": True, "mixShare": 0.5},
            {"name": "detail_c.safetensors", "weight": 0.5, "enabled": True, "mixGroup": "off", "mixShare": 2.0},
        ], mix)
        prompt = append_lora_stack_to_prompt("1girl", entries, unit=UNIT_MULTIPLIER, include_mix=True)
        self.assertIn("<lora:style_a.safetensors:1.50:mix=style>", prompt)
        self.assertIn("<lora:style_b.safetensors:0.40:mix=style>", prompt)
        self.assertIn("<lora:detail_c.safetensors:0.50>", prompt)
        self.assertNotIn("detail_c.safetensors:0.50:mix=", prompt)

        # ANIMA workspace passes mix_* kwargs to AIStudioLoraStack and chains order-free DoRA
        built = build_family_workflow(
            "anima", "t2i",
            {"prompt": prompt, "lora_mix": mix},
            object_info={
                "AIStudioLoraStack": {}, "ForgeNeoDoraInferenceMode": {},
                "UNETLoader": {}, "CLIPLoader": {}, "VAELoader": {},
            },
        )
        graph = built.workflow
        stacks = [n["inputs"] for n in graph.values() if n["class_type"] == "AIStudioLoraStack"]
        self.assertEqual(len(stacks), 1)
        self.assertEqual(stacks[0]["mix_norm"], "l2")
        self.assertEqual(stacks[0]["mix_limit"], 1.5)
        self.assertTrue(stacks[0]["mix_equalize"])
        self.assertTrue(stacks[0]["mix_emphasis"])
        self.assertTrue(stacks[0]["mix_fit"])
        doras = [n["inputs"] for n in graph.values() if n["class_type"] == "ForgeNeoDoraInferenceMode"]
        self.assertEqual(len(doras), 1)
        self.assertEqual(doras[0]["multi_lora"], "order-free (each from W0)")

        # Classic compiler also routes mix= tags through AIStudioLoraStack + order-free DoRA
        compiler = ComfyWorkflowCompiler(object_info=None)
        cgraph = compiler.compile("txt2img", "anima.safetensors", {
            "prompt": prompt, "negative_prompt": "", "steps": 20, "cfg_scale": 4.5,
            "width": 832, "height": 1216, "sampler_name": "Euler", "scheduler": "Normal",
            "seed": 7, "_lora_mix": mix,
        })
        cstacks = [n["inputs"] for n in cgraph.values() if n["class_type"] == "AIStudioLoraStack"]
        self.assertEqual(len(cstacks), 1)
        self.assertEqual(cstacks[0]["mix_limit"], 1.5)
        self.assertTrue(cstacks[0]["mix_equalize"])
        cdoras = [n["inputs"] for n in cgraph.values() if n["class_type"] == "ForgeNeoDoraInferenceMode"]
        self.assertEqual(len(cdoras), 1)


if __name__ == "__main__":
    unittest.main()
