"""Pack 1.30.0 X/Y/Z "[LoRA Mix] 스텝 구간" axis: per-LoRA step ranges per column
(comfy_custom_nodes/ai_studio_forge_parity/xyz_lora_mix.py, wired in xyz_plan), and the other LoRA Mix axes on a
state whose LoRAs already carry ranges."""
import random
import unittest

from comfy_custom_nodes.ai_studio_forge_parity import xyz_lora_mix as xm
from comfy_custom_nodes.ai_studio_forge_parity import xyz_plan as xp
from comfy_custom_nodes.ai_studio_forge_parity.xyz_axes import AXES

ANIMA = "anima-2.9b.safetensors"
LORAS = [
    {"on": True, "name": "ena", "strength": 0.65},
    {"on": True, "name": "wil", "strength": 0.35},
    {"on": True, "name": "muk", "strength": 0.25},
    {"on": False, "name": "unused", "strength": 1.0},
]


ENA_RUN = "@enaa97_2.9b_lokr"
ENA_FILES = [*(f"LoKr/{ENA_RUN}-{epoch:06d}.safetensors" for epoch in range(1, 20)), "LoKr/other.safetensors",
             "LoRA/wil.safetensors", "LoRA/muk.safetensors"]


def _state(mix=None, prompt="1girl", loras=LORAS):
    return {"prompt": prompt, "unet": ANIMA, "seed": 5, "loras": [dict(item) for item in loras],
            "lora_mix": {"on": True, **(mix or {})}}


def _plan(state, x, y=("nothing", "")):
    axes = [{"axis": x[0], "text": x[1]}, {"axis": y[0], "text": y[1]}]
    return xp.plan_xyz(state, axes, {}, rng=random.Random(0), families={ANIMA: "2.9b"})


def _prompts(plan):
    return [cell.state["prompt"] for cell in plan.cells]


def _members(state):
    return xm.step_members(state)


class ParseTests(unittest.TestCase):
    def test_members_are_the_enabled_list_loras_with_their_card_range(self):
        members = _members(_state({"steps_on": True, "steps": {"muk": [0, 40]}, "groups": {"wil": "off"}}))
        self.assertEqual([(m["name"], m["default_steps"]) for m in members],
                         [("ena", (0, 100)), ("wil", (0, 100)), ("muk", (0, 40))])
        # the option off: the card's stored ranges are not in use, a column starts from the whole run
        off = _members(_state({"steps_on": False, "steps": {"muk": [0, 40]}}))
        self.assertEqual([m["default_steps"] for m in off], [(0, 100)] * 3)

    def test_columns(self):
        members = _members(_state({"steps_on": True, "steps": {"muk": [0, 40]}}))
        whole = {"ena": (0, 100), "wil": (0, 100), "muk": (0, 100)}
        for text in ("all", "전체", "없음", "none", "0-100"):
            with self.subTest(text=text):
                self.assertEqual(xm.parse_steps_column(text, members), whole)
        self.assertEqual(xm.parse_steps_column("0-40", members), {name: (0, 40) for name in whole})
        self.assertEqual(xm.parse_steps_column("0-100:20-80:60~100", members),
                         {"ena": (0, 100), "wil": (20, 80), "muk": (60, 100)})
        # named: the others keep the card's range
        self.assertEqual(xm.parse_steps_column("wil=30-70", members), {"ena": (0, 100), "wil": (30, 70), "muk": (0, 40)})
        self.assertEqual(xm.parse_steps_column("#3=0-60 + ENA:50-100", members),
                         {"ena": (50, 100), "wil": (0, 100), "muk": (0, 60)})
        self.assertEqual(xm.parse_steps_column("muk=all", members), whole)

    def test_bad_columns(self):
        members = _members(_state())
        for text in ("", "muk", "muk=", "muk=40", "muk=40-40", "muk=60-40", "muk=0-140", "muk=a-b", "0-40:0-40",
                     "nobody=0-40", "muk=0-40+", "muk=12.5-40"):
            with self.subTest(text=text), self.assertRaises(xm.LoraMixAxisError) as caught:
                xm.parse_steps_column(text, members)
            self.assertIn("[LoRA Mix] 스텝 구간", str(caught.exception))
        with self.assertRaises(xm.LoraMixAxisError):
            xm.parse_steps_column("all", [])


