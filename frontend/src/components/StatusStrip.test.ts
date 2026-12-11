import { afterEach, describe, expect, it, vi } from 'vitest'
import * as Vue from 'vue'
import statusStripSource from './StatusStrip.vue?raw'
import { compileSfc } from '../testing/compileSfc'
import { byClass, findAll, mountFake, type Mounted } from '../testing/fakeDomRenderer'

let mounted: Mounted | null = null

afterEach(() => {
  mounted?.unmount()
  mounted = null
})

function setupStrip(initialWidgets: Record<string, string> = {}) {
  const widgets = Vue.reactive<Record<string, string>>({
    width_input: '1024',
    height_input: '1024',
    steps_input: '28',
    cfg_input: '4.5',
    model_combo: 'ANIMA\\anima_preview3.safetensors [a1b2c3]',
    ...initialWidgets,
  })
  const requestAction = vi.fn()
  const Comp = compileSfc(statusStripSource, 'status-strip-test', {
    '../stores/widgetStore.js': {
      useWidgetStore: () => ({ widgets }),
      requestAction,
    },
    '../composables/useStatusMessage': {
      useStatusMessage: () => ({ message: Vue.ref(null) }),
    },
  })
  return { Comp, widgets, requestAction }
}

describe('StatusStrip.vue interactive quick controls', () => {
  it('opens diagnostics when clicking the backend connection badge', () => {
    const { Comp } = setupStrip()
    const onOpenDiagnostics = vi.fn()
    mounted = mountFake(Comp, {
      backend: { kind: 'comfyui', label: 'ComfyUI', url: 'http://127.0.0.1:18188', connected: true },
      onOpenDiagnostics,
    })

    const buttons = byClass(mounted.root, 'ss-btn')
    const backendBtn = buttons.find((el) => el.textContent.includes('ComfyUI'))
    expect(backendBtn).toBeDefined()
    backendBtn!.props.onClick()
    expect(onOpenDiagnostics).toHaveBeenCalledTimes(1)
  })

  it('opens resolution presets popover, updates width_input/height_input, and swaps orientation', async () => {
    const { Comp, widgets } = setupStrip({ width_input: '832', height_input: '1216' })
    mounted = mountFake(Comp, {
      backend: { kind: 'webui', label: 'Forge', url: 'http://127.0.0.1:17860', connected: true },
    })

    const clickEvt = () => ({ currentTarget: null, stopPropagation: () => {} })
    const sizeTrigger = byClass(mounted.root, 'ss-btn').find((el) => el.textContent.includes('출력'))
    expect(sizeTrigger).toBeDefined()
    sizeTrigger!.props.onClick(clickEvt())
    await Vue.nextTick()

    const popovers = byClass(mounted.root, 'ss-popover-size')
    expect(popovers).toHaveLength(1)
    const presetButtons = byClass(mounted.root, 'ss-preset-btn')
    expect(presetButtons).toHaveLength(7)
    const labels = presetButtons.map((b) => b.textContent)
    for (const expected of ['1024×1024', '832×1216', '1216×832', '896×1152', '1152×896', '1344×768', '768×1344']) {
      expect(labels.some((txt) => txt.includes(expected))).toBe(true)
    }

    // Select 1344×768 preset
    const wideBtn = presetButtons.find((b) => b.textContent.includes('1344×768'))
    wideBtn!.props.onClick()
    await Vue.nextTick()
    expect(widgets.width_input).toBe('1344')
    expect(widgets.height_input).toBe('768')
    expect(byClass(mounted.root, 'ss-popover-size')).toHaveLength(0)

    // Re-open and swap W <-> H
    sizeTrigger!.props.onClick(clickEvt())
    await Vue.nextTick()
    const swapBtn = byClass(mounted.root, 'is-swap')[0]
    expect(swapBtn.textContent).toContain('가로⇄세로 전환')
    swapBtn.props.onClick()
    await Vue.nextTick()
    expect(widgets.width_input).toBe('768')
    expect(widgets.height_input).toBe('1344')
  })

  it('opens model quick popover with VRAM unload, diagnostics, and settings actions', async () => {
    const { Comp, requestAction } = setupStrip()
    const onOpenDiagnostics = vi.fn()
    const onOpenSettings = vi.fn()
    const onVramClick = vi.fn()

    mounted = mountFake(Comp, {
      backend: { kind: 'webui', label: 'Forge', url: 'http://127.0.0.1:17860', connected: true },
      vram: { used: 12, total: 32, pct: 38 },
      onOpenDiagnostics,
      onOpenSettings,
      onVramClick,
    })

    const clickEvt = () => ({ currentTarget: null, stopPropagation: () => {} })
    const modelTrigger = byClass(mounted.root, 'ss-btn').find((el) => el.textContent.includes('모델'))
    expect(modelTrigger).toBeDefined()
    modelTrigger!.props.onClick(clickEvt())
    await Vue.nextTick()

    const modelPopover = byClass(mounted.root, 'ss-popover-model')
    expect(modelPopover).toHaveLength(1)
    expect(modelPopover[0].textContent).toContain('anima_preview3.safetensors')

    const actions = findAll(modelPopover[0], (n) => n.tag === 'button')
    const unloadBtn = actions.find((b) => b.textContent.includes('VRAM 모델 내리기'))
    const diagBtn = actions.find((b) => b.textContent.includes('백엔드 진단'))
    const settingsBtn = actions.find((b) => b.textContent.includes('설정 열기'))
    expect(unloadBtn).toBeDefined()
    expect(diagBtn).toBeDefined()
    expect(settingsBtn).toBeDefined()

    unloadBtn!.props.onClick()
    await Vue.nextTick()
    expect(requestAction).toHaveBeenCalledWith('unload_model_request', {})

    // Re-open and click 백엔드 진단
    modelTrigger!.props.onClick(clickEvt())
    await Vue.nextTick()
    const diagBtn2 = findAll(byClass(mounted.root, 'ss-popover-model')[0], (n) => n.tag === 'button')
      .find((b) => b.textContent.includes('백엔드 진단'))
    diagBtn2!.props.onClick()
    expect(onOpenDiagnostics).toHaveBeenCalledTimes(1)

    // Re-open and click 설정 열기
    modelTrigger!.props.onClick(clickEvt())
    await Vue.nextTick()
    const settingsBtn2 = findAll(byClass(mounted.root, 'ss-popover-model')[0], (n) => n.tag === 'button')
      .find((b) => b.textContent.includes('설정 열기'))
    settingsBtn2!.props.onClick()
    expect(onOpenSettings).toHaveBeenCalledTimes(1)

    // Existing VRAM button still emits vram-click
    const vramBtn = byClass(mounted.root, 'ss-vram')[0]
    vramBtn.props.onClick()
    expect(onVramClick).toHaveBeenCalledTimes(1)
  })
})
