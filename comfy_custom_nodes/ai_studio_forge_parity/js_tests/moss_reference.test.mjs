// node:test for MOSS-Image's reference (pack 1.32.0): the run's plan (moss_reference_plan.js) and the card on MOSS.
// Run: cd frontend && npm run test:pack
import assert from "node:assert/strict";
import { test } from "node:test";

import { flush, installFakeDom } from "./fake_dom.mjs";
import { PanelView } from "../web/ai_studio/panel_view.js";
import { renderReference, referenceBlock } from "../web/ai_studio/reference_view.js";
import { DEFAULT_STATE, PICK_NOTICES, applyStateToPrompt, missingPicks, postPrompt, stageModes, withDefaults } from "../web/ai_studio/studio_logic.js";

installFakeDom();

const MOSS = "moss_image_sft_bf16.safetensors";
const ROLES = { reference_image: "4", anima_ref: "5", krea2_ref: "6", reference_image_2: "9", reference_image_3: "10" };
const REFERENCE_ROLES = ["reference_image", "reference_image_2", "reference_image_3", "anima_ref", "krea2_ref"];

const reference = (changes = {}, moss = {}) => ({ on: true, image: "a.png", ...changes, moss });
const state = (changes, moss) => withDefaults({ unet: MOSS, te: "te", vae: "vae", reference: reference(changes, moss) });

/** The graph as ComfyUI sends it: bypassed nodes are gone and nothing links to them. */
function graph(modes) {
  const load = (role) => ({ class_type: "LoadImage", inputs: { image: "example.png" }, role });
  const nodes = { 4: load("reference_image"), 9: load("reference_image_2"), 10: load("reference_image_3") };
  const inputs = { model: ["1", 0], method: "snapref", file: "" };
  for (const [name, id, role] of [["image", "4", "reference_image"], ["image_2", "9", "reference_image_2"], ["image_3", "10", "reference_image_3"]]) {
    if (modes[role] === 0) inputs[name] = [id, 0];
    else delete nodes[id];
  }
  return { ...nodes, 5: { class_type: "AIStudioAnimaReference", inputs } };
}

function run(changes, moss) {
  const s = state(changes, moss);
  const out = applyStateToPrompt(graph(stageModes(s)), ROLES, s, { rng: () => 0.5 });
  const pictures = [["4", 1], ["9", 2], ["10", 3]].filter(([id]) => out[id]).map(([id]) => out[id].inputs.image);
  return { sent: out[5].inputs, pictures, modes: REFERENCE_ROLES.map((role) => stageModes(s)[role]), missing: missingPicks(s) };
}

test("one character runs as trained, in the graph's own reference node", () => {
  const { sent, pictures, modes, missing } = run();
  assert.deepEqual(modes, [0, 4, 4, 0, 4]);
  assert.deepEqual(pictures, ["a.png"]);
  assert.equal(missing, ""); // no file picked: the node takes the newest one
  assert.deepEqual([sent.method, sent.mode, sent.file, sent.strength, sent.fidelity, sent.background, sent.style_share, sent.two_characters, sent.weight_1],
    ["snapref_moss", "char", "", 1, 1, "auto", 0.5, false, 1]);
});

test("off, or on Anima, the MOSS settings go nowhere", () => {
  assert.equal(stageModes(state({ on: false })).anima_ref, 4);
  const anima = withDefaults({ unet: "anima.safetensors", reference: reference({}, { mode: "mix", strength: 2 }) });
  const out = applyStateToPrompt(graph(stageModes(anima)), ROLES, anima, { rng: () => 0.5 });
  assert.deepEqual([out[5].inputs.method, out[5].inputs.mode, out[5].inputs.strength], ["snapref", "cs", 0]);
  assert.ok(!Object.keys(out[5].inputs).some((name) => name.startsWith("mask_")));
});

test("each picture's transparency goes along, also in a workflow saved without those links", () => {
  const { sent } = run({ image_3: "c.png" });
  assert.deepEqual([sent.mask_1, sent.mask_2, sent.mask_3], [["4", 1], undefined, ["10", 1]]);
});

test("several views of one character carry their weights; a lone picture's dial is the strength", () => {
  const { sent, pictures } = run({ image_2: "b.png", image_3: "c.png" }, { weight_1: 0.8, weight_2: 0.4, weight_3: 1.5 });
  assert.deepEqual(pictures, ["a.png", "b.png", "c.png"]);
  assert.deepEqual([sent.weight_1, sent.weight_2, sent.weight_3], [0.8, 0.4, 1.5]);
  assert.equal(run({}, { weight_1: 0.3 }).sent.weight_1, 1);
});

