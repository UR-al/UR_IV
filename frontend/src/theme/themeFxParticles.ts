/**
 * 테마별 클릭·생성 완료·알림 시그니처 이펙트 물리 엔진 (VRAM 0 · CPU 전용).
 *
 * - 유휴 시에는 rAF 를 전혀 돌리지 않고(입자 0개 → CPU 0%), 클릭이나 생성 완료가
 *   발생할 때만 짧게(~0.75~1.2s) 8~12개의 테마 고유 입자와 파동 링을 재생한다.
 * - 6개 아트워크 테마마다 완전히 다른 물리·형태를 가진다:
 *     cosmos    : 보라·은빛 4각 별가루 10개 폭발 + 성광 링
 *     botanical : 황금 반딧불 9개 완만한 부유 산개 + 포자 링
 *     abyssal   : 시안 동심원 수면 파동(리플) 2중 + 상승 기포 8개
 *     ember     : 주홍·금빛 불티 스파크 12개 상승 궤적(중력/꼬리)
 *     washi     : 갈라진 벚꽃잎 8장 + 회전 금박(金箔) 4조각 바람결 흩날림
 *     glacier   : 6각 회전 눈결정 10개 산개 + 프리즘 서리 링
 */
import type { ArtworkSurfaceId } from './artworkAssets'
import type { Canvas2DLike, RngFn } from './ambientParticles'
import { deriveAccentPalette, mixHex, resolveParticleAccent } from './particleColor'

export type FxParticleKind = 'sparkle' | 'firefly' | 'bubble' | 'spark' | 'petal' | 'gold' | 'crystal'

export interface FxParticle {
  kind: FxParticleKind
  x: number
  y: number
  vx: number
  vy: number
  gravity: number
  drag: number
  size: number
  life: number
  maxLife: number
  angle: number
  spin: number
  phase: number
  hue: string
}

export interface FxRing {
  x: number
  y: number
  radius: number
  maxRadius: number
  life: number
  maxLife: number
  lineWidth: number
  hue: string
}

export interface ThemeFxState {
  particles: FxParticle[]
  rings: FxRing[]
}

export const THEME_FX_EVENT = 'ur-theme-fx'
export const MAX_FX_PARTICLES = 120
export const MAX_FX_RINGS = 16

export interface ThemeFxEventDetail {
  kind: 'celebrate' | 'toast' | 'favorite'
  x?: number
  y?: number
}

const TWO_PI = Math.PI * 2

function range(rng: RngFn, min: number, max: number): number {
  return min + (max - min) * rng()
}

function pick<T>(rng: RngFn, items: readonly T[]): T {
  return items[Math.min(items.length - 1, Math.floor(rng() * items.length))]
}

export function createThemeFxState(): ThemeFxState {
  return { particles: [], rings: [] }
}

export function hasActiveThemeFx(state: ThemeFxState): boolean {
  return state.particles.length > 0 || state.rings.length > 0
}

function pushParticle(state: ThemeFxState, particle: FxParticle): void {
  if (state.particles.length >= MAX_FX_PARTICLES) {
    state.particles.shift()
  }
  state.particles.push(particle)
}

function pushRing(state: ThemeFxState, ring: FxRing): void {
  if (state.rings.length >= MAX_FX_RINGS) {
    state.rings.shift()
  }
  state.rings.push(ring)
}

