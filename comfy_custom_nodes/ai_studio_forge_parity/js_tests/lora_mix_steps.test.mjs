// node:test for the LoRA Mix card's step ranges (pack 1.30.0): the state twin and the preview's segments
// (web/ai_studio/lora_mix_plan.js) against the golden Python shares, and the card's step rows (lora_mix_view.js).
// Run: cd frontend && npm run test:pack
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { effectiveMixSteps, normalizeLoraMix } from "../web/ai_studio/lora_mix_plan.js";

const golden = JSON.parse(readFileSync(new URL("./fixtures/studio_logic_golden.json", import.meta.url), "utf8"));

test("normalizeLoraMix cleans steps_on / steps like Python's normalize_lora_mix", () => {
  assert.ok(golden.lora_mix_steps_normalize.length >= 5);
  for (const { raw, steps_on, steps } of golden.lora_mix_steps_normalize) {
    const mix = normalizeLoraMix(raw);
    assert.deepEqual({ steps_on: mix.steps_on, steps: mix.steps }, { steps_on, steps }, JSON.stringify(raw));
  }
});

test("effectiveMixSteps: a range counts only with the card and the option on", () => {
  const steps = { muk: [0, 40], bad: [60, 40] };
  assert.deepEqual(effectiveMixSteps("muk", { on: true, steps_on: true, steps }), [0, 40]);
  assert.deepEqual(effectiveMixSteps(" muk ", { on: true, steps_on: true, steps }), [0, 40]);
  assert.deepEqual(effectiveMixSteps("bad", { on: true, steps_on: true, steps }), [60, 40]);
  assert.equal(effectiveMixSteps("other", { on: true, steps_on: true, steps }), null);
  assert.equal(effectiveMixSteps("muk", { on: true, steps_on: false, steps }), null);
  assert.equal(effectiveMixSteps("muk", { on: false, steps_on: true, steps }), null);
  // a LoRA kept out of the cap still takes its range
  assert.deepEqual(effectiveMixSteps("muk", { on: true, steps_on: true, steps, groups: { muk: "off" } }), [0, 40]);
});

import { LORA_MIX_LATE_ROLES, blockRoleMean, loraMixSegments, stepCut } from "../web/ai_studio/lora_mix_plan.js";

const round6 = (value) => Math.round(value * 1e6) / 1e6;

test("stepCut rounds half up inside the run, like studio_lora_steps.step_cut", () => {
  assert.deepEqual([0, 40, 60, 100].map((p) => stepCut(p, 32)), [0, 13, 19, 32]);
  assert.equal(stepCut(50, 5), 3);
  assert.equal(stepCut(250, 20), 20);
  assert.equal(stepCut(-10, 20), 0);
  assert.equal(stepCut(40, 0), 0);
});

test("loraMixSegments gives the strengths the Python stack plans (golden lora_mix_segments)", () => {
  assert.ok(golden.lora_mix_segments.length >= 8);
  for (const { name, state, steps, expected } of golden.lora_mix_segments) {
    const { segments } = loraMixSegments(state.loras, state.lora_mix, { steps });
    const got = segments.map((segment) => ({
      start: segment.start,
      end: segment.end,
      first: segment.first,
      last: segment.last,
      members: Object.fromEntries([...segment.groups.flatMap((group) => group.members), ...segment.excluded]
        .map((member) => [member.name, round6(member.applied)])),
    }));
    assert.deepEqual(got, expected, name);
  }
});

test("loraMixSegments names the LoRAs an empty range leaves out and skips tagged names", () => {
  const loras = [
    { on: true, name: "a", strength: 1 },
    { on: true, name: "b", strength: 1 },
    { on: false, name: "c", strength: 1 },
  ];
  const mix = { on: true, steps_on: true, steps: { b: [60, 40], c: [0, 10] } };
  const plan = loraMixSegments(loras, mix, { steps: 20 });
  assert.deepEqual(plan.empty, ["b"]);
  assert.equal(plan.ranged, false); // no usable range: one segment
  assert.deepEqual(plan.segments.map((s) => [s.start, s.end]), [[0, 100]]);
  const skipped = loraMixSegments(loras, { on: true, steps_on: true, steps: { b: [0, 40] } }, { steps: 20, skipNames: new Set(["b"]) });
  assert.deepEqual(skipped.segments.map((s) => [s.start, s.end]), [[0, 100]]);
  const group = plan.segments[0].groups[0];
  assert.deepEqual([group.group, group.norm, group.capped, group.members.map((m) => m.name)], ["style", "l2", false, ["a"]]);
});

