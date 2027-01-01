// node:test for the LoRA axis' epoch and setting chips (pack 1.37.0): the pure rules (web/ai_studio/xyz_lora_sets.js) and the
// panel drawn into a tiny fake document (xyz_lora_view.js, xyz_view.js). Run: cd frontend && npm run test:pack
import assert from "node:assert/strict";
import { test } from "node:test";

import { installFakeDom, mount } from "./fake_dom.mjs";
import {
  baseNow, cleanEpochs, cleanSets, numbersOf, ownEpoch, rowsOfPicks, runEpochs, setChips, setEpochs, shownEpochs, strengthChips, toggleEpoch, toggleSet, typeStrengths,
} from "../web/ai_studio/xyz_lora_sets.js";
import { gridPreview, loraAxisBody, loraWithDefaults, newLoraBlock } from "../web/ai_studio/xyz_lora_view.js";
import { XyzView } from "../web/ai_studio/xyz_view.js";

const FILES = [
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `MOSS\\enaa-00000${n}.safetensors`), "MOSS\\enaa.safetensors", "MOSS\\other-000002.safetensors",
  "MOSS\\other.safetensors", "Anima\\enaa-000099.safetensors", "MOSS\\one.safetensors",
];
const ALL = [1, 2, 3, 4, 5, 6, 7, 8, 9, "last"];
const keys = (name, files = FILES) => runEpochs(name, files).map((item) => item.key);
const row = (lora, more = {}) => ({ lora, epochs: null, own: "", trigger: "", ...more });

test("runEpochs lists the files of a run, whichever of its files is named, the one without a number last", () => {
  assert.deepEqual(keys("enaa"), ALL);
  assert.deepEqual(keys("ENAA-000004"), ALL);
  assert.deepEqual(keys("MOSS/other"), [2, "last"]);
  assert.deepEqual(keys("Anima/enaa-000099"), [99], "a run is one folder");
  assert.deepEqual(keys("enaa-000050"), ALL, "the file itself may be gone");
  assert.deepEqual(keys("one"), ["last"]);
  assert.deepEqual(keys("nope"), []);
  assert.deepEqual(keys(""), []);
  assert.deepEqual(runEpochs("enaa", undefined), []);
});

test("a row without a pick shows its own file, and an old block the epochs it compared", () => {
  const series = runEpochs("enaa", FILES);
  assert.deepEqual(shownEpochs(row("enaa"), series), ["last"]);
  assert.deepEqual(shownEpochs(row("enaa-000004"), series), [4]);
  assert.deepEqual(shownEpochs(row("enaa-000050"), series), []);
  assert.deepEqual(shownEpochs(row("enaa-000008", { epoch_mode: "last" }), series), [8, 9, "last"]);
  assert.deepEqual(shownEpochs(row("enaa-000003", { epoch_mode: "direct", epoch: 5 }), series), [3, 4, 5]);
  assert.deepEqual(shownEpochs(row("enaa-000008", { epoch_mode: "direct", epoch: 10 }), series), [8, 9, "last"]);
  const everyOther = runEpochs("b-000008", [2, 4, 6, 8].map((n) => `b-00000${n}.pt`).concat("b.pt")); // the last file is number 10 there
  assert.deepEqual([9, 10].map((epoch) => shownEpochs(row("b-000008", { epoch_mode: "direct", epoch }), everyOther)), [[8], [8, "last"]]);
  assert.deepEqual(shownEpochs(row("enaa", { epochs: [4, 77, "last"] }), series), [4, "last"]);
  assert.equal(ownEpoch(row("enaa-000004"), series), 4);
});

