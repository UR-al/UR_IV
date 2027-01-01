import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Vue from 'vue'
import { nextTick, reactive } from 'vue'
import source from './QuickLookModal.vue?raw'
import * as modalLayer from '../composables/useModalLayer'
import * as imeComposition from '../utils/imeComposition'
import * as imageDeleteResult from '../utils/imageDeleteResult'
import * as mediaVersions from '../utils/mediaVersions'
import * as mediaKind from '../utils/mediaKind'
import { appModalStack } from '../utils/modalStack'
import { compileSfc } from '../testing/compileSfc'
import { byClass, mountFake, type Mounted } from '../testing/fakeDomRenderer'

const vueForTest = {
  ...Vue,
  Teleport: Vue.defineComponent({
    name: 'TeleportStub',
    inheritAttrs: false,
    setup: (_props, { slots }) => () => slots.default?.() ?? null,
  }),
  Transition: Vue.defineComponent({
    name: 'TransitionStub',
    inheritAttrs: false,
    setup: (_props, { slots }) => () => slots.default?.() ?? null,
  }),
}

type KeyListener = (e: any) => void
let keyListeners: KeyListener[] = []
let preloadedSrcs: string[] = []
let mounted: Mounted | null = null

function compileQuickLook() {
  return compileSfc(source, 'quick-look-modal-test', {
    '../composables/useModalLayer': modalLayer,
    '../theme/themeFxParticles': { emitFavoriteFx: vi.fn() },
    '../utils/imeComposition': imeComposition,
    '../utils/imageDeleteResult': imageDeleteResult,
    '../utils/media.js': {
      mediaUrl: (p: string) => `file:///${p}`,
      withUrlVersion: (u: string, v?: string) => (v ? `${u}?v=${v}` : u),
    },
    '../utils/mediaVersions': mediaVersions,
    '../utils/mediaKind': mediaKind,
  }, vueForTest)
}

function fireKey(overrides: Record<string, any>) {
  const event = {
    key: '',
    code: '',
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    isComposing: false,
    keyCode: 0,
    target: { tagName: 'DIV', isContentEditable: false },
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
    ...overrides,
  }
  for (const fn of [...keyListeners]) fn(event)
  return event
}

beforeEach(() => {
  keyListeners = []
  preloadedSrcs = []
  vi.stubGlobal('window', {
    addEventListener: (type: string, fn: KeyListener) => {
      if (type === 'keydown') keyListeners.push(fn)
    },
    removeEventListener: (type: string, fn: KeyListener) => {
      if (type === 'keydown') keyListeners = keyListeners.filter(cb => cb !== fn)
    },
  })
  class FakeImage {
    decoding = ''
    set src(value: string) {
      preloadedSrcs.push(value)
    }
  }
  vi.stubGlobal('Image', FakeImage)
})

afterEach(() => {
  mounted?.unmount()
  mounted = null
  vi.unstubAllGlobals()
})