// ---------------------------------------------------------------------------------------------- the card

import { beforeEach } from "node:test";

import { installFakeDom } from "./fake_dom.mjs";
import { extMemory } from "../web/ai_studio/ext_view.js";
import { renderLoraMix } from "../web/ai_studio/lora_mix_view.js";
import { effectivePrompt, withDefaults } from "../web/ai_studio/studio_logic.js";

beforeEach(() => installFakeDom());

function stepCard(mix = {}, extra = {}) {
  const s = withDefaults({
    prompt: "1girl",
    unet: "anima-2.9b.safetensors",
    steps: 32,
    loras: [
      { on: true, name: "ena", strength: 0.65 },
      { on: true, name: "wil", strength: 0.35 },
      { on: true, name: "muk", strength: 0.25 },
      { on: true, name: "illus", strength: 0.2 },
    ],
    lora_mix: { on: true, ...mix },
    ...extra,
  });
  const memory = extMemory();
  memory.open.add("lora_mix");
  let redraws = 0;
  const view = {
    set: (mutate, rerender) => {
      mutate(s);
      if (rerender) redraws += 1;
    },
    memory,
    loras: ["ena", "wil", "muk", "illus", "x", "y"].map((name) => `${name}.safetensors`), // x, y: tags typed in a prompt
  };
  return { s, view, redraws: () => redraws, draw: () => renderLoraMix(s, view) };
}

const change = (element, value) => {
  element.value = String(value);
  element.fire("change", { target: element });
};

test("the 스텝 구간 option is off by default: no step rows, the card as before", () => {
  const { draw } = stepCard();
  const card = draw();
  const option = card.querySelector('[data-mix-opt="steps_on"]');
  assert.equal(option.textContent, "스텝 구간 (순차 적용)");
  assert.equal(option.getAttribute("aria-pressed"), "false");
  assert.equal(card.querySelectorAll("[data-mix-steps]").length, 0);
  assert.equal(card.querySelector("[data-mix-strip]").hidden, true);
  assert.match(card.querySelector("[data-mix-preview]").textContent, /^실제 적용: style · L2 0\.80 ≤ 1\.00: /);
  assert.doesNotMatch(card.querySelector("[data-mix-badge]").textContent, /스텝 구간/);
});

test("turning the option on draws a step row per LoRA, the strip and one preview line per segment", () => {
  const { s, draw, redraws } = stepCard({ steps: { muk: [0, 40], illus: [60, 100] }, blocks: { muk: "face", illus: "surface" } });
  let card = draw();
  card.querySelector('[data-mix-opt="steps_on"]').fire("click");
  assert.equal(s.lora_mix.steps_on, true);
  assert.equal(redraws(), 1);
  card = draw();
  assert.match(card.querySelector("[data-mix-badge]").textContent, /· 스텝 구간$/);
  assert.deepEqual(card.querySelectorAll("[data-mix-steps]").map((row) => row.getAttribute("data-mix-steps")), ["ena", "wil", "muk", "illus"]);
  assert.equal(card.querySelector('[data-mix-step-preset="ena"]').value, "0-100");
  assert.equal(card.querySelector('[data-mix-step-preset="muk"]').value, "0-40");
  assert.equal(card.querySelector('[data-mix-step-preset="illus"]').value, "60-100");
  assert.deepEqual([card.querySelector('[data-mix-step-start="illus"]').value, card.querySelector('[data-mix-step-end="illus"]').value], ["60", "100"]);
  const fill = card.querySelector('[data-mix-step-fill="illus"]');
  assert.deepEqual([fill.style.left, fill.style.width], ["60%", "40%"]);
  const strip = card.querySelector("[data-mix-strip]");
  assert.equal(strip.hidden, false);
  assert.match(strip.textContent, /^구간별 적용 순서 \(32스텝 기준\)/);
  assert.deepEqual(strip.byClass("ais-mix-seg").map((seg) => [seg.textContent, seg.style.flexGrow]), [["0~40%", "40"], ["40~60%", "20"], ["60~100%", "40"]]);
  const lines = card.querySelector("[data-mix-preview]").byClass("ais-mix-seg-line").map((line) => line.textContent);
  assert.deepEqual(lines, [
    "0~40% (1~13스텝) · L2 0.76 ≤ 1.00: ena 0.65, wil 0.35, muk[얼굴·구조] 0.25",
    "40~60% (14~19스텝) · L2 0.74 ≤ 1.00: ena 0.65, wil 0.35",
    "60~100% (20~32스텝) · L2 0.75 ≤ 1.00: ena 0.65, wil 0.35, illus[표면·광택] 0.20",
  ]);
  const notes = card.querySelector(".ais-mix-notes").textContent;
  assert.match(notes, /상한은 구간마다 그 구간에 켜진 LoRA 끼리 따로 계산합니다/);
  assert.match(notes, /남아 있는 LoRA 의 세기는 상한이 움직일 때만 바뀝니다/);
  assert.doesNotMatch(notes, /세기는 그대로입니다/);
  assert.match(notes, /Hires·SAM3·후처리/);
  assert.equal(effectivePrompt(s), "1girl <lora:ena:0.65:mix=style> <lora:wil:0.35:mix=style> <lora:muk:0.25:mix=style:blk=face:st=0-40> <lora:illus:0.2:mix=style:blk=surface:st=60-100>");
});

