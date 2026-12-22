"""Pack 1.30.0 LoRA step ranges: the ``st=a-b`` tag option, percent segments and per-segment mix strengths
(comfy_custom_nodes/ai_studio_forge_parity/studio_lora_steps.py)."""
import math
import unittest

from comfy_custom_nodes.ai_studio_forge_parity import studio_lora_steps as steps
from comfy_custom_nodes.ai_studio_forge_parity.studio_lora_tags import LoraTag, parse_lora_tags


def _tag(name, unet=1.0, **options):
    return LoraTag(name, unet, unet, tuple(options.items()))


class ParseStepsTests(unittest.TestCase):
    def test_a_range_reads_as_percent_pair(self):
        self.assertEqual(steps.parse_steps("0-40"), (0.0, 40.0))
        self.assertEqual(steps.parse_steps(" 60 - 100 "), (60.0, 100.0))
        self.assertEqual(steps.parse_steps("12.5-40"), (12.5, 40.0))

    def test_missing_and_whole_run_are_none(self):
        for text in (None, "", "  ", "0-100"):
            self.assertIsNone(steps.parse_steps(text), text)

    def test_a_bad_range_is_an_error_naming_the_text(self):
        for text in ("60-40", "40-40", "abc", "10", "-5-40", "0-140", "nan-40", "10-20-30"):
            with self.assertRaises(ValueError, msg=text) as caught:
                steps.parse_steps(text)
            self.assertIn(text.strip(), str(caught.exception))

    def test_tag_steps_reads_the_st_option_of_a_parsed_tag(self):
        tags, _ = parse_lora_tags("<lora:a:0.3:mix=style:blk=face:st=0-40> <lora:b:1>")
        self.assertEqual([steps.tag_steps(tag) for tag in tags], [(0.0, 40.0), None])


class StepCutTests(unittest.TestCase):
    def test_rounds_half_up_like_the_panel(self):
        self.assertEqual([steps.step_cut(p, 32) for p in (0, 40, 60, 100)], [0, 13, 19, 32])
        self.assertEqual(steps.step_cut(50, 5), 3)          # 2.5 -> 3
        self.assertEqual(steps.step_cut(12.5, 4), 1)        # 0.5 -> 1

    def test_stays_inside_the_run(self):
        self.assertEqual(steps.step_cut(-10, 20), 0)
        self.assertEqual(steps.step_cut(250, 20), 20)
        self.assertEqual(steps.step_cut(40, 0), 0)


class PercentSegmentsTests(unittest.TestCase):
    def test_cuts_at_every_range_edge(self):
        self.assertEqual(steps.percent_segments([None, None, (0.0, 40.0), (60.0, 100.0)]),
                         [(0.0, 40.0), (40.0, 60.0), (60.0, 100.0)])

    def test_no_range_is_one_whole_segment(self):
        self.assertEqual(steps.percent_segments([None, None]), [(0.0, 100.0)])

    def test_shared_edges_are_cut_once(self):
        self.assertEqual(steps.percent_segments([(0.0, 40.0), (0.0, 40.0), (40.0, 100.0)]), [(0.0, 40.0), (40.0, 100.0)])


class PlanStepSegmentsTests(unittest.TestCase):
    def test_no_range_gives_no_plan(self):
        tags = [_tag("a", 0.6, mix="style"), _tag("b", 0.4, mix="style")]
        self.assertEqual(steps.plan_step_segments(tags, [None, None]), [])

    def test_a_lora_is_off_outside_its_range_and_keeps_its_strength_inside(self):
        tags = [_tag("ena", 0.65, mix="style"), _tag("wil", 0.35, mix="style"),
                _tag("muk", 0.25, mix="style"), _tag("illus", 0.2, mix="style")]
        plan = steps.plan_step_segments(tags, [None, None, (0.0, 40.0), (60.0, 100.0)])
        self.assertEqual([(s.start, s.end) for s in plan], [(0.0, 40.0), (40.0, 60.0), (60.0, 100.0)])
        self.assertEqual(plan[0].strengths, (0.65, 0.35, 0.25, None))
        self.assertEqual(plan[1].strengths, (0.65, 0.35, None, None))
        self.assertEqual(plan[2].strengths, (0.65, 0.35, None, 0.2))

    def test_the_cap_is_worked_out_per_segment(self):
        tags = [_tag("a", 1.0, mix="style"), _tag("b", 1.0, mix="style")]
        plan = steps.plan_step_segments(tags, [None, (0.0, 50.0)], norm="l2", limit=1.0)
        both, alone = plan
        self.assertTrue(math.isclose(both.strengths[0], 1 / math.sqrt(2)))
        self.assertTrue(math.isclose(both.strengths[1], 1 / math.sqrt(2)))
        self.assertEqual(alone.strengths, (1.0, None))        # a alone is at the limit: not scaled

    def test_fit_fills_each_segment_to_the_limit(self):
        tags = [_tag("a", 0.3, mix="style"), _tag("b", 0.4, mix="style")]
        plan = steps.plan_step_segments(tags, [None, (0.0, 50.0)], norm="l2", limit=1.0, fit=True)
        self.assertTrue(math.isclose(plan[0].strengths[0], 0.6))
        self.assertTrue(math.isclose(plan[0].strengths[1], 0.8))
        self.assertTrue(math.isclose(plan[1].strengths[0], 1.0))

    def test_a_lora_outside_every_group_keeps_its_strength(self):
        tags = [_tag("a", 1.0, mix="style"), _tag("b", 1.0, mix="style"), _tag("free", 0.8)]
        plan = steps.plan_step_segments(tags, [None, None, (50.0, 100.0)])
        self.assertEqual([s.strengths[2] for s in plan], [None, 0.8])

    def test_a_block_role_counts_with_its_coverage(self):
        tags = [_tag("a", 1.0, mix="style"), _tag("b", 1.0, mix="style", blk="face")]
        plan = steps.plan_step_segments(tags, [None, (0.0, 50.0)], norm="l2", limit=1.0)
        size = math.sqrt(1.0 + 0.719939 ** 2)
        self.assertTrue(math.isclose(plan[0].strengths[0], 1.0 / size, rel_tol=1e-6))


class StepSpansTests(unittest.TestCase):
    def test_segments_become_step_ranges(self):
        plan = steps.plan_step_segments([_tag("a"), _tag("b"), _tag("c")], [None, (0.0, 40.0), (60.0, 100.0)])
        self.assertEqual(steps.step_spans(plan, 32), [(0, 0, 13), (1, 13, 19), (2, 19, 32)])

    def test_a_segment_too_short_for_a_step_is_left_out(self):
        plan = steps.plan_step_segments([_tag("a"), _tag("b")], [None, (0.0, 5.0)])
        self.assertEqual(steps.step_spans(plan, 4), [(1, 0, 4)])


if __name__ == "__main__":
    unittest.main()
