// node:test for the studio's MOSS Spectrum switch (pack 1.33.0): moss_spectrum_plan.js, its row, the run.
// Run: cd frontend && npm run test:pack
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { installFakeDom, openModel } from "./fake_dom.mjs";
import { mossSpectrumRow } from "../web/ai_studio/moss_spectrum_view.js";
import { normalizeMossSpectrum, spectrumModelSteps } from "../web/ai_studio/moss_spectrum_plan.js";
import { PanelView } from "../web/ai_studio/panel_view.js";
import { applyStateToPrompt, stageModes, withDefaults } from "../web/ai_studio/studio_logic.js";

installFakeDom();
const golden = JSON.parse(readFileSync(new URL("./fixtures/studio_logic_golden.json", import.meta.url), "utf-8"));
const MOSS = "moss_image_base_bf16.safetensors";

test("the settings and the count of steps are the planner's (golden)", () => {
  for (const { moss_spectrum, expected } of golden.moss_spectrum_normalize) {
    assert.deepEqual(normalizeMossSpectrum(moss_spectrum), expected, JSON.stringify(moss_spectrum));
    assert.deepEqual(withDefaults({ moss_spectrum }).moss_spectrum, expected, JSON.stringify(moss_spectrum));
  }
  for (const [steps, flex, count] of golden.moss_spectrum_steps) assert.equal(spectrumModelSteps(steps, flex), count, `${steps} ${flex}`);
});

test("the MOSS node gets it, and runs for it alone", () => {
  const inputs = (moss_spectrum) => applyStateToPrompt({ 3: { inputs: {} } }, { moss_stream: "3" }, withDefaults({ unet: MOSS, moss_spectrum }), { rng: () => 0.5 })[3].inputs;
  assert.deepEqual([inputs({ on: true, flex: 0.5 }).spectrum, inputs({ on: true, flex: 0.5 }).spectrum_flex, inputs(undefined).spectrum], [true, 0.5, false]);
  const mode = (unet, on) => stageModes(withDefaults({ unet, moss_stream: false, moss_layer_skip: false, moss_spectrum: { on } })).moss_stream;
  assert.deepEqual([mode(MOSS, true), mode(MOSS, false), mode("anima.safetensors", true)], [0, 4, 4]);
});

const find = (element, tag) => element.all((found) => found.tag === tag);
const drawn = (state, blocked = "") => {
  const s = withDefaults({ unet: MOSS, steps: 50, ...state });
  return { s, element: mossSpectrumRow(s, { blocked, set: (write) => write(s) }) };
};

test("the row switches it and says how many steps are left to compute", () => {
  const { s, element } = drawn();
  assert.deepEqual(find(element, "option").map((option) => option.text),
    ["세밀하게 (50스텝 중 22 계산)", "보통 (50스텝 중 19 계산)", "빠르게 (50스텝 중 16 계산)"]);
  find(element, "button")[0].fire("click");
  assert.deepEqual(s.moss_spectrum, { on: true, flex: 0.25 });
  const pick = find(element, "select")[0];
  pick.value = "1";
  pick.fire("change");
  assert.deepEqual(s.moss_spectrum, { on: true, flex: 1 });
  assert.ok(find(drawn({ moss_spectrum: { on: true, flex: 0.35 } }).element, "option").some((option) => option.text.startsWith("강도 0.35")));
});

test("only MOSS shows the row; a workflow without the MOSS node runs without it", () => {
  const ctx = (hasRole) => ({ choices: async () => ({ items: [] }), hasRole, engineRoom: { collapsed: () => true, toggle() {} }, fetchChoices: async () => ({}),
    i2i: { get: () => "", set() {}, url: () => "", upload: async () => ({}), maskEditor() {} } });
  const panel = (state, hasRole = () => true) => openModel(new PanelView({ value: JSON.stringify(state) }, ctx(hasRole)));
  const labels = (view) => view.element.byClass("ais-label").map((label) => label.text);
  const on = { unet: MOSS, moss_spectrum: { on: true, flex: 0.5 } };
  assert.ok(labels(panel(on)).includes("Spectrum"));
  assert.ok(!labels(panel({ unet: "anima.safetensors" })).includes("Spectrum"));
  assert.deepEqual(panel(on).getState().moss_spectrum, { on: true, flex: 0.5 });
  assert.deepEqual(panel(on, (role) => role !== "moss_stream").getState().moss_spectrum, { on: false, flex: 0.5 });
});
