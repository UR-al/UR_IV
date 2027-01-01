// Anima studio: the epochs and settings a LoRA axis compares (pack 1.37.0), without the DOM: which files a run has, which of
// them are on, what the prompt has now, and the chips of the settings. xyz_lora.py and xyz_lora_sets.py read the same block:
//   rows[i].epochs  null (the row's own file) or the picked files: numbers and "last"
//   sets            {strength: numbers, more: "0.85, 1.35", steps: "0-40"..., word: "on" / "off", block: roles}; [] keeps the prompt's
// Pure ES module: nothing runs at import (ComfyUI also loads this file as an extension).
import { sanitizeBlockRole } from "./lora_mix_plan.js";
import { effectiveNegative, effectivePrompt, modelFamily, withDefaults } from "./studio_logic.js";

export const LAST = "last";
const MAX_STRENGTH = 10;
const WHOLE_RUN = "0-100";
const NUMBERED = /^(.*)-(\d{6})$/;
const STEP_RANGE = /^\s*(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)\s*$/;
const STRENGTHS = [0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.2];

// [value, text, tooltip]
const LINES = [
  ["steps", "거는 때", [
    [WHOLE_RUN, "끝까지", "처음부터 끝까지"],
    ["0-40", "앞 40%", "0~40% 스텝에만: 구도와 형태"],
    ["30-70", "중간 40%", "30~70% 스텝에만"],
    ["60-100", "뒤 40%", "60~100% 스텝에만: 질감과 선"],
  ]],
  ["word", "트리거", [
    ["on", "있음", "트리거를 그대로 둠"],
    ["off", "없음", "찾을 말을 프롬프트에서 뺌"],
  ]],
  ["block", "블록", [
    ["all", "전체", "모든 블록"],
    ["face", "얼굴·구조", "앞과 중간 블록"],
    ["surface", "표면·광택", "뒤쪽 블록"],
    ["micro", "해칭", "가장 뒤쪽 블록"],
  ]],
];

export const NOW_UNKNOWN = Object.freeze({ strength: 1, steps: WHOLE_RUN, word: "on", block: null });
export const emptySets = () => ({ strength: [], more: "", steps: [], word: [], block: [] });

const unique = (items) => [...new Set(items)];
const ascending = (items) => unique(items).sort((a, b) => a - b);
const clamp = (value) => Math.max(-MAX_STRENGTH, Math.min(MAX_STRENGTH, value));

/** The numbers of a strength box ("0.5, 0.7"). */
export const numbersOf = (text) =>
  ascending(String(text ?? "").split(/[,\s]+/).filter(Boolean).map(Number).filter(Number.isFinite).map(clamp));

// ---------------------------------------------------------------------------------------------- epochs

/** `{folder, run, key}` of a file or a tag name: `key` is the epoch number, "last" without one. */
function split(name) {
  const path = String(name).replace(/\\/g, "/").replace(/\.(safetensors|ckpt|pt|pth|bin|sft)$/i, "");
  const cut = path.lastIndexOf("/") + 1;
  const stem = path.slice(cut);
  const match = NUMBERED.exec(stem);
  return { folder: path.slice(0, cut).toLowerCase(), stem: stem.toLowerCase(), run: (match ? match[1] : stem).toLowerCase(), key: match ? Number(match[2]) : LAST };
}

/** The files of the run `name` belongs to, `[{key, entry}]` in epoch order (xyz_lora.epoch_series): one folder, one name. */
export function runEpochs(name, entries) {
  if (!name) return [];
  const list = (entries || []).map((entry) => ({ entry, ...split(entry) }));
  const wanted = split(name);
  const there = (item) => !wanted.folder || `/${item.folder}`.endsWith(`/${wanted.folder}`);
  const own = list.find((item) => there(item) && item.stem === wanted.stem) ?? list.find((item) => there(item) && item.run === wanted.run);
  if (!own) return [];
  const files = new Map(list.filter((item) => item.folder === own.folder && item.run === own.run).map((item) => [item.key, item.entry]));
  const order = [...files.keys()].filter((key) => key !== LAST).sort((a, b) => a - b);
  return [...order, ...(files.has(LAST) ? [LAST] : [])].map((key) => ({ key, entry: files.get(key) }));
}

