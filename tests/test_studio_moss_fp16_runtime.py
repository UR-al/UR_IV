r"""The studio's FP16 loader (pack 1.39.0) on the real ComfyUI runtime (CPU), with a toy MOSS-Image file.

The file holds ComfyUI's own ``MOSSImage`` DiT (``comfy/ldm/moss_image``: 3 blocks of width 256, seeded random weights) in bf16,
as the released ones, and ``AIStudioMossFP16Loader`` reads it through ``comfy.sd.load_diffusion_model``. ComfyUI computes in fp32 on
a CPU, so ``should_use_fp16`` and ``should_use_bf16`` answer as they do for a GeForce. The sampler is ``comfy.sample.sample``.

Skipped unless ``AISTUDIO_COMFY_TEST_ROOT`` is set and ComfyUI-MOSS-Toolkit (the fp32 stream) is installed. Run it with the portable
python, the repo first on ``sys.path``, ``CUDA_VISIBLE_DEVICES=-1`` and ``PYTHONDONTWRITEBYTECODE=1``, as
``tests/test_comfy_moss_spectrum_runtime.py`` says.
"""
from __future__ import annotations

import importlib.util
import os
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest import mock

_COMFY_ROOT = os.environ.get("AISTUDIO_COMFY_TEST_ROOT")
if _COMFY_ROOT:  # force --cpu before anything loads ComfyUI's model management
    if _COMFY_ROOT not in sys.path:
        sys.path.append(_COMFY_ROOT)
    from comfy.cli_args import args as _comfy_args  # noqa: E402

    _comfy_args.cpu = True

from comfy_custom_nodes.ai_studio_forge_parity import studio_model_nodes, studio_moss_fp16  # noqa: E402
from tests._optional_deps import bind_torch, requires_torch  # noqa: E402

torch = None  # filled by bind_torch()

STREAM = Path(_COMFY_ROOT or ".", "custom_nodes", "ComfyUI-MOSS-Toolkit", "stream.py")
LAYERS, WIDTH, TEXT = 3, 256, 4096


