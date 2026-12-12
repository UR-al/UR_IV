"""Pack 1.28.0 Routed LoRA card: the per-file coefficients, the cross-file cap and the LoRA tag
(comfy_custom_nodes/ai_studio_forge_parity/studio_routed.py)."""
import unittest

from comfy_custom_nodes.ai_studio_forge_parity.studio_routed import (
    CardOptions, normalize_routed, packed_triggers, parse_card_options, routed_infotext, routed_lora_tag, routed_plan,
    run_of, without_routed,
)

ANIMA = "anima-2.9b.safetensors"
TRIGGERS7 = ["@enaa97", "@taesol9743", "@oro9", "@na-eun (ejdbvaaqup08jfy)", "@uyouu19", "@uramorimorimori", "@mimummom"]
LABELS7 = ["ena", "taesol", "oro9", "naeun", "illus", "fructua", "mimu"]


def _card(on=True, cap="auto", files=(), limit=None):
    card = {"on": on, "cap": cap, "files": list(files)}
    if limit is not None:
        card["limit"] = limit
    return card


def _file(name="multi7-000015", artists=None, shared="auto", triggers=None, labels=None, strip=True, parents=(), run=None,
          strength=1.0, on=True):
    return {
        "on": on, "name": name, "strength": strength, "shared": shared,
        "artists": {} if artists is None else dict(artists),
        "meta": {"triggers": list(TRIGGERS7 if triggers is None else triggers),
                 "labels": list(LABELS7 if labels is None else labels), "strip_trigger": strip,
                 "run": run_of(name) if run is None else run, "parents": list(parents)},
    }


def _bj(artists=None, name="bj-000010", **kw):
    return _file(name=name, artists=artists, triggers=["@bjunbae"], labels=["bj"], **kw)


def _child(name="multi7_bjunbae", parents=("multi7",), artists=None):
    return _file(name=name, artists=artists, triggers=TRIGGERS7 + ["@bjunbae"], labels=LABELS7 + ["bj"],
                 parents=parents, run=name)


def _packed(artists=None):
    return _file(name="packed-000005", artists=artists, triggers=["@enaa97", "@bjunbae"], labels=["ena", "bj"], strip=False)


