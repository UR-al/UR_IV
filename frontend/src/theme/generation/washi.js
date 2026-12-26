import {
  PI, cos, sin, round, min, max, abs, tau, lerp, smooth, ease, span,
  fmt, xy, move, fade, vec, group, place, disc, fill, line, elps,
  arc, curve, ring, polar, grad, groundWash, drawPath, symbol, pathTip, vf, rect, inkMask,
  spanEase, vecs, sweep,
} from './engine.js'

function landscape(s) {
  const { r, layer: g, front: h, end } = s
  const tint = grad(s, 'paper', [[0, '#fff8ed'], [.34, '#fcf3e3'], [.68, '#faedda'], [1, '#fff8ee']], false, { x1: 0, y1: .2, x2: 1, y2: 1 })
  const left = grad(s, 'ink', [[0, '#675549', 0], [.55, '#655549', .37], [1, '#352b27', .71]], false, vf)
  const paper = rect(g, 0, 0, 768, 432, tint)
  const tea = grad(s, 'dust', [[0, '#d1a66a', .21], [.51, '#efc38f', .16], [1, '#a68253', 0]], true)
  disc(g, 438, 161, 207, tea, .6)
  const fibers = group(g)
  for (let i = 0; i < 324; i++) {
    const x = r() * 768, y = r() * 433, angle = r() * tau, l = r() ** 3 * 11 + .6
    line(fibers, curve([[x, y], [x + cos(angle) * l, y + sin(angle) * l]]), i % 3 ? '#b89972' : '#fffdf7', r() * .75 + .23, .12 + .12 * r())
  }
  const sun = group(g)
  const pink = grad(s, 'ochre', [[0, '#c3422b'], [.63, '#e6674b'], [1, '#ec8666', .39]], false, vf)
  disc(sun, 421, 124, 45, pink)
  for (let i = 0; i < 90; i++) {
    const a = r() * tau, l = r() * 44
    disc(sun, 421 + l * cos(a), 124 + l * sin(a), r() * 1.24, '#fffcf3', .08 + r() * .28)
  }
  const sky = grad(s, 'ridge', [[0, '#604e43', .9], [.42, '#84776c', .68], [.81, '#7d6453', .14], [1, '#9b7e65', 0]], false, vf)
  const osc = (t, j) => 6 * sin(t * .039 + j * 3) + 2.6 * cos(.16 * t + j * 2.3) + 1.6 * sin(.33 * t + j * 3) + .89 * sin(.75 * t + j * 4)
  function ridge(points, j, k, shade, base, span, mode) {
    const field = group(g)
    const samples = []
    for (let i = 1; i < points.length; i++) {
      const [u, v] = points[i - 1], [x, y] = points[i], n = round((x - u) / 2)
      for (let m = 0; m < n; m++) {
        const xx = lerp(u, x, m / n), yy = lerp(v, y, m / n)
        const q = yy + osc(xx, j) * k + (r() - .5) * 2
        samples.push([xx, q])
      }
    }
    const stain = inkMask(s, 'hill-' + j)
    const hill = stain.into(field)
    const y0 = min(...samples.map(([x, y]) => y)), down = max(...samples.map(([x, y]) => y))
    const fadeInk = grad(s, 'traces' + j, [[0, '#fff', 1], [.44, '#fff', .92], [.81, '#fff', .34], [1, '#fff', 0]], false, vf)
    rect(stain.node, 0, y0 - 1, 768, down - y0 + 96, fadeInk)
    const path = curve(samples)
    for (let t = 0; t < 4; t++) {
      const stamp = place(hill, r() * 3, r() * 4)
      fill(stamp, path + 'V' + fmt(down + 78) + 'H0Z', sky, .22)
    }
    const washes = group(hill)
    const tx = grad(s, 'halo' + j, [[0, '#3f3631', .56], [.31, '#594c3b', .21], [.7, '#827369', .08], [1, '#928173', 0]], true)
    for (let i = 0; i < samples.length; i += 5) {
      const [xx, yy] = samples[i], w = r() * 18.5 + 4.5, l = r() ** 2 * 40 + 4
      elps(washes, xx, yy + l * .78, w, l + 4, tx, r() * .9 + .09)
      for (let t = 0; t < 2; t++) {
        const y = yy + r() * 22
        line(washes, 'M' + xy(xx, y) + 'q' + xy(-l * .14, l * .38) + ' ' + xy(-l * .7, l), t ? '#fff2e2' : '#28221f', .4 + r() * 2, .055 + r() * .1)
      }
    }
    line(hill, path, '#4b3e33', .83, .27)
    const light = grad(s, 'mist' + j, [[0, '#fff8ec', .08], [.65, '#fff8ec', .61], [1, '#fffcf3', 0]], false, vf)
    rect(hill, 0, y0 + 30, 768, down - y0 + 66, light)
    s.on(p => fade(field, spanEase(p, base, span) * shade))
  }
  ridge([[171, 184], [322, 124], [402, 143], [484, 90], [563, 91], [646, 36], [740, 77], [799, 58]], 1, .53, .54, .05, .32)
  ridge([[142, 208], [249, 181], [292, 172], [369, 193], [469, 145], [495, 155], [601, 123], [705, 176], [807, 137]], 2, .75, .64, .19, .31)
  ridge([[60, 296], [104, 247], [173, 227], [256, 267], [301, 274], [378, 244], [415, 252], [476, 222], [604, 183], [646, 170], [708, 126], [794, 134]], 3, 1, .7, .32, .31)
  const stillLake = group(g)
  for (let j = 0; j < 96; j++) {
    const x = 106 + r() * 562, y = 287 + r() * 101, n = r() ** 2 * 103 + 4
    line(stillLake, 'M' + xy(x, y) + 'q' + xy(n * .6, r() - .5) + ' ' + xy(n, .47), '#877868', .4 + r() * .82, .1 + r() * .33)
  }
  ridge([[-5, 366], [102, 336], [127, 344], [220, 384], [302, 397], [440, 345], [508, 333], [621, 278], [673, 280], [721, 241], [798, 222]], 4, 1, .98, .45, .37)
  const thicket = group(h)
  const pineSeed = symbol(s, 'pine', o => {
    line(o, 'M0 0Q-6 -21 2 -69', '#322b27', 1.3)
    for (let i = 0; i < 18; i++) {
      const a = (i % 2 ? 1 : -1), l = (21 - i) * (.57 + .57 * r()), y = -14 - i * 3, dx = a * l
      line(o, 'M-1 ' + y + ' Q' + xy(dx * .6, y + 2) + ' ' + xy(dx, y - 3), '#413831', .86, .85)
      for (let n = 0; n < 10; n++) {
        const xx = dx * (.25 + .77 * r()), yy = y - .19 * abs(xx)
        line(o, curve([[xx, yy], [xx + a * r() * 5, yy - 3 - r() * 4]]), '#322b24', .43 + r() * .94, .45 + .46 * r())
      }
    }
  })
  const woodland = vecs(21, j => {
    const x = 516 + 13 * j, y = 343 - .42 * (x - 514) + osc(x, 4) * .74, sz = .33 + .36 * r() + j * .012
    const k = pineSeed(thicket, x, y, 8 * (r() - .5), sz, sz)
    return [k, .57 + r() * .23]
  })
  const rock = group(h)
  const stroke = (d, col, w, start, v) => sweep(s, rock, d, col, w, .9, start, v)
  fill(rock, 'M-25 419Q70 399 117 374L165 365L204 380L244 374Q283 404 351 432H-30Z', left, .83)
  const trunk = 'M96 410 Q138 368 120 320 C113 294 146 275 185 256 Q212 241 205 213'
  stroke(trunk, '#43332b', 6.23, .52, .29)
  stroke('M102 409Q143 368 124 322C124 300 134 284 184 260', '#221916', 1.34, .53, .27)
  stroke('M119 318Q166 324 196 292 T260 281', '#4b382d', 2.92, .636, .19)
  stroke('M155 272Q93 258 81 282L51 282', '#503c2c', 2.28, .663, .15)
  const leafInk = symbol(s, 'needle', o => {
    for (let j = 0; j < 43; j++) {
      const x = r() * 14 - 7, y = -r() * 5
      line(o, curve([[x * .7, 0], [x * 1.5 + r() * 9 - 4, y - r() * 8 - 1]]), '#322924', .29 + r() * .8, .25 + r() * .58)
    }
  })
  for (const [j, [x, y, size]] of [[51, 284, 32], [73, 265, 26], [107, 267, 31], [168, 254, 38], [211, 286, 26], [242, 280, 42], [272, 268, 23], [192, 231, 34], [204, 216, 39], [221, 218, 25]].entries()) {
    const where = group(rock)
    for (let i = 0; i < 17; i++) {
      const z = r() - .5
      leafInk(where, x + z * size * 1.6, y - size * (1 - abs(z)) * .28 + r() * 8, z * 30, r() * .51 + .57, .36 + r() * .67)
    }
    s.on(p => fade(where, spanEase(p, .645 + j * .018, .11)))
  }
  const boat = place(h, 399, 342, 1, .81)
  fill(boat, 'M-37 -3 Q2 3 38 -3L31 3 Q0 6 -31 3Z', '#493b33')
  fill(boat, 'M-12 -2 Q-2 -24 14 -2Z', '#665346')
  line(boat, 'M-26 -2L-24 -14 M-30 -14L-18 -15 M-26 -8L-53 10', '#372c24', 1.74)
  disc(boat, -24, -15, 2.17, '#493a34')
  for (let i = 0; i < 6; i++) {
    const x = r() * 33 - 37
    line(boat, curve([[x, 6 + i * 2.5], [x + 46 - 4 * i, 6.6 + i * 2.5]]), '#554939', .72, .42)
  }
  const flight = group(h)
  for (let j = 0; j < 5; j++) {
    const ox = 439 + j * 28, oy = 165 + 16 * cos(j * 1.3)
    const bird = place(flight, ox, oy, -6 + j * .8, .6 + r() * .67)
    fill(bird, 'M-11 -4 Q-5 -5 0 0Q4 -7 11 -6 Q4 -4 0 2Q-6 -3 -11 -4Z', '#59453d')
  }
  const seal = group(end)
  rect(seal, -17, -23, 35, 44, '#a32e22', .93, { rx: 2 })
  rect(seal, -14.7, -20.5, 30, 39, 'none', .95, { rx: 1, stroke: '#f7edde', 'stroke-width': 1.38 })
  line(seal, 'M-7 -11H7M-9 -5H9M-10 1H10M0 -16V6 M-9 11Q-4 11 0 5Q4 11 9 12 M-9 -15L-6 -11M8 -15L5 -11', '#fce8cf', 2.25, .94)
  for (let i = 0; i < 120; i++)disc(seal, -17 + r() * 35, -23 + r() * 45, r() * .74, '#fbf4e5', .19 + r() * .5)
  s.on(p => {
    s.model.visibility = .82
    fade(paper, .85 - .62 * p)
    fade(sun, spanEase(p, .03, .39) * .86)
    fade(stillLake, .87 * spanEase(p, .36, .27))
    fade(rock, spanEase(p, .52, .14))
    fade(boat, spanEase(p, .66, .2))
    fade(flight, spanEase(p, .76, .18))
    for (const [k, u] of woodland) fade(k, spanEase(p, u, .13) * .84)
    const stamp = spanEase(p, .964, .036)
    move(seal, 333, 192, -5, 1.25 - .25 * stamp)
    fade(seal, stamp)
  })
}

