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

export const LORA_MIX_BLOCK_ROLES = ['', 'face', 'surface', 'micro', 'b1', 'b2', 'b3', 'b4', 'b5'] as const
export type MixBlockRole = (typeof LORA_MIX_BLOCK_ROLES)[number]

export const LORA_MIX_BLOCK_LABELS: Record<string, string> = {
  '': '전체 블록',
  face: '얼굴·구조',
  surface: '표면·광택',
  micro: '미세 해칭',
  b1: '탐색1(0~4)',
  b2: '탐색2(5~12)',
  b3: '탐색3(13~22)',
  b4: '탐색4(23~30)',
  b5: '탐색5(31~39)',
}

const BLOCK_ROLE_ALIASES: Record<string, MixBlockRole> = {
  '': '',
  all: '',
  full: '',
  전체: '',
  face: 'face',
  얼굴: 'face',
  '얼굴·구조': 'face',
  '얼굴·구도': 'face',
  surface: 'surface',
  gloss: 'surface',
  광택: 'surface',
  표면: 'surface',
  '표면·광택': 'surface',
  micro: 'micro',
  hatch: 'micro',
  해칭: 'micro',
  미세해칭: 'micro',
  b1: 'b1',
  b2: 'b2',
  b3: 'b3',
  b4: 'b4',
  b5: 'b5',
}

const BLOCK_ROLE_RMS: Record<string, number> = {
  '': 1.0,
  face: 0.719939,
  surface: 0.675139,
  micro: 0.593454,
  b1: 0.353553,
  b2: 0.447214,
  b3: 0.5,
  b4: 0.447214,
  b5: 0.474342,
}

const BLOCK_ROLE_MEAN: Record<string, number> = {
  '': 1.0,
  face: 0.53125,
  surface: 0.46875,
  micro: 0.36625,
  b1: 0.125,
  b2: 0.2,
  b3: 0.25,
  b4: 0.2,
  b5: 0.225,
}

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
  block: string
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

export function sanitizeMixBlock(value: unknown): MixBlockRole {
  const raw = String(value || '').trim().toLowerCase()
  return Object.prototype.hasOwnProperty.call(BLOCK_ROLE_ALIASES, raw) ? BLOCK_ROLE_ALIASES[raw] : ''
}

export function blockRoleRms(role: unknown): number {
  const clean = sanitizeMixBlock(role)
  return BLOCK_ROLE_RMS[clean] ?? 1.0
}

export function blockRoleMean(role: unknown): number {
  const clean = sanitizeMixBlock(role)
  return BLOCK_ROLE_MEAN[clean] ?? 1.0
}

export function effectiveMixBlock(entry: Partial<LoraEntry>, state: LoraMixState): MixBlockRole {
  if (!effectiveMixGroup(entry, state)) return ''
  return sanitizeMixBlock(entry.mixBlock)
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

  const groups = new Map<string, Array<{ name: string; base: number; share: number; block: string; weight: number }>>()
  for (const item of loraStack) {
    if (!item || item.enabled === false || !item.name?.trim()) continue
    const group = effectiveMixGroup(item, state)
    if (!group) continue
    const base = (finite(item.weight) ?? 100) / 100
    const share = effectiveMixShare(item, state)
    const block = effectiveMixBlock(item, state)
    const w = Math.round(base * share * 10000) / 10000
    const list = groups.get(group) ?? []
    list.push({ name: item.name, base, share, block, weight: w })
    groups.set(group, list)
  }

  const result: LoraMixGroupPreview[] = []
  for (const [group, items] of groups.entries()) {
    let normSize = 0
    if (state.norm === 'l2') {
      let sq = 0
      for (const it of items) {
        const eff = it.weight * blockRoleRms(it.block)
        sq += eff * eff
      }
      normSize = Math.sqrt(sq)
    } else if (state.norm === 'l1') {
      for (const it of items) normSize += Math.abs(it.weight) * blockRoleMean(it.block)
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
        block: it.block,
        written: it.weight,
        final: it.weight * factor,
      })),
    })
  }
  return result
}
