import {
  PI, cos, sin, max, pow, hypot, tau, smooth, ease, span, fmt, xy,
  roll, dark, light, at, move, fade, group, place, disc, fill, line, elps,
  pt, arc, curve, ring, polar, grad, drawPath, marker, rect, spanEase, vecs, cross, glint,
} from './engine.js'

function nightArc(s, x, y) {
  const arcLayer = group(s.layer)
  const r = roll(7615)
  const circle = group(arcLayer)
  for (let i = 0; i < 43; i++) {
    const radius = 133 + r() ** 1.5 * 100
    const start = 2.1 + r() * tau
    const size = .14 + r() ** 2 * (i % 5 === 0 ? 2.14 : .82)
    const color = ['#9279de', '#91acff', '#f1d8fa', '#aca0fd'][i % 4]
    line(circle, arc(x, y, radius, radius, start, start + size), color, .52 + r() * .5, .29 + r() * .33)
    if (i % 3 === 0) {
      const point = pt(x, y, radius, radius, start + size)
      const o = place(circle, ...point)
      disc(o, 0, 0, 8, s.halo, .5)
      disc(o, 0, 0, 1.16, '#eaeaff', .91)
    }
  }
  const strands = group(arcLayer)
  for (let i = 0; i < 4; i++) {
    const radius = 125 + i * 3.7
    for (let j = 0; j < 14; j++) {
      const start = .277 - .084 * j
      line(strands, arc(0, 0, radius, radius, start - .086, start), i % 2 ? '#a2c6ff' : '#fff4ff', i === 0 ? 1.59 - j * .056 : .73, (i === 0 ? .99 : .63 - i * .104) * pow(1 - j / 14, 1.65))
    }
  }
  const head = group(strands)
  const [hx, hy] = pt(0, 0, 125, 125, .277)
  disc(head, hx, hy, 21, s.halo, .97)
  glint(head, hx, hy, 7.2, '#fffdf2')
  return (p, t, active) => {
    fade(arcLayer, active ? (.84 * spanEase(p, .105, .43)) : 0)
    if (!active) return
    at(circle, 'transform', 'rotate(' + fmt(-14 + 19 * p + 1.25 * t) + ' ' + xy(x, y) + ')')
    const z = spanEase(p, .10, .86)
    move(strands, x, y, (z - 1) * 173, 1.30 - .368 * z)
    fade(strands, spanEase(p, .16, .25) * (1 - .36 * spanEase(p, .83, .16)))
    fade(head, 1 - spanEase(p, .785, .17))
  }
}

