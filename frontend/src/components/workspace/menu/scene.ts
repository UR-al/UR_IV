import { dot, gradient, group, num, random, sample, stroke, svg, translate, type NodeArt, type Scene } from './drawing'
import { isCluster, placement, type Cluster, type Skin } from './layout'
import { cosmos } from './cosmos'
import { grove } from './grove'
import { medusa } from './medusa'
import { lantern } from './lantern'
import { plum } from './plum'
import { ridge } from './ridge'
import type { MenuEntrance } from './entrance'

const clusters: Cluster[] = ['t2i', 'tools', 'batch']
const illustrators = { cosmos, botanical: grove, abyssal: medusa, ember: lantern, washi: plum, glacier: ridge }
const routes: Partial<Record<Skin, string>> = {
  glacier: 'M10 0 L17 26 28 125 25 186 40 300 27 444 30 513 13 648',
  washi: 'M16 0 Q36 132 24 193 T30 373 T19 578 L13 648',
  abyssal: 'M21 0 Q34 34 20 126 T24 257 Q45 364 23 410 T21 568 Q26 622 18 648',
}

// The spine and atmospheric effects span the list, while the detailed artwork
// follows each group. A resize only moves layers without redrawing the scene.
function spine(scene: Scene) {
  const path = routes[scene.skin] || 'M17 0 C39 170 44 421 19 648'
  const axis = stroke(scene.path, path, 'var(--map-key)', .96, .53)
  const edge = stroke(scene.path, path, 'var(--accent)', 4, .1)
  if (scene.skin === 'washi' && scene.entrance) {
    scene.entrance.draw(axis, 0, 448, true)
    scene.entrance.draw(edge, 0, 448, true)
  }
  if (scene.skin === 'cosmos' || scene.skin === 'ember') {
    stroke(scene.path, path, 'var(--map-sub)', .6, .3, { transform: 'translate(-4 0)' })
  }
  // Cache the spine while detached so resizing does not interleave SVG
  // geometry reads with writing the live layer transforms.
  const at = sample(axis)
  const points = Array.from({ length: 129 }, (_, i) => at(i / 128))
  return (y: number) => {
    const index = points.findIndex(point => point[1] >= y)
    if (index <= 0) return points[index < 0 ? points.length - 1 : 0][0]
    const [x1, y1] = points[index - 1], [x2, y2] = points[index]
    return x1 + (x2 - x1) * (y - y1) / (y2 - y1)
  }
}

export function drawMenu(track: HTMLElement, art: SVGSVGElement, skin: Skin, id: string, entrance?: MenuEntrance) {
  const base = document.createElementNS('http://www.w3.org/2000/svg', 'g')
  base.setAttribute('opacity', '.94')
  const defs = svg(base, 'defs')
  const path = group(base)
  const foothills = group(base)
  const layers = { t2i: group(base), tools: group(base), batch: group(base) }
  const nodes: NodeArt[] = []
  for (const key of clusters) {
    const plot = track.querySelector<HTMLElement>('[data-menu="' + key + '"]')!
    const { points } = placement(skin, key)
    plot.querySelectorAll<HTMLButtonElement>('.map-action').forEach((button, index) => {
      const [x, y] = points[index]
      nodes.push({ key, index, button, x, y })
    })
  }
  const scene: Scene = {
    id, skin, defs, path, foothills, layers, nodes, entrance, tools: nodes.filter(n => n.key === 'tools'),
    sky: group(base), random: random(222), effects: [],
    halo: gradient(defs, id + '-light', [
      [0, 'var(--map-glow)', .7], [.24, 'var(--map-glow)', .3],
      [.54, 'var(--map-glow)', .08], [1, 'var(--map-glow)', 0],
    ], 'radialGradient'),
  }
  const xAt = spine(scene)
  illustrators[skin](scene, track)
  for (const t of nodes) {
    if (!t.mark) t.mark = dot(layers[t.key], t.x, t.y, 30, scene.halo, .72)
    t.mark.classList.add('map-glow')
    // A selection halo may be off or moving. Fade to its real opacity,
    // without overriding the orbit's transform or lighting every star.
    if (skin === 'cosmos') entrance?.play(t.mark, [{ opacity: 0 }, {}], 315, 240)
  }

  const places = group(base)
  const sections = track.querySelectorAll<HTMLElement>('.map-group')
  const marks = Array.from(sections, (section, index) => {
    const key = section.dataset.menu!
    const link = group(places)
    if (skin === 'washi') entrance?.fade(link, (1 - index / Math.max(1, sections.length - 1)) * 305)
    const line = stroke(link, '', 'var(--map-key)', .93, .52)
    const point = dot(link, 0, 0, 2.15, 'var(--map-sub)', .8, { stroke: 'var(--map-deep)', 'stroke-width': .8 })
    const selected = group(link, { class: 'map-glow', 'data-pin': key })
    dot(selected, 0, 0, 23, scene.halo, .96)
    dot(selected, 0, 0, 7, 'var(--map-deep)', .85, { stroke: 'var(--map-key)', 'stroke-width': 1.3 })
    dot(selected, 0, 0, 3.1, 'var(--map-key)')
    return { section, key, link, line, point, selected }
  })
  art.append(base)

  function layout() {
    const h = track.offsetHeight
    if (!h) return
    const scaleY = h / 648
    path.setAttribute('transform', 'scale(1 ' + scaleY + ')')
    foothills.setAttribute('transform', translate(0, h - 697))
    scene.sky.setAttribute('transform', 'scale(1 ' + scaleY + ')')
    for (const { section, key, link, line, point } of marks) {
      const row = section.parentElement!
      const paired = row.classList.contains('paired')
      const top = row.offsetTop + section.offsetTop
      let y = top + section.offsetHeight / 2
      let end = key === 'inpaint' ? 66 : key === 'creator' ? 43 : 54
      if (isCluster(key)) {
        const plot = placement(skin, key)
        const offset = top + (section.firstElementChild as HTMLElement).offsetTop - plot.top
        layers[key].setAttribute('transform', translate(0, offset))
        y = offset + plot.center[1]
        end = plot.center[0] - 28
      } else if (paired) end = section.offsetLeft
      const second = paired && key === 'inpaint'
      const x = second ? 132 : xAt(y / scaleY)
      link.setAttribute('transform', translate(x, y))
      line.setAttribute('d', !second && end > x + 4 ? 'M3 0H' + num(end - x) : '')
      point.setAttribute('opacity', second ? '0' : '.8')
    }
  }

  function opacity(node: SVGElement | undefined, value: string) {
    if (node && node.getAttribute('opacity') !== value) node.setAttribute('opacity', value)
  }
  function select(names: boolean) {
    for (const { section, selected } of marks) {
      opacity(selected, section.classList.contains('current') ? '1' : '0')
    }
    for (const t of nodes) {
      opacity(t.mark, t.button.getAttribute('aria-pressed') === 'true' ? '1' : '0')
      opacity(t.tassel, !names && t.key !== 't2i' ? '.86' : '0')
    }
  }
  const stemX = skin === 'washi' && entrance ? xAt(entrance.visibleBottom * 648) : undefined
  return { layout, select, scene, stemX, dispose: () => base.remove() }
}
