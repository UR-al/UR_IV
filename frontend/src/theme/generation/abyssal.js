import {
  PI, cos, sin, max, floor, tau, limit, lerp, smooth, span, fmt, xy,
  roll, at, move, fade, vec, group, place, disc, fill, line, elps,
  arc, curve, ring, grad, drawPath, symbol, marker, pathTip, vf, rect, clipper, spanEase,
  vecs,
} from './engine.js'
// Look up from underwater throughout the shot. The bright interface stays above the viewer.
// Surface refraction and the scattered shafts of light share a moving wave field.

function waterField(s) {
  const model = s.model, cn = model.surface
  const ctx = cn.getContext('2d', { alpha: false, willReadFrequently: true })
  if (!ctx) return () => { }
  const w = model.W <= 490 ? 384 : 512, h = w * 9 / 16
  cn.width = w
  cn.height = h
  const field = ctx.createImageData(w, h), pixels = field.data
  const n = 256, mask = n - 1, r = roll(438311)
  const fractal = new Float32Array(n * n)
  for (const step of [64, 32, 16, 8, 4, 2]) {
    const size = n / step, rand = vecs(size * size, () => r() * 2 - 1)
    const noise = (x, y) => rand[((x + size) % size) + ((y + size) % size) * size]
    for (let i = 0; i < n; i++) {
      const iy = floor(i / step), v = smooth(i / step - iy)
      for (let j = 0; j < n; j++) {
        const ix = floor(j / step), u = smooth(j / step - ix)
        fractal[i * n + j] += lerp(lerp(noise(ix, iy), noise(ix + 1, iy), u), lerp(noise(ix, iy + 1), noise(ix + 1, iy + 1), u), v) * .63 * (step / 64) ** .67
      }
    }
  }
  function wave(x, y) {
    const ix = floor(x), iy = floor(y), u = x - ix, v = y - iy
    const a = ix & mask, b = (ix + 1) & mask, c = (iy & mask) << 8, d = ((iy + 1) & mask) << 8
    return (fractal[c + a] * (1 - u) + fractal[c + b] * u) * (1 - v) + (fractal[d + a] * (1 - u) + fractal[d + b] * u) * v
  }
  const rand = new Float32Array(w * h)
  for (let i = 0; i < rand.length; i++)rand[i] = .94 * (r() + r() - 1)
  const attenuation = vecs(h, i => Math.exp(-i / (h * .39)))
  const sheet = new Float32Array(w * 2)
  const vshade = new Float32Array(w)
  const focus = new Float32Array(w)
  const col = new Float32Array(w)
  const streak = new Float32Array(w)
  let last = ''
  return function renderSea(p, t) {
    const stamp = xy(p, t)
    if (last === stamp) return
    last = stamp
    const q = smooth(p), rise = 1.315 + .315 * q
    const lampX = .718 + .018 * sin(.55 * t) - .052 * p
    const lampY = -.029 + .139 * q
    const floorY = .048 + .35 * q
    const natural = .3 + .7 * p, shine = (.54 + .46 * q)
    const tr1 = t * 3.7, tr2 = t * 1.14
    for (let x = 0; x < w; x++) {
      const x0 = x / w, dx = x0 - lampX
      const t0 = dx * 2.17
      focus[x] = Math.exp(-t0 * t0)
      vshade[x] = .3 + .7 * smooth((x0 + .12) / .69)
      col[x] = dx * dx
      streak[x] = wave(304 * x0 + tr1 * .28, 94 - tr2) * .17 + .155 * wave(664 * x0 - 1.1 * tr1, 74 + tr2 * .6)
    }
    for (let x = 0; x < w * 2; x++) {
      const x0 = x / (w * 2)
      const small = wave(x0 * 927 - 2.8 * t, 46 + t), chunk = wave(x0 * 414 + t, 117 + 2 * t)
      sheet[x] = max(.07, .66 + .46 * chunk + .65 * small + .20 * wave(x0 * 4400 - 2 * t, 141 + t) + .24 * wave(x0 * 2147 + 1.3 * t, 36 + .72 * t))
    }
    const time = 1.01 * t, shaftLean = .274 + .052 * sin(t * .48)
    for (let y = 0; y < h; y++) {
      const y0 = y / h, dy = y0 - lampY, sub = y0 - floorY
      const rolloff = attenuation[y]
      const spread = 1 / (1 + .87 * y0), drift = shaftLean * y0 - lampX
      const base = 2 * (1 - y0)
      const surfAlpha = 1 - smooth((sub + .217) / .40)
      const sy = 82 * y0 + 8
      const wy = sy * (8.64 - 2.3 * y0) / rise + 3 * t - 39 * q
      const band = sin(y0 * 17 + time) * .24
      const dx2 = dy * dy
      for (let x = 0; x < w; x++) {
        const x0 = x / w
        const j = y * w + x, i = j * 4
        const sample = limit(2 * w * ((x0 + drift) * spread + lampX), 0, 2 * w - 1.001), si = floor(sample)
        const beam = lerp(sheet[si], sheet[si + 1], sample - si)
        const u = x0 - lampX + .234 * y0
        const light = .032 / (.032 + 2.86 * u * u + dx2 * 1.22)
        const n0 = wave(x0 * 117 + tr1, 78 * y0 + tr2)
        const d = rolloff * focus[x] * (.61 + beam * .37 + n0 * .17)
        const shaft = (.72 / (1 + 9.1 * u * u)) * (.47 + beam * .76 + .17 * streak[x]) * (1 - y0 * .76)
        const atten = .071 / (.071 + 1.75 * col[x] + dx2 * .68)
        const horizon = (d * .46 + shaft * .61 + atten * .45 + light * .31) * vshade[x]
        let rr = 1.4 + 1.9 * natural + base + horizon * horizon * natural * 10
        let gg = 11 + base * 5 + natural * 67 * horizon
        let bb = 24 + base * 8 + natural * 72 * horizon
        const core = shine * light * light * (.71 + .25 * beam)
        rr += 68 * core; gg += 76 * core; bb += 62 * core
        if (surfAlpha > .0003) {
          const wx = (x0 - .6) * 381 / rise + 176
          const n1 = wave(wx, wy + 21 * wave(.56 * wx + 5, wy * .39 - 2.2 * tr1) + 16 * n0)
          const n2 = wave(1.9 * wx + 26 * n1 + tr1, wy * 2.1 - 17 * n1 - time * 4)
          const curvature = wave(wx * .88 + 9 * n2 - 2 * tr1, (wy + 3 * n1) * .96 + 6 * n2)
          const t1 = n1 * .28 + n2 * .62 + curvature * .50 + band * .28
          const facets = 1 / (1 + 169 * t1 * t1)
          const crest = 1 / (1 + 335 * (t1 - .32) * (t1 - .32))
          const glint = 1 / (1 + 1500 * (n2 + curvature * .11 - .10) * (n2 + curvature * .11 - .10))
          const shimmer = (.64 + .58 * n0) * (.7 + .44 * n1 + .19 * n2)
          const confine = surfAlpha * vshade[x] * natural
          const schlick = confine * (shimmer + facets * .42 + (crest * .29 + glint * .16) * (.9 + 2.1 * light))
          const ridge = confine * light * (.23 + facets * .53 + .36 * crest + .92 * glint) * light
          const trough = 1 - .29 * confine * (1 - smooth((n2 + .3) * 1.7))
          rr = rr * trough + 52 * schlick * light + 170 * ridge
          gg = gg * trough + (46 + 43 * light) * schlick + 134 * ridge
          bb = bb * trough + (39 + 37 * light) * schlick + 109 * ridge
        }
        const grit = rand[j] * 2.04
        pixels[i] = rr + grit; pixels[i + 1] = gg + grit; pixels[i + 2] = bb + grit; pixels[i + 3] = 255
      }
    }
    ctx.putImageData(field, 0, 0)
  }
}
// Paired curves retain the thickness of the tail stock during the whole stroke.
// The flippers lag the body. Most of the head remains rigid.

