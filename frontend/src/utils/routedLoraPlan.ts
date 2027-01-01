/**
 * Routed LoRA card pure planning & tag math — TypeScript twin of
 * `comfy_custom_nodes/ai_studio_forge_parity/studio_routed.py` and `web/ai_studio/routed_plan.js`.
 *
 * Keeps identical operation order and floating-point arithmetic (`s * s`, left-to-right loop)
 * so the live preview in UR_IV's RoutedLoraCard matches ComfyUI's AIStudioLoraStack exactly.
 */

export const MAX_ROUTED_FILES = 8
export const ROUTED_LIMIT_MIN = 0.1
export const ROUTED_LIMIT_MAX = 2.0
export const ROUTED_LIMIT_PRESETS = [0.8, 1.0, 1.2, 1.5, 2.0] as const
export const SIBLING_NOTE = '공통이 두 번 걸리지 않게 공통 0 (근사)'
const MAX_WEIGHT = 2.0
const RUN_SUFFIX_RE = /-\d{6}$/
const LORA_EXTS = ['.safetensors', '.ckpt', '.pt', '.bin', '.pth']

export interface RoutedLoraMeta {
  name?: string
  run: string
  triggers: string[]
  labels: string[]
  axis?: string
  strip_trigger: boolean
  separator?: string
  num_experts?: number
  parents: string[]
}

export interface RoutedLoraFile {
  on: boolean
  name: string
  strength: number
  shared: 'auto' | number
  artists: Record<string, number>
  meta: RoutedLoraMeta
}

export interface RoutedLoraState {
  on: boolean
  cap: 'auto' | 'off'
  limit: number
  files: RoutedLoraFile[]
}

export interface RoutedFilePlan {
  name: string
  run: string
  strength: number
  shared: number
  magnitude_factor: number
  coefs: Array<[number, number]>
  labels: string[]
  triggers: string[]
  strip_trigger: boolean
  note: string
}

export interface RoutedSummaryLine {
  name: string
  shortName: string
  strength: number
  shared: number
  artists: Array<{ label: string; trigger: string; coef: number }>
  note: string
}

export const ROUTED_DEFAULT: RoutedLoraState = { on: false, cap: 'auto', limit: 1.0, files: [] }

export function runOf(name: string): string {
  return String(name || '').replace(RUN_SUFFIX_RE, '')
}

export function runKey(name: string): string {
  let text = String(name || '').trim().replace(/\\/g, '/').split('/').pop()?.trim().toLowerCase() ?? ''
  for (const ext of LORA_EXTS) {
    if (text.endsWith(ext)) {
      text = text.slice(0, -ext.length)
      break
    }
  }
  return runOf(text)
}

export function shortFileName(name: string): string {
  const base = String(name || '').replace(/\\/g, '/').split('/').pop() || String(name || '')
  return base.replace(/\.safetensors$/i, '')
}

function finiteNum(value: unknown): number | null {
  if (typeof value === 'boolean' || value === null || value === undefined || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v))
}

function sumLoop(values: number[]): number {
  let total = 0.0
  for (let i = 0; i < values.length; i++) total += values[i]
  return total
}

export function formatG(value: number, sig = 6): string {
  if (!Number.isFinite(value)) return '0'
  if (Object.is(value, -0) || value === 0) return '0'
  return Number(value.toPrecision(sig)).toString()
}

export function normalizeRoutedFile(raw: unknown): RoutedLoraFile | null {
  if (!raw || typeof raw !== 'object') return null
  const item = raw as Record<string, unknown>
  if (typeof item.name !== 'string' || !item.name.trim()) return null
  const name = item.name.trim()
  const metaIn = (item.meta && typeof item.meta === 'object' ? item.meta : {}) as Record<string, unknown>
  const triggers = stringList(metaIn.triggers)
  const rawRun = typeof metaIn.run === 'string' && metaIn.run ? metaIn.run : runOf(shortFileName(name))
  const meta: RoutedLoraMeta = {
    name,
    run: rawRun,
    triggers,
    labels: stringList(metaIn.labels),
    axis: typeof metaIn.axis === 'string' ? metaIn.axis : '',
    strip_trigger: metaIn.strip_trigger !== false,
    separator: typeof metaIn.separator === 'string' ? metaIn.separator : ', ',
    num_experts: typeof metaIn.num_experts === 'number' ? metaIn.num_experts : triggers.length,
    parents: stringList(metaIn.parents),
  }
  const strengthNum = finiteNum(item.strength)
  const sharedNum = finiteNum(item.shared)
  const artists: Record<string, number> = {}
  if (item.artists && typeof item.artists === 'object') {
    for (const [trigger, val] of Object.entries(item.artists as Record<string, unknown>)) {
      const n = finiteNum(val)
      if (triggers.includes(trigger) && n !== null && n > 0) {
        artists[trigger] = Math.min(MAX_WEIGHT, n)
      }
    }
  }
  return {
    on: item.on !== false,
    name,
    strength: strengthNum === null ? 1.0 : clamp(strengthNum, 0.0, MAX_WEIGHT),
    shared: sharedNum === null ? 'auto' : clamp(sharedNum, 0.0, MAX_WEIGHT),
    artists,
    meta,
  }
}

