"""MOSS-Image's reference in the studio (pack 1.32.0): SnapRef Moss's Advanced node behind the panel's 레퍼런스 card."""
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from comfy_custom_nodes.ai_studio_forge_parity import studio_choices, studio_state as ss
from comfy_custom_nodes.ai_studio_forge_parity import studio_model_nodes as nodes
from comfy_custom_nodes.ai_studio_forge_parity import studio_moss_reference as moss
from tests._optional_deps import load_torch, requires_torch

MOSS = "moss_image_sft_bf16.safetensors"
V4 = {"arm": "v4_style", "branch": {"base_sha256": "ab"}, "multi": {"rank": 4}}
PRE1 = {"arm": "base"}


def write_header(path, info):
    header = json.dumps({"__metadata__": {"snapref": json.dumps(info)}}).encode("utf-8")
    Path(path).write_bytes(len(header).to_bytes(8, "little") + header)


def fake_node(files=("snapref_moss_v4.safetensors",), modes=True, sent=None, result="patched"):
    """SnapRefMossAdvanced as far as the studio reads it: its inputs, and what ``apply`` was called with."""
    class Node:
        FUNCTION = "apply"

        @classmethod
        def INPUT_TYPES(cls):
            return {"required": {"adapter": (list(files), {})}, "optional": {"mode": (["Auto"], {})} if modes else {}}

        def apply(self, **kwargs):
            if sent is not None:
                sent.update(kwargs)
            return (result,)
    return Node


class MossReferenceStateTests(unittest.TestCase):
    def test_the_section_starts_as_trained(self):
        self.assertEqual(ss.normalize_state({})["reference"]["moss"], {
            "file": "", "mode": "char", "strength": 1.0, "fidelity": 1.0, "weight_1": 1.0, "weight_2": 1.0, "weight_3": 1.0,
            "style_share": 0.5, "background": "auto"})

    def test_values_are_clamped_and_unknown_ones_dropped(self):
        read = ss.normalize_state({"reference": {"moss": {
            "file": 3, "mode": "mix_cs", "strength": 9, "fidelity": -1, "weight_1": "0.5", "weight_2": 5, "weight_3": None,
            "style_share": 2, "background": "blur", "junk": 1}}})["reference"]["moss"]
        self.assertEqual(read, {"file": "", "mode": "char", "strength": 2.0, "fidelity": 0.0, "weight_1": 0.5, "weight_2": 2.0,
                                "weight_3": 1.0, "style_share": 1.0, "background": "auto"})
        for mode in ("char", "cs", "style_only", "mix"):
            self.assertEqual(ss.normalize_state({"reference": {"moss": {"mode": mode}}})["reference"]["moss"]["mode"], mode)

    def test_two_characters_add_their_words_on_moss_by_its_own_mode(self):
        def prompt(moss_mode="char", **reference):
            ref = {"on": True, "characters": "two", "image": "l.png", "image_right": "r.png", "moss": {"mode": moss_mode},
                   "pair": {"count_tag": True, "left_text": "a witch"}, **reference}
            return ss.effective_prompt(ss.normalize_state({"prompt": "park", "unet": MOSS, "reference": ref}))
        words = "2girls, the girl on the left is a witch, park"
        self.assertEqual(prompt(), words)
        self.assertEqual(prompt("mix"), words)
        self.assertEqual(prompt("style_only"), "park")
        self.assertEqual(prompt(snapref={"mode": "style_only"}), words)  # Anima's settings do not reach MOSS
        self.assertEqual(prompt(method="ref_adapter"), words)
        self.assertEqual(prompt(on=False), "park")

    def test_krea2_still_adds_no_pair_words(self):
        state = {"prompt": "park", "unet": "krea2.safetensors", "reference": {
            "on": True, "characters": "two", "image": "l.png", "pair": {"count_tag": True}}}
        self.assertEqual(ss.effective_prompt(ss.normalize_state(state)), "park")


