// Anima studio: the Routed LoRA card (pack 1.28.0) -> final per-file coefficients and the `<lora:...:rc=1:...>` tag.
// Pure ES module (no DOM): studio_logic.js and the card read it. The twin of studio_routed.py and of
// routed_lokr_weights.cap_weights / resolve_weights; the golden cases (routed_plan, routed_normalize, effective_prompt)
// bind both to the same floats and text, so the order of operations is Python's, line for line:
//
// 1. per file that is switched on and has meta.triggers: resolveWeights (the cap l2 <= limit inside the file only with
//    cap "auto"); a file that resolves to off, or has strength 0, is dropped here;
// 2. parents: of the files left, one whose run is in another left file's meta.parents is skipped;
// 3. siblings (files sharing a parent), in file order among the files left: the second and later get shared 0 (an
//    approximation, said in the file's note); one left with no expert is dropped;
// 4. cap "auto": when sqrt(sum (S * a)^2) > limit over the files, every file strength S is scaled by limit / that.
// limit is the card's cap (0.1..2, default 1; with 1 the numbers are the same as before it was adjustable).
//
// Squares are s * s and sums run left to right on both sides (studio_routed._sum / routed_lokr_weights._sum), so
// Python 3.11, 3.13 and JS give the same floats (12-12 ruling: no ** 2, no compensated builtin sum()).
// Numbers are written as Python's f"{v:g}" / f"{v:.3g}" (formatG below, exact: ties round half to even).
// addRoutedFile / refreshMeta / fillFromRows are the card's own edits (JS only, no Python twin).
//
// Self-contained on purpose: studio_logic.js imports this module, so nothing here imports studio_logic.js back.

export const MAX_FILES = 8;
export const ROUTED_DEFAULT = Object.freeze({ on: false, cap: "auto", limit: 1.0, files: Object.freeze([]) });
export const LIMIT_MIN = 0.1; // studio_routed._LIMIT_MIN
export const SIBLING_NOTE = "공통이 두 번 걸리지 않게 공통 0 (근사)"; // studio_routed.SIBLING_NOTE
export const INCLUDED_NOTE = "이미 포함된 파일이에요";
export const SAME_FILE_NOTE = "이미 카드에 있는 파일이에요";
export const FULL_NOTE = `파일은 ${MAX_FILES}개까지예요`;
export const NOT_ROUTED_NOTE = "routed 파일이 아니에요";
export const parentNote = (runs) => `${runs.join(", ")} 작가는 이 파일의 부모로 쓰여요`;

const MAX = 2.0;
const NORM_MODES = ["l2", "off"]; // the card's two; routed_lokr_weights also has "l1", which the card never asks for
const SHARED_MODES = ["auto", "fixed_1", "manual"];
const RUN_SUFFIX = /-\p{Nd}{6}(?=\n?$)/u; // Python's r"-\d{6}$": a Unicode digit, and `$` also before a last "\n"
// Python's str.strip() / float() whitespace (str.isspace), which differs from JS trim() (\x1c-\x1f, \x85, no U+FEFF)
const PY_SPACE = "\\t\\n\\x0b\\x0c\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
const PY_EDGES = new RegExp(`^[${PY_SPACE}]+|[${PY_SPACE}]+$`, "g");
// Python's float() text (digit groups may hold single "_"); inf / nan parse there too but are not finite, so null here
const FLOAT_TEXT = /^[+-]?(?:\d(?:_?\d)*(?:\.(?:\d(?:_?\d)*)?)?|\.\d(?:_?\d)*)(?:[eE][+-]?\d(?:_?\d)*)?$/;
const T27 = 134217729.0; // 2 ** 27 + 1, the Veltkamp-Dekker split

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
export const pyStrip = (text) => String(text).replace(PY_EDGES, "");

/** studio_routed.run_of: the run a file belongs to, its name without the trailing `-NNNNNN` epoch/step number. */
export function runOf(name) {
  return (name ? String(name) : "").replace(RUN_SUFFIX, "");
}

const LORA_EXTENSIONS = [".safetensors", ".ckpt", ".pt", ".bin", ".pth"];

/**
 * studio_routed.run_key: the run a `<lora:...>` tag name means, as the stack resolves it: a backslash as "/", only the
 * part after the last "/", a LoRA extension dropped, the epoch number dropped, lower case.
 */
