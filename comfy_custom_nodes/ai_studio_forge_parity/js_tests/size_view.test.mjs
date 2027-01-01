// node:test for the size row (pack 1.41.0, web/ai_studio/size_view.js) and the folded 모델 · 샘플링 card, drawn by the real panel.
// Run: cd frontend && npm run test:pack
import assert from "node:assert/strict";
import { test } from "node:test";

import { installFakeDom, mount } from "./fake_dom.mjs";
import { PanelView } from "../web/ai_studio/panel_view.js";

installFakeDom();

function panel(state = {}, choices = {}) {
  const ctx = {
    choices: async (kind) => ({ items: choices[kind] || [] }),
    fetchChoices: async () => ({}),
    engineRoom: { collapsed: () => true, toggle() {} },
    i2i: { get: () => "", set() {}, url: () => "", upload: async () => ({}), maskEditor() {} },
    hasRole: () => true,
  };
  const view = new PanelView({ value: JSON.stringify({ unet: "moss_image_base_bf16.safetensors", ...state }) }, ctx);
  mount(view.element);
  const row = () => view.element.byClass("ais-sizes")[0];
  const buttons = () => row().byClass("ais-size");
  const press = (name) => buttons().find((button) => button.byTag("b")[0].text === name).fire("click");
  const lit = () => buttons().filter((button) => button.attrs["aria-pressed"] === "true").map((button) => button.byTag("b")[0].text);
  const size = () => [view.state.width, view.state.height];
  const boxes = () => row().byTag("input").map((box) => box.value);
  return { view, row, buttons, press, lit, size, boxes };
}

test("1MP, 1.5MP and 2MP with their sizes, then the ratios; what the size is now is lit", () => {
  const { buttons, lit, boxes } = panel({ width: 1536, height: 2048 });
  assert.deepEqual(buttons().map((button) => button.text), ["1MP1024×1024", "1.5MP1536×1536", "2MP2048×2048", "3:4", "2:3"]);
  assert.deepEqual(lit(), ["2MP", "3:4"]);
  assert.deepEqual(boxes(), ["1536", "2048", "1"]);
});

test("a preset is its square at once, a ratio the long side with a shorter one, without a redraw of the panel", () => {
  const { view, press, lit, size, boxes, row } = panel({ width: 1536, height: 2048 });
  const before = row();
  press("1MP");
  assert.deepEqual([size(), lit(), boxes()], [[1024, 1024], ["1MP"], ["1024", "1024", "1"]]);
  press("1.5MP");
  assert.deepEqual(size(), [1536, 1536]);
  press("2:3");
  assert.deepEqual([size(), lit()], [[1024, 1536], ["1.5MP", "2:3"]]);
  press("2MP");
  assert.deepEqual(size(), [2048, 2048]);
  assert.equal(row(), before);
  assert.equal(JSON.parse(view.widget.value).width, 2048);
});

test("a typed size and ⇅ move the lights, and the other way round", () => {
  const { row, lit, size, boxes, press } = panel({ width: 1024, height: 1024 });
  const [width] = row().byTag("input");
  width.value = "1216";
  width.fire("change", { target: width });
  assert.deepEqual([size(), lit()], [[1216, 1024], []]);
  press("3:4");
  assert.deepEqual(size(), [1216, 912]); // wide stays wide
  row().byTag("button").find((button) => button.text === "⇅").fire("click");
  assert.deepEqual([size(), boxes().slice(0, 2)], [[912, 1216], ["912", "1216"]]);
});

test("the row is the size of the next run: on the i2i tab the i2i size, whose card has no size of its own any more", () => {
  const { view, press, row } = panel({ tab: "i2i", width: 2048, height: 2048, i2i: { width: 832, height: 1216 } });
  assert.match(row().text, /^크기 · i2i/);
  press("1MP");
  assert.deepEqual([view.state.i2i.width, view.state.width], [1024, 2048]);
  const labels = view.element.byClass("ais-grid-i2i")[0].byClass("ais-label").map((label) => label.text);
  assert.equal(labels.includes("크기"), false);
  assert.ok(labels.includes("디노이즈"));
  view.showI2i("a.png", "img2img", { width: 1000, height: 700 });
  assert.deepEqual(view.element.byClass("ais-sizes")[0].byTag("input").map((box) => box.value).slice(0, 2), ["1008", "704"]);
});

test("the size follows other writers of the state too", () => {
  const { view, lit } = panel({ width: 1024, height: 1024 });
  view.set((s) => { s.width = 2048; s.height = 2048; });
  assert.deepEqual(lit(), ["2MP"]);
});

// ------------------------------------------------------------------------------------------- 모델 · 샘플링

test("the 모델 · 샘플링 card is one line until it is opened, and stays open over a redraw", () => {
  const { view } = panel({ steps: 50, te: "qwen.safetensors", vae: "moss_vae.safetensors" });
  const head = () => view.element.byClass("ais-model")[0];
  assert.match(head().byClass("ais-fold-sum")[0].text, /^base bf16 · .*50스텝/);
  assert.equal(head().byTag("select").length, 0);
  head().byClass("ais-fold")[0].fire("click");
  assert.ok(head().byTag("select").length > 3);
  assert.equal(head().byClass("ais-fold-sum").length, 0);
  view.set((s) => { s.steps = 30; }, true);
  assert.ok(head().byTag("select").length > 3);
  head().byClass("ais-fold")[0].fire("click");
  assert.match(head().byClass("ais-fold-sum")[0].text, /30스텝/);
});

test("the folded line follows an edit made elsewhere, and a missing file stands out", async () => {
  const { view } = panel({ unet: "gone_moss.safetensors", te: "qwen.safetensors", vae: "moss_vae.safetensors" }, { unets: ["other_moss.safetensors"] });
  await new Promise((done) => setTimeout(done, 0));
  const sum = () => view.element.byClass("ais-model")[0].byClass("ais-fold-sum")[0];
  assert.equal(sum().byClass("bad")[0].text, "체크포인트 없음: gone_moss");
  view.setSeed(77);
  assert.match(sum().text, /시드 77$/);
});
