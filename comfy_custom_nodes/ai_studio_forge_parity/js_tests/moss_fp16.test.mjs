// node:test for the studio's FP16 switch on MOSS-Image (pack 1.39.0): which runs have it, the loader they get, its switch.
// Run: cd frontend && npm run test:pack
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { installFakeDom, openModel } from "./fake_dom.mjs";
import { PanelView } from "../web/ai_studio/panel_view.js";
import { applyStateToPrompt, mossFp16Runs, postPrompt, postRunState, recordFromParameters, withDefaults } from "../web/ai_studio/studio_logic.js";
import { imageSettings, pulledState } from "../web/ai_studio/studio_settings.js";

installFakeDom();
const golden = JSON.parse(readFileSync(new URL("./fixtures/studio_logic_golden.json", import.meta.url), "utf-8"));
const MOSS = "moss_image_base_bf16.safetensors";
const FP16 = "AIStudioMossFP16Loader";

test("the runs that have it are the server's (golden)", () => {
  for (const { state, runs } of golden.moss_fp16_runs) assert.equal(mossFp16Runs(withDefaults(state)), runs, JSON.stringify(state));
});

const graph = (weight_dtype = "default") => ({ 5: { class_type: "UNETLoader", inputs: { unet_name: "old", weight_dtype }, _meta: { title: "Load" } },
  10: { class_type: "AIStudioSwitch", inputs: { select: 0, a: ["5", 0] } } });
const roles = { unet: "5", family_switch_model: "10" };
const applied = (state, prompt = graph()) => applyStateToPrompt(prompt, roles, withDefaults({ unet: MOSS, ...state }), { rng: () => 0.5 });

test("a run with it loads the file through the pack's loader, in the same place of the graph", () => {
  const before = graph();
  const out = applied({}, before);
  assert.deepEqual(out[5], { class_type: FP16, inputs: { unet_name: MOSS }, _meta: { title: "Load" } });
  assert.deepEqual(out[10].inputs.a, ["5", 0]);
  assert.equal(before[5].class_type, "UNETLoader"); // the graph itself is not touched
});

test("every other run keeps ComfyUI's loader", () => {
  for (const state of [{ moss_fp16: false }, { moss_stream: false }, { reference: { on: true } }, { unet: "anima-2.9b.safetensors" }]) {
    const loader = applied(state)[5];
    assert.deepEqual([loader.class_type, loader.inputs.unet_name], ["UNETLoader", state.unet || MOSS], JSON.stringify(state));
  }
  assert.equal(applied({}, graph("fp8_e4m3fn"))[5].class_type, "UNETLoader"); // a dtype somebody picked on the node stays theirs
  assert.deepEqual(applied({}, { 10: graph()[10] }), { 10: { class_type: "AIStudioSwitch", inputs: { select: 0, a: ["5", 0] } } }); // no loader in the graph
});

test("post-processing of an image loads it the same way", () => {
  const post = (record) => postPrompt(graph(), { ...roles, post_save: "90" }, { image: "a.png", unet: MOSS, ...record }, "upscale", withDefaults({ unet: MOSS }), { rng: () => 0.5 }).prompt[5].class_type;
  assert.deepEqual([post({ moss_fp16: true }), post({ moss_fp16: false }), post({})], [FP16, "UNETLoader", "UNETLoader"]);
});

// An image without a word about it was made before 1.39.0, in bf16: made again with its seed, it has to come out the same.
test("같은 시드 on an image makes it again the way it was made", () => {
  const again = (record) => postRunState(record, { unet: MOSS, moss_fp16: true }, null).moss_fp16;
  const text = (rest = "") => recordFromParameters(`1girl\nSteps: 50, Seed: 5, Model: moss_image_base_bf16${rest}`);
  assert.deepEqual([again({ unet: MOSS, seed: 5 }), again({ unet: MOSS, seed: 5, moss_fp16: true }), again(text()), again(text(", MOSS precision: fp16"))], [false, true, false, true]);
});

