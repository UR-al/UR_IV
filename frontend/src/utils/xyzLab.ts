import { parseAxisValues, type XYZAxisDefinition, type XYZResultImage } from './xyzPlot'
import type { LibraryTrial } from './loraLibrary'

export const letters = ['X', 'Y', 'Z'] as const
export const roles = ['가로', '세로', '페이지'] as const

/** text 보존 — 목록에서 일부 값만 고르거나 순서를 바꿔도 범위와 따옴표를 다시 입력할 필요가 없다. */
export interface DraftAxis { id: string; search: string; text: string; order?: number[] }
export const emptyAxis = (): DraftAxis => ({ id: '', search: '', text: '' })

export interface LabAxis {
  slot: number
  id: string
  label: string
  search: string
  values: string[]
  origins: number[]
  text: string
}
export interface Plan { axes: LabAxis[]; count: number; error: string }
export type CellState = 'pending' | 'running' | 'done' | 'failed' | 'cancelled' | 'removed'
export interface LabCell extends XYZResultImage {
  index: number
  offsets: number[]
  status: CellState
  itemId?: string
  attempt: number
  error?: string
  seed?: number
  shares?: Record<string, number>
  blocks?: Record<string, string>
}
export interface Experiment {
  trial?: LibraryTrial
  requestId: string
  axes: LabAxis[]
  backendId: string
  model: string
  family: string
  prompt: string
  negative: string
  cells: LabCell[]
}

export function validateAxis(draft: DraftAxis, def: XYZAxisDefinition) {
  const all = parseAxisValues(draft.text, def.type)
  const origins = draft.order ?? all.map((_, i) => i)
  const values = origins.map(i => all[i])
  if (!values.length || values.some(value => value == null)) throw new Error('축 값을 입력하세요.')
  if (def.type === 'replace' && !draft.search) throw new Error('S/R 검색어를 입력하세요.')
  if (def.type === 'replace' && draft.search.length > 8000) throw new Error('검색어를 8,000자 이내로 줄이세요.')
  for (const value of values) {
    if (def.type === 'choice' && !def.choices?.includes(value)) throw new Error('서버 목록에서 값을 선택하세요.')
    if (def.type === 'text' && value.length > 1000 || def.type === 'replace' && value.length > 8000)
      throw new Error('축 값이 너무 깁니다.')
    if (def.type === 'integer' || def.type === 'number') {
      const n = Number(value)
      if (!Number.isFinite(n) || n < (def.min ?? -Infinity) || n > (def.max ?? Infinity)
        || (def.type === 'integer' && !Number.isInteger(n)) || (['width', 'height'].includes(def.id) && n % 8))
        throw new Error('허용 범위와 간격을 확인하세요.')
    }
  }
  return { values, origins: [...origins] }
}

export function makePlan(drafts: DraftAxis[], definitions: XYZAxisDefinition[]): Plan {
  const used = new Set<string>()
  let error = ''
  const axes = drafts.map((draft, slot) => {
    const def = definitions.find(d => d.id === draft.id)
    const axis = { slot, id: draft.id, label: def?.label ?? '', text: draft.text, search: draft.search }
    if (!draft.id) return { ...axis, values: [''], origins: [0] }
    try {
      if (!def || used.has(draft.id)) throw new Error('서로 다른 지원 축을 선택하세요.')
      used.add(draft.id)
      return { ...axis, ...validateAxis(draft, def) }
    } catch (problem) {
      error ||= letters[slot] + '축 · ' + (problem as Error).message
      return { ...axis, values: [], origins: [] }
    }
  })
  const count = used.size ? axes.reduce((n, a) => n * a.values.length, 1) : 0
  if (count > 256) error = 'XYZ 조합은 최대 256개입니다.'
  return { axes, count, error }
}

export function planPayload(plan: Plan) {
  return plan.axes.filter(a => a.id).map(({ id, search, values }) => ({ id, search, values }))
}

export function restoreDraft(axes: LabAxis[]): DraftAxis[] {
  return axes.map(a => ({ id: a.id, search: a.search, text: a.text, order: a.id ? [...a.origins] : undefined }))
}

