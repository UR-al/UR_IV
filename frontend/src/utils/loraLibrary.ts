import type { LoraEntry } from '../types/bridge'
import { normalizeLoraMix, effectiveMixGroup, sanitizeMixBlock, type LoraMixState } from './loraMixPlan'
import { fileMatches, overlaps, promptParts, row, type RestoreRow } from './restoreLoras'
import { change } from './xyzTransfer'
import { isKreaRestore, type RestoreTarget } from './imageRestore'
import type { LabCell } from './xyzLab'

export interface Combination {
  id: string
  revision: string
  name: string
  favorite: boolean
  family: string
  model: string
  cover: string
  stack: LoraEntry[]
  mix: LoraMixState
}
export type StackMix = Pick<Combination, 'stack' | 'mix'>
export const strength = (value: number) => (value / 100).toFixed(2)
export const enabledCount = (c: StackMix) => c.stack.filter(entry => entry.enabled).length
export const modelName = (c: Pick<Combination, 'model' | 'family'>) =>
  c.model || (c.family ? c.family.toUpperCase() + ' · 자동 선택' : '자동 선택')

export function cloneStack(stack: LoraEntry[]) {
  return stack.map(entry => ({ ...entry, triggerWords: [...(entry.triggerWords ?? [])] }))
}
export function cloneCombination(c: Combination): Combination {
  return { ...c, stack: cloneStack(c.stack), mix: { ...c.mix } }
}
export function stackKey(stack: LoraEntry[]) {
  return JSON.stringify(stack.map(e => [e.name, e.weight, e.enabled, e.triggerWords ?? [],
    e.mixGroup || '', e.mixShare ?? 1, sanitizeMixBlock(e.mixBlock)]))
}
export function combinationKey(c: Combination) {
  return JSON.stringify([c.name, c.family, c.model, c.cover, stackKey(c.stack), normalizeLoraMix(c.mix)])
}
export function stackLabel(stack: LoraEntry[]) {
  return stack.map(e => e.name + ' ' + (e.enabled ? strength(e.weight) : '꺼짐')
    + (e.mixShare != null ? ' ×' + e.mixShare : '') + (e.mixBlock ? ' · ' + e.mixBlock : '')).join(', ') || '비어 있음'
}
export const mixFields: [keyof LoraMixState, string][] = [
  ['on', 'LoRA Mix'], ['norm', '정규화'], ['limit', '상한'], ['equalize', 'ΔW 보정'],
  ['emphasis', '강조'], ['fit', '맞춤'], ['order_free_dora', 'DoRA 순서 독립'], ['apply_all', '자동 그룹'],
]
export const displayField = (v: boolean | string | number) => typeof v === 'boolean' ? v ? '켜짐' : '꺼짐' : String(v)
function mixSummary(mix: LoraMixState) {
  return mixFields.map(([k, text]) => text + ' ' + displayField(mix[k])).join(' · ')
}

export function compareStacks(a: Combination, b: Combination) {
  const used = new Set<number>()
  const pairs = a.stack.map((e, i) => {
    const j = b.stack.findIndex((v, n) => v.name === e.name && !used.has(n))
    if (j !== -1) used.add(j)
    return [i, j]
  })
  b.stack.forEach((_, j) => { if (!used.has(j)) pairs.push([-1, j]) })
  return pairs.map(([i,j]) => {
    const left = a.stack[i], right = b.stack[j]
    return { left, right, i, j, name: (left ?? right).name, moved: !!left && !!right && i !== j,
      different: !left || !right || i !== j || stackKey([left]) !== stackKey([right]),
      wordsChanged: !!left && !!right && JSON.stringify(left.triggerWords) !== JSON.stringify(right.triggerWords) }
  })
}

export function currentModel(target: RestoreTarget) {
  return String(target.managed ? target.managed.model : target.widgets.model_combo ?? '')
}
export function liveCombination(target: RestoreTarget, cover = ''): Combination {
  const live = target.lora!
  return { id: '', revision: '', name: '현재 T2I', model: currentModel(target), family: target.family,
    cover, favorite: false, stack: cloneStack(live.stack), mix: normalizeLoraMix(live.mix) }
}

