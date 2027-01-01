// node:test for the studio's pure JS (web/ai_studio/studio_logic.js, studio_roles.js).
// Run: cd frontend && npm run test:pack
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  CROSS_ATTN_MODES,
  LORA_BASE_MAX,
  resolveLoraName,
  mayHaveWildcards,
  negpipKey,
  negpipOn,
  PROMPT_SECTIONS,
  assembledPrompt,
  hasNegativeWeights,
  DEFAULT_STATE,
  PICK_NOTICES,
  applyStateToPrompt,
  defaultModel,
  effectivePrompt,
  loraTagNames,
  imageSize,
  layerSkipOn,
  missingLoras,
  hasPromptWeights,
  missingPicks,
  modelFamily,
  pickCheckpoint,
  postPrompt,
  postRunState,
  recordFromParameters,
  refAdapterDrops,
  referenceFile,
  sizeStep,
  stageModes,
  unetFamily,
  withDefaults,
  xyzCellPrompts,
} from "../web/ai_studio/studio_logic.js";
import { autoGrow } from "../web/ai_studio/studio_dom.js";
import { extAxes } from "../web/ai_studio/studio_ext.js";
import { ROLES, ROLE_PROPERTY, roleIdsFromNodes } from "../web/ai_studio/studio_roles.js";
import { normalizeMossSlg, toggleSkipLayer } from "../web/ai_studio/moss_slg_plan.js";

const golden = JSON.parse(readFileSync(new URL("./fixtures/studio_logic_golden.json", import.meta.url), "utf-8"));

const fixedRng = () => 0.5; // -> seed 2147483647
const NEW_ROLES = new Set(["attention", "inpaint_detailer", "inpaint_switch", "lora_ctl"]); // their own tests below

// A small API prompt shaped like the studio workflow's (graphToPrompt output): role -> node.
function studioPrompt() {
  const nodes = {
    unet: ["UNETLoader", { unet_name: "workflow.safetensors", weight_dtype: "default" }],
    te: ["CLIPLoader", { clip_name: "qwen_3_06b_base.safetensors", type: "stable_diffusion", device: "default" }],
    vae: ["VAELoader", { vae_name: "workflow_vae.safetensors" }],
    unet38: ["ForgeNeoAnima38V2Loader", { model_name: "workflow38.safetensors" }],
    qwen35: ["ForgeNeoAnimaQwen35Loader", { qwen35_model: "qwen35_4b.safetensors" }],
    family_switch_model: ["AIStudioSwitch", { select: 0, a: ["unet", 0], b: ["unet38", 0] }],
    moss_stream: ["AIStudioMossStream", { model: ["family_switch_model", 0] }],
    shift: ["ForgeNeoModelSamplingShift", { model: ["moss_stream", 0], shift: 1.0 }],
    sched: ["ForgeNeoExtraSchedulers", { model: ["shift", 0], flow_cosmos_rho: 7.0 }],
    lora_stack: ["AIStudioLoraStack", { model: ["sched", 0], clip: ["te", 0], positive: "", negative: "" }],
    negpip: ["ForgeNeoNegPip", { model: ["lora_stack", 0], clip: ["lora_stack", 1], enabled: false }],
    dora: ["ForgeNeoDoraInferenceMode", { model: ["negpip", 0], enabled: false, mode: "DoRA off (no magnitude)" }],
    pos_encode: ["AIStudioPromptEncode", { clip: ["lora_stack", 1], text: ["lora_stack", 2], steps: 20, forge_syntax: false }],
    neg_encode: ["AIStudioPromptEncode", { clip: ["lora_stack", 1], text: ["lora_stack", 3], steps: 20, forge_syntax: false }],
    pos_encode38: ["ForgeNeoAnima38V2Prompt", { model: ["dora", 0], native_clip: ["lora_stack", 1], qwen35_clip: ["qwen35", 0], prompt: ["lora_stack", 2] }],
    neg_encode38: ["ForgeNeoAnima38V2Prompt", { model: ["dora", 0], native_clip: ["lora_stack", 1], qwen35_clip: ["qwen35", 0], prompt: ["lora_stack", 3] }],
    family_switch_pos: ["AIStudioSwitch", { select: 0, a: ["pos_encode", 0], b: ["pos_encode38", 0] }],
    family_switch_neg: ["AIStudioSwitch", { select: 0, a: ["neg_encode", 0], b: ["neg_encode38", 0] }],
    reference_image: ["LoadImage", { image: "example.png", upload: "image" }],
    reference_image_2: ["LoadImage", { image: "example.png", upload: "image" }],
    reference_image_3: ["LoadImage", { image: "example.png", upload: "image" }],
    anima_ref: ["AIStudioAnimaReference", { model: ["dora", 0], clip: ["lora_stack", 1], vae: ["vae", 0], image: ["reference_image", 0], method: "snapref", file: "" }],
    krea2_ref: ["AIStudioKrea2Reference", { model: ["anima_ref", 0], positive: ["family_switch_pos", 0], negative: ["family_switch_neg", 0], file: "", width: 1024, height: 1024 }],
    i2i_image: ["LoadImage", { image: "example.png", upload: "image" }],
    latent: ["ForgeNeoLatentInput", { vae: ["vae", 0], mode: "txt2img", width: 1536, height: 1536, batch_size: 1, fit: "crop", mask_blur: 0, img2img_image: ["i2i_image", 0] }],
    sampler: ["ForgeNeoKSamplerCNS", { model: ["dora", 0], positive: ["family_switch_pos", 0], negative: ["family_switch_neg", 0], latent_image: ["latent", 0], seed: 0, steps: 30, cfg: 5.0, sampler_name: "euler", scheduler: "simple", denoise: 1.0, forge_noise: false }],
    hires: ["ForgeNeoHiresFix", { model: ["dora", 0], positive: ["family_switch_pos", 0], negative: ["family_switch_neg", 0], samples: ["sampler", 0], seed: -1, enabled: false, scale_by: 2.0, upscale_method: "latent:bislerp", steps: 0, cfg: 5.0, sampler_name: "euler", scheduler: "simple", denoise: 0.35, base_steps: 30, shift: 1.0, forge_noise: false }],
    decode: ["VAEDecode", { samples: ["hires", 0], vae: ["hires", 1] }],
    upscale: ["AIStudioUpscaleImage", { image: ["decode", 0], enabled: false, model_name: "workflow_up.pth", scale_by: 2.0 }],
    sam3_mask: ["ForgeNeoSAM3Mask", { image: ["upscale", 0], prompt: "eyes", checkpoint: "sam3.pt", enabled: true }],
    sam3_detailer: ["ForgeNeoSAM3Detailer", { image: ["upscale", 0], mask: ["sam3_mask", 0], denoise: 0.5, steps: 28, cfg: 7.0, sampler_name: "euler", scheduler: "simple", seed: 0, enabled: true }],
    save: ["AIStudioSaveForge", { images: ["sam3_detailer", 0], studio_state: "{}", seed: 0, filename_prefix: "AIStudio/anima" }],
    post_image: ["LoadImage", { image: "example.png", upload: "image" }],
    post_upscale: ["AIStudioUpscaleImage", { image: ["post_image", 0], enabled: true, model_name: "workflow_up.pth", scale_by: 2.0 }],
    post_encode: ["VAEEncode", { pixels: ["post_upscale", 0], vae: ["vae", 0] }],
    post_hires: ["ForgeNeoHiresFix", { model: ["dora", 0], positive: ["family_switch_pos", 0], negative: ["family_switch_neg", 0], samples: ["post_encode", 0], seed: -1, enabled: true, scale_by: 2.0, upscale_method: "latent:bislerp", steps: 0, cfg: 5.0, sampler_name: "euler", scheduler: "simple", denoise: 0.35, base_steps: 30, shift: 1.0, forge_noise: false }],
    post_decode: ["VAEDecode", { samples: ["post_hires", 0], vae: ["post_hires", 1] }],
    post_sam3_mask: ["ForgeNeoSAM3Mask", { image: ["post_decode", 0], prompt: "eyes", checkpoint: "sam3.pt", enabled: true }],
    post_sam3_detailer: ["ForgeNeoSAM3Detailer", { image: ["post_decode", 0], mask: ["post_sam3_mask", 0], denoise: 0.5, steps: 28, cfg: 7.0, sampler_name: "euler", scheduler: "simple", seed: 0, enabled: true }],
    post_save: ["AIStudioSaveForge", { images: ["post_sam3_detailer", 0], studio_state: "{}", seed: 0, filename_prefix: "AIStudio/anima" }],
    panel: ["AIStudioPanel", { state: "{}" }],
  };
  const roles = Object.keys(nodes);
  const roleIds = Object.fromEntries(roles.map((role, i) => [role, String(i + 1)]));
  const relink = (value) => (Array.isArray(value) ? [roleIds[value[0]], value[1]] : value);
  const prompt = {};
  for (const [role, [classType, inputs]] of Object.entries(nodes)) {
    const linked = Object.fromEntries(Object.entries(inputs).map(([k, v]) => [k, relink(v)]));
    prompt[roleIds[role]] = { class_type: classType, inputs: linked, _meta: { title: role } };
  }
  delete roleIds.panel;
  return { prompt, roleIds };
}

const inputs = (prompt, roleIds, role) => prompt[roleIds[role]].inputs;
const state = (overrides = {}) => ({ ...structuredClone(DEFAULT_STATE), ...overrides });

// ---------------------------------------------------------------------------------------------- roles

test("ROLES lists every engine role once, without family_switch_clip (R6)", () => {
  assert.equal(new Set(ROLES).size, ROLES.length);
  assert.equal(ROLES.length, 61);
  assert.ok(!ROLES.includes("family_switch_clip"));
  const { roleIds } = studioPrompt(); // a workflow without extension nodes: studio_ext.test.mjs covers those roles
  assert.deepEqual(ROLES.filter((role) => !role.startsWith("ext_") && !NEW_ROLES.has(role)).sort(), Object.keys(roleIds).sort());
});

test("negpip follows the panel switch", () => {
  const prompt = { 9: { class_type: "ForgeNeoNegPip", inputs: { enabled: true } } };
  assert.equal(applyStateToPrompt(prompt, { negpip: "9" }, { ...DEFAULT_STATE, negpip: false })[9].inputs.enabled, false);
  assert.equal(applyStateToPrompt(prompt, { negpip: "9" }, DEFAULT_STATE)[9].inputs.enabled, true);
});

test("autoGrow fits the text and keeps the panel scroll position", () => {
  const box = { scrollTop: 40 };
  const el = { style: {}, scrollHeight: 120, offsetHeight: 122, clientHeight: 120, closest: () => box };
  autoGrow(el);
  assert.equal(el.style.height, "122px");
  assert.equal(box.scrollTop, 40);
});

test("roleIdsFromNodes reads properties.aistudio_role", () => {
  const nodes = [
    { id: 7, properties: { [ROLE_PROPERTY]: "sampler" } },
    { id: 9, properties: {} },
    { id: 12, properties: { [ROLE_PROPERTY]: "not_a_role" } },
    { id: 3 },
  ];
  assert.equal(ROLE_PROPERTY, "aistudio_role");
  assert.deepEqual(roleIdsFromNodes(nodes), { sampler: "7" });
});

// ---------------------------------------------------------------------------------------------- golden (shared with Python)

test("DEFAULT_STATE matches Python's DEFAULT_STATE", () => {
  assert.deepEqual(DEFAULT_STATE, golden.default_state);
});

test("effectivePrompt matches Python's effective_prompt", () => {
  for (const { state: raw, expected } of golden.effective_prompt) {
    assert.equal(effectivePrompt(withDefaults(raw)), expected, JSON.stringify(raw));
  }
});

test("unetFamily name rule matches Python's unet_family", () => {
  for (const { name, expected } of golden.unet_family) {
    assert.equal(unetFamily(name), expected, name);
  }
});

test("unetFamily prefers the families map from /choices", () => {
  assert.equal(unetFamily("bundle.safetensors", { "bundle.safetensors": "3.8b" }), "3.8b");
  assert.equal(unetFamily("anima-3.8b.safetensors", { "anima-3.8b.safetensors": "2.9b" }), "2.9b");
  assert.equal(unetFamily("x13.8b.safetensors"), "2.9b"); // R5 rule with the digit lookbehind
});

// ---------------------------------------------------------------------------------------------- applyStateToPrompt

