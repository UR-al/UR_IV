// Anima studio: the layout card's JSON (pack 1.36.0): MOSS-Image's own prompt JSON written from the card, and read into it.
// Two forms of it exist (OpenMOSS's USERGUIDE.md, "Layout Prompts", and its prompt enhancer's references/layout.md): what the
// model reads (pixels from the canvas centre, [y0, x0, y1, x1]) and the editable draft (the canvas size, pixels from the top
// left, [x0, y0, x1, y1]). Pure ES module; a run's own JSON is written by studio_moss_layout.py (golden: moss_layout_json).
import { BOX_KINDS, CANVASES, GRID, LORA_TAG, MAX_BOXES, freeBox, layoutScene, normalizeMossLayout, usableBox } from "./moss_layout_plan.js";

const PLAIN_TEXT_CAPTION = "text"; // a text box without a description
const NOT_JSON = "JSON 이 아님: { 로 시작해 } 로 끝나는 글을 붙여 넣기";
const NO_LAYOUT = "MOSS 배치 JSON 이 아님: summary 도 items 도 없음";
const OUTSIDE = 2; // pixels a box may lie past the canvas: rounding
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

// ---------------------------------------------------------------------------------------------------- writing

const plain = (text) => text.replace(/\\([()])/g, "$1"); // a prompt's \( is a letter; JSON knows no such escape
const pixel = (value, side) => Number(((value * side) / GRID).toFixed(9));
const edges = (low, high, side) => [Math.floor(pixel(low, side)), Math.ceil(pixel(high, side))];
const bare = (text) => plain(text.replace(LORA_TAG, "")).trim();

function itemOf(box, bbox) {
  return {
    label: box.kind,
    caption: bare(box.desc) || PLAIN_TEXT_CAPTION,
    ...(box.kind === "text" ? { text: plain(box.text) } : {}),
    ...(box.colors.length ? { palette: [...box.colors] } : {}),
    bbox,
  };
}

function summaryOf(caption, layout) {
  const { meta, canvas, colors } = layoutScene(layout);
  return {
    ...(meta ? { meta: meta.split(",").map((tag) => plain(tag.trim())).filter(Boolean) } : {}),
    ...(canvas ? { canvas } : {}),
    caption: bare(caption),
    ...(colors ? { palette: [...colors] } : {}),
  };
}

/** What a run of `caption` with the card's boxes sends to the model. */
export function layoutJson(caption, layout, { width, height }) {
  const items = layout.boxes.filter(usableBox).map((box) => {
    const [x0, x1] = edges(box.x0, box.x1, width).map((x) => x - Math.floor(width / 2));
    const [y0, y1] = edges(box.y0, box.y1, height).map((y) => y - Math.floor(height / 2));
    return itemOf(box, [y0, x0, y1, x1]);
  });
  return { summary: summaryOf(caption, layout), items, bbox_coord_space: "abs_centralized", bbox_format: "yxyx" };
}

/** The same as the official editable draft: it says its canvas size, so a file of it can be read at any size. */
export function draftJson(caption, layout, { width, height }) {
  const items = layout.boxes.filter(usableBox).map((box) => {
    const [[x0, x1], [y0, y1]] = [edges(box.x0, box.x1, width), edges(box.y0, box.y1, height)];
    return itemOf(box, [x0, y0, x1, y1]);
  });
  return { width, height, bbox_coord_space: "abs", bbox_format: "xyxy", summary: summaryOf(caption, layout), items };
}

/** One line for the summary and for each item. */
export function jsonText(json) {
  const lines = Object.entries(json).map(([key, value]) => {
    const items = key === "items" && value.length;
    return `  ${JSON.stringify(key)}: ${items ? `[\n${value.map((item) => `    ${JSON.stringify(item)}`).join(",\n")}\n  ]` : JSON.stringify(value)}`;
  });
  return `{\n${lines.join(",\n")}\n}`;
}

// ---------------------------------------------------------------------------------------------------- reading

const WEIGHT = /\([^()]*:\s*-?\d+(?:\.\d+)?\s*\)/g; // (red:1.2) stays a weight

/** A JSON's words as a prompt's: a parenthesis is a letter unless it holds a weight. */
function worded(value) {
  const text = typeof value === "string" ? value.trim() : "";
  const kept = [...text.matchAll(WEIGHT)].map(([part]) => part);
  return text.split(WEIGHT).map((part) => part.replace(/\\?([()])/g, "\\$1")).reduce((out, part, index) => out + kept[index - 1] + part);
}

function parsed(text) {
  const [from, to] = [text.indexOf("{"), text.lastIndexOf("}")]; // an answer of a chat has words or a ``` fence around it
  if (from < 0 || to < from) throw new Error(NOT_JSON);
  const json = text.slice(from, to + 1).replace(/(?<!\\)((?:\\\\)*)\\([()])/g, "$1$2"); // \( as ComfyUI is given it
  try {
    return JSON.parse(json);
  } catch (error) {
    throw new Error(`JSON 을 읽지 못함: ${error.message}`);
  }
}

const sizeOf = ({ width, height }) => (Number(width) > 0 && Number(height) > 0 ? { width: Number(width), height: Number(height) } : null);
const list = (value) => (Array.isArray(value) ? value : []);

