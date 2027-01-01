"""Pack 1.30.0 LoRA step ranges, the MODEL side: per-LoRA patch positions, the segments' patch lists and the phases
of a main-sampler run (comfy_custom_nodes/ai_studio_forge_parity/studio_lora_phases.py)."""
import unittest

from comfy_custom_nodes.ai_studio_forge_parity import dora_infer_mode as dim
from comfy_custom_nodes.ai_studio_forge_parity import studio_adherence as sa
from comfy_custom_nodes.ai_studio_forge_parity import studio_adherence_nodes as nodes
from comfy_custom_nodes.ai_studio_forge_parity import studio_lora_phases as phases
from comfy_custom_nodes.ai_studio_forge_parity.studio_lora_steps import LORA_STEPS_KEY
from tests.test_studio_adherence import CROSS, MLP, SELF, FakePatcher


def _patch(tag, strength=1.0):
    return (strength, tag, 1.0, None, None)


BASE = _patch("base")
A, B, C = _patch("lora-a", 0.5), _patch("lora-b", 0.4), _patch("lora-c", 0.2)


def _stacked():
    """A MODEL as the stack leaves it: A whole run, B 0-40 %, C 60-100 %; the cap moves A in the middle segment."""
    model = FakePatcher({SELF: [BASE, A, B, C], MLP: [A, B], CROSS: [A, C]})
    loras = [
        {"name": "a", "loaded": 0.5, "spans": {SELF: (1, 2), MLP: (0, 1), CROSS: (0, 1)}},
        {"name": "b", "loaded": 0.4, "spans": {SELF: (2, 3), MLP: (1, 2)}},
        {"name": "c", "loaded": 0.2, "spans": {SELF: (3, 4), CROSS: (1, 2)}},
    ]
    segments = [(0.0, 40.0, (0.5, 0.4, None)), (40.0, 60.0, (1.0, None, None)), (60.0, 100.0, (0.5, None, 0.2))]
    return phases.with_step_plan(model, loras, segments)


class EditTests(unittest.TestCase):
    def test_drops_and_scales_by_flat_position(self):
        out = dim.regroup_edited([BASE, A, B, C], {2}, {1: 2.0})
        self.assertEqual(out, [BASE, (1.0, "lora-a", 1.0, None, None), C])
        self.assertIs(out[0], BASE)
        self.assertIs(out[2], C)

    def test_nothing_to_do_keeps_the_entries(self):
        items = [BASE, A]
        self.assertEqual([id(p) for p in dim.regroup_edited(items, set(), {1: 1.0})], [id(BASE), id(A)])

    def test_a_group_keeps_the_members_that_stay_scaled(self):
        class Stock:
            def __init__(self, loaded_keys, weights):
                self.loaded_keys, self.weights = loaded_keys, weights

        dora = dim.mode_class(Stock, dim.AdapterSpec(0), dim.MODE_LYCORIS)
        a = (1.0, dora({"a"}, ("dora-a",)), 1.0, None, None)
        b = (0.5, dora({"b"}, ("dora-b",)), 1.0, None, None)
        c = (0.5, dora({"c"}, ("dora-c",)), 1.0, None, None)
        group = (1.0, dim.group_class(object)(set(), (a, b, c)), 1.0, None, None)
        (patch,) = dim.regroup_edited([group], {1}, {2: 0.5})
        self.assertTrue(dim.is_group_patch(patch))
        members = list(patch[1].weights)
        self.assertIs(members[0], a)
        self.assertEqual((members[1][0], members[1][1]), (0.25, c[1]))
        self.assertEqual(dim.regroup_edited([group], {0, 1}, {2: 0.5}), [(0.25, c[1], 1.0, None, None)])
        self.assertIs(dim.regroup_edited([group], set(), {})[0], group)


class RecordTests(unittest.TestCase):
    def test_one_load_is_the_new_tail_of_each_key(self):
        before = FakePatcher({SELF: [BASE]})
        after = FakePatcher({SELF: [BASE, A], MLP: [A]})
        self.assertEqual(phases.load_span(phases.flat_lengths(before), phases.flat_lengths(after)),
                         {SELF: (1, 2), MLP: (0, 1)})

    def test_the_plan_rides_on_a_clone(self):
        model = FakePatcher({SELF: [BASE, A]})
        out = phases.with_step_plan(model, [{"name": "a", "loaded": 0.5, "spans": {SELF: (1, 2)}}],
                                    [(0.0, 50.0, (0.5,)), (50.0, 100.0, (None,))])
        self.assertIsNot(out, model)
        self.assertNotIn(LORA_STEPS_KEY, model.model_options)
        self.assertTrue(phases.lora_steps(out)["raw"])
        self.assertEqual(phases.lora_steps(out)["lengths"], {SELF: 2})