test("applyStateToPrompt sets sampler inputs", () => {
  const { prompt, roleIds } = studioPrompt();
  const out = applyStateToPrompt(prompt, roleIds, state(), { rng: fixedRng });
  const sampler = inputs(out, roleIds, "sampler");
  assert.equal(sampler.steps, 32);
  assert.equal(sampler.cfg, 3);
  assert.equal(sampler.sampler_name, "exp_heun_2_x0_sde");
  assert.equal(sampler.scheduler, "flow_cosmos_dynamic");
  assert.equal(sampler.denoise, 1.0);
  assert.equal(sampler.forge_noise, false);
  assert.equal(sampler.seed, 2147483647);
  assert.deepEqual(sampler.model, [roleIds.dora, 0]);
});

test("applyStateToPrompt does not mutate input", () => {
  const { prompt, roleIds } = studioPrompt();
  const before = structuredClone(prompt);
  const s = state({ prompt: "1girl", loras: [{ on: true, name: "meow", strength: 1 }] });
  const sBefore = structuredClone(s);
  const out = applyStateToPrompt(prompt, roleIds, s, { rng: fixedRng });
  assert.deepEqual(prompt, before);
  assert.deepEqual(s, sBefore);
  assert.notEqual(out, prompt);
  assert.notEqual(out[roleIds.sampler].inputs, prompt[roleIds.sampler].inputs);
});

test("applyStateToPrompt maps models, shift, latent, prompts and save", () => {
  const { prompt, roleIds } = studioPrompt();
  const s = state({
    unet: "anima-preview2.safetensors", te: "qwen.safetensors", vae: "vae.safetensors", shift: 2.5, seed: 7,
    width: 1024, height: 1344, batch: 2, prompt: "1girl", negative: "lowres",
    loras: [{ on: true, name: "meow", strength: 0.9 }],
  });
  const out = applyStateToPrompt(prompt, roleIds, s);
  assert.equal(inputs(out, roleIds, "unet").unet_name, "anima-preview2.safetensors");
  assert.equal(inputs(out, roleIds, "te").clip_name, "qwen.safetensors");
  assert.equal(inputs(out, roleIds, "vae").vae_name, "vae.safetensors");
  assert.equal(inputs(out, roleIds, "unet38").model_name, "workflow38.safetensors");
  assert.equal(inputs(out, roleIds, "shift").shift, 2.5);
  assert.deepEqual(
    { ...inputs(out, roleIds, "latent"), vae: undefined, img2img_image: undefined },
    { vae: undefined, img2img_image: undefined, mode: "txt2img", width: 1024, height: 1344, batch_size: 2, fit: "crop", mask_blur: 4 },
  );
  const stack = inputs(out, roleIds, "lora_stack");
  assert.equal(stack.positive, "1girl <lora:meow:0.9>");
  assert.equal(stack.negative, "lowres");
  for (const role of ["pos_encode", "neg_encode"]) {
    const encode = inputs(out, roleIds, role);
    assert.equal(encode.steps, 32);
    assert.equal(encode.forge_syntax, false);
    assert.deepEqual(encode.text, prompt[roleIds[role]].inputs.text); // a link stays a link
  }
  for (const role of ["family_switch_model", "family_switch_pos", "family_switch_neg"]) {
    assert.equal(inputs(out, roleIds, role).select, 0);
  }
  const save = inputs(out, roleIds, "save");
  assert.equal(save.seed, 7);
  const saved = JSON.parse(save.studio_state);
  assert.equal(saved.seed, 7);
  assert.equal(saved.prompt, "1girl");
  assert.deepEqual(saved.loras, [{ on: true, name: "meow", strength: 0.9 }]);
});

test("applyStateToPrompt resolves seed -1 once and shares it", () => {
  const { prompt, roleIds } = studioPrompt();
  const out = applyStateToPrompt(prompt, roleIds, state({ hires: { ...DEFAULT_STATE.hires, on: true } }), { rng: () => 0.25 });
  const seed = inputs(out, roleIds, "sampler").seed;
  assert.equal(seed, Math.floor(0.25 * 4294967294));
  assert.equal(inputs(out, roleIds, "hires").seed, seed);
  assert.equal(inputs(out, roleIds, "sam3_detailer").seed, seed);
  assert.equal(inputs(out, roleIds, "save").seed, seed);
  assert.equal(JSON.parse(inputs(out, roleIds, "save").studio_state).seed, seed);
});

test("empty model choices keep the workflow's values", () => {
  const { prompt, roleIds } = studioPrompt();
  const out = applyStateToPrompt(prompt, roleIds, state(), { rng: fixedRng });
  assert.equal(inputs(out, roleIds, "unet").unet_name, "workflow.safetensors");
  assert.equal(inputs(out, roleIds, "vae").vae_name, "workflow_vae.safetensors");
  assert.equal(inputs(out, roleIds, "sam3_mask").checkpoint, "sam3.pt");
  assert.equal(inputs(out, roleIds, "i2i_image").image, "example.png");
});

test("roles missing from the prompt (bypassed) or from roleIds are skipped", () => {
  const { prompt, roleIds } = studioPrompt();
  delete prompt[roleIds.hires];
  const partialIds = { ...roleIds };
  delete partialIds.sampler;
  const out = applyStateToPrompt(prompt, partialIds, state(), { rng: fixedRng });
  assert.equal(out[roleIds.hires], undefined);
  assert.equal(inputs(out, roleIds, "sampler").steps, 30);
});

test("the i2i tab keeps its own size; t2i ignores it", () => {
  const { prompt, roleIds } = studioPrompt();
  const i2i = { ...DEFAULT_STATE.i2i, width: 1248, height: 1824 };
  const sent = inputs(applyStateToPrompt(prompt, roleIds, state({ tab: "i2i", i2i }), { rng: fixedRng }), roleIds, "latent");
  assert.deepEqual([sent.width, sent.height], [1248, 1824]);
  const main = inputs(applyStateToPrompt(prompt, roleIds, state({ tab: "t2i", i2i }), { rng: fixedRng }), roleIds, "latent");
  assert.deepEqual([main.width, main.height], [832, 1216]);
});

test("tab i2i sets latent mode img2img", () => {
  const { prompt, roleIds } = studioPrompt();
  const s = state({ tab: "i2i", i2i: { ...DEFAULT_STATE.i2i, image: "in.png", mask_blur: 8 }, hires: { ...DEFAULT_STATE.hires, on: true } });
  const out = applyStateToPrompt(prompt, roleIds, s, { rng: fixedRng });
  const latent = inputs(out, roleIds, "latent");
  assert.equal(latent.mode, "img2img");
  assert.equal(latent.mask_blur, 8);
  assert.equal(inputs(out, roleIds, "i2i_image").image, "in.png");
  assert.equal(inputs(out, roleIds, "sampler").denoise, 0.55);
  assert.equal(inputs(out, roleIds, "hires").enabled, false); // Forge img2img has no hires
});

test("inpaint sets mode inpaint", () => {
  const { prompt, roleIds } = studioPrompt();
  const out = applyStateToPrompt(prompt, roleIds, state({ tab: "i2i", i2i_mode: "inpaint" }), { rng: fixedRng });
  assert.equal(inputs(out, roleIds, "latent").mode, "inpaint");
});

test("3.8b unet selects switch 1", () => {
  const { prompt, roleIds } = studioPrompt();
  const out = applyStateToPrompt(prompt, roleIds, state({ unet: "anima_3.8b_v2.safetensors" }), { rng: fixedRng });
  for (const role of ["family_switch_model", "family_switch_pos", "family_switch_neg"]) {
    assert.equal(inputs(out, roleIds, role).select, 1, role);
  }
  assert.equal(inputs(out, roleIds, "unet38").model_name, "anima_3.8b_v2.safetensors");
  assert.equal(inputs(out, roleIds, "unet").unet_name, "workflow.safetensors");
  const viaMap = applyStateToPrompt(prompt, roleIds, state({ unet: "bundle.safetensors" }), {
    rng: fixedRng, families: { "bundle.safetensors": "3.8b" },
  });
  assert.equal(inputs(viaMap, roleIds, "family_switch_model").select, 1);
});

test("Forge-like switches: noise, prompt syntax and the effective DoRA mode (R2, R15)", () => {
  const { prompt, roleIds } = studioPrompt();
  const forge = { ...DEFAULT_STATE.forge_like, master: true };
  const on = applyStateToPrompt(prompt, roleIds, state({ forge_like: forge }), { rng: fixedRng });
  assert.deepEqual(inputs(on, roleIds, "dora").enabled, true);
  assert.equal(inputs(on, roleIds, "dora").mode, "LyCORIS fp32 (as trained)");
  assert.equal(inputs(on, roleIds, "hires").forge_noise, true);

  const masterOff = state({ dora_mode: "Forge/Comfy fp32", forge_like: { ...DEFAULT_STATE.forge_like, master: false } });
  const off = applyStateToPrompt(prompt, roleIds, masterOff, { rng: fixedRng });
  assert.equal(inputs(off, roleIds, "dora").enabled, true);
  assert.equal(inputs(off, roleIds, "dora").mode, "Forge/Comfy fp32");
  assert.equal(inputs(off, roleIds, "sampler").forge_noise, false);
  assert.equal(inputs(off, roleIds, "hires").forge_noise, false);
  assert.equal(inputs(off, roleIds, "pos_encode").forge_syntax, false);
  assert.equal(DEFAULT_STATE.forge_like.master, false); // off until the user asks for it

  const partial = state({ forge_like: { ...forge, noise: false, dora: false } });
  const p = applyStateToPrompt(prompt, roleIds, partial, { rng: fixedRng });
  assert.equal(inputs(p, roleIds, "sampler").forge_noise, false);
  assert.equal(inputs(p, roleIds, "neg_encode").forge_syntax, true);
  assert.equal(inputs(p, roleIds, "dora").mode, "LyCORIS fp32 (as trained)");
});

test("hires gets the main sampler settings unless hires.sampler is set (R8)", () => {
  const { prompt, roleIds } = studioPrompt();
  const s = state({ seed: 11, steps: 28, cfg: 4.5, shift: 2.0, hires: { ...DEFAULT_STATE.hires, on: true } });
  const out = applyStateToPrompt(prompt, roleIds, s);
  const hires = inputs(out, roleIds, "hires");
  assert.deepEqual(
    { enabled: hires.enabled, scale_by: hires.scale_by, upscale_method: hires.upscale_method, steps: hires.steps,
      denoise: hires.denoise, seed: hires.seed, shift: hires.shift, sampler_name: hires.sampler_name,
      scheduler: hires.scheduler, cfg: hires.cfg, base_steps: hires.base_steps },
    { enabled: true, scale_by: 1.5, upscale_method: "4x-UltraSharp.pth", steps: 16, denoise: 0.4, seed: 11, shift: 2.0,
      sampler_name: "exp_heun_2_x0_sde", scheduler: "flow_cosmos_dynamic", cfg: 4.5, base_steps: 28 },
  );
  const own = applyStateToPrompt(prompt, roleIds, state({ hires: { ...DEFAULT_STATE.hires, sampler: "euler" } }), { rng: fixedRng });
  assert.equal(inputs(own, roleIds, "hires").sampler_name, "euler");
  assert.equal(inputs(own, roleIds, "hires").enabled, false);
});

test("hires upscaler falls back to latent:bicubic when the file is not offered", () => {
  const { prompt, roleIds } = studioPrompt();
  const missing = applyStateToPrompt(prompt, roleIds, state(), { rng: fixedRng, upscalers: ["latent:bicubic", "2x.pth"] });
  assert.equal(inputs(missing, roleIds, "hires").upscale_method, "latent:bicubic");
  const present = applyStateToPrompt(prompt, roleIds, state(), { rng: fixedRng, upscalers: ["4x-UltraSharp.pth"] });
  assert.equal(inputs(present, roleIds, "hires").upscale_method, "4x-UltraSharp.pth");
});