class MossAdapterListTests(unittest.TestCase):
    def names(self, files):
        with mock.patch.object(moss, "provider_class", return_value=fake_node(files)):
            return moss.moss_adapters()

    def test_the_newest_full_file_comes_first(self):
        files = ["snapref_moss_v4_fp8.safetensors", "snapref_moss_v1_pre1.safetensors", "loras/snapref_moss_v10.safetensors",
                 "snapref_moss_v4.safetensors"]
        self.assertEqual(self.names(files), ["loras/snapref_moss_v10.safetensors", "snapref_moss_v4.safetensors",
                                             "snapref_moss_v4_fp8.safetensors", "snapref_moss_v1_pre1.safetensors"])

    def test_the_nodes_own_hint_is_no_file(self):
        self.assertEqual(self.names(["put an adapter in models/snapref_moss"]), [])

    def test_the_picker_lists_them_and_stays_empty_without_the_node(self):
        with mock.patch.object(moss, "provider_class", return_value=fake_node()):
            self.assertEqual(studio_choices.choices("moss_refs"), {"items": ["snapref_moss_v4.safetensors"]})
        with mock.patch.object(moss, "provider_class", side_effect=moss.MissingComfyProvider("no node")):
            self.assertEqual(studio_choices.choices("moss_refs"), {"items": []})


class MossReferenceNodeTests(unittest.TestCase):
    values = {"model": "m", "clip": "c", "vae": "v", "image": "a", "method": "snapref_moss", "file": "snapref_moss_v4.safetensors",
              "mode": "char", "strength": 0.8, "guidance_on": True, "guidance": 4.5, "correction": "apg", "ref_end": 1.0,
              "megapixels": 1.0, "caption": ""}

    def run_node(self, info=V4, node=None, **changes):
        sent = {}
        with tempfile.TemporaryDirectory() as folder:
            write_header(Path(folder) / "adapter.safetensors", info)
            paths = mock.Mock()
            paths.get_full_path.return_value = str(Path(folder) / "adapter.safetensors")
            node = node or fake_node(sent=sent)
            with mock.patch.object(moss, "provider_class", return_value=node), \
                    mock.patch.object(moss, "invoke_provider",
                                      side_effect=lambda name, method, feature, kwargs: getattr(node(), method)(**kwargs)), \
                    mock.patch.object(moss, "folder_paths_module", return_value=paths), \
                    mock.patch.object(moss, "guard_moss_read", side_effect=lambda model: f"{model}!"), \
                    mock.patch.object(nodes, "adapter_for_model", side_effect=AssertionError("Anima's block copies")):
                result = nodes.AIStudioAnimaReference().apply(**{**self.values, **changes})
        return result, sent

    def test_one_character_goes_out_as_the_card_says(self):
        result, sent = self.run_node(fidelity=0.7, background="keep", mask_1="mask a")
        self.assertEqual(result, ("patched!",))
        self.assertEqual(sent, {
            "model": "m", "vae": "v", "adapter": "snapref_moss_v4.safetensors", "image_1": "a", "mask_1": "mask a", "weight_1": 1.0,
            "strength": 0.8, "fidelity": 0.7, "background": "keep", "mode": "Character", "style_share": 0.5,
            "mix_roles": "char,char,char,char", "multi_character": False})

    def test_every_mode_is_named_so_a_v4_file_never_falls_back_to_style(self):
        for mode, name in (("char", "Character"), ("cs", "Character & Style"), ("style", "Style"), ("mix", "Mix")):
            self.assertEqual(self.run_node(mode=mode)[1]["mode"], name)
        with self.assertRaisesRegex(ValueError, "mix_cs"):
            self.run_node(mode="mix_cs")

    def test_several_pictures_carry_their_masks_and_weights(self):
        _, sent = self.run_node(image_2="b", image_3="c", weight_1=0.9, weight_2=0.4, weight_3=1.5, mask_3="mask c")
        self.assertEqual([sent[key] for key in ("image_1", "image_2", "image_3", "weight_1", "weight_2", "weight_3", "mask_3")],
                         ["a", "b", "c", 0.9, 0.4, 1.5, "mask c"])
        self.assertNotIn("mask_1", sent)
        _, one = self.run_node(image_3="c")  # the second box is empty: the third keeps its place
        self.assertNotIn("image_2", one)
        self.assertEqual(one["image_3"], "c")

    def test_mix_gives_every_picture_its_role(self):
        _, one = self.run_node(mode="mix", image_2="s1", image_3="s2", style_share=0.3)
        self.assertEqual((one["mix_roles"], one["multi_character"], one["style_share"]), ("char,style,style,style", False, 0.3))
        _, two = self.run_node(mode="mix", image_2="b", image_3="s1", two_characters=True)
        self.assertEqual((two["mix_roles"], two["multi_character"]), ("char,char,style,style", True))

    def test_two_characters_are_read_apart(self):
        _, sent = self.run_node(image_2="b", two_characters=True)
        self.assertTrue(sent["multi_character"])
        _, style = self.run_node(mode="style", image_2="b", two_characters=True)
        self.assertFalse(style["multi_character"])

    def test_an_empty_pick_takes_the_newest_file(self):
        self.assertEqual(self.run_node(file="")[1]["adapter"], "snapref_moss_v4.safetensors")
        with self.assertRaisesRegex(RuntimeError, "models/snapref_moss"):
            self.run_node(file="", node=fake_node(["put an adapter in models/snapref_moss"]))

    def test_a_file_without_the_branch_says_which_one_is_needed(self):
        for mode in ("cs", "style", "mix"):
            with self.assertRaisesRegex(RuntimeError, "그림체.*v4"):
                self.run_node(info=PRE1, mode=mode)
        with self.assertRaisesRegex(RuntimeError, "2인.*v4"):
            self.run_node(info=PRE1, image_2="b", two_characters=True)
        self.assertEqual(self.run_node(info=PRE1)[1]["mode"], "Character")

    def test_all_weights_at_zero_stop_the_run_here(self):
        # the node would hand the model back unchanged without a word
        with self.assertRaisesRegex(RuntimeError, "모두 0"):
            self.run_node(image_2="b", weight_1=0, weight_2=0)
        self.assertEqual(self.run_node(image_2="b", weight_1=0)[1]["weight_1"], 0)

    def test_a_node_from_before_the_modes_is_refused(self):
        with self.assertRaisesRegex(RuntimeError, "SnapRef Moss 노드"):
            self.run_node(node=fake_node(modes=False))

    def test_the_new_inputs_follow_the_old_ones(self):
        spec = nodes.AIStudioAnimaReference.INPUT_TYPES()  # a saved workflow's widget values keep their places
        self.assertEqual(list(spec["optional"])[-6:], ["two_characters", "mask_1", "mask_2", "mask_3", "background", "style_share"])
        self.assertEqual(list(spec["required"]["method"][0]), ["snapref", "ref_adapter", "snapref_moss"])
        self.assertEqual(spec["optional"]["background"][0], ["auto", "remove", "keep"])


