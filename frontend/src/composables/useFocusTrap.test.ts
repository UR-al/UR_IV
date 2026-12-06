import { afterEach, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref, shallowRef } from 'vue'
import { useFocusTrap } from './useFocusTrap'

afterEach(() => vi.unstubAllGlobals())

function fixture() {
  const scope = effectScope()
  const doc = Object.assign(new EventTarget(), { activeElement: null as HTMLElement | null })
  function control(tabIndex = 0, visible = true): HTMLElement {
    const el = {
      ownerDocument: doc, tabIndex, isConnected: true,
      matches: () => false, closest: () => null,
      getClientRects: () => visible ? [{ width: 12 }] : [],
      focus() { doc.activeElement = el as unknown as HTMLElement },
    }
    return el as unknown as HTMLElement
  }
  const opener = control()
  opener.focus()
  const stops: HTMLElement[] = []
  const panel = Object.assign(control(-1), { querySelectorAll: () => stops })
  const open = ref(false)
  const panelRef = shallowRef<HTMLElement | null>(null)
  vi.stubGlobal('getComputedStyle', () => ({ visibility: 'visible' }))
  function pressTab(shiftKey = false) {
    const event = Object.assign(new Event('keydown', { cancelable: true }), { key: 'Tab', shiftKey })
    doc.dispatchEvent(event)
    return event.defaultPrevented
  }
  return { scope, doc, control, stops, opener, panel, open, panelRef, pressTab }
}

it('focuses the first visible tab stop after rendering and wraps both boundaries', async () => {
  const { scope, doc, control, stops, panel, open, panelRef, opener, pressTab } = fixture()
  const last = control(), first = control(1)
  stops.push(control(-1), control(0, false), last, first)
  scope.run(() => useFocusTrap(panelRef, open))
  open.value = true
  panelRef.value = panel
  await nextTick()
  expect(doc.activeElement).toBe(first)
  expect(pressTab()).toBe(false)  // the browser advances to the next control
  last.focus()
  expect(pressTab()).toBe(true)
  expect(doc.activeElement).toBe(first)
  expect(pressTab(true)).toBe(true)
  expect(doc.activeElement).toBe(last)
  open.value = false
  await nextTick()
  expect(doc.activeElement).toBe(opener)
  expect(pressTab()).toBe(false)
  scope.stop()
})

it('keeps an empty panel focused, picks up new controls and restores an explicit opener on disposal', async () => {
  const { scope, doc, control, stops, panel, open, panelRef, pressTab } = fixture()
  const bell = shallowRef(control())
  open.value = true
  panelRef.value = panel
  scope.run(() => useFocusTrap(panelRef, () => open.value, { returnFocusTo: bell }))
  expect(doc.activeElement).toBe(panel)
  expect(pressTab(true)).toBe(true)
  expect(doc.activeElement).toBe(panel)
  const clear = control()
  stops.push(clear)
  expect(pressTab()).toBe(true)
  expect(doc.activeElement).toBe(clear)
  scope.stop()
  expect(doc.activeElement).toBe(bell.value)
  expect(pressTab()).toBe(false)
})