class RoutedPlanTests(unittest.TestCase):
    def test_one_artist_at_one_is_as_trained(self):
        plans = routed_plan(_card(files=[_file(artists={"@enaa97": 1.0})]), ANIMA)
        self.assertEqual(routed_lora_tag(plans[0]), "<lora:multi7-000015:1:rc=1:sh=1:mf=1:e0=1>")

    def test_two_artists_capped_l2(self):
        p = routed_plan(_card(files=[_file(artists={"@enaa97": 1.0, "@oro9": 0.5})]), ANIMA)[0]
        self.assertEqual([round(c, 3) for _e, c in p.coefs], [0.894, 0.447])
        self.assertEqual(p.shared, 1.0)

    def test_weak_artist_lowers_shared(self):
        self.assertAlmostEqual(routed_plan(_card(files=[_file(artists={"@enaa97": 0.3})]), ANIMA)[0].shared, 0.3)

    def test_no_artist_is_shared_only(self):
        self.assertEqual(routed_lora_tag(routed_plan(_card(files=[_file(artists={})]), ANIMA)[0]),
                         "<lora:multi7-000015:1:rc=1:sh=1:mf=1>")

    def test_cross_file_cap_uses_strength_times_shared(self):
        plans = routed_plan(_card(files=[_file(artists={"@enaa97": 0.3}), _bj(artists={"@bjunbae": 1.0})]), ANIMA)
        self.assertAlmostEqual(plans[0].strength, 0.958, places=3)
        self.assertAlmostEqual(plans[1].strength, 0.958, places=3)

    def test_cap_off_keeps_written(self):
        p = routed_plan(_card(cap="off", files=[_file(artists={"@enaa97": 1.5, "@oro9": 1.0})]), ANIMA)[0]
        self.assertEqual([c for _e, c in p.coefs], [1.5, 1.0])

    def test_manual_shared_zero_and_no_artist_makes_no_tag(self):
        self.assertEqual(routed_plan(_card(files=[_file(artists={}, shared=0.0)]), ANIMA), [])

    def test_parent_and_child_apply_child_only(self):
        plans = routed_plan(_card(files=[_file(), _child()]), ANIMA)
        self.assertEqual([p.run for p in plans], ["multi7_bjunbae"])

    def test_siblings_second_gets_shared_zero(self):
        plans = routed_plan(_card(files=[_child("a"), _child("b", artists={"@bjunbae": 1.0})]), ANIMA)
        self.assertEqual((plans[0].shared, plans[1].shared), (1.0, 0.0))
        self.assertIn("근사", plans[1].note)

    def test_sibling_without_artist_is_dropped(self):
        plans = routed_plan(_card(files=[_child("a"), _child("b")]), ANIMA)
        self.assertEqual([p.name for p in plans], ["a"])

    def test_parent_kept_when_child_resolves_off(self):
        child = _child(artists={})
        child["shared"] = 0.0
        self.assertEqual([p.run for p in routed_plan(_card(files=[_file(), child]), ANIMA)], ["multi7"])

    def test_parent_kept_when_child_strength_zero(self):
        child = _child()
        child["strength"] = 0.0
        self.assertEqual([p.run for p in routed_plan(_card(files=[_file(), child]), ANIMA)], ["multi7"])

    def test_strength_zero_first_sibling_does_not_take_shared(self):
        a = _child("a")
        a["strength"] = 0.0
        plans = routed_plan(_card(files=[a, _child("b")]), ANIMA)
        self.assertEqual([(p.name, p.shared) for p in plans], [("b", 1.0)])

    def test_off_card_or_other_family_is_empty(self):
        self.assertEqual(routed_plan(_card(on=False, files=[_file()]), ANIMA), [])
        self.assertEqual(routed_plan(_card(files=[_file()]), "moss.safetensors"), [])

    def test_packed_triggers_and_runs(self):
        plans = routed_plan(_card(files=[_packed(artists={"@enaa97": 1.0, "@bjunbae": 0.5})]), ANIMA)
        self.assertEqual(packed_triggers(plans), ["@enaa97", "@bjunbae"])
        self.assertEqual(run_of("multi7_routed1210-000010"), "multi7_routed1210")

    def test_stripped_files_add_no_triggers(self):
        plans = routed_plan(_card(files=[_file(artists={"@enaa97": 1.0})]), ANIMA)
        self.assertEqual(packed_triggers(plans), [])

    def test_infotext_line(self):
        plans = routed_plan(_card(files=[_file(artists={"@enaa97": 1.0, "@oro9": 0.5})]), ANIMA)
        self.assertEqual(routed_infotext(plans), "multi7-000015: ena 0.894, oro9 0.447, shared 1")

    def test_cross_file_norm_squares_exactly(self):
        # 12-12 ruling: (S * a) * (S * a), not ** 2 (Windows' C pow() gave ...234 / ...505 here), so JS gets the same
        a = _file(name="a", triggers=["@a"], labels=["a"], shared=0.61, strength=1.93)
        b = _file(name="b", triggers=["@b"], labels=["b"], shared=1.0)
        self.assertEqual([p.strength for p in routed_plan(_card(files=[a, b]), ANIMA)],
                         [1.2494499892868232, 0.6473834141382504])

    def test_three_artists_are_added_left_to_right(self):
        p = routed_plan(_card(files=[_file(artists={"@enaa97": 0.05, "@taesol9743": 0.1, "@oro9": 0.15})]), ANIMA)[0]
        self.assertEqual(p.shared, 0.30000000000000004)     # Python 3.12+'s sum() gives 0.3

    def test_limit_raises_the_in_file_cap(self):
        written = {"@enaa97": 1.0, "@oro9": 1.0}  # l2 1.414
        at1 = routed_plan(_card(files=[_file(artists=written)]), ANIMA)[0]
        self.assertEqual([round(c, 4) for _e, c in at1.coefs], [0.7071, 0.7071])
        at15 = routed_plan(_card(limit=1.5, files=[_file(artists=written)]), ANIMA)[0]
        self.assertEqual([c for _e, c in at15.coefs], [1.0, 1.0])  # under 1.5: as written
        self.assertEqual((at15.shared, at15.magnitude_factor), (1.0, 0.5))

    def test_limit_lowers_the_in_file_cap_and_the_shared(self):
        p = routed_plan(_card(limit=0.5, files=[_file(artists={"@enaa97": 1.0})]), ANIMA)[0]
        self.assertEqual([c for _e, c in p.coefs], [0.5])
        self.assertEqual(p.shared, 0.5)  # auto shared = min(1, artist sum)

    def test_limit_is_the_cross_file_cap_too(self):
        files = [_file(artists={"@enaa97": 1.0}), _bj(artists={"@bjunbae": 1.0})]  # S*a l2 1.414
        self.assertAlmostEqual(routed_plan(_card(files=files), ANIMA)[0].strength, 0.7071, places=4)
        self.assertEqual([p.strength for p in routed_plan(_card(limit=1.5, files=files), ANIMA)], [1.0, 1.0])
        low = routed_plan(_card(limit=0.5, files=files), ANIMA)  # in-file cap 0.5 -> shared 0.5, then S*a l2 -> 0.5
        self.assertAlmostEqual(low[1].strength * low[1].shared, 0.3536, places=4)

    def test_cap_off_ignores_the_limit(self):
        p = routed_plan(_card(cap="off", limit=0.5, files=[_file(artists={"@enaa97": 1.5})]), ANIMA)[0]
        self.assertEqual(([c for _e, c in p.coefs], p.strength), ([1.5], 1.0))

    def test_without_routed_is_an_off_copy(self):
        state = {"routed": _card(files=[_file()]), "unet": ANIMA}
        off = without_routed(state)
        self.assertFalse(off["routed"]["on"])
        self.assertTrue(state["routed"]["on"])


