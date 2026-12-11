"""CPU-only unit tests for Phase 2 lossless inference speedups."""
from __future__ import annotations

import io
import json
import unittest
from unittest import mock

from PIL import Image

from backends.comfyui_backend import ComfyUIBackend, _HISTORY_POLL_SCHEDULE
from core.comfy_workflow_compiler import ComfyWorkflowCompiler
from core.comfy_workflows import build_family_workflow
from core.model_capabilities import lossless_acceleration_payload_from_prefs
from scripts.benchmark_comfy_lossless import (
    build_benchmark_profiles,
    compute_image_metrics,
    format_markdown_report,
)


IMAGE_FAMILIES = ("anima", "moss", "krea2", "qwen", "sdxl")


def _nodes(graph: dict, class_type: str):
    return [(k, v["inputs"]) for k, v in graph.items() if v.get("class_type") == class_type]


def _ancestors(graph: dict, *start_ids: str) -> set[str]:
    found: set[str] = set()
    stack = list(start_ids)
    while stack:
        key = stack.pop()
        if key not in found and key in graph:
            found.add(key)
            stack.extend(
                str(val[0])
                for val in graph[key].get("inputs", {}).values()
                if isinstance(val, list) and val
            )
    return found


def _solid_png(rgb: tuple[int, int, int], size: tuple[int, int] = (32, 32)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", size, rgb).save(buf, format="PNG")
    return buf.getvalue()


class WorkspaceVaeAndFastPngTests(unittest.TestCase):
    def test_compile_vae_wires_torch_compile_vae_in_every_family(self):
        for family in (*IMAGE_FAMILIES, "minimax_h3"):
            mode = "t2v" if family == "minimax_h3" else "t2i"
            with self.subTest(family=family):
                plain = build_family_workflow(family, mode, {"prompt": "tea"}).workflow
                self.assertFalse(_nodes(plain, "TorchCompileVAE"))

                compiled = build_family_workflow(
                    family, mode, {"prompt": "tea", "compile_vae": True},
                ).workflow
                vae_nodes = _nodes(compiled, "TorchCompileVAE")
                self.assertEqual(len(vae_nodes), 1)
                compile_id, compile_inputs = vae_nodes[0]
                self.assertEqual(compile_inputs["backend"], "inductor")
                self.assertEqual(compile_inputs["mode"], "default")
                self.assertTrue(compile_inputs["compile_decoder"])
                decode_nodes = _nodes(compiled, "VAEDecode")
                self.assertTrue(decode_nodes)
                self.assertIn(compile_id, _ancestors(compiled, decode_nodes[0][0]))

    def test_fast_png_transfer_switches_image_families_to_preview_image(self):
        for family in IMAGE_FAMILIES:
            with self.subTest(family=family):
                plain = build_family_workflow(family, "t2i", {"prompt": "tea"}).workflow
                self.assertTrue(_nodes(plain, "SaveImage"))
                self.assertFalse(_nodes(plain, "PreviewImage"))

                fast = build_family_workflow(
                    family, "t2i", {"prompt": "tea", "fast_png_transfer": True},
                ).workflow
                self.assertFalse(_nodes(fast, "SaveImage"))
                self.assertEqual(len(_nodes(fast, "PreviewImage")), 1)

    def test_lossless_acceleration_payload_from_prefs_extracts_only_valid_enabled_flags(self):
        self.assertEqual(lossless_acceleration_payload_from_prefs(None), {})
        self.assertEqual(lossless_acceleration_payload_from_prefs({"workspaceAcceleration": {"torch_compile": "off"}}), {})
        extracted = lossless_acceleration_payload_from_prefs({
            "workspaceAcceleration": {
                "torch_compile": "inductor_dynamic",
                "compile_vae": True,
                "fast_png_transfer": True,
                "disable_live_preview": True,
                "attention_mode": "sage",
            }
        })
        self.assertEqual(extracted, {
            "torch_compile": "inductor_dynamic",
            "compile_vae": True,
            "fast_png_transfer": True,
            "disable_live_preview": True,
        })


class ClassicCompilerLosslessTests(unittest.TestCase):
    def _object_info(self, *, advanced: bool = True, builtin: bool = True, vae: bool = True) -> dict:
        info: dict = {
            "CheckpointLoaderSimple": {"input": {"required": {"ckpt_name": [["sdxl.safetensors"]]}}},
            "CLIPTextEncode": {"input": {"required": {"text": ["STRING"], "clip": ["CLIP"]}}},
            "EmptyLatentImage": {"input": {"required": {"width": ["INT"], "height": ["INT"], "batch_size": ["INT"]}}},
            "KSampler": {"input": {"required": {
                "model": ["MODEL"], "seed": ["INT"], "steps": ["INT"], "cfg": ["FLOAT"],
                "sampler_name": [["euler"]], "scheduler": [["normal"]],
                "positive": ["CONDITIONING"], "negative": ["CONDITIONING"],
                "latent_image": ["LATENT"], "denoise": ["FLOAT"],
            }}},
            "VAEDecode": {"input": {"required": {"samples": ["LATENT"], "vae": ["VAE"]}}},
            "ForgeNeoKSamplerCNS": {"input": {"required": {}}},
            "ForgeNeoLatentInput": {"input": {"required": {}}},
            "SaveImage": {"input": {"required": {"images": ["IMAGE"], "filename_prefix": ["STRING"]}}},
            "PreviewImage": {"input": {"required": {"images": ["IMAGE"]}}},
        }
        if advanced:
            info["TorchCompileModelAdvanced"] = {"input": {"required": {}}}
        if builtin:
            info["TorchCompileModel"] = {"input": {"required": {}}}
        if vae:
            info["TorchCompileVAE"] = {"input": {"required": {}}}
        return info

    def test_classic_t2i_applies_torch_compile_vae_compile_and_fast_png(self):
        compiler = ComfyWorkflowCompiler(self._object_info())
        graph = compiler.compile("txt2img", "sdxl.safetensors", {
            "prompt": "sunlit garden",
            "negative_prompt": "",
            "width": 1024,
            "height": 1024,
            "steps": 20,
            "cfg_scale": 7.0,
            "sampler_name": "Euler",
            "scheduler": "normal",
            "save_images": True,
            "torch_compile": "inductor_dynamic",
            "compile_vae": True,
            "fast_png_transfer": True,
        })
        comp_nodes = _nodes(graph, "TorchCompileModelAdvanced")
        self.assertEqual(len(comp_nodes), 1)
        self.assertEqual(comp_nodes[0][1]["dynamic"], "true")
        self.assertEqual(comp_nodes[0][1]["mode"], "default")
        vae_nodes = _nodes(graph, "TorchCompileVAE")
        self.assertEqual(len(vae_nodes), 1)
        self.assertFalse(_nodes(graph, "SaveImage"))
        self.assertEqual(len(_nodes(graph, "PreviewImage")), 1)

    def test_classic_t2i_gracefully_warns_when_compile_nodes_missing(self):
        compiler = ComfyWorkflowCompiler(self._object_info(advanced=False, builtin=False, vae=False))
        warnings: list = []
        graph = compiler.compile("txt2img", "sdxl.safetensors", {
            "prompt": "sunlit garden",
            "width": 1024,
            "height": 1024,
            "steps": 20,
            "cfg_scale": 7.0,
            "sampler_name": "Euler",
            "scheduler": "normal",
            "torch_compile": "inductor_dynamic",
            "compile_vae": True,
        }, warnings=warnings)
        self.assertFalse(_nodes(graph, "TorchCompileModelAdvanced"))
        self.assertFalse(_nodes(graph, "TorchCompileVAE"))
        codes = {w["code"] for w in warnings}
        self.assertEqual(codes, {"torch_compile_unavailable", "vae_compile_unavailable"})


class ComfyBackendTransportTests(unittest.TestCase):
    def test_history_poll_uses_fast_20ms_backoff_instead_of_flat_500ms(self):
        backend = ComfyUIBackend("http://127.0.0.1:18188")
        empty = mock.Mock(status_code=200)
        empty.raise_for_status.return_value = None
        empty.json.return_value = {}
        ready = mock.Mock(status_code=200)
        ready.raise_for_status.return_value = None
        ready.json.return_value = {
            "pid-1": {
                "status": {"completed": True, "status_str": "success"},
                "outputs": {},
            }
        }
        sleeps: list[float] = []
        with mock.patch("backends.comfyui_backend.requests.get", side_effect=[empty, empty, ready]), \
             mock.patch("backends.comfyui_backend.time.sleep", side_effect=sleeps.append):
            result = backend._fetch_result_artifacts("pid-1", allow_empty_outputs=True, wait_for_history=True)
        self.assertTrue(result.success)
        self.assertEqual(sleeps, list(_HISTORY_POLL_SCHEDULE[:2]))
        self.assertLess(sleeps[0], 0.05)

    def test_disable_preview_sends_preview_method_none_and_skips_preview_feature_flag(self):
        backend = ComfyUIBackend("http://127.0.0.1:18188")
        fake_ws = mock.Mock()
        fake_ws.recv.side_effect = [
            json.dumps({"type": "execution_success", "data": {"prompt_id": "p-fast"}}),
        ]
        post_resp = mock.Mock(status_code=200)
        post_resp.json.return_value = {"prompt_id": "p-fast", "node_errors": {}}
        history_resp = mock.Mock(status_code=200)
        history_resp.raise_for_status.return_value = None
        history_resp.json.return_value = {
            "p-fast": {"status": {"completed": True, "status_str": "success"}, "outputs": {}},
        }
        with mock.patch("backends.comfyui_backend.websocket.create_connection", return_value=fake_ws), \
             mock.patch("backends.comfyui_backend.requests.post", return_value=post_resp) as post_mock, \
             mock.patch("backends.comfyui_backend.requests.get", return_value=history_resp):
            result = backend._queue_and_wait(
                {"1": {"class_type": "SaveImage", "inputs": {}}},
                progress_callback=lambda *_: None,
                allow_empty_outputs=True,
                disable_preview=True,
            )
        self.assertTrue(result.success)
        fake_ws.send.assert_not_called()
        sent_json = post_mock.call_args.kwargs["json"]
        self.assertEqual(sent_json["extra_data"], {"preview_method": "none"})


class BenchmarkMetricsTests(unittest.TestCase):
    def test_compute_image_metrics_detects_bit_exact_and_nonzero_diff(self):
        ref = _solid_png((120, 180, 60))
        same = _solid_png((120, 180, 60))
        slightly_off = _solid_png((121, 180, 60))

        m_exact = compute_image_metrics(ref, same)
        self.assertTrue(m_exact.exact_bit_match)
        self.assertEqual(m_exact.max_abs_diff, 0)
        self.assertEqual(m_exact.mae, 0.0)
        self.assertIsNone(m_exact.psnr_db)
        self.assertEqual(m_exact.ssim, 1.0)

        m_diff = compute_image_metrics(ref, slightly_off)
        self.assertFalse(m_diff.exact_bit_match)
        self.assertEqual(m_diff.max_abs_diff, 1)
        self.assertGreater(m_diff.psnr_db or 0.0, 50.0)
        self.assertGreater(m_diff.ssim, 0.999)

    def test_profiles_and_markdown_table_formatting(self):
        lossless = build_benchmark_profiles(include_near_lossless=False)
        self.assertTrue(all(p.lossless_expected for p in lossless))
        self.assertEqual(len(lossless), 5)
        with_sage = build_benchmark_profiles(include_near_lossless=True)
        self.assertEqual(len(with_sage), 7)

        md = format_markdown_report([
            {"label": "기준", "warmup_s": 2.0, "steady_median_s": 2.0, "resize_s": None,
             "metrics": {"exact_bit_match": True, "max_abs_diff": 0, "psnr_db": None, "ssim": 1.0}},
            {"label": "가속", "warmup_s": 12.0, "steady_median_s": 1.25, "resize_s": 1.3,
             "metrics": {"exact_bit_match": True, "max_abs_diff": 0, "psnr_db": None, "ssim": 1.0}},
        ])
        self.assertIn("1.60x", md)
        self.assertIn("inf", md)


if __name__ == "__main__":
    unittest.main()
