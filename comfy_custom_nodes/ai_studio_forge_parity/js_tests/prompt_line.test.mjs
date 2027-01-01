// node:test for drawing the prompt list (pack 1.41.0): web/ai_studio/prompt_line.js (whose turn it is, a press during a run, the
// marks of the drawn rows) under the real run controller, with the fake ComfyUI of run_fakes.mjs.
// Run: cd frontend && npm run test:pack
import assert from "node:assert/strict";
import { test } from "node:test";

import { PICKS, POST_SAVE, SAVE, XYZ_ON, emittedOf, finishCell, plan2x2, ref, setup } from "./run_fakes.mjs";
import { PromptLine } from "../web/ai_studio/prompt_line.js";
import { addRow, cutRow, keepBoxes, pickRow, readPromptList } from "../web/ai_studio/prompt_list.js";
import { NOTICES } from "../web/ai_studio/run_controller.js";
import { createRunTimes } from "../web/ai_studio/run_times.js";
import { withDefaults } from "../web/ai_studio/studio_logic.js";

const settled = () => new Promise((done) => setTimeout(done, 0));

/** A panel with these rows (`[prompt, on]`), ids 1, 2, …; `at`: the picked one. */
function panel(rows, { at = 1, ...state } = {}) {
  const live = withDefaults({ ...PICKS, steps: 50, ...state, prompt: rows[at - 1][0] });
  live.prompt_list = readPromptList({ rows: rows.map(([prompt, on = false, title = ""], index) => ({ id: index + 1, prompt, on, title })), at }, live);
  const line = new PromptLine({
    state: () => live,
    changed: () => { shown.changes += 1; },
    runState: (row) => {
      const { prompt_list: _, ...run } = structuredClone(live);
      return { ...run, prompt: row.prompt, prompt_char_count: row.prompt_char_count, prompt_character: row.prompt_character };
    },
    settings: () => JSON.stringify([live.width, live.loras]),
  });
  const shown = {
    live,
    line,
    changes: 0,
    type: (text) => { live.prompt = text; keepBoxes(live); },
    row: (id) => live.prompt_list.rows.find((row) => row.id === id),
    marks: () => live.prompt_list.rows.map((row) => [row.prompt, row.on, row.made, ...(row.draft ? ["draft"] : []), ...(row.error ? [row.error] : [])]),
  };
  return shown;
}

const start = (own, options = {}) => setup({ state: own.live, ...options, line: () => own.line });
const savedState = (entry) => JSON.parse(entry.data.output[SAVE].inputs.studio_state);
const prompts = (api) => api.queued.map((entry) => savedState(entry).prompt);
const runs = (emitted) => emittedOf(emitted, "running").map((event) => event.running);
const notices = (emitted) => emittedOf(emitted, "notice").map((event) => event.text);

async function finish(api, k, filename = `p${k}.png`) {
  finishCell(api, `p${k}`, filename);
  await settled();
}

async function fail(api, k, text) {
  api.fire("execution_start", { prompt_id: `p${k}` });
  api.fire("execution_error", { prompt_id: `p${k}`, exception_message: text });
  await settled();
}

/** Routes whose answers wait for `answer()`: `path` only, every other one answers at once. */
function slowRoute(path) {
  const waiting = [];
  const answers = { "/xyz/plan": (body) => plan2x2(() => ({ prompt: body.state.prompt })), "/xyz/grid": () => ({ grid: ref("g.png"), subgrids: [] }) };
  const route = (asked, body) => (asked === path ? new Promise((done) => { waiting.push((other) => done(other || answers[asked](body))); }) : answers[asked](body));
  return { route, waiting, answer: async (other) => { waiting.shift()(other); await settled(); } };
}

/** The queue calls wait until they are let through one by one, as a plot's cells on their way over the network. */
function slowQueue(api) {
  const waiting = [];
  const queue = api.queuePrompt.bind(api);
  api.queuePrompt = (...args) => new Promise((done) => { waiting.push(() => done(queue(...args))); });
  return async () => { waiting.shift()(); await settled(); };
}

const cancelled = (api) => api.log.filter(([what]) => what === "cancel").map(([, id]) => id);

// ------------------------------------------------------------------------------------------- one after the other

test("the rows that are on are drawn top to bottom, each queued when the one before is done; a drawn row is off with its pictures counted", async () => {
  const own = panel([["first", true], ["off"], ["third", true]]);
  const { api, controller, emitted } = start(own);
  assert.deepEqual(await controller.generate(), { queued: 1 });
  assert.deepEqual(prompts(api), ["first"]);
  await finish(api, 0);
  assert.deepEqual(prompts(api), ["first", "third"]);
  assert.deepEqual(own.marks(), [["first", false, 1], ["off", false, 0], ["third", true, 0]]);
  assert.equal(controller.running, true);
  await finish(api, 1);
  assert.deepEqual(own.marks(), [["first", false, 1], ["off", false, 0], ["third", false, 1]]);
  assert.equal(controller.running, false);
  assert.deepEqual(runs(emitted), [true, true, false]); // no false between the rows: 정지 stays, "끝나면" waits for the last
  await controller.whenIdle();
});

test("생성 draws the picked row although it is off; the other rows that are off stay", async () => {
  const own = panel([["first"], ["second"]], { at: 2 });
  own.row(2).made = 9; // drawn before: again from 0
  const { api, controller } = start(own);
  await controller.generate();
  assert.deepEqual(own.marks(), [["first", false, 0], ["second", true, 0]]);
  await finish(api, 0);
  assert.deepEqual(prompts(api), ["second"]);
  assert.deepEqual(own.marks(), [["first", false, 0], ["second", false, 1]]);
  assert.equal(controller.running, false);
});

test("a prompt written during a run is not drawn half finished: it waits for 뒤에 넣기 or the next 생성", async () => {
  const own = panel([["first", true]]);
  const { api, controller } = start(own);
  await controller.generate();
  addRow(own.live);
  own.type("half wri");
  await finish(api, 0);
  assert.equal(controller.running, false);
  assert.deepEqual(own.marks(), [["first", false, 1], ["half wri", false, 0, "draft"]]);
  own.type("half written no more");
  await controller.generate();
  assert.deepEqual(own.marks(), [["first", false, 1], ["half written no more", true, 0]]);
  await finish(api, 1);
  assert.deepEqual(prompts(api), ["first", "half written no more"]);
});

