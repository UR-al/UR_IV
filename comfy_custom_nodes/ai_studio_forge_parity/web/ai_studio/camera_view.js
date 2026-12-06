// Anima studio: the "카메라" card (pack 1.27.0), right after 레퍼런스 in the 확장기능 group, one extension-shaped row.
// The 3D widget, the presets, the four axes, the tag weights (folded), the camera LoRA line and the tag preview with the
// prompt the run gets. Anima only: MOSS and Krea2 were never trained on these tags.
// Pure ES module: nothing runs at import (ComfyUI also loads this file as an extension).
import { cameraBands, cameraTags } from "./camera_plan.js";
import { DISTANCE_KO, ELEVATION_KO, cameraPlace, cameraWidget } from "./camera_widget.js";
import { extLine, flip } from "./ext_view.js";
import { listedStem } from "./lora_rows.js";
import { middleEllipsis, shortLoraName } from "./lora_names.js";
import { h, numberBox, optionItems, pill, select } from "./studio_dom.js";
import { CROSS_ATTN_MODES, effectivePrompt, fileStem, inpaintByDetailer, unetFamily } from "./studio_logic.js";

const CARD_KEY = "camera";
const WEIGHTS_KEY = "camera/weights";
const BLOCKED = "불가: MOSS·Krea2 에서는 카메라 카드를 못 씀 (Anima 전용)";
const CTL_NOTE = "LoRA 카드의 Base 먼저·교차 어텐션 제외가 켜져 있어 카메라 LoRA 도 늦게/약하게 걸려요";
const NOTE_38 = "3.8B: 카메라 LoRA 는 2.9B 에서 학습돼 넣지 않고 태그만 넣어요";
const GET_HINT = "LoRA 폴더에 받기: bsk Anima 카메라 LoRA(anima_npu_lora_bsk_co-00001160.safetensors)를 ComfyUI 의 LoRA 폴더에 넣으면 목록에 나와요. 그 전엔 태그만 들어가요";
const LORA_FILE = /bsk|camera/i; // the bsk Anima camera LoRA, else a file that says camera
const NAME_MAX = 34;

/** The presets: [label, azimuth, elevation, distance]; picking one levels the camera (roll 0). */
export const CAMERA_PRESETS = Object.freeze([
  ["정면", 0, 0, 0], ["왼쪽", 0.5, 0, 0], ["오른쪽", -0.5, 0, 0], ["뒤", 1, 0, 0],
  ["위에서", 0, 0.5, 0], ["아래에서", 0, -0.5, 0], ["클로즈업", 0, 0, 0.5], ["전신", 0, 0, -0.45],
].map(([label, azimuth, elevation, distance]) => Object.freeze({ label, azimuth, elevation, distance })));

const AXES = Object.freeze([
  { key: "azimuth", label: "방위 X", note: (c) => `${cameraPlace(c.azimuth)} ${Math.round(Math.abs(c.azimuth) * 180)}°` },
  { key: "elevation", label: "높이 Y", note: (c, b) => `${ELEVATION_KO[b.elevation]} ${Math.round(Math.abs(c.elevation) * 90)}°` },
  { key: "distance", label: "거리 Z", note: (c, b) => DISTANCE_KO[b.distance] },
  { key: "roll", label: "롤", note: (c) => (Math.abs(c.roll) >= 0.15 ? "더치 앵글" : "기울기 없음") },
]);
const WEIGHTS = Object.freeze([["w_azimuth", "방위"], ["w_elevation", "높이"], ["w_distance", "거리"]]);

const clamp = (value, lo, hi) => Math.max(lo, Math.min(hi, value));
const round2 = (value) => Math.round(value * 100) / 100;

/** Why the card cannot run on `family` ("" = it can). */
export const cameraBlock = (family) => (family === "anima" ? "" : BLOCKED);

/** The camera LoRA's stem in `entries` to start with: a bsk file first, then one that says camera; "" for none. */
export function pickCameraLora(entries) {
  const files = (entries || []).map(String);
  const best = files.find((entry) => /bsk/i.test(fileStem(entry))) || files.find((entry) => LORA_FILE.test(fileStem(entry)));
  return best ? fileStem(best) : "";
}