function totality(s) {
  const { r, layer, front, end } = s
  const x = 539.5, y = 199.5, sr = 114.2, mr = 117.1
  const sky = grad(s, 'sky', [[0, '#2a234a'], [.4, '#111831'], [1, '#050613']], true, { cx: '.7', cy: '.45', r: '.82' })
  const noon = rect(layer, 0, 0, 768, 432, sky)
  const stars = group(layer), field = group(stars), flecks = []
  for (let j = 0; j < 296; j++) {
    const vx = r() * 768, vy = r() * 432, dist = hypot(vx - x, vy - y)
    if (dist < 128 || (vx < 264 && vy > 135 && vy < 290)) continue
    const mag = .24 + 1.05 * r() ** 5
    const c = ['#d9dafb', '#b9cdff', '#ffddc8', '#d3c6fc'][j % 4]
    if (j % 15 === 0) {
      const u = place(field, vx, vy)
      disc(u, 0, 0, 12, s.halo, .55)
      glint(u, 0, 0, 2.6 + r() * 2.9, c, 5)
      flecks.push([u, r() * tau])
    } else disc(field, vx, vy, mag, c, .24 + .52 * r())
  }
  // Light is emitted by the exposed crescent, with a cool penumbra on the far side.
  const rim = grad(s, 'edge', [[0, '#f7f4ff', .88], [.45, '#e4c7ff', .41], [.59, '#a9b6ff', .15], [.86, '#9258ff', .028], [1, '#654deb', 0]], true)
  const veil = disc(layer, x, y, 275, rim)
  const ringGroup = group(layer), flare = group(ringGroup)
  const gas = grad(s, 'gas', [[0, '#fff7df', .86], [.14, '#fae2ef', .45], [.65, '#ba99fb', .055], [1, '#8793ed', 0]])
  for (let j = 0; j < 130; j++) {
    const a = 360 * r(), f = place(flare, x, y, a)
    const l = 28 + r() ** 3 * 76, w = .35 + r() * 4.7, h = r() - .5, sh = 8 * h
    fill(place(f, sr - 2, 0), 'M0 ' + fmt(-w) + 'Q' + xy(l * .46, sh - w * .1) + ' ' + xy(l, h * l * .32) + 'Q' + xy(l * .45, sh + 1) + ' ' + xy(0, w) + 'Z', gas, .18 + .27 * r())
  }
  const star = grad(s, 'star', [[0, '#fffff9'], [.52, '#fffaec'], [.86, '#ffe7bd'], [.975, '#ffcea5'], [1, '#fff4ef']], true)
  disc(ringGroup, x, y, sr, star, 1, { stroke: '#fff3ff', 'stroke-width': 1.55 })
  const skytrail = nightArc(s, x, y)
  const shadow = group(front)
  const globe = grad(s, 'globe', [[0, '#18182d'], [.53, '#121329'], [.85, '#0b0b1b'], [.984, '#080816'], [1, '#514669']], true, { cx: '.5', cy: '.5', r: '.5' })
  disc(shadow, 0, 0, mr, globe)
  const umbra = disc(shadow, 0, 0, mr, '#060812')
  const silhouette = grad(s, 'outline', [[0, '#b1a7e9', .09], [.55, '#adb7db', .28], [1, '#fcdfd4', .96]], false, { x1: 0, y1: 1, x2: 1, y2: .65 })
  disc(shadow, 0, 0, mr, 'none', .75, { stroke: silhouette, 'stroke-width': 1.04 })
  const arcLight = group(front)
  const pearl = grad(s, 'pearl', [[0, '#fffdfa', 1], [.08, '#fffae9', .96], [.25, '#ffe0c1', .53], [.6, '#ffa8e0', .16], [1, '#e4b5ff', 0]], true)
  const mist = grad(s, 'lens', [[0, '#fffef8', 1], [.17, '#fff1ec', .85], [.49, '#ffc7ea', .21], [1, '#fdeaff', 0]], true)
  disc(arcLight, 0, 0, 59, pearl, .91)
  elps(arcLight, 0, 0, 106, 2.4, mist)
  elps(arcLight, 0, 0, 3.3, 62, mist, .73)
  cross(s, arcLight, 0, 0, 64, '#fffbf7', 8, 18, .83)
  disc(arcLight, 0, 0, 4.3, '#fff')
  const jewels = group(front), b = group(front)
  const a = .277
  for (let j = 0; j < 15; j++) {
    const angle = a + (j - 7) * .04
    const [u, v] = pt(x, y, mr, mr, angle)
    disc(jewels, u, v, 1.2 + r() * 1.2, '#fff5ed', .9)
    disc(jewels, u, v, 6, s.halo, .42)
  }
  for (let j = 0; j < 6; j++) {
    const scale = r() ** 3 * 11 + 2, vl = .13 + .74 * r()
    disc(b, 0, 0, scale, '#c8c7ff', .1, { cx: fmt(vl * -203), cy: fmt(vl * -71), stroke: '#c5caff', 'stroke-width': .57 })
  }
  const dust = group(end)
  const dash = grad(s, 'dash', [[0, '#b5c8ff', 0], [.7, '#e3e0ff', .5], [1, '#fff', 1]])
  fill(dust, 'M-96 -.12 L0 -1.3 L0 1.2Z', dash)
  disc(dust, 0, 0, 11, s.halo)
  disc(dust, 0, 0, 1.8, '#fff')
  s.on((p, t, quiet) => {
    const u = 1 - p
    const distance = (2 * sr + 13) * u * (1 - .45 * p)
    const cx = x - distance * cos(a), cy = y - distance * sin(a)
    move(shadow, cx, cy)
    fade(noon, 1 - spanEase(p, .48, .44))
    fade(veil, (.87 - .71 * p))
    fade(ringGroup, 1 - spanEase(p, .927, .068))
    fade(shadow, 1 - spanEase(p, .963, .037))
    fade(umbra, .19 + .77 * p)
    fade(stars, .53 + .44 * p)
    flecks.forEach(([g, m]) => fade(g, .49 + .38 * cos(t * 1.95 + m)))
    const withStars = s.model.sky
    skytrail(p, t, withStars)
    const gleam = spanEase(p, .69, .27)
    const rot = a + (1 - p) * .45
    const [u1, v1] = pt(x, y, mr - 1, mr - 1, rot)
    move(arcLight, u1, v1, 0, .56 + .59 * gleam + .083 * sin(t * 5))
    fade(arcLight, gleam)
    fade(jewels, spanEase(p, .92, .077))
    move(b, x, y)
    fade(b, gleam)
    const k = span(p, .23, .3)
    move(dust, 114 + 287 * k, 15 + 98 * k, 19)
    fade(dust, withStars ? 0 : .86 * sin(k * PI) ** 2)
    s.model.visibility = spanEase(p, .1, .85)
  })
}

