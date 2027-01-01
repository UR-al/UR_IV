// node:test for the "LoRA Mix" card (web/ai_studio/lora_mix_plan.js + lora_mix_view.js) and its wiring into PanelView
// and applyStateToPrompt. Run: cd frontend && npm run test:pack
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

import { flush, installFakeDom } from "./fake_dom.mjs";
import { extMemory } from "../web/ai_studio/ext_view.js";
import {
  DORA_MULTI_ORDER_FREE,
  DORA_MULTI_SEQUENTIAL,
  LORA_MIX_DEFAULT,
  effectiveMixGroup,
  loraMixDoraInputs,
  loraMixNodeInputs,
  loraMixPreview,
  normalizeLoraMix,
  sanitizeMixGroup,
} from "../web/ai_studio/lora_mix_plan.js";
import { renderLoraMix } from "../web/ai_studio/lora_mix_view.js";
import { PanelView } from "../web/ai_studio/panel_view.js";
import { applyStateToPrompt, effectivePrompt, withDefaults } from "../web/ai_studio/studio_logic.js";

beforeEach(() => installFakeDom());

function cardView(overrides = {}) {
  const s = withDefaults({
    prompt: "1girl",
    unet: "anima-2.9b.safetensors",
    loras: [
      { on: true, name: "artist_a", strength: 1.0 },
      { on: true, name: "artist_b", strength: 1.0 },
    ],
    ...overrides,
  });
  const memory = extMemory();
  let redraws = 0;
  const view = {
    set: (mutate, rerender) => {
      mutate(s);
      if (rerender) redraws += 1;
    },
    memory,
    rerender: () => { redraws += 1; },
    loras: ["artist_a.safetensors", "artist_b.safetensors", "char_x.safetensors"],
  };
  return { s, memory, view, redraws: () => redraws, draw: () => renderLoraMix(s, view) };
}

function panelView(initial = {}) {
  const widget = { value: JSON.stringify(initial) };
  const ctx = {
    choices: async () => ({ items: ["artist_a.safetensors", "artist_b.safetensors"] }),
    hasRole: () => true,
    generate: () => {},
    stop: () => {},
    changed: () => {},
    engineRoom: { collapsed: () => true, toggle: () => {} },
    i2i: { get: () => "", set: () => {}, url: () => "", upload: async () => null, maskEditor: () => {} },
    reference: { url: () => "", upload: async () => null },
    reference2: { url: () => "", upload: async () => null },
    reference3: { url: () => "", upload: async () => null },
  };
  return new PanelView(widget, ctx);
}

// ---------------------------------------------------------------------------------------------- pure plan logic

test("normalizeLoraMix drops unknown keys, clamps limit to 0.05..4.0, and sanitizes group names", () => {
  assert.deepEqual(normalizeLoraMix(null), { ...LORA_MIX_DEFAULT, groups: {}, shares: {}, blocks: {} });
  const clean = normalizeLoraMix({
    on: true,
    norm: "L1",
    limit: 9.5,
    equalize: true,
    emphasis: true,
    fit: true,
    order_free_dora: false,
    apply_all: false,
    groups: { " artist_a ": "Style!!", char_x: "CHAR_1", bad: "!!!", "": "style" },
    shares: { " artist_a ": 1.5, char_x: "0.4", over: 99, bad: true },
    blocks: { " artist_a ": "FACE", char_x: "surface", all_one: "all", bad: "bogus" },
    extra: 123,
  });
  assert.deepEqual(clean, {
    on: true,
    norm: "l1",
    limit: 4.0,
    equalize: true,
    emphasis: true,
    fit: true,
    order_free_dora: false,
    apply_all: false,
    groups: { artist_a: "style", char_x: "char_1" },
    shares: { artist_a: 1.5, char_x: 0.4, over: 5.0 },
    blocks: { artist_a: "face", char_x: "surface" },
    steps_on: false,
    steps: {},
  });
  assert.equal(normalizeLoraMix({ limit: 0.001 }).limit, 0.05);
  assert.equal(normalizeLoraMix({ norm: "bogus" }).norm, "l2");
  assert.equal(sanitizeMixGroup("  Detail-01!  "), "detail-01");
});

test("effectiveMixGroup respects on, apply_all, per-LoRA groups, and off exclusion", () => {
  assert.equal(effectiveMixGroup("artist_a", { on: false, apply_all: true }), "");
  assert.equal(effectiveMixGroup("artist_a", { on: true, apply_all: true }), "style");
  assert.equal(effectiveMixGroup("artist_a", { on: true, apply_all: true, groups: { artist_a: "off" } }), "");
  assert.equal(effectiveMixGroup("artist_a", { on: true, apply_all: true, groups: { artist_a: "char" } }), "char");
  assert.equal(effectiveMixGroup("artist_a", { on: true, apply_all: false }), "");
  assert.equal(effectiveMixGroup("artist_a", { on: true, apply_all: false, groups: { artist_a: "detail" } }), "detail");
});

