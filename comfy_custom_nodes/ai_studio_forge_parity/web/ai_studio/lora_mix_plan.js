// Anima studio: the "LoRA Mix" card (right below the LoRA card in 공통 설정).
// Pure ES module (no DOM, no side effects): studio_logic.js and lora_mix_view.js both read it.
// Mirrors studio_state.py (LORA_MIX_DEFAULT, normalize_lora_mix, effective_mix_group, effective_mix_share,
// effective_mix_weight, effective_mix_steps), studio_lora_tags.cap_mix_groups (live preview numbers) and
// studio_lora_steps.py (pack 1.30.0 step ranges: percent_segments, plan_step_segments, step_cut).
// Self-contained on purpose: studio_logic.js imports this module, so nothing here imports studio_logic.js back.

export const LORA_MIX_NORMS = Object.freeze(["l2", "l1", "off"]);
export const LORA_MIX_LIMIT_MIN = 0.05;
export const LORA_MIX_LIMIT_MAX = 4.0;
export const LORA_MIX_LIMIT_PRESETS = Object.freeze([0.8, 1.0, 1.2, 1.5, 2.0]);
export const LORA_MIX_SHARE_MIN = 0.0;
export const LORA_MIX_SHARE_MAX = 5.0;
export const LORA_MIX_GROUP_CHOICES = Object.freeze(["", "style", "char", "detail", "off"]);
export const LORA_MIX_BLOCK_ROLES = Object.freeze([
  "", "face", "surface", "micro",
  "frame_attn", "skin_mlp", "hatch_late", "hatch_attn",
  "b1", "b2", "b3", "b4", "b5",
]);
export const LORA_MIX_BLOCK_LABELS = Object.freeze({
  "": "전체 블록",
  face: "얼굴·구조",
  surface: "표면·광택",
  micro: "미세 해칭",
  frame_attn: "골격·얼굴(Attn)",
  skin_mlp: "반실사 피부(MLP)",
  hatch_late: "사선 해칭(47%후반)",
  hatch_attn: "사선 해칭(고정Attn)",
  b1: "탐색1(0~4)",
  b2: "탐색2(5~12)",
  b3: "탐색3(13~22)",
  b4: "탐색4(23~30)",
  b5: "탐색5(31~39)",
});
const BLOCK_ROLE_ALIASES = Object.freeze({
  "": "",
  all: "",
  full: "",
  전체: "",
  face: "face",
  얼굴: "face",
  "얼굴·구조": "face",
  "얼굴·구도": "face",
  surface: "surface",
  gloss: "surface",
  광택: "surface",
  표면: "surface",
  "표면·광택": "surface",
  micro: "micro",
  hatch: "micro",
  해칭: "micro",
  미세해칭: "micro",
  frame_attn: "frame_attn",
  frame: "frame_attn",
  골격: "frame_attn",
  "골격·얼굴": "frame_attn",
  skin_mlp: "skin_mlp",
  skin: "skin_mlp",
  mlp: "skin_mlp",
  피부: "skin_mlp",
  반실사피부: "skin_mlp",
  hatch_late: "hatch_late",
  v2plus: "hatch_late",
  후반해칭: "hatch_late",
  사선해칭: "hatch_late",
  hatch_attn: "hatch_attn",
  고정해칭: "hatch_attn",
  b1: "b1",
  b2: "b2",
  b3: "b3",
  b4: "b4",
  b5: "b5",
});
// Exact RMS & mean block coverage matching lora_block_roles.py (_RMS_CACHE / _MEAN_CACHE)
const BLOCK_ROLE_RMS = Object.freeze({
  "": 1.0,
  face: 0.719939,
  surface: 0.675139,
  micro: 0.593454,
  frame_attn: 0.506813,
  skin_mlp: 0.3778,
  hatch_late: 0.766874,
  hatch_attn: 0.766874,
  b1: 0.353553,
  b2: 0.447214,
  b3: 0.5,
  b4: 0.447214,
  b5: 0.474342,
});
const BLOCK_ROLE_MEAN = Object.freeze({
  "": 1.0,
  face: 0.53125,
  surface: 0.46875,
  micro: 0.36625,
  frame_attn: 0.350012,
  skin_mlp: 0.32225,
  hatch_late: 0.72447,
  hatch_attn: 0.72447,
  b1: 0.125,
  b2: 0.2,
  b3: 0.25,
  b4: 0.2,
  b5: 0.225,
});
export const DORA_MULTI_ORDER_FREE = "order-free (each from W0)";
export const DORA_MULTI_SEQUENTIAL = "sequential (Forge/Comfy)";

