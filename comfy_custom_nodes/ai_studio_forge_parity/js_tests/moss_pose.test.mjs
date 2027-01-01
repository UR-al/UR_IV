// node:test for the studio's MOSS-Image control card (pack 1.35.0, depth and outlines 1.36.0): moss_pose_plan.js, the 구도 제어 card, the run.
// Run: cd frontend && npm run test:pack
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { installFakeDom, mount } from "./fake_dom.mjs";
import { extMemory } from "../web/ai_studio/ext_view.js";
import { linkPose, normalizeMossPose, poseLora, readMossPose, sameSkeleton } from "../web/ai_studio/moss_pose_plan.js";
import { renderMossPose } from "../web/ai_studio/moss_pose_view.js";
import { NOTICES, RunController } from "../web/ai_studio/run_controller.js";
import { PICK_NOTICES, applyStateToPrompt, missingPicks, mossPose, postPrompt, postRunState, recordFromParameters, stageModes, withDefaults } from "../web/ai_studio/studio_logic.js";
import { ROLES } from "../web/ai_studio/studio_roles.js";

installFakeDom();
const golden = JSON.parse(readFileSync(new URL("./fixtures/studio_logic_golden.json", import.meta.url), "utf-8"));
const MOSS = "moss_image_sft_bf16.safetensors";
const LORA = "MOSS\\Control\\moss_image_sft_pose_control_lora.safetensors";
const DEPTH = "MOSS\\Control\\moss_image_sft_depth_control_lora.safetensors";
const CANNY = "MOSS\\Control\\moss_image_sft_canny_control_lora.safetensors";
const LORAS = ["a.safetensors", "MOSS\\moss_pose_man.safetensors", CANNY, DEPTH, LORA];
const PICKS = { unet: MOSS, te: "te", vae: "vae" };
const pose = (over = {}) => normalizeMossPose({ on: true, image: "p.png", ...over });
const state = (over = {}, more = {}) => withDefaults({ ...PICKS, seed: 5, moss_pose: pose(over), ...more });
const IDS = Object.fromEntries(ROLES.map((role, index) => [role, String(index + 1)]));

/** The API prompt of a graph with every role; what a stage's mode bypasses is left out, as ComfyUI does. */
function graph(s, action = null) {
  const modes = stageModes(s, action);
  const out = Object.fromEntries(ROLES.filter((role) => modes[role] !== 4).map((role) => [IDS[role], { class_type: `Fake_${role}`, inputs: {} }]));
  const link = (role, inputs) => { if (out[IDS[role]]) Object.assign(out[IDS[role]].inputs, inputs); };
  const model = [IDS.ext_emphasis, 0];
  for (const role of ["sampler", "hires", "sam3_detailer", "inpaint_detailer"]) link(role, { model, positive: [IDS.family_switch_pos, 0], negative: [IDS.family_switch_neg, 0] });
  link("pos_encode", { clip: [IDS.negpip, 1], text: [IDS.lora_stack, 2] });
  link("neg_encode", { clip: [IDS.negpip, 1], text: [IDS.lora_stack, 3] });
  return out;
}

test("the settings, when a run has a pose, and the image's text are the planner's (golden)", () => {
  for (const { moss_pose, expected } of golden.moss_pose_normalize) {
    assert.deepEqual(normalizeMossPose(moss_pose), expected, JSON.stringify(moss_pose));
    assert.deepEqual(withDefaults({ moss_pose }).moss_pose, expected, JSON.stringify(moss_pose));
  }
  for (const { state: given, pose: used, infotext } of golden.moss_pose_runs) {
    assert.deepEqual(mossPose(withDefaults(given)), used, JSON.stringify(given));
    assert.deepEqual(readMossPose(infotext), used ?? { ...normalizeMossPose({}), on: false }, JSON.stringify(given));
  }
});

