import { displayParameters, parameterReader, type PictureInfo } from './galleryMetadata'
import { fileMatches, loraRows, mixLabel, mixRow, promptParts, restoredText, row, type LoraChoice, type RestoreRow } from './restoreLoras'
import { planPromptEdit, type PromptPatch } from './promptPatches'
import { stripPromptComments } from './promptComments'
import { change, type TransferTarget } from './xyzTransfer'
import { isKrea2Family } from './generationFamily'

export interface RestoreTarget extends TransferTarget {
  items: (widget: string) => string[]
  comfy: boolean
  highRes?: boolean
}
const positive = 'total_prompt_display', negative = 'neg_prompt_text'
const locked = '현재 T2I에서 변경할 수 없는 항목입니다.'
const numeric = /^-?(?:\d+(?:\.\d*)?|\.\d+)$/
const value = (entry: unknown) => String(entry ?? '')
const seedTitle = (v: string) => v === '-1' ? '랜덤' : v
const enabled = (v: unknown) => v === true || v === 'true'
export const isKreaRestore = (target: RestoreTarget) =>
  target.family === 'krea2' || isKrea2Family(target.widgets.generation_family_combo)

// Match the common Forge labels against Comfy's KSampler names. Always write
// the exact value from the target combo, never an invented option.
function comboKey(name: string) {
  return name.trim().toLowerCase().replace(/[\s_]+/g, ' ').replace(/^dpm\+\+ /, 'dpmpp ')
    .replace(/^dpm2\b/, 'dpm 2').replace(/^(euler|dpm 2|dpmpp 2s) a$/, '$1 ancestral')
    .replace(/^unipc$/, 'uni pc').replace(/^er-sde$/, 'er sde')
}
export const selectable = (r: RestoreRow) => !r.missing && !r.reason && !!(r.writes.length || r.prompt || r.inline)
export function blockedReason(data: PictureInfo) {
  if (data.unavailable || data.error) return '메타데이터를 읽을 수 없습니다.'
  if (data.metadata_ambiguous || (data.source === 'comfyui' && data.can_apply !== true))
    return 'ComfyUI의 샘플러 연결이나 프롬프트가 불명확해 복원할 수 없습니다.'
  if (data.can_apply === false) return '이 이미지에서 복원할 수 있는 생성 설정을 찾지 못했습니다.'
  return ''
}

