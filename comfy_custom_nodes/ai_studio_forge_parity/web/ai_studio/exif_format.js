// Anima studio: pure parser and diff helper for the EXIF panel (Forge / A1111 `parameters` infotext).
// Splits positive prompt, `<lora:...>` tags, negative prompt, key-value generation parameters, LoRA Mix / Routed summaries,
// and computes concise diffs between two viewed images (especially handy when stepping through XYZ plot cells).
// Pure ES module: no DOM, no side effects.

const STEPS_LINE = /^Steps:\s*\d+/m;
const NEG_PREFIX = "Negative prompt:";
const LORA_TAG_RE = /<lora:([^:>]+):([^>]+)>/gi;

const CORE_KEYS = [
  ["Model", "모델"],
  ["Size", "크기"],
  ["Steps", "스텝"],
  ["CFG scale", "CFG"],
  ["Shift", "Shift"],
  ["Sampler", "샘플러"],
  ["Schedule type", "스케줄러"],
  ["Seed", "시드"],
  ["DoRA", "DoRA"],
  ["Attention", "어텐션"],
  ["Denoising strength", "디노이즈"],
  ["Hires upscale", "Hires 배율"],
  ["Hires steps", "Hires 스텝"],
  ["Hires upscaler", "Hires 업스케일러"],
];

const SKIP_EXTRA_KEYS = new Set([
  ...CORE_KEYS.map(([k]) => k),
  "LoRA mix",
  "Routed",
  "Script",
  "X Type",
  "X Values",
  "Fixed X Values",
  "Y Type",
  "Y Values",
  "Fixed Y Values",
  "Z Type",
  "Z Values",
  "Fixed Z Values",
  "Version",
]);

function shortName(raw) {
  const base = String(raw || "").replace(/\\/g, "/").split("/").pop() || "";
  return base.replace(/\.(safetensors|ckpt|pt|pth|bin|sft)$/i, "");
}

/** Splits `Steps: 32, Sampler: ..., LoRA mix: "a, b"` respecting JSON-quoted values. */
export function parseParamLine(line) {
  const map = new Map();
  const text = String(line || "").trim();
  if (!text) return map;
  let i = 0;
  const n = text.length;
  while (i < n) {
    while (i < n && (text[i] === "," || text[i] === " ")) i += 1;
    const colon = text.indexOf(":", i);
    if (colon < 0) break;
    const key = text.slice(i, colon).trim();
    i = colon + 1;
    while (i < n && text[i] === " ") i += 1;
    let value = "";
    if (text[i] === '"') {
      const start = i;
      i += 1;
      while (i < n) {
        if (text[i] === "\\") {
          i += 2;
          continue;
        }
        if (text[i] === '"') {
          i += 1;
          break;
        }
        i += 1;
      }
      const rawQuoted = text.slice(start, i);
      try {
        value = JSON.parse(rawQuoted);
      } catch {
        value = rawQuoted.slice(1, -1);
      }
      while (i < n && text[i] !== ",") i += 1;
    } else {
      // Unquoted value runs until `, <NextKey>: ` or end of line
      let end = i;
      while (end < n) {
        if (text[end] === ",") {
          const rest = text.slice(end + 1);
          if (/^\s*[A-Za-z0-9_[\]/ -]+:\s/.test(rest)) break;
        }
        end += 1;
      }
      value = text.slice(i, end).trim();
      i = end;
    }
    if (key) map.set(key, value);
    if (i < n && text[i] === ",") i += 1;
  }
  return map;
}