test("a run draws the skeleton, loads the LoRA and gives both to the main sampler alone", () => {
  const s = state({ strength: 0.8, face: false }, { width: 832, height: 1210, hires: { on: true }, sam3: { on: true }, steps: 24 });
  const before = graph(s);
  const out = applyStateToPrompt(before, IDS, s, { loras: LORAS });
  const added = Object.entries(out).filter(([id]) => !before[id]);
  const of = (type) => added.find(([, node]) => node.class_type === type);
  assert.equal(added.length, 3);
  const [skeletonId, skeleton] = of("AIStudioPoseSkeleton");
  const [loraId, lora] = of("LoraLoaderModelOnly");
  const [promptsId, prompts] = of("AIStudioMossPose");
  assert.deepEqual(skeleton.inputs, { image: "p.png", kind: "pose", source: "photo", hands: true, face: false, low: 100, high: 200, fit: "contain", width: 832, height: 1216 }); // the latent's own 16 grid
  assert.deepEqual(lora.inputs, { model: [IDS.ext_emphasis, 0], lora_name: LORA, strength_model: 0.8 });
  assert.deepEqual(prompts.inputs, { clip: [IDS.negpip, 1], vae: [IDS.vae, 0], skeleton: [skeletonId, 0], text: [IDS.lora_stack, 2], negative_text: [IDS.lora_stack, 3], steps: 24, forge_syntax: false, layout: "" });
  const { model, positive, negative } = out[IDS.sampler].inputs;
  assert.deepEqual([model, positive, negative], [[loraId, 0], [promptsId, 0], [promptsId, 1]]);
  for (const role of ["hires", "sam3_detailer"]) assert.deepEqual(out[IDS[role]].inputs.model, [IDS.ext_emphasis, 0], role); // no pose there
  assert.ok(added.every(([id]) => Object.values(IDS).includes(id))); // nodes the graph has and this run does not use: ComfyUI marks them as it works
});

test("a control for the first steps goes over to the model and the prompts without it", () => {
  const s = state({ kind: "depth", end: 40 }, { width: 832, height: 1216 });
  const before = graph(s);
  const out = applyStateToPrompt(before, IDS, s, { loras: LORAS });
  const find = (type) => Object.entries(out).find(([id, node]) => !before[id] && node.class_type === type);
  const [loraId, lora] = find("LoraLoaderModelOnly");
  const [stepsId, steps] = find("AIStudioControlSteps");
  const [promptsId] = find("AIStudioMossPose");
  assert.equal(lora.inputs.lora_name, DEPTH);
  assert.equal(find("AIStudioPoseSkeleton")[1].inputs.kind, "depth");
  assert.deepEqual(steps.inputs, { model: [loraId, 0], after_model: [IDS.ext_emphasis, 0], after_positive: [IDS.family_switch_pos, 0], after_negative: [IDS.family_switch_neg, 0], end_percent: 40 });
  const { model, positive, negative } = out[IDS.sampler].inputs;
  assert.deepEqual([model, positive, negative], [[stepsId, 0], [promptsId, 0], [promptsId, 1]]);
  assert.equal(new Set(Object.keys(out)).size, Object.keys(before).length + 4);
});

test("layout boxes go with the pose", () => {
  const box = { kind: "character", x0: 0, y0: 0, x1: 500, y1: 1000, desc: "a man", text: "", colors: [] };
  const s = state({}, { width: 1024, height: 1024, moss_layout: { on: true, boxes: [box] } });
  const node = Object.values(applyStateToPrompt(graph(s), IDS, s, { loras: LORAS })).find((item) => item.class_type === "AIStudioMossPose");
  assert.deepEqual(JSON.parse(node.inputs.layout).boxes, [box]);
});

test("nothing is added without a pose, on an inpaint run or for a gallery button", () => {
  for (const s of [state({ on: false }), state({}, { unet: "anima.safetensors" }), state({}, { reference: { on: true, image: "r.png" } }), state({}, { tab: "i2i", i2i_mode: "inpaint" })]) {
    const before = graph(s);
    assert.deepEqual(Object.keys(applyStateToPrompt(before, IDS, s, { loras: LORAS })), Object.keys(before));
  }
  const s = state();
  const base = graph(postRunState({ ...s, image: { filename: "x.png" } }, s, "hires"), "hires");
  assert.deepEqual(Object.keys(postPrompt(base, IDS, { ...s, image: { filename: "x.png" } }, "hires", s, { loras: LORAS }).prompt), Object.keys(base));
});