function nebula(s, amount) {
  const { r, layer, wide } = s, lights = []
  const dust = group(layer)
  for (let j = 0; j < amount; j++) {
    const x = r() * s.w, y = r() * s.h, k = .19 + .78 * r() ** 2
    if (!wide && hypot(x - 140, y - 104) < 58) continue
    const base = .24 + .66 * r()
    const c = j % 5 ? '#cbd5ff' : '#f7d4cb'
    if (j % 9 === 0) {
      const h = place(dust, x, y)
      disc(h, 0, 0, k * 13, s.halo, .56)
      glint(h, 0, 0, k * 4.5, c, 6)
      lights.push([h, r() * tau])
    } else disc(dust, x, y, k, c, base)
  }
  s.on((p, t) => lights.forEach(([n, u]) => fade(n, .63 + .36 * cos(2 * t + u))))
}

function binary(s) {
  const { layer: g, front: h, r } = s, x = 140, y = 104
  nebula(s, 158)
  const plume = grad(s, 'plume', [[0, '#86a1ff'], [.32, '#dbc8ff'], [.57, '#a1b5ff'], [.82, '#f0cdff'], [1, '#e6e1ff']])
  const moon = grad(s, 'moon', [[0, '#fff4ea'], [.45, '#e6d9ff'], [1, '#615cbb']], true, { cx: '.32', cy: '.32', r: '.77' })
  for (const [rad, opacity, width] of [[65, .34, .56], [73, .3, .7], [78, .37, .8], [85, .15, .54]]) line(g, ring(x, y, rad), '#bbbcff', width, opacity)
  for (let i = 0; i < 62; i++) {
    const a = -PI / 2 + r() * tau, d = 64 + (r() ** .75) * 27
    line(g, arc(x, y, d, d, a, a + .05 + (1 - r() ** .6) * .88), i % 3 ? '#b09afa' : '#eff9ff', .4 + .5 * r(), .1 + .39 * r())
  }
  for (let i = 0; i < 60; i++) {
    const a = polar(x, y, 88, i / 60), b = polar(x, y, i % 5 ? 90 : 94, i / 60)
    line(g, curve([a, b]), '#c6c2f5', i % 5 ? .63 : 1, i % 5 ? .44 : .77)
  }
  const slant = place(g, x, y, -23)
  for (let i = -1; i <= 1; i++) {
    const el = arc(0, 0, 124 + i * 3, 46 + i * 2, .002, tau)
    line(slant, el, i ? '#948cdc' : '#d6dcff', i ? .56 : .9, i ? .32 : .61)
  }
  const occ = grad(s, 'occult', [[0, dark, 1], [.6, dark, .96], [.97, dark, .02], [1, dark, 0]], true)
  disc(g, x, y, 67, occ)
  const side = place(slant, 114, -18, -22)
  disc(side, 0, 0, 14, s.halo, .9)
  disc(side, 0, 0, 4.2, moon, .96)
  const glow = drawPath(s, g, ring(x, y, 76), light, 6, .09)
  drawPath(s, g, ring(x, y, 76), plume, 2.15, .98)
  drawPath(s, g, arc(x, y, 71, 71, -PI / 2, PI * 1.5 - .01), '#dbd8ff', .75, .58)
  const tangent = group(h)
  for (let i = 0; i < 22; i++) {
    const a = -PI / 2 - .04 - i * .059
    line(tangent, arc(0, 0, 76, 76, a - .075, a + .003), '#f4f2ff', 3 - i * .096, (1 - i / 22) ** 2)
    if (i % 2 === 0) line(tangent, arc(0, 0, 80, 80, a - .13, a), '#c8d7ff', 1.1, .81 - i * .034)
  }
  const star = group(h)
  disc(star, 0, 0, 23, s.halo)
  disc(star, 0, 0, 10, s.halo)
  glint(star, 0, 0, 12, '#fffefa', 3)
  glint(star, 0, 0, 6, '#d6d3ff', 45)
  const satellite = group(h)
  disc(satellite, 0, 0, 17, s.halo)
  disc(satellite, 0, 0, 6.7, moon)
  line(satellite, 'M-11 4Q-11 1 -6 -1 M6 -3Q13 -6 11 -2Q6 2 -5 4T-11 4', '#ece6ff', .9, .97)
  const opposite = group(h)
  disc(opposite, 0, 0, 7, s.halo)
  disc(opposite, 0, 0, 1.9, '#d3edff')
  s.on((p, t) => {
    move(tangent, x, y, p * 360)
    fade(tangent, smooth(p * 5))
    const [u, v] = glow.point(p)
    move(star, u, v, 0, 1 + .12 * sin(4 * t))
    fade(star, 1)
    const a = tau * p - .6
    const placeSmall = (o, a) => {
      const dx = 124 * cos(a), dy = 46 * sin(a)
      move(o, x + dx * .9205 + dy * .3907, y - dx * .3907 + dy * .9205, 0, .89 + .17 * sin(a))
    }
    placeSmall(satellite, a)
    placeSmall(opposite, a + PI)
  })
}

