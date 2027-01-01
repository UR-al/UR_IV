// node:test for the prompt list on the control panel (pack 1.41.0): web/ai_studio/prompt_list_view.js drawn by the real panel into a
// tiny fake document, the blue button, and the boxes that stay in the page so that Ctrl+Z keeps working.
// Run: cd frontend && npm run test:pack
import assert from "node:assert/strict";
import { test } from "node:test";

import { installFakeDom, mount } from "./fake_dom.mjs";
import { PanelView } from "../web/ai_studio/panel_view.js";
import { setChildren } from "../web/ai_studio/studio_dom.js";

installFakeDom();

const settled = () => new Promise((done) => setTimeout(done, 0));
const ANSWER = "**1. 빗속 거리** (1boy)\n```\nupper body, rain\n```\n**2. 도서관** (2boys)\n```\nfull body, map\n```";

function panel(state = {}, extra = {}) {
  const log = [];
  const ctx = {
    choices: async () => ({ items: [] }),
    fetchChoices: async () => ({}),
    engineRoom: { collapsed: () => true, toggle() {} },
    i2i: { get: () => "", set() {}, url: () => "", upload: async () => ({}), maskEditor() {} },
    hasRole: () => true,
    generate: () => log.push("generate"),
    stop: () => log.push("stop"),
    skip: () => log.push("skip"),
    lineChanged: () => log.push("line"),
    cost: () => ({ count: 9, seconds: 1674, plot: true }),
    ...extra,
  };
  const view = new PanelView({ value: JSON.stringify(state) }, ctx);
  mount(view.element);
  const list = () => view.element.byClass("ais-plist")[0];
  const button = (text, root = list()) => root.byTag("button").find((item) => item.text === text);
  const press = (text, root) => button(text, root).fire("click");
  const rows = () => list().byClass("ais-plist-row");
  const box = (key) => view.element.byClass("ais-prompts")[0].byClass("ais-row").find((row) => row.attrs["data-box"] === key).byTag("textarea")[0];
  const type = (key, text) => { const area = box(key); area.value = text; area.fire("input", { target: area }); };
  const saved = () => JSON.parse(view.widget.value).prompt_list;
  const look = () => rows().map((row) => [row.byClass("ais-plist-no")[0].text, row.byClass("ais-plist-name")[0].text, row.byClass("ais-plist-state")[0].text]);
  return { view, log, list, button, press, rows, box, type, saved, look };
}

const LIST = (at = 1) => ({
  rows: [
    { id: 1, title: "빗속 거리", on: true, made: 0, prompt_char_count: "1boy", prompt: "upper body, rain" },
    { id: 2, title: "", on: true, made: 0, prompt_char_count: "2boys", prompt_character: "hero", prompt: "full body, map, table, library" },
    { id: 3, title: "링 위", on: false, made: 9, prompt_char_count: "1boy", prompt: "cowboy shot" },
  ],
  at,
  next: 4,
});
const THREE = { prompt_prefix: "highres", prompt_char_count: "1boy", prompt: "upper body, rain", prompt_list: LIST() };

// ------------------------------------------------------------------------------------------- one prompt

test("one prompt: only the list's head, and the boxes carry no number", () => {
  const { list, rows, button, view } = panel({ prompt: "upper body, rain" });
  assert.equal(rows().length, 0);
  assert.match(list().text, /^프롬프트 목록/);
  assert.ok(button("+ 추가") && button("LLM 답 붙여넣기"));
  assert.equal(button("끝난 줄 비우기"), undefined);
  assert.equal(view.element.byClass("ais-box-no").length, 0);
  assert.equal(list().byClass("ais-plist-sum")[0].text, "격자 9장 · 약 28분");
});

// ------------------------------------------------------------------------------------------- the rows

test("every row says its number, name, 인물 수 and where it stands; the picked row's boxes carry its number", () => {
  const { look, rows, view } = panel(THREE);
  assert.deepEqual(look(), [["1", "빗속 거리", "대기"], ["2", "full body, map, table", "대기"], ["3", "링 위", "✓ 9장"]]);
  assert.deepEqual(rows().map((row) => row.byClass("ais-plist-people")[0].text), ["1boy", "2boys", "1boy"]);
  assert.deepEqual(rows().map((row) => row.classList.contains("picked")), [true, false, false]);
  const numbered = view.element.byClass("ais-prompts")[0].byClass("ais-row").filter((row) => row.byClass("ais-box-no").length);
  assert.deepEqual(numbered.map((row) => [row.attrs["data-box"], row.byClass("ais-box-no")[0].text, row.classList.contains("ais-own")]),
    [["prompt_char_count", "1", true], ["prompt_character", "1", true], ["prompt", "1", true]]);
});

