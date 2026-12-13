import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, reactive } from 'vue'

const mocks = vi.hoisted(() => ({
  action: vi.fn(), prefs: vi.fn(),
  events: new Map<string, (json: string) => void>(),
}))
const live = reactive<Record<string, string>>({})
vi.mock('../stores/widgetStore.js', () => ({
  requestAction: mocks.action, useWidgetStore: () => ({ widgets: live, getProperty: () => [] }),
  whenWidgetValuesLoaded: (callback: () => void) => { callback(); return () => {} },
}))
vi.mock('../bridge.js', () => ({
  onBackendEvent: (event: string, callback: (json: string) => void) => {
    mocks.events.set(event, callback)
    return () => mocks.events.delete(event)
  },
}))
vi.mock('./uiPrefs', () => ({ persistUiPrefs: mocks.prefs }))
vi.mock('vue-router', () => ({ useRoute: () => ({ name: 't2i' }) }))
async function start() {
  vi.resetModules()
  return (await import('./useWorkspaceFamily')).useWorkspaceFamily()
}
let stop: (() => void) | undefined
beforeEach(() => {
  vi.clearAllMocks()
  const values = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value) })
  for (const key of Object.keys(live)) delete live[key]
})
afterEach(() => { stop?.(); stop = undefined; vi.unstubAllGlobals() })