function starMap(s) {
  const { layer: g, front: h } = s
  nebula(s, 38)
  const points = [[13, 96], [67, 69], [106, 78], [146, 33], [190, 44], [218, 75], [264, 88], [306, 55], [341, 73], [387, 38], [438, 52], [468, 19]]
  const scale = grad(s, 'pathcolor', [[0, '#8e99ff'], [.36, '#caa4ff'], [.6, '#92d2ff'], [.86, '#efc9ff'], [1, '#fff8e8']])
  for (const [a, b, c, d] of [[1, 84, 36, 3], [3, 201, 15, 4], [6, 330, 112, 8], [8, 397, 95, 10]]) {
    const branch = curve([points[a], [b, c], points[d]])
    line(g, branch, '#adbefd', .78, .28)
    disc(g, b, c, 1.75, '#cbd7ff', .8)
  }
  const d = curve(points)
  line(g, d, '#c3bff5', .96, .47, { 'stroke-dasharray': '2 4' })
  drawPath(s, g, d, '#a2b9e9', 6, .13)
  const pen = drawPath(s, g, d, scale, 2.1, 1)
  let dist = 0
  const dots = points.map(([x, y], i) => {
    if (i) dist += hypot(x - points[i - 1][0], y - points[i - 1][1])
    const big = i % 3 === 0 || i === points.length - 1
    disc(g, x, y, big ? 2.9 : 2.1, '#bbbdff', .36)
    const core = group(g)
    disc(core, 0, 0, big ? 24 : 12, s.halo, .91)
    disc(core, 0, 0, big ? 3 : 1.85, '#f5f6ff')
    if (big) {
      glint(core, 0, 0, 10, '#fff4e6', -4)
      glint(core, 0, 0, 6, '#fbf6ff', 41)
    }
    return { x, y, core, dist }
  })
  const head = marker(s, h, '#fff9f7', 2.75)
  glint(head, 0, 0, 8, '#fff')
  const comet = group(h)
  const echo = vecs(17, i => line(comet, 'M0 0', '#fff1f8', 2.68 - i * .093, .86 * (1 - i / 17) ** 2))
  s.on((p, t, quiet) => {
    for (const [i, k] of dots.entries()) {
      const step = span(p, k.dist / dist - .024, .042), pulse = quiet ? 0 : .12 * sin(i + 3 * t)
      move(k.core, k.x, k.y, 0, .48 + (.52 + pulse) * ease(step))
      fade(k.core, step)
    }
    const [x, y] = pen.point(p)
    move(head, x, y, 0, 1 + .12 * cos(5 * t))
    fade(head, 1)
    fade(comet, quiet ? 0 : 1)
    if (quiet) return
    let last = [x, y]
    for (const [i, seg] of echo.entries()) {
      const next = pen.point(max(0, p - (i + 1) * .0052))
      at(seg, 'd', 'M' + xy(...last) + 'L' + xy(...next))
      last = next
    }
  })
}

export { totality, binary, starMap }
