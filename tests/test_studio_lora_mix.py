"""Pack 1.26.0 mix= groups: ||dW|| size matching, (@trigger:w) emphasis as a share, mix_fit, and the infotext hand-over
(comfy_custom_nodes/ai_studio_forge_parity/studio_lora_mix.py)."""
import math
import os
import tempfile
import unittest
from unittest import mock

from comfy_custom_nodes.ai_studio_forge_parity import studio_lora_mix as mix
from comfy_custom_nodes.ai_studio_forge_parity.studio_lora_tags import LoraTag, cap_mix_groups
from tests._optional_deps import load_torch, requires_torch


def _tag(name, unet=1.0, te=None, **options):
    return LoraTag(name, unet, unet if te is None else te, tuple(options.items()))


def _plan(tags, prompt="", **kw):
    located = {t.name: (f"{t.name}.safetensors", f"/l/{t.name}.safetensors", t.name.startswith("routed"))
               for t in tags}
    kw.setdefault("locate", lambda tag: located.get(tag.name))
    return mix.plan_mix(tags, prompt, **kw)


def _strengths(plan):
    return [(t.name, round(t.strength_model, 3), round(t.strength_clip, 3)) for t in plan.tags]


class PromptEmphasisTests(unittest.TestCase):
    def test_weights_move_out_and_the_trigger_stays(self):
        self.assertEqual(mix.prompt_emphasis("(@A:1.3), 1girl, (@B:0.8)", ["@A", "@B"]),
                         ({"@A": 1.3, "@B": 0.8}, "@A, 1girl, @B"))
        self.assertEqual(mix.prompt_emphasis("1girl,  ( @A : 1.3 ) ,x", ["@A"]), ({"@A": 1.3}, "1girl,  @A ,x"))
        self.assertEqual(mix.prompt_emphasis("(@A:0.5)\n(@A:1.2), x", ["@A"]), ({"@A": 1.2}, "@A\n@A, x"))

    def test_bracket_triggers_and_spellings(self):
        weights, text = mix.prompt_emphasis("(@na-eun \\(xy\\):1.2), 1girl", ["@na-eun (xy)"])
        self.assertEqual((weights, text), ({"@na-eun (xy)": 1.2}, "@na-eun \\(xy\\), 1girl"))

    def test_next_to_the_separator(self):
        self.assertEqual(mix.prompt_emphasis("(@A:1.3), (@B:0.7) ||| 1girl", ["@A", "@B"]),
                         ({"@A": 1.3, "@B": 0.7}, "@A, @B ||| 1girl"))
        self.assertEqual(mix.prompt_emphasis("(@A:1.3) |||1girl, x ||| (@B:2)", ["@A", "@B"]),
                         ({"@A": 1.3, "@B": 2.0}, "@A |||1girl, x ||| @B"))

    def test_only_weighted_tokens_of_the_given_triggers(self):
        for prompt in ("@A, 1girl", "(@A), 1girl", "(@C:1.3), 1girl", "(@A:abc), x", ""):
            with self.subTest(prompt=prompt):
                self.assertEqual(mix.prompt_emphasis(prompt, ["@A"]), ({}, prompt))
        self.assertEqual(mix.prompt_emphasis("(@A:1.3)", []), ({}, "(@A:1.3)"))


class EqualizeTests(unittest.TestCase):
    def test_geometric_mean_reference(self):
        factors = mix.equalize_factors([2.0, 8.0])
        self.assertEqual([round(f, 6) for f in factors], [2.0, 0.5])          # ref = 4
        self.assertEqual(mix.equalize_factors([3.0]), [1.0])
        self.assertEqual(mix.equalize_factors([None, 4.0, 1.0]), [1.0, 0.5, 2.0])
        self.assertEqual(mix.equalize_factors([None, 0.0]), [1.0, 1.0])
        product = math.prod(f * n for f, n in zip(mix.equalize_factors([3.48, 5.92, 5.19]), [3.48, 5.92, 5.19]))
        self.assertAlmostEqual(product, 3.48 * 5.92 * 5.19)                   # overall size kept (geometric mean)


class CapFitTests(unittest.TestCase):
    def test_fit_scales_a_small_group_up(self):
        tags = [_tag("a", 0.3, mix="s"), _tag("b", 0.3, mix="s"), _tag("c", 0.3)]
        out, notes = cap_mix_groups(tags, "l2", 1.0, fit=True)
        k = 1.0 / math.sqrt(0.18)
        self.assertEqual([round(t.strength_model, 4) for t in out], [round(0.3 * k, 4), round(0.3 * k, 4), 0.3])
        self.assertAlmostEqual(notes[0][3], k)
        out, _ = cap_mix_groups(tags, "l2", 1.0)                              # without fit: under the cap, untouched
        self.assertEqual([t.strength_model for t in out], [0.3, 0.3, 0.3])
        out, _ = cap_mix_groups([_tag("a", 0.0, mix="s")], "l2", 1.0, fit=True)
        self.assertEqual(out[0].strength_model, 0.0)


