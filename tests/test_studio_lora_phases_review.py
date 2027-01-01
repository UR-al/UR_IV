"""Pack 1.30.0 LoRA step ranges: the cases the final review found (studio_lora_phases, the phased sampler, the main
sampler's SPEED branch, a routed-lokr node after the stack)."""
import sys
import unittest
from unittest import mock

from comfy_custom_nodes.ai_studio_forge_parity import generation
from comfy_custom_nodes.ai_studio_forge_parity import studio_adherence_nodes as nodes
from comfy_custom_nodes.ai_studio_forge_parity import studio_lora_phases as phases
from tests._optional_deps import bind_torch, requires_torch
from tests.test_studio_adherence import MLP, SELF, FakePatcher, _sample_stub, _samplers_stub
from tests.test_studio_lora_phases import A, B, BASE, C, _recording_function, _stacked

LATENT = {"samples": None}
MASKED = {"samples": None, "noise_mask": "mask"}


def _plan(patches, loras, segments):
    return phases.with_step_plan(FakePatcher(patches), loras, segments)


def _capped_middle():
    """a and z the whole run, m 30-70 %: the cap moves a and z in the middle, the first and the last stretch are
    the same."""
    a, m, z = (0.4, "a", 1.0, None, None), (0.4, "m", 1.0, None, None), (0.4, "z", 1.0, None, None)
    loras = [{"name": name, "loaded": 0.4, "spans": {SELF: (index, index + 1)}} for index, name in enumerate("amz")]
    segments = [(0.0, 30.0, (0.5, None, 0.5)), (30.0, 70.0, (0.4, 0.4, 0.4)), (70.0, 100.0, (0.5, None, 0.5))]
    return _plan({SELF: [a, m, z]}, loras, segments)


class SameSegmentTests(unittest.TestCase):
    def test_a_segment_equal_to_the_last_one_is_the_same_model(self):
        model = phases.resolve_lora_steps(_capped_middle())
        record = phases.lora_steps(model)
        self.assertEqual(record["lists"][0], {})        # nothing differs from the end: no second merge of the weights
        got = phases.lora_step_phases(model, 20, LATENT)
        self.assertEqual([end for _model, end in got], [6, 14, 20])
        self.assertIs(got[0][0], model)
        self.assertIs(got[2][0], model)
        self.assertEqual([patch[0] for patch in got[1][0].patches[SELF]], [0.4, 0.4, 0.4])

    def test_neighbours_with_the_same_lists_are_one_phase(self):
        # the second edge is a LoRA that brought no patch (a missing file, strength 0): it cuts nothing
        loras = [{"name": "a", "loaded": 0.5, "spans": {SELF: (1, 2)}}, {"name": "ghost", "loaded": 0.0, "spans": {}}]
        segments = [(0.0, 40.0, (0.5, 0.0)), (40.0, 70.0, (None, 0.0)), (70.0, 100.0, (None, None))]
        got = phases.lora_step_phases(_plan({SELF: [BASE, A]}, loras, segments), 20, LATENT)
        self.assertEqual([end for _model, end in got], [8, 20])
        self.assertEqual([model.patches for model, _end in got], [{SELF: [BASE, A]}, {SELF: [BASE]}])

    def test_ranges_that_change_no_patch_are_one_plain_phase(self):
        loras = [{"name": "ghost", "loaded": 0.0, "spans": {}}, {"name": "b", "loaded": 0.4, "spans": {SELF: (1, 2)}}]
        segments = [(0.0, 40.0, (0.0, 0.4)), (40.0, 100.0, (None, 0.4))]
        got = phases.lora_step_phases(_plan({SELF: [BASE, B]}, loras, segments), 20, LATENT)
        self.assertEqual([(model.patches, end) for model, end in got], [({SELF: [BASE, B]}, 20)])


class MaskedLatentTests(unittest.TestCase):
    def test_a_raw_plan_still_gives_the_end_loras(self):
        with self.assertLogs("ai_studio_forge_parity", level="WARNING"):
            got = phases.lora_step_phases(_stacked(), 20, MASKED)
        self.assertEqual([end for _model, end in got], [20])
        self.assertEqual(got[0][0].patches[SELF], [BASE, A, C])       # b ended at 40 %: not in a masked run either

    def test_a_resolved_model_is_left_as_it_is(self):
        self.assertIsNone(phases.lora_step_phases(phases.resolve_lora_steps(_stacked()), 20, MASKED, warn=False))


