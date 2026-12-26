import {
  PI, cos, sin, max, hypot, tau, lerp, smooth, ease, span, fmt,
  xy, at, move, fade, vec, group, place, disc, fill, line, elps, arc,
  curve, ring, polar, grad, drawPath, symbol, marker, pathTip, vf, rect, clipper, spanEase,
  vecs, vignette,
} from './engine.js'

function inTheAlley(s) {
  const { r, layer: g, front: h } = s
  const dusk = grad(s, 'dusk', [[0, '#271614', .18], [.39, '#412016', .4], [1, '#1a0e12', .59]], false, { x1: .35, x2: .7, y1: 0, y2: 1 })
  const floor = grad(s, 'lane', [[0, '#482522', .62], [.33, '#231313', .71], [.89, '#180e10', .97], [1, '#100c0b']], false, vf)
  const paper = grad(s, 'pane', [[0, '#ffd586', .7], [.32, '#fb8520', .42], [.78, '#e95308', .18], [1, '#fd7920', .02]], true)
  const bright = grad(s, 'light', [[0, '#ffc785', .8], [.37, '#f76318', .25], [1, '#b12806', 0]], true)
  const stone = grad(s, 'wet', [[0, '#ffdbab', .12], [.5, '#ffa83a', .78], [1, '#f08118', .12]])
  const darken = rect(g, 0, 0, 768, 432, dusk)
  const floorShape = 'M-10 297 L289 270 L776 431 L776 456 H-10Z'
  fill(g, floorShape, floor)
  const road = clipper(s, 'floor')
  fill(road.node, floorShape, '#fff')
  const water = road.into(g)
  for (let i = 0; i < 21; i++) {
    const y = 270 + Math.pow(i / 20, 2) * 155
    line(water, 'M0 ' + fmt(y) + 'H770', '#08070b', 1.1 + r() * 2, .62)
  }
  for (let i = 0; i < 22; i++)line(water, curve([[274, 269], [i * 53 - 178, 445]]), '#090607', 1.7, .68)
  const windows = group(g)
  const lamps = group(h)
  const lampBody = firelight(s)
  const bands = [[353, 366, 149, 292], [374, 394, 147, 313], [401, 427, 145, 332], [438, 456, 144, 344], [481, 502, 168, 355], [516, 544, 135, 387], [564, 592, 118, 411], [616, 665, 103, 436], [685, 751, 67, 460]]
  for (const [j, [l, u, a, b]] of bands.entries()) {
    const wick = group(windows)
    const sc = clipper(s, 'windows' + j)
    fill(sc.node, curve([[l, a + 8], [u, a - 8], [u, b + 5], [l, b - 5]]) + 'Z', '#fff')
    const glow = sc.into(wick)
    elps(glow, (l + u) / 2, b - (b - a) * .42, (u - l) * 1.74, (b - a) * .8, paper, .6)
    const stain = elps(wick, (l + u) / 2, b - 75, (u - l) * 3.67, (b - a) * .68, bright, .43)
    s.on((p, t) => {
      const strength = spanEase(p, j * .095, .22)
      fade(wick, strength * (.81 + .14 * sin(t * 3.1 + .75 * j)))
      fade(stain, .32 + .054 * sin(t * 5 + 2 * j))
    })
  }
  const alley = group(g)
  for (let z = 0; z < 3; z++) {
    const ff = group(alley), y0 = 200 + z * 31
    for (let j = 0; j < 21; j++) {
      const x = j * 17 + 35
      const v = y0 - 15 * cos(j * .71 + z) - r() * 26
      rect(ff, x, v, 11 + r() * 13, 92, '#100e0f', .51)
      if (j % 3 === 0) rect(ff, x + 3, v + 7, 2, 4, '#ffac48', .6)
    }
    fade(ff, .41)
  }
  const cable = grad(s, 'cord', [[0, '#965a32'], [.43, '#f7c584'], [1, '#704228']])
  const bands2 = [
    { from: -36, to: 362, base: 139, sag: 62, diff: 43, depth: .5, count: 8, off: .003 },
    { from: -18, to: 372, base: 23, sag: 76, diff: 63, depth: .74, count: 6, off: .24 },
    { from: 291, to: 778, base: -38, sag: 92, diff: 6, depth: 1.24, count: 6, off: .51 }
  ]
  for (const [row, { from, to, base, sag, diff, depth, count, off }] of bands2.entries()) {
    const here = u => [lerp(from, to, u), base + sag * 4 * u * (1 - u) + diff * u]
    const d = curve(vecs(51, i => here(i / 50)))
    line(lamps, d, '#150c09', 3.8 * depth, .94)
    line(lamps, d, cable, .93 * depth, .8)
    for (let j = 0; j < count; j++) {
      const u = (.5 + j) / count, [x, y] = here(u)
      const size = depth * (.81 + r() * .28) * (row === 0 ? .87 + u * .24 : .87 + u * .3)
      const litAt = off + (row === 0 ? count - 1 - j : j) * (row === 2 ? .422 : .242) / (count - 1)
      const length = size * (31 + 24 * r()) + (row === 2 ? 14 : 0)
      lampBody.lantern(lamps, x, y, size, length, litAt, j * 1.97 + row * 14)
      const pool = group(water)
      const x0 = 310 + (x - 310) * (.36 + .16 * row)
      const l = 49 * size, h0 = 28 + 39 * row
      elps(pool, x0, 310 + 32 * row, l, h0, bright, .4)
      for (let i = 0; i < 15; i++) {
        const y1 = 292 + r() * (61 * row + 57)
        const u = x0 + (r() - .5) * l * 1.7
        elps(pool, u, y1, r() ** 3 * 21 * size + 3, .21 + r() * 1.1, stone, .1 + .72 * r())
      }
      s.on((p, t) => fade(pool, spanEase(p, litAt, .084) * (.66 + .18 * cos(t * 2.1 + row + j))))
    }
  }
  const candle = group(h)
  for (let i = 0; i < 39; i++) {
    const x = 165 + r() * 556, y = 208 + r() * 187
    const o = group(candle)
    const m = r(), d = r() * tau, z = r() * 2
    disc(o, 0, 0, 7.7 * m + 2, bright, .61)
    line(o, 'M0 0l.46 -1.2', '#ffca61', .4 + m * 1.13, .96)
    s.on((p, t) => {
      const k = (t * .11 + d) % 1
      move(o, x + 13 * sin(k * 6.1 + z), y - 168 * k, 17 * sin(k * 6 + z))
      fade(o, (.16 + .66 * p) * sin(PI * k))
    })
  }
  vignette(s, h, 'night', '#150613', .68, .48, .46)
  s.on((p, t) => {
    s.model.visibility = .24 + .72 * ease(p)
    fade(darken, .96 - .53 * p)
    fade(alley, .53 + .34 * p)
  })
  const takeoff = group(s.end)
  const rice = grad(s, 'floatlamp', [[0, '#ffe1a6'], [.36, '#ffc369'], [1, '#c24a11']], false, vf)
  for (let i = 0; i < 7; i++) {
    const k = group(takeoff)
    disc(k, 0, 0, 22, bright)
    fill(k, 'M-6 -8Q0 -10 6 -8L5 6Q0 8 -5 6Z', rice)
    elps(k, 0, 6, 5, 1.6, '#ffac42')
    const u = r() * 161 + 151, y = r() * 28 + 244, m = .26 + r() * .37, ang = r() * 18 - 9
    s.on((p, t, quiet) => {
      const z = spanEase(p, .88, .12) * .14
      move(k, u + 28 * z, y - 152 * z, ang, m * (1 - .32 * z))
      fade(k, quiet ? 0 : spanEase(p, .88, .115))
    })
  }
}

