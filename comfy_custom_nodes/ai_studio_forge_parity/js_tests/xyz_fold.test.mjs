// node:test for the X/Y/Z panel's folds and its head (pack 1.41.0): how many pictures and how long at the top, a LoRA a line,
// the settings and the options as one line each. Run: cd frontend && npm run test:pack
import assert from "node:assert/strict";
import { test } from "node:test";

import { installFakeDom, mount } from "./fake_dom.mjs";
import { epochsText, setsText } from "../web/ai_studio/xyz_lora_sets.js";
import { newLoraBlock } from "../web/ai_studio/xyz_lora_view.js";
import { XyzView } from "../web/ai_studio/xyz_view.js";

const FILES = ["moss\\ena-000001.safetensors", "moss\\ena-000002.safetensors", "moss\\ena-000003.safetensors", "moss\\ena-000004.safetensors", "moss\\ena-000005.safetensors", "moss\\ena.safetensors",
  "moss\\dune-000001.safetensors", "moss\\dune.safetensors", "moss\\solo.safetensors"];
const row = (lora, epochs = null, more = {}) => ({ lora, epochs, own: "", trigger: "", ...more });
const block = (...rows) => ({ ...newLoraBlock("ena"), rows: [row("ena"), ...rows] });
const LORA = (...rows) => ({ axis: "lora", text: "", lora: block(...rows) });
const cells = (count, batch = 1) => Array.from({ length: count }, (_, ix) => ({ ix, iy: 0, iz: 0, state: { batch } }));
const PLAN = { errors: [], cells: cells(3), labels: { x: ["a", "b", "c"], y: [""], z: [""] } };

function xyz(axes, { on = true, answer = PLAN, ...extra } = {}, t = null) {
  t?.mock.timers.enable({ apis: ["setTimeout"] });
  installFakeDom();
  const made = { answer, told: 0, asked: 0 };
  const view = new XyzView({ value: JSON.stringify({ on, axes }) }, {
    choices: async (kind) => ({ items: kind === "loras" ? FILES : [] }),
    plan: async () => { made.asked += 1; return made.answer; },
    getState: () => ({ prompt: "<lora:ena:1>, 1boy" }),
    seconds: () => 100,
    costChanged: () => { made.told += 1; },
    ...extra,
  });
  mount(view.element);
  const settle = async () => {
    t?.mock.timers.tick(1000);
    for (let i = 0; i < 6; i++) await Promise.resolve();
  };
  const one = (name) => view.element.byClass(name)[0];
  const button = (text, root = view.element) => root.byTag("button").find((item) => item.textContent === text);
  const rows = () => view.element.byClass("ais-lx-row");
  const line = (index) => { const head = rows()[index].byClass("ais-fold")[0]; return ["ais-lx-badge", "ais-lx-name", "ais-lx-picks"].map((name) => head.byClass(name)[0].textContent); };
  const unfold = (index) => rows()[index].byClass("ais-fold")[0].fire("click");
  const opened = () => rows().map((item) => item.byClass("ais-lx-epochs").length);
  return Object.assign(made, { view, settle, one, button, rows, line, unfold, opened });
}

// ------------------------------------------------------------------------------------------- the head

test("the head says how many pictures the plot has and how long they take; the panel is told", async (t) => {
  const made = xyz([{ axis: "steps", text: "1-3" }], {}, t);
  assert.equal(made.view.cost().count, null); // not planned yet
  await made.settle();
  assert.equal(made.one("ais-xyz-cost").textContent, "3장 · 약 5분");
  assert.deepEqual(made.view.cost(), { count: 3, seconds: 300, plot: true });
  assert.ok(made.told > 0);
  made.answer = { ...PLAN, cells: cells(3, 2) };
  made.view.refreshEstimate();
  await made.settle();
  assert.equal(made.view.cost().count, 6); // 장수 2
});

test("a plot that cannot run says 0 in red and why right under the head; the reason is said once", async (t) => {
  const made = xyz([LORA()], { answer: { errors: ["LoRA 축: 비교할 에폭을 하나 이상 고르세요"], labels: {} } }, t);
  await made.settle();
  const cost = made.one("ais-xyz-cost");
  assert.deepEqual([cost.textContent, cost.classList.contains("bad")], ["0장", true]);
  const [head, why] = made.view.element.children;
  assert.ok(head.classList.contains("ais-xh"));
  assert.match(why.textContent, /에폭을 하나 이상/);
  assert.equal(made.view.element.textContent.split("에폭을 하나 이상").length, 2);
  assert.deepEqual(made.view.cost(), { count: 0, seconds: null, plot: true });
  made.one("ais-xh").byClass("ais-pill")[0].fire("click"); // off
  assert.equal(made.one("ais-xyz-cost").textContent, "한 장씩");
  assert.equal(made.view.cost(), null);
  assert.equal(why.hidden || made.view.element.children[1].hidden, true);
});

test("without a known time the head has the count alone, until a run was timed", async (t) => {
  let known = null;
  const made = xyz([{ axis: "steps", text: "1-3" }], { seconds: () => known }, t);
  await made.settle();
  assert.equal(made.one("ais-xyz-cost").textContent, "3장");
  assert.equal(made.view.cost().seconds, null);
  known = 200;
  made.view.onStudioEvent("running", { running: false });
  assert.equal(made.one("ais-xyz-cost").textContent, "3장 · 약 10분");
});

// ------------------------------------------------------------------------------------------- axes