test("a row waits with the words it has when its turn comes; switched off or taken out, it is left out", async () => {
  const own = panel([["first", true], ["second", true], ["third", true], ["fourth", true]]);
  const { api, controller } = start(own);
  await controller.generate();
  pickRow(own.live, 2);
  own.type("second, rewritten");
  own.row(3).on = false;
  cutRow(own.live, 4);
  await finish(api, 0);
  assert.deepEqual(prompts(api), ["first", "second, rewritten"]);
  await finish(api, 1);
  assert.equal(controller.running, false);
  assert.equal(api.queued.length, 2);
});

test("a run takes the settings of the moment its row begins", async () => {
  const own = panel([["first", true], ["second", true]], { width: 2048 });
  const { api, controller } = start(own);
  await controller.generate();
  own.live.width = 1536;
  await finish(api, 0);
  assert.deepEqual(api.queued.map((entry) => savedState(entry).width), [2048, 1536]);
  await finish(api, 1);
  assert.equal(controller.running, false);
});

test("an X/Y/Z plot is planned for every row with that row's prompt, and its grid is drawn before the next row", async () => {
  const own = panel([["first", true], ["second", true]]);
  const planned = [];
  const route = (path, body) => {
    if (path !== "/xyz/plan") return { grid: ref(`grid${planned.length}.png`), subgrids: [] };
    planned.push([body.state.prompt, "prompt_list" in body.state]);
    return plan2x2(() => ({ prompt: body.state.prompt }));
  };
  const { api, controller, routes, emitted } = start(own, { xyz: XYZ_ON, route });
  assert.deepEqual(await controller.generate(), { queued: 4 });
  assert.deepEqual(planned, [["first", false]]);
  for (const k of [0, 1, 2]) await finish(api, k);
  assert.deepEqual(own.marks()[0], ["first", true, 3]);
  await finish(api, 3);
  assert.deepEqual(routes.map(([path]) => path), ["/xyz/plan", "/xyz/grid", "/xyz/plan"]);
  assert.deepEqual(planned[1], ["second", false]);
  assert.deepEqual(own.marks(), [["first", false, 4], ["second", true, 0]]);
  for (const k of [4, 5, 6, 7]) await finish(api, k);
  assert.deepEqual(own.marks()[1], ["second", false, 4]);
  assert.equal(emittedOf(emitted, "grid").length, 2);
  assert.equal(controller.running, false);
});

test("one prompt without a list runs as it always did, an empty one too", async () => {
  const own = panel([[""]]);
  const { api, controller, emitted } = start(own);
  await controller.generate();
  await finish(api, 0);
  assert.equal(api.queued.length, 1);
  assert.deepEqual(emittedOf(emitted, "running").map(({ running, kind }) => [running, kind]), [[true, "single"], [false, "single"]]);
  assert.deepEqual(emittedOf(emitted, "line").filter(Boolean), []); // nothing about a list
  assert.equal("row" in emittedOf(emitted, "images")[0], false);
});

test("a list with nothing to draw says so", async () => {
  const own = panel([["first"], [""]], { at: 2 });
  const { api, controller, emitted } = start(own);
  await controller.generate();
  assert.equal(api.queued.length, 0);
  assert.equal(controller.running, false);
  assert.deepEqual(notices(emitted), [NOTICES.noPrompt]);
});

test("LLM 을 먼저 내리기 is asked before every row: an LLM may have been used meanwhile", async () => {
  const own = panel([["first", true], ["second", true]]);
  const asked = [];
  const { api, controller } = start(own, { beforeRun: async () => { asked.push(api.queued.length); } });
  await controller.generate();
  await finish(api, 0);
  assert.deepEqual(asked, [0, 1]);
});

// ------------------------------------------------------------------------------------------- a press during a run

test("뒤에 넣기: another row goes to the end and on, and is drawn in the same run", async () => {
  const own = panel([["first", true], ["second"], ["third", true]]);
  const { api, controller } = start(own);
  await controller.generate();
  pickRow(own.live, 2);
  assert.equal(own.line.refusal(), "");
  await controller.generate();
  assert.deepEqual(own.marks(), [["first", true, 0], ["third", true, 0], ["second", true, 0]]);
  for (const k of [0, 1, 2]) await finish(api, k);
  assert.deepEqual(prompts(api), ["first", "third", "second"]);
  assert.equal(controller.running, false);
});

test("a row that had its turn comes again in the same run when it is asked for: switched on, or put behind with other words", async () => {
  const own = panel([["first", true], ["second", true], ["third", true]]);
  const { api, controller } = start(own);
  await controller.generate();
  await finish(api, 0);
  await finish(api, 1);
  Object.assign(own.row(2), { on: true, made: 0 }); // its switch
  pickRow(own.live, 1);
  own.type("first, at night");
  assert.equal(own.line.refusal(), "");
  await controller.generate();
  assert.deepEqual(own.marks(), [["second", true, 0], ["third", true, 0], ["first, at night", true, 0]]);
  assert.match(own.line.refusal(), /줄 서/);
  for (const k of [2, 3, 4]) await finish(api, k);
  assert.deepEqual(prompts(api), ["first", "second", "third", "second", "first, at night"]);
  assert.equal(controller.running, false);
});

test("a row that failed waits for nobody: 뒤에 넣기 takes it, mended or as it is", async () => {
  const own = panel([["first", true], ["second", true]]);
  const { api, controller } = start(own);
  await controller.generate();
  await fail(api, 0, "CUDA out of memory");
  assert.equal(own.line.refusal(), "");
  await controller.generate();
  assert.deepEqual(own.marks(), [["second", true, 0], ["first", true, 0]]);
  await finish(api, 1);
  await finish(api, 2);
  assert.deepEqual(prompts(api), ["first", "second", "first"]);
  assert.deepEqual(own.marks(), [["second", false, 1], ["first", false, 1]]);
});