test("upscale and SAM3 inputs; SAM3 steps/cfg 0 use the main values (R8)", () => {
  const { prompt, roleIds } = studioPrompt();
  const s = state({
    seed: 5, steps: 30, cfg: 3.5,
    upscale: { on: true, model: "2x.pth", scale: 1.5 },
    sam3: { on: true, checkpoint: "C:/m/sam3.1_multiplex_fp16.safetensors", prompt: "hand", denoise: 0.3, steps: 0, cfg: 0 },
  });
  const out = applyStateToPrompt(prompt, roleIds, s);
  assert.deepEqual(
    [inputs(out, roleIds, "upscale").enabled, inputs(out, roleIds, "upscale").model_name, inputs(out, roleIds, "upscale").scale_by],
    [true, "2x.pth", 1.5],
  );
  const mask = inputs(out, roleIds, "sam3_mask");
  assert.deepEqual([mask.enabled, mask.checkpoint, mask.prompt], [true, "C:/m/sam3.1_multiplex_fp16.safetensors", "hand"]);
  const detailer = inputs(out, roleIds, "sam3_detailer");
  assert.deepEqual(
    [detailer.enabled, detailer.denoise, detailer.steps, detailer.cfg, detailer.sampler_name, detailer.scheduler, detailer.seed],
    [true, 0.3, 30, 3.5, "exp_heun_2_x0_sde", "flow_cosmos_dynamic", 5],
  );
  const own = applyStateToPrompt(prompt, roleIds, state({ sam3: { ...s.sam3, steps: 12, cfg: 6 } }), { rng: fixedRng });
  assert.deepEqual([inputs(own, roleIds, "sam3_detailer").steps, inputs(own, roleIds, "sam3_detailer").cfg], [12, 6]);
});

test("applyStateToPrompt fills keys missing from an old saved state", () => {
  const { prompt, roleIds } = studioPrompt();
  const out = applyStateToPrompt(prompt, roleIds, { prompt: "x", hires: { on: true } }, { rng: fixedRng });
  assert.equal(inputs(out, roleIds, "sampler").steps, 32);
  assert.equal(inputs(out, roleIds, "hires").denoise, 0.4);
  assert.equal(inputs(out, roleIds, "hires").enabled, true);
});

// ---------------------------------------------------------------------------------------------- stageModes

test("stageModes bypasses the unused family, i2i input, SAM3 and post nodes (R7)", () => {
  const modes = stageModes(state({ unet: "anima-preview2.safetensors" }));
  assert.deepEqual(Object.keys(modes).sort(), [...ROLES].sort());
  const bypassed = Object.keys(modes).filter((role) => modes[role] === 4 && !role.startsWith("ext_")).sort();
  assert.deepEqual(bypassed, [
    "anima_ref", "i2i_image", "inpaint_detailer", "krea2_ref", "lora_ctl", "moss_stream", "neg_encode38", "pos_encode38", "post_decode", "post_encode",
    "post_hires", "post_image", "post_sam3_detailer", "post_sam3_mask", "post_save", "post_upscale", "qwen35", "reference_image", "reference_image_2",
    "reference_image_3", "sam3_detailer", "sam3_mask", "unet38",
  ]);
  assert.ok(Object.values(modes).every((mode) => mode === 0 || mode === 4));
});

test("stageModes for 3.8b, i2i with SAM3 on, and a post run", () => {
  const modes = stageModes(state({ unet: "anima_3.8b_v2.safetensors", tab: "i2i", sam3: { ...DEFAULT_STATE.sam3, on: true } }));
  for (const role of ["unet", "pos_encode", "neg_encode"]) assert.equal(modes[role], 4, role);
  for (const role of ["unet38", "qwen35", "pos_encode38", "neg_encode38", "te", "i2i_image", "sam3_mask", "sam3_detailer"]) {
    assert.equal(modes[role], 0, role);
  }
  const post = stageModes(state(), "hires");
  for (const role of ROLES.filter((r) => r.startsWith("post_"))) assert.equal(post[role], 0, role);
  const viaMap = stageModes(state({ unet: "b.safetensors" }), null, { families: { "b.safetensors": "3.8b" } });
  assert.equal(viaMap.unet, 4);
});

test("the LoRA control runs only for Base 먼저 or 교차 어텐션 제외 and gets both values", () => {
  assert.equal(stageModes(state()).lora_ctl, 4);
  assert.equal(stageModes(state({ lora_base: 30 })).lora_ctl, 0);
  assert.equal(stageModes(state({ lora_cross_attn: CROSS_ATTN_MODES[1] })).lora_ctl, 0);
  const prompt = { 7: { class_type: "AIStudioLoraControl", inputs: { model: ["6", 0], base_model: ["5", 0], base_percent: 0, cross_attn: "끔" } } };
  const out = applyStateToPrompt(prompt, { lora_ctl: "7" }, { ...DEFAULT_STATE, lora_base: 30, lora_cross_attn: CROSS_ATTN_MODES[2] });
  assert.deepEqual(out[7].inputs, { model: ["6", 0], base_model: ["5", 0], base_percent: 30, cross_attn: "교차 어텐션+변조" });
});

test("the LoRA control gets what the run uses: no Base 먼저 on inpaint, no 교차 어텐션 off Anima", () => {
  const prompt = { 7: { class_type: "AIStudioLoraControl", inputs: { base_percent: 0, cross_attn: "끔" } } };
  const run = (overrides) => applyStateToPrompt(prompt, { lora_ctl: "7" }, { ...DEFAULT_STATE, lora_base: 30, ...overrides })[7].inputs;
  assert.equal(run({ tab: "i2i", i2i_mode: "inpaint" }).base_percent, 0);
  assert.equal(run({ tab: "i2i", i2i_mode: "img2img" }).base_percent, 30);
  assert.equal(run({ unet: "moss_sft.safetensors", lora_cross_attn: CROSS_ATTN_MODES[1] }).cross_attn, "끔");
  assert.equal(run({ unet: "anima.safetensors", lora_cross_attn: CROSS_ATTN_MODES[1] }).cross_attn, "교차 어텐션");
  assert.equal(stageModes(state({ lora_base: 30, tab: "i2i", i2i_mode: "inpaint" })).lora_ctl, 4);
  assert.equal(stageModes(state({ lora_cross_attn: CROSS_ATTN_MODES[1], unet: "krea2.safetensors" })).lora_ctl, 4);
});

test("withDefaults keeps the LoRA card's settings in range", () => {
  assert.equal(withDefaults({ lora_base: 95 }).lora_base, LORA_BASE_MAX);
  assert.equal(withDefaults({ lora_base: -5 }).lora_base, 0);
  assert.equal(withDefaults({ lora_base: "30" }).lora_base, 30);
  assert.equal(withDefaults({ lora_base: true }).lora_base, 0);
  assert.equal(withDefaults({ lora_base: 37.9 }).lora_base, 37);
  assert.equal(withDefaults({ lora_cross_attn: "nope" }).lora_cross_attn, "끔");
  assert.equal(withDefaults({ lora_cross_attn: CROSS_ATTN_MODES[1] }).lora_cross_attn, "교차 어텐션");
  assert.equal(withDefaults({}).lora_base, 0);
});

// ---------------------------------------------------------------------------------------------- postPrompt

const record = () => ({
  ...state({ prompt: "1girl <lora:meow:1>", negative: "lowres", seed: 42, steps: 30, cfg: 4, unet: "made-with.safetensors" }),
  image: "made.png",
});

test("postPrompt hires enables only post_hires", () => {
  const { prompt, roleIds } = studioPrompt();
  const current = state({ prompt: "other", seed: 9, hires: { ...DEFAULT_STATE.hires, scale: 2.0, denoise: 0.3 } });
  const { prompt: out, outputNodeIds } = postPrompt(prompt, roleIds, record(), "hires", current, { rng: fixedRng });
  assert.deepEqual(outputNodeIds, [roleIds.post_save]);
  assert.equal(inputs(out, roleIds, "post_image").image, "made.png");
  const hires = inputs(out, roleIds, "post_hires");
  assert.equal(hires.enabled, true);
  assert.equal(hires.scale_by, 2.0); // current post settings
  assert.equal(hires.denoise, 0.3);
  assert.equal(hires.seed, 42); // the record's seed
  assert.equal(hires.base_steps, 30);
  assert.equal(inputs(out, roleIds, "post_upscale").enabled, false);
  assert.equal(inputs(out, roleIds, "post_sam3_mask").enabled, false);
  assert.equal(inputs(out, roleIds, "post_sam3_detailer").enabled, false);
  assert.equal(inputs(out, roleIds, "lora_stack").positive, "1girl <lora:meow:1>"); // the record's prompt
  assert.equal(inputs(out, roleIds, "unet").unet_name, "made-with.safetensors");
  // Only the hires stage sits between the image and the save: upscale and SAM3 are routed around.
  assert.deepEqual(inputs(out, roleIds, "post_encode").pixels, [roleIds.post_image, 0]);
  assert.deepEqual(inputs(out, roleIds, "post_save").images, [roleIds.post_decode, 0]);
  const saved = JSON.parse(inputs(out, roleIds, "post_save").studio_state);
  assert.equal(saved.seed, 42);
  assert.equal(saved.hires.on, true);
  assert.equal(saved.hires.scale, 2.0);
  assert.equal(inputs(out, roleIds, "post_save").seed, 42);
});

test("postPrompt upscale and sam3 skip the VAE round trip", () => {
  const { prompt, roleIds } = studioPrompt();
  const current = state({ upscale: { on: false, model: "2x.pth", scale: 3 }, sam3: { ...DEFAULT_STATE.sam3, prompt: "hand" } });
  const up = postPrompt(prompt, roleIds, record(), "upscale", current).prompt;
  const posted = inputs(up, roleIds, "post_upscale");
  assert.deepEqual([posted.enabled, posted.model_name, posted.scale_by], [true, "2x.pth", 3]);
  assert.equal(inputs(up, roleIds, "post_hires").enabled, false);
  assert.deepEqual(inputs(up, roleIds, "post_save").images, [roleIds.post_upscale, 0]);

  const sam = postPrompt(prompt, roleIds, record(), "sam3", current).prompt;
  assert.equal(inputs(sam, roleIds, "post_sam3_mask").enabled, true);
  assert.equal(inputs(sam, roleIds, "post_sam3_mask").prompt, "hand");
  assert.equal(inputs(sam, roleIds, "post_sam3_detailer").enabled, true);
  assert.equal(inputs(sam, roleIds, "post_sam3_detailer").seed, 42);
  assert.equal(inputs(sam, roleIds, "post_hires").enabled, false);
  assert.equal(inputs(sam, roleIds, "post_upscale").enabled, false);
  assert.deepEqual(inputs(sam, roleIds, "post_sam3_mask").image, [roleIds.post_image, 0]);
  assert.deepEqual(inputs(sam, roleIds, "post_sam3_detailer").image, [roleIds.post_image, 0]);
  assert.deepEqual(inputs(sam, roleIds, "post_save").images, [roleIds.post_sam3_detailer, 0]);
});

test("postPrompt reads an output image ref as an annotated LoadImage value", () => {
  const { prompt, roleIds } = studioPrompt();
  const rec = { ...record(), image: { filename: "a_00001_.png", subfolder: "AIStudio", type: "output" } };
  const out = postPrompt(prompt, roleIds, rec, "upscale", state()).prompt;
  assert.equal(inputs(out, roleIds, "post_image").image, "AIStudio/a_00001_.png [output]");
  const input = postPrompt(prompt, roleIds, { ...rec, image: { filename: "b.png", subfolder: "", type: "input" } }, "upscale", state()).prompt;
  assert.equal(inputs(input, roleIds, "post_image").image, "b.png");
});

test("postPrompt refuses an unknown action or a record without an image", () => {
  const { prompt, roleIds } = studioPrompt();
  assert.throws(() => postPrompt(prompt, roleIds, record(), "same_seed", state()), /action/);
  assert.throws(() => postPrompt(prompt, roleIds, { ...record(), image: "" }, "hires", state()), /image/);
});

test("postRunState keeps the record's settings and takes post settings from the current state", () => {
  const fromParameters = { prompt: "1girl <lora:meow:1>", negative: "", seed: 42, steps: 32, cfg: 3, width: 832, height: 1216, image: "x.png" };
  const current = state({
    prompt: "now", unet: "current.safetensors", loras: [{ on: true, name: "other", strength: 1 }],
    upscale: { on: false, model: "2x.pth", scale: 2 },
  });
  const merged = postRunState(fromParameters, current, "upscale");
  assert.equal(merged.prompt, "1girl <lora:meow:1>");
  assert.equal(merged.seed, 42);
  assert.equal(merged.unet, "current.safetensors"); // not in the record
  assert.deepEqual(merged.loras, []); // the record's prompt already carries its LoRA tags
  assert.equal(merged.upscale.model, "2x.pth");
  assert.equal(merged.upscale.on, true);
  assert.equal(merged.hires.on, false);
  assert.equal(merged.sam3.on, false);
  assert.equal("image" in merged, false);
});

