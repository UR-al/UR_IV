import {
  PI, cos, sin, hypot, tau, lerp, smooth, ease, span, fmt, xy, key,
  at, move, fade, vec, group, place, disc, fill, line, elps, arc, curve,
  polar, grad, groundWash, drawPath, pathTip, vf, rect, spanEase, vecs, cross, glint,
} from './engine.js'

function summit(s) {
  const { r, layer: g, front: h, end } = s
  const cold = grad(s, 'frost', [[0, '#deeeff', .39], [.57, '#b5d6f7', .18], [1, '#bed9f1', .46]], false, vf)
  const lowSun = grad(s, 'dawn', [[0, '#ffe4c9', .93], [.36, '#ffceaf', .47], [.64, '#fff2e2', .19], [1, '#fff0ce', 0]], true)
  const weather = rect(g, 0, 0, 768, 432, cold)
  const lightPink = elps(g, 588, 115, 421, 218, lowSun)
  const crest = group(g)
  const skyline = [[478, 187], [504, 169], [524, 171], [538, 158], [557, 143], [584, 127], [607, 103], [617, 100], [628, 90], [641, 83], [663, 61], [678, 66], [709, 78], [744, 89], [785, 91]]
  const skyPath = curve(skyline)
  const alpenglow = grad(s, 'alpenglow', [[0, '#ffd9a9', 0], [.49, '#ffcb9e', .51], [.68, '#ffb576', .89], [1, '#f7d7bc', .11]])
  for (let i = 0; i < 12; i++) {
    const d = place(crest, i * .38, 1.5 * i)
    line(d, skyPath, alpenglow, 3, .26 - .019 * i)
  }
  line(crest, skyPath, '#fffaed', 1.45, .85)
  const ember = group(g)
  disc(ember, 0, 0, 63, lowSun)
  cross(s, ember, 0, 0, 76, '#fff9e0', 8, 5, .93)
  const cirrus = group(g)
  const scud = grad(s, 'cloud', [[0, '#f7fbff', .96], [.42, '#ecf6fe', .77], [.77, '#e8f3ff', .27], [1, '#ebf6ff', 0]], true)
  const cirri = vecs(19, i => {
    const x = r() * 976, y = i % 2 === 0 ? 92 + r() * 72 : r() * 213
    const cloud = elps(cirrus, 0, 0, 110 + r() * 173, 21 + r() * 68, scud, .62)
    return [cloud, x, y, 74 + r() * 386]
  })
  const sea = group(h)
  const mist = grad(s, 'inversion', [[0, '#edf6ff', 0], [.17, '#e8f2ff', .67], [.33, '#e6f2ff', .97], [.78, '#dbe8f5'], [1, '#e0eefa']], false, vf)
  const mid = grad(s, 'mid', [[0, '#e4f2ff'], [.31, '#deecfb'], [.65, '#c9deec', .67], [1, '#cddff1', 0]], true)
  const fogBank = grad(s, 'forest', [[0, '#fafdff'], [.52, '#f5f9ff', .85], [.82, '#f0f9ff', .36], [1, '#f0f7ff', 0]], true)
  rect(sea, -122, -48, 1122, 666, mist)
  const fronts = []
  for (let j = 0; j < 4; j++) {
    const hillside = group(sea)
    for (let i = 0; i < 17; i++) {
      const x = -217 + i * 81 + r() * 34, y = j * 50 + 34 + r() * 18 + 18 * cos(.016 * x + 2 * j)
      const w = 74 + r() * 94, h = 32 + r() * 54
      elps(hillside, x, y + 11, w * 1.26, h, mid, .83)
      elps(hillside, x + 24, y - 10, w, h * .77, fogBank, .85)
      elps(hillside, x - 26, y - 17, w * .57, h * .54, fogBank, .67)
    }
    fronts.push(hillside)
  }
  const blowing = group(h)
  const haze = grad(s, 'gust', [[0, '#fcffff', 0], [.35, '#ffffff'], [.62, '#e5f5ff', .6], [1, '#f0f7ff', 0]])
  const waves = vecs(16, i => {
    const y0 = r() * 410, x0 = r() * 1001, w = r() * 140 + 23
    const a = line(blowing, 'M0 0Q' + xy(w * .4, -15) + ' ' + xy(w, -16), haze, .61 + r() ** 2 * 5, .68)
    return [a, x0, y0, 1.28 * r() + .41]
  })
  const flurry = group(h)
  const ice = vecs(68, i => {
    const x = 12 + r() * 772, y = -60 + r() * 522, z = r() ** 3, k = .29 + z * 1.69
    const snow = group(flurry)
    disc(snow, 0, 0, k + .9, '#4379ad', .13)
    disc(snow, 0, 0, k, '#fff')
    return [snow, x, y, z, r() * tau]
  })
  const wind = group(h)
  for (let i = 0; i < 6; i++) {
    const y = i * 3.2 + r() * 7
    line(wind, 'M658 ' + fmt(65 + y * .36) + ' q' + xy(54, y - 12) + ' ' + xy(107, -24 + 1.4 * y), '#fff', .8 + i * .43, .81 - i * .11)
  }
  const flag = group(end), silk = group(flag)
  line(flag, 'M0 1V-39', '#143856', 2.17)
  line(flag, 'M-.55 -1V-39', '#b7d6eb', .83)
  disc(flag, 0, -39, 1.98, '#214366')
  const red = grad(s, 'cloth', [[0, '#bb2436'], [.28, '#e64c4c'], [.63, '#8b1429'], [1, '#f24f3d']])
  const cloth = fill(silk, 'M2 -38L42 -35L1 -18Z', red)
  line(silk, 'M3 -37L3 -22', '#ffddc9', .85, .8)
  s.on((p, t) => {
    const u = spanEase(p, .1, .83)
    s.model.visibility = .46 + .54 * ease(p)
    fade(weather, .99 - .84 * u)
    fade(lightPink, .98 * spanEase(p, .47, .45))
    const dawn = spanEase(p, .42, .48)
    move(ember, 618 - 32 * dawn, 135 - 78 * dawn)
    fade(ember, dawn * .91)
    fade(crest, spanEase(p, .61, .3))
    for (const [cloud, x, y, v] of cirri) move(cloud, x - v * p, y + 26 * p, -11 + 5 * sin(t * .6))
    fade(cirrus, (1 - spanEase(p, .36, .56)) * .93)
    move(sea, 0, 454 * (.47 * p + .53 * smooth(p)) + 4)
    fade(sea, .86 - .31 * p)
    fronts.forEach((n, j) => move(n, (j % 2 ? -1 : 1) * (j + 1) * 29 * p, 6 * cos(t * .91 + j), -.94))
    for (const [o, x, y, u] of waves) move(o, ((x + 185 * t * u) % 1134) - 245, y + 11 * cos(t * u))
    fade(blowing, .69 * (1 - spanEase(p, .18, .68)))
    s.model.cover = .99 * (1 - spanEase(p, .27, .51))
    s.back.style.transform = 'translateY(' + fmt(96 * p + 4) + '%) scaleX(-1) scale(1.22)'
    for (const [o, x, y, z, k] of ice) {
      move(o, ((x - (67 + 58 * z) * t + 1760) % 836) - 20, ((y + 520 + (31 + 25 * z) * t) % 520) - 41)
      fade(o, (.69 + .24 * sin(t * 2 + k)) * (1 - spanEase(p, .55, .47) * .9))
    }
    fade(wind, .56 * spanEase(p, .45, .46))
    move(wind, -8 * sin(t * 1.7), 0)
    const plant = spanEase(p, .932, .068)
    fade(flag, spanEase(p, .945, .05))
    move(flag, 663, 61 - 14 * (1 - plant), (plant - 1) * 9)
    move(silk, 0, 0, 0, .1 + .9 * plant, 1)
    at(cloth, 'd', 'M1 -38 C15 -46 19 ' + fmt(-27 + 4 * cos(t * 6)) + ' 42 ' + fmt(-35 + 4 * sin(t * 6)) + ' L33 -24 C19 ' + fmt(-19 + 4 * cos(t * 6)) + ' 16 -29 1 -18Z')
  })
}

