/**
 * LoRA Mix pure state normalization & live preview calculator — TypeScript twin of
 * `core/lora_mix.py` and `comfy_custom_nodes/ai_studio_forge_parity/studio_lora_tags.py`.
 */
import type { LoraEntry } from '../types/bridge'
import { shortFileName } from './routedLoraPlan'

export type MixNormMode = 'l2' | 'l1' | 'off'

export const MIX_LIMIT_MIN = 0.05
export const MIX_LIMIT_MAX = 4.0
export const MIX_LIMIT_PRESETS = [0.8, 1.0, 1.2, 1.5, 2.0] as const
export const MIX_SHARE_MIN = 0.0
export const MIX_SHARE_MAX = 5.0
export const DEFAULT_MIX_GROUP = 'style'

export interface LoraMixState {
  on: boolean
  norm: MixNormMode
  limit: number
  equalize: boolean
  emphasis: boolean
  fit: boolean
  order_free_dora: boolean
  apply_all: boolean
}

export const DEFAULT_LORA_MIX: LoraMixState = {
  on: false,
  norm: 'l2',
  limit: 1.0,
  equalize: false,
  emphasis: false,
  fit: false,
  order_free_dora: true,
  apply_all: true,
}

export interface LoraMixPreviewMember {
  name: string
  shortName: string
  base: number
  share: number
  written: number
  final: number
}

export interface LoraMixGroupPreview {
  group: string
  normSize: number
  factor: number
  members: LoraMixPreviewMember[]
}

function finite(value: unknown): number | null {
  if (typeof value === 'boolean' || value === null || value === undefined || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

export function sanitizeMixGroup(value: unknown): string {
  const raw = String(value || '').trim().toLowerCase()
  if (!raw) return ''
  if (raw === 'off' || raw === 'none' || raw === 'exclude' || raw === '-') return 'off'
  return raw.replace(/[^a-z0-9_-]+/g, '').slice(0, 24)
}

export function normalizeLoraMix(raw: unknown): LoraMixState {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_LORA_MIX }
  const obj = raw as Record<string, unknown>
  const normRaw = String(obj.norm || 'l2').trim().toLowerCase()
  const norm: MixNormMode = normRaw === 'l1' || normRaw === 'off' ? normRaw : 'l2'
  const lim = finite(obj.limit)
  const limit = lim === null ? 1.0 : Math.round(Math.max(MIX_LIMIT_MIN, Math.min(MIX_LIMIT_MAX, lim)) * 10000) / 10000
  return {
    on: obj.on === true,
    norm,
    limit,
    equalize: obj.equalize === true,
    emphasis: obj.emphasis === true,
    fit: obj.fit === true,
    order_free_dora: obj.order_free_dora !== false,
    apply_all: obj.apply_all !== false,
  }
}

export function effectiveMixGroup(entry: Partial<LoraEntry>, state: LoraMixState): string {
  if (!state.on) return ''
  const explicit = sanitizeMixGroup(entry.mixGroup)
  if (explicit === 'off') return ''
  if (explicit) return explicit
  return state.apply_all ? DEFAULT_MIX_GROUP : ''
}

export function sanitizeMixShare(value: unknown): number {
  const n = finite(value)
  if (n === null) return 1.0
  return Math.round(Math.max(MIX_SHARE_MIN, Math.min(MIX_SHARE_MAX, n)) * 100) / 100
}

export function effectiveMixShare(entry: Partial<LoraEntry>, state: LoraMixState): number {
  if (!effectiveMixGroup(entry, state)) return 1.0
  return sanitizeMixShare(entry.mixShare)
}

/**
 * Compute live per-group cap scaling matching `studio_lora_tags.cap_mix_groups`.
 * Expects `loraStack` weights in Vue integer percent (`100` -> `1.0`).
 */
export function computeLoraMixPreview(
  loraStack: ReadonlyArray<LoraEntry>,
  rawState: LoraMixState,
): LoraMixGroupPreview[] {
  const state = normalizeLoraMix(rawState)
  if (!state.on) return []

  const groups = new Map<string, Array<{ name: string; base: number; share: number; weight: number }>>()
  for (const item of loraStack) {
    if (!item || item.enabled === false || !item.name?.trim()) continue
    const group = effectiveMixGroup(item, state)
    if (!group) continue
    const base = (finite(item.weight) ?? 100) / 100
    const share = effectiveMixShare(item, state)
    const w = Math.round(base * share * 10000) / 10000
    const list = groups.get(group) ?? []
    list.push({ name: item.name, base, share, weight: w })
    groups.set(group, list)
  }

  const result: LoraMixGroupPreview[] = []
  for (const [group, items] of groups.entries()) {
    let normSize = 0
    if (state.norm === 'l2') {
      let sq = 0
      for (const it of items) sq += it.weight * it.weight
      normSize = Math.sqrt(sq)
    } else if (state.norm === 'l1') {
      for (const it of items) normSize += Math.abs(it.weight)
    } else {
      for (const it of items) normSize = Math.max(normSize, Math.abs(it.weight))
    }

    let factor = 1.0
    if (state.norm !== 'off' && normSize > 0) {
      if (normSize > state.limit || state.fit) {
        factor = state.limit / normSize
      }
    }

    result.push({
      group,
      normSize,
      factor,
      members: items.map(it => ({
        name: it.name,
        shortName: shortFileName(it.name),
        base: it.base,
        share: it.share,
        written: it.weight,
        final: it.weight * factor,
      })),
    })
  }
  return result
}
