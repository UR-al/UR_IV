// Shared by the reference card and the queued prompt. Pair prompt rules mirror studio_reference_pair.py. The plan here is
// Anima's SnapRef; MOSS's is moss_reference_plan.js, with the same pictures.
// V3 reads one picture per character. Keep the stitched recipe for workflows that select a pre-V3 adapter.

export const REFERENCE_CHARACTERS = Object.freeze(["one", "two"]); // 1인 / 2인
export const PAIR_KINDS = Object.freeze(["girl", "boy", "other"]);
export const PAIR_TEXT_MAX = 200; // studio_reference_pair.PAIR_TEXT_MAX
export const STYLE_SLOTS = Object.freeze([1, 2, 3]);
export const DEFAULT_PAIR = Object.freeze({ left_text: "", right_text: "", left_kind: "girl", right_kind: "girl", count_tag: false });

const SNAPREF_FILE = /snapref|anima_ref_kv/i;
const REMAPPED_COPY = /__\d+b\.[^.]+$/i; // reference_layout.py's run-time copies
const EDGE = /^[ \t\r\n,]+|[ \t\r\n,]+$/g;
const TOKEN_EDGE = /^[ \t\r\n]+|[ \t\r\n]+$/g;
const TOKEN_SPLIT = /[,\r\n]/; // a prompt's tags: comma or line separated
const WRAPPED = /^\((.*?)(?::[-+]?(?:\d+\.?\d*|\.\d+))?\)$/; // (tag) / (tag:1.2)
const SOLO_TAG = "solo";
const NOUNS = Object.freeze({ girl: "girl", boy: "boy", other: "person" });
const COUNT_ORDER = ["boy", "girl", "other"]; // danbooru's order: 1boy, 1girl

const baseName = (entry) => String(entry || "").replace(/\\/g, "/").split("/").pop();
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/** One side's description as it joins: one line, without its edges, at most PAIR_TEXT_MAX characters (code points). */
export function pairText(value) {
  if (typeof value !== "string") return "";
  const text = value.replace(/[\r\n]+/g, " ").replace(EDGE, "");
  return Array.from(text).slice(0, PAIR_TEXT_MAX).join("").replace(EDGE, "");
}

export const pairKind = (value) => (PAIR_KINDS.includes(value) ? value : PAIR_KINDS[0]);

/** studio_state's `pair` section: known keys only, texts one line, kinds and count_tag of their kind. */
export function normalizePair(raw) {
  const value = isObject(raw) ? raw : {};
  return {
    left_text: typeof value.left_text === "string" ? pairText(value.left_text) : DEFAULT_PAIR.left_text,
    right_text: typeof value.right_text === "string" ? pairText(value.right_text) : DEFAULT_PAIR.right_text,
    left_kind: pairKind(value.left_kind),
    right_kind: pairKind(value.right_kind),
    count_tag: typeof value.count_tag === "boolean" ? value.count_tag : DEFAULT_PAIR.count_tag,
  };
}

/** The danbooru count tags of the two people: boys first, then girls, then others (`1boy, 1girl`, `2girls`). */
export function countTag(leftKind, rightKind) {
  const kinds = [pairKind(leftKind), pairKind(rightKind)];
  return COUNT_ORDER.map((kind) => {
    const number = kinds.filter((item) => item === kind).length;
    return number === 0 ? "" : number === 1 ? `1${kind}` : `${number}${kind}s`;
  }).filter(Boolean).join(", ");
}

/**
 * studio_reference_pair.prompt_tags: the prompt's tags as the count tag check compares them (split on commas and lines,
 * edges off, a plain `(tag)` or `(tag:1.2)` unwrapped, lower case).
 */
export function promptTags(prompt) {
  return new Set(String(prompt).split(TOKEN_SPLIT).map((raw) => {
    const token = raw.replace(TOKEN_EDGE, "");
    const wrapped = WRAPPED.exec(token);
    return (wrapped ? wrapped[1].replace(TOKEN_EDGE, "") : token).toLowerCase();
  }));
}