test("an empty axis is one line, and 축 바꾸기 is there once Y or Z is used", async () => {
  const made = xyz([{ axis: "steps", text: "20" }], { on: false });
  const axes = made.view.element.byClass("ais-ax");
  assert.deepEqual(axes.map((axis) => axis.byTag("textarea").length), [1, 0, 0]);
  assert.equal(made.one("ais-swaps"), undefined);
  const type = axes[1].byTag("select")[0];
  type.value = "cfg";
  type.fire("change");
  assert.ok(made.one("ais-swaps"));
});

test("the options are one line that says what is on, until it is opened", () => {
  const made = xyz([{ axis: "steps", text: "20" }], { on: false });
  assert.match(made.one("ais-xopts").textContent, /^옵션범례/);
  assert.equal(made.one("ais-xopts").byClass("ais-pill").length, 0);
  made.one("ais-xopts").byClass("ais-fold")[0].fire("click");
  const pills = () => made.one("ais-xopts").byClass("ais-pill");
  assert.ok(pills().length > 4);
  pills()[0].fire("click"); // 범례 그리기 off: a redraw keeps it open
  assert.ok(pills().length > 4);
  made.view.settings.options.include_images = true;
  made.view.settings.options.margin = 4;
  made.one("ais-xopts").byClass("ais-fold")[0].fire("click");
  assert.match(made.one("ais-xopts").textContent, /^옵션개별 이미지 포함 · 여백 4/);
});

// ------------------------------------------------------------------------------------------- the LoRA rows

test("a LoRA is a line: 기준 or its number, its name and its epochs; a press unfolds that one only", async () => {
  const made = xyz([LORA(row("dune", ["last"]), row("dune", [1, "last"], { own: "0.8", trigger: "@d" }), row("ena", []), row("gone"))], { on: false });
  await made.settle();
  assert.deepEqual([0, 1, 2, 3].map(made.line), [["기준", "ena", "끝"], ["2", "dune", "끝"], ["3", "dune", "전부 2 · 강도 0.8 · 트리거"], ["4", "ena", "없음"]]);
  assert.match(made.line(4)[2], /파일 없음/);
  assert.deepEqual(made.opened(), [0, 0, 0, 0, 0]);
  made.unfold(1);
  assert.deepEqual(made.opened(), [0, 1, 0, 0, 0]);
  made.unfold(3);
  assert.deepEqual(made.opened(), [0, 0, 0, 1, 0]);
  made.button("전부", made.rows()[3]).fire("click"); // an edit keeps it open
  assert.deepEqual([made.opened()[3], made.line(3)[2]], [1, "전부 6"]);
  made.unfold(3);
  assert.deepEqual(made.opened(), [0, 0, 0, 0, 0]);
});

test("the open row's line follows what is typed in it, without a redraw", async () => {
  const made = xyz([LORA(row("dune"))], { on: false });
  await made.settle();
  made.unfold(1);
  const own = made.rows()[1].byTag("input").find((item) => item.attrs["aria-label"] === "이 LoRA 만 강도");
  own.value = "0.6";
  own.fire("input");
  assert.equal(made.line(1)[2], "끝 · 강도 0.6");
  assert.ok(made.rows()[1].byTag("input").includes(own));
});

test("✕ and a loaded workflow fold everything; a new LoRA axis opens its base row", async () => {
  const made = xyz([LORA(row("dune"), row("solo"))], { on: false });
  await made.settle();
  made.unfold(2);
  made.button("✕", made.rows()[1]).fire("click");
  assert.deepEqual([made.rows().length, ...made.opened()], [2, 0, 0]);
  made.unfold(0);
  made.view.load();
  assert.deepEqual(made.opened(), [0, 0]);
  const type = made.view.element.byClass("ais-ax")[1].byTag("select")[0];
  type.value = "lora";
  type.fire("change");
  assert.deepEqual(made.opened(), [0, 0, 1]);
});

test("설정도 같이 비교 is a line with what is on", async () => {
  const made = xyz([LORA()], { on: false });
  await made.settle();
  const sets = () => made.one("ais-lx-sets");
  assert.equal(sets().textContent, "설정도 같이 비교강도 1 · 끝까지 · 트리거 있음 · 블록 전체▾");
  sets().byClass("ais-fold")[0].fire("click");
  sets().byClass("ais-lx-chip").find((item) => item.textContent === "0.6").fire("click");
  assert.ok(sets().byClass("ais-lx-chip").length);
  sets().byClass("ais-fold")[0].fire("click");
  assert.match(sets().textContent, /강도 0\.6·1 · 끝까지/);
});

test("epochsText and setsText", () => {
  const text = (epochs, lora = "ena") => epochsText(row(lora, epochs), FILES);
  assert.deepEqual([text(null), text([1, 3]), text([1, 2, 3, 4]), text([1, 2, 3, 4, 5]), text([1, 2, 3, 4, 5, "last"]), text([])], ["끝", "1 · 3", "1 · 2 · 3 · 4", "5개", "전부 6", "없음"]);
  assert.deepEqual([text(null, "solo"), text(null, "nope"), text(null, ""), epochsText(row("ena"), [])], ["끝", "파일 없음", "", ""]);
  const now = { strength: 0.8, steps: "0-100", word: "on", block: null };
  const sets = { strength: [0.6, 1], more: "0.85", steps: ["0-40", "60-100"], word: ["on", "off"], block: [] };
  assert.equal(setsText({ sets, bare: true }, now), "강도 0.6·0.85·1 · 앞 40%·뒤 40% · 트리거 있음·없음 · LoRA 없이 한 장");
  assert.equal(setsText({ sets: newLoraBlock().sets, bare: false }, now), "강도 0.8 · 끝까지 · 트리거 있음");
});
