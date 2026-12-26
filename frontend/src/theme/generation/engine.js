// Shared geometry, seeded details and SVG painting for the six generation themes.
const { PI, cos, sin, round, min, max, pow, hypot, atan2, abs, floor } = Math, tau = 2 * PI
const limit = (v, a = 0, b = 1) => min(b, max(a, v)), lerp = (a, b, v) => a + (b - a) * v
const smooth = x => { const t = limit(x); return t * t * (3 - 2 * t) }
const ease = x => 1 - pow(1 - limit(x), 3)
const span = (t, start, duration) => limit((t - start) / duration)
const fmt = n => round(n * 1000) / 1000
const xy = (x, y) => fmt(x) + ' ' + fmt(y)
const tr = (x, y, a = 0, s = 1, k = s) => 'translate(' + xy(x, y) + ') rotate(' + fmt(a) + ') scale(' + xy(s, k) + ')'
const roll = seed => () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296)
const dark = 'var(--matte)', light = 'var(--glint)', key = 'var(--key)'

function at(el, k, v) { const s = String(v); if (el.getAttribute(k) !== s) el.setAttribute(k, s); return el }
const move = (el, x, y, a = 0, s = 1, k = s) => at(el, 'transform', tr(x, y, a, s, k))
const fade = (el, v) => at(el, 'opacity', fmt(limit(v)))

function vec(g, name, attrs = {}) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', name)
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v))
  g.append(node); return node
}
const group = (g, attrs = {}) => vec(g, 'g', attrs)
const place = (g, x, y, a = 0, s = 1, k = s) => group(g, { transform: tr(x, y, a, s, k) })
const disc = (g, x, y, r, fill, a = 1, extra = {}) => vec(g, 'circle', { cx: fmt(x), cy: fmt(y), r: fmt(r), fill, opacity: fmt(a), ...extra })
const fill = (g, d, col, a = 1, extra = {}) => vec(g, 'path', { d, fill: col, opacity: fmt(a), ...extra })
const line = (g, d, col, w = 1, a = 1, extra = {}) => vec(g, 'path', { d, stroke: col, 'stroke-width': fmt(w), opacity: fmt(a), 'stroke-linecap': 'round', 'stroke-linejoin': 'round', ...extra })
const elps = (g, x, y, w, h, col, a = 1, extra = {}) => vec(g, 'ellipse', { cx: fmt(x), cy: fmt(y), rx: fmt(w), ry: fmt(h), fill: col, opacity: fmt(a), ...extra })
const pt = (x, y, rx, ry, a) => [x + rx * cos(a), y + ry * sin(a)]
const arc = (x, y, rx, ry, start, end) => 'M' + xy(...pt(x, y, rx, ry, start)) + 'A' + xy(rx, ry) + ' 0 ' + (abs(end - start) > PI ? 1 : 0) + ' ' + (end > start ? 1 : 0) + ' ' + xy(...pt(x, y, rx, ry, end))
const curve = points => points.map(([x, y], i) => (i ? 'L' : 'M') + xy(x, y)).join(' ')
const ring = (x, y, r) => arc(x, y, r, r, -PI / 2, PI * 1.5 - .001)
const polar = (x, y, r, t) => pt(x, y, r, r, t * tau - PI / 2)

function grad(s, name, colors, radial = false, x = {}) {
  const id = s.id + '-' + name, G = vec(s.defs, radial ? 'radialGradient' : 'linearGradient', { id, ...x })
  for (const [offset, color, op = 1] of colors) vec(G, 'stop', { offset, 'stop-color': color, 'stop-opacity': op })
  return 'url(#' + id + ')'
}

function groundWash(s, g, full, edge) {
  const mask = vec(s.defs, 'mask', { id: s.id + '-wash', maskUnits: 'userSpaceOnUse', x: 0, y: -10, width: s.w, height: s.h + 30 })
  const v = grad(s, 'melt', [[0, '#fff'], [full, '#fff'], [edge, '#fff', 0], [1, '#fff', 0]], false, { x1: 0, y1: 0, x2: 0, y2: 1 })
  const h = grad(s, 'wisp', [[0, '#fff', 0], [.12, '#fff'], [.84, '#fff'], [1, '#fff', 0]])
  vec(mask, 'rect', { x: 0, y: 0, width: s.w, height: s.h, fill: v })
  const sides = vec(s.defs, 'mask', { id: s.id + '-margin', maskUnits: 'userSpaceOnUse', x: 0, y: 0, width: s.w, height: s.h })
  vec(sides, 'rect', { x: 0, y: 0, width: s.w, height: s.h, fill: h })
  const field = group(g, { mask: 'url(#' + s.id + '-wash)' })
  return group(field, { mask: 'url(#' + s.id + '-margin)' })
}

function drawLength(path) {
  const total = path.getTotalLength() + .02
  // Only paths with moving details need samples. Cache them for subsequent frames.
  let table
  at(path, 'stroke-dasharray', xy(total, total))
  return {
    to(p) {
      const f = limit(p)
      at(path, 'stroke-dashoffset', fmt(total * (1 - f)))
      at(path, 'visibility', f < .0002 ? 'hidden' : 'visible')
    },
    point(p) {
      table ??= Array.from({ length: 151 }, (_, i) => {
        const { x, y } = path.getPointAtLength(total * i / 150)
        return [x, y]
      })
      const f = limit(p) * 150, i = min(149, floor(f)), a = table[i], b = table[i + 1]
      return [lerp(a[0], b[0], f - i), lerp(a[1], b[1], f - i), atan2(b[1] - a[1], b[0] - a[0]) * 180 / PI]
    }
  }
}

