// node:test for the layout card's JSON (pack 1.36.0): moss_layout_json.js and the card's JSON part.
// Run: cd frontend && npm run test:pack
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { installFakeDom, mount } from "./fake_dom.mjs";
import { extMemory } from "../web/ai_studio/ext_view.js";
import { draftJson, jsonText, layoutJson, readLayoutJson } from "../web/ai_studio/moss_layout_json.js";
import { normalizeMossLayout } from "../web/ai_studio/moss_layout_plan.js";
import { renderMossLayout } from "../web/ai_studio/moss_layout_view.js";
import { withDefaults } from "../web/ai_studio/studio_logic.js";

installFakeDom();
const golden = JSON.parse(readFileSync(new URL("./fixtures/studio_logic_golden.json", import.meta.url), "utf-8"));
const MOSS = "moss_image_base_bf16.safetensors";
const SIZE = { width: 832, height: 1216 };
const box = (over = {}) => ({ kind: "character", x0: 100, y0: 0, x1: 500, y1: 1000, desc: "a man", text: "", colors: [], ...over });
const layout = (boxes, scene = {}) => normalizeMossLayout({ on: true, boxes, ...scene });
const sides = ({ x0, y0, x1, y1 }) => [x0, y0, x1, y1];

test("the JSON is the one a run sends (golden)", () => {
  for (const { caption, layout: given, width, height, json } of golden.moss_layout_json) {
    const made = layoutJson(caption, layout(given.boxes, given), { width, height });
    assert.equal(JSON.stringify(made), JSON.stringify(json)); // the order of the keys as well
    assert.deepEqual(JSON.parse(jsonText(made)), json);
  }
});

test("what was written comes back, from the model's JSON and from the draft with its size", () => {
  const given = layout([box({ desc: "wang (arknights), (red:1.2)".replace("(ark", "\\(ark").replace("ts)", "ts\\)") }), box({ kind: "text", x0: 333, y0: 41, x1: 667, y1: 127, desc: "", text: "A\nB (c)", colors: ["#112233"] })],
    { meta: "poster, flat", canvas: "collage", colors: ["#abcdef"] });
  for (const make of [layoutJson, draftJson]) {
    const back = readLayoutJson(jsonText(make("two \\(big\\) men <lora:x:1>", given, SIZE)), SIZE);
    assert.deepEqual(back.layout, given, make.name);
    assert.equal(back.caption, "two \\(big\\) men");
    assert.deepEqual(back.notes, []);
    assert.deepEqual(back.size, make === draftJson ? SIZE : null);
  }
  const draft = draftJson("a", given, SIZE);
  assert.deepEqual([draft.width, draft.height, draft.bbox_coord_space, draft.bbox_format], [832, 1216, "abs", "xyxy"]);
  assert.deepEqual(readLayoutJson(JSON.stringify(draft), { width: 1216, height: 832 }).layout.boxes, given.boxes); // its own size counts
});

test("the guide's example, a builder's file around it, and an answer with words around the JSON are read", () => {
  const guide = { summary: { meta: ["poster"], canvas: "single", caption: "A poster" }, items: [
    { label: "text", caption: "Title", text: "EXPLORE", bbox: [-416, -384, -288, 384] }, { label: "object", caption: "A mountain", bbox: [-192, -288, 384, 288] }],
  bbox_coord_space: "abs_centralized", bbox_format: "yxyx" };
  const size = { width: 1024, height: 1024 };
  const plain = readLayoutJson(JSON.stringify(guide), size);
  assert.deepEqual(plain.layout.boxes.map(sides), [[125, 94, 875, 218], [219, 313, 781, 875]]);
  assert.deepEqual([plain.layout.meta, plain.layout.canvas, plain.caption], ["poster", "single", "A poster"]);
  const task = readLayoutJson(JSON.stringify({ task_name: "x", width: 1024, height: 576, steps: 30, layout_json: { ...guide, items: guide.items.slice(1) } }), SIZE);
  assert.deepEqual([task.size, sides(task.layout.boxes[0])], [{ width: 1024, height: 576 }, [219, 167, 781, 1000]]);
  assert.match(task.notes.join(), /밖/); // 384 below the middle of a picture 576 high
  assert.match(task.notes.join(), /steps/);
  assert.deepEqual(readLayoutJson(`Here it is:\n\`\`\`json\n${JSON.stringify(guide)}\n\`\`\`\nEnjoy`, size).layout, plain.layout);
  assert.equal(readLayoutJson(String.raw`{"summary":{"caption":"wang \(arknights\)"},"items":[]}`, size).caption, String.raw`wang \(arknights\)`); // as ComfyUI is given it
});