/** The epoch of the file the row names, null when that file is gone. */
export function ownEpoch(row, series) {
  const { key } = split(row.lora);
  return series.some((item) => item.key === key) ? key : null;
}

/** The epochs a row compares, in epoch order. A block saved before 1.37.0 says it as `epoch_mode` and `epoch`. */
export function shownEpochs(row, series) {
  const keys = series.map((item) => item.key);
  if (Array.isArray(row.epochs)) return keys.filter((key) => row.epochs.includes(key));
  const own = ownEpoch(row, series);
  if (own === null) return [];
  const from = keys.slice(keys.indexOf(own));
  if (row.epoch_mode === "last") return from;
  if (row.epoch_mode !== "direct" || !Number.isFinite(row.epoch)) return [own];
  // the last file counts as one saving interval after the others, as in xyz_lora._last_number
  const numbers = keys.filter((key) => key !== LAST);
  const interval = numbers.length > 1 ? Math.min(...numbers.slice(1).map((number, index) => number - numbers[index])) : numbers[0] ?? 1;
  return from.filter((key) => key === own || (key === LAST ? (numbers.at(-1) ?? 0) + interval : key) <= row.epoch);
}

/** A row's epochs in a few words: "1 · 3 · 끝", "전부 12"; "" while the files are not read. */
export function epochsText(row, entries) {
  const series = runEpochs(row.lora, entries);
  if (!series.length) return row.lora && entries?.length ? "파일 없음" : "";
  const on = shownEpochs(row, series);
  if (!on.length) return "없음";
  if (on.length === series.length && on.length > 1) return `전부 ${on.length}`;
  return on.length > 4 ? `${on.length}개` : on.map((key) => (key === LAST ? "끝" : key)).join(" · ");
}

/** Writes a row's picked epochs; null: the row's own file. */
export function setEpochs(row, epochs) {
  row.epochs = epochs;
  delete row.epoch_mode;
  delete row.epoch;
}

/** A click on an epoch; `from`: Shift was down, so everything between that epoch and this one goes on. */
export function toggleEpoch(row, series, key, from = null) {
  const keys = series.map((item) => item.key);
  const on = new Set(shownEpochs(row, series));
  const start = keys.indexOf(from);
  if (start >= 0) {
    const end = keys.indexOf(key);
    for (const item of keys.slice(Math.min(start, end), Math.max(start, end) + 1)) on.add(item);
  } else if (!on.delete(key)) on.add(key);
  setEpochs(row, keys.filter((item) => on.has(item)));
}

export const cleanEpochs = (raw) => (Array.isArray(raw) ? unique(raw.filter((key) => key === LAST || (Number.isInteger(key) && key > 0))) : null);

/** The files checked in the LoRA window, a row a run: `[{lora, epochs}]`. */
export function rowsOfPicks(names) {
  const runs = new Map();
  for (const name of names) {
    const { folder, run, key } = split(name);
    const id = `${folder}${run}`;
    if (!runs.has(id)) runs.set(id, { lora: name, keys: [] });
    runs.get(id).keys.push(key);
  }
  const order = (key) => (key === LAST ? Infinity : key);
  return [...runs.values()].map(({ lora, keys }) => ({ lora, epochs: unique(keys).length > 1 ? unique(keys).sort((a, b) => order(a) - order(b)) : null }));
}

// ---------------------------------------------------------------------------------------------- settings

/** What the prompt has for the base LoRA now (`studio_lora_tags._lora_tag`); `block` is null where the checkpoint has no block roles. */
function nowIn(text, name, blocks) {
  const now = { ...NOW_UNKNOWN, block: blocks ? "all" : null };
  for (const [, args] of text.matchAll(/<lora:([^>]+)>/g)) {
    const items = args.split(":").map((item) => item.split("="));
    const positional = items.filter((item) => item.length !== 2).map((item) => item.join("="));
    if ((positional[0] || "").trim().toLowerCase() !== name.toLowerCase()) continue;
    const named = Object.fromEntries(items.filter((item) => item.length === 2).map(([key, value]) => [key.trim(), value.trim()]));
    const strength = [named.unet, positional[2], named.te, positional[1]].filter((value) => value !== undefined).map(Number).find(Number.isFinite);
    now.strength = strength ?? 1;
    now.steps = cleanSteps(named.st) ?? WHOLE_RUN;
    if (blocks) now.block = sanitizeBlockRole(named.blk) || "all";
  }
  return now;
}

