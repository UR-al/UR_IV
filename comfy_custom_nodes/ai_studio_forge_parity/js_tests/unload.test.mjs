// node:test for 모델 내리기 on the control panel (pack 1.40.0): its two buttons, a press during a run, what a press says it did, and
// the switch that takes the LLMs out before a run.
// Run: cd frontend && npm run test:pack
import assert from "node:assert/strict";
import { test } from "node:test";

import { installFakeDom } from "./fake_dom.mjs";
import { PanelView } from "../web/ai_studio/panel_view.js";
import { createUnloader, unloadText } from "../web/ai_studio/unload_view.js";

installFakeDom();
const IMAGE = "이미지 모델 내리기";
const AFTER = "끝나면 이미지 모델 내리기";
const LLM = "LLM 내리기";
const AUTO = "LLM 자동 내리기";
const BUSY = "내리는 중…";
const GONE = { what: "llm", before: 30.4, after: 1.9, names: ["muse-glimmer"], later: false };
const ANSWERING = { ...GONE, after: 30.4, later: true };

const all = (node) => [node, ...(node.children || []).flatMap((child) => (typeof child === "string" ? [] : all(child)))];
const text = (node) => (typeof node === "string" ? node : node.textContent || (node.children || []).map(text).join(""));
const settled = () => new Promise(setImmediate);

/** The panel with the page's unloader, as studio_main.js joins them; `answers[k]` ends the route's k-th call. */
function panel({ auto = false } = {}) {
  const asked = [];
  const answers = [];
  const notices = [];
  const noop = () => {};
  const unloader = createUnloader({
    route: (path, { what }) => {
      assert.equal(path, "/unload");
      asked.push(what);
      return new Promise((done, fail) => answers.push({ done, fail }));
    },
    notice: (line) => { notices.push(line); },
    auto: () => auto,
    busy: (what, busy) => view.onStudioEvent("unload", { what, busy }),
  });
  const ctx = { choices: async () => ({ items: [] }), fetchChoices: async () => ({}), generate: noop, stop: noop, changed: noop, hasRole: () => true, imageUrl: () => "",
    i2i: { get: () => "", set: noop, url: () => "" }, engineRoom: { nodes: () => [], collapsed: () => false, toggle: noop },
    unload: unloader.press, llmFirst: { get: () => auto, set: (on) => { auto = on; view.renderTop(); } } }; // ComfyUI's setting: its onChange redraws
  const view = new PanelView({ value: "{}" }, ctx);
  const button = (...labels) => all(view.top).find((node) => node.tag === "button" && labels.includes(text(node)));
  const press = (...labels) => button(...labels).listeners.click[0]({});
  const run = (running) => view.onStudioEvent("running", { running });
  return { view, unloader, asked, answers, notices, button, press, run };
}

test("both buttons stand in the top bar, the LLM's switch beside it, before 생성", () => {
  const { view } = panel();
  assert.deepEqual(all(view.top).filter((node) => node.tag === "button").map(text), [IMAGE, LLM, AUTO, "생성 (Ctrl+Enter)"]);
});

test("a press asks once and the button waits for the answer", async () => {
  const { asked, answers, notices, button, press } = panel();
  press(LLM);
  assert.deepEqual(asked, ["llm"]);
  assert.equal(button(LLM), undefined);
  assert.equal(button(BUSY).attrs["aria-disabled"], "true");
  assert.equal(button(BUSY).listeners.click, undefined);
  assert.ok(button(IMAGE).listeners.click); // the other one is free
  answers[0].done(GONE);
  await settled();
  assert.ok(button(LLM).listeners.click);
  assert.deepEqual(notices, [unloadText(GONE)]);
});

test("a press that fails says why, and that an older server has no such route", async () => {
  const { answers, notices, button, press } = panel();
  press(LLM);
  answers[0].fail(new Error("500 timed out"));
  await settled();
  press(IMAGE);
  answers[1].fail(new Error("405 Method Not Allowed"));
  await settled();
  assert.deepEqual(notices, ["모델 내리기 실패: 500 timed out", "모델 내리기: ComfyUI 를 다시 켜면 쓸 수 있음"]);
  assert.ok(button(LLM).listeners.click && button(IMAGE).listeners.click);
});

test("during a run the image models stay until all of it is done, an LLM goes at once", () => {
  const { asked, button, press, run } = panel();
  run(true);
  press(LLM);
  assert.deepEqual(asked, ["llm"]);
  press(AFTER);
  assert.equal(button(AFTER).attrs["aria-pressed"], "true");
  assert.deepEqual(asked, ["llm"]);
  run(false);
  assert.deepEqual(asked, ["llm", "image"]);
});

test("pressed again during the run they stay, and the next run starts without it", () => {
  const { asked, button, press, run } = panel();
  run(true);
  press(AFTER);
  press(AFTER);
  assert.equal(button(AFTER).attrs["aria-pressed"], "false");
  run(false);
  run(true);
  assert.equal(button(AFTER).attrs["aria-pressed"], "false");
  run(false);
  assert.deepEqual(asked, []);
});

