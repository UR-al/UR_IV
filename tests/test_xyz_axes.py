"""X/Y/Z axis list: Forge labels, order, costs, and state-field wiring."""
import unittest

from comfy_custom_nodes.ai_studio_forge_parity import studio_state as ss
from comfy_custom_nodes.ai_studio_forge_parity import xyz_axes as xa
from comfy_custom_nodes.ai_studio_forge_parity import xyz_values as xv

FORGE_LABELS = [
    "Nothing", "Seed", "Steps", "Hires steps", "Size", "CFG Scale", "Shift", "Prompt S/R", "Prompt order", "LoRA",
    "Sampler", "Hires sampler", "Schedule type", "Checkpoint name", "VAE", "Denoising", "Hires upscaler",
    "[Modules] Text Encoder", "[DoRA] Inference mode", "[Attention] Backend", "[SAM3] Enable", "[SAM3] Checkpoint",
    "[SAM3] Detect Prompt", "[SAM3] Denoising Strength", "[SAM3] Steps", "[SAM3] CFG Scale",
]
STUDIO_LABELS = [
    "[LoRA] Base 먼저 %", "[LoRA] 교차 어텐션 제외",  # not Forge's: the LoRA card's adherence settings (1.17.0)
    "[Routed] 작가", "[Routed] 상한",  # and the Routed LoRA card's artists & cap limit (1.28.0+)
    "[LoRA Mix] 켜기", "[LoRA Mix] 비중", "[LoRA Mix] 블록 역할·구간 탐색",
    "[LoRA Mix] 정규화 방식", "[LoRA Mix] 상한",
    "[LoRA Mix] ||ΔW|| 크기 맞춤", "[LoRA Mix] 프롬프트 강조 → 비중",
    "[LoRA Mix] 항상 상한 맞춤 (fit)", "[DoRA] 순서 무관 합산",
    "[LoRA Mix] 스텝 구간",  # per-LoRA step ranges of the main sampler (1.30.0)
    "[MOSS] 레이어 스킵", "[MOSS] 스킵 방식", "[MOSS] SLG 세기",  # MOSS's skip-layer guidance (1.31.0)
    "[MOSS] Spectrum 켜기", "[MOSS] Spectrum 강도",  # MOSS Spectrum (1.33.0); the other switches: test_xyz_switches
    "[MOSS] 구도 세기", "[MOSS] 구도 종류", "[MOSS] 구도 거는 구간 %",  # the control LoRAs (1.35.0, 1.36.0)
]
# The studio's own: the app's X/Y/Z (core.xyz_capabilities) has no LoRA step ranges yet.
STUDIO_ONLY_MIX_AXES = {"lora_mix_steps"}
CHOICE_KINDS = {"samplers", "schedulers", "unets", "vaes", "tes", "upscalers", "sam3", "dora_modes", "attentions"}


def _has_path(state: dict, path: str) -> bool:
    node = state
    for part in path.split("."):
        if not isinstance(node, dict) or part not in node:
            return False
        node = node[part]
    return True


class AxisListTests(unittest.TestCase):
    def test_axis_labels_match_forge(self):
        labels = [a.label for a in xa.AXES]
        self.assertEqual(labels[:len(FORGE_LABELS)], FORGE_LABELS)
        self.assertEqual(labels[len(FORGE_LABELS):], STUDIO_LABELS)

    def test_lora_mix_axes_match_app_capabilities(self):
        from core.xyz_capabilities import comfy_capabilities

        schema = {name: {"input": {"required": {}}} for name in ("AIStudioLoraStack", "ForgeNeoDoraInferenceMode")}
        advertised = comfy_capabilities(schema)["axes"]
        self.assertEqual(
            [(a["id"], a["label"]) for a in advertised if a["id"].startswith("lora_mix_")],
            [(a.id, a.label) for a in xa.AXES if a.id.startswith("lora_mix_") and a.id not in STUDIO_ONLY_MIX_AXES],
        )

    def test_ids_are_unique(self):
        ids = [a.id for a in xa.AXES]
        self.assertEqual(len(ids), len(set(ids)))

    def test_costs(self):
        costs = {a.label: a.cost for a in xa.AXES}
        expected = {
            "Checkpoint name": 2.0, "[Modules] Text Encoder": 0.9, "[SAM3] Checkpoint": 0.9,
            "[DoRA] Inference mode": 0.8, "VAE": 0.7, "LoRA": 0.5, "[Attention] Backend": 0.3, "Prompt S/R": 0.1, "Prompt order": 0.1,
        }
        for label in FORGE_LABELS:
            with self.subTest(label=label):
                self.assertEqual(costs[label], expected.get(label, 0))

    def test_every_axis_field_exists_in_default_state(self):
        state = ss.normalize_state({})
        for axis in xa.AXES:
            if axis.kind == "nothing":
                self.assertEqual(axis.field, "")
                continue
            for path in axis.field.split(","):
                with self.subTest(axis=axis.label, path=path):
                    self.assertTrue(_has_path(state, path))

    def test_ruling_r4_fields(self):
        by = {a.label: a.field for a in xa.AXES}
        self.assertEqual(by["Size"], "width,height")
        self.assertEqual(by["Prompt S/R"], "prompt")
        self.assertEqual(by["Prompt order"], "prompt")
        self.assertEqual(by["Hires sampler"], "hires.sampler")
        self.assertEqual(by["[SAM3] Steps"], "sam3.steps")
        self.assertEqual(by["[SAM3] CFG Scale"], "sam3.cfg")
        self.assertEqual(by["[DoRA] Inference mode"], "dora_mode")
        self.assertEqual(by["Denoising"], "i2i.denoise")
        self.assertEqual(by["Checkpoint name"], "unet")
        self.assertEqual(by["[Modules] Text Encoder"], "te")
        self.assertEqual(by["Schedule type"], "scheduler")

    def test_kinds_are_parseable_and_choices_are_known_routes(self):
        for axis in xa.AXES:
            with self.subTest(axis=axis.label):
                self.assertIn(axis.kind, xv.KINDS)
                self.assertIn(axis.fmt, ("label_value", "value", "basename", "joined", "empty"))
                if axis.kind == "choice" and axis.values:  # a fixed list comes with the axis
                    self.assertIsNone(axis.choices)
                elif axis.kind == "choice":
                    self.assertIn(axis.choices, CHOICE_KINDS)
                else:
                    self.assertIsNone(axis.choices)

    def test_formats(self):
        by = {a.label: a for a in xa.AXES}
        self.assertEqual(by["Nothing"].fmt, "empty")
        self.assertEqual(by["Prompt S/R"].fmt, "value")
        self.assertEqual(by["Sampler"].fmt, "value")
        self.assertEqual(by["Checkpoint name"].fmt, "basename")
        self.assertEqual(by["[SAM3] Checkpoint"].fmt, "basename")
        self.assertEqual(by["Prompt order"].fmt, "joined")
        self.assertEqual(by["Seed"].fmt, "label_value")

    def test_axis_by_id(self):
        for axis in xa.AXES:
            self.assertIs(xa.axis_by_id(axis.id), axis)
        with self.assertRaises(KeyError):
            xa.axis_by_id("nope")

    def test_sample_values_parse_for_every_kind(self):
        samples = {"int": "1", "float": "1.5", "str": "a", "choice": "a", "permutations": "a, b",
                   "size": "512x512", "nothing": "", "bool": "true", "lora": ""}
        for axis in xa.AXES:
            with self.subTest(axis=axis.label):
                self.assertTrue(xv.parse_axis_values(axis.kind, samples[axis.kind]))