// ---------------------------------------------------------------------------------------------- recordFromParameters

test("recordFromParameters parses forge text", () => {
  const rec = recordFromParameters(golden.infotext.text);
  assert.deepEqual(rec, {
    prompt: "1girl, solo <lora:meow:1>",
    negative: "worst quality, lowres",
    seed: 42,
    steps: 32,
    cfg: 3,
    width: 832,
    height: 1216,
    model: "anima-preview2",
  });
});

test("recordFromParameters reads multi-line prompts, quoted values and no negative", () => {
  const text = 'line one\nline two\nSteps: 20, Sampler: "DPM++ 2M, Karras", CFG scale: 4.5, Seed: 123, Size: 512x768, Model: "a:b"';
  assert.deepEqual(recordFromParameters(text), {
    prompt: "line one\nline two", negative: "", seed: 123, steps: 20, cfg: 4.5, width: 512, height: 768, model: "a:b",
  });
  const multiNeg = "p\nNegative prompt: n1\nn2\nSteps: 10, Seed: 1";
  assert.deepEqual(recordFromParameters(multiNeg), { prompt: "p", negative: "n1\nn2", seed: 1, steps: 10 });
  assert.deepEqual(recordFromParameters("Steps: 10, Seed: 1\r\n"), { prompt: "", negative: "", seed: 1, steps: 10 });
});

test("recordFromParameters returns null on junk", () => {
  for (const junk of [null, undefined, 42, "", "   ", "hello world", "a\nb: c", "p\nSteps: x, Seed: 1", "p\nSteps: 20, Sampler: Euler"]) {
    assert.equal(recordFromParameters(junk), null, String(junk));
  }
});

// ---------------------------------------------------------------------------------------------- xyzCellPrompts

test("xyzCellPrompts follows plan order", () => {
  const { prompt, roleIds } = studioPrompt();
  const cell = (ix, cfg) => ({ ix, iy: 0, iz: 0, state: state({ seed: 77, cfg }) });
  const plan = { cells: [cell(0, 3), cell(1, 4), cell(2, 5)], order: [2, 0, 1], errors: [] };
  const prompts = xyzCellPrompts(prompt, roleIds, plan);
  assert.deepEqual(prompts.map((p) => p.cellIndex), [2, 0, 1]);
  assert.deepEqual(prompts.map((p) => inputs(p.prompt, roleIds, "sampler").cfg), [5, 3, 4]);
  assert.ok(prompts.every((p) => inputs(p.prompt, roleIds, "sampler").seed === 77));
  assert.notEqual(prompts[0].prompt, prompts[1].prompt);
});

// ---------------------------------------------------------------------------------------------- final fix wave

test("missingLoras matches Python's missing_loras (the planner's LoRA check)", () => {
  for (const testCase of golden.missing_loras) {
    assert.deepEqual(missingLoras(testCase.state, testCase.available), testCase.missing, JSON.stringify(testCase.state));
  }
  assert.deepEqual(missingLoras({ prompt: "<lora:x:1>" }, undefined), []); // list not loaded: no claim
});

test("defaultModel picks an Anima 2.9B UNET, the Qwen3 0.6B TE and the Qwen-Image VAE", () => {
  const unets = ["3d.safetensors", "anima-3.8b.safetensors", "anima-base.safetensors", "Anima-preview2.safetensors"];
  assert.equal(defaultModel("unets", unets, {}), "Anima-preview2.safetensors");
  assert.equal(defaultModel("unets", ["anima-x.safetensors"], { "anima-x.safetensors": "3.8b" }), "");
  assert.equal(defaultModel("tes", ["Anima-3.8B-expanded_adapter.safetensors", "t5.safetensors", "qwen_3_06b_base.safetensors"]),
    "qwen_3_06b_base.safetensors");
  assert.equal(defaultModel("tes", ["qwen3-0.6b.safetensors"]), "qwen3-0.6b.safetensors");
  assert.equal(defaultModel("vaes", ["ae.safetensors", "anima_vae.safetensors", "qwen_image_vae.safetensors"]), "qwen_image_vae.safetensors");
  assert.equal(defaultModel("vaes", ["ae.safetensors", "anima_vae.safetensors"]), "anima_vae.safetensors");
  assert.equal(defaultModel("vaes", ["ae.safetensors"]), "");
  // 12-02 user: generate with the VAE Anima is trained with. The real folder lists the anime decoder fine-tunes and the
  // HDR decoder before it, and the old pattern took the first Qwen-Image name.
  const realVaes = ["Qwen2D-Anime-dense_epoch_1.safetensors", "qwen_image_anime_decft_v1.safetensors",
    "qwen_image_anime_decft_v1_sharp.safetensors", "qwen_image_vae_2dHDR_fp32.safetensors",
    "qwen_image_vae_HDR_fp32.safetensors", "qwen_image_vae.safetensors"];
  assert.equal(defaultModel("vaes", realVaes), "qwen_image_vae.safetensors");
  assert.equal(defaultModel("vaes", ["sub\\qwen_image_vae.safetensors", "qwen_image_anime_decft_v1.safetensors"]),
    "sub\\qwen_image_vae.safetensors");
  assert.equal(defaultModel("vaes", ["qwen_image_anime_decft_v1.safetensors"]), "qwen_image_anime_decft_v1.safetensors");
  assert.equal(defaultModel("loras", ["anima.safetensors"]), "");
  assert.equal(defaultModel("unets", undefined), "");
});

test("missingPicks refuses empty model picks, and 업스케일 without a model", () => {
  const picked = { unet: "a.safetensors", te: "t.safetensors", vae: "v.safetensors" };
  assert.equal(missingPicks(picked), "");
  assert.equal(missingPicks(DEFAULT_STATE), PICK_NOTICES.models);
  assert.equal(missingPicks({ ...picked, te: "" }), PICK_NOTICES.models);
  assert.equal(missingPicks({ ...picked, upscale: { on: true, model: "" } }), PICK_NOTICES.upscale);
  assert.equal(missingPicks({ ...picked, upscale: { on: true, model: "4x.pth" } }), "");
  assert.equal(missingPicks({ upscale: { model: "4x.pth" } }, "upscale"), ""); // a post upscale needs only its model
  assert.equal(missingPicks({ ...picked }, "upscale"), PICK_NOTICES.upscale);
  assert.equal(missingPicks({ ...picked, vae: "" }, "hires"), PICK_NOTICES.models);
});

test("imageSize: an i2i image's size, rounded to 8 and kept in 64..4096", () => {
  assert.deepEqual(imageSize(1248, 1824), { width: 1248, height: 1824 });
  assert.deepEqual(imageSize(1023, 1021), { width: 1024, height: 1024 });
  assert.deepEqual(imageSize(10, 9000), { width: 64, height: 4096 });
  assert.deepEqual(imageSize(4992, 7296), { width: 2800, height: 4096 }); // keeps the aspect, not 4096x4096
  assert.deepEqual(imageSize(8000, 4000), { width: 4096, height: 2048 });
  assert.equal(imageSize(undefined, 512), null);
  assert.equal(imageSize(0, 512), null);
  assert.equal(imageSize("x", 512), null);
});

test("i2i runs at its own size (the image's, once sent) and inpaint_area maps to no input", () => {
  const { prompt: api, roleIds } = studioPrompt();
  const base = { tab: "i2i", i2i_mode: "inpaint" };
  const prompt = (area) => applyStateToPrompt(api, roleIds, { ...base, i2i: { image: "a.png", width: 1248, height: 1824, inpaint_area: area } }, { rng: fixedRng });
  const latent = inputs(prompt("whole"), roleIds, "latent");
  assert.deepEqual([latent.mode, latent.width, latent.height], ["inpaint", 1248, 1824]);
  const withoutSavedState = (out) => {
    delete out[roleIds.save].inputs.studio_state; // the PNG's saved state is the only place the value shows up
    return out;
  };
  assert.deepEqual(withoutSavedState(prompt("masked")), withoutSavedState(prompt("whole"))); // the greyed setting changes nothing
  assert.equal(DEFAULT_STATE.i2i.inpaint_area, "whole"); // and the panel says so (Forge's default too)
});

// ---------------------------------------------------------------------------------------------- model families

const FAMILY_ROLES = {
  te: "1", negpip: "2", moss_stream: "3", reference_image: "4", anima_ref: "5", krea2_ref: "6", unet: "7", family_switch_model: "8",
  reference_image_2: "9", reference_image_3: "10",
};
const familyPrompt = () => Object.fromEntries(Object.values(FAMILY_ROLES).map((id) => [id, { inputs: {} }]));
const ready = (overrides) => state({ te: "te", vae: "vae", ...overrides });

test("modelFamily reads the checkpoint name", () => {
  assert.equal(modelFamily("moss_image_sft_bf16.safetensors"), "moss");
  assert.equal(modelFamily("sub/krea2Anime_v15.safetensors"), "krea2");
  for (const name of ["anima-2.9b.safetensors", "anima-base.safetensors", "Anima-3.8B.safetensors", ""]) assert.equal(modelFamily(name), "anima");
});

test("the TE type follows the family, and NegPiP runs on Anima and MOSS", () => {
  const out = (unet) => applyStateToPrompt(familyPrompt(), FAMILY_ROLES, ready({ unet, negpip: true, moss_negpip: true }), { rng: fixedRng });
  assert.equal(out("anima.safetensors")[1].inputs.type, "stable_diffusion");
  assert.equal(out("moss_sft.safetensors")[1].inputs.type, "moss_image");
  assert.equal(out("krea2_raw.safetensors")[1].inputs.type, "krea2");
  assert.equal(out("anima.safetensors")[2].inputs.enabled, true);
  assert.equal(out("moss_sft.safetensors")[2].inputs.enabled, true);
  assert.equal(out("krea2_raw.safetensors")[2].inputs.enabled, false);
  assert.equal(out("moss_sft.safetensors")[7].inputs.unet_name, "moss_sft.safetensors"); // the core loader, as Anima's
  assert.equal(out("moss_sft.safetensors")[8].inputs.select, 0);
});

test("MOSS has its own NegPiP switch, off by default, so a panel saved on MOSS stays as it was", () => {
  const enabled = (overrides) => applyStateToPrompt(familyPrompt(), FAMILY_ROLES, ready({ unet: "moss_sft.safetensors", ...overrides }), { rng: fixedRng })[2].inputs.enabled;
  assert.equal(enabled({ negpip: true }), false);
  assert.equal(enabled({ moss_negpip: true }), true);
  assert.equal(negpipKey("moss"), "moss_negpip");
  assert.equal(negpipKey("anima"), "negpip");
  assert.equal(negpipOn(ready({ unet: "krea2_raw.safetensors", negpip: true, moss_negpip: true })), false);
});

const NEW_ROLE_IDS = { attention: "1", inpaint_detailer: "2", inpaint_switch: "3" };
const newRolePrompt = () => ({ 1: { inputs: {} }, 2: { inputs: {} }, 3: { inputs: {} } });
const masked = (overrides = {}) => ready({
  unet: "anima.safetensors", tab: "i2i", i2i_mode: "inpaint", seed: 9,
  i2i: { ...DEFAULT_STATE.i2i, width: 640, height: 512, inpaint_area: "masked", inpaint_padding: 48, mask_blur: 6, denoise: 0.4, inpaint_fill: "fill" },
  ...overrides,
});

test("the attention node gets the panel's pick, and Forge처럼 means PyTorch", () => {
  const mode = (overrides) => applyStateToPrompt(newRolePrompt(), NEW_ROLE_IDS, ready({ unet: "anima.safetensors", ...overrides }), { rng: fixedRng })[1].inputs.mode;
  assert.equal(mode({}), "launch");
  assert.equal(mode({ attention: "sage" }), "sage");
  const forge = { ...DEFAULT_STATE.forge_like, master: true };
  assert.equal(mode({ attention: "sage", forge_like: forge }), "pytorch");
  assert.equal(mode({ attention: "sage", forge_like: { ...forge, attention: false } }), "sage");
});