function humpback(s, atmosphere) {
  const { r } = s
  const whale = group(atmosphere), far = group(whale), body = group(whale)
  const outline = grad(s, 'whaleskin', [[0, '#4492a2'], [.06, '#226479'], [.21, '#144054'], [.48, '#082438'], [.76, '#021622'], [1, '#062234']], false, { gradientUnits: 'userSpaceOnUse', x1: 60, y1: -36, x2: 63, y2: 46 })
  const underneath = grad(s, 'pale', [[0, '#13394e'], [.41, '#164055'], [.87, '#285167'], [1, '#417889']], false, vf)
  const fin = grad(s, 'fin', [[0, '#0d3245'], [.17, '#09293c'], [.68, '#123146'], [1, '#4c8996']], false, { gradientUnits: 'userSpaceOnUse', x1: -7, y1: 7, x2: -47, y2: 98 })
  const rim = grad(s, 'sheen', [[0, '#347486', .43], [.45, '#68ced1', .73], [.65, '#a0f2ee', .85], [.97, '#5ac6d2', .26]])
  const tail = group(far)
  const fluke = 'M2 2 C-13 14 -29 38 -54 43 Q-54 20 -36 3 C-48 -5 -73 -17 -80 -47 Q-54 -26 -34 -28 Q-10 -25 6 -5Z'
  fill(tail, fluke, outline)
  line(tail, 'M-80 -47Q-54 -26 -34 -28Q-10 -25 6 -5', rim, 1.1, .85)
  line(tail, 'M-54 42Q-31 38 3 1', '#4a92a0', .92, .54)
  const farWing = group(far)
  fill(farWing, 'M-21 5Q-7 40 20 70C34 85 46 83 40 73Q16 39 7 0Z', '#0b3246', .93)
  line(farWing, 'M40 73Q16 39 7 0', '#76c3c9', .74, .48)
  const flesh = fill(body, 'M0 0', outline)
  const spine = line(body, 'M0 0', rim, 1.08, .88)
  const edge = line(body, 'M0 0', '#42818e', .87, .48)
  const skin = clipper(s, 'head')
  const bounds = fill(skin.node, 'M0 0', '#fff')
  const marks = skin.into(body)
  fill(marks, 'M-30 27C-12 22 55 10 76 12Q124 15 149 -7Q142 52 12 47Z', underneath, .79)
  for (let i = 0; i < 11; i++)line(marks, 'M' + xy(148 - i * .85, -1 + i * 2.2) + ' Q' + xy(129, 18 + i * 4.4) + ' ' + xy(7 + i * 2, 21 + i * .96), '#061625', .83, .56)
  for (let i = 0; i < 166; i++) {
    const x = -73 + r() * 213, y = -37 + 75 * r() ** 2
    elps(marks, x, y, .24 + r() ** 3 * 1.23, .32 + r() * .39, '#6cd0d4', .04 + .15 * r())
  }
  const reflection = grad(s, 'glisten', [[0, '#9ef6e9', 0], [.29, '#a6f9f1', .31], [.68, '#7cd4e3', .05], [1, '#5ebbc6', 0]], false, vf)
  const dancing = group(marks)
  for (let i = 0; i < 21; i++) {
    const x = -160 + 15 * i + r() * 33
    line(dancing, 'M' + xy(x, -58) + 'q14 21 17 72', reflection, .32 + r() ** 3 * 9, .31 + r() * .39)
  }
  line(marks, 'M84 11 Q133 13 149 -6', '#021727', 1.14, .82)
  line(marks, 'M89 13Q134 16 149 -5', '#4d8998', .68, .57)
  for (let i = 0; i < 12; i++)disc(marks, 98 + i * 4, -30 + .29 * i + .13 * i * i, .53 + r() * .62, '#95dedb', .32)
  disc(marks, 84, 9, 1.96, '#011522')
  disc(marks, 84.5, 8.41, .6, '#8ac8cd')
  const finLeft = group(body)
  fill(finLeft, 'M6 0 C-3 27 -25 55 -68 87 Q-93 104 -100 95 Q-101 93 -94 89 C-72 73 -66 41 -45 27 Q-39 25 -39 21 Q-34 18 -32 15 Q-25 13 -25 10 Q-9 -4 6 0Z', fin)
  line(finLeft, 'M-100 95 Q-84 104 -60 82 C-21 52 0 25 6 0', '#6fa9b0', .93, .61)
  line(finLeft, 'M-92 88 Q-76 74 -61 51', '#acd5dc', 1.43, .29)
  for (let i = 0; i < 8; i++)disc(finLeft, -91 + i * 5.6, 90 - i * 8.5, 1 + r(), i % 3 ? '#4d8d9f' : '#377b8a', .43)
  return (p, t) => {
    const k = modelWidth(s.model)
    const peak = sin(t * 2.03 - .51), tip = sin(t * 2.03 - 1.72), drift = sin(t * 2.03 + .98)
    const phase = sin(t * 2.03 + .32)
    const progress = p + .084 * p * (1 - p)
    const x = lerp(260 + 39 * k, 549 - 46 * k, progress)
    const y = lerp(226, 110, progress) + 16 * sin(PI * p) + 1.52 * drift
    const size = lerp(.83, .595, k) * (1 + .17 * sin(p * PI) - .14 * p)
    const rot = -12.5 + 3.4 * cos(PI * p) - 14.5 * p * p + 1.6 * phase
    move(whale, x, y, rot, size)
    const ty = 6 + 31 * tip, tx = -189 + 3.3 * tip * tip
    const bend = 8 + 13.1 * peak
    const upper = 'M' + xy(tx, ty - 4.3) + ' C' + xy(-157, bend - 8) + ' ' + xy(-132, -1 + 7 * peak) + ' -112 -8 Q-92 -14 -87 -23 Q-80 -24 -72 -20 C-40 -32 7 -35 48 -36 C95 -37 139 -30 147 -14 Q151 -6 148 -3'
    const lower = ' Q146 22 100 35 Q53 49 3 34 C-53 17 -77 15 -111 13 C' + xy(-132, 16 + 7 * peak) + ' ' + xy(-157, bend + 5) + ' ' + xy(tx, ty + 5)
    const shell = upper + lower + 'Z'
    at(flesh, 'd', shell)
    at(bounds, 'd', shell)
    at(spine, 'd', upper)
    at(edge, 'd', 'M148 -3' + lower)
    move(tail, tx + 1.5, ty, 6 + 14.5 * peak - 3 * tip, .9, .65 + .15 * phase)
    move(finLeft, 46, 19, -11 + 6 * sin(t * 1.26 - .6), 1, .83 + .115 * sin(t * 1.23 + .64))
    move(farWing, 51, 14, -1.6 - 8 * cos(t * 1.28 - .63), .91, .83 + .13 * sin(t * 1.28 - .81))
    move(dancing, 16 * sin(t * .72) - 13 * p, 1.9 * cos(t * 2), 13 + 7 * p)
    fade(dancing, .54 + .41 * cos(t * 1.42))
    fade(whale, (.67 + .31 * sin(.42 + 2.7 * progress)))
    s.model.nose = [x + 67 * size * cos(rot * PI / 180), y + size * (67 * sin(rot * PI / 180) - 33)]
  }
}
const modelWidth = m => 1 - spanEase(m.W, 310, 336)