test("a preset and the number boxes write the range without a redraw and the preview follows", () => {
  const { s, draw, redraws } = stepCard({ steps_on: true });
  const card = draw();
  change(card.querySelector('[data-mix-step-preset="muk"]'), "0-40");
  assert.deepEqual(s.lora_mix.steps, { muk: [0, 40] });
  assert.equal(redraws(), 0);
  assert.deepEqual([card.querySelector('[data-mix-step-start="muk"]').value, card.querySelector('[data-mix-step-end="muk"]').value], ["0", "40"]);
  assert.equal(card.querySelector('[data-mix-step-fill="muk"]').style.width, "40%");
  assert.equal(card.querySelector("[data-mix-preview]").byClass("ais-mix-seg-line").length, 2);

  change(card.querySelector('[data-mix-step-end="muk"]'), 55);
  assert.deepEqual(s.lora_mix.steps, { muk: [0, 55] });
  assert.equal(card.querySelector('[data-mix-step-preset="muk"]').value, "custom");
  change(card.querySelector('[data-mix-step-start="wil"]'), 140); // clamped
  assert.deepEqual(s.lora_mix.steps.wil, [100, 100]);
  change(card.querySelector('[data-mix-step-start="wil"]'), 12.6); // whole percents
  assert.deepEqual(s.lora_mix.steps.wil, [13, 100]);

  change(card.querySelector('[data-mix-step-preset="muk"]'), "0-100"); // back to the whole run: no entry
  assert.equal(Object.hasOwn(s.lora_mix.steps, "muk"), false);
  change(card.querySelector('[data-mix-step-preset="wil"]'), "custom"); // 직접: nothing is written
  assert.deepEqual(s.lora_mix.steps.wil, [13, 100]);
  assert.equal(redraws(), 0);
});

test("an empty range is marked, kept in the state and leaves that LoRA out", () => {
  const { s, draw } = stepCard({ steps_on: true });
  const card = draw();
  change(card.querySelector('[data-mix-step-start="muk"]'), 60);
  change(card.querySelector('[data-mix-step-end="muk"]'), 40);
  assert.deepEqual(s.lora_mix.steps.muk, [60, 40]);
  const row = card.querySelector('[data-mix-steps="muk"]');
  assert.ok(row.classList.contains("bad"));
  assert.equal(card.querySelector('[data-mix-step-fill="muk"]').style.width, "0%");
  assert.match(card.querySelector(".ais-mix-notes").textContent, /구간이 비어 적용되지 않는 LoRA: muk/);
  assert.doesNotMatch(card.querySelector("[data-mix-preview]").textContent, /muk/);
  assert.doesNotMatch(effectivePrompt(s), /muk/);
  change(card.querySelector('[data-mix-step-end="muk"]'), 80);
  assert.equal(row.classList.contains("bad"), false);
  assert.match(effectivePrompt(s), /<lora:muk:0\.25:mix=style:st=60-80>/);
});

