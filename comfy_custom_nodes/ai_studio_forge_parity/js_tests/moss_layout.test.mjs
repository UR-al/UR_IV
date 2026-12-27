// node:test for the studio's MOSS-Image layout boxes (pack 1.34.0): moss_layout_plan.js, the 배치 박스 card, the run.
// Run: cd frontend && npm run test:pack
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { installFakeDom, mount } from "./fake_dom.mjs";
import { extMemory } from "../web/ai_studio/ext_view.js";
import { boxAt, drawnBox, effectiveBoxes, freeBox, handleAt, layoutRequest, mossLayoutText, movedBox, normalizeMossLayout, readMossLayout, resizedBox } from "../web/ai_studio/moss_layout_plan.js";
import { renderMossLayout } from "../web/ai_studio/moss_layout_view.js";
import { PanelView } from "../web/ai_studio/panel_view.js";
import { NOTICES, RunController } from "../web/ai_studio/run_controller.js";
import { applyStateToPrompt, hasPromptWeights, mayHaveWildcards, postRunState, recordFromParameters, withDefaults } from "../web/ai_studio/studio_logic.js";

installFakeDom();
const golden = JSON.parse(readFileSync(new URL("./fixtures/studio_logic_golden.json", import.meta.url), "utf-8"));
const MOSS = "moss_image_base_bf16.safetensors";
const box = (over = {}) => ({ kind: "character", x0: 100, y0: 0, x1: 500, y1: 1000, desc: "a man", text: "", colors: [], ...over });
const NO_SCENE = { meta: "", canvas: "", colors: [] };
const sides = ({ x0, y0, x1, y1 }) => [x0, y0, x1, y1];

test("the boxes are cleaned, chosen and written as the planner does (golden)", () => {
  for (const { moss_layout, expected } of golden.moss_layout_normalize) {
    assert.deepEqual(normalizeMossLayout(moss_layout), expected, JSON.stringify(moss_layout));
    assert.deepEqual(withDefaults({ moss_layout }).moss_layout, expected, JSON.stringify(moss_layout));
  }
  for (const { state, boxes, infotext } of golden.moss_layout_boxes) {
    const s = withDefaults(state);
    const used = effectiveBoxes(s.moss_layout, s.unet.startsWith("moss") ? "moss" : "anima");
    assert.deepEqual(used, boxes);
    assert.equal(mossLayoutText(used, s.moss_layout), infotext["MOSS layout"] ?? "");
  }
});

test("the prompt node gets the boxes with the size of the picture, and nothing without them", () => {
  const inputs = (state) => applyStateToPrompt({ 3: { inputs: { layout: "" } }, 4: { inputs: {} } }, { pos_encode: "3", neg_encode: "4" }, withDefaults({ unet: MOSS, ...state }), { rng: () => 0.5 });
  const on = { width: 832, height: 1210, moss_layout: { on: true, boxes: [box(), box({ desc: "" })] } };
  assert.deepEqual(JSON.parse(inputs(on)[3].inputs.layout), { width: 832, height: 1216, boxes: [box()] }); // the latent's own 16 grid
  assert.equal("layout" in inputs(on)[4].inputs, false);
  const scene = { ...on, moss_layout: { ...on.moss_layout, meta: " poster, ", canvas: "single" } };
  assert.deepEqual(JSON.parse(inputs(scene)[3].inputs.layout), { width: 832, height: 1216, boxes: [box()], meta: "poster", canvas: "single" });
  assert.equal(JSON.parse(inputs({ ...on, tab: "i2i", i2i: { width: 1024, height: 512 } })[3].inputs.layout).width, 1024);
  for (const off of [{}, { moss_layout: { on: false, boxes: [box()] } }, { ...on, unet: "anima.safetensors" }]) assert.equal(inputs(off)[3].inputs.layout, "");
  assert.equal(layoutRequest([], { width: 1, height: 1 }), "");
});