/** studio_reference_pair.missing_count_tag: the count tag parts the prompt lacks, in the tag's order ("" = none). */
export function missingCountTag(prompt, leftKind, rightKind) {
  const tags = promptTags(prompt);
  return countTag(leftKind, rightKind).split(", ").filter((part) => !tags.has(part)).join(", ");
}

/** Does the prompt keep a `solo` tag? A 2인 run gives the count instead (the card's hint; the words stay the user's). */
export const hasSoloTag = (prompt) => promptTags(prompt).has(SOLO_TAG);

const twoCharacters = (reference) => reference.characters === "two";
/** The SnapRef mode a run of `family` has: MOSS keeps its own (pack 1.32.0). */
const modeOf = (reference, family) => (family === "moss" ? reference.moss : reference.snapref)?.mode;
export const isMix = (reference, family = "anima") => ["mix", "mix_cs"].includes(modeOf(reference, family));
export const styleOnly = (reference, family = "anima") => modeOf(reference, family) === "style_only";

/** The character pictures of the mode: 2인 = [left, right], 1인 = image, image_2, image_3. */
export const characterPictures = (reference) =>
  (twoCharacters(reference) ? [reference.image, reference.image_right] : [reference.image, reference.image_2, reference.image_3]);

export const hasCharacterPicture = (reference) => !styleOnly(reference) && characterPictures(reference).some(Boolean);

/** The art style pictures that are set, in slot order, with their weights. */
export const stylePictures = (reference) =>
  STYLE_SLOTS.map((slot) => ({ slot, image: reference[`style_image_${slot}`], weight: reference[`style_weight_${slot}`] }))
    .filter((picture) => picture.image);

/** The chooser uses release names. The Python node verifies the selected file's actual branch metadata. */
export const isAnimaSnapref = (file) => SNAPREF_FILE.test(baseName(file)) && !/moss/i.test(baseName(file)) && !REMAPPED_COPY.test(file);
export const supportsDuo = (file) => /(?:^|[_\-.])v3(?:[_\-.]|$)/i.test(baseName(file)) && !/moss/i.test(baseName(file));
export const supportsStyle = (file) => supportsDuo(file) || /v2s/i.test(baseName(file));
export const isLegacySnapref = (file) => /^(?:snapref[_\-.]?v[12]|anima_ref_kv)/i.test(baseName(file));

/** Prefer V3, then V2s. Within each release prefer BF16 to FP8. Never pick a generated layout copy. */
export function newestStyleFile(loras) {
  const files = (Array.isArray(loras) ? loras : []).filter((entry) => typeof entry === "string" && isAnimaSnapref(entry) && supportsStyle(entry));
  const fp8 = (entry) => Number(/fp8/i.test(baseName(entry)));
  const byName = (a, b) => { // SnapRef's key: the negated character codes of the lowercase file name
    const [x, y] = [baseName(a).toLowerCase(), baseName(b).toLowerCase()];
    for (let i = 0; i < Math.min(x.length, y.length); i += 1) if (x[i] !== y[i]) return y.charCodeAt(i) - x.charCodeAt(i);
    return x.length - y.length;
  };
  return files.sort((a, b) => Number(supportsDuo(b)) - Number(supportsDuo(a)) || fp8(a) - fp8(b) || byName(a, b))[0] || "";
}

export function defaultSnaprefFile(loras) {
  const newest = newestStyleFile(loras);
  return supportsDuo(newest) ? newest : "";
}

/**
 * What an Anima SnapRef run feeds. `path`: "character" | "style" | "mix" | "none"; `images`: the three picture roles' files
 * (reference_image, _2, _3; "" = not fed); `inputs`: what the run sets on anima_ref over the panel's settings; `file`: the
 * adapter file it reads; `emptySide`: in 2인 with one picture, "left" | "right".
 */
