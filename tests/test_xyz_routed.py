"""Pack 1.28.0 X/Y/Z "[Routed] 작가" axis: the Routed LoRA card's artists per column
(comfy_custom_nodes/ai_studio_forge_parity/xyz_routed.py, wired in xyz_plan)."""
import random
import unittest

from comfy_custom_nodes.ai_studio_forge_parity import xyz_plan as xp
from comfy_custom_nodes.ai_studio_forge_parity import xyz_routed as xr
from comfy_custom_nodes.ai_studio_forge_parity.studio_state import effective_prompt

ANIMA = "anima-2.9b.safetensors"
TRIGGERS = ["@enaa97", "@taesol9743", "@oro9"]
LABELS = ["ena", "taesol", "oro9"]


def _file(name="multi7-000015", artists=None, triggers=TRIGGERS, labels=LABELS, on=True, parents=()):
    return {"on": on, "name": name, "strength": 1.0, "shared": "auto", "artists": dict(artists or {}),
            "meta": {"triggers": list(triggers), "labels": list(labels), "strip_trigger": True,
                     "run": name.rsplit("-", 1)[0], "parents": list(parents)}}


def _bj(name="bj-000010", artists=None):
    return _file(name=name, artists=artists, triggers=["@bjunbae"], labels=["bj"])


def _child(name="multi7_bj-000005", artists=None):
    return _file(name=name, artists=artists, triggers=TRIGGERS + ["@bjunbae"], labels=LABELS + ["bj"], parents=("multi7",))


def _files(cell):
    return [(f["on"], f["artists"]) for f in cell.state["routed"]["files"]]


def _state(files=None, on=True, prompt="1girl", **extra):
    return {"prompt": prompt, "unet": ANIMA, "seed": 5,
            "routed": {"on": on, "cap": "auto", "files": [_file()] if files is None else files}, **extra}


def _plan(state, x, y=("nothing", "")):
    axes = [{"axis": x[0], "text": x[1]}, {"axis": y[0], "text": y[1]}]
    return xp.plan_xyz(state, axes, {}, rng=random.Random(0), families={ANIMA: "2.9b"})


class ParseTests(unittest.TestCase):
    def test_columns(self):
        self.assertEqual(xr.parse_column("ena"), (("ena", None),))
        self.assertEqual(xr.parse_column(" ena:0.5 + oro9 "), (("ena", 0.5), ("oro9", None)))
        self.assertEqual(xr.parse_column("없음"), ())
        self.assertEqual(xr.parse_column("None"), ())

    def test_bad_columns(self):
        for text in ("", "ena:", "ena:x", "ena:-1", "ena+", ":0.5", "ena:nan"):
            with self.subTest(text=text), self.assertRaises(xr.RoutedAxisError):
                xr.parse_column(text)


