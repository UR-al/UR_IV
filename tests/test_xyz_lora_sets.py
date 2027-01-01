"""The LoRA axis with epochs picked by number and settings compared beside them (pack 1.37.0): the columns, what a column does
to a cell's prompt, and the table its pictures are laid out in."""
import random
import unittest

from comfy_custom_nodes.ai_studio_forge_parity import xyz_lora as xl
from comfy_custom_nodes.ai_studio_forge_parity.xyz_plan import MAX_PLAN_CELLS, plan_xyz

A, B = "@aaa_moss", "@bbb_moss"
FILES = [*(f"MOSS/{A}-{n:06d}.safetensors" for n in range(1, 10)), f"MOSS/{A}.safetensors",
         *(f"MOSS/{B}-{n:06d}.safetensors" for n in (2, 4, 6)), f"MOSS/{B}.safetensors", "MOSS/one.safetensors"]
PROMPT = f"best, @aaa, 1boy <lora:{A}:0.9:mix=style:st=0-40>"


def row(lora=A, epochs=None, own="", trigger="", **more):
    return {"lora": lora, "epochs": epochs, "own": own, "trigger": trigger, "epoch_mode": "off", "epoch": None, **more}


def block(*rows, find="@aaa", after=False, bare=False, flip=False, **sets):
    return {"find": find, "after": after, "rows": list(rows), "sets": sets, "bare": bare, "flip": flip}


def columns(settings, prompt=PROMPT, files=FILES, **more):
    return xl.lora_columns(settings, prompt, "", lambda: files, **more)


def labels(settings, **more):
    return [column.label for column in columns(settings, **more)]


def table(settings, prompt=PROMPT, **more):
    return xl.axis_table(settings, columns(settings, prompt, **more), prompt, "")


def cells(settings, prompt=PROMPT):
    out = []
    for column in columns(settings, prompt):
        state = {"prompt": prompt, "negative": ""}
        xl.apply_column(state, settings, column)
        out.append(state["prompt"])
    return out


class EpochTests(unittest.TestCase):
    def test_the_picked_epochs_are_the_columns_in_epoch_order(self):
        made = columns(block(row(epochs=["last", 6, 4])))
        self.assertEqual([column.name for column in made], [f"{A}-000004", f"{A}-000006", A])
        self.assertEqual([column.label for column in made], ["e4", "e6", "last"])

    def test_epochs_before_the_prompts_own_file_can_be_picked(self):
        self.assertEqual(labels(block(row(epochs=[1]))), ["e1"])

    def test_without_a_pick_the_row_is_its_own_file(self):
        self.assertEqual([column.name for column in columns(block(row()))], [A])

    def test_a_row_with_every_epoch_off_makes_no_column(self):
        self.assertEqual(labels(block(row(epochs=[]), row(B, epochs=[4]))), ["e4"])

    def test_no_epoch_at_all_stops_the_plan(self):
        for settings in (block(row(epochs=[])), block(row(epochs=[]), bare=True), block(row(epochs=[77, "x", None, True]))):
            with self.subTest(settings=settings), self.assertRaises(xl.LoraAxisError) as caught:
                columns(settings)
            self.assertIn("에폭을 하나 이상", caught.exception.args[0])

    def test_an_epoch_whose_file_is_gone_is_left_out(self):
        self.assertEqual(labels(block(row(B, epochs=[4, 5, "last"])), prompt=f"x <lora:{B}:1>"), ["e4", "last"])

    def test_the_rows_own_file_may_be_gone_when_its_run_is_there(self):
        self.assertEqual(labels(block(row(), row(f"{B}-000099", epochs=[2])))[1:], [f"{B}-000002"])
        with self.assertRaises(xl.LoraAxisError):
            columns(block(row(), row(f"{B}-000099")))

    def test_saved_blocks_of_before_make_the_same_columns(self):
        old = {"find": "", "after": False, "rows": [
            {"lora": f"{A}-000008", "strength": 0.8, "trigger": "", "epoch_mode": "last", "epoch": None}]}
        made = columns(old, prompt=f"x <lora:{A}-000008:1>")
        self.assertEqual([(column.label, column.strength) for column in made], [("e8", 0.8), ("e9", 0.8), ("last", 0.8)])


