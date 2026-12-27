"""MOSS Spectrum on ComfyUI's own MOSS-Image model, as the studio loads it (pack 1.33.0), and the studio's switch."""
import types
import unittest
from unittest import mock

from comfy_custom_nodes.ai_studio_forge_parity import moss_spectrum as ms
from comfy_custom_nodes.ai_studio_forge_parity import studio_model_nodes as nodes
from comfy_custom_nodes.ai_studio_forge_parity import studio_moss_spectrum as sms
from comfy_custom_nodes.ai_studio_forge_parity import studio_state as ss
from comfy_custom_nodes.ai_studio_forge_parity.studio_infotext import build_infotext
from comfy_custom_nodes.ai_studio_forge_parity.studio_infotext_read import parse_infotext
from tests._optional_deps import load_torch, requires_torch

MOSS = "moss_image_base_bf16.safetensors"


def core_module(torch):
    """What the forecast's head takes from ``comfy.ldm.moss_image.model``: the fused norm and the time embedding."""
    module = types.ModuleType(ms.CORE_MODULE)
    module.timestep_embedding = lambda t, dim: torch.stack([t, t * 2], -1).repeat(1, dim // 2)
    module.modulated_rms_norm = lambda x, norm, scale, shift: norm(x) * (1 + scale) + shift
    return module


def core_dit(torch, layers=4, dim=8, channels=6):
    """The parts of core's ``MOSSImage`` Spectrum touches: no ``freq_dim``, a fused final norm whose forward never runs,
    blocks called through ``patches_replace``."""
    nn = torch.nn

    class Dit(nn.Module):
        def __init__(self):
            super().__init__()
            self.video_embedder = nn.Linear(channels, dim)
            self.time_embedding = nn.Sequential(nn.Linear(256, dim), nn.SiLU())
            self.shared_block_modulation = nn.Linear(dim, dim)
            self.layers = nn.ModuleList([nn.Linear(dim, dim) for _ in range(layers)])
            self.final_norm_video = nn.LayerNorm(dim)
            self.final_linear_video = nn.Linear(dim, channels, bias=False)
            self.video_head_modulation = nn.Linear(dim, 2 * dim)
            self.runs = 0

        def forward(self, x, timestep, context, transformer_options):
            self.runs += 1
            core = core_module(torch)
            batch, _, height, width = x.shape
            vec = self.time_embedding(core.timestep_embedding(timestep.expand(batch), 256).to(x.dtype))
            shift, scale = self.video_head_modulation(vec).unflatten(-1, (2, -1)).unsqueeze(2).unbind(1)
            h = torch.cat([self.video_embedder(x.flatten(2).transpose(1, 2)), context.expand(batch, -1, -1)], 1)
            replaces = transformer_options.get("patches_replace", {}).get("dit", {})
            for index, block in enumerate(self.layers):
                def original(args, block=block):
                    return {"img": args["img"] + 0.1 * block(args["img"])}
                args = {"img": h, "transformer_options": transformer_options}
                replace = replaces.get(("single_block", index))
                h = (replace(args, {"original_block": original}) if replace else original(args))["img"]
            out = self.final_linear_video(core.modulated_rms_norm(h[:, :height * width], self.final_norm_video, scale, shift))
            return out.transpose(1, 2).reshape(batch, channels, height, width)
    torch.manual_seed(0)
    return Dit()


@requires_torch
class CoreModelTests(unittest.TestCase):
    def setUp(self):
        self.torch = load_torch()
        patcher = mock.patch.dict("sys.modules", {ms.CORE_MODULE: core_module(self.torch)})
        patcher.start()
        self.addCleanup(patcher.stop)

    def base(self, dtype=None):
        dit = core_dit(self.torch).to(dtype or self.torch.float32)
        sampling = mock.Mock(timestep=lambda t: t, calculate_denoised=lambda sigma, out, x: x - out * sigma.reshape(-1, 1, 1, 1))
        return types.SimpleNamespace(diffusion_model=dit, model_sampling=sampling)

    def sample(self, base, steps=20, flex=0.5, options=None, rows=(0, 1), inner=None):
        """An Euler run through a ``SpectrumRun``: ``(latent, run)``; ``inner``: what the model call gets in place of the DiT."""
        torch = self.torch
        run = ms.SpectrumRun(ms.SpectrumSettings(flex_window=flex)) if flex is not None else None
        sigmas = torch.linspace(1, 0, steps + 1)
        x = torch.randn(1, 6, 3, 2, generator=torch.Generator().manual_seed(1))
        text = torch.randn(1, 5, 8, generator=torch.Generator().manual_seed(2))

        class Executor:
            class_obj = base

            def __call__(self, x, t, c_concat, context, control, transformer_options, **kwargs):
                dtype = next(base.diffusion_model.parameters()).dtype
                out = base.diffusion_model(x.to(dtype), t, context.to(dtype), transformer_options)
                return base.model_sampling.calculate_denoised(t, out.float(), x)
        with torch.no_grad():
            for index in range(steps):
                batch = x.expand(len(rows), -1, -1, -1)
                t = sigmas[index].expand(len(rows))
                given = {**(options or {}), "sample_sigmas": sigmas, "cond_or_uncond": list(rows), "uuids": list("cu")[:len(rows)]}
                args = (batch, t, None, text, None, given)
                out = run.evaluate(Executor(), args, {}, batch, t, given) if run else Executor()(*args)
                x = x + (x - out[:1]) / sigmas[index] * (sigmas[index + 1] - sigmas[index])
        return x, run

    def test_cores_model_is_recognised(self):
        torch = self.torch
        self.assertEqual(ms.moss_kind(self.base()), "core")
        node = torch.nn.Module()
        for name in ms.MOSS_HEAD:
            setattr(node, name, 1)
        self.assertEqual(ms.moss_kind(types.SimpleNamespace(diffusion_model=node, model_sampling=1)), "node")
        self.assertEqual(ms.moss_kind(types.SimpleNamespace(diffusion_model=torch.nn.Linear(1, 1), model_sampling=1)), "")

    def test_the_planned_steps_run_the_model_and_the_rest_are_forecast(self):
        for flex in (0.25, 0.5, 1.0):
            base = self.base()
            _, run = self.sample(base, steps=50, flex=flex)
            planned = ms.planned_actual_steps(50, ms.SpectrumSettings(flex_window=flex))
            self.assertEqual(run.report.actual_steps(), planned)
            self.assertEqual(base.diffusion_model.runs, len(planned))
            self.assertEqual(run.report.error, "")

    def test_the_forecast_stays_near_the_full_run(self):
        plain, _ = self.sample(self.base(), flex=None)
        cached, _ = self.sample(self.base(), flex=0.25)
        self.assertLess(float((plain - cached).abs().max()), 0.02 * float(plain.abs().max()))

    def test_a_replace_on_the_last_block_still_runs(self):
        seen = []

        def halve(args, extra):
            seen.append(1)
            return {"img": extra["original_block"](args)["img"] * 0.5}
        options = {"patches_replace": {"dit": {("single_block", 3): halve}, "other": {}}}
        base = self.base()
        cached, run = self.sample(base, flex=0.25, options=options)
        self.assertEqual(len(seen), base.diffusion_model.runs)
        plain, _ = self.sample(self.base(), flex=None, options=options)
        self.assertLess(float((plain - cached).abs().max()), 0.02 * float(plain.abs().max()))
        self.assertEqual(options["patches_replace"]["dit"], {("single_block", 3): halve})  # the run's own options stay

    def test_fp32_features_are_kept_at_half_size_and_answered_in_fp32(self):
        """1536x2048 with the fp32 stream: 151 MB per step and branch in fp32, 5.7 GB for a run."""
        torch = self.torch
        kept = []
        update = ms.Forecaster.update

        def spy(forecaster, t, h):
            kept.append(h.dtype)
            update(forecaster, t, h)
        with mock.patch.object(ms.Forecaster, "update", spy):
            _, run = self.sample(self.base(), flex=0.25)
        self.assertEqual(set(kept), {torch.bfloat16})
        self.assertEqual(run.feature_dtype, torch.float32)

    def test_room_is_made_once_for_what_the_run_keeps(self):
        torch = self.torch
        base = self.base()
        base.memory_required = lambda shape: 1000
        mine = mock.Mock(model=mock.Mock(model=base))
        management = mock.Mock(current_loaded_models=[mine, mock.Mock()], extra_reserved_memory=lambda: 10)
        run = ms.SpectrumRun(ms.SpectrumSettings(flex_window=0.25))
        run.schedule = ms.WindowSchedule(run.settings, 50)
        feature = mock.Mock(device=mock.Mock(type="cuda"), shape=(2, 6, 8), element_size=lambda: 2, numel=lambda: 96)
        with mock.patch.object(ms.importlib, "import_module", return_value=management):
            run.make_room(base, feature, torch.zeros(2, 6, 3, 2))
            run.make_room(base, feature, torch.zeros(2, 6, 3, 2))
        management.free_memory.assert_called_once()
        needed, device = management.free_memory.call_args.args
        self.assertEqual(needed, 22 * 48 * 2 * 2 + 1000 + 10)  # 22 steps, 48 values, two branches, 2 bytes
        self.assertIs(device, feature.device)
        self.assertEqual(management.free_memory.call_args.kwargs["keep_loaded"], [mine])


class StudioSwitchTests(unittest.TestCase):
    def test_the_state_starts_off_on_the_careful_setting(self):
        self.assertEqual(ss.normalize_state({})["moss_spectrum"], {"on": False, "flex": 0.25})
        self.assertEqual(ss.normalize_state({"moss_spectrum": {"on": True, "flex": 9, "x": 1}})["moss_spectrum"], {"on": True, "flex": 2.0})
        self.assertEqual(ss.normalize_state({"moss_spectrum": {"on": "yes", "flex": "a"}})["moss_spectrum"], {"on": False, "flex": 0.25})

    def test_the_node_patches_after_the_stream_and_the_skip(self):
        order = []
        with mock.patch.object(nodes, "invoke_provider", side_effect=lambda *a, **k: (order.append("stream") or "m",)), \
                mock.patch.object(nodes, "moss_fp32_text_attention", side_effect=lambda m: m), \
                mock.patch.object(nodes, "moss_layer_skip", side_effect=lambda m, layers: order.append("skip") or m), \
                mock.patch.object(nodes, "_node_layers", return_value=[22]), \
                mock.patch.object(nodes, "apply_moss_spectrum", side_effect=lambda m, s: order.append(s.flex_window) or "patched"), \
                mock.patch.object(nodes, "has_moss_head", return_value=True):
            self.assertEqual(nodes.AIStudioMossStream().patch("m", True, True, spectrum=True, spectrum_flex=0.5), ("patched",))
            self.assertEqual(order, ["stream", "skip", 0.5])
            self.assertEqual(nodes.AIStudioMossStream().patch("m", False), ("m",))

    def test_the_inputs_are_last_and_off(self):
        spec = nodes.AIStudioMossStream.INPUT_TYPES()["optional"]
        self.assertEqual(list(spec)[-2:], ["spectrum", "spectrum_flex"])
        self.assertIs(spec["spectrum"][1]["default"], False)

    def test_the_images_text_says_it_and_reads_back(self):
        state = ss.normalize_state({"unet": MOSS, "prompt": "a", "moss_spectrum": {"on": True, "flex": 0.5}})
        text = build_infotext(state, seed=7)
        self.assertIn("MOSS Spectrum: 0.5", text)
        self.assertEqual(parse_infotext(text)["settings"]["moss_spectrum"], {"on": True, "flex": 0.5})
        for other in ({"unet": MOSS}, {"unet": "anima.safetensors", "moss_spectrum": {"on": True}}):
            self.assertNotIn("MOSS Spectrum", build_infotext(ss.normalize_state({"prompt": "a", **other}), seed=7))
        off = build_infotext(ss.normalize_state({"unet": MOSS, "prompt": "a"}), seed=7)
        self.assertEqual(parse_infotext(off)["settings"]["moss_spectrum"], {"on": False})
        self.assertEqual(sms.MOSS_SPECTRUM_DEFAULT, {"on": False, "flex": 0.25})


if __name__ == "__main__":
    unittest.main()