export function normalizeRouted(raw: unknown): RoutedLoraState {
  if (!raw || typeof raw !== 'object') return { on: false, cap: 'auto', limit: 1.0, files: [] }
  const obj = raw as Record<string, unknown>
  const files: RoutedLoraFile[] = []
  if (Array.isArray(obj.files)) {
    for (const entry of obj.files) {
      const norm = normalizeRoutedFile(entry)
      if (norm) files.push(norm)
    }
  }
  const lim = finiteNum(obj.limit)
  return {
    on: obj.on === true,
    cap: obj.cap === 'off' ? 'off' : 'auto',
    limit: lim === null ? 1.0 : clamp(lim, ROUTED_LIMIT_MIN, ROUTED_LIMIT_MAX),
    files: files.slice(0, MAX_ROUTED_FILES),
  }
}

interface ResolvedWeights {
  off: boolean
  coefs: Array<[number, number]>
  shared: number
  magnitude_factor: number
}

/**
 * Mirrors `routed_lokr_weights.resolve_weights` for card mode
 * (`norm_mode="l2"|"off"`, `norm_limit=1.0`, `shared_mode="auto"|"manual"`).
 */
export function resolveWeights(
  weights: Array<[number, number]>,
  opts: {
    matched: boolean
    norm_mode: 'l2' | 'off'
    norm_limit: number
    shared_mode: 'auto' | 'manual'
    shared_strength: number
  },
): ResolvedWeights {
  let coefs: Array<[number, number]> = weights
    .filter(([, w]) => Number.isFinite(w) && w > 0)
    .map(([k, w]) => [k, w])
  if (opts.norm_mode === 'l2' && coefs.length > 0) {
    const peak = coefs.reduce((acc, [, w]) => (w > acc ? w : acc), 0.0)
    const unit = coefs.map(([, w]) => w / peak)
    const unitNorm = Math.sqrt(sumLoop(unit.map(u => u * u)))
    if (peak * unitNorm > opts.norm_limit && unitNorm > 0) {
      coefs = coefs.map(([k], i) => [k, (opts.norm_limit * unit[i]) / unitNorm])
    }
  }
  const total = sumLoop(coefs.map(([, c]) => c))
  let shared: number
  if (opts.shared_mode === 'manual') {
    shared = Math.max(0.0, opts.shared_strength)
  } else if (!opts.matched) {
    shared = 1.0
  } else if (coefs.length === 0) {
    shared = 0.0
  } else {
    shared = Math.min(1.0, total)
  }
  const magnitude_factor = 1.0 / Math.max(1.0, total)
  const off = coefs.length === 0 && shared === 0.0
  return { off, coefs, shared, magnitude_factor }
}

