import { dot, gradient, group, num, particles, stroke, svg, translate, type Scene } from './drawing'

const { sin, abs } = Math
export function lantern(scene: Scene) {
  const metal = gradient(scene.defs, scene.id + '-gilt', [
    [0, '#9a542f', .54], [.37, '#efaf63', .95], [.46, '#f6da99'], [.72, '#b3652c'], [1, '#ffe8ab', .74],
  ])
  const lamp = gradient(scene.defs, scene.id + '-flame', [
    [0, '#73311a'], [.25, '#914627'], [.56, '#66301a'], [.9, '#451c11'], [1, '#8c4323'],
  ])
  const leafId = scene.id + '-maple', maple = group(scene.defs, { id: leafId })
  for (let i = 0; i < 7; i++) {
    const t = group(maple, { transform: 'rotate(' + (-108 + i * 36) + ') scale(' + [.37, .68, .91, 1, .9, .67, .46][i] + ')' })
    svg(t, 'path', {
      d: 'M0 1 L-3 -3 -2 -4 -4 -8 -2.3 -8 -2 -12 -.8 -11.5 0 -18 1.9 -10 3 -11 2 -6 4 -6 1 -2Z',
      fill: ['#e08341', '#cc572c', '#b44126', '#eb7d31'][i % 4],
    })
    stroke(t, 'M0 0L0 -14', '#ffc977', .55, .74)
  }
  stroke(maple, 'M0 -3Q0 4 4 8', '#df8f47', .77, .9)
  function mapleAt(p: SVGElement, x: number, y: number, angle: number, scale: number, opacity: number) {
    svg(p, 'use', { href: '#' + leafId, transform: translate(x, y) + ' rotate(' + angle + ') scale(' + scale + ')', opacity })
  }
  for (const [i, d] of ['M18 71 Q93 120 232 55', 'M18 267 Q118 344 244 244', 'M17 371 Q124 421 246 374', 'M12 453 Q112 513 252 464'].entries()) {
    const base = i === 0 ? scene.layers.t2i : i === 1 ? scene.layers.tools : scene.layers.batch
    stroke(base, d, '#35150d', 3, .8)
    stroke(base, d, metal, .93, .88)
  }
  const ropes = [91, 75, 291, 300, 273, 386, 395, 385, 483, 480]
  for (const [i, t] of scene.nodes.entries()) {
    const p = group(scene.layers[t.key], { transform: translate(t.x, t.y) })
    const d = 'M0 ' + (ropes[i] - t.y) + 'V-16'
    stroke(p, d, '#ffd197', 1, .68)
    const glow = dot(p, 0, 0, 38, scene.halo, .6)
    scene.effects.push(time => glow.setAttribute('opacity', String(num(.6 + .24 * sin(1.9 * time + i * 4) + .08 * sin(3.6 * time + i * 2)))))
    const lampShape = 'M-11 -16 Q-23 0 -11 16 Q0 20 11 16 Q23 0 11 -16 Q0 -19 -11 -16Z'
    svg(p, 'path', { d: lampShape, fill: lamp, stroke: '#eeaa76', 'stroke-width': .9 })
    for (let j = -3; j <= 3; j++) {
      stroke(p, 'M-15 ' + j * 4 + ' Q0 ' + (j * 4 + 2) + ' 15 ' + j * 4, '#e7a462', .59, abs(j) > 1 ? .55 : .21)
    }
    for (const y of [-18, 17]) {
      svg(p, 'rect', { x: -10, y: y - 1, width: 20, height: 3, rx: 1, fill: '#4e2216', stroke: '#e3a16b', 'stroke-width': .63 })
    }
    t.tassel = stroke(p, 'M0 19v9', '#edbd76', 1.25, .82)
    t.mark = dot(p, 0, 0, 43, scene.halo, .9)
  }
  const leaves = [
    [33, 61, 140, .8], [220, 76, 24, .94], [218, 265, 17, .84], [54, 373, -105, .88],
    [31, 592, -34, .9], [218, 603, 36, 1.2], [199, 615, 91, .55], [20, 531, -5, .67],
  ]
  for (const [x, y, a, s] of leaves) {
    mapleAt(y < 170 ? scene.layers.t2i : y < 380 ? scene.layers.tools : scene.layers.batch, x, y, a, s, .65)
  }
  particles(scene, 5, (p, r, i) => mapleAt(p, 0, 0, 48 * i, .4 + r() * .26, .68))
  particles(scene, 18, (p, r) => {
    dot(p, 0, 0, 5, scene.halo, .48)
    stroke(p, 'M0 0l1.3 -2', '#ffbf72', r() + .5, .9)
  }, -1)
}