test("the preview says when the cap moves a segment, when a segment has no step and what runs outside the cap", () => {
  const { draw } = stepCard(
    { steps_on: true, limit: 0.6, groups: { wil: "off" }, steps: { muk: [0, 10], wil: [0, 50] } },
    { steps: 4 },
  );
  const lines = draw().querySelector("[data-mix-preview]").byClass("ais-mix-seg-line").map((line) => line.textContent);
  assert.deepEqual(lines, [
    "0~10% (스텝 없음) · L2 0.72→0.60 (×0.83): ena 0.65→0.54, muk 0.25→0.21, illus 0.20→0.17 | 그룹 밖: wil 0.35",
    "10~50% (1~2스텝) · L2 0.68→0.60 (×0.88): ena 0.65→0.57, illus 0.20→0.18 | 그룹 밖: wil 0.35",
    "50~100% (3~4스텝) · L2 0.68→0.60 (×0.88): ena 0.65→0.57, illus 0.20→0.18",
  ]);
});

test("notes: Base 먼저 comes first, and a graph without the LoRA control node keeps every LoRA in the later passes", () => {
  const { draw, view } = stepCard({ steps_on: true, steps: { muk: [0, 40] } }, { lora_base: 25 });
  assert.match(draw().querySelector(".ais-mix-notes").textContent, /Base 먼저 25 %.*처음 8스텝/);
  view.loraCtlMissing = true;
  const notes = draw().querySelector(".ais-mix-notes").textContent;
  assert.match(notes, /LoRA 제어 노드가 없어/);
  assert.doesNotMatch(notes, /Base 먼저/);
});

test("notes: the late block role (hatch_late) does not go with step ranges, and the card says what to pick instead", () => {
  const late = { blocks: { illus: "hatch_late" } };
  const warned = (mix, extra) => stepCard(mix, extra).draw().querySelector(".ais-mix-notes").textContent;
  const text = warned({ ...late, steps_on: true, steps: { muk: [0, 40] } });
  assert.match(text, /⚠ 블록 역할 "사선 해칭 \(47%후반\+Attn\)" 은 스텝 구간과 같이 못 씁니다 \(실행 시 오류\): illus/);
  assert.match(text, /"사선 해칭 \(고정 Attn\)" 으로 바꾸고 구간을 47~100/);
  // nothing to say while no range cuts the run, without the late role, or with the fixed role
  assert.doesNotMatch(warned({ ...late, steps_on: true }), /⚠/);
  assert.doesNotMatch(warned({ ...late, steps: { muk: [0, 40] } }), /⚠/);
  assert.doesNotMatch(warned({ steps_on: true, steps: { muk: [0, 40] } }), /⚠/);
  assert.doesNotMatch(warned({ blocks: { illus: "hatch_attn" }, steps_on: true, steps: { illus: [47, 100] } }), /⚠/);
  // a range typed in the prompt counts too
  assert.match(warned({ ...late, steps_on: true }, { prompt: "1girl <lora:x:0.5:st=0-40>" }), /⚠ 블록 역할.*illus/);
  assert.deepEqual({ ...LORA_MIX_LATE_ROLES }, { hatch_late: 47 });
});

test("the late-role warning follows the tags the run really sends", () => {
  const late = { blocks: { illus: "hatch_late" } };
  const notes = (mix, extra) => stepCard(mix, extra).draw().querySelector(".ais-mix-notes").textContent;
  // the 스텝 구간 option off, a range typed in the prompt: the run is refused all the same
  assert.match(notes(late, { prompt: "1girl <lora:x:0.5:st=0-40>" }), /⚠ 블록 역할.*: illus /);
  // a late role typed in the prompt, by an alias too
  assert.match(notes({ steps_on: true, steps: { muk: [0, 40] } }, { prompt: "1girl <lora:x:0.5:blk=hatch_late>" }), /⚠ 블록 역할.*: x /);
  assert.match(notes({ steps_on: true, steps: { muk: [0, 40] } }, { prompt: "1girl <lora:x:0.5:blk=v2plus>" }), /⚠ 블록 역할.*: x /);
  // the list row is not sent when the prompt has its own tag of that LoRA: no late role reaches the stack
  assert.doesNotMatch(notes({ ...late, steps_on: true, steps: { muk: [0, 40] } }, { prompt: "1girl <lora:illus:0.3>" }), /⚠/);
  // st=0-100 is the whole run: no range
  assert.doesNotMatch(notes({ ...late, steps_on: true }, { prompt: "1girl <lora:x:0.5:st=0-100>" }), /⚠/);
  // strength 0 loads nothing, on either side
  const muted = (strengths) => ["ena", "wil", "muk", "illus"].map((name) => ({ on: true, name, strength: strengths[name] ?? 0.3 }));
  assert.doesNotMatch(notes({ ...late, steps_on: true, steps: { muk: [0, 40] } }, { loras: muted({ illus: 0 }) }), /⚠/);
  assert.doesNotMatch(notes({ ...late, steps_on: true, steps: { muk: [0, 40] } }, { loras: muted({ muk: 0 }) }), /⚠/);
  assert.match(notes({ ...late, steps_on: true, steps: { muk: [0, 40] } }, { loras: muted({}) }), /⚠/);
});