export function routedPlan(routed: RoutedLoraState, isAnima = true): RoutedFilePlan[] {
  const card = normalizeRouted(routed)
  if (!card.on || !isAnima) return []
  const auto = card.cap === 'auto'
  const limit = card.limit
  const activeFiles = card.files.filter(f => f.on && f.meta.triggers.length > 0)

  const resolvedFiles: Array<{ file: RoutedLoraFile; resolved: ResolvedWeights }> = []
  for (const file of activeFiles) {
    const triggers = file.meta.triggers
    const weights: Array<[number, number]> = Object.entries(file.artists)
      .map(([t, w]): [number, number] => [triggers.indexOf(t), w])
      .filter(([idx, w]) => idx >= 0 && w > 0)
      .sort((a, b) => a[0] - b[0])
    const manual = file.shared !== 'auto'
    const resolved = resolveWeights(weights, {
      matched: weights.length > 0,
      norm_mode: auto ? 'l2' : 'off',
      norm_limit: limit,
      shared_mode: manual ? 'manual' : 'auto',
      shared_strength: manual ? Number(file.shared) : 1.0,
    })
    if (!resolved.off && file.strength > 0) {
      resolvedFiles.push({ file, resolved })
    }
  }

  const childParents = new Set<string>()
  for (const { file } of resolvedFiles) {
    for (const p of file.meta.parents) childParents.add(p)
  }

  const entries: Array<{ file: RoutedLoraFile; resolved: ResolvedWeights; shared: number; note: string }> = []
  const seenParents = new Set<string>()
  for (const { file, resolved } of resolvedFiles) {
    if (childParents.has(file.meta.run)) continue
    let shared = resolved.shared
    let note = ''
    if (file.meta.parents.length > 0) {
      if (file.meta.parents.some(p => seenParents.has(p))) {
        shared = 0.0
        note = SIBLING_NOTE
      }
      for (const p of file.meta.parents) seenParents.add(p)
    }
    if (resolved.coefs.length === 0 && shared === 0.0) continue
    entries.push({ file, resolved, shared, note })
  }

  let scale = 1.0
  if (auto && entries.length > 0) {
    const scaled = entries.map(({ file, shared }) => file.strength * shared)
    const norm = Math.sqrt(sumLoop(scaled.map(s => s * s)))
    if (norm > limit) scale = limit / norm
  }

  return entries.map(({ file, resolved, shared, note }) => ({
    name: file.name,
    run: file.meta.run,
    strength: file.strength * scale,
    shared,
    magnitude_factor: resolved.magnitude_factor,
    coefs: resolved.coefs,
    labels: [...file.meta.labels],
    triggers: [...file.meta.triggers],
    strip_trigger: file.meta.strip_trigger,
    note,
  }))
}

export function routedLoraTag(plan: RoutedFilePlan): string {
  const experts = plan.coefs.map(([k, c]) => `:e${k}=${formatG(c)}`).join('')
  return `<lora:${plan.name}:${formatG(plan.strength)}:rc=1:sh=${formatG(plan.shared)}:mf=${formatG(plan.magnitude_factor)}${experts}>`
}

export function routedSummary(plans: RoutedFilePlan[]): RoutedSummaryLine[] {
  return plans.map(plan => ({
    name: plan.name,
    shortName: shortFileName(plan.name),
    strength: plan.strength,
    shared: plan.shared,
    artists: plan.coefs.map(([k, coef]) => ({
      label: plan.labels[k] || plan.triggers[k] || `e${k}`,
      trigger: plan.triggers[k] || '',
      coef,
    })),
    note: plan.note,
  }))
}

export function skippedParentRuns(routed: RoutedLoraState, isAnima = true): Set<string> {
  const card = normalizeRouted(routed)
  if (!card.on || !isAnima) return new Set()
  const active = card.files.filter(f => f.on && f.meta.triggers.length > 0 && f.strength > 0)
  const childParents = new Set<string>()
  for (const f of active) {
    for (const p of f.meta.parents) childParents.add(p)
  }
  const skipped = new Set<string>()
  for (const f of active) {
    if (childParents.has(f.meta.run)) skipped.add(f.meta.run)
  }
  return skipped
}

export function addRoutedFile(
  state: RoutedLoraState,
  name: string,
  meta: RoutedLoraMeta,
): { state: RoutedLoraState; added: boolean; reason?: string } {
  const cleanName = name.trim()
  if (!cleanName) return { state, added: false, reason: '파일 이름이 비어 있습니다.' }
  const existingIdx = state.files.findIndex(f => f.name.toLowerCase() === cleanName.toLowerCase())
  if (existingIdx >= 0) {
    const next = state.files.map((f, i) => (i === existingIdx ? { ...f, on: true, meta: { ...meta } } : f))
    return { state: { ...state, on: true, files: next }, added: false, reason: '이미 추가된 파일입니다.' }
  }
  if (state.files.length >= MAX_ROUTED_FILES) {
    return { state, added: false, reason: `최대 ${MAX_ROUTED_FILES}개까지 추가할 수 있습니다.` }
  }
  const initialArtists: Record<string, number> = {}
  if (meta.triggers.length === 1) {
    initialArtists[meta.triggers[0]] = 1.0
  }
  const newFile: RoutedLoraFile = {
    on: true,
    name: cleanName,
    strength: 1.0,
    shared: 'auto',
    artists: initialArtists,
    meta: {
      name: cleanName,
      run: meta.run || runOf(shortFileName(cleanName)),
      triggers: [...meta.triggers],
      labels: [...meta.labels],
      axis: meta.axis || '',
      strip_trigger: meta.strip_trigger !== false,
      separator: meta.separator || ', ',
      num_experts: meta.num_experts ?? meta.triggers.length,
      parents: [...(meta.parents || [])],
    },
  }
  return {
    state: {
      ...state,
      on: true,
      files: [...state.files, newFile],
    },
    added: true,
  }
}