/**
 * The stem of a picked name: a list entry or a stem as the LoRA window hands it (lora_rows keeps stems). Only a LoRA file
 * extension is dropped, unlike studio_logic.fileStem (made for list entries), which would cut a stem's "2.9b" at its dot.
 */
export function loraStem(name) {
  const text = String(name ?? "").replace(/\\/g, "/").split("/").pop();
  const extension = LORA_EXTENSIONS.find((ext) => text.toLowerCase().endsWith(ext));
  return extension ? text.slice(0, -extension.length) : text;
}

export function runKey(name) {
  let text = pyStrip(pyStrip(name ? String(name) : "").replace(/\\/g, "/").split("/").pop()).toLowerCase();
  const extension = LORA_EXTENSIONS.find((ext) => text.endsWith(ext));
  if (extension) text = text.slice(0, -extension.length);
  return runOf(text);
}

/** studio_routed._num: a finite number (or a number's text, as Python's float() reads it), else null; a bool is null. */
function num(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  const text = pyStrip(value);
  if (!FLOAT_TEXT.test(text)) return null;
  const number = Number(text.replace(/_/g, ""));
  return Number.isFinite(number) ? number : null;
}

const strings = (value) => (Array.isArray(value) ? value.filter((item) => typeof item === "string") : []);

/** studio_routed._normalize_file: a clean file slot, or null (not an object, no name). */
function normalizeFile(raw) {
  if (!isObject(raw)) return null;
  if (typeof raw.name !== "string" || !pyStrip(raw.name)) return null;
  const name = pyStrip(raw.name);
  const metaIn = isObject(raw.meta) ? raw.meta : {};
  const triggers = strings(metaIn.triggers);
  const run = metaIn.run;
  const meta = {
    triggers,
    labels: strings(metaIn.labels),
    strip_trigger: metaIn.strip_trigger !== false,
    run: typeof run === "string" && run ? run : runOf(name),
    parents: strings(metaIn.parents),
  };
  const strength = num(raw.strength);
  const shared = num(raw.shared);
  const artists = [];
  if (isObject(raw.artists)) {
    for (const [trigger, value] of Object.entries(raw.artists)) {
      const number = num(value);
      if (triggers.includes(trigger) && number !== null && number > 0) artists.push([trigger, Math.min(MAX, number)]);
    }
  }
  return {
    on: raw.on !== false,
    name,
    strength: strength === null ? 1.0 : Math.max(0.0, Math.min(MAX, strength)),
    shared: shared === null ? "auto" : Math.max(0.0, Math.min(MAX, shared)),
    artists: Object.fromEntries(artists),
    meta,
  };
}

/** studio_routed.normalize_routed: the card state with unknown keys, bad values, unknown artists and files past the 8th dropped. */
export function normalizeRouted(raw) {
  if (!isObject(raw)) return { on: false, cap: "auto", limit: 1.0, files: [] };
  const files = Array.isArray(raw.files) ? raw.files.map(normalizeFile).filter((file) => file !== null) : [];
  const limit = num(raw.limit);
  return {
    on: raw.on === true, cap: raw.cap === "off" ? "off" : "auto",
    limit: limit === null ? 1.0 : Math.max(LIMIT_MIN, Math.min(MAX, limit)), files: files.slice(0, MAX_FILES),
  };
}

// ----------------------------------------------------------------------------------- routed_lokr_weights, ported

/** The exponent e of frexp(x) (x = m * 2^e, 0.5 <= m < 1) for a positive finite x. */
function frexpExponent(x) {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, x);
  const biased = (view.getUint32(0) >>> 20) & 0x7ff;
  return biased === 0 ? frexpExponent(x * 2 ** 64) - 64 : biased - 1022; // a subnormal: made normal first
}

/**
 * CPython 3.11's math.hypot (mathmodule.c vector_norm): lossless power-of-two scaling, Veltkamp-Dekker squaring,
 * compensated sums and one differential correction of the square root. Math.hypot rounds differently.
 */