function extractLoras(promptText) {
  const loras = [];
  const stripped = String(promptText || "").replace(LORA_TAG_RE, (full, rawName, rest) => {
    const name = rawName.trim();
    const parts = String(rest || "").split(":");
    const positional = [];
    const opts = {};
    for (const part of parts) {
      const eq = part.indexOf("=");
      if (eq > 0) opts[part.slice(0, eq).trim().toLowerCase()] = part.slice(eq + 1).trim();
      else positional.push(part.trim());
    }
    const strength = positional[0] ?? "1";
    const unet = positional[1] ?? "";
    const isRouted = opts.rc === "1" || Boolean(opts.era) || Object.keys(opts).some((k) => /^e\d+$/.test(k));
    loras.push({
      name,
      shortName: shortName(name),
      strength: unet ? `TE ${strength} / UNet ${unet}` : strength,
      mix: opts.mix || "",
      routed: isRouted,
      options: opts,
      raw: full,
    });
    return "";
  });
  const clean = stripped
    .replace(/(?:\s*,\s*){2,}/g, ", ")
    .replace(/^[ \t,]+|[ \t,]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { loras, cleanPrompt: clean };
}

/**
 * Parses an A1111/Forge `parameters` text into `{ structured: true, positive, cleanPositive, negative, loras, params,
 * modules, coreItems, extraItems, loraMix, routed, xyzPlot }`, or `{ structured: false }` when `text` has no `Steps:` block.
 */
export function parseInfotext(text) {
  const raw = String(text || "");
  if (!STEPS_LINE.test(raw)) return { structured: false, raw };
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  let stepsIdx = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (/^Steps:\s*\d+/.test(lines[i])) {
      stepsIdx = i;
      break;
    }
  }
  if (stepsIdx < 0) return { structured: false, raw };

  const paramLine = lines.slice(stepsIdx).join("\n");
  const headLines = lines.slice(0, stepsIdx);
  let negIdx = -1;
  for (let i = 0; i < headLines.length; i++) {
    if (headLines[i].startsWith(NEG_PREFIX)) {
      negIdx = i;
      break;
    }
  }
  const positive = (negIdx >= 0 ? headLines.slice(0, negIdx) : headLines).join("\n").trim();
  const negative = negIdx >= 0
    ? [headLines[negIdx].slice(NEG_PREFIX.length).trim(), ...headLines.slice(negIdx + 1)].join("\n").trim()
    : "";

  const { loras, cleanPrompt } = extractLoras(positive);
  const params = parseParamLine(paramLine);

  const modules = [];
  for (const [k, v] of params.entries()) {
    if (/^Module \d+$/i.test(k) && v) modules.push(shortName(v));
  }

  const coreItems = [];
  for (const [key, koLabel] of CORE_KEYS) {
    const val = params.get(key);
    if (val !== undefined && val !== "") {
      coreItems.push({ key, label: koLabel, value: key === "Model" ? shortName(val) : val });
    }
  }
  if (modules.length) {
    coreItems.push({ key: "Modules", label: "VAE · TE", value: modules.join(" · ") });
  }

  const extraItems = [];
  for (const [key, val] of params.entries()) {
    if (SKIP_EXTRA_KEYS.has(key) || /^Module \d+$/i.test(key) || val === "") continue;
    extraItems.push({ key, label: key, value: val });
  }

  const xyzAxes = [];
  for (const letter of ["X", "Y", "Z"]) {
    const t = params.get(`${letter} Type`);
    const v = params.get(`${letter} Values`);
    if (t) xyzAxes.push({ letter, type: t, values: v || "" });
  }

  return {
    structured: true,
    raw,
    positive,
    cleanPositive: cleanPrompt,
    negative,
    loras,
    params,
    coreItems,
    extraItems,
    loraMix: params.get("LoRA mix") || "",
    routed: params.get("Routed") || "",
    xyzPlot: xyzAxes.length ? xyzAxes : null,
  };
}

function tokenDiff(beforeText, afterText) {
  const split = (s) => String(s || "").split(",").map((t) => t.trim()).filter(Boolean);
  const a = split(beforeText);
  const b = split(afterText);
  const setA = new Set(a);
  const setB = new Set(b);
  const added = b.filter((t) => !setA.has(t));
  const removed = a.filter((t) => !setB.has(t));
  return { added, removed };
}

/**
 * Computes a human-friendly diff between two parsed infotext objects (`prev` -> `curr`).
 * Puts meaningful parameter / LoRA / Mix / prompt diffs first, and `Seed` last.
 */
