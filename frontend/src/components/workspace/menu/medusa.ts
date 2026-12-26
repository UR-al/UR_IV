import { arc, dot, gradient, group, num, particles, stroke, svg, tau, tracer, translate, type Scene } from './drawing'
import { placement, type Cluster } from './layout'

const { sin, cos, min } = Math
export function medusa(scene: Scene) {
  const r = scene.random
  const aqua = gradient(scene.defs, scene.id + '-sea', [
    [0, '#548eba', .12], [.35, '#99e3ff', .77], [.66, '#70ffee', .92], [1, '#8ea6ff', .08],
  ])
  const body = gradient(scene.defs, scene.id + '-cap', [
    [0, '#d8fff8', .1], [.6, '#abd9ff', .26], [.88, '#96e8e7', .45], [1, '#90d0f9', .04],
  ], 'radialGradient', { cx: '.42', cy: '.85', r: '.9' })
  const lines = [
    'M15 77 Q36 140 75 127 C99 115 132 82 178 122 T237 139',
    'M20 319 C79 256 98 260 146 287 C277 339 153 420 116 338',
    'M37 420 Q84 340 158 407 Q231 474 198 581']
  for (const [i, d] of lines.entries()) {
    const key: Cluster = i === 0 ? 't2i' : i === 1 ? 'tools' : 'batch'
    const waves = group(scene.layers[key])
    for (let j = 0; j < 6; j++) {
      stroke(waves, d, aqua, j === 0 ? 1.7 : .68, j === 0 ? .96 : .28 + .45 * r(), {
        transform: translate(j * 2 - 4, (j % 2 ? 1 : -1) * j * 2),
      })
    }
    if (i === 0) stroke(waves, d, '#5aecff', 7, .034)
    tracer(scene, key, d, '#b1f9fc', 1.05, 7.4 + i * .7, .36 * i)
  }
  function bell(key: Cluster, x: number, y: number, scale: number, angle: number) {
    const carrier = group(scene.layers[key], { transform: translate(x, y) + ' rotate(' + angle + ') scale(' + scale + ')' })
    const cap = group(carrier)
    const d = 'M-43 5 C-42 -47 30 -61 44 -6 Q48 4 40 8 C16 22 -1 -6 -29 12 Q-44 20 -43 5Z'
    svg(cap, 'path', { d, fill: body, stroke: '#bffaff', 'stroke-width': .85, 'stroke-opacity': .72 })
    for (let j = -3; j <= 3; j++) {
      stroke(cap, 'M0 -38 Q' + j * 10 + ' -33 ' + j * 12 + ' 7', '#c5fcff', .7, .39)
      const x0 = j * 11
      const curve = 'M' + x0 + ' 6 c' + num(10 * r()) + ' 35 -36 63 ' + (-13 + 7 * j) + ' 104 t'
        + num(-32 + r() * 52) + ' ' + num(20 + 46 * r())
      const tentacle = stroke(cap, curve, '#b8e5ff', r() * .8 + .53, .25 + .34 * r())
      scene.effects.push(time => tentacle.setAttribute('transform', 'skewX(' + num(3 * sin(time * .74 + j * .58)) + ')'))
    }
    for (let j = 0; j < 26; j++) {
      const a = r() * tau, rr = 7 + r() * 23
      dot(cap, cos(a) * rr, -9 + sin(a) * rr * .78, r() * .74 + .38, '#dffffc', .69)
    }
    for (let i = 0; i < 4; i++) stroke(cap, 'M-42 7 Q-8 ' + (-14 + i * 5) + ' 5 4 T44 4', '#befffa', .77, .45)
    scene.effects.push(time => {
      const lift = translate(0, 3 * sin(time * 1.13 + angle))
      cap.setAttribute('transform', lift + ' scale(1 ' + num(1 + .06 * sin(time * 1.53)) + ')')
    })
  }
  bell('batch', 164, 398, .98, -19)
  bell('tools', 101, 274, .49, 18)
  bell('t2i', 133, 86, .43, -30)
  const rings: SVGGElement[] = []
  function bubble(p: SVGElement, x: number, y: number, a: number, alpha: number) {
    dot(p, x, y, a, 'none', alpha, { stroke: '#a8f4ff', 'stroke-width': .71 })
    stroke(p, arc(x, y, a * .93, a * .93, 3.59, 4.72), '#e3fffd', 1.12, min(1, alpha * 1.8))
    if (a > 3) dot(p, x - a * .46, y - a * .48, min(1.16, a * .12), '#edffff', .85)
  }
  const entrance = scene.entrance
  for (const t of scene.nodes) {
    const ring = group(scene.layers[t.key], { transform: translate(t.x, t.y) })
    if (t.key === 'tools') rings.push(ring)
    const surface = group(ring)
    bubble(surface, 0, 0, t.key === 't2i' ? 21 : 18, .45)
    bubble(surface, 16, -15, 3.3, .76)
    bubble(surface, 19, -21, 1.22, .6)
    t.mark = group(surface)
    dot(t.mark, 0, 0, 38, scene.halo, .62)
    stroke(t.mark, arc(0, 0, 24, 24, 2.83, 5.87), '#cbffff', 1.1, .86)
    if (entrance) {
      // Leave the normal rings with the icons. The rush of air continues
      // past them and disperses, without changing the ambient particle seed.
      const delay = Math.round((590 - t.y) * .34 + (t.index * 37) % 84)
      const side = t.index % 2 ? -1 : 1
      const frames = [
        { transform: 'translate(' + (-side * 6) + 'px,52px) scale(.72)', opacity: 0 },
        { transform: 'translate(' + side * 3 + 'px,18px) scale(.93)', opacity: .85, offset: .6 },
        { transform: 'none', opacity: 1 },
      ]
      entrance.play(surface, frames, delay, 415)
      entrance.icon(t, frames, delay, 415)
      const foam = entrance.temporary(group(ring))
      for (let j = 0; j < 3; j++) {
        const puff = group(foam, { opacity: 0 })
        const dx = [side * 16, -side * 20, side * 3][j]
        const rise = 52 + 19 * j + (t.index * 11) % 31
        bubble(puff, 0, 0, [7.4, 4.6, 2.8][j], .79)
        bubble(puff, side * 7, 10, 1.6, .64)
        entrance.play(puff, [
          { transform: 'translate(' + dx + 'px,72px) scale(.53)', opacity: 0 },
          { opacity: .9, offset: .23 },
          { transform: 'translate(' + (dx + side * 8) + 'px,0px) scale(.96)', opacity: .95, offset: .54 },
          { transform: 'translate(' + (dx - side * 6) + 'px,-' + rise + 'px) scale(1.25)', opacity: 0 },
        ], delay + j * 29, 476 + j * 41, 'cubic-bezier(.29,.39,.42,.9)')
      }
    }
  }
  particles(scene, 17, (p, r) => bubble(p, 0, 0, 1.3 + 3 * r(), .4 + .4 * r()), -1)
  const top = placement('abyssal', 'tools').top
  scene.orbit = elapsed => {
    for (const [i, t] of scene.tools.entries()) {
      const phase = elapsed * .7 + i * 2
      const x = t.x + 3 * sin(phase * .87), y = t.y + 4 * cos(phase)
      t.button.style.setProperty('--live-x', num(x) + 'px')
      t.button.style.setProperty('--live-y', num(y - top) + 'px')
      rings[i].setAttribute('transform', translate(x, y))
    }
  }
}
