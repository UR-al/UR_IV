// node:test for the camera card's 3D widget (web/ai_studio/camera_widget.js, pack 1.27.0) with the shared fake document.
// Run: cd frontend && npm run test:pack
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

import { installFakeDom } from "./fake_dom.mjs";
import { CAMERA_DEFAULT, cameraBands } from "../web/ai_studio/camera_plan.js";
import { CAMERA_VIEW_DEFAULT, cameraPlace, cameraWidget } from "../web/ai_studio/camera_widget.js";

beforeEach(() => installFakeDom());

function widget(changes = {}, memory = {}) {
  const calls = [];
  const camera = { ...structuredClone(CAMERA_DEFAULT), on: true, ...changes };
  const made = cameraWidget({ camera, onChange: (patch, done) => calls.push([patch, done]), memory });
  const svg = made.element.querySelector("svg");
  const part = (name) => made.element.querySelector(`[data-part=${name}]`);
  return { ...made, calls, svg, part, memory };
}

const down = (svg, extra = {}) => svg.fire("pointerdown", { button: 0, clientX: 0, clientY: 0, pointerId: 7, ...extra });

test("the widget draws the character's front: a floor arrow with its word, a face and a chest mark", () => {
  const { element, svg, part } = widget();
  assert.equal(svg.namespaceURI, "http://www.w3.org/2000/svg");
  assert.ok(part("front-arrow").getAttribute("points"));
  assert.equal(part("front-label").textContent, "정면");
  assert.equal(part("face").getAttribute("visibility"), "visible"); // the default view looks at the face
  assert.equal(part("chest").getAttribute("visibility"), "visible");
  assert.equal(element.querySelector(".ais-cam-readout").textContent, "카메라: 캐릭터 앞에서 · 방위 0° · 눈높이 0° · 미디엄");
  assert.ok(element.querySelector(".ais-cam-hint").textContent.includes("Shift+휠"));
});

test("a left drag turns the camera: dx/160 around (wrapped to -1..1), -dy/120 up (clipped), done on release", () => {
  const { svg, calls } = widget({ azimuth: 0.5, elevation: 0.5 });
  const start = down(svg);
  assert.equal(start.stopped, true); // the ComfyUI canvas never sees it (no node drag)
  assert.equal(svg.capturedPointer, 7);
  const move = svg.fire("pointermove", { clientX: 160, clientY: -120, pointerId: 7 });
  assert.equal(move.stopped, true);
  assert.deepEqual(calls, [[{ azimuth: -0.5, elevation: 1 }, false]]);
  svg.fire("pointerup", { clientX: 160, clientY: -120, pointerId: 7 });
  assert.deepEqual(calls.at(-1), [{ azimuth: -0.5, elevation: 1 }, true]);
  assert.equal(svg.capturedPointer, null);
  svg.fire("pointermove", { clientX: 300, clientY: 0, pointerId: 7 }); // released: nothing more
  assert.equal(calls.length, 2);
});

test("a click without a move changes nothing", () => {
  const { svg, calls } = widget();
  down(svg);
  svg.fire("pointerup", { clientX: 0, clientY: 0, pointerId: 7 });
  assert.deepEqual(calls, []);
});

test("the wheel moves the camera closer (0.0012 a unit), Shift+wheel tilts it; the page does not scroll", () => {
  const { svg, calls } = widget();
  assert.equal(svg.listenerOptions.wheel[0]?.passive, false); // preventDefault must work
  down(svg); // engaged (see "the wheel scrolls the panel past an idle widget")
  svg.fire("pointerup", { clientX: 0, clientY: 0, pointerId: 7 });
  const wheel = svg.fire("wheel", { deltaY: -100, deltaX: 0, shiftKey: false });
  assert.equal(wheel.defaultPrevented, true);
  assert.equal(wheel.stopped, true);
  assert.deepEqual(calls.at(-1), [{ distance: 0.12 }, true]);
  svg.fire("wheel", { deltaY: 100, deltaX: 0, shiftKey: true });
  assert.deepEqual(calls.at(-1), [{ roll: -0.1 }, true]);
  svg.fire("wheel", { deltaY: 0, deltaX: 100, shiftKey: true }); // Chrome turns Shift+wheel into a sideways scroll
  assert.deepEqual(calls.at(-1), [{ roll: -0.2 }, true]);
});

