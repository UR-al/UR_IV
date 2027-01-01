/**
 * 배경 입자(`ambientParticles`)와 클릭·축하 버스트(`themeFxParticles`)가 같이 쓰는 색 계산.
 *
 * - 사용자 강조색 덮어쓰기(`themeOverrides.accent`)를 입자 팔레트로 바꾸는 규칙이 두 엔진에서
 *   갈라지지 않도록 한곳에 둔다.
 * - 강조색이 프리셋 자기 강조색과 같으면 `null` — 각 테마의 손으로 고른 시그니처 팔레트를 그대로 쓴다.
 */
import { isValidHex, normalizeHex, relativeLuminance } from './applyTheme'
import { PRESETS } from './presets'

export type ParticleMode = 'dark' | 'light'

/** 라이트(종이) 배경 위 입자의 상대 휘도 상한 — 노랑·연두처럼 HLS 명도만으론 밝게 남는 색까지 누른다. */
export const LIGHT_PARTICLE_MAX_LUMINANCE = 0.32
/** 다크 배경 위 입자의 상대 휘도 하한 — 남색처럼 어두운 강조색도 빛나 보이게 올린다. */
export const DARK_PARTICLE_MIN_LUMINANCE = 0.22

export function hexToRgb255(hex: string): [number, number, number] {
  const h = normalizeHex(hex).slice(1)
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]
}

/** RGB(0~255) → [hue 0~1, lightness 0~1, saturation 0~1] (파이썬 colorsys 와 같은 HLS 순서). */
export function rgb255ToHls(r255: number, g255: number, b255: number): [number, number, number] {
  const r = r255 / 255
  const g = g255 / 255
  const b = b255 / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  if (max === min) return [0, l, 0]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h: number
  if (max === r) h = ((g - b) / d) % 6
  else if (max === g) h = (b - r) / d + 2
  else h = (r - g) / d + 4
  h /= 6
  if (h < 0) h += 1
  return [h, l, s]
}

function to255Hex(c: number): string {
  return Math.round(Math.max(0, Math.min(255, c))).toString(16).padStart(2, '0')
}

export function hlsToHex(h: number, l: number, s: number): string {
  const hue = ((h % 1) + 1) % 1
  const cl = Math.max(0, Math.min(1, l))
  const cs = Math.max(0, Math.min(1, s))
  if (cs === 0) return `#${to255Hex(cl * 255).repeat(3)}`.toUpperCase()
  const m2 = cl <= 0.5 ? cl * (1 + cs) : cl + cs - cl * cs
  const m1 = 2 * cl - m2
  const chan = (t: number): number => {
    const x = ((t % 1) + 1) % 1
    if (x < 1 / 6) return m1 + (m2 - m1) * 6 * x
    if (x < 0.5) return m2
    if (x < 2 / 3) return m1 + (m2 - m1) * (2 / 3 - x) * 6
    return m1
  }
  return `#${to255Hex(chan(hue + 1 / 3) * 255)}${to255Hex(chan(hue) * 255)}${to255Hex(chan(hue - 1 / 3) * 255)}`.toUpperCase()
}

/** a 와 b 를 섞는다. `weightB` 0 → a, 1 → b. */
export function mixHex(a: string, b: string, weightB: number): string {
  const t = Math.max(0, Math.min(1, weightB))
  const [ar, ag, ab] = hexToRgb255(a)
  const [br, bg, bb] = hexToRgb255(b)
  return `#${to255Hex(ar + (br - ar) * t)}${to255Hex(ag + (bg - ag) * t)}${to255Hex(ab + (bb - ab) * t)}`.toUpperCase()
}

export function rgbaHex(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb255(hex)
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha))})`
}

/**
 * 입자에 쓸 사용자 강조색. 유효하지 않거나 그 테마(프리셋) 자기 강조색과 같으면 `null`.
 * `presetOrSurface` 는 아트워크 서피스 id 여도 된다 — 아트워크 프리셋은 이름이 서피스와 같다.
 */
export function resolveParticleAccent(presetOrSurface: string, accent?: string | null): string | null {
  if (!isValidHex(accent)) return null
  const normalized = normalizeHex(accent)
  const own = PRESETS[presetOrSurface]?.accent
  if (own && isValidHex(own) && normalizeHex(own) === normalized) return null
  return normalized
}

/** 테마 상태(`getThemeState()`)에서 입자용 강조색을 꺼낸다. */
export function particleAccentFromState(state: { preset: string; overrides?: Record<string, string> | null }): string | null {
  return resolveParticleAccent(state.preset, state.overrides?.accent ?? null)
}

/**
 * 사용자 강조색에서 테마 배경 위에서 읽히는 조화 팔레트를 만든다.
 * 다크 테마는 밝게(L 0.56~0.94), 라이트 테마는 어둡게(L 0.26~0.68) 눌러 배경에 묻히지 않게 한다.
 * HLS 명도만으로는 노랑·청록이 여전히 밝으므로 마지막에 상대 휘도로 한 번 더 맞춘다.
 * 무채색에 가까운 강조색(S < 0.08)은 채도를 억지로 올리지 않는다.
 */
export function deriveAccentPalette(
  accent: string,
  mode: ParticleMode,
  hueShiftsDeg: readonly number[],
  lightOffsets: readonly number[] = [],
): string[] {
  const [r, g, b] = hexToRgb255(accent)
  const [h, l, s] = rgb255ToHls(r, g, b)
  const baseL = mode === 'dark'
    ? Math.max(0.62, Math.min(0.84, l < 0.55 ? 0.68 : l))
    : Math.max(0.34, Math.min(0.54, l > 0.62 ? 0.44 : l))
  const baseS = s < 0.08 ? s : Math.max(0.45, Math.min(0.95, s))
  const minL = mode === 'dark' ? 0.56 : 0.26
  const maxL = mode === 'dark' ? 0.94 : 0.68
  return hueShiftsDeg.map((deg, idx) => {
    const hue = h + deg / 360
    let light = Math.max(minL, Math.min(maxL, baseL + (lightOffsets[idx] ?? 0)))
    let color = hlsToHex(hue, light, baseS)
    if (mode === 'light') {
      while (relativeLuminance(color) > LIGHT_PARTICLE_MAX_LUMINANCE && light > 0.12) {
        light -= 0.02
        color = hlsToHex(hue, light, baseS)
      }
    } else {
      while (relativeLuminance(color) < DARK_PARTICLE_MIN_LUMINANCE && light < 0.94) {
        light += 0.02
        color = hlsToHex(hue, light, baseS)
      }
    }
    return color
  })
}
