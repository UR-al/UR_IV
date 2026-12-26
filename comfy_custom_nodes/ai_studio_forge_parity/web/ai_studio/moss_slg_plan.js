// Anima studio: MOSS-Image's skip-layer guidance settings (pack 1.31.0). Pure ES module, the twin of studio_moss_slg.py
// (golden cases: moss_slg_normalize). OpenMOSS's guide names two variants, one instead of the other: "uncond" leaves the
// blocks out of the negative's pass (recommended, block 22), "standard" adds a pass of its own (scale 3, 0.01-1.0).
// `moss_layer_skip` in the panel's state is the switch of either one.

export const MOSS_SKIP_LAYERS = Object.freeze([22, 24, 26]);
export const MOSS_SLG_MODES = Object.freeze(["uncond", "standard"]);
export const MOSS_SLG_SCALE_MAX = 10;
export const MOSS_SLG_DEFAULT = Object.freeze({ mode: "uncond", layers: Object.freeze([22]), scale: 3, start: 0.01, end: 1 });

/** The X/Y/Z axes' values, as studio_moss_slg.py SKIP_AXIS_VALUES and SLG_MODE_LABELS have them (golden `axis_values`). */
export const SKIP_AXIS_VALUES = Object.freeze(["끔", "22", "24", "26", "22+24", "22+26", "24+26", "22+24+26"]);
export const SLG_MODE_LABELS = Object.freeze({ uncond: "네거티브 스킵", standard: "표준 SLG" });

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

function number(value, fallback, high) {
  const given = typeof value === "number" || (typeof value === "string" && value.trim() !== "");
  const read = given ? Number(value) : NaN;
  return Number.isFinite(read) ? Math.min(high, Math.max(0, read)) : fallback;
}

/** studio_moss_slg.normalize_moss_slg: known layers in order (none = the default one), a window whose start comes first. */
export function normalizeMossSlg(value) {
  const raw = isObject(value) ? value : {};
  const named = Array.isArray(raw.layers) ? raw.layers : [];
  const layers = MOSS_SKIP_LAYERS.filter((layer) => named.includes(layer));
  const [start, end] = ["start", "end"].map((key) => number(raw[key], MOSS_SLG_DEFAULT[key], 1)).sort((a, b) => a - b);
  return {
    mode: MOSS_SLG_MODES.includes(raw.mode) ? raw.mode : MOSS_SLG_DEFAULT.mode,
    layers: layers.length ? layers : [...MOSS_SLG_DEFAULT.layers],
    scale: number(raw.scale, MOSS_SLG_DEFAULT.scale, MOSS_SLG_SCALE_MAX),
    start,
    end,
  };
}

/** AIStudioMossStream's inputs. */
export function mossSlgInputs(value) {
  const { mode, layers, scale, start, end } = normalizeMossSlg(value);
  return { skip_layers: layers.join(", "), slg_mode: mode, slg_scale: scale, slg_start: start, slg_end: end };
}

/**
 * A press of one layer's button. A lit button is a layer the run skips, so none is lit while the switch is off: a press
 * then starts with that layer alone, and taking the last one away switches the skip off (the layer stays remembered).
 */
export function toggleSkipLayer(on, layers, layer) {
  if (!on) return { on: true, layers: [layer] };
  const next = MOSS_SKIP_LAYERS.filter((known) => layers.includes(known) !== (known === layer));
  return next.length ? { on: true, layers: next } : { on: false, layers: [...layers] };
}
