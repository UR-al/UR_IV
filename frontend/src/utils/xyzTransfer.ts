import type { InjectionKey } from 'vue'
import type { LoraEntry } from '../types/bridge'
import type { LoraMixState } from './loraMixPlan'
import type { RoutedLoraState } from './routedLoraPlan'
import { commentSegments, stripPromptComments } from './promptComments'
import { planPromptEdit, type PromptPatch } from './promptPatches'
import type { PromptSectionKey } from './promptSections'
import { displayValue, valueAt, type Experiment, type LabCell } from './xyzLab'

export interface LiveLora { stack: LoraEntry[]; mix: LoraMixState; routed: RoutedLoraState }
export const xyzLoraKey: InjectionKey<LiveLora> = Symbol('xyz-lora')

export interface TransferTarget {
  widgets: Record<string, any>
  order: readonly PromptSectionKey[]
  setPrompt: (patch: PromptPatch) => void
  lora?: LiveLora
  managed?: { model: string; clip: string }
  family: string
  backendId: string
  enabled: (key: string) => boolean
}

const widgetFor: Record<string, string> = {
  steps: 'steps_input', seed: 'seed_input', cfg_scale: 'cfg_input', width: 'width_input', height: 'height_input',
  sampler_name: 'sampler_combo', scheduler: 'scheduler_combo', model: 'model_combo', text_encoder: 'te_main_input',
  distilled_cfg_scale: 'shift_input', denoising_strength: 'hires_denoising_input',
}
const mixFor: Record<string, keyof LoraMixState> = {
  lora_mix_on: 'on', lora_mix_norm: 'norm', lora_mix_limit: 'limit', lora_mix_equalize: 'equalize',
  lora_mix_emphasis: 'emphasis', lora_mix_fit: 'fit', lora_mix_dora: 'order_free_dora',
}

export interface Write {
  matches: (applied: boolean) => boolean
  set: (apply: boolean) => void
}
export interface TransferRow {
  id: string
  label: string
  from: string
  to: string
  reason: string
  note: string
  writes: Write[]
  prompt?: PromptPatch
}

export function change<T extends object, K extends keyof T>(target: T, key: K, next: T[K], resolve: () => T | undefined = () => target): Write {
  const previous = target[key]
  return {
    matches: applied => {
      const current = resolve()
      return !!current && current[key] === (applied ? next : previous)
    },
    set: apply => {
      const current = resolve()!
      if (!apply && previous === undefined) delete current[key]
      else current[key] = apply ? next : previous
    },
  }
}

const stem = (s: string) => s.toLowerCase().split(/[\\/]/).pop()!.replace(/\.(safetensors|ckpt|pt2?|pth|bin|sft|pkl)$/, '')
const commentaryFreeReplace = (source: string, search: string, replacement: string) =>
  commentSegments(source).map(p => p.comment ? p.text : p.text.split(search).join(replacement)).join('')

function mixEntries(row: TransferRow, target: TransferTarget, cell: LabCell) {
  const shares = row.id === 'lora_mix_shares'
  const values = Object.entries((shares ? cell.shares : cell.blocks) ?? {})
  if (!values.length || !target.lora) { row.reason = '이 결과에 LoRA별 설정이 없습니다.'; return }
  const active = () => target.lora!.stack.filter(e => e.enabled && e.mixGroup !== 'off')
  const enabled = active()
  const matched = new Set<LoraEntry>()
  const from: string[] = [], to: string[] = [], names: string[] = []
  for (const [name, next] of values) {
    const exact = enabled.filter(e => e.name.toLowerCase() === name.toLowerCase())
    const matches = exact.length ? exact : enabled.filter(e => stem(e.name) === stem(name))
    const entry = matches[0]
    if (matches.length !== 1 || matched.has(entry)) {
      row.reason = '스택에 같은 이름의 활성 LoRA가 하나 있어야 합니다. · ' + name
      return
    }
    // 프로필을 다시 불러오면 같은 파일이어도 스택의 객체는 바뀐다. 되돌리기는 현재 파일을 기준으로 한다.
    const filename = entry.name
    const resolve = () => {
      const current = active().filter(e => e.name === filename)
      return current.length === 1 ? current[0] : undefined
    }
    if (shares && typeof next === 'number') {
      const prev = entry.mixShare ?? 1
      if (prev !== next) row.writes.push(change(entry, 'mixShare', next, resolve))
      from.push(String(prev)); to.push(String(next))
    } else if (!shares && typeof next === 'string') {
      const prev = entry.mixBlock || ''
      if (prev !== next) row.writes.push(change(entry, 'mixBlock', next, resolve))
      from.push(prev || 'all'); to.push(next || 'all')
    } else { row.reason = '비중 또는 블록 값을 확인하세요.'; return }
    names.push(name)
    matched.add(entry)
  }
  row.note = names.join(' · ')
  row.from = from.join(' : ')
  row.to = to.join(' : ')
}

