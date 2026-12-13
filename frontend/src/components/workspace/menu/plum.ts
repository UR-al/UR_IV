import { dot, gradient, group, particles, sample, stroke, svg, tau, trace, translate, xy, type Scene } from './drawing'

const { sin, cos, PI, hypot, round } = Math
function blossom(scene: Scene) {
  const id = scene.id + '-plum'
  const flower = group(scene.defs, { id })
  const base = group(flower, { transform: 'rotate(4) scale(.96)', opacity: .94 })
  for (let j = 0; j < 5; j++) {
    const petal = group(base, { transform: 'rotate(' + (j * 72 + 3 * j % 5) + ') translate(0 -.3)' })
    svg(petal, 'path', {
      d: 'M0 1 C-1.8 0 -4.5 -2.8 -3 -5.9 Q-2.5 -7.4 -.3 -7.5 L.2 -6.8 Q1.2 -7.9 2.5 -6.5 C5 -3.8 1.9 -.3 0 1Z',
      fill: ['#d68786', '#efadab', '#e4a2a1', '#bf6867', '#f0aca6'][j], opacity: .73
    })
    stroke(petal, 'M0 0 Q.6 -1.8 .5 -3.2', '#a44e51', .31, .46)
    dot(petal, .42, -2.4, .33, '#ab7546')
  }
  dot(base, 0, 0, 1.1, '#7a3431', .84)
  for (let i = 0; i < 6; i++) {
    const t = i * tau / 6, f = 2.05 + .38 * sin(i * 2)
    stroke(flower, 'M0 0 L' + xy([cos(t) * f, sin(t) * f]), '#603234', .42, .81)
    dot(flower, cos(t) * f, sin(t) * f, .39, '#b89437', .94)
  }
  return (p: SVGElement, x: number, y: number, angle: number, scale: number) => {
    svg(p, 'use', { href: '#' + id, transform: translate(x, y) + ' rotate(' + angle + ') scale(' + scale + ')' })
  }
}

export function plum(scene: Scene) {
  const r = scene.random
  const ink = gradient(scene.defs, scene.id + '-ink', [[0, '#463534', .96], [.37, '#825147', .92], [.8, '#543632', .69], [1, '#9f7763', .78]])
  const flower = blossom(scene)
  const stems = [
    'M8 65 C15 113 39 138 74 128 L105 122 152 110 177 102 204 82',
    'M13 253 Q24 327 65 351 L103 347 139 328 170 312 202 288 229 284',
    'M19 575 Q59 521 107 516 L141 464 156 400 179 378',
    'M26 579 L73 524 115 501 166 497 207 463 224 424',
    'M12 586 Q56 559 76 574 L138 570 195 551 225 520']
  for (const [idx, d] of stems.entries()) {
    const base = idx === 0 ? scene.layers.t2i : idx === 1 ? scene.layers.tools : scene.layers.batch
    const b = stroke(base, d, ink, idx === 2 ? 2.9 : 1.99, .88)
    stroke(base, d, '#b17c69', .76, .82, { transform: 'translate(-1.4 -1.7)' })
    stroke(base, d, '#633934', 3.8, .1, { transform: 'translate(.8 1)' })
    const at = sample(b)
    for (let k = 1; k < 13; k++) {
      const [x, y, angle] = at(k / 13)
      if (k % 3 === 0) continue
      const a = (angle + (k % 2 ? 48 : -53)) * PI / 180
      const l = 12 + 19 * r(), tx = x + cos(a) * l, ty = y + sin(a) * l
      if (scene.nodes.some(t => hypot(t.x - tx, t.y - ty) < 19)) continue
      stroke(base, trace([[x, y], [x + cos(a - .3) * l * .6, y + sin(a - .3) * l * .6], [tx, ty]]), ink, 1, .9)
      if (k % 4 === 0) dot(base, tx, ty, 2.51, '#b64959', .74)
      else {
        flower(base, tx, ty, round(90 * r()), .59 + .81 * r())
        if (k % 2 === 0) flower(base, tx + 9, ty - 8, round(120 * r()), .57)
      }
      dot(base, tx - 4, ty + 6, 1.31, '#9e4d48', .78)
    }
  }
  for (const [x, y] of [[191, 89], [210, 271], [154, 454], [165, 483], [201, 565], [69, 116], [42, 531]]) {
    flower(y < 170 ? scene.layers.t2i : y < 387 ? scene.layers.tools : scene.layers.batch, x, y, round(90 * r()), 1.23)
  }
  for (const t of scene.nodes) {
    const p = group(scene.layers[t.key], { transform: translate(t.x, t.y) })
    flower(p, 14, -12, 45, .85)
    const seal = group(p, { transform: 'rotate(-5)' })
    t.mark = seal
    stroke(seal, 'M-18 -18L18 -18 18 18 -18 18Z', '#aa3144', .86, .68)
    for (let i = 0; i < 7; i++)dot(p, 13 + r() * 12, -20 + r() * 9, .3 + r() * .57, '#bc954b', .83)
  }
  particles(scene, 11, (p, _, i) => {
    svg(p, 'path', { d: 'M0 0 Q-3 -7 5 -8 L5.4 -6.3 7 -6.8 Q8 0 0 0Z', fill: i % 3 ? '#dd8b92' : '#bb6b70', opacity: .59 })
    stroke(p, 'M0 0 Q4 -2 4 -5', '#b1515d', .47, .65)
  })
}
