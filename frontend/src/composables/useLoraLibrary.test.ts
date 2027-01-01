import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getBackend } from '../bridge.js'
import { DEFAULT_LORA_MIX } from '../utils/loraMixPlan'
import { cloneCombination, type Combination, type LibraryTrial } from '../utils/loraLibrary'
import type { LabCell } from '../utils/xyzLab'
import { useLoraLibrary } from './useLoraLibrary'

vi.mock('../bridge.js', () => ({ getBackend: vi.fn() }))
vi.mock('./useToasts', () => ({ useToasts: () => ({ addToast: vi.fn() }) }))

const api = vi.fn()
const backend = { loraLibrary: api }

function card(id = 'one', revision = 'v1', weight = 50): Combination {
  return { id, revision, name: id, favorite: false, model: 'ANIMA', family: 'anima', cover: '',
    stack: [{ name: 'stars', weight, enabled: true, triggerWords: ['sky'], mixShare: 0 }],
    mix: { ...DEFAULT_LORA_MIX } }
}
const reply = (response: unknown) => api.mockImplementationOnce((_request: string, cb: (raw: string) => void) =>
  cb(JSON.stringify(response)))
const last = () => JSON.parse(api.mock.calls[api.mock.calls.length - 1][0])
async function loaded() {
  const lib = useLoraLibrary()
  reply({ ok:true, items:[card(),{ ...card('two'), model:'SDXL' }] })
  expect(await lib.refresh()).toBe(true)
  return lib
}

beforeEach(() => {
  api.mockReset()
  vi.mocked(getBackend).mockReset().mockResolvedValue(backend)
})
afterEach(() => { vi.useRealTimers() })

describe('LoRA library drafts and storage acknowledgements', () => {
  it('keeps earlier XYZ results and newer changes separate when importing another cell', async () => {
    const lib = await loaded()
    lib.active.value!.stack.push({ name:'moon', weight:75, enabled:true, triggerWords:[] })
    const trial: LibraryTrial = { source:cloneCombination(lib.active.value!), pair:['stars','moon'], workspace:true }
    const cell: LabCell = { status:'done', path:'moon.png', index:0, offsets:[0], label:'1:0',
      attempt:0, shares:{ stars:1, moon:0 } }
    lib.importResult(trial, cell, false)
    expect(lib.active.value!.id).toBe('one')
    lib.active.value!.stack[0].weight = 99
    lib.importResult(trial, { ...cell, shares:{ stars:0.5, moon:1 } }, true)
    expect(lib.active.value!.id).not.toBe('one')
    expect(lib.active.value!.cover).toBe('moon.png')
    expect(lib.active.value!.stack.map(e => [e.weight,e.mixShare])).toEqual([[50,0.5],[75,1]])
    lib.select('one')
    expect(lib.active.value!.stack.map(e => [e.weight,e.mixShare])).toEqual([[99,1],[75,0]])
    expect(lib.original.value!.stack).toHaveLength(1)
    expect(api).toHaveBeenCalledTimes(1)
  })
  it('keeps changes across model filters, selections and a favorite-only write', async () => {
    const lib = await loaded()
    const draft = lib.active.value!
    draft.stack[0].triggerWords.push('dusk')
    draft.mix.norm = 'l1'
    lib.filter.value = 'SDXL'
    lib.align()
    expect(lib.selected.value).toBe('two')
    lib.show(draft)
    expect(lib.filter.value).toBe('전체 모델')
    expect(lib.dirty.value).toBe(true)
    expect(api).toHaveBeenCalledTimes(1)
    const starred = { ...card('one','v2'), favorite:true }
    reply({ ok:true, id:'one', items:[starred,card('two')] })
    await lib.star(draft)
    expect(last()).toEqual({ op:'favorite', id:'one', revision:'v1', favorite:true })
    expect(draft.revision).toBe('v2')
    expect(draft.favorite).toBe(true)
    expect(lib.original.value).toEqual(starred)
    expect(lib.active.value!.stack[0].triggerWords).toEqual(['sky','dusk'])
    lib.reset()
    expect(lib.dirty.value).toBe(false)
    expect(lib.active.value).toEqual(starred)
  })
  it('preserves local changes on a stale save, then saves a new copy with a fresh identifier', async () => {
    const lib = await loaded()
    const draft = lib.active.value!
    draft.stack[0].weight = 75
    reply({ ok:false, error:'다른 화면에서 변경됨', items:[card('one','v2',25)] })
    expect(await lib.save(draft,true)).toBe(false)
    expect(last().revision).toBe('v1')
    expect(lib.error.value).toContain('변경')
    expect(lib.active.value!.stack[0].weight).toBe(75)
    expect(lib.original.value!.stack[0].weight).toBe(25)
    const copy = card('copy','v3',75)
    reply({ ok:true, id:copy.id, items:[copy,card('one','v2',25)] })
    expect(await lib.save({ ...draft, name:'copy' },false)).toBe(true)
    expect(last()).not.toHaveProperty('id')
    expect(lib.active.value).toEqual(copy)
    lib.select('one')
    expect(lib.active.value!.stack[0].weight).toBe(25)
    expect(lib.dirty.value).toBe(false)
  })
  it('keeps modified drafts when the original disappears and removes only after acknowledgement', async () => {
    const lib = await loaded()
    lib.active.value!.stack[0].weight = 7
    reply({ ok:true, items:[card('two')] })
    await lib.refresh()
    expect(lib.selected.value).toBe('one')
    expect(lib.original.value).toBeUndefined()
    lib.reset()
    const next = lib.active.value!
    expect(next.id).toBe('two')
    reply({ ok:false, error:'권한 없음' })
    expect(await lib.remove(next)).toBe(false)
    expect(lib.active.value).toEqual(next)
    reply({ ok:true, items:[] })
    expect(await lib.remove(next)).toBe(true)
    expect(lib.cards.value).toHaveLength(0)
    expect(lib.active.value).toBeUndefined()
  })
  it('does not discard a draft for a broken reply or a second click in flight', async () => {
    const lib = await loaded()
    lib.create(card())
    const draft = lib.active.value!
    await lib.star(draft)
    expect(api).toHaveBeenCalledTimes(1)
    expect(draft.favorite).toBe(true)
    reply({ ok:true, items:[] })
    const first = lib.save(draft,false)
    expect(await lib.save(draft,false)).toBe(false)
    expect(await first).toBe(false)
    expect(api).toHaveBeenCalledTimes(2)
    expect(lib.active.value).toEqual(draft)
    expect(lib.dirty.value).toBe(true)
    expect(lib.busy.value).toBe(false)
  })
  it('does not send an expired write after the bridge reconnects', async () => {
    vi.useFakeTimers()
    const lib = await loaded()
    let connect!: (value: typeof backend) => void
    vi.mocked(getBackend).mockReturnValueOnce(new Promise<typeof backend>(r => { connect = r }))
    const pending = lib.save(lib.active.value!,true)
    await vi.advanceTimersByTimeAsync(15001)
    expect(await pending).toBe(false)
    expect(lib.error.value).toContain('응답')
    connect(backend)
    await vi.advanceTimersByTimeAsync(1)
    expect(api).toHaveBeenCalledTimes(1)
    expect(lib.busy.value).toBe(false)
  })
})
