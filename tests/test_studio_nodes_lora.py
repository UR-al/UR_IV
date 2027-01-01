"""AIStudioLoraStack: strips Forge LoRA tags and applies them through ForgeNeoAnimaLoraLoader."""
import sys
import unittest
from types import SimpleNamespace
from unittest import mock

from comfy_custom_nodes.ai_studio_forge_parity import studio_nodes


class _FakeLoader:
    def __init__(self):
        self.calls = []
        self.role_calls = []

    def load_lora(self, model, clip, lora_name, strength_model, strength_clip):
        self.calls.append((lora_name, strength_model, strength_clip))
        return (f"{model}+{lora_name}", f"{clip}+{lora_name}")

    def load_lora_role(self, model, clip, lora_name, strength_model, strength_clip, block_role):
        self.role_calls.append((lora_name, strength_model, strength_clip, block_role))
        return (f"{model}+{lora_name}[{block_role}]", f"{clip}+{lora_name}[{block_role}]")


def _folder_paths(files):
    return SimpleNamespace(get_filename_list=lambda kind: list(files) if kind == "loras" else [])


class LoraStackTests(unittest.TestCase):
    def _run(self, positive, negative="", files=("a.safetensors", "b.safetensors")):
        node = studio_nodes.AIStudioLoraStack()
        node._loader = _FakeLoader()
        with mock.patch.dict(sys.modules, {"folder_paths": _folder_paths(files)}):
            result = node.apply("M", "C", positive, negative)
        return node, result

    def test_stack_applies_last_strength_once(self):
        node, result = self._run("<lora:a:1> x <lora:a:0.8>")
        self.assertEqual(node._loader.calls, [("a.safetensors", 0.8, 0.8)])
        self.assertEqual(result, ("M+a.safetensors", "C+a.safetensors", "x", ""))

    def test_order_and_negative_tags(self):
        node, result = self._run("<lora:a:0.5> 1girl, <lora:b:0.6:0.9>", "<lora:b:0.2>, bad")
        self.assertEqual(
            node._loader.calls,
            [("a.safetensors", 0.5, 0.5), ("b.safetensors", 0.2, 0.2)],
        )
        self.assertEqual(result[2:], ("1girl", "bad"))
        self.assertEqual(result[0], "M+a.safetensors+b.safetensors")

    def test_no_tags_passes_through_without_loader(self):
        node, result = self._run("1girl, smile", "bad")
        self.assertEqual(node._loader.calls, [])
        self.assertEqual(result, ("M", "C", "1girl, smile", "bad"))

    def test_missing_lora_is_skipped_with_warning(self):
        with self.assertLogs("ai_studio_forge_parity", level="WARNING") as logs:
            node, result = self._run("<lora:ghost:0.7> <lora:a:1> x")
        self.assertEqual(node._loader.calls, [("a.safetensors", 1.0, 1.0)])
        self.assertEqual(result[2], "x")
        warnings = [line for line in logs.output if "ghost" in line]
        self.assertEqual(len(warnings), 1)

    def test_unreadable_lora_folder_is_an_error_not_every_tag_missing(self):
        def broken(kind):
            raise OSError("drive gone")

        node = studio_nodes.AIStudioLoraStack()
        node._loader = _FakeLoader()
        with mock.patch.dict(sys.modules, {"folder_paths": SimpleNamespace(get_filename_list=broken)}):
            with self.assertRaisesRegex(OSError, "drive gone"):
                node.apply("M", "C", "<lora:a:1> x", "")
            # no tag: the list is never read
            self.assertEqual(node.apply("M", "C", "x", ""), ("M", "C", "x", ""))
        self.assertEqual(node._loader.calls, [])

    def test_mix_group_is_capped_before_loading(self):
        files = ("a.safetensors", "b.safetensors", "c.safetensors")
        node = studio_nodes.AIStudioLoraStack()
        node._loader = _FakeLoader()
        with mock.patch.dict(sys.modules, {"folder_paths": _folder_paths(files)}):
            with self.assertLogs("ai_studio_forge_parity", level="INFO") as logs:
                result = node.apply("M", "C", "<lora:a:1:mix=style> <lora:b:1:mix=style> <lora:c:0.5> x", "")
        k = 1.0 / 2 ** 0.5
        self.assertEqual([call[0] for call in node._loader.calls], list(files))
        for call, want in zip(node._loader.calls, (k, k, 0.5)):
            self.assertAlmostEqual(call[1], want)
            self.assertAlmostEqual(call[2], want)
        self.assertEqual(result[2], "x")
        self.assertTrue(any("mix=style" in line for line in logs.output))
        # off: as written
        node._loader = _FakeLoader()
        with mock.patch.dict(sys.modules, {"folder_paths": _folder_paths(files)}):
            node.apply("M", "C", "<lora:a:1:mix=style> <lora:b:1:mix=style>", "", mix_norm="off")
        self.assertEqual(node._loader.calls, [("a.safetensors", 1.0, 1.0), ("b.safetensors", 1.0, 1.0)])

    def test_block_role_routes_through_load_lora_role_with_rms_coverage_cap(self):
        from comfy_custom_nodes.ai_studio_forge_parity.lora_block_roles import block_role_rms

        files = ("illus.safetensors", "mukbap.safetensors", "ena.safetensors")
        node = studio_nodes.AIStudioLoraStack()
        node._loader = _FakeLoader()
        prompt = (
            "<lora:illus:1.45:mix=style:blk=surface> "
            "<lora:mukbap:0.92:mix=style:blk=face> "
            "<lora:ena:0.72:mix=style> 1girl"
        )
        with mock.patch.dict(sys.modules, {"folder_paths": _folder_paths(files)}):
            result = node.apply("M", "C", prompt, "", mix_norm="l2", mix_limit=1.5)
        rms_size = (
            (1.45 * block_role_rms("surface")) ** 2
            + (0.92 * block_role_rms("face")) ** 2
            + 0.72 ** 2
        ) ** 0.5
        self.assertLess(rms_size, 1.5)  # uncapped because complementary block split lowers effective L2!
        self.assertEqual(
            node._loader.role_calls,
            [
                ("illus.safetensors", 1.45, 1.45, "surface"),
                ("mukbap.safetensors", 0.92, 0.92, "face"),
            ],
        )
        self.assertEqual(node._loader.calls, [("ena.safetensors", 0.72, 0.72)])
        self.assertEqual(result[2], "1girl")

    def test_mix_emphasis_moves_shares_and_leaves_a_line_for_the_save_node(self):
        import tempfile
        from pathlib import Path

        from comfy_custom_nodes.ai_studio_forge_parity import studio_lora_mix

        with tempfile.TemporaryDirectory() as tmp:
            files = ("a.safetensors", "b.safetensors")
            for name in files:
                (Path(tmp) / name).write_bytes(b"x")                     # not routed (no routed-lokr header)
            folder = SimpleNamespace(get_filename_list=lambda kind: list(files) if kind == "loras" else [],
                                     get_full_path=lambda kind, name: str(Path(tmp) / name))
            positive = "<lora:a:1:mix=s:trigger=@A> <lora:b:1:mix=s:trigger=@B> (@A:1.3), 1girl"
            widgets = {"positive": positive, "negative": "", "mix_norm": "l2", "mix_limit": 1.0,
                       "mix_emphasis": True}
            node = studio_nodes.AIStudioLoraStack()
            node._loader = _FakeLoader()
            with mock.patch.dict(sys.modules, {"folder_paths": folder}), \
                    mock.patch.object(studio_lora_mix, "_INFO", studio_lora_mix.OrderedDict()):
                result = node.apply("M", "C", positive, "", mix_emphasis=True)
                graph = {"9": {"class_type": "AIStudioLoraStack", "inputs": {"model": ["1", 0], **widgets}}}
                line = studio_lora_mix.infotext_for(graph)
                node._loader = _FakeLoader()
                plain = node.apply("M", "C", positive, "")                   # emphasis off: 1.25.0
        size = (1.3 ** 2 + 1.0) ** 0.5
        self.assertEqual([c[0] for c in node._loader.calls], list(files))
        self.assertEqual(result[2], "@A, 1girl")                             # the weight moved into the LoRA
        self.assertIn(f"s: a 1->{1.3 / size:.3f} (emphasis @A x1.3, cap x{1 / size:.3f})", line)
        self.assertIn(f"s: b 1->{1 / size:.3f} (cap x{1 / size:.3f})", line)
        self.assertEqual(plain[2], "(@A:1.3), 1girl")
        k = 1 / 2 ** 0.5
        self.assertEqual([(c[0], round(c[1], 6)) for c in node._loader.calls], [(f, round(k, 6)) for f in files])

    def test_loader_instance_is_cached_on_the_node(self):
        node = studio_nodes.AIStudioLoraStack()
        first = node._get_loader()
        self.assertIs(node._get_loader(), first)
        self.assertEqual(type(first).__name__, "ForgeNeoAnimaLoraLoader")

    def test_node_contract(self):
        cls = studio_nodes.AIStudioLoraStack
        required = cls.INPUT_TYPES()["required"]
        self.assertEqual(list(required), ["model", "clip", "positive", "negative"])
        optional = cls.INPUT_TYPES()["optional"]
        self.assertEqual(list(optional), ["mix_norm", "mix_limit",     # 1.25.0; old graphs without them keep l2 / 1.0
                                          "mix_equalize", "mix_emphasis", "mix_fit"])   # 1.26.0, all off by default
        for name in ("mix_equalize", "mix_emphasis", "mix_fit"):
            self.assertEqual(optional[name], ("BOOLEAN", {**optional[name][1], "default": False}))
        self.assertEqual((optional["mix_norm"][0], optional["mix_norm"][1]["default"]), (["l2", "l1", "off"], "l2"))
        self.assertEqual(optional["mix_limit"][1]["default"], 1.0)
        self.assertEqual(cls.RETURN_TYPES, ("MODEL", "CLIP", "STRING", "STRING"))
        self.assertIn("AIStudioLoraStack", studio_nodes.NODE_CLASS_MAPPINGS)
        self.assertIn("AIStudioLoraStack", studio_nodes.NODE_DISPLAY_NAME_MAPPINGS)


