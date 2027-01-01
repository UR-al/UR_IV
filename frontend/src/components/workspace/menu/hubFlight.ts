import { clamp, dot, gradient, group, num, random, sample, stroke, svg, trace, translate, xy } from './drawing'
import type { Point, Skin } from './layout'
import type { Box, HubDeparture } from './hubDeparture'

// The crest is already rising and the lantern already descending when light
// reaches it. The ink, twin star and leaves start at the instant of contact.
const cues = {
  cosmos:    { travel: 391, lead: 15 },
  botanical: { travel: 435, lead: 37 },
  abyssal:   { travel: 444, lead: 123 },
  ember:     { travel: 409, lead: 193 },
  washi:     { travel: 411, lead: 10 },
  glacier:   { travel: 379, lead: 298 },
}
export function entranceDelay(skin: Skin) {
  return cues[skin].travel - cues[skin].lead
}

export interface Landing {
  rail: Box
  plot: Point
  scale: number
  selected?: Point
  lamp?: Point
  stemX?: number
}

// The plot origin is the same 244px coordinate system as the menu artwork.
// A reordered or scroll-clipped scene must still meet the visible rail.
export function landingPoint(skin: Skin, target: HubDeparture['target'], { rail, plot, scale, selected, lamp, stemX }: Landing): Point {
  const at = (x: number, y: number): Point => [plot[0] + scale * x, plot[1] + scale * y]
  const base: Point = [rail.left + scale * (stemX ?? 13), rail.top + rail.height - scale * 2]
  const targets: Record<Skin, Point> = {
    cosmos: at(126, 132),
    botanical: at(219, 74),
    ember: lamp ?? at(84, 126),
    washi: base,
    abyssal: at(178, 156),
    // The summit is still 13px below y=80 at 298ms of the 530ms ridge rise.
    glacier: at(183, 93),
  }
  const point = targets[skin]
  if (skin === 'washi') return base
  if (selected && (target === 'creator' || point[1] < rail.top || point[1] > rail.top + rail.height)) {
    return selected
  }
  return [point[0], clamp(point[1], rail.top + 8, rail.top + rail.height - 8)]
}

const inks: Record<Skin, string> = {
  cosmos: '#d9ccff', botanical: '#efdb85', abyssal: '#8ae8f9',
  ember: '#ffac4f', washi: '#68382f', glacier: '#4388c6',
}
const ease = 'cubic-bezier(.35,.15,.43,.99)'
const px = (x: number, y: number) => 'translate(' + num(x) + 'px,' + num(y) + 'px)'

function ridgeLine(start: Point, end: Point, scale: number) {
  const dx = end[0] - start[0], dy = end[1] - start[1]
  const bend = Math.min(112 * scale, Math.hypot(dx, dy) * .19)
  const points = [[.24, .28, -.35], [.39, .41, .04], [.48, .48, -.17], [.69, .73, .41], [.85, .94, -.11]]
  return [start, ...points.map(([u, v, up]): Point => [start[0] + dx * u, start[1] + dy * v - bend * up]), end]
}

// Use a different gesture for each material, keeping both ends literal.
// In particular the ink turns upwards into the trunk and the reef current
// bends down before the air escapes. Nothing moves the underlying buttons.
export function flightPath(skin: Skin, start: Point, end: Point, scale: number, creator = false) {
  const [x, y] = start, [a, b] = end
  const dx = x - a, dy = y - b, bend = Math.min(112 * scale, Math.hypot(dx, dy) * .19)
  const p = (u: number, v: number, up = 0) => xy([x - dx * u, y - dy * v - up * bend])
  const first = 'M' + xy(start) + ' '
  const last = ' ' + xy(end)
  if (creator || skin === 'washi') {
    // Land from below. Even the narrow Creator row has its line of text and
    // its three section shortcuts between the card and the rail's spine.
    const gap = (skin === 'washi' ? 1 : 17) * scale
    const r = Math.min(dx * .38, 228 * scale)
    const curve = { cosmos: .56, botanical: .12, washi: .31, ember: 1.16, abyssal: -.38, glacier: .48 }[skin]
    return first + 'C' + p(.29, .06, curve) + ' ' + xy([x - dx * .45, b + gap])
      + ' ' + xy([a + r, b + gap]) + ' C' + xy([a + r * .48, b + gap])
      + ' ' + xy([a - scale, b + gap * 1.35]) + last
  }
  switch (skin) {
    case 'cosmos':
      return first + 'C' + p(.32, .06, -.28) + ' ' + p(.69, 1, 1.03) + last
    case 'botanical':
      return first + 'C' + p(.13, .01, -.22) + ' ' + p(.25, .38, .22) + ' ' + p(.45, .5, .04)
        + ' S' + p(.62, .59, -.18) + ' ' + p(.78, .81, .04) + ' Q' + p(.94, 1, .45) + last
    case 'ember':
      return first + 'C' + p(.04, .16, 1.28) + ' ' + p(.26, .54, 1.56) + ' ' + p(.51, .6, .98)
        + ' S' + p(.9, .9, 1.21) + last
    case 'abyssal':
      return first + 'C' + p(.19, .02, -.48) + ' ' + p(.41, .68, .44) + ' ' + p(.64, .72, .05)
        + ' S' + xy([a + 20 * scale, b + .84 * bend]) + last
    case 'glacier':
      return trace(ridgeLine(start, end, scale))
  }
}

