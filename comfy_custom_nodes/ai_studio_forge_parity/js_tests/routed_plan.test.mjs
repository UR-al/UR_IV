// node:test for the Routed LoRA card's pure JS (web/ai_studio/routed_plan.js, pack 1.28.0). The plan, the tags, the
// normalizer and the effective prompt are pinned to Python by the golden cases (studio_logic.test.mjs); this file holds
// the ported number helpers' own checks and the card's JS-only edits (addRoutedFile, refreshMeta, fillFromRows).
// Run: cd frontend && npm run test:pack
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  FULL_NOTE,
  INCLUDED_NOTE,
  MAX_FILES,
  NOT_ROUTED_NOTE,
  ROUTED_DEFAULT,
  SAME_FILE_NOTE,
  addRoutedFile,
  capWeights,
  cardRunsFor,
  fillFromRows,
  formatG,
  normalizeRouted,
  parentNote,
  pyHypot,
  pyStrip,
  refreshMeta,
  resolveWeights,
  routedPlan,
  runOf,
} from "../web/ai_studio/routed_plan.js";

const TRIGGERS7 = ["@enaa97", "@taesol9743", "@oro9", "@na-eun (ejdbvaaqup08jfy)", "@uyouu19", "@uramorimorimori", "@mimummom"];
const LABELS7 = ["ena", "taesol", "oro9", "naeun", "illus", "fructua", "mimu"];
// /loras/routed answers (lora_routes.handle_routed)
const MULTI7 = { name: "multi7-000015", run: "multi7", triggers: TRIGGERS7, labels: LABELS7, axis: "artist", strip_trigger: true, separator: ", ", num_experts: 7, parents: [] };
const CHILD = { ...MULTI7, name: "multi7_bjunbae-000010", run: "multi7_bjunbae", triggers: [...TRIGGERS7, "@bjunbae"], labels: [...LABELS7, "bj"], num_experts: 8, parents: ["multi7"] };
const BJ = { ...MULTI7, name: "bj-000010", run: "bj", triggers: ["@bjunbae"], labels: ["bj"], num_experts: 1 };

const card = (...files) => ({ on: true, cap: "auto", files });
const names = (routed) => routed.files.map((file) => file.name);

// ---------------------------------------------------------------------------------------------- ported helpers

test("runOf drops the trailing -NNNNNN epoch as Python's r'-\\d{6}$' does", () => {
  assert.equal(runOf("multi7_routed1210-000010"), "multi7_routed1210");
  assert.equal(runOf("multi7-12345"), "multi7-12345"); // five digits: not an epoch
  assert.equal(runOf("a-000010-000012"), "a-000010");
  assert.equal(runOf("a-000010\n"), "a\n"); // Python's $ also matches before a last newline
  assert.equal(runOf("x-\u0661\u0662\u0663\u0664\u0665\u0666"), "x"); // \d is any Unicode digit in Python
  assert.equal(runOf(undefined), "");
});

test("pyStrip strips Python's whitespace, not JS trim()'s", () => {
  assert.equal(pyStrip("\x1c a \x85"), "a");
  assert.equal(pyStrip("\ufeffa"), "\ufeffa");
  assert.equal(pyStrip("\u3000z\n"), "z");
});

test("formatG is Python's :g / :.3g, ties to even from the exact double", () => {
  assert.equal(formatG(1.015625), "1.01562"); // toFixed would give 1.01563
  assert.equal(formatG(123456.5), "123456");
  assert.equal(formatG(1.125, 3), "1.12");
  assert.equal(formatG(0.5625, 3), "0.562");
  assert.equal(formatG(0.894427190999916, 3), "0.894");
  assert.equal(formatG(0.9995, 3), "1");
  assert.equal(formatG(1e-5), "1e-05");
  assert.equal(formatG(0.0001), "0.0001");
  assert.equal(formatG(1234567), "1.23457e+06");
  assert.equal(formatG(-0), "-0");
  assert.equal(formatG(0.3114), "0.3114");
  assert.equal(formatG(Infinity), "inf");
});

