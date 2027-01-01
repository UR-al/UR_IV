import {
  cos, sin, hypot, abs, floor, tau, limit, smooth, ease, span, xy, key,
  move, fade, group, place, disc, fill, line, elps, curve, ring, polar, grad,
  drawPath, symbol, marker, pathTip, vf, spanEase,
} from './engine.js'

function opening(s) {
  const { r, layer: g, front: h } = s
  const x = 493, y = 246
  const soft = grad(s, 'morning', [[0, '#f7e49e', .4], [.38, '#bfd290', .15], [1, '#6d9d42', 0]], true)
  const lightwell = disc(g, 443, 93, 341, soft)
  const glow = grad(s, 'ray', [[0, '#ffe7b3', .21], [1, '#c8e985', 0]], false, vf)
  const rays = group(g)
  for (let i = 0; i < 5; i++) {
    const k = r() * 252 + 145, a = 19 + 40 * r()
    fill(rays, curve([[k, -10], [k + a, -10], [k + a + 254, 389], [k + 113, 397]]) + 'Z', glow, .18 + .33 * r())
  }
  const stain = grad(s, 'stain', [[0, '#021611', .21], [1, '#021b14', 0]], true)
  disc(g, 493, 268, 317, stain)
  const dazzle = grad(s, 'fleck', [[0, '#fff5ac'], [.24, '#ffda6a', .6], [1, '#fdc955', 0]], true)
  const dewy = grad(s, 'waterdrop', [[0, '#d4f6ce', .73], [.36, '#2d7951', .2], [.66, '#183d2a', .86], [1, '#f0eea0', .7]], true, { cx: '.43', cy: '.4', r: '.66' })
  const colors = [
    ['#234030', '#416549', '#779166', '#b0be80', '#0d291c'],
    ['#355736', '#678047', '#97a963', '#d7c587', '#17331c'],
    ['#122820', '#315141', '#638271', '#93ae82', '#0c211b'],
    ['#1a3024', '#37553b', '#5a774a', '#8e9a5b', '#112c27']
  ]
  const leaves = colors.map(([a, b, c, d, e], i) => {
    const back = grad(s, 'leafA' + i, [[0, e], [.2, a], [.48, b], [.68, c], [1, a]], false, { x1: .15, y1: .94, x2: .89, y2: .13 })
    const side = grad(s, 'leafB' + i, [[0, c], [.29, b], [.6, a], [1, e]], false, { x1: .66, y1: 0, x2: .37, y2: .77 })
    const ld = 'M0 0 C23 -39 57 -45 88 -34 Q110 -24 140 -24 C108 -13 106 7 72 13 Q31 19 0 0Z'
    return symbol(s, 'bot-leaf' + i, o => {
      fill(o, ld, back, 1, { stroke: d, 'stroke-width': .64, 'stroke-opacity': .56 })
      fill(o, 'M0 0 C40 -17 95 -11 140 -24 C108 -13 106 7 72 13Q31 19 0 0Z', side, .9)
      line(o, 'M-6 2 C40 -17 95 -11 140 -24', d, 1.15, .86)
      line(o, 'M-5 3 C40 -15 95 -10 140 -24', e, .84, .8)
      const veins = ['M10 -3Q19 -18 37 -32', 'M20 -6Q36 -28 49 -36', 'M34 -9Q48 -26 67 -37', 'M48 -11Q63 -26 84 -34', 'M63 -13Q74 -25 99 -28', 'M82 -15Q90 -22 113 -25', 'M96 -16L126 -24', 'M12 -3Q25 6 39 11', 'M22 -6Q37 6 56 13', 'M36 -10Q47 4 72 12', 'M52 -12Q72 5 85 9', 'M66 -13Q81 0 99 2', 'M84 -15Q93 -6 109 -8', 'M102 -18Q110 -15 119 -16']
      veins.forEach((d1, i) => line(o, d1, d, i % 3 ? .57 : .81, .22 + .18 * r()))
      line(o, 'M4 -5 Q30 -44 73 -37 C98 -34 103 -25 133 -24', d, .78, .68)
      fill(o, 'M27 -18Q48 -39 78 -34Q55 -31 34 -13Z', d, .082)
      if (i === 0 || i === 3) {
        for (const [u, v, b] of [[48, -22, 2.9], [57, -28, 1.21], [63, -2, 1.9], [85, -24, 1.1]]) {
          disc(o, u, v + .7, b + .32, e, .64)
          disc(o, u, v, b, dewy)
          disc(o, u - .8, v - .8, .39 * b, '#fffde5', .85)
        }
      }
    })
  })
  function leaf(x, y, a, d, i, dir = 1, atTime = 0, k = .2, layer = g) {
    const fixed = group(layer)
    leaves[i](fixed, 0, 0, 0, 1, dir)
    const off = r() * 3
    s.on((p, t) => {
      const z = ease(span(p, atTime, k)), u = .32 + .68 * z
      move(fixed, x, y, a + (1 - z) * dir * 23 + 1.14 * sin(off + t * 1.2), d * u, d * (.18 + .82 * z))
    })
  }
  const twigs = grad(s, 'bark', [[0, '#6e6334'], [.38, '#362c1d'], [.81, '#211d12'], [1, '#625434']], false, { x1: .51, y1: .12, x2: .3, y2: .44 })
  const tree = 'M790 450C720 397 698 376 650 346 Q573 289 495 248'
  line(g, tree, '#0a150e', 17, .84)
  line(g, tree, twigs, 13)
  line(g, 'M788 445Q719 387 650 342T496 244', '#d6b368', 1.35, .52)
  line(g, 'M644 344 Q634 296 655 240 Q674 198 658 141 M573 291 Q602 241 591 203', '#151f11', 6.8)
  line(g, 'M644 342 Q636 290 656 240 Q674 198 659 140 M574 291Q599 240 592 203', '#998546', 2.15, .7)
  leaf(648, 332, 67, .94, 2, -1, -.4, .84)
  leaf(584, 305, 138, 1.12, 3, 1, -.33, .77)
  leaf(655, 232, -42, 1.4, 2, 1, -.32, .85)
  leaf(652, 247, 29, .98, 0, 1, -.32, .84)
  leaf(667, 193, -96, .88, 0, -1, -.16, .7)
  leaf(655, 240, -106, .68, 3, 1, .06, .88)
  leaf(647, 342, -10, 1.26, 1, -1, .08, .64)
  leaf(569, 282, -47, 1.18, 0, 1, -.2, .73)
  leaf(552, 277, 13, 1.2, 3, -1, -.12, .66)
  leaf(496, 254, 128, 1.14, 2, -1, -.18, .71)
  leaf(511, 255, 167, 1.19, 0, 1, .05, .46)
  leaf(541, 276, 86, .85, 2, 1, .09, .76)
  leaf(509, 262, 35, 1.14, 0, 1, .23, .52)
  leaf(502, 252, 200, .96, 3, -1, .2, .52)
  const sepals = grad(s, 'sepal', [[0, '#162713'], [.65, '#668141'], [1, '#c4be7d']])
  const br = place(g, 656, 151, -12, .79)
  fill(br, 'M0 0 C-10 -10 -18 -26 3 -62Q18 -15 0 0Z', sepals)
  line(br, 'M-1 -7 Q8 -24 2 -52', '#ecdc98', .83, .76)
  const shade = grad(s, 'depth', [[0, '#180e04', .6], [1, '#1a120d', 0]], true)
  elps(g, x + 9, y + 1, 150, 37, shade, .75)
  const lamp = grad(s, 'whitepetal', [[0, '#764725'], [.17, '#b37c42'], [.36, '#dbb37d'], [.66, '#ffe9c3'], [.91, '#fff2d8'], [1, '#fff8e7']], false, { x1: .62, y1: 1, x2: .35, y2: 0 })
  const crease = grad(s, 'crease', [[0, '#7b3b17', .5], [.32, '#ba7a34', .42], [.82, '#af814e', .1], [1, '#ad6621', .08]], false, { x1: .45, y1: .98, x2: .29, y2: .21 })
  const stria = grad(s, 'satin', [[0, '#965a2b', .65], [.35, '#e6c593', .41], [.76, '#fff5e7', .7], [1, '#fffbe9', .24]])
  const sheen = grad(s, 'rimlight', [[0, '#dfad6f'], [.63, '#fdf6e7'], [1, '#fffef7']], false, { x1: .19, y1: .78, x2: .14, y2: .13 })
  const plant = place(h, x, y, -12)
  const corolla = group(plant)
  function petal(deg, len, w, side, offset, start, progress, form, tone, openAmount = 1) {
    const outer = group(corolla), k = place(outer, 0, 0, 0, side, 1)
    const outlines = [
      'M0 0 C-8 -5 -36 -46 -33 -85 Q-31 -119 -1 -135 C6 -139 25 -117 29 -99 C44 -58 10 -9 0 0Z',
      'M0 0 Q-46 -45 -38 -94 C-33 -126 -15 -127 4 -132 C23 -136 37 -106 35 -79 Q34 -26 0 0Z',
      'M0 0 Q-40 -41 -37 -89 C-36 -112 -26 -131 -4 -133 Q7 -135 18 -125 C43 -101 30 -42 0 0Z'
    ]
    fill(k, outlines[form], lamp, 1, { stroke: '#dfbd86', 'stroke-width': .75 })
    fill(k, outlines[form], stria, tone)
    fill(k, 'M0 -1 Q-43 -57 -29 -97 Q-29 -68 -13 -58 Q-21 -47 0 -1Z', crease, .63)
    fill(k, 'M0 -1 C26 -51 19 -83 10 -112 C37 -87 23 -26 0 -1Z', crease, .48)
    fill(k, 'M1 -5 Q-30 -75 -12 -112 Q-17 -70 1 -5Z', '#fffbf2', .2)
    for (let i = -2; i <= 2; i++)line(k, 'M0 -2Q' + xy(i * 13, -54) + ' ' + xy(i * 8, -104 + abs(i) * 9), i === 0 ? '#fff' : '#ac7c53', .54, i === 0 ? .51 : .22)
    line(k, ['M-31 -91Q-28 -117 -1 -134 Q8 -136 18 -120', 'M-37 -92 C-32 -125 -14 -126 4 -131 Q16 -131 22 -124', 'M-35 -91 C-35 -111 -25 -130 -4 -132 Q7 -135 18 -124'][form], sheen, 1.75, .83)
    const drift = r() * 1.7
    s.on((p, t) => {
      const u = spanEase(p, start, progress)
      const leafAngle = deg * (.08 + u * .92) + drift * sin(t * 1.64) * (.17 + .34 * u)
      const width = w * (.48 + u * .52), height = len * (.72 + u * .27)
      move(outer, offset * .47 + u * offset * .53, 0, leafAngle, width, height)
    })
  }
  // Stagger the outer guard petals and the upright, translucent petals around the stamens.
  petal(-12, 1.11, .97, -1, -3, .28, .58, 0, .79)
  petal(28, 1.09, .81, 1, 1, .24, .59, 2, .56)
  petal(-46, .89, 1.05, -1, -4, .12, .63, 1, .48)
  petal(57, .91, .85, 1, 3, .13, .64, 2, .66)
  petal(7, .86, .9, 1, 3, .49, .44, 1, .98)
  petal(-25, .77, .82, -1, -2, .39, .55, 2, .82)
  const pistil = place(corolla, 0, -2)
  for (let i = 0; i < 34; i++) {
    const u = r() - .5, dx = 37 * u, dy = -(1 - abs(u) * .81) * (53 + r() * 11)
    line(pistil, 'M0 0Q' + xy(dx * .72, -27) + ' ' + xy(dx, dy), '#bb7c31', 2)
    elps(pistil, dx, dy, 1.69, 3.48, i % 3 ? '#f4c673' : '#d5933f')
  }
  petal(-77, .88, .88, 1, -6, .025, .85, 1, .78)
  petal(83, .9, .94, -1, 6, .01, .75, 1, .57)
  petal(-51, .67, .95, -1, -4, .19, .71, 2, .47)
  petal(48, .72, .78, 1, 4, .28, .69, 0, .87)
  petal(8, .52, .95, 1, 0, .59, .42, 2, .6)
  fill(plant, 'M-2 6Q-23 -4 -34 -18Q-12 -9 7 0 Q18 -8 28 -12Q18 6 -2 6Z', sepals)
  const sun = disc(s.end, 407, 84, 222, soft, .18)
  const after = group(s.end)
  for (let i = 0; i < 48; i++) {
    const a = r() * tau, R = 92 + r() * 152, m = .61 + r() * 1.02, phi = r() * tau, freq = .8 + r(), v = .36 + r() * .64
    const u = group(after)
    disc(u, 0, 0, m * 7, dazzle, .48)
    disc(u, 0, 0, m, '#fff4ba', .9)
    s.on((p, t) => {
      move(u, x + R * cos(a) + 8 * cos(phi + t * .75), y - 50 + .77 * R * sin(a) + 6 * sin(phi + .52 * t) - 19 * p)
      fade(u, (.26 + .57 * p) * v * (.67 + .33 * sin(t * freq + phi)))
    })
  }
  s.on((p, t) => {
    s.model.cover = 1 - .055 * p
    s.model.visibility = .75
    move(corolla, 0, 0, .95 * sin(t * .95), .79 + .21 * ease(p), .94 + .06 * ease(p))
    fade(sun, .16 + .77 * p)
    fade(lightwell, .38 + .56 * p)
    fade(rays, .46 + .48 * p)
  })

}