describe('image workspaces', () => {
  it('keeps zero as a Mix mute but restores a usable weight on returning to a single role', async () => {
    const state = await start()
    state.selectFamily('anima')
    state.setReferences(['id.png', 's.png'])
    state.setSnapref({ mode: 'mix', strength: 0, styleStrength: 0.45, fidelity: 0 })
    expect(state.workspaceParams()).toMatchObject({ reference_strength: 0, style_strength: 0.45, reference_fidelity: 0 })
    state.setSnapref({ mode: 'char' })
    expect(state.snapref.value.strength).toBe(1)
    expect(state.workspaceParams()).toMatchObject({ reference_strength: 1, reference_fidelity: 0 })
    state.setSnapref({ mode: 'mix_cs', styleStrength: 0 })
    expect(state.workspaceParams()).toMatchObject({ style_strength: 0 })
    state.setSnapref({ mode: 'style' })
    expect(state.snapref.value.styleStrength).toBe(1)
    expect(state.workspaceParams()).toMatchObject({ reference_strength: 1 })
  })

  it('shows the assigned V3 roles and hides the pair switch in style mode', async () => {
    const state = await start()
    const { createSSRApp } = await import('vue')
    const { renderToString } = await import('vue/server-renderer')
    const { default: panel } = await import('../components/workspace/ReferencePanel.vue')
    const render = () => renderToString(createSSRApp(panel).component('Icon', { render: () => null }))
    state.selectFamily('anima')
    state.setReferences(['a.png', 'b.png', 's.png'])
    state.setSnapref({ mode: 'mix', twoCharacters: true })
    const mix = await render()
    expect(mix).toContain('SnapRef V3')
    expect(mix).toContain('2인 참조')
    expect(mix).toMatch(/캐릭터 1.*a\.png.*캐릭터 2.*b\.png.*그림체 1.*s\.png/s)
    expect(mix).toContain('그림체 세기')
    state.setSnapref({ strength: 0 })
    expect(await render()).not.toContain('세기를 0보다')
    state.setReferences(['a.png', 'b.png'])
    expect(await render()).toContain('세기를 0보다')
    state.setReferences(['a.png', 'b.png', 's.png'])
    state.setSnapref({ mode: 'style' })
    const style = await render()
    expect(style).not.toContain('2인 참조')
    expect(style).toContain('그림체 3')
    state.setMethod('siglip2')
    expect(await render()).not.toContain('그림체 세기')
  })

  it('keeps SnapRef V3 modes, ordered Mix roles and strengths across restarts without sending them to SigLIP2 or Moss', async () => {
    let state = await start()
    state.selectFamily('anima')
    state.setReferences(['a.png', 'b.png'])
    expect(state.workspaceParams()).toMatchObject({ reference_engine: 'snapref', snapref_mode: 'cs', two_characters: false })
    state.setSnapref({ mode: 'char', twoCharacters: true, strength: 1.1, fidelity: 0.75 })
    expect(state.workspaceParams()).toMatchObject({ snapref_mode: 'char', two_characters: true, reference_strength: 1.1 })
    state.setSnapref({ mode: 'style' })
    expect(state.workspaceParams()).toMatchObject({ snapref_mode: 'style', two_characters: false })
    state.setReferences(['a.png', 'b.png', 'paint.png', 'paint2.png'])
    state.setSnapref({ mode: 'mix', styleStrength: 0.55 })
    const mixed = {
      reference_engine: 'snapref_mix', snapref_mode: 'char', two_characters: true, reference_strength: 1.1,
      reference_fidelity: 0.75, style_strength: 0.55, reference_roles: ['character', 'character_2', 'style', 'style_2'],
    }
    expect(state.workspaceParams()).toMatchObject(mixed)
    expect(mocks.action).toHaveBeenLastCalledWith('set_workspace_state', expect.objectContaining(mixed))
    state = await start()
    expect(state.workspaceParams()).toMatchObject(mixed)
    state.setMethod('siglip2')
    expect(state.workspaceParams()).not.toHaveProperty('two_characters')
    state.selectFamily('moss')
    expect(state.workspaceParams()).not.toHaveProperty('snapref_mode')
    state.selectFamily('anima')
    state.setMethod('snapref')
    state.setSnapref({ mode: 'mix_cs', twoCharacters: false })
    expect(state.workspaceParams()).toMatchObject({
      snapref_mode: 'cs', reference_roles: ['character', 'style', 'character_2', 'style_2'],
    })
  })

  it('restores prompt sections, models, ordered references, precision and dimensions after switching and restarting', async () => {
    Object.assign(live, { model_combo: 'old-xl', generation_family_combo: 'Standard', main_prompt_text: 'legacy', width_input: '896' })
    let state = await start()
    stop = state.bindWorkspace()
    expect(state.activeFamily.value).toBe('sdxl')
    expect(mocks.action).not.toHaveBeenCalledWith('set_workspace_state', expect.anything())
    state.selectFamily('moss')
    expect(live.steps_input).toBe('50')
    Object.assign(live, { main_prompt_text: 'woven silk', neg_prompt_text: 'blur', artist_input: 'artist', width_input: '1152', height_input: '864', steps_input: '37', cfg_input: '4.2' })
    state.workspaceModel.value = 'custom_moss.safetensors'
    state.setReferences(['/b.png', '/a.png', '/c.png', '/b.png'])
    state.setFamilyAcceleration({ spectrum: true })
    state.selectFamily('krea2')
    expect(live).toMatchObject({ steps_input: '8', cfg_input: '1', generation_family_combo: 'Krea2', main_prompt_text: '' })
    state.selectFamily('sdxl')
    expect(live).toMatchObject({ model_combo: 'old-xl', main_prompt_text: 'legacy', width_input: '896' })
    state.selectFamily('moss')
    expect(live.artist_input).toBe('artist')
    expect(state.workspaceParams()).toMatchObject({ family: 'moss', prompt: 'woven silk', negative_prompt: 'blur', steps: 37, cfg: 4.2, width: 1152, height: 864, spectrum: true, reference_images: ['/b.png', '/a.png', '/c.png'], model_preset: { moss_unet: 'custom_moss.safetensors' } })
    live.steps_input = '42'
    await nextTick()
    stop()
    live.steps_input = '20'
    state = await start()
    stop = state.bindWorkspace()
    expect(state.recent.value).toBe('moss')
    expect(live.steps_input).toBe('42')
    expect(state.referenceImages.value).toEqual(['/b.png', '/a.png', '/c.png'])
    // An intentionally empty final prompt must not send an older main field.
    live.total_prompt_display = ''
    state.selectFamily('sdxl')
    state.selectFamily('moss')
    expect(live.main_prompt_text).toBe('woven silk')
    expect(state.workspaceParams().prompt).toBe('')
  })
  it('applies settings defaults to other families, while panel overrides stay with their workspace', async () => {
    const state = await start()
    state.selectFamily('sdxl')
    state.setAcceleration({ fp32_stream: false, h3_pdmd_4step: true })
    state.selectFamily('moss')
    expect(state.acceleration.value).toMatchObject({ attention_mode: 'sdpa', fp32_stream: false, h3_pdmd_4step: true })
    state.setFamilyAcceleration({ fp32_stream: true })
    expect(state.acceleration.value.fp32_stream).toBe(true)
    expect(state.globalAcceleration.value.fp32_stream).toBe(false)
    state.setAcceleration({ fp32_stream: false })
    expect(state.acceleration.value.fp32_stream).toBe(false)
    expect(mocks.prefs).toHaveBeenCalledWith({ workspaceAcceleration: expect.objectContaining({ fp32_stream: false }) })
    state.setOpenHubOnStart(false)
    expect(mocks.prefs).toHaveBeenCalledWith({ openHubOnStart: false })
    expect(state.openHubOnStart.value).toBe(false)
    state.restoreWorkspacePrefs({ openHubOnStart: true, workspaceAcceleration: { h3_pdmd_4step: false } })
    expect(state.openHubOnStart.value).toBe(true)
    expect(state.h3Acceleration.value.h3_pdmd_4step).toBe(false)
    expect(state.acceleration.value.torch_compile).toBe('off')
    expect(state.acceleration.value.compile_vae).toBe(false)
    expect(state.acceleration.value.fast_png_transfer).toBe(false)
    expect(state.acceleration.value.disable_live_preview).toBe(false)
    state.setAcceleration({
      torch_compile: 'inductor_dynamic',
      compile_vae: true,
      fast_png_transfer: true,
      disable_live_preview: true,
    })
    expect(state.acceleration.value).toMatchObject({
      torch_compile: 'inductor_dynamic',
      compile_vae: true,
      fast_png_transfer: true,
      disable_live_preview: true,
    })
    expect(state.h3Acceleration.value).toMatchObject({
      torch_compile: 'inductor_dynamic',
      compile_vae: true,
      fast_png_transfer: true,
      disable_live_preview: true,
    })
    expect(state.workspaceParams()).toMatchObject({
      torch_compile: 'inductor_dynamic',
      compile_vae: true,
      fast_png_transfer: true,
      disable_live_preview: true,
    })
    state.restoreWorkspacePrefs({ workspaceAcceleration: { torch_compile: 'invalid_mode' } })
    expect(state.acceleration.value.torch_compile).toBe('inductor_dynamic')
  })
  it('uses checked node registration and preserves legacy Krea2 before an explicit family choice', async () => {
    Object.assign(live, { generation_family_combo: 'Krea2', steps_input: '13' })
    const state = await start()
    stop = state.bindWorkspace()
    expect(state.activeFamily.value).toBe('krea2')
    expect(live.steps_input).toBe('13')
    expect(state.canUseLanpaint.value).toBe(false)
    mocks.events.get('workspaceCapabilities')!(JSON.stringify({ families: [{ family: 'krea2', checked: true, available: true, registered_features: { lanpaint: true } }], modelChoices: { unet: ['example'] } }))
    expect(state.canUseLanpaint.value).toBe(true)
    expect(state.modelChoices.value.unet).toEqual(['example'])
    state.selectFamily('qwen')
    state.setReferences(['1', '2', '3', '4', '5'])
    state.preserveAlpha.value = false
    expect(state.workspaceParams()).toMatchObject({ reference_images: ['1', '2', '3', '4'], preserve_alpha: false, family: 'qwen' })
  })

  it('auto-refreshes ComfyUI model choices once upon connection and stores ANIMA model/VAE/TE/Qwen3.5 selections', async () => {
    const state = await start()
    stop = state.bindWorkspace()
    mocks.action.mockClear()

    // ComfyUI connects (re-sent twice as backendStatus retry): triggers exactly one refresh
    mocks.events.get('backendStatus')!(JSON.stringify({ kind: 'comfyui', connected: true }))
    mocks.events.get('backendStatus')!(JSON.stringify({ kind: 'comfyui', connected: true }))
    expect(mocks.action).toHaveBeenCalledTimes(1)
    expect(mocks.action).toHaveBeenCalledWith('workspace_capabilities', { refresh: true })

    mocks.events.get('workspaceCapabilities')!(JSON.stringify({
      families: [],
      modelChoices: {
        unet: ['Anima-2.9B-preview-v1.safetensors', 'Anima-3.8B-v1.1.safetensors'],
        vae: ['qwen_image_vae.safetensors'],
        clip: ['qwen_3_06b_base_fp32_uncensored.safetensors'],
        qwen35: ['qwen35_4b.safetensors'],
      },
    }))
    state.selectFamily('anima')
    state.workspaceModel.value = 'Anima-3.8B-v1.1.safetensors'
    state.workspaceVae.value = 'qwen_image_vae.safetensors'
    state.workspaceClip.value = 'qwen_3_06b_base_fp32_uncensored.safetensors'
    state.workspaceQwen35.value = 'qwen35_4b.safetensors'

    expect(state.workspaceParams()).toMatchObject({
      family: 'anima',
      model_preset: {
        anima_unet: 'Anima-3.8B-v1.1.safetensors',
        anima_vae: 'qwen_image_vae.safetensors',
        anima_clip: 'qwen_3_06b_base_fp32_uncensored.safetensors',
        anima_qwen35: 'qwen35_4b.safetensors',
      },
    })
  })

  it('never wipes loaded prompt_settings.json prompts with an empty localStorage snapshot and restores newer disk workspaceFamilies', async () => {
    localStorage.setItem('workspaceFamilies.v1', JSON.stringify({
      active: 'anima',
      updatedAt: 100,
      families: { anima: { widgets: {}, model: '', clip: '', qwen35: '', vae: '', references: [], method: 'snapref', preserveAlpha: true, acceleration: {} } },
    }))
    Object.assign(live, { main_prompt_text: 'saved in prompt_settings', neg_prompt_text: 'bad anatomy', steps_input: '32' })
    const state = await start()
    stop = state.bindWorkspace()
    expect(state.activeFamily.value).toBe('anima')
    expect(live.main_prompt_text).toBe('saved in prompt_settings')
    expect(live.neg_prompt_text).toBe('bad anatomy')

    state.restoreWorkspacePrefs({
      workspaceFamilies: {
        active: 'anima',
        updatedAt: 500,
        families: {
          anima: {
            widgets: { main_prompt_text: 'newer disk prompt', neg_prompt_text: 'worst quality', steps_input: '32' },
            model: 'Anima-2.9B-preview-v1.safetensors',
            vae: 'qwen_image_vae.safetensors',
            clip: '',
            qwen35: '',
            references: [],
            method: 'snapref',
            preserveAlpha: true,
            acceleration: {},
          },
        },
      },
    })
    expect(live.main_prompt_text).toBe('newer disk prompt')
    expect(state.workspaceModel.value).toBe('Anima-2.9B-preview-v1.safetensors')
    expect(state.workspaceVae.value).toBe('qwen_image_vae.safetensors')
  })
})
