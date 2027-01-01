import { describe, expect, it } from 'vitest'
import { DEFAULT_PROMPT_SECTIONS } from './promptSections'
import { DEFAULT_LORA_MIX } from './loraMixPlan'
import { ROUTED_DEFAULT } from './routedLoraPlan'
import { applyRestore, blockedReason, currentSettings, restoreRows, selectable, type RestoreTarget } from './imageRestore'
import { imageLoras, promptParts, type LoraChoice } from './restoreLoras'
import type { PictureInfo } from './galleryMetadata'

function picture(fields: Partial<PictureInfo> = {}): PictureInfo {
  return { path: 'summer.png', filename: 'summer.png', ...fields }
}
function fixture() {
  const items: Record<string, string[]> = {
    model_combo: ['Sea.safetensors', 'local/Harbor.safetensors', 'a/Cloud.ckpt', 'b/Cloud.safetensors'],
    sampler_combo: ['Euler', 'Euler a'], scheduler_combo: ['normal', 'karras'],
  }
  const target: RestoreTarget = {
    widgets: {
      steps_input: '28', cfg_input: '4.5', seed_input: '-1', model_combo: 'Sea.safetensors',
      sampler_combo: 'Euler', scheduler_combo: 'normal', width_input: '1024', height_input: '1024',
      main_prompt_text: 'sea, night', total_prompt_display: 'sea, night', neg_prompt_text: 'blurry',
    },
    order: DEFAULT_PROMPT_SECTIONS, family: 'anima', backendId: 'test', comfy: true,
    enabled: () => true, items: key => items[key] ?? [],
    lora: { stack: [{ name: 'port/sky.safetensors', weight: 80, triggerWords: [], enabled: true }],
      mix: { ...DEFAULT_LORA_MIX }, routed: { ...ROUTED_DEFAULT, files: [] } },
    setPrompt: patch => Object.assign(target.widgets, patch),
  }
  function list(data: Partial<PictureInfo>, catalog?: LoraChoice[]) {
    return restoreRows(picture(data), target, catalog)
  }
  const row = (id: string, data: Partial<PictureInfo>, catalog?: LoraChoice[]) =>
    list(data, catalog).find(r => r.id === id)!
  return { target, widgets: target.widgets, lora: target.lora!, items, list, row }
}