test("a click turns one epoch on or off, Shift+click turns on what is between, and all of them can be off", () => {
  const series = runEpochs("enaa", FILES);
  const at = row("enaa", { epoch_mode: "last", epoch: 3 });
  toggleEpoch(at, series, 6);
  assert.deepEqual(at.epochs, [6, "last"]);
  assert.equal("epoch_mode" in at || "epoch" in at, false, "the old way of saying it is gone");
  toggleEpoch(at, series, 3, 6);
  assert.deepEqual(at.epochs, [3, 4, 5, 6, "last"]);
  toggleEpoch(at, series, "last");
  toggleEpoch(at, series, 9, "last");
  assert.deepEqual(at.epochs, [3, 4, 5, 6, 9, "last"], "Shift works towards the last file too");
  setEpochs(at, []);
  assert.deepEqual(shownEpochs(at, series), []);
  setEpochs(at, null);
  assert.deepEqual(shownEpochs(at, series), ["last"]);
});

test("baseNow reads what the prompt has for the base LoRA", () => {
  const state = { prompt: "1boy <lora:enaa:0.9:mix=style:blk=face:st=0-40>", unet: "anima-2.9b.safetensors" };
  assert.deepEqual(baseNow(state, "enaa"), { strength: 0.9, steps: "0-40", word: "on", block: "face" });
  assert.deepEqual(baseNow({ prompt: "<lora:enaa:0.5:0.7>" }, "ENAA").strength, 0.7, "the second number is the UNet's");
  assert.deepEqual(baseNow({ loras: [{ on: true, name: "enaa", strength: 1 }], unet: "moss.safetensors" }, "enaa"), { strength: 1, steps: "0-100", word: "on", block: null });
  assert.deepEqual(baseNow({}, "enaa").strength, 1);
});

test("the setting chips: the prompt's value is on until others are picked, and nothing picked is the prompt's value again", () => {
  const now = { strength: 1, steps: "0-100", word: "on", block: "all" };
  const block = newLoraBlock("enaa");
  const lit = () => strengthChips(block.sets, now).filter((chip) => chip.on).map((chip) => chip.key);
  assert.deepEqual(strengthChips(block.sets, now).map((chip) => chip.text), ["0.3", "0.4", "0.5", "0.6", "0.7", "0.8", "0.9", "1", "1.1", "1.2"]);
  assert.deepEqual(strengthChips(block.sets, now).filter((chip) => chip.now).map((chip) => chip.key), [1]);
  assert.deepEqual(lit(), [1]);
  toggleSet(block.sets, "strength", 0.6, now);
  assert.deepEqual(block.sets.strength, [0.6, 1]);
  toggleSet(block.sets, "strength", 1, now);
  assert.deepEqual(block.sets.strength, [0.6]);
  toggleSet(block.sets, "strength", 0.6, now);
  assert.deepEqual([block.sets.strength, lit()], [[], [1]]);
  toggleSet(block.sets, "steps", "60-100", now);
  assert.deepEqual(block.sets.steps, ["0-100", "60-100"]);
  toggleSet(block.sets, "steps", "60-100", now);
  assert.deepEqual(block.sets.steps, [], "only the prompt's own value: nothing to write");
});

test("a value the prompt has that is no chip of the row gets one", () => {
  const now = { strength: 0.85, steps: "0-30", word: "on", block: "b3" };
  const { sets } = newLoraBlock("enaa");
  assert.deepEqual(strengthChips(sets, now).map((chip) => chip.key), [0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.85, 0.9, 1, 1.1, 1.2]);
  const lines = Object.fromEntries(setChips(sets, now).map((line) => [line.key, line.items.filter((item) => item.on).map((item) => item.text)]));
  assert.deepEqual(lines, { steps: ["0~30%"], word: ["있음"], block: ["b3"] });
  assert.deepEqual(setChips(sets, { ...now, block: null }).map((line) => line.key), ["steps", "word"], "no block line on MOSS");
});