class SettingTests(unittest.TestCase):
    def test_every_epoch_runs_with_every_setting(self):
        made = columns(block(row(epochs=[4, 6]), strength=[1, 0.6]))
        self.assertEqual([(column.name[-1], column.strength) for column in made], [("4", 0.6), ("4", 1.0), ("6", 0.6), ("6", 1.0)])
        self.assertEqual([column.label for column in made], ["e4 (0.6)", "e4 (1)", "e6 (0.6)", "e6 (1)"])

    def test_labels_name_only_what_differs(self):
        self.assertEqual(labels(block(row(epochs=[4]), strength=[0.6], steps=["60-100"], word=["off"], block=["face"])), ["e4"])
        self.assertEqual(labels(block(row(epochs=[4]), steps=["60-100", "0-100"], word=["off", "on"])),
                         ["e4 · 끝까지 · 트리거 있음", "e4 · 끝까지 · 트리거 없음", "e4 · 뒤 40% · 트리거 있음", "e4 · 뒤 40% · 트리거 없음"])
        self.assertEqual(labels(block(row(epochs=[4]), block=["micro", "all"])), ["e4 · 블록 전체", "e4 · 블록 해칭"])

    def test_nothing_chosen_keeps_the_tag_as_it_is(self):
        self.assertEqual(cells(block(row(epochs=[4]))), [f"best, @aaa, 1boy <lora:{A}-000004:0.9:mix=style:st=0-40>"])

    def test_a_step_range_goes_into_the_tag_and_the_whole_run_takes_it_out(self):
        self.assertEqual(cells(block(row(epochs=[4]), steps=["0-100", "60-100"])), [
            f"best, @aaa, 1boy <lora:{A}-000004:0.9:mix=style>", f"best, @aaa, 1boy <lora:{A}-000004:0.9:mix=style:st=60-100>"])

    def test_a_strength_keeps_the_other_options(self):
        self.assertEqual(cells(block(row(epochs=[4]), strength=[0.5], steps=["30-70"])),
                         [f"best, @aaa, 1boy <lora:{A}-000004:0.5:mix=style:st=30-70>"])

    def test_a_block_role_goes_into_the_tag(self):
        prompt = f"@aaa <lora:{A}:1:blk=surface>"
        self.assertEqual(cells(block(row(epochs=[4]), block=["all", "face"]), prompt),
                         [f"@aaa <lora:{A}-000004:1>", f"@aaa <lora:{A}-000004:1:blk=face>"])

    def test_block_roles_are_left_out_where_the_model_has_none(self):
        settings = block(row(epochs=[4]), block=["all", "face"])
        self.assertEqual(len(columns(settings, blocks=False)), 1)
        self.assertIsNone(columns(settings, blocks=False)[0].block)

    def test_the_trigger_on_and_off(self):
        self.assertEqual(cells(block(row(epochs=[4]), word=["on", "off"]), f"best, @aaa, 1boy <lora:{A}:1>"),
                         [f"best, @aaa, 1boy <lora:{A}-000004:1>", f"best, 1boy <lora:{A}-000004:1>"])

    def test_the_trigger_of_another_lora_on_and_off(self):
        prompt = f"best, @aaa, 1boy <lora:{A}:1>"
        settings = block(row(epochs=[4]), row(B, epochs=[2], trigger="@bbb"), word=["on", "off"])
        self.assertEqual(cells(settings, prompt)[2:], [f"best, @bbb, 1boy <lora:{B}-000002:1>", f"best, 1boy <lora:{B}-000002:1>"])

    def test_off_means_not_inserted_while_triggers_go_behind_a_word(self):
        prompt = f"best, @aaa, 1boy <lora:{A}:1>"
        settings = block(row(epochs=[4]), row(B, epochs=[2], trigger="@bbb"), word=["on", "off"], after=True)
        self.assertEqual(cells(settings, prompt), [
            f"best, @aaa, 1boy <lora:{A}-000004:1>",  # the base inserts nothing: one column, not two alike
            f"best, @aaa, @bbb, 1boy <lora:{B}-000002:1>", f"best, @aaa, 1boy <lora:{B}-000002:1>"])

    def test_the_trigger_off_needs_a_word_to_take_out(self):
        with self.assertRaises(xl.LoraAxisError) as caught:
            columns(block(row(epochs=[4]), find="", word=["on", "off"]))
        self.assertIn("찾을 말", caught.exception.args[0])
        with self.assertRaises(xl.LoraAxisError):
            columns(block(row(epochs=[4]), find="@zzz", word=["off"]))

    def test_one_picture_without_the_lora(self):
        settings = block(row(epochs=[4]), strength=[0.5, 1], bare=True)
        self.assertEqual(labels(settings)[-1], "LoRA 없이")
        self.assertEqual(cells(settings, f"best, @aaa, 1boy <lora:{A}:1>, <lora:one:0.3>")[-1], "best, @aaa, 1boy , <lora:one:0.3>")

    def test_a_row_can_have_strengths_of_its_own(self):
        made = columns(block(row(epochs=[4]), row(B, epochs=[2], own="0.5, 0.7"), strength=[0.9, 1]))
        self.assertEqual([column.strength for column in made], [0.9, 1.0, 0.5, 0.7])

    def test_typed_strengths_go_beside_the_picked_ones(self):
        self.assertEqual([column.strength for column in columns(block(row(epochs=[4]), strength=[1, 0.6], more="0.85, 1"))], [0.6, 0.85, 1.0])
        self.assertEqual([column.strength for column in columns(block(row(epochs=[4]), more="1.35"))], [1.35])
        with self.assertRaises(xl.LoraAxisError) as caught:
            columns(block(row(epochs=[4]), more="0.8x"))
        self.assertIn("0.8x", caught.exception.args[0])

    def test_a_strength_that_is_no_number_is_named(self):
        with self.assertRaises(xl.LoraAxisError) as caught:
            columns(block(row(), row(B, own="0.5, half")))
        self.assertIn("2번", caught.exception.args[0])
        self.assertIn("half", caught.exception.args[0])

    def test_broken_settings_are_no_settings(self):
        for sets in (None, 5, {"strength": "x"}, {"strength": [None, "a", True, float("nan")]}, {"word": ["maybe"]}, {"block": ["nose"]}, {"steps": 3}):
            with self.subTest(sets=sets):
                self.assertEqual(len(columns({**block(row(epochs=[4])), "sets": sets})), 1)

    def test_a_broken_step_range_stops_the_plan(self):
        with self.assertRaises(xl.LoraAxisError):
            columns(block(row(epochs=[4]), steps=["80-20"]))