class ResolveTests(unittest.TestCase):
    def test_the_model_takes_the_last_segment(self):
        out = phases.resolve_lora_steps(_stacked())
        self.assertEqual(out.patches, {SELF: [BASE, A, C], MLP: [A], CROSS: [A, C]})
        self.assertNotEqual(out.patches_uuid, "original")
        record = phases.lora_steps(out)
        self.assertFalse(record.get("raw"))
        self.assertEqual(record["segments"], [(0.0, 40.0), (40.0, 60.0), (60.0, 100.0)])

    def test_each_segment_has_its_loras_at_its_strengths(self):
        out = phases.resolve_lora_steps(_stacked())
        record = phases.lora_steps(out)
        first = phases.segment_model(out, record, 0)
        self.assertEqual(first.patches, {SELF: [BASE, A, B], MLP: [A, B], CROSS: [A]})
        middle = phases.segment_model(out, record, 1)
        doubled = (1.0, "lora-a", 1.0, None, None)
        self.assertEqual(middle.patches, {SELF: [BASE, doubled], MLP: [doubled], CROSS: [doubled]})
        self.assertIs(phases.segment_model(out, record, 2), out)        # the last segment is the MODEL itself
        for model in (first, middle):
            self.assertIsNone(phases.lora_steps(model))
            self.assertNotEqual(model.patches_uuid, out.patches_uuid)

    def test_a_key_left_without_entries_goes(self):
        model = FakePatcher({MLP: [A]})
        model = phases.with_step_plan(model, [{"name": "a", "loaded": 0.5, "spans": {MLP: (0, 1)}}],
                                      [(0.0, 50.0, (0.5,)), (50.0, 100.0, (None,))])
        out = phases.resolve_lora_steps(model)
        self.assertEqual(out.patches, {})
        self.assertEqual(phases.segment_model(out, phases.lora_steps(out), 0).patches, {MLP: [A]})

    def test_entries_added_after_the_stack_stay_in_every_segment(self):
        model = _stacked()
        model.patches[SELF].append("later")                 # e.g. the LoRA 블록 extension, loaded after the stack
        out = phases.resolve_lora_steps(model)
        self.assertEqual(out.patches[SELF], [BASE, A, C, "later"])
        self.assertEqual(phases.segment_model(out, phases.lora_steps(out), 0).patches[SELF], [BASE, A, B, "later"])

    def test_entries_added_after_the_control_stay_too(self):
        out = phases.resolve_lora_steps(_stacked())
        out.patches[SELF] = out.patches[SELF] + ["reference"]
        out.patches["new.key"] = ["reference"]
        first = phases.segment_model(out, phases.lora_steps(out), 0)
        self.assertEqual(first.patches[SELF], [BASE, A, B, "reference"])
        self.assertEqual(first.patches["new.key"], ["reference"])

    def test_a_key_whose_loras_were_removed_is_left_alone(self):
        model = _stacked()
        del model.patches[CROSS]                             # 교차 어텐션 제외 took the LoRA entries of this key
        out = phases.resolve_lora_steps(model)
        self.assertNotIn(CROSS, out.patches)
        self.assertNotIn(CROSS, phases.segment_model(out, phases.lora_steps(out), 0).patches)

    def test_entries_changed_some_other_way_are_refused(self):
        model = _stacked()
        model.patches[SELF] = [BASE, A, B]                   # one LoRA entry gone, not the whole tail
        with self.assertRaisesRegex(RuntimeError, "스텝 구간"):
            phases.resolve_lora_steps(model)
        out = phases.resolve_lora_steps(_stacked())
        out.patches[SELF] = [BASE, C]
        with self.assertRaisesRegex(RuntimeError, "스텝 구간"):
            phases.segment_model(out, phases.lora_steps(out), 0)

    def test_base_first_keeps_a_model_without_any_lora(self):
        out = phases.resolve_lora_steps(_stacked(), base_spans={SELF: (1, 4), MLP: (0, 2), CROSS: (0, 2)},
                                        base_percent=25)
        record = phases.lora_steps(out)
        self.assertEqual(record["base_percent"], 25)
        self.assertEqual(phases.base_model(out, record).patches, {SELF: [BASE]})

    def test_a_model_without_a_plan_is_returned(self):
        model = FakePatcher({SELF: [BASE]})
        self.assertIs(phases.resolve_lora_steps(model), model)