class ChainedStackTests(unittest.TestCase):
    def test_a_second_stack_keeps_the_first_one_s_ranges(self):
        first = _plan({SELF: [BASE, A]}, [{"name": "a", "loaded": 0.5, "spans": {SELF: (1, 2)}}],
                      [(0.0, 40.0, (0.5,)), (40.0, 100.0, (None,))])
        first.patches[SELF].append(B)                                   # the second stack loads b behind it
        second = phases.with_step_plan(first, [{"name": "b", "loaded": 0.4, "spans": {SELF: (2, 3)}}],
                                       [(0.0, 60.0, (None,)), (60.0, 100.0, (0.4,))])
        record = phases.lora_steps(second)
        self.assertEqual([lora["name"] for lora in record["loras"]], ["a", "b"])
        self.assertEqual(record["segments"], [(0.0, 40.0, (0.5, None)), (40.0, 60.0, (None, None)),
                                              (60.0, 100.0, (None, 0.4))])
        self.assertEqual(record["lengths"], {SELF: 3})
        got = phases.lora_step_phases(second, 20, LATENT)
        self.assertEqual([(model.patches[SELF], end) for model, end in got],
                         [([BASE, A], 8), ([BASE], 12), ([BASE, B], 20)])


class FrontInsertTests(unittest.TestCase):
    def test_entries_put_in_front_move_the_recorded_positions(self):
        model = _stacked()                                              # SELF: [BASE, A, B, C], MLP: [A, B]
        routed = (1.0, "routed", 1.0, None, None)
        model.patches[SELF].insert(0, routed)
        phases.shift_step_plan(model, [SELF])
        record = phases.lora_steps(model)
        self.assertEqual([lora["spans"].get(SELF) for lora in record["loras"]], [(2, 3), (3, 4), (4, 5)])
        self.assertEqual([lora["spans"].get(MLP) for lora in record["loras"]], [(0, 1), (1, 2), None])
        self.assertEqual(record["lengths"][SELF], 5)
        got = phases.lora_step_phases(model, 20, LATENT)
        self.assertEqual(got[0][0].patches[SELF], [routed, BASE, A, B])
        self.assertEqual(got[-1][0].patches[SELF], [routed, BASE, A, C])

    def test_the_late_role_split_moves_along_too(self):
        from comfy_custom_nodes.ai_studio_forge_parity import studio_adherence_nodes as an
        from comfy_custom_nodes.ai_studio_forge_parity.studio_adherence import LORA_SCHEDULE_KEY

        schedule = {"base_percent": 47, "spans": {SELF: (2, 3), MLP: (0, 1)}, "late_role": "hatch_late"}
        model = FakePatcher({SELF: ["routed", BASE, B, A], MLP: [A]}, {"transformer_options": {}, LORA_SCHEDULE_KEY: schedule})
        phases.shift_step_plan(model, [SELF])
        self.assertEqual(model.model_options[LORA_SCHEDULE_KEY],
                         {"base_percent": 47, "spans": {SELF: (3, 4), MLP: (0, 1)}, "late_role": "hatch_late"})
        self.assertEqual(schedule["spans"][SELF], (2, 3))                # the stack's own record is not edited
        self.assertEqual(an.base_model_of(model, an.lora_schedule(model)).patches, {SELF: ["routed", BASE, B]})

    def test_a_model_without_a_raw_plan_is_untouched(self):
        plain = FakePatcher({SELF: [BASE]})
        phases.shift_step_plan(plain, [SELF])
        self.assertIsNone(phases.lora_steps(plain))

    def test_the_routed_node_moves_them_when_it_puts_its_entry_first(self):
        from comfy_custom_nodes.ai_studio_forge_parity import routed_lokr_nodes as rl

        class Adapter:
            def __init__(self, loaded_keys, weights):
                self.loaded_keys, self.weights = loaded_keys, weights

        class Patcher(FakePatcher):
            def clone(self):
                other = Patcher(self.patches, dict(self.model_options))
                other.patches_uuid = self.patches_uuid
                return other

            def add_patches(self, patches, strength_patch=1.0, strength_model=1.0):
                for key, value in patches.items():
                    self.patches.setdefault(key, []).append((strength_patch, value, strength_model, None, None))
                return list(patches)

        planned = phases.with_step_plan(Patcher({SELF: [BASE, A, B]}), [
            {"name": "a", "loaded": 0.5, "spans": {SELF: (1, 2)}}, {"name": "b", "loaded": 0.4, "spans": {SELF: (2, 3)}},
        ], [(0.0, 40.0, (0.5, None)), (40.0, 100.0, (None, 0.4))])
        with mock.patch.object(rl, "build_patches", return_value={SELF: "part", MLP: "part"}), \
                mock.patch.object(rl, "adapter_class", return_value=Adapter):
            patched = rl.apply_routed(planned, {}, None, (), 1.0)
        self.assertIsInstance(patched.patches[SELF][0][1], Adapter)       # the routed entry went in front
        self.assertEqual([lora["spans"] for lora in phases.lora_steps(patched)["loras"]], [{SELF: (2, 3)}, {SELF: (3, 4)}])
        self.assertEqual([lora["spans"] for lora in phases.lora_steps(planned)["loras"]], [{SELF: (1, 2)}, {SELF: (2, 3)}])
        got = phases.lora_step_phases(patched, 20, LATENT)
        self.assertEqual([model.patches[SELF][1:] for model, _end in got], [[BASE, A], [BASE, B]])


