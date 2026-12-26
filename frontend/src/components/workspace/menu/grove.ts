import { dot, gradient, group, num, particles, sample, stroke, svg, translate, xy, type Scene } from './drawing'

const { sin, cos, PI } = Math
function leafLibrary(defs: SVGElement, pre: string) {
  const leafColors = [
    ['#285340', '#102f25', '#426448', '#799260'],
    ['#4c7851', '#234834', '#5c8658', '#a6b774'],
    ['#658450', '#35532b', '#789955', '#cad583'],
    ['#213e32', '#122b22', '#355842', '#729366'],
    ['#a59644', '#584d23', '#c4ae57', '#e8d37b'],
    ['#254a40', '#112e2b', '#33605a', '#83aa80']
  ]
  const ids = []
  for (const [idx, col] of leafColors.entries()) {
    const base = gradient(defs, pre + '-lf' + idx, [[0, col[1]], [.52, col[0]], [1, col[2]]], 'linearGradient', { x1: '.05', y1: '.76', x2: '.94', y2: '.21' })
    const blade = gradient(defs, pre + '-ll' + idx, [[0, col[0], 0], [.57, col[2], .64], [1, col[3], .77]], 'linearGradient', { x1: '.13', y1: '.81', x2: '.62', y2: '.1' })
    for (const broad of [0, 1]) {
      const id = pre + '-L' + idx + '-' + broad
      ids.push(id)
      const p = group(defs, { id })
      const d = broad ? 'M0 0 C4 -6 11 -11 27 -3 C20 -2 16 7 7 5 Q3 4 0 0Z' : 'M0 0 Q8 -9 26 -5 Q8 7 0 0Z'
      const h = broad ? 'M0 0 C4 -6 11 -11 27 -3 Q15 -4 0 0Z' : 'M0 0 Q8 -9 26 -5 Q13 -1 0 0Z'
      svg(p, 'path', { d, fill: base, stroke: col[3], 'stroke-opacity': .45, 'stroke-width': .42 })
      svg(p, 'path', { d: h, fill: blade })
      stroke(p, broad ? 'M-1 .2 Q11 -2.7 26 -3' : 'M-.2 0 Q13 -.5 25 -5', col[3], .57, .79)
      if (broad) {
        stroke(p, 'M5 -1 Q7 -4 11 -5.6 M10 -2 Q12 -4 16 -5.3 M15 -2.6 L20 -4.6 M6 -.9 Q10 2.9 14 3.2 M11 -1.9 Q14 .4 17 1.1 M16 -2.6 L20 -.9', col[3], .36, .36)
        stroke(p, 'M4 -3.8 Q10 -8 20 -5.4', col[3], .45, .5)
      } else stroke(p, 'M8 -.9 L13 -4 M12 -1.7 L17 -.9', col[3], .36, .48)
    }
  }
  return ids
}
function leaf(parent: SVGElement, lib: string[], x: number, y: number, angle: number, size: number, index: number, mirror = false, wide = true, opacity = 1) {
  svg(parent, 'use', {
    href: '#' + lib[2 * index + (wide ? 1 : 0)],
    transform: translate(x, y) + ' rotate(' + num(angle) + ') scale(' + num(size) + ' ' + num(mirror ? -size : size) + ')',
    opacity: num(opacity),
  })
}
function bud(parent: SVGElement, x: number, y: number, r: number, opacity: number) {
  dot(parent, x, y, r, '#dcc374', opacity)
  dot(parent, x - .3 * r, y - .3 * r, .43 * r, '#fff1be', opacity * .9)
}