test("only masked: the detailer draws at the tab's size and the switch takes its image", () => {
  const out = applyStateToPrompt(newRolePrompt(), NEW_ROLE_IDS, masked({ batch: 3 }), { rng: fixedRng });
  assert.equal(out[3].inputs.select, 1);
  const { inputs } = out[2];
  assert.deepEqual([inputs.enabled, inputs.only_masked, inputs.mask_mode], [true, true, "Combined"]);
  assert.deepEqual([inputs.target_width, inputs.target_height, inputs.mask_padding, inputs.mask_blur], [640, 512, 48, 6]);
  assert.deepEqual([inputs.denoise, inputs.fill_mode, inputs.batch_size, inputs.seed], [0.4, "fill", 3, 9]);
  assert.deepEqual([inputs.steps, inputs.cfg, inputs.sampler_name, inputs.scheduler], [32, 3, DEFAULT_STATE.sampler, DEFAULT_STATE.scheduler]);
  assert.equal(inputs.tell_empty_mask, true);
});

test("only masked: MOSS draws at its 16x grid", () => {
  const out = applyStateToPrompt(newRolePrompt(), NEW_ROLE_IDS, masked({ unet: "moss_sft.safetensors" }), { rng: fixedRng });
  assert.deepEqual([out[2].inputs.target_width, out[2].inputs.target_height], [640, 512]);
  const off = masked({ unet: "moss_sft.safetensors", i2i: { ...masked().i2i, width: 650, height: 520 } });
  const snapped = applyStateToPrompt(newRolePrompt(), NEW_ROLE_IDS, off, { rng: fixedRng });
  assert.deepEqual([snapped[2].inputs.target_width, snapped[2].inputs.target_height], [656, 528]);
});

test("the whole picture goes through the detailer too, from the original pixels", () => {
  const whole = masked({ i2i: { ...masked().i2i, inpaint_area: "whole", inpaint_fill: "original" } });
  const out = applyStateToPrompt(newRolePrompt(), NEW_ROLE_IDS, whole, { rng: fixedRng });
  assert.equal(out[3].inputs.select, 1);
  assert.deepEqual([out[2].inputs.only_masked, out[2].inputs.fill_mode], [false, "original"]);
  assert.deepEqual([out[2].inputs.target_width, out[2].inputs.target_height], [640, 512]);
});

test("the detailer runs for every inpaint, never on a gallery run", () => {
  const mode = (overrides, action = null) => stageModes(masked(overrides), action).inpaint_detailer;
  assert.equal(mode({}), 0);
  assert.equal(mode({ i2i: { ...DEFAULT_STATE.i2i, inpaint_area: "whole" } }), 0);
  assert.equal(mode({ i2i_mode: "img2img" }), 4);
  assert.equal(mode({ tab: "t2i" }), 4);
  assert.equal(mode({}, "hires"), 4);
  const whole = applyStateToPrompt(newRolePrompt(), NEW_ROLE_IDS, masked({ i2i_mode: "img2img" }), { rng: fixedRng });
  assert.equal(whole[3].inputs.select, 0);
});

test("mayHaveWildcards looks at every prompt a run can encode", () => {
  assert.equal(mayHaveWildcards(state({ prompt: "1girl, [a|b], (x:1.2), hair_style" })), false);
  for (const overrides of [{ prompt: "__a__" }, { prompt_artist: "~/a/~" }, { negative: "{a|b}" }, { hires: { ...DEFAULT_STATE.hires, prompt: "__a__" } },
    { sam3: { ...DEFAULT_STATE.sam3, inpaint_prompt: "{a|b}" } }]) {
    assert.equal(mayHaveWildcards(state(overrides)), true, JSON.stringify(Object.keys(overrides)));
  }
});

test("extAxes lists what xyz_axes.EXT_AXES does", () => {
  assert.deepEqual(extAxes().map(({ id, label, kind, values, group }) => [id, label, kind, values, group]), golden.ext_axes);
});

test("the fp32 stream runs on MOSS with its switch on", () => {
  const mode = (overrides) => stageModes(state(overrides)).moss_stream;
  assert.equal(mode({ unet: "moss_sft.safetensors" }), 0);
  assert.equal(mode({ unet: "moss_sft.safetensors", moss_stream: false, moss_layer_skip: false }), 4);
  assert.equal(mode({ unet: "anima.safetensors" }), 4);
  assert.equal(mode({ unet: "krea2.safetensors" }), 4);
});

test("the reference runs its family's node only", () => {
  const reference = { ...structuredClone(DEFAULT_STATE.reference), on: true, image: "ref.png" };
  const modes = (unet, on = true) => {
    const { anima_ref, krea2_ref, reference_image } = stageModes(state({ unet, reference: { ...reference, on } }));
    return [anima_ref, krea2_ref, reference_image];
  };
  assert.deepEqual(modes("anima.safetensors"), [0, 4, 0]);
  assert.deepEqual(modes("krea2.safetensors"), [4, 0, 0]);
  assert.deepEqual(modes("moss.safetensors"), [0, 4, 0]); // Anima's node, by the method snapref_moss (moss_reference.test.mjs)
  assert.deepEqual(modes("anima.safetensors", false), [4, 4, 4]);
});

test("the reference nodes get their method's settings and the tab's size", () => {
  const reference = structuredClone(DEFAULT_STATE.reference);
  reference.snapref = { ...reference.snapref, file: "snapref_v1a.safetensors", mode: "char", strength: 0.5 };
  reference.ref_adapter = { ...reference.ref_adapter, file: "anima_ref_adapter_v2_r64.safetensors", strength: 1.25 };
  reference.krea2 = { ...reference.krea2, file: "QuadView_krea2_v1.safetensors", grounding_px: 1024 };
  const out = (changes, overrides = {}) =>
    applyStateToPrompt(familyPrompt(), FAMILY_ROLES, ready({ reference: { ...reference, image: "ref.png", ...changes }, ...overrides }), { rng: fixedRng });
  const snapref = out({})[5].inputs;
  assert.equal(snapref.method, "snapref");
  assert.equal(snapref.file, "snapref_v1a.safetensors");
  assert.equal(snapref.mode, "char");
  assert.equal(snapref.strength, 0.5);
  assert.equal(snapref.guidance_on, true);
  assert.equal(snapref.on, undefined);
  const adapter = out({ method: "ref_adapter" })[5].inputs;
  assert.equal(adapter.file, "anima_ref_adapter_v2_r64.safetensors");
  assert.equal(adapter.strength, 1.25);
  assert.equal(adapter.caption, undefined);
  assert.equal(out({})[4].inputs.image, "ref.png");
  const i2i = { ...DEFAULT_STATE.i2i, width: 512, height: 640 };
  assert.deepEqual([out({})[6].inputs.width, out({})[6].inputs.height], [832, 1216]);
  const krea2 = out({}, { tab: "i2i", i2i })[6].inputs;
  assert.deepEqual([krea2.file, krea2.grounding_px, krea2.width, krea2.height], ["QuadView_krea2_v1.safetensors", 1024, 512, 640]);
});

test("the second reference runs only on a SnapRef, with its own picture", () => {
  const reference = { ...structuredClone(DEFAULT_STATE.reference), on: true, image: "ref.png", image_2: "two.png" };
  const mode = (unet, changes = {}) => stageModes(state({ unet, reference: { ...reference, ...changes } })).reference_image_2;
  assert.equal(mode("anima.safetensors"), 0);
  assert.equal(mode("anima.safetensors", { image_2: "" }), 4);
  assert.equal(mode("anima.safetensors", { method: "ref_adapter" }), 4);
  assert.equal(mode("anima.safetensors", { on: false }), 4);
  assert.equal(mode("krea2.safetensors"), 4);
  assert.equal(mode("moss.safetensors"), 0); // SnapRef Moss reads several too
});

test("the second picture, Fidelity and the weights reach their nodes", () => {
  const base = structuredClone(DEFAULT_STATE.reference);
  const reference = { ...base, on: true, image: "ref.png", image_2: "two.png",
    snapref: { ...base.snapref, file: "snapref_v2a_pre2.safetensors", fidelity: 0.7, weight_1: 0.8, weight_2: 0.4 } };
  const out = applyStateToPrompt(familyPrompt(), FAMILY_ROLES, ready({ unet: "anima.safetensors", reference }), { rng: fixedRng });
  const node = (role) => out[FAMILY_ROLES[role]].inputs;
  assert.equal(node("reference_image_2").image, "two.png");
  assert.deepEqual([node("anima_ref").fidelity, node("anima_ref").weight_1, node("anima_ref").weight_2], [0.7, 0.8, 0.4]);
});

test("the third reference (SnapRef v2a) runs only on Anima's SnapRef, with its own picture", () => {
  const reference = { ...structuredClone(DEFAULT_STATE.reference), on: true, image: "ref.png", image_2: "two.png", image_3: "three.png" };
  const mode = (unet, changes = {}) => stageModes(state({ unet, reference: { ...reference, ...changes } })).reference_image_3;
  assert.equal(mode("anima.safetensors"), 0);
  assert.equal(mode("anima.safetensors", { image_3: "" }), 4);
  assert.equal(mode("anima.safetensors", { image_2: "" }), 0); // the third picture does not need the second
  assert.equal(mode("anima.safetensors", { method: "ref_adapter" }), 4);
  assert.equal(mode("anima.safetensors", { on: false }), 4);
  assert.equal(mode("krea2.safetensors"), 4);
});

test("the third picture, its weight and the layout reach their nodes", () => {
  const base = structuredClone(DEFAULT_STATE.reference);
  const reference = { ...base, on: true, image: "ref.png", image_2: "two.png", image_3: "three.png",
    snapref: { ...base.snapref, file: "snapref_v2a.safetensors", weight_3: 0.6, multi_layout: "stitch" } };
  const out = applyStateToPrompt(familyPrompt(), FAMILY_ROLES, ready({ unet: "anima.safetensors", reference }), { rng: fixedRng });
  const node = (role) => out[FAMILY_ROLES[role]].inputs;
  assert.equal(node("reference_image_3").image, "three.png");
  assert.deepEqual([node("anima_ref").weight_3, node("anima_ref").multi_layout], [0.6, "stitch"]);
});

test("an older saved state gains the third picture and the layout at their defaults", () => {
  const old = { reference: { on: true, image: "a.png", image_2: "b.png", snapref: { file: "x.safetensors", weight_2: 0.4 } } };
  const ref = withDefaults(old).reference;
  assert.equal(ref.image_3, "");
  assert.deepEqual([ref.snapref.weight_2, ref.snapref.weight_3, ref.snapref.multi_layout], [0.4, 1.0, "separate"]);
});

test("a reference run needs its image and file", () => {
  const reference = (changes) => ({ ...structuredClone(DEFAULT_STATE.reference), on: true, ...changes });
  const picks = (unet, ref) => missingPicks(ready({ unet, reference: ref }));
  assert.equal(picks("anima.safetensors", reference({})), PICK_NOTICES.referenceImage);
  assert.equal(picks("anima.safetensors", reference({ image: "a.png" })), PICK_NOTICES.referenceFile);
  const snapref = reference({ image: "a.png", snapref: { ...DEFAULT_STATE.reference.snapref, file: "s.safetensors" } });
  assert.equal(picks("anima.safetensors", snapref), "");
  assert.equal(referenceFile({ reference: snapref }, "anima"), "s.safetensors");
  assert.equal(picks("anima.safetensors", { ...snapref, method: "ref_adapter" }), PICK_NOTICES.referenceFile); // each method has its own file
  assert.equal(picks("krea2.safetensors", snapref), PICK_NOTICES.referenceFile);
  assert.equal(picks("moss.safetensors", reference({})), PICK_NOTICES.referenceImage);
  assert.equal(picks("moss.safetensors", reference({ image: "a.png" })), ""); // no file needed: the node takes the newest one
  assert.equal(missingPicks(ready({ unet: "anima.safetensors", reference: reference({}), upscale: { ...DEFAULT_STATE.upscale, model: "x" } }), "upscale"), "");
});

// ---------------------------------------------------------------------------------------------- SnapRef 2인 / 그림체 (1.23.0)

const snapref = (changes = {}, snaprefChanges = {}) => {
  const base = structuredClone(DEFAULT_STATE.reference);
  return { ...base, on: true, ...changes, snapref: { ...base.snapref, file: "snapref_v2a.safetensors", ...snaprefChanges } };
};
const V2S_LIST = ["_downloaded/snapref-v2a/snapref_v2a.safetensors", "_downloaded/snapref-v2s/snapref_v2s_pre1_fp8.safetensors",
  "_downloaded/snapref-v2s/snapref_v2s_pre1.safetensors", "_downloaded/snapref-v2s/snapref_v2s_pre1__52b.safetensors"];