/** Is the camera LoRA's file missing from a loaded list? (A list not read yet checks nothing.) */
export const cameraLoraMissing = (lora, entries) => Boolean(lora.name) && (entries || []).length > 0 && !listedStem(entries, lora.name);

/** The state a run gets from the card: its LoRA off while the loaded list lacks the file (PanelView.getState does the same). */
function runState(state, view) {
  if (!cameraLoraMissing(state.camera.lora, view.loras)) return state;
  return { ...state, camera: { ...state.camera, lora: { ...state.camera.lora, on: false } } };
}

/** The camera LoRA's notes as a run would see them: the 3.8B one, and the LoRA card holding it back (Base 먼저 %, 교차 어텐션 제외). */
function loraNotes(state, view) {
  const { lora } = state.camera;
  const listed = lora.on && Boolean(lora.name) && !cameraLoraMissing(lora, view.loras);
  const is38 = unetFamily(state.unet) === "3.8b";
  const base = state.lora_base > 0 && !inpaintByDetailer(state);
  const cross = Boolean(state.lora_cross_attn) && state.lora_cross_attn !== CROSS_ATTN_MODES[0];
  return { is38: listed && is38, heldBack: listed && !is38 && !view.loraCtlBlocked && (base || cross) };
}

function status(camera, view) {
  const { lora } = camera;
  if (!camera.on) return "카메라";
  if (lora.on && lora.name && cameraLoraMissing(lora, view.loras)) return "카메라 · LoRA 없음: 태그만";
  return lora.on && lora.name ? `카메라 · LoRA ${lora.strength}` : "카메라 · 태그만";
}

function loraItems(entries, name) {
  const files = (entries || []).map(String);
  const ranked = [...files.filter((entry) => LORA_FILE.test(fileStem(entry))), ...files.filter((entry) => !LORA_FILE.test(fileStem(entry)))];
  const items = ranked.map((entry) => ({ value: fileStem(entry), label: middleEllipsis(shortLoraName(entry), NAME_MAX) }));
  return optionItems(items, name, { empty: "(파일 고르기)" });
}

function slider(value, min, max, step, onInput, label) {
  return h("input", { type: "range", class: "ais-cam-range", min, max, step, value: String(value), "aria-label": label, onInput: (event) => onInput(Number(event.target.value)) });
}