type Play = (el: Element, frames: Keyframe[], start: number, duration: number, curve?: string) => void

// This temporary layer contains only the selected cover, never a copy of the
// application, editable text, controls or IDs. The SVG is sized in screen pixels.
export function playHubFlight(parent: HTMLElement, id: string, source: HubDeparture, end: Point, scale: number) {
  const { skin, card, clip, origin, viewport: [width, height] } = source
  const travel = cues[skin].travel
  const layer = document.createElement('div')
  layer.className = 'hub-flight'
  layer.dataset.skin = skin
  layer.setAttribute('aria-hidden', 'true')
  layer.inert = true
  layer.style.cssText = 'position:' + (parent === document.body ? 'fixed' : 'absolute')
    + ';inset:0;pointer-events:none;overflow:hidden;z-index:101;contain:strict'
  const animations: Animation[] = []
  const play: Play = (el, frames, delay, duration, easing = 'linear') => {
    animations.push(el.animate(frames, { id: 'hub-flight', delay, duration, easing, fill: 'both' }))
  }
  const key = inks[skin], paper = skin === 'washi' || skin === 'glacier'
  const pct = (value: number, total: number) => value * 100 / total + '%'
  const afterimage = document.createElement('div')
  const cut = [clip.top - card.top, card.left + card.width - clip.left - clip.width,
    card.top + card.height - clip.top - clip.height, clip.left - card.left]
  Object.assign(afterimage.style, {
    position: 'absolute', left: pct(card.left, width), top: pct(card.top, height),
    width: pct(card.width, width), height: pct(card.height, height), borderRadius: '12px',
    backgroundImage: source.cover, backgroundSize: 'cover', backgroundPosition: 'right center',
    backgroundColor: 'var(--bg-card)', boxShadow: 'inset 0 0 0 1px ' + key,
    clipPath: 'inset(' + cut.map((v, i) => pct(v, i % 2 ? card.width : card.height)).join(' ') + ')',
    maskImage: 'linear-gradient(104deg,#0006,#000 76%)',
  })
  layer.append(afterimage)
  play(afterimage, [{ opacity: .92 }, { opacity: .58, offset: .36 }, { opacity: 0 }], 0, 224, 'ease-out')

  const art = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  art.setAttribute('viewBox', '0 0 ' + width + ' ' + height)
  art.setAttribute('preserveAspectRatio', 'none')
  art.style.cssText = 'position:absolute;inset:0;display:block;width:100%;height:100%;overflow:hidden'
  layer.append(art)
  const defs = svg(art, 'defs')
  const halo = gradient(defs, id + '-arrival', [[0, key, .98], [.26, key, .37], [1, key, 0]], 'radialGradient')
  const sky = group(art)
  const d = flightPath(skin, origin, end, scale, source.target === 'creator')
  const guide = stroke(defs, d, 'none')
  const at = sample(guide)
  const length = guide.getTotalLength()
  const r = random(4901)
  const s = scale
  function pulse(x: number, y: number, radius: number, delay: number, duration: number, peak = .92) {
    const base = group(sky, { transform: translate(x, y) })
    const glow = dot(base, 0, 0, radius * s, halo)
    play(glow, [{ transform: 'scale(.24)', opacity: 0 }, { opacity: peak, offset: .28 },
      { transform: 'scale(1.22)', opacity: 0 }], delay, duration, 'ease-out')
  }
  function tail(color: string, thickness: number, alpha: number, span: number, offset = 0, y = 0) {
    const path = stroke(sky, d, color, thickness * s, 1, {
      'stroke-dasharray': span + ' ' + (2 + span), pathLength: 1, transform: translate(0, y * s),
    })
    // The tip and the leading edge move together. Continue the dash beyond
    // the end so the trailing edge catches up rather than hanging in place.
    play(path, [{ strokeDashoffset: String(span), easing: ease },
      { strokeDashoffset: String(span - 1), offset: travel / (travel + 135), easing: 'ease-out' },
      { strokeDashoffset: '-1' }], offset, travel + 135)
    play(path, [{ opacity: 0 }, { offset: .12, opacity: alpha }, { opacity: alpha, offset: .68 },
      { opacity: 0 }], offset, travel + 135)
  }
  // Use sampled points for both the brush tip and the drifting particles so
  // short menus, desktop zoom and left/right hub columns follow the same path.
  const route = skin === 'botanical' ? [] : Array.from({ length: 33 }, (_, i) => at(i / 32))
  function follow(node: SVGElement, delay = 0, drift = 0, phase = 0) {
    const frames = route.map(([x, y], i) => {
      const t = i / (route.length - 1)
      const lateral = Math.sin(t * Math.PI) * drift * s
      return { transform: px(x + lateral * Math.cos(t * 7 + phase), y + lateral * Math.sin(t * 5 + phase)) }
    })
    play(node, frames, delay, travel, ease)
    play(node, [{ opacity: 0 }, { opacity: 1, offset: .09 }, { opacity: 1, offset: .79 },
      { opacity: 0 }], delay, travel + 99)
  }
  function shine(p: SVGElement, size: number) {
    dot(p, 0, 0, size * 5, halo, .9)
    svg(p, 'path', { d: 'M0 -1.9 Q.12 -.16 1.34 0 Q.1 .19 0 1.9 Q-.1 .19 -1.34 0 Q-.1 -.16 0 -1.9Z',
      transform: 'scale(' + size + ')', fill: '#fffdf0' })
  }
  pulse(...origin, 47, 0, 240)
  if (skin === 'cosmos') {
    tail('#9576fc', 6, .13, .34)
    tail('#efe9ff', 1.18, .86, .28)
    tail('#c2edff', .68, .61, .38, 11, -3.6)
    tail('#b5a3ff', .63, .5, .23, 22, 4.4)
    for (let j = 0; j < 3; j++) {
      const light = group(sky)
      shine(light, [5.3, 2.2, 1.55][j] * s)
      follow(light, j * 32, j * 7, j * 2)
    }
    for (let j = 0; j < 12; j++) {
      const [x, y] = at((j + .22 + r() * .56) / 12)
      const star = group(sky, { transform: translate(x, y + (r() - .5) * 26 * s) })
      dot(star, 0, 0, (.6 + r() * .8) * s, '#e1eeff')
      play(star, [{ opacity: 0 }, { opacity: .93, offset: .25 }, { opacity: 0 }],
        65 + j * 21, 180)
    }
  } else if (skin === 'botanical') {
    tail('#1d3827', 4.1, .84, 1)
    tail('#91a267', 2.5, .94, 1)
    tail('#f4da90', .77, .96, 1, 0, -.9)
    const leaf = gradient(defs, id + '-blade', [[0, '#214132'], [.54, '#58805a'], [1, '#bdcb79']])
    const count = clamp(Math.round(length / (41 * s)), 6, 20)
    for (let j = 0; j < count; j++) {
      const t = (j + .47) / count
      const [x, y, a] = at(t)
      const side = j % 2 ? 1 : -1
      const base = group(sky, { transform: translate(x, y) + ' rotate(' + num(a + side * (28 + r() * 37))
        + ') scale(' + num((.68 + r() * .58) * s) + ')' })
      const blade = group(base)
      svg(blade, 'path', { d: 'M0 0C5 -8 14 -9 26 -4C18 -2 12 9 0 0Z', fill: leaf, stroke: '#b4c984', 'stroke-width': .53 })
      stroke(blade, 'M0 0 Q12 -1 25 -4 M7 -.8l5 -4 M12 -2l5 2', '#e2dd9b', .63, .81)
      const delay = travel * (.06 + .49 * t + .3 * t ** 4)
      play(blade, [{ transform: 'scale(.02) rotate(-27deg)' }, { transform: 'scale(1)' }], delay, 130, 'ease-out')
      play(blade, [{ opacity: 0 }, { opacity: 1, offset: .15 }, { opacity: .93, offset: .51 }, { opacity: 0 }], delay, 284)
    }
  } else if (skin === 'washi') {
    // Broken edge and a tapered, variable-width silhouette like a loaded brush.
    const left: Point[] = [], right: Point[] = []
    for (let i = 0; i <= 80; i++) {
      const t = i / 80, [x, y, angle] = at(t)
      const a = (angle + 90) * Math.PI / 180
      const w = s * (.44 + 1.96 * Math.sin(t * Math.PI) ** 1.5 + .33 * r())
      left.push([x + w * Math.cos(a), y + w * Math.sin(a)])
      right.push([x - w * Math.cos(a), y - w * Math.sin(a)])
    }
    const mask = svg(defs, 'mask', { id: id + '-dry', maskUnits: 'userSpaceOnUse', x: 0, y: 0, width, height })
    const ink = stroke(mask, d, '#fff', 17 * s, 1, { pathLength: 1, 'stroke-dasharray': '1 2' })
    play(ink, [{ strokeDashoffset: '1' }, { strokeDashoffset: '0' }], 0, travel, ease)
    svg(sky, 'path', { d: trace([...left, ...right.reverse()]) + 'Z', fill: '#4f342f', opacity: .64, mask: 'url(#' + id + '-dry)' })
    tail('#977b5b', 1.23, .63, 1, 3, 3.8)
    tail('#725240', .61, .7, .86, 7, -3.4)
    const nib = group(sky)
    dot(nib, 0, 0, 3 * s, '#49302b')
    follow(nib)
    play(sky, [{ opacity: 1 }, { opacity: 0 }], travel - 72, 222, 'ease-out')
  } else if (skin === 'ember') {
    tail('#f08134', 2, .52, .12)
    tail('#ffd18d', .82, .86, .083)
    for (let i = 0; i < 11; i++) {
      const mote = group(sky)
      const size = i ? s * (.97 + r() * 1.1) : 4.7 * s
      dot(mote, 0, 0, size * 4.3, halo, i ? .62 : .91)
      dot(mote, 0, 0, size * .71, i % 2 ? '#ff9f42' : '#ffe695')
      if (!i) svg(mote, 'path', { d: 'M0 4Q-5 -1 1 -9Q0 -5 3 -2Q5 2 0 4', fill: '#fff2b5', transform: 'scale(' + s + ')' })
      follow(mote, i * 9, i ? 12 + 27 * r() : 0, i * 1.52)
    }
  } else if (skin === 'abyssal') {
    tail('#9beaff', 1.24, .49, .46)
    tail('#6bd5de', .78, .31, .35, 14, 5.7)
    for (let i = 0; i < 9; i++) {
      const bead = group(sky)
      const radius = (i ? 2 + r() * 4.4 : 10.5) * s
      dot(bead, 0, 0, radius, halo, .52, { stroke: '#aae9ff', 'stroke-width': .88 * s })
      dot(bead, -radius * .38, -radius * .42, .2 * radius, '#edffff', .97)
      follow(bead, i * 14, i ? 17 + r() * 30 : 0, i * 2.36)
    }
    if (source.target === 't2i') {
      const rise = group(sky, { transform: translate(...end) })
      for (let i = 0; i < 3; i++) {
        const bead = dot(rise, 0, 0, (5.1 - i) * s, halo, 0, { stroke: '#ccf5ff', 'stroke-width': .75 * s })
        play(bead, [{ opacity: 0 }, { opacity: .93, transform: px((i - 1) * 11 * s, -13 * s), offset: .45 },
          { opacity: 0, transform: px(0, -38 * s) }], travel - 21 + 23 * i, 211, 'ease-out')
      }
    }
  } else {
    if (source.target === 't2i') {
      // Pick out the two snow caps along the approach, in the same light
      // and shade as the facets on the mountain behind the menu.
      const line = ridgeLine(origin, end, s)
      for (const i of [2, 4]) {
        const peak = group(sky, { transform: translate(...line[i]) + ' scale(' + s + ')' })
        svg(peak, 'path', { d: 'M0 0 L-32 21 L-12 16 L-9 20 Z', fill: '#77a7d5' })
        svg(peak, 'path', { d: 'M0 0 L-9 20 L5 12 L23 19 Z', fill: '#fff' })
        play(peak, [{ opacity: 0 }, { opacity: .74, offset: .23 }, { opacity: 0 }], i === 2 ? 154 : 222, 177)
      }
    }
    tail('#99cdf6', 7, .48, .31)
    tail('#3373aa', 1.24, .78, .52)
    tail('#fff', 1.27, 1, .51, 0, -1.8)
    const ice = group(sky)
    dot(ice, 0, 0, 17 * s, '#95caff', .42)
    shine(ice, 5.7 * s)
    follow(ice)
    for (let j = 0; j < 8; j++) {
      const [x, y] = at((j + .5) / 8)
      const flake = group(sky, { transform: translate(x, y) })
      const chip = svg(flake, 'path', { d: 'M0 -5L2 0L0 6L-2 0Z', fill: '#508fd3', stroke: '#fff', 'stroke-width': .6 })
      play(chip, [{ opacity: 0, transform: 'none' }, { opacity: .85, offset: .22 },
        { opacity: 0, transform: px((r() - .5) * 34 * s, -22 * s) + ' rotate(71deg)' }], 42 + j * 35, 215)
    }
  }
  if (!paper) pulse(...end, 36, travel - 65, 238, skin === 'ember' ? .42 : .9)
  parent.append(layer)
  function clear() {
    for (const a of animations) a.cancel()
    animations.length = 0
    layer.remove()
  }
  // Remove the cover and transient art as soon as their last accent is over.
  const timer = setTimeout(clear, travel + 272)
  return () => { clearTimeout(timer); clear() }
}