const refRun = (reference, options = {}) => {
  const out = applyStateToPrompt(familyPrompt(), FAMILY_ROLES, ready({ unet: "anima.safetensors", reference }), { rng: fixedRng, ...options });
  return (role) => out[FAMILY_ROLES[role]].inputs;
};
const refModes = (reference, options = {}) => {
  const modes = stageModes(state({ unet: "anima.safetensors", reference }), null, options);
  return ["reference_image", "reference_image_2", "reference_image_3", "anima_ref"].map((role) => modes[role]);
};

const V3 = "ANIMA\\LoRA\\snapref-v3\\snapref_v3.safetensors";
const V3_LIST = [...V2S_LIST, "snapref_moss_pre1.safetensors", "snapref_v3__52b.safetensors", "snapref_v3_fp8.safetensors", V3];

test("Anima prefers an original V3 for an empty file pick, including Style, without changing an explicit V2 pick", () => {
  const opts = { loras: V3_LIST };
  const ref = snapref({ image: "a.png", image_2: "outfit.png" }, { file: "", mode: "char" });
  const run = refRun(ref, opts)("anima_ref");
  assert.deepEqual([run.file, run.mode, run.two_characters], [V3, "char", false]);
  assert.equal(missingPicks(ready({ unet: "anima.safetensors", reference: ref }), null, opts), "");
  const style = refRun(snapref({ style_image_1: "style.png" }, { file: "" }), opts)("anima_ref");
  assert.deepEqual([style.file, style.mode, style.two_characters], [V3, "style", false]);
  assert.equal(refRun(snapref({ image: "id.png" }), opts)("anima_ref").file, "snapref_v2a.safetensors");
  assert.equal(ref.snapref.file, "");
});

test("1인 stays as before: the character pictures and the panel's settings", () => {
  const reference = snapref({ image: "a.png", image_2: "b.png", style_image_1: "s.png" }, { mode: "char", multi_layout: "separate", weight_2: 0.4 });
  const node = refRun(reference);
  assert.deepEqual([node("reference_image").image, node("reference_image_2").image], ["a.png", "b.png"]);
  assert.deepEqual([node("anima_ref").mode, node("anima_ref").weight_2, node("anima_ref").file], ["char", 0.4, "snapref_v2a.safetensors"]);
  assert.deepEqual(refModes(reference), [0, 0, 4, 0]);
});

test("V3 2인 sends one reference per character, including a single supplied identity, and clears a stale stitch", () => {
  for (const mode of ["cs", "char"]) {
    for (const [left, right] of [["a.png", "b.png"], ["a.png", ""], ["", "b.png"]]) {
      const reference = snapref({ characters: "two", image: left, image_right: right, image_2: "unused.png", image_3: "unused3.png" },
        { file: V3, mode, multi_layout: "stitch", weight_1: 0.2, weight_2: 0.3 });
      const node = refRun(reference);
      const ref = node("anima_ref");
      assert.deepEqual([ref.file, ref.mode, ref.multi_layout, ref.two_characters], [V3, mode, "separate", true]);
      assert.deepEqual([ref.weight_1, ref.weight_2], [1, 1]);
      assert.equal(node("reference_image").image, left || right);
      if (left && right) assert.equal(node("reference_image_2").image, right);
      assert.deepEqual(refModes(reference), [0, left && right ? 0 : 4, 4, 0]);
    }
  }
});

test("V3 Mix assigns character and style slots explicitly and keeps a parked third image out of a two-person scene", () => {
  const reference = snapref({ characters: "two", image: "a.png", image_right: "b.png", image_3: "old.png",
    style_image_1: "paint.png", style_image_2: "spare.png", style_weight_1: 0.6 },
  { file: V3, mode: "mix", weight_1: 1.2, multi_layout: "stitch", fidelity: 0.75 });
  const run = refRun(reference);
  const images = (node) => ["reference_image", "reference_image_2", "reference_image_3"].map((role) => node(role).image);
  assert.deepEqual(images(run), ["a.png", "b.png", "paint.png"]);
  const ref = run("anima_ref");
  assert.deepEqual([ref.mode, ref.two_characters, ref.weight_1, ref.weight_2, ref.fidelity], ["mix", true, 1.2, 0.6, 0.75]);
  assert.deepEqual(refModes(reference), [0, 0, 0, 0]);
  const one = { ...reference, characters: "one", snapref: { ...reference.snapref, mode: "mix_cs" } };
  assert.deepEqual(images(refRun(one)), ["a.png", "paint.png", "spare.png"]);
  assert.equal(refRun(one)("anima_ref").two_characters, false);
  assert.equal(refRun(one)("anima_ref").mode, "mix_cs");
  const noRight = { ...reference, image_right: "" };
  assert.deepEqual(refModes(noRight), [0, 4, 0, 0]);
  assert.equal(refRun(noRight)("anima_ref").two_characters, true);
});

test("Mix checks the selected adapter and the weights of connected pictures before queueing", () => {
  const picks = (changes, options) => missingPicks(ready({ unet: "anima.safetensors",
    reference: snapref({ image: "id.png", ...changes }, { mode: "mix", file: V3, ...options }) }), null, { loras: V3_LIST });
  assert.match(picks({ characters: "two" }, { file: "snapref_v2s_pre1.safetensors" }), /V3/);
  assert.match(picks({ style_image_1: "s.png" }, { file: "snapref_v2a.safetensors" }), /그림체/);
  assert.equal(picks({ style_image_1: "s.png" }, { file: "snapref_v2s_pre1.safetensors" }), "");
  assert.match(picks({ characters: "two", image_right: "b.png" }, { weight_1: 0 }), /세기/);
  assert.match(picks({ style_image_1: "s.png", style_weight_1: 0 }, { weight_1: 0 }), /세기/);
  assert.equal(picks({ style_image_2: "s.png" }, { weight_1: 0 }), "");
  assert.equal(picks({ characters: "two", style_image_1: "s.png" }, { weight_1: 0 }), "");
});

test("Style only parks the saved pair, its count tags and its descriptions until switching back", () => {
  const reference = snapref({ characters: "two", image: "a.png", image_right: "b.png", style_image_2: "paint.png",
    pair: { left_text: "a baker", count_tag: true } }, { file: V3, mode: "style_only" });
  const node = refRun(reference);
  assert.equal(node("reference_image").image, "paint.png");
  assert.equal(node("anima_ref").mode, "style");
  assert.equal(node("anima_ref").two_characters, false);
  assert.deepEqual(refModes(reference), [0, 4, 4, 0]);
  assert.equal(effectivePrompt(withDefaults({ reference, prompt: "a cat", unet: "anima.safetensors" })), "a cat");
  assert.equal(reference.image, "a.png");
});

test("V2 2인 stitches the left and right pictures into one reference at weight 1", () => {
  const reference = snapref({ characters: "two", image: "left.png", image_right: "right.png", image_2: "same.png", image_3: "third.png" },
    { mode: "char", multi_layout: "separate", weight_1: 0.5, weight_2: 0.3 });
  const node = refRun(reference);
  assert.deepEqual([node("reference_image").image, node("reference_image_2").image], ["left.png", "right.png"]);
  const ref = node("anima_ref");
  assert.deepEqual([ref.multi_layout, ref.weight_1, ref.weight_2, ref.weight_3, ref.mode], ["stitch", 1.0, 1.0, 1.0, "char"]);
  assert.deepEqual(refModes(reference), [0, 0, 4, 0]); // the 1인 extra pictures stay out
});

test("2인 with one side runs it as a single picture, either side", () => {
  for (const [changes, picture] of [[{ image: "left.png" }, "left.png"], [{ image_right: "right.png" }, "right.png"]]) {
    const reference = snapref({ characters: "two", ...changes });
    const node = refRun(reference);
    assert.equal(node("reference_image").image, picture);
    assert.notEqual(node("anima_ref").multi_layout, "stitch");
    assert.deepEqual(refModes(reference), [0, 4, 4, 0]);
    assert.equal(missingPicks(ready({ unet: "anima.safetensors", reference })), "");
  }
});

test("art style pictures run SnapRef's style mode, only while no character picture is set", () => {
  const styles = { style_image_1: "s1.png", style_image_3: "s3.png", style_weight_1: 1.0, style_weight_3: 0.35 };
  const reference = snapref({ ...styles }, { file: "snapref_v2s_pre1.safetensors", mode: "cs", caption: "1girl", multi_layout: "stitch" });
  const node = refRun(reference);
  assert.deepEqual([node("reference_image").image, node("reference_image_2").image], ["s1.png", "s3.png"]); // set pictures in order
  const ref = node("anima_ref");
  assert.deepEqual([ref.mode, ref.multi_layout, ref.weight_1, ref.weight_2, ref.weight_3, ref.caption], ["style", "separate", 1.0, 0.35, 1.0, ""]);
  assert.equal(ref.file, "snapref_v2s_pre1.safetensors");
  assert.deepEqual(refModes(reference), [0, 0, 4, 0]);
  const locked = refRun({ ...reference, image: "char.png" })("anima_ref");
  assert.deepEqual([locked.mode, locked.caption], ["cs", "1girl"]); // a character picture wins: no character + style mix
  const twoLocked = refRun({ ...reference, characters: "two", image_right: "r.png" })("anima_ref");
  assert.equal(twoLocked.mode, "cs");
});

test("an art style run whose file has no style mode takes the newest listed v2s file, or cannot start", () => {
  const reference = snapref({ style_image_1: "s1.png" });
  assert.equal(refRun(reference, { loras: V2S_LIST })("anima_ref").file, "_downloaded/snapref-v2s/snapref_v2s_pre1.safetensors"); // bf16 first, no run-time copy
  const picks = (ref, loras) => missingPicks(ready({ unet: "anima.safetensors", reference: ref }), null, { loras });
  assert.equal(picks(reference, V2S_LIST), "");
  assert.equal(picks(reference, ["snapref_v2a.safetensors"]), PICK_NOTICES.referenceStyleFile);
  assert.equal(picks(reference, undefined), PICK_NOTICES.referenceStyleFile);
  assert.equal(picks(snapref({ style_image_1: "s1.png" }, { file: "" }), V2S_LIST), ""); // no pick: the v2s file runs
  assert.equal(picks(snapref({ image: "a.png" }, { file: "" }), V2S_LIST), PICK_NOTICES.referenceFile); // a character still needs its pick
  assert.equal(picks(snapref({}), V2S_LIST), PICK_NOTICES.referenceImage);
  assert.equal(picks(snapref({ characters: "two" }), V2S_LIST), PICK_NOTICES.referenceImage);
  assert.equal(picks(snapref({ image_2: "b.png" }), V2S_LIST), PICK_NOTICES.referenceImage); // 1인 still needs its first picture
});

test("the other references keep their pictures as before", () => {
  const reference = snapref({ method: "ref_adapter", image: "a.png", style_image_1: "s.png", characters: "two", image_right: "r.png" });
  reference.ref_adapter.file = "anima_ref_adapter.safetensors";
  assert.equal(refRun(reference)("reference_image").image, "a.png");
  assert.deepEqual(refModes(reference), [0, 4, 4, 0]);
  const krea2 = stageModes(state({ unet: "krea2.safetensors", reference: snapref({ image: "a.png", image_2: "b.png" }) }));
  assert.deepEqual([krea2.reference_image, krea2.reference_image_2], [0, 4]);
});

test("2인 puts the count tag and the left / right clauses in front of the prompt the run sends", () => {
  const pair = { left_text: "a witch girl", right_text: "a knight", left_kind: "girl", right_kind: "boy", count_tag: true };
  const reference = snapref({ characters: "two", image: "l.png", image_right: "r.png", pair });
  const sent = (overrides) => {
    const { prompt: api, roleIds } = studioPrompt();
    return inputs(applyStateToPrompt(api, roleIds, ready({ unet: "anima.safetensors", prompt: "smile", reference, ...overrides }), { rng: fixedRng }), roleIds, "lora_stack").positive;
  };
  assert.equal(sent({}), "1boy, 1girl, the girl on the left is a witch girl, the boy on the right is a knight, smile");
  assert.equal(sent({ prompt: "1girl, 1boy, smile" }), "the girl on the left is a witch girl, the boy on the right is a knight, 1girl, 1boy, smile");
  const once = sent({});
  assert.equal(sent({ prompt: once }), once); // an X/Y/Z cell or a gallery run gets it once
  assert.equal(sent({ reference: { ...reference, characters: "one" } }), "smile");
  assert.equal(sent({ reference: { ...reference, pair: { ...pair, count_tag: false, left_text: "", right_text: "" } } }), "smile");
  assert.equal(effectivePrompt(withDefaults({ prompt: "x", unet: "anima.safetensors", reference: { ...reference, pair: { ...pair, left_kind: "other", right_kind: "other" } } })),
    "2others, the person on the left is a witch girl, the person on the right is a knight, x");
});