export function restoreRows(data: PictureInfo, target: RestoreTarget,
  catalog: readonly LoraChoice[] | null = null, loading = false): RestoreRow[] {
  if (blockedReason(data)) return []
  const { widgets, managed, lora } = target
  const krea = isKreaRestore(target)
  const fixedSampler = krea || target.family === 'qwen'
  const get = parameterReader(data)
  const current = (key: string) => value(widgets[key])
  const available = (key: string) => target.enabled(key) && widgets[key] != null
  const rows: RestoreRow[] = []
  function add(id: string, label: string, from: string, to: string) {
    const item = row(id, label, from, to)
    item.missing = !to
    rows.push(item)
    return item
  }
  function number(id: string, label: string, key: string, text: string, min: number, max: number) {
    const prev = current(key)
    const item = add(id, label, prev, text)
    if (!text) return
    const n = Number(text)
    if (!numeric.test(text) || n < min || n > max || (id === 'steps' && !Number.isInteger(n)))
      item.reason = label + ' 범위는 ' + min + '~' + max + '입니다.'
    else if (prev.trim() === '' || Number(prev) !== n) {
      if (!available(key)) item.reason = locked
      else item.writes.push(change(widgets, key, String(n)))
      item.auto = true
    }
  }
  number('steps', 'Steps', 'steps_input', get('steps'), 1, krea ? 80 : target.family === 'qwen' ? 100 : 150)
  number('cfg', 'CFG', 'cfg_input', get('cfg scale') || get('cfg'), 1, krea ? 10 : 30)
  rows.push(...loraRows(data, current(positive), lora, catalog, loading))
  const mix = get('lora mix')
  if (mix && lora) rows.push(mixRow(mix, lora.mix))
  else if (lora?.mix.on) add('mix', 'LoRA Mix', '켜짐', '')

  const seed = get('seed')
  const nextSeed = add('seed', '시드', seedTitle(current('seed_input')), seedTitle(seed))
  if (seed) {
    const raw = Object.entries(displayParameters(data) ?? {}).find(([k]) => k.trim().toLowerCase() === 'seed')?.[1]
    const standard = target.comfy && !krea
    const max = standard ? 18446744073709551615n : 4294967295n
    if (typeof raw === 'number' && !Number.isSafeInteger(raw)) nextSeed.reason = '정확한 시드 원문이 없습니다.'
    else if (seed !== '-1' && (!/^\d{1,20}$/.test(seed) || BigInt(seed) > max))
      nextSeed.reason = '현재 생성 경로의 시드 범위를 벗어납니다. 최대 ' + String(max)
    else if (current('seed_input') !== seed) {
      if (!available('seed_input')) nextSeed.reason = locked
      else nextSeed.writes.push(change(widgets, 'seed_input', seed))
    }
  }

  const model = get('model')
  const oldModel = managed ? managed.model : current('model_combo')
  const modelRow = add('model', '모델', oldModel || '자동 선택', model)
  if (model && oldModel !== model) {
    const matches = fileMatches(model, target.items('model_combo'), v => [v])
    const next = matches[0]
    if (matches.length > 1) modelRow.reason = '동일한 이름이 여러 개 있어 모델을 선택할 수 없습니다.'
    else if (!next && !fileMatches(model, [oldModel], v => [v]).length) modelRow.reason = '현재 모델 목록에서 찾을 수 없습니다.'
    else if (next && next !== oldModel) {
      modelRow.to = next
      if (managed) modelRow.writes.push(change(managed, 'model', next))
      else if (!available('model_combo') || krea) modelRow.reason = locked
      else modelRow.writes.push(change(widgets, 'model_combo', next))
    }
  }

  // Pixel dimensions may be the result of a crop or Hires pass. Use generation Size only.
  const size = get('size')
  const dims = /^(\d{1,5})\s*[x×]\s*(\d{1,5})$/i.exec(size)
  const sizeRow = add('size', '해상도', current('width_input') + ' × ' + current('height_input'),
    dims ? dims[1] + ' × ' + dims[2] : size)
  if (size) {
    const min = krea ? 256 : 64
    if (!dims || dims.slice(1).some(n => +n < min || +n > 4096 || +n % 8))
      sizeRow.reason = min + '~4096 범위의 8 배수만 복원할 수 있습니다.'
    else {
      for (const [i, key] of ['width_input', 'height_input'].entries()) {
        if (Number(current(key)) === Number(dims[i+1])) continue
        if (!available(key)) sizeRow.reason = locked
        else sizeRow.writes.push(change(widgets, key, String(Number(dims[i+1]))))
      }
      if (enabled(widgets.random_res_check) || enabled(widgets.auto_res_check) || target.highRes)
        sizeRow.note = '랜덤·자동 해상도와 고해상도 옵션은 유지돼 실제 크기가 달라질 수 있습니다.'
    }
  }
  for (const [id, label, key, text] of [
    ['sampler', '샘플러', 'sampler_combo', get('sampler')],
    ['scheduler', '스케줄러', 'scheduler_combo', get('schedule type') || get('scheduler')],
  ]) {
    const prev = fixedSampler && id === 'scheduler' ? 'Simple' : current(key)
    const item = add(id, label, prev, text)
    if (!text) continue
    const next = comboKey(text)
    if (fixedSampler && id === 'sampler' && !['euler', 'heun', 'dpmpp sde', 'dpmpp 2m sde'].includes(next)) {
      item.reason = '현재 작업실에서 지원하지 않는 샘플러입니다.'
      continue
    }
    if (comboKey(prev) === next) continue
    const options = target.items(key)
    const matches = options.includes(text) ? [text] : options.filter(s => comboKey(s) === next)
    if (fixedSampler && id === 'scheduler') item.reason = '현재 작업실은 Simple로 고정됩니다.'
    else if (!available(key)) item.reason = locked
    else if (matches.length !== 1) item.reason = '현재 T2I 목록에서 일치하는 항목을 찾을 수 없습니다.'
    else {
      item.to = matches[0]
      item.writes.push(change(widgets, key, item.to))
    }
  }
  for (const [id, label, key, text] of [
    ['prompt', '프롬프트', positive, data.prompt],
    ['negative', '네거티브', negative, data.negative],
  ] as const) {
    const from = promptParts(current(key)).body
    const to = typeof text === 'string' ? promptParts(text).body : ''
    const item = add(id, label, from, to)
    if (!to.trim()) item.missing = true
    else if (from !== to) {
      if (!available(key) || !available(positive)) item.reason = locked
      else if (/<(?:lora|lyco):/i.test(stripPromptComments(to)))
        item.reason = '불완전한 LoRA 태그가 있습니다.'
      else item.prompt = { [key]: to }
    }
  }
  if (krea) {
    for (const r of rows) {
      if (!r.missing && (r.id === 'negative' || r.id.startsWith('lora:') || r.id === 'mix'))
        r.reason = 'Krea2 생성에는 적용되지 않습니다.'
    }
  }
  return rows
}