export function pyHypot(values) {
  const vec = values.map((value) => Math.abs(value));
  let max = 0.0;
  let foundNan = false;
  for (const x of vec) {
    foundNan = foundNan || Number.isNaN(x);
    if (x > max) max = x;
  }
  if (max === Infinity) return max;
  if (foundNan) return NaN;
  if (max === 0.0 || vec.length <= 1) return max;
  const maxExponent = frexpExponent(max);
  if (maxExponent < -1023) { // 2 ** -maxExponent would overflow: divide by max instead (CPython's other branch)
    let csum = 1.0;
    let frac = 0.0;
    for (let x of vec) {
      x /= max;
      x *= x;
      const old = csum;
      csum += x;
      frac += (old - csum) + x;
    }
    return max * Math.sqrt(csum - 1.0 + frac);
  }
  const scale = 2 ** -maxExponent;
  let csum = 1.0;
  let frac1 = 0.0;
  let frac2 = 0.0;
  let frac3 = 0.0;
  let x;
  let t;
  let hi;
  let lo;
  let old;
  for (const value of vec) {
    x = value * scale;
    t = x * T27;
    hi = t - (t - x);
    lo = x - hi;
    x = hi * hi;
    old = csum;
    csum += x;
    frac1 += (old - csum) + x;
    x = 2.0 * hi * lo;
    old = csum;
    csum += x;
    frac2 += (old - csum) + x;
    frac3 += lo * lo;
  }
  const h = Math.sqrt(csum - 1.0 + (frac1 + frac2 + frac3));
  x = h;
  t = x * T27;
  hi = t - (t - x);
  lo = x - hi;
  x = -hi * hi;
  old = csum;
  csum += x;
  frac1 += (old - csum) + x;
  x = -2.0 * hi * lo;
  old = csum;
  csum += x;
  frac2 += (old - csum) + x;
  x = -lo * lo;
  old = csum;
  csum += x;
  frac3 += (old - csum) + x;
  x = csum - 1.0 + (frac1 + frac2 + frac3);
  return (h + x / (2.0 * h)) / scale;
}

/** studio_routed._sum / routed_lokr_weights._sum: left to right, no compensation. */
const pySum = (values) => values.reduce((total, value) => total + value, 0);

function checkMode(value, choices, name) {
  const mode = String(value);
  if (!choices.includes(mode)) throw new Error(`${name} must be one of ${choices.join(", ")} (got ${JSON.stringify(value)})`);
  return mode;
}

/**
 * routed_lokr_weights.cap_weights: `[[[expert, c], ...], capped]`, the positive weights scaled down to normLimit when
 * their l2 norm is over it ("off": as written). The norm is taken in units of the largest weight, as Python does.
 */
export function capWeights(weights, normMode = "l2", normLimit = 1.0) {
  const mode = checkMode(normMode, NORM_MODES, "norm_mode");
  const limit = Number(normLimit);
  if (!Number.isFinite(limit) || limit <= 0) throw new Error(`norm_limit must be a number above 0 (got ${normLimit})`);
  const positive = weights.map(([e, w]) => [Math.trunc(Number(e)), Number(w)]).filter(([, w]) => Number.isFinite(w) && w > 0);
  if (mode === "off" || !positive.length) return [positive, false];
  let peak = positive[0][1];
  for (const [, w] of positive) if (w > peak) peak = w;
  const unit = positive.map(([, w]) => w / peak);
  const unitNorm = pyHypot(unit);
  if (peak * unitNorm <= limit) return [positive, false];
  return [positive.map(([e], i) => [e, (limit * unit[i]) / unitNorm]), true];
}

/** routed_lokr_weights.resolve_weights: `{coefs, shared, magnitudeFactor, capped}` for `[[expert, w], ...]` as written. */
export function resolveWeights(weights, { matched, normMode = "l2", normLimit = 1.0, sharedMode = "auto", sharedStrength = 1.0 }) {
  const [coefs, capped] = capWeights(weights, normMode, normLimit);
  const total = pySum(coefs.map(([, c]) => c));
  const mode = checkMode(sharedMode, SHARED_MODES, "shared_mode");
  let shared;
  if (mode === "fixed_1") {
    shared = 1.0;
  } else if (mode === "manual") {
    shared = Number(sharedStrength);
    if (!Number.isFinite(shared) || shared < 0) throw new Error(`shared_strength must be 0 or more (got ${sharedStrength})`);
  } else if (!matched) {
    shared = 1.0; // no trigger: shared adapter only, as trained
  } else if (!coefs.length) {
    shared = 0.0; // (@A:0): the LoRA is off
  } else {
    shared = Math.min(1.0, total);
  }
  return { coefs, shared, magnitudeFactor: 1.0 / Math.max(1.0, total), capped };
}

const resolvedOff = (resolved) => !resolved.coefs.length && resolved.shared === 0.0;

// ----------------------------------------------------------------------------------- the card's plan

