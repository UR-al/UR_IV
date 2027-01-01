// node:test for the remembered run times (pack 1.41.0, web/ai_studio/run_times.js). Run: cd frontend && npm run test:pack
import assert from "node:assert/strict";
import { test } from "node:test";

import { createRunTimes, endText, leftText, spanText } from "../web/ai_studio/run_times.js";

const MOSS = { unet: "moss_image_base_bf16.safetensors", steps: 50, width: 2048, height: 2048, sampler: "euler" };

function store(saved = undefined) {
  const values = new Map(saved === undefined ? [] : [["aistudio.run_times", saved]]);
  return { values, getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
}

test("nothing was drawn yet: no guess", () => {
  assert.equal(createRunTimes(store()).guess(MOSS), null);
});

test("the middle of the last five runs of the same kind: one that loaded the model first does not count", () => {
  const times = createRunTimes(store());
  times.add(MOSS, 250); // with the model's loading
  assert.equal(times.guess(MOSS), 250);
  for (const seconds of [186, 187, 185]) times.add(MOSS, seconds);
  assert.equal(times.guess(MOSS), 186.5);
  for (const seconds of [100, 101, 102, 103, 104]) times.add(MOSS, seconds); // faster since: the old ones are forgotten
  assert.equal(times.guess(MOSS), 102);
});

test("another size, step or picture count is worked out from the nearest run", () => {
  const times = createRunTimes(store());
  times.add(MOSS, 186);
  const near = (state, seconds) => assert.ok(Math.abs(times.guess({ ...MOSS, ...state }) / seconds - 1) < 0.15, `${times.guess({ ...MOSS, ...state })} for ${seconds}`);
  near({ width: 1536 }, 133); // measured on this PC (moss-speed-measurements)
  near({ width: 1536, height: 1536 }, 82);
  near({ width: 1024, height: 1536 }, 60);
  near({ steps: 25 }, 93);
  near({ batch: 2 }, 372);
  times.add({ ...MOSS, width: 1024, height: 1024 }, 50);
  near({ width: 1024, height: 1088 }, 54); // from the small one, not from 2048
});

test("a run with Hires teaches nothing about the one without while there is a better one", () => {
  const times = createRunTimes(store());
  times.add({ ...MOSS, hires: { on: true } }, 600);
  assert.equal(times.guess(MOSS), 600); // all there is
  times.add(MOSS, 186);
  assert.equal(times.guess(MOSS), 186);
  assert.equal(times.guess({ ...MOSS, hires: { on: true } }), 600);
  assert.equal(times.guess({ ...MOSS, unet: "anima-2.9b.safetensors" }), null); // another family is another speed
});

test("the times are kept in the browser; broken or missing storage only means no guess", () => {
  const saved = store();
  createRunTimes(saved).add(MOSS, 186);
  assert.equal(createRunTimes(saved).guess(MOSS), 186);
  assert.equal(createRunTimes(store("{broken")).guess(MOSS), null);
  assert.equal(createRunTimes(store("[1, null, {}]")).guess(MOSS), null);
  const none = createRunTimes(undefined);
  none.add(MOSS, 186);
  assert.equal(none.guess(MOSS), 186); // for this page
  const full = { getItem: () => null, setItem() { throw new Error("quota"); } };
  const times = createRunTimes(full);
  times.add(MOSS, 186);
  assert.equal(times.guess(MOSS), 186);
});

test("only so many kinds are kept, the ones used last", () => {
  const saved = store();
  const times = createRunTimes(saved);
  for (let steps = 1; steps <= 70; steps++) times.add({ ...MOSS, steps }, steps);
  const kept = JSON.parse(saved.values.get("aistudio.run_times"));
  assert.equal(kept.length, 60);
  assert.equal(times.guess({ ...MOSS, steps: 70 }), 70);
});

test("a time is said in seconds, minutes, then hours", () => {
  assert.deepEqual([0.2, 42, 59.6, 90, 1675, 3599, 3600, 5040, 36000].map(spanText),
    ["1초", "42초", "1분", "2분", "28분", "1시간", "1시간", "1시간 24분", "10시간"]);
});

test("the end is a clock time, with its day when that is not today", () => {
  const now = new Date(2027, 0, 1, 15, 41, 30);
  assert.equal(endText(2700, now), "16:26쯤 끝");
  assert.equal(endText(8 * 3600, now), "23:41쯤 끝");
  assert.equal(endText(10.5 * 3600, now), "내일 2:11쯤 끝");
  assert.equal(endText(40 * 3600, now), "1월 3일 7:41쯤 끝");
  assert.equal(leftText(2700, now), "약 45분 남음 · 16:26쯤 끝");
});
