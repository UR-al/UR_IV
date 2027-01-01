import { describe, expect, it } from 'vitest'
import {
  ARC_CONTENT_INSET, ARC_CX, ARC_CY, ARC_HALO_RADIUS, ARC_NODE_TS, ARC_SHIFT_X, ARC_VIEW_H, ARC_VIEW_W,
  ARC_WRAP_PAD, ARC_X0, ARC_X2, ARC_Y0, ARC_Y2, GRAND_ARC_INNER_PATH, GRAND_ARC_PATH,
  ESTIMATED_ARC_PEAK_OFFSET, arcNodeOffset, arcPeakOffset, arcScreenXAt, arcTAtViewY, arcViewXAtViewY,
  estimatedArcOffset, nextArcWrapBounds, quadArcX, screenToArcView,
} from './navRailArc'

/** 2차 베지어 한 점 (검산용 — 구현과 독립). */
function bezier(t: number): { x: number; y: number } {
  const mt = 1 - t
  return {
    x: mt * mt * ARC_X0 + 2 * mt * t * ARC_CX + t * t * ARC_X2,
    y: mt * mt * ARC_Y0 + 2 * mt * t * ARC_CY + t * t * ARC_Y2,
  }
}

describe('navRailArc geometry', () => {
  it('keeps the original curve shape, only shifted right', () => {
    expect(ARC_X0).toBe(-14 + ARC_SHIFT_X)
    expect(ARC_X2).toBe(-14 + ARC_SHIFT_X)
    expect(ARC_CX).toBe(108 + ARC_SHIFT_X)
    expect(GRAND_ARC_PATH).toBe(`M${ARC_X0},-10 Q${ARC_CX},410 ${ARC_X2},830`)
    expect(GRAND_ARC_INNER_PATH).toBe(`M${ARC_X0 - 8},-10 Q${ARC_CX - 10},410 ${ARC_X2 - 8},830`)
  })

  it('solves the curve x for any y exactly (control y is the midpoint, so y is linear in t)', () => {
    expect(ARC_CY).toBe((ARC_Y0 + ARC_Y2) / 2)
    for (const t of [0, 0.05, 0.13, 0.37, 0.5, 0.81, 0.875, 1]) {
      const p = bezier(t)
      expect(arcTAtViewY(p.y)).toBeCloseTo(t, 10)
      expect(arcViewXAtViewY(p.y)).toBeCloseTo(p.x, 10)
      expect(quadArcX(t)).toBeCloseTo(p.x, 10)
    }
  })

  it('maps screen y to the drawn curve under preserveAspectRatio="none" scaling', () => {
    const svg = { left: 100, top: 40, width: ARC_VIEW_W, height: 900 }
    const t = 0.3
    const p = bezier(t)
    const screenY = svg.top + p.y * (svg.height / ARC_VIEW_H)
    expect(arcScreenXAt(screenY, svg)).toBeCloseTo(svg.left + p.x, 8)
    // 폭이 바뀌어도 x 도 비례한다
    const wide = { ...svg, width: ARC_VIEW_W * 2 }
    expect(arcScreenXAt(screenY, wide)).toBeCloseTo(wide.left + p.x * 2, 8)
    const back = screenToArcView(svg.left + p.x, screenY, svg)
    expect(back.x).toBeCloseTo(p.x, 8)
    expect(back.y).toBeCloseTo(p.y, 8)
  })

  it('puts a node centre exactly on the curve and converts it to a slot offset', () => {
    const svg = { left: 0, top: 0, width: ARC_VIEW_W, height: 870 }
    const contentLeft = ARC_CONTENT_INSET
    const clipLeft = 0
    const p = bezier(0.5)
    const y = p.y * (svg.height / ARC_VIEW_H)
    const offset = arcNodeOffset(y, svg, contentLeft, clipLeft)
    expect(contentLeft + offset).toBeCloseTo(p.x, 8)
  })

  it('keeps the selected ring and halo of the top/bottom nodes inside the rail on a normal-height rail', () => {
    // 900 px 창의 실측 배치에서 두 끝 노드는 t≈0.113 · 0.889 에 놓인다(space-between).
    const svg = { left: 0, top: 0, width: ARC_VIEW_W, height: 870 }
    for (const t of [0.113, 0.889]) {
      const y = bezier(t).y * (svg.height / ARC_VIEW_H)
      const centre = ARC_CONTENT_INSET + arcNodeOffset(y, svg, ARC_CONTENT_INSET, 0)
      expect(centre).toBeCloseTo(bezier(t).x, 6) // 곡선 위 그대로(밀리지 않음)
      expect(centre - ARC_HALO_RADIUS).toBeGreaterThanOrEqual(0) // 광채 왼쪽 끝이 레일 안
    }
  })

  it('only pushes a node off the curve when the curve would put its halo past the clip edge', () => {
    const svg = { left: 0, top: 0, width: ARC_VIEW_W, height: 870 }
    const y = bezier(0.02).y * (svg.height / ARC_VIEW_H) // 곡선이 가장자리에 붙는 지점
    const offset = arcNodeOffset(y, svg, ARC_CONTENT_INSET, 0)
    expect(ARC_CONTENT_INSET + offset).toBe(ARC_HALO_RADIUS)
  })

  it('estimates first-frame offsets from the design t without clipping the halo', () => {
    for (const t of ARC_NODE_TS) {
      const centre = ARC_CONTENT_INSET + estimatedArcOffset(t)
      expect(centre).toBeGreaterThanOrEqual(ARC_HALO_RADIUS)
      expect(centre).toBeCloseTo(Math.max(ARC_HALO_RADIUS, quadArcX(t)), 8)
    }
  })
  it('peak offset bounds every node offset at any y and depends only on the rail box (no layout feedback)', () => {
    for (const h of [600, 720, 870, 1300]) {
      const svg = { left: 3, top: 40, width: ARC_VIEW_W - 1, height: h }
      const peak = arcPeakOffset(svg, svg.left + ARC_CONTENT_INSET)
      let maxNode = -Infinity
      for (let y = svg.top; y <= svg.top + h; y += 1) {
        maxNode = Math.max(maxNode, arcNodeOffset(y, svg, svg.left + ARC_CONTENT_INSET, svg.left))
      }
      expect(peak).toBeGreaterThanOrEqual(maxNode - 1e-9)
      expect(peak - maxNode).toBeLessThan(0.5) // 최댓값 그 자체 — 칩 폭을 쓸데없이 줄이지 않는다
    }
    expect(ESTIMATED_ARC_PEAK_OFFSET).toBeCloseTo(quadArcX(0.5) - ARC_CONTENT_INSET, 9)
    expect(Math.round(ESTIMATED_ARC_PEAK_OFFSET)).toBe(49) // CSS 폴백 var(--arc-x-max, 49px) 와 같다
  })
})

