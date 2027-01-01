// Anima studio: MOSS-Image layout boxes (pack 1.34.0): the settings, what a run sends, and the drawing's geometry. Pure ES
// module, the twin of studio_moss_layout.py for the first two (golden cases: moss_layout_normalize, moss_layout_boxes); the
// prompt itself is written there. A box is a part of a 1000 x 1000 grid, so it follows the picture's size.

export const BOX_KINDS = Object.freeze(["character", "object", "text"]);
export const GRID = 1000;
export const MIN_SIDE = 20;
export const MAX_BOXES = 50;
export const MAX_COLORS = 5;
export const CANVASES = Object.freeze(["single", "multi_panel", "collage"]);
export const MOSS_LAYOUT_DEFAULT = Object.freeze({ on: false, boxes: Object.freeze([]), meta: "", canvas: "", colors: Object.freeze([]) }); // the last three: the whole picture (1.36.0)
export const LAYOUT_TEXT_KEY = "MOSS layout";
const COLOR = /^#[0-9a-f]{6}$/;
export const LORA_TAG = /<lora:[^<>\n]*>/gi;
const SNAP = 12; // how near an edge catches the picture's edges and middle
const CATCHES = [0, GRID / 2, GRID];

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const inGrid = (value) => Math.max(0, Math.min(GRID, Math.floor(value + 0.5)));
const text = (value) => (typeof value === "string" ? value : "");

function side(first, second) {
  const low = Math.min(first, second);
  const high = Math.max(first, second);
  if (high - low >= MIN_SIDE) return [low, high];
  const end = Math.min(GRID, low + MIN_SIDE);
  return [end - MIN_SIDE, end];
}

const cleanColors = (value) => (Array.isArray(value) ? value : []).map((color) => text(color).toLowerCase()).filter((color) => COLOR.test(color)).slice(0, MAX_COLORS);

function cleanBox(raw) {
  if (!isObject(raw) || !["x0", "y0", "x1", "y1"].every((key) => Number.isFinite(raw[key]))) return null;
  const [x0, x1] = side(inGrid(raw.x0), inGrid(raw.x1));
  const [y0, y1] = side(inGrid(raw.y0), inGrid(raw.y1));
  return { kind: BOX_KINDS.includes(raw.kind) ? raw.kind : "object", x0, y0, x1, y1, desc: text(raw.desc), text: text(raw.text), colors: cleanColors(raw.colors) };
}

export function normalizeMossLayout(value) {
  const raw = isObject(value) ? value : {};
  const boxes = (Array.isArray(raw.boxes) ? raw.boxes : []).map(cleanBox).filter(Boolean);
  return { on: raw.on === true, boxes: boxes.slice(0, MAX_BOXES), meta: text(raw.meta), canvas: CANVASES.includes(raw.canvas) ? raw.canvas : "", colors: cleanColors(raw.colors) };
}

/** What a layout says about the whole picture; {} for nothing. */
export function layoutScene({ meta = "", canvas = "", colors = [] } = {}) {
  const scene = { meta: meta.replace(/^[ ,\t\r\n]+|[ ,\t\r\n]+$/g, ""), canvas, colors };
  return Object.fromEntries(Object.entries(scene).filter(([, value]) => value.length));
}

/** Does a run send this box? One that says nothing is left out (a text box needs its letters). */
export const usableBox = (box) => Boolean((box.kind === "text" ? box.text : box.desc.replace(LORA_TAG, "")).trim());

export const hasLoraTag = (box) => box.desc.search(LORA_TAG) >= 0;

/** The boxes a run sends: MOSS only, with the card on. */
export const effectiveBoxes = (layout, family) => (family === "moss" && layout.on ? layout.boxes.filter(usableBox) : []);

/** AIStudioPromptEncode's `layout`; "" = the plain prompt. `size`: the generation size. */
export const layoutRequest = (boxes, { width, height }, layout) => (boxes.length ? JSON.stringify({ width, height, boxes, ...layoutScene(layout) }) : "");

const ROW = ["kind", "x0", "y0", "x1", "y1", "desc", "text", "colors"];

/** The infotext's value: one row a box, empty ends left out, in an object with what `layout` says of the whole picture; "" without boxes. */
export function mossLayoutText(boxes, layout) {
  const rows = boxes.map((box) => {
    const values = ROW.map((key) => box[key]);
    while (values[values.length - 1].length === 0) values.pop();
    return values;
  });
  const scene = layoutScene(layout);
  return rows.length ? JSON.stringify(Object.keys(scene).length ? { ...scene, boxes: rows } : rows) : "";
}