test("an image's text brings its boxes back for the same seed; an image without them is run without", () => {
  const boxes = [box({ desc: 'red, "tall": man' }), box({ kind: "text", desc: "", text: "A\nB", colors: ["#112233"] })];
  const text = `two men\nSteps: 30, Seed: 5, Size: 832x1216, MOSS layout: ${JSON.stringify(mossLayoutText(boxes))}, Version: x`;
  assert.deepEqual(recordFromParameters(text).moss_layout, { on: true, boxes, ...NO_SCENE });
  const panel = { unet: MOSS, moss_layout: { on: true, boxes: [box({ desc: "other" })], meta: "other" } };
  assert.deepEqual(postRunState(recordFromParameters(text), panel, null).moss_layout, { on: true, boxes, ...NO_SCENE });
  assert.equal(postRunState(recordFromParameters("two men\nSteps: 30, Seed: 5"), panel, null).moss_layout.on, false);
  assert.deepEqual(readMossLayout({ "MOSS layout": "[broken" }), { on: false, boxes: [], ...NO_SCENE });
  const scene = { meta: "poster, flat", canvas: "collage", colors: ["#abcdef"] };
  assert.deepEqual(readMossLayout({ "MOSS layout": mossLayoutText(boxes, scene) }), { on: true, boxes, ...scene });
});

test("the words of a box count as prompt words", () => {
  const state = (desc, on = true) => ({ unet: MOSS, moss_layout: { on, boxes: [box({ desc })] } });
  assert.deepEqual([mayHaveWildcards(state("{a|b}")), mayHaveWildcards(state("{a|b}", false)), mayHaveWildcards(state("a"))], [true, false, false]);
  assert.deepEqual([hasPromptWeights(state("(a:1.2)")), hasPromptWeights(state("(a:1.2)", false))], [true, false]);
  const warnings = (moss_layout) => new RunController({ api: { addEventListener() {} } }).stateWarnings(withDefaults({ unet: MOSS, moss_layout }));
  assert.deepEqual(warnings({ on: true, boxes: [box()] }), []);
  assert.deepEqual(warnings({ on: true, boxes: [box(), box({ desc: "" })] }), [NOTICES.layoutEmpty]);
  assert.deepEqual(warnings({ on: false, boxes: [box({ desc: "" })] }), []);
  assert.deepEqual(warnings({ on: true, boxes: [box({ desc: "a <lora:x:1>" })] }), [NOTICES.layoutLora]);
});

// ---------------------------------------------------------------------------------------------------- the geometry

test("a box is drawn from any corner, and a click draws none", () => {
  assert.deepEqual(sides(drawnBox("object", { x: 600, y: 700 }, { x: 200, y: 300 })), [200, 300, 600, 700]);
  assert.deepEqual(sides(drawnBox("object", { x: -40, y: 5 }, { x: 1300, y: 995 })), [0, 0, 1000, 1000]); // the edges catch it
  assert.equal(drawnBox("object", { x: 300, y: 300 }, { x: 305, y: 700 }), null);
});

test("a moved box keeps its size inside the picture and catches the edges and the middle", () => {
  assert.deepEqual(sides(movedBox(box(), 900, 50)), [600, 0, 1000, 1000]);
  assert.deepEqual(sides(movedBox(box({ y1: 400 }), -95, 200)), [0, 200, 400, 600]);
  assert.deepEqual(sides(movedBox(box({ y1: 400 }), 195, 200)), [300, 200, 700, 600]); // its middle on the picture's middle
  assert.deepEqual(sides(movedBox(box({ y1: 400 }), 195, 200, false)), [295, 200, 695, 600]); // the arrow keys go where they say
});

test("a resized box keeps a smallest size and never turns over", () => {
  assert.deepEqual(sides(resizedBox(box(), "se", { x: 700, y: 600 })), [100, 0, 700, 600]);
  assert.deepEqual(sides(resizedBox(box(), "w", { x: 900, y: 600 })), [480, 0, 500, 1000]);
  assert.deepEqual(sides(resizedBox(box({ y0: 300 }), "n", { x: 0, y: 4 })), [100, 0, 500, 1000]);
});