test("뒤에 넣기 on the row being drawn, its words changed: the drawn words stay there, the new ones are a row of their own", async () => {
  const own = panel([["first", true, "제목"]], { prompt_char_count: "1boy" });
  const { api, controller } = start(own);
  await controller.generate();
  own.type("first, at night");
  await controller.generate();
  const { rows, at } = own.live.prompt_list;
  assert.deepEqual(rows.map(({ id, title, on, prompt, prompt_char_count: people }) => [id, title, on, prompt, people]),
    [[1, "제목", true, "first", "1boy"], [2, "", true, "first, at night", "1boy"]]);
  assert.deepEqual([at, own.live.prompt], [2, "first, at night"]); // still in the boxes
  await finish(api, 0);
  assert.deepEqual(own.marks()[0], ["first", false, 1]);
  await finish(api, 1);
  assert.deepEqual(prompts(api), ["first", "first, at night"]);
});

test("the same prompt goes behind only with other settings", async () => {
  const own = panel([["first", true, "제목"]], { width: 2048 });
  const { api, controller, emitted } = start(own);
  await controller.generate();
  assert.match(own.line.refusal(), /같음/);
  await controller.generate(); // Ctrl+Enter: the button is greyed, the key is not
  assert.equal(own.live.prompt_list.rows.length, 1);
  assert.deepEqual(notices(emitted), [own.line.refusal()]);
  own.live.width = 1536;
  assert.equal(own.line.refusal(), "");
  await controller.generate();
  assert.deepEqual(own.live.prompt_list.rows.map((row) => [row.title, row.prompt, row.on]), [["제목", "first", true], ["제목", "first", true]]);
  await finish(api, 0);
  assert.deepEqual(api.queued.map((entry) => savedState(entry).width), [2048, 1536]);
});

test("a row that waits already, or has no words, does not go behind", async () => {
  const own = panel([["first", true], ["second", true], [""]]);
  const { api, controller, emitted } = start(own);
  await controller.generate();
  pickRow(own.live, 2);
  assert.match(own.line.refusal(), /줄 서/);
  await controller.generate();
  pickRow(own.live, 3);
  assert.match(own.line.refusal(), /비어/);
  await controller.generate();
  assert.equal(notices(emitted).length, 2);
  assert.equal(own.live.prompt_list.rows.length, 3);
  assert.equal(api.queued.length, 1);
});

test("a double click while the first plot is still planned starts it once", async () => {
  const own = panel([["first", true]]);
  let answer;
  const route = (path) => (path === "/xyz/plan" ? new Promise((done) => { answer = () => done(plan2x2()); }) : { grid: ref("g.png"), subgrids: [] });
  const { api, controller, routes } = start(own, { xyz: XYZ_ON, route });
  const first = controller.generate();
  await controller.generate();
  answer();
  assert.deepEqual(await first, { queued: 4 });
  assert.equal(routes.length, 1);
  assert.equal(own.live.prompt_list.rows.length, 1);
  assert.equal(api.queued.length, 4);
});

test("a press during a gallery run starts the list when that run is over, without the picked row of that time", async () => {
  const item = { image: ref("a.png"), record: { state: { ...PICKS }, seed: 5 } };
  const own = panel([["first"], ["second"]]);
  const { api, controller, emitted } = start(own);
  await controller.runPost("hires", item);
  assert.equal(own.line.refusal(), "");
  await controller.generate();
  assert.deepEqual(own.marks(), [["second", false, 0], ["first", true, 0]]);
  pickRow(own.live, 2);
  finishPost(api, 0);
  await settled();
  assert.deepEqual(api.queued.map((entry) => entry.options?.partialExecutionTargets?.length ?? 0), [1, 0]);
  assert.equal(savedState(api.queued[1]).prompt, "first");
  assert.deepEqual(runs(emitted), [true, true]);
  await finish(api, 1);
  assert.deepEqual(own.marks(), [["second", false, 0], ["first", false, 1]]);
  assert.deepEqual(runs(emitted), [true, true, false]);
});

function finishPost(api, k) {
  api.fire("execution_start", { prompt_id: `p${k}` });
  api.fire("executed", { prompt_id: `p${k}`, node: POST_SAVE, display_node: POST_SAVE, output: { images: [ref("post.png")] } });
  api.fire("execution_success", { prompt_id: `p${k}` });
}

test("a list that goes on from a gallery run and draws nothing: the views hear that all is over", async () => {
  const own = panel([["first"], ["second", true]]);
  const { route, answer } = slowRoute("/xyz/plan");
  const { api, controller, emitted } = start(own, { xyz: XYZ_ON, route });
  await controller.runPost("hires", { image: ref("a.png"), record: { state: { ...PICKS }, seed: 5 } });
  await controller.generate();
  finishPost(api, 0);
  await settled();
  for (const name of ["second", "first"]) {
    assert.equal(own.line.running.name, name);
    await controller.skip();
    await answer();
  }
  assert.deepEqual([controller.running, api.queued.length, runs(emitted)], [false, 1, [true, false]]);
});

test("a gallery run alone starts no list, whatever rows are on; its 정지 takes the press behind it back", async () => {
  const item = { image: ref("a.png"), record: { state: { ...PICKS }, seed: 5 } };
  const own = panel([["first", true], ["second", true]]);
  const { api, controller, emitted } = start(own);
  await controller.runPost("hires", item);
  finishPost(api, 0);
  await settled();
  assert.equal(api.queued.length, 1);
  await controller.runPost("hires", item);
  await controller.generate();
  await controller.stop();
  await settled();
  assert.equal(api.queued.length, 2);
  assert.equal(controller.running, false);
  assert.deepEqual(runs(emitted), [true, false, true, false]);
});

// ------------------------------------------------------------------------------------------- 정지 and 건너뛰기

test("정지 ends it all: the row being drawn and those behind it stay on", async () => {
  const own = panel([["first", true], ["second", true]]);
  const { api, controller, emitted } = start(own, { xyz: XYZ_ON });
  await controller.generate();
  await finish(api, 0);
  await controller.stop();
  await settled();
  assert.deepEqual(own.marks(), [["first", true, 1], ["second", true, 0]]);
  assert.equal(api.queued.length, 4);
  assert.equal(controller.running, false);
  assert.deepEqual(runs(emitted), [true, false]);
  await controller.generate(); // from the start again
  assert.deepEqual(own.marks()[0], ["first", true, 0]);
  assert.equal(api.queued.length, 8);
});