test("설정 가져오기 on an image from before the switch turns it off, MOSS images only", () => {
  const pulled = (panel, rest = "") => pulledState(withDefaults({ unet: MOSS }), imageSettings([
    { key: "parameters", text: `1girl\nSteps: 50, Seed: 5${rest}` },
    { key: "workflow", text: JSON.stringify({ nodes: [{ type: "AIStudioPanel", widgets_values: [JSON.stringify(panel)] }] }) }])).state.moss_fp16;
  assert.equal(pulled({ unet: MOSS }), false);
  assert.equal(pulled({ unet: MOSS }, ", MOSS precision: fp16"), true); // an old workflow run since the update, its panel never touched
  assert.equal(pulled({ unet: MOSS, moss_fp16: true }), true); // a run with a reference: the switch was on, the run in bf16
  assert.equal(pulled({ unet: "anima-2.9b.safetensors" }), true);
});

const ctx = (hasRole = () => true) => ({ choices: async () => ({ items: [] }), hasRole, engineRoom: { collapsed: () => true, toggle() {} }, fetchChoices: async () => ({}),
  i2i: { get: () => "", set() {}, url: () => "", upload: async () => ({}), maskEditor() {} } });
const panel = (state, hasRole) => openModel(new PanelView({ value: JSON.stringify({ unet: MOSS, ...state }) }, ctx(hasRole)));
const row = (view) => view.element.all((element) => (element.className || "").split(" ").includes("ais-row") && element.byClass("ais-label").some((label) => label.text === "fp32 stream"))[0];
const pills = (view) => row(view).all((element) => element.tag === "button");
const lit = (button) => / on( |$)/.test(` ${button.className}`);

test("the switch lies beside the fp32 stream's and flips alone", () => {
  const view = panel({});
  assert.deepEqual(pills(view).map(lit), [true, true]);
  assert.match(pills(view)[1].attrs.title, /FP16/);
  pills(view)[1].fire("click");
  assert.deepEqual([view.state.moss_stream, view.state.moss_fp16, lit(pills(view)[1])], [true, false, false]);
  assert.equal(panel({ unet: "anima-2.9b.safetensors" }).element.byClass("ais-label").some((label) => label.text === "fp32 stream"), false);
});

test("where it cannot run it is greyed, says why and keeps what was picked", () => {
  const greyed = [[{ moss_stream: false }, /fp32 stream/], [{ reference: { on: true } }, /bf16/], [{ moss_pose: { on: true, image: "p.png" } }, /bf16/]];
  for (const [state, why] of greyed) {
    const view = panel(state);
    const button = pills(view)[1];
    assert.match(button.attrs.title, why, JSON.stringify(state));
    assert.equal(lit(button), false);
    button.fire("click");
    assert.equal(view.state.moss_fp16, true, JSON.stringify(state));
    assert.equal(mossFp16Runs(view.getState()), false);
  }
});

test("a reference that cannot run here is none to the switch either", () => {
  const view = panel({ reference: { on: true } }, (role) => role !== "anima_ref"); // a workflow without the reference node
  assert.deepEqual([view.getState().reference.on, mossFp16Runs(view.getState()), lit(pills(view)[1])], [false, true, true]);
});

test("a ComfyUI that has not been restarted since the update runs as before", () => {
  globalThis.LiteGraph = { registered_node_types: { MOSSStreamFP32: class {} } };
  try {
    const view = panel({});
    assert.match(pills(view)[1].attrs.title, /다시 켜/);
    assert.deepEqual([view.getState().moss_fp16, view.state.moss_fp16], [false, true]);
    globalThis.LiteGraph.registered_node_types[FP16] = class {};
    assert.equal(panel({}).getState().moss_fp16, true);
  } finally {
    delete globalThis.LiteGraph;
  }
});

test("the image's text says what ran: with another loader in the graph it has no fp16", () => {
  const saved = (loader) => JSON.parse(applyStateToPrompt({ 5: loader, 90: { class_type: "AIStudioSaveForge", inputs: {} } }, { ...roles, save: "90" },
    withDefaults({ unet: MOSS }), { rng: () => 0.5 })[90].inputs.studio_state).moss_fp16;
  assert.deepEqual([saved(graph()[5]), saved(graph("fp8_e4m3fn")[5]), saved({ class_type: "UnetLoaderGGUF", inputs: { unet_name: "a.gguf" } })], [true, false, false]);
});
