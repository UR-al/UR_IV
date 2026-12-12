import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, reactive } from 'vue'
import source from './BatchThemeMenu.vue?raw'
import * as scene from './batchMenuScene'
import { sectionsFor } from '../utils/navSections'
import { compileSfc } from '../testing/compileSfc'
import { byClass, FakeNode, mountFake, type Mounted } from '../testing/fakeDomRenderer'

const menu = compileSfc(source, 'batch-menu', { './batchMenuScene': scene })
const sections = sectionsFor('batch')
let mounted: Mounted | undefined
let media: EventTarget & { matches: boolean }
let frames: Map<number, FrameRequestCallback>
let id = 0
let time = 0

// Only supply DOM primitives. The SVG, five positions and animation clock are the production ones.
const elements = {
  append(this: FakeNode, node: FakeNode) { this.children.push(node) },
  replaceChildren(this: FakeNode) { this.children.length = 0 },
  querySelectorAll(this: FakeNode, selector: string) {
    const list = byClass(this, selector.slice(1))
    for (const el of list) {
      Object.assign(el.style, { setProperty: (key: string, value: string) => { el.style[key] = value } })
    }
    return list
  },
}

beforeEach(() => {
  frames = new Map()
  media = Object.assign(new EventTarget(), { matches: false })
  Object.assign(FakeNode.prototype, elements)
  vi.stubGlobal('window', Object.assign(new EventTarget(), { matchMedia: () => media }))
  vi.stubGlobal('document', Object.assign(new EventTarget(), {
    hidden: false, createElementNS: (_ns: string, name: string) => new FakeNode(name),
  }))
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frames.set(++id, cb); return id })
  vi.stubGlobal('cancelAnimationFrame', (key: number) => frames.delete(key))
})
afterEach(() => {
  mounted?.unmount()
  mounted = undefined
  for (const key of Object.keys(elements)) Reflect.deleteProperty(FakeNode.prototype, key)
  vi.unstubAllGlobals()
})

function show(skin: string, motionEnabled = true) {
  const props = reactive({ skin, code: 'BATCH', subtitle: '일괄 처리', sections, active: 0,
    motionEnabled, availableHeight: 395, paused: false, onChoose: vi.fn(), onResize: vi.fn() })
  mounted = mountFake(menu, () => ({ ...props }))
  return props
}
const items = (cls = 'bm-tool') => byClass(mounted!.root, cls)
const positions = () => items().map(el => [parseFloat(el.style['--tx']), parseFloat(el.style['--ty'])])
function tick(n = 1) {
  for (let i = 0; i < n; i++) {
    time += 34
    const callbacks = [...frames.values()]
    frames.clear()
    for (const cb of callbacks) cb(time)
  }
}

describe('Batch theme menu', () => {
  it.each(Object.keys(scene.batchSkins))('%s keeps all five actions accessible with motion disabled', async skin => {
    const props = show(skin, false)
    expect(items().map(el => el.props['aria-label'])).toEqual(sections.map(section => section.label))
    expect(items('bm-play')).toHaveLength(0)
    expect(frames.size).toBe(0)
    for (const [x, y] of positions()) {
      expect(x).toBeGreaterThan(36)
      expect(x).toBeLessThan(208)
      expect(y).toBeGreaterThan(58)
      expect(y).toBeLessThan(370)
    }
    items()[4].props.onClick()
    expect(props.onChoose).toHaveBeenCalledWith(sections[4])
    props.active = 4
    await nextTick()
    expect(items().filter(el => el.props['aria-pressed'])).toEqual([items()[4]])
  })

  it('stops after opening, pauses on hover or generation, and releases the frame on unmount', async () => {
    const props = show('cosmos')
    tick(18)
    expect(frames.size).toBe(0)
    const initial = positions()
    items('bm-play')[0].props.onClick()
    tick(5)
    expect(positions()).not.toEqual(initial)
    items()[0].props.onPointerenter({ pointerType: 'mouse' })
    expect(frames.size).toBe(0)
    items()[0].props.onPointerleave({ pointerType: 'mouse' })
    expect(frames.size).toBe(1)
    props.paused = true
    await nextTick()
    expect(frames.size).toBe(0)
    props.paused = false
    await nextTick()
    expect(frames.size).toBe(1)
    mounted!.unmount()
    mounted = undefined
    expect(frames.size).toBe(0)
  })

  it('respects a live reduced-motion change without restarting continuous motion', async () => {
    const props = show('cosmos')
    items('bm-play')[0].props.onClick()
    tick(4)
    media.matches = true
    media.dispatchEvent(new Event('change'))
    await nextTick()
    expect(items('bm-play')).toHaveLength(0)
    expect(frames.size).toBe(0)
    media.matches = false
    media.dispatchEvent(new Event('change'))
    await nextTick()
    expect(props.onResize).toHaveBeenCalledTimes(2)
    expect(items('bm-play')[0].props['aria-pressed']).toBe(false)
    expect(frames.size).toBe(0)
  })
})
