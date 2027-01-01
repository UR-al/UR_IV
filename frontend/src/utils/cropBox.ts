/**
 * 인터랙티브 자르기 프레임 순수 기하 연산 (DOM 비의존).
 *
 * 8방향 핸들(nw/n/ne/e/se/s/sw/w)과 내부 이동(move)을 지원하고,
 * 고정 비율(1:1, 3:4, 4:3, 16:9, 9:16)과 이미지 경계 클램핑을 보장한다.
 */

export interface CropRect {
  x: number
  y: number
  w: number
  h: number
}

export type CropHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'move'

export interface CropAspectOption {
  id: string
  label: string
  ratio: number | null // width / height, null = free
}

export const CROP_ASPECT_OPTIONS: readonly CropAspectOption[] = [
  { id: 'free', label: '자유', ratio: null },
  { id: '1:1', label: '1:1', ratio: 1 },
  { id: '3:4', label: '3:4', ratio: 3 / 4 },
  { id: '4:3', label: '4:3', ratio: 4 / 3 },
  { id: '2:3', label: '2:3', ratio: 2 / 3 },
  { id: '16:9', label: '16:9', ratio: 16 / 9 },
  { id: '9:16', label: '9:16', ratio: 9 / 16 },
] as const

const MIN_CROP_PX = 16

/** 이미지 안에서 주어진 비율에 맞는 중앙 초기 크롭 사각형을 만든다. */
export function initialCropRect(imgW: number, imgH: number, ratio: number | null): CropRect {
  const w = Math.max(1, imgW)
  const h = Math.max(1, imgH)
  if (!ratio || ratio <= 0) {
    const padX = Math.round(w * 0.08)
    const padY = Math.round(h * 0.08)
    return {
      x: padX,
      y: padY,
      w: Math.max(MIN_CROP_PX, w - padX * 2),
      h: Math.max(MIN_CROP_PX, h - padY * 2),
    }
  }
  const margin = 0.88
  let cw = w * margin
  let ch = cw / ratio
  if (ch > h * margin) {
    ch = h * margin
    cw = ch * ratio
  }
  cw = Math.max(MIN_CROP_PX, Math.min(w, Math.round(cw)))
  ch = Math.max(MIN_CROP_PX, Math.min(h, Math.round(ch)))
  return {
    x: Math.max(0, Math.round((w - cw) / 2)),
    y: Math.max(0, Math.round((h - ch) / 2)),
    w: cw,
    h: ch,
  }
}

/** 현재 크롭 영역의 중심을 유지하면서 새 비율에 맞춘다. */
export function fitCropToRatio(rect: CropRect, imgW: number, imgH: number, ratio: number | null): CropRect {
  if (!ratio || ratio <= 0) return clampCropRect(rect, imgW, imgH)
  const cx = rect.x + rect.w / 2
  const cy = rect.y + rect.h / 2
  let nw = rect.w
  let nh = nw / ratio
  if (nh > imgH) {
    nh = imgH
    nw = nh * ratio
  }
  if (nw > imgW) {
    nw = imgW
    nh = nw / ratio
  }
  nw = Math.max(MIN_CROP_PX, Math.min(imgW, Math.round(nw)))
  nh = Math.max(MIN_CROP_PX, Math.min(imgH, Math.round(nh)))
  const x = Math.max(0, Math.min(imgW - nw, Math.round(cx - nw / 2)))
  const y = Math.max(0, Math.min(imgH - nh, Math.round(cy - nh / 2)))
  return { x, y, w: nw, h: nh }
}

export function clampCropRect(rect: CropRect, imgW: number, imgH: number): CropRect {
  const w = Math.max(Math.min(MIN_CROP_PX, imgW), Math.min(imgW, Math.round(rect.w)))
  const h = Math.max(Math.min(MIN_CROP_PX, imgH), Math.min(imgH, Math.round(rect.h)))
  const x = Math.max(0, Math.min(imgW - w, Math.round(rect.x)))
  const y = Math.max(0, Math.min(imgH - h, Math.round(rect.y)))
  return { x, y, w, h }
}

