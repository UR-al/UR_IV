// Anima studio camera card (pack 1.27.0): the 3D widget. A character on a floor disc, its front plainly marked (a big
// floor arrow with "정면", a face and a chest mark that only show while the view sees the front, else the back of the
// head), the camera on its orbit with the dashed line to the character, a readout and a reset of the view.
//
// Left drag turns the camera (dx/160 around, -dy/120 up), the wheel moves it closer (0.0012 a unit), Shift+wheel tilts it
// (0.001), right drag turns the view only (kept in `memory.view`, never saved). Pointer events stop here: the ComfyUI
// canvas under the panel would drag the graph. The wheel is the camera's only after a press in the widget, until the
// pointer leaves it (the stage shows it with .ais-cam-live): until then it scrolls the panel as anywhere else, and so does a
// wheel Chrome no longer lets us cancel (a scroll already running).
// Wheel steps add up unrounded, so a touchpad's small steps move it too.
//
// `onChange(patch, done)`: `done` false while a drag moves (the card updates its fields in place), true when it ends
// and for each wheel step. Projection and sizes follow the approved mockup.

import { cameraBands } from "./camera_plan.js";
import { h } from "./studio_dom.js";

const SVG_NS = "http://www.w3.org/2000/svg";
export const CAMERA_VIEW_DEFAULT = Object.freeze({ yaw: -0.6, pitch: 0.42 });
const WIDTH = 416;
const HEIGHT = 250;
const CENTER_X = 208;
const CENTER_Y = 150;
const SCALE = 66;
const MID = 0.55; // the height the camera aims at
const FLOOR = 1.85;
const ACCENT = "#1d6f8f";
const FRONT = "#d97757";
const SKIN = "#d1d5db";
const HAIR = "#6b7280";
const PITCH_MIN = -0.2;
const PITCH_MAX = 1.3;

export const ELEVATION_KO = Object.freeze({ above: "바로 위", high: "위에서", eye: "눈높이", low: "아래에서", below: "바로 아래" });
export const DISTANCE_KO = Object.freeze({ ecu: "아주 가까이", cu: "클로즈업", medium: "미디엄", full: "전신", wide: "멀리" });
const HINT = "드래그 방위·높이 · 클릭 후 휠 거리 · Shift+휠 롤 · 우클릭 드래그 보는 방향";

const clamp = (value, lo, hi) => Math.max(lo, Math.min(hi, value));
const round2 = (value) => Math.round(value * 100) / 100;
const round1 = (value) => Math.round(value * 10) / 10;

/** -1..1 around: 1.5 -> -0.5 (a full turn is 2). */
function wrap(value) {
  let out = value;
  while (out > 1) out -= 2;
  while (out < -1) out += 2;
  return out;
}

const validView = (view) => view !== null && typeof view === "object" && Number.isFinite(view.yaw) && Number.isFinite(view.pitch);

function project([x, y, z], view) {
  const x1 = x * Math.cos(view.yaw) + z * Math.sin(view.yaw);
  const z1 = -x * Math.sin(view.yaw) + z * Math.cos(view.yaw);
  const y2 = y * Math.cos(view.pitch) - z1 * Math.sin(view.pitch);
  const z2 = y * Math.sin(view.pitch) + z1 * Math.cos(view.pitch);
  return { x: round1(CENTER_X + x1 * SCALE), y: round1(CENTER_Y - y2 * SCALE), z: z2 };
}

const points = (list, view) => list.map((p) => { const q = project(p, view); return `${q.x},${q.y}`; }).join(" ");

function svg(tag, attrs = {}) {
  const element = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, String(value));
  return element;
}

const setAttrs = (element, attrs) => { for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, String(value)); };

/**
 * Where the camera stands, from the character (+azimuth = the character's left): 앞에서 (to 15°), 왼쪽 앞에서, 왼쪽에서
 * (85° to 90°), 왼쪽 뒤에서 (past 90°: behind), 뒤에서 (from 165°); the same with 오른쪽.
 */
export function cameraPlace(azimuth) {
  const degrees = Math.abs(azimuth) * 180;
  const side = azimuth > 0 ? "왼쪽" : "오른쪽";
  if (degrees <= 15) return "앞에서";
  if (degrees >= 165) return "뒤에서";
  if (degrees >= 85 && degrees <= 90) return `${side}에서`;
  return `${side} ${degrees < 90 ? "앞" : "뒤"}에서`;
}

/** The readout's text, e.g. `카메라: 캐릭터 왼쪽 앞에서 · 방위 45° · 위에서 27° · 클로즈업`. */
export function cameraReadout(camera) {
  const bands = cameraBands(camera);
  return `카메라: 캐릭터 ${cameraPlace(camera.azimuth)} · 방위 ${Math.round(Math.abs(camera.azimuth) * 180)}° · ` +
    `${ELEVATION_KO[bands.elevation]} ${Math.round(Math.abs(camera.elevation) * 90)}° · ${DISTANCE_KO[bands.distance]}`;
}