function sumi(s) {
  const { r, layer: g } = s
  const red = grad(s, 'plum', [[0, '#cb5d59'], [.52, '#c1444e'], [1, '#7d2334']], false, { x2: 0, y2: 1 })
  const rose = grad(s, 'rose', [[0, '#f4b1a3'], [.63, '#dd7c7b'], [1, '#b34952']], false, { x2: .23, y2: 1 })
  const inkWash = grad(s, 'inkwash', [[0, '#30231e'], [.47, '#4f3e38'], [.76, '#9c7662'], [1, '#37211d']])
  const blossom = symbol(s, 'plum-bloom', g => {
    for (let i = 0; i < 5; i++) {
      const petal = place(g, 0, 0, 72 * i + sin(i) * 4, .97 + .07 * sin(i * 7))
      fill(petal, 'M0 2C-3 -1 -9 -4 -6 -9 Q-4 -13 -.2 -11C4 -14 8 -9 6 -5 Q4 0 0 2Z', i % 3 === 1 ? red : rose, .94)
      line(petal, 'M.3 -.3 Q-3 -4 -3 -8', '#852632', .5, .51)
    }
    disc(g, 0, 0, 2.8, '#7b2831')
    for (let i = 0; i < 9; i++) {
      const [x, y] = polar(0, 0, 4.65 + sin(i * 3), i / 9)
      line(g, 'M0 0L' + xy(x, y), '#522321', .54)
      disc(g, x, y, .88, '#f4c05d')
    }
  })
  function flower(g, x, y, a, t, k) {
    const fl = group(g)
    blossom(fl)
    s.on((p) => {
      const u = span(p, t, .069)
      move(fl, x, y, a + 22 * (1 - ease(u)), k * ease(u))
      fade(fl, smooth(u * 2))
    })
  }
  function plumBranch(g, d, start, duration, cnt, w, side) {
    const haze = place(g, .6, .6)
    line(g, d, '#bea48c', .63, .45)
    drawPath(s, haze, d, '#927363', w * 2.25, .21, start, duration)
    const p = drawPath(s, g, d, inkWash, w, .97, start, duration)
    for (let j = 1; j <= cnt; j++) {
      const v = (j - .4) / cnt, [x, y, ang] = p.point(v), t = start + v * duration
      const a = (ang + side * (j % 3 ? 1 : -1) * (32 + r() * 42)) * PI / 180
      const len = 9 + r() * 18, dx = x + cos(a) * len, dy = y + sin(a) * len
      const twig = curve([[x, y], [x + cos(a + .26) * len * .67, y + sin(a + .26) * len * .67], [dx, dy]])
      drawPath(s, g, twig, '#5a372d', .72 + .34 * r(), .83, t, .04)
      if (j % 3 === 0) {
        const b = place(g, dx, dy, ang)
        disc(b, 0, 0, 2.26, '#aa3445', .82)
        disc(b, 3, -3, 1.56, '#e18079', .94)
        s.on(p => fade(b, smooth(span(p, t + .027, .035))))
      } else flower(g, dx, dy, ang, min(.93, t + .028), .48 + .42 * r())
    }
    return p
  }
  function spatter(x, y, w, n) {
    for (let i = 0; i < n; i++) {
      const alpha = r() * .56 + .14
      const rad = i % 4 ? .32 + .64 * r() : .63 + 1.22 * r()
      disc(g, x + (r() - .5) * w, y + (r() - .5) * w * .72, rad, i % 3 ? '#a97839' : '#8d2c3e', alpha)
    }
  }
  return { flower, plumBranch, spatter, inkWash }
}

