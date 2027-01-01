import { describe, expect, it, vi } from 'vitest'
import {
  createWorkspacePanels,
  LEFT_WIDTH_DEFAULT,
  LEFT_WIDTH_MAX,
  LEFT_WIDTH_MIN,
  RIGHT_WIDTH_DEFAULT,
  RIGHT_WIDTH_MAX,
  RIGHT_WIDTH_MIN,
  WORKSPACE_PANELS_STORAGE_KEY,
} from './useWorkspacePanels'

function createMemoryStorage(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial))
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => { map.set(key, value) },
  }
}

function createFakeWindow() {
  const listeners = new Map<string, Set<(ev: Event) => void>>()
  return {
    addEventListener(type: string, fn: EventListenerOrEventListenerObject) {
      const cb = fn as (ev: Event) => void
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type)!.add(cb)
    },
    removeEventListener(type: string, fn: EventListenerOrEventListenerObject) {
      listeners.get(type)?.delete(fn as (ev: Event) => void)
    },
    emit(type: string, payload: Record<string, unknown> = {}) {
      for (const cb of [...(listeners.get(type) ?? [])]) {
        cb(payload as unknown as Event)
      }
    },
    listenerCount(type: string) {
      return listeners.get(type)?.size ?? 0
    },
  }
}