export const LORA_MIX_DEFAULT = Object.freeze({
  on: false,
  norm: "l2",
  limit: 1.0,
  equalize: false,
  emphasis: false,
  fit: false,
  order_free_dora: true,
  apply_all: true,
  groups: Object.freeze({}),
  shares: Object.freeze({}),
  blocks: Object.freeze({}),
  steps_on: false, // pack 1.30.0: per-LoRA step ranges of the main sampler (`st=a-b`)
  steps: Object.freeze({}), // { LoRA name: [start %, end %] }; no entry = the whole run
});
// lora_block_roles.ROLE_LATE_PERCENTS: block roles that keep their LoRA out of the first N % of the main steps (the
// stack does it with the Base 먼저 split, so such a role does not go with step ranges)
export const LORA_MIX_LATE_ROLES = Object.freeze({ hatch_late: 47 });
// Step-range presets of the card: [label, start %, end %]
export const LORA_MIX_STEP_PRESETS = Object.freeze([
  Object.freeze(["전 구간", 0, 100]),
  Object.freeze(["앞쪽 · 형태", 0, 40]),
  Object.freeze(["중간", 30, 70]),
  Object.freeze(["뒤쪽 · 질감", 60, 100]),
]);

const NUMBER_TEXT = /^\s*[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?\s*$/i;
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

function finiteNumber(value) {
  const number = typeof value === "number" ? value : typeof value === "string" && NUMBER_TEXT.test(value) ? Number(value) : NaN;
  return Number.isFinite(number) ? number : null;
}

function floatIn(value, fallback, lo, hi) {
  const number = finiteNumber(value);
  return number !== null ? Math.max(lo, Math.min(hi, number)) : fallback;
}

/** studio_state._step_percent: a whole percent in 0..100 (half rounds up), null for anything but a finite number. */
function stepPercent(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.max(0, Math.min(100, Math.floor(value + 0.5)));
}

/** studio_state.sanitize_mix_group: lowercase [a-z0-9_-] up to 32 chars ("" when empty/invalid). */
export function sanitizeMixGroup(value) {
  if (typeof value !== "string") return "";
  return value.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "").slice(0, 32);
}

/** lora_block_roles.sanitize_block_role: canonical block role (`""`, `"face"`, `"surface"`, `"micro"`, `"b1"`..`"b5"`). */
export function sanitizeBlockRole(value) {
  if (typeof value !== "string") return "";
  const key = value.trim().toLowerCase();
  return Object.hasOwn(BLOCK_ROLE_ALIASES, key) ? BLOCK_ROLE_ALIASES[key] : "";
}

export function blockRoleRms(role) {
  const clean = sanitizeBlockRole(role);
  return BLOCK_ROLE_RMS[clean] ?? 1.0;
}

export function blockRoleMean(role) {
  const clean = sanitizeBlockRole(role);
  return BLOCK_ROLE_MEAN[clean] ?? 1.0;
}