test("typed strengths go beside the chips", () => {
  const now = { strength: 1, steps: "0-100", word: "on", block: null };
  const { sets } = newLoraBlock("enaa");
  typeStrengths(sets, "0.85, 1.35", now);
  assert.deepEqual([sets.strength, sets.more], [[1], "0.85, 1.35"]);
  toggleSet(sets, "strength", 1, now); // only the typed ones
  assert.deepEqual(sets.strength, []);
  assert.deepEqual(strengthChips(sets, now).filter((chip) => chip.on), []);
  typeStrengths(sets, "", now);
  assert.deepEqual(strengthChips(sets, now).filter((chip) => chip.on).map((chip) => chip.key), [1]);
  assert.deepEqual(numbersOf(" 0.5,0.7 0.5 x"), [0.5, 0.7]);
});

test("broken saved values are repaired", () => {
  assert.deepEqual(cleanEpochs([4, "last", "x", 0, 2.5, 4, null, true]), [4, "last"]);
  assert.equal(cleanEpochs("4"), null);
  assert.deepEqual(cleanSets(null), { strength: [], more: "", steps: [], word: [], block: [] });
  assert.deepEqual(cleanSets({ strength: [1, "0.5", 0.6, NaN, 99], more: 5, steps: ["0-40", "9", 3], word: ["off", "maybe"], block: ["face", "nose", "all"] }),
    { strength: [0.6, 1, 10], more: "", steps: ["0-40"], word: ["off"], block: ["face", "all"] });
});

test("a block saved before 1.37.0 keeps its strengths and epochs", () => {
  const block = loraWithDefaults({ find: "@a", after: true, rows: [
    { lora: "enaa-000008", strength: 0.8, trigger: "", epoch_mode: "last", epoch: null },
    { lora: "other", strength: 0.5, trigger: "@o", epoch_mode: "direct", epoch: 20 },
    { lora: "one", strength: null, trigger: "", epoch_mode: "off", epoch: null }] });
  assert.deepEqual(block.sets.strength, [0.8]);
  assert.deepEqual(block.rows, [
    { ...row("enaa-000008"), epoch_mode: "last" }, { ...row("other", { own: "0.5", trigger: "@o" }), epoch_mode: "direct", epoch: 20 }, row("one")]);
  assert.deepEqual(loraWithDefaults(block), block);
});

test("the epochs checked in the LoRA window become one row a run", () => {
  assert.deepEqual(rowsOfPicks(["r-000030", "r-000010", "q", "r", "p-000002"]), [
    { lora: "r-000030", epochs: [10, 30, "last"] }, { lora: "q", epochs: null }, { lora: "p-000002", epochs: null }]);
});

// ---------------------------------------------------------------------------------------------- drawn

function drawn(block, more = {}) {
  installFakeDom();
  const calls = [];
  const view = {
    block, baseItems: [{ value: "enaa", label: "enaa", now: { strength: 1, steps: "0-100", word: "on", block: null } }], loras: FILES,
    change: (mutate, rerender) => { mutate(block); calls.push(Boolean(rerender)); }, refreshFiles() {}, onFiles() {}, ...more,
  };
  const root = mount(document.createElement("div"));
  const draw = () => root.replaceChildren(...loraAxisBody(view).flat(Infinity));
  draw();
  const chip = (text) => root.byClass("ais-lx-chip").find((item) => item.textContent === text);
  const mini = (text, at = 0) => root.byClass("ais-mini").filter((item) => item.textContent === text)[at];
  return { root, view, draw, chip, mini, calls };
}

test("the base row: a chip an epoch, the prompt's own one ringed, 전부 · 전부 해제 · 지금 것만", () => {
  const block = newLoraBlock("enaa");
  const { root, draw, chip, mini } = drawn(block, { openRow: 0 });
  const epochs = () => root.byClass("ais-lx-epochs")[0].byClass("ais-lx-chip");
  assert.deepEqual(epochs().map((item) => item.textContent), ["1", "2", "3", "4", "5", "6", "7", "8", "9", "끝"]);
  assert.deepEqual(epochs().filter((item) => item.classList.contains("now")).map((item) => item.textContent), ["끝"]);
  assert.equal(chip("끝").attrs["aria-pressed"], "true");
  chip("4").fire("click", { shiftKey: false });
  draw();
  chip("6").fire("click", { shiftKey: true });
  draw();
  assert.deepEqual(block.rows[0].epochs, [4, 5, 6, "last"]);
  assert.match(root.byClass("ais-lx-count")[0].textContent, /4/);
  mini("전부").fire("click");
  assert.deepEqual(block.rows[0].epochs, ALL);
  mini("전부 해제").fire("click");
  assert.deepEqual(block.rows[0].epochs, []);
  mini("지금 것만").fire("click");
  assert.equal(block.rows[0].epochs, null);
});