@requires_torch
class SchedulerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        bind_torch(globals())

    def test_a_scheduler_with_another_step_count_is_refused_before_sampling(self):
        function, seen = _recording_function()
        calls = []
        sigmas = torch.tensor([1.0, 0.8, 0.6, 0.4, 0.2, 0.0])           # 5 steps where 4 were asked for
        a, b = FakePatcher({MLP: ["a"]}), FakePatcher({MLP: ["b"]})
        b.load_device = "cpu"
        stubs = {"comfy.sample": _sample_stub(calls), "comfy.samplers": _samplers_stub(function, sigmas)}
        with mock.patch.dict(sys.modules, stubs), self.assertRaisesRegex(RuntimeError, "스텝 구간.*ddim_uniform.*4.*5"):
            nodes.phased_lora_sample([(a, 2), (b, 4)], torch.ones(1), 4, 3.0, "euler", "ddim_uniform", "p", "n",
                                     "latent", 1.0)
        self.assertEqual((calls, seen), ([], []))


class LateRoleRefusalTests(unittest.TestCase):
    """The late block role rides on the Base 먼저 split; what that split cannot go with is refused by the role's
    name (Base 먼저 itself is at 0 %: nothing for the user to turn off there)."""

    def _model(self, **extra):
        from comfy_custom_nodes.ai_studio_forge_parity.studio_adherence import LORA_SCHEDULE_KEY

        return FakePatcher({SELF: [BASE, A]}, {"transformer_options": {},
                                               LORA_SCHEDULE_KEY: {"base_percent": 47, "spans": {SELF: (1, 2)}, **extra}})

    def _refusal(self, model):
        sampler = generation.ForgeNeoKSamplerCNS()
        with mock.patch.object(generation, "with_pass_tag", side_effect=lambda m, tag: m), \
                self.assertRaises(RuntimeError) as caught:
            sampler.sample(model, "p", "n", LATENT, 1, 20, 3.0, "euler", "simple", speed_enabled=True)
        return str(caught.exception)

    def test_speed_names_the_role(self):
        text = self._refusal(self._model(late_role="hatch_late"))
        self.assertRegex(text, "블록 역할 hatch_late.*SPEED·Spectrum.*hatch_attn")
        self.assertNotIn("Base 먼저", text)

    def test_base_first_keeps_its_own_words(self):
        self.assertRegex(self._refusal(self._model()), "LoRA Base 먼저 는 SPEED·Spectrum")

    def test_the_split_run_passes_the_role_s_refusal_on(self):
        seen = {}
        with mock.patch.object(nodes, "phased_lora_sample", side_effect=lambda *a, **k: seen.update(k) or "x"):
            model = self._model(late_role="hatch_late")
            nodes.split_lora_sample(model, nodes.lora_schedule(model), 9, None, 20, 3.0, "restart", "simple", "p", "n",
                                    "latent", 1.0)
        self.assertRegex(seen["refused"].format(what="Restart"), "블록 역할 hatch_late.*Restart")


class SpeedOnePhaseTests(unittest.TestCase):
    def test_speed_samples_the_one_phase_s_model(self):
        # x 0-98 % of 20 steps is every step: one phase, with x (the node's MODEL is the 98-100 % one, without it)
        model = phases.resolve_lora_steps(_plan({SELF: [BASE, A]}, [{"name": "x", "loaded": 0.5, "spans": {SELF: (1, 2)}}],
                                                [(0.0, 98.0, (0.5,)), (98.0, 100.0, (None,))]))
        self.assertEqual(model.patches[SELF], [BASE])
        seen = []
        sampler = generation.ForgeNeoKSamplerCNS()
        with mock.patch.object(generation, "with_pass_tag", side_effect=lambda m, tag: m), \
                mock.patch.object(generation, "set_transformer_option", side_effect=lambda m, *a: m), \
                mock.patch.object(generation, "invoke_provider",
                                  side_effect=lambda *a, **k: seen.append(k["args"][0]) or ("speedy",)):
            sampler.sample(model, "p", "n", LATENT, 1, 20, 3.0, "euler", "simple", speed_enabled=True)
        self.assertEqual(seen[0].patches[SELF], [BASE, A])


if __name__ == "__main__":
    unittest.main()
