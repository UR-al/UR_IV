/**
 * 작업공간 대곡선 아크 레일의 기하 (순수 함수 — NavRail.vue 가 쓴다).
 *
 * 곡선은 `viewBox 0 0 244 820`, `preserveAspectRatio="none"` 인 SVG 위 2차 베지어다.
 * 조절점의 y 가 정확히 두 끝의 가운데(410)라 y(t) 가 t 에 대해 **선형**이다 —
 * 그래서 화면의 어떤 y 에서든 곡선의 x 를 바로 풀 수 있다.
 *
 * 노드는 목록(flex, space-between)이 정한 y 에 놓이므로, 설계값 t 가 아니라
 * **실제로 놓인 y** 에서 곡선 x 를 구해야 노드가 그려진 곡선 위에 앉는다(예전엔 두 끝 노드가
 * 최소값으로 눌려 곡선에서 12 px 떨어져 있었고, 링·광채가 목록 왼쪽 가장자리에 잘렸다).
 */

export const ARC_VIEW_W = 244
export const ARC_VIEW_H = 820

/**
 * 곡선 전체를 오른쪽으로 민 양. 맨 위·맨 아래 노드가 곡선 위에 있으면서도
 * 광채(노드 반지름 16 + 8)가 레일 왼쪽 끝 안에 들어오도록 모양은 그대로 두고 평행이동만 한다.
 */
export const ARC_SHIFT_X = 16
export const ARC_X0 = -14 + ARC_SHIFT_X
export const ARC_CX = 108 + ARC_SHIFT_X
export const ARC_X2 = -14 + ARC_SHIFT_X
export const ARC_Y0 = -10
export const ARC_CY = 410
export const ARC_Y2 = 830

export const GRAND_ARC_PATH = `M${ARC_X0},${ARC_Y0} Q${ARC_CX},${ARC_CY} ${ARC_X2},${ARC_Y2}`
export const GRAND_ARC_INNER_PATH = `M${ARC_X0 - 8},${ARC_Y0} Q${ARC_CX - 10},${ARC_CY} ${ARC_X2 - 8},${ARC_Y2}`

/** 설계상 노드 위치(t) — 실측 전 첫 프레임의 어림값과 활성 광채 기본 위치에만 쓴다. */
export const ARC_NODE_TS = [0.13, 0.255, 0.38, 0.505, 0.63, 0.755, 0.875] as const

/** .arc-node(32px) 반지름 + .arc-halo 의 inset:-8px — 노드 중심이 클립 가장자리에서 이만큼은 떨어져야 안 잘린다. */
export const ARC_HALO_RADIUS = 16 + 8

/** 레일(아크 모드) 왼쪽 패딩 — 목록 내용 상자의 왼쪽 끝이 레일 왼쪽에서 이만큼 들어와 있다. */
export const ARC_CONTENT_INSET = 14

export function quadArcX(t: number): number {
  const mt = 1 - t
  return mt * mt * ARC_X0 + 2 * mt * t * ARC_CX + t * t * ARC_X2
}

/** viewBox 좌표의 y 에서 곡선 매개변수 t (y 가 t 에 선형이라 정확하다). */
export function arcTAtViewY(viewY: number): number {
  return (viewY - ARC_Y0) / (ARC_Y2 - ARC_Y0)
}

export function arcViewXAtViewY(viewY: number): number {
  return quadArcX(arcTAtViewY(viewY))
}

export interface RectLike {
  left: number
  top: number
  width: number
  height: number
}

/** 화면 y 에서 곡선이 지나는 화면 x. svgRect 는 .rail-grand-arc 의 화면 사각형. */
export function arcScreenXAt(screenY: number, svgRect: RectLike): number {
  const sy = svgRect.height / ARC_VIEW_H
  const sx = svgRect.width / ARC_VIEW_W
  const viewY = sy > 0 ? (screenY - svgRect.top) / sy : 0
  return svgRect.left + arcViewXAtViewY(viewY) * sx
}

/** 화면 좌표 → viewBox 좌표 (활성 광채 원을 실제 노드 자리에 그릴 때). */
export function screenToArcView(screenX: number, screenY: number, svgRect: RectLike): { x: number; y: number } {
  const sx = svgRect.width / ARC_VIEW_W || 1
  const sy = svgRect.height / ARC_VIEW_H || 1
  return { x: (screenX - svgRect.left) / sx, y: (screenY - svgRect.top) / sy }
}