test("another LoRA's row: 끝만, its own strengths and its trigger; the settings are for all rows", () => {
  const block = newLoraBlock("enaa");
  block.rows.push(row("other-000002"));
  const { root, draw, mini, calls } = drawn(block, { openRow: 1, openSets: true });
  mini("끝만").fire("click");
  assert.deepEqual(block.rows[1].epochs, ["last"]);
  const own = root.byTag("input").find((item) => item.attrs["aria-label"] === "이 LoRA 만 강도");
  own.value = "0.5, 0.7";
  own.fire("input");
  assert.equal(block.rows[1].own, "0.5, 0.7");
  assert.equal(calls.at(-1), false, "typing does not redraw: the focus would go");
  const lines = root.byClass("ais-lx-sets")[0];
  lines.byClass("ais-lx-chip").find((item) => item.textContent === "0.6").fire("click");
  lines.byClass("ais-lx-chip").find((item) => item.textContent === "없음").fire("click");
  draw();
  assert.deepEqual([block.sets.strength, block.sets.word], [[0.6, 1], ["on", "off"]]);
  root.byClass("ais-lx-bare")[0].byClass("ais-pill")[0].fire("click");
  assert.equal(block.bare, true);
  mini("처음 값으로").fire("click");
  assert.deepEqual(block.sets, newLoraBlock().sets);
});

test("the file list arriving late draws the epochs in place", () => {
  const refresh = [];
  const { root, view } = drawn(newLoraBlock("enaa"), { openRow: 0, loras: [], onFiles: (fn) => refresh.push(fn) });
  assert.equal(root.byClass("ais-lx-epochs")[0].byClass("ais-lx-chip").length, 0);
  view.loras = FILES;
  for (const fn of refresh) fn(FILES);
  assert.equal(root.byClass("ais-lx-epochs")[0].byClass("ais-lx-chip").length, 10);
});

const COLUMNS = ["e4 (0.6)", "e4 (1)", "e6 (0.6)", "e6 (1)", "LoRA 없이"].map((label) => ({ label, name: "enaa", strength: "1", trigger: "@e", changed: false }));
const head = (text, more = {}) => ({ text, run: "", short: text, parts: [], ...more });
const TABLE = {
  rows: [head("e4"), head("e6"), head("LoRA 없이", { short: "" })], cols: [head("강도 0.6", { short: "", parts: ["0.6"] }), head("강도 1", { short: "", parts: ["1"] })],
  at: [[0, 0], [0, 1], [1, 0], [1, 1], [2, 0]], flat: false, sum: "에폭 2 × 강도 2 + LoRA 없이 1",
};

test("the preview is the table of the grid picture: numbered pictures, empty places, the sum", () => {
  installFakeDom();
  const flips = [];
  const box = gridPreview({ table: TABLE, columns: COLUMNS, onFlip: () => flips.push(1) });
  assert.match(box.textContent, /에폭 2 × 강도 2 \+ LoRA 없이 1 = 5장/);
  assert.deepEqual(box.byClass("ais-lx-cell").map((item) => item.textContent), ["1", "2", "3", "4", "5", ""]);
  assert.equal(box.byClass("ais-lx-cell")[5].classList.contains("none"), true);
  assert.match(box.byClass("ais-lx-cell")[1].attrs.title, /e4 \(1\)/);
  box.byClass("ais-lx-flip")[0].fire("click");
  assert.equal(flips.length, 1);
  const strip = gridPreview({ table: { ...TABLE, flat: true }, columns: COLUMNS, onFlip: () => flips.push(1) });
  assert.deepEqual(strip.byClass("ais-lx-cell").map((item) => item.textContent), COLUMNS.map((item) => item.label));
  strip.byClass("ais-lx-flip")[0].fire("click");
  assert.equal(flips.length, 1, "a strip has no other way round");
});

