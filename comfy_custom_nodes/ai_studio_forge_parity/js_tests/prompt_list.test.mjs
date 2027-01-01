// node:test for the prompt list's rows (pack 1.41.0, web/ai_studio/prompt_list.js).
// Run: cd frontend && npm run test:pack
import assert from "node:assert/strict";
import { test } from "node:test";

import { addRow, clearDone, cutRow, keepBoxes, pickRow, putBack, putFound, readPromptList, rowName, rowsToDraw } from "../web/ai_studio/prompt_list.js";

const panel = (boxes = {}, list = undefined) => {
  const state = { prompt_prefix: "highres", prompt_char_count: "1boy", prompt_character: "", prompt: "upper body, smirk, rain", negative: "bad", ...boxes };
  state.prompt_list = readPromptList(list, state);
  return state;
};
const texts = (state) => state.prompt_list.rows.map((row) => row.prompt);
const ids = (state) => state.prompt_list.rows.map((row) => row.id);

// ------------------------------------------------------------------------------------------- the rows

test("a panel saved before the list has one row, its boxes; the row waits for nobody", () => {
  const { prompt_list: list } = panel();
  assert.deepEqual(list, { rows: [{ id: 1, title: "", on: false, draft: false, made: 0, error: "", prompt_char_count: "1boy", prompt_character: "", prompt: "upper body, smirk, rain" }], at: 1, next: 2 });
});

test("a saved list comes back with the boxes as the picked row's text, and broken entries are dropped or mended", () => {
  const list = panel({ prompt: "the boxes win" }, {
    rows: [{ id: 3, title: "첫째", on: true, made: 2, prompt: "a", prompt_char_count: "1girl", junk: 1 }, "no row", { id: 3, prompt: "same id" }, { id: 5, on: "yes", made: -4, error: 7, prompt: "old text of the picked row" }],
    at: 5, next: 2,
  }).prompt_list;
  assert.deepEqual(list.rows.map(({ id, title, on, made, error, prompt }) => ({ id, title, on, made, error, prompt })), [
    { id: 3, title: "첫째", on: true, made: 2, error: "", prompt: "a" },
    { id: 6, title: "", on: false, made: 0, error: "", prompt: "same id" }, // an id names one row
    { id: 5, title: "", on: false, made: 0, error: "", prompt: "the boxes win" },
  ]);
  assert.equal(list.at, 5);
  assert.equal(list.next, 7); // never an id a row has or had
  assert.equal(panel({}, { rows: [{ id: 1, prompt: "x" }], at: 99 }).prompt_list.at, 1);
});

test("the running line's name comes back with the list: a panel that ComfyUI draws anew during a run finds its run by it", () => {
  const list = { rows: [{ id: 1, prompt: "a" }], at: 1, next: 2 };
  assert.equal(panel({}, { ...list, key: "myco9n5z-xhpv2u" }).prompt_list.key, "myco9n5z-xhpv2u");
  assert.equal("key" in panel({}, { ...list, key: 7 }).prompt_list, false);
});

test("the boxes are the picked row's: an edit goes into it, and a drawn row that is edited is not drawn any more", () => {
  const state = panel();
  state.prompt_list.rows[0].made = 9;
  state.negative = "another"; // a box every row shares
  keepBoxes(state);
  assert.equal(state.prompt_list.rows[0].made, 9);
  state.prompt = "full body";
  keepBoxes(state);
  assert.deepEqual([state.prompt_list.rows[0].prompt, state.prompt_list.rows[0].made], ["full body", 0]);
});

// `draft`: written and not drawn yet. The next press of 생성 takes it along; a run that goes on already does not, it may be half written.
test("an edited row is being written, whatever it was; one that waits goes on waiting", () => {
  const edited = (row) => {
    const state = panel({}, { rows: [{ id: 1, prompt: "x", ...row }], at: 1, next: 2 });
    state.prompt_character = "hero";
    keepBoxes(state);
    const { on, draft, made, error } = state.prompt_list.rows[0];
    return [on, draft, made, error];
  };
  assert.deepEqual(edited({ made: 9 }), [false, true, 0, ""]);
  assert.deepEqual(edited({ on: true, error: "실행 오류" }), [false, true, 0, ""]);
  assert.deepEqual(edited({ on: true, made: 3 }), [true, false, 0, ""]); // stopped after 3 of them, or being drawn
  assert.deepEqual(edited({}), [false, true, 0, ""]); // switched off or skipped: nobody writes what is not to be drawn
  assert.deepEqual(edited({ draft: true }), [false, true, 0, ""]);
});

