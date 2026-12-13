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

/** studio_state.normalize_lora_mix: clean card state with unknown keys and bad values dropped. */
export function normalizeLoraMix(raw) {
  if (!isObject(raw)) return { ...LORA_MIX_DEFAULT, groups: {}, shares: {} };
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
    const written = Math.round(base * share * 1e6) / 1e6;
    if (!grouped.has(group)) grouped.set(group, []);
    grouped.get(group).push({ name: item.name, base, share, written });
  }
  const groups = [];
  for (const [group, rawMembers] of grouped.entries()) {
    const weights = rawMembers.map((member) => member.written);
    let size = 0;
    let factor = 1.0;
    if (m.norm === "l2") {
      size = Math.sqrt(weights.reduce((acc, w) => acc + w * w, 0));
      if (size > m.limit || (m.fit && size > 0)) factor = m.limit / size;
    } else if (m.norm === "l1") {
      size = weights.reduce((acc, w) => acc + Math.abs(w), 0);
      if (size > m.limit || (m.fit && size > 0)) factor = m.limit / size;
    }
    const members = rawMembers.map((member) => ({
      name: member.name,
      base: member.base,
      share: member.share,
      written: member.written,
      applied: member.written * factor,
    }));
    groups.push({ group, norm: m.norm, limit: m.limit, size, factor, capped: Math.abs(factor - 1.0) > 1e-9, members });
  }
  return { active: m.on && groups.length > 0, groups, excluded };
}