function snowFields(s) {
  const { r, layer: g, front: h } = s
  const ice = grad(s, 'ice', [[0, '#faffff'], [.42, '#c2e2f6'], [.74, '#68b5e2'], [1, '#255d9c']], false, { x2: 1, y2: 1 })
  const azure = grad(s, 'azure', [[0, '#2a5795'], [.32, '#1880c8'], [.7, '#2062ab'], [1, '#80ccec']])
  function crag(g, x, y, R, H, opacity) {
    const base = place(g, x, y)
    fade(base, opacity)
    const points = [[-R, H], [-R * .7, .74 * H], [-.52 * R, H * .68], [-.28 * R, .33 * H], [0, 0], [.15 * R, H * .22], [.36 * R, H * .32], [.51 * R, H * .55], [R, H]]
    fill(base, curve(points) + 'Z', ice, .5)
    for (let i = 0; i < 11; i++) {
      const x1 = (i / 11 * 2 - 1) * R, x2 = x1 + R * 2 / 11
      const edge = (i < 5 ? 1 : -1) * r() * .13 * R
      fill(base, curve([[0, 0], [x1 * .67 + edge, H * .49], [x1, H], [x2, H], [x2 * .67 + edge, H * .49]]) + 'Z', i < 6 ? '#f6fcff' : i % 2 ? '#4790ca' : '#9ac4e3', i < 6 ? .48 + r() * .48 : .28 + r() * .37)
    }
    fill(base, curve([[-.28 * R, .33 * H], [0, 0], [.15 * R, H * .22], [.36 * R, H * .32], [.19 * R, .27 * H], [.1 * R, .36 * H], [0, .2 * H], [-.12 * R, .42 * H], [-.19 * R, .28 * H]]) + 'Z', '#f8feff', .93)
    line(base, curve(points), '#508ec3', .7, .84)
    line(base, curve([[0, 0], [R * .16, H * .42], [R * .36, H * .62], [R * .4, H * .87]]), '#b5dafa', 1.5, .67)
  }
  function flag(x, y, d) {
    const flag = group(h), pole = group(flag)
    line(pole, 'M0 1V-24', '#153d66', 1.5, .97)
    disc(pole, 0, -24, 1.36, '#214669')
    const silk = group(pole)
    fill(silk, 'M.7 -23Q8 -24 11 -20T23 -18Q18 -16 13 -12 Q7 -13 1 -10Z', '#c22e43')
    fill(silk, 'M10 -20Q13 -17 23 -18L13 -12 Q13 -16 10 -20Z', '#98192c')
    line(silk, 'M1 -21Q5 -22 8 -21', '#ff998a', 1, .82)
    s.on((p, t, quiet) => {
      const u = span(p, .975, .025)
      move(flag, x, y - 10 * (1 - ease(u)), -9 * (1 - u), d)
      fade(flag, smooth(u))
      at(silk, 'transform', 'skewY(' + fmt(quiet ? 0 : 3.5 * sin(t * 4.2)) + ') scale(' + fmt(.47 + .43 * u) + ' 1)')
    })

  }
  for (let i = 0; i < 22; i++) {
    const x = r() * s.w, y = 15 + r() * (s.h - 22)
    if (!s.wide && hypot(x - 140, y - 104) < 61) continue
    const grain = group(g)
    if (i % 4 === 1) glint(grain, 0, 0, 4, '#2083b3', 18)
    else disc(grain, 0, 0, r() * 1.3 + .58, '#618bbc')
    const a = r() * 8
    s.on((p, t) => {
      move(grain, x + sin(t + a) * 5, y + 8 * cos(t + a), 8 * cos(t + a))
      fade(grain, .57 + .21 * cos(2 * t + a))
    })
  }
  return { crag, flag, azure }
}