test("정지, then 생성: the rows that were not drawn go on; the drawn one is not drawn again, picked or not", async () => {
  const own = panel([["first", true], ["second", true], ["third", true]]);
  const { api, controller } = start(own);
  await controller.generate();
  await finish(api, 0);
  await controller.stop();
  await settled();
  assert.deepEqual(own.marks(), [["first", false, 1], ["second", true, 0], ["third", true, 0]]);
  await controller.generate();
  await finish(api, 2);
  await finish(api, 3);
  assert.deepEqual(prompts(api).slice(2), ["second", "third"]);
  assert.deepEqual(own.marks(), [["first", false, 1], ["second", false, 1], ["third", false, 1]]);
});

test("정지 with one prompt leaves nothing waiting: a row added later is drawn alone", async () => {
  const own = panel([["first"]]);
  const { controller } = start(own);
  await controller.generate();
  await controller.stop();
  await settled();
  assert.equal(own.row(1).on, false);
});

test("건너뛰기 gives up the row being drawn and goes on", async () => {
  const own = panel([["first", true], ["second", true], ["third", true]]);
  const { api, controller, emitted } = start(own, { xyz: XYZ_ON });
  await controller.generate();
  await finish(api, 0);
  api.fire("execution_start", { prompt_id: "p1" });
  await controller.skip();
  await settled();
  assert.ok(api.log.some(([what, id]) => what === "cancel" && id === "p1"));
  assert.deepEqual(own.marks(), [["first", false, 1], ["second", true, 0], ["third", true, 0]]);
  assert.equal(api.queued.length, 8);
  await controller.skip(); // nothing of it was drawn: off, no mark
  await settled();
  assert.deepEqual(own.marks().slice(1), [["second", false, 0], ["third", true, 0]]);
  assert.equal(controller.running, true);
  assert.deepEqual(notices(emitted), []);
});

test("건너뛰기 while the row's cells are still being queued: the next row begins when that is over, one row at a time", async () => {
  const own = panel([["first", true], ["second", true], ["third", true]]);
  const { route, waiting, answer } = slowRoute("/xyz/plan");
  const { api, controller, emitted } = start(own, { xyz: XYZ_ON, route });
  const letOne = slowQueue(api);
  const pressed = controller.generate();
  await answer();
  await letOne();
  const skipped = controller.skip();
  await settled();
  assert.equal(own.line.running.name, "first"); // its second cell is on its way
  await letOne();
  await Promise.all([pressed, skipped]);
  await settled();
  assert.deepEqual(cancelled(api), ["p0", "p1"]);
  assert.equal(own.line.running.name, "second");
  assert.equal(waiting.length, 1); // the second row's plan alone is asked for
  await answer();
  for (let k = 0; k < 4; k++) await letOne();
  assert.deepEqual(prompts(api), ["first", "first", "second", "second", "second", "second"]);
  await controller.stop();
  await settled();
  assert.deepEqual(cancelled(api), ["p0", "p1", "p2", "p3", "p4", "p5"]);
  assert.deepEqual(own.marks(), [["first", false, 0], ["second", true, 0], ["third", true, 0]]);
  assert.deepEqual(runs(emitted), [true, true, false]);
});

test("건너뛰기 on the first row while it waits for room in the VRAM: the next row begins", async () => {
  const own = panel([["first", true], ["second", true]]);
  const waiting = [];
  const { api, controller, emitted } = start(own, { beforeRun: () => new Promise((done) => { waiting.push(done); }) });
  const pressed = controller.generate();
  await settled();
  await controller.skip();
  await pressed;
  await settled();
  assert.equal(waiting.length, 2);
  waiting[1]();
  await settled();
  assert.deepEqual(prompts(api), ["second"]);
  await finish(api, 0);
  assert.deepEqual(own.marks(), [["first", false, 0], ["second", false, 1]]);
  assert.deepEqual([notices(emitted), runs(emitted)], [[], [true, true, false]]);
});

test("건너뛰기 while a row is being planned: it is not queued, the one after it is", async () => {
  const own = panel([["first", true], ["second", true]]);
  const { route, answer } = slowRoute("/xyz/plan");
  const { api, controller } = start(own, { xyz: XYZ_ON, route });
  const pressed = controller.generate();
  await controller.skip();
  await answer();
  assert.deepEqual(await pressed, { queued: 0 });
  assert.equal(own.line.running.name, "second");
  await answer();
  assert.deepEqual(prompts(api), ["second", "second", "second", "second"]);
  assert.deepEqual(own.marks(), [["first", false, 0], ["second", true, 0]]);
});

test("정지 or 건너뛰기 while the grid of a finished plot is made: the row is drawn all the same", async () => {
  for (const what of ["stop", "skip"]) {
    const own = panel([["first", true], ["second", true]]);
    const { route, answer } = slowRoute("/xyz/grid");
    const { api, controller, emitted } = start(own, { xyz: XYZ_ON, route });
    await controller.generate();
    for (const k of [0, 1, 2, 3]) await finish(api, k);
    assert.equal(own.line.running.name, "first");
    await controller[what]();
    await answer();
    assert.deepEqual(own.marks(), [["first", false, 4], ["second", true, 0]], what);
    assert.equal(emittedOf(emitted, "grid").length, 1);
    assert.equal(api.queued.length, what === "stop" ? 4 : 8);
    assert.equal(controller.running, what === "skip");
    assert.deepEqual(cancelled(api), []);
  }
});

test("정지 while the next row is being planned: that row is not queued", async () => {
  const own = panel([["first", true], ["second", true]]);
  let answer;
  let plans = 0;
  const route = (path) => {
    if (path !== "/xyz/plan") return { grid: ref("g.png"), subgrids: [] };
    plans += 1;
    return plans === 1 ? plan2x2() : new Promise((done) => { answer = () => done(plan2x2()); });
  };
  const { api, controller, emitted } = start(own, { xyz: XYZ_ON, route });
  await controller.generate();
  for (const k of [0, 1, 2, 3]) await finish(api, k);
  assert.equal(plans, 2);
  assert.equal(controller.running, true);
  await controller.stop();
  answer();
  await settled();
  assert.equal(api.queued.length, 4);
  assert.equal(controller.running, false);
  assert.deepEqual(own.marks(), [["first", false, 4], ["second", true, 0]]);
  assert.deepEqual(runs(emitted), [true, false]);
  assert.equal(own.line.running, null); // no "뽑는 중" is left in the list
});

