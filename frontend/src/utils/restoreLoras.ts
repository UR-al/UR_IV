import type { LoraEntry } from '../types/bridge'
import { connectedLoras, type PictureInfo } from './galleryMetadata'
import { MIX_LIMIT_MAX, MIX_LIMIT_MIN, effectiveMixShare, type LoraMixState } from './loraMixPlan'
import { appendPromptText, commentSegments } from './promptComments'
import { imageLoraPattern } from './promptDiff'
import { change, type LiveLora, type TransferRow, type Write } from './xyzTransfer'

export interface LoraChoice { name: string; runtimeName?: string; backendAvailable?: boolean; triggerWords?: string[] }
export interface RestoreRow extends TransferRow {
  missing?: boolean
  auto?: boolean
  inline?: { key: string; tag: string }
}

export function row(id: string, label: string, from: string, to: string): RestoreRow {
  return { id, label, from, to, note: '', reason: '', writes: [] }
}

const clean = (name: string) => name.trim().replace(/\\/g, '/').toLowerCase()
  .replace(/\s*\[[0-9a-f]{6,64}\]$/, '').replace(/\.(safetensors|ckpt|pt2?|pth|bin|sft|pkl)$/i, '')
const leaf = (name: string) => clean(name).split('/').pop()!
export const overlaps = (a: string, b: string) =>
  clean(a) === clean(b) || (leaf(a) === leaf(b) && (!clean(a).includes('/') || !clean(b).includes('/')))
const safeRelative = (name: string) => !!name && !/^[\\/]|[:<>\r\n\0]|(?:^|[\\/])\.\.?(?:[\\/]|$)/.test(name)

// Prefer a full catalog path. A basename is only safe if it identifies one file.
export function fileMatches<T>(name: string, items: readonly T[], names: (item: T) => string[]): T[] {
  if (!safeRelative(name)) return []
  const path = clean(name)
  const exact = items.filter(item => names(item).some(n => clean(n) === path))
  if (exact.length || path.includes('/')) return exact
  return items.filter(item => names(item).some(n => leaf(n) === path))
}

interface Token { tag: string; name: string; weight: number; simple: boolean; key: string }
function token(tag: string): Token {
  const [type, file = '', raw = '1', ...extras] = tag.slice(1,-1).split(':')
  const name = file.trim(), weight = Number(raw)
  const simple = type.toLowerCase() === 'lora' && safeRelative(name) && !extras.length
    && /^-?(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw) && weight >= -1 && weight <= 2
    && Math.abs(weight * 100 - Math.round(weight * 100)) < 1e-7
  return { tag, name, weight, simple, key: clean(name) }
}

// Comments are not live tags. Keep the exact surrounding text for inline-only edits.
export function promptParts(text = '', replacements?: Map<string, string>) {
  if (typeof text !== 'string') text = ''
  const tokens: Token[] = []
  const parts = commentSegments(text).map(segment => {
    if (segment.comment) return segment.text
    return segment.text.split(imageLoraPattern).map((part, index) => {
      if (!(index % 2)) return part
      const item = token(part)
      tokens.push(item)
      return replacements ? replacements.get(item.key) ?? part : ''
    }).join('')
  })
  let body = parts.join('')
  if (tokens.length && !replacements) {
    body = body.replace(/,[ \t]*(?:,[ \t]*)+/g, ', ').replace(/^[\s,]+|[\s,]+$/g, '')
  }
  return { body, tokens }
}

export function restoredText(current: string, body: string | undefined, replacements: Map<string,string>) {
  const rewritten = promptParts(current, replacements)
  if (body === undefined) return rewritten.body
  const tags = rewritten.tokens.map(t => replacements.get(t.key) ?? t.tag)
  return tags.length ? appendPromptText(body, tags.join(', ')) : body
}

export function imageLoras(data: PictureInfo) {
  const inline = promptParts(data.prompt).tokens
  const attached = connectedLoras(data).map(value => token('<lora:' + value + '>'))
  if (!attached.length) return inline
  // AIStudioLoraStack's display list can also echo negative and commented tags.
  // Neither should implicitly add an entry to the positive stack.
  const excluded = [data.prompt, data.negative].flatMap((text, i) => {
    if (typeof text !== 'string') return []
    return commentSegments(text).flatMap(s => i === 0 && !s.comment ? [] :
      s.text.split(imageLoraPattern).filter((_, index) => index % 2).map(token))
  })
  return inline.concat(attached.filter(t => !excluded.some(e => overlaps(e.key, t.key)) &&
    !inline.some(i => i.tag === t.tag || (i.simple && t.simple && i.key === t.key && i.weight === t.weight))))
}

function insert(stack: LoraEntry[], entry: LoraEntry): Write {
  const expected = JSON.stringify(entry)
  const matches = () => fileMatches(entry.name, stack, item => [item.name])
  return {
    matches(applied) {
      const found = matches()
      return applied ? found.length === 1 && JSON.stringify(found[0]) === expected : !found.length
    },
    set(apply) {
      if (apply) stack.push(entry)
      else stack.splice(stack.indexOf(matches()[0]), 1)
    },
  }
}