test("a press on a row brings its words into the three boxes; the shared boxes stay", () => {
  const { rows, box, saved, view } = panel(THREE);
  rows()[1].byClass("ais-plist-pick")[0].fire("click");
  assert.deepEqual([box("prompt_char_count").value, box("prompt_character").value, box("prompt").value, box("prompt_prefix").value], ["2boys", "hero", "full body, map, table, library", "highres"]);
  assert.equal(saved().at, 2);
  assert.equal(view.getState().prompt, "full body, map, table, library");
  assert.equal("prompt_list" in view.getState(), false); // no run and no picture sees the list
});

test("typing in a box writes the picked row, and the row follows at once", () => {
  const { type, look, saved } = panel(THREE);
  type("prompt", "another, prompt, here, now");
  assert.equal(saved().rows[0].prompt, "another, prompt, here, now");
  type("prompt_prefix", "masterpiece");
  assert.equal(saved().rows[0].prompt, "another, prompt, here, now");
  assert.equal(look()[0][1], "빗속 거리");
  const untitled = panel({ ...THREE, prompt_list: LIST(2), prompt_char_count: "2boys", prompt: "full body" });
  untitled.type("prompt", "a, b");
  assert.equal(untitled.look()[1][1], "a, b");
});

test("the switch of a row: off it is left out, on again a drawn row is drawn again", () => {
  const { rows, look, saved } = panel(THREE);
  const flip = (at) => rows()[at].byClass("ais-box-switch")[0].fire("click");
  flip(1);
  assert.equal(look()[1][2], "꺼짐");
  flip(2);
  assert.deepEqual(look()[2], ["3", "링 위", "대기"]);
  assert.equal(saved().rows[2].made, 0);
});

test("a row being written is on for the next 생성, and can be switched off; a run that goes on does not wait for it", () => {
  const { view, rows, look, press, type, saved } = panel(THREE);
  const flip = (at) => rows()[at].byClass("ais-box-switch")[0];
  press("+ 추가");
  assert.deepEqual([look()[3][2], flip(3).attrs["aria-checked"]], ["쓰는 중", "true"]);
  type("prompt", "a cat");
  assert.equal(look()[3][2], "대기");
  flip(3).fire("click");
  assert.deepEqual([look()[3][2], flip(3).attrs["aria-checked"]], ["꺼짐", "false"]);
  type("prompt", "a cat, asleep"); // nobody writes what is not to be drawn
  assert.equal(look()[3][2], "대기");
  view.line.start(false);
  view.line.next();
  view.onStudioEvent("running", { running: true, kind: "xyz" });
  assert.deepEqual([look()[3][2], flip(3).attrs["aria-checked"]], ["쓰는 중", "false"]);
  assert.match(rows()[3].byClass("ais-plist-state")[0].attrs.title, /뒤에 넣기/);
  flip(3).fire("click");
  assert.equal(look()[3][2], "대기");
  assert.deepEqual([saved().rows[3].on, saved().rows[3].draft], [true, false]);
  flip(3).fire("click");
  assert.equal(look()[3][2], "꺼짐");
});

test("+ 추가 and ✕, with 되돌리기 until something else is done", () => {
  const { press, rows, look, saved, button, box } = panel(THREE);
  press("+ 추가");
  assert.deepEqual(look()[3], ["4", "새 프롬프트", "쓰는 중"]);
  assert.deepEqual([box("prompt").value, box("prompt_char_count").value], ["", "1boy"]);
  press("✕", rows()[3]);
  press("✕", rows()[0]);
  assert.deepEqual(saved().rows.map((row) => row.id), [2, 3]);
  press("되돌리기");
  assert.deepEqual(saved().rows.map((row) => row.id), [1, 2, 3]);
  assert.equal(button("되돌리기"), undefined);
  press("끝난 줄 비우기");
  assert.deepEqual(saved().rows.map((row) => row.id), [1, 2]);
  assert.equal(button("끝난 줄 비우기"), undefined);
  assert.ok(button("되돌리기"));
  press("+ 추가");
  assert.equal(button("되돌리기"), undefined);
});