@requires_torch
class ComputeDtypeTests(unittest.TestCase):
    """The fp32 stream hands the DiT an fp32 latent while the blocks attend in bf16. SnapRef Moss keeps the pictures' keys
    in the latent's dtype, so with the stream on its attention stopped on a dtype mismatch."""

    def patcher(self, compute, keys=("snapref_moss", "negpip")):
        class Patcher:
            def __init__(self, wrappers):
                self.wrappers = wrappers
                self.model = mock.Mock(get_dtype_inference=lambda: compute)

            def clone(self):
                return Patcher({kind: dict(found) for kind, found in self.wrappers.items()})

            def add_wrapper_with_key(self, kind, key, wrapper):
                self.wrappers.setdefault(kind, {}).setdefault(key, []).append(wrapper)
        seen = []

        def read(executor, x, timestep, context, transformer_options={}, **kwargs):
            seen.append(x.dtype)
            return executor(x, timestep, context, {**transformer_options, "run": 1}, **kwargs)
        return Patcher({"diffusion_model": {key: [read if key == "snapref_moss" else None] for key in keys}}), seen

    def call(self, wrappers, x, dit_module=None):
        got = {}
        dit_module = dit_module or mock.Mock(layers=[])

        def dit(latent, timestep, context, transformer_options={}, **kwargs):
            got.update(latent=latent, options=transformer_options, kwargs=kwargs, layers=list(dit_module.layers))
            return latent
        chain = [found[0] for found in wrappers.values() if found[0]]

        def step(index):
            if index == len(chain):
                return dit

            class Executor:  # comfy.patcher_extension.WrapperExecutor as the wrappers see it
                class_obj = dit_module

                def __call__(self, *args, **kwargs):
                    return chain[index](step(index + 1), *args, **kwargs)
            return Executor()
        step(0)(x, "t", "text", {"cond_or_uncond": [0]}, extra=1)
        return got

    def test_the_read_sees_the_compute_dtype_and_the_model_its_fp32_latent(self):
        torch = load_torch()
        model, seen = self.patcher(torch.bfloat16)
        patched = moss.guard_moss_read(model)
        self.assertEqual(list(model.wrappers["diffusion_model"]), ["snapref_moss", "negpip"])  # the input MODEL is untouched
        x = torch.tensor([1.0000001], dtype=torch.float32)
        got = self.call(patched.wrappers["diffusion_model"], x)
        self.assertEqual(seen, [torch.bfloat16])
        self.assertIs(got["latent"], x)
        self.assertEqual((got["options"], got["kwargs"]), ({"cond_or_uncond": [0], "run": 1}, {"extra": 1}))

    def test_without_the_stream_nothing_changes(self):
        torch = load_torch()
        model, seen = self.patcher(torch.bfloat16)
        x = torch.ones(1, dtype=torch.bfloat16)
        got = self.call(moss.guard_moss_read(model).wrappers["diffusion_model"], x)
        self.assertEqual(seen, [torch.bfloat16])
        self.assertIs(got["latent"], x)
        self.assertEqual(got["options"], {"cond_or_uncond": [0], "run": 1})

    def test_the_apps_graph_has_it_as_a_node(self):
        torch = load_torch()
        model, seen = self.patcher(torch.bfloat16)
        node = nodes.AIStudioMossReferenceStream
        self.assertEqual((node.INPUT_TYPES(), node.RETURN_TYPES), ({"required": {"model": ("MODEL",)}}, ("MODEL",)))
        (patched,) = getattr(node(), node.FUNCTION)(model)
        x = torch.ones(1, dtype=torch.float32)
        self.assertIs(self.call(patched.wrappers["diffusion_model"], x)["latent"], x)
        self.assertEqual(seen, [torch.bfloat16])

    def test_twice_is_the_same_as_once(self):
        torch = load_torch()
        model, seen = self.patcher(torch.bfloat16)
        twice = moss.guard_moss_read(moss.guard_moss_read(model))
        x = torch.ones(1, dtype=torch.float32)
        got = self.call(twice.wrappers["diffusion_model"], x)
        self.assertEqual((seen, got["options"]), ([torch.bfloat16], {"cond_or_uncond": [0], "run": 1}))
        self.assertIs(got["latent"], x)

    def test_compiled_blocks_step_aside_for_the_read_and_come_back(self):
        """torch.compile's wrapper puts OptimizedModules in dm.layers for the call. SnapRef Moss patched those as blocks:
        "missing the required forward function", and every later run of the model recursed until ComfyUI restarted."""
        torch = load_torch()

        class Compiled(torch.nn.Module):
            def __init__(self, block):
                super().__init__()
                self._orig_mod = block
        plain = [torch.nn.Identity() for _ in range(3)]
        compiled = [Compiled(plain[0]), plain[1], Compiled(plain[2])]
        dit = torch.nn.Module()
        dit.layers = torch.nn.ModuleList(compiled)
        model, _ = self.patcher(torch.bfloat16)
        wrappers = moss.guard_moss_read(model).wrappers["diffusion_model"]
        for dtype in (torch.float32, torch.bfloat16):  # with the stream and without it
            got = self.call(wrappers, torch.ones(1, dtype=dtype), dit)
            self.assertTrue(all(a is b for a, b in zip(got["layers"], plain)))
            self.assertTrue(all(a is b for a, b in zip(dit.layers, compiled)))
        wrappers["snapref_moss"] = [mock.Mock(side_effect=RuntimeError("stopped"))]
        with self.assertRaisesRegex(RuntimeError, "stopped"):
            self.call(wrappers, torch.ones(1), dit)
        self.assertTrue(all(a is b for a, b in zip(dit.layers, compiled)))

    def test_a_model_snapref_left_alone_comes_back_as_it_is(self):
        torch = load_torch()
        model, _ = self.patcher(torch.bfloat16, keys=("negpip",))  # strength 0
        self.assertIs(moss.guard_moss_read(model), model)


if __name__ == "__main__":
    unittest.main()