test("pyHypot is CPython's math.hypot (Math.hypot rounds some of these differently)", () => {
  // the values Python 3.11 gives for these inputs
  assert.equal(pyHypot([0.9903846153846154, 1, 0.36538461538461536]), 1.4540865185917569);
  assert.equal(pyHypot([0.7437020742116515, 1, 0.625110829920652]), 1.3942224804064807);
  assert.equal(pyHypot([1, 0.18032786885245902]), 1.0161289978565071);
  assert.equal(pyHypot([0.5]), 0.5);
  assert.equal(pyHypot([]), 0);
});

test("capWeights / resolveWeights follow routed_lokr_weights", () => {
  assert.deepEqual(capWeights([[0, 1.0], [2, 0.5]]), [[[0, 0.8944271909999159], [2, 0.4472135954999579]], true]);
  assert.deepEqual(capWeights([[3, 0.6], [1, 0.8]]), [[[3, 0.6], [1, 0.8]], false]); // norm taken in units of the peak: 1
  assert.deepEqual(capWeights([[0, 3.0], [1, 4.0]], "l2", 2.0), [[[0, 1.2], [1, 1.6]], true]);
  assert.deepEqual(capWeights([[0, 1.5], [1, -1], [2, NaN]], "off"), [[[0, 1.5]], false]);
  assert.throws(() => capWeights([[0, 1]], "l1"), /norm_mode/); // the card never asks for l1
  assert.throws(() => capWeights([[0, 1]], "l2", 0), /norm_limit/);

  assert.deepEqual(resolveWeights([[0, 0.0]], { matched: true }), { coefs: [], shared: 0, magnitudeFactor: 1, capped: false });
  assert.deepEqual(resolveWeights([], { matched: false }), { coefs: [], shared: 1, magnitudeFactor: 1, capped: false });
  assert.deepEqual(resolveWeights([[0, 0.5], [1, 0.25]], { matched: true, normMode: "off" }),
    { coefs: [[0, 0.5], [1, 0.25]], shared: 0.75, magnitudeFactor: 1, capped: false });
  assert.deepEqual(resolveWeights([[0, 1.5], [1, 1.0]], { matched: true, normMode: "off", sharedMode: "fixed_1" }),
    { coefs: [[0, 1.5], [1, 1.0]], shared: 1, magnitudeFactor: 0.4, capped: false });
  assert.equal(resolveWeights([[0, 1.0]], { matched: true, sharedMode: "manual", sharedStrength: 0.25 }).shared, 0.25);
  assert.throws(() => resolveWeights([], { matched: false, sharedMode: "manual", sharedStrength: -1 }), /shared_strength/);
  assert.throws(() => resolveWeights([], { matched: false, sharedMode: "half" }), /shared_mode/);
});

test("cardRunsFor: every switched-on file with a meta and its parents, applied or not (12-12 ruling)", () => {
  const slot = (meta, extra = {}) => addRoutedFile(ROUTED_DEFAULT, meta.name, meta).routed.files.map((f) => ({ ...f, ...extra }))[0];
  const child = slot(CHILD, { artists: { "@bjunbae": 1 } });
  const runs = (files, unet = "anima.safetensors", on = true) => [...cardRunsFor({ on, cap: "auto", files }, unet)].sort();
  assert.deepEqual(runs([child]), ["multi7", "multi7_bjunbae"]);
  assert.deepEqual(runs([slot(MULTI7, { shared: 0 })]), ["multi7"]); // resolves off: no tag, its rows still leave
  assert.deepEqual(runs([slot(BJ, { strength: 0 })]), ["bj"]);
  assert.deepEqual(runs([slot(MULTI7, { on: false }), { name: "nometa", meta: { triggers: [] } }]), []);
  assert.deepEqual(runs([child], "anima.safetensors", false), []);
  assert.deepEqual(runs([child], "moss_image.safetensors"), []);
});

// ---------------------------------------------------------------------------------------------- addRoutedFile

