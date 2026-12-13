import { splitCompositionPrompt } from './compositionPrompt'
import { commentSegments, stripPromptComments } from './promptComments'

/**
 * 프롬프트 스냅숏 ↔ 현재 상태 태그/파라미터 diff 순수 유틸리티.
 *
 * - 주석(`//`, `/* *\/`)은 비교 대상 태그에서 제외한다(PromptPanel 과 같은 규칙).
 * - 태그 비교는 LCS 기반으로 순서를 보존하며, 대소문자·연속 공백 차이는 동일 태그로 본다.
 * - 파라미터 diff 는 모델 · 크기(W×H) · 스텝 · CFG · 시드 5항목을 비교한다.
 */

export type TagDiffKind = 'added' | 'removed' | 'unchanged'

export interface TagDiffEntry {
  tag: string
  kind: TagDiffKind
}

export interface TagDiffResult {
  entries: TagDiffEntry[]
  added: string[]
  removed: string[]
  unchanged: string[]
  hasChanges: boolean
}

export type ParamDiffKey = 'model' | 'size' | 'steps' | 'cfg' | 'seed'

export interface PromptParamsLike {
  model?: string | null
  steps?: string | number | null
  cfg?: string | number | null
  seed?: string | number | null
  width?: string | number | null
  height?: string | number | null
}

export interface ParamDiffEntry {
  key: ParamDiffKey
  label: string
  before: string
  after: string
  changed: boolean
}

export interface ParamDiffResult {
  entries: ParamDiffEntry[]
  changed: ParamDiffEntry[]
  hasChanges: boolean
}

const MAX_LCS_CELLS = 100_000

/** 프롬프트 문자열을 태그 배열로 분해한다(주석 제거, 쉼표·줄바꿈 구분). */
export function tokenizePromptTags(text: string | null | undefined): string[] {
  if (!text) return []
  const cleaned = stripPromptComments(String(text))
  const out: string[] = []
  for (const part of cleaned.split(/[,\r\n]+/)) {
    const trimmed = part.trim()
    if (trimmed) out.push(trimmed)
  }
  return out
}

/** 비교용 정규화 키 — 대소문자 · 연속 공백 · 밑줄/공백은 소문자 단일 공백으로 통일하지 않고 공백만 정리한다. */
export function normalizeTagKey(tag: string): string {
  return tag.trim().replace(/\s+/g, ' ').toLowerCase()
}