function firelight(s) {
  const { r, layer: g, wide } = s
  const paper = grad(s, 'shade', [[0, '#fffddf'], [.23, '#ffe398'], [.5, '#ffac41'], [.8, '#e46728'], [1, '#b53617']], true, { r: '.7' })
  const gild = grad(s, 'gold', [[0, '#a7532f'], [.34, '#ffc582'], [.47, '#ffdeaa'], [.9, '#974423'], [1, '#ee9641']])
  const black = grad(s, 'unlit', [[0, '#64281c'], [.23, '#532215'], [.76, '#2e1612'], [1, '#1d0e0a']])
  const amber = grad(s, 'heat', [[0, '#ffdb64', .99], [.24, '#ff7c22', .65], [.65, '#eb4713', .18], [1, '#cf3c06', 0]], true)
  const lamp = symbol(s, 'lamp', k => {
    fill(k, 'M-11 -15 Q-21 0 -11 15 Q-4 20 11 15 Q21 0 11 -15 Q0 -19 -11 -15Z', black, .97, { stroke: '#e9985a', 'stroke-width': .68 })
  })
  const details = symbol(s, 'ribs', k => {
    for (let i = -3; i <= 3; i++) {
      const a = 15 - 3.3 * (i / 3) ** 2
      line(k, 'M' + xy(-a, 4 * i) + ' Q' + xy(0, i * 4 + 2) + ' ' + xy(a, i * 4), '#722a15', .69, .68)
      line(k, 'M' + xy(-a, 4 * i + 1) + ' Q' + xy(0, i * 4 + 3) + ' ' + xy(a, i * 4 + 1), '#f9bc62', .41, .85)
    }
    for (const y of [-16, 16]) vec(k, 'rect', { x: -10.5, y: y - 1.5, width: 21, height: 3.3, rx: .9, fill: '#482116', stroke: gild, 'stroke-width': .91 })
    line(k, 'M0 17V21M-1.2 24L-2.1 31M0 24V32M1.2 24L2.1 31', '#e27736', .89, .94)
    disc(k, 0, 22, 1.8, '#fcb45e')
  })
  function lantern(g, x, y, k, length, begin, i) {
    const b = place(g, x, y)
    const hanger = group(b), a = place(hanger, 0, length, 0, k), phase = 2.7 * i
    line(hanger, 'M0 0V' + max(1, length - 16.7 * k), '#e6a45d', .9, .88)
    const halo = disc(a, 0, 0, 44, amber, 0)
    lamp(a)
    const lit = group(a)
    fill(lit, 'M-11 -15 Q-21 0 -11 15 Q0 19 11 15 Q21 0 11 -15 Q0 -19 -11 -15Z', paper)
    details(a)
    const shine = disc(a, 0, 0, 15, s.halo, .55)
    s.on((p, t, quiet) => {
      const intensity = smooth(span(p, begin, .063))
      const wind = quiet ? 0 : (3.45 * sin(1.9 * t + phase) + 1.1 * cos(t + phase * .6)) * sin(.71 * t + .67)
      at(hanger, 'transform', 'rotate(' + fmt(wind) + ')')
      fade(halo, (.72 + .13 * cos(4 * t + phase) + .06 * sin(6.71 * t)) * intensity)
      fade(shine, intensity * (.59 + .18 * sin(3 * t + phase)))
      fade(lit, intensity)
    })
  }
  for (let i = 0; i < (wide ? 29 : 21); i++) {
    const x = 9 + r() * (s.w - 18), y = 20 + r() * s.h
    if (!wide && hypot(x - 140, y - 104) < 72) continue
    const v = group(g), m = .42 + r() * .94
    line(v, 'M0 0l1 -2', '#ffd097', m)
    disc(v, 0, 0, 6.2 * m, s.halo, .52)
    const off = r() * tau
    s.on((p, t) => {
      move(v, x + 3 * sin(off + t), y - 34 * sin(t * .83 + off))
      fade(v, .41 + .35 * sin(t * 3.45 + off))
    })
  }
  return { lantern, gild, amber }
}