/** `now(name)` for the LoRAs of the panel's state. */
export function nowReader(state) {
  const s = withDefaults(state);
  const text = `${effectivePrompt(s)}\n${effectiveNegative(s)}`;
  const blocks = modelFamily(s.unet) === "anima";
  return (name) => nowIn(text, name, blocks);
}

export const baseNow = (state, name) => nowReader(state)(name);

function cleanSteps(raw) {
  const match = typeof raw === "string" ? STEP_RANGE.exec(raw) : null;
  if (!match || Number(match[2]) > 100 || Number(match[1]) >= Number(match[2])) return null;
  return `${Number(match[1])}-${Number(match[2])}`;
}

function cleanRole(raw) {
  if (typeof raw !== "string") return null;
  return sanitizeBlockRole(raw) || (raw === "all" ? "all" : null);
}

export function cleanSets(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  const list = (key, clean) => (Array.isArray(source[key]) ? unique(source[key].map(clean).filter((value) => value !== null)) : []);
  return {
    strength: ascending(list("strength", (value) => (Number.isFinite(value) ? clamp(value) : null))),
    more: typeof source.more === "string" ? source.more : "",
    steps: list("steps", cleanSteps),
    word: list("word", (value) => (value === "on" || value === "off" ? value : null)),
    block: list("block", cleanRole),
  };
}

/** The values of a setting that are on: the picked ones, else the prompt's own (typed strengths stand on their own). */
function lit(sets, name, now) {
  if (sets[name].length) return sets[name];
  return name === "strength" && numbersOf(sets.more).length ? [] : [now[name]];
}

const chipOf = (sets, name, now) => ([key, text, title]) => {
  const own = key === now[name];
  return { key, text, title: own ? `${title} · 지금 프롬프트의 값` : title, on: lit(sets, name, now).includes(key), now: own };
};

export const strengthChips = (sets, now) =>
  ascending([...STRENGTHS, ...sets.strength, now.strength]).map((value) => [value, String(value), `강도 ${value}`]).map(chipOf(sets, "strength", now));

/** The lines under the strengths: `[{key, name, items: chips}]`; a value the prompt has that none of the chips is gets one. */
export function setChips(sets, now) {
  return LINES.filter(([key]) => key !== "block" || now.block !== null).map(([key, name, items]) => {
    const known = items.map(([value]) => value);
    const extra = unique([...sets[key], now[key]]).filter((value) => !known.includes(value));
    const text = (value) => (key === "steps" ? `${value.replace("-", "~")}%` : value);
    return { key, name, items: [...items, ...extra.map((value) => [value, text(value), text(value)])].map(chipOf(sets, key, now)) };
  });
}

/** The settings a LoRA axis compares in one line: "강도 0.6·1 · 끝까지 · 트리거 있음". */
export function setsText({ sets, bare }, now) {
  const on = (items) => items.filter((item) => item.on).map((item) => item.key);
  const names = (line) => line.items.filter((item) => item.on).map((item) => item.text).join("·");
  const strengths = ascending([...on(strengthChips(sets, now)), ...numbersOf(sets.more)]);
  return [`강도 ${strengths.join("·")}`, ...setChips(sets, now).map((line) => (line.key === "steps" ? names(line) : `${line.name} ${names(line)}`)), bare && "LoRA 없이 한 장"].filter(Boolean).join(" · ");
}

/** A click on a setting's chip. With nothing left, or only the prompt's own value, the setting is back at "as the prompt has it". */
export function toggleSet(sets, name, value, now) {
  const chips = name === "strength" ? strengthChips(sets, now) : setChips(sets, now).find((line) => line.key === name).items;
  const on = chips.filter((chip) => (chip.key === value ? !chip.on : chip.on)).map((chip) => chip.key);
  const typed = name === "strength" && numbersOf(sets.more).length > 0;
  sets[name] = !typed && on.length === 1 && on[0] === now[name] ? [] : on;
}

/** The box beside the strength chips: its first number leaves the prompt's own strength on. */
export function typeStrengths(sets, text, now) {
  if (!sets.strength.length && !numbersOf(sets.more).length && numbersOf(text).length) sets.strength = [now.strength];
  sets.more = text;
}