test("withDefaults gives an older reference the 2인 and style keys, and keeps only known kinds", () => {
  const ref = withDefaults({ reference: { on: true, image: "a.png", characters: "three", pair: { left_kind: "cat", right_text: "  b,\nc ", count_tag: 1 } } }).reference;
  assert.equal(ref.characters, "one");
  assert.deepEqual(ref.pair, { left_text: "", right_text: "b, c", left_kind: "girl", right_kind: "girl", count_tag: false });
  assert.deepEqual([ref.image_right, ref.style_image_1, ref.style_weight_3], ["", "", 1.0]);
});

test("withDefaults cleans the reference keys a run's plan reads, as Python does (golden, 1.23.0 review)", () => {
  for (const { reference, expected } of golden.reference_normalize) {
    assert.deepEqual(withDefaults({ reference }).reference, expected, JSON.stringify(reference));
  }
  // a saved snapref.mode "style" no longer runs a character picture in style mode
  const reference = snapref({ image: "a.png" }, { mode: "style", file: "snapref_v2s_pre1.safetensors" });
  assert.equal(refRun(reference)("anima_ref").mode, "cs");
});

test("a lone art style picture sends its 세기, and every 세기 at 0 cannot start (1.23.0 review)", () => {
  const reference = snapref({ style_image_1: "s1.png", style_weight_1: 0.3 }, { file: "snapref_v2s_pre1.safetensors" });
  assert.equal(refRun(reference)("anima_ref").weight_1, 0.3);
  const picks = (ref) => missingPicks(ready({ unet: "anima.safetensors", reference: ref }));
  assert.equal(picks(reference), "");
  assert.equal(picks({ ...reference, style_weight_1: 0 }), PICK_NOTICES.referenceStyleWeight);
  assert.equal(picks({ ...reference, style_weight_1: 0, style_image_2: "s2.png", style_weight_2: 0 }), PICK_NOTICES.referenceStyleWeight);
  assert.equal(picks({ ...reference, style_weight_1: 0, style_image_2: "s2.png", style_weight_2: 0.5 }), "");
  assert.equal(picks({ ...reference, image: "a.png", style_weight_1: 0 }), ""); // the character path ignores the style weights
});

test("the count tag adds only its missing parts and sees weighted or line-joined tags (1.23.0 review)", () => {
  const pair = { left_text: "", right_text: "", left_kind: "boy", right_kind: "girl", count_tag: true };
  const sent = (prompt) => effectivePrompt(withDefaults({ prompt, unet: "anima.safetensors",
    reference: snapref({ characters: "two", image: "l.png", image_right: "r.png", pair }) }));
  assert.equal(sent("1girl, smile"), "1boy, 1girl, smile");
  assert.equal(sent("(1boy:1.2), 1girl"), "(1boy:1.2), 1girl");
  assert.equal(sent("(1BOY)\n1girl"), "(1BOY)\n1girl");
  assert.equal(sent("solo, smile"), "1boy, 1girl, solo, smile"); // a solo stays (the card hints to drop it)
});

test("pickCheckpoint keeps each family's picks", () => {
  const lists = {
    tes: ["qwen_3_06b_base.safetensors", "qwen3.5_9b_moss_image_sft_bf16.safetensors", "qwen3vl_4b_bf16.safetensors"],
    vaes: ["moss_image_vae_fp32.safetensors", "qwen_image_vae.safetensors", "qwen_image_vae_HDR_fp32.safetensors"],
  };
  const s = state({ unet: "anima.safetensors", te: "qwen_3_06b_base.safetensors", vae: "my_vae.safetensors", steps: 28, cfg: 4 });
  pickCheckpoint(s, "moss_image_sft_bf16.safetensors", lists);
  assert.deepEqual([s.te, s.vae], ["qwen3.5_9b_moss_image_sft_bf16.safetensors", "moss_image_vae_fp32.safetensors"]);
  assert.deepEqual([s.sampler, s.scheduler, s.steps, s.cfg, s.shift], ["euler", "sgm_uniform", 50, 3, 5]);
  s.steps = 40;
  pickCheckpoint(s, "moss_image_base_bf16.safetensors", lists); // same family: nothing moves
  assert.equal(s.steps, 40);
  pickCheckpoint(s, "krea2_turbo_bf16.safetensors", lists);
  assert.deepEqual([s.te, s.vae], ["qwen3vl_4b_bf16.safetensors", "qwen_image_vae.safetensors"]);
  assert.deepEqual([s.sampler, s.scheduler, s.steps, s.cfg, s.shift], ["euler", "simple", 8, 1, 1.15]);
  pickCheckpoint(s, "anima.safetensors", lists);
  assert.deepEqual([s.te, s.vae, s.steps, s.cfg], ["qwen_3_06b_base.safetensors", "my_vae.safetensors", 28, 4]);
  pickCheckpoint(s, "moss_image_sft_bf16.safetensors", lists);
  assert.equal(s.steps, 40);
  const raw = state({ unet: "anima.safetensors" });
  pickCheckpoint(raw, "krea2_raw_bf16.safetensors", lists);
  assert.deepEqual([raw.steps, raw.cfg], [20, 3]);
});

test("Krea2 Raw and Turbo keep their own numbers and share the model picks", () => {
  const s = state({ unet: "krea2_raw_bf16.safetensors", te: "uncensored.safetensors", vae: "v.safetensors", steps: 24, cfg: 3.5 });
  pickCheckpoint(s, "krea2_turbo_bf16.safetensors");
  assert.deepEqual([s.steps, s.cfg, s.te, s.vae], [8, 1, "uncensored.safetensors", "v.safetensors"]);
  s.steps = 6;
  pickCheckpoint(s, "krea2_raw_bf16.safetensors");
  assert.deepEqual([s.steps, s.cfg], [24, 3.5]);
  pickCheckpoint(s, "krea2_turbo_bf16.safetensors");
  assert.equal(s.steps, 6);
});

test("withDefaults fills a reference saved with fewer keys", () => {
  const s = withDefaults({ reference: { on: true, snapref: { file: "a.safetensors" } } });
  assert.equal(s.reference.on, true);
  assert.equal(s.reference.snapref.file, "a.safetensors");
  assert.equal(s.reference.snapref.guidance, 4.5);
  assert.equal(s.reference.krea2.grounding_px, 768);
});

test("a family's default TE and VAE", () => {
  const vaes = ["moss_image_vae_fp32.safetensors", "qwen_image_vae_HDR_fp32.safetensors", "sub/qwen_image_vae.safetensors"];
  assert.equal(defaultModel("vaes", vaes, null, "moss"), "moss_image_vae_fp32.safetensors");
  assert.equal(defaultModel("vaes", vaes, null, "krea2"), "sub/qwen_image_vae.safetensors");
  assert.equal(defaultModel("tes", ["krea2UncensoredLLMCLIP_v10.safetensors"], null, "krea2"), "");
});

test("MOSS sizes snap to its 16x grid at run time and in the send-to size", () => {
  const roles = { latent: "1", krea2_ref: "2" };
  const prompt = { 1: { inputs: {} }, 2: { inputs: {} } };
  const out = (unet) => applyStateToPrompt(prompt, roles, ready({ unet, width: 856, height: 840 }), { rng: fixedRng })[1].inputs;
  assert.deepEqual([out("moss_sft.safetensors").width, out("moss_sft.safetensors").height], [864, 848]);
  assert.deepEqual([out("anima.safetensors").width, out("anima.safetensors").height], [856, 840]);
  assert.equal(sizeStep("moss"), 16);
  assert.equal(sizeStep("krea2"), 8);
  assert.deepEqual(imageSize(1000, 1000, sizeStep("moss")), { width: 1008, height: 1008 });
  assert.deepEqual(imageSize(1000, 1000), { width: 1000, height: 1000 });
});

test("Krea2's reference node gets the prompt editing settings", () => {
  const prompt = { 2: { inputs: {} } };
  const forge_like = { ...DEFAULT_STATE.forge_like, master: true };
  const out = applyStateToPrompt(prompt, { krea2_ref: "2" }, ready({ unet: "krea2.safetensors", steps: 12, forge_like }), { rng: fixedRng })[2].inputs;
  assert.deepEqual([out.steps, out.forge_syntax], [12, true]);
});

test("SnapRef refuses PAG, Ref Adapter names what it loses", () => {
  const ext = structuredClone(DEFAULT_STATE.ext);
  Object.assign(ext.guidance, { on: true, guid_enabled: true, guid_attn_method: "PAG", guid_scale: 3, guid_dave_enabled: true, guid_slg_on: true });
  const reference = { ...structuredClone(DEFAULT_STATE.reference), on: true, image: "a.png" };
  reference.snapref.file = "s.safetensors";
  reference.ref_adapter.file = "a.safetensors";
  const anima = (ref, extState = ext) => ready({ unet: "anima-base.safetensors", reference: ref, ext: extState });
  assert.equal(missingPicks(anima(reference)), PICK_NOTICES.snaprefPag);
  assert.equal(missingPicks(anima({ ...reference, on: false })), "");
  const adapter = { ...reference, method: "ref_adapter" };
  assert.equal(missingPicks(anima(adapter)), "");
  assert.deepEqual(refAdapterDrops(anima(adapter)), ["DAVE", "SLG"]);
  const seg = structuredClone(ext);
  Object.assign(seg.guidance, { guid_attn_method: "SEG", guid_dave_enabled: false, guid_slg_on: false });
  assert.equal(missingPicks(anima(reference, seg)), "");
  assert.deepEqual(refAdapterDrops(anima(adapter, seg)), ["SEG"]);
  assert.deepEqual(refAdapterDrops(anima(reference, seg)), []); // SnapRef keeps SEG
  const parked = structuredClone(ext);
  parked.guidance.guid_scale = 0;
  assert.equal(missingPicks(anima(reference, parked)), ""); // PAG at scale 0 installs nothing
});

test("hasPromptWeights finds explicit weights, not plain parentheses", () => {
  assert.equal(hasPromptWeights(ready({ prompt: "(red hair:1.3), girl" })), true);
  assert.equal(hasPromptWeights(ready({ negative: "(blurry:0.7)" })), true);
  assert.equal(hasPromptWeights(ready({ prompt: "saber_(fate), \\(x:1.2\\)" })), false);
  assert.equal(hasPromptWeights(ready({ prompt: "(saber_(fate):1.3), (blue hair:.8)" })), true);
  assert.equal(hasPromptWeights(ready({ prompt: "(hatsune_miku_\\(vocaloid\\):1.2)" })), true);
  assert.equal(hasPromptWeights(ready({ prompt: "plain (word) 10:30" })), false);
});

test("a file-list name always finds its file, as in studio_lora_tags.resolve_lora_name", () => {
  const cases = [["LoRA\\krea2\\v2.safetensors.safetensors", "v2.safetensors"], ["x.pt.safetensors", "x.pt"],
    ["LoRA\\ise14\\remover .safetensors", "remover "], ["a.sft", "a"], ["a.pt2", "a"], ["a.pkl", "a"]];
  for (const [entry, name] of cases) assert.equal(resolveLoraName(name, ["other.safetensors", entry]), entry);
  assert.equal(resolveLoraName("ee", ["tree.safetensors"]), null);
});

test("the prompt sits between the 선행 고정 and 후행 고정 boxes", () => {
  const state = { prompt: "1boy, solo", prompt_prefix: "masterpiece", prompt_suffix: "highres" };
  assert.equal(assembledPrompt(state), "masterpiece, 1boy, solo, highres");
  assert.equal(assembledPrompt({ prompt: "1boy,\n", prompt_prefix: " a, b, \n", prompt_suffix: ",z," }), "a, b, 1boy, z");
  assert.equal(assembledPrompt({ prompt: "", prompt_prefix: "a", prompt_suffix: "z" }), "a, z");
  assert.equal(assembledPrompt({ prompt: "1boy, \n" }), "1boy, \n");
  assert.equal(assembledPrompt({ prompt: "1boy, \n", prompt_prefix: " , ", prompt_suffix: "\n" }), "1boy, \n");
});