/** `{element, update(camera)}`: the widget for `camera` (a normalized camera section). */
export function cameraWidget({ camera, onChange, memory = {} }) {
  let current = { ...camera }; // a snapshot: the card hands the panel's live camera, which it edits in place
  const exact = { distance: camera.distance, roll: camera.roll }; // the wheel's unrounded sums
  if (!validView(memory.view)) memory.view = { ...CAMERA_VIEW_DEFAULT };

  const parts = {
    floor: svg("polygon", { fill: "#222222", stroke: "#2f2f2f", "stroke-width": 1, "data-part": "floor" }),
    ring: svg("polyline", { fill: "none", stroke: "#4b5563", "stroke-width": 1.2, "stroke-dasharray": "4 4", "data-part": "ring" }),
    meridian: svg("polyline", { fill: "none", stroke: "#3f6f8f", "stroke-width": 1.2, "stroke-dasharray": "2 4", "data-part": "meridian" }),
    frontArrow: svg("polygon", { fill: FRONT, opacity: 0.9, "data-part": "front-arrow" }),
    frontLabel: svg("text", { fill: "#f0a07f", "font-size": 12, "font-weight": 700, "text-anchor": "middle", "data-part": "front-label" }),
    back: svg("text", { fill: "#6f6f6f", "font-size": 10, "text-anchor": "middle" }),
    left: svg("text", { fill: "#8a8a8a", "font-size": 10, "text-anchor": "middle" }),
    right: svg("text", { fill: "#8a8a8a", "font-size": 10, "text-anchor": "middle" }),
    aim: svg("line", { stroke: ACCENT, "stroke-width": 1.6, "stroke-dasharray": "5 4", "data-part": "aim" }),
    body: svg("line", { stroke: "#9ca3af", "stroke-width": 20, "stroke-linecap": "round", "data-part": "body" }),
    chest: svg("circle", { r: 3.5, fill: FRONT, "data-part": "chest" }),
    head: svg("circle", { r: 10, "data-part": "head" }),
    face: svg("g", { "data-part": "face" }),
    camera: svg("g", { "data-part": "camera" }),
  };
  parts.frontLabel.textContent = "정면";
  parts.back.textContent = "뒤";
  parts.left.textContent = "왼쪽";
  parts.right.textContent = "오른쪽";
  const eyes = [svg("circle", { r: 1.8, fill: "#1f2937" }), svg("circle", { r: 1.8, fill: "#1f2937" })];
  const nose = svg("circle", { r: 1.2, fill: "#6b7280" });
  parts.face.append(...eyes, nose);
  parts.camera.append(
    svg("rect", { x: -12, y: -8, width: 24, height: 16, rx: 3, fill: ACCENT, stroke: "#ffffff", "stroke-width": 1.2 }),
    svg("circle", { cx: 0, cy: 0, r: 4.5, fill: "#0b1220", stroke: "#ffffff", "stroke-width": 1 }),
    svg("rect", { x: -6, y: -11, width: 7, height: 3, rx: 1, fill: "#ffffff" }),
  );

  const stage = svg("svg", { class: "ais-cam-svg", viewBox: `0 0 ${WIDTH} ${HEIGHT}`, role: "img", "aria-label": "카메라 위치 미리보기" });
  stage.append(parts.floor, parts.ring, parts.meridian, parts.frontArrow, parts.frontLabel, parts.back, parts.left, parts.right,
    parts.aim, parts.body, parts.chest, parts.head, parts.face, parts.camera);
  const readout = h("div", { class: "ais-cam-readout" });
  const reset = h("button", { type: "button", class: "ais-cam-reset", onclick: () => { memory.view = { ...CAMERA_VIEW_DEFAULT }; draw(); } }, "시점 초기화");
  const element = h("div", { class: "ais-cam-stage" }, stage, readout, reset, h("div", { class: "ais-cam-hint" }, HINT));

  function draw() {
    const view = memory.view;
    const az = current.azimuth * Math.PI;
    const el = current.elevation * Math.PI / 2;
    const radius = 0.75 + (1 - current.distance) * 0.55;
    const ring = [];
    const floor = [];
    for (let i = 0; i <= 48; i += 1) {
      const t = (i / 48) * Math.PI * 2;
      ring.push([radius * Math.cos(el) * Math.sin(t), MID + radius * Math.sin(el), radius * Math.cos(el) * Math.cos(t)]);
      floor.push([FLOOR * Math.sin(t), 0, FLOOR * Math.cos(t)]);
    }
    const meridian = [];
    for (let i = 0; i <= 24; i += 1) {
      const e = -Math.PI / 2 + (i / 24) * Math.PI;
      meridian.push([radius * Math.cos(e) * Math.sin(az), MID + radius * Math.sin(e), radius * Math.cos(e) * Math.cos(az)]);
    }
    setAttrs(parts.floor, { points: points(floor, view) });
    setAttrs(parts.ring, { points: points(ring, view) });
    setAttrs(parts.meridian, { points: points(meridian, view) });
    setAttrs(parts.frontArrow, {
      points: points([[-0.09, 0, 0.3], [0.09, 0, 0.3], [0.09, 0, 0.95], [0.24, 0, 0.95], [0, 0, 1.3], [-0.24, 0, 0.95], [-0.09, 0, 0.95]], view),
    });
    const label = (element, p) => { const q = project(p, view); setAttrs(element, { x: q.x, y: round1(q.y + 4) }); };
    label(parts.frontLabel, [0, 0, 1.58]);
    label(parts.back, [0, 0, -2.05]);
    label(parts.left, [2.05, 0, 0]);
    label(parts.right, [-2.05, 0, 0]);

    const facing = Math.cos(view.yaw) * Math.cos(view.pitch) > 0; // the front points toward the viewer
    const visibility = facing ? "visible" : "hidden";
    const foot = project([0, 0.12, 0], view);
    const neck = project([0, 0.74, 0], view);
    const head = project([0, 0.94, 0], view);
    const chest = project([0, 0.58, 0.11], view);
    setAttrs(parts.body, { x1: foot.x, y1: foot.y, x2: neck.x, y2: neck.y });
    setAttrs(parts.chest, { cx: chest.x, cy: chest.y, visibility });
    setAttrs(parts.head, { cx: head.x, cy: head.y, fill: facing ? SKIN : HAIR });
    setAttrs(parts.face, { visibility });
    [-0.055, 0.055].forEach((side, index) => { const q = project([side, 0.97, 0.13], view); setAttrs(eyes[index], { cx: q.x, cy: q.y }); });
    const tip = project([0, 0.92, 0.15], view);
    setAttrs(nose, { cx: tip.x, cy: tip.y });

    const cam = project([radius * Math.cos(el) * Math.sin(az), MID + radius * Math.sin(el), radius * Math.cos(el) * Math.cos(az)], view);
    const aim = project([0, MID, 0], view);
    const alpha = cam.z < -0.05 ? 0.55 : 1; // behind the character
    setAttrs(parts.aim, { x1: cam.x, y1: cam.y, x2: aim.x, y2: aim.y, opacity: alpha });
    setAttrs(parts.camera, { transform: `translate(${cam.x} ${cam.y}) rotate(${Math.round(current.roll * 45)})`, opacity: alpha });
    readout.textContent = cameraReadout(current);
  }

  function change(patch, done) {
    current = { ...current, ...patch };
    draw();
    onChange(patch, done);
  }

  let drag = null;
  let engaged = false; // the wheel is the camera's: after a press in the widget, until the pointer leaves it
  const engage = (on) => {
    engaged = on;
    element.classList.toggle("ais-cam-live", on);
  };
  stage.addEventListener("pointerleave", () => engage(false));
  stage.addEventListener("pointerdown", (event) => {
    event.stopPropagation();
    engage(true);
    if (event.button !== 0 && event.button !== 2) return;
    stage.setPointerCapture?.(event.pointerId);
    drag = { button: event.button, x: event.clientX, y: event.clientY, pointerId: event.pointerId, azimuth: current.azimuth,
      elevation: current.elevation, view: { ...memory.view }, patch: null };
  });
  stage.addEventListener("pointermove", (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    event.stopPropagation();
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (drag.button === 2) {
      memory.view = { yaw: drag.view.yaw + dx * 0.01, pitch: clamp(drag.view.pitch + dy * 0.008, PITCH_MIN, PITCH_MAX) };
      draw();
      return;
    }
    drag.patch = { azimuth: round2(wrap(drag.azimuth + dx / 160)), elevation: round2(clamp(drag.elevation - dy / 120, -1, 1)) };
    change(drag.patch, false);
  });
  const end = (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    event.stopPropagation();
    stage.releasePointerCapture?.(event.pointerId);
    const { patch } = drag;
    drag = null;
    if (patch) onChange(patch, true);
  };
  stage.addEventListener("pointerup", end);
  stage.addEventListener("pointercancel", end);
  stage.addEventListener("contextmenu", (event) => { event.preventDefault(); event.stopPropagation(); });
  stage.addEventListener("wheel", (event) => {
    if (!engaged || event.cancelable === false) return; // the panel scrolls (or already owns this scroll)
    event.preventDefault();
    event.stopPropagation();
    const unit = event.deltaMode === 1 ? 33 : event.deltaMode === 2 ? 400 : 1; // lines / pages -> pixels
    const delta = (event.deltaY || event.deltaX || 0) * unit;
    if (!delta) return;
    const [key, rate] = event.shiftKey ? ["roll", 0.001] : ["distance", 0.0012];
    exact[key] = clamp(exact[key] - delta * rate, -1, 1);
    const value = round2(exact[key]);
    if (value !== current[key]) change({ [key]: value }, true);
  }, { passive: false });

  draw();
  return {
    element,
    update(next) {
      for (const key of ["distance", "roll"]) if (next[key] !== current[key]) exact[key] = next[key]; // moved elsewhere
      current = { ...next };
      draw();
    },
  };
}