class ExtensionAxisTests(unittest.TestCase):
    def setUp(self):
        self.by_id = {axis.id: axis for axis in xa.EXT_AXES}

    def test_ids_and_labels_are_unique_and_clear_of_forges(self):
        ids = [axis.id for axis in (*xa.AXES, *xa.EXT_AXES)]
        labels = [axis.label for axis in (*xa.AXES, *xa.EXT_AXES)]
        self.assertEqual(len(set(ids)), len(ids))
        self.assertEqual(len(set(labels)), len(labels))

    def test_every_field_is_in_the_state(self):
        state = ss.normalize_state({})
        for axis in xa.EXT_AXES:
            with self.subTest(axis=axis.id):
                self.assertIn(axis.kind, xv.KINDS)
                self.assertTrue(_has_path(state, axis.field))
                self.assertEqual(xa.axis_by_id(axis.id), axis)
                for path, _value in axis.switches:
                    self.assertTrue(_has_path(state, path), path)

    def test_every_extension_has_a_switch_axis(self):
        for item in ss.EXT_SCHEMA["extensions"]:
            self.assertEqual(self.by_id[f"ext.{item['key']}.on"].kind, "bool")

    def test_prompts_paths_and_file_lists_are_left_out(self):
        for name in ("ext.guidance.guid_mod_base_prompt", "ext.guidance.guid_mod_adapter_path", "ext.sam3_refine.inpaint_prompt",
                     "ext.lora_block.lora_name", "ext.vae_2x.vae_name"):
            self.assertNotIn(name, self.by_id)

    def test_a_text_setting_keeps_its_commas(self):
        self.assertEqual(self.by_id["ext.speed.scales"].kind, "lines")
        self.assertEqual(xv.parse_axis_values("lines", "0.5,1.0\n\n 0.25,0.5,1.0 \n"), ["0.5,1.0", "0.25,0.5,1.0"])

    def test_a_fixed_list_comes_with_the_axis(self):
        self.assertEqual(self.by_id["ext.speed.transform"].values, ("dct", "dwt", "fft"))
        self.assertEqual(self.by_id["ext.speed.transform"].kind, "choice")

    def test_a_setting_turns_on_what_it_needs(self):
        switches = lambda name: dict(self.by_id[name].switches)
        self.assertEqual(switches("ext.detail_daemon.dd_amount"), {"ext.detail_daemon.on": True})
        self.assertEqual(switches("ext.guidance.guid_scale"), {"ext.guidance.on": True, "ext.guidance.guid_enabled": True})
        self.assertEqual(switches("ext.guidance.guid_s2_scale"),
                         {"ext.guidance.on": True, "ext.guidance.guid_slg_on": True, "ext.guidance.guid_slg_mode": "Stochastic (S²)"})
        self.assertEqual(switches("ext.guidance.guid_rdc_tau"),
                         {"ext.guidance.on": True, "ext.guidance.guid_dcw_enabled": True, "ext.guidance.guid_rdc_enabled": True})

    def test_an_axis_of_a_switch_stays_the_columns_choice(self):
        self.assertEqual(dict(self.by_id["ext.guidance.guid_enabled"].switches), {"ext.guidance.on": True})
        self.assertEqual(dict(self.by_id["ext.guidance.guid_smc_enabled"].switches), {"ext.guidance.on": True})  # not SMC's other switch
        self.assertEqual(dict(self.by_id["ext.guidance.guid_rdc_enabled"].switches),
                         {"ext.guidance.on": True, "ext.guidance.guid_dcw_enabled": True})
        self.assertEqual(self.by_id["ext.skim.on"].switches, ())

    def test_every_guidance_section_with_a_switch_is_in_the_table(self):
        sections = {field["section"] for field in ss.EXT_SCHEMA["extensions"][0]["fields"]}
        self.assertEqual(sections - set(xa._SECTION_SWITCHES), {"CFG 기준"})


if __name__ == "__main__":
    unittest.main()