/** 8개 핸들 중심 좌표(이미지 픽셀). */
export function cropHandlePoints(r: CropRect): Record<Exclude<CropHandle, 'move'>, { x: number; y: number }> {
  const mx = r.x + r.w / 2
  const my = r.y + r.h / 2
  const rx = r.x + r.w
  const by = r.y + r.h
  return {
    nw: { x: r.x, y: r.y },
    n: { x: mx, y: r.y },
    ne: { x: rx, y: r.y },
    e: { x: rx, y: my },
    se: { x: rx, y: by },
    s: { x: mx, y: by },
    sw: { x: r.x, y: by },
    w: { x: r.x, y: my },
  }
}

export function hitTestCropHandle(
  r: CropRect,
  px: number,
  py: number,
  hitRadiusImgPx: number,
): CropHandle | null {
  const pts = cropHandlePoints(r)
  const order: Array<Exclude<CropHandle, 'move'>> = ['nw', 'ne', 'se', 'sw', 'n', 'e', 's', 'w']
  const r2 = hitRadiusImgPx * hitRadiusImgPx
  for (const key of order) {
    const p = pts[key]
    const dx = px - p.x
    const dy = py - p.y
    if (dx * dx + dy * dy <= r2) return key
  }
  if (px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h) return 'move'
  return null
}

/** 드래그 시작 상태(startRect)와 델타(dx, dy)로 새 크롭 사각형을 계산한다. */
export function applyCropDrag(
  start: CropRect,
  handle: CropHandle,
  dx: number,
  dy: number,
  imgW: number,
  imgH: number,
  ratio: number | null,
): CropRect {
  if (handle === 'move') {
    const x = Math.max(0, Math.min(imgW - start.w, Math.round(start.x + dx)))
    const y = Math.max(0, Math.min(imgH - start.h, Math.round(start.y + dy)))
    return { x, y, w: start.w, h: start.h }
  }

  let left = start.x
  let top = start.y
  let right = start.x + start.w
  let bottom = start.y + start.h

  const minS = Math.min(MIN_CROP_PX, imgW, imgH)
  if (handle.includes('w')) left = Math.max(0, Math.min(right - minS, start.x + dx))
  if (handle.includes('e')) right = Math.min(imgW, Math.max(left + minS, start.x + start.w + dx))
  if (handle.includes('n')) top = Math.max(0, Math.min(bottom - minS, start.y + dy))
  if (handle.includes('s')) bottom = Math.min(imgH, Math.max(top + minS, start.y + start.h + dy))

  if (!ratio || ratio <= 0) {
    return clampCropRect({ x: left, y: top, w: right - left, h: bottom - top }, imgW, imgH)
  }

  // 고정 비율 유지 — 앵커(반대쪽 모서리/변)를 고정한 채 비율 맞춤
  let w = right - left
  let h = bottom - top
  if (handle === 'n' || handle === 's') {
    w = h * ratio
    const cx = start.x + start.w / 2
    left = cx - w / 2
    right = cx + w / 2
  } else if (handle === 'e' || handle === 'w') {
    h = w / ratio
    const cy = start.y + start.h / 2
    top = cy - h / 2
    bottom = cy + h / 2
  } else {
    // 모서리 핸들: 변화량이 큰 축을 기준으로 비율 맞춤
    if (w / ratio <= h) {
      h = w / ratio
    } else {
      w = h * ratio
    }
    if (handle.includes('w')) left = right - w
    else right = left + w
    if (handle.includes('n')) top = bottom - h
    else bottom = top + h
  }

  // 경계 밖으로 나가면 비율을 지키면서 안쪽으로 축소
  if (left < 0) {
    left = 0
    w = right - left
    h = w / ratio
    if (handle.includes('n')) top = bottom - h
    else bottom = top + h
  }
  if (right > imgW) {
    right = imgW
    w = right - left
    h = w / ratio
    if (handle.includes('n')) top = bottom - h
    else bottom = top + h
  }
  if (top < 0) {
    top = 0
    h = bottom - top
    w = h * ratio
    if (handle.includes('w')) left = right - w
    else right = left + w
  }
  if (bottom > imgH) {
    bottom = imgH
    h = bottom - top
    w = h * ratio
    if (handle.includes('w')) left = right - w
    else right = left + w
  }

  return clampCropRect({ x: left, y: top, w: right - left, h: bottom - top }, imgW, imgH)
}