function lookingUp(s) { pelagic(s, false) }

function swimming(s) { pelagic(s, true) }

function pelagic(s, withWhale) {
  const { r, model: m, layer: g, front: h } = s
  const paint = waterField(s)
  const shoal = group(g)
  const fish = symbol(s, 'dart', g => {
    fill(g, 'M-8 -2L-4 -.4Q0 -3 5 0Q0 2.6 -4 .4L-8 2L-7 0Z', '#041f2c')
    line(g, 'M-4 -.75Q1 -3 5 0', '#7eb5bb', .55, .49)
  })
  for (let j = 0; j < 36; j++) {
    const x = r() ** 1.61 * 182, y = 41 * (r() - .5) - .15 * x
    fish(shoal, x, y, 6 * r() - 17, .23 + r() * .51)
  }
  const whale = withWhale ? humpback(s, group(g)) : null
  const drifts = group(h), threads = group(h)
  const feathery = grad(s, 'sunlight', [[0, '#affff5', 0], [.25, '#c6fff6', .098], [.53, '#b9fefa', .068], [.89, '#8dfdf4', 0]], false, vf)
  const milky = grad(s, 'deep', [[0, '#7bd7dc', .03], [.74, '#357586', .08], [1, '#032035', .52]], true, { cx: '.64', cy: '.43', r: '.66' })
  const haze = rect(h, 0, 0, 768, 432, milky)
  const beam = grad(s, 'beam-shiny', [[0, '#f5fffc', .83], [.27, '#b2fbff', .18], [.73, '#58e9ef', .02], [1, '#9bfcff', 0]], true)
  const gleam = elps(h, 518, 62, 231, 183, beam)
  const flare = group(h)
  const ghosts = vecs(4, j => {
    const rad = [6, 12, 17, 6][j]
    const o = disc(flare, 0, 0, rad, '#a0f9ff', .16)
    return [o, rad]
  })
  for (let i = 0; i < 7; i++) {
    const x = 472 + i * 26, w = 14 + r() * 19
    fill(place(threads, x, 15, 24 + r() * 10), 'M-9 -42L-58 552L' + w + ' 552L0 -45Z', feathery, .26 + r() * .43)
  }
  const grains = vecs(withWhale ? 98 : 134, i => {
    const o = group(drifts), x = r() * 822 - 17, y = r() * 486, a = r() * tau, z = r() ** 3, r0 = .32 + 1.16 * z
    if (i % 8 === 0) disc(o, 0, 0, 11 * r0, s.halo, .26)
    elps(o, 0, 0, r0, r0 * .84, '#e4ffff', .43 + .57 * r())
    return [o, x, y, a, z]
  })
  const skin = grad(s, 'air', [[0, '#0b283b', .18], [.7, '#2a90a1', .08], [1, '#b3eced', .44]], true, { cx: '.37', cy: '.34', r: '.61' })
  const bubbles = vecs(withWhale ? 23 : 55, i => {
    const o = group(h), q = r() ** 2
    disc(o, 0, 0, 6, skin, .85, { stroke: '#c1f9f4', 'stroke-width': .49 })
    line(o, 'M-4 1Q-5 -3 -1 -4', '#e6fffe', .78, .86)
    disc(o, 2.5, 3.7, .87, '#ecffff')
    return [o, r(), r() * .7 + .65, 5 + r() * 2.2, q, 358 + r() * 328, 154 * r()]
  })
  s.on((p, t) => {
    const u = withWhale ? .18 + .36 * p : p
    paint(u, t)
    fade(shoal, .63)
    move(shoal, withWhale ? 486 + 130 * p : 307 + 100 * p, withWhale ? 248 - 72 * p : 158 + 139 * p, -4 + 2 * cos(t * .58))
    if (whale) whale(p, t)
    fade(threads, .52 + u * .35)
    move(threads, 14 * sin(.79 * t) - 12 * p, 8 * u)
    fade(haze, .5 + .38 * u)
    move(gleam, 535 - 42 * u + 5 * sin(.7 * t), 12 + 54 * u, 0, .83 + u * .23)
    fade(gleam, (.11 + .49 * u) * (.93 + .07 * cos(t * 1.7)))
    fade(flare, u * u * .44)
    ghosts.forEach(([o, k], j) => { move(o, 495 - j * 31 - 11 * u, 117 + 24 * j + 19 * u, 0, .43 + .55 * u) })
    for (const [o, x, y, a, z] of grains) {
      const yy = (y + 486 * 2 + t * (withWhale ? -6 - 11 * z : 7 + 28 * z) + 98 * u * z) % 486
      move(o, x - 36 * p * z + 6.2 * sin(t * .74 + a), yy - 21, 0, .94 + .1 * sin(1.31 * t + a))
      fade(o, (.21 + .52 * z) * (.68 + .32 * cos(t + a)))
    }
    for (const [o, start, speed, a, q, x, y] of bubbles) {
      const life = (t * .213 * speed + start) % 1
      let xx = x - 43 * life + 26 * sin(life * 4 + a * 3), yy = 493 + y - life * 676 + u * 51
      if (withWhale) {
        const [nx, ny] = m.nose
        xx = nx - life * 157 - 29 * q + 9 * sin(a + life * 7)
        yy = ny - life * 151
      }
      const size = (withWhale ? .054 + .28 * q : .1 + .85 * q) * (.65 + .49 * life)
      move(o, xx, yy, 15 * sin(life * 9 + a), size, size * (.9 + .07 * cos(a + t * 2)))
      fade(o, (withWhale ? .49 : .69) * sin(life * PI) * spanEase(yy, 2, 48))
    }
    s.model.visibility = 0
    s.model.cover = 0
  })
}

