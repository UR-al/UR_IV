import { describe, expect, it } from 'vitest'
import { DEFAULT_PROMPT_SECTIONS } from './promptSections'
import { DEFAULT_LORA_MIX } from './loraMixPlan'
import { ROUTED_DEFAULT } from './routedLoraPlan'
import { applyRestore, type RestoreTarget } from './imageRestore'
import { cloneCombination, combinationKey, compareStacks, liveCombination, planCombination, ratioText,
  trialMembers, updatePair, withResult, type LibraryTrial } from './loraLibrary'
import type { LabCell } from './xyzLab'

function fixture() {
  const target: RestoreTarget = {
    widgets: { total_prompt_display: 'sea, night', main_prompt_text: 'sea, night', neg_prompt_text: 'fog',
      seed_input: '9007199254740993', model_combo: 'Base.safetensors' },
    order: DEFAULT_PROMPT_SECTIONS, family: 'anima', backendId: 'test', comfy: true,
    enabled: () => true, items: () => ['Base.safetensors', 'other/XL.safetensors'],
    lora: { stack: [{ name: 'sky', weight: -25, enabled: true, triggerWords: ['moon'] }],
      mix: { ...DEFAULT_LORA_MIX }, routed: { ...ROUTED_DEFAULT, files: [] } },
    setPrompt() { throw new Error('The prompt must stay untouched') },
  }
  const card = liveCombination(target, 'one.png')
  card.id = 'one'
  card.name = '바다'
  card.stack[0].weight = -74
  card.stack[0].triggerWords.push('sea')
  card.stack.push(
    { name: 'off', enabled: false, weight: 0, triggerWords: [] },
    { name: 'excluded', enabled: true, weight: 70, triggerWords: [], mixGroup: 'off' },
    { name: 'coast', enabled: true, weight: 40, triggerWords: [], mixShare: 0, mixBlock: 'face' },
    { name: 'stars', enabled: true, weight: 65, triggerWords: [], mixShare: 0.35 },
  )
  card.mix.on = true
  card.mix.norm = 'l1'
  const trial: LibraryTrial = { source: cloneCombination(card), pair: ['coast','sky'], workspace: false }
  const cell: LabCell = { status: 'done', path: 'result.png', index: 1, offsets: [1], label: '1:0',
    attempt: 0, shares: { stars: 0.35, coast: 1, sky: 0 } }
  return { card, target, live: target.lora!, trial, cell }
}

describe('LoRA 조합의 독립 편집과 T2I 적용', () => {
  it('copies the stack including trigger words, groups, dormant entries and zero, and undoes exactly once', () => {
    const { card, target, live } = fixture()
    const before = structuredClone(live), widgets = { ...target.widgets }
    expect(live.stack[0].triggerWords).toEqual(['moon'])
    const plan = planCombination(card, target)
    expect(plan.rows.map(r => r.id)).toEqual(['stack','mix'])
    expect(plan.blocked).toBe('')
    const receipt = applyRestore(plan.rows, target)
    expect(live.stack).toEqual(card.stack)
    expect(live.mix).toEqual(card.mix)
    card.stack[0].triggerWords.push('separate')
    expect(live.stack[0].triggerWords).toEqual(['moon','sea'])
    expect(live.stack[3].mixShare).toBe(0)
    expect(target.widgets).toEqual(widgets)
    expect(receipt.undo()).toEqual({ reverted: 2, kept: 0 })
    expect(live).toEqual(before)
    expect(receipt.undo().reverted).toBe(0)
  })
  it('keeps subsequent edits in the stack, while reverting the independently applied Mix', () => {
    const { card, target, live } = fixture()
    const receipt = applyRestore(planCombination(card, target).rows, target)
    live.stack.reverse()
    expect(receipt.undo()).toEqual({ reverted: 1, kept: 1 })
    expect(live.stack[0].name).toBe('stars')
    expect(live.mix.on).toBe(false)
  })
  it('offers only an unambiguous same-family model, and only switches if explicitly included', () => {
    const { card, target } = fixture()
    card.model = 'XL'
    const plan = planCombination(card, target)
    expect(plan.modelChanged && plan.canSwitch).toBe(true)
    applyRestore(plan.rows, target).undo()
    expect(target.widgets.model_combo).toBe('Base.safetensors')
    target.managed = { model: 'Base.safetensors', clip: 'te' }
    const managed = planCombination(card, target)
    const receipt = applyRestore([managed.modelRow, ...managed.rows], target)
    expect(target.managed).toEqual({ model: 'other/XL.safetensors', clip: 'te' })
    receipt.undo()
    expect(target.managed.model).toBe('Base.safetensors')
    target.items = () => ['local/XL.safetensors','shared/XL.ckpt']
    expect(planCombination(card, target).canSwitch).toBe(false)
    card.family = 'sdxl'
    target.items = () => ['XL']
    expect(planCombination(card, target).canSwitch).toBe(false)
  })
  it('guards empty/disabled stacks, Krea and manual prompt conflicts', () => {
    const { card, target } = fixture()
    target.widgets.total_prompt_display = '<lora:sky:0.50>, <lora:off:0.1>'
    expect(planCombination(card, target).conflicts).toEqual(['sky'])
    card.stack[0].name = 'studio/sky.safetensors'
    expect(planCombination(card, target).conflicts).toEqual(['studio/sky.safetensors'])
    target.widgets.total_prompt_display = '<lora:other/sky:0.50>'
    expect(planCombination(card, target).conflicts).toEqual([])
    target.family = 'krea2'
    expect(planCombination(card, target).blocked).toContain('Krea')
    target.family = 'anima'
    card.stack.forEach(e => { e.enabled = false })
    expect(planCombination(card, target).blocked).toBeTruthy()
    card.stack = []
    expect(planCombination(card, target).blocked).toBeTruthy()
  })
  it('compares by occurrence and reports order, trigger, block and on/off changes', () => {
    const { card } = fixture()
    const other = cloneCombination(card)
    const removed = other.stack.splice(1, 1)[0]
    other.stack.push({ ...other.stack[0], weight: 50 })
    other.stack[0].triggerWords = []
    other.stack[1].enabled = false
    other.stack[2].mixBlock = 'b1'
    const rows = compareStacks(card, other)
    expect(rows[0].wordsChanged).toBe(true)
    expect(rows[1].left.name).toBe(removed.name)
    expect(rows[1].right).toBeUndefined()
    expect(rows[2].moved && rows[2].different).toBe(true)
    expect(rows[3].different).toBe(true)
    expect(rows[rows.length - 1].left).toBeUndefined()
  })
})