test("what the card cannot keep is said, not dropped in silence", () => {
  const json = { summary: { caption: "x", canvas: "wide", style: "y", palette: ["#abc", "dark green"] }, items: [
    { label: "person", caption: "a man", tags: ["tall", "red hair"], bbox: [0, 0, 100, 100], children: [] }, { label: "object", caption: "no place" }], camera: 1 };
  const { layout: got, notes } = readLayoutJson(JSON.stringify(json), SIZE);
  assert.deepEqual([got.canvas, got.colors, got.boxes.length], ["", ["#aabbcc"], 2]);
  assert.deepEqual([got.boxes[0].kind, got.boxes[0].desc], ["object", "a man, tall, red hair"]);
  for (const word of [/person/, /자리가 없/, /색/, /wide/, /children/, /style/, /camera/]) assert.match(notes.join("\n"), word);
  const many = { summary: { caption: "" }, items: Array.from({ length: 60 }, () => ({ label: "object", caption: "a", bbox: [0, 0, 9, 9] })) };
  assert.match(readLayoutJson(JSON.stringify(many), SIZE).notes.join(), /60/);
});

test("what is no layout is refused with its reason", () => {
  for (const [text, why] of [["", /JSON/], ["a man", /JSON/], ['{"summary": }', /JSON/], ['{"a":1}', /summary/], ['{"summary":{"caption":"a"},"items":[],"bbox_coord_space":"relative"}', /relative/]]) {
    assert.throws(() => readLayoutJson(text, SIZE), why, text);
  }
});

// ---------------------------------------------------------------------------------------------------- the card

function card(over = {}) {
  const s = withDefaults({ unet: MOSS, prompt: "two men", prompt_artist: "ena", ...SIZE, moss_layout: { on: true, boxes: [box()] }, ...over });
  const memory = extMemory();
  memory.open.add("moss_layout");
  const view = { family: "moss", memory, set: (write, rerender) => { write(s); if (rerender) draw(); else memory.mossLayoutRefresh?.(); }, rerender: () => draw() };
  const root = mount(document.createElement("div"));
  const draw = () => root.replaceChildren(renderMossLayout(s, view));
  draw();
  const button = (text) => root.byTag("button").find((item) => item.text === text);
  const area = () => root.byClass("ais-lay-json-text")[0];
  const type = (text) => { area().value = text; area().fire("input"); };
  return { s, root, memory, view, button, area, type, said: () => root.byClass("ais-lay-json-said")[0].text };
}

const OTHER = JSON.stringify(draftJson("a red room", layout([box({ kind: "object", desc: "a chair" }), box({ desc: "a cat" })], { meta: "photo" }), { width: 1024, height: 1024 }));

test("the card shows the JSON of the run and follows the boxes", () => {
  const ui = card();
  assert.equal(ui.area(), undefined);
  ui.button("JSON 열기").fire("click");
  assert.deepEqual(JSON.parse(ui.area().value), layoutJson("ena, two men", ui.s.moss_layout, SIZE));
  ui.view.set((s) => { s.moss_layout.boxes[0].desc = "a boy"; }, false);
  assert.equal(JSON.parse(ui.area().value).items[0].caption, "a boy");
  ui.button("JSON 닫기").fire("click");
  assert.equal(ui.area(), undefined);
});