/** 버튼·카드 클릭 지점에 테마별 고유 8~12개 입자 버스트와 파동 링을 생성한다. */
export function spawnClickBurst(
  state: ThemeFxState,
  surface: ArtworkSurfaceId,
  x: number,
  y: number,
  rng: RngFn = Math.random,
  scale = 1,
  accent?: string | null,
): void {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return
  const s = Math.max(0.6, Math.min(2, scale))
  const customAccent = resolveParticleAccent(surface, accent)

  if (surface === 'cosmos') {
    const palette = customAccent
      ? deriveAccentPalette(customAccent, 'dark', [0, -10, 14, 20], [0.06, 0, 0.16, 0.02])
      : ['#C7B3FF', '#A88BFF', '#F4EEFF', '#99B8FF']
    const count = Math.round(10 * s)
    pushRing(state, { x, y, radius: 6, maxRadius: 48 * s, life: 0, maxLife: 0.55, lineWidth: 1.5, hue: palette[0] })
    for (let i = 0; i < count; i++) {
      const theta = (TWO_PI * i) / count + range(rng, -0.25, 0.25)
      const spd = range(rng, 58, 155) * s
      pushParticle(state, {
        kind: 'sparkle',
        x,
        y,
        vx: Math.cos(theta) * spd,
        vy: Math.sin(theta) * spd,
        gravity: 8,
        drag: 2.8,
        size: range(rng, 2.8, 5.4),
        life: 0,
        maxLife: range(rng, 0.52, 0.85),
        angle: range(rng, 0, TWO_PI),
        spin: range(rng, -2.5, 2.5),
        phase: rng() * TWO_PI,
        hue: pick(rng, palette),
      })
    }
  } else if (surface === 'botanical') {
    const palette = customAccent
      ? deriveAccentPalette(customAccent, 'dark', [0, -10, 10, 24], [0.04, -0.02, 0.14, 0.02])
      : ['#F4CA64', '#E2B44C', '#FBF0B2', '#9AE2A0']
    const count = Math.round(9 * s)
    pushRing(state, { x, y, radius: 5, maxRadius: 44 * s, life: 0, maxLife: 0.65, lineWidth: 1.4, hue: palette[1] })
    for (let i = 0; i < count; i++) {
      const theta = range(rng, 0, TWO_PI)
      const spd = range(rng, 32, 96) * s
      pushParticle(state, {
        kind: 'firefly',
        x,
        y,
        vx: Math.cos(theta) * spd,
        vy: Math.sin(theta) * spd - 26,
        gravity: -22,
        drag: 2.1,
        size: range(rng, 2.0, 4.0),
        life: 0,
        maxLife: range(rng, 0.68, 1.08),
        angle: 0,
        spin: 0,
        phase: rng() * TWO_PI,
        hue: pick(rng, palette),
      })
    }
  } else if (surface === 'abyssal') {
    const palette = customAccent
      ? deriveAccentPalette(customAccent, 'dark', [0, 8, -12, 14], [0, 0.12, 0.04, 0.18])
      : ['#4ADEE8', '#9BF5FC', '#6CC2FA', '#D6FCFF']
    const count = Math.round(8 * s)
    pushRing(state, { x, y, radius: 6, maxRadius: 56 * s, life: 0, maxLife: 0.68, lineWidth: 1.6, hue: palette[0] })
    pushRing(state, { x, y, radius: 2, maxRadius: 34 * s, life: 0, maxLife: 0.48, lineWidth: 1.1, hue: palette[1] })
    for (let i = 0; i < count; i++) {
      const theta = range(rng, -Math.PI, 0)
      const spd = range(rng, 35, 95) * s
      pushParticle(state, {
        kind: 'bubble',
        x: x + range(rng, -10, 10),
        y: y + range(rng, -6, 6),
        vx: Math.cos(theta) * spd * 0.7,
        vy: Math.sin(theta) * spd - 30,
        gravity: -52,
        drag: 1.8,
        size: range(rng, 2.4, 5.8),
        life: 0,
        maxLife: range(rng, 0.65, 1.05),
        angle: 0,
        spin: 0,
        phase: rng() * TWO_PI,
        hue: pick(rng, palette),
      })
    }
  } else if (surface === 'ember') {
    const palette = customAccent
      ? deriveAccentPalette(customAccent, 'dark', [0, 12, -12, 18], [0.02, 0.1, -0.02, 0.16])
      : ['#F08B62', '#F8C55A', '#FF7648', '#FFE4A0']
    const count = Math.round(12 * s)
    pushRing(state, { x, y, radius: 4, maxRadius: 42 * s, life: 0, maxLife: 0.48, lineWidth: 1.5, hue: palette[0] })
    for (let i = 0; i < count; i++) {
      const theta = range(rng, -Math.PI * 0.92, -Math.PI * 0.08)
      const spd = range(rng, 75, 185) * s
      pushParticle(state, {
        kind: 'spark',
        x,
        y,
        vx: Math.cos(theta) * spd,
        vy: Math.sin(theta) * spd - 20,
        gravity: 165,
        drag: 1.6,
        size: range(rng, 1.8, 3.4),
        life: 0,
        maxLife: range(rng, 0.45, 0.8),
        angle: 0,
        spin: 0,
        phase: rng() * TWO_PI,
        hue: pick(rng, palette),
      })
    }
  } else if (surface === 'washi') {
    const petalPalette = customAccent
      ? deriveAccentPalette(customAccent, 'light', [0, 8, -10, 14], [0, 0.1, -0.06, 0.14])
      : ['#C24D66', '#D97B8E', '#9B324D', '#E69AA8']
    const goldPalette = customAccent
      ? [mixHex('#BA8D2C', customAccent, 0.35), mixHex('#CFA442', customAccent, 0.25), mixHex('#9E731D', customAccent, 0.4)]
      : ['#BA8D2C', '#CFA442', '#9E731D']
    const petals = Math.round(8 * s)
    const golds = Math.round(4 * s)
    pushRing(state, { x, y, radius: 5, maxRadius: 42 * s, life: 0, maxLife: 0.58, lineWidth: 1.3, hue: customAccent ? petalPalette[0] : '#BA8D2C' })
    for (let i = 0; i < petals; i++) {
      const theta = range(rng, -Math.PI * 0.95, 0.35)
      const spd = range(rng, 42, 118) * s
      pushParticle(state, {
        kind: 'petal',
        x,
        y,
        vx: Math.cos(theta) * spd + 18,
        vy: Math.sin(theta) * spd,
        gravity: 48,
        drag: 2.2,
        size: range(rng, 4.4, 7.0),
        life: 0,
        maxLife: range(rng, 0.72, 1.15),
        angle: range(rng, 0, TWO_PI),
        spin: range(rng, -4.5, 4.5),
        phase: rng() * TWO_PI,
        hue: pick(rng, petalPalette),
      })
    }
    for (let i = 0; i < golds; i++) {
      const theta = range(rng, 0, TWO_PI)
      const spd = range(rng, 30, 88) * s
      pushParticle(state, {
        kind: 'gold',
        x,
        y,
        vx: Math.cos(theta) * spd,
        vy: Math.sin(theta) * spd,
        gravity: 22,
        drag: 2.5,
        size: range(rng, 2.0, 3.4),
        life: 0,
        maxLife: range(rng, 0.58, 0.92),
        angle: range(rng, 0, TWO_PI),
        spin: range(rng, -5, 5),
        phase: rng() * TWO_PI,
        hue: pick(rng, goldPalette),
      })
    }
  } else if (surface === 'glacier') {
    const palette = customAccent
      ? deriveAccentPalette(customAccent, 'light', [0, 10, -12, -4], [-0.04, 0.04, 0.1, -0.08])
      : ['#1E5499', '#2F72C4', '#4B95E0', '#255FA6']
    const count = Math.round(10 * s)
    pushRing(state, { x, y, radius: 5, maxRadius: 50 * s, life: 0, maxLife: 0.56, lineWidth: 1.5, hue: palette[1] })
    for (let i = 0; i < count; i++) {
      const theta = (TWO_PI * i) / count + range(rng, -0.2, 0.2)
      const spd = range(rng, 48, 132) * s
      pushParticle(state, {
        kind: 'crystal',
        x,
        y,
        vx: Math.cos(theta) * spd,
        vy: Math.sin(theta) * spd,
        gravity: 24,
        drag: 2.6,
        size: range(rng, 4.0, 7.0),
        life: 0,
        maxLife: range(rng, 0.58, 0.92),
        angle: range(rng, 0, TWO_PI),
        spin: range(rng, -2.6, 2.6),
        phase: rng() * TWO_PI,
        hue: pick(rng, palette),
      })
    }
  }
}