/**
 * 노드 하나의 가로 이동량(px, .arc-slot 의 translateX). 노드 중심 = contentLeft + 이동량.
 * - 곡선 위가 기본이다.
 * - 곡선이 클립 가장자리에 너무 붙는 비정상 높이(목록이 스크롤될 만큼 낮은 창)에서만
 *   광채가 안 잘리는 최소 위치로 민다.
 */
export function arcNodeOffset(nodeCenterY: number, svgRect: RectLike, contentLeft: number, clipLeft: number): number {
  const onArc = arcScreenXAt(nodeCenterY, svgRect)
  const minCenter = clipLeft + ARC_HALO_RADIUS
  return Math.max(onArc, minCenter) - contentLeft
}

/** 실측 전 어림값 — 레일이 244 px 이고 목록 내용이 레일 왼쪽에서 ARC_CONTENT_INSET 만큼 들어와 있을 때. */
export function estimatedArcOffset(t: number): number {
  return Math.max(ARC_HALO_RADIUS, quadArcX(t)) - ARC_CONTENT_INSET
}

/**
 * 곡선이 가장 오른쪽으로 나오는 지점(t = 0.5 — 두 끝 x 가 같아 대칭이다)의 가로 이동량.
 *
 * 하위 칩 줄(.arc-sub-drawer)의 줄바꿈 폭은 **이 값**으로 줄인다. 슬롯마다의 --arc-x 로 줄이면
 * 순환이 생긴다(12-07 실앱에서 INPAINT 칩이 진동하며 'ResizeObserver loop' 경고가 쏟아졌다):
 * --arc-x → 칩 폭 → 한 줄/두 줄 → 슬롯 높이 → space-between 재배치 → 노드 y → --arc-x …
 * 이 값은 레일 상자 크기에만 기대므로 칩 배치가 바뀌어도 변하지 않는다. 어느 노드의 이동량보다도
 * 크거나 같아서(곡선의 최댓값) 칩은 어느 자리에서든 목록 클립 안에 든다.
 */
export const ARC_PEAK_T = 0.5

export function arcPeakOffset(svgRect: RectLike, contentLeft: number): number {
  const sx = svgRect.width / ARC_VIEW_W
  return svgRect.left + quadArcX(ARC_PEAK_T) * sx - contentLeft
}

/** 실측 전 어림값 — 레일 244 px, 목록 내용이 ARC_CONTENT_INSET 만큼 들어와 있을 때(≈ 49 px). */
export const ESTIMATED_ARC_PEAK_OFFSET = quadArcX(ARC_PEAK_T) - ARC_CONTENT_INSET

export function roundPx(v: number): number {
  return Math.round(v * 10) / 10
}

/**
 * 하위 칩 줄바꿈에 쓰는 슬롯별 이동량 상한(--arc-wrap)의 여유(px).
 * 칩이 펼쳐지거나 접혀 다른 노드가 몇 px 움직여도 다음 측정 전까지 클립 안에 들도록 둔다.
 */
export const ARC_WRAP_PAD = 2

/**
 * 슬롯별 줄바꿈 상한을 갱신한다 — **커지기만 한다**(같은 레일 크기·같은 항목 구성 안에서).
 *
 * 곡선 최댓값(--arc-x-max) 하나로 모든 슬롯을 줄이면 순환은 없지만, 곡선 끝쪽 항목(T2I·TOOLS)은
 * 오른쪽에 자리가 남아도 칩이 한 줄 더 내려간다. 슬롯 자신의 실측 이동량으로 줄이면 진동한다
 * (칩 줄 수 → 슬롯 높이 → space-between → 노드 y → 이동량 → …). 그래서 실측값을 쓰되 값이
 * 줄어드는 쪽으로는 따라가지 않는다: 값이 한 방향으로만 움직이고 위로는 max(최댓값, 실측값)에서
 * 막혀 있으니 반드시 멈춘다. 멈춘 상태에서 상한 ≥ 실측 이동량이라 칩은 클립 안에 든다.
 * 레일 크기나 항목 구성이 바뀌면 호출부가 prev 를 비워 다시 좁게 시작한다.
 */
export function nextArcWrapBounds(
  prev: Readonly<Record<string, number>>,
  offsets: Readonly<Record<string, number>>,
  peak: number,
): Record<string, number> {
  const next: Record<string, number> = {}
  for (const [key, offset] of Object.entries(offsets)) {
    const want = Math.min(Math.ceil(offset + ARC_WRAP_PAD), Math.max(peak, offset))
    const old = prev[key]
    next[key] = old === undefined ? want : Math.max(old, want)
  }
  return next
}