function family(unet) {
  const lowered = String(unet || "").toLowerCase();
  return lowered.includes("moss") ? "moss" : lowered.includes("krea") ? "krea2" : "anima";
}

/**
 * studio_routed.routed_plan: one plan per file the card applies, `[]` for a card that is off or a non-Anima checkpoint.
 * A plan is `{name, run, strength, shared, magnitudeFactor, coefs: [[expert, c], ...], labels, triggers, stripTrigger, note}`.
 */
export function routedPlan(routed, unet) {
  const card = normalizeRouted(routed);
  if (!card.on || family(unet) !== "anima") return [];
  const auto = card.cap === "auto";
  const limit = card.limit;
  const files = card.files.filter((f) => f.on && f.meta.triggers.length);

  const resolvedFiles = [];
  for (const f of files) {
    const triggers = f.meta.triggers;
    const weights = Object.entries(f.artists).map(([t, w]) => [triggers.indexOf(t), w]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const manual = f.shared !== "auto";
    const resolved = resolveWeights(weights, {
      matched: weights.length > 0, normMode: auto ? "l2" : "off", normLimit: limit,
      sharedMode: manual ? "manual" : "auto", sharedStrength: manual ? f.shared : 1.0,
    });
    if (!resolvedOff(resolved) && f.strength > 0) resolvedFiles.push([f, resolved]);
  }
  const childParents = new Set(resolvedFiles.flatMap(([f]) => f.meta.parents));

  const entries = [];
  const seenParents = new Set();
  for (const [f, resolved] of resolvedFiles) {
    const parents = new Set(f.meta.parents);
    if (childParents.has(f.meta.run)) continue;
    let shared = resolved.shared;
    let note = "";
    if (parents.size) {
      if ([...parents].some((parent) => seenParents.has(parent))) {
        shared = 0.0;
        note = SIBLING_NOTE;
      }
      for (const parent of parents) seenParents.add(parent);
    }
    if (!resolved.coefs.length && shared === 0.0) continue;
    entries.push([f, resolved, shared, note]);
  }

  let scale = 1.0;
  if (auto && entries.length) {
    const norm = Math.sqrt(pySum(entries.map(([f, , shared]) => {
      const s = f.strength * shared;
      return s * s;
    })));
    if (norm > limit) scale = limit / norm;
  }
  return entries.map(([f, resolved, shared, note]) => ({
    name: f.name,
    run: f.meta.run,
    strength: f.strength * scale,
    shared,
    magnitudeFactor: resolved.magnitudeFactor,
    coefs: resolved.coefs.map(([e, c]) => [e, c]),
    labels: [...f.meta.labels],
    triggers: [...f.meta.triggers],
    stripTrigger: f.meta.strip_trigger,
    note,
  }));
}

// ----------------------------------------------------------------------------------- text

/** The exact decimal digits of a positive finite double: `[digits, point]` with value = digits * 10^-point. */
function exactDigits(value) {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, value);
  const high = view.getUint32(0);
  const biased = (high >>> 20) & 0x7ff;
  let mantissa = (BigInt(high & 0xfffff) << 32n) | BigInt(view.getUint32(4));
  let exp2 = -1074;
  if (biased !== 0) {
    mantissa |= 1n << 52n;
    exp2 = biased - 1075;
  }
  if (exp2 >= 0) return [(mantissa << BigInt(exp2)).toString(), 0];
  return [(mantissa * 5n ** BigInt(-exp2)).toString(), -exp2];
}

/**
 * Python's `f"{v:.{precision}g}"` (`:g` = 6 significant digits): correctly rounded with ties to even, trailing zeros
 * dropped, the exponent form below 1e-4 or from 10^precision. toExponential / toFixed round ties up, so the digits are
 * rounded here from the double's exact value.
 */