test("a press finds the picked box first, then the one in front", () => {
  const boxes = [box({ x0: 0, x1: 1000 }), box({ x0: 200, x1: 600 })];
  assert.deepEqual([boxAt(boxes, { x: 300, y: 5 }, -1), boxAt(boxes, { x: 300, y: 5 }, 0), boxAt(boxes, { x: 900, y: 5 }, 1), boxAt([boxes[1]], { x: 900, y: 5 }, 0)], [1, 0, 0, -1]);
  const near = { x: 12, y: 12 };
  assert.deepEqual([handleAt(boxes[1], { x: 605, y: 995 }, near), handleAt(boxes[1], { x: 195, y: 500 }, near), handleAt(boxes[1], { x: 400, y: 500 }, near)], ["se", "w", ""]);
});

test("a box from a button takes the emptiest place", () => {
  const first = freeBox("character", []);
  const second = freeBox("character", [first]);
  assert.notDeepEqual(sides(first), sides(second));
  assert.deepEqual([first.kind, first.desc, freeBox("text", []).kind], ["character", "", "text"]);
});

// ---------------------------------------------------------------------------------------------------- the card

function card(over = {}, options = {}) {
  const s = withDefaults({ unet: MOSS, moss_layout: { on: true, boxes: [box(), box({ kind: "text", x0: 600, x1: 900, y0: 100, y1: 200, desc: "", text: "HI" })] }, ...over });
  const memory = extMemory();
  memory.open.add("moss_layout");
  const view = { family: "moss", memory, set: (write, rerender) => { write(s); if (rerender) draw(); }, rerender: () => draw(), ...options };
  const root = mount(document.createElement("div"));
  const draw = () => {
    root.replaceChildren(renderMossLayout(s, view));
    const stage = root.querySelector(".ais-lay-stage");
    if (stage) stage.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 1000 });
  };
  draw();
  const at = (x, y, more = {}) => ({ button: 0, pointerId: 1, clientX: x, clientY: y, ...more });
  const stage = () => root.querySelector(".ais-lay-stage");
  const drag = (from, to, more) => { stage().fire("pointerdown", at(...from, more)); stage().fire("pointermove", at(...to, more)); stage().fire("pointerup", at(...to, more)); };
  const button = (text) => root.byTag("button").find((item) => item.text === text);
  return { s, root, memory, stage, drag, button, at, boxes: () => s.moss_layout.boxes };
}

test("a drag on the empty picture draws a box, picks it and asks for its words", () => {
  const ui = card();
  ui.drag([600, 400], [900, 800]);
  assert.equal(ui.boxes().length, 3);
  assert.deepEqual(sides(ui.boxes()[2]), [600, 400, 900, 800]);
  assert.equal(ui.memory.mossLayout.selected, 2);
  ui.drag([950, 950], [955, 955]); // a click beside the boxes lets go
  assert.deepEqual([ui.boxes().length, ui.memory.mossLayout.selected], [3, -1]);
  ui.drag([200, 200], [400, 400], { shiftKey: true }); // over another box
  assert.equal(ui.boxes().length, 4);
});

test("a box is picked, moved and resized on the picture", () => {
  const ui = card();
  ui.drag([300, 500], [350, 500]);
  assert.deepEqual(sides(ui.boxes()[0]), [150, 0, 550, 1000]);
  ui.drag([550, 500], [700, 500]); // its right edge
  assert.deepEqual(sides(ui.boxes()[0]), [150, 0, 700, 1000]);
  const stopped = ui.stage().fire("pointerdown", ui.at(300, 500));
  assert.equal(stopped.stopped, true); // or the graph under the panel would be dragged
  ui.stage().fire("pointercancel", ui.at(0, 0));
  assert.deepEqual(sides(ui.boxes()[0]), [150, 0, 700, 1000]);
});

test("the keys move and delete the picked box only", () => {
  const ui = card();
  ui.stage().fire("keydown", { key: "Delete" });
  assert.equal(ui.boxes().length, 2);
  ui.memory.mossLayout.selected = 0;
  assert.equal(ui.stage().fire("keydown", { key: "ArrowRight" }).stopped, true);
  assert.deepEqual(sides(ui.boxes()[0]), [110, 0, 510, 1000]);
  ui.stage().fire("keydown", { key: "Delete" });
  assert.deepEqual([ui.boxes().length, ui.boxes()[0].kind, ui.memory.mossLayout.selected], [1, "text", -1]);
});