function body(state, view, label) {
  let latest = state;
  let out = null;
  let writing = false;
  const refs = { sliders: {}, numbers: {}, notes: {}, widget: null, tags: null, final: null, presets: [], weights: {}, lora: {} };

  const refresh = (fromWidget = false) => {
    const camera = latest.camera;
    const bands = cameraBands(camera);
    for (const axis of AXES) {
      refs.sliders[axis.key].value = String(camera[axis.key]);
      refs.numbers[axis.key].value = String(camera[axis.key]);
      refs.notes[axis.key].textContent = axis.note(camera, bands);
    }
    for (const [key, [range, box]] of Object.entries(refs.weights)) {
      range.value = String(camera[key]);
      box.value = String(camera[key]);
    }
    const head = out?.querySelector(".ais-cam-weights-head");
    if (head) head.textContent = weightsHead(camera, view.memory.open.has(WEIGHTS_KEY));
    if (!fromWidget) refs.widget.update(camera);
    refs.tags.textContent = camera.on ? cameraTags(camera) || "(태그 없음)" : "(꺼짐: 프롬프트에 아무것도 넣지 않음)";
    refs.final.textContent = camera.on ? `실제 프롬프트: ${effectivePrompt(view.runState ? view.runState() : runState(latest, view))}` : "";
    refs.lora.strength.value = String(camera.lora.strength);
    const notes = loraNotes(latest, view);
    refs.lora.note38.hidden = !notes.is38;
    refs.lora.heldBack.hidden = !notes.heldBack;
    refs.presets.forEach(([button, preset]) => button.classList.toggle("on", matches(camera, preset)));
    if (label()) label().textContent = status(camera, view);
  };
  /** `patch` (or `patch(liveCamera)`) into the live state; its `lora` part merges into the live LoRA, never a stale copy. */
  const write = (patch, rerender = false, fromWidget = false) => {
    writing = true;
    try {
      view.set((s) => {
        const { lora, ...rest } = typeof patch === "function" ? patch(s.camera) : patch;
        Object.assign(s.camera, rest);
        if (lora) s.camera.lora = { ...s.camera.lora, ...lora };
        latest = s;
      }, rerender);
    } finally {
      writing = false;
    }
    if (!rerender) refresh(fromWidget);
  };
  // PanelView.set calls this after an edit elsewhere that does not redraw (the prompt, Base 먼저 %): the prompt line follows.
  view.memory.cameraRefresh = () => { if (!writing) refresh(); };

  const { camera } = state;
  refs.widget = cameraWidget({ camera, onChange: (patch) => write(patch, false, true), memory: (view.memory.camera ||= {}) });

  refs.presets = CAMERA_PRESETS.map((preset) => [h("button", {
    type: "button",
    class: `ais-cam-preset${matches(camera, preset) ? " on" : ""}`,
    onClick: () => write({ azimuth: preset.azimuth, elevation: preset.elevation, distance: preset.distance, roll: 0 }, true),
  }, preset.label), preset]);

  const bands = cameraBands(camera);
  const axisRows = AXES.map((axis) => {
    const set = (value) => write({ [axis.key]: round2(clamp(value, -1, 1)) });
    refs.sliders[axis.key] = slider(camera[axis.key], -1, 1, 0.01, set, axis.label);
    refs.numbers[axis.key] = numberBox(camera[axis.key], set, { min: -1, max: 1, step: 0.01, width: 58, title: axis.label });
    refs.notes[axis.key] = h("span", { class: "ais-cam-note" }, axis.note(camera, bands));
    return h("div", { class: "ais-cam-axis", "data-axis": axis.key },
      h("span", { class: "ais-cam-axis-name" }, h("b", {}, axis.label), refs.notes[axis.key]), refs.sliders[axis.key], refs.numbers[axis.key]);
  });

  refs.tags = h("div", { class: "ais-cam-tags" });
  refs.final = h("div", { class: "ais-cam-final" });
  const place = (position, text) => pill(camera.position === position, () => write({ position }, true), { on: text, off: text });
  out = h("div", { class: `ais-ext-body ais-cam-body${camera.on ? "" : " ais-cam-idle"}` },
    refs.widget.element,
    h("div", { class: "ais-cam-presets" }, refs.presets.map(([button]) => button)),
    h("div", { class: "ais-cam-axes" }, axisRows),
    weightsBlock(camera, view, write, refs.weights),
    loraLine(state, view, write, refs.lora),
    h("div", { class: "ais-cam-preview" },
      h("div", { class: "ais-cam-preview-head" }, h("b", {}, "프롬프트에 들어갈 태그"), h("span", { class: "ais-note" }, "넣는 곳"), place("front", "앞"), place("back", "뒤")),
      refs.tags, refs.final));
  refresh();
  return out;
}

const matches = (camera, preset) =>
  camera.azimuth === preset.azimuth && camera.elevation === preset.elevation && camera.distance === preset.distance && camera.roll === 0;

function weightsHead(camera, open) {
  const summary = camera.weights ? WEIGHTS.map(([key, text]) => `${text} ${camera[key]}`).join(" · ") : "가중치 없이";
  return `${open ? "▴" : "▾"} 가중치 · ${summary}`;
}

/** The folded 가중치 section; its sliders and boxes go into `controls` (key -> [range, box]) for the in-place refresh. */
function weightsBlock(camera, view, write, controls) {
  const open = view.memory.open.has(WEIGHTS_KEY);
  const head = h("button", { type: "button", class: "ais-ext-sec ais-cam-weights-head", "aria-expanded": open ? "true" : "false", onClick: () => flip(view, WEIGHTS_KEY) },
    weightsHead(camera, open));
  if (!open) return head;
  const rows = WEIGHTS.map(([key, text]) => {
    const set = (value) => write({ [key]: round2(clamp(value, 0.1, 10)) });
    controls[key] = [slider(camera[key], 0.1, 10, 0.1, set, `${text} 가중치`), numberBox(camera[key], set, { min: 0.1, max: 10, step: 0.1, width: 58, title: `${text} 가중치` })];
    return h("div", { class: "ais-cam-axis" }, h("span", { class: "ais-cam-axis-name" }, h("b", {}, text)), controls[key]);
  });
  const plain = pill(!camera.weights, () => write({ weights: !camera.weights }, true), { on: "가중치 없이", off: "가중치 없이", title: "괄호 가중치 없이 태그만 (LoRA 없이 쓸 때)" });
  plain.setAttribute("data-cam-plain", "");
  return [head, h("div", { class: "ais-cam-weights", "data-cam-weights": "" }, rows,
    h("div", { class: "ais-row" }, h("span", { class: "ais-label" }, "태그만 (LoRA 없이 쓸 때)"), h("span", { class: "ais-ctl" }, plain)))];
}