// ------------------------------------------------------------------------------------------- what goes wrong

test("refused at the press: the notice, and no row is touched", async () => {
  const own = panel([["first", true], ["second", true]], { vae: "" });
  const { api, controller, emitted } = start(own);
  assert.ok((await controller.generate()).notice);
  assert.equal(api.queued.length, 0);
  assert.equal(controller.running, false);
  assert.deepEqual(own.marks(), [["first", true, 0], ["second", true, 0]]);
  assert.deepEqual([notices(emitted).length, runs(emitted)], [1, []]);
});

test("a later row whose plan is refused stays on with the reason, and the rest are drawn", async () => {
  const own = panel([["first", true], ["second", true], ["third", true]]);
  const route = (path, body) => {
    if (path !== "/xyz/plan") return { grid: ref("g.png"), subgrids: [] };
    return body.state.prompt === "second" ? { cells: [], order: [], labels: {}, errors: ["LoRA: 찾을 말이 없음"] } : plan2x2(() => ({ prompt: body.state.prompt }));
  };
  const { api, controller, emitted } = start(own, { xyz: XYZ_ON, route });
  await controller.generate();
  for (const k of [0, 1, 2, 3]) await finish(api, k);
  assert.deepEqual(own.marks(), [["first", false, 4], ["second", true, 0, "LoRA: 찾을 말이 없음"], ["third", true, 0]]);
  assert.deepEqual(notices(emitted), ["LoRA: 찾을 말이 없음"]);
  for (const k of [4, 5, 6, 7]) await finish(api, k);
  assert.deepEqual(own.marks()[2], ["third", false, 4]);
  assert.equal(controller.running, false);
  pickRow(own.live, 2);
  await controller.generate(); // it is tried again, and refused at the press this time
  assert.equal(api.queued.length, 8);
  assert.equal(controller.running, false);
});

test("whatever goes wrong before a row is queued is that row's error: the run goes on, and ends", async () => {
  const own = panel([["first", true], ["second", true], ["third", true]]);
  let broken = false;
  const loras = () => {
    if (broken) throw new Error("no list");
    return [];
  };
  const { api, controller, emitted } = start(own, { loras });
  await controller.generate();
  broken = true;
  await finish(api, 0);
  broken = false;
  assert.deepEqual(own.marks(), [["first", false, 1], ["second", true, 0, "no list"], ["third", true, 0, "no list"]]);
  assert.deepEqual([controller.running, own.line.running, runs(emitted)], [false, null, [true, false]]);
  await controller.generate();
  assert.equal(own.line.running.name, "second");
});

test("a row that fails while it is drawn stays on with the error, the next one is drawn", async () => {
  const own = panel([["first", true], ["second", true]]);
  const { api, controller } = start(own);
  await controller.generate();
  api.fire("execution_start", { prompt_id: "p0" });
  api.fire("execution_error", { prompt_id: "p0", exception_message: "CUDA out of memory" });
  await settled();
  assert.deepEqual(own.marks()[0], ["first", true, 0, "CUDA out of memory"]);
  await finish(api, 1);
  assert.deepEqual(own.marks(), [["first", true, 0, "CUDA out of memory"], ["second", false, 1]]);
  assert.equal(controller.running, false);
  await controller.generate();
  assert.deepEqual(own.marks()[0], ["first", true, 0]); // being tried again
});

test("a plot that lost some of its cells is a drawn row; one stopped from ComfyUI's queue is not", async () => {
  const own = panel([["first", true], ["second", true], ["third", true]]);
  const { api, controller } = start(own, { xyz: XYZ_ON });
  await controller.generate();
  api.fire("execution_start", { prompt_id: "p0" });
  api.fire("execution_error", { prompt_id: "p0", exception_message: "boom" });
  for (const k of [1, 2, 3]) await finish(api, k);
  assert.deepEqual(own.marks()[0], ["first", false, 3]);
  for (const k of [4, 5, 6, 7]) {
    api.fire("execution_start", { prompt_id: `p${k}` });
    api.fire("execution_interrupted", { prompt_id: `p${k}` });
    await settled();
  }
  assert.deepEqual(own.marks()[1], ["second", true, 0, NOTICES.interrupted]);
  assert.equal(api.queued.length, 12);
});

test("the server refuses a row's prompt: the first one ends the run, a later one is marked", async () => {
  const own = panel([["first", true], ["second", true]]);
  const { api, controller, emitted } = start(own);
  api.failNext = new Error("Prompt outputs failed validation");
  assert.match((await controller.generate()).notice, /failed validation/);
  await settled();
  assert.equal(api.queued.length, 0);
  assert.equal(controller.running, false);
  assert.deepEqual(own.marks(), [["first", true, 0], ["second", true, 0]]);
  assert.deepEqual(runs(emitted), [true, false]);
  await controller.generate();
  api.failNext = new Error("Prompt outputs failed validation");
  await finish(api, 0);
  assert.deepEqual(own.marks(), [["first", false, 1], ["second", true, 0, "Prompt outputs failed validation"]]);
  assert.equal(controller.running, false);
});

test("the server refuses every cell of a later plot: the row says why, and the one after it is drawn, alone", async () => {
  const own = panel([["first", true], ["second", true], ["third", true], ["fourth", true]]);
  const { route, waiting, answer } = slowRoute("/xyz/plan");
  const { api, controller, emitted } = start(own, { xyz: XYZ_ON, route });
  const queue = api.queuePrompt.bind(api);
  api.queuePrompt = async (number, data, options) => {
    if (savedState({ data }).prompt === "second") throw new Error("Value not in list: lora_name");
    return queue(number, data, options);
  };
  void controller.generate();
  await answer();
  for (const k of [0, 1, 2, 3]) await finish(api, k);
  await answer(); // the second row's plan
  assert.equal(waiting.length, 1); // the third row's
  await answer();
  assert.deepEqual(prompts(api).slice(4), ["third", "third", "third", "third"]);
  assert.deepEqual(own.marks(), [["first", false, 4], ["second", true, 0, "Value not in list: lora_name"], ["third", true, 0], ["fourth", true, 0]]);
  for (const k of [4, 5, 6, 7]) await finish(api, k);
  await answer();
  for (const k of [8, 9, 10, 11]) await finish(api, k);
  assert.deepEqual(own.marks().map((mark) => mark[2]), [4, 0, 4, 4]);
  assert.equal(controller.running, false);
  assert.deepEqual(runs(emitted).filter((running) => !running), [false]);
});