test("two runs in the table: the run's name over its epochs", () => {
  installFakeDom();
  const table = { ...TABLE, rows: [head("@aaa_moss e4", { run: "@aaa_moss", short: "e4" }), head("@bbb_moss e2", { run: "@bbb_moss", short: "e2" }), TABLE.rows[2]] };
  assert.deepEqual(gridPreview({ table, columns: COLUMNS }).byClass("ais-lx-run").map((item) => item.textContent), ["@aaa_moss", "@bbb_moss"]);
  const flipped = gridPreview({ table: { ...table, rows: TABLE.cols, cols: table.rows, at: TABLE.at.slice(0, 4).map(([a, b]) => [b, a]) }, columns: COLUMNS });
  assert.deepEqual(flipped.byClass("ais-lx-top").map((item) => item.textContent).slice(0, 2), ["aaa e4", "bbb e2"]);
});

test("the panel shows each LoRA axis' grid, how much smaller its picture gets, and the reason when there is none", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  installFakeDom();
  let answer = { errors: [], labels: { x: COLUMNS.map((item) => item.label) }, lora_preview: { x: COLUMNS }, lora_table: { x: TABLE }, grid_percent: 71 };
  const view = new XyzView({ value: JSON.stringify({ on: true, axes: [{ axis: "lora", text: "", lora: newLoraBlock("enaa") }] }) }, {
    choices: async () => ({ items: FILES }), plan: async () => answer, getState: () => ({ prompt: "<lora:enaa:1>" }),
  });
  mount(view.element);
  view.element.byClass("ais-lx-row")[0].byClass("ais-fold")[0].fire("click");
  const settle = async () => {
    t.mock.timers.tick(1000);
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };
  await settle();
  assert.equal(view.element.byClass("ais-lx-grid")[0].byClass("ais-lx-cell").length, 6);
  assert.match(view.element.byClass("ais-xyz-smaller")[0].textContent, /71%/);
  assert.equal(view.element.byClass("ais-lx-epochs")[0].byClass("ais-lx-chip").length, 10, "drawn when the list came");
  view.element.byClass("ais-lx-flip")[0].fire("click");
  assert.equal(view.settings.axes[0].lora.flip, true);
  answer = { errors: ["LoRA 축: 비교할 에폭을 하나 이상 고르세요", "생성하지 않습니다."], labels: {}, lora_preview: {}, lora_table: {} };
  view.refreshEstimate();
  await settle();
  assert.match(view.element.byClass("ais-xyz-error")[0].textContent, /에폭을 하나 이상 고르세요/);
  assert.equal(view.element.byClass("ais-lx-grid")[0].textContent, "");
  assert.equal(view.element.byClass("ais-xyz-smaller")[0].hidden, true);
});

test("a chip keeps the keyboard focus over the redraw it causes", () => {
  installFakeDom();
  const view = new XyzView({ value: JSON.stringify({ on: false, axes: [{ axis: "lora", text: "", lora: newLoraBlock("enaa") }] }) }, {
    choices: async () => ({ items: FILES }), plan: async () => ({}), getState: () => ({ prompt: "<lora:enaa:1>" }),
  });
  mount(view.element);
  view.choices.loras = FILES;
  view.toggleRow(0, 0);
  const chip = () => view.element.byClass("ais-lx-chip").find((item) => item.textContent === "4");
  chip().focus();
  const before = chip();
  before.fire("click", { shiftKey: false });
  assert.notEqual(chip(), before);
  assert.equal(document.activeElement, chip());
  assert.deepEqual(view.settings.axes[0].lora.rows[0].epochs, [4, "last"]);
});
