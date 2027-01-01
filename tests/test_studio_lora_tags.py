"""Pack-side Forge LoRA tag rules, pinned to the app compiler's parse_lora_tags (golden comparison)."""
import unittest

from comfy_custom_nodes.ai_studio_forge_parity import studio_lora_tags as slt
from core import comfy_workflow_compiler as compiler

# (positive, negatives...) — the 12 cases the plan requires, plus Forge's named arguments and unusable numbers.
GOLDEN_INPUTS = [
    ("1girl, <lora:meow:0.8>, smile",),                              # basic
    ("<lora:meow:0.6:0.9> 1girl",),                                  # a:b -> clip a / model b
    ("<lora:meow> 1girl",),                                          # no value
    ("<lora :meow:0.7> 1girl",),                                     # space before the colon: literal text
    ("<3: 1girl <lora:meow:0.5>",),                                  # unclosed tag swallows the lora tag
    ("1girl <hypernet:foo:0.5>, <lora:meow:0.5>",),                  # other extra-network tag is removed
    ("1girl", "bad hands <lora:meow:0.4>, <lyco:x:1>, blurry"),      # tag in the negative
    ("<lora:에나 97:0.8>, 1girl",),                                   # Korean name with a space
    ("<lora:meow:0.75> 1girl",),                                     # decimal
    ("<lora:meow:-0.5> 1girl",),                                     # negative strength
    ("<lora:meow:1> 1girl <lora:meow:0.8>",),                        # same LoRA twice
    ("<lora:a:1>,<lora:b:0.5>,, <lora:c:0.3>, 1girl",),              # commas between tags
    ("<lora:meow:te=0.5:unet=0.9> 1girl",),                          # named arguments
    ("<lora:meow:abc:xyz> 1girl",),                                  # unusable numbers fall back
    ("<lora:meow:0.5@2:0.7> 1girl",),                                # '@' in the text encoder value
    ("<lora::0.5> 1girl",),                                          # tag without a name
    ("",),
]


def _as_tuples(specs):
    return [(s.name, s.strength_model, s.strength_clip) for s in specs]


class ParseLoraTagsTests(unittest.TestCase):
    def test_matches_app_compiler_rules(self):
        self.assertGreaterEqual(len(GOLDEN_INPUTS), 12)
        for args in GOLDEN_INPUTS:
            with self.subTest(args=args):
                expected_loras, expected_texts = compiler.parse_lora_tags(*args)
                loras, texts = slt.parse_lora_tags(*args)
                self.assertEqual(_as_tuples(loras), _as_tuples(expected_loras))
                self.assertEqual(texts, expected_texts)

    def test_clip_model_order_and_defaults(self):
        loras, texts = slt.parse_lora_tags("<lora:n:0.6:0.9> x <lora:m:0.5> <lora:k>")
        self.assertEqual(_as_tuples(loras), [("n", 0.9, 0.6), ("m", 0.5, 0.5), ("k", 1.0, 1.0)])
        self.assertEqual(texts, ["x"])


class CollapseDuplicatesTests(unittest.TestCase):
    def test_last_strength_wins_once_in_first_position(self):
        tags = [slt.LoraTag("a", 1.0, 1.0), slt.LoraTag("b", 0.5, 0.5), slt.LoraTag("a", 0.8, 0.8)]
        merged = slt.collapse_duplicates(tags)
        self.assertEqual(_as_tuples(merged), [("a", 0.8, 0.8), ("b", 0.5, 0.5)])