test("the drawn row was rewritten meanwhile: it is off, and its new words are not drawn", async () => {
  const own = panel([["first", true], ["second", true]]);
  const { api, controller } = start(own);
  await controller.generate();
  own.type("first, rewritten");
  await finish(api, 0);
  assert.deepEqual(own.marks()[0], ["first, rewritten", false, 0, "draft"]);
  await finish(api, 1);
  assert.equal(api.queued.length, 2);
});

// ------------------------------------------------------------------------------------------- what the views are told

test("the views hear which prompt of how many it is, with the rows behind as the list has them now", async () => {
  const own = panel([["first", true, "하나"], ["second", true], ["third"]]);
  const { api, controller, emitted } = start(own);
  await controller.generate();
  const last = () => emittedOf(emitted, "line").at(-1);
  assert.deepEqual(last(), { at: 0, rows: [{ no: 1, name: "하나", state: "now" }, { no: 2, name: "second", state: "wait" }] });
  pickRow(own.live, 3);
  await controller.generate();
  assert.deepEqual(last().rows.map((row) => row.name), ["하나", "second", "third"]);
  own.row(2).on = false;
  controller.showLine(); // the panel calls it when the list changed
  assert.deepEqual(last().rows.map((row) => row.name), ["하나", "third"]);
  await finish(api, 0);
  assert.deepEqual(last(), { at: 1, rows: [{ no: 1, name: "하나", state: "done" }, { no: 3, name: "third", state: "now" }] });
  await finish(api, 1);
  assert.equal(last(), null);
});

test("a row that failed or was skipped is told apart", async () => {
  const own = panel([["a", true], ["b", true], ["c", true]]);
  const { api, controller, emitted } = start(own);
  await controller.generate();
  await controller.skip();
  await settled();
  api.fire("execution_error", { prompt_id: "p1", exception_message: "boom" });
  await settled();
  assert.deepEqual(emittedOf(emitted, "line").at(-1).rows.map((row) => row.state), ["skip", "fail", "now"]);
});

test("the pictures of a list say their row; the gallery makes room once a press", async () => {
  const own = panel([["first", true, "하나"], ["second", true]]);
  const xyz = { ...XYZ_ON, options: { ...XYZ_ON.options, include_images: true } };
  const { api, controller, emitted } = start(own, { xyz });
  await controller.generate();
  for (let k = 0; k < 8; k++) await finish(api, k);
  const told = emitted.filter(([type]) => type === "images" || type === "grid").map(([type, { row, replace }]) => [type, row.no, row.name, replace]);
  assert.deepEqual(told.map(([type]) => type), ["images", "images", "images", "images", "grid", "images", "images", "images", "images", "grid"]);
  assert.deepEqual(told.map(([, no]) => no), [1, 1, 1, 1, 1, 2, 2, 2, 2, 2]);
  assert.deepEqual(told.map((entry) => entry[3]), [true, ...new Array(9).fill(false)]);
  const keys = new Set(emittedOf(emitted, "images").map(({ row }) => row.key));
  assert.equal(keys.size, 2);
  await controller.generate(); // the second row again: pictures of another run
  await finish(api, 8);
  assert.equal(keys.has(emittedOf(emitted, "images").at(-1).row.key), false);
  assert.equal(emittedOf(emitted, "images").at(-1).replace, true);
});

test("the run's end says how long all of it took", async () => {
  let clock = 1000;
  const own = panel([["first", true], ["second", true]]);
  const { api, controller, emitted } = start(own, { now: () => clock });
  await controller.generate();
  clock = 4000;
  await finish(api, 0);
  clock = 9000;
  await finish(api, 1);
  assert.deepEqual(emittedOf(emitted, "running").at(-1), { running: false, kind: "single", elapsed: 8000 });
});

test("the time left is the plot's and the waiting rows'; finished pictures teach the times", async () => {
  let clock = 0;
  const own = panel([["first", true], ["second", true]], { width: 1024, height: 1024 });
  const times = createRunTimes();
  const { api, controller, emitted } = start(own, { now: () => clock, times });
  const tell = (k, value) => api.fire("progress", { prompt_id: `p${k}`, node: "1", value, max: 50 });
  await controller.generate();
  api.fire("execution_start", { prompt_id: "p0" });
  tell(0, 0);
  clock = 20000;
  tell(0, 10);
  const [early] = emittedOf(emitted, "progress").slice(-1);
  assert.deepEqual([early.eta, early.left], [80, 180]); // 100 s a picture so far, and another one waits
  clock = 110000;
  api.fire("executed", { prompt_id: "p0", node: SAVE, output: { images: [ref("a.png")] } });
  api.fire("execution_success", { prompt_id: "p0" });
  await settled();
  assert.equal(times.guess(own.live), 110);
  api.fire("execution_start", { prompt_id: "p1" });
  tell(1, 0);
  clock = 130000;
  tell(1, 10);
  const [late] = emittedOf(emitted, "progress").slice(-1);
  assert.deepEqual([late.eta, late.left], [90, 90]); // 110 s a picture is known now: decoding and saving too
});

test("a picture's workflow has its own prompt in the panel, not the list", async () => {
  const own = panel([["first", true], ["second", true]]);
  const workflow = { nodes: [{ type: "Other", widgets_values: ["x"] }, { type: "AIStudioPanel", widgets_values: [JSON.stringify(own.live), ""] }] };
  const { api, controller } = start(own, { workflow });
  await controller.generate();
  await finish(api, 0);
  const saved = api.queued.map((entry) => JSON.parse(entry.data.workflow.nodes[1].widgets_values[0]));
  assert.deepEqual(saved.map((state) => [state.prompt, "prompt_list" in state, state.steps]), [["first", false, 50], ["second", false, 50]]);
  assert.equal(JSON.parse(workflow.nodes[1].widgets_values[0]).prompt_list.rows.length, 2); // the graph's own is left alone
  assert.deepEqual(api.queued[1].data.workflow.nodes[0], workflow.nodes[0]);
});