test("the line remembers how the rows stood that were taken out: ComfyUI's undo may bring them back", () => {
  const { view, press, rows } = panel(THREE);
  const known = () => view.line.keep().rows.map((row) => [row.id, row.on, row.made]);
  press("끝난 줄 비우기");
  press("✕", rows()[0]);
  assert.deepEqual(known(), [[2, true, 0], [1, true, 0], [3, false, 9]]); // the last one taken out first: it may have been out before
});

test("+ 추가 puts the caret into the new row's prompt", () => {
  const { press, box } = panel(THREE);
  press("+ 추가");
  assert.equal(document.activeElement, box("prompt"));
});

test("설정 가져오기 writes the picked row; the rest of the list stays, whatever list the picture's panel had", () => {
  const { view, saved, box } = panel(THREE);
  view.pullSettings({ panel: { prompt: "from the picture", prompt_char_count: "1girl", steps: 31, prompt_list: { rows: [{ id: 1, prompt: "its own list" }], at: 1, next: 2 } } });
  assert.deepEqual(saved().rows.map(({ id, prompt, on }) => [id, prompt, on]),
    [[1, "from the picture", true], [2, "full body, map, table, library", true], [3, "cowboy shot", false]]);
  assert.equal(box("prompt").value, "from the picture");
  assert.equal(view.getState().steps, 31);
});

test("the head counts what a press draws: the rows that are on, not a drawn one that is picked, with the time", () => {
  const sum = (made) => made.list().byClass("ais-plist-sum")[0].text;
  assert.equal(sum(panel(THREE)), "2개 × 격자 9장 · 약 56분");
  assert.equal(sum(panel({ ...THREE, prompt_list: LIST(3), prompt: "cowboy shot" })), "2개 × 격자 9장 · 약 56분");
  const edited = panel({ ...THREE, prompt_list: LIST(3), prompt: "cowboy shot" });
  edited.type("prompt", "cowboy shot, night");
  assert.equal(sum(edited), "3개 × 격자 9장 · 약 1시간 24분");
  const drawn = LIST(3);
  for (const row of drawn.rows) Object.assign(row, { on: false, made: 9 });
  assert.equal(sum(panel({ ...THREE, prompt_list: drawn, prompt: "cowboy shot" })), "1개 × 격자 9장 · 약 28분"); // the picked one again
  assert.equal(sum(panel(THREE, { cost: () => ({ count: 1, seconds: 186, plot: false }) })), "2개 · 약 6분");
  assert.equal(sum(panel(THREE, { cost: () => ({ count: 4, seconds: null, plot: false }) })), "2개 × 4장");
  assert.equal(sum(panel(THREE, { cost: () => ({ count: null, seconds: null, plot: true }) })), "2개"); // the plot is not planned yet
  assert.equal(sum(panel({ prompt: "x" }, { cost: () => ({ count: 1, seconds: null, plot: false }) })), "1장");
});

// ------------------------------------------------------------------------------------------- an LLM's answer

test("LLM 답 붙여넣기 reads the clipboard, says what it found, and 목록에 넣기 puts the prompts in", async () => {
  const { press, list, button, look, box } = panel({ prompt: "old words" }, { readClipboard: async () => ANSWER });
  press("LLM 답 붙여넣기");
  await settled();
  assert.equal(list().byTag("textarea")[0].value, ANSWER);
  assert.match(list().byClass("ais-plist-found")[0].text, /^2개를 찾음: 1 빗속 거리 \(1boy\) · 2 도서관 \(2boys\)$/);
  press("목록에 넣기");
  assert.equal(list().byTag("textarea").length, 0);
  assert.deepEqual(look(), [["1", "old words", "꺼짐"], ["2", "빗속 거리", "대기"], ["3", "도서관", "대기"]]);
  assert.deepEqual([box("prompt").value, box("prompt_char_count").value], ["upper body, rain", "1boy"]);
  assert.ok(button("LLM 답 붙여넣기"));
});