/** 이미지 생성 완료 · 주요 알림 시 중앙 뷰포트를 가리지 않는 상단 가장자리 축하 버스트. */
export function spawnCelebrationBurst(
  state: ThemeFxState,
  surface: ArtworkSurfaceId,
  width: number,
  height: number,
  rng: RngFn = Math.random,
  accent?: string | null,
): void {
  const w = Math.max(320, width)
  const h = Math.max(240, height)
  spawnClickBurst(state, surface, w * 0.5, Math.min(86, h * 0.12), rng, 1.45, accent)
  spawnClickBurst(state, surface, w - 92, Math.min(104, h * 0.14), rng, 1.15, accent)
}

export function stepThemeFx(state: ThemeFxState, dtSec: number): void {
  const dt = Math.max(0, Math.min(0.08, Number.isFinite(dtSec) ? dtSec : 0))
  if (dt === 0) return

  for (let i = state.particles.length - 1; i >= 0; i--) {
    const p = state.particles[i]
    p.life += dt
    if (p.life >= p.maxLife) {
      state.particles.splice(i, 1)
      continue
    }
    const damp = Math.max(0, 1 - p.drag * dt)
    p.vx *= damp
    p.vy = p.vy * damp + p.gravity * dt
    p.x += p.vx * dt
    p.y += p.vy * dt
    p.angle += p.spin * dt
    p.phase += dt * 7
  }

  for (let i = state.rings.length - 1; i >= 0; i--) {
    const r = state.rings[i]
    r.life += dt
    if (r.life >= r.maxLife) {
      state.rings.splice(i, 1)
      continue
    }
    const t = r.life / Math.max(0.01, r.maxLife)
    const easeOut = 1 - Math.pow(1 - t, 3)
    r.radius = 4 + (r.maxRadius - 4) * easeOut
  }
}

