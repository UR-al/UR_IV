import { arc, clamp, dot, gradient, group, locus, num, random, stroke, svg, tau, tracer, translate, type NodeArt, type Scene } from './drawing'
import { placement, type Cluster } from './layout'

function star(scene: Scene, p: SVGElement, x: number, y: number, r: number, bright: boolean) {
  if (bright) dot(p, x, y, r * 11, scene.halo, .53)
  dot(p, x, y, r, '#e9edff', bright ? .8 : .44)
  if (r > 1.02) {
    stroke(p, 'M' + num(x - r * 2.75) + ' ' + num(y) + 'h' + num(5.5 * r) +
      'M' + num(x) + ' ' + num(y - r * 3.25) + 'v' + num(6.5 * r), '#dde4ff', .5, .48)
  }
}

function trails(scene: Scene, key: Cluster, cx: number, cy: number, rx: number, ry: number,
  start: number, end: number, spread: number, amount: number) {
  const r = random(521 + amount * 130 + (key === 'batch' ? 739 : 18))
  const layer = group(scene.layers[key], { opacity: .9 })
  for (let i = 0; i < amount; i++) {
    const offset = (r() - .46) * spread
    const radius = rx + offset, h = ry + offset * .92
    const a = start + r() * (end - start)
    const b = a + .13 + Math.pow(r(), 1.8) * 1.36
    const bright = r() > .85
    const color = ['#b8afff', '#c7daff', '#8d99da', '#b1cffa', '#d5b6f8', '#f3d5c2'][Math.floor(r() * 6)]
    const w = bright ? .97 : .49 + .35 * r(), alpha = bright ? .54 : .17 + .21 * r()
    for (let j = 0; j < 4; j++) {
      const d = arc(cx, cy, radius, h, a + (b - a) * j / 4, a + (b - a) * (j + 1) / 4)
      stroke(layer, d, color, w, alpha * (j + 1) / 4)
    }
    const [x, y] = locus(cx, cy, radius, h, b)
    if (bright || r() > .61) dot(layer, x, y, bright ? .79 : .53, color, bright ? .83 : .52)
  }
}

// Labels are optional. Find a free side of each moving star without measuring
// text or forcing a browser layout on each tick.
function labelOrbit(tools: NodeArt[]) {
  const rect = (x: number, y: number, w: number, h: number) => [x - w / 2, y - h / 2, x + w / 2, y + h / 2]
  const avoid = [rect(122, 313, 87, 46), rect(132, 428, 47, 47), ...tools.map(t => rect(t.x, t.y, 31, 31))]
  for (const t of tools) {
    const w = t.button.dataset.action === 'event' ? 70 : t.button.dataset.action === 'xyz' ? 61 : 53
    const candidates = [
      [0, 27], [0, -27], [-w / 2 - 19, 0], [w / 2 + 19, 0],
      [w * .42, 27], [-w * .42, 27], [w * .42, -27], [-w * .42, -27],
    ]
    for (const [dx, dy] of candidates) {
      const x = clamp(t.x + dx, w / 2 + 4, 240 - w / 2), y = t.y + dy, b = rect(x, y, w, 19)
      if (b[1] < 219 || b[3] > 405 || avoid.some(a => a[0] < b[2] + 1 && a[2] > b[0] - 1 && a[1] < b[3] + 1 && a[3] > b[1] - 1)) continue
      t.button.style.setProperty('--name-x', num(x - t.x + 22) + 'px')
      t.button.style.setProperty('--name-y', num(y - t.y + 13) + 'px')
      avoid.push(b)
      break
    }
  }
}

function drawOrbit(scene: Scene) {
  const x = 122, y = 313, rx = 89, ry = 62
  const base = scene.layers.tools
  trails(scene, 'tools', x, y, rx, ry, 0, tau, 31, 27)
  stroke(base, arc(x, y, rx, ry, .001, tau), '#d7daff', .67, .32)
  const track = group(base, { transform: translate(x, y) + ' scale(1 ' + (ry / rx) + ')' })
  const moving = group(track)
  scene.entrance?.fade(track, 220, 340)
  const angles = scene.tools.map((_, i) => -.48 + i * tau / 3)
  for (const [i, t] of scene.tools.entries()) {
    const tail = group(moving, { transform: 'rotate(' + num(angles[i] * 180 / Math.PI) + ')' })
    for (let j = 0; j < 6; j++) {
      const from = -1.43 + j / 5
      stroke(tail, arc(0, 0, rx, rx, from, from + .201), '#d6d5ff', .75 + .07 * j, .16 + .15 * j)
    }
    stroke(tail, arc(0, 0, rx - 4, rx - 4, -.92, -.21), '#ac8ff1', .67, .45)
    dot(tail, rx * Math.cos(-.225), rx * Math.sin(-.225), 1.34, '#e8e7ff', .88)
    t.mark = dot(base, 0, 0, 27, scene.halo, .86)
  }
  const top = placement('cosmos', 'tools').top
  scene.orbit = (time, names) => {
    const phase = (time * tau / 34) % tau
    moving.setAttribute('transform', 'rotate(' + num(phase * 180 / Math.PI) + ')')
    for (const [i, t] of scene.tools.entries()) {
      const [xx, yy] = locus(x, y, rx, ry, angles[i] + phase)
      t.x = xx
      t.y = yy
      t.button.style.setProperty('--live-x', num(xx) + 'px')
      t.button.style.setProperty('--live-y', num(yy - top) + 'px')
      t.mark?.setAttribute('transform', translate(xx, yy))
    }
    if (names) labelOrbit(scene.tools)
  }
}

