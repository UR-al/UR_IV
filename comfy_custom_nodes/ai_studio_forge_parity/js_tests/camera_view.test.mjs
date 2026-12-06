// node:test for the 카메라 card (web/ai_studio/camera_view.js, pack 1.27.0) and its place in the panel, with the shared
// fake document. Run: cd frontend && npm run test:pack
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

import { flush, installFakeDom } from "./fake_dom.mjs";
import { CAMERA_PRESETS, cameraBlock, renderCamera } from "../web/ai_studio/camera_view.js";
import { extMemory } from "../web/ai_studio/ext_view.js";
import { PanelView } from "../web/ai_studio/panel_view.js";
import { CROSS_ATTN_MODES, withDefaults } from "../web/ai_studio/studio_logic.js";

beforeEach(() => installFakeDom());

const BSK = "ANIMA/camera/anima_npu_lora_bsk_co-00001160.safetensors";
const STEM = "anima_npu_lora_bsk_co-00001160";

/** The card alone: `set` mutates one state; `sets` records each call's rerender flag; `draw()` draws it anew. */
function cardView({ state = {}, loras = ["style_a.safetensors", BSK], family = "anima", ...extra } = {}) {
  const s = withDefaults({ prompt: "1girl", unet: "anima-2.9b.safetensors", ...state });
  const sets = [];
  const memory = extMemory();
  const view = {
    set: (mutate, rerender) => { mutate(s); sets.push(Boolean(rerender)); },
    family, memory, rerender: () => {}, loras, refreshLoras: () => {}, loraBase: 0, loraCrossAttn: CROSS_ATTN_MODES[0], ...extra,
  };
  return { s, sets, view, memory, draw: () => renderCamera(s, view) };
}

const openCard = (state = {}, extra = {}) => {
  const made = cardView({ state: { ...state, camera: { on: true, ...state.camera } }, ...extra });
  made.memory.open.add("camera");
  return { ...made, card: made.draw() };
};
const byText = (root, tag, text) => root.byTag(tag).find((element) => element.textContent === text);
const axisInput = (card, key, type) => card.querySelector(`[data-axis=${key}]`).byTag("input").find((input) => input.getAttribute("type") === type);

test("the switch turns the card on and opens it; the first time it picks the bsk camera LoRA from the list", () => {
  const { s, memory, draw } = cardView();
  const card = draw();
  assert.ok(card.querySelector("[data-ext=camera]"));
  assert.equal(card.querySelector(".ais-cam-stage"), null); // closed: no widget drawn
  card.byClass("ais-pill")[0].fire("click");
  assert.equal(s.camera.on, true);
  assert.ok(memory.open.has("camera"));
  assert.equal(s.camera.lora.name, STEM);
  s.camera.lora.name = "mine";
  draw().byClass("ais-pill")[0].fire("click"); // off
  draw().byClass("ais-pill")[0].fire("click"); // on again: the user's pick stays
  assert.equal(s.camera.lora.name, "mine");
});

test("the open card holds the widget, the presets, the axes, the weights, the LoRA line and the tag preview", () => {
  const { card } = openCard();
  assert.ok(card.querySelector(".ais-cam-stage").querySelector("svg"));
  assert.deepEqual(card.byClass("ais-cam-preset").map((button) => button.textContent), CAMERA_PRESETS.map((preset) => preset.label));
  assert.deepEqual(card.querySelectorAll("[data-axis]").map((row) => row.getAttribute("data-axis")), ["azimuth", "elevation", "distance", "roll"]);
  assert.equal(card.querySelector(".ais-cam-tags").textContent, "(from front:5.00), (medium shot:3.00),");
});

test("a preset sets the three axes and levels the camera", () => {
  const { s, card, sets } = openCard({ camera: { roll: 0.5, distance: 0.3 } });
  byText(card, "button", "왼쪽").fire("click");
  assert.deepEqual([s.camera.azimuth, s.camera.elevation, s.camera.distance, s.camera.roll], [0.5, 0, 0, 0]);
  assert.equal(sets.at(-1), true);
  assert.deepEqual(CAMERA_PRESETS.find((preset) => preset.label === "전신"), { label: "전신", azimuth: 0, elevation: 0, distance: -0.45 });
});

test("an axis' number box clips to -1..1; its slider writes without a redraw and the preview follows in place", () => {
  const { s, card, sets } = openCard();
  const box = axisInput(card, "azimuth", "number");
  box.value = "3";
  box.fire("change", { target: box });
  assert.equal(s.camera.azimuth, 1);
  assert.equal(sets.at(-1), false);
  assert.equal(card.querySelector(".ais-cam-tags").textContent, "(from behind:5.00), (medium shot:3.00),");
  const slider = axisInput(card, "elevation", "range");
  slider.value = "0.3";
  slider.fire("input", { target: slider });
  assert.equal(s.camera.elevation, 0.3);
  assert.equal(sets.at(-1), false);
  assert.ok(card.querySelector(".ais-cam-tags").textContent.includes("(high angle:1.50)"));
  assert.equal(axisInput(card, "elevation", "number").value, "0.3"); // the twin box follows
  assert.match(card.querySelector("[data-axis=elevation]").querySelector(".ais-cam-note").textContent, /^위에서 27°$/);
});