test("without the clipboard the box waits for Ctrl+V; words without a prompt cannot be put in", async () => {
  const { press, list, button, saved } = panel({ prompt: "x" }, { readClipboard: async () => { throw new Error("NotAllowedError"); } });
  press("LLM 답 붙여넣기");
  await settled();
  const area = list().byTag("textarea")[0];
  assert.equal(globalThis.document.activeElement, area);
  assert.equal(button("목록에 넣기").disabled, true);
  press("목록에 넣기"); // greyed: nothing
  assert.equal(list().byTag("textarea").length, 1);
  area.value = ANSWER;
  area.fire("input", { target: area });
  assert.equal(list().byTag("textarea")[0], area); // still the same box: the caret stays
  assert.equal(button("목록에 넣기").disabled, false);
  press("취소");
  assert.equal(list().byTag("textarea").length, 0);
  assert.equal(saved?.()?.rows?.length ?? 1, 1);
});

test("text typed while the clipboard is being read is not written over", async () => {
  let answer;
  const { press, list } = panel({}, { readClipboard: () => new Promise((done) => { answer = done; }) });
  press("LLM 답 붙여넣기");
  const area = list().byTag("textarea")[0];
  area.value = "typed first";
  area.fire("input", { target: area });
  answer(ANSWER);
  await settled();
  assert.equal(area.value, "typed first");
});

// ------------------------------------------------------------------------------------------- the blue button

const runButtons = (view) => view.top.byClass("ais-run").map((item) => [item.text, item.attrs["aria-disabled"] === "true"]);

test("the blue button says how many pictures a press draws", () => {
  assert.deepEqual(runButtons(panel(THREE).view), [["18장 생성 (Ctrl+Enter)", false]]);
  assert.deepEqual(runButtons(panel({ prompt: "x" }, { cost: () => ({ count: 1, seconds: 186, plot: false }) }).view), [["생성 (Ctrl+Enter)", false]]);
  assert.deepEqual(runButtons(panel({ prompt: "x" }, { cost: () => null }).view), [["생성 (Ctrl+Enter)", false]]);
});

test("during a run 정지 stands left of the blue button, which puts the prompt behind; greyed while it would do nothing", () => {
  const { view, log, type } = panel({ prompt: "x" });
  view.line.start(true);
  view.line.next();
  view.onStudioEvent("running", { running: true, kind: "xyz" });
  assert.deepEqual(runButtons(view), [["정지", false], ["뒤에 넣기 (Ctrl+Enter)", true]]);
  const blue = () => view.top.byClass("ais-run")[1];
  assert.match(blue().attrs.title, /같음/); // a press says it in a notice (the controller's)
  type("prompt", "y");
  assert.deepEqual(runButtons(view)[1], ["뒤에 넣기 (Ctrl+Enter)", false]);
  blue().fire("click");
  view.top.byClass("ais-run")[0].fire("click");
  assert.deepEqual(log.filter((what) => what !== "line"), ["generate", "stop"]);
  view.onStudioEvent("running", { running: false });
  assert.equal(runButtons(view).length, 1);
});

// ------------------------------------------------------------------------------------------- while it draws

function drawing() {
  const made = panel(THREE);
  made.view.line.start(true);
  made.view.line.next();
  made.view.onStudioEvent("running", { running: true, kind: "xyz" });
  return made;
}

test("a row whose turn it is shows at once: it can be skipped while it is planned, not taken out", () => {
  const { view, look, rows, button } = panel(THREE);
  view.line.start(true);
  const turn = view.line.next();
  view.onStudioEvent("running", { running: true, kind: "xyz" });
  view.line.done(turn, { made: 9 });
  view.line.next(); // no event comes before its first picture is queued
  assert.deepEqual(look().map((row) => row[2]), ["✓ 9장", "뽑는 중", "✓ 9장"]);
  assert.deepEqual([button("✕", rows()[1]), Boolean(button("건너뛰기", rows()[1]))], [undefined, true]);
});

test("the row being drawn counts its cells and can be skipped; the others can be taken out", () => {
  const { view, rows, look, press, log, button, list } = drawing();
  assert.equal(look()[0][2], "뽑는 중");
  view.onStudioEvent("progress", { value: 20, max: 50, percent: 40, eta: 100, left: 2700, cell: { index: 4, total: 9 } });
  assert.equal(look()[0][2], "뽑는 중 4 / 9");
  assert.match(list().byClass("ais-plist-sum")[0].text, /^약 45분 남음 · .*\d+:\d\d쯤 끝$/);
  assert.equal(button("✕", rows()[0]), undefined);
  press("건너뛰기", rows()[0]);
  rows()[0].byClass("ais-box-switch")[0].fire("click"); // switching it off is the same
  assert.deepEqual(log.filter((what) => what === "skip"), ["skip", "skip"]);
  assert.ok(button("✕", rows()[1]));
});