class PlanMixTests(unittest.TestCase):
    def four(self, a="1"):
        return [_tag("A", 1.0, mix="style", trigger="@A"), _tag("B", 1.0, mix="style", trigger="@B"),
                _tag("C", 1.0, mix="style", trigger="@C"), _tag("D", 1.0, mix="style", trigger="@D")]

    def test_the_requested_numbers(self):
        for norm, want_a, want_rest in (("l2", 0.600, 0.462), ("l1", 0.302, 0.233)):
            with self.subTest(norm=norm):
                plan = _plan(self.four(), "(@A:1.3), 1girl", norm=norm, emphasis=True)
                got = _strengths(plan)
                self.assertEqual([g[1] for g in got], [want_a] + [want_rest] * 3)
                self.assertEqual(plan.prompt, "@A, 1girl")
        plain = _plan(self.four(), "1girl", norm="l2", emphasis=True)
        self.assertEqual([g[1] for g in _strengths(plain)], [0.5] * 4)

    def test_all_off_is_1_25_0(self):
        tags = [_tag("A", 1.0, mix="style"), _tag("B", 0.6, mix="style"), _tag("x", 0.7)]
        locate = mock.Mock(side_effect=AssertionError("no file access when the 1.26.0 steps are off"))
        plan = mix.plan_mix(tags, "(@A:1.3), 1girl", locate=locate)
        want, notes = cap_mix_groups(tags, "l2", 1.0)
        self.assertEqual((plan.tags, plan.groups, plan.prompt), (want, notes, "(@A:1.3), 1girl"))
        self.assertTrue(plan.changed)                                         # the cap moved them: worth a line
        under = mix.plan_mix([_tag("A", 0.5, mix="s"), _tag("B", 0.5, mix="s")], "x", locate=locate)
        self.assertFalse(under.changed)
        self.assertEqual(under.infotext(), "")
        self.assertFalse(mix.plan_mix([_tag("x", 1.0)], "x", locate=locate, emphasis=True, equalize=True).changed)

    def test_equalize_then_emphasis_then_cap(self):
        norms = {"/l/A.safetensors": 2.0, "/l/B.safetensors": 8.0}
        tags = [_tag("A", 1.0, mix="s", trigger="@A"), _tag("B", 1.0, mix="s", trigger="@B")]
        plan = _plan(tags, "(@B:2), x", norm="off", equalize=True, emphasis=True, norm_of=norms.get)
        self.assertEqual([g[1] for g in _strengths(plan)], [2.0, 1.0])       # A x2 (ref 4/2), B x0.5 then x2
        capped = _plan(tags, "(@B:2), x", norm="l1", limit=1.0, equalize=True, emphasis=True, norm_of=norms.get)
        self.assertEqual([g[1] for g in _strengths(capped)], [0.667, 0.333])
        notes = {m.name: m for m in capped.members}
        self.assertEqual((notes["B"].norm, round(notes["B"].equalize, 9), notes["B"].emphasis), (8.0, 0.5, 2.0))
        self.assertAlmostEqual(notes["B"].cap, 1 / 3)
        self.assertIn("s: B 1->0.333 (dW 8.00 x0.500, emphasis @B x2, cap x0.333)", capped.lines())
        self.assertEqual(capped.infotext(), "; ".join(capped.lines()))

    def test_text_encoder_strength_follows(self):
        plan = _plan([_tag("A", 1.0, te=0.0, mix="s", trigger="@A"), _tag("B", 1.0, te=0.5, mix="s", trigger="@B")],
                     "(@A:1.3)", emphasis=True)
        self.assertEqual(_strengths(plan), [("A", 0.793, 0.0), ("B", 0.61, 0.305)])

    def test_triggers_option_first_then_lookup(self):
        lookup = mock.Mock(side_effect=lambda name, path: {"A.safetensors": "@a_board", "B.safetensors": ""}[name])
        tags = [_tag("A", 1.0, mix="s"), _tag("B", 1.0, mix="s"), _tag("C", 1.0, mix="s", trigger="@c")]
        plan = _plan(tags, "(@a_board:2), (@c:0.5), (@B:3)", norm="off", emphasis=True, trigger_of=lookup)
        self.assertEqual([g[1] for g in _strengths(plan)], [2.0, 1.0, 0.5])
        self.assertEqual(plan.prompt, "@a_board, @c, (@B:3)")                 # B has no trigger: left alone
        self.assertEqual([c.args[0] for c in lookup.call_args_list], ["A.safetensors", "B.safetensors"])

    def test_one_trigger_spelt_two_ways_reaches_both_members(self):
        tags = [_tag("A", 1.0, mix="s", trigger="@na \\(x\\)"), _tag("B", 1.0, mix="s", trigger="@na (x)")]
        for prompt in ("(@na \\(x\\):2)", "(@na (x):2)"):
            with self.subTest(prompt=prompt):
                plan = _plan(tags, prompt, norm="off", emphasis=True)
                self.assertEqual([g[1] for g in _strengths(plan)], [2.0, 2.0])

    def test_zero_turns_a_member_off_and_missing_files_are_left(self):
        tags = [_tag("A", 1.0, mix="s", trigger="@A"), _tag("gone", 1.0, mix="s", trigger="@G")]
        plan = mix.plan_mix(tags, "(@A:0), (@G:2)", norm="off", emphasis=True,
                            locate=lambda t: ("A.safetensors", "/l/A", False) if t.name == "A" else None)
        self.assertEqual([g[1] for g in _strengths(plan)], [0.0, 1.0])
        self.assertEqual(plan.prompt, "@A, (@G:2)")

    def test_routed_members_are_capped_but_not_measured_or_emphasised(self):
        norm_of = mock.Mock(return_value=4.0)
        tags = [_tag("routed_x", 1.0, mix="s", trigger="@r"), _tag("A", 1.0, mix="s", trigger="@A")]
        plan = _plan(tags, "(@r:2), (@A:1)", equalize=True, emphasis=True, norm_of=norm_of)
        self.assertEqual(norm_of.call_args_list, [mock.call("/l/A.safetensors")])
        self.assertEqual(plan.prompt, "(@r:2), @A")
        self.assertEqual([g[1] for g in _strengths(plan)], [0.707, 0.707])

    def test_fit_makes_emphasis_a_pure_share(self):
        tags = [_tag("A", 0.3, mix="s", trigger="@A"), _tag("B", 0.3, mix="s", trigger="@B")]
        plan = _plan(tags, "(@A:2)", fit=True, emphasis=True, norm="l1")
        self.assertEqual([g[1] for g in _strengths(plan)], [0.667, 0.333])
        plan = _plan(tags, "x", fit=True, norm="l2")
        self.assertEqual([g[1] for g in _strengths(plan)], [0.707, 0.707])