export function formatG(value, precision = 6) {
  const v = Number(value);
  if (!Number.isFinite(v)) return Number.isNaN(v) ? "nan" : v > 0 ? "inf" : "-inf";
  if (v === 0) return Object.is(v, -0) ? "-0" : "0";
  const p = Math.max(1, precision);
  const sign = v < 0 ? "-" : "";
  const [digits, point] = exactDigits(Math.abs(v));
  let exp = digits.length - 1 - point;
  let kept = BigInt(digits.slice(0, p).padEnd(p, "0"));
  const rest = digits.slice(p);
  if (rest && (rest[0] > "5" || (rest[0] === "5" && (/[1-9]/.test(rest.slice(1)) || kept % 2n === 1n)))) kept += 1n;
  let text = kept.toString();
  if (text.length > p) {
    text = text.slice(0, p);
    exp += 1;
  }
  const dropZeros = (s) => (s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s);
  if (exp < -4 || exp >= p) {
    const mantissa = dropZeros(`${text[0]}.${text.slice(1)}`);
    return `${sign}${mantissa}e${exp < 0 ? "-" : "+"}${String(Math.abs(exp)).padStart(2, "0")}`;
  }
  const fixed = exp < 0 ? `0.${"0".repeat(-exp - 1)}${text}` : `${text.slice(0, exp + 1)}.${text.slice(exp + 1)}`;
  return `${sign}${dropZeros(fixed)}`;
}

/** studio_routed.routed_lora_tag: `<lora:NAME:S:rc=1:sh=a:mf=m:eK=c...>`. */
export function routedLoraTag(plan) {
  const experts = plan.coefs.map(([k, c]) => `:e${k}=${formatG(c)}`).join("");
  return `<lora:${plan.name}:${formatG(plan.strength)}:rc=1:sh=${formatG(plan.shared)}:mf=${formatG(plan.magnitudeFactor)}${experts}>`;
}

/** studio_routed.packed_triggers: the switched-on artists' triggers of files that keep them in the prompt (strip_trigger false). */
export function packedTriggers(plans) {
  const out = [];
  for (const plan of plans) {
    if (plan.stripTrigger) continue;
    for (const [k] of plan.coefs) {
      if (k >= 0 && k < plan.triggers.length && !out.includes(plan.triggers[k])) out.push(plan.triggers[k]);
    }
  }
  return out;
}

/**
 * studio_routed.card_runs_for: the runs whose LoRA rows and typed `<lora:...>` tags leave the prompt while the card runs
 * (a Set): every switched-on card file with a meta, applied or not (a parent the plan skips, a file that resolves off),
 * and the runs it was appended onto; empty for a card that is off or a non-Anima checkpoint.
 */
export function cardRunsFor(routed, unet) {
  const card = normalizeRouted(routed);
  const runs = new Set();
  if (!card.on || family(unet) !== "anima") return runs;
  for (const f of card.files) {
    if (!f.on || !f.meta.triggers.length) continue;
    runs.add(f.meta.run);
    for (const parent of f.meta.parents) runs.add(parent);
  }
  return runs;
}

function label(plan, k) {
  if (k >= 0 && k < plan.labels.length) return plan.labels[k];
  return k >= 0 && k < plan.triggers.length ? plan.triggers[k] : `e${k}`;
}

/** studio_routed.routed_infotext: the card's "실제 적용" line, the same text as the `Routed` infotext key (unquoted). */
export function routedSummary(plans) {
  return plans.map((plan) => {
    const parts = [...plan.coefs.map(([k, c]) => `${label(plan, k)} ${formatG(c, 3)}`), `shared ${formatG(plan.shared, 3)}`];
    return `${plan.name}: ${parts.join(", ")}${plan.note ? ` (${plan.note})` : ""}`;
  }).join(" | ");
}

const ANY_LORA_TAG = /<lora:([^:>]*)[^>]*>/g;

/** studio_state._without_card_run_tags: `prompt` without the hand-written `<lora:...>` tags of a run the card applies. */
export function withoutCardRunTags(prompt, runs) {
  let removed = false;
  const keys = new Set([...runs].map(runKey));
  const out = prompt.replace(ANY_LORA_TAG, (tag, name) => {
    if (!keys.has(runKey(name))) return tag;
    removed = true;
    return "";
  });
  return removed ? pyStrip(out.replace(/ {2,}/g, " ")) : prompt;
}

/** studio_state._with_packed_triggers: the packed files' triggers in front of the prompt, those already comma tokens of it left out. */
export function withPackedTriggers(prompt, triggers) {
  const have = new Set(prompt.split(",").map(pyStrip));
  const added = triggers.filter((trigger) => !have.has(trigger));
  if (!added.length) return prompt;
  return added.join(", ") + (prompt ? `, ${prompt}` : "");
}

// ----------------------------------------------------------------------------------- the card's edits (JS only)

/** The file meta a slot keeps from a `/loras/routed` answer. */
function slotMeta(meta) {
  const value = isObject(meta) ? meta : {};
  return { triggers: value.triggers, labels: value.labels, strip_trigger: value.strip_trigger, run: value.run, parents: value.parents };
}

