import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, reactive, toRaw } from 'vue'
import { byClass, FakeNode, findAll, mountFake, type Mounted } from '../../../testing/fakeDomRenderer'
import { compileSfc } from '../../../testing/compileSfc'
import * as navSections from '../../../utils/navSections'
import * as modes from '../../../composables/useViewMode'
import * as layout from './layout'
import * as art from './useMenuArt'
import { entranceDelay } from './hubFlight'
import { MenuEntrance } from './entrance'
import type { HubDeparture } from './hubDeparture'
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
  for (const key of [...Object.keys(primitives), 'classList', 'dataset', 'animate']) Reflect.deleteProperty(FakeNode.prototype, key)
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function show(skin: string, motionEnabled = true, entering = false, order = ['t2i', 'tools', 'batch'], departure?: HubDeparture) {
  const props = reactive({
    entering, departure,
    skin, motionEnabled, speed: 100, paused: false, showNames: false, current: 't2i', summitFlag: true,
    entries: order.map(key => ({ key, code: key.toUpperCase(), subtitle: key, active: key === 't2i' })),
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

function recordAnimations() {
  const played: { target: FakeNode; frames: Keyframe[]; delay: number; duration: number; cancel: ReturnType<typeof vi.fn> }[] = []
  Object.assign(FakeNode.prototype, {
    animate(this: FakeNode, frames: Keyframe[], options: KeyframeAnimationOptions) {
      const anim = { target: toRaw(this), frames, delay: Number(options.delay), duration: Number(options.duration), cancel: vi.fn() }
      played.push(anim)
      return anim
    },
  })
  return played
}

describe('Illustrated workspace menu', () => {
  it('starts the Washi trunk at the visible bottom of a scrolled rail, keeping branches intact', () => {
    const played = recordAnimations()
    const entry = new MenuEntrance(401, .45)
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    entry.draw(path, 0, 448, true)
    entry.draw(path, 34, 113)
    const [stem, branch] = played.map(a => parseFloat(String(a.frames[0].strokeDashoffset)))
    expect(stem).toBeCloseTo(-branch * .45)
    expect(played.map(a => a.delay)).toEqual([401, 435])
  })

  it.each(Object.keys(layout.layouts) as layout.Skin[])('lands on the %s entrance without delaying or moving the buttons', async skin => {
    const played = recordAnimations()
    const card = { left: 420, top: 33, width: 317, height: 156 }
    const props = show(skin, true, true, undefined, { skin, target: 't2i', card, clip: card, cover: '',
      origin: [550, 181], viewport: [1140, 643] })
    const glyphs = byClass(mounted!.root, 'map-glyph')
    const starts = glyphs.map(el => played.find(a => a.target === el)!.delay)
    expect(starts).toHaveLength(10)
    expect(Math.min(...starts)).toBeGreaterThanOrEqual(entranceDelay(skin))
    if (skin === 'botanical') expect(starts[1]).toBeLessThan(starts[0])
    expect(played.every(a => a.delay + a.duration < 1380 && !items().includes(a.target))).toBe(true)
    props.entering = false
    await nextTick()
    expect(played.every(a => a.cancel.mock.calls.length === 1)).toBe(true)
  })

  it('grows Washi from the bottom before spreading the branches and revealing each flower', () => {
    const played = recordAnimations()
    show('washi', true, true)
    const lines = played.filter(a => a.target.tag === 'path' && a.frames[0].strokeDashoffset != null)
    const flowers = played.filter(a => a.target.tag === 'g' && String(a.frames[0].transform).includes('rotate'))
    expect(lines.length).toBeGreaterThan(5)
    expect(parseFloat(String(lines[0].frames[0].strokeDashoffset))).toBeLessThan(0)
    expect(Math.min(...flowers.map(a => a.delay))).toBeGreaterThan(lines[0].delay)
    const glyphs = byClass(mounted!.root, 'map-glyph')
    const stamps = glyphs.map(el => played.find(a => a.target === el)!.delay)
    expect(Math.min(...stamps.slice(5))).toBeLessThan(Math.min(...stamps.slice(0, 2)))
  })

  it('follows the visible bottom-to-top order if the Washi groups were rearranged', () => {
    const played = recordAnimations()
    show('washi', true, true, ['batch', 'tools', 't2i'])
    const stamps = byClass(mounted!.root, 'map-glyph').map(el => played.find(a => a.target === el)!.delay)
    expect(Math.min(...stamps.slice(8))).toBeLessThan(Math.min(...stamps.slice(5, 8)))
    expect(Math.min(...stamps.slice(5, 8))).toBeLessThan(Math.min(...stamps.slice(0, 5)))
    expect(played.every(a => a.delay >= 0 && a.delay + a.duration < 950)).toBe(true)
  })

  it('lets the bubbles lift past the Abyssal symbols, then removes the transient froth', async () => {
    const played = recordAnimations()
    const props = show('abyssal', true, true)
    const bubbles = played.filter(a => a.target.tag === 'g' && a.frames[a.frames.length - 1].opacity === 0)
    expect(bubbles.length).toBeGreaterThanOrEqual(10)
    expect(bubbles.every(a => String(a.frames[a.frames.length - 1].transform).includes('translate'))).toBe(true)
    const remove = vi.spyOn(FakeNode.prototype as FakeNode & { remove(): void }, 'remove')
    props.entering = false
    await nextTick()
    expect(remove).toHaveBeenCalled()
    expect(items()).toHaveLength(10)
    remove.mockRestore()
  })

  it('splits the T2I pair, launches three satellites and fans the Batch shortcuts outwards without stopping the tracer', () => {
    const played = recordAnimations()
    show('cosmos', true, true)
    const glyphs = byClass(mounted!.root, 'map-glyph')
    const moves = glyphs.map(g => played.find(a => a.target === g))
    expect(moves.every(Boolean)).toBe(true)
    // Five points of light travel ahead of the pair and the satellites,
    // then vanish. Batch keeps its single fan, with no added sparkles.
    const sparks = played.filter(a => a.target.tag === 'g' && a.frames[0].transform && a.frames[a.frames.length - 1].opacity === 0)
    expect(sparks).toHaveLength(5)
    const title = byClass(mounted!.root, 'main-title')[1]
    const reveal = played.find(a => a.target === title)!
    expect(reveal.delay).toBeGreaterThan(Math.max(...moves.slice(2, 5).map(a => a!.delay)))
    const start = moves.map(a => String(a?.frames[0].transform))
    expect(start[0]).toMatch(/translate\(\d/)
    expect(start[1]).toMatch(/translate\(-/)
    expect(new Set(start.slice(2, 5)).size).toBe(3)
    expect(new Set(start.slice(5)).size).toBe(5)
    expect(moves[7]!.delay).toBeLessThan(moves[5]!.delay)
    expect(moves[7]!.delay).toBeLessThan(moves[9]!.delay)
    const first = meteor()
    tick(10)
    expect(meteor()).not.toBe(first)
  })

  it('sprouts Botanical foliage in a quick wave while the branch paths stay rooted even on a pick', () => {
    const played = recordAnimations()
    show('botanical', true, true)
    const shoots = played.filter(a => a.target.tag === 'g' && String(a.frames[0].transform).includes('scale'))
    expect(shoots.length).toBeGreaterThan(10)
    expect(new Set(shoots.map(a => a.delay)).size).toBeGreaterThan(8)
    expect(played.some(a => a.target.tag === 'path')).toBe(false)
    const leaf = items()[1]
    const count = played.length
    leaf.props.onClick({ currentTarget: leaf })
    expect(played).toHaveLength(count + 1)
    expect(played[count].target === byClass(leaf, 'map-glyph')[0]).toBe(true)
    expect(shoots.every(a => a.cancel.mock.calls.length === 1)).toBe(true)
  })

  it('raises the mountain silhouettes from their feet before the trail markers settle', () => {
    const played = recordAnimations()
    show('glacier', true, true)
    const ranges = played.filter(a => a.target.tag === 'g' && String(a.frames[0].transform).includes('scaleY'))
    const markers = played.filter(a => byClass(mounted!.root, 'map-glyph').includes(a.target))
    expect(ranges.length).toBeGreaterThan(2)
    for (const range of ranges) {
      expect(range.target.style.transformOrigin).toMatch(/^0 \d+px$/)
      expect(range.frames[0].transform).toBe('scaleY(.06)')
    }
    expect(new Set(ranges.map(a => a.delay)).size).toBeGreaterThan(2)
    expect(markers.length).toBe(10)
    expect(Math.min(...ranges.map(a => a.delay))).toBeLessThan(Math.min(...markers.map(a => a.delay)))
  })

  it('hangs the lamps in sequence on arrival without moving buttons, and leaves no animation after a pause', async () => {
    const played = recordAnimations()
    const props = show('ember', true, true)
    const lamps = byClass(mounted!.root, 'map-glyph')
    const delays = lamps.map(el => played.find(a => a.target === el)?.delay)
    expect(delays.every(Number.isFinite)).toBe(true)
    expect(new Set(delays).size).toBe(10)
    expect(played.some(a => items().includes(a.target))).toBe(false)
    const count = played.length
    props.paused = true
    await nextTick()
    expect(played.every(a => a.cancel.mock.calls.length === 1)).toBe(true)
    props.paused = false
    await nextTick()
    expect(played.length).toBe(count)
  })

  it.each(Object.keys(layout.layouts))('%s exposes each Batch action immediately even with motion off', async skin => {
    const played = recordAnimations()
    const props = show(skin, false, true)
    expect(played).toHaveLength(0)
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

  it.each(['onFocusin', 'onPointerdownCapture'])('%s releases all arrival effects without replaying', async event => {
    const played = recordAnimations()
    const props = show('cosmos', true, true)
    const count = played.length
    expect(count).toBeGreaterThan(0)
    const rail = byClass(mounted!.root, 'work-map')[0]
    rail.props[event]()
    rail.props[event]()
    props.entering = false
    await nextTick()
    tick()
    expect(played).toHaveLength(count)
    expect(played.every(a => a.cancel.mock.calls.length === 1)).toBe(true)
    expect(frames.size).toBe(1)
  })

  it('skips a reduced-motion arrival even after system motion is enabled again', () => {
    media.matches = true
    const played = recordAnimations()
    show('abyssal', true, true)
    expect(played).toHaveLength(0)
    media.matches = false
    media.dispatchEvent(new Event('change'))
    tick()
    expect(frames.size).toBe(1)
    expect(played).toHaveLength(0)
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