test("a graph without the places says so instead of dropping the pose", () => {
  assert.throws(() => linkPose({ 1: { inputs: {} } }, { sampler: "1" }, { pose: pose(), lora: LORA, size: { width: 64, height: 64 } }), /포즈/);
  const s = state(); // free ids are taken past the graph's own when an older one lacks the unused nodes
  const { krea2_ref, unet38, qwen35, pos_encode38, neg_encode38, ...ids } = IDS;
  const out = applyStateToPrompt(graph(s), ids, s, { loras: LORAS });
  assert.equal(Object.values(out).filter((node) => ["AIStudioPoseSkeleton", "LoraLoaderModelOnly", "AIStudioMossPose"].includes(node.class_type)).length, 3);
});

test("the pose LoRA is found by its name, and a picked one wins", () => {
  assert.equal(poseLora(pose(), LORAS), LORA);
  assert.equal(poseLora(pose({ file: "a.safetensors" }), LORAS), "a.safetensors");
  assert.equal(poseLora(pose({ file: "old\\moss_image_sft_pose_control_lora.safetensors" }), LORAS), LORA); // moved to another folder
  assert.deepEqual([poseLora(pose({ kind: "depth" }), LORAS), poseLora(pose({ kind: "canny" }), LORAS), poseLora(pose({ kind: "canny" }), [LORA])], [DEPTH, CANNY, ""]);
  assert.deepEqual([poseLora(pose({ file: "gone.safetensors" }), LORAS), poseLora(pose(), ["a.safetensors"]), poseLora(pose(), undefined)], ["", "", ""]);
});

test("a run that lacks something does not start, and says what", () => {
  const why = (s, loras = LORAS) => missingPicks(s, null, { loras });
  assert.equal(why(state()), "");
  assert.equal(why(state({ image: "" })), PICK_NOTICES.poseImage);
  assert.match(why(state(), ["a.safetensors"]), /moss_image_sft_pose_control_lora/);
  assert.match(why(state({ kind: "canny" }), [LORA]), /moss_image_sft_canny_control_lora/);
  assert.equal(why(state({}, { reference: { on: true, image: "r.png" } })), PICK_NOTICES.poseReference);
  assert.equal(why(state({ image: "" }, { tab: "i2i", i2i_mode: "inpaint" })), ""); // the pose is not used there
  assert.equal(why(state({ image: "", on: false })), "");
  assert.equal(missingPicks(state({ image: "" }), "hires", { loras: LORAS }), "");
  const warnings = (s) => new RunController({ api: { addEventListener() {} } }).stateWarnings(s);
  assert.deepEqual(warnings(state()), []);
  assert.deepEqual(warnings(state({}, { tab: "i2i", i2i_mode: "inpaint" })), [NOTICES.poseInpaint]);
});

test("an image's text brings its pose back for the same seed; an image without one is run without", () => {
  const text = `two men\nSteps: 30, Seed: 5, Size: 832x1216, MOSS pose: ${JSON.stringify('{"image":"a, \\"b\\".png","strength":0.7}')}, Version: x`;
  const panel = { unet: MOSS, moss_pose: pose({ image: "other.png" }) };
  assert.deepEqual(postRunState(recordFromParameters(text), panel, null).moss_pose, { ...normalizeMossPose({}), on: true, image: 'a, "b".png', strength: 0.7 });
  assert.equal(postRunState(recordFromParameters("two men\nSteps: 30, Seed: 5"), panel, null).moss_pose.on, false);
  assert.equal(readMossPose({ "MOSS pose": "[broken" }).on, false);
});

// ---------------------------------------------------------------------------------------------------- 뼈대 보기

