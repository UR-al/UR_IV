import { dot, group, particles, stroke, svg, trace, tracer, translate, type Scene } from './drawing'

const { max } = Math
export function ridge(scene: Scene) {
  const r = scene.random
  function facet(p: SVGElement, points: number[][], fill: string, opacity: number) {
    svg(p, 'path', { d: trace(points) + 'Z', fill, opacity })
  }
  const mountains = [
    [[-16, 167], [49, 113], [98, 145], [183, 80], [219, 115], [260, 73]],
    [[-20, 370], [33, 316], [64, 344], [134, 307], [164, 326], [220, 271], [270, 304]],
    [[-40, 537], [43, 478], [77, 496], [151, 399], [205, 464], [268, 387]],
    [[-30, 590], [69, 553], [120, 484], [173, 563], [210, 543], [260, 598]],
    [[-20, 733], [49, 673], [99, 695], [173, 614], [253, 666]]]
  for (const [i, line] of mountains.entries()) {
    // Keep the distant foothills at the bottom even if Batch is moved.
    const m = group(i === mountains.length - 1 ? scene.foothills
      : i === 0 ? scene.layers.t2i : i === 1 ? scene.layers.tools : scene.layers.batch)
    // Lift complete ridgelines from their own baseline. The lower, closer
    // ridges emerge last, without stretching the navigation or the snow.
    if (scene.entrance) {
      const foot = line[0][1] + 42
      m.style.transformOrigin = '0 ' + foot + 'px'
      scene.entrance.play(m, [
        { transform: 'scaleY(.06)', opacity: 0 },
        { opacity: .82, offset: .38 },
        { transform: 'scaleY(1)', opacity: 1 },
      ], i * 48, 530, 'cubic-bezier(.27,.43,.28,1)')
    }
    facet(m, [...line, [260, line[line.length - 1][1] + 50], [0, line[0][1] + 42]], '#7db5e4', .12)
    for (let j = 1; j < line.length - 1; j++) {
      const [x, y] = line[j], p = line[j - 1], next = line[j + 1]
      if (y > p[1] || y > next[1]) continue
      const baseY = max(p[1], next[1]) + 18
      const pts = Array.from({ length: 8 }, (_, k) => [p[0] + (next[0] - p[0]) * k / 7, baseY + r() * 18])
      for (let k = 0; k < 7; k++) {
        facet(m, [[x, y], pts[k], pts[k + 1]], k < 3 ? '#fff' : k < 5 ? '#7bafda' : '#508fc9', k < 3 ? .65 : .13 + r() * .24)
      }
      facet(m, [[x, y], [x + (next[0] - x) * .45, y + (next[1] - y) * .45], [x + 8, y + 12], [x + 5, y + 18], [x - 2, y + 8], [x - 14, y + 16]], '#fff', .94)
      stroke(m, trace([p, [x, y], next]), '#6593bd', .7, .57)
    }
    stroke(m, trace(line), '#fff', 1.16, .94)
  }
  for (const [index, p] of [
    [[10, 78], [36, 110], [84, 130], [176, 103], [226, 89]],
    [[26, 287], [64, 344], [134, 307], [202, 348], [242, 308]],
    [[24, 433], [76, 461], [151, 399], [205, 464], [120, 484], [69, 553], [173, 563], [227, 530]]].entries()) {
    const key = index === 0 ? 't2i' : index === 1 ? 'tools' : 'batch'
    const d = trace(p)
    const route = group(scene.layers[key])
    stroke(route, d, '#fff', 3, .86)
    stroke(route, d, '#245e96', 1.16, .94, { 'stroke-dasharray': '4 3' })
    tracer(scene, key, d, '#3d90d1', 1.37, 8 + r() * 3, r(), route)
    scene.entrance?.fade(route, 258 + index * 65, 225)
  }
  for (const t of scene.nodes) {
    const p = group(group(scene.layers[t.key], { transform: translate(t.x, t.y) }))
    if (scene.entrance) {
      const delay = 245 + (t.key === 't2i' ? 0 : t.key === 'tools' ? 58 : 112) + t.index * 29
      const frames = [{ opacity: 0, transform: 'translateY(12px)' }, { opacity: 1, transform: 'none' }]
      scene.entrance.play(p, frames, delay, 265)
      scene.entrance.icon(t, frames, delay, 265)
      scene.entrance.play(t.button.querySelector('.summit-flag'), [
        { opacity: 0, transform: 'translateY(-8px) rotate(10deg)' },
        { opacity: 1, transform: 'translateY(1px) rotate(-2deg)', offset: .7 },
        { opacity: 1, transform: 'none' },
      ], delay + 137, 208)
    }
    const points = [[0, -18], [18, 0], [0, 18], [-18, 0]]
    const d = trace(points) + 'Z'
    svg(p, 'path', { d, fill: '#fafdff', stroke: '#6495c0', 'stroke-width': .75, opacity: .98 })
    facet(p, [points[0], [1, -2], points[points.length - 1]], '#b3d3ec', .66)
    t.mark = stroke(p, d, '#185fa2', 1.2, 1, { transform: 'scale(1.18)' })
  }
  particles(scene, 23, (p, r, i) => {
    dot(p, 0, 0, 1 + r() * 1.4, '#8bb6dc', .83)
    dot(p, -.6, -.6, .6 + r(), '#fff', .95)
    if (i % 6 === 0) stroke(p, 'M-3 0h6M0 -3v6', '#5690bf', .61, .83)
  })
}