describe('useWorkspacePanels', () => {
  it('fits the actual space between the artwork rail and canvas without overwriting the wider layout', () => {
    const storage = createMemoryStorage()
    const panels = createWorkspacePanels({ storage })
    panels.setPanelBudget(460)
    expect(panels.needsPages.value).toBe(false)
    expect(parseInt(String(panels.leftPanelStyle.value.width)) + parseInt(String(panels.rightPanelStyle.value.width))).toBe(460)
    panels.setPanelBudget(420)
    expect(panels.needsPages.value).toBe(true)
    panels.setPanelBudget(810)
    expect(panels.leftPanelStyle.value.width).toBe('340px')
    expect(panels.rightPanelStyle.value.width).toBe('208px')
    expect(storage.map.size).toBe(0)
    panels.toggleRight()
    panels.setPanelBudget(270)
    expect(panels.needsPages.value).toBe(false)
    expect(panels.leftPanelStyle.value.width).toBe('270px')
    panels.toggleRight()
    panels.setPanelBudget(860)
    expect(panels.leftPanelStyle.value.width).toBe('340px')
  })

  it('drags from the displayed width in scaled UI coordinates', () => {
    const win = createFakeWindow()
    const panels = createWorkspacePanels({ storage: null, targetWindow: win })
    panels.setPanelBudget(600, 1.5)
    panels.startDragLeft({ clientX: 230, button: 0 })
    win.emit('pointermove', { clientX: 260 })
    win.emit('pointerup')
    expect(panels.leftWidth.value).toBe(360)
    panels.setPanelBudget(480, 1.5)
    const actual = parseInt(String(panels.leftPanelStyle.value.width))
    panels.startDragLeft({ clientX: 230, button: 0 })
    win.emit('pointermove', { clientX: 221 })
    win.emit('pointerup')
    expect(panels.leftWidth.value).toBe(Math.max(LEFT_WIDTH_MIN, actual - 6))
  })

  it('initializes with default widths and expanded panels', () => {
    const storage = createMemoryStorage()
    const panels = createWorkspacePanels({ storage, targetWindow: createFakeWindow(), onBodyResizing: () => {} })

    expect(panels.leftWidth.value).toBe(LEFT_WIDTH_DEFAULT)
    expect(panels.rightWidth.value).toBe(RIGHT_WIDTH_DEFAULT)
    expect(panels.leftCollapsed.value).toBe(false)
    expect(panels.rightCollapsed.value).toBe(false)
    expect(panels.isZen.value).toBe(false)
    expect(panels.leftPanelStyle.value).toEqual({ width: '340px', flexBasis: '340px' })
    expect(panels.rightPanelStyle.value).toEqual({ width: '208px', flexBasis: '208px' })
  })

  it('restores valid persisted state and recovers cleanly from corrupted storage', () => {
    const validStorage = createMemoryStorage({
      [WORKSPACE_PANELS_STORAGE_KEY]: JSON.stringify({
        leftWidth: 420,
        rightWidth: 280,
        leftCollapsed: false,
        rightCollapsed: true,
      }),
    })
    const restored = createWorkspacePanels({ storage: validStorage, targetWindow: createFakeWindow(), onBodyResizing: () => {} })
    expect(restored.leftWidth.value).toBe(420)
    expect(restored.rightWidth.value).toBe(280)
    expect(restored.leftCollapsed.value).toBe(false)
    expect(restored.rightCollapsed.value).toBe(true)

    const badStorage = createMemoryStorage({ [WORKSPACE_PANELS_STORAGE_KEY]: '{not-valid-json' })
    const recovered = createWorkspacePanels({ storage: badStorage, targetWindow: createFakeWindow(), onBodyResizing: () => {} })
    expect(recovered.leftWidth.value).toBe(LEFT_WIDTH_DEFAULT)
    expect(recovered.rightWidth.value).toBe(RIGHT_WIDTH_DEFAULT)

    const outOfRange = createMemoryStorage({
      [WORKSPACE_PANELS_STORAGE_KEY]: JSON.stringify({ leftWidth: 9999, rightWidth: 10 }),
    })
    const clamped = createWorkspacePanels({ storage: outOfRange, targetWindow: createFakeWindow(), onBodyResizing: () => {} })
    expect(clamped.leftWidth.value).toBe(LEFT_WIDTH_MAX)
    expect(clamped.rightWidth.value).toBe(RIGHT_WIDTH_MIN)
  })

  it('toggles Zen mode collapsing both panels and restoring previous asymmetric state', () => {
    const storage = createMemoryStorage()
    const panels = createWorkspacePanels({ storage, targetWindow: createFakeWindow(), onBodyResizing: () => {} })

    panels.toggleRight()
    expect(panels.leftCollapsed.value).toBe(false)
    expect(panels.rightCollapsed.value).toBe(true)
    expect(panels.isZen.value).toBe(false)

    // Enter Zen: both collapsed
    panels.toggleZen()
    expect(panels.leftCollapsed.value).toBe(true)
    expect(panels.rightCollapsed.value).toBe(true)
    expect(panels.isZen.value).toBe(true)
    expect(panels.leftPanelStyle.value).toEqual({})

    // Exit Zen: restores previous { left: false, right: true }
    panels.toggleZen()
    expect(panels.leftCollapsed.value).toBe(false)
    expect(panels.rightCollapsed.value).toBe(true)
    expect(panels.isZen.value).toBe(false)
  })

  it('exits Zen into both-open if loaded already collapsed without prior state', () => {
    const storage = createMemoryStorage({
      [WORKSPACE_PANELS_STORAGE_KEY]: JSON.stringify({
        leftWidth: 340,
        rightWidth: 208,
        leftCollapsed: true,
        rightCollapsed: true,
      }),
    })
    const panels = createWorkspacePanels({ storage, targetWindow: createFakeWindow(), onBodyResizing: () => {} })
    expect(panels.isZen.value).toBe(true)

    panels.toggleZen()
    expect(panels.leftCollapsed.value).toBe(false)
    expect(panels.rightCollapsed.value).toBe(false)
    expect(panels.isZen.value).toBe(false)
  })

  it('drags left and right splitters with pointer events, respects bounds, and preserves >=360px center canvas', () => {
    const storage = createMemoryStorage()
    const win = createFakeWindow()
    const resizingCalls: boolean[] = []
    // Viewport 1000 - rail 64 = 936 available.
    // With rightWidth=208 and minCenter=360 -> max left = 936 - 360 - 208 = 368.
    const panels = createWorkspacePanels({
      storage,
      targetWindow: win,
      getViewportWidth: () => 1000,
      railWidth: 64,
      minCenterWidth: 360,
      onBodyResizing: (active) => resizingCalls.push(active),
    })

    const preventDefault = vi.fn()
    panels.startDragLeft({ clientX: 340, button: 0, preventDefault })
    expect(preventDefault).toHaveBeenCalledTimes(1)
    expect(panels.dragging.value).toBe('left')
    expect(resizingCalls).toEqual([true])

    // Try dragging way right (+300px => 640px): clamped to 368 so center stays 360px
    win.emit('pointermove', { clientX: 640 })
    expect(panels.leftWidth.value).toBe(368)
    expect(1000 - 64 - panels.leftWidth.value - panels.rightWidth.value).toBe(360)

    // Try dragging way left (-300px => 40px): clamped to LEFT_WIDTH_MIN (260)
    win.emit('pointermove', { clientX: 40 })
    expect(panels.leftWidth.value).toBe(LEFT_WIDTH_MIN)

    win.emit('pointerup')
    expect(panels.dragging.value).toBeNull()
    expect(resizingCalls).toEqual([true, false])
    expect(win.listenerCount('pointermove')).toBe(0)

    // Persisted after drag end
    const saved = JSON.parse(storage.getItem(WORKSPACE_PANELS_STORAGE_KEY)!)
    expect(saved.leftWidth).toBe(LEFT_WIDTH_MIN)

    // Drag right splitter leftwards (decreases clientX => increases rightWidth)
    // With leftWidth=260, available=936, minCenter=360 => maxRight = 936 - 360 - 260 = 316
    panels.startDragRight({ clientX: 792, button: 0 })
    expect(panels.dragging.value).toBe('right')
    win.emit('pointermove', { clientX: 400 })
    expect(panels.rightWidth.value).toBe(316)
    expect(1000 - 64 - panels.leftWidth.value - panels.rightWidth.value).toBe(360)

    // Drag right splitter rightwards => clamps to RIGHT_WIDTH_MIN (164)
    win.emit('pointermove', { clientX: 980 })
    expect(panels.rightWidth.value).toBe(RIGHT_WIDTH_MIN)
    win.emit('pointercancel')
    expect(panels.dragging.value).toBeNull()
  })

  it('allows full max width when opposite panel is collapsed on wide viewport and ignores right-click drag', () => {
    const storage = createMemoryStorage()
    const win = createFakeWindow()
    const panels = createWorkspacePanels({
      storage,
      targetWindow: win,
      getViewportWidth: () => 1440,
      onBodyResizing: () => {},
    })

    // Non-primary button ignored
    panels.startDragLeft({ clientX: 340, button: 2 })
    expect(panels.dragging.value).toBeNull()

    // Collapse right panel and drag left to max (520)
    panels.toggleRight()
    panels.startDragLeft({ clientX: 340, button: 0 })
    win.emit('pointermove', { clientX: 900 })
    expect(panels.leftWidth.value).toBe(LEFT_WIDTH_MAX)
    win.emit('pointerup')

    // Re-open right and drag right to max (340) on 1440px viewport
    panels.toggleRight()
    panels.resetLeft()
    expect(panels.leftWidth.value).toBe(LEFT_WIDTH_DEFAULT)
    panels.startDragRight({ clientX: 1200, button: 0 })
    win.emit('pointermove', { clientX: 800 })
    expect(panels.rightWidth.value).toBe(RIGHT_WIDTH_MAX)
    win.emit('pointerup')

    panels.resetRight()
    expect(panels.rightWidth.value).toBe(RIGHT_WIDTH_DEFAULT)
  })
})