function drawPath(s, g, d, col, w = 1.4, op = 1, start = 0, length = 1) {
  const path = line(g, d, col, w, op), pen = drawLength(path)
  s.on((p) => pen.to(span(p, start, length)))
  return pen
}

function symbol(s, id, paint) {
  const name = s.id + '-' + id
  const def = group(s.defs, { id: name })
  paint(def)
  return (g, x = 0, y = 0, angle = 0, scale = 1, flop = scale) => vec(g, 'use', { href: '#' + name, transform: tr(x, y, angle, scale, flop) })
}

function marker(s, g, c = '#f6f3ff', r = 2.1) {
  const o = group(g)
  disc(o, 0, 0, 14, s.halo, .86)
  disc(o, 0, 0, r + 1, c, .35)
  disc(o, 0, 0, r, c)
  return o
}

function pathTip(s, pen, dot, timing = p => p) {
  s.on((p, t) => {
    const u = timing(p), [x, y] = pen.point(u)
    move(dot, x, y, 0, 1 + .12 * sin(4 * t))
    fade(dot, smooth(u * 18))
  })
}

function glint(g, x, y, r, col, angle = 0) {
  const k = place(g, x, y, angle, r)
  fill(k, 'M0 -1 C.07 -.2 .12 -.14 .76 0 C.13 .11 .08 .16 0 1 C-.08 .16 -.13 .11 -.76 0 C-.12 -.14 -.07 -.2 0 -1Z', col)
  return k
}

const vf = { x1: 0, y1: 0, x2: 0, y2: 1 }

function rect(g, x, y, w, h, fill, a = 1, more = {}) {
  return vec(g, 'rect', { x, y, width: w, height: h, fill, opacity: a, ...more })
}

function clipper(s, key) {
  const id = s.id + '-' + key, clip = vec(s.defs, 'clipPath', { id, clipPathUnits: 'userSpaceOnUse' })
  return { node: clip, into: g => group(g, { 'clip-path': 'url(#' + id + ')' }), css: 'url(#' + id + ')' }
}

function inkMask(s, key, x = 0, y = 0, w = 768, h = 432) {
  const id = s.id + '-' + key
  const clip = vec(s.defs, 'mask', { id, x, y, width: w, height: h, maskUnits: 'userSpaceOnUse', maskContentUnits: 'userSpaceOnUse', style: 'mask-type:alpha' })
  return { node: clip, into: g => group(g, { mask: 'url(#' + id + ')' }) }
}
const spanEase = (t, u, v) => smooth(span(t, u, v))
const vecs = (n, fn) => Array.from({ length: n }, (_, i) => fn(i))

function vignette(s, g, name, c, opacity, x = .63, y = .4) {
  const shade = grad(s, name, [[0, c, 0], [.44, c, .02], [.79, c, .29], [1, c, .92]], true, { cx: x, cy: y, r: '.76' })
  return rect(g, 0, 0, 768, 432, shade, opacity)
}

function sweep(s, g, d, c, w, a, start, len) {
  const o = line(g, d, c, w, a)
  const size = o.getTotalLength() + .2
  at(o, 'stroke-dasharray', xy(size, size))
  s.on(p => {
    const i = span(p, start, len)
    at(o, 'stroke-dashoffset', fmt(size * (1 - ease(i))))
    at(o, 'visibility', i === 0 ? 'hidden' : 'visible')
  })
  return o
}

function cross(s, g, x, y, r, col, spikes, phase, alpha) {
  const b = place(g, x, y, phase || 0)
  const lens = grad(s, 'rays' + s.r().toString(36).slice(2, 8), [[0, col, 1], [.12, col, .65], [.38, col, .16], [1, col, 0]])
  for (let j = 0; j < spikes; j++) {
    const a = j * (360 / spikes), l = r * (j % 2 ? .6 : 1)
    fill(place(b, 0, 0, a), 'M-1 -1.3 Q8 -.4 ' + xy(l, 0) + ' Q6 .38 -1 1.3Z', lens, alpha)
  }
  disc(b, 0, 0, 1.5, col, alpha)
  return b
}
// Build the SVG once. A tick only updates the attributes driven by steps or elapsed time.

function drawScene(w, svg, item) {
  svg.replaceChildren()
  const wide = item.form === 'trail', dim = item.form === 'scene' ? [768, 432] : wide ? [485, 128] : [280, 222]
  at(svg, 'viewBox', '0 0 ' + dim.join(' '))
  const s = { id: w.id, wide, svg, r: roll(20260219 + 17 * w.index + Number(wide)), w: dim[0], h: dim[1], model: w, back: w.back }
  s.defs = vec(svg, 'defs'); s.layer = group(svg); s.front = group(svg); s.end = group(svg)
  s.halo = grad(s, 'halo', [[0, light, .96], [.16, light, .54], [.46, light, .23], [1, light, 0]], true)
  const fx = []
  s.on = fn => fx.push(fn)
  item.draw(s)
  return (p, t, quiet) => { for (const fn of fx) fn(p, t, quiet) }
}

export {
  PI, cos, sin, round, min, max, pow, hypot, abs, floor, tau, limit,
  lerp, smooth, ease, span, fmt, xy, roll, dark, light, key, at, move,
  fade, vec, group, place, disc, fill, line, elps, pt, arc, curve, ring,
  polar, grad, groundWash, drawPath, symbol, marker, pathTip, vf, rect, clipper, inkMask, spanEase,
  vecs, vignette, sweep, cross, glint, drawScene,
}