test("a right drag turns the view only; the context menu stays shut", () => {
  const { svg, calls, memory } = widget();
  down(svg, { button: 2 });
  svg.fire("pointermove", { clientX: 100, clientY: 500, pointerId: 7 });
  svg.fire("pointerup", { clientX: 100, clientY: 500, pointerId: 7 });
  assert.deepEqual(calls, []);
  assert.ok(Math.abs(memory.view.yaw - (CAMERA_VIEW_DEFAULT.yaw + 1)) < 1e-9);
  assert.equal(memory.view.pitch, 1.3); // clipped
  assert.equal(svg.fire("contextmenu").defaultPrevented, true);
});

test("seen from behind, the head shows its back and the face is hidden", () => {
  const { part } = widget({}, { view: { yaw: Math.PI, pitch: 0.42 } });
  assert.equal(part("face").getAttribute("visibility"), "hidden");
  assert.equal(part("chest").getAttribute("visibility"), "hidden");
  assert.notEqual(part("head").getAttribute("fill"), widget().part("head").getAttribute("fill"));
});

test("update() moves the camera; the character and its front stay put", () => {
  const { update, part, element } = widget();
  const before = ["front-arrow", "face", "head"].map((name) => JSON.stringify(part(name).attrs));
  const camera = part("camera").getAttribute("transform");
  update({ ...structuredClone(CAMERA_DEFAULT), on: true, azimuth: 1, distance: 0.5 });
  assert.deepEqual(["front-arrow", "face", "head"].map((name) => JSON.stringify(part(name).attrs)), before);
  assert.notEqual(part("camera").getAttribute("transform"), camera);
  assert.equal(element.querySelector(".ais-cam-readout").textContent, "카메라: 캐릭터 뒤에서 · 방위 180° · 눈높이 0° · 클로즈업");
});

test("시점 초기화 brings the default view back", () => {
  const { element, memory } = widget({}, { view: { yaw: 2, pitch: 1 } });
  const reset = element.querySelector(".ais-cam-reset");
  assert.equal(reset.textContent, "시점 초기화");
  reset.fire("click");
  assert.deepEqual(memory.view, CAMERA_VIEW_DEFAULT);
});

test("cameraBands names the strongest direction and the height and distance bands", () => {
  const bands = (changes) => cameraBands({ ...CAMERA_DEFAULT, ...changes });
  assert.deepEqual(bands({}), { direction: "front", elevation: "eye", distance: "medium" });
  assert.deepEqual(bands({ azimuth: 0.5, elevation: 0.3, distance: 0.5 }), { direction: "pos", elevation: "high", distance: "cu" });
  assert.deepEqual(bands({ azimuth: -0.85, elevation: -0.9, distance: -0.9 }), { direction: "back", elevation: "below", distance: "wide" });
  assert.deepEqual(bands({ azimuth: -0.5, elevation: 0.8, distance: 0.8 }).elevation, "above");
});

// ------------------------------------------------------------------------------------ 최종 검토 뒤 (pack 1.27.0)

test("the wheel scrolls the panel past the widget until a press in it; leaving gives the wheel back", () => {
  const { svg, calls, element } = widget();
  const wheel = (extra = {}) => svg.fire("wheel", { deltaY: -100, deltaX: 0, shiftKey: false, ...extra });
  assert.ok(element.querySelector(".ais-cam-hint").textContent.includes("클릭 후 휠 거리"));
  assert.equal(wheel().defaultPrevented, false); // the panel scrolls on
  svg.fire("pointerenter", { timeStamp: 0 });
  assert.equal(wheel({ timeStamp: 5000 }).defaultPrevented, false); // resting on it is not enough: only a press
  assert.deepEqual(calls, []);
  assert.equal(element.classList.contains("ais-cam-live"), false);
  down(svg);
  svg.fire("pointerup", { clientX: 0, clientY: 0, pointerId: 7 });
  assert.equal(element.classList.contains("ais-cam-live"), true); // shown: the wheel is the camera's now
  assert.equal(wheel().defaultPrevented, true);
  assert.deepEqual(calls.at(-1), [{ distance: 0.12 }, true]);
  svg.fire("pointerleave");
  assert.equal(element.classList.contains("ais-cam-live"), false);
  assert.equal(wheel().defaultPrevented, false);
  assert.equal(calls.length, 1);
});