// A twin star on the prompt trail, a radial launch at Tools and a fan
// opening from the crescent at Batch. Offsets are relative to the live
// orbital position, so arrival can hand straight back to the moving sky.
function launch(scene: Scene, track: HTMLElement) {
  const entrance = scene.entrance
  if (!entrance) return
  const spark = entrance.temporary(group(scene.layers.t2i, { opacity: 0 }))
  star(scene, spark, 126, 132, 2.15, true)
  entrance.play(spark, [{ opacity: 0 }, { opacity: 1, offset: .24 }, { opacity: 0 }], 0, 355, 'ease-in-out')
  const tools = track.querySelector('[data-menu="tools"]')
  entrance.fade(tools?.querySelector('.main-title') ?? null, 197, 160)
  const ease = 'cubic-bezier(.23,.52,.24,1)'
  for (const t of scene.nodes) {
    const { x, y, key, index } = t
    const at = (x0: number, y0: number) => 'translate(' + num(x0 - x) + 'px,' + num(y0 - y) + 'px)'
    let start: string, bend: string, delay: number, duration: number
    if (key === 't2i') {
      start = at(126, 132)
      bend = index ? at(154, 121) : at(98, 135)
      delay = 55
      duration = 412
    } else if (key === 'tools') {
      const dx = x - 122, dy = y - 313
      start = at(122, 313)
      bend = at(122 + dx * .66 + dy * .31, 313 + dy * .66 - dx * .19)
      delay = 62 + index * 18
      duration = 476
    } else {
      const spoke = index - 2
      start = at(119 - 2 * Math.abs(spoke), 502 + spoke * 6)
      bend = at(172 - 4 * Math.abs(spoke), 502 + spoke * 22)
      delay = 164 + Math.abs(spoke) * 54
      duration = 382
    }
    // Keep the first few pixels legible as light, before the small line
    // icons are large enough to read. Clear the center before the title.
    if (key !== 'batch') {
      const origin = entrance.temporary(group(scene.layers[key], { transform: translate(x, y) }))
      const light = group(origin, { opacity: 0 })
      dot(light, 0, 0, 13, scene.halo, .82)
      dot(light, 0, 0, 1.65, '#e9edff')
      entrance.play(light, [
        { opacity: 0, transform: start },
        { opacity: 1, offset: .16 },
        { opacity: 0, transform: bend, offset: .6 },
        { opacity: 0, transform: 'none' },
      ], delay, duration, ease)
    }
    entrance.icon(t, [
      { opacity: 0, transform: start + ' scale(.24)' },
      { opacity: key === 'batch' ? .38 : .2, offset: .25 },
      { opacity: .92, transform: bend + ' scale(.8)', offset: .6 },
      { opacity: 1, transform: 'none' },
    ], delay, duration, ease)
  }
}

export function cosmos(scene: Scene, track: HTMLElement) {
  const r = scene.random
  for (let i = 0; i < 129; i++) star(scene, scene.sky, r() * 244, r() * 648, .26 + r() ** 2 * .87, i % 17 === 1)
  const trail = 'M11 65 C33 172 117 142 178 109 Q217 87 232 34'
  for (let k = -3; k <= 3; k++) {
    stroke(scene.layers.t2i, trail, k % 2 ? '#c2e5ff' : '#dfc4ff', k === 0 ? 1.1 : .57,
      k === 0 ? .63 : .22, { transform: translate(0, k * 3) })
  }
  tracer(scene, 't2i', trail, '#e1e5ff', 1.1, 9, .45)
  drawOrbit(scene)

  const base = scene.layers.batch
  const moon = group(base, { transform: translate(73, 502) + ' rotate(-24)' })
  const shade = gradient(scene.defs, scene.id + '-moon', [[0, '#f1ebff', .89], [.4, '#8c99e0', .62], [1, '#958bd4', .08]],
    'linearGradient', { x1: '.13', y1: '0', x2: '.71', y2: '.96' })
  svg(moon, 'path', {
    d: 'M-4 -43 A43 43 0 1 0 31 30 C7 39 -27 20 -28 -11 Q-29 -34 -4 -43Z',
    fill: shade, stroke: '#e1dffd', 'stroke-width': .88
  })
  star(scene, moon, -31, -34, 1.32, true)
  star(scene, moon, 17, -30, 1.16, true)
  trails(scene, 'batch', 113, 502, 90, 76, -1.7, 1.44, 30, 28)
  stroke(base, arc(113, 502, 90, 76, -1.72, 1.73), '#c9daff', .8, .44)
  for (let j = 0; j < 5; j++) {
    const a = -1.35 + j * .675
    stroke(base, arc(113, 502, 87, 73, a - .53, a - .18), '#e7deff', 1.06, .78)
  }
  tracer(scene, 'batch', arc(113, 502, 71, 59, 1.72, -1.72), '#eef5ff', 1.41, 10, .29)
  launch(scene, track)
}