function bubbles(s) {
  const { r } = s
  const glass = grad(s, 'bubble', [[0, '#236988', .12], [.45, '#91eeff', .14], [.76, '#103e5b', .3], [1, '#c7fbff', .45]], true, { cx: '.52', cy: '.4', r: '.66' })
  const orb = symbol(s, 'orb', g => {
    disc(g, 0, 0, 8, glass, .9, { stroke: '#95eafb', 'stroke-width': .52, 'stroke-opacity': .77 })
    line(g, arc(0, 0, 6.6, 6.6, 3.41, 4.86), '#d4ffff', 1.05, .92)
    line(g, arc(0, 0, 7, 6.5, .38, 1.68), '#69d6ff', .62, .66)
    disc(g, 3.3, -5.1, .87, '#fff')
  })
  function stream(n, yOffset, dict) {
    for (let i = 0; i < n; i++) {
      const [x, y, sz, alpha] = dict(i)
      const base = group(s.layer), phase = r(), freq = .62 + r() * .66, side = (i % 2 ? 1 : -1)
      orb(base, 0, 0, 0, sz)
      s.on((p, t) => {
        const k = (t * .17 * freq + phase) % 1
        fade(base, sin(k * PI) * alpha)
        move(base, x + sin(k * 6 + phase * 9) * 4.5, y - yOffset * k, side * k * 24, .87 + .16 * k)
      })
    }
  }
  return { orb, stream }
}