/** 선택한 축만 T2I의 기존 위젯·스택에 반영한다. 최종 프롬프트와 원문 입력칸을 한 번에 보낸다. */
export function transferRows(run: Experiment, cell: LabCell, target: TransferTarget): TransferRow[] {
  const { widgets, managed, lora } = target
  return run.axes.filter(a => a.id).map(axis => {
    const id = axis.id, value = valueAt(axis, cell)
    const row: TransferRow = { id, label: axis.label, from: '', to: displayValue(value), note: '', reason: '', writes: [] }
    if (target.backendId !== run.backendId || target.family !== run.family) {
      row.reason = '실험을 실행한 백엔드와 작업실로 돌아가세요.'
    } else if (id === 'prompt_sr' || id === 'negative_sr') {
      const positive = id === 'prompt_sr', key = positive ? 'total_prompt_display' : 'neg_prompt_text'
      const original = positive ? run.prompt : run.negative
      const current = String(widgets[key] ?? '')
      const replace = (source: string) => commentaryFreeReplace(source, axis.search, value)
      let next = replace(current)
      // 같은 실험에서 앞서 적용한 칸이면 원래 검색어를 기준으로 다른 결과도 고를 수 있다.
      const previous = axis.values.find(v => commentaryFreeReplace(original, axis.search, v) === current)
      if (previous !== undefined) next = replace(original)
      row.from = displayValue(previous ?? axis.search)
      if (!stripPromptComments(current).includes(axis.search) && previous === undefined ||
          previous !== undefined && !stripPromptComments(original).includes(axis.search))
        row.reason = '현재 입력창에서 검색어를 찾지 못했습니다.'
      else if (next !== current) {
        row.prompt = positive ? planPromptEdit(widgets, target.order, next) : { [key]: next }
      }
    } else if (id.startsWith('lora_mix_') && lora) {
      const field = mixFor[id]
      if (field) {
        const prev = lora.mix[field]
        const next = typeof prev === 'boolean' ? value === 'True' : typeof prev === 'number' ? Number(value) : value
        row.from = String(prev)
        if (prev !== next) row.writes.push(change(lora.mix, field, next as LoraMixState[typeof field]))
      } else mixEntries(row, target, cell)
      if (!row.reason && !lora.mix.on && field !== 'on' && !run.axes.some(a => a.id === 'lora_mix_on')) {
        row.writes.push(change(lora.mix, 'on', true))
        row.note = [row.note, 'LoRA Mix 켜기'].filter(Boolean).join(' · ')
      }
    } else if (id === 'routed_limit' && lora) {
      row.from = String(lora.routed.limit)
      if (!lora.routed.on || !lora.routed.files.some(f => f.on)) row.reason = 'Routed LoRA에서 파일을 활성화하세요.'
      else if (lora.routed.limit !== Number(value)) row.writes.push(change(lora.routed, 'limit', Number(value)))
    } else if (id === 'text_encoder' && value === 'Use current') {
      row.from = row.to
    } else if (managed && (id === 'model' || id === 'text_encoder')) {
      const key = id === 'model' ? 'model' : 'clip'
      row.from = managed[key] || '자동 선택'
      if (managed[key] !== value) row.writes.push(change(managed, key, value))
    } else {
      const key = widgetFor[id]
      if (!key || !target.enabled(key)) { row.reason = '현재 T2I에서 바꿀 수 없는 설정입니다.'; return row }
      if (id === 'denoising_strength' && String(widgets.hires_options_group) !== 'true') row.reason = 'Hires를 먼저 켜세요.'
      if (id === 'text_encoder' && String(widgets[key] ?? '').includes(',')) row.reason = '기존 TE를 하나만 선택하세요.'
      const prev = String(widgets[key] ?? '')
      const next = id === 'seed' && value === '-1' && Number.isSafeInteger(cell.seed) && cell.seed! >= 0 ? String(cell.seed) : value
      row.from = prev || '기본값'
      row.to = next
      if (next !== value) row.note = '무작위 시드에서 생성에 사용된 값으로 고정'
      if ((id === 'width' || id === 'height') && String(widgets.random_res_check) === 'true')
        row.note = '무작위 해상도가 켜져 있어 생성할 때 크기가 바뀔 수 있습니다.'
      if (prev !== next) row.writes.push(change(widgets, key, next))
    }
    return row
  })
}

export const applicable = (row: TransferRow) => !row.reason && !!(row.writes.length || row.prompt)
export function commitTransfer(rows: TransferRow[], target: TransferTarget) {
  const selected = rows.filter(applicable)
  const writes = selected.flatMap(r => r.writes)
  const prompt: PromptPatch = Object.assign({}, ...selected.map(r => r.prompt ?? {}))
  const promptKeys = Object.keys(prompt)
  const before: PromptPatch = {}
  if (promptKeys.length) {
    if (!promptKeys.includes('total_prompt_display')) {
      prompt.total_prompt_display = String(target.widgets.total_prompt_display ?? '')
      promptKeys.push('total_prompt_display')
    }
    for (const key of promptKeys) before[key] = String(target.widgets[key] ?? '')
  }
  if (writes.some(w => !w.matches(false))) throw new Error('설정이 변경됐습니다. 다시 확인하세요.')
  writes.forEach(w => w.set(true))
  if (promptKeys.length) target.setPrompt(prompt)
  return () => {
    if (writes.some(w => !w.matches(true)) || promptKeys.some(k => target.widgets[k] !== prompt[k])) return false
    writes.forEach(w => w.set(false))
    if (promptKeys.length) target.setPrompt(before)
    return true
  }
}