function enso(s) {
  const { layer: g, front: h, r } = s, { plumBranch, spatter, inkWash, flower } = sumi(s)
  spatter(71, 70, 45, 19)
  spatter(206, 141, 53, 28)
  const x = 140, y = 104
  // A tapering ink stroke with separate dry bristle marks.
  line(g, ring(x, y, 77), '#c7a06c', .76, .59)
  for (let j = 0; j < 15; j++) {
    const z = j / 14 - .5, values = []
    for (let i = 0; i < 116; i++) {
      const u = i / 115, a = 2.28 + tau * u * .975, R = 78 + 15 * z * (1 - .81 * u) + sin(3 * a) * 1.65 + cos(7 * a) * .84 + .65 * (r() - .5)
      values.push([x + R * cos(a), y + R * sin(a)])
    }
    drawPath(s, g, curve(values), j % 4 ? inkWash : '#251b19', .6 + 1.07 * r(), .26 + .52 * r(), .01 + j * .00076, .895 + r() * .07)
  }
  const d = 'M70 182 Q50 176 57 140 Q27 82 76 53 L102 36 Q133 24 166 29'
  plumBranch(h, d, .18, .63, 7, 1.87, -1)
  flower(h, 64, 69, -17, .53, 1.03)
  flower(h, 100, 37, 45, .67, .8)
  flower(h, 169, 29, 20, .93, 1.23)
  const pen = drawPath(s, g, arc(x, y, 69, 69, 2.28, 2.28 + tau - .001), '#a9804d', .89, 1)
  pathTip(s, pen, disc(g, 0, 0, 2.35, '#9f283a'))
  const stamp = place(g, 195, 160, -8)
  vec(stamp, 'rect', { x: -7.5, y: -8, width: 15, height: 16, rx: .5, stroke: '#b43841', 'stroke-width': 1.1 })
  line(stamp, 'M-5 -5H5V-1H-5V4H5 M-1 -5V6 M3 -1V4', '#ae2835', 1.05, .86)
  s.on((p, t) => fade(stamp, smooth(span(p, .938, .062))))
}