if __name__ == "__main__":
    unittest.main()


# ---------------------------------------------------------------------------------------------- 1.30.0 step ranges

from comfy_custom_nodes.ai_studio_forge_parity import studio_lora_mix, studio_lora_phases  # noqa: E402
from comfy_custom_nodes.ai_studio_forge_parity.studio_lora_steps import LORA_STEPS_KEY  # noqa: E402
from tests.test_studio_adherence import MLP, SELF, FakePatcher  # noqa: E402


class _PatchLoader:
    """Appends one patch entry per key to a clone, the way ComfyUI's ``add_patches`` does."""

    KEYS = {"a.safetensors": (SELF, MLP), "b.safetensors": (SELF,), "c.safetensors": (MLP,)}

    def load_lora(self, model, clip, lora_name, strength_model, strength_clip):
        out = model.clone()
        if strength_model:
            for key in self.KEYS[lora_name]:
                out.patches.setdefault(key, []).append((strength_model, lora_name, 1.0, None, None))
        return out, f"{clip}+{lora_name}:{strength_clip:g}"

    def load_lora_role(self, model, clip, lora_name, strength_model, strength_clip, block_role):
        return self.load_lora(model, clip, lora_name, strength_model, strength_clip)


class LoraStackStepTests(unittest.TestCase):
    files = ("a.safetensors", "b.safetensors", "c.safetensors")

    def _run(self, positive, **kwargs):
        node = studio_nodes.AIStudioLoraStack()
        node._loader = _PatchLoader()
        model = FakePatcher({SELF: ["base"]})
        with mock.patch.dict(sys.modules, {"folder_paths": _folder_paths(self.files)}), \
                mock.patch.object(studio_lora_mix, "_INFO", studio_lora_mix.OrderedDict()):
            result = node.apply(model, "C", positive, "", **kwargs)
            graph = {"9": {"class_type": "AIStudioLoraStack", "inputs": {"positive": positive, "negative": "", **kwargs}}}
            line = studio_lora_mix.infotext_for(graph)
        return result, line

    def test_ranges_leave_a_plan_with_each_loras_entries(self):
        prompt = "<lora:a:0.5:mix=style> <lora:b:0.4:mix=style:st=0-40> <lora:c:0.2:mix=style:st=60-100> x"
        (model, clip, positive, _negative), line = self._run(prompt)
        self.assertEqual(positive, "x")
        self.assertEqual(clip, "C+a.safetensors:0.5+b.safetensors:0.4+c.safetensors:0.2")   # the text encoder: whole run
        self.assertEqual([p[:2] for p in model.patches[SELF][1:]], [(0.5, "a.safetensors"), (0.4, "b.safetensors")])
        record = studio_lora_phases.lora_steps(model)
        self.assertTrue(record["raw"])
        self.assertEqual([(lora["name"], lora["loaded"], lora["spans"]) for lora in record["loras"]], [
            ("a", 0.5, {SELF: (1, 2), MLP: (0, 1)}), ("b", 0.4, {SELF: (2, 3)}), ("c", 0.2, {MLP: (1, 2)})])
        self.assertEqual(record["segments"], [(0.0, 40.0, (0.5, 0.4, None)), (40.0, 60.0, (0.5, None, None)),
                                              (60.0, 100.0, (0.5, None, 0.2))])
        self.assertEqual(line, "steps 0-40% a 0.5+b 0.4 | 40-60% a 0.5 | 60-100% a 0.5+c 0.2")

    def test_the_cap_is_per_segment(self):
        (model, _clip, _positive, _negative), line = self._run("<lora:a:1:mix=style> <lora:b:1:mix=style:st=0-50>")
        k = 1 / 2 ** 0.5
        record = studio_lora_phases.lora_steps(model)
        self.assertAlmostEqual(record["loras"][0]["loaded"], k)          # the MODEL is loaded with the whole-run cap
        (start, end, first), (_s, _e, second) = record["segments"]
        self.assertEqual((start, end), (0.0, 50.0))
        self.assertAlmostEqual(first[0], k)
        self.assertAlmostEqual(first[1], k)
        self.assertEqual(second, (1.0, None))                            # alone, a is back at what was written
        self.assertIn("steps 0-50% a 0.707+b 0.707 | 50-100% a 1", line)
        self.assertIn("style: a 1->0.707 (cap x0.707)", line)            # the whole-run line stays in front
        resolved = studio_lora_phases.resolve_lora_steps(model)
        self.assertEqual([p[:2] for p in resolved.patches[SELF][1:]], [(1.0, "a.safetensors")])

    def test_without_a_range_nothing_changes(self):
        (model, _clip, _positive, _negative), line = self._run("<lora:a:0.5:mix=style> <lora:b:0.4:mix=style:st=0-100>")
        self.assertNotIn(LORA_STEPS_KEY, model.model_options)
        self.assertEqual(line, "")

    def test_a_range_works_outside_a_mix_group(self):
        (model, _clip, _positive, _negative), _line = self._run("<lora:a:0.5> <lora:b:0.4:st=30-70>")
        self.assertEqual(studio_lora_phases.lora_steps(model)["segments"], [
            (0.0, 30.0, (0.5, None)), (30.0, 70.0, (0.5, 0.4)), (70.0, 100.0, (0.5, None))])

    def test_a_bad_range_names_its_tag(self):
        for text in ("40-40", "60-40", "abc", "0-140"):
            with self.subTest(text=text), self.assertRaisesRegex(ValueError, f"<lora:b:.*st={text}"):
                self._run(f"<lora:a:0.5> <lora:b:0.4:st={text}>")

    def test_a_missing_file_with_a_range_is_skipped_like_any_other(self):
        with self.assertLogs("ai_studio_forge_parity", level="WARNING"):
            (model, _clip, _positive, _negative), _line = self._run("<lora:a:0.5> <lora:ghost:0.4:st=0-40>")
        record = studio_lora_phases.lora_steps(model)
        self.assertIsNone(record)                                        # a runs the whole way: nothing to cut

    def test_a_routed_file_ignores_its_range(self):
        from comfy_custom_nodes.ai_studio_forge_parity import routed_lokr_nodes

        node = studio_nodes.AIStudioLoraStack()
        node._loader = _PatchLoader()
        model = FakePatcher({SELF: ["base"]})

        def routed(model, path, tag, positive_text, route_text, keep=frozenset()):
            out = model.clone()
            out.patches.setdefault(SELF, []).append((tag.strength_model, "routed", 1.0, None, None))
            return out, positive_text

        with mock.patch.dict(sys.modules, {"folder_paths": _folder_paths(self.files)}), \
                mock.patch.object(node, "_routed_path", side_effect=lambda name: "/r" if name == "c.safetensors" else None), \
                mock.patch.object(node, "_plan_cards", return_value=({}, frozenset())), \
                mock.patch.object(node, "_apply_routed", side_effect=routed), \
                mock.patch.object(routed_lokr_nodes, "routed_spec", return_value=None), \
                self.assertLogs("ai_studio_forge_parity", level="WARNING") as logs:
            out, _clip, _positive, _negative = node.apply(model, "C", "<lora:a:0.5> <lora:b:0.4:st=0-40> <lora:c:1:st=50-100>", "")
        self.assertTrue(any("c" in line and "st=" in line for line in logs.output))
        record = studio_lora_phases.lora_steps(out)
        self.assertEqual([lora["name"] for lora in record["loras"]], ["a", "b"])
        self.assertEqual(record["loras"][0]["spans"][SELF], (2, 3))      # after the routed file's entry
        self.assertEqual(record["segments"], [(0.0, 40.0, (0.5, 0.4)), (40.0, 100.0, (0.5, None))])