/** The LoRA line; the strength box and the two notes go into `refs` (`strength`, `note38`, `heldBack`) for the in-place refresh. */
function loraLine(state, view, write, refs) {
  const { lora } = state.camera;
  const entries = view.loras || [];
  const known = lora.name && entries.length > 0;
  const missing = cameraLoraMissing(lora, entries);
  const none = lora.on && entries.length > 0 && (missing || (!lora.name && !pickCameraLora(entries)));
  refs.strength = numberBox(lora.strength, (value) => write({ lora: { strength: clamp(value, -10, 10) } }), { min: -10, max: 10, step: 0.05, width: 62, title: "카메라 LoRA 강도" });
  refs.note38 = h("div", { class: "ais-note" }, NOTE_38);
  refs.heldBack = h("div", { class: "ais-note ais-cam-ctl-note" }, CTL_NOTE);
  return h("div", { class: "ais-cam-lora", "data-cam-lora": "" },
    h("div", { class: "ais-cam-lora-line" },
      pill(lora.on, () => write((camera) => ({ lora: { on: !camera.lora.on } }), true), { title: "끄면 태그만 넣음" }),
      h("b", {}, "카메라 LoRA"),
      select(loraItems(entries, lora.name), lora.name, (value) => write({ lora: { name: value } }, true), { "aria-label": "카메라 LoRA 파일" }),
      refs.strength,
      known ? h("span", { class: `ais-cam-found${missing ? " missing" : ""}` }, missing ? "없음" : "찾음") : null),
    none ? h("div", { class: "ais-note ais-cam-get" }, GET_HINT) : null,
    refs.note38, refs.heldBack);
}

/**
 * The card. `view`: `set(mutate, rerender)`, `family`, `memory` (extMemory(); the widget keeps its view in `memory.camera`),
 * `rerender()`, `loras` (file names), `refreshLoras()` (optional), `loraCtlBlocked` (this graph has no LoRA control: Base 먼저 %
 * and 교차 어텐션 제외 do nothing) and `runState()` (optional: the state a run gets, for the prompt line; PanelView.getState).
 * An open card leaves `memory.cameraRefresh()` for edits elsewhere that do not redraw.
 */
export function renderCamera(state, view) {
  const { camera } = state;
  const reason = cameraBlock(view.family);
  const open = view.memory.open.has(CARD_KEY) && !reason;
  if (!open) view.memory.cameraRefresh = null;
  const flipOpen = () => {
    if (!view.memory.open.delete(CARD_KEY)) {
      view.memory.open.add(CARD_KEY);
      view.refreshLoras?.();
    }
    view.rerender();
  };
  const toggle = () => {
    view.set((s) => {
      s.camera.on = !s.camera.on;
      if (!s.camera.on) return;
      view.memory.open.add(CARD_KEY); // what it needs is below the switch
      if (!s.camera.lora.name) s.camera.lora.name = pickCameraLora(view.loras);
    }, true);
    view.refreshLoras?.();
  };
  let node = null;
  const label = () => node?.querySelector(".ais-ext-name") ?? null;
  node = h("div", { class: "ais-node ais-ext-group ais-cam-card" },
    h("div", { class: "ais-nt" }, h("span", {}, "카메라")),
    h("div", { class: "ais-nb" }, extLine({
      key: CARD_KEY,
      label: status(camera, view),
      on: camera.on,
      reason,
      open,
      toggle,
      flipOpen,
      body: () => body(state, view, label),
    })));
  return node;
}