class TableTests(unittest.TestCase):
    def test_epochs_down_and_settings_across(self):
        made = table(block(row(epochs=[4, 6]), strength=[0.6, 0.8, 1]))
        self.assertFalse(made["flat"])
        self.assertEqual([item["text"] for item in made["rows"]], ["e4", "e6"])
        self.assertEqual([item["text"] for item in made["cols"]], ["강도 0.6", "강도 0.8", "강도 1"])
        self.assertEqual([item["parts"] for item in made["cols"]], [["0.6"], ["0.8"], ["1"]])
        self.assertEqual(made["at"], [[0, 0], [0, 1], [0, 2], [1, 0], [1, 1], [1, 2]])
        self.assertEqual(made["sum"], "에폭 2 × 강도 3")

    def test_flipped(self):
        made = table(block(row(epochs=[4, 6]), strength=[0.6, 0.8, 1], flip=True, bare=True))
        self.assertEqual([item["text"] for item in made["rows"]], ["강도 0.6", "강도 0.8", "강도 1", "LoRA 없이"])
        self.assertEqual([item["text"] for item in made["cols"]], ["e4", "e6"])
        self.assertEqual(made["at"][:4], [[0, 0], [1, 0], [2, 0], [0, 1]])
        self.assertEqual(made["at"][-1], [3, 0])
        self.assertEqual(made["sum"], "에폭 2 × 강도 3 + LoRA 없이 1")

    def test_several_settings_share_a_column_head(self):
        made = table(block(row(epochs=[4, 6]), strength=[0.6, 1], steps=["0-100", "0-40"]))
        self.assertEqual(made["cols"][1], {"text": "강도 0.6 · 앞 40%", "short": "", "run": "", "parts": ["0.6", "앞 40%"]})
        self.assertEqual(made["sum"], "에폭 2 × 강도 2 × 거는 때 2")

    def test_two_runs_name_themselves(self):
        made = table(block(row(epochs=[4]), row(B, epochs=[2, "last"], trigger="@bbb"), row("one"), strength=[0.6, 1]))
        self.assertEqual([item["text"] for item in made["rows"]], [f"{A} e4", f"{B} e2", f"{B} last", "one"])
        self.assertEqual([(item["run"], item["short"]) for item in made["rows"]], [(A, "e4"), (B, "e2"), (B, "last"), ("one", "")])
        self.assertEqual(made["sum"], "LoRA·에폭 4 × 강도 2")

    def test_rows_that_differ_by_their_trigger_alone_say_so(self):
        made = table(block(row(epochs=[4]), row(epochs=[4], trigger="@bbb"), strength=[0.6, 1]))
        self.assertEqual([item["text"] for item in made["rows"]], ["e4 / @aaa", "e4 / @bbb"])

    def test_one_row_or_one_column_stays_a_strip(self):
        self.assertTrue(table(block(row(epochs=[4, 6, 8]), bare=True))["flat"])
        self.assertTrue(table(block(row(epochs=[4]), strength=[0.6, 1]))["flat"])
        # two LoRAs, each at its own strength: a diagonal, not a table
        self.assertTrue(table(block(row(epochs=[4]), row(B, epochs=[2], own="0.5"), strength=[1]))["flat"])

    def test_a_strength_of_one_row_alone_leaves_gaps(self):
        made = table(block(row(epochs=[4]), row(B, epochs=[2], own="0.5, 1"), strength=[0.8, 1]))
        self.assertEqual([item["parts"] for item in made["cols"]], [["0.5"], ["0.8"], ["1"]])
        self.assertEqual(made["at"], [[0, 1], [0, 2], [1, 0], [1, 2]])
        self.assertEqual(made["sum"], "LoRA 4")

    def test_the_strength_the_tag_keeps_is_a_column_of_its_number(self):
        made = table(block(row(epochs=[4]), row(B, epochs=[2], own="0.5, 0.9")))
        self.assertEqual([item["parts"] for item in made["cols"]], [["0.5"], ["0.9"]])
        self.assertEqual(made["at"], [[0, 1], [1, 0], [1, 1]])