class NormalizeTests(unittest.TestCase):
    def test_normalize_drops_bad_values(self):
        n = normalize_routed({"on": 1, "cap": "x", "files": [{"name": "a", "strength": 9, "artists": {"@x": 1, "@enaa97": -1},
                                                               "meta": {"triggers": ["@enaa97"]}}] * 10})
        self.assertEqual((n["on"], n["cap"], len(n["files"]), n["files"][0]["strength"], n["files"][0]["artists"]),
                         (False, "auto", 8, 2.0, {}))

    def test_normalize_limit(self):
        self.assertEqual(normalize_routed({})["limit"], 1.0)
        for raw, want in ((1.5, 1.5), ("1.25", 1.25), (5, 2.0), (0, 0.1), (-1, 0.1), ("x", 1.0), (True, 1.0), (None, 1.0)):
            with self.subTest(raw=raw):
                self.assertEqual(normalize_routed({"limit": raw})["limit"], want)

    def test_normalize_is_idempotent(self):
        once = normalize_routed(_card(files=[_file(artists={"@enaa97": 3})]))
        self.assertEqual(normalize_routed(once), once)
        self.assertEqual(once["files"][0]["artists"], {"@enaa97": 2.0})


class OptionTests(unittest.TestCase):
    def test_parse_card_options(self):
        self.assertEqual(parse_card_options((("rc", "1"), ("sh", "0.5"), ("mf", "1"), ("e2", "0.25"))),
                         CardOptions(((2, 0.25),), 0.5, 1.0))
        self.assertIsNone(parse_card_options((("shared", "0.5"),)))
        with self.assertRaises(ValueError):
            parse_card_options((("rc", "1"), ("e1", "nan")))
        with self.assertRaises(ValueError):
            parse_card_options((("rc", "1"), ("sh", "-1")))