function colorsOf(value, dropped) {
  const out = [];
  for (const color of list(value)) {
    const hex = String(color).trim().toLowerCase().replace(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/, "#$1$1$2$2$3$3");
    if (/^#[0-9a-f]{6}$/.test(hex)) out.push(hex);
    else dropped.colors += 1;
  }
  return out;
}

/** Grid edges of pixels: a box of the card comes back as it was (`edges` rounds outwards, this inwards). */
function gridOf(low, high, side) {
  const [a, b] = [Math.min(low, high), Math.max(low, high)].map((value) => Number(((value * GRID) / side).toFixed(6)));
  return [Math.ceil(a), Math.floor(b)];
}

const others = (value, known, name = (key) => key) => Object.keys(value).filter((key) => !known.includes(key)).map(name);

/**
 * `text` as the card's settings: `{layout: {on, boxes, meta, canvas, colors}, caption, size, notes}`; `size` is the JSON's own
 * ({width, height}) or null, and without one its pixels are those of `current`. `notes` say what the card does not keep.
 * Throws an Error with the reason when it is no layout.
 */
export function readLayoutJson(text, current) {
  const raw = parsed(String(text || ""));
  const inner = typeof raw.layout_json === "string" ? parsed(raw.layout_json) : raw.layout_json; // a builder's file around the layout
  const json = isObject(inner) ? inner : raw;
  if (!isObject(json.summary) && !Array.isArray(json.items)) throw new Error(NO_LAYOUT);
  const size = sizeOf(json) || sizeOf(raw);
  const space = json.bbox_coord_space || (sizeOf(json) ? "abs" : "abs_centralized");
  const format = json.bbox_format || (space === "abs" ? "xyxy" : "yxyx");
  if (!["abs", "abs_centralized"].includes(space)) throw new Error(`모르는 좌표 방식: ${space}. MOSS 는 abs_centralized (초안은 abs) 를 씀`);
  if (!["xyxy", "yxyx"].includes(format)) throw new Error(`모르는 좌표 순서: ${format}`);
  const { width, height } = size || current;
  const middle = space === "abs" ? [0, 0] : [Math.floor(width / 2), Math.floor(height / 2)];
  const dropped = { colors: 0, outside: 0, placeless: 0, letters: 0, labels: new Set(), keys: new Set() };
  const summary = isObject(json.summary) ? json.summary : {};
  const boxes = [];
  for (const item of list(json.items).filter(isObject)) {
    const kind = BOX_KINDS.includes(item.label) ? item.label : "object";
    if (kind !== item.label) dropped.labels.add(String(item.label));
    for (const key of others(item, ["label", "caption", "text", "tags", "palette", "bbox"])) dropped.keys.add(key);
    const caption = kind === "text" && item.caption === PLAIN_TEXT_CAPTION ? "" : worded(item.caption);
    const words = { kind, desc: [caption, ...list(item.tags).map(worded)].filter(Boolean).join(", "), text: kind === "text" && typeof item.text === "string" ? item.text : "", colors: colorsOf(item.palette, dropped) };
    if (kind !== "text" && item.text) dropped.letters += 1;
    if (!Array.isArray(item.bbox) || item.bbox.length !== 4 || !item.bbox.every(Number.isFinite)) {
      dropped.placeless += 1;
      boxes.push({ ...freeBox(kind, boxes), ...words });
      continue;
    }
    const [x0, y0, x1, y1] = format === "xyxy" ? item.bbox : [item.bbox[1], item.bbox[0], item.bbox[3], item.bbox[2]];
    const [xs, ys] = [[x0 + middle[0], x1 + middle[0]], [y0 + middle[1], y1 + middle[1]]];
    if ([...xs, ...ys].some((at) => at < -OUTSIDE) || xs.some((x) => x > width + OUTSIDE) || ys.some((y) => y > height + OUTSIDE)) dropped.outside += 1;
    const [[gx0, gx1], [gy0, gy1]] = [gridOf(...xs, width), gridOf(...ys, height)];
    boxes.push({ ...words, x0: gx0, y0: gy0, x1: gx1, y1: gy1 });
  }
  const meta = (Array.isArray(summary.meta) ? summary.meta : [summary.meta]).map(worded).filter(Boolean).join(", ");
  const layout = normalizeMossLayout({ on: true, boxes, meta, canvas: summary.canvas, colors: colorsOf(summary.palette, dropped) });
  const unread = [...others(summary, ["caption", "meta", "canvas", "palette"], (key) => `summary.${key}`), ...dropped.keys,
    ...others(json, ["summary", "items", "width", "height", "bbox_coord_space", "bbox_format"]), ...(json === raw ? [] : others(raw, ["layout_json", "width", "height"]))];
  const notes = [
    boxes.length > MAX_BOXES && `항목이 ${boxes.length}개: 앞의 ${MAX_BOXES}개만 넣음`,
    dropped.outside && `박스 ${dropped.outside}개가 ${width}x${height} 밖으로 나감: 안쪽만 남김${size ? "" : ". 이 JSON 을 만든 크기로 먼저 맞추기"}`,
    dropped.placeless && `자리가 없는 항목 ${dropped.placeless}개: 빈 곳에 놓음`,
    dropped.labels.size && `모르는 label (${[...dropped.labels].join(", ")}): 물체로 넣음`,
    dropped.letters && `인물·물체 항목 ${dropped.letters}개의 text 는 넣지 않음: 글자 박스로 따로 만들기`,
    dropped.colors && `#rrggbb 가 아닌 색 ${dropped.colors}개는 넣지 않음`,
    summary.canvas && !CANVASES.includes(summary.canvas) && `모르는 canvas (${summary.canvas}): 넣지 않음`,
    unread.length && `읽지 않은 항목: ${unread.join(", ")}`,
  ].filter(Boolean);
  return { layout, caption: worded(summary.caption), size, notes };
}