describe('QuickLookModal', () => {
  it('navigates with arrows/A/D, toggles favorite with F, trashes with Delete, and closes on Space/Escape', async () => {
    const comp = compileQuickLook()
    const onClose = vi.fn()
    const onUpdateIndex = vi.fn()
    const onToggleFavorite = vi.fn()
    const onDeleteItem = vi.fn()
    const onSendTo = vi.fn()

    const state = reactive({
      open: true,
      items: ['C:/out/a.png', 'C:/out/b.png', 'C:/out/c.png'],
      currentIndex: 1,
      favoriteSet: new Set<string>(['c:\\out\\b.png']),
    })

    mounted = mountFake(comp, () => ({
      open: state.open,
      items: state.items,
      currentIndex: state.currentIndex,
      favoriteSet: state.favoriteSet,
      onClose,
      'onUpdate:currentIndex': (idx: number) => {
        state.currentIndex = idx
        onUpdateIndex(idx)
      },
      onToggleFavorite,
      onDeleteItem,
      onSendTo,
    }))
    await nextTick()

    // Modal layer registered while open
    expect(appModalStack.isAnyOpen()).toBe(true)
    // Preloaded neighbor images (a.png and c.png)
    expect(preloadedSrcs).toContain('file:///C:/out/a.png')
    expect(preloadedSrcs).toContain('file:///C:/out/c.png')
    // Index pill & favorite state matched case/slash-insensitively
    expect(byClass(mounted.root, 'ql-index-pill')[0].textContent).toBe('2 / 3')
    expect(byClass(mounted.root, 'ql-fav-btn')[0].props.class).toContain('active')

    // ArrowRight -> index 2
    fireKey({ key: 'ArrowRight' })
    await nextTick()
    expect(onUpdateIndex).toHaveBeenLastCalledWith(2)
    expect(byClass(mounted.root, 'ql-index-pill')[0].textContent).toBe('3 / 3')

    // KeyA -> index 1
    fireKey({ key: 'a', code: 'KeyA' })
    await nextTick()
    expect(onUpdateIndex).toHaveBeenLastCalledWith(1)

    // KeyD -> index 2
    fireKey({ key: 'd', code: 'KeyD' })
    await nextTick()
    expect(onUpdateIndex).toHaveBeenLastCalledWith(2)

    // KeyF -> toggleFavorite on current item
    fireKey({ key: 'f', code: 'KeyF' })
    await nextTick()
    expect(onToggleFavorite).toHaveBeenCalledWith('C:/out/c.png')

    // Delete -> emits deleteItem on current item
    fireKey({ key: 'Delete' })
    expect(onDeleteItem).toHaveBeenCalledWith('C:/out/c.png')

    // Quick handoff buttons emit sendTo
    const buttons = byClass(mounted.root, 'ql-btn')
    const editorBtn = buttons.find(b => b.textContent.includes('에디터'))!
    const i2iBtn = buttons.find(b => b.textContent.includes('I2I'))!
    const promptBtn = buttons.find(b => b.textContent.includes('프롬프트 사용'))!
    editorBtn.props.onClick()
    i2iBtn.props.onClick()
    promptBtn.props.onClick()
    expect(onSendTo).toHaveBeenNthCalledWith(1, { target: 'editor', path: 'C:/out/c.png' })
    expect(onSendTo).toHaveBeenNthCalledWith(2, { target: 'i2i', path: 'C:/out/c.png' })
    expect(onSendTo).toHaveBeenNthCalledWith(3, { target: 'prompt', path: 'C:/out/c.png' })

    // Space closes QuickLook
    const spaceEv = fireKey({ key: ' ', code: 'Space' })
    expect(spaceEv.preventDefault).toHaveBeenCalled()
    expect(onClose).toHaveBeenCalledTimes(1)

    // Escape closes QuickLook
    fireKey({ key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('guards keyboard shortcuts against IME composition and editable inputs', async () => {
    const comp = compileQuickLook()
    const onClose = vi.fn()
    const onToggleFavorite = vi.fn()
    const onDeleteItem = vi.fn()

    mounted = mountFake(comp, {
      open: true,
      items: ['a.png', 'b.png'],
      currentIndex: 0,
      onClose,
      onToggleFavorite,
      onDeleteItem,
    })
    await nextTick()

    // IME composing -> ignored
    fireKey({ key: ' ', code: 'Space', isComposing: true })
    fireKey({ key: 'f', keyCode: 229 })
    // Input / textarea / contenteditable -> ignored
    fireKey({ key: 'Delete', target: { tagName: 'INPUT', isContentEditable: false } })
    fireKey({ key: ' ', code: 'Space', target: { tagName: 'TEXTAREA', isContentEditable: false } })
    fireKey({ key: 'f', target: { tagName: 'DIV', isContentEditable: true } })

    expect(onClose).not.toHaveBeenCalled()
    expect(onToggleFavorite).not.toHaveBeenCalled()
    expect(onDeleteItem).not.toHaveBeenCalled()
  })

  it('clamps index when last item is deleted and auto-closes when list becomes empty', async () => {
    const comp = compileQuickLook()
    const onClose = vi.fn()
    const onUpdateIndex = vi.fn()

    const state = reactive({
      open: true,
      items: ['a.png', 'b.png'],
      currentIndex: 1,
    })

    mounted = mountFake(comp, () => ({
      open: state.open,
      items: state.items,
      currentIndex: state.currentIndex,
      onClose: () => {
        state.open = false
        onClose()
      },
      'onUpdate:currentIndex': (idx: number) => {
        state.currentIndex = idx
        onUpdateIndex(idx)
      },
    }))
    await nextTick()

    // Remove last item -> clamps from 1 to 0
    state.items = ['a.png']
    await nextTick()
    expect(onUpdateIndex).toHaveBeenCalledWith(0)

    // Remove final item -> auto-closes and releases modal stack
    state.items = []
    await nextTick()
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(appModalStack.isAnyOpen()).toBe(false)
  })
})