class PhaseTests(unittest.TestCase):
    latent = {"samples": None}

    def _patches(self, phases_):
        return [(model.patches, end) for model, end in phases_]

    def test_no_plan_is_none(self):
        self.assertIsNone(phases.lora_step_phases(FakePatcher({SELF: [BASE]}), 20, self.latent))

    def test_segments_become_step_phases(self):
        out = phases.resolve_lora_steps(_stacked())
        got = phases.lora_step_phases(out, 20, self.latent)
        self.assertEqual([end for _model, end in got], [8, 12, 20])
        self.assertEqual(got[0][0].patches[MLP], [A, B])
        self.assertIs(got[-1][0], out)

    def test_a_raw_plan_is_resolved_on_the_way(self):
        got = phases.lora_step_phases(_stacked(), 20, self.latent)
        self.assertEqual([end for _model, end in got], [8, 12, 20])
        self.assertEqual(got[-1][0].patches, {SELF: [BASE, A, C], MLP: [A], CROSS: [A, C]})

    def test_a_segment_without_a_step_is_skipped(self):
        got = phases.lora_step_phases(phases.resolve_lora_steps(_stacked()), 2, self.latent)   # cuts 1, 1, 2
        self.assertEqual([end for _model, end in got], [1, 2])
        self.assertEqual(got[0][0].patches[MLP], [A, B])

    def test_base_first_goes_in_front_and_wins_where_they_overlap(self):
        out = phases.resolve_lora_steps(_stacked(), base_spans={SELF: (1, 4), MLP: (0, 2), CROSS: (0, 2)},
                                        base_percent=50)
        got = phases.lora_step_phases(out, 20, self.latent)
        self.assertEqual([end for _model, end in got], [10, 12, 20])
        self.assertEqual(got[0][0].patches, {SELF: [BASE]})
        self.assertEqual(got[1][0].patches[MLP], [(1.0, "lora-a", 1.0, None, None)])

    def test_every_step_base_is_one_phase(self):
        out = phases.resolve_lora_steps(_stacked(), base_spans={SELF: (1, 4), MLP: (0, 2), CROSS: (0, 2)},
                                        base_percent=100)
        got = phases.lora_step_phases(out, 20, self.latent)
        self.assertEqual(self._patches(got), [({SELF: [BASE]}, 20)])

    def test_a_masked_latent_runs_the_model_as_it_is(self):
        out = phases.resolve_lora_steps(_stacked())
        with self.assertLogs("ai_studio_forge_parity", level="WARNING"):
            self.assertIsNone(phases.lora_step_phases(out, 20, {"samples": None, "noise_mask": "mask"}))
        self.assertIsNone(phases.lora_step_phases(out, 20, {"samples": None, "noise_mask": "mask"}, warn=False))


class LoraControlStepTests(unittest.TestCase):
    def setUp(self):
        self.before = FakePatcher({SELF: [BASE]})

    def test_the_control_resolves_the_plan_even_when_its_own_options_are_off(self):
        (out,) = nodes.AIStudioLoraControl().apply(_stacked(), self.before, 0, sa.CROSS_ATTN_OFF)
        self.assertEqual(out.patches, {SELF: [BASE, A, C], MLP: [A], CROSS: [A, C]})
        self.assertFalse(phases.lora_steps(out).get("raw"))
        self.assertNotIn(sa.LORA_SCHEDULE_KEY, out.model_options)

    def test_base_first_rides_in_the_step_record(self):
        (out,) = nodes.AIStudioLoraControl().apply(_stacked(), self.before, 30, sa.CROSS_ATTN_OFF)
        self.assertIsNone(nodes.lora_schedule(out))
        record = phases.lora_steps(out)
        self.assertEqual(record["base_percent"], 30)
        self.assertEqual(phases.base_model(out, record).patches, {SELF: [BASE]})

    def test_cross_attn_keys_keep_the_base_weights_in_every_segment(self):
        (out,) = nodes.AIStudioLoraControl().apply(_stacked(), self.before, 0, sa.CROSS_ATTN_ONLY)
        self.assertNotIn(CROSS, out.patches)
        first = phases.segment_model(out, phases.lora_steps(out), 0)
        self.assertEqual(first.patches, {SELF: [BASE, A, B], MLP: [A, B]})