/** studio_state.normalize_lora_mix: clean card state with unknown keys and bad values dropped. */
export function normalizeLoraMix(raw) {
  if (!isObject(raw)) return { ...LORA_MIX_DEFAULT, groups: {}, shares: {}, blocks: {}, steps: {} };
  const normText = typeof raw.norm === "string" ? raw.norm.trim().toLowerCase() : "";
  const norm = LORA_MIX_NORMS.includes(normText) ? normText : LORA_MIX_DEFAULT.norm;
  const groups = {};
  if (isObject(raw.groups)) {
    for (const [key, value] of Object.entries(raw.groups)) {
      if (typeof key !== "string" || typeof value !== "string") continue;
      const name = key.trim();
      const group = sanitizeMixGroup(value);
      if (name && group) groups[name] = group;
    }
  }
  const shares = {};
  if (isObject(raw.shares)) {
    for (const [key, value] of Object.entries(raw.shares)) {
      if (typeof key !== "string") continue;
      const name = key.trim();
      const num = finiteNumber(value);
      if (name && num !== null) {
        shares[name] = Math.max(LORA_MIX_SHARE_MIN, Math.min(LORA_MIX_SHARE_MAX, num));
      }
    }
  }
  const blocks = {};
  if (isObject(raw.blocks)) {
    for (const [key, value] of Object.entries(raw.blocks)) {
      if (typeof key !== "string" || typeof value !== "string") continue;
      const name = key.trim();
      const role = sanitizeBlockRole(value);
      if (name && role) blocks[name] = role;
    }
  }
  // 1.30.0 step ranges: [start, end] in whole percent; 0-100 is no entry, an empty range (end <= start) stays
  const steps = {};
  if (isObject(raw.steps)) {
    for (const [key, value] of Object.entries(raw.steps)) {
      if (typeof key !== "string" || !Array.isArray(value) || value.length !== 2) continue;
      const name = key.trim();
      const pair = [stepPercent(value[0]), stepPercent(value[1])];
      if (name && pair[0] !== null && pair[1] !== null && !(pair[0] === 0 && pair[1] === 100)) steps[name] = pair;
    }
  }
  return {
    on: raw.on === true,
    norm,
    limit: floatIn(raw.limit, LORA_MIX_DEFAULT.limit, LORA_MIX_LIMIT_MIN, LORA_MIX_LIMIT_MAX),
    equalize: raw.equalize === true,
    emphasis: raw.emphasis === true,
    fit: raw.fit === true,
    order_free_dora: typeof raw.order_free_dora === "boolean" ? raw.order_free_dora : LORA_MIX_DEFAULT.order_free_dora,
    apply_all: typeof raw.apply_all === "boolean" ? raw.apply_all : LORA_MIX_DEFAULT.apply_all,
    groups,
    shares,
    blocks,
    steps_on: raw.steps_on === true,
    steps,
  };
}

/**
 * studio_state.effective_mix_group: the `mix=<group>` a list LoRA joins, or "" (card off, excluded with "off", or
 * apply_all off with no per-LoRA group).
 */
export function effectiveMixGroup(name, mix) {
  const m = normalizeLoraMix(mix);
  if (!m.on) return "";
  const key = typeof name === "string" ? name.trim() : "";
  if (!key) return "";
  const override = m.groups[key] || "";
  if (override === "off") return "";
  if (override) return override;
  return m.apply_all ? "style" : "";
}

/** studio_state.effective_mix_share: per-LoRA share multiplier (default 1.0; 1.0 when not in a mix group). */
export function effectiveMixShare(name, mix) {
  const m = normalizeLoraMix(mix);
  if (!effectiveMixGroup(name, m)) return 1.0;
  const key = typeof name === "string" ? name.trim() : "";
  return Object.hasOwn(m.shares, key) ? m.shares[key] : 1.0;
}

/** studio_state.effective_mix_block: per-LoRA ANIMA block role (`""`, `"face"`, `"surface"`, `"micro"`, `"b1"`..`"b5"`). */
export function effectiveMixBlock(name, mix) {
  const m = normalizeLoraMix(mix);
  if (!effectiveMixGroup(name, m)) return "";
  const key = typeof name === "string" ? name.trim() : "";
  return m.blocks[key] || "";
}