/**
 * 아크 목록의 축소 모형 — 슬롯 7개가 space-between 으로 놓이고 활성 슬롯만 칩 줄을 가진다.
 * 칩 줄은 (슬롯 폭 − 들여쓰기 − 줄바꿈 상한) 에 다 들어가면 1줄, 아니면 2줄이다.
 * 노드 y → arcNodeOffset 이라는 실제 기하를 그대로 쓴다.
 */
const SIM = {
  svg: { left: 0, top: 0, width: ARC_VIEW_W, height: 870 },
  listTop: 70,
  listHeight: 720,
  slotH: 44,
  oneLine: 19,
  twoLines: 42,
  slotW: 230 - ARC_CONTENT_INSET,
  indent: 24,
}
function simOffsets(active: number, lines: number): Record<string, number> {
  const heights = Array.from({ length: 7 }, (_, i) => SIM.slotH + (i === active ? 5 + (lines === 1 ? SIM.oneLine : SIM.twoLines) : 0))
  const gap = (SIM.listHeight - heights.reduce((a, b) => a + b, 0)) / 6
  const out: Record<string, number> = {}
  let y = SIM.listTop
  heights.forEach((h, i) => {
    out[`s${i}`] = arcNodeOffset(y + 16, SIM.svg, ARC_CONTENT_INSET, 0)
    y += h + gap
  })
  return out
}
const simLines = (chipsW: number, bound: number) => (chipsW <= SIM.slotW - SIM.indent - bound ? 1 : 2)

describe('per-slot chip wrap bound (--arc-wrap)', () => {
  const peak = arcPeakOffset(SIM.svg, ARC_CONTENT_INSET)

  it('is safe (>= the node offset) and never wider than the curve peak allows', () => {
    for (const offset of [-3, 0, 10.04, 33.3, 47.9, peak]) {
      const b = nextArcWrapBounds({}, { k: offset }, peak).k
      expect(b).toBeGreaterThanOrEqual(offset)
      expect(b).toBeLessThanOrEqual(Math.max(peak, offset))
    }
  })

  it('lets end-of-curve slots (T2I, TOOLS) use the room the curve leaves them instead of the peak', () => {
    const offsets = simOffsets(0, 1)
    const wrap = nextArcWrapBounds({}, offsets, peak)
    expect(wrap.s0).toBeLessThan(peak - 15)
    expect(wrap.s6).toBeLessThan(peak - 15)
    expect(wrap.s0).toBe(Math.ceil(offsets.s0 + ARC_WRAP_PAD))
  })

  it('only grows for the same rail size and item set', () => {
    const a = nextArcWrapBounds({}, { k: 30.2 }, peak)
    expect(nextArcWrapBounds(a, { k: 25 }, peak).k).toBe(a.k)
    expect(nextArcWrapBounds(a, { k: 35.5 }, peak).k).toBe(Math.ceil(35.5 + ARC_WRAP_PAD))
  })

  it('breaks the 12-07 chip-wrap <-> node-position loop that a per-slot --arc-x width oscillated on', () => {
    // INPAINT(활성, 3번째): 칩이 2줄이 되면 노드가 위로 올라가 곡선 안쪽(작은 x)으로 들어간다.
    const active = 2
    const x1 = simOffsets(active, 1).s2
    const x2 = simOffsets(active, 2).s2
    expect(x1).toBeGreaterThan(x2)
    // 두 상태 사이에 걸리는 칩 폭 — 1줄이면 넘치고, 2줄이면 들어간다.
    const chipsW = SIM.slotW - SIM.indent - (x1 + x2) / 2

    // 예전 방식(상한 = 자기 실측 이동량): 끝없이 뒤집힌다.
    let lines = 1
    const naive: number[] = []
    for (let i = 0; i < 8; i++) {
      lines = simLines(chipsW, simOffsets(active, lines).s2)
      naive.push(lines)
    }
    expect(new Set(naive.slice(-4)).size).toBe(2)

    // 커지기만 하는 상한: 몇 번 안에 멈추고, 멈춘 자리에서 칩이 클립 안에 든다.
    lines = 1
    let bounds: Record<string, number> = {}
    const history: string[] = []
    for (let i = 0; i < 8; i++) {
      const offsets = simOffsets(active, lines)
      bounds = nextArcWrapBounds(bounds, offsets, peak)
      lines = simLines(chipsW, bounds.s2)
      history.push(`${lines}:${bounds.s2}`)
    }
    expect(new Set(history.slice(2)).size).toBe(1)
    const settled = simOffsets(active, lines)
    for (const [k, off] of Object.entries(settled)) expect(bounds[k]).toBeGreaterThanOrEqual(off)
  })
})