if __name__ == "__main__":
    unittest.main()


# ---------------------------------------------------------------------------------------------- the sampling run

import sys  # noqa: E402
from types import SimpleNamespace  # noqa: E402
from unittest import mock  # noqa: E402

from comfy_custom_nodes.ai_studio_forge_parity import generation  # noqa: E402
from tests._optional_deps import bind_torch, requires_torch  # noqa: E402
from tests.test_studio_adherence import _comfy_stubs, _kd_stub, _sample_stub, _samplers_stub  # noqa: E402


def _recording_function():
    seen = []

    def sample_test(model, x, sigmas, extra_args=None, callback=None, disable=None, noise_sampler=None,
                    sam_extra_step_offset=0):
        seen.append({"x": x, "sigmas": [round(float(v), 4) for v in sigmas], "noise_sampler": noise_sampler,
                     "offset": sam_extra_step_offset})
        if callback is not None:
            callback({"i": 0, "x": x, "denoised": x})
        return f"after-{len(seen)}"

    return sample_test, seen


@requires_torch
class PhaseSamplerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        bind_torch(globals())

    def setUp(self):
        self.sigmas = torch.tensor([1.0, 0.8, 0.6, 0.4, 0.2, 0.0])

    def test_every_phase_sees_the_whole_schedule_and_samples_its_part(self):
        function, seen = _recording_function()
        made, ticks = [], []
        runs = nodes.phase_sampler_functions(function, [2, 3, 5], 5)
        with mock.patch.dict(sys.modules, {"comfy.k_diffusion.sampling": _kd_stub(made)}):
            outs = [run("m", "x0" if i == 0 else "ignored", self.sigmas, extra_args={"seed": 9},
                        callback=lambda info: ticks.append(info["i"])) for i, run in enumerate(runs)]
        self.assertEqual(outs, ["after-1", "after-2", "after-3"])
        self.assertEqual([item["sigmas"] for item in seen], [[1.0, 0.8, 0.6], [0.6, 0.4], [0.4, 0.2, 0.0]])
        self.assertEqual([item["x"] for item in seen], ["x0", "after-1", "after-2"])    # each picks up the last latent
        self.assertEqual({item["noise_sampler"] for item in seen}, {"stream-9"})         # one noise stream
        self.assertEqual(made, [("default", 9)])
        self.assertEqual([item["offset"] for item in seen], [0, 2, 3])
        self.assertEqual(ticks, [0, 2, 3])                                               # the preview counts the run

    def test_cuts_must_rise_to_the_last_step(self):
        function, _seen = _recording_function()
        for cuts in ([2, 2, 5], [3, 2, 5], [2, 4], [0, 5], []):
            with self.subTest(cuts=cuts), self.assertRaises(ValueError):
                nodes.phase_sampler_functions(function, cuts, 5)

    def test_a_later_phase_needs_the_one_before(self):
        function, _seen = _recording_function()
        runs = nodes.phase_sampler_functions(function, [2, 5], 5, label="LoRA 스텝 구간")
        with mock.patch.dict(sys.modules, {"comfy.k_diffusion.sampling": _kd_stub([])}), \
                self.assertRaisesRegex(RuntimeError, "스텝 구간"):
            runs[1]("m", "x", self.sigmas)

    def test_one_sampling_run_per_phase(self):
        function, _seen = _recording_function()
        calls = []
        noise = torch.ones(1, 4, 2, 2)
        a, b, c = (FakePatcher({MLP: [name]}) for name in "abc")
        c.load_device = "cpu"
        stubs = {"comfy.sample": _sample_stub(calls), "comfy.samplers": _samplers_stub(function, self.sigmas)}
        with mock.patch.dict(sys.modules, stubs):
            out = nodes.phased_lora_sample([(a, 2), (b, 3), (c, 5)], noise, 5, 3.0, "euler", "simple", "p", "n",
                                           "latent", 1.0, callback="cb", seed=9)
        self.assertEqual(out, "latent-3")
        self.assertEqual([call["model"] for call in calls], [a, b, c])
        self.assertIs(calls[0]["noise"], noise)
        for call in calls[1:]:
            self.assertEqual(float(call["noise"].abs().sum()), 0.0)
        for call in calls:
            self.assertIs(call["sigmas"], self.sigmas)
            self.assertEqual((call["latent"], call["callback"], call["seed"]), ("latent", "cb", 9))
            self.assertEqual(call["sampler"].extra_options, {"eta": 1.0})

    def test_samplers_that_cannot_be_cut_are_refused_by_name(self):
        def restart_sampler(model, x, sigmas, **kwargs):
            return x

        model = FakePatcher({MLP: ["a"]})
        model.load_device = "cpu"
        stubs = {"comfy.sample": _sample_stub([]), "comfy.samplers": _samplers_stub(restart_sampler, self.sigmas)}
        with mock.patch.dict(sys.modules, stubs), self.assertRaisesRegex(RuntimeError, "스텝 구간.*Restart"):
            nodes.phased_lora_sample([(model, 2), (model, 5)], torch.ones(1), 5, 3.0, "restart", "simple", "p", "n",
                                     "latent", 1.0)