class PlanTests(unittest.TestCase):
    def test_the_axis_is_listed_and_switches_the_card_and_the_option_on(self):
        spec = next(axis for axis in AXES if axis.id == "lora_mix_steps")
        self.assertEqual((spec.label, spec.kind), ("[LoRA Mix] 스텝 구간", "str"))
        self.assertEqual(dict(spec.switches), {"lora_mix.on": True, "lora_mix.steps_on": True})

    def test_columns_write_the_ranges_into_each_cell_prompt(self):
        plan = _plan(_state({"on": False}), ("lora_mix_steps", "all, muk=0-40, wil=0-60+muk=40-100, 0-100:0-100:60-100"))
        self.assertEqual(plan.errors, [], plan.errors)
        head = "1girl <lora:ena:0.65:mix=style>"
        self.assertEqual(_prompts(plan), [
            f"{head} <lora:wil:0.35:mix=style> <lora:muk:0.25:mix=style>",
            f"{head} <lora:wil:0.35:mix=style> <lora:muk:0.25:mix=style:st=0-40>",
            f"{head} <lora:wil:0.35:mix=style:st=0-60> <lora:muk:0.25:mix=style:st=40-100>",
            f"{head} <lora:wil:0.35:mix=style> <lora:muk:0.25:mix=style:st=60-100>",
        ])
        for cell in plan.cells:
            self.assertTrue(cell.state["lora_mix"]["on"] and cell.state["lora_mix"]["steps_on"])
            self.assertEqual(cell.state["loras"], [])  # baked: the cell's own card adds no second tag
        self.assertEqual(plan.cells[2].state["lora_mix"]["steps"], {"wil": [0, 60], "muk": [40, 100]})
        self.assertEqual(plan.labels["x"], ["all", "muk=0-40", "wil=0-60+muk=40-100", "0-100:0-100:60-100"])

    def test_a_column_starts_from_the_card_ranges_and_can_revive_an_empty_one(self):
        state = _state({"steps_on": True, "steps": {"wil": [0, 50], "muk": [70, 30]}, "blocks": {"muk": "face"}})
        plan = _plan(state, ("lora_mix_steps", "ena=20-100, muk=0-30, all"))
        self.assertEqual(plan.errors, [], plan.errors)
        self.assertEqual(_prompts(plan), [
            "1girl <lora:ena:0.65:mix=style:st=20-100> <lora:wil:0.35:mix=style:st=0-50>",  # muk: still empty
            "1girl <lora:ena:0.65:mix=style> <lora:wil:0.35:mix=style:st=0-50> <lora:muk:0.25:mix=style:blk=face:st=0-30>",
            "1girl <lora:ena:0.65:mix=style> <lora:wil:0.35:mix=style> <lora:muk:0.25:mix=style:blk=face>",
        ])

    def test_a_lora_outside_the_cap_and_a_typed_tag(self):
        state = _state({"groups": {"wil": "off"}}, prompt="1girl <lora:typed:0.5:st=10-90>")
        plan = _plan(state, ("lora_mix_steps", "wil=0-40, all"))
        self.assertEqual(plan.errors, [], plan.errors)
        self.assertEqual(_prompts(plan), [
            # (a typed tag joins the card's group like any other when a LoRA Mix axis runs; its own range stays)
            "1girl <lora:typed:0.5:mix=style:st=10-90> <lora:ena:0.65:mix=style> <lora:wil:0.35:st=0-40> <lora:muk:0.25:mix=style>",
            "1girl <lora:typed:0.5:mix=style:st=10-90> <lora:ena:0.65:mix=style> <lora:wil:0.35> <lora:muk:0.25:mix=style>",
        ])

    def test_refusals(self):
        twice = _plan(_state(), ("lora_mix_steps", "all"), ("lora_mix_steps", "muk=0-40"))
        self.assertTrue(any("한 축에만" in err for err in twice.errors), twice.errors)
        bad = _plan(_state(), ("lora_mix_steps", "all, muk=60-40"))
        self.assertTrue(any("[LoRA Mix] 스텝 구간" in err and "muk=60-40" in err for err in bad.errors), bad.errors)
        none = _plan(_state(loras=[]), ("lora_mix_steps", "all"))
        self.assertTrue(any("[LoRA Mix] 스텝 구간" in err for err in none.errors), none.errors)

    def test_with_the_shares_axis_a_ranged_lora_follows_both(self):
        plan = _plan(_state(), ("lora_mix_steps", "all, muk=0-40"), ("lora_mix_shares", "1:1:1, 1:1:2, 1:1:0"))
        self.assertEqual(plan.errors, [], plan.errors)
        self.assertEqual([prompt.split("<lora:wil:0.35:mix=style>")[1].strip() for prompt in _prompts(plan)], [
            "<lora:muk:0.25:mix=style>", "<lora:muk:0.25:mix=style:st=0-40>",
            "<lora:muk:0.5:mix=style>", "<lora:muk:0.5:mix=style:st=0-40>",
            "", "",
        ])