test("the late-role warning reads tags the way the stack does", () => {
  const notes = (prompt, extra = {}) => stepCard({}, { prompt, ...extra }).draw().querySelector(".ais-mix-notes").textContent;
  const late = "<lora:x:0.5:blk=hatch_late>";
  // strengths: an empty one falls back, te= / unet= win, "a@b" is 0 (studio_lora_tags._lora_tag)
  for (const tag of ["<lora:y:0.5:st=0-40:>", "<lora:y::st=0-40>", "<lora:y:0:unet=0.6:st=0-40>"]) {
    assert.match(notes(`${late} ${tag}`), /⚠ 블록 역할.*: x /, tag);
  }
  for (const tag of ["<lora:y:0.6:unet=0:st=0-40>", "<lora:y:0.5@0.3:st=0-40>", "<lora:y:0.5:st=0-40> <lora:y:0.5>"]) {
    assert.doesNotMatch(notes(`${late} ${tag}`), /⚠/, tag);
  }
  // the last tag of a name wins, the negative prompt's after the positive's
  assert.doesNotMatch(notes(`${late} <lora:y:0.5:st=0-40>`, { negative: "<lora:x:0.3>" }), /⚠/);
});

test("a LoRA whose file is gone neither warns nor cuts the run", () => {
  const draw = (mix, files) => {
    const card = stepCard(mix);
    card.view.loras = files.map((name) => `${name}.safetensors`);
    return card.draw();
  };
  const ranged = { steps_on: true, steps: { muk: [0, 40] }, blocks: { illus: "hatch_late" } };
  const notes = (files) => draw(ranged, files).querySelector(".ais-mix-notes").textContent;
  assert.match(notes(["ena", "wil", "muk", "illus"]), /⚠/);
  assert.doesNotMatch(notes(["ena", "wil", "muk"]), /⚠/);
  assert.doesNotMatch(notes(["ena", "wil", "illus"]), /⚠/);
  assert.match(notes([]), /⚠/); // no list yet: nothing is known to be gone
  const loras = [{ on: true, name: "a", strength: 1 }, { on: true, name: "b", strength: 1 }];
  const mix = { on: true, steps_on: true, steps: { b: [0, 40] } };
  assert.equal(loraMixSegments(loras, mix, { steps: 20 }).ranged, true);
  const gone = loraMixSegments(loras, mix, { steps: 20, missing: new Set(["b"]) });
  assert.equal(gone.ranged, false);
  assert.deepEqual(gone.segments[0].groups[0].members.map((m) => m.name), ["a", "b"]); // the cap still counts it, as in Python
});

test("loraMixSegments counts a LoRA listed twice once, with the last strength", () => {
  const loras = [["ena", 0.5], ["muk", 0.3], ["ena", 0.8]].map(([name, strength]) => ({ on: true, name, strength }));
  const plan = loraMixSegments(loras, { on: true, limit: 1, steps_on: true, steps: { muk: [0, 40] } }, { steps: 20 });
  assert.deepEqual(plan.segments.map((s) => s.groups[0].members.map((m) => [m.name, round6(m.applied)])),
    [[["ena", 0.8], ["muk", 0.3]], [["ena", 0.8]]]);
});

test("the inpaint note of a graph without the LoRA control node says every LoRA samples", () => {
  const card = stepCard({ steps_on: true, steps: { muk: [0, 40] } }, { tab: "i2i", i2i_mode: "inpaint" });
  assert.match(card.draw().querySelector(".ais-mix-notes").textContent, /인페인트.*끝까지 가는 LoRA/);
  card.view.loraCtlMissing = true;
  const text = card.draw().querySelector(".ais-mix-notes").textContent;
  assert.match(text, /인페인트.*LoRA 제어 노드가 없어.*모든 LoRA/);
  assert.doesNotMatch(text, /끝까지 가는 LoRA/);
});

test("the card sizes a role like Python does (lora_block_roles.block_role_mean)", () => {
  assert.equal(blockRoleMean("frame_attn"), 0.350012);
});

// ---------------------------------------------------------------------------------------------- the graph

import { loraStepRanges, stageModes } from "../web/ai_studio/studio_logic.js";