/** The card of an image read from its text (`params`: its keys); off without the key. */
export function readMossLayout(params) {
  let told = [];
  try {
    told = JSON.parse(params[LAYOUT_TEXT_KEY] || "[]");
  } catch {
    // not ours, or cut: the image counts as one without boxes
  }
  const [scene, rows] = isObject(told) ? [told, told.boxes] : [{}, told];
  const raw = (Array.isArray(rows) ? rows : []).filter(Array.isArray).map((values) => Object.fromEntries(ROW.map((key, index) => [key, values[index]])));
  const layout = normalizeMossLayout({ ...scene, boxes: raw });
  const boxes = layout.boxes.filter(usableBox);
  return { ...layout, on: boxes.length > 0, boxes };
}

// ---------------------------------------------------------------------------------------------------- the geometry

const caught = (value) => CATCHES.find((at) => Math.abs(at - value) <= SNAP) ?? value;
const point = ({ x, y }) => ({ x: caught(inGrid(x)), y: caught(inGrid(y)) });

/** A new box between two points of a drag; null when it is too small to be meant (a click). */
export function drawnBox(kind, from, to) {
  const [a, b] = [point(from), point(to)];
  if (Math.abs(a.x - b.x) < MIN_SIDE || Math.abs(a.y - b.y) < MIN_SIDE) return null;
  return cleanBox({ kind, x0: a.x, y0: a.y, x1: b.x, y1: b.y });
}

function slid(low, high, by, snap) {
  const size = high - low;
  let at = Math.max(0, Math.min(GRID - size, Math.round(low + by)));
  if (snap) {
    const targets = [0, GRID - size, Math.round((GRID - size) / 2)]; // against an edge, or its middle on the picture's
    at = targets.find((target) => Math.abs(target - at) <= SNAP) ?? at;
  }
  return [at, at + size];
}

export function movedBox(box, dx, dy, snap = true) {
  const [x0, x1] = slid(box.x0, box.x1, dx, snap);
  const [y0, y1] = slid(box.y0, box.y1, dy, snap);
  return { ...box, x0, y0, x1, y1 };
}

/** `handle`: the sides that follow the pointer, "n" "s" "w" "e" or two of them. */
export function resizedBox(box, handle, at) {
  const { x, y } = point(at);
  const out = { ...box };
  if (handle.includes("w")) out.x0 = Math.min(x, box.x1 - MIN_SIDE);
  if (handle.includes("e")) out.x1 = Math.max(x, box.x0 + MIN_SIDE);
  if (handle.includes("n")) out.y0 = Math.min(y, box.y1 - MIN_SIDE);
  if (handle.includes("s")) out.y1 = Math.max(y, box.y0 + MIN_SIDE);
  return out;
}

/** The side or corner of `box` within `near` ({x, y} in grid units) of a point; "" for none. */
export function handleAt(box, { x, y }, near) {
  if (x < box.x0 - near.x || x > box.x1 + near.x || y < box.y0 - near.y || y > box.y1 + near.y) return "";
  const edge = (value, low, high, reach, names) => {
    const [first, last] = [Math.abs(value - low), Math.abs(value - high)];
    return Math.min(first, last) > reach ? "" : first < last ? names[0] : names[1];
  };
  return edge(y, box.y0, box.y1, near.y, "ns") + edge(x, box.x0, box.x1, near.x, "we");
}

/** The box a press on a point means: the picked one while the point is in it, else the one in front (the last); -1 for none. */
export function boxAt(boxes, { x, y }, selected) {
  const holds = (box) => Boolean(box) && x >= box.x0 && x <= box.x1 && y >= box.y0 && y <= box.y1;
  return holds(boxes[selected]) ? selected : boxes.findLastIndex(holds);
}

const PLACES = {
  character: [[300, 40, 700, 1000], [40, 40, 480, 1000], [520, 40, 960, 1000]],
  object: [[600, 600, 940, 940], [60, 600, 400, 940], [60, 60, 400, 400], [600, 60, 940, 400]],
  text: [[100, 30, 900, 170], [100, 830, 900, 970], [100, 430, 900, 570]],
};

/** A new box of `kind` where it covers the others least. */
export function freeBox(kind, boxes) {
  const shared = (a0, a1, b0, b1) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
  const covered = ([x0, y0, x1, y1]) => boxes.reduce((sum, box) => sum + shared(x0, x1, box.x0, box.x1) * shared(y0, y1, box.y0, box.y1), 0);
  const [x0, y0, x1, y1] = PLACES[kind].reduce((best, place) => (covered(place) < covered(best) ? place : best));
  return cleanBox({ kind, x0, y0, x1, y1 });
}