function inkTrail(s) {
  const { layer: g, front: h, r } = s, { plumBranch, spatter, flower } = sumi(s)
  const hills = groundWash(s, g, .65, .94)
  for (let i = 0; i < 3; i++) {
    const points = Array.from({ length: 48 }, (_, j) => [j * 11, 78 + 7 * i + 6 * sin(j * .47 + i) + 6 * cos(j * .26 - i) + r() * 5])
    fill(hills, curve([...points, [500, 121], [0, 121]]) + 'Z', '#a59075', .13)
  }
  const d = 'M4 106 Q40 88 101 86 L140 73 Q169 54 218 67 T297 59 L319 54 Q370 39 403 52 L464 23'
  const pen = plumBranch(g, d, .01, .907, 14, 2.83, -1)
  plumBranch(g, 'M101 86L111 60 142 40 182 32 200 19', .194, .31, 4, 1.25, -1)
  plumBranch(g, 'M265 70Q311 99 352 87L396 96 432 77', .52, .364, 5, 1.12, 1)
  for (const [x, y, a, v, k] of [[64, 90, 4, .14, .73], [142, 41, -13, .36, .91], [201, 18, 30, .52, .93], [298, 60, 1, .65, .85], [389, 49, -20, .833, .77], [457, 25, 3, .925, 1.34]]) flower(h, x, y, a, v, k)
  spatter(86, 67, 59, 22)
  spatter(265, 81, 37, 13)
  spatter(433, 56, 67, 21)
  pathTip(s, pen, disc(h, 0, 0, 2.31, '#b43442'), p => span(p, .01, .907))
}

export { landscape, enso, inkTrail }
