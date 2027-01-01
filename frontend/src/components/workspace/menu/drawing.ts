import type { Cluster, Point, Skin } from './layout'
import type { MenuEntrance } from './entrance'

export const tau = Math.PI * 2
export const num = (n: number) => Math.round(n * 100) / 100
export const translate = (x: number, y: number) => 'translate(' + num(x) + ' ' + num(y) + ')'
export const clamp = (x: number, min: number, max: number) => Math.min(max, Math.max(min, x))

export function random(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
}

type Attributes = Record<string, string | number>
type Stops = [number, string, number?][]
export function svg<K extends keyof SVGElementTagNameMap>(parent: SVGElement, name: K, attrs: Attributes = {}) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', name)
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value))
  parent.append(el)
  return el
}
export const group = (p: SVGElement, attrs: Attributes = {}) => svg(p, 'g', attrs)

export function stroke(p: SVGElement, d: string, color: string, width = 1, opacity = 1, attrs: Attributes = {}) {
  return svg(p, 'path', {
    d, fill: 'none', stroke: color, 'stroke-width': width, opacity,
    'stroke-linecap': 'round', 'stroke-linejoin': 'round', ...attrs,
  })
}
export function dot(p: SVGElement, x: number, y: number, r: number, fill: string, opacity = 1, attrs: Attributes = {}) {
  return svg(p, 'circle', { cx: num(x), cy: num(y), r: num(r), fill, opacity, ...attrs })
}
export function gradient(defs: SVGElement, id: string, stops: Stops,
  type: 'linearGradient' | 'radialGradient' = 'linearGradient', attrs: Attributes = {}) {
  const grad = svg(defs, type, { id, ...attrs })
  for (const [offset, color, alpha] of stops) svg(grad, 'stop', { offset, 'stop-color': color, 'stop-opacity': alpha ?? 1 })
  return 'url(#' + id + ')'
}
export const xy = (p: number[]) => num(p[0]) + ' ' + num(p[1])
export const trace = (p: number[][]) => p.map((v, i) => (i ? 'L' : 'M') + xy(v)).join(' ')
export function locus(x: number, y: number, rx: number, ry: number, a: number): Point {
  return [x + rx * Math.cos(a), y + ry * Math.sin(a)]
}
export function arc(x: number, y: number, rx: number, ry: number, a: number, b: number) {
  const start = xy(locus(x, y, rx, ry, a))
  const end = xy(locus(x, y, rx, ry, b))
  return 'M' + start + 'A' + num(rx) + ' ' + num(ry) + ' 0 ' + (Math.abs(b - a) > Math.PI ? 1 : 0) + ' ' + (b > a ? 1 : 0) + ' ' + end
}

// Sample detached paths. Reading live layout while drawing hundreds of leaves
// would cause repeated style recalculation on the first frame.
export function sample(path: SVGPathElement) {
  const length = path.getTotalLength()
  return (t: number) => {
    const p = path.getPointAtLength(length * t)
    const q = path.getPointAtLength(length * Math.min(t + .008, 1))
    return [p.x, p.y, Math.atan2(q.y - p.y, q.x - p.x) * 180 / Math.PI]
  }
}

export interface NodeArt {
  key: Cluster
  index: number
  button: HTMLButtonElement
  x: number
  y: number
  mark?: SVGElement
  tassel?: SVGElement
}
export interface Scene {
  entrance?: MenuEntrance
  skin: Skin
  id: string
  defs: SVGDefsElement
  path: SVGGElement
  sky: SVGGElement
  foothills: SVGGElement
  layers: Record<Cluster, SVGGElement>
  nodes: NodeArt[]
  tools: NodeArt[]
  halo: string
  random: () => number
  effects: ((time: number) => void)[]
  orbit?: (elapsed: number, names: boolean) => void
  rest?: () => void
}

export function tracer(scene: Scene, key: Cluster, d: string, color: string, w: number, period: number, offset: number, parent = scene.layers[key]) {
  const arm = group(parent, { 'data-tracer': key })
  for (const [len, width, alpha] of [[30, w * .7, .36], [13, w, .62], [2, w * 1.7, .96]]) {
    stroke(arm, d, color, width, alpha, { pathLength: 200, 'stroke-dasharray': len + ' ' + (230 - len) })
  }
  scene.effects.push(time => arm.setAttribute('stroke-dashoffset', String(num(((time / period + offset) % 1) * 230 - 30))))
}

export function particles(scene: Scene, count: number, draw: (p: SVGElement, r: () => number, i: number) => void, dir = 1) {
  const r = scene.random
  for (let i = 0; i < count; i++) {
    const x = r() * 218 + 14, y = dir > 0 ? 15 + r() * 482 : 135 + r() * 512
    const el = group(group(scene.sky, { transform: translate(x, y) }))
    draw(el, r, i)
    const dx = (r() - .5) * 27, dy = dir * (64 + 69 * r()), sway = 3 + r() * 9
    const duration = 7 + 6 * r(), phase = r()
    scene.effects.push(time => {
      const v = (time / duration + phase) % 1
      el.setAttribute('transform', translate(dx * v + Math.sin(tau * v) * sway, dy * v) + (dir > 0 ? ' rotate(' + num(v * 140) + ')' : ''))
      el.setAttribute('opacity', String(num(Math.min(v, 1 - v, .2) * 5)))
    })
  }
}