@requires_torch
class MainSamplerStepTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        bind_torch(globals())

    def setUp(self):
        self.model = phases.resolve_lora_steps(_stacked())
        self.latent = {"samples": SimpleNamespace(shape=(1, 16, 1, 8, 8))}

    def _sample(self, model, latent, lora_split=True, steps=20):
        calls = []
        with mock.patch.dict(sys.modules, _comfy_stubs(calls)), \
                mock.patch.object(generation, "phased_lora_sample", side_effect=lambda *a, **k: "phased") as phased:
            (out,) = generation._common_sample(model, 5, steps, 3.0, "euler", "simple", "p", "n", latent, 1.0,
                                                lora_split=lora_split)
        return out["samples"], calls, phased

    def test_the_main_sampler_runs_the_phases(self):
        samples, calls, phased = self._sample(self.model, self.latent)
        self.assertEqual((samples, calls), ("phased", []))
        run = phased.call_args.args[0]
        self.assertEqual([end for _model, end in run], [8, 12, 20])
        self.assertIs(run[-1][0], self.model)

    def test_other_passes_sample_with_the_last_segment(self):
        samples, calls, phased = self._sample(self.model, self.latent, lora_split=False)
        self.assertEqual(samples, "latent-1")
        self.assertIs(calls[0]["model"], self.model)
        phased.assert_not_called()

    def test_a_masked_latent_is_not_cut(self):
        samples, calls, phased = self._sample(self.model, {**self.latent, "noise_mask": "mask"})
        self.assertEqual(samples, "latent-1")
        self.assertIs(calls[0]["model"], self.model)
        phased.assert_not_called()

    def test_one_phase_is_a_plain_run_of_that_model(self):
        model = phases.resolve_lora_steps(_stacked(), base_spans={SELF: (1, 4), MLP: (0, 2), CROSS: (0, 2)},
                                          base_percent=100)
        samples, calls, phased = self._sample(model, self.latent)
        self.assertEqual(samples, "latent-1")
        self.assertEqual(calls[0]["model"].patches, {SELF: [BASE]})
        phased.assert_not_called()


class MainSamplerRefusalTests(unittest.TestCase):
    def test_step_ranges_refuse_speed_and_spectrum(self):
        model = phases.resolve_lora_steps(_stacked())
        sampler = generation.ForgeNeoKSamplerCNS()
        with mock.patch.object(generation, "with_pass_tag", side_effect=lambda m, tag: m), \
                mock.patch.object(generation, "_common_sample", side_effect=lambda *a, **k: ("sampled",)):
            self.assertEqual(sampler.sample(model, "p", "n", {"samples": None}, 1, 20, 3.0, "euler", "simple"),
                             ("sampled",))
            for flags in ({"speed_enabled": True}, {"spectrum_enabled": True}):
                with self.subTest(flags=flags), self.assertRaisesRegex(RuntimeError, "스텝 구간.*SPEED"):
                    sampler.sample(model, "p", "n", {"samples": None}, 1, 20, 3.0, "euler", "simple", **flags)
            # one step: nothing to cut, SPEED is fine
            with mock.patch.object(generation, "invoke_provider", side_effect=lambda *a, **k: ("speedy",)), \
                    mock.patch.object(generation, "set_transformer_option", side_effect=lambda m, *a: m):
                self.assertEqual(sampler.sample(model, "p", "n", {"samples": None}, 1, 1, 3.0, "euler", "simple",
                                                speed_enabled=True), ("speedy",))