function controller(s, more = {}) {
  const listeners = {};
  const queued = [];
  const events = [];
  const api = { addEventListener: (name, fn) => { listeners[name] = fn; }, queuePrompt: async (number, data) => { queued.push(data); return { prompt_id: "p1" }; } };
  const run = new RunController({ api, roleIds: () => IDS, getState: () => s, loras: () => [], emit: (type, payload) => events.push([type, payload]), ...more });
  return { run, queued, events, fire: (name, detail) => listeners[name]({ detail }) };
}

test("뼈대 보기 draws the skeleton alone, without a model or the LoRA, and the card hears of it", async () => {
  const { run, queued, events, fire } = controller(state({}, { unet: MOSS, te: "", vae: "" }));
  await run.previewPose();
  const [[id, node], ...others] = Object.entries(queued[0].output);
  assert.deepEqual([node.class_type, node.inputs.image, others.length], ["AIStudioPoseSkeleton", "p.png", 0]);
  assert.equal(typeof queued[0].workflow, "object"); // the frontend reads its id
  const shown = { filename: "s.png", subfolder: "", type: "temp", ...node.inputs };
  fire("execution_start", { prompt_id: "p1" });
  fire("executed", { prompt_id: "p1", node: id, output: { aistudio_pose: [shown] } });
  fire("execution_success", { prompt_id: "p1" });
  await run.whenIdle();
  assert.deepEqual(events.filter(([type]) => type === "pose"), [["pose", shown]]);
  assert.deepEqual([events.some(([type]) => type === "images"), run.running], [false, false]);
});

test("뼈대 보기 without a picture says so, and a failed one gives its reason", async () => {
  const empty = controller(state({ image: "" }));
  assert.deepEqual([await empty.run.previewPose(), empty.queued.length], [{ notice: PICK_NOTICES.poseImage }, 0]);
  const failing = controller(state());
  await failing.run.previewPose();
  failing.fire("execution_error", { prompt_id: "p1", exception_message: "포즈: 그림에서 사람을 찾지 못함" });
  await failing.run.whenIdle();
  assert.ok(failing.events.some(([type, payload]) => type === "notice" && payload.text.includes("찾지 못함")));
});

// ---------------------------------------------------------------------------------------------------- the card

function card(over = {}, more = {}, options = {}) {
  const s = state(over, more);
  const memory = extMemory();
  memory.open.add("moss_pose");
  const calls = [];
  const view = {
    family: "moss", memory, loras: LORAS, picture: { url: (value) => `/view/${value}`, upload: async () => ({ name: "up.png" }) },
    set: (write, rerender) => { write(s); if (rerender) draw(); }, rerender: () => draw(),
    preview: () => calls.push("preview"), galleryPicture: async () => "from_gallery.png", imageUrl: (ref) => `/temp/${ref.filename}`, ...options,
  };
  const root = mount(document.createElement("div"));
  const draw = () => root.replaceChildren(renderMossPose(s, view));
  draw();
  const button = (text) => root.byTag("button").find((item) => item.text === text);
  return { s, root, memory, calls, button, draw, text: () => root.text };
}

test("the card sets the kind of picture, the parts and the fit", () => {
  const ui = card();
  ui.button("뼈대 그림").fire("click");
  assert.equal(ui.s.moss_pose.source, "skeleton");
  assert.equal(ui.button("손").getAttribute("aria-disabled"), "true"); // the picture is used as it is
  ui.button("사진·그림").fire("click");
  ui.button("손").fire("click");
  ui.button("꽉 채우기").fire("click");
  assert.deepEqual([ui.s.moss_pose.source, ui.s.moss_pose.hands, ui.s.moss_pose.fit], ["photo", false, "cover"]);
});

test("the card takes the gallery's picture and asks for the skeleton", async () => {
  const ui = card({ image: "" });
  assert.equal(ui.button("뼈대 보기").disabled, true);
  await ui.button("갤러리 그림 쓰기").fire("click");
  await Promise.resolve();
  assert.equal(ui.s.moss_pose.image, "from_gallery.png");
  ui.draw();
  ui.button("뼈대 보기").fire("click");
  assert.deepEqual(ui.calls, ["preview"]);
});