test("a pasted JSON goes in on demand, with the prompt and the size only when asked, and can be taken back", () => {
  const ui = card();
  ui.button("JSON 열기").fire("click");
  assert.equal(ui.button("카드에 넣기").disabled, true);
  ui.type(OTHER);
  assert.equal(ui.s.moss_layout.boxes[0].desc, "a man"); // nothing yet
  assert.match(ui.said(), /박스 2개.*1024x1024/);
  ui.button("카드에 넣기").fire("click");
  assert.deepEqual([ui.s.moss_layout.boxes.map(({ desc }) => desc), ui.s.moss_layout.meta, ui.s.moss_layout.on], [["a chair", "a cat"], "photo", true]);
  assert.deepEqual([ui.s.prompt, ui.s.width], ["two men", 832]);
  assert.deepEqual(JSON.parse(ui.area().value).items.length, 2); // the box shows the card's own again
  ui.button("넣기 전으로").fire("click");
  assert.deepEqual([ui.s.moss_layout.boxes.length, ui.s.moss_layout.meta], [1, ""]);
  ui.type(OTHER);
  ui.button("프롬프트도").fire("click");
  ui.button("크기도").fire("click");
  assert.equal(ui.area().value, OTHER); // the switches do not lose what was pasted
  ui.button("카드에 넣기").fire("click");
  assert.deepEqual([ui.s.prompt, ui.s.prompt_artist, ui.s.width, ui.s.height], ["a red room", "ena", 1024, 1024]);
  ui.button("넣기 전으로").fire("click");
  assert.deepEqual([ui.s.prompt, ui.s.width, ui.s.height], ["two men", 832, 1216]);
});

test("a broken JSON says why and cannot go in; the card's own caption does not double the prompt", () => {
  const ui = card();
  ui.button("JSON 열기").fire("click");
  const own = ui.area().value;
  ui.type("{broken");
  assert.match(ui.said(), /JSON/);
  assert.equal(ui.button("카드에 넣기").disabled, true);
  ui.type(own.replace("a man", "a boy"));
  ui.button("프롬프트도").fire("click");
  ui.button("카드에 넣기").fire("click");
  assert.deepEqual([ui.s.moss_layout.boxes[0].desc, ui.s.prompt], ["a boy", "two men"]); // "ena" is still in its own box
});

test("a JSON file is opened, by the button or dropped, and ComfyUI does not take the drop for a workflow", async () => {
  const ui = card();
  ui.button("JSON 열기").fire("click");
  const file = { name: "x.json", size: OTHER.length, text: async () => OTHER };
  const input = ui.root.byTag("input").find((item) => item.getAttribute("type") === "file");
  input.files = [file];
  input.fire("change");
  await new Promise(setImmediate);
  assert.equal(ui.area().value, OTHER);
  ui.type("");
  const event = ui.area().fire("drop", { dataTransfer: { files: [file] } });
  assert.deepEqual([event.stopped, event.defaultPrevented], [true, true]);
  await new Promise(setImmediate);
  assert.equal(ui.area().value, OTHER);
});

test("the whole picture's kind, tags and colours are set on the card", () => {
  const ui = card();
  const labelled = (tag, label) => ui.root.byTag(tag).find((item) => item.getAttribute("aria-label") === label);
  const canvas = labelled("select", "그림 구성");
  canvas.value = "multi_panel";
  canvas.fire("change");
  const meta = labelled("input", "매체·장르");
  meta.value = "comic page";
  meta.fire("input");
  ui.button("+ 전체 색").fire("click");
  assert.deepEqual([ui.s.moss_layout.canvas, ui.s.moss_layout.meta, ui.s.moss_layout.colors.length], ["multi_panel", "comic page", 1]);
});