function iceCompass(s) {
  const { layer: g, front: h } = s, { crag, flag, azure } = snowFields(s)
  const x = 140, y = 104
  const clip = vec(s.defs, 'clipPath', { id: s.id + '-contour' })
  disc(clip, x, y, 79, '#fff')
  const view = group(g, { 'clip-path': 'url(#' + s.id + '-contour)' })
  disc(view, x, y, 79, '#ebf8ff', .53)
  crag(view, 95, 141, 73, 46, .78)
  crag(view, 187, 123, 66, 60, .86)
  crag(view, 145, 137, 64, 53, .89)
  for (let i = 0; i < 60; i++) {
    const a = i / 60
    line(g, curve([polar(x, y, 87, a), polar(x, y, i % 5 ? 89.5 : 94, a)]), '#3973a2', i % 5 ? .8 : 1.36, i % 5 ? .5 : .85)
  }
  for (const [t, k] of [['N', 0], ['E', .25], ['S', .5], ['W', .75]]) {
    const [u, v] = polar(x, y, 101, k)
    const txt = vec(g, 'text', { x: u, y: v + 10, 'text-anchor': 'middle', 'font-size': 13, 'font-weight': 600, fill: key, class: 'axis' })
    txt.textContent = t
  }
  const way = arc(x, y, 81, 81, 2.42, 2.42 + tau - .006)
  line(g, way, '#6199bf', 1, .53)
  const start = 2.42, end = start + tau - .006
  drawPath(s, g, way, '#cae9f6', 6, .86)
  const pen = drawPath(s, g, way, azure, 2.09, .92)
  const needle = group(h)
  fill(needle, 'M0 -7.5L6.8 7L0 3.5L-6.8 7Z', '#185da0', .96, { stroke: '#fff', 'stroke-width': .88 })
  fill(needle, 'M0 -7.5L0 3.5L-6.8 7Z', '#468bc1')
  for (const k of [0, .2, .4, .6, .8]) {
    const [a, b] = pen.point(k)
    disc(g, a, b, 3.41, '#f1faff', 1, { stroke: '#2665a7', 'stroke-width': 1 })
    const cap = disc(g, a, b, 2.56, '#1d6ba8')
    s.on(p => fade(cap, p >= k ? 1 : 0))
  }
  s.on((p, t) => {
    const [a, b] = pen.point(p)
    move(needle, a, b, lerp(start, end, p) * 180 / PI + 180, 1.16)
    fade(needle, 1 - smooth(span(p, .966, .03)))
  })
  flag(146, 138, .92)
}