test("two characters go as a picture each, one side alone as a single picture", () => {
  const two = run({ characters: "two", image_right: "r.png", image_2: "unused.png" }, { weight_2: 0.6 });
  assert.deepEqual([two.pictures, two.sent.two_characters, two.sent.weight_2, two.modes], [["a.png", "r.png"], true, 0.6, [0, 0, 4, 0, 4]]);
  const right = run({ characters: "two", image: "", image_right: "r.png" }, { weight_1: 0.6 });
  assert.deepEqual([right.pictures, right.sent.weight_1, right.missing], [["r.png"], 1, ""]);
});

test("그림체만 sends the style pictures with their weights and parks the characters", () => {
  const { sent, pictures } = run({ characters: "two", image_right: "r.png", style_image_1: "s1.png", style_image_3: "s3.png", style_weight_3: 0.3 },
    { mode: "style_only" });
  assert.deepEqual([pictures, sent.mode, sent.two_characters, sent.weight_1, sent.weight_2], [["s1.png", "s3.png"], "style", false, 1, 0.3]);
  assert.equal(run({}, { mode: "style_only" }).missing, PICK_NOTICES.referenceImage);
  assert.equal(run({ style_image_1: "s.png", style_weight_1: 0 }, { mode: "style_only" }).missing, PICK_NOTICES.referenceStyleWeight);
});

test("Mix puts the characters first and the art styles after them", () => {
  const styles = { style_image_1: "s1.png", style_image_2: "s2.png", style_weight_1: 0.7, style_weight_2: 0.2 };
  const one = run(styles, { mode: "mix", style_share: 0.3 });
  assert.deepEqual([one.pictures, one.sent.mode, one.sent.style_share, one.sent.weight_1, one.sent.weight_2, one.sent.weight_3],
    [["a.png", "s1.png", "s2.png"], "mix", 0.3, 1, 0.7, 0.2]);
  const two = run({ ...styles, characters: "two", image_right: "r.png" }, { mode: "mix", weight_1: 0.9, weight_2: 0.8 });
  assert.deepEqual([two.pictures, two.sent.two_characters, two.sent.weight_1, two.sent.weight_2, two.sent.weight_3],
    [["a.png", "r.png", "s1.png"], true, 0.9, 0.8, 0.7]);
  const gap = run({ ...styles, characters: "two" }, { mode: "mix" }); // the third socket stays the style's
  assert.deepEqual([gap.pictures, gap.sent.weight_3, gap.modes], [["a.png", "s1.png"], 0.7, [0, 4, 0, 0, 4]]);
});

test("a run whose pictures all weigh nothing is stopped", () => {
  assert.equal(run({ image_2: "b.png" }, { weight_1: 0, weight_2: 0 }).missing, PICK_NOTICES.referenceWeight);
  assert.equal(run({ image_2: "b.png" }, { weight_1: 0 }).missing, "");
  assert.equal(run({ image: "" }).missing, PICK_NOTICES.referenceImage);
});

test("the gallery's Hires run reads the reference the same way", () => {
  const s = state({});
  const { prompt } = postPrompt(graph(stageModes(s)), { ...ROLES, post_save: "20", post_image: "21" }, { ...s, image: "x.png" }, "hires", s, { rng: () => 0.5 });
  assert.deepEqual([prompt[5].inputs.method, prompt[5].inputs.mask_1], ["snapref_moss", ["4", 1]]);
});

// ---------------------------------------------------------------------------------------------- the card

const FILES = ["snapref_moss_v4.safetensors", "snapref_moss_v4_fp8.safetensors"];

function card(changes = {}, moss = {}, { hasRole = () => true, mossRefs = FILES } = {}) {
  const s = withDefaults({ unet: MOSS, reference: reference(changes, moss) });
  const node = (name) => ({ url: (value) => `/${name}/${value}`, upload: async () => ({ name: "up.png" }) });
  const view = { set: (mutate) => mutate(s), hasRole, family: "moss", memory: { open: new Set(["reference"]), lists: {} }, rerender() {},
    loras: ["snapref_v3.safetensors"], mossRefs, image: node("one"), image2: node("two"), image3: node("three") };
  return { element: renderReference(s, view), s, draw: () => renderReference(s, view) };
}
const labels = (element) => element.byClass("ais-label").map((label) => label.text);
const notes = (element) => element.byClass("ais-note").map((note) => note.text);
const boxes = (element) => element.byClass("ais-i2i-box").length;
const selects = (element) => element.all((found) => found.tag === "select");