export function grove(scene: Scene) {
  const r = scene.random
  const library = leafLibrary(scene.defs, scene.id + '-grove')
  const trails: [string, number, number][] = [
    ['M17 -40 C53 95 18 183 36 327 S11 599 13 659', 63, 1.08],
    ['M19 75 C41 131 87 154 126 130 Q169 106 219 74', 15, 1],
    ['M21 63 Q81 42 121 64 T219 70', 12, .77],
    ['M33 284 C34 364 95 359 138 323 S205 299 231 259', 21, 1.13],
    ['M34 288 C72 266 119 269 156 305 C189 339 209 323 233 298', 14, 1],
    ['M31 489 Q68 392 116 401 C155 397 189 468 219 406', 24, 1.09],
    ['M32 481 C79 541 132 485 166 497 Q206 504 219 568', 20, 1.16],
    ['M33 494 C36 555 89 592 144 561 Q170 551 206 551', 17, 1],
    ['M49 464 C68 407 158 477 202 438', 13, 1],
    ['M39 504 C91 508 97 536 101 572', 12, 1],
    ['M154 494 Q118 481 139 438', 6, .83]
  ]
  // The branch stays rooted. Only the leaf on the button reacts to a pick.
  const branches = scene.layers
  for (const [j, [d, count, size]] of trails.entries()) {
    const p = j === 0 ? scene.path : j <= 2 ? branches.t2i : j <= 4 ? branches.tools : branches.batch
    const branch = stroke(p, d, '#523e22', j === 0 ? 4.35 : 3.4, .89)
    stroke(p, d, '#b39a5c', j === 0 ? 2.17 : 1.38, .87, { transform: 'translate(0 -1)' })
    stroke(p, d, '#eff3a0', .58, .71, { transform: 'translate(-1 -2)' })
    const at = sample(branch)
    const shoot = group(p)
    for (let i = 0; i < count; i++) {
      const v = (i + .27 + r() * .54) / count
      const [x, y, a] = at(v)
      const dir = i % 2 ? -1 : 1, ang = a + dir * (21 + r() * 36)
      const sizeL = (.64 + r() * .56) * size, mid = r()
      const index = mid < .36 ? 0 : mid < .7 ? 1 : mid < .83 ? 2 : mid < .92 ? 5 : 3
      // Each sprig pivots at the exact sampled attachment. The golden stem
      // is already fully drawn, including between the staggered leaves.
      const sprig = scene.entrance ? group(shoot) : shoot
      if (scene.entrance) {
        // The incoming vine touches the right tip of the two upper branches.
        const growth = scene.entrance.delay && (j === 1 || j === 2) ? 1 - v : v
        const delay = (j ? (j <= 2 ? 24 : j <= 4 ? 96 : 145) + 255 * growth : 235 * v) + (i * 17 + j * 31) % 65
        sprig.style.transformOrigin = num(x) + 'px ' + num(y) + 'px'
        scene.entrance.play(sprig, [
          { transform: 'rotate(' + -dir * 22 + 'deg) scale(.04)', opacity: 0 },
          { opacity: 1, offset: .42 },
          { transform: 'none', opacity: 1 },
        ], Math.round(delay), 196 + (i % 4) * 13, 'cubic-bezier(.23,.59,.28,1)')
      }
      leaf(sprig, library, x, y, ang, sizeL, index, dir === 1, i % 3 !== 1, .92)
      if (i % 3 === 1) {
        const leafA = (a + dir * 66) * PI / 180
        const x1 = x + cos(leafA) * 11, y1 = y + sin(leafA) * 11
        stroke(sprig, 'M' + xy([x, y]) + 'L' + xy([x1, y1]), '#a0a465', .77, .93)
        leaf(sprig, library, x1, y1, ang + dir * 32, .66, 1, dir !== 1, true, .94)
        bud(sprig, x1 + 2, y1, 1.33, .92)
      }
    }
    if (j) {
      const [x, y] = at(0)
      scene.effects.push(time => shoot.setAttribute('transform', 'rotate(' + num(.54 * sin(time * .89 + j)) + ' ' + num(x) + ' ' + num(y) + ')'))
    }
  }
  for (const t of scene.nodes) {
    const layer = group(scene.layers[t.key], { transform: translate(t.x, t.y) })
    if (scene.entrance) {
      const x = scene.entrance.delay && t.key === 't2i' ? 244 - t.x : t.x
      const delay = Math.round(30 + x * 1.23 + t.y * .29)
      const frames = [
        { opacity: 0, transform: 'rotate(' + (t.index % 2 ? 14 : -14) + 'deg) scale(.28)' },
        { opacity: 1, offset: .45 },
        { opacity: 1, transform: 'none' },
      ]
      scene.entrance.fade(layer, delay - 52, 205)
      scene.entrance.icon(t, frames, delay, 248)
    }
    for (const [i, a] of [-88, -43, 12, 57].entries()) {
      const step = t.index % 2 ? -1 : 1
      leaf(layer, library, step * 14, 2, step === 1 ? a : 180 - a, .63 + r() * .28, [1, 2, 0, 1][i], step > 0, i % 2 !== 0, .92)
    }
    t.mark = dot(layer, 0, 0, 36, scene.halo, .72)
  }
  particles(scene, 12, (p, r) => { dot(p, 0, 0, 9, scene.halo, .72); bud(p, 0, 0, .81 + r() * .52, .95) }, -1)
}