/**
 * studio_state.effective_mix_steps: a list LoRA's step range `[start %, end %]` while the card and its 스텝 구간 option
 * are on, else null (the whole run). Not tied to a mix group. `end <= start` is an empty range: not applied.
 */
export function effectiveMixSteps(name, mix) {
  const m = normalizeLoraMix(mix);
  if (!m.on || !m.steps_on) return null;
  const key = typeof name === "string" ? name.trim() : "";
  const pair = Object.hasOwn(m.steps, key) ? m.steps[key] : null;
  return pair ? [pair[0], pair[1]] : null;
}

/** studio_state.effective_mix_weight: stack strength * mix share (rounded to 6 decimals so Python & JS match). */
export function effectiveMixWeight(strength, name, mix) {
  const base = typeof strength === "number" && Number.isFinite(strength) ? strength : 1.0;
  const share = effectiveMixShare(name, mix);
  return Math.round(base * share * 1e6) / 1e6;
}

/** Optional AIStudioLoraStack inputs for mainInputs: empty when the card is off (leaves existing prompts untouched). */
export function loraMixNodeInputs(mix) {
  const m = normalizeLoraMix(mix);
  if (!m.on) return {};
  return {
    mix_norm: m.norm,
    mix_limit: m.limit,
    mix_equalize: m.equalize,
    mix_emphasis: m.emphasis,
    mix_fit: m.fit,
  };
}

/** Optional ForgeNeoDoraInferenceMode `multi_lora` input for mainInputs: empty when the card is off. */
export function loraMixDoraInputs(mix) {
  const m = normalizeLoraMix(mix);
  if (!m.on) return {};
  return {
    multi_lora: m.order_free_dora ? DORA_MULTI_ORDER_FREE : DORA_MULTI_SEQUENTIAL,
  };
}

/** The enabled list rows as the stack counts their tags (collapse_duplicates): one per name, the last row's values. */
function enabledRows(loras, skipNames) {
  const rows = new Map();
  for (const item of loras || []) if (item?.on && item.name && !skipNames?.has(item.name)) rows.set(item.name, item);
  return [...rows.values()];
}

/**
 * Live preview mirroring `studio_lora_tags.cap_mix_groups` on the enabled list LoRAs (before runtime ||dW|| / emphasis).
 * Returns `{ active, groups: [{ group, norm, limit, size, factor, capped, members: [{ name, base, share, written, applied }] }], excluded }`.
 */
export function loraMixPreview(loras, mix, { skipNames = null } = {}) {
  const m = normalizeLoraMix(mix);
  const grouped = new Map();
  const excluded = [];
  for (const item of enabledRows(loras, skipNames)) {
    const base = typeof item.strength === "number" && Number.isFinite(item.strength) ? item.strength : 1.0;
    const group = effectiveMixGroup(item.name, m);
    if (!group) {
      excluded.push({ name: item.name, base, share: 1.0, written: base });
      continue;
    }
    const share = effectiveMixShare(item.name, m);
    const block = effectiveMixBlock(item.name, m);
    const written = Math.round(base * share * 1e6) / 1e6;
    if (!grouped.has(group)) grouped.set(group, []);
    grouped.get(group).push({ name: item.name, base, share, block, written });
  }
  const groups = capGroups(grouped, m);
  return { active: m.on && groups.length > 0, groups, excluded };
}