test("the weights section folds; 가중치 없이 drops the weights", () => {
  const { s, memory, draw } = openCard();
  let card = draw();
  assert.equal(card.querySelector("[data-cam-weights]"), null);
  card.querySelector(".ais-cam-weights-head").fire("click");
  assert.ok(memory.open.has("camera/weights"));
  card = draw();
  assert.ok(card.querySelector("[data-cam-weights]"));
  card.querySelector("[data-cam-weights]").querySelector("[data-cam-plain]").fire("click");
  assert.equal(s.camera.weights, false);
  assert.equal(draw().querySelector(".ais-cam-tags").textContent, "from front,");
});

test("the LoRA switch off keeps the tags and leaves the LoRA tag out of the prompt line", () => {
  const { s, draw } = openCard({ camera: { lora: { on: true, name: STEM, strength: 0.8 } } });
  let card = draw();
  assert.ok(card.querySelector(".ais-cam-final").textContent.includes(`<lora:${STEM}:0.8>`));
  card.querySelector("[data-cam-lora]").byClass("ais-pill")[0].fire("click");
  assert.equal(s.camera.lora.on, false);
  card = draw();
  assert.ok(!card.querySelector(".ais-cam-final").textContent.includes("<lora:"));
  assert.ok(card.querySelector(".ais-cam-final").textContent.includes("(from front:5.00)"));
});

test("a LoRA name the loaded list lacks is marked 없음 and the prompt line runs without it", () => {
  const { card } = openCard({ camera: { lora: { on: true, name: "gone", strength: 0.8 } } });
  assert.equal(card.querySelector(".ais-cam-found").textContent, "없음");
  assert.ok(!card.querySelector(".ais-cam-final").textContent.includes("<lora:"));
  const found = openCard({ camera: { lora: { on: true, name: STEM, strength: 0.8 } } }).card;
  assert.equal(found.querySelector(".ais-cam-found").textContent, "찾음");
});

test("Base 먼저 or 교차 어텐션 제외 on: the card says the camera LoRA is held back too", () => {
  const camera = { lora: { on: true, name: STEM, strength: 0.8 } };
  const note = (state, extra) => openCard({ camera, ...state }, extra).card.querySelector(".ais-cam-ctl-note");
  assert.equal(note({}).hidden, true);
  for (const state of [{ lora_base: 30 }, { lora_cross_attn: CROSS_ATTN_MODES[1] }]) {
    assert.equal(note(state).hidden, false, JSON.stringify(state));
    assert.ok(note(state).textContent.includes("카메라 LoRA 도 늦게/약하게 걸려요"));
    assert.equal(note(state, { loraCtlBlocked: true }).hidden, true); // an old graph: nothing holds it back
  }
  assert.equal(note({ lora_base: 30, tab: "i2i", i2i_mode: "inpaint" }).hidden, true); // an inpaint runs no Base 먼저
});

test("MOSS and Krea2 cannot run the card: the switch is greyed with the reason", () => {
  assert.equal(cameraBlock("anima"), "");
  for (const family of ["moss", "krea2"]) {
    const { draw, s } = cardView({ family });
    const card = draw();
    const button = card.byClass("ais-pill")[0];
    assert.equal(button.getAttribute("aria-disabled"), "true");
    assert.equal(button.getAttribute("title"), cameraBlock(family));
    assert.ok(cameraBlock(family).startsWith("불가"));
    button.fire("click");
    assert.equal(s.camera.on, false);
  }
});

// -------------------------------------------------------------------------------------------- 패널에서

function panelView(state = {}, loras = [], hasRole = () => true) {
  const ctx = {
    choices: async (kind) => ({ items: kind === "loras" ? loras : [] }),
    engineRoom: { collapsed: () => true, toggle() {} },
    i2i: { get: () => "", set() {}, url: () => "", upload: async () => ({}), maskEditor() {} },
    hasRole,
    fetchChoices: async () => ({}),
  };
  return new PanelView({ value: JSON.stringify(state) }, ctx);
}

test("the panel shows the camera card right after the reference card, inside the 확장기능 group", () => {
  let made = 0;
  const createElementNS = document.createElementNS;
  document.createElementNS = (...args) => { made += 1; return createElementNS(...args); };
  const view = panelView({ unet: "anima-2.9b.safetensors" });
  const root = view.element.byClass("ais-ext-root")[0];
  const cards = root.byClass("ais-stack")[0].children.map((child) => child.querySelector?.("[data-ext]")?.getAttribute("data-ext"));
  assert.deepEqual(cards.slice(0, 2), ["reference", "camera"]);
  assert.equal(made, 0); // closed: the widget's SVG is not drawn
});