test("a step range keeps the LoRA control node running: it hands the later passes the LoRAs that reach the end", () => {
  const base = { prompt: "1girl", unet: "anima-2.9b.safetensors", loras: [{ on: true, name: "muk", strength: 0.25 }] };
  const ranged = { ...base, lora_mix: { on: true, steps_on: true, steps: { muk: [0, 40] } } };
  assert.equal(stageModes(withDefaults(base)).lora_ctl, 4);
  assert.equal(stageModes(withDefaults(ranged)).lora_ctl, 0);
  assert.equal(stageModes(withDefaults({ ...ranged, lora_mix: { ...ranged.lora_mix, steps_on: false } })).lora_ctl, 4);
  // typed tags count too, in either prompt; an inpaint run too (its detailer samples with the last segment)
  assert.equal(stageModes(withDefaults({ ...base, prompt: "1girl <lora:x:0.5:st=0-40>" })).lora_ctl, 0);
  assert.equal(stageModes(withDefaults({ ...base, negative: "<lora:x:0.5:mix=style:st=60-100>, bad" })).lora_ctl, 0);
  assert.equal(stageModes(withDefaults({ ...ranged, tab: "i2i", i2i_mode: "inpaint" })).lora_ctl, 0);
  assert.equal(loraStepRanges(withDefaults({ ...base, prompt: "best=quality, <lora:x:0.5>" })), false);
  // the stack reads the option name with spaces around it, so the graph does too
  assert.equal(stageModes(withDefaults({ ...base, prompt: "1girl <lora:x:0.5: st = 0-40>" })).lora_ctl, 0);
  assert.equal(loraStepRanges(withDefaults({ ...base, prompt: "<lora:x:0.5:best=1>" })), false);
});

// ---------------------------------------------------------------------------------------------- X/Y/Z

import { XYZ_AXES, XyzView, xyzWithDefaults } from "../web/ai_studio/xyz_view.js";

test("the X/Y/Z panel lists [LoRA Mix] 스텝 구간 with the enabled LoRAs and one-click sweeps", () => {
  const spec = XYZ_AXES.find((axis) => axis.id === "lora_mix_steps");
  assert.deepEqual({ ...spec }, { id: "lora_mix_steps", label: "[LoRA Mix] 스텝 구간", kind: "str", choices: null, values: [], group: "" });
  const view = Object.create(XyzView.prototype);
  const state = {
    loras: [
      { on: true, name: "ena", strength: 0.65 },
      { on: false, name: "skipped", strength: 1 },
      { on: true, name: "muk", strength: 0.25 },
      { on: true, name: "ena", strength: 0.3 }, // a second row of the same LoRA is not a second member
    ],
    lora_mix: { on: false, groups: { muk: "off" } }, // the card off, a LoRA outside the cap: both still listed
  };
  Object.assign(view, {
    ctx: { getState: () => state },
    choices: { loras: ["ena.safetensors", "muk.safetensors"] },
    settings: xyzWithDefaults({ axes: [{ axis: "lora_mix_steps", text: "" }] }),
    set(mutate) { mutate(this.settings); },
  });
  const body = view.mixStepsBody(0, spec);
  assert.equal(body.querySelector(".ais-xyz-mix-order").textContent, "대상: #1 ena  ·  #2 muk");
  const box = body.querySelector("textarea");
  assert.match(box.getAttribute("placeholder"), /묵밥=0-40\+illus=60-100/); // the fake DOM keeps it as an attribute
  const presets = body.byClass("ais-mini");
  assert.deepEqual(presets.map((button) => button.getAttribute("title")), [
    "all, #2=0-40, #2=30-70, #2=60-100",
    "all, #2=0-20, #2=0-40, #2=0-60, #2=0-80",
    "all, #2=20-100, #2=40-100, #2=60-100, #2=80-100",
    "all, #1=0-40+#2=60-100, #1=60-100+#2=0-40",
  ]);
  presets[0].fire("click");
  assert.equal(view.settings.axes[0].text, "all, #2=0-40, #2=30-70, #2=60-100");
  assert.equal(box.value, "all, #2=0-40, #2=30-70, #2=60-100");

  state.loras = [];
  const empty = view.mixStepsBody(0, spec);
  assert.equal(empty.querySelector(".ais-xyz-mix-order").textContent, "LoRA 카드에서 LoRA를 먼저 켜 주세요");
  assert.equal(empty.byClass("ais-mini").length, 0);
});