function tide(s) {
  const { r, layer: g, front: h } = s, { orb, stream } = bubbles(s), x = 140, y = 104, R = 79
  stream(18, 156, () => [r() < .5 ? 14 + r() * 42 : 232 + r() * 28, 130 + r() * 96, .12 + r() * .61, .63])
  const clipid = s.id + '-tank'
  disc(vec(s.defs, 'clipPath', { id: clipid }), x, y, R - .5, '#fff')
  const internal = group(g, { 'clip-path': 'url(#' + clipid + ')' })
  const gas = grad(s, 'gas', [[0, '#95faff', .19], [.6, '#074462', .12], [.97, '#60e1ee', .32], [1, '#ecfeff', .65]], true)
  disc(internal, x, y, R, gas, .88)
  const ocean = grad(s, 'ocean', [[0, '#0184a5', .56], [.47, '#0d3c59', .74], [1, '#042234', .84]], false, { x2: 0, y2: 1 })
  const tideLines = []
  for (let i = 0; i < 3; i++) {
    const wave = fill(internal, 'M0 0Z', i === 2 ? ocean : i ? '#5bd5e1' : '#55b1df', i === 2 ? 1 : .23, { stroke: i === 2 ? '#88feff' : '#8dccea', 'stroke-width': i === 2 ? 1.2 : .7 })
    tideLines.push(wave)
  }
  const pen = drawPath(s, g, ring(x, y, R + 6), '#66d7e2', 1.34, .87)
  const tip = marker(s, g, '#94f9ff', 1.5)
  pathTip(s, pen, tip)
  for (let i = 0; i < 23; i++) {
    const b = group(internal), x0 = x - 72 + r() * 144, y0 = r(), a = r(), k = .15 + r() * .53
    orb(b, 0, 0, 0, k)
    s.on((p, t) => {
      const u = (t * .215 * (1 + a) + y0) % 1, v = y + R - (2 * R) * u
      move(b, x0 + 6 * sin(t + a * tau), v, 0, .89 + u * .19)
      fade(b, smooth((p - u) * 15) * .8 * sin(PI * u))
    })
  }
  s.on((p, t) => {
    for (const [i, e] of tideLines.entries()) {
      const d = y + R + 4 - p * (2 * R + 6), pts = []
      for (let j = 0; j <= 40; j++) {
        const tx = j * 5 + 40, ty = d + (i - 2) * 4.1 + 4.2 * sin(j * .245 + t * 2 + i * 1.7) + 1.2 * cos(j * .48 + t * 1.6 - i * .75)
        pts.push([tx, ty])
      }
      at(e, 'd', curve(pts) + 'V200H40Z')
    }
  })
  const plate = grad(s, 'plate', [[0, '#031b2e', .84], [.56, '#021526', .62], [1, '#021526', 0]], true)
  disc(g, x, y, 60, plate)
  for (const [r0, a, b, w, c] of [[74, 3.69, 4.52, 1.6, .92], [68, 3.85, 4.33, .66, .65], [75, .18, 1.27, .9, .86], [76, 2.5, 3.09, .8, .56]]) line(g, arc(x, y, r0, r0, a, b), '#dcffff', w, c)
  for (const [x0, y0, d] of [[52, 62, .72], [67, 42, .24], [221, 161, .48], [210, 171, .23], [81, 162, .85], [182, 53, .55]]) orb(h, x0, y0, 0, d)
}