test("the button that was pressed keeps the focus", async () => {
  const { view, answers, button, press, run } = panel();
  view.element.root = true; // on the page
  run(true);
  button(AFTER).focus();
  press(AFTER);
  assert.equal(document.activeElement, button(AFTER));
  run(false); // it goes now
  assert.equal(document.activeElement, button(BUSY));
  answers[0].done({ what: "image", before: 24, after: 2, loaded: true });
  await settled();
  assert.equal(document.activeElement, button(IMAGE));
  view.render();
  assert.equal(document.activeElement, button(IMAGE));
  button(AUTO).focus();
  press(AUTO);
  assert.equal(document.activeElement, button(AUTO));
});

test("the switch is off until it is pressed, and asks for nothing by itself", () => {
  const { asked, button, press } = panel();
  const states = [0, 1, 2].map((k) => (k ? press(AUTO) : undefined, button(AUTO).attrs["aria-pressed"]));
  assert.deepEqual(states, ["false", "true", "false"]);
  assert.deepEqual(asked, []);
});

test("switched off, a run asks for nothing; switched on, it waits until the LLMs are gone and says nothing", async () => {
  const { unloader, asked, answers, notices, button, press } = panel();
  await unloader.beforeRun(() => false);
  assert.deepEqual(asked, []);
  press(AUTO);
  let started = false;
  const before = unloader.beforeRun(() => false).then(() => { started = true; });
  await settled();
  assert.deepEqual([asked, started], [["llm"], false]);
  assert.ok(button(BUSY)); // the LLM's button shows what the run waits for
  answers[0].done(GONE);
  await before;
  assert.ok(button(LLM));
  assert.deepEqual(notices, []); // it would push the run's own warnings away
});

test("an LLM that is writing an answer is waited for until it is done, told once", async () => {
  const { unloader, asked, answers, notices } = panel({ auto: true });
  let started = false;
  const before = unloader.beforeRun(() => false).then(() => { started = true; });
  for (const k of [0, 1]) {
    await settled();
    answers[k].done(ANSWERING);
  }
  await settled();
  assert.deepEqual([asked.length, started], [3, false]);
  assert.deepEqual(notices, ["지금 쓰는 답이 끝나면 LLM 을 내리고 생성함: muse-glimmer"]);
  answers[2].done(GONE);
  await before;
  assert.equal(notices.length, 1);
});

test("a run that was given up asks no more", async () => {
  const { unloader, asked, answers } = panel({ auto: true });
  let stopped = false;
  const before = unloader.beforeRun(() => stopped);
  await settled();
  stopped = true;
  answers[0].done(ANSWERING);
  await before;
  assert.equal(asked.length, 1);
});

test("an LLM that cannot be taken out is told, and the run goes on", async () => {
  const { unloader, answers, notices } = panel({ auto: true });
  const before = unloader.beforeRun(() => false);
  await settled();
  answers[0].fail(new Error("500 HTTP Error 401: Unauthorized"));
  await before;
  assert.deepEqual(notices, ["모델 내리기 실패: 500 HTTP Error 401: Unauthorized"]);
});

test("a run waits for a press that is not answered yet, with the switch off too", async () => {
  const { unloader, asked, answers, press } = panel();
  press(LLM);
  let started = false;
  const before = unloader.beforeRun(() => false).then(() => { started = true; });
  await settled();
  assert.equal(started, false);
  answers[0].fail(new Error("500 no")); // nor is a failed one waited for for ever
  await before;
  assert.deepEqual(asked, ["llm"]);
});

test("what it says for the image models", () => {
  const image = (rest) => unloadText({ what: "image", before: 24.1, after: 1.9, loaded: true, ...rest });
  assert.equal(image(), "이미지 모델을 내림 · VRAM 사용 24.1 → 1.9 GB");
  assert.equal(image({ before: 1.9, loaded: false }), "내릴 이미지 모델이 없음 · VRAM 사용 1.9 GB");
  assert.equal(image({ before: 3, loaded: false }), "이미지 모델을 내림 · VRAM 사용 3 → 1.9 GB"); // what the pack itself holds (SAM3)
  assert.equal(image({ before: null, after: null }), "이미지 모델을 내림"); // no CUDA card
  assert.equal(image({ later: true }), "지금 만드는 그림이 끝나면 이미지 모델을 내림");
});

test("what it says for an LLM", () => {
  const llm = (rest) => unloadText({ what: "llm", before: 30.4, after: 1.9, names: ["muse-glimmer"], later: false, ...rest });
  assert.equal(llm(), "LLM 을 내림: muse-glimmer · VRAM 사용 30.4 → 1.9 GB");
  assert.equal(llm({ later: true }), "지금 쓰는 답이 끝나면 LLM 을 내림: muse-glimmer");
  assert.equal(llm({ before: 1.9, names: [] }), "올라와 있는 LLM 이 없음 (Ollama, Strata) · VRAM 사용 1.9 GB");
});
