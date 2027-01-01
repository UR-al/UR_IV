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
  // Attachment heights on the four quadratic cords above. Rotate the SVG
  // and the inner glyph about the same knot, never the hit area or its label.
  const ropes = [91.8, 75.4, 292.6, 298.9, 273.4, 388.1, 396.7, 387.9, 484.8, 481.3]
  const hinges: Array<(time: number) => void> = []
  for (const [i, t] of scene.nodes.entries()) {
    const knot = ropes[i] - t.y
    const hanger = group(group(scene.layers[t.key], { transform: translate(t.x, t.y) }))
    const d = 'M0 ' + knot + 'V-16'
    const cord = stroke(hanger, d, '#ffd197', 1, .68)
    const p = group(hanger)
    if (scene.entrance) {
      // Each lamp catches its cord in turn. The two support lines and the
      // hanging point are already in place before the shade comes down.
      const delay = [28, 78, 158, 204, 248, 356, 312, 272, 444, 400][i]
      const drop = (fraction: number) => 'translateY(' + num((knot + 16) * (1 - fraction)) + 'px)'
      const frames = [
        { transform: drop(0), opacity: 0 },
        { transform: drop(.35), opacity: 1, offset: .35 },
        { transform: drop(1.025), opacity: 1, offset: .83 },
        { transform: drop(1), opacity: 1 },
      ]
      const ease = 'cubic-bezier(.27,.38,.22,1)'
      scene.entrance.play(cord, [0, .35, 1.025, 1].map((scale, j) => ({
        transform: 'translateY(' + knot + 'px) scaleY(' + scale + ') translateY(' + -knot + 'px)',
        offset: frames[j].offset ?? (j === 0 ? 0 : 1),
      })), delay, 295, ease)
      scene.entrance.play(p, frames, delay, 295, ease)
      scene.entrance.icon(t, frames, delay, 295, ease)
    }
    const glow = dot(p, 0, 0, 38, scene.halo, .6)
    if (scene.entrance?.delay) {
      // The first spark catches on the selected shade, then warms the other lamps.
      const start = t.button.getAttribute('aria-pressed') === 'true' ? 143 : 191 + i * 37
      scene.entrance.play(glow, [{ opacity: 0 }, { opacity: 1, offset: .32 }, {}], start, 196)
      const flame = scene.entrance.temporary(dot(p, 0, 0, 27, scene.halo, 0))
      scene.entrance.play(flame, [{ opacity: 0 }, { opacity: .71, offset: .42 }, { opacity: 0 }], start, 254)
    }
    const phase = i * 2.39
    const frequency = 2.12 * Math.sqrt(44 / -knot) + .09 * sin(phase)
    const reach = Math.min(6.4, 275 / -knot)
    t.button.style.setProperty('--knot', knot + 'px')
    let previous = NaN
    hinges.push(time => {
      // Wind travels along the cord. Different lengths drift in and out of phase.
      const wind = time - t.x / 190 - t.y / 620
      const swell = .68 + .2 * sin(wind * .73) + .12 * sin(time * .43 + phase)
      const swing = .68 * sin(time * frequency + phase) + .32 * sin(wind * 1.53)
      const degrees = time ? num(Math.min(1, time * 1.7) * reach * swell * swing) : 0
      if (previous !== degrees) {
        hanger.setAttribute('transform', 'rotate(' + degrees + ' 0 ' + knot + ')')
        t.button.style.setProperty('--swing', degrees + 'deg')
        previous = degrees
      }
      glow.setAttribute('opacity', String(num(.6 + .21 * sin(1.9 * time + i * 4) + .08 * sin(3.6 * time + i * 2))))
    })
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
  const wind = (time: number) => { for (const hinge of hinges) hinge(time) }
  scene.effects.push(wind)
  scene.rest = () => wind(0)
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
