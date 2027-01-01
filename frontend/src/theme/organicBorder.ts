/**
 * 테마별 손그림 · 유기 윤곽선 SVG 생성기 (순수 함수).
 *
 * 각 테마의 고유 선 언어:
 *   - botanical : 19세기 식물 세밀화 펜화 감성의 이중 덩굴 줄기 + 작은 잎사귀·덩굴손
 *   - cosmos    : 손그림 이중 별실(성운 분필) 윤곽선 + 하단 작은 성광(✦) 1점
 *   - washi     : 화선지 위 세필 수묵 먹선 + 얇은 금니 보조 윤곽
 *   - ember     : 흑도자기를 금실로 이은 유기적 킨츠기 윤곽 + 하단 광택선
 *   - abyssal   : 수중 빛 굴절처럼 잔잔히 일렁이는 해류 이중 물결 윤곽
 *   - glacier   : 빙하 유리판 같은 정갈한 이중 굴절 헤어라인
 *
 * 색상은 CSS 변수(`var(--organic-stroke-1)` 등)만 참조해 하드코딩 hex 없이
 * 테마 토큰 및 라이트/다크 모드를 100% 존중한다.
 */
import type { ArtworkSurfaceId } from './artworkAssets'

export type OrganicBorderVariant = 'card' | 'panel' | 'stage' | 'compact'

function seededNoise(seed: number): number {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453
  return (x - Math.floor(x)) * 2 - 1
}

export function buildOrganicRectPath(
  w: number,
  h: number,
  radius: number,
  amp: number,
  segLen: number,
  seedBase: number,
): string {
  const pts: Array<[number, number]> = []
  const pad = 2.5
  const x0 = pad
  const y0 = pad
  const x1 = Math.max(x0 + 12, w - pad)
  const y1 = Math.max(y0 + 12, h - pad)
  const cr = Math.min(radius, (x1 - x0) * 0.25, (y1 - y0) * 0.25)

  function addEdge(
    ax: number,
    ay: number,
    bx: number,
    by: number,
    nx: number,
    ny: number,
    edgeIdx: number,
  ) {
    const dist = Math.hypot(bx - ax, by - ay)
    const steps = Math.max(3, Math.round(dist / segLen))
    for (let i = 0; i < steps; i++) {
      const t = i / steps
      const env = Math.sin(t * Math.PI)
      const n = seededNoise(seedBase + edgeIdx * 41 + i * 7.3) * amp * (0.35 + 0.65 * env)
      pts.push([ax + (bx - ax) * t + nx * n, ay + (by - ay) * t + ny * n])
    }
  }

  function addCorner(cx: number, cy: number, a0: number, a1: number, cIdx: number) {
    for (let i = 0; i < 4; i++) {
      const a = a0 + (a1 - a0) * (i / 4)
      const n = seededNoise(seedBase + 200 + cIdx * 19 + i) * amp * 0.28
      pts.push([cx + Math.cos(a) * (cr + n), cy + Math.sin(a) * (cr + n)])
    }
  }

  addEdge(x0 + cr, y0, x1 - cr, y0, 0, -1, 0)
  addCorner(x1 - cr, y0 + cr, -Math.PI / 2, 0, 0)
  addEdge(x1, y0 + cr, x1, y1 - cr, 1, 0, 1)
  addCorner(x1 - cr, y1 - cr, 0, Math.PI / 2, 1)
  addEdge(x1 - cr, y1, x0 + cr, y1, 0, 1, 2)
  addCorner(x0 + cr, y1 - cr, Math.PI / 2, Math.PI, 2)
  addEdge(x0, y1 - cr, x0, y0 + cr, -1, 0, 3)
  addCorner(x0 + cr, y0 + cr, Math.PI, Math.PI * 1.5, 3)

  let d = ''
  const n = pts.length
  for (let i = 0; i < n; i++) {
    const p0 = pts[i]
    const p1 = pts[(i + 1) % n]
    const mx = (p0[0] + p1[0]) * 0.5
    const my = (p0[1] + p1[1]) * 0.5
    if (i === 0) {
      const prev = pts[n - 1]
      d += `M${((prev[0] + p0[0]) * 0.5).toFixed(1)},${((prev[1] + p0[1]) * 0.5).toFixed(1)} `
    }
    d += `Q${p0[0].toFixed(1)},${p0[1].toFixed(1)} ${mx.toFixed(1)},${my.toFixed(1)} `
  }
  return `${d}Z`
}