class InfotextHandOverTests(unittest.TestCase):
    def test_key_normalises_and_refuses_linked_prompts(self):
        a = mix.stack_key({"positive": "p", "negative": "n", "mix_limit": 1})
        b = mix.stack_key({"positive": "p", "negative": "n", "mix_norm": "l2", "mix_limit": 1.0, "mix_fit": False})
        self.assertEqual(a, b)
        self.assertIsNone(mix.stack_key({"positive": ["7", 0], "negative": "n"}))
        self.assertNotEqual(a, mix.stack_key({"positive": "p", "negative": "n", "mix_fit": True}))

    def test_save_finds_the_stack_line_in_the_prompt_graph(self):
        with mock.patch.object(mix, "_INFO", mix.OrderedDict()):
            inputs = {"model": ["1", 0], "clip": ["2", 0], "positive": "<lora:a:1:mix=s> x", "negative": "",
                      "mix_norm": "l2", "mix_limit": 1.0, "mix_emphasis": True}
            mix.remember(mix.stack_key(inputs), "s: a 1->0.5")
            graph = {"5": {"class_type": "AIStudioLoraStack", "inputs": inputs}, "6": {"class_type": "KSampler"}}
            self.assertEqual(mix.infotext_for(graph), "s: a 1->0.5")
            self.assertEqual(mix.infotext_for({"5": {"class_type": "AIStudioLoraStack",
                                                     "inputs": {**inputs, "mix_limit": 2.0}}}), "")
            self.assertEqual(mix.infotext_for(None), "")
            mix.remember(mix.stack_key(inputs), "")                          # a later run that moved nothing
            self.assertEqual(mix.infotext_for(graph), "")
            self.assertEqual(len(mix._INFO), 0)                              # empty lines are not kept

    def test_only_the_stacks_upstream_of_the_save_node(self):
        with mock.patch.object(mix, "_INFO", mix.OrderedDict()):
            a = {"positive": "<lora:a:1:mix=s> x", "negative": "", "mix_fit": True}
            b = {"positive": "<lora:b:1:mix=s> y", "negative": "", "mix_fit": True}
            mix.remember(mix.stack_key(a), "s: a")
            mix.remember(mix.stack_key(b), "s: b")
            graph = {"1": {"class_type": "AIStudioLoraStack", "inputs": a},
                     "2": {"class_type": "AIStudioLoraStack", "inputs": b},
                     "3": {"class_type": "KSampler", "inputs": {"model": ["1", 0], "seed": 5}},
                     "4": {"class_type": "AIStudioSaveForge", "inputs": {"images": ["3", 0]}},
                     "5": {"class_type": "AIStudioSaveForge", "inputs": {"images": ["9", 0]}}}
            self.assertEqual(mix.infotext_for(graph, "4"), "s: a")
            self.assertEqual(mix.infotext_for(graph, "5"), "")
            self.assertEqual(mix.infotext_for(graph), "s: a / s: b")


