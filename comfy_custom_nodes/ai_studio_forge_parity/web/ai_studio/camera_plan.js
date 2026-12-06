// Anima studio: the camera card's words (pack 1.27.0). Pure ES module (no DOM): studio_logic.js and the camera card read
// it. The twin of studio_camera.py; the golden cases (camera_tags, camera_normalize, effective_prompt) bind both to the
// same text. The tags follow the format the bsk Anima camera LoRA was trained on, one weight per comma word, e.g.
// `(from front:4.04), (high angle:1.50), (from above:1.50),`; the rules were written anew from that format.
//
// Axes, each -1..1: azimuth (0 front, +0.5 from the character's left, -0.5 from the right, +-1 behind), elevation
// (+1 straight above), distance (+1 closest), roll (|roll| >= 0.15 tilts the frame).
//
// Self-contained on purpose: studio_logic.js imports this module, so nothing here imports studio_logic.js back.

import { promptTags } from "./reference_plan.js";

export const CAMERA_POSITIONS = Object.freeze(["front", "back"]);
export const CAMERA_DEFAULT = Object.freeze({
  on: false,
  azimuth: 0.0,
  elevation: 0.0,
  distance: 0.0,
  roll: 0.0,
  weights: true,
  w_azimuth: 5.0,
  w_elevation: 5.0,
  w_distance: 5.0,
  position: "front",
  lora: Object.freeze({ on: true, name: "", strength: 0.8 }),
});