/** studio_lora_tags.cap_mix_groups on `Map(group -> [{ name, base, share, block, written }])` for the mix `m`. */
function capGroups(grouped, m) {
  const groups = [];
  for (const [group, rawMembers] of grouped.entries()) {
    let size = 0;
    let factor = 1.0;
    if (m.norm === "l2") {
      size = Math.sqrt(rawMembers.reduce((acc, member) => {
        const eff = member.written * blockRoleRms(member.block);
        return acc + eff * eff;
      }, 0));
      if (size > m.limit || (m.fit && size > 0)) factor = m.limit / size;
    } else if (m.norm === "l1") {
      size = rawMembers.reduce((acc, member) => acc + Math.abs(member.written) * blockRoleMean(member.block), 0);
      if (size > m.limit || (m.fit && size > 0)) factor = m.limit / size;
    }
    const members = rawMembers.map((member) => ({
      name: member.name,
      base: member.base,
      share: member.share,
      block: member.block,
      written: member.written,
      applied: member.written * factor,
    }));
    groups.push({ group, norm: m.norm, limit: m.limit, size, factor, capped: Math.abs(factor - 1.0) > 1e-9, members });
  }
  return groups;
}

/** studio_lora_steps.step_cut: the step a percent boundary falls on, `floor(steps * percent / 100 + 0.5)` in 0..steps. */
export function stepCut(percent, steps) {
  const total = Math.max(0, Math.trunc(Number(steps) || 0));
  return Math.max(0, Math.min(total, Math.floor((total * Number(percent)) / 100 + 0.5)));
}

/**
 * The card's step-range preview (pack 1.30.0), mirroring `studio_lora_steps.plan_step_segments` on the enabled list
 * LoRAs (before runtime ||dW|| / emphasis): the run cut at every range edge, each segment capped over the LoRAs that
 * are on in it. Returns `{ ranged, empty, segments: [{ start, end, first, last, groups, excluded }] }`: `ranged` = a
 * usable range cuts the run, `empty` = names whose range is empty (not applied), `first..last` = the segment's steps
 * of a `steps`-step run (`last < first`: none), `groups` / `excluded` as in `loraMixPreview`. `missing`: names without
 * a file; like the stack, ranges on nothing but those and strength-0 rows cut nothing.
 */
export function loraMixSegments(loras, mix, { skipNames = null, steps = 0, missing = null } = {}) {
  const m = normalizeLoraMix(mix);
  const rows = [];
  const empty = [];
  for (const item of enabledRows(loras, skipNames)) {
    const range = effectiveMixSteps(item.name, m);
    if (range && range[1] <= range[0]) {
      empty.push(item.name);
      continue;
    }
    const base = typeof item.strength === "number" && Number.isFinite(item.strength) ? item.strength : 1.0;
    const group = effectiveMixGroup(item.name, m);
    const share = group ? effectiveMixShare(item.name, m) : 1.0;
    const block = group ? effectiveMixBlock(item.name, m) : "";
    rows.push({ name: item.name, base, share, block, group, range, written: Math.round(base * share * 1e6) / 1e6 });
  }
  if (!rows.some((item) => item.range && item.written !== 0 && !missing?.has(item.name))) {
    for (const item of rows) item.range = null;
  }
  const edges = new Set([0, 100]);
  for (const item of rows) if (item.range) item.range.forEach((edge) => edges.add(edge));
  const cuts = [...edges].sort((a, b) => a - b);
  const segments = [];
  for (let index = 0; index + 1 < cuts.length; index += 1) {
    const [start, end] = [cuts[index], cuts[index + 1]];
    const grouped = new Map();
    const excluded = [];
    for (const item of rows) {
      if (item.range && !(item.range[0] <= start && end <= item.range[1])) continue;
      const member = { name: item.name, base: item.base, share: item.share, block: item.block, written: item.written };
      if (!item.group) excluded.push({ ...member, applied: item.written });
      else if (grouped.has(item.group)) grouped.get(item.group).push(member);
      else grouped.set(item.group, [member]);
    }
    segments.push({ start, end, first: stepCut(start, steps) + 1, last: stepCut(end, steps), groups: capGroups(grouped, m), excluded });
  }
  return { ranged: cuts.length > 2, empty, segments };
}