function botanics(s) {
  const { r } = s
  const leafColors = [
    ['#92bd6c', '#416f43', '#124539', '#60934a', '#d3e4a0'],
    ['#ccb659', '#668339', '#355233', '#83954b', '#f0db9d'],
    ['#94c9a7', '#477f63', '#134b3a', '#79ad82', '#bde4bb'],
    ['#b0b664', '#507844', '#1a4c34', '#99aa52', '#e5d381']
  ]
  const leaves = leafColors.map(([a, b, c, d, e], i) => {
    const tint = grad(s, 'leaf' + i, [[0, c], [.22, b], [.71, d], [1, a]], false, { x1: 0, y1: 1, x2: 1, y2: .15 })
    return symbol(s, 'frond' + i, g => {
      fill(g, 'M0 0 C2 -9 11 -12 24 -3 C17 -1 13 5 6 3 Q1 2 0 0Z', tint, .99)
      fill(g, 'M0 0 Q10 -4 24 -3 C17 -1 13 5 6 3 Q1 2 0 0Z', c, .54)
      line(g, 'M-3 0 Q11 -3.5 24 -3', e, .58, .85)
      line(g, 'M6 -1 Q11 -5 13 -5 M10 -2 L14 -4.6 M3.5 -.6 L7 2 M9 -2L13 1', e, .45, .52)
      line(g, 'M0 0 Q4 -10 20 -5.4', e, .32, .67)
    })
  })
  const petal = grad(s, 'ivory', [[0, '#c69b5c'], [.54, '#f1dcb5'], [.95, '#fffbea']], false, { x1: .5, x2: .5, y1: 1, y2: 0 })
  const flower = symbol(s, 'magnolia', g => {
    for (const [k, n, sz] of [[1, 8, 1], [2, 6, .69]]) {
      for (let j = 0; j < n; j++) {
        const shell = place(g, 0, 0, (360 / n) * j + (k === 1 ? 0 : 17), sz * (.91 + .08 * cos(j * 1.4)))
        fill(shell, 'M0 1C-3 -6 -11 -9 -3 -17Q.5 -19 3 -17C10 -11 5 -5 0 1Z', petal, 1, { stroke: '#b39462', 'stroke-width': .47 })
        line(shell, 'M0 -2Q-3 -10 -1 -15', '#a58158', .46, .65)
        line(shell, 'M0 -6Q1 -12 3 -14', '#b48a5d', .41, .48)
      }
    }
    disc(g, 0, 0, 4.7, '#b87431')
    for (let j = 0; j < 16; j++) {
      const [x, y] = polar(0, 0, 3.4 + sin(j * 10), j / 16)
      disc(g, x, y, .92, '#fadb77')
    }
    disc(g, 0, 0, 1.8, '#f2ae44')
  })
  function stem(g, d, items, start, length, w = 1.6, alt = false) {
    line(g, d, '#e9da97', .92, .26)
    const p = drawPath(s, g, d, alt ? '#86ad55' : '#e7bf6c', w, .97, start, length)
    for (let i = 0; i < items; i++) {
      const frac = (i + .6 + .35 * r()) / items, [x, y, a] = p.point(frac)
      const dir = i % 2 ? -1 : 1
      const rot = dir * (23 + r() * 46), sz = (alt ? .53 : .77) + .42 * r()
      const sprout = group(g)
      leaves[floor(r() * 4)](sprout, 0, 0, 0, 1, dir)
      if (i % 5 === 1) {
        const off = place(sprout, 2, 0, -dir * 80, .64)
        leaves[(i + 1) % 4](off)
        disc(off, 14, -5, 1.62, key)
        disc(off, 14.3, -5.6, .65, '#fffad2')
      }
      const target = start + frac * length
      s.on((p, t, quiet) => {
        const q = span(p, target - .016, .064)
        fade(sprout, smooth(q * 2.8))
        if (q > .001) move(sprout, x, y, a + rot * (.4 + .6 * ease(q)) + (quiet ? 0 : 2.1 * sin(1.9 * t + i)), sz * ease(q))
        else if (sprout.hasAttribute('transform')) sprout.removeAttribute('transform')
      })
    }
    return p
  }
  function bloom(g, x, y, when, size, dir) {
    const base = group(g), outline = disc(base, 0, 0, 30, s.halo, .69)
    flower(base)
    s.on((p, t, quiet) => {
      const k = ease(span(p, when, .077))
      fade(base, limit(k * 1.5))
      fade(outline, .58 + .29 * sin(t * 2 + when))
      move(base, x, y, (k - 1) * dir, size * k * (quiet ? 1 : 1 + .021 * cos(t * 3 + dir)))
    })
  }
  return { stem, bloom, flower }
}