function currents(s) {
  const { r, layer: g, front: h } = s, { orb, stream } = bubbles(s)
  stream(17, 83, () => [8 + 470 * r(), 90 + 45 * r(), .15 + r() * .42, .45])
  const track = 'M15 84 Q73 17 146 61 T280 62 T462 47'
  for (let j = 0; j < 5; j++) {
    const d = place(g, 0, (j - 3) * 5.5)
    line(d, track, j % 2 ? '#8fdcf3' : '#57f7ea', j === 3 ? 1 : .65, j === 3 ? .36 : .21)
    if (j % 2) {
      const gl = line(d, track, '#bef1ff', 1.1, .63, { 'stroke-dasharray': '11 127' })
      s.on((p, t) => at(gl, 'stroke-dashoffset', fmt(-13 * t - j * 60)))
    }
  }
  const color = grad(s, 'biolum', [[0, '#7deaff'], [.3, '#71baff'], [.61, '#5cf6e3'], [1, '#cffeef']])
  const pen = drawPath(s, g, track, color, 1.75, 1)
  const van = group(h)
  disc(van, 0, 0, 27, s.halo, .84)
  orb(van, 0, 0, 0, 1.03)
  disc(van, -1, -1, 3.56, '#d7fffb', .83)
  s.on((p, t) => {
    const [x, y] = pen.point(p)
    move(van, x, y, 0, .9 + .045 * cos(t * 2))
    fade(van, 1)
  })
  for (let j = 0; j < 10; j++) {
    const [x, y] = pen.point(j / 9)
    const a = group(g)
    orb(a, x, y, 0, j % 3 ? .38 : .6)
    const b = marker(s, g, '#d1faff', j % 3 ? 1.36 : 1.84)
    move(b, x, y)
    s.on(p => fade(b, smooth(span(p, j / 9 - .028, .04))))
  }
  for (let k = 0; k < 11; k++) {
    const d = group(h), a = r()
    orb(d, 0, 0, 0, .14 + .27 * r())
    s.on((p, t) => {
      const u = (t * .51 + a) % 1, [x, y] = pen.point(limit(p - .17 * u))
      move(d, x + sin(6 * u + k) * 6, y - u * 28 + sin(k * 2) * 5)
      fade(d, sin(u * PI) * limit(10 * p))
    })
  }
}

export { swimming, lookingUp, tide, currents }