@requires_torch
class DeltaNormTests(unittest.TestCase):
    """||dW|| against an explicit dense delta for each layout."""

    def setUp(self):
        self.torch = load_torch()
        self.gen = self.torch.Generator().manual_seed(3)

    def rand(self, *shape):
        return self.torch.randn(*shape, generator=self.gen)

    def check(self, tensors, dense):
        got = mix.delta_norm(tensors.__getitem__, tensors.keys())
        want = math.sqrt(sum(float((d.double() ** 2).sum()) for d in dense))
        self.assertAlmostEqual(got, want, places=6)

    def test_lokr_full_and_factorised_with_alpha(self):
        torch = self.torch
        w1, w2 = self.rand(4, 4), self.rand(6, 5)
        full = {"m.lokr_w1": w1, "m.lokr_w2": w2, "m.alpha": torch.tensor(8.0), "m.dora_scale": self.rand(24, 1)}
        self.check(full, [torch.kron(w1, w2)])                                # full matrices: alpha ignored
        a, b = self.rand(6, 2), self.rand(2, 5)
        fact = {"m.lokr_w1": w1, "m.lokr_w2_a": a, "m.lokr_w2_b": b, "m.alpha": torch.tensor(1.0)}
        self.check(fact, [torch.kron(w1, a @ b) * 0.5])                       # alpha / dim = 1 / 2

    def test_lora_and_loha(self):
        torch = self.torch
        up, down = self.rand(7, 3), self.rand(3, 9)
        self.check({"x.lora_up.weight": up, "x.lora_down.weight": down, "x.alpha": torch.tensor(1.5)},
                   [(up @ down) * 0.5])
        self.check({"y.lora_B.weight": up, "y.lora_A.weight": down}, [up @ down])
        conv_up, conv_down = self.rand(7, 3, 1, 1), self.rand(3, 9, 1, 1)
        self.check({"z.lora_up.weight": conv_up, "z.lora_down.weight": conv_down},
                   [conv_up.reshape(7, 3) @ conv_down.reshape(3, 9)])
        h = [self.rand(5, 2), self.rand(2, 4), self.rand(5, 2), self.rand(2, 4)]
        self.check({"h.hada_w1_a": h[0], "h.hada_w1_b": h[1], "h.hada_w2_a": h[2], "h.hada_w2_b": h[3],
                    "h.alpha": torch.tensor(1.0)}, [(h[0] @ h[1]) * (h[2] @ h[3]) * 0.5])

    def test_modules_add_and_unknown_layouts_are_skipped(self):
        torch = self.torch
        w1, w2, up, down = self.rand(2, 2), self.rand(3, 3), self.rand(4, 2), self.rand(2, 4)
        self.check({"a.lokr_w1": w1, "a.lokr_w2": w2, "b.lora_up.weight": up, "b.lora_down.weight": down,
                    "c.lokr_w1": w1, "c.lokr_w2_a": up, "c.lokr_w2_b": down, "c.lokr_t2": self.rand(2, 2, 1, 1),
                    "d.diff": self.rand(3, 3)}, [torch.kron(w1, w2), up @ down])
        self.assertIsNone(mix.delta_norm({"d.diff": w1}.__getitem__, ["d.diff"]))

    def test_file_norm_is_cached_by_path_size_and_mtime(self):
        from safetensors.torch import save_file

        torch = self.torch
        w1, w2 = self.rand(2, 2), self.rand(3, 3)
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(mix, "_NORMS", mix.OrderedDict()):
            path = os.path.join(tmp, "a.safetensors")
            save_file({"m.lokr_w1": w1.half(), "m.lokr_w2": w2.half()}, path)
            want = float(torch.linalg.vector_norm(w1.half().float()) * torch.linalg.vector_norm(w2.half().float()))
            self.assertAlmostEqual(mix.file_delta_norm(path), want, places=4)
            with mock.patch.object(mix, "delta_norm", side_effect=AssertionError("cached")):
                self.assertAlmostEqual(mix.file_delta_norm(path), want, places=4)
            self.assertIsNone(mix.file_delta_norm(os.path.join(tmp, "missing.safetensors")))
            bad = os.path.join(tmp, "bad.safetensors")
            with open(bad, "wb") as handle:
                handle.write(b"not a safetensors file")
            with self.assertLogs("ai_studio_forge_parity", level="WARNING"):
                self.assertIsNone(mix.file_delta_norm(bad))


if __name__ == "__main__":
    unittest.main()