// Python itertools.product — Z가 먼저 증가한다. 빈 축은 길이 1, 중복된 값도 별개의 칸이다.
export function makeCells(axes: LabAxis[], itemIds: string[] = []): LabCell[] {
  const cells: LabCell[] = []
  axes[0].values.forEach((_, x) => axes[1].values.forEach((_, y) => axes[2].values.forEach((_, z) => {
    const index = cells.length, offsets = [x, y, z]
    const fields = axes.filter(a => a.id).map(a => [a.label, a.values[offsets[a.slot]]])
    cells.push({ index, offsets, label: fields.map(([k, v]) => k + '=' + v).join(', '), axes: Object.fromEntries(fields),
      itemId: itemIds[index], path: '', status: 'pending', attempt: 0 })
  })))
  return cells
}

export interface Layout { axes: LabAxis[]; changed: boolean; filtered: boolean; at: (x: number, y: number, z: number) => LabCell }
export function project(run: Experiment, plan: Plan): Layout {
  const slots = new Set<number>()
  const mapped: LabAxis[] = []
  // 목록 내 순서 변경·제외와 축 교환은 결과를 다시 만들지 않는다. 새 값은 다음 실험 입력으로만 쓴다.
  if (!plan.error) for (const next of plan.axes) {
    const axis = run.axes.find(a => !slots.has(a.slot) && a.id === next.id && a.search === next.search)
    if (!axis) break
    slots.add(axis.slot)
    const offsets = next.origins.map(i => axis.origins.indexOf(i))
    if (offsets.some((offset, i) => offset < 0 || axis.values[offset] !== next.values[i])) break
    mapped.push({ ...next, slot: axis.slot, origins: offsets })
  }
  const changed = mapped.length !== 3
  const axes = changed ? run.axes.map(a => ({ ...a, origins: a.values.map((_, i) => i) })) : mapped
  function at(x: number, y: number, z: number) {
    const coords = [x, y, z], offsets: number[] = []
    axes.forEach((a, i) => { offsets[a.slot] = a.origins[coords[i]] })
    return run.cells[(offsets[0] * run.axes[1].values.length + offsets[1]) * run.axes[2].values.length + offsets[2]]
  }
  return { axes, changed, filtered: !changed && plan.count !== run.cells.length, at }
}

export const valueAt = (axis: LabAxis, cell: LabCell) => String(cell.axes?.[axis.label] ?? axis.values[axis.origins.indexOf(cell.offsets[axis.slot])] ?? '')
export const displayValue = (value: string) => value === '' ? '비우기' : value
export const canRetry = (cell?: LabCell) => cell?.status === 'failed' || cell?.status === 'cancelled'
export const visibleCell = (layout: Layout, cell: LabCell) => layout.axes.every(a => a.origins.includes(cell.offsets[a.slot]))

export function recordResult(run: Experiment, event: Record<string, any>) {
  if (event.requestId !== run.requestId || event.type !== 'result') return
  // 구 버전 브리지의 성공 이벤트에는 index가 없다.
  const cell = Number.isInteger(event.index) ? run.cells[event.index]
    : event.index == null && event.path ? run.cells.find(c => !c.path && c.label === event.label)
      ?? run.cells.find(c => !c.path) : undefined
  if (!cell || cell.status === 'done' || canRetry(cell) || cell.attempt !== (event.attempt ?? 0)) return
  if (event.ok === false) {
    cell.status = event.cancelled ? 'cancelled' : 'failed'
    cell.error = event.error || '생성에 실패했습니다.'
  } else if (event.path) {
    Object.assign(cell, { path: event.path, label: event.label || cell.label, axes: event.axes ?? cell.axes,
      status: 'done', seed: event.seed, shares: event.shares, blocks: event.blocks, error: undefined })
  }
  return cell
}

export function reflectQueue(run: Experiment, state: { items: {id: string}[]; processing_index: number }) {
  const byId = new Map(state.items.map((item, i) => [item.id, i]))
  for (const cell of run.cells) {
    if (!cell.itemId || !['pending', 'running', 'removed'].includes(cell.status)) continue
    const position = byId.get(cell.itemId)
    cell.status = position == null ? 'removed' : position === state.processing_index ? 'running' : 'pending'
  }
}