test("addRoutedFile adds a slot: on, strength 1, shared auto, no artist (shared only), the route's meta", () => {
  const before = structuredClone(ROUTED_DEFAULT);
  const { routed, note } = addRoutedFile(before, "multi7-000015", MULTI7);
  assert.equal(note, "");
  assert.deepEqual(before, { on: false, cap: "auto", limit: 1, files: [] }); // not mutated
  assert.deepEqual(routed.files, [{
    on: true, name: "multi7-000015", strength: 1, shared: "auto", artists: {},
    meta: { triggers: TRIGGERS7, labels: LABELS7, strip_trigger: true, run: "multi7", parents: [] },
  }]);
  assert.equal(routed.on, false); // the caller switches the card on
  assert.deepEqual(routedPlan({ ...routed, on: true }, "anima.safetensors").map((plan) => [plan.shared, plan.coefs]), [[1, []]]);
});

test("addRoutedFile refuses a file it cannot use or already has", () => {
  const one = addRoutedFile(ROUTED_DEFAULT, "multi7-000015", MULTI7).routed;
  assert.deepEqual(addRoutedFile(one, "multi7-000015", MULTI7), { routed: one, note: SAME_FILE_NOTE });
  assert.deepEqual(addRoutedFile(one, "x", { error: "not a routed LoRA" }), { routed: one, note: NOT_ROUTED_NOTE });
  assert.deepEqual(addRoutedFile(one, "x", { ...MULTI7, triggers: [] }), { routed: one, note: NOT_ROUTED_NOTE });
  let full = structuredClone(ROUTED_DEFAULT);
  for (let i = 0; i < MAX_FILES; i += 1) full = addRoutedFile(full, `f${i}`, { ...BJ, run: `f${i}` }).routed;
  assert.equal(full.files.length, MAX_FILES);
  assert.deepEqual(addRoutedFile(full, "one-more", { ...BJ, run: "one-more" }), { routed: full, note: FULL_NOTE });
});

test("addRoutedFile merges a parent into its append file: one slot, the parent's artists moved by trigger", () => {
  let routed = addRoutedFile(ROUTED_DEFAULT, "bj-000010", BJ).routed;
  routed = addRoutedFile(routed, "multi7-000012", MULTI7).routed;
  routed.files[1] = { ...routed.files[1], strength: 0.8, shared: 0.5, artists: { "@enaa97": 1, "@oro9": 0.5 } };
  const { routed: merged, note } = addRoutedFile(routed, "multi7_bjunbae-000010", CHILD);
  assert.equal(note, parentNote(["multi7"]));
  assert.equal(note, "multi7 작가는 이 파일의 부모로 쓰여요");
  assert.deepEqual(names(merged), ["bj-000010", "multi7_bjunbae-000010"]); // the parent's place
  const slot = merged.files[1];
  assert.deepEqual([slot.strength, slot.shared, slot.artists], [0.8, 0.5, { "@enaa97": 1, "@oro9": 0.5 }]);
  assert.deepEqual(slot.meta.parents, ["multi7"]);
  // and the other way round: the parent of a file the card has is already in it
  assert.deepEqual(addRoutedFile(merged, "multi7-000015", MULTI7), { routed: merged, note: INCLUDED_NOTE });
});

test("addRoutedFile swaps another epoch of a run in the card into that slot", () => {
  let routed = addRoutedFile(ROUTED_DEFAULT, "multi7-000015", MULTI7).routed;
  routed.files[0] = { ...routed.files[0], on: false, artists: { "@taesol9743": 0.7 } };
  const { routed: swapped, note } = addRoutedFile(routed, "multi7-000012", { ...MULTI7, name: "multi7-000012" });
  assert.equal(note, "");
  assert.deepEqual(names(swapped), ["multi7-000012"]);
  assert.deepEqual([swapped.files[0].on, swapped.files[0].artists], [false, { "@taesol9743": 0.7 }]);
});

// ---------------------------------------------------------------------------------------------- refreshMeta