const W_MIN = 0.1;
const W_MAX = 10.0;
const DEADZONE = 0.2;
const ROLL_MIN = 0.15;
const DIRECTION = { front: "from front", back: "from behind", pos: "from left", neg: "from right" };
const ELEVATION = [ // [bound, words, rule, band], first match from the top
  [0.7, "directly above, from above, aerial view", "gt", "above"],
  [0.2, "high angle, from above", "gt", "high"],
  [-0.2, "eye-level", "ge", "eye"],
  [-0.7, "low angle, from below", "ge", "low"],
  [-1.0, "directly below", "any", "below"],
];
const DISTANCE = [ // [name, lower, upper, words, closer_is_stronger]
  ["ecu", 0.7, 1.0, "extreme close-up", true],
  ["cu", 0.2, 0.7, "close-up", true],
  ["medium", -0.2, 0.2, "medium shot", false],
  ["full", -0.7, -0.2, "full body", false],
  ["wide", -1.0, -0.7, "wide shot", false],
];
const NAME_38 = /(?<!\d)3[._-]?8b/i; // studio_choices._NAME_38
const NUMBER_TEXT = /^\s*[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?\s*$/i; // studio_logic.js's

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const clamp = (value, lo, hi) => Math.max(lo, Math.min(hi, value));
const num = (value, fallback = 0) => (typeof value === "number" && Number.isFinite(value) ? value : fallback);

/** studio_state._float: a number (or a number's text) clamped to lo..hi; a bool, any other value or a non-finite one is `fallback`. */
function floatIn(value, fallback, lo, hi) {
  const number = typeof value === "number" ? value : typeof value === "string" && NUMBER_TEXT.test(value) ? Number(value) : NaN;
  return Number.isFinite(number) ? clamp(number, lo, hi) : fallback;
}

/** `w` to two decimals, halves up, the same digits as studio_camera.weight_text (integer steps, no float formatting). */
export function weightText(w) {
  const micro = Math.floor(w * 1_000_000 + 0.5);
  const hundredths = Math.floor((micro + 5_000) / 10_000);
  return `${Math.floor(hundredths / 100)}.${String(hundredths % 100).padStart(2, "0")}`;
}

const rounded = (w) => Number(weightText(w));
const words = (text) => text.split(",").map((part) => part.trim()).filter(Boolean);

function elevationWords(elevation) {
  for (const [bound, text, rule, band] of ELEVATION) {
    if (rule === "any" || (rule === "gt" ? elevation > bound : elevation >= bound)) return [text, text === "eye-level", band];
  }
  return ["directly below", false, "below"];
}

/** The four direction shares of an azimuth (front, back, pos = from the left, neg = from the right), not yet normalized. */
function directionShares(azimuth) {
  const angle = azimuth * Math.PI;
  return { front: Math.max(0, Math.cos(angle)), back: Math.max(0, -Math.cos(angle)), pos: Math.max(0, Math.sin(angle)), neg: Math.max(0, -Math.sin(angle)) };
}

function distanceBand(distance) {
  for (const band of DISTANCE) {
    const [name, lower, , , closer] = band;
    if (name === "wide" || (closer ? distance > lower : distance >= lower)) return band;
  }
  return DISTANCE[DISTANCE.length - 1];
}

/** `[[word, weight], ...]` in output order; the weight is null with the card's "no weights" switch. */
export function cameraTagParts(camera) {
  const weighted = camera.weights !== false;
  const azimuth = num(camera.azimuth);
  const elevation = num(camera.elevation);
  const distance = num(camera.distance);
  const roll = num(camera.roll);
  const parts = [];
  const add = (text, weight) => {
    for (const word of words(text)) parts.push([word, weighted && weight !== null ? rounded(clamp(weight, W_MIN, W_MAX)) : null]);
  };

  const raw = directionShares(azimuth);
  const total = raw.front + raw.back + raw.pos + raw.neg || 1.0;
  const ratio = Object.fromEntries(Object.entries(raw).map(([key, value]) => [key, value / total]));
  if (weighted) {
    const gate = clamp((1.0 - Math.abs(elevation)) / 0.1, 0, 1);
    const budget = clamp(num(camera.w_azimuth, 5.0), W_MIN, W_MAX) * gate;
    for (const key of ["front", "back", "neg", "pos"]) {
      const weight = ratio[key] * budget;
      if (ratio[key] > 0 && weight >= DEADZONE) add(DIRECTION[key], weight);
    }
  } else if (Math.abs(elevation) < 1.0) {
    const order = ["front", "back", "pos", "neg"];
    let top = order[0];
    for (const key of order) if (ratio[key] > ratio[top]) top = key; // the first of equal ratios wins
    add(DIRECTION[top], null);
    for (const key of order) if (key !== top && ratio[key] >= 0.5) add(DIRECTION[key], null);
  }

  const [elevationText, eye] = elevationWords(elevation);
  const elevationWeight = Math.abs(elevation) * clamp(num(camera.w_elevation, 5.0), W_MIN, W_MAX);
  if (weighted ? elevationWeight >= DEADZONE : !eye) add(elevationText, elevationWeight);

  const [name, lower, upper, distanceText, closer] = distanceBand(distance);
  const frac = clamp((closer ? distance - lower : upper - distance) / (upper - lower), 0, 1);
  const distanceWeight = 1.0 + frac * Math.max(0, clamp(num(camera.w_distance, 5.0), W_MIN, W_MAX) - 1.0);
  if (weighted || name !== "medium") add(distanceText, distanceWeight);

  if (Math.abs(roll) >= ROLL_MIN) add("dutch angle", 1.0);
  return parts;
}

/**
 * The card's words for people (the widget's readout and the axis notes; JS only, no tag text): the strongest direction
 * (`front` / `back` / `pos` = from the left / `neg` = from the right, the first of equal ones), the height band
 * (`above` / `high` / `eye` / `low` / `below`) and the distance band (`ecu` / `cu` / `medium` / `full` / `wide`).
 */
export function cameraBands(camera) {
  const shares = directionShares(num(camera.azimuth));
  let direction = "front";
  for (const key of ["front", "back", "pos", "neg"]) if (shares[key] > shares[direction]) direction = key;
  return { direction, elevation: elevationWords(num(camera.elevation))[2], distance: distanceBand(num(camera.distance))[0] };
}

const format = (parts) => parts.map(([word, weight]) => (weight === null ? word : `(${word}:${weightText(weight)})`)).join(", ");

/** The card's tags as one prompt piece ending with a comma (the format the camera LoRA learned); "" for none. */
export function cameraTags(camera) {
  const text = format(cameraTagParts(camera));
  return text ? `${text},` : "";
}

function family(unet) {
  const lowered = String(unet || "").toLowerCase();
  return lowered.includes("moss") ? "moss" : lowered.includes("krea") ? "krea2" : "anima";
}

/** The card adds its tags: switched on and an Anima checkpoint (by name, as the prompt builders decide). */
export const cameraRuns = (camera, unet) => isObject(camera) && camera.on === true && family(unet) === "anima";

/** `prompt` with the card's tags in front of it or after it; words the prompt already holds are not added again. */
export function withCamera(prompt, camera, unet) {
  if (!cameraRuns(camera, unet)) return prompt;
  const have = promptTags(prompt || "");
  const parts = cameraTagParts(camera).filter(([word]) => !have.has(word.toLowerCase()));
  if (!parts.length) return prompt;
  const text = `${format(parts)},`;
  if (!prompt) return text;
  if (camera.position === "back") {
    const base = prompt.trimEnd();
    return `${base}${base.endsWith(",") ? " " : ", "}${text}`;
  }
  return `${text} ${prompt}`;
}

/**
 * The card's camera LoRA as `{name, strength}`, or null (switched off, no file, already tagged or listed, or a 3.8B
 * checkpoint: the LoRA was trained on Anima 2.9B). studio_logic.js writes the `<lora:name:strength>` tag
 * (studio_camera.camera_lora_tag's text).
 */
export function cameraLora(camera, unet, tagged) {
  if (!cameraRuns(camera, unet)) return null;
  const lora = isObject(camera.lora) ? camera.lora : {};
  const name = String(lora.name || "");
  const has = tagged instanceof Set ? tagged.has(name) : Array.from(tagged || []).includes(name);
  if (lora.on !== true || !name || has || NAME_38.test(String(unet || ""))) return null;
  return { name, strength: num(lora.strength, 0.8) };
}

/** studio_camera.normalize_camera: a complete, clean camera section (unknown keys dropped, every value in range). */
export function normalizeCamera(raw) {
  const value = isObject(raw) ? raw : {};
  const d = CAMERA_DEFAULT;
  const lora = isObject(value.lora) ? value.lora : {};
  const bool = (v, fallback) => (typeof v === "boolean" ? v : fallback);
  const out = { on: bool(value.on, d.on) };
  for (const key of ["azimuth", "elevation", "distance", "roll"]) out[key] = floatIn(value[key], d[key], -1, 1);
  out.weights = bool(value.weights, d.weights);
  for (const key of ["w_azimuth", "w_elevation", "w_distance"]) out[key] = floatIn(value[key], d[key], W_MIN, W_MAX);
  out.position = CAMERA_POSITIONS.includes(value.position) ? value.position : d.position;
  out.lora = {
    on: bool(lora.on, d.lora.on),
    name: typeof lora.name === "string" ? lora.name : d.lora.name,
    strength: floatIn(lora.strength, d.lora.strength, -10, 10),
  };
  return out;
}