test("a wheel Chrome can no longer cancel (a scroll already running) moves nothing", () => {
  const { svg, calls } = widget();
  down(svg);
  svg.fire("pointerup", { clientX: 0, clientY: 0, pointerId: 7 });
  const late = svg.fire("wheel", { deltaY: -100, deltaX: 0, shiftKey: false, cancelable: false });
  assert.equal(late.defaultPrevented, false);
  assert.deepEqual(calls, []); // the panel owns that scroll: the camera does not move with it
});

test("the wheel starts from where a slider or box put the camera, also when the card edits the very object the widget holds", () => {
  const calls = [];
  const live = { ...structuredClone(CAMERA_DEFAULT), on: true };
  const made = cameraWidget({ camera: live, onChange: (patch, done) => { Object.assign(live, patch); calls.push([patch, done]); }, memory: {} });
  const svg = made.element.querySelector("svg");
  down(svg);
  svg.fire("pointerup", { clientX: 0, clientY: 0, pointerId: 7 });
  live.distance = 0.6; // the 거리 Z slider writes the panel's camera in place, then the card calls update() with it
  made.update(live);
  svg.fire("wheel", { deltaY: -100, deltaX: 0, shiftKey: false });
  assert.equal(calls.at(-1)[0].distance, 0.72);
  made.update(live); // a refresh from an edit elsewhere (the prompt box) hands the same object again
  live.distance = -0.3;
  made.update(live);
  svg.fire("wheel", { deltaY: -100, deltaX: 0, shiftKey: false });
  assert.equal(calls.at(-1)[0].distance, -0.18);
  live.roll = 0.5;
  made.update(live);
  svg.fire("wheel", { deltaY: -100, deltaX: 0, shiftKey: true });
  assert.equal(calls.at(-1)[0].roll, 0.6);
});

test("cameraPlace names the camera's side at its bounds: 앞 to 15°, 옆 85°–90°, 뒤 past 90°, 뒤에서 from 165°", () => {
  const cases = [[0, "앞에서"], [1 / 12, "앞에서"], [0.09, "왼쪽 앞에서"], [0.47, "왼쪽 앞에서"], [0.48, "왼쪽에서"], [0.5, "왼쪽에서"],
    [0.51, "왼쪽 뒤에서"], [0.91, "왼쪽 뒤에서"], [0.92, "뒤에서"], [1, "뒤에서"], [-0.48, "오른쪽에서"], [-0.25, "오른쪽 앞에서"], [-0.75, "오른쪽 뒤에서"], [-1, "뒤에서"]];
  for (const [azimuth, place] of cases) assert.equal(cameraPlace(azimuth), place, String(azimuth));
});

test("small wheel steps add up (a touchpad) instead of rounding away", () => {
  const { svg, calls, update } = widget();
  down(svg);
  svg.fire("pointerup", { clientX: 0, clientY: 0, pointerId: 7 });
  for (let i = 0; i < 10; i += 1) svg.fire("wheel", { deltaY: -1, deltaX: 0, shiftKey: false });
  assert.deepEqual(calls.map(([patch]) => patch.distance), [0.01]); // 0.012 so far: one step out
  for (let i = 0; i < 10; i += 1) svg.fire("wheel", { deltaY: -1, deltaX: 0, shiftKey: false });
  assert.deepEqual(calls.map(([patch]) => patch.distance), [0.01, 0.02]);
  update({ ...structuredClone(CAMERA_DEFAULT), on: true, distance: 0.5 }); // a slider moved it: the sum starts there
  svg.fire("wheel", { deltaY: -10, deltaX: 0, shiftKey: false });
  assert.equal(calls.at(-1)[0].distance, 0.51);
});

test("the readout says where the camera is from the character", () => {
  const readout = (changes) => widget(changes).element.querySelector(".ais-cam-readout").textContent;
  assert.equal(readout({}), "카메라: 캐릭터 앞에서 · 방위 0° · 눈높이 0° · 미디엄");
  assert.equal(readout({ azimuth: 0.6, elevation: 0.3, distance: 0.5 }), "카메라: 캐릭터 왼쪽 뒤에서 · 방위 108° · 위에서 27° · 클로즈업");
});
