import { describe, expect, it } from 'vitest'
import { DEFAULT_PROMPT_SECTIONS } from './promptSections'
import { DEFAULT_LORA_MIX } from './loraMixPlan'
import { ROUTED_DEFAULT } from './routedLoraPlan'
import { emptyAxis, makeCells, makePlan, type Experiment } from './xyzLab'
import { applicable, commitTransfer, transferRows, type TransferTarget } from './xyzTransfer'

function fixture(...settings: [string, string, string?][]) {
  const drafts = settings.map(([id, text, search]) => ({ id, text, search: search ?? '' }))
  while (drafts.length < 3) drafts.push(emptyAxis())
  const { axes } = makePlan(drafts, settings.map(([id]) => ({ id, label: id, type: id.endsWith('_sr') ? 'replace' : 'text' })))
  const run: Experiment = { axes, cells: makeCells(axes), requestId:'req', backendId:'abc', model:'a', family:'anima',
    prompt:'day, tree', negative:'fog // fog\nmist' }
  const target: TransferTarget = {
    order: DEFAULT_PROMPT_SECTIONS, backendId: run.backendId, family: run.family, enabled: () => true,
    widgets: { total_prompt_display: run.prompt, main_prompt_text:'tree', prefix_prompt_text:'day',
      neg_prompt_text:run.negative, steps_input:'20', cfg_input:'4.5', seed_input:'-1', model_combo:'original' },
    setPrompt: patch => Object.assign(target.widgets, patch),
    lora: { mix:{...DEFAULT_LORA_MIX}, routed:{...ROUTED_DEFAULT, files:[]},
      stack: ['forest.safetensors','folder/sky.safetensors'].map(name => ({ name, weight:0.8, triggerWords:[], enabled:true })) },
  }
  const rows = (i = 0) => transferRows(run,run.cells[i],target)
  return { run, rows, target, widgets:target.widgets, lora:target.lora! }
}

describe('XYZ 실험실 → T2I', () => {
  it('applies only checked differences and keeps a resolved zero seed through undo', () => {
    const {run, rows, target, widgets} = fixture(['steps','33'],['seed','-1'],['cfg_scale','0'])
    run.cells[0].seed = 0
    const before = {...widgets}
    const undo = commitTransfer(rows().slice(1),target)
    expect(widgets).toEqual({...before,seed_input:'0',cfg_input:'0'})
    expect(rows().map(applicable)).toEqual([true,false,false])
    expect(undo()).toBe(true)
    expect(widgets).toEqual(before)
  })

  it('refuses stale, incompatible or disabled controls and does not undo over later edits', () => {
    const {rows, target, widgets} = fixture(['steps','33'],['model','new'],['denoising_strength','0.5'])
    target.enabled = key => key !== 'model_combo'
    const initial = rows()
    expect(initial.map(applicable)).toEqual([true,false,false])
    widgets.steps_input = '40'
    expect(() => commitTransfer(initial,target)).toThrow()
    const undo = commitTransfer(rows(),target)
    widgets.steps_input = '50'
    expect(undo()).toBe(false)
    expect(widgets.steps_input).toBe('50')
    target.backendId = 'other'
    expect(rows().every(row => row.reason)).toBe(true)
    target.backendId = 'abc'; target.family = 'sdxl'
    expect(rows().some(applicable)).toBe(false)
  })

  it('round-trips S/R through the prompt sections, preserving comments, literal $ and prior replacements', () => {
    const {rows, target, widgets} = fixture(['prompt_sr','night,dawn','day'],['negative_sr','$&','fog'])
    const before = {...widgets}
    const undo = commitTransfer(rows(),target)
    expect(widgets).toEqual({...before,prefix_prompt_text:'night',total_prompt_display:'night, tree',neg_prompt_text:'$& // fog\nmist'})
    const undoNext = commitTransfer(rows(1),target)
    expect(widgets.total_prompt_display).toBe('dawn, tree')
    expect(undoNext()).toBe(true)
    expect(undo()).toBe(true)
    expect(widgets).toEqual(before)
    widgets.neg_prompt_text = 'mist // fog'
    expect(rows()[1].reason).toBeTruthy()
  })

  it('writes managed model and clip without changing the classic model, VAE or an unchanged TE', () => {
    const {rows, target, widgets} = fixture(['model','B'],['text_encoder','new,Use current'])
    const preset = { model:'A', clip:'old', vae:'keep' }
    target.managed = preset
    expect(applicable(rows(1)[1])).toBe(false)
    const undo = commitTransfer(rows(),target)
    expect(preset).toEqual({model:'B',clip:'new',vae:'keep'})
    expect(widgets.model_combo).toBe('original')
    expect(undo()).toBe(true)
    expect(preset).toEqual({model:'A',clip:'old',vae:'keep'})
  })

  it('maps LoRA assignments by name across reordering and rejects ambiguous or disabled entries', () => {
    const {rows, run, target, lora} = fixture(['lora_mix_shares','0:2'],['lora_mix_blocks','face:all'])
    run.cells[0].shares = {forest:0,sky:2}
    run.cells[0].blocks = {forest:'face',sky:''}
    lora.stack.reverse()
    const undo = commitTransfer(rows(),target)
    expect(lora.stack[1]).toMatchObject({mixShare:0,mixBlock:'face',weight:0.8})
    expect(lora.stack[0].mixShare).toBe(2)
    expect(lora.mix.on).toBe(true)
    lora.stack = lora.stack.map(entry => ({ ...entry }))
    expect(undo()).toBe(true)
    expect(lora.stack[1]).not.toHaveProperty('mixShare')
    expect(lora.mix.on).toBe(false)
    const undoAgain = commitTransfer(rows(),target)
    lora.stack[1] = { ...lora.stack[1], mixShare: 3 }
    expect(undoAgain()).toBe(false)
    expect(lora.stack[1].mixShare).toBe(3)
    lora.stack.push({...lora.stack[0], name:'second/sky.pt'})
    expect(rows().some(applicable)).toBe(false)
    lora.stack[0].enabled = false
    lora.stack[2].mixGroup = 'off'
    expect(rows().some(applicable)).toBe(false)
  })

  it('preserves typed Mix values and rejects a routed limit with no active files', () => {
    const {rows, target, lora} = fixture(['lora_mix_norm','l1'],['lora_mix_dora','False'],['routed_limit','1.5'])
    expect(applicable(rows()[2])).toBe(false)
    lora.routed.on = true
    lora.routed.files.push({on:true, name:'r', strength:1, shared:'auto', artists:{},
      meta:{run:'run',triggers:[],labels:[],strip_trigger:false,parents:[]}})
    const undo = commitTransfer(rows(),target)
    expect(lora.mix).toMatchObject({on:true,norm:'l1',order_free_dora:false})
    expect(lora.routed.limit).toBe(1.5)
    expect(undo()).toBe(true)
    expect(lora.mix).toEqual(DEFAULT_LORA_MIX)
    expect(lora.routed.limit).toBe(1)
  })
})