/** 이미지의 원문은 그대로 두고, 칩과 비교에서만 태그 경계를 해석한다. */
export const imageLoraPattern = /(<(?:lora|lyco):[^<>\r\n]+>)/i
export function imageTags(text = ''): string[] {
  const tags: string[] = []
  for (const line of stripPromptComments(text).split(/[\r\n]+/)) {
    for (const tag of splitCompositionPrompt(line)) {
      // Forge는 구분자 없이 연속된 LoRA도 인식한다. 가중치 그룹 내부는 분리하지 않는다.
      if (/^[(\[{]/.test(tag)) tags.push(tag)
      else for (const part of tag.split(imageLoraPattern)) if (part.trim()) tags.push(part.trim())
    }
  }
  return tags
}

/** 원문의 쉼표, 줄바꿈, 주석은 그대로 남기고 바뀐 태그에만 표시한다. */
export function imagePromptParts(text: string, added: ReadonlySet<string>) {
  const parts: { text: string; kind: 'plain' | 'lora' | 'added' }[] = []
  for (const segment of commentSegments(text)) {
    const raw = segment.text
    let cursor = 0
    if (!segment.comment) {
      const tokens = added.size ? imageTags(raw) : raw.split(imageLoraPattern).filter((_, i) => i % 2)
      for (const token of tokens) {
        const offset = raw.indexOf(token, cursor)
        if (offset < 0) continue
        if (offset > cursor) parts.push({ text: raw.slice(cursor, offset), kind: 'plain' })
        parts.push({ text: token, kind: added.has(normalizeTagKey(token)) ? 'added' : imageLoraPattern.test(token) ? 'lora' : 'plain' })
        cursor = offset + token.length
      }
    }
    if (cursor < raw.length) parts.push({ text: raw.slice(cursor), kind: 'plain' })
  }
  return parts
}

/** Side-by-side image comparison ignores duplicate tags and their position. */
export function compareImageTags(before?: string, after?: string) {
  function unique(text?: string) {
    const tags = new Map<string, string>()
    for (const tag of imageTags(text)) {
      const key = normalizeTagKey(tag)
      if (!tags.has(key)) tags.set(key, tag)
    }
    return tags
  }
  const left = unique(before), right = unique(after)
  const same: string[] = [], removed: string[] = [], added: string[] = []
  for (const [key, tag] of left) (right.has(key) ? same : removed).push(tag)
  for (const [key, tag] of right) if (!left.has(key)) added.push(tag)
  return { same, removed, added }
}

function multisetFallbackDiff(fromTags: string[], toTags: string[]): TagDiffEntry[] {
  const fromCounts = new Map<string, number>()
  const toCounts = new Map<string, number>()
  for (const t of fromTags) {
    const k = normalizeTagKey(t)
    fromCounts.set(k, (fromCounts.get(k) ?? 0) + 1)
  }
  for (const t of toTags) {
    const k = normalizeTagKey(t)
    toCounts.set(k, (toCounts.get(k) ?? 0) + 1)
  }

  const remainingTo = new Map(toCounts)
  const entries: TagDiffEntry[] = []
  for (const t of fromTags) {
    const k = normalizeTagKey(t)
    const avail = remainingTo.get(k) ?? 0
    if (avail > 0) {
      remainingTo.set(k, avail - 1)
      entries.push({ tag: t, kind: 'unchanged' })
    } else {
      entries.push({ tag: t, kind: 'removed' })
    }
  }
  const remainingFrom = new Map(fromCounts)
  for (const t of toTags) {
    const k = normalizeTagKey(t)
    const avail = remainingFrom.get(k) ?? 0
    if (avail > 0) {
      remainingFrom.set(k, avail - 1)
    } else {
      entries.push({ tag: t, kind: 'added' })
    }
  }
  return entries
}

/**
 * 스냅숏 프롬프트(`snapshotText`)에서 현재 프롬프트(`liveText`)로의 태그 수준 diff.
 *
 * - `added`: `liveText` 에 새로 추가된 태그
 * - `removed`: `snapshotText` 에는 있었으나 `liveText` 에서 사라진 태그
 * - `unchanged`: 양쪽에 모두 유지된 태그
 */
export function diffPromptTags(
  snapshotText: string | null | undefined,
  liveText: string | null | undefined,
): TagDiffResult {
  const fromTags = tokenizePromptTags(snapshotText)
  const toTags = tokenizePromptTags(liveText)
  const m = fromTags.length
  const n = toTags.length

  let entries: TagDiffEntry[]
  if (m === 0 && n === 0) {
    entries = []
  } else if (m === 0) {
    entries = toTags.map((tag) => ({ tag, kind: 'added' }))
  } else if (n === 0) {
    entries = fromTags.map((tag) => ({ tag, kind: 'removed' }))
  } else if (m * n > MAX_LCS_CELLS) {
    entries = multisetFallbackDiff(fromTags, toTags)
  } else {
    const fromKeys = fromTags.map(normalizeTagKey)
    const toKeys = toTags.map(normalizeTagKey)
    const cols = n + 1
    const dp = new Uint32Array((m + 1) * cols)
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        if (fromKeys[i] === toKeys[j]) {
          dp[i * cols + j] = dp[(i + 1) * cols + (j + 1)] + 1
        } else {
          const down = dp[(i + 1) * cols + j]
          const right = dp[i * cols + (j + 1)]
          dp[i * cols + j] = down >= right ? down : right
        }
      }
    }

    entries = []
    let i = 0
    let j = 0
    while (i < m && j < n) {
      if (fromKeys[i] === toKeys[j]) {
        entries.push({ tag: toTags[j], kind: 'unchanged' })
        i++
        j++
      } else if (dp[(i + 1) * cols + j] >= dp[i * cols + (j + 1)]) {
        entries.push({ tag: fromTags[i], kind: 'removed' })
        i++
      } else {
        entries.push({ tag: toTags[j], kind: 'added' })
        j++
      }
    }
    while (i < m) {
      entries.push({ tag: fromTags[i++], kind: 'removed' })
    }
    while (j < n) {
      entries.push({ tag: toTags[j++], kind: 'added' })
    }
  }

  const added: string[] = []
  const removed: string[] = []
  const unchanged: string[] = []
  for (const entry of entries) {
    if (entry.kind === 'added') added.push(entry.tag)
    else if (entry.kind === 'removed') removed.push(entry.tag)
    else unchanged.push(entry.tag)
  }

  return {
    entries,
    added,
    removed,
    unchanged,
    hasChanges: added.length > 0 || removed.length > 0,
  }
}

function normStr(val: string | number | null | undefined): string {
  if (val === null || val === undefined) return ''
  return String(val).trim()
}

function normNumOrStr(val: string | number | null | undefined): string {
  const s = normStr(val)
  if (!s) return ''
  const n = Number(s)
  return Number.isFinite(n) ? String(n) : s
}

function formatSize(width: string | number | null | undefined, height: string | number | null | undefined): string {
  const w = normNumOrStr(width)
  const h = normNumOrStr(height)
  if (!w && !h) return ''
  return `${w || '?'}×${h || '?'}`
}

/** 스냅숏 파라미터 ↔ 현재 파라미터 비교 (`model`, `size`, `steps`, `cfg`, `seed`). */
export function diffPromptParams(
  snapshot: PromptParamsLike | null | undefined,
  live: PromptParamsLike | null | undefined,
): ParamDiffResult {
  const s = snapshot ?? {}
  const l = live ?? {}

  const specs: Array<{ key: ParamDiffKey; label: string; before: string; after: string; numeric?: boolean }> = [
    { key: 'model', label: '모델', before: normStr(s.model), after: normStr(l.model) },
    { key: 'size', label: '크기', before: formatSize(s.width, s.height), after: formatSize(l.width, l.height) },
    { key: 'steps', label: '스텝', before: normNumOrStr(s.steps), after: normNumOrStr(l.steps), numeric: true },
    { key: 'cfg', label: 'CFG', before: normNumOrStr(s.cfg), after: normNumOrStr(l.cfg), numeric: true },
    { key: 'seed', label: '시드', before: normNumOrStr(s.seed), after: normNumOrStr(l.seed), numeric: true },
  ]

  const entries: ParamDiffEntry[] = specs.map(({ key, label, before, after }) => ({
    key,
    label,
    before,
    after,
    changed: before !== after,
  }))
  const changed = entries.filter((e) => e.changed)

  return {
    entries,
    changed,
    hasChanges: changed.length > 0,
  }
}