@requires_torch
@unittest.skipUnless(_COMFY_ROOT, "Set AISTUDIO_COMFY_TEST_ROOT to load a MOSS-Image file on the real ComfyUI runtime (CPU)")
@unittest.skipUnless(STREAM.is_file(), "ComfyUI-MOSS-Toolkit is not installed")
class Fp16LoaderOnRealComfyTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        bind_torch(globals())
        import comfy.model_management as management

        if management.get_torch_device().type != "cpu":
            raise unittest.SkipTest("ComfyUI did not start on CPU - refusing to touch the GPU")
        import comfy.sample
        import comfy.sd
        import comfy.supported_models
        import comfy.utils

        cls.comfy = sys.modules["comfy"]
        spec = importlib.util.spec_from_file_location("_aistudio_test_moss_stream", STREAM)
        stream = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(stream)
        cls.nodes = types.SimpleNamespace(NODE_CLASS_MAPPINGS=dict(stream.NODE_CLASS_MAPPINGS))
        cls.folder = tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls.folder.cleanup)
        cls.path = str(Path(cls.folder.name, "moss_image_toy_bf16.safetensors"))
        config = comfy.supported_models.MOSSImage({"image_model": "moss_image", "dim": WIDTH, "ffn_dim": 96, "num_heads": WIDTH // 128,
                                                   "num_layers": LAYERS, "text_dim": TEXT})
        config.set_inference_dtype(torch.float32, None)
        generator = torch.Generator().manual_seed(0)
        weights = {}
        for name, value in config.get_model({}, device="cpu").diffusion_model.state_dict().items():
            scale = 1.0 / value.shape[-1] ** 0.5 if value.ndim > 1 else 0.05
            weights[name] = (torch.randn(value.shape, generator=generator) * scale + (1.0 if "norm" in name else 0.0)).to(torch.bfloat16)
        comfy.utils.save_torch_file(weights, cls.path)
        cls.lora = {}
        for name, value in weights.items():
            if ".proj." in name and value.ndim == 2:
                for part, shape in (("A", (4, value.shape[1])), ("B", (value.shape[0], 4))):
                    cls.lora[f"diffusion_model.{name[:-7]}.lora_{part}.weight"] = torch.randn(shape, generator=generator) * 0.1

    def setUp(self):
        management = self.comfy.model_management
        for patch in (mock.patch.dict(sys.modules, {"nodes": self.nodes}), mock.patch.object(management, "should_use_fp16", lambda *args, **kwargs: True),
                      mock.patch.object(management, "should_use_bf16", lambda *args, **kwargs: True)):
            patch.start()
            self.addCleanup(patch.stop)

    def fp16(self):
        return studio_moss_fp16.load_moss_fp16(self.path)

    def in_dtype(self, dtype):
        return self.comfy.sd.load_diffusion_model(self.path, model_options={"dtype": dtype})

    def stream(self, model):
        """The fp32 stream with the layer skip, as the studio's default run has them (the toy has no block 22)."""
        return studio_model_nodes.AIStudioMossStream().patch(model, True, layer_skip=True, skip_layers="1")[0]

    def with_lora(self, model):
        out = self.comfy.sd.load_lora_for_models(model, None, self.lora, 1.0, 0)[0]
        self.assertEqual(len(out.patches), len(self.lora) // 2)
        return out

    def sample(self, model, steps=3):
        cond = lambda seed: [[torch.randn(1, 7, TEXT, generator=torch.Generator().manual_seed(seed)), {}]]
        latent = torch.zeros(1, 128, 6, 4)
        noise = torch.randn(latent.shape, generator=torch.Generator().manual_seed(1))
        with torch.inference_mode():
            return self.comfy.sample.sample(model, noise, steps, 3.0, "euler", "simple", cond(2), cond(3), latent, seed=1, disable_pbar=True)

    def test_the_weights_and_the_products_are_fp16(self):
        model = self.fp16()
        self.assertEqual({value.dtype for value in model.model.diffusion_model.state_dict().values()}, {torch.float16})
        self.assertEqual(model.model.get_dtype_inference(), torch.float16)
        rebuild, arguments = model.cached_patcher_init[:2]  # a compile node's "disable dynamic VRAM" loads the file again this way
        again = rebuild(*arguments, disable_dynamic=True)
        self.assertEqual(again.model.get_dtype_inference(), torch.float16)

    def test_under_the_stream_the_blocks_products_are_fp16_and_the_rest_is_fp32(self):
        model = self.stream(self.fp16())
        seen = {"stream": set(), "products": set(), "accumulation": set()}
        block = model.model.diffusion_model.layers[1]
        matmul = torch.backends.cuda.matmul

        def product(module, inputs, out):
            seen["products"].add(out.dtype)
            seen["accumulation"].add(matmul.allow_fp16_accumulation)

        hooks = [block.register_forward_pre_hook(lambda module, inputs: seen["stream"].add(inputs[0].dtype))]
        hooks += [linear.register_forward_hook(product) for linear in block.proj.values()]
        before = matmul.allow_fp16_accumulation
        try:
            out = self.sample(model, steps=1)
        finally:
            for hook in hooks:
                hook.remove()
        self.assertEqual(seen, {"stream": {torch.float32}, "products": {torch.float16}, "accumulation": {True}})
        self.assertIs(matmul.allow_fp16_accumulation, before)
        self.assertTrue(torch.isfinite(out).all())

    def test_it_comes_closer_to_fp32_than_bf16_with_a_lora_too(self):
        for name, patch in (("plain", lambda model: model), ("LoRA", self.with_lora)):
            with self.subTest(name):
                whole = self.sample(self.stream(patch(self.in_dtype(torch.float32))))
                away = lambda model: (self.sample(self.stream(patch(model))) - whole).norm().item()
                bf16 = self.in_dtype(torch.bfloat16)
                self.assertEqual(bf16.model.get_dtype_inference(), torch.bfloat16)
                self.assertLess(away(self.fp16()), 0.5 * away(bf16))

    def test_it_runs_the_same_compiled(self):
        """With fp16 accumulation on, ComfyUI gives a block's ``ffn_down`` on CUDA to comfy_kitchen's own fp16 product. Its kernel takes the
        tensors as DLPack, which torch.compile has none of while it traces: the run stopped there (RTX 5090, comfy_kitchen 0.2.42)."""
        import comfy.ops
        from comfy_api.torch_helpers import set_torch_compile_wrapper

        def kernel(x, weight, bias=None, residual=None, residual_scale=None):
            x.__dlpack__(stream=-1) if x.is_cuda else x.__dlpack__()
            return torch.nn.functional.linear(x, weight, bias)

        for patch in (mock.patch.object(comfy.ops, "_fp16_linear_wanted", lambda x: torch.backends.cuda.matmul.allow_fp16_accumulation and x.dtype == torch.float16),
                      mock.patch.object(comfy.ops.quant_ops.ck, "fp16_linear", kernel)):
            patch.start()
            self.addCleanup(patch.stop)
        model = self.with_lora(self.stream(self.fp16()))
        compiled = model.clone()
        set_torch_compile_wrapper(compiled, backend="eager", keys=[f"diffusion_model.layers.{index}" for index in range(LAYERS)], dynamic=True)
        self.assertTrue(torch.allclose(self.sample(compiled, 1), self.sample(model, 1), atol=1e-3))


if __name__ == "__main__":
    unittest.main()