describe('이미지의 T2I 설정 부분 복원', () => {
  it('defaults to changed Steps, CFG and weights already in use, then preserves a later edit on undo', () => {
    const { target, widgets, lora, list } = fixture()
    const before = { ...widgets }
    const choices = list({ parameters: { Steps: 33, 'CFG scale': 6, Seed: 22, Model: 'Harbor', Size: '832x1216' },
      prompt: 'beach, <lora:sky:0.55>', negative: 'watermark' }).filter(r => selectable(r) && r.auto)
    expect(choices.map(r => r.id)).toEqual(['steps', 'cfg', 'lora:sky'])
    const result = applyRestore(choices, target)
    expect(widgets).toEqual({ ...before, steps_input: '33', cfg_input: '6' })
    expect(lora.stack[0].weight).toBe(55)
    widgets.cfg_input = '7'
    expect(result.changes[1]).toEqual({ label: 'CFG', from: '4.5', to: '6' })
    expect(currentSettings(target)).toContainEqual({ label: 'CFG', to: '7' })
    expect(currentSettings(target)).toContainEqual({ label: 'LoRA · port/sky.safetensors', to: '0.55' })
    lora.stack = lora.stack.map(entry => ({ ...entry }))
    expect(result.undo()).toEqual({ reverted: 2, kept: 1 })
    expect(widgets).toEqual({ ...before, cfg_input: '7' })
    expect(lora.stack[0].weight).toBe(80)
    expect(result.undo().reverted).toBe(0)
  })

  it('round trips a full uint64 only when the original decimal seed is available on standard ComfyUI', () => {
    const { widgets, target, row } = fixture()
    const max = '18446744073709551615'
    const data = { source: 'comfyui', can_apply: true, parameters: { Seed: Number(max) }, params_line: 'Seed: ' + max }
    const saved = applyRestore([row('seed', data)], target)
    expect(widgets.seed_input).toBe(max)
    saved.undo()
    expect(widgets.seed_input).toBe('-1')
    for (const value of ['', 'Seed: 23', 'Seed: 18446744073709551616']) {
      expect(selectable(row('seed', { ...data, params_line: value }))).toBe(false)
    }
    target.comfy = false
    expect(row('seed', data).reason).toContain('4294967295')
    target.comfy = true
    target.family = 'krea2'
    expect(row('seed', data).reason).toContain('4294967295')
    applyRestore([row('seed', { params_line: 'Model: "sea, Seed: 42", Seed: 0' })], target)
    expect(widgets.seed_input).toBe('0')
  })

  it('rejects ambiguous graphs, read failures and unavailable parameters without fabricating defaults', () => {
    const { list } = fixture()
    for (const bad of [{ source: 'comfyui' }, { can_apply: false }, { metadata_ambiguous: true }, { unavailable: true }, { error: 'bad' }]) {
      expect(blockedReason(picture(bad))).toBeTruthy()
      expect(list({ ...bad, prompt: 'ignore me', parameters: { Steps: 31 } })).toEqual([])
    }
    const missing = list({ size: '832 × 1216', prompt: '', parameters: { Steps: '28.0', 'CFG scale': 4.5 } })
    expect(missing.filter(selectable)).toEqual([])
    expect(missing.find(r => r.id === 'size')?.missing).toBe(true)
    expect(missing.find(r => r.id === 'steps')?.missing).toBe(false)
  })

  it('accepts the original generation Size, keeps a later manual edit to a size pair and respects disabled fields', () => {
    const { row, widgets, target } = fixture()
    const data = { size: '2048 × 2048', parameters: { Size: '832 × 1216' } }
    widgets.random_res_check = 'true'
    const pair = row('size', data)
    expect(pair.note).toContain('랜덤')
    const receipt = applyRestore([pair], target)
    expect([widgets.width_input, widgets.height_input]).toEqual(['832', '1216'])
    widgets.width_input = '888'
    expect(receipt.undo().kept).toBe(1)
    expect(widgets.height_input).toBe('1216')
    target.enabled = key => key !== 'width_input'
    expect(selectable(row('size', data))).toBe(false)
  })

  it('refuses invalid fields and stale writes before changing any setting', () => {
    const { list, widgets, target } = fixture()
    const bad = list({ parameters: { CFG: 0, Steps: 300, Size: '513x560', Seed: '1e3', Model: 'Cloud',
      Sampler: 'unknown', Scheduler: 'unknown' } })
    expect(bad.filter(r => r.reason)).toHaveLength(7)
    expect(bad.some(selectable)).toBe(false)
    const choices = list({ parameters: { Steps: 17, CFG: 8 } })
    widgets.cfg_input = '3'
    expect(() => applyRestore(choices, target)).toThrow()
    expect(widgets.steps_input).toBe('28')
  })

  it('only offers listed model, sampler and scheduler names, including managed workspaces', () => {
    const { list, widgets, target } = fixture()
    target.managed = { model: '', clip: 'keep' }
    const result = applyRestore(list({ parameters: { Model: 'harbor', Sampler: 'euler_a', 'Schedule type': 'KARRAS' } }), target)
    expect(target.managed).toEqual({ model: 'local/Harbor.safetensors', clip: 'keep' })
    expect(widgets.model_combo).toBe('Sea.safetensors')
    expect([widgets.sampler_combo, widgets.scheduler_combo]).toEqual(['Euler a', 'karras'])
    expect(result.undo().reverted).toBe(3)
    expect(target.managed.model).toBe('')
  })

  it('keeps the stack and active inline tags separate from text, even with commented tags', () => {
    const { list, widgets, target, lora } = fixture()
    const original = 'sea, <lora:light:1>, night // <lora:ghost:1>'
    widgets.total_prompt_display = widgets.main_prompt_text = original
    const data = { prompt: 'snow, <lora:light:0.75>, <lora:sky:0.4>, /* <lora:ghost:0.5> */ lake' }
    const choices = list(data).filter(selectable)
    expect(choices.map(r => r.id)).toEqual(['lora:light', 'lora:sky', 'prompt'])
    const saved = applyRestore([choices[0]], target)
    expect(widgets.total_prompt_display).toBe(original.replace(':light:1>', ':light:0.75>'))
    saved.undo()
    const onlyText = applyRestore([choices[2]], target)
    expect(promptParts(widgets.total_prompt_display).tokens.map(t => t.tag)).toEqual(['<lora:light:1>'])
    expect(widgets.total_prompt_display).toContain('/* <lora:ghost:0.5> */')
    expect(widgets.main_prompt_text).toBe(widgets.total_prompt_display)
    expect(lora.stack[0].weight).toBe(80)
    onlyText.undo()
    expect(widgets.total_prompt_display).toBe(original)
  })

  it('undo treats a positive edit and its inline tag as one, keeping a later manual edit independent of negative', () => {
    const { list, widgets, target } = fixture()
    widgets.total_prompt_display = widgets.main_prompt_text = 'outdoors, <lora:star:0.7>'
    const saved = applyRestore(list({ prompt: 'rain, <lora:star:1>', negative: 'artifacts' }), target)
    expect(widgets.total_prompt_display).toContain('<lora:star:1.00>')
    expect(widgets.neg_prompt_text).toBe('artifacts')
    widgets.total_prompt_display = 'manual edit'
    expect(saved.undo()).toEqual({ reverted: 1, kept: 2 })
    expect(widgets.total_prompt_display).toBe('manual edit')
    expect(widgets.neg_prompt_text).toBe('blurry')
  })

  it('adds only a resolved catalog LoRA, without trigger injection, and undoes only that entry', () => {
    const { row, target, lora, widgets } = fixture()
    const data = { prompt: '<lora:shore:0.30>' }
    const spec = { name: 'shore', runtimeName: 'city/shore.safetensors', triggerWords: ['cloud'] }
    for (const catalog of [null, [], [{ ...spec, backendAvailable: false }], [spec, spec]]) {
      expect(selectable(row('lora:shore', data, catalog ?? undefined))).toBe(false)
    }
    const choice = row('lora:shore', data, [spec])
    expect(choice.auto).toBeFalsy()
    const saved = applyRestore([choice], target)
    expect(lora.stack[1]).toMatchObject({ name: spec.runtimeName, enabled: true, weight: 30, triggerWords: ['cloud'] })
    expect(widgets.total_prompt_display).toBe('sea, night')
    lora.stack[0].weight = 65
    saved.undo()
    expect(lora.stack.map(l => l.weight)).toEqual([65])
  })

  it('requires a single simple weight, disregards comments and deduplicates Comfy graph echoes', () => {
    const { row, list } = fixture()
    const data = picture({ prompt: 'port, <lora:sky:.50>', prompt_candidates: [{ display_loras: ['Sky.safetensors:0.5'] }] })
    expect(imageLoras(data)).toHaveLength(1)
    expect(selectable(row('lora:sky', data))).toBe(true)
    for (const prompt of ['<lora:sky:0.5:0.7>', '<lora:sky:0.222>', '<lora:sky:1>, <lora:sky:1>', '<lora:../sky:0.5>',
      '<lora:sky:1.2 // unfinished', '// <lora:sky:1>']) {
      expect(list({ prompt }).filter(selectable).some(r => r.id.startsWith('lora:'))).toBe(false)
    }
    expect(row('prompt', { prompt: 'sky, <lora:broken // comment' }).reason).toBeTruthy()
    expect(row('lora', { prompt_candidates: [{ display_loras: ['a:1'] }, { display_loras: [] }] }).reason).toBeTruthy()
  })

  it('never promotes negative or commented Comfy stack echoes into the positive stack', () => {
    const data = picture({ prompt: 'port // <lora:ghost:1>', negative: 'blur, <lora:sky:0.7>',
      prompt_candidates: [{ display_loras: ['port/sky.safetensors:0.7', 'Ghost:1.0', 'cloud:0.5'] }] })
    expect(imageLoras(data).map(t => t.name)).toEqual(['cloud'])
  })

  it('does not write a weight twice through short names, paths, catalog aliases or inline/stack collisions', () => {
    const { list, widgets } = fixture()
    const alias = { name: 'shore', runtimeName: 'city/port.safetensors' }
    for (const prompt of ['<lora:sky:1>, <lora:port/sky:0.5>', '<lora:port:1>, <lora:shore:0.6>']) {
      expect(list({ prompt }, [alias]).filter(selectable)).toEqual([])
    }
    widgets.total_prompt_display = '<lora:sky:0.5>'
    expect(list({ prompt: '<lora:sky:1>' }).filter(selectable)).toEqual([])
  })

  it('uses the receiving combo spelling and does not claim to restore ignored Krea2 controls', () => {
    const { list, items, target, row } = fixture()
    items.sampler_combo.push('DPM++ 2M SDE')
    expect(row('sampler', { parameters: { Sampler: 'dpmpp_2m_sde' } }).to).toBe('DPM++ 2M SDE')
    expect(row('sampler', { parameters: { Sampler: 'euler_ancestral' } }).to).toBe('Euler a')
    target.family = 'krea2'
    const choices = list({ prompt: 'ocean, <lora:sky:1>', negative: 'text',
      parameters: { Steps: 100, CFG: 11, Size: '128x512', Sampler: 'Euler a', Scheduler: 'Karras', 'LoRA mix': 'cap off' } })
    expect(choices.filter(selectable).map(r => r.id)).toEqual(['prompt'])
    expect(choices.filter(r => r.reason)).toHaveLength(8)
  })

  it('restores only documented Mix options without rewriting group or share information', () => {
    const { row, target, lora } = fixture()
    const original = { ...lora.mix }
    lora.stack[0].mixGroup = 's'
    lora.stack[0].mixShare = .33
    const saved = applyRestore([row('mix', { parameters: { 'LoRA mix': 'l1<=1.25, equalize, fit' } })], target)
    expect(lora.mix).toMatchObject({ on: true, norm: 'l1', limit: 1.25, equalize: true, fit: true })
    expect(lora.stack[0].mixShare).toBe(.33)
    expect(row('lora:sky', { prompt: '<lora:sky:1>' }).reason).toContain('Mix')
    saved.undo()
    expect(lora.mix).toEqual(original)
    expect(row('mix', { parameters: { 'LoRA mix': 'experimental' } }).reason).toBeTruthy()
  })
})