const isRoutedMeta = (meta) => isObject(meta) && strings(meta.triggers).length > 0;

/**
 * The card with the file `name` (its `/loras/routed` answer `meta`) added: `{routed, note}`.
 * - a meta without triggers (an error answer, not routed): unchanged, NOT_ROUTED_NOTE;
 * - the same name already in the card: unchanged, SAME_FILE_NOTE;
 * - a file already in the card was appended onto this file's run (its parents hold it): unchanged, INCLUDED_NOTE;
 * - slots of the same run (another epoch) or of a run this file was appended onto (its parents): those slots become one
 *   slot of this file at the first one's place, with its switch, strength and shared setting, and the artists of all of
 *   them moved by trigger (the first one's value wins); a parent merge says parentNote;
 * - else the file is added at the end, switched on, strength 1, shared auto, no artist (shared only); a full card
 *   (MAX_FILES) is unchanged, FULL_NOTE.
 */
export function addRoutedFile(routed, name, meta) {
  const card = normalizeRouted(routed);
  const file = normalizeFile({ on: true, name, strength: 1.0, shared: "auto", artists: {}, meta: slotMeta(meta) });
  if (file === null || !isRoutedMeta(meta)) return { routed: card, note: NOT_ROUTED_NOTE };
  const files = card.files;
  if (files.some((f) => f.name === file.name)) return { routed: card, note: SAME_FILE_NOTE };
  if (files.some((f) => f.meta.parents.includes(file.meta.run))) return { routed: card, note: INCLUDED_NOTE };
  const replaced = files.filter((f) => f.meta.run === file.meta.run || file.meta.parents.includes(f.meta.run));
  if (replaced.length) {
    const [first] = replaced;
    const artists = new Map();
    for (const f of replaced) {
      for (const [trigger, weight] of Object.entries(f.artists)) if (!artists.has(trigger)) artists.set(trigger, weight);
    }
    // normalizeFile keeps only the artists whose trigger the new file has
    const merged = normalizeFile({ ...file, on: first.on, strength: first.strength, shared: first.shared, artists: Object.fromEntries(artists) });
    const out = [];
    for (const f of files) {
      if (f === first) out.push(merged);
      else if (!replaced.includes(f)) out.push(f);
    }
    const parents = [...new Set(replaced.filter((f) => f.meta.run !== file.meta.run).map((f) => f.meta.run))];
    return { routed: { ...card, files: out }, note: parents.length ? parentNote(parents) : "" };
  }
  if (files.length >= MAX_FILES) return { routed: card, note: FULL_NOTE };
  return { routed: { ...card, files: [...files, file] }, note: "" };
}

/**
 * The slot `file` with a fresh `/loras/routed` answer: its meta replaced and its artists kept by trigger name (an
 * artist the file no longer has is dropped). An answer without triggers (an error, not routed) leaves the slot as it is.
 */
export function refreshMeta(file, meta) {
  const current = normalizeFile(file);
  if (current === null || !isRoutedMeta(meta)) return current;
  return normalizeFile({ ...current, meta: slotMeta(meta) });
}

/**
 * The card filled from the LoRA rows when it holds no file yet (the first time it is switched on): each switched-on row
 * whose `metas` answer (a Map or an object by row name) is a routed file goes in through addRoutedFile, at the row's
 * strength, with no artist (shared only). A row at strength 0 or below stays a LoRA row (12-12 ruling R5: the card would
 * clip it to 0 and then take the row out of the run). The rows themselves are left alone; a card that has files is
 * returned as it is.
 */
export function fillFromRows(routed, rows, metas) {
  let card = normalizeRouted(routed);
  if (card.files.length) return card;
  const metaOf = (name) => (metas instanceof Map ? metas.get(name) : isObject(metas) && Object.hasOwn(metas, name) ? metas[name] : undefined);
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!isObject(row) || row.on === false || typeof row.name !== "string") continue;
    const strength = num(row.strength);
    if (strength !== null && strength <= 0) continue;
    const name = pyStrip(row.name);
    const had = card.files.some((f) => f.name === name);
    const { routed: next } = addRoutedFile(card, row.name, metaOf(row.name));
    if (had || !next.files.some((f) => f.name === name)) continue; // refused (not routed, already included, full)
    card = { ...next, files: next.files.map((f) => (f.name === name ? normalizeFile({ ...f, strength: row.strength }) : f)) };
  }
  return card;
}