export function loraRows(data: PictureInfo, current: string, live: LiveLora | undefined,
  catalog: readonly LoraChoice[] | null, loading: boolean) {
  const incoming = imageLoras(data)
  const active = promptParts(current).tokens
  const output: RestoreRow[] = []
  if (!incoming.length) {
    const item = row('lora', 'LoRA', '', '')
    item.missing = true
    if (Array.isArray(data.prompt_candidates) && data.prompt_candidates.some(c => c?.display_loras?.length)) {
      item.reason = '샘플러별 LoRA가 달라 선택할 수 없습니다.'
      item.missing = false
    }
    output.push(item)
  }
  const named = (entry: {name: string}) => [entry.name]
  const ids = new Set<string>()
  const additions = new Map<string, RestoreRow>()
  const ambiguous = '같은 파일을 가리키는 이름이 여러 개라 대상을 결정할 수 없습니다.'
  for (const tag of incoming) {
    if (ids.has(tag.key)) continue
    ids.add(tag.key)
    const item = row('lora:' + tag.key, 'LoRA · ' + (tag.name || '이름 없음'), '없음', tag.simple ? tag.weight.toFixed(2) : tag.tag)
    output.push(item)
    const found = fileMatches(tag.name, live?.stack ?? [], named)
    const inline = fileMatches(tag.name, active, named)
    const entry = found[0]
    if (!tag.simple) item.reason = '단일 가중치(-1~2, 소수 두 자리)만 복원할 수 있습니다.'
    else if (!live) item.reason = 'LoRA 스택을 사용할 수 없습니다.'
    else if (incoming.some(other => other !== tag && overlaps(tag.key, other.key)) ||
        found.length + inline.length > 1) item.reason = ambiguous
    else if (live.routed.on && fileMatches(tag.name, live.routed.files.filter(f => f.on), named).length)
      item.reason = 'Routed LoRA에서 사용 중인 파일입니다.'
    else if (inline.length) {
      const previous = inline[0]
      item.from = previous.simple ? previous.weight.toFixed(2) : previous.tag
      if (!previous.simple) item.reason = '현재 프롬프트에 복합 LoRA 설정이 있습니다.'
      else if (tag.weight !== previous.weight) {
        item.inline = { key: previous.key, tag: '<lora:' + previous.name + ':' + tag.weight.toFixed(2) + '>' }
        item.note = '최종 프롬프트 안의 가중치만 변경'
        item.auto = true
      }
    } else if (entry) {
      item.from = entry.enabled ? (entry.weight / 100).toFixed(2) : '꺼짐'
      if (effectiveMixShare(entry, live.mix) !== 1) {
        item.reason = 'Mix 비중이 적용돼 원래 가중치를 알 수 없습니다.'
        continue
      }
      const resolve = () => {
        const list = live.stack.filter(e => e.name === entry.name)
        return list.length === 1 ? list[0] : undefined
      }
      if (!entry.enabled) item.writes.push(change(entry, 'enabled', true, resolve))
      const next = Math.round(tag.weight * 100)
      if (next !== entry.weight) item.writes.push(change(entry, 'weight', next, resolve))
      item.auto = entry.enabled
    } else {
      const choices = fileMatches(tag.name, catalog ?? [], l => [l.runtimeName || l.name, l.name])
      const choice = choices[0]
      const name = choice?.runtimeName || choice?.name
      if (loading) item.reason = 'LoRA 목록 확인 중…'
      else if (!catalog) item.reason = 'LoRA 목록을 불러올 수 없습니다.'
      else if (choices.length > 1) item.reason = '목록에 같은 이름이 여러 개입니다.'
      else if (!name || !safeRelative(name) || choice.backendAvailable === false) item.reason = '현재 백엔드에 없는 LoRA입니다.'
      else if (live.stack.some(e => overlaps(e.name, name)) || active.some(e => overlaps(e.key, name))) item.reason = ambiguous
      else if (additions.has(clean(name))) {
        additions.get(clean(name))!.reason = ambiguous
        item.reason = ambiguous
      }
      else {
        additions.set(clean(name), item)
        item.writes.push(insert(live.stack, { name, enabled: true, weight: Math.round(tag.weight * 100),
          triggerWords: choice.triggerWords ?? [] }))
        item.note = '스택에 추가 · 트리거 단어는 자동 삽입하지 않음'
      }
    }
  }
  const negative = promptParts(data.negative).tokens
  if (negative.length) output.push({ ...row('negative-lora','네거티브 LoRA','',negative.map(t => t.tag).join(', ')),
    reason: '네거티브 안의 LoRA는 현재 설정을 유지합니다.' })
  return output
}

export function mixLabel(mix: LoraMixState) {
  return !mix.on ? '꺼짐' : [mix.norm === 'off' ? 'cap off' : mix.norm + '<=' + mix.limit,
    mix.equalize && 'equalize', mix.emphasis && 'emphasis', mix.fit && 'fit',
    mix.order_free_dora && 'order-free DoRA'].filter(Boolean).join(', ')
}

// Only the fields written by core.lora_mix.lora_mix_infotext are recoverable.
// File groups, shares, routing and apply_all cannot be inferred from this text.
export function mixRow(text: string, mix: LoraMixState) {
  const item = row('mix', 'LoRA Mix', mixLabel(mix), text)
  const [cap, ...options] = text.split(/,\s*/)
  const match = /^(l1|l2)<=(\d+(?:\.\d+)?)$/.exec(cap)
  const limit = match ? Number(match[2]) : mix.limit
  if ((!match && cap !== 'cap off') || limit < MIX_LIMIT_MIN || limit > MIX_LIMIT_MAX ||
      options.some(o => !['equalize','emphasis','fit','order-free DoRA'].includes(o))) {
    item.reason = '저장된 Mix 형식을 해석할 수 없습니다.'
    return item
  }
  const next: LoraMixState = { ...mix, on: true, norm: match ? match[1] as 'l1' | 'l2' : 'off', limit,
    equalize: options.includes('equalize'), emphasis: options.includes('emphasis'), fit: options.includes('fit'),
    order_free_dora: options.includes('order-free DoRA') }
  for (const key of Object.keys(next) as (keyof LoraMixState)[]) {
    if (next[key] !== mix[key]) item.writes.push(change(mix, key, next[key]))
  }
  item.note = '파일별 그룹과 비중은 유지'
  return item
}