class LoraStackLateRoleTests(unittest.TestCase):
    """The block role hatch_late keeps its LoRA out of the first 47 % of the main steps (the Base 먼저 split with
    only that LoRA's entries); it does not go with step ranges, which do the same another way."""

    files = ("a.safetensors", "b.safetensors", "c.safetensors")

    def _run(self, positive, model=None):
        from comfy_custom_nodes.ai_studio_forge_parity.studio_adherence import LORA_SCHEDULE_KEY

        node = studio_nodes.AIStudioLoraStack()
        node._loader = _PatchLoader()
        node._loader.loaded = []
        load = node._loader.load_lora
        node._loader.load_lora = lambda *args: node._loader.loaded.append(args[2]) or load(*args)
        model = model if model is not None else FakePatcher({SELF: ["base"]})
        with mock.patch.dict(sys.modules, {"folder_paths": _folder_paths(self.files)}), \
                mock.patch.object(studio_lora_mix, "_INFO", studio_lora_mix.OrderedDict()):
            out = node.apply(model, "C", positive, "")[0]
        return out, out.model_options.get(LORA_SCHEDULE_KEY), node._loader.loaded

    def test_a_late_role_lora_loads_last_and_skips_the_first_steps(self):
        out, schedule, loaded = self._run("<lora:a:0.5:blk=hatch_late> <lora:b:0.4> x")
        self.assertEqual(loaded, ["b.safetensors", "a.safetensors"])
        self.assertEqual([p[:2] for p in out.patches[SELF][1:]], [(0.4, "b.safetensors"), (0.5, "a.safetensors")])
        self.assertEqual(schedule, {"base_percent": 47, "spans": {SELF: (2, 3), MLP: (0, 1)},
                                    "late_role": "hatch_late"})
        self.assertNotIn(LORA_STEPS_KEY, out.model_options)

    def test_other_roles_leave_no_split(self):
        out, schedule, loaded = self._run("<lora:a:0.5:blk=hatch_attn> <lora:b:0.4:blk=frame_attn> x")
        self.assertIsNone(schedule)
        self.assertEqual(loaded, ["a.safetensors", "b.safetensors"])

    def test_the_fixed_role_takes_a_step_range_instead(self):
        out, schedule, _loaded = self._run("<lora:a:0.5:blk=hatch_attn:st=47-100> <lora:b:0.4> x")
        self.assertIsNone(schedule)
        self.assertEqual(studio_lora_phases.lora_steps(out)["segments"],
                         [(0.0, 47.0, (None, 0.4)), (47.0, 100.0, (0.5, 0.4))])

    def test_a_late_role_with_a_step_range_is_refused_before_anything_loads(self):
        for prompt in ("<lora:a:0.5:blk=hatch_late> <lora:b:0.4:st=0-40>",
                       "<lora:a:0.5:blk=hatch_late:st=47-100> <lora:b:0.4>",
                       "<lora:a:0.5:blk=후반해칭> <lora:b:0.4:st=0-40>"):
            node = studio_nodes.AIStudioLoraStack()
            node._loader = _FakeLoader()
            with self.subTest(prompt=prompt), mock.patch.dict(sys.modules, {"folder_paths": _folder_paths(self.files)}), \
                    self.assertRaisesRegex(ValueError, r"스텝 구간.*hatch_late.*<lora:a>.*hatch_attn.*st=47-100"):
                node.apply(FakePatcher({SELF: ["base"]}), "C", prompt, "")
            self.assertEqual((node._loader.calls, node._loader.role_calls), ([], []))

    def test_tags_that_load_nothing_do_not_count(self):
        # a range on a file that is not there: skipped like any other missing LoRA, the late split stays
        with self.assertLogs("ai_studio_forge_parity", level="WARNING"):
            out, schedule, _loaded = self._run("<lora:a:0.5:blk=hatch_late> <lora:ghost:0.4:st=0-40>")
        self.assertEqual(schedule["spans"], {SELF: (1, 2), MLP: (0, 1)})
        self.assertNotIn(LORA_STEPS_KEY, out.model_options)
        # a ranged LoRA at strength 0 cuts nothing either
        out, schedule, _loaded = self._run("<lora:a:0.5:blk=hatch_late> <lora:b:0:st=0-40>")
        self.assertEqual(schedule["base_percent"], 47)
        self.assertNotIn(LORA_STEPS_KEY, out.model_options)
        # and a late-role LoRA at strength 0 is no late split: the ranges run
        out, schedule, _loaded = self._run("<lora:a:0:blk=hatch_late> <lora:b:0.4:st=0-40> <lora:c:0.2>")
        self.assertIsNone(schedule)
        self.assertEqual(studio_lora_phases.lora_steps(out)["segments"][0][:2], (0.0, 40.0))

    def test_a_range_that_loads_nothing_leaves_the_cap_of_the_others_whole(self):
        # in one mix group the missing file still counts in the cap; its range must not cut the run (a plan would win
        # over the late split in the sampler, and `a` would run from the first step)
        for ghost in ("<lora:ghost:1:mix=style:st=0-40>", "<lora:c:1:0:mix=style:st=0-40>"):   # no file; text encoder only
            with self.subTest(ghost=ghost):
                out, schedule, _loaded = self._run(f"<lora:a:1:mix=style:blk=hatch_late> <lora:b:1:mix=style> {ghost}")
                self.assertEqual(schedule["base_percent"], 47)
                self.assertNotIn(LORA_STEPS_KEY, out.model_options)
        late, _schedule, _loaded = self._run("<lora:a:1:blk=hatch_late>")
        out, schedule, _loaded = self._run("<lora:b:1:mix=style> <lora:ghost:1:mix=style:st=0-40>", model=late)
        self.assertEqual(schedule["spans"], {SELF: (1, 2), MLP: (0, 1)})
        self.assertNotIn(LORA_STEPS_KEY, out.model_options)

    def test_ranges_after_the_control_node_are_refused(self):
        # that node left only the last segment's LoRAs on the MODEL: a second plan would drop the first one's ranges
        first, _schedule, _loaded = self._run("<lora:a:0.5:st=0-40> <lora:c:0.2>")
        with self.assertRaisesRegex(ValueError, "스텝 구간.*LoRA 제어 노드.*앞"):
            self._run("<lora:b:0.4:st=60-100>", model=studio_lora_phases.resolve_lora_steps(first))
        both, _schedule, _loaded = self._run("<lora:b:0.4:st=60-100>", model=first)      # before that node: they add up
        self.assertEqual([item[:2] for item in studio_lora_phases.lora_steps(both)["segments"]],
                         [(0.0, 40.0), (40.0, 60.0), (60.0, 100.0)])

    def test_ranges_the_control_node_already_resolved_count_too(self):
        ranged, _schedule, _loaded = self._run("<lora:b:0.4:st=0-40> <lora:c:0.2>")
        resolved = studio_lora_phases.resolve_lora_steps(ranged)
        self.assertFalse(studio_lora_phases.lora_steps(resolved).get("raw"))
        with self.assertRaisesRegex(ValueError, "스텝 구간.*hatch_late"):
            self._run("<lora:a:0.5:blk=hatch_late>", model=resolved)

    def test_a_split_already_on_the_model_is_named_as_what_it_may_be(self):
        from comfy_custom_nodes.ai_studio_forge_parity.studio_adherence import LORA_SCHEDULE_KEY

        split = FakePatcher({SELF: ["base", "x"]}, {"transformer_options": {},
                                                    LORA_SCHEDULE_KEY: {"base_percent": 30, "spans": {SELF: (1, 2)}}})
        with self.assertRaisesRegex(ValueError, "스텝 구간.*이미.*hatch_late.*Base 먼저") as caught:
            self._run("<lora:b:0.4:st=0-40> <lora:c:0.2>", model=split)
        self.assertNotIn("<lora:", str(caught.exception))             # no LoRA of this stack is to blame

    def test_late_roles_go_in_one_stack(self):
        late, _schedule, _loaded = self._run("<lora:a:0.5:blk=hatch_late>")
        with self.assertRaisesRegex(ValueError, "hatch_late.*한 LoRA 스택"):
            self._run("<lora:b:0.4:blk=hatch_late>", model=late)
        out, schedule, _loaded = self._run("<lora:b:0.4> <lora:c:0.2>", model=late)   # plain LoRAs after it: fine
        self.assertEqual(schedule["spans"], {SELF: (1, 2), MLP: (0, 1)})

    def test_a_second_stack_does_not_mix_the_two_either(self):
        late, _schedule, _loaded = self._run("<lora:a:0.5:blk=hatch_late>")
        with self.assertRaisesRegex(ValueError, "스텝 구간.*hatch_late"):
            self._run("<lora:b:0.4:st=0-40> <lora:c:0.2>", model=late)
        ranged, _schedule, _loaded = self._run("<lora:b:0.4:st=0-40> <lora:c:0.2>")
        with self.assertRaisesRegex(ValueError, "스텝 구간.*hatch_late"):
            self._run("<lora:a:0.5:blk=hatch_late>", model=ranged)