test("the card shows the skeleton while it is the one a run would use", () => {
  const ui = card();
  const drawn = { filename: "s.png", type: "temp", subfolder: "", image: "p.png", kind: "pose", low: 100, high: 200, source: "photo", fit: "contain", hands: true, face: true, width: 832, height: 1216 };
  ui.s.width = 832;
  ui.s.height = 1216;
  ui.memory.mossPoseSkeleton = drawn;
  ui.draw();
  const sources = () => ui.root.byTag("img").map((img) => img.getAttribute("src"));
  assert.deepEqual(sources(), ["/view/p.png", "/temp/s.png"]);
  assert.ok(sameSkeleton(drawn, ui.s.moss_pose, { width: 832, height: 1216 }));
  ui.s.moss_pose.low = 50; // canny's: the skeleton is the same
  assert.ok(sameSkeleton(drawn, ui.s.moss_pose, { width: 832, height: 1216 }));
  ui.s.moss_pose.face = false;
  ui.draw();
  assert.deepEqual(sources(), ["/view/p.png"]);
  ui.s.moss_pose.kind = "canny";
  const size = { width: 832, height: 1216 };
  assert.deepEqual([sameSkeleton({ ...drawn, kind: "canny" }, ui.s.moss_pose, size), sameSkeleton({ ...drawn, kind: "canny", low: 50 }, ui.s.moss_pose, size)], [false, true]);
});

test("the card's kinds: each has its own settings, picture and LoRA", () => {
  const ui = card({ file: "a.safetensors" });
  ui.button("깊이").fire("click");
  assert.deepEqual([ui.s.moss_pose.kind, ui.s.moss_pose.file, ui.s.moss_pose.image], ["depth", "", "p.png"]); // the photo stays, the LoRA was the pose's
  ui.draw();
  assert.ok(ui.button("깊이 보기") && ui.button("깊이 그림") && !ui.button("손"));
  ui.button("윤곽선").fire("click");
  ui.draw();
  const low = ui.root.byTag("input").find((input) => input.getAttribute("aria-label") === "윤곽선 낮은 문턱");
  low.value = "60";
  low.fire("change");
  assert.equal(ui.s.moss_pose.low, 60);
  ui.button("윤곽선 그림").fire("click");
  ui.draw();
  assert.ok(!ui.root.byTag("input").some((input) => input.getAttribute("aria-label") === "윤곽선 낮은 문턱")); // a ready picture is used as it is
  ui.button("포즈").fire("click");
  assert.deepEqual([ui.s.moss_pose.kind, ui.s.moss_pose.image], ["pose", ""]); // an outline picture is no skeleton
});

test("the card sets for how many of the steps the control is on", () => {
  const ui = card();
  const end = ui.root.byTag("input").find((input) => input.getAttribute("aria-label") === "거는 구간 %");
  end.value = "3";
  end.fire("change");
  assert.equal(ui.s.moss_pose.end, 5);
  assert.match(card({ kind: "depth", end: 40 }).text(), /구도 · 깊이 · 세기 1 · 앞 40%/);
});

test("the card says what stands in the way", () => {
  assert.match(card({}, {}, { loras: ["a.safetensors"] }).text(), /LoRA 가 목록에 없음: moss_image_sft_pose_control_lora/);
  assert.match(card({}, { reference: { on: true } }).text(), /레퍼런스/);
  assert.match(card({}, { unet: "moss_image_base_bf16.safetensors" }).text(), /SFT/);
  assert.doesNotMatch(card().text(), /SFT 가 아님/);
  assert.match(card({}, { tab: "i2i", i2i_mode: "inpaint" }).text(), /인페인트/);
  const anima = renderMossPose(state({}, { unet: "anima.safetensors" }), { family: "anima", memory: extMemory(), set() {}, loras: [] });
  assert.equal(anima.byTag("button")[0].getAttribute("aria-disabled"), "true");
});