test("the card opens on MOSS with SnapRef Moss's own settings", () => {
  assert.equal(referenceBlock("moss", "ref_adapter", null), "");
  const { element, s } = card();
  assert.deepEqual(labels(element).filter((label) => !["세기"].includes(label)), ["인원", "파일", "모드", "충실도", "배경"]);
  assert.equal(selects(element)[0].value, FILES[0]); // the empty pick shows what runs
  assert.ok(!element.text.includes("고를 것 남음"));
  selects(element)[1].value = "cs";
  selects(element)[1].fire("change");
  assert.deepEqual([s.reference.moss.mode, s.reference.snapref.mode], ["cs", "cs"]);
  assert.equal(DEFAULT_STATE.reference.moss.mode, "char");
});

test("every mode shows only what it reads", () => {
  assert.ok(labels(card({}, { mode: "cs" }).element).includes("그림체 비율"));
  assert.ok(!labels(card({}, { mode: "char" }).element).includes("그림체 비율"));
  const style = card({ style_image_1: "s.png" }, { mode: "style_only" }).element;
  for (const label of ["인원", "배경", "그림체 비율"]) assert.ok(!labels(style).includes(label), label);
  assert.equal(boxes(style), 2); // its picture and the next free slot
  const mix = card({ style_image_1: "s1.png", style_image_2: "s2.png" }, { mode: "mix" }).element;
  assert.equal(boxes(mix), 3);
  assert.equal(mix.byClass("ais-ref-weight").length, 2); // each art style has its own
  assert.ok(labels(mix).includes("그림체 비율"));
});

test("several pictures show a weight each, two people their own boxes", () => {
  assert.ok(!labels(card().element).some((label) => label.startsWith("비중")));
  assert.deepEqual(labels(card({ image_3: "c.png" }).element).filter((label) => label.startsWith("비중")), ["비중 1", "비중 3"]);
  const { element } = card({ characters: "two", image_right: "r.png" });
  assert.deepEqual(labels(element).filter((label) => label.startsWith("비중")), ["비중 1", "비중 2"]);
  assert.equal(element.byClass("ais-ref-side").length, 2);
  assert.ok(notes(element).some((note) => note.includes("좌우")));
  assert.ok(!notes(element).some((note) => note.includes("V3") || note.includes("이전 버전")));
});

test("그림체 outside its two modes stays parked, whatever Anima's card says", () => {
  const { element } = card({ image: "", style_image_1: "s.png", snapref: { mode: "mix" } });
  assert.match(element.byClass("ais-ref-style")[0].className, /dis/);
});

test("the panel lists the adapter files and keeps the switch for the run", async () => {
  const asked = [];
  const ctx = { choices: async (kind, fresh) => { asked.push([kind, fresh]); return { items: kind === "moss_refs" ? FILES : [] }; }, hasRole: () => true,
    engineRoom: { collapsed: () => true, toggle() {} }, i2i: { get: () => "", set() {}, url: () => "", upload: async () => ({}), maskEditor() {} },
    fetchChoices: async () => ({}), reference: { url: () => "" }, reference2: { url: () => "" }, reference3: { url: () => "" } };
  const panel = new PanelView({ value: JSON.stringify({ unet: MOSS, reference: { on: true, image: "a.png" } }) }, ctx);
  await flush();
  assert.deepEqual(panel.choices.moss_refs, FILES);
  assert.equal(panel.getState().reference.on, true);
  panel.extMemory.open.add("reference");
  panel.render();
  assert.ok(labels(panel.element).includes("충실도"));
  await panel.refreshFiles("moss_refs");
  assert.deepEqual(asked.at(-1), ["moss_refs", true]);
});

test("no adapter file and no node say so", () => {
  const { element } = card({}, {}, { mossRefs: [] });
  assert.ok(element.text.includes("고를 것 남음"));
  assert.ok(selects(element)[0].text.includes("models/snapref_moss"));
  globalThis.LiteGraph = { registered_node_types: { SnapRef: {} } };
  try {
    assert.match(referenceBlock("moss", "snapref", null), /SnapRefMossAdvanced/);
  } finally {
    delete globalThis.LiteGraph;
  }
  assert.match(referenceBlock("moss", "snapref", (role) => role !== "anima_ref"), /AI Studio Anima\.json/);
});
