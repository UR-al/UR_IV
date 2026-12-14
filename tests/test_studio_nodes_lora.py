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