class PlanTests(unittest.TestCase):
    STATE = {"prompt": "best, @aaa, 1boy", "negative": "", "unet": "moss.safetensors", "width": 1024, "height": 1024,
             "loras": [{"on": True, "name": A, "strength": 1.0}]}

    def plan(self, settings, *others, state=None, family="moss"):
        return plan_xyz({**self.STATE, **(state or {})}, [{"axis": "lora", "text": "", "lora": settings}, *others], {},
                        rng=random.Random(1), families={"moss.safetensors": family}, loras=FILES)

    def test_the_plan_carries_the_table(self):
        plan = self.plan(block(row(epochs=[4, 6]), strength=[0.6, 1], bare=True))
        self.assertEqual(plan.errors, [])
        self.assertEqual(len(plan.cells), 5)
        self.assertEqual(plan.lora_table["x"]["at"][-1], [2, 0])
        self.assertEqual(plan.cells[-1].state["prompt"], "best, @aaa, 1boy")
        self.assertEqual(plan.infotext_extra["X Values"], "e4 (0.6), e4 (1), e6 (0.6), e6 (1), LoRA 없이")

    def test_only_the_first_axis_in_use_is_a_table(self):
        settings = block(row(epochs=[4, 6]), strength=[0.6, 1])
        lora, seeds, none = {"axis": "lora", "text": "", "lora": settings}, {"axis": "steps", "text": "10, 20"}, {"axis": "nothing", "text": ""}
        for axes, letter, flat in (([lora, seeds], "x", False), ([none, lora, seeds], "y", False), ([seeds, lora], "y", True)):
            with self.subTest(letter=letter, flat=flat):
                plan = plan_xyz(self.STATE, axes, {}, rng=random.Random(1), families={"moss.safetensors": "moss"}, loras=FILES)
                self.assertEqual(plan.errors, [])
                self.assertEqual(plan.lora_table[letter]["flat"], flat)

    def test_block_roles_only_on_anima(self):
        settings = block(row(epochs=[4]), block=["all", "face"])
        self.assertEqual(len(self.plan(settings).cells), 1)
        self.assertEqual(len(self.plan(settings, family="2.9b").cells), 2)

    def test_step_ranges_need_the_main_sampler(self):
        plan = self.plan(block(row(epochs=[4]), steps=["0-100", "0-40"]), state={"tab": "i2i", "i2i_mode": "inpaint"})
        self.assertIn("거는 때", plan.errors[0])

    def test_the_settings_stay_beside_a_lora_mix_axis(self):
        state = {"lora_mix": {"on": True, "steps_on": True, "steps": {A: [0, 40]}}}
        plan = self.plan(block(row(epochs=[4]), strength=[0.5], steps=["0-100", "60-100"]), {"axis": "lora_mix_on", "text": "True, False"},
                         state=state)
        self.assertEqual(plan.errors, [])
        prompts = [cell.state["prompt"] for cell in plan.cells]
        self.assertEqual([("st=60-100" in prompt, "st=0-40" in prompt) for prompt in prompts],
                         [(False, False), (True, False), (False, False), (True, False)])

    def test_a_large_grid_is_planned_and_says_how_much_smaller_its_picture_gets(self):
        plan = self.plan(block(row(epochs=[1, 2, 3, 4]), strength=[0.6, 1]), state={"width": 2048, "height": 2048})
        self.assertEqual((len(plan.cells), plan.grid_percent), (8, 100))
        plan = self.plan(block(row(epochs=[*range(1, 10), "last"]), strength=[0.4, 0.6, 0.8, 1]), state={"width": 2048, "height": 2048})
        self.assertEqual(len(plan.cells), 40)
        self.assertEqual(plan.grid_percent, 77)  # sqrt(100 / 167.8)

    def test_a_plan_has_a_limit_of_pictures(self):
        many = [round(0.01 * n, 2) for n in range(1, MAX_PLAN_CELLS // 10 + 2)]
        plan = self.plan(block(row(epochs=[*range(1, 10), "last"]), strength=many))
        self.assertEqual(plan.cells, [])
        self.assertIn(str(MAX_PLAN_CELLS), plan.errors[0])


if __name__ == "__main__":
    unittest.main()