function nightLights(s) {
  const { layer: g, front: h } = s, { lantern, gild } = firelight(s)
  for (const [rx, ry, a, b] of [[76, 71, -1.42, 1.25], [76, 71, 1.43, 3.62], [89, 84, 3.73, 6.16], [96, 91, -1.41, 1.74], [97, 92, 1.96, 4.36]]) {
    line(g, arc(140, 104, rx, ry, a, b), gild, .76, .59)
  }
  const pen = drawPath(s, g, ring(140, 104, 68), gild, 1.75, .97)
  const trail = marker(s, g, '#ffdf8f', 2)
  pathTip(s, pen, trail)
  for (let i = 0; i < 10; i++) {
    const [x, y] = polar(140, 104, 87, i / 10)
    const scale = .65 + (i % 5 ? .04 * cos(i) : .12), l = i % 2 ? 23 : 19
    const yy = max(3, y - l)
    lantern(h, x, yy, scale, max(14, y - yy), max(0, (i + 1) * .1 - .064), i)
  }
}

function lampStreet(s) {
  const { layer: g, front: h } = s, { lantern, gild } = firelight(s)
  const arch = 'M-9 18 Q106 63 221 21 T500 26'
  line(g, arch, '#41190e', 3, .87)
  line(g, arch, gild, 1.06, .92)
  line(g, 'M-20 1 Q104 55 237 13 T510 21', '#c77a40', .7, .52)
  const cable = drawPath(s, g, arch, '#ffbe60', 2, .88, 0, 1)
  for (let i = 0; i < 10; i++) {
    const [x, y] = cable.point(.06 + i * .097)
    const scale = [.73, 1.02, .8, .91, 1.18, .78, .97, 1.2, .85, .75][i]
    const length = [32, 46, 25, 32, 56, 24, 46, 61, 34, 49][i]
    const fall = group(g)
    for (let j = 0; j < 3; j++) {
      const k = 8 - j * 1.8
      line(fall, curve([[x - k, 117 + j * 3], [x + k, 117 + j * 3]]), '#ffad54', 1.6 - j * .3, .39 - .08 * j)
    }
    s.on((p, t) => fade(fall, smooth(span(p, .04 + i * .098, .06)) * (.86 + .14 * sin(4 * t + i))))
    lantern(h, x, y, scale, length, .04 + i * .098, i)
  }
  pathTip(s, cable, marker(s, g, '#fff5b0', 2))
}

export { inTheAlley, nightLights, lampStreet }