test("생성 draws the rows that are on and those being written; the picked one again only when there is none", () => {
  const drawn = (rows, at = 1) => rowsToDraw(panel({ prompt: rows[at - 1].prompt, prompt_char_count: "" }, { rows: rows.map((row, index) => ({ id: index + 1, ...row })), at })).map((row) => row.prompt);
  assert.deepEqual(drawn([{ prompt: "a", made: 9 }, { prompt: "b", on: true }, { prompt: "c", draft: true }, { prompt: "d" }]), ["b", "c"]); // the picked one is drawn already
  assert.deepEqual(drawn([{ prompt: "a", made: 9 }, { prompt: "b" }], 2), ["b"]);
  assert.deepEqual(drawn([{ prompt: "a", made: 9 }, { prompt: "b" }]), ["a"]);
  assert.deepEqual(drawn([{ prompt: "a", made: 9 }, { prompt: "", draft: true }], 2), []); // "+ 추가" and nothing typed
  assert.deepEqual(drawn([{ prompt: "a", on: true }, { prompt: " ", on: true }], 2), ["a"]);
  assert.deepEqual(drawn([{ prompt: "" }]), [""]); // all there is: one prompt runs as it always did, an empty one too
});

test("+ 추가: an empty row at the end with the picked row's 인물 수, picked and being written; picking a row brings its boxes", () => {
  const state = panel({ prompt_character: "hero" });
  addRow(state);
  assert.deepEqual(ids(state), [1, 2]);
  assert.equal(state.prompt_list.at, 2);
  assert.deepEqual([state.prompt_char_count, state.prompt_character, state.prompt, state.prompt_prefix], ["1boy", "", "", "highres"]);
  assert.deepEqual(state.prompt_list.rows.map(({ on, draft }) => [on, draft]), [[false, true], [false, true]]); // what stood in the boxes alone is not drawn yet either
  state.prompt = "second";
  keepBoxes(state);
  pickRow(state, 1);
  assert.deepEqual([state.prompt_character, state.prompt], ["hero", "upper body, smirk, rain"]);
  pickRow(state, 2);
  assert.equal(state.prompt, "second");
  pickRow(state, 77); // gone meanwhile
  assert.equal(state.prompt_list.at, 2);
});

test("+ 추가 next to one prompt: drawn already, being drawn or empty it does not come along", () => {
  const first = (row) => {
    const state = panel({ prompt: row.prompt ?? "a" }, { rows: [{ id: 1, prompt: "a", ...row }], at: 1, next: 2 });
    addRow(state);
    return [state.prompt_list.rows[0].on, state.prompt_list.rows[0].draft];
  };
  assert.deepEqual(first({ made: 1 }), [false, false]);
  assert.deepEqual(first({ on: true }), [true, false]);
  assert.deepEqual(first({ prompt: "" }), [false, false]);
  const three = panel({}, { rows: [{ id: 1, prompt: "a" }, { id: 2, prompt: "b" }], at: 1, next: 3 });
  addRow(three);
  assert.deepEqual(three.prompt_list.rows.map((row) => row.draft), [false, false, true]); // those were switched off
});

test("✕: the neighbour is picked, the last row stays, and 되돌리기 puts the rows back where they were", () => {
  const state = panel({}, { rows: [{ id: 1, prompt: "a" }, { id: 2, prompt: "b" }, { id: 3, prompt: "c" }], at: 2, next: 4 });
  state.prompt = "b";
  keepBoxes(state);
  const cut = cutRow(state, 2);
  assert.deepEqual(texts(state), ["a", "c"]);
  assert.deepEqual([state.prompt_list.at, state.prompt], [3, "c"]); // the one that moved up
  cutRow(state, 3);
  assert.deepEqual([ids(state), state.prompt_list.at], [[1], 1]);
  assert.equal(cutRow(state, 1), null); // one row is always there
  putBack(state, cut);
  assert.deepEqual([ids(state), state.prompt_list.at, state.prompt], [[1, 2], 2, "b"]);
});