test("loraMixPreview mirrors cap_mix_groups for L2, L1, limit=1.5, fit, and off", () => {
  const loras = [
    { on: true, name: "a", strength: 1.0 },
    { on: true, name: "b", strength: 1.0 },
  ];
  const l2Cap1 = loraMixPreview(loras, { on: true, norm: "l2", limit: 1.0 });
  assert.equal(l2Cap1.groups.length, 1);
  assert.equal(l2Cap1.groups[0].capped, true);
  assert.ok(Math.abs(l2Cap1.groups[0].size - Math.SQRT2) < 1e-9);
  assert.ok(Math.abs(l2Cap1.groups[0].members[0].applied - 1 / Math.SQRT2) < 1e-9);

  // Raising cap limit to 1.5 leaves sqrt(2) ~= 1.414 uncapped
  const l2Cap15 = loraMixPreview(loras, { on: true, norm: "l2", limit: 1.5 });
  assert.equal(l2Cap15.groups[0].capped, false);
  assert.equal(l2Cap15.groups[0].members[0].applied, 1.0);

  // fit=true scales up to 1.5
  const l2Fit15 = loraMixPreview(loras, { on: true, norm: "l2", limit: 1.5, fit: true });
  assert.equal(l2Fit15.groups[0].capped, true);
  assert.ok(Math.abs(l2Fit15.groups[0].members[0].applied - 1.5 / Math.SQRT2) < 1e-9);

  // L1 norm: 1 + 1 = 2 -> scaled to 1.5 (x0.75)
  const l1Cap15 = loraMixPreview(loras, { on: true, norm: "l1", limit: 1.5 });
  assert.equal(l1Cap15.groups[0].capped, true);
  assert.equal(l1Cap15.groups[0].size, 2.0);
  assert.equal(l1Cap15.groups[0].members[0].applied, 0.75);
});

// ---------------------------------------------------------------------------------------------- applyStateToPrompt wiring

test("applyStateToPrompt leaves lora_stack/dora inputs unchanged when lora_mix is off, and writes all mix inputs when on", () => {
  const api = {
    1: { class_type: "AIStudioLoraStack", inputs: { positive: "", negative: "" } },
    2: { class_type: "ForgeNeoDoraInferenceMode", inputs: { enabled: true, mode: "LyCORIS fp32 (as trained)" } },
  };
  const roleIds = { lora_stack: "1", dora: "2" };
  const base = {
    seed: 7,
    prompt: "1girl",
    loras: [
      { on: true, name: "artist_a", strength: 1.0 },
      { on: true, name: "artist_b", strength: 0.8 },
    ],
  };

  const offOut = applyStateToPrompt(api, roleIds, base);
  assert.deepEqual(offOut[1].inputs, { positive: "1girl <lora:artist_a:1> <lora:artist_b:0.8>", negative: "" });
  assert.deepEqual(offOut[2].inputs, { enabled: true, mode: "LyCORIS fp32 (as trained)" });
  assert.deepEqual(loraMixNodeInputs(withDefaults(base).lora_mix), {});
  assert.deepEqual(loraMixDoraInputs(withDefaults(base).lora_mix), {});

  const onOut = applyStateToPrompt(api, roleIds, {
    ...base,
    lora_mix: {
      on: true,
      norm: "l2",
      limit: 1.5,
      equalize: true,
      emphasis: true,
      fit: false,
      order_free_dora: false,
      apply_all: true,
      groups: { artist_b: "char" },
    },
  });
  assert.deepEqual(onOut[1].inputs, {
    positive: "1girl <lora:artist_a:1:mix=style> <lora:artist_b:0.8:mix=char>",
    negative: "",
    mix_norm: "l2",
    mix_limit: 1.5,
    mix_equalize: true,
    mix_emphasis: true,
    mix_fit: false,
  });
  assert.equal(onOut[2].inputs.multi_lora, DORA_MULTI_SEQUENTIAL);

  const orderFreeOut = applyStateToPrompt(api, roleIds, {
    ...base,
    lora_mix: { on: true, order_free_dora: true },
  });
  assert.equal(orderFreeOut[2].inputs.multi_lora, DORA_MULTI_ORDER_FREE);
});

// ---------------------------------------------------------------------------------------------- card UI & panel placement

test("PanelView places the LoRA Mix card immediately below the LoRA card in 공통 설정", async () => {
  const view = panelView({
    loras: [
      { on: true, name: "artist_a", strength: 1.0 },
      { on: true, name: "artist_b", strength: 1.0 },
    ],
  });
  await flush();
  const stack = view.element.querySelector(".ais-stack");
  const titles = stack.children.map((node) => node.querySelector(".ais-nt")?.children[0].textContent);
  const loraIndex = titles.findIndex((t) => t === "LoRA");
  assert.ok(loraIndex >= 0, `expected LoRA card in ${JSON.stringify(titles)}`);
  assert.equal(titles[loraIndex + 1], "LoRA Mix");
});