test("같은 시드 and Hires: that picture's own boxes and switches are in its workflow, not the picked row's", async () => {
  const own = panel([["first"], ["second"]], { prompt_char_count: "1boy", prompt_artist: "@panel" });
  const workflow = { nodes: [{ type: "AIStudioPanel", widgets_values: [JSON.stringify(own.live)] }] };
  const drawn = { prompt: "drawn then", prompt_char_count: "2boys", prompt_artist: "@its own", prompt_artist_on: false, negative: "its own too" };
  const parameters = "2boys, read from text\nNegative prompt: bad\nSteps: 20, Sampler: Euler, CFG scale: 3, Seed: 7, Size: 1024x1024";
  const { api, controller } = start(own, { workflow, parameters });
  const saved = () => JSON.parse(api.queued.at(-1).data.workflow.nodes[0].widgets_values[0]);
  for (const act of [(item) => controller.runPost("hires", item), (item) => controller.sameSeed(item)]) {
    await act({ image: ref("a.png"), record: { state: { ...PICKS, ...drawn }, seed: 5 } });
    assert.deepEqual(Object.fromEntries(Object.keys(drawn).map((key) => [key, saved()[key]])), drawn);
    assert.deepEqual(["prompt_list" in saved(), saved().steps], [false, 50]);
    await controller.stop();
    await act({ image: ref("b.png") }); // made elsewhere: its text has one prompt, and no switches
    assert.deepEqual([saved().prompt, saved().prompt_char_count, saved().prompt_artist, saved().prompt_artist_on, saved().negative], ["2boys, read from text", "", "", true, "bad"]);
    await controller.stop();
  }
});

// ------------------------------------------------------------------------------------------- another workflow is opened

test("the panel is gone at a row's turn: the run ends with a notice; the drawn row is marked when the panel is back", async () => {
  const own = panel([["first", true], ["second", true]]);
  const elsewhere = panel([["not this one", true]]);
  let open = own;
  const { api, controller, emitted } = setup({ state: own.live, line: () => open?.line });
  await controller.generate();
  open = elsewhere;
  await finish(api, 0);
  assert.equal(api.queued.length, 1);
  assert.equal(controller.running, false);
  assert.match(notices(emitted).at(-1), /남은 프롬프트/);
  controller.attach();
  assert.deepEqual(elsewhere.marks(), [["not this one", true, 0]]);
  open = own;
  controller.attach();
  assert.deepEqual(own.marks(), [["first", false, 1], ["second", true, 0]]);
});

test("the panel is gone when the last row is done: nothing was left, so nothing is said", async () => {
  const own = panel([["first", true], ["second"]]);
  let open = own;
  const { api, controller, emitted } = setup({ state: own.live, line: () => open?.line });
  await controller.generate();
  open = null;
  await finish(api, 0);
  assert.equal(controller.running, false);
  assert.deepEqual(notices(emitted), []);
  open = own;
  controller.attach();
  assert.deepEqual(own.marks(), [["first", false, 1], ["second", false, 0]]);
});

test("another workflow is opened while a row is planned or waits for room in the VRAM: that graph is not drawn, and the studio is free again", async () => {
  for (const when of ["/xyz/plan", "beforeRun"]) {
    const own = panel([["first", true]]);
    let open = own;
    let goOn;
    const { route, answer } = slowRoute(when);
    const getState = () => {
      if (!open) throw new Error(NOTICES.noPanel);
      return withDefaults(open.live);
    };
    const beforeRun = when === "beforeRun" ? () => new Promise((done) => { goOn = done; }) : undefined;
    const { api, controller, emitted } = setup({ state: own.live, xyz: XYZ_ON, route, line: () => open?.line, getState, beforeRun });
    const pressed = controller.generate();
    await settled();
    open = null;
    if (goOn) goOn();
    else await answer();
    assert.deepEqual(await pressed, { queued: 0 }, when);
    await settled();
    assert.equal(controller.running, false);
    assert.equal(api.queued.length, 0);
    assert.deepEqual(notices(emitted), [NOTICES.panelGone]);
    assert.equal(runs(emitted).at(-1) ?? false, false);
    open = own;
    controller.attach();
    assert.equal(own.line.running, null);
    const again = controller.generate();
    await settled();
    if (goOn) goOn();
    else await answer();
    assert.deepEqual(await again, { queued: 4 });
  }
});

test("뒤에 넣기 in another studio workflow: its list begins when the run is over", async () => {
  const own = panel([["first", true], ["second", true]]);
  const elsewhere = panel([["there"], ["not asked for"]]);
  let open = own;
  const { api, controller, emitted } = setup({ state: own.live, line: () => open?.line });
  await controller.generate();
  open = elsewhere;
  controller.attach();
  assert.equal(elsewhere.line.refusal(), "");
  await controller.generate();
  assert.match(elsewhere.line.refusal(), /줄 서/);
  await finish(api, 0);
  assert.deepEqual(prompts(api), ["first", "there"]);
  assert.equal(runs(emitted).includes(false), false);
  await finish(api, 1);
  assert.deepEqual(elsewhere.marks(), [["not asked for", false, 0], ["there", false, 1]]);
  assert.deepEqual([controller.running, runs(emitted).at(-1)], [false, false]);
});

test("two lists whose panel was gone at the end of their row: each learns of it when it is back", async () => {
  const lists = [panel([["a", true]]), panel([["b", true]])];
  let open = lists[0];
  const { api, controller } = setup({ state: lists[0].live, line: () => open?.line });
  await controller.generate();
  open = null;
  await finish(api, 0);
  open = lists[1];
  controller.attach();
  await controller.generate();
  open = null;
  await finish(api, 1);
  for (const list of lists) {
    open = list;
    controller.attach();
    assert.deepEqual(list.marks().map((mark) => mark.slice(1)), [[false, 1]]);
  }
});