test("the boxes join in the card's order, the same as studio_state.PROMPT_SECTIONS", () => {
  assert.deepEqual([...PROMPT_SECTIONS], ["prompt_prefix", "prompt_char_count", "prompt_character", "prompt_copyright", "prompt_artist", "prompt", "prompt_suffix"]);
  const state = { prompt_suffix: "post", prompt: "main", prompt_artist: "@a", prompt_copyright: "game", prompt_character: "hero", prompt_char_count: "1boy", prompt_prefix: "pre" };
  assert.equal(assembledPrompt(state), "pre, 1boy, hero, game, @a, main, post");
  for (const key of PROMPT_SECTIONS.filter((name) => name !== "prompt")) {
    assert.equal(assembledPrompt({ prompt: "main,\n", [key]: "x," }), key === "prompt_suffix" ? "main, x" : "x, main");
  }
});

test("what a run writes holds the boxes", () => {
  const api = { 1: { class_type: "AIStudioLoraStack", inputs: {} } };
  const state = { prompt: "1boy", prompt_prefix: "best", prompt_suffix: "highres", loras: [{ on: true, name: "l", strength: 1 }], seed: 5 };
  const out = applyStateToPrompt(api, { lora_stack: "1" }, state);
  assert.equal(out[1].inputs.positive, "best, 1boy, highres <lora:l:1>");
});

test("a weight in a box counts", () => {
  assert.equal(hasNegativeWeights({ prompt: "1boy", prompt_prefix: "(bad:-1.0)" }), true);
  assert.equal(hasNegativeWeights({ prompt: "1boy", prompt_suffix: "(bad:-1.0)" }), true);
  assert.equal(hasPromptWeights({ prompt: "1boy", prompt_suffix: "(good:1.2)" }), true);
  assert.equal(hasPromptWeights({ prompt: "1boy", prompt_prefix: "good" }), false);
});

test("a tag in a box is a tag the run loads", () => {
  assert.deepEqual(loraTagNames({ prompt: "1boy", prompt_suffix: "<lora:l:1>" }), ["l"]);
});

test("a PNG's prompt already holds the boxes, so the panel's are not added again", () => {
  const panel = Object.fromEntries(PROMPT_SECTIONS.map((key) => [key, "panel"]));
  const merged = postRunState(recordFromParameters("best, 1boy, highres\nSteps: 20, Seed: 5"), panel, "upscale");
  assert.equal(effectivePrompt(merged), "best, 1boy, highres");
});

test("a session record keeps the boxes it was made with", () => {
  const panel = { prompt: "now", prompt_prefix: "panel", prompt_suffix: "boxes" };
  const merged = postRunState({ prompt: "1boy", prompt_prefix: "best", prompt_suffix: "highres" }, panel, "upscale");
  assert.equal(effectivePrompt(merged), "best, 1boy, highres");
});

// ---------------------------------------------------------------------------------------------- 1.20.0: MOSS layer skip, 선행 / 후행 고정 switches

const SWITCHES = ["moss_layer_skip", "prompt_prefix_on", "prompt_suffix_on"];

test("the three switches default on, and only a boolean turns one off", () => {
  for (const key of SWITCHES) {
    assert.equal(DEFAULT_STATE[key], true, key);
    assert.equal(withDefaults({})[key], true, key); // a panel saved before 1.20.0
    assert.equal(withDefaults({ [key]: false })[key], false, key);
    assert.equal(withDefaults({ [key]: "no" })[key], true, key);
    assert.equal(withDefaults({ [key]: 0 })[key], true, key);
  }
});

test("a fixed box switched off is left out of the prompt and keeps its text", () => {
  const boxes = { prompt: "1boy", prompt_prefix: "best", prompt_suffix: "highres" };
  assert.equal(assembledPrompt({ ...boxes, prompt_prefix_on: false }), "1boy, highres");
  assert.equal(assembledPrompt({ ...boxes, prompt_suffix_on: false }), "best, 1boy");
  assert.equal(assembledPrompt({ ...boxes, prompt_prefix_on: true, prompt_suffix_on: true }), "best, 1boy, highres");
  assert.equal(withDefaults({ ...boxes, prompt_prefix_on: false }).prompt_prefix, "best");
});

test("with both fixed boxes off the prompt is as without them", () => {
  const off = { prompt_prefix: "best", prompt_suffix: "highres", prompt_prefix_on: false, prompt_suffix_on: false };
  assert.equal(assembledPrompt({ ...off, prompt: "1boy, \n" }), "1boy, \n"); // byte for byte, as with empty boxes
  assert.equal(assembledPrompt({ ...off, prompt: "1boy,", prompt_artist: "@a" }), "@a, 1boy");
  assert.equal(assembledPrompt({ ...off, prompt: "" }), "");
});

test("what a run reads leaves a switched-off box out: the prompt, its LoRA tags, weights and wildcards", () => {
  const api = { 1: { class_type: "AIStudioLoraStack", inputs: {} } };
  const off = { prompt: "1boy", prompt_prefix: "(bad:-1.0), __wild__", prompt_suffix: "<lora:l:1>", prompt_prefix_on: false, prompt_suffix_on: false, seed: 5 };
  assert.equal(applyStateToPrompt(api, { lora_stack: "1" }, off)[1].inputs.positive, "1boy");
  assert.deepEqual(loraTagNames(off), []);
  assert.equal(hasNegativeWeights(off), false);
  assert.equal(hasPromptWeights(off), false);
  assert.equal(mayHaveWildcards(off), false);
  const on = { ...off, prompt_prefix_on: true, prompt_suffix_on: true };
  assert.equal(applyStateToPrompt(api, { lora_stack: "1" }, on)[1].inputs.positive, "(bad:-1.0), __wild__, 1boy, <lora:l:1>");
  assert.equal(mayHaveWildcards(on), true);
});

test("the MOSS node runs for the stream, the layer skip or both, and is told which", () => {
  const moss = { unet: "moss_sft.safetensors" };
  const mode = (overrides) => stageModes(state({ ...moss, ...overrides })).moss_stream;
  assert.equal(mode({}), 0);
  assert.equal(mode({ moss_stream: false }), 0); // the layer skip alone
  assert.equal(mode({ moss_layer_skip: false }), 0); // the stream alone
  assert.equal(mode({ moss_stream: false, moss_layer_skip: false }), 4);
  for (const unet of ["anima.safetensors", "krea2.safetensors"]) assert.equal(stageModes(state({ unet })).moss_stream, 4);
  const node = (overrides) => applyStateToPrompt(familyPrompt(), FAMILY_ROLES, ready({ ...moss, ...overrides }), { rng: fixedRng })[3].inputs;
  const official = { skip_layers: "22", slg_mode: "uncond", slg_scale: 3, slg_start: 0.01, slg_end: 1, spectrum: false, spectrum_flex: 0.25 };
  assert.deepEqual(node({}), { stream: true, layer_skip: true, ...official });
  assert.deepEqual(node({ moss_stream: false }), { stream: false, layer_skip: true, ...official });
  assert.deepEqual(node({ moss_layer_skip: false }), { stream: true, layer_skip: false, ...official });
  // 1.31.0: which layers, and standard SLG with its own numbers
  assert.deepEqual(node({ moss_slg: { mode: "standard", layers: [26, 22], scale: 2.5, start: 0.05, end: 0.9 } }),
    { stream: true, layer_skip: true, skip_layers: "22, 26", slg_mode: "standard", slg_scale: 2.5, slg_start: 0.05, slg_end: 0.9, spectrum: false, spectrum_flex: 0.25 });
});

test("MOSS's skip-layer settings are cleaned as Python cleans them (golden, pack 1.31.0)", () => {
  assert.ok(golden.moss_slg_normalize.length > 20);
  for (const { moss_slg, expected } of golden.moss_slg_normalize) {
    assert.deepEqual(normalizeMossSlg(moss_slg), expected, JSON.stringify(moss_slg));
    assert.deepEqual(withDefaults({ moss_slg }).moss_slg, expected, JSON.stringify(moss_slg));
  }
  assert.equal(Object.isFrozen(withDefaults({}).moss_slg.layers), false); // the panel writes into its own copy
});

test("a layer button shows what is skipped: it adds, takes away, and with the last one switches the skip off", () => {
  assert.deepEqual(toggleSkipLayer(true, [22], 26), { on: true, layers: [22, 26] });
  assert.deepEqual(toggleSkipLayer(true, [22, 26], 24), { on: true, layers: [22, 24, 26] });
  assert.deepEqual(toggleSkipLayer(true, [22, 26], 22), { on: true, layers: [26] });
  assert.deepEqual(toggleSkipLayer(true, [26], 26), { on: false, layers: [26] }); // remembered for the switch
  assert.deepEqual(toggleSkipLayer(false, [22, 24], 26), { on: true, layers: [26] }); // none was lit: this one alone
});

test("the layer skip is MOSS's alone", () => {
  assert.equal(layerSkipOn(state({ unet: "moss_sft.safetensors" })), true);
  assert.equal(layerSkipOn(state({ unet: "moss_sft.safetensors", moss_layer_skip: false })), false);
  assert.equal(layerSkipOn(state({ unet: "anima.safetensors" })), false);
  assert.equal(layerSkipOn(state({ unet: "krea2.safetensors" })), false);
});

test("an XYZ cell runs with the plot's switches", () => {
  const { prompt, roleIds } = studioPrompt();
  const cell = { ...structuredClone(DEFAULT_STATE), unet: "moss_sft.safetensors", te: "te", vae: "vae", seed: 1, prompt: "1boy", prompt_prefix: "best", prompt_prefix_on: false, moss_layer_skip: false };
  const [{ prompt: out }] = xyzCellPrompts(prompt, roleIds, { cells: [{ state: cell }], order: [0] });
  assert.equal(inputs(out, roleIds, "lora_stack").positive, "1boy");
  assert.equal(inputs(out, roleIds, "moss_stream").layer_skip, false);
});

test("a gallery run keeps the record's boxes in, whatever the panel's switches say", () => {
  const panel = { prompt: "now", prompt_prefix_on: false, prompt_suffix_on: false };
  const old = postRunState({ prompt: "1boy", prompt_prefix: "best", prompt_suffix: "highres" }, panel, "upscale"); // a record from before 1.20.0
  assert.equal(effectivePrompt(old), "best, 1boy, highres");
  const record = { prompt: "1boy", prompt_prefix: "best", prompt_suffix: "highres", prompt_prefix_on: false };
  assert.equal(effectivePrompt(postRunState(record, { prompt: "now" }, "upscale")), "1boy, highres"); // and its own switches
});

test("camera card tags and normalizer match Python (golden, pack 1.27.0)", async () => {
  const { cameraTags, normalizeCamera } = await import("../web/ai_studio/camera_plan.js");
  for (const { camera, expected } of golden.camera_tags) {
    assert.equal(cameraTags(normalizeCamera(camera)), expected, JSON.stringify(camera));
  }
  for (const { camera, expected } of golden.camera_normalize) {
    assert.deepEqual(normalizeCamera(camera), expected, JSON.stringify(camera));
  }
});

test("Routed card plan, tags and normalizer match Python (golden, pack 1.28.0)", async () => {
  const { cardRunsFor, normalizeRouted, packedTriggers, routedLoraTag, routedPlan, routedSummary } = await import("../web/ai_studio/routed_plan.js");
  for (const { routed, expected } of golden.routed_normalize) {
    assert.deepEqual(normalizeRouted(routed), expected, JSON.stringify(routed));
  }
  assert.ok(golden.routed_plan.length > 20);
  for (const { name, routed, unet, plans: expected, tags, packed, runs, summary } of golden.routed_plan) {
    const plans = routedPlan(routed, unet);
    assert.deepEqual(plans, expected, name); // the floats exactly: the same operation order as studio_routed.py
    assert.deepEqual(plans.map(routedLoraTag), tags, name);
    assert.deepEqual(packedTriggers(plans), packed, name);
    assert.deepEqual([...cardRunsFor(routed, unet)].sort(), runs, name);
    assert.equal(routedSummary(plans), summary, name);
  }
});