export function diffInfotext(prev, curr) {
  if (!prev?.structured || !curr?.structured) return null;
  if (prev.raw === curr.raw) return { identical: true, items: [], changedKeys: new Set(), changedLoras: new Set() };

  const items = [];
  const seedItems = [];
  const changedKeys = new Set();
  const changedLoras = new Set();

  // 1. LoRA Mix & Routed runtime summaries
  if (prev.loraMix !== curr.loraMix) {
    changedKeys.add("LoRA mix");
    items.push({ key: "LoRA mix", label: "LoRA Mix", before: prev.loraMix || "꺼짐", after: curr.loraMix || "꺼짐" });
  }
  if (prev.routed !== curr.routed) {
    changedKeys.add("Routed");
    items.push({ key: "Routed", label: "Routed", before: prev.routed || "꺼짐", after: curr.routed || "꺼짐" });
  }

  // 2. Per-LoRA tags (added, removed, strength or mix group changed)
  const prevLoras = new Map(prev.loras.map((l) => [l.name, l]));
  const currLoras = new Map(curr.loras.map((l) => [l.name, l]));
  const fmtLora = (l) => (l ? `${l.strength}${l.mix ? ` (mix=${l.mix})` : l.routed ? " (routed)" : ""}` : "없음");
  for (const name of new Set([...prevLoras.keys(), ...currLoras.keys()])) {
    const a = prevLoras.get(name);
    const b = currLoras.get(name);
    if (!a || !b || fmtLora(a) !== fmtLora(b)) {
      changedLoras.add(name);
      items.push({
        key: `lora:${name}`,
        label: `LoRA · ${shortName(name)}`,
        before: fmtLora(a),
        after: fmtLora(b),
      });
    }
  }

  // 3. Core & extra parameters
  const mapOf = (parsed) => new Map([...parsed.coreItems, ...parsed.extraItems].map((it) => [it.key, it]));
  const prevMap = mapOf(prev);
  const currMap = mapOf(curr);
  for (const key of new Set([...prevMap.keys(), ...currMap.keys()])) {
    const a = prevMap.get(key);
    const b = currMap.get(key);
    const av = a ? a.value : "";
    const bv = b ? b.value : "";
    if (av === bv) continue;
    changedKeys.add(key);
    const entry = { key, label: (b || a).label, before: av || "없음", after: bv || "없음", isSeed: key === "Seed" };
    if (key === "Seed") seedItems.push(entry);
    else items.push(entry);
  }

  // 4. Clean prompt / negative token diffs
  if (prev.cleanPositive !== curr.cleanPositive) {
    changedKeys.add("Prompt");
    const { added, removed } = tokenDiff(prev.cleanPositive, curr.cleanPositive);
    const summaryBefore = removed.length ? `-${removed.slice(0, 4).join(", ")}${removed.length > 4 ? "…" : ""}` : "변경 전";
    const summaryAfter = added.length ? `+${added.slice(0, 4).join(", ")}${added.length > 4 ? "…" : ""}` : "변경됨";
    items.push({ key: "Prompt", label: "프롬프트", before: summaryBefore, after: summaryAfter });
  }
  if (prev.negative !== curr.negative) {
    changedKeys.add("Negative");
    const { added, removed } = tokenDiff(prev.negative, curr.negative);
    const summaryBefore = removed.length ? `-${removed.slice(0, 3).join(", ")}${removed.length > 3 ? "…" : ""}` : "변경 전";
    const summaryAfter = added.length ? `+${added.slice(0, 3).join(", ")}${added.length > 3 ? "…" : ""}` : "변경됨";
    items.push({ key: "Negative", label: "네거티브", before: summaryBefore, after: summaryAfter });
  }

  return {
    identical: false,
    items: [...items, ...seedItems],
    onlySeed: items.length === 0 && seedItems.length > 0,
    changedKeys,
    changedLoras,
  };
}