test("a panel drawn anew while the first row is planned hears of a run only when there is one", async () => {
  const own = panel([["first", true]]);
  const { route, answer } = slowRoute("/xyz/plan");
  const { controller, emitted } = start(own, { xyz: XYZ_ON, route });
  const pressed = controller.generate();
  controller.attach();
  await answer({ cells: [], order: [], labels: {}, errors: ["LoRA: 찾을 말이 없음"] });
  await pressed;
  await settled();
  assert.deepEqual([controller.running, runs(emitted)], [false, []]);
});

test("undo and redo during a run bring back older words, not where the rows stand", async () => {
  const own = panel([["first", true], ["second, rewritten", true], ["third", true], ["fourth", true]]);
  const older = panel([["first", true], ["second", true], ["third", true], ["fourth", false], ["taken out since", true]]);
  let open = own;
  const { api, controller } = setup({ state: own.live, line: () => open?.line });
  await controller.generate();
  await finish(api, 0);
  own.row(3).on = false;
  older.line.restore(own.line.keep());
  assert.equal(older.changes, 0); // saving the panel right after an undo would end ComfyUI's redo
  open = older;
  controller.attach();
  assert.deepEqual(older.marks(), [["first", false, 1], ["second", true, 0], ["third", false, 0], ["fourth", true, 0], ["taken out since", true, 0]]);
  await finish(api, 1);
  assert.deepEqual(older.marks()[1], ["second", false, 0, "draft"]); // drawn with the words that the undo took back
  await finish(api, 2);
  await finish(api, 3);
  assert.deepEqual(prompts(api), ["first", "second, rewritten", "fourth", "taken out since"]);
});

test("rows that an undo takes away come back with redo as they stood, and with what the run did meanwhile", async () => {
  const pasted = [["old"], ["first", true], ["second", true], ["third", true]];
  const [own, before, again] = [panel(pasted), panel([["old"]]), panel(pasted)];
  let open = own;
  const { api, controller } = setup({ state: own.live, line: () => open?.line });
  const undoTo = (other) => {
    other.line.restore(open.line.keep());
    open = other;
    controller.attach();
  };
  await controller.generate();
  await finish(api, 0);
  undoTo(before);
  await finish(api, 1); // its row is away
  assert.equal(controller.running, false);
  assert.equal(before.live.prompt_list.next, 5); // a new row never gets the id of one that may come back
  undoTo(again);
  assert.deepEqual(again.marks(), [["old", false, 0], ["first", false, 1], ["second", false, 1], ["third", true, 0]]);
  await controller.generate();
  await finish(api, 2);
  assert.deepEqual(prompts(api), ["first", "second", "third"]);
  assert.equal(controller.running, false);
});

test("a drawn row that was taken out by hand comes back with undo as it went, not as it once waited", async () => {
  const own = panel([["first", true], ["second", true]]);
  const older = panel([["first", true], ["second", true]]);
  const { api, controller } = start(own);
  await controller.generate();
  await finish(api, 0);
  own.line.leave(cutRow(own.live, 1).cut.map(({ row }) => row));
  older.line.restore(own.line.keep());
  assert.deepEqual(older.marks(), [["first", false, 1], ["second", true, 0]]);
});

test("undo while a gallery run goes on: the list that was put behind it still begins", async () => {
  const own = panel([["first"], ["second"]]);
  const older = panel([["first"], ["second"]]);
  let open = own;
  const { api, controller } = setup({ state: own.live, line: () => open?.line });
  await controller.runPost("hires", { image: ref("a.png"), record: { state: { ...PICKS }, seed: 5 } });
  await controller.generate();
  older.line.restore(own.line.keep());
  open = older;
  controller.attach();
  finishPost(api, 0);
  await settled();
  assert.equal(savedState(api.queued[1]).prompt, "first");
});

test("the panel is drawn anew during a run (ComfyUI's undo): it learns of the run and the list goes on", async () => {
  const own = panel([["first", true], ["second", true]]);
  const again = panel([["first", true], ["second", true]]);
  let open = own;
  const { api, controller, emitted } = setup({ state: own.live, line: () => open?.line });
  await controller.generate();
  again.line.restore(own.line.keep());
  open = again;
  emitted.length = 0;
  controller.attach();
  assert.deepEqual(runs(emitted), [true]);
  assert.equal(emittedOf(emitted, "line")[0].rows.length, 2);
  assert.match(again.line.refusal(), /같음/);
  await finish(api, 0);
  assert.deepEqual(again.marks(), [["first", false, 1], ["second", true, 0]]);
  assert.deepEqual(prompts(api), ["first", "second"]);
});

test("nothing runs: a new panel hears nothing", () => {
  const { controller, emitted } = start(panel([["first", true]]));
  controller.attach();
  assert.deepEqual(emitted, []);
});

test("a cell's picture and progress say what it is, with the words all columns share left out of the short name", async () => {
  const own = panel([["first", true]]);
  const plan = plan2x2();
  plan.labels = { x: ["LoRA: @ena_K2_f6 e9", "LoRA: @ena_K2_f8 e9"], y: ["CFG Scale: 3", "CFG Scale: 4.5"], z: [""] };
  plan.infotext_extra = { "X Type": "LoRA", "Y Type": "CFG Scale" };
  const xyz = { ...XYZ_ON, options: { ...XYZ_ON.options, include_images: true } };
  const { api, controller, emitted } = start(own, { plan, xyz });
  await controller.generate();
  api.fire("execution_start", { prompt_id: "p1" });
  api.fire("progress", { prompt_id: "p1", node: "1", value: 1, max: 50 });
  const queued = plan.order.map((slot) => plan.cells[slot]);
  const cells = queued.map(({ ix, iy }) => [["f6", "f8"][ix], ["3", "4.5"][iy]].join(" "));
  assert.equal(emittedOf(emitted, "progress").at(-1).cell.text, `${plan.labels.x[queued[1].ix]}  ·  ${plan.labels.y[queued[1].iy]}`);
  for (const k of [0, 1, 2, 3]) await finish(api, k);
  assert.deepEqual(emittedOf(emitted, "images").map(({ items }) => items[0].record.xyz.short), cells);
});