class CapMixGroupsTests(unittest.TestCase):
    """mix=<group>: a strength cap shared by a group of LoRAs, ratios kept (pack 1.25.0, base-model-like blending)."""

    def _tags(self, prompt):
        tags, _ = slt.parse_lora_tags(prompt)
        return slt.collapse_duplicates(tags)

    def test_l2_cap_scales_the_group_and_keeps_ratios(self):
        tags = self._tags("<lora:a:1:mix=style> <lora:b:1:mix=style> <lora:c:0.5> x")
        out, notes = slt.cap_mix_groups(tags, "l2", 1.0)
        k = 1.0 / 2 ** 0.5
        self.assertEqual([t.name for t in out], ["a", "b", "c"])
        for got, want in zip(_as_tuples(out), [("a", k, k), ("b", k, k), ("c", 0.5, 0.5)]):
            self.assertEqual(got[0], want[0])
            self.assertAlmostEqual(got[1], want[1])
            self.assertAlmostEqual(got[2], want[2])
        self.assertEqual(len(notes), 1)
        group, members, size, factor = notes[0]
        self.assertEqual((group, members), ("style", 2))
        self.assertAlmostEqual(size, 2 ** 0.5)
        self.assertAlmostEqual(factor, k)

    def test_uneven_weights_keep_their_ratio_and_te_follows(self):
        tags = self._tags("<lora:a:te=0:unet=1.2:mix=style> <lora:b:te=0:unet=0.4:mix=style> <lora:c:te=0:unet=0.4:mix=style>")
        out, _ = slt.cap_mix_groups(tags, "l2", 1.0)
        unet = [t.strength_model for t in out]
        self.assertAlmostEqual(sum(w * w for w in unet) ** 0.5, 1.0)
        self.assertAlmostEqual(unet[0] / unet[1], 3.0)
        self.assertEqual([t.strength_clip for t in out], [0.0, 0.0, 0.0])

    def test_l1_and_under_the_cap(self):
        tags = self._tags("<lora:a:0.6:mix=Style> <lora:b:0.6:mix=style>")
        out, notes = slt.cap_mix_groups(tags, "l1", 1.0)            # sum 1.2 > 1 -> x 1/1.2; group name is case-blind
        self.assertAlmostEqual(out[0].strength_model + out[1].strength_model, 1.0)
        self.assertEqual(notes[0][:2], ("style", 2))
        out, notes = slt.cap_mix_groups(tags, "l2", 1.0)            # sqrt(0.72) ~ 0.85 <= 1: unchanged
        self.assertEqual(_as_tuples(out), _as_tuples(tags))
        self.assertEqual(notes[0][3], 1.0)

    def test_groups_are_capped_separately_and_off_changes_nothing(self):
        tags = self._tags("<lora:a:1:mix=g1> <lora:b:1:mix=g1> <lora:c:2:mix=g2> <lora:d:1>")
        out, notes = slt.cap_mix_groups(tags, "l2", 1.0)
        self.assertAlmostEqual(out[2].strength_model, 1.0)          # one LoRA alone at 2 -> capped to 1
        self.assertAlmostEqual(out[0].strength_model, 1.0 / 2 ** 0.5)
        self.assertEqual(out[3].strength_model, 1.0)                  # no mix=: never touched
        self.assertEqual({n[0] for n in notes}, {"g1", "g2"})
        out, notes = slt.cap_mix_groups(tags, "off", 1.0)
        self.assertEqual((_as_tuples(out), notes), (_as_tuples(tags), []))

    def test_empty_group_and_bad_arguments(self):
        tags = self._tags("<lora:a:2:mix=> <lora:b:2:mix= >")
        out, notes = slt.cap_mix_groups(tags, "l2", 1.0)
        self.assertEqual((_as_tuples(out), notes), (_as_tuples(tags), []))   # empty mix= joins no group
        with self.assertRaisesRegex(ValueError, "mix norm"):
            slt.cap_mix_groups(tags, "max", 1.0)
        for bad in (0.0, -1.0, float("nan"), float("inf")):
            with self.assertRaisesRegex(ValueError, "mix limit"):
                slt.cap_mix_groups(tags, "l2", bad)


class ResolveLoraNameTests(unittest.TestCase):
    FILES = ["other.safetensors", "sub/Meow.safetensors", "enaa97 V2.safetensors", "dir\win.pt", "x/y/deep.ckpt"]

    def test_exact_and_extension_and_stem(self):
        r = slt.resolve_lora_name
        self.assertEqual(r("enaa97 V2.safetensors", self.FILES), "enaa97 V2.safetensors")
        self.assertEqual(r("enaa97 V2", self.FILES), "enaa97 V2.safetensors")
        self.assertEqual(r("meow", self.FILES), "sub/Meow.safetensors")       # stem in a subfolder, case-insensitive
        self.assertEqual(r("sub/meow", self.FILES), "sub/Meow.safetensors")
        self.assertEqual(r("win", self.FILES), "dir\win.pt")
        self.assertEqual(r("deep.ckpt", self.FILES), "x/y/deep.ckpt")

    def test_missing_returns_none(self):
        self.assertIsNone(slt.resolve_lora_name("nothing", self.FILES))
        self.assertIsNone(slt.resolve_lora_name("", self.FILES))
        self.assertIsNone(slt.resolve_lora_name("ee", self.FILES))  # no partial-stem matches

    def test_a_file_list_name_always_finds_its_file(self):
        for entry, name in (("LoRA\\krea2\\v2.safetensors.safetensors", "v2.safetensors"), ("x.pt.safetensors", "x.pt"),
                            ("LoRA\\ise14\\remover .safetensors", "remover "), ("a.sft", "a"), ("a.pt2", "a"), ("a.pkl", "a")):
            with self.subTest(entry=entry):
                self.assertEqual(slt.resolve_lora_name(name, ["other.safetensors", entry]), entry)


if __name__ == "__main__":
    unittest.main()