export function currentSettings(target: RestoreTarget) {
  const { widgets: w, managed, lora } = target
  const krea = isKreaRestore(target)
  const fields: { label: string; to: string }[] = []
  const add = (label: string, v: unknown) => fields.push({ label, to: value(v) || '없음' })
  add('모델', managed ? managed.model || '자동 선택' : w.model_combo)
  add('Steps', w.steps_input)
  add('CFG', w.cfg_input)
  add('시드', seedTitle(value(w.seed_input)))
  if (w.width_input && w.height_input) add('해상도', w.width_input + ' × ' + w.height_input)
  add('샘플러', w.sampler_combo)
  add('스케줄러', krea || target.family === 'qwen' ? 'Simple' : w.scheduler_combo)
  if (!krea && lora) {
    for (const entry of lora.stack)
      add('LoRA · ' + entry.name, entry.enabled ? (entry.weight / 100).toFixed(2) : '꺼짐')
    add('LoRA Mix', mixLabel(lora.mix))
  }
  add('프롬프트', w[positive])
  if (!krea) add('네거티브', w[negative])
  return fields
}

export interface RestoreReceipt {
  labels: string[]
  changes: Pick<RestoreRow, 'label' | 'from' | 'to'>[]
  parameters: boolean
  undo: () => { reverted: number; kept: number }
}

// Each unit is undone only while it still matches the applied value. This lets
// later manual changes survive, including an independently edited negative prompt.
export function applyRestore(items: RestoreRow[], target: RestoreTarget): RestoreReceipt {
  const rows = items.filter(selectable)
  const { widgets } = target
  if (!rows.length || rows.some(r => r.writes.some(w => !w.matches(false)))) throw new Error('설정이 바뀌었습니다. 다시 확인해 주세요.')
  const positiveRows = rows.filter(r => r.inline || r.id === 'prompt')
  const neg = rows.find(r => r.id === 'negative')
  const patches: { before: PromptPatch; after: PromptPatch; count: number }[] = []
  function register(after: PromptPatch, count: number) {
    const before = Object.fromEntries(Object.keys(after).map(k => [k, value(widgets[k])]))
    patches.push({ before, after, count })
  }
  if (positiveRows.length) {
    const replacements = new Map(positiveRows.flatMap(r => r.inline ? [[r.inline.key, r.inline.tag] as const] : []))
    const next = restoredText(value(widgets[positive]), rows.find(r => r.id === 'prompt')?.to, replacements)
    register(planPromptEdit(widgets, target.order, next), positiveRows.length)
  }
  if (neg) register({ [negative]: restoredText(value(widgets[negative]), neg.to, new Map()) }, 1)
  function send(changes: PromptPatch[]) {
    if (changes.length) target.setPrompt(Object.assign({ [positive]: value(widgets[positive]) }, ...changes))
  }
  const normal = rows.filter(r => r.writes.length)
  normal.forEach(r => r.writes.forEach(w => w.set(true)))
  send(patches.map(p => p.after))
  let used = false
  return {
    labels: rows.map(r => r.label),
    changes: rows.map(({ label, from, to }) => ({ label, from, to })),
    parameters: normal.some(r => r.id !== 'model'),
    undo() {
      if (used) return { reverted: 0, kept: rows.length }
      used = true
      const restore = normal.filter(r => r.writes.every(w => w.matches(true)))
      const unchanged = patches.filter(p => Object.keys(p.after).every(k => value(widgets[k]) === p.after[k]))
      restore.forEach(r => r.writes.forEach(w => w.set(false)))
      send(unchanged.map(p => p.before))
      const reverted = restore.length + unchanged.reduce((sum,p) => sum + p.count, 0)
      return { reverted, kept: rows.length - reverted }
    },
  }
}