class OtherMixAxesTests(unittest.TestCase):
    """The card already has ranges; another LoRA Mix axis rewrites the baked tags."""

    RANGED = {"steps_on": True, "steps": {"muk": [0, 40]}}

    def test_a_shares_axis_moves_a_ranged_lora_and_keeps_its_range(self):
        plan = _plan(_state(self.RANGED), ("lora_mix_shares", "1:1:1, 1:1:2, 1:1:0"))
        self.assertEqual(plan.errors, [], plan.errors)
        head = "1girl <lora:ena:0.65:mix=style> <lora:wil:0.35:mix=style>"
        self.assertEqual(_prompts(plan), [
            f"{head} <lora:muk:0.25:mix=style:st=0-40>", f"{head} <lora:muk:0.5:mix=style:st=0-40>", head])

    def test_the_card_off_in_a_cell_drops_the_ranges_with_the_groups(self):
        plan = _plan(_state(self.RANGED), ("lora_mix_on", "True, False"))
        self.assertEqual(plan.errors, [], plan.errors)
        self.assertEqual(_prompts(plan), [
            "1girl <lora:ena:0.65:mix=style> <lora:wil:0.35:mix=style> <lora:muk:0.25:mix=style:st=0-40>",
            "1girl <lora:ena:0.65> <lora:wil:0.35> <lora:muk:0.25>",
        ])

    def test_a_typed_range_stays_whatever_the_card_does(self):
        state = _state(self.RANGED, prompt="1girl <lora:typed:0.5:mix=style:st=10-90>")
        plan = _plan(state, ("lora_mix_on", "True, False"), ("lora_mix_limit", "1.0, 1.5"))
        self.assertEqual(plan.errors, [], plan.errors)
        for prompt, on in zip(_prompts(plan), (True, False, True, False)):
            self.assertIn("<lora:typed:0.5:mix=style:st=10-90>" if on else "<lora:typed:0.5:st=10-90>", prompt)

    def test_without_a_mix_axis_the_baked_ranges_are_left_alone(self):
        plan = _plan(_state(self.RANGED), ("steps", "20, 30"))
        self.assertEqual(plan.errors, [], plan.errors)
        self.assertEqual(set(_prompts(plan)),
                         {"1girl <lora:ena:0.65:mix=style> <lora:wil:0.35:mix=style> <lora:muk:0.25:mix=style:st=0-40>"})


