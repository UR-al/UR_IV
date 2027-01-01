"""A control LoRA and its picture for the first steps only (pack 1.36.0): the MODEL's record, the phases, the sampler."""
import sys
import unittest
from types import SimpleNamespace
from unittest import mock

from comfy_custom_nodes.ai_studio_forge_parity import generation
from comfy_custom_nodes.ai_studio_forge_parity import studio_adherence as sa
from comfy_custom_nodes.ai_studio_forge_parity import studio_control_steps as control
from comfy_custom_nodes.ai_studio_forge_parity import studio_lora_phases as phases
from tests._optional_deps import bind_torch, requires_torch
from tests.test_studio_adherence import MLP, SELF, FakePatcher, _comfy_stubs
from tests.test_studio_lora_phases import BASE, A, _stacked

torch = None  # filled by bind_torch()
POSE = (1.0, "control", 1.0, None, None)


def controlled(plain, percent=40):
    model = plain.clone()
    for key in model.patches:
        model.patches[key] = [*model.patches[key], POSE]
    return control.with_control_end(model, plain, "plain +", "plain -", percent)


def told(run):
    return [(model.patches.get(SELF), end, positive, negative) for model, end, positive, negative in run]


class PlanTests(unittest.TestCase):
    def setUp(self):
        self.plain = FakePatcher({SELF: [BASE], MLP: [A]})
        self.latent = {"samples": None}

    def plan(self, model, steps=20, latent=None):
        return control.control_phases(model, steps, latent or self.latent, "+", "-")

    def test_the_first_steps_have_the_control_and_the_rest_none(self):
        self.assertEqual(told(self.plan(controlled(self.plain))), [([BASE, POSE], 8, "+", "-"), ([BASE], 20, "plain +", "plain -")])

    def test_the_ends(self):
        self.assertIsNone(control.control_phases(self.plain, 20, self.latent, "+", "-"))  # no record: not ours
        self.assertEqual(told(self.plan(controlled(self.plain, 100))), [([BASE, POSE], 20, "+", "-")])
        self.assertEqual(told(self.plan(controlled(self.plain, 1))), [([BASE], 20, "plain +", "plain -")])  # rounds to no step

    def test_a_masked_latent_is_not_cut(self):
        with self.assertLogs("ai_studio_forge_parity", "WARNING"):
            self.assertEqual(told(self.plan(controlled(self.plain), latent={"noise_mask": "m"})), [([BASE, POSE], 20, "+", "-")])

    def test_lora_step_ranges_go_on_through_the_cut(self):
        plain = phases.resolve_lora_steps(_stacked())  # cut at 40 % and 60 %
        run = self.plan(controlled(plain, 50))
        self.assertEqual([(end, POSE in model.patches[SELF], positive) for model, end, positive, _ in run],
                         [(8, True, "+"), (10, True, "+"), (12, False, "plain +"), (20, False, "plain +")])
        self.assertIs(run[-1][0], plain)

    def test_base_first_goes_on_through_the_cut(self):
        plain = FakePatcher({SELF: [BASE, A]})
        plain.model_options[sa.LORA_SCHEDULE_KEY] = {"base_percent": 25, "spans": {SELF: (1, 2)}}
        run = self.plan(controlled(plain, 50))
        self.assertEqual(told(run), [([BASE, POSE], 5, "+", "-"), ([BASE, A, POSE], 10, "+", "-"), ([BASE, A], 20, "plain +", "plain -")])

    def test_what_the_sampler_adds_goes_on_both_models(self):
        def add(model):
            out = model.clone()
            out.model_options["cns"] = True
            return out

        run = self.plan(control.on_both(controlled(self.plain), add))
        self.assertEqual([model.model_options.get("cns") for model, *_ in run], [True, True])
        self.assertIs(control.on_both(self.plain, lambda model: model), self.plain)

    def test_the_node(self):
        (model,) = control.AIStudioControlSteps().cut(self.plain.clone(), self.plain, "a", "b", 60)
        self.assertEqual([end for _m, end, *_ in self.plan(model)], [12, 20])
        self.assertNotIn(control.CONTROL_END_KEY, self.plain.model_options)


@requires_torch
class SamplerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        bind_torch(globals())

    def sample(self, model, lora_split=True):
        calls = []
        latent = {"samples": SimpleNamespace(shape=(1, 16, 1, 8, 8))}
        with mock.patch.dict(sys.modules, _comfy_stubs(calls)), \
                mock.patch.object(generation, "phased_lora_sample", side_effect=lambda *a, **k: "phased") as phased:
            (out,) = generation._common_sample(model, 5, 20, 3.0, "euler", "simple", "+", "-", latent, 1.0, lora_split=lora_split)
        return out["samples"], calls, phased

    def test_the_main_sampler_runs_both_parts(self):
        plain = FakePatcher({SELF: [BASE]})
        samples, calls, phased = self.sample(controlled(plain))
        self.assertEqual((samples, calls), ("phased", []))
        self.assertEqual([end for _model, end in phased.call_args.args[0]], [8, 20])
        self.assertEqual(phased.call_args.kwargs["conds"], [("+", "-"), ("plain +", "plain -")])

    def test_a_control_on_every_step_is_one_plain_run(self):
        samples, calls, phased = self.sample(controlled(FakePatcher({SELF: [BASE]}), 100))
        self.assertEqual(samples, "latent-1")
        self.assertEqual(calls[0]["model"].patches[SELF], [BASE, POSE])
        phased.assert_not_called()

    def test_speed_and_spectrum_are_refused_by_name(self):
        sampler = generation.ForgeNeoKSamplerCNS()
        model = controlled(FakePatcher({SELF: [BASE]}))
        with mock.patch.object(generation, "with_pass_tag", side_effect=lambda m, tag: m), \
                self.assertRaisesRegex(RuntimeError, "거는 구간"):
            sampler.sample(model, "+", "-", {"samples": None}, 1, 20, 3.0, "euler", "simple", spectrum_enabled=True)


if __name__ == "__main__":
    unittest.main()