export interface OrganicBorderSpec {
  primaryPath: string
  secondaryPath: string
  secondaryDash: string
  primaryWidth: number
  secondaryWidth: number
  vineLeaves: boolean
  starGlint: { x: number; y: number } | null
  emberLine: { x1: number; x2: number; y: number } | null
}

export function buildOrganicBorderSpec(
  surface: ArtworkSurfaceId,
  width: number,
  height: number,
  variant: OrganicBorderVariant = 'card',
  seed = 17,
): OrganicBorderSpec {
  const w = Math.max(40, width)
  const h = Math.max(40, height)
  const isStage = variant === 'stage'
  const isCompact = variant === 'compact'
  const r =
    surface === 'washi'
      ? 5
      : surface === 'ember'
        ? 6
        : surface === 'abyssal'
          ? (isCompact ? 11 : 15)
          : (isCompact ? 9 : 12)

  if (surface === 'botanical') {
    const amp = isStage ? 1.8 : isCompact ? 1.0 : 1.35
    return {
      primaryPath: buildOrganicRectPath(w, h, r, amp, 34, seed),
      secondaryPath: buildOrganicRectPath(w, h, r + 1, amp * 1.35, 44, seed + 17),
      secondaryDash: isStage ? '90 18 140 24' : '64 14 96 18',
      primaryWidth: 1.2,
      secondaryWidth: 0.8,
      vineLeaves: !isCompact && w >= 160 && h >= 80,
      starGlint: null,
      emberLine: null,
    }
  }

  if (surface === 'cosmos') {
    const amp = isStage ? 2.0 : isCompact ? 1.05 : 1.5
    return {
      primaryPath: buildOrganicRectPath(w, h, r, amp, 32, seed),
      secondaryPath: buildOrganicRectPath(w, h, r, amp * 0.78, 26, seed + 29),
      secondaryDash: '',
      primaryWidth: 1.25,
      secondaryWidth: 0.85,
      vineLeaves: false,
      starGlint: !isCompact ? { x: Number((w * 0.84).toFixed(1)), y: Number((h - 2.5).toFixed(1)) } : null,
      emberLine: null,
    }
  }

  if (surface === 'washi') {
    const amp = isStage ? 1.2 : isCompact ? 0.7 : 0.9
    return {
      primaryPath: buildOrganicRectPath(w, h, r, amp, 36, seed),
      secondaryPath: buildOrganicRectPath(w, h, r, amp * 1.25, 48, seed + 13),
      secondaryDash: '110 22',
      primaryWidth: 1.1,
      secondaryWidth: 0.75,
      vineLeaves: false,
      starGlint: null,
      emberLine: null,
    }
  }

  if (surface === 'ember') {
    const amp = isStage ? 1.35 : isCompact ? 0.75 : 1.0
    return {
      primaryPath: buildOrganicRectPath(w, h, r, amp, 38, seed),
      secondaryPath: buildOrganicRectPath(w, h, r, amp * 0.7, 28, seed + 19),
      secondaryDash: '',
      primaryWidth: 1.15,
      secondaryWidth: 0.8,
      vineLeaves: false,
      starGlint: null,
      emberLine: { x1: Number((w * 0.16).toFixed(1)), x2: Number((w * 0.84).toFixed(1)), y: Number((h - 2.5).toFixed(1)) },
    }
  }

  if (surface === 'abyssal') {
    const amp = isStage ? 1.9 : isCompact ? 1.0 : 1.45
    return {
      primaryPath: buildOrganicRectPath(w, h, r, amp, 42, seed),
      secondaryPath: buildOrganicRectPath(w, h, r, amp * 1.2, 52, seed + 31),
      secondaryDash: '',
      primaryWidth: 1.15,
      secondaryWidth: 0.85,
      vineLeaves: false,
      starGlint: null,
      emberLine: null,
    }
  }

  // Glacier: crisp hairline frost-glass double refraction contour
  const amp = isStage ? 0.65 : isCompact ? 0.35 : 0.45
  return {
    primaryPath: buildOrganicRectPath(w, h, r, amp, 50, seed),
    secondaryPath: buildOrganicRectPath(w, h, r, amp * 1.5, 60, seed + 11),
    secondaryDash: '',
    primaryWidth: 1.15,
    secondaryWidth: 0.85,
    vineLeaves: false,
    starGlint: null,
    emberLine: null,
  }
}