test("refreshMeta takes the file's current meta and keeps the artists by trigger name", () => {
  const slot = { on: true, name: "multi7-000015", strength: 1, shared: "auto", artists: { "@oro9": 0.5, "@mimummom": 1 },
    meta: { triggers: TRIGGERS7, labels: LABELS7, strip_trigger: true, run: "multi7", parents: [] } };
  // retrained: the order changed and @mimummom is gone
  const fresh = { ...MULTI7, triggers: ["@oro9", "@enaa97"], labels: ["oro9", "ena"], strip_trigger: false, parents: ["base"] };
  const out = refreshMeta(slot, fresh);
  assert.deepEqual(out.artists, { "@oro9": 0.5 });
  assert.deepEqual(out.meta, { triggers: ["@oro9", "@enaa97"], labels: ["oro9", "ena"], strip_trigger: false, run: "multi7", parents: ["base"] });
  assert.deepEqual(routedPlan(card(out), "anima").map((plan) => plan.coefs), [[[0, 0.5]]]); // e0 is @oro9 now
  assert.deepEqual(refreshMeta(slot, { error: "unknown LoRA" }), slot); // an error answer: as it was
  assert.equal(slot.artists["@mimummom"], 1); // not mutated
  assert.equal(refreshMeta({ name: "" }, MULTI7), null);
});

// ---------------------------------------------------------------------------------------------- fillFromRows

test("fillFromRows fills an empty card from the switched-on routed LoRA rows at their strengths", () => {
  const rows = [
    { on: true, name: "style", strength: 1 },
    { on: true, name: "multi7-000015", strength: 0.8 },
    { on: false, name: "bj-000010", strength: 1 },
    { on: true, name: "bj-000005", strength: 3 },
  ];
  const metas = { "multi7-000015": MULTI7, "bj-000005": { ...BJ, name: "bj-000005" }, "bj-000010": BJ, style: { error: "not a routed LoRA" } };
  const before = structuredClone(rows);
  const filled = fillFromRows({ on: true, cap: "off", files: [] }, rows, metas);
  assert.deepEqual(rows, before); // the rows stay as they are
  assert.deepEqual(filled.files.map((f) => [f.name, f.strength, f.artists]), [["multi7-000015", 0.8, {}], ["bj-000005", 2, {}]]);
  assert.deepEqual([filled.on, filled.cap], [true, "off"]);
  assert.deepEqual(fillFromRows(filled, [{ on: true, name: "bj-000010", strength: 1 }], metas), normalizeRouted(filled)); // not empty: as it is
  const map = new Map([["multi7-000015", MULTI7], ["multi7_bjunbae-000010", CHILD]]);
  const merged = fillFromRows(ROUTED_DEFAULT, [{ on: true, name: "multi7-000015", strength: 1 }, { on: true, name: "multi7_bjunbae-000010", strength: 0.6 }], map);
  assert.deepEqual(merged.files.map((f) => [f.name, f.strength]), [["multi7_bjunbae-000010", 0.6]]);
  assert.deepEqual(fillFromRows(ROUTED_DEFAULT, undefined, undefined), { on: false, cap: "auto", limit: 1, files: [] });
});

test("fillFromRows leaves a row at strength 0 or below as a LoRA row (12-12 ruling R5)", () => {
  const metas = { "multi7-000015": MULTI7, "bj-000010": BJ, "bj2-000010": { ...BJ, name: "bj2-000010", run: "bj2" } };
  const rows = [
    { on: true, name: "multi7-000015", strength: 0 },
    { on: true, name: "bj-000010", strength: -0.5 },
    { on: true, name: "bj2-000010", strength: "0.4" },
  ];
  assert.deepEqual(fillFromRows(ROUTED_DEFAULT, rows, metas).files.map((f) => [f.name, f.strength]), [["bj2-000010", 0.4]]);
  assert.deepEqual(fillFromRows(ROUTED_DEFAULT, rows.slice(0, 2), metas).files, []);
});
