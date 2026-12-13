import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, reactive } from 'vue'
import { byClass, FakeNode, findAll, mountFake, type Mounted } from '../../../testing/fakeDomRenderer'
import { compileSfc } from '../../../testing/compileSfc'
import * as navSections from '../../../utils/navSections'
import * as modes from '../../../composables/useViewMode'
import * as layout from './layout'
import * as art from './useMenuArt'
import source from './WorkspaceMenu.vue?raw'

const menu = compileSfc(source, 'workspace-menu', {
  './layout': layout,
  './useMenuArt': art,
  '../../../utils/navSections': navSections,
  '../../../composables/useViewMode': modes,
})
let mounted: Mounted | undefined
let media: EventTarget & { matches: boolean }
const frames = new Map<number, FrameRequestCallback>()
let frameId = 0
let time = 0

// Provide the DOM primitives missing from the node renderer, keeping the real
// scene, animation clock and Vue event handlers. Pixel positions need a browser.
const primitives = {
  append(this: FakeNode, child: FakeNode) { this.children.push(child) },
  remove() {},
  matches() { return false },
  getAttribute(this: FakeNode, key: string) { return String(this.props[key]) },
  getTotalLength() { return 100 },
  getPointAtLength(x: number) { return { x, y: x } },
  querySelector(this: FakeNode, selector: string) {
    if (selector.startsWith('.')) return byClass(this, selector.slice(1))[0] ?? null
    return byClass(this, 'map-group').find(el => selector === '[data-menu="' + el.props['data-menu'] + '"]')
  },
  querySelectorAll(this: FakeNode, selector: string) {
    return byClass(this, selector.slice(1)).map(node => {
      Object.assign(node.style, { setProperty: (key: string, value: string) => { node.style[key] = value } })
      return node
    })
  },
}
beforeEach(() => {
  vi.useFakeTimers()
  frames.clear()
  media = Object.assign(new EventTarget(), { matches: false })
  Object.assign(FakeNode.prototype, primitives)
  Object.defineProperties(FakeNode.prototype, {
    classList: { configurable: true, get(this: FakeNode) {
      const classes = String(this.props.class || '').split(' ')
      return {
        contains: (name: string) => classes.includes(name),
        add: (name: string) => { this.props.class = [...classes, name].join(' ') },
      }
    } },
    dataset: { configurable: true, get(this: FakeNode) { return { menu: this.props['data-menu'], action: this.props['data-action'] } } },
  })
  vi.stubGlobal('window', Object.assign(new EventTarget(), { matchMedia: () => media }))
  vi.stubGlobal('document', Object.assign(new EventTarget(), {
    hidden: false, createElementNS: (_ns: string, name: string) => new FakeNode(name),
  }))
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frames.set(++frameId, cb); return frameId })
  vi.stubGlobal('cancelAnimationFrame', (key: number) => frames.delete(key))
  modes.setViewMode('batch', 'batch')
})
afterEach(() => {
  mounted?.unmount()
  mounted = undefined
  for (const key of [...Object.keys(primitives), 'classList', 'dataset']) Reflect.deleteProperty(FakeNode.prototype, key)
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function show(skin: string, motionEnabled = true) {
  const props = reactive({
    skin, motionEnabled, speed: 100, paused: false, showNames: false, current: 't2i', summitFlag: true,
    entries: ['t2i', 'tools', 'batch'].map(key => ({ key, code: key.toUpperCase(), subtitle: key, active: key === 't2i' })),
    tools: ['event', 'search', 'xyz'].map(name => ({ name, title: name.toUpperCase(), icon: name })),
    onSelect: vi.fn(), badge: () => '',
  })
  mounted = mountFake(menu, () => ({ ...props }))
  return props
}
const items = () => byClass(mounted!.root, 'map-action')
const star = () => items()[2].style['--live-x']
const meteor = () => findAll(mounted!.root, el => el.props['data-tracer'] === 'batch')[0].props['stroke-dashoffset']
function tick(n = 4) {
  for (let i = 0; i < n; i++) {
    time += 34
    const callbacks = [...frames.values()]
    frames.clear()
    for (const cb of callbacks) cb(time)
  }
}

describe('Illustrated workspace menu', () => {
  it.each(Object.keys(layout.layouts))('%s exposes each Batch action immediately even with motion off', async skin => {
    const props = show(skin, false)
    expect(items()).toHaveLength(10)
    expect(frames.size).toBe(0)
    props.current = 'batch'
    for (const [i, section] of navSections.sectionsFor('batch').entries()) {
      const node = items()[i + 5]
      expect(node.props['aria-label']).toBe(section.label)
      node.props.onClick()
      expect(props.onSelect).toHaveBeenLastCalledWith('batch', section)
      modes.setViewMode('batch', section.mode)
      await nextTick()
      expect(items().filter(el => el.props['aria-pressed'])).toEqual([node])
    }
    expect(frames.size).toBe(0)
  })

  it('holds only the orbit under the pointer and keeps the Batch trail running', async () => {
    show('cosmos')
    const start = star()
    tick()
    expect(star()).not.toBe(start)
    const [tool, batch] = [items()[2], items()[6]]
    tool.props.onPointerenter({ pointerType: 'mouse' })
    await nextTick()
    expect(byClass(mounted!.root, 'main-title')[1].textContent).toContain('EVENT')
    const held = star(), trail = meteor()
    tick()
    expect(star()).toBe(held)
    expect(meteor()).not.toBe(trail)
    tool.props.onPointerleave()
    batch.props.onPointerenter({ pointerType: 'mouse' })
    tick()
    expect(star()).not.toBe(held)
  })

  it('releases a touch explanation and resumes after 1.6 seconds', () => {
    show('cosmos')
    const tool = items()[3]
    tool.props.onPointerdown({ pointerType: 'touch' })
    window.dispatchEvent(new Event('pointerup'))
    const held = star()
    vi.advanceTimersByTime(1599)
    tick()
    expect(star()).toBe(held)
    vi.advanceTimersByTime(1)
    tick()
    expect(star()).not.toBe(held)
  })

  it('moves only the tapped leaf, cancels the previous tap and honours an immediate motion change', () => {
    const cancel = vi.fn()
    const targets: FakeNode[] = []
    Object.assign(FakeNode.prototype, { animate(this: FakeNode) { targets.push(this); return { cancel } } })
    try {
      show('botanical')
      const [a, b] = items()
      a.props.onClick({ currentTarget: a })
      b.props.onClick({ currentTarget: b })
      expect(targets[0]).toBe(byClass(a, 'map-glyph')[0])
      expect(targets[1]).toBe(byClass(b, 'map-glyph')[0])
      expect(cancel).toHaveBeenCalledOnce()
      media.matches = true
      a.props.onClick({ currentTarget: a })
      expect(targets).toHaveLength(2)
      tick()
      expect(cancel).toHaveBeenCalledTimes(2)
      expect(frames.size).toBe(0)
    } finally {
      Reflect.deleteProperty(FakeNode.prototype, 'animate')
    }
  })

  it.each(['cosmos', 'abyssal', 'ember', 'washi', 'glacier'])('%s gives one short accent to the selected icon without transforming the hit area or the symbol', async skin => {
    const played: { target: FakeNode; duration: number }[] = []
    Object.assign(FakeNode.prototype, {
      animate(this: FakeNode, _frames: Keyframe[], options: KeyframeAnimationOptions) {
        played.push({ target: this, duration: Number(options.duration) })
        return { cancel() {} }
      },
    })
    try {
      const props = show(skin)
      const button = items()[6]
      button.props.onClick({ currentTarget: button })
      expect(played).toHaveLength(1)
      expect(played[0].target === byClass(button, 'map-echo')[0]).toBe(true)
      expect(played[0].duration).toBeLessThanOrEqual(450)
      props.paused = true
      await nextTick()
      button.props.onClick({ currentTarget: button })
      expect(played).toHaveLength(1)
      expect(props.onSelect).toHaveBeenCalledTimes(2)
    } finally {
      Reflect.deleteProperty(FakeNode.prototype, 'animate')
    }
  })

  it('lets each lantern sway differently without moving its target, and rests when motion is disabled', async () => {
    const props = show('ember')
    const lamps = () => items().map(node => node.style['--swing'])
    const start = lamps()
    tick(20)
    const positions = lamps()
    expect(new Set(positions).size).toBeGreaterThan(5)
    expect(positions).not.toEqual(start)
    for (const node of items()) {
      expect(Math.abs(parseFloat(node.style['--swing']))).toBeLessThanOrEqual(7)
      expect(node.style['--live-x']).toBeUndefined()
    }
    props.paused = true
    await nextTick()
    tick(10)
    expect(lamps()).toEqual(positions)
    props.paused = false
    await nextTick()
    media.matches = true
    tick(1) // Chromium can update .matches inside a frame before dispatching change.
    expect(lamps().every(value => value === '0deg')).toBe(true)
    media.matches = false
    media.dispatchEvent(new Event('change'))
    tick(14)
    expect(new Set(lamps()).size).toBeGreaterThan(5)
    props.motionEnabled = false
    await nextTick()
    expect(lamps().every(value => value === '0deg')).toBe(true)
    expect(frames.size).toBe(0)
  })

  it('marks only the active Glacier shortcut even at rest, and can hide its flag without losing the selection', async () => {
    const props = show('glacier', false)
    const flagged = () => items().filter(el => byClass(el, 'summit-flag').length)
    props.current = 'batch'
    modes.setViewMode('batch', 'upscale')
    await nextTick()
    expect(flagged().length).toBe(1)
    expect(flagged()[0]).toBe(items()[6])
    modes.setViewMode('batch', 'sam3')
    await nextTick()
    expect(flagged()[0]).toBe(items()[8])
    props.summitFlag = false
    await nextTick()
    expect(flagged().length).toBe(0)
    expect(items()[8].props['aria-pressed']).toBe(true)
    expect(frames.size).toBe(0)
  })

  it('stops for generation, hidden documents, reduced motion and unmount, with one clock on resume', async () => {
    const props = show('cosmos')
    expect(frames.size).toBe(1)
    props.paused = true
    await nextTick()
    expect(frames.size).toBe(0)
    media.matches = true
    media.dispatchEvent(new Event('change'))
    props.paused = false
    await nextTick()
    expect(frames.size).toBe(0)
    media.matches = false
    media.dispatchEvent(new Event('change'))
    expect(frames.size).toBe(1)
    for (const hidden of [true, false, false]) {
      Object.assign(document, { hidden })
      document.dispatchEvent(new Event('visibilitychange'))
      expect(frames.size).toBe(hidden ? 0 : 1)
    }
    mounted!.unmount()
    mounted = undefined
    media.dispatchEvent(new Event('change'))
    expect(frames.size).toBe(0)
  })
})