class PanelIntegrationTests(unittest.TestCase):
    """Task 2: state, effective prompt, infotext, infotext read and the X/Y/Z base."""

    def _state(self, routed=None, **changes):
        from comfy_custom_nodes.ai_studio_forge_parity.studio_state import normalize_state
        raw = {"prompt": "1girl", "unet": ANIMA}
        if routed is not None:
            raw["routed"] = routed
        raw.update(changes)
        return normalize_state(raw)

    def test_default_state_has_the_card_off(self):
        from comfy_custom_nodes.ai_studio_forge_parity.studio_routed import ROUTED_DEFAULT
        from comfy_custom_nodes.ai_studio_forge_parity.studio_state import DEFAULT_STATE
        self.assertEqual(DEFAULT_STATE["routed"], ROUTED_DEFAULT)
        self.assertEqual(self._state()["routed"], ROUTED_DEFAULT)

    def test_card_off_changes_nothing(self):
        from comfy_custom_nodes.ai_studio_forge_parity.studio_state import effective_prompt
        card = _card(on=False, files=[_file(artists={"@enaa97": 1})])
        state = self._state(card, loras=[{"on": True, "name": "multi7-000010", "strength": 1.0}])
        self.assertEqual(effective_prompt(state), "1girl <lora:multi7-000010:1>")

    def test_card_replaces_the_run_lora_line(self):
        from comfy_custom_nodes.ai_studio_forge_parity.studio_state import effective_prompt
        card = _card(files=[_file(artists={"@enaa97": 1})])
        state = self._state(card, loras=[{"on": True, "name": "multi7-000010", "strength": 1.0},
                                         {"on": True, "name": "other", "strength": 0.5}])
        self.assertEqual(effective_prompt(state),
                         "1girl <lora:other:0.5> <lora:multi7-000015:1:rc=1:sh=1:mf=1:e0=1>")
        only = self._state(card, loras=[{"on": True, "name": "multi7-000010", "strength": 1.0}])
        self.assertEqual(effective_prompt(only), "1girl <lora:multi7-000015:1:rc=1:sh=1:mf=1:e0=1>")

    def test_card_removes_hand_written_tags_of_its_run(self):
        from comfy_custom_nodes.ai_studio_forge_parity.studio_state import effective_prompt
        card = _card(files=[_file(artists={"@enaa97": 1})])
        state = self._state(card, prompt="1girl <lora:multi7-000012:1> <lora:keep:1> smile")
        self.assertEqual(effective_prompt(state),
                         "1girl <lora:keep:1> smile <lora:multi7-000015:1:rc=1:sh=1:mf=1:e0=1>")

    def test_hand_written_tags_in_another_spelling_of_the_run_leave_too(self):
        from comfy_custom_nodes.ai_studio_forge_parity.studio_state import effective_prompt
        card = _card(files=[_file(artists={"@enaa97": 1})])
        for tag in ("multi7-000012.safetensors", "Multi7-000012", "multi_routed/multi7/multi7-000012",
                    r"multi_routed\multi7\MULTI7-000012.SafeTensors", "multi7-000012.PT"):
            with self.subTest(tag):
                state = self._state(card, prompt=f"1girl <lora:{tag}:1> <lora:keep:1> smile")
                self.assertEqual(effective_prompt(state),
                                 "1girl <lora:keep:1> smile <lora:multi7-000015:1:rc=1:sh=1:mf=1:e0=1>")
        upper = _card(files=[_file(name="Multi7-000015", artists={"@enaa97": 1})])
        state = self._state(upper, prompt="1girl <lora:multi7-000012:1>")
        self.assertEqual(effective_prompt(state), "1girl <lora:Multi7-000015:1:rc=1:sh=1:mf=1:e0=1>")

    def test_card_runs_are_every_on_file_and_its_parents(self):
        # 12-12 ruling: the runs whose LoRA rows and typed tags leave the prompt, applied by the plan or not
        from comfy_custom_nodes.ai_studio_forge_parity.studio_routed import card_runs_for
        child = _child(artists={"@bjunbae": 1.0})
        self.assertEqual(card_runs_for(_card(files=[child]), ANIMA), {"multi7_bjunbae", "multi7"})
        self.assertEqual(card_runs_for(_card(files=[_file(), child]), ANIMA), {"multi7_bjunbae", "multi7"})
        self.assertEqual(card_runs_for(_card(files=[_file(artists={}, shared=0.0)]), ANIMA), {"multi7"})  # resolves off
        self.assertEqual(card_runs_for(_card(files=[_bj(strength=0.0)]), ANIMA), {"bj"})
        self.assertEqual(card_runs_for(_card(files=[_file(on=False), _file(name="x", triggers=[])]), ANIMA), set())
        self.assertEqual(card_runs_for(_card(on=False, files=[child]), ANIMA), set())
        self.assertEqual(card_runs_for(_card(files=[child]), "moss_image.safetensors"), set())

    def test_parent_row_and_tag_leave_when_its_child_is_in_the_card(self):
        from comfy_custom_nodes.ai_studio_forge_parity.studio_state import effective_prompt
        card = _card(files=[_child(artists={"@bjunbae": 1.0})])
        state = self._state(card, prompt="1girl <lora:multi7-000012:1>",
                            loras=[{"on": True, "name": "multi7-000015", "strength": 1.0}])
        self.assertEqual(effective_prompt(state), "1girl <lora:multi7_bjunbae:1:rc=1:sh=1:mf=1:e7=1>")

    def test_row_of_a_card_file_that_resolves_off_leaves(self):
        from comfy_custom_nodes.ai_studio_forge_parity.studio_state import effective_prompt
        card = _card(files=[_file(artists={}, shared=0.0)])
        state = self._state(card, loras=[{"on": True, "name": "multi7-000010", "strength": 1.0}])
        self.assertEqual(effective_prompt(state), "1girl")
        off = self._state(_card(on=False, files=[_file(artists={}, shared=0.0)]), prompt="1girl <lora:multi7-000012:1>",
                          loras=[{"on": True, "name": "multi7-000010", "strength": 1.0}])
        self.assertEqual(effective_prompt(off), "1girl <lora:multi7-000012:1> <lora:multi7-000010:1>")  # card off: kept

    def test_packed_triggers_go_first_once(self):
        from comfy_custom_nodes.ai_studio_forge_parity.studio_state import effective_prompt
        packed = _file(name="packed", artists={"@enaa97": 1}, strip=False)
        tag = "<lora:packed:1:rc=1:sh=1:mf=1:e0=1>"
        self.assertEqual(effective_prompt(self._state(_card(files=[packed]))), f"@enaa97, 1girl {tag}")
        self.assertEqual(effective_prompt(self._state(_card(files=[packed]), prompt="@enaa97, 1girl")),
                         f"@enaa97, 1girl {tag}")
        self.assertEqual(effective_prompt(self._state(_card(files=[packed]), prompt="")), f"@enaa97 {tag}")

    def test_infotext_key_only_when_the_card_runs(self):
        from comfy_custom_nodes.ai_studio_forge_parity import studio_infotext
        on = self._state(_card(files=[_file(artists={"@enaa97": 1})]))
        self.assertIn('Routed: "multi7-000015: ena 1, shared 1"', studio_infotext.build_infotext(on, seed=1))
        off = self._state(_card(on=False, files=[_file(artists={"@enaa97": 1})]))
        self.assertNotIn("Routed:", studio_infotext.build_infotext(off, seed=1))
        moss = self._state(_card(files=[_file(artists={"@enaa97": 1})]), unet="moss_image.safetensors")
        self.assertNotIn("Routed:", studio_infotext.build_infotext(moss, seed=1))

    def test_infotext_read_switches_the_card_off(self):
        from comfy_custom_nodes.ai_studio_forge_parity.studio_infotext_read import parse_infotext
        text = "1girl" + chr(10) + "Steps: 20, Seed: 1"
        self.assertEqual(parse_infotext(text)["settings"]["routed"], {"on": False})

    def test_xyz_base_bakes_the_card_once(self):
        from tests.test_xyz_plan import _axes, _cell, _plan
        from comfy_custom_nodes.ai_studio_forge_parity.studio_state import effective_prompt
        card = _card(files=[_file(artists={"@enaa97": 1})])
        plan = _plan({"prompt": "smile", "unet": ANIMA, "routed": card}, _axes(("prompt_sr", "smile, grin")))
        self.assertEqual(plan.errors, [])
        self.assertEqual(effective_prompt(_cell(plan, 1).state),
                         "grin <lora:multi7-000015:1:rc=1:sh=1:mf=1:e0=1>")
        for cell in plan.cells:
            self.assertIs(cell.state["routed"]["on"], False)


if __name__ == "__main__":
    unittest.main()