export function renderThemeFx(ctx: Canvas2DLike, state: ThemeFxState, width: number, height: number): void {
  ctx.clearRect(0, 0, width, height)

  for (const r of state.rings) {
    const t = r.life / Math.max(0.01, r.maxLife)
    const alpha = Math.max(0, (1 - t) * 0.65)
    if (alpha <= 0.01) continue
    ctx.save()
    ctx.globalAlpha = alpha
    ctx.strokeStyle = r.hue
    ctx.lineWidth = Math.max(0.5, r.lineWidth * (1 - t * 0.65))
    ctx.beginPath()
    ctx.arc(r.x, r.y, r.radius, 0, TWO_PI)
    ctx.stroke()
    ctx.restore()
  }

  for (const p of state.particles) {
    const t = p.life / Math.max(0.01, p.maxLife)
    const fade = Math.max(0, 1 - t * t)
    if (fade <= 0.01) continue

    ctx.save()
    ctx.globalAlpha = fade

    if (p.kind === 'sparkle') {
      ctx.translate(p.x, p.y)
      ctx.rotate(p.angle)
      const r = p.size * (0.65 + 0.35 * (1 - t))
      ctx.fillStyle = p.hue
      ctx.beginPath()
      ctx.moveTo(0, -r)
      ctx.lineTo(r * 0.3, -r * 0.3)
      ctx.lineTo(r, 0)
      ctx.lineTo(r * 0.3, r * 0.3)
      ctx.lineTo(0, r)
      ctx.lineTo(-r * 0.3, r * 0.3)
      ctx.lineTo(-r, 0)
      ctx.lineTo(-r * 0.3, -r * 0.3)
      ctx.closePath()
      ctx.fill()
    } else if (p.kind === 'firefly') {
      const pulse = 0.65 + 0.35 * Math.sin(p.phase)
      ctx.fillStyle = p.hue
      ctx.globalAlpha = fade * 0.32 * pulse
      ctx.beginPath()
      ctx.arc(p.x, p.y, p.size * 2.5, 0, TWO_PI)
      ctx.fill()
      ctx.globalAlpha = fade * pulse
      ctx.beginPath()
      ctx.arc(p.x, p.y, p.size, 0, TWO_PI)
      ctx.fill()
    } else if (p.kind === 'bubble') {
      ctx.strokeStyle = p.hue
      ctx.lineWidth = 1.15
      ctx.beginPath()
      ctx.arc(p.x, p.y, p.size, 0, TWO_PI)
      ctx.stroke()
      ctx.strokeStyle = '#FFFFFF'
      ctx.globalAlpha = fade * 0.85
      ctx.lineWidth = 0.85
      ctx.beginPath()
      ctx.arc(p.x, p.y, p.size * 0.65, Math.PI * 1.1, Math.PI * 1.48)
      ctx.stroke()
    } else if (p.kind === 'spark') {
      ctx.strokeStyle = p.hue
      ctx.lineWidth = Math.max(1.1, p.size * 0.72)
      ctx.lineCap = 'round'
      ctx.beginPath()
      ctx.moveTo(p.x, p.y)
      ctx.lineTo(p.x - p.vx * 0.045, p.y - p.vy * 0.045)
      ctx.stroke()
      ctx.fillStyle = '#FFF6DC'
      ctx.beginPath()
      ctx.arc(p.x, p.y, p.size * 0.45, 0, TWO_PI)
      ctx.fill()
    } else if (p.kind === 'petal') {
      ctx.translate(p.x, p.y)
      ctx.rotate(p.angle)
      ctx.scale(0.55 + 0.45 * Math.abs(Math.cos(p.phase * 0.6)), 1)
      const r = p.size
      ctx.fillStyle = p.hue
      ctx.beginPath()
      ctx.moveTo(0, -r * 0.75)
      ctx.bezierCurveTo(r * 0.42, -r * 1.12, r * 0.96, -r * 0.35, r * 0.56, r * 0.48)
      ctx.bezierCurveTo(r * 0.3, r * 0.86, 0, r, 0, r)
      ctx.bezierCurveTo(0, r, -r * 0.3, r * 0.86, -r * 0.56, r * 0.48)
      ctx.bezierCurveTo(-r * 0.96, -r * 0.35, -r * 0.42, -r * 1.12, 0, -r * 0.75)
      ctx.closePath()
      ctx.fill()
    } else if (p.kind === 'gold') {
      ctx.translate(p.x, p.y)
      ctx.rotate(p.angle)
      ctx.scale(0.45 + 0.55 * Math.abs(Math.sin(p.phase)), 1)
      const r = p.size
      ctx.fillStyle = p.hue
      ctx.beginPath()
      ctx.moveTo(0, -r)
      ctx.lineTo(r * 0.8, 0)
      ctx.lineTo(0, r)
      ctx.lineTo(-r * 0.8, 0)
      ctx.closePath()
      ctx.fill()
    } else if (p.kind === 'crystal') {
      ctx.translate(p.x, p.y)
      ctx.rotate(p.angle)
      const r = p.size
      ctx.strokeStyle = p.hue
      ctx.lineWidth = 1.25
      ctx.lineCap = 'round'
      ctx.beginPath()
      for (let spoke = 0; spoke < 3; spoke++) {
        const a = (spoke * Math.PI) / 3
        const cx = Math.cos(a) * r
        const cy = Math.sin(a) * r
        ctx.moveTo(-cx, -cy)
        ctx.lineTo(cx, cy)
      }
      ctx.stroke()
    }

    ctx.restore()
  }
}

/** 앱 어디서나 테마 시그니처 이펙트(생성 완료 · 알림)를 발생시키는 경량 헬퍼. */
export function emitThemeFx(kind: ThemeFxEventDetail['kind'], x?: number, y?: number): void {
  try {
    if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function' || typeof CustomEvent !== 'function') {
      return
    }
    const detail: ThemeFxEventDetail = { kind, x, y }
    window.dispatchEvent(new CustomEvent(THEME_FX_EVENT, { detail }))
  } catch {
    /* 비브라우저 환경 무시 */
  }
}

/** 마우스와 키보드 모두 별이 켜진 지점에 한 번만 표시한다. */
export function emitFavoriteFx(target?: EventTarget | null): void {
  const el = target as HTMLElement | undefined
  if (!el?.getBoundingClientRect) return
  const box = (el.querySelector?.('svg') || el).getBoundingClientRect()
  if (box.width && box.height) emitThemeFx('favorite', box.left + box.width / 2, box.top + box.height / 2)
}