class ReviewTests(unittest.TestCase):
    """What the final review found: the LoRA axis renames a list LoRA's tag, the 켜기 axis, a card that is off."""

    ENA = ENA_RUN
    FILES = ENA_FILES

    def _epochs(self, mix, other, lora=None):
        loras = [{"on": True, "name": f"{self.ENA}-000014", "strength": 0.65}, *LORAS[1:3]]
        lora = lora or {"find": "", "after": False, "rows": [
            {"lora": f"{self.ENA}-000014", "strength": None, "trigger": "", "epoch_mode": "direct", "epoch": 16}]}
        axes = [{"axis": "lora", "text": "", "lora": lora}, {"axis": other[0], "text": other[1]}]
        plan = xp.plan_xyz(_state(mix, loras=loras), axes, {}, rng=random.Random(0), families={ANIMA: "2.9b"},
                           loras=self.FILES)
        self.assertEqual(plan.errors, [], plan.errors)
        return [[prompt.split(" ")[1] for prompt in _prompts(plan)[row:row + 3]] for row in (0, 3)]

    def test_a_column_range_follows_the_lora_axis_to_another_epoch(self):
        whole, ranged = self._epochs({}, ("lora_mix_steps", "all, #1=0-40"))
        self.assertEqual(whole, [f"<lora:{self.ENA}-0000{epoch}:0.65:mix=style>" for epoch in (14, 15, 16)])
        self.assertEqual(ranged, [f"<lora:{self.ENA}-0000{epoch}:0.65:mix=style:st=0-40>" for epoch in (14, 15, 16)])

    def test_the_card_off_drops_the_card_range_on_every_epoch(self):
        card = {"steps_on": True, "steps": {f"{self.ENA}-000014": [0, 40]}}
        on, off = self._epochs(card, ("lora_mix_on", "True, False"))
        self.assertEqual(on, [f"<lora:{self.ENA}-0000{epoch}:0.65:mix=style:st=0-40>" for epoch in (14, 15, 16)])
        self.assertEqual(off, [f"<lora:{self.ENA}-0000{epoch}:0.65>" for epoch in (14, 15, 16)])

    def test_a_lora_axis_column_with_its_own_strength_keeps_it(self):
        lora = {"find": "", "after": False, "rows": [
            {"lora": f"{self.ENA}-000014", "strength": None, "trigger": "", "epoch_mode": "off", "epoch": None},
            {"lora": "other", "strength": 0.5, "trigger": "", "epoch_mode": "off", "epoch": None},
            {"lora": f"{self.ENA}-000012", "strength": 0.9, "trigger": "", "epoch_mode": "off", "epoch": None}]}
        whole, ranged = self._epochs({"shares": {f"{self.ENA}-000014": 2.0}}, ("lora_mix_steps", "all, #1=0-40"), lora)
        self.assertEqual(whole, [f"<lora:{self.ENA}-000014:1.3:mix=style>", "<lora:other:1:mix=style>",
                                 f"<lora:{self.ENA}-000012:1.8:mix=style>"])
        self.assertEqual(ranged, [tag[:-1] + ":st=0-40>" for tag in whole])

    def test_the_card_off_column_brings_back_a_lora_whose_range_was_empty(self):
        plan = _plan(_state({"steps_on": True, "steps": {"muk": [50, 50]}}), ("lora_mix_on", "True, False"))
        self.assertEqual(plan.errors, [], plan.errors)
        self.assertEqual(_prompts(plan), [
            "1girl <lora:ena:0.65:mix=style> <lora:wil:0.35:mix=style>",
            "1girl <lora:ena:0.65> <lora:wil:0.35> <lora:muk:0.25>",
        ])

    def test_the_axis_turns_the_card_on_with_its_stored_ranges(self):
        state = _state({"on": False, "steps_on": True, "steps": {"muk": [0, 40]}})
        self.assertEqual([m["default_steps"] for m in _members(state)], [(0, 100), (0, 100), (0, 40)])
        plan = _plan(state, ("lora_mix_steps", "ena=20-100"))
        self.assertEqual(_prompts(plan), [
            "1girl <lora:ena:0.65:mix=style:st=20-100> <lora:wil:0.35:mix=style> <lora:muk:0.25:mix=style:st=0-40>"])

    def test_a_late_block_role_is_refused_with_the_ranges_before_any_cell_runs(self):
        late = _plan(_state({"blocks": {"muk": "hatch_late"}}), ("lora_mix_steps", "all, ena=0-40"))
        self.assertEqual(late.cells, [])
        self.assertEqual(len(late.errors), 1, late.errors)
        self.assertRegex(late.errors[0], r"스텝 구간.*hatch_late.*<lora:muk>.*hatch_attn.*47-100")
        fixed = _plan(_state({"blocks": {"muk": "hatch_attn"}}), ("lora_mix_steps", "all, muk=47-100"))
        self.assertEqual(fixed.errors, [], fixed.errors)
        self.assertIn("<lora:muk:0.25:mix=style:blk=hatch_attn:st=47-100>", _prompts(fixed)[1])
        # a LoRA at strength 0 loads nothing: on neither side, as in the stack
        # (typed tags, under an axis that leaves them as written)
        quiet = _plan(_state({}, prompt="1girl <lora:x:0:blk=hatch_late> <lora:y:0.5:st=0-40>"), ("cfg", "3, 4"))
        self.assertEqual(quiet.errors, [], quiet.errors)
        typed = _plan(_state({}, prompt="1girl <lora:x:0.5:blk=hatch_late> <lora:y:0.5:st=0-40>"), ("cfg", "3, 4"))
        self.assertRegex(typed.errors[0], r"hatch_late.*\(2칸\).*<lora:x>")
        # the last tag of a name counts, as in the stack
        twice = _plan(_state({}, prompt="1girl <lora:x:0.5:blk=hatch_late> <lora:x:0.5> <lora:y:0.5:st=0-40>"), ("cfg", "3, 4"))
        self.assertEqual(twice.errors, [], twice.errors)
        # the late role alone (no range in any cell) is fine
        alone = _plan(_state({"blocks": {"muk": "hatch_late"}}), ("lora_mix_on", "True, False"))
        self.assertEqual(alone.errors, [], alone.errors)

    def test_the_late_role_check_reads_the_prompt_a_cell_really_gets(self):
        lines = {"early": [["<lora:y:0.5:st=0-40>"]]}

        def plan(state):
            return xp.plan_xyz(state, [{"axis": "cfg", "text": "3, 4"}], {}, rng=random.Random(0),
                               families={ANIMA: "2.9b"}, wildcards=lambda name: lines.get(name, []))

        brought = plan(_state({"blocks": {"muk": "hatch_late"}}, prompt="1girl, __early__"))
        self.assertRegex(" ".join(brought.errors), r"hatch_late.*\(2칸\).*<lora:muk>")
        either = plan(_state({}, prompt="1girl {<lora:x:0.5:blk=hatch_late>|<lora:y:0.5:st=0-40>}"))
        self.assertEqual(either.errors, [], either.errors)

    def test_the_on_axis_wins_whichever_letter_it_is(self):
        off = "1girl <lora:ena:0.65> <lora:wil:0.35> <lora:muk:0.25>"
        first = _plan(_state(), ("lora_mix_on", "True, False"), ("lora_mix_steps", "muk=0-40"))
        second = _plan(_state(), ("lora_mix_steps", "muk=0-40"), ("lora_mix_on", "True, False"))
        for plan in (first, second):
            self.assertEqual(plan.errors, [], plan.errors)
            self.assertEqual([cell.state["lora_mix"]["on"] for cell in plan.cells], [True, False])
            self.assertEqual(_prompts(plan)[1], off)
            self.assertIn("<lora:muk:0.25:mix=style:st=0-40>", _prompts(plan)[0])


if __name__ == "__main__":
    unittest.main()