function fireflies(s, number) {
  const { r } = s
  for (let i = 0; i < number; i++) {
    const x = r() * s.w, y = r() * s.h, a = tau * r()
    if (!s.wide && hypot(x - 140, y - 104) < 58) continue
    const k = group(s.layer)
    disc(k, 0, 0, r() * 8 + 5, s.halo, .6)
    disc(k, 0, 0, .46 + .74 * r(), '#fff1b1')
    s.on((p, t) => {
      move(k, x + 4 * cos(a + t), y + 5 * sin(a + t * .6))
      fade(k, .54 + .4 * cos(t * 2 + a))
    })
  }
}

function wreath(s) {
  const { layer: g, front: h } = s, { stem, bloom } = botanics(s), x = 140, y = 104
  fireflies(s, 23)
  for (const radius of [61, 65, 77]) line(g, ring(x, y, radius), key, radius === 65 ? 1 : .62, radius === 65 ? .55 : .35)
  const stemD = 'M140 188 C189 187 228 155 220 94 C216 58 184 17 138 24 C100 28 58 53 61 105 C63 156 96 182 140 188'
  const pen = stem(g, stemD, 45, 0, .91, 2.02)
  stem(g, 'M204 160 C217 154 249 121 241 89 Q239 70 248 67', 10, .142, .23, 1, true)
  stem(g, 'M96 43 C70 47 38 72 41 109 Q44 143 29 143', 11, .577, .227, 1, true)
  for (const [t, x, y] of [[.155, 211, 147], [.335, 194, 40], [.478, 125, 24], [.583, 72, 66], [.752, 83, 161]]) bloom(h, x, y, t, .43, 29)
  bloom(h, 139, 188, .927, 1.04, 38)
  pathTip(s, pen, marker(s, h, '#fff3c2', 2), p => span(p, 0, .923))
}

function runners(s) {
  const { layer: g, front: h } = s, { stem, bloom } = botanics(s)
  fireflies(s, 16)
  const vine = 'M6 96 Q55 37 138 67 C196 91 214 100 263 66 Q321 24 394 61 Q437 85 463 48'
  const body = stem(g, vine, 33, 0, .92, 2.15)
  for (const [d, t, k, n] of [
    ['M51 63 Q94 15 133 34 T191 30', .084, .3, 11],
    ['M164 76 Q212 132 284 92 T365 72', .31, .4, 12],
    ['M272 60 C293 33 302 12 344 19', .535, .235, 6],
    ['M379 54 Q432 4 471 34', .737, .205, 6]
  ]) stem(g, d, n, t, k, .91, true)
  for (const [t, x, y, v] of [[.18, 100, 61, .45], [.37, 189, 31, .73], [.427, 212, 86, .48], [.7, 343, 19, .48], [.768, 367, 72, .48], [.927, 459, 49, 1.16]]) bloom(h, x, y, t, v, -32)
  pathTip(s, body, marker(s, h, '#fff7cf', 2.1), p => span(p, 0, .922))
}

export { opening, wreath, runners }