test("the fields write into the picked box, and typing draws nothing again", () => {
  const ui = card();
  ui.root.byClass("ais-lay-item")[1].fire("click");
  const [letters, words] = ui.root.byTag("textarea");
  letters.value = "BYE";
  letters.fire("input");
  words.value = "red letters";
  words.fire("input");
  assert.deepEqual([ui.boxes()[1].text, ui.boxes()[1].desc], ["BYE", "red letters"]);
  assert.ok(ui.root.contains(words)); // still the same box to type in
  assert.ok(ui.stage().text.includes("BYE"));
  ui.button("물체").fire("click");
  assert.equal(ui.boxes()[1].kind, "object");
  assert.equal(ui.root.byTag("textarea").length, 1); // no letters any more
  ui.button("뒤로").fire("click");
  assert.deepEqual([ui.boxes()[0].desc, ui.memory.mossLayout.selected], ["red letters", 0]);
  ui.button("+ 색").fire("click");
  assert.equal(ui.boxes()[0].colors.length, 1);
  ui.button("박스 지우기").fire("click");
  assert.equal(ui.boxes().length, 1);
});

test("the line says how many boxes go, the picture has the size's shape, another family greys it", () => {
  const name = (ui) => ui.root.byClass("ais-ext-name")[0].text;
  assert.equal(name(card()), "배치 박스 · 2개");
  assert.equal(name(card({ moss_layout: { on: true, boxes: [box({ desc: "" })] } })), "배치 박스 · 설명 있는 박스 없음");
  const wide = card({ width: 1536, height: 768 }).stage().style.cssText;
  const [, width, height] = /width: ?([\d.]+)px; ?height: ?([\d.]+)px/.exec(wide);
  assert.ok(Math.abs(width / height - 2) < 0.02, wide);
  const other = card({}, { family: "anima" });
  assert.equal(other.root.byClass("ais-lay-stage").length, 0);
  assert.match(other.root.byClass("ais-pill")[0].getAttribute("title"), /MOSS/);
});

test("a long list is scrolled to the picked box's line", async () => {
  const ui = card({ moss_layout: { on: true, boxes: Array.from({ length: 9 }, () => box()) } });
  ui.root.byClass("ais-lay-item")[8].fire("click");
  const list = ui.root.byClass("ais-lay-list")[0];
  Object.assign(list, { offsetTop: 40, clientHeight: 160 });
  Object.assign(ui.root.byClass("ais-lay-item")[8], { offsetTop: 40 + 8 * 27, offsetHeight: 24 });
  await null;
  assert.equal(list.scrollTop, 8 * 27 + 24 - 160);
});

test("the picked gallery image lies under the boxes on demand", () => {
  const ui = card({}, { picture: () => "/view?a=1" });
  assert.ok(!/view\?a/.test(ui.stage().style.cssText));
  ui.button("결과 깔기").fire("click");
  assert.match(ui.stage().style.cssText, /view\?a=1/);
  ui.button("결과 빼기").fire("click");
  assert.ok(!/view\?a/.test(ui.stage().style.cssText));
});

test("the panel shows the card and keeps its boxes on another checkpoint", () => {
  const ctx = { choices: async () => ({ items: [] }), hasRole: () => true, engineRoom: { collapsed: () => true, toggle() {} }, fetchChoices: async () => ({}),
    i2i: { get: () => "", set() {}, url: () => "", upload: async () => ({}), maskEditor() {} } };
  const panel = (unet) => new PanelView({ value: JSON.stringify({ unet, moss_layout: { on: true, boxes: [box()] } }) }, ctx);
  assert.ok(panel(MOSS).element.byClass("ais-ext-name").some((name) => name.text === "배치 박스 · 1개"));
  assert.deepEqual(panel("anima.safetensors").getState().moss_layout.boxes, [box()]);
});