export function snaprefPlan(reference, loras) {
  const picked = reference.snapref.file || defaultSnaprefFile(loras);
  if (isMix(reference)) {
    // Same three LoadImage nodes, two strength controls shared by the two sides of SnapRef (Mix).
    const two = twoCharacters(reference);
    const { image, image_right: right, style_image_1: style, style_image_2: style2 } = reference;
    const images = two ? [image || right, image && right, style] : [image, style, style2];
    const inputs = { file: picked, two_characters: two, weight_2: reference.style_weight_1, multi_layout: "separate" };
    const hasWeight = reference.snapref.weight_1 > 0 || (inputs.weight_2 > 0 && images.slice(two ? 2 : 1).some(Boolean));
    return { path: "mix", images, inputs, file: picked, fileSwapped: false,
      hasWeight,
      emptySide: !two || (image && right) ? "" : image ? "right" : "left" };
  }
  if (hasCharacterPicture(reference)) {
    if (!twoCharacters(reference)) {
      return { path: "character", images: [reference.image, reference.image_2, reference.image_3], inputs: { file: picked, two_characters: false }, file: picked, emptySide: "", fileSwapped: false };
    }
    const [left, right] = [reference.image, reference.image_right];
    const duo = supportsDuo(picked);
    const inputs = { file: picked, two_characters: duo, multi_layout: duo || !left || !right ? "separate" : "stitch",
      weight_1: 1.0, weight_2: 1.0, weight_3: 1.0 };
    return { path: "character", images: [left || right, left && right, ""], inputs, file: picked,
      emptySide: left && right ? "" : left ? "right" : "left", fileSwapped: false };
  }
  const styles = stylePictures(reference);
  if (!styles.length) return { path: "none", images: ["", "", ""], inputs: {}, file: picked, emptySide: "", fileSwapped: false };
  const file = supportsStyle(picked) ? picked : newestStyleFile(loras);
  const inputs = { mode: "style", multi_layout: "separate", caption: "", two_characters: false, file };
  STYLE_SLOTS.forEach((slot, index) => { inputs[`weight_${slot}`] = styles[index]?.weight ?? 1.0; });
  return { path: "style", images: STYLE_SLOTS.map((_, index) => styles[index]?.image || ""), inputs, file, emptySide: "", fileSwapped: Boolean(file) && file !== picked };
}

/** Does `family` run a SnapRef: MOSS always, Anima by its method. */
export const usesSnapref = (reference, family) => family === "moss" || (family === "anima" && reference.method === "snapref");

/** studio_reference_pair.pair_runs: a SnapRef in 2인 with at least one side's picture (one alone: the prompt still says two). */
export const pairRuns = (reference, family) => isObject(reference) && reference.on === true && usesSnapref(reference, family)
  && !styleOnly(reference, family) && twoCharacters(reference) && Boolean(reference.image || reference.image_right);

/**
 * studio_reference_pair.with_pair: `prompt` with the pair's count tag parts it lacks (when asked for) and one clause per
 * described side in front, joined with ", ". A count tag part or clause the prompt already holds is not added again.
 */
export function withPair(prompt, reference, family) {
  if (!pairRuns(reference, family)) return prompt;
  const pair = isObject(reference.pair) ? reference.pair : {};
  const pieces = [];
  if (pair.count_tag === true) {
    const tag = missingCountTag(prompt, pair.left_kind, pair.right_kind);
    if (tag) pieces.push(tag);
  }
  for (const side of ["left", "right"]) {
    const text = pairText(pair[`${side}_text`]);
    const clause = `the ${NOUNS[pairKind(pair[`${side}_kind`])]} on the ${side} is ${text}`;
    if (text && !prompt.includes(clause)) pieces.push(clause);
  }
  return [...pieces, ...(prompt ? [prompt] : [])].join(", ");
}