/** Reuse the image-restore receipt. Stack order is one unit, Mix and model are independent. */
export function planCombination(c: Combination, target: RestoreTarget) {
  const live = target.lora!
  const old = liveCombination(target)
  const rows: RestoreRow[] = []
  const active = c.stack.filter(e => e.enabled)
  const blocked = isKreaRestore(target) ? 'Krea 2 작업실에서는 일반 LoRA 스택을 사용하지 않습니다.'
    : !active.length ? '적용할 LoRA를 하나 이상 켜세요.' : ''
  const modelChanged = c.family !== old.family || c.model !== old.model
  const candidates = modelChanged && c.family === old.family && c.model
    ? fileMatches(c.model, target.items('model_combo'), v => [v]) : []
  const canSwitch = !!(candidates.length === 1 && (target.managed || target.enabled('model_combo') && target.widgets.model_combo != null))
  const modelRow = row('model', '모델', modelName(old), candidates[0] || modelName(c))
  if (canSwitch && candidates[0] !== old.model) {
    const write = target.managed ? change(target.managed, 'model', candidates[0]) : change(target.widgets, 'model_combo', candidates[0])
    modelRow.writes.push(write)
  }
  const before = stackKey(old.stack), after = stackKey(c.stack)
  if (before !== after) {
    const stack = row('stack', 'LoRA 스택', stackLabel(old.stack), stackLabel(c.stack))
    const copy = cloneStack(c.stack)
    stack.writes.push({
      matches: applied => stackKey(live.stack) === (applied ? after : before),
      set: applied => live.stack.splice(0, live.stack.length, ...cloneStack(applied ? copy : old.stack)),
    })
    rows.push(stack)
  }
  const mix = row('mix', 'LoRA Mix', mixSummary(old.mix), mixSummary(c.mix))
  for (const [key] of mixFields) {
    if (live.mix[key] !== c.mix[key]) mix.writes.push(change(live.mix, key, c.mix[key]))
  }
  if (mix.writes.length) rows.push(mix)
  const tags = promptParts(target.widgets.total_prompt_display).tokens
  const overrides = [...tags, ...live.routed.on ? live.routed.files.filter(f => f.on) : []]
  const conflicts = active.filter(e => overrides.some(t => overlaps(e.name, t.name))).map(e => e.name)
  return { rows, blocked, modelChanged, modelRow, canSwitch: !!modelRow.writes.length, conflicts }
}

export interface LibraryTrial {
  source: Combination
  pair: [string, string]
  workspace: boolean
}
export function trialMembers(c: StackMix) {
  const mix = { ...c.mix, on: true }
  return c.stack.filter(e => e.enabled && effectiveMixGroup(e, mix))
}

/** A duplicate pick swaps the two sides. Never change a pair already captured by a run. */
export function updatePair(pair: [string, string], slot: number, name: string): [string, string] {
  const next: [string, string] = [...pair]
  if (pair[1-slot] === name) next[1-slot] = pair[slot]
  next[slot] = name
  return next
}

// Positional columns are parsed in the real mixed stack's order. Non-pair members
// keep their shares, including zero. The server also checks the prompt order.
export function ratioText(trial: LibraryTrial, steps = 3) {
  const entries = trialMembers(trial.source)
  const [a, b] = trial.pair
  if (a === b || ![a,b].every(name => entries.some(e => e.name === name))) return ''
  const ratios = steps === 5 ? [[1,0], [1,0.5], [1,1], [0.5,1], [0,1]] : [[1,0], [1,1], [0,1]]
  return ratios.map(([x, y]) => entries.map(e => e.name === a ? x : e.name === b ? y : e.mixShare ?? 1).join(':')).join(', ')
}

/** Import actual per-file metadata, never infer weights from the current XYZ grid coordinates. */
export function withResult(trial: LibraryTrial, current: Combination, cell: LabCell, cover: boolean) {
  if (trial.source.id !== current.id || combinationKey(trial.source) !== combinationKey(current))
    throw new Error('실험 후 조합이 변경됐습니다. 원래 조합을 확인한 뒤 다시 실험하세요.')
  if (cell.status !== 'done' || !cell.path || !cell.shares)
    throw new Error('완료된 비중 결과를 선택하세요.')
  const result = cloneCombination(current)
  const members = trialMembers(result)
  if (members.length !== Object.keys(cell.shares).length)
    throw new Error('결과와 조합의 LoRA 목록이 다릅니다.')
  for (const item of members) {
    const share = cell.shares[item.name]
    if (!Object.prototype.hasOwnProperty.call(cell.shares, item.name) || !Number.isFinite(share) || share < 0 || share > 5)
      throw new Error('결과에 유효한 비중이 없습니다. · ' + item.name)
    item.mixShare = share
  }
  result.mix.on = true
  if (cover) result.cover = cell.path
  return result
}