test("getState runs the card off on MOSS, and runs its LoRA off when the loaded list lacks the file", async () => {
  const camera = { on: true, lora: { on: true, name: STEM, strength: 0.8 } };
  assert.equal(panelView({ unet: "moss_image.safetensors", camera }).getState().camera.on, false);
  const missing = panelView({ unet: "anima-2.9b.safetensors", camera }, ["other.safetensors"]);
  missing.load();
  await flush();
  assert.deepEqual([missing.getState().camera.on, missing.getState().camera.lora.on], [true, false]);
  const found = panelView({ unet: "anima-2.9b.safetensors", camera }, [BSK]);
  found.load();
  await flush();
  assert.equal(found.getState().camera.lora.on, true);
  const unread = panelView({ unet: "anima-2.9b.safetensors", camera }); // the list not read yet: nothing is checked
  assert.equal(unread.getState().camera.lora.on, true);
});

// ------------------------------------------------------------------------------------ 최종 검토 뒤 (pack 1.27.0)

const loraBox = (card) => card.querySelector("[data-cam-lora]").byTag("input").find((input) => input.getAttribute("type") === "number");

test("a typed LoRA strength survives the LoRA switch and a file pick made on the same card", () => {
  const { s, card } = openCard({ camera: { lora: { on: true, name: STEM, strength: 0.8 } } });
  const box = loraBox(card);
  box.value = "30";
  box.fire("change", { target: box });
  assert.equal(s.camera.lora.strength, 10);
  assert.equal(box.value, "10"); // the box shows the clipped value
  box.value = "0.5";
  box.fire("change", { target: box });
  card.querySelector("[data-cam-lora]").byClass("ais-pill")[0].fire("click");
  assert.deepEqual(s.camera.lora, { on: false, name: STEM, strength: 0.5 });
  const pick = card.querySelector("[data-cam-lora]").byTag("select")[0];
  pick.value = "style_a";
  pick.fire("change", { target: pick });
  assert.deepEqual(s.camera.lora, { on: false, name: "style_a", strength: 0.5 });
});

test("the notes name the camera's place from the character: 앞·옆·뒤, and 뒤에서 once it is behind", () => {
  const note = (azimuth) => openCard({ camera: { azimuth } }).card.querySelector("[data-axis=azimuth]").querySelector(".ais-cam-note").textContent;
  assert.equal(note(0), "앞에서 0°");
  assert.equal(note(0.25), "왼쪽 앞에서 45°");
  assert.equal(note(-0.25), "오른쪽 앞에서 45°");
  assert.equal(note(0.5), "왼쪽에서 90°");
  assert.equal(note(0.6), "왼쪽 뒤에서 108°");
  assert.equal(note(-1), "뒤에서 180°");
});

test("a camera LoRA the loaded list lacks, or none found at all, gets the LoRA 폴더에 받기 hint", () => {
  const hint = (lora, loras) => openCard({ camera: { lora } }, { loras }).card.querySelector(".ais-cam-get")?.textContent ?? "";
  assert.ok(hint({ on: true, name: "gone", strength: 0.8 }).includes("LoRA 폴더에 받기"));
  assert.ok(hint({ on: true, name: "", strength: 0.8 }, ["style_a.safetensors"]).includes("LoRA 폴더에 받기"));
  assert.equal(hint({ on: true, name: STEM, strength: 0.8 }), "");
  assert.equal(hint({ on: true, name: "gone", strength: 0.8 }, []), ""); // the list is not read yet
});

test("the card's prompt line and its held-back note follow edits made elsewhere in the panel without a redraw", async () => {
  const camera = { on: true, lora: { on: true, name: STEM, strength: 0.8 } };
  const view = panelView({ unet: "anima-2.9b.safetensors", prompt: "1girl", camera }, [BSK]);
  view.load();
  await flush();
  view.element.querySelector("[data-ext=camera]").querySelector(".ais-caret").fire("click");
  await flush();
  const card = () => view.element.querySelector("[data-ext=camera]");
  assert.ok(card().querySelector(".ais-cam-final").textContent.includes(" 1girl "));
  const note = () => card().querySelector(".ais-cam-ctl-note");
  assert.equal(note().hidden, true);
  const before = card();
  view.set((s) => { s.prompt = "2girls, beach"; s.lora_base = 30; }); // the prompt box and Base 먼저 %: no redraw
  assert.equal(card(), before);
  assert.ok(card().querySelector(".ais-cam-final").textContent.includes("2girls, beach"));
  assert.equal(note().hidden, false);
});

test("the card's prompt line is what a run sends: getState's adjustments included (a graph without the 2인 picture runs 1인)", async () => {
  const reference = { on: true, characters: "two", image: "left.png", image_right: "right.png", pair: { left_text: "a witch girl", right_text: "a magical girl" } };
  const camera = { on: true, lora: { on: true, name: "", strength: 0.8 } };
  const view = panelView({ unet: "anima-2.9b.safetensors", prompt: "smile", reference, camera }, [], (role) => role !== "reference_image_2");
  view.load();
  await flush();
  view.element.querySelector("[data-ext=camera]").querySelector(".ais-caret").fire("click");
  await flush();
  const line = view.element.querySelector("[data-ext=camera]").querySelector(".ais-cam-final").textContent;
  assert.equal(line, "실제 프롬프트: (from front:5.00), (medium shot:3.00), smile");
});
