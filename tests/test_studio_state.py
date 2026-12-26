"""Anima studio control-panel state schema: defaults, normalization, effective prompt."""
import copy
import unittest

from comfy_custom_nodes.ai_studio_forge_parity import studio_state as ss


class StudioStateTests(unittest.TestCase):
    def test_defaults_match_user_forge_settings(self):
        d = ss.DEFAULT_STATE
        self.assertEqual(d["version"], 1)
        self.assertEqual(d["sampler"], "exp_heun_2_x0_sde")
        self.assertEqual(d["scheduler"], "flow_cosmos_dynamic")
        self.assertEqual((d["steps"], d["cfg"], d["shift"]), (32, 3.0, 3.0))
        self.assertEqual((d["width"], d["height"]), (832, 1216))
        self.assertEqual(d["seed"], -1)
        self.assertEqual((d["hires"]["scale"], d["hires"]["denoise"], d["hires"]["steps"]), (1.5, 0.4, 16))
        self.assertEqual(d["hires"]["upscaler"], "4x-UltraSharp.pth")
        self.assertEqual((d["i2i"]["denoise"], d["i2i"]["mask_blur"]), (0.55, 4))
        self.assertEqual((d["sam3"]["prompt"], d["sam3"]["denoise"]), ("face", 0.4))

    def test_extra_keys_from_ruling_r2(self):
        d = ss.DEFAULT_STATE
        self.assertEqual(d["hires"]["sampler"], "")
        self.assertEqual((d["sam3"]["steps"], d["sam3"]["cfg"]), (0, 0.0))
        self.assertEqual(d["dora_mode"], "LyCORIS fp32 (as trained)")
        fl = d["forge_like"]
        self.assertFalse(fl["master"])
        self.assertTrue(all(fl[k] for k in ("noise", "prompt_syntax", "dora")))
        self.assertTrue(fl["attention"])
        self.assertEqual(d["attention"], "launch")

    def test_attention_is_a_known_mode_and_forge_like_means_pytorch(self):
        self.assertEqual(ss.normalize_state({"attention": "bad"})["attention"], "launch")
        self.assertEqual(ss.effective_attention(ss.normalize_state({"attention": "sage"})), "sage")
        forge = {"attention": "sage", "forge_like": {"master": True}}
        self.assertEqual(ss.effective_attention(ss.normalize_state(forge)), "pytorch")
        forge["forge_like"]["attention"] = False
        self.assertEqual(ss.effective_attention(ss.normalize_state(forge)), "sage")

    def test_moss_has_its_own_negpip_switch(self):
        self.assertIs(ss.DEFAULT_STATE["moss_negpip"], False)
        self.assertIs(ss.normalize_state({"moss_negpip": True})["moss_negpip"], True)
        self.assertIs(ss.normalize_state({"moss_negpip": "yes"})["moss_negpip"], False)

    def test_every_inpaint_goes_by_the_detailer(self):
        state = {"tab": "i2i", "i2i_mode": "inpaint"}
        self.assertTrue(ss.inpaint_by_detailer(ss.normalize_state(state)))
        self.assertTrue(ss.inpaint_by_detailer(ss.normalize_state({**state, "i2i": {"inpaint_area": "masked"}})))
        self.assertFalse(ss.inpaint_by_detailer(ss.normalize_state({**state, "tab": "t2i"})))
        self.assertFalse(ss.inpaint_by_detailer(ss.normalize_state({**state, "i2i_mode": "img2img"})))

    def test_inpaint_only_masked_settings(self):
        d = ss.DEFAULT_STATE["i2i"]
        self.assertEqual((d["inpaint_area"], d["inpaint_padding"], d["inpaint_fill"]), ("whole", 32, "original"))
        i2i = ss.normalize_state({"i2i": {"inpaint_area": "masked", "inpaint_padding": 9999, "inpaint_fill": "bad"}})["i2i"]
        self.assertEqual((i2i["inpaint_area"], i2i["inpaint_padding"], i2i["inpaint_fill"]), ("masked", 2048, "original"))

    def test_i2i_has_its_own_size(self):
        state = ss.normalize_state({"width": 640, "i2i": {"width": 1250, "height": 9000}})
        self.assertEqual(state["width"], 640)
        self.assertEqual((state["i2i"]["width"], state["i2i"]["height"]), (1248, 4096))
        self.assertEqual(ss.generation_size(state | {"tab": "t2i"}), (640, 1216))
        self.assertEqual(ss.generation_size(state | {"tab": "i2i"}), (1248, 4096))

    def test_moss_stream_defaults_on_and_keeps_only_booleans(self):
        self.assertIs(ss.normalize_state({})["moss_stream"], True)
        self.assertIs(ss.normalize_state({"moss_stream": False})["moss_stream"], False)
        self.assertIs(ss.normalize_state({"moss_stream": "no"})["moss_stream"], True)

    def test_the_new_switches_default_on_and_keep_only_booleans(self):
        for key in ("moss_layer_skip", "prompt_prefix_on", "prompt_suffix_on"):
            with self.subTest(key=key):
                self.assertIs(ss.DEFAULT_STATE[key], True)
                self.assertIs(ss.normalize_state({})[key], True)  # a panel saved before 1.20.0
                self.assertIs(ss.normalize_state({key: False})[key], False)
                self.assertIs(ss.normalize_state({key: "no"})[key], True)
                self.assertIs(ss.normalize_state({key: 0})[key], True)

    def test_the_layer_skip_runs_on_moss_alone(self):
        on = lambda **raw: ss.effective_layer_skip(ss.normalize_state(raw))
        self.assertIs(on(unet="moss_sft.safetensors"), True)
        self.assertIs(on(unet="moss_sft.safetensors", moss_layer_skip=False), False)
        self.assertIs(on(unet="anima-2.9b.safetensors"), False)
        self.assertIs(on(unet="krea2_raw.safetensors"), False)
        self.assertIs(on(), False)

    def test_a_moss_size_runs_on_the_16_grid(self):
        self.assertEqual(ss.generation_size(ss.normalize_state({"unet": "moss_sft.safetensors", "width": 856, "height": 840})), (864, 848))
        self.assertEqual(ss.generation_size(ss.normalize_state({"unet": "anima.safetensors", "width": 856, "height": 840})), (856, 840))

    def test_family_memory_keeps_known_families_only(self):
        memory = ss.normalize_state({"family_memory": {
            "moss": {"te": "a", "vae": "b", "sampler": "euler", "scheduler": "simple", "steps": 999, "cfg": 3, "shift": 5,
                     "extra": 1},
            "other": {"te": "x"}, "krea2": "bad"}})["family_memory"]
        self.assertEqual(memory, {"moss": {"te": "a", "vae": "b", "sampler": "euler", "scheduler": "simple", "steps": 150,
                                           "cfg": 3.0, "shift": 5.0}})
        self.assertEqual(ss.normalize_state({"family_memory": "bad"})["family_memory"], {})

    def test_reference_defaults_and_clamps(self):
        self.assertEqual(ss.normalize_state({})["reference"], ss.DEFAULT_STATE["reference"])
        reference = ss.normalize_state({"reference": {
            "on": True, "image": "a.png", "method": "bad", "megapixels": 9,
            "snapref": {"mode": "bad", "strength": 9, "correction": "rescale", "extra": 1},
            "ref_adapter": {"strength": 5}, "krea2": {"position": "bad", "grounding_px": -1}}})["reference"]
        self.assertEqual((reference["on"], reference["image"], reference["method"], reference["megapixels"]),
                         (True, "a.png", "snapref", 2.0))
        self.assertEqual((reference["snapref"]["mode"], reference["snapref"]["strength"], reference["snapref"]["correction"]),
                         ("cs", 3.0, "rescale"))
        self.assertNotIn("extra", reference["snapref"])
        second = ss.normalize_state({"reference": {"image_2": "b.png", "snapref": {
            "fidelity": 3, "weight_1": -1, "weight_2": 9}}})["reference"]
        self.assertEqual((second["image_2"], second["snapref"]["fidelity"], second["snapref"]["weight_1"],
                          second["snapref"]["weight_2"]), ("b.png", 1.0, 0.0, 2.0))
        self.assertEqual(reference["ref_adapter"]["strength"], 2.0)
        self.assertEqual((reference["krea2"]["position"], reference["krea2"]["grounding_px"]), ("aligned (trained)", 0))

    def test_reference_pair_and_style_defaults_clamps_and_enums(self):
        d = ss.DEFAULT_STATE["reference"]
        self.assertEqual((d["characters"], d["image_right"]), ("one", ""))
        self.assertEqual(d["pair"], {"left_text": "", "right_text": "", "left_kind": "girl", "right_kind": "girl",
                                     "count_tag": False})
        self.assertEqual([d[f"style_image_{i}"] for i in (1, 2, 3)], ["", "", ""])
        self.assertEqual([d[f"style_weight_{i}"] for i in (1, 2, 3)], [1.0, 1.0, 1.0])
        reference = ss.normalize_state({"reference": {
            "characters": "two", "image_right": "r.png", "style_image_2": "s.png", "style_weight_1": 9,
            "style_weight_2": -1, "style_weight_3": "x",
            "pair": {"left_text": "  a witch girl,\nwith a hat ", "right_text": 5, "left_kind": "boy",
                     "right_kind": "cat", "count_tag": "yes", "extra": 1}}})["reference"]
        self.assertEqual((reference["characters"], reference["image_right"], reference["style_image_2"]),
                         ("two", "r.png", "s.png"))
        self.assertEqual([reference[f"style_weight_{i}"] for i in (1, 2, 3)], [2.0, 0.0, 1.0])
        self.assertEqual(reference["pair"], {"left_text": "a witch girl, with a hat", "right_text": "",
                                             "left_kind": "boy", "right_kind": "girl", "count_tag": False})
        self.assertEqual(ss.normalize_state({"reference": {"characters": "three"}})["reference"]["characters"], "one")
        long_text = ss.normalize_state({"reference": {"pair": {"left_text": "x" * 500}}})["reference"]["pair"]["left_text"]
        self.assertEqual(len(long_text), 200)

    def test_v3_mode_roundtrip_and_legacy_style_pick(self):
        self.assertEqual(ss.REFERENCE_MODES, ("cs", "char", "style", "mix", "mix_cs"))
        for mode in ("cs", "char", "mix", "mix_cs", "style_only"):
            state = ss.normalize_state({"reference": {"snapref": {"mode": mode, "file": "snapref_v3.safetensors"}}})
            self.assertEqual(ss.normalize_state(state)["reference"]["snapref"]["mode"], mode)
        self.assertEqual(ss.normalize_state({"reference": {"snapref": {"mode": "style"}}})["reference"]["snapref"]["mode"], "cs")

    def test_explicit_style_does_not_add_the_parked_pairs_words(self):
        state = ss.normalize_state({"prompt": "a cat", "unet": "anima.safetensors",
                                    "reference": {"on": True, "image": "a.png", "image_right": "b.png",
                                                  "characters": "two", "snapref": {"mode": "style_only"},
                                                  "pair": {"count_tag": True, "left_text": "a baker"}}})
        self.assertEqual(ss.effective_prompt(state), "a cat")

    def test_two_characters_put_count_tags_and_sides_in_front_of_the_prompt(self):
        def prompt(pair=None, unet="anima.safetensors", **reference):
            ref = {"on": True, "characters": "two", "image": "l.png", "image_right": "r.png", **reference}
            ref["pair"] = {"left_text": "a witch girl", "right_text": "a magical girl", **(pair or {})}
            return ss.effective_prompt(ss.normalize_state({"prompt": "smile, park", "unet": unet, "reference": ref}))
        sides = "the girl on the left is a witch girl, the girl on the right is a magical girl"
        self.assertEqual(prompt(), f"{sides}, smile, park")
        self.assertEqual(prompt({"count_tag": True}), f"2girls, {sides}, smile, park")
        self.assertEqual(prompt({"count_tag": True, "left_kind": "girl", "right_kind": "boy", "right_text": "a knight"}),
                         "1boy, 1girl, the girl on the left is a witch girl, the boy on the right is a knight, smile, park")
        self.assertEqual(prompt({"count_tag": True, "left_kind": "other", "right_kind": "other", "left_text": "", "right_text": "a robot"}),
                         "2others, the person on the right is a robot, smile, park")
        self.assertEqual(prompt({"count_tag": True, "left_kind": "other", "left_text": "", "right_text": ""}),
                         "1girl, 1other, smile, park")
        for off in ({"characters": "one"}, {"on": False}, {"method": "ref_adapter"}, {"image": "", "image_right": ""}):
            self.assertEqual(prompt(**off), "smile, park")
        self.assertEqual(prompt(unet="krea2.safetensors"), "smile, park")  # MOSS has its own (test_studio_moss_reference)
        self.assertEqual(prompt({"left_text": "", "right_text": ""}), "smile, park")
        self.assertEqual(prompt(image=""), f"{sides}, smile, park")  # one side still runs (as a single picture)

    def test_the_pair_is_not_added_twice(self):
        state = {"prompt": "2girls, smile", "unet": "anima.safetensors", "reference": {
            "on": True, "characters": "two", "image": "l.png", "image_right": "r.png",
            "pair": {"left_text": "a", "right_text": "b", "count_tag": True}}}
        once = ss.effective_prompt(ss.normalize_state(state))
        self.assertEqual(once, "the girl on the left is a, the girl on the right is b, 2girls, smile")
        again = ss.normalize_state({**state, "prompt": once})
        self.assertEqual(ss.effective_prompt(again), once)
        mixed = ss.normalize_state({**state, "prompt": "1GIRL , 1boy", "reference": {
            **state["reference"], "pair": {"count_tag": True, "right_kind": "boy"}}})
        self.assertEqual(ss.effective_prompt(mixed), "1GIRL , 1boy")

    def test_the_count_tag_adds_only_its_missing_parts(self):
        # 1.23.0 review: a partial, weighted or line-joined count tag was added again in full
        def prompt(text, **pair):
            return ss.effective_prompt(ss.normalize_state({"prompt": text, "unet": "anima.safetensors", "reference": {
                "on": True, "characters": "two", "image": "l.png", "image_right": "r.png", "pair": {"count_tag": True, **pair}}}))
        self.assertEqual(prompt("1girl, smile", left_kind="boy"), "1boy, 1girl, smile")
        self.assertEqual(prompt("(2girls:1.2), smile"), "(2girls:1.2), smile")
        self.assertEqual(prompt("(2girls), smile"), "(2girls), smile")
        self.assertEqual(prompt("2girls\nsmile"), "2girls\nsmile")
        self.assertEqual(prompt("(1BOY:0.9)\n1girl", left_kind="boy"), "(1BOY:0.9)\n1girl")
        self.assertEqual(prompt("solo, smile"), "2girls, solo, smile")  # solo stays the user's (the card hints)
        self.assertEqual(prompt("(2girls:x), smile"), "2girls, (2girls:x), smile")  # not a weight: not the tag

    def test_x_y_z_base_drops_the_baked_pair_words(self):
        state = ss.normalize_state({"prompt": "smile", "unet": "anima.safetensors", "reference": {
            "on": True, "characters": "two", "image": "l.png", "image_right": "r.png",
            "pair": {"left_text": "a", "right_text": "b", "right_kind": "boy", "count_tag": True}}})
        out = ss.without_pair_words(state)
        self.assertEqual(out["reference"]["pair"], {"left_text": "", "right_text": "", "left_kind": "girl", "right_kind": "boy",
                                                    "count_tag": False})
        self.assertEqual(state["reference"]["pair"]["left_text"], "a")  # the input is left alone
        one = ss.normalize_state({**state, "reference": {**state["reference"], "characters": "one"}})
        self.assertIs(ss.without_pair_words(one), one)

    def test_negpip_defaults_on_and_keeps_only_booleans(self):
        self.assertIs(ss.normalize_state({})["negpip"], True)
        self.assertIs(ss.normalize_state({"negpip": False})["negpip"], False)
        self.assertIs(ss.normalize_state({"negpip": "no"})["negpip"], True)

    def test_normalize_default_is_identity_and_independent(self):
        out = ss.normalize_state({})
        self.assertEqual(out, ss.DEFAULT_STATE)
        out["hires"]["scale"] = 9
        out["loras"].append({})
        self.assertEqual(ss.DEFAULT_STATE["hires"]["scale"], 1.5)
        self.assertEqual(ss.DEFAULT_STATE["loras"], [])
        before = copy.deepcopy(ss.DEFAULT_STATE)
        self.assertEqual(ss.normalize_state(None), before)
        self.assertEqual(ss.normalize_state("junk"), before)

    def test_missing_and_bad_values_fall_back(self):
        out = ss.normalize_state({"steps": "abc", "cfg": 99, "foo": 1})
        self.assertEqual(out["steps"], 32)
        self.assertEqual(out["cfg"], 30.0)
        self.assertNotIn("foo", out)

    def test_clamping_ranges(self):
        out = ss.normalize_state({"steps": 999, "shift": -5, "width": 10, "height": 99999,
                                  "batch": 0, "seed": "-7"})
        self.assertEqual((out["steps"], out["shift"]), (150, 0.0))
        self.assertEqual((out["width"], out["height"]), (64, 4096))
        self.assertEqual(out["batch"], 1)
        self.assertEqual(out["seed"], -1)
        self.assertEqual(ss.normalize_state({"width": 835})["width"], 832)
        self.assertEqual(ss.normalize_state({"batch": 40})["batch"], 16)
        self.assertEqual(ss.normalize_state({"seed": 12345})["seed"], 12345)

    def test_nan_inf_bool_and_wrong_types_fall_back(self):
        out = ss.normalize_state({"cfg": float("nan"), "steps": True, "prompt": 5,
                                  "sampler": "", "scheduler": 3, "tab": "x", "i2i_mode": None})
        self.assertEqual(out["cfg"], 3.0)
        self.assertEqual(out["steps"], 32)
        self.assertEqual(out["prompt"], "")
        self.assertEqual(out["sampler"], "exp_heun_2_x0_sde")
        self.assertEqual(out["scheduler"], "flow_cosmos_dynamic")
        self.assertEqual((out["tab"], out["i2i_mode"]), ("t2i", "img2img"))

    def test_free_string_sampler_kept_and_enums_validated(self):
        out = ss.normalize_state({"sampler": "euler", "tab": "i2i", "i2i_mode": "inpaint",
                                  "i2i": {"inpaint_area": "whole"}})
        self.assertEqual((out["sampler"], out["tab"], out["i2i_mode"]), ("euler", "i2i", "inpaint"))
        self.assertEqual(out["i2i"]["inpaint_area"], "whole")
        self.assertEqual(ss.normalize_state({"i2i": {"inpaint_area": "x"}})["i2i"]["inpaint_area"], "whole")

    def test_nested_unknown_keys_dropped_and_partial_filled(self):
        out = ss.normalize_state({"hires": {"on": True, "scale": 2, "zzz": 1}, "forge_like": {"attention": True, "q": 1},
                                  "sam3": "bad"})
        self.assertEqual(out["hires"]["on"], True)
        self.assertEqual(out["hires"]["scale"], 2.0)
        self.assertEqual(out["hires"]["steps"], 16)
        self.assertNotIn("zzz", out["hires"])
        self.assertNotIn("q", out["forge_like"])
        self.assertTrue(out["forge_like"]["attention"])
        self.assertFalse(out["forge_like"]["master"])
        self.assertEqual(out["sam3"], ss.DEFAULT_STATE["sam3"])

    def test_dora_mode_unknown_falls_back(self):
        self.assertEqual(ss.normalize_state({"dora_mode": "DoRA off (no magnitude)"})["dora_mode"],
                         "DoRA off (no magnitude)")
        self.assertEqual(ss.normalize_state({"dora_mode": "nope"})["dora_mode"], "LyCORIS fp32 (as trained)")

    def test_loras_normalized(self):
        out = ss.normalize_state({"loras": [
            {"on": True, "name": "a", "strength": 99, "extra": 1},
            "junk",
            {"name": 5},
            {"on": 0, "name": "b", "strength": "x"},
        ]})
        self.assertEqual(out["loras"], [
            {"on": True, "name": "a", "strength": 10.0},
            {"on": True, "name": "", "strength": 1.0},
            {"on": True, "name": "b", "strength": 1.0},
        ])
        self.assertEqual(ss.normalize_state({"loras": "x"})["loras"], [])

    def test_prompt_boxes_default_to_empty_and_stay_text(self):
        self.assertEqual(ss.PROMPT_SECTIONS, ("prompt_prefix", "prompt_char_count", "prompt_character", "prompt_copyright",
                                              "prompt_artist", "prompt", "prompt_suffix"))
        for key in ss.PROMPT_BOXES:
            with self.subTest(key=key):
                self.assertEqual(ss.normalize_state({})[key], "")
                self.assertEqual(ss.normalize_state({key: 5})[key], "")
                self.assertEqual(ss.normalize_state({key: "a"})[key], "a")

    def test_the_boxes_join_in_the_card_order(self):
        state = {"prompt_suffix": "post", "prompt": "main", "prompt_artist": "@a", "prompt_copyright": "game",
                 "prompt_character": "hero", "prompt_char_count": "1boy", "prompt_prefix": "pre"}
        self.assertEqual(ss.assembled_prompt(state), "pre, 1boy, hero, game, @a, main, post")

    def test_any_box_alone_is_joined_with_the_prompt(self):
        for key in ss.PROMPT_BOXES:
            with self.subTest(key=key):
                wanted = "main, x" if key == "prompt_suffix" else "x, main"
                self.assertEqual(ss.assembled_prompt({"prompt": "main,\n", key: "x,"}), wanted)

    def test_the_prompt_sits_between_the_boxes(self):
        state = {"prompt": "1boy, solo", "prompt_prefix": "masterpiece", "prompt_suffix": "highres"}
        self.assertEqual(ss.assembled_prompt(state), "masterpiece, 1boy, solo, highres")

    def test_an_empty_box_is_skipped(self):
        self.assertEqual(ss.assembled_prompt({"prompt": "1boy", "prompt_prefix": "a"}), "a, 1boy")
        self.assertEqual(ss.assembled_prompt({"prompt": "1boy", "prompt_suffix": "z"}), "1boy, z")
        self.assertEqual(ss.assembled_prompt({"prompt": "", "prompt_prefix": "a", "prompt_suffix": "z"}), "a, z")
        self.assertEqual(ss.assembled_prompt({"prompt": "", "prompt_prefix": " , ", "prompt_suffix": "\n"}), "")

    def test_joined_edges_lose_their_commas(self):
        state = {"prompt": "1boy,\n", "prompt_prefix": " masterpiece, best quality, \n", "prompt_suffix": ",highres,"}
        self.assertEqual(ss.assembled_prompt(state), "masterpiece, best quality, 1boy, highres")

    def test_without_the_boxes_the_prompt_stays_as_it_is(self):
        self.assertEqual(ss.assembled_prompt({"prompt": "1boy, \n"}), "1boy, \n")
        self.assertEqual(ss.assembled_prompt({"prompt": "1boy, \n", "prompt_prefix": "", "prompt_suffix": " "}), "1boy, \n")

    def test_a_fixed_box_switched_off_is_left_out(self):
        state = {"prompt": "1boy", "prompt_prefix": "best", "prompt_suffix": "highres"}
        self.assertEqual(ss.assembled_prompt({**state, "prompt_prefix_on": False}), "1boy, highres")
        self.assertEqual(ss.assembled_prompt({**state, "prompt_suffix_on": False}), "best, 1boy")
        self.assertEqual(ss.assembled_prompt({**state, "prompt_prefix_on": True, "prompt_suffix_on": True}), "best, 1boy, highres")

    def test_with_both_fixed_boxes_off_the_prompt_is_as_without_them(self):
        off = {"prompt_prefix": "best", "prompt_suffix": "highres", "prompt_prefix_on": False, "prompt_suffix_on": False}
        self.assertEqual(ss.assembled_prompt({**off, "prompt": "1boy, \n"}), "1boy, \n")  # byte for byte, as with empty boxes
        self.assertEqual(ss.assembled_prompt({**off, "prompt": "1boy,", "prompt_artist": "@a"}), "@a, 1boy")
        self.assertEqual(ss.assembled_prompt({**off, "prompt": ""}), "")

    def test_a_switched_off_box_keeps_its_text_in_the_state(self):
        state = ss.normalize_state({"prompt": "1boy", "prompt_prefix": "best", "prompt_prefix_on": False})
        self.assertEqual((state["prompt_prefix"], state["prompt_prefix_on"]), ("best", False))
        self.assertEqual(ss.effective_prompt(state), "1boy")

    def test_a_tag_in_a_switched_off_box_is_not_in_the_run(self):
        state = {"prompt": "1boy", "prompt_suffix": "<lora:l:0.5>", "prompt_suffix_on": False,
                 "loras": [{"on": True, "name": "l", "strength": 1}]}
        self.assertEqual(ss.effective_prompt(state), "1boy <lora:l:1>")

    def test_the_fixed_boxes_keep_their_1_20_0_switch_names(self):  # the rest: tests/test_studio_prompt_switches.py
        self.assertEqual((ss.PROMPT_SWITCHES["prompt_prefix"], ss.PROMPT_SWITCHES["prompt_suffix"]),
                         ("prompt_prefix_on", "prompt_suffix_on"))

    def test_a_box_keeps_its_lines(self):
        self.assertEqual(ss.assembled_prompt({"prompt": "c", "prompt_prefix": "a,\nb"}), "a,\nb, c")

    def test_effective_prompt_puts_list_loras_after_the_suffix(self):
        state = {"prompt": "1boy", "prompt_prefix": "a", "prompt_suffix": "z", "loras": [{"on": True, "name": "l", "strength": 0.7}]}
        self.assertEqual(ss.effective_prompt(state), "a, 1boy, z <lora:l:0.7>")

    def test_a_tag_in_a_box_counts_as_tagged(self):
        state = {"prompt": "1boy", "prompt_suffix": "<lora:l:0.5>", "loras": [{"on": True, "name": "l", "strength": 1}]}
        self.assertEqual(ss.effective_prompt(state), "1boy, <lora:l:0.5>")

    def test_effective_prompt_appends_enabled_loras(self):
        st = {"prompt": "1boy", "loras": [{"on": True, "name": "a", "strength": 0.9},
                                          {"on": False, "name": "b", "strength": 1}]}
        self.assertEqual(ss.effective_prompt(st), "1boy <lora:a:0.9>")

    def test_effective_prompt_formats_and_empty_cases(self):
        st = {"prompt": "", "loras": [{"on": True, "name": "a", "strength": 1.0},
                                      {"on": True, "name": "c", "strength": -0.5},
                                      {"on": True, "name": "", "strength": 1}]}
        self.assertEqual(ss.effective_prompt(st), "<lora:a:1> <lora:c:-0.5>")
        self.assertEqual(ss.effective_prompt({"prompt": "x", "loras": []}), "x")

    def test_effective_prompt_skips_lora_already_tagged(self):
        st = {"prompt": "x <lora:a:0.5>", "loras": [{"on": True, "name": "a", "strength": 1},
                                                    {"on": True, "name": "b", "strength": 1}]}
        self.assertEqual(ss.effective_prompt(st), "x <lora:a:0.5> <lora:b:1>")
        st2 = {"prompt": "x <lora:a>", "loras": [{"on": True, "name": "a", "strength": 1}]}
        self.assertEqual(ss.effective_prompt(st2), "x <lora:a>")
        st3 = {"prompt": "x <lora:ab:1>", "loras": [{"on": True, "name": "a", "strength": 1}]}
        self.assertEqual(ss.effective_prompt(st3), "x <lora:ab:1> <lora:a:1>")

    def test_ext_defaults_come_from_the_table(self):
        schema = ss.EXT_SCHEMA["extensions"]
        self.assertEqual(sorted(ss.DEFAULT_STATE["ext"]), sorted(item["key"] for item in schema))
        for item in schema:
            with self.subTest(key=item["key"]):
                self.assertEqual(ss.DEFAULT_STATE["ext"][item["key"]],
                                 {"on": False, **{field["key"]: field["default"] for field in item["fields"]}})

    def test_ext_missing_or_junk_gives_defaults(self):
        for raw in ({}, {"ext": None}, {"ext": "junk"}, {"ext": []}, {"ext": {"skim": 5, "speed": []}}):
            with self.subTest(raw=raw):
                self.assertEqual(ss.normalize_state(raw)["ext"], ss.DEFAULT_STATE["ext"])

    def test_ext_normalize_is_idempotent_and_independent(self):
        out = ss.normalize_state({"ext": {"skim": {"on": True, "skim_skimming_cfg": 3}}})
        self.assertEqual(ss.normalize_state(out), out)
        out = ss.normalize_state({})
        out["ext"]["speed"]["on"] = True
        self.assertFalse(ss.DEFAULT_STATE["ext"]["speed"]["on"])

    def test_ext_values_coerced_clamped_and_unknown_dropped(self):
        out = ss.normalize_state({"ext": {
            "nope": {"on": True},
            "skim": {"on": "yes", "skim_skimming_cfg": "2.5", "skim_flip_at": 9, "skim_full_skim_negative": 1, "zzz": 1},
            "guidance": {"on": True, "guid_attn_method": "SEG", "guid_scale": float("nan"), "guid_adg_interval": 99.7,
                         "guid_rdc_tau": 10 ** 400, "guid_block_indices": 18, "guid_mod_start_layer": True},
            "speed": {"mode": "nope", "preset": "flux", "seed": "-5", "scales": "1/2,1"},
            "degrid": {"model": "my.safetensors", "mode": "Full (전체)"},
        }})["ext"]
        self.assertNotIn("nope", out)
        self.assertIs(out["skim"]["on"], False)
        self.assertEqual(out["skim"]["skim_skimming_cfg"], 2.5)
        self.assertEqual(out["skim"]["skim_flip_at"], 1.0)
        self.assertIs(out["skim"]["skim_full_skim_negative"], False)
        self.assertNotIn("zzz", out["skim"])
        guidance = out["guidance"]
        self.assertIs(guidance["on"], True)
        self.assertEqual(guidance["guid_attn_method"], "SEG")
        self.assertEqual(guidance["guid_scale"], 4.0)
        self.assertEqual(guidance["guid_adg_interval"], 10)
        self.assertEqual(guidance["guid_rdc_tau"], 0.0)
        self.assertEqual(guidance["guid_block_indices"], "18")
        self.assertEqual(guidance["guid_mod_start_layer"], 0)
        self.assertEqual(out["speed"]["mode"], "transition")
        self.assertEqual(out["speed"]["preset"], "flux")
        self.assertEqual(out["speed"]["seed"], -1)
        self.assertEqual(out["speed"]["scales"], "1/2,1")
        self.assertEqual(out["degrid"]["model"], "my.safetensors")  # a file list has no fixed choices
        self.assertEqual(out["degrid"]["mode"], "Full")

    def test_huge_integer_is_not_a_crash(self):
        self.assertEqual(ss.normalize_state({"cfg": 10 ** 400})["cfg"], 3.0)

    def test_lora_mix_defaults_clamps_and_effective_prompt(self):
        self.assertEqual(ss.normalize_state({})["lora_mix"], ss.DEFAULT_STATE["lora_mix"])
        mix = ss.normalize_state({
            "lora_mix": {
                "on": True,
                "norm": "L1",
                "limit": 9.0,
                "equalize": True,
                "emphasis": "yes",
                "fit": True,
                "order_free_dora": False,
                "apply_all": False,
                "groups": {" a ": "Style!!", "b": "off", "bad": "!!!"},
                "blocks": {" a ": "FACE", "b": "surface", "c": "all", "bad": "bogus"},
                "extra": 1,
            }
        })["lora_mix"]
        self.assertEqual(mix, {
            "on": True,
            "norm": "l1",
            "limit": 4.0,
            "equalize": True,
            "emphasis": False,
            "fit": True,
            "order_free_dora": False,
            "apply_all": False,
            "groups": {"a": "style", "b": "off"},
            "shares": {},
            "blocks": {"a": "face", "b": "surface"},
            "steps_on": False,  # pack 1.30.0: LoRA step ranges, off by default
            "steps": {},
        })
        state = ss.normalize_state({
            "prompt": "1girl",
            "loras": [
                {"on": True, "name": "a", "strength": 1.0},
                {"on": True, "name": "b", "strength": 0.8},
                {"on": True, "name": "c", "strength": 0.7},
            ],
            "lora_mix": {
                "on": True,
                "apply_all": True,
                "groups": {"b": "char", "c": "off"},
                "shares": {"a": 1.5, "b": 0.5, "c": 2.0},
                "blocks": {"a": "surface", "b": "face", "c": "micro"},
            },
        })
        self.assertEqual(
            ss.effective_prompt(state),
            "1girl <lora:a:1.5:mix=style:blk=surface> <lora:b:0.4:mix=char:blk=face> <lora:c:0.7>",
        )


if __name__ == "__main__":
    unittest.main()
