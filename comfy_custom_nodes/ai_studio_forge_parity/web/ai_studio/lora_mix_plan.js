// Anima studio: the "LoRA Mix" card (right below the LoRA card in 공통 설정).
// Pure ES module (no DOM, no side effects): studio_logic.js and lora_mix_view.js both read it.
// Mirrors studio_state.py (LORA_MIX_DEFAULT, normalize_lora_mix, effective_mix_group, effective_mix_share,
// effective_mix_weight) and studio_lora_tags.cap_mix_groups (live preview numbers).
// Self-contained on purpose: studio_logic.js imports this module, so nothing here imports studio_logic.js back.

export const LORA_MIX_NORMS = Object.freeze(["l2", "l1", "off"]);
export const LORA_MIX_LIMIT_MIN = 0.05;
export const LORA_MIX_LIMIT_MAX = 4.0;
export const LORA_MIX_LIMIT_PRESETS = Object.freeze([0.8, 1.0, 1.2, 1.5, 2.0]);
export const LORA_MIX_SHARE_MIN = 0.0;
export const LORA_MIX_SHARE_MAX = 5.0;
export const LORA_MIX_GROUP_CHOICES = Object.freeze(["", "style", "char", "detail", "off"]);
export const LORA_MIX_BLOCK_ROLES = Object.freeze(["", "face", "surface", "micro", "b1", "b2", "b3", "b4", "b5"]);
export const LORA_MIX_BLOCK_LABELS = Object.freeze({
  "": "전체 블록",
  face: "얼굴·구조",
  surface: "표면·광택",
  micro: "미세 해칭",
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
});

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
  if (!isObject(raw)) return { ...LORA_MIX_DEFAULT, groups: {}, shares: {}, blocks: {} };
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

/**
 * Live preview mirroring `studio_lora_tags.cap_mix_groups` on the enabled list LoRAs (before runtime ||dW|| / emphasis).
 * Returns `{ active, groups: [{ group, norm, limit, size, factor, capped, members: [{ name, base, share, written, applied }] }], excluded }`.
 */
export function loraMixPreview(loras, mix, { skipNames = null } = {}) {
  const m = normalizeLoraMix(mix);
  const grouped = new Map();
  const excluded = [];
  for (const item of loras || []) {
    if (!item || !item.on || !item.name) continue;
    if (skipNames?.has(item.name)) continue;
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
  return { active: m.on && groups.length > 0, groups, excluded };
}