function climb(s) {
  const { layer: g, front: h } = s, { crag, flag, azure } = snowFields(s)
  const ridge = groundWash(s, g, .73, .94)
  for (const [x, y, R, H, o] of [[38, 80, 53, 38, .55], [120, 54, 85, 60, .58], [244, 32, 82, 79, .4], [385, 45, 99, 74, .63], [70, 66, 83, 54, .78], [184, 45, 85, 77, .89], [305, 54, 77, 68, .85], [423, 31, 89, 91, 1]]) crag(ridge, x, y, R, H, o)
  const d = 'M9 111 L62 92 92 98 125 69 184 45 208 67 246 85 268 81 305 54 342 75 372 61 400 55 423 31'
  line(g, d, '#fff', 4.54, .94)
  line(g, d, '#295985', 1.06, .93, { 'stroke-dasharray': '3 4' })
  const pen = drawPath(s, g, d, azure, 2.24)
  for (const k of [0, .235, .4, .62, .827]) {
    const [x, y] = pen.point(k)
    disc(h, x, y, 3.7, '#fff', .95, { stroke: '#386d99', 'stroke-width': .92 })
    const on = disc(h, x, y, 2.51, '#245684')
    s.on(p => fade(on, p >= k ? 1 : 0))
  }
  const c = group(h)
  disc(c, 0, 0, 11, s.halo, .56)
  fill(c, 'M0 -7L7 0 0 7 -7 0Z', '#1e66a4', 1, { stroke: '#fff', 'stroke-width': 1.5 })
  disc(c, 0, 0, 2.16, '#f8faff')
  pathTip(s, pen, c)
  flag(423, 31, 1.02)
}

export { summit, iceCompass, climb }