class PlanTests(unittest.TestCase):
    def test_on_off_columns_set_the_card_artists(self):
        plan = _plan(_state(files=[_file(artists={"@enaa97": 0.7})]), ("routed_artist", "ena, oro9, ena+oro9, 없음"))
        self.assertEqual(plan.errors, [])
        artists = [cell.state["routed"]["files"][0]["artists"] for cell in plan.cells]
        # the card's own weight for ena (0.7), 1 for an artist the card had off
        self.assertEqual(artists, [{"@enaa97": 0.7}, {"@oro9": 1.0}, {"@enaa97": 0.7, "@oro9": 1.0}, {}])
        self.assertEqual(plan.labels["x"], ["ena", "oro9", "ena+oro9", "없음"])
        self.assertEqual(plan.infotext_extra["X Type"], "[Routed] 작가")

    def test_strength_columns_and_zero_is_off(self):
        plan = _plan(_state(), ("routed_artist", "ena:0, ena:0.3, ENA:1.5, @oro9:0.4"))
        artists = [cell.state["routed"]["files"][0]["artists"] for cell in plan.cells]
        self.assertEqual(artists, [{}, {"@enaa97": 0.3}, {"@enaa97": 1.5}, {"@oro9": 0.4}])

    def test_cells_keep_the_card_on_and_their_prompt_gets_the_cell_tag(self):
        state = _state(loras=[{"on": True, "name": "multi7-000010", "strength": 1.0}],
                       prompt="1girl, <lora:multi7-000012:1>")
        plan = _plan(state, ("routed_artist", "ena, oro9:0.5"))
        first, second = (cell.state for cell in plan.cells)
        self.assertTrue(first["routed"]["on"])
        self.assertNotIn("<lora:", first["prompt"])  # the card's rows and typed tags left, no card tag baked in
        # a cell runs what the panel runs with that column's artists set on the card
        for cell, artists in ((first, {"@enaa97": 1.0}), (second, {"@oro9": 0.5})):
            panel = _state(files=[_file(artists=artists)], loras=state["loras"], prompt=state["prompt"])
            self.assertEqual(effective_prompt(cell), effective_prompt(panel))
        self.assertTrue(effective_prompt(second).endswith("<lora:multi7-000015:1:rc=1:sh=0.5:mf=1:e2=0.5>"))

    def test_with_another_axis(self):
        plan = _plan(_state(), ("routed_artist", "ena, oro9"), ("cfg", "3, 4"))
        self.assertEqual(len(plan.cells), 4)
        self.assertEqual([(c.state["cfg"], tuple(c.state["routed"]["files"][0]["artists"])) for c in plan.cells],
                         [(3.0, ("@enaa97",)), (3.0, ("@oro9",)), (4.0, ("@enaa97",)), (4.0, ("@oro9",))])

    def test_without_the_axis_the_card_is_baked_as_before(self):
        cell = _plan(_state(files=[_file(artists={"@enaa97": 1.0})]), ("cfg", "3")).cells[0].state
        self.assertFalse(cell["routed"]["on"])
        self.assertIn("<lora:multi7-000015:1:rc=1:sh=1:mf=1:e0=1>", cell["prompt"])

    def test_refusals(self):
        cases = {
            "card off": (_state(on=False), "ena"),
            "no file": (_state(files=[]), "ena"),
            "unknown artist": (_state(), "ena, nobody"),
            "bad strength": (_state(), "ena:x"),
            "in two files": (_state(files=[_file(), _file(name="other-000001")]), "ena"),
        }
        for name, (state, text) in cases.items():
            with self.subTest(name):
                plan = _plan(state, ("routed_artist", text))
                self.assertEqual(plan.cells, [])
                self.assertTrue(any("[Routed] 작가" in error for error in plan.errors), plan.errors)
        two = _plan(_state(), ("routed_artist", "ena"), ("routed_artist", "oro9"))
        self.assertTrue(any("한 축에만" in error for error in two.errors))

    def test_a_file_without_the_column_artists_does_not_run_in_it(self):
        plan = _plan(_state(files=[_file(), _bj()]), ("routed_artist", "ena, bj, ena+bj, 없음"))
        self.assertEqual([_files(c) for c in plan.cells], [
            [(True, {"@enaa97": 1.0}), (False, {})],
            [(False, {}), (True, {"@bjunbae": 1.0})],
            [(True, {"@enaa97": 1.0}), (True, {"@bjunbae": 1.0})],
            [(True, {}), (True, {})],  # 없음: every file, shared only
        ])
        ena = effective_prompt(plan.cells[0].state)
        self.assertIn("<lora:multi7-000015:1:rc=1:sh=1:mf=1:e0=1>", ena)  # alone: no cross-file cap, no bj shared
        self.assertNotIn("bj-000010", ena)

    def test_parent_and_append_child_the_child_has_the_parent_artists(self):
        plan = _plan(_state(files=[_file(), _child()]), ("routed_artist", "ena, bj, 없음"))
        self.assertEqual(plan.errors, [])
        self.assertEqual([_files(c) for c in plan.cells], [
            [(False, {}), (True, {"@enaa97": 1.0})],
            [(False, {}), (True, {"@bjunbae": 1.0})],
            [(True, {}), (True, {})],
        ])
        self.assertIn("<lora:multi7_bj-000005:1:rc=1:sh=1:mf=1:e0=1>", effective_prompt(plan.cells[0].state))

    def test_sibling_append_files_the_first_has_the_parent_artists(self):
        second = _file(name="multi7_x-000003", triggers=TRIGGERS + ["@x"], labels=LABELS + ["x"], parents=("multi7",))
        plan = _plan(_state(files=[_child(), second]), ("routed_artist", "ena, x"))
        self.assertEqual(plan.errors, [])
        self.assertEqual([_files(c) for c in plan.cells], [
            [(True, {"@enaa97": 1.0}), (False, {})],
            [(False, {}), (True, {"@x": 1.0})],
        ])

    def test_a_lora_axis_on_a_card_file_is_refused_with_the_reason(self):
        block = {"rows": [{"lora": "multi7-000015", "strength": 1}], "epoch_mode": "off"}
        plan = xp.plan_xyz(_state(), [{"axis": "routed_artist", "text": "ena"}, {"axis": "lora", "text": "", "lora": block}],
                           {}, rng=random.Random(0), families={ANIMA: "2.9b"}, loras=["multi7-000015.safetensors"])
        self.assertEqual(plan.cells, [])
        self.assertTrue(any("LoRA 축으로 카드의 파일" in error for error in plan.errors), plan.errors)

    def test_a_switched_off_file_is_not_searched(self):
        files = [_file(), _file(name="other-000001", on=False)]
        plan = _plan(_state(files=files), ("routed_artist", "ena"))
        self.assertEqual(plan.errors, [])
        self.assertEqual(plan.cells[0].state["routed"]["files"][1]["artists"], {})

    def test_routed_limit_axis_keeps_card_live_and_varies_cap_per_cell(self):
        state = _state(files=[_file(artists={"@enaa97": 1.0, "@oro9": 1.0})])
        plan = _plan(state, ("routed_limit", "1.0, 1.5"))
        self.assertEqual(plan.errors, [])
        self.assertEqual([c.state["routed"]["limit"] for c in plan.cells], [1.0, 1.5])
        first_prompt = effective_prompt(plan.cells[0].state)
        second_prompt = effective_prompt(plan.cells[1].state)
        self.assertNotEqual(first_prompt, second_prompt)
        self.assertIn("e0=1:e2=1", second_prompt)  # L2(1, 1) = 1.414 <= 1.5 -> uncapped

    def test_lora_mix_axes_auto_enable_and_sync_mix_tags_across_columns(self):
        base = {
            "prompt": "1girl",
            "unet": ANIMA,
            "seed": 5,
            "loras": [
                {"on": True, "name": "artist_a", "strength": 1.0},
                {"on": True, "name": "artist_b", "strength": 0.8},
            ],
            "lora_mix": {"on": False, "norm": "l2", "limit": 1.0, "groups": {}},
        }
        # 1) [LoRA Mix] 켜기: False vs True
        toggle_plan = _plan(base, ("lora_mix_on", "False, True"))
        self.assertEqual(toggle_plan.errors, [])
        self.assertFalse(toggle_plan.cells[0].state["lora_mix"]["on"])
        self.assertEqual(toggle_plan.cells[0].state["prompt"], "1girl <lora:artist_a:1> <lora:artist_b:0.8>")
        self.assertTrue(toggle_plan.cells[1].state["lora_mix"]["on"])
        self.assertEqual(
            toggle_plan.cells[1].state["prompt"],
            "1girl <lora:artist_a:1:mix=style> <lora:artist_b:0.8:mix=style>",
        )

        # 2) [LoRA Mix] 상한 + [LoRA Mix] ||ΔW|| 크기 맞춤 (starting from lora_mix.on=False!)
        grid = _plan(base, ("lora_mix_limit", "1.0, 1.5"), ("lora_mix_equalize", "False, True"))
        self.assertEqual(grid.errors, [])
        self.assertEqual(len(grid.cells), 4)
        for cell in grid.cells:
            self.assertTrue(cell.state["lora_mix"]["on"])
            self.assertIn("<lora:artist_a:1:mix=style>", cell.state["prompt"])
        self.assertEqual(
            [(c.state["lora_mix"]["limit"], c.state["lora_mix"]["equalize"]) for c in grid.cells],
            [(1.0, False), (1.5, False), (1.0, True), (1.5, True)],
        )

        # 3) [LoRA Mix] 정규화 방식 + [DoRA] 순서 무관 합산
        norm_dora = _plan(base, ("lora_mix_norm", "l2, l1, off"), ("lora_mix_dora", "True, False"))
        self.assertEqual(norm_dora.errors, [])
        self.assertEqual(
            [(c.state["lora_mix"]["norm"], c.state["lora_mix"]["order_free_dora"]) for c in norm_dora.cells],
            [("l2", True), ("l1", True), ("off", True), ("l2", False), ("l1", False), ("off", False)],
        )

        # 4) [LoRA Mix] 비중: positional ratios (1:0 -> 1:0.5 -> 1:1 -> 0:1) & named shares (artist_a:1.5+artist_b:0.5)
        ratio_plan = _plan(base, ("lora_mix_shares", "1:0, 1:0.5, 1:1, 0:1, artist_a:1.5+artist_b:0.5, 없음"))
        self.assertEqual(ratio_plan.errors, [], ratio_plan.errors)
        prompts = [c.state["prompt"] for c in ratio_plan.cells]
        self.assertEqual(prompts[0], "1girl <lora:artist_a:1:mix=style>")  # 1:0 drops 0-share artist_b cleanly!
        self.assertEqual(prompts[1], "1girl <lora:artist_a:1:mix=style> <lora:artist_b:0.4:mix=style>")  # 0.8 * 0.5 = 0.4
        self.assertEqual(prompts[2], "1girl <lora:artist_a:1:mix=style> <lora:artist_b:0.8:mix=style>")
        self.assertEqual(prompts[3], "1girl <lora:artist_b:0.8:mix=style>")  # 0:1 drops 0-share artist_a!
        self.assertEqual(prompts[4], "1girl <lora:artist_a:1.5:mix=style> <lora:artist_b:0.4:mix=style>")
        self.assertEqual(prompts[5], "1girl")  # 없음 drops all mixed LoRAs (base model comparison)

        # Wrong count or empty mixed LoRAs refused cleanly
        bad_count = _plan(base, ("lora_mix_shares", "1:0:1"))
        self.assertTrue(any("[LoRA Mix] 비중" in err for err in bad_count.errors), bad_count.errors)

        # 5) [LoRA Mix] 블록 역할·구간 탐색: 5-band discovery & named complementary roles
        block_plan = _plan(
            base,
            ("lora_mix_blocks", "all, b3, artist_a:surface+artist_b:face, #2:micro"),
        )
        self.assertEqual(block_plan.errors, [], block_plan.errors)
        b_prompts = [c.state["prompt"] for c in block_plan.cells]
        self.assertEqual(b_prompts[0], "1girl <lora:artist_a:1:mix=style> <lora:artist_b:0.8:mix=style>")
        self.assertEqual(b_prompts[1], "1girl <lora:artist_a:1:mix=style:blk=b3> <lora:artist_b:0.8:mix=style:blk=b3>")
        self.assertEqual(
            b_prompts[2],
            "1girl <lora:artist_a:1:mix=style:blk=surface> <lora:artist_b:0.8:mix=style:blk=face>",
        )
        self.assertEqual(b_prompts[3], "1girl <lora:artist_a:1:mix=style> <lora:artist_b:0.8:mix=style:blk=micro>")

    def test_lora_mix_shares_matches_partial_stem_folder_alias_and_index_leaving_unlisted_at_default(self):
        lora_files = [
            r"ANIMA\LoKr\ena (@enaa97)\@enaa97_f4_const_v1212-000018.safetensors",
            r"ANIMA\LoKr\illus (@uyouu19)\@uyouu19_f4_const_v1213.safetensors",
            r"ANIMA\LoKr\태솔 (@taesol9743)\@taesol9743_f4_const_v1214.safetensors",
        ]
        state3 = {
            "prompt": "1girl",
            "unet": ANIMA,
            "seed": 11,
            "loras": [
                {"on": True, "name": "@enaa97_f4_const_v1212-000018", "strength": 1.0},
                {"on": True, "name": "@uyouu19_f4_const_v1213", "strength": 1.0},
                {"on": True, "name": "@taesol9743_f4_const_v1214", "strength": 1.0},
            ],
            "lora_mix": {
                "on": True,
                "norm": "l2",
                "limit": 1.0,
                "groups": {},
                "shares": {"@uyouu19_f4_const_v1213": 0.8},
            },
        }
        plan = xp.plan_xyz(
            state3,
            [{"axis": "lora_mix_shares", "text": "taesol:0.5, 태솔:1.5, illus:0.25, #1:0+taesol:2.0"}],
            {},
            rng=random.Random(0),
            families={ANIMA: "2.9b"},
            loras=lora_files,
        )
        self.assertEqual(plan.errors, [], plan.errors)
        prompts = [c.state["prompt"] for c in plan.cells]
        # Col 0: taesol=0.5 (partial stem), ena keeps 1.0, illus keeps its default share 0.8
        self.assertEqual(
            prompts[0],
            "1girl <lora:@enaa97_f4_const_v1212-000018:1:mix=style> "
            "<lora:@uyouu19_f4_const_v1213:0.8:mix=style> "
            "<lora:@taesol9743_f4_const_v1214:0.5:mix=style>",
        )
        # Col 1: 태솔=1.5 (Korean folder group_label alias!)
        self.assertIn("<lora:@taesol9743_f4_const_v1214:1.5:mix=style>", prompts[1])
        self.assertIn("<lora:@uyouu19_f4_const_v1213:0.8:mix=style>", prompts[1])
        # Col 2: illus=0.25 (folder group_label alias even though file stem only has @uyouu19!)
        self.assertIn("<lora:@uyouu19_f4_const_v1213:0.25:mix=style>", prompts[2])
        self.assertIn("<lora:@taesol9743_f4_const_v1214:1:mix=style>", prompts[2])
        # Col 3: #1=0 (drops ena), illus keeps 0.8, taesol=2.0
        self.assertNotIn("@enaa97", prompts[3])
        self.assertIn("<lora:@uyouu19_f4_const_v1213:0.8:mix=style>", prompts[3])
        self.assertIn("<lora:@taesol9743_f4_const_v1214:2:mix=style>", prompts[3])


if __name__ == "__main__":
    unittest.main()