test("toggling LoRA Mix on opens it, presets change limit to 1.5 without redraw, and option buttons mutate state", () => {
  const { s, memory, draw } = cardView();
  let card = draw();
  assert.equal(card.querySelector(".ais-mix-body"), null); // closed initially
  assert.equal(card.querySelector("[data-mix-badge]").textContent, "끔");

  // Turn master pill ON -> opens card
  card.byClass("ais-pill")[0].fire("click");
  assert.equal(s.lora_mix.on, true);
  assert.ok(memory.open.has("lora_mix"));

  card = draw();
  assert.match(card.querySelector("[data-mix-badge]").textContent, /L2 ≤ 1\.0/);
  assert.match(card.querySelector("[data-mix-preview]").textContent, /L2 1\.41→1\.00/);

  // Click preset 1.5 -> updates limit & preview live
  card.querySelector('[data-mix-preset="1.5"]').fire("click");
  assert.equal(s.lora_mix.limit, 1.5);
  assert.match(card.querySelector("[data-mix-badge]").textContent, /L2 ≤ 1\.5/);
  assert.match(card.querySelector("[data-mix-preview]").textContent, /L2 1\.41 ≤ 1\.50/);

  // Toggle ||dW|| equalize & DoRA order-free
  card.querySelector('[data-mix-opt="equalize"]').fire("click");
  assert.equal(s.lora_mix.equalize, true);
  card = draw();
  assert.match(card.querySelector("[data-mix-badge]").textContent, /\|\|ΔW\|\|/);
  assert.match(card.querySelector(".ais-mix-notes").textContent, /\|\|ΔW\|\| 크기 맞춤/);

  card.querySelector('[data-mix-opt="order_free_dora"]').fire("click");
  assert.equal(s.lora_mix.order_free_dora, false);

  // Editable per-LoRA share input keeps stack strength untouched while changing mix weight & preview
  const shareBoxA = card.querySelector('[data-mix-share="artist_a"]');
  shareBoxA.value = "1.5";
  shareBoxA.fire("change", { target: shareBoxA });
  assert.equal(s.lora_mix.shares.artist_a, 1.5);
  assert.equal(s.loras[0].strength, 1.0); // stack strength untouched!
  assert.equal(effectivePrompt(s), "1girl <lora:artist_a:1.5:mix=style> <lora:artist_b:1:mix=style>");

  // Turning LoRA Mix off ignores shares and uses untouched stack strength
  assert.equal(effectivePrompt({ ...s, lora_mix: { ...s.lora_mix, on: false } }), "1girl <lora:artist_a:1> <lora:artist_b:1>");

  // Per-LoRA block role dropdown attaches :blk=<role> and weights L2 preview by block RMS
  const blockSelectA = card.querySelector('[data-mix-block="artist_a"]');
  blockSelectA.value = "surface";
  blockSelectA.fire("change", { target: blockSelectA });
  assert.equal(s.lora_mix.blocks.artist_a, "surface");
  assert.equal(effectivePrompt(s), "1girl <lora:artist_a:1.5:mix=style:blk=surface> <lora:artist_b:1:mix=style>");
  assert.match(card.querySelector("[data-mix-preview]").textContent, /\[표면·광택\]/);

  // Per-LoRA group exclusion updates effectivePrompt
  const groupSelect = card.querySelector('[data-mix-group="artist_b"]');
  groupSelect.value = "off";
  groupSelect.fire("change", { target: groupSelect });
  assert.equal(s.lora_mix.groups.artist_b, "off");
  assert.equal(effectivePrompt(s), "1girl <lora:artist_a:1.5:mix=style:blk=surface> <lora:artist_b:1>");
});

test("editing a LoRA row strength in PanelView refreshes the open LoRA Mix preview in place", async () => {
  const view = panelView({
    loras: [
      { on: true, name: "artist_a", strength: 1.0 },
      { on: true, name: "artist_b", strength: 1.0 },
    ],
    lora_mix: { on: true, norm: "l2", limit: 1.0 },
  });
  view.extMemory.open.add("lora_mix");
  view.render();
  await flush();

  const preview = () => view.element.querySelector("[data-mix-preview]").textContent;
  assert.match(preview(), /L2 1\.41→1\.00/);

  // Change second LoRA strength from 1.0 -> 0.5 without full redraw
  const loraStrengthBox = view.element.byClass("ais-lora")[1].byTag("input")[0];
  loraStrengthBox.value = "0.5";
  loraStrengthBox.fire("change", { target: loraStrengthBox });
  assert.match(preview(), /L2 1\.12→1\.00/);
});