describe('XYZ 비중 실험', () => {
  it('swaps a repeated selection without rewriting an earlier result pair', () => {
    const { trial } = fixture()
    const swapped = updatePair(trial.pair,0,'sky')
    expect(swapped).toEqual(['sky','coast'])
    expect(updatePair(swapped,1,'stars')).toEqual(['sky','stars'])
    expect(trial.pair).toEqual(['coast','sky'])
  })
  it('orders pairs by the stack, retains other shares, skips disabled/excluded, and leaves Mix as it was', () => {
    const { trial } = fixture()
    trial.source.mix.on = false
    expect(trialMembers(trial.source).map(e => e.name)).toEqual(['sky','coast','stars'])
    expect(ratioText(trial)).toBe('0:1:0.35, 1:1:0.35, 1:0:0.35')
    trial.pair = ['sky', 'stars']
    expect(ratioText(trial,5)).toBe('1:0:0, 1:0:0.5, 1:0:1, 0.5:0:1, 0:0:1')
    expect(trial.source.mix.on).toBe(false)
    trial.source.mix.apply_all = false
    expect(ratioText(trial)).toBe('')
  })
  it('imports shares by filename with an optional cover, never by cell position', () => {
    const { trial, card, cell } = fixture()
    const key = combinationKey(card)
    const changed = withResult(trial, card, cell, true)
    expect(changed.stack.map(e => e.weight)).toEqual(card.stack.map(e => e.weight))
    expect(changed.stack.map(e => e.mixShare)).toEqual([0,undefined,undefined,1,0.35])
    expect(changed.cover).toBe(cell.path)
    expect(withResult(trial, card, cell, false).cover).toBe('one.png')
    expect(combinationKey(card)).toBe(key)
  })
  it('rejects partial, stale or invalid results instead of applying them to a different draft', () => {
    const { trial, card, cell } = fixture()
    const invalid: LabCell['shares'][] = [undefined, { sky: 1 }, { sky: 1, coast: 1, extra: 0 },
      ...[NaN, -0.1, 5.5].map(sky => ({ ...cell.shares, sky }))]
    for (const shares of invalid) {
      expect(() => withResult(trial,card,{ ...cell, shares }, true)).toThrow()
    }
    expect(() => withResult(trial,card,{ ...cell, status:'failed' }, true)).toThrow()
    expect(() => withResult(trial,{ ...card, id:'two' },cell,true)).toThrow()
    card.stack[0].weight++
    expect(() => withResult(trial,card,cell,true)).toThrow()
  })
})