test("a row that failed says why; a press of 생성 tries it again", () => {
  const { view, rows, look } = panel({ ...THREE, prompt_list: { ...LIST(2), rows: LIST().rows.map((row) => ({ ...row, on: row.id === 1, error: row.id === 1 ? "CUDA out of memory" : "" })) }, prompt: "full body", prompt_char_count: "2boys" });
  assert.deepEqual(look().map((row) => row[2]), ["못 뽑음", "꺼짐", "✓ 9장"]);
  assert.equal(rows()[0].byClass("ais-plist-state")[0].attrs.title, "CUDA out of memory");
  view.line.start(true);
  assert.equal(look()[0][2], "대기");
});

test("the run is told when the rows behind it changed", () => {
  const { rows, log } = drawing();
  log.length = 0;
  rows()[1].byClass("ais-box-switch")[0].fire("click");
  assert.ok(log.includes("line"));
});

// A number box saves its edit when it is left, which is in the middle of the press that leaves it: a button that is made anew at
// that moment never gets its click.
test("an edit leaves every button of the list and of the top bar in its place", () => {
  const { view, rows, list } = panel(THREE);
  const buttons = () => [...view.top.byTag("button"), ...list().byTag("button")];
  const before = [buttons(), rows()];
  view.set((s) => { s.steps = 30; });
  view.set((s) => { s.prompt = "another prompt"; });
  assert.deepEqual([buttons(), rows()].flat().map((element, index) => element === before.flat()[index]), before.flat().map(() => true));
});

// ------------------------------------------------------------------------------------------- Ctrl+Z

test("setChildren leaves a child that stays where it is: it never leaves the page", () => {
  const make = (tag) => globalThis.document.createElement(tag);
  const parent = make("div");
  const [a, b, c, d, kept] = ["a", "b", "c", "d", "textarea"].map(make);
  setChildren(parent, [a, kept, b]);
  kept.taken = 0;
  setChildren(parent, [c, d, kept]);
  assert.deepEqual(parent.children, [c, d, kept]);
  setChildren(parent, [kept, a, null, false, b]);
  assert.deepEqual(parent.children, [kept, a, b]);
  assert.equal(kept.taken, 0);
  setChildren(parent, [b, kept]); // one that stays may have to move: then the others go round it, not it
  assert.deepEqual(parent.children, [b, kept]);
});

test("no redraw takes a prompt box out of the page, whatever changed", () => {
  const { view, rows, box, press } = panel(THREE);
  const boxes = ["prompt_prefix", "prompt_char_count", "prompt_character", "prompt", "negative"].map(box);
  for (const area of boxes) area.taken = 0;
  let at = boxes[3]; // the boxes above it too
  const above = [];
  while (at.parentElement) { at = at.parentElement; at.taken = 0; above.push(at); }
  view.render();
  rows()[1].byClass("ais-plist-pick")[0].fire("click");
  press("+ 추가");
  press("LLM 답 붙여넣기");
  view.set((s) => { s.tab = "i2i"; s.prompt_on = false; }, true);
  view.onStudioEvent("running", { running: true });
  view.load();
  assert.deepEqual(["prompt_prefix", "prompt_char_count", "prompt_character", "prompt", "negative"].map(box), boxes);
  assert.deepEqual([...boxes, ...above].map((element) => element.taken), new Array(boxes.length + above.length).fill(0));
});

test("a box is only written when its text is another: writing it ends its undo history", () => {
  const { view, box, type } = panel({ prompt: "x" });
  const area = box("prompt");
  type("prompt", "typed");
  let writes = 0;
  let value = area.value;
  Object.defineProperty(area, "value", { get: () => value, set: (next) => { writes += 1; value = next; } });
  view.render();
  view.set((s) => { s.steps = 30; }, true);
  assert.equal(writes, 0);
  view.set((s) => { s.prompt = "from a preset"; }, true);
  assert.deepEqual([writes, value], [1, "from a preset"]);
});