test("끝난 줄 비우기 takes the drawn rows that are off; with nothing else left one stays, as not drawn", () => {
  const rows = [{ id: 1, prompt: "a", made: 9 }, { id: 2, prompt: "b", on: true, made: 3 }, { id: 3, prompt: "c" }, { id: 4, prompt: "d", made: 1 }];
  const state = panel({ prompt: "d" }, { rows, at: 4, next: 5 });
  const cut = clearDone(state);
  assert.deepEqual([ids(state), state.prompt_list.at, state.prompt], [[2, 3], 3, "c"]);
  putBack(state, cut);
  assert.deepEqual([ids(state), state.prompt_list.at], [[1, 2, 3, 4], 4]);
  const done = panel({ prompt: "b" }, { rows: [{ id: 1, prompt: "a", made: 9 }, { id: 2, prompt: "b", made: 9 }], at: 2, next: 3 });
  clearDone(done);
  assert.deepEqual([ids(done), done.prompt_list.rows[0].made, done.prompt], [[2], 0, "b"]);
});

test("목록에 넣기: the found prompts behind the others, waiting, the first one picked; rows without words go", () => {
  const state = panel();
  addRow(state); // "+ 추가" pressed and nothing typed
  putFound(state, [
    { title: "빗속 거리", people: "2boys", prompt: "full body, rain" },
    { title: "", people: "", prompt: "cowboy shot, beach" }, // no 인물 수 of its own: the picked row's
    { title: "둘", people: "", prompt: "masterpiece, 1girl, 1boy, standing" }, // it says so itself: none in the box, or it would be there twice
  ]);
  const { rows, at } = state.prompt_list;
  assert.deepEqual(rows.map((row) => [row.title, row.on, row.prompt_char_count, row.prompt]), [
    ["", false, "1boy", "upper body, smirk, rain"],
    ["빗속 거리", true, "2boys", "full body, rain"],
    ["", true, "1boy", "cowboy shot, beach"],
    ["둘", true, "", "masterpiece, 1girl, 1boy, standing"],
  ]);
  assert.equal(at, rows[1].id);
  assert.deepEqual([state.prompt_char_count, state.prompt], ["2boys", "full body, rain"]);
  assert.equal(new Set(ids(state)).size, 4);
});

test("목록에 넣기: what stood in the boxes alone stays off, an edited one too; in a list the rows being written stay as they are", () => {
  const alone = panel({}, { rows: [{ id: 1, prompt: "a", draft: true }], at: 1, next: 2 });
  putFound(alone, [{ title: "", people: "", prompt: "b" }]);
  assert.deepEqual(alone.prompt_list.rows.map(({ on, draft }) => [on, draft]), [[false, false], [true, false]]);
  const list = panel({}, { rows: [{ id: 1, prompt: "a", draft: true }, { id: 2, prompt: "b", made: 1 }], at: 1, next: 3 });
  putFound(list, [{ title: "", people: "", prompt: "c" }]);
  assert.deepEqual(list.prompt_list.rows.map(({ on, draft }) => [on, draft]), [[false, true], [false, false], [true, false]]);
});

test("an untouched panel gets the found prompts alone", () => {
  const state = panel({ prompt_char_count: "", prompt: "" });
  putFound(state, [{ title: "하나", people: "1boy", prompt: "a" }]);
  assert.deepEqual(texts(state), ["a"]);
  assert.equal(state.prompt, "a");
});

test("a row's name: its title, else its first words", () => {
  assert.equal(rowName({ title: "빗속 거리", prompt: "a, b, c, d" }), "빗속 거리");
  assert.equal(rowName({ title: "", prompt: " upper body, smirk,  rain, night" }), "upper body, smirk, rain");
  assert.equal(rowName({ title: "", prompt: "", prompt_character: "hero, cape" }), "hero, cape");
  assert.equal(rowName({ title: "", prompt: " ", prompt_character: "" }), "새 프롬프트");
});
