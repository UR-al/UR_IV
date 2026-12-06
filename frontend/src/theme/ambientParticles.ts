/**
 * 초경량 2D 캔버스 배경 파티클 엔진 (VRAM 0 · CPU 전용).
 *
 * 6개 아트워크 테마마다 고유한 환경 입자를 그린다:
 *  - cosmos    : 반짝이는 미세 별빛 + 왼쪽 성간 먼지 + 간헐적 유성
 *  - botanical : 느리게 떠다니는 따뜻한 황금빛 반딧불
 *  - abyssal   : 천천히 떠오르는 시안·페리윙클 심해 발광 입자
 *  - ember     : 은은하게 피어오르는 앰버·버밀리온 불씨
 *  - washi     : 부드럽게 흩날리는 벚꽃잎 + 은은한 금박 먼지
 *  - glacier   : 유영하는 창백한 서리·프리즘 보케 링
 *
 * 순수 모듈이라 DOM 없이도 Vitest 에서 생성·스텝·경계 래핑을 직접 검증할 수 있다.
 */
import type { ArtworkSurfaceId } from './artworkAssets'

export interface AmbientParticle {
  kind: 'star' | 'dust' | 'firefly' | 'mote' | 'ember' | 'petal' | 'gold' | 'ring'
  x: number
  y: number
  vx: number
  vy: number
  size: number
  alpha: number
  baseAlpha: number
  phase: number
  speed: number
  angle: number
  spin: number
  hue: string
  secondaryHue?: string
}

export interface ShootingStar {
  active: boolean
  x: number
  y: number
  vx: number
  vy: number
  length: number
  life: number
  maxLife: number
  cooldown: number
}

export interface AmbientScene {
  surface: ArtworkSurfaceId
  width: number
  height: number
  time: number
  particles: AmbientParticle[]
  shootingStar: ShootingStar | null
}

/** 2D 렌더링에 필요한 최소 컨텍스트 표면 (테스트 목킹 용이). */
export interface Canvas2DLike {
  clearRect(x: number, y: number, w: number, h: number): void
  save(): void
  restore(): void
  beginPath(): void
  arc(x: number, y: number, r: number, start: number, end: number): void
  fill(): void
  stroke(): void
  moveTo(x: number, y: number): void
  lineTo(x: number, y: number): void
  bezierCurveTo(cp1x: number, cp1y: number, cp2x: number, cp2y: number, x: number, y: number): void
  closePath(): void
  translate(x: number, y: number): void
  rotate(angle: number): void
  scale(x: number, y: number): void
  createLinearGradient(x0: number, y0: number, x1: number, y1: number): {
    addColorStop(offset: number, color: string): void
  }
  fillStyle: string | unknown
  strokeStyle: string | unknown
  globalAlpha: number
  lineWidth: number
  lineCap: CanvasLineCap
}

export type RngFn = () => number

const TWO_PI = Math.PI * 2

function range(rng: RngFn, min: number, max: number): number {
  return min + (max - min) * rng()
}

function pick<T>(rng: RngFn, items: readonly T[]): T {
  return items[Math.min(items.length - 1, Math.floor(rng() * items.length))]
}

/** 왼쪽 가장자리(아트워크 영역)에 더 밀집된 X 좌표 생성. */
function leftBiasedX(rng: RngFn, width: number, focusWidth = 0.36): number {
  return rng() < 0.72 ? rng() * width * focusWidth : rng() * width
}

export function createAmbientScene(
  surface: ArtworkSurfaceId,
  width: number,
  height: number,
  rng: RngFn = Math.random,
): AmbientScene {
  const w = Math.max(1, width)
  const h = Math.max(1, height)
  const particles: AmbientParticle[] = []
  let shootingStar: ShootingStar | null = null

  if (surface === 'cosmos') {
    const starPalette = ['#EEF2FF', '#D5DEFF', '#F2DFAA', '#C6D4FF']
    for (let i = 0; i < 48; i++) {
      const baseAlpha = range(rng, 0.22, 0.78)
      particles.push({
        kind: 'star',
        x: rng() * w,
        y: rng() * h,
        vx: range(rng, -1.2, 1.2),
        vy: range(rng, -0.8, 0.8),
        size: range(rng, 0.6, 1.7),
        alpha: baseAlpha,
        baseAlpha,
        phase: rng() * TWO_PI,
        speed: range(rng, 0.7, 2.2),
        angle: 0,
        spin: 0,
        hue: pick(rng, starPalette),
      })
    }
    const dustPalette = ['#C8B9E8', '#E0C882', '#A8BEEF']
    for (let i = 0; i < 18; i++) {
      const baseAlpha = range(rng, 0.1, 0.32)
      particles.push({
        kind: 'dust',
        x: leftBiasedX(rng, w, 0.34),
        y: rng() * h,
        vx: range(rng, 2.5, 8),
        vy: range(rng, -4.5, 4.5),
        size: range(rng, 1.8, 4.4),
        alpha: baseAlpha,
        baseAlpha,
        phase: rng() * TWO_PI,
        speed: range(rng, 0.4, 1.1),
        angle: 0,
        spin: 0,
        hue: pick(rng, dustPalette),
      })
    }
    shootingStar = {
      active: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      length: 90,
      life: 0,
      maxLife: 0.75,
      cooldown: range(rng, 4.5, 8.5),
    }
  } else if (surface === 'botanical') {
    const fireflyPalette = ['#F4CA64', '#E6B247', '#F9DF8B']
    for (let i = 0; i < 26; i++) {
      const baseAlpha = range(rng, 0.2, 0.68)
      particles.push({
        kind: 'firefly',
        x: leftBiasedX(rng, w, 0.42),
        y: rng() * h,
        vx: range(rng, -6, 8),
        vy: range(rng, -10, -2),
        size: range(rng, 1.5, 3.6),
        alpha: baseAlpha,
        baseAlpha,
        phase: rng() * TWO_PI,
        speed: range(rng, 0.6, 1.5),
        angle: rng() * TWO_PI,
        spin: range(rng, 0.3, 0.9),
        hue: pick(rng, fireflyPalette),
      })
    }
  } else if (surface === 'abyssal') {
    const motePalette = ['#7CE8EE', '#8CA8F8', '#5AD6DF', '#B8D4FF']
    for (let i = 0; i < 32; i++) {
      const baseAlpha = range(rng, 0.16, 0.56)
      particles.push({
        kind: 'mote',
        x: leftBiasedX(rng, w, 0.38),
        y: rng() * h,
        vx: range(rng, -4, 4),
        vy: range(rng, -16, -5),
        size: range(rng, 1.4, 3.8),
        alpha: baseAlpha,
        baseAlpha,
        phase: rng() * TWO_PI,
        speed: range(rng, 0.5, 1.4),
        angle: rng() * TWO_PI,
        spin: range(rng, 0.4, 1.0),
        hue: pick(rng, motePalette),
      })
    }
  } else if (surface === 'ember') {
    const emberPalette = ['#F6B24C', '#EE7B48', '#F8CE6E', '#E8613C']
    for (let i = 0; i < 28; i++) {
      const baseAlpha = range(rng, 0.22, 0.72)
      particles.push({
        kind: 'ember',
        x: leftBiasedX(rng, w, 0.36),
        y: rng() * h,
        vx: range(rng, -5, 11),
        vy: range(rng, -24, -9),
        size: range(rng, 1.1, 2.8),
        alpha: baseAlpha,
        baseAlpha,
        phase: rng() * TWO_PI,
        speed: range(rng, 1.2, 2.8),
        angle: rng() * TWO_PI,
        spin: range(rng, 0.5, 1.4),
        hue: pick(rng, emberPalette),
      })
    }
  } else if (surface === 'washi') {
    const petalPalette = ['#D99DA4', '#E5B7BC', '#CE8E96', '#ECC4C8']
    for (let i = 0; i < 18; i++) {
      const baseAlpha = range(rng, 0.26, 0.58)
      particles.push({
        kind: 'petal',
        x: leftBiasedX(rng, w, 0.48),
        y: rng() * h,
        vx: range(rng, 8, 22),
        vy: range(rng, 12, 26),
        size: range(rng, 4.2, 7.6),
        alpha: baseAlpha,
        baseAlpha,
        phase: rng() * TWO_PI,
        speed: range(rng, 0.7, 1.6),
        angle: rng() * TWO_PI,
        spin: range(rng, -1.1, 1.1),
        hue: pick(rng, petalPalette),
      })
    }
    const goldPalette = ['#C8A046', '#D9B65B', '#B88E34']
    for (let i = 0; i < 14; i++) {
      const baseAlpha = range(rng, 0.16, 0.42)
      particles.push({
        kind: 'gold',
        x: leftBiasedX(rng, w, 0.4),
        y: rng() * h,
        vx: range(rng, 2, 9),
        vy: range(rng, 3, 10),
        size: range(rng, 1.0, 2.2),
        alpha: baseAlpha,
        baseAlpha,
        phase: rng() * TWO_PI,
        speed: range(rng, 0.9, 2.0),
        angle: rng() * TWO_PI,
        spin: range(rng, -0.8, 0.8),
        hue: pick(rng, goldPalette),
      })
    }
  } else if (surface === 'glacier') {
    const ringPalette = ['#9ABCE2', '#B7C2EA', '#8EC7E6', '#D2C8A4']
    for (let i = 0; i < 22; i++) {
      const baseAlpha = range(rng, 0.14, 0.34)
      particles.push({
        kind: 'ring',
        x: leftBiasedX(rng, w, 0.42),
        y: rng() * h,
        vx: range(rng, 2, 8),
        vy: range(rng, -9, -2.5),
        size: range(rng, 5.5, 16),
        alpha: baseAlpha,
        baseAlpha,
        phase: rng() * TWO_PI,
        speed: range(rng, 0.4, 1.0),
        angle: rng() * TWO_PI,
        spin: range(rng, -0.3, 0.3),
        hue: pick(rng, ringPalette),
        secondaryHue: pick(rng, ringPalette),
      })
    }
  }

  return { surface, width: w, height: h, time: 0, particles, shootingStar }
}

export function resizeAmbientScene(scene: AmbientScene, width: number, height: number): void {
  const nextW = Math.max(1, width)
  const nextH = Math.max(1, height)
  const sx = nextW / Math.max(1, scene.width)
  const sy = nextH / Math.max(1, scene.height)
  for (const p of scene.particles) {
    p.x *= sx
    p.y *= sy
  }
  scene.width = nextW
  scene.height = nextH
}

/** 1 프레임 물리 갱신. `dtSec` 는 큰 탭 복귀 점프를 막기 위해 최대 0.1초로 제한한다. */
export function stepAmbientScene(
  scene: AmbientScene,
  dtSec: number,
  rng: RngFn = Math.random,
): void {
  const dt = Math.max(0, Math.min(0.1, Number.isFinite(dtSec) ? dtSec : 0))
  if (dt === 0) return

  scene.time += dt
  const w = scene.width
  const h = scene.height
  const pad = 28

  for (const p of scene.particles) {
    p.phase += dt * p.speed
    p.angle += dt * p.spin

    if (p.kind === 'star') {
      p.x += p.vx * dt
      p.y += p.vy * dt
      p.alpha = p.baseAlpha * (0.42 + 0.58 * (0.5 + 0.5 * Math.sin(p.phase)))
    } else if (p.kind === 'dust') {
      p.x += p.vx * dt
      p.y += (p.vy + Math.sin(p.phase) * 3.5) * dt
      p.alpha = p.baseAlpha * (0.65 + 0.35 * Math.sin(p.phase))
    } else if (p.kind === 'firefly') {
      p.x += (p.vx + Math.sin(p.phase * 1.1 + p.angle) * 10) * dt
      p.y += (p.vy + Math.cos(p.phase * 0.85) * 6) * dt
      const pulse = 0.5 + 0.5 * Math.sin(p.phase)
      p.alpha = p.baseAlpha * (0.2 + 0.8 * pulse * pulse)
    } else if (p.kind === 'mote') {
      p.x += (p.vx + Math.sin(p.phase) * 7) * dt
      p.y += p.vy * dt
      p.alpha = p.baseAlpha * (0.55 + 0.45 * Math.sin(p.phase))
    } else if (p.kind === 'ember') {
      p.x += (p.vx + Math.sin(p.phase * 1.6) * 9) * dt
      p.y += p.vy * dt
      const heightRatio = Math.max(0, Math.min(1, p.y / h))
      const flicker = 0.65 + 0.35 * Math.sin(p.phase * 2.2)
      p.alpha = p.baseAlpha * flicker * (0.25 + 0.75 * heightRatio)
    } else if (p.kind === 'petal') {
      p.x += (p.vx + Math.sin(p.phase) * 12) * dt
      p.y += p.vy * dt
      p.alpha = p.baseAlpha * (0.78 + 0.22 * Math.cos(p.phase))
    } else if (p.kind === 'gold') {
      p.x += (p.vx + Math.cos(p.phase) * 4) * dt
      p.y += p.vy * dt
      p.alpha = p.baseAlpha * (0.4 + 0.6 * (0.5 + 0.5 * Math.sin(p.phase * 1.5)))
    } else if (p.kind === 'ring') {
      p.x += (p.vx + Math.sin(p.phase) * 5) * dt
      p.y += p.vy * dt
      p.alpha = p.baseAlpha * (0.62 + 0.38 * Math.sin(p.phase))
    }

    // 경계 래핑
    if (p.x < -pad) p.x = w + pad
    else if (p.x > w + pad) p.x = -pad
    if (p.y < -pad) {
      p.y = h + pad
      if (p.kind === 'firefly' || p.kind === 'mote' || p.kind === 'ember' || p.kind === 'ring') {
        p.x = leftBiasedX(rng, w, 0.42)
      }
    } else if (p.y > h + pad) {
      p.y = -pad
      if (p.kind === 'petal' || p.kind === 'gold') {
        p.x = leftBiasedX(rng, w, 0.5)
      }
    }
  }

  // 코스모스 유성
  const star = scene.shootingStar
  if (star) {
    if (star.active) {
      star.life += dt
      star.x += star.vx * dt
      star.y += star.vy * dt
      if (star.life >= star.maxLife || star.x > w + 120 || star.y > h + 120) {
        star.active = false
        star.cooldown = range(rng, 6.0, 12.0)
      }
    } else {
      star.cooldown -= dt
      if (star.cooldown <= 0) {
        star.active = true
        star.life = 0
        star.maxLife = range(rng, 0.55, 0.9)
        star.x = range(rng, w * 0.18, w * 0.78)
        star.y = range(rng, h * 0.05, h * 0.38)
        const speed = range(rng, 360, 520)
        const theta = range(rng, 0.28, 0.55)
        star.vx = Math.cos(theta) * speed
        star.vy = Math.sin(theta) * speed
        star.length = range(rng, 68, 125)
      }
    }
  }
}

export function renderAmbientScene(ctx: Canvas2DLike, scene: AmbientScene): void {
  ctx.clearRect(0, 0, scene.width, scene.height)

  for (const p of scene.particles) {
    if (p.alpha <= 0.01) continue
    ctx.save()

    if (p.kind === 'star') {
      ctx.globalAlpha = p.alpha
      ctx.fillStyle = p.hue
      ctx.beginPath()
      ctx.arc(p.x, p.y, p.size, 0, TWO_PI)
      ctx.fill()
      if (p.size > 1.35) {
        ctx.globalAlpha = p.alpha * 0.35
        ctx.beginPath()
        ctx.arc(p.x, p.y, p.size * 2.1, 0, TWO_PI)
        ctx.fill()
      }
    } else if (p.kind === 'dust' || p.kind === 'firefly' || p.kind === 'mote' || p.kind === 'ember') {
      // 외곽 후광
      ctx.globalAlpha = p.alpha * 0.24
      ctx.fillStyle = p.hue
      ctx.beginPath()
      ctx.arc(p.x, p.y, p.size * 2.6, 0, TWO_PI)
      ctx.fill()
      // 밝은 중심점
      ctx.globalAlpha = p.alpha
      ctx.beginPath()
      ctx.arc(p.x, p.y, p.size, 0, TWO_PI)
      ctx.fill()
    } else if (p.kind === 'petal') {
      ctx.globalAlpha = p.alpha
      ctx.fillStyle = p.hue
      ctx.translate(p.x, p.y)
      ctx.rotate(p.angle)
      const flutter = 0.55 + 0.45 * Math.abs(Math.cos(p.phase * 1.2))
      ctx.scale(flutter, 1)
      const r = p.size
      ctx.beginPath()
      ctx.moveTo(0, -r)
      ctx.bezierCurveTo(r * 0.85, -r * 0.45, r * 0.65, r * 0.75, 0, r)
      ctx.bezierCurveTo(-r * 0.65, r * 0.75, -r * 0.85, -r * 0.45, 0, -r)
      ctx.closePath()
      ctx.fill()
    } else if (p.kind === 'gold') {
      ctx.globalAlpha = p.alpha
      ctx.fillStyle = p.hue
      ctx.translate(p.x, p.y)
      ctx.rotate(p.angle)
      const r = p.size
      ctx.beginPath()
      ctx.moveTo(0, -r)
      ctx.lineTo(r * 0.8, 0)
      ctx.lineTo(0, r)
      ctx.lineTo(-r * 0.8, 0)
      ctx.closePath()
      ctx.fill()
    } else if (p.kind === 'ring') {
      ctx.globalAlpha = p.alpha
      ctx.strokeStyle = p.hue
      ctx.lineWidth = 1.15
      ctx.beginPath()
      ctx.arc(p.x, p.y, p.size, 0, TWO_PI)
      ctx.stroke()
      if (p.secondaryHue) {
        ctx.globalAlpha = p.alpha * 0.45
        ctx.strokeStyle = p.secondaryHue
        ctx.lineWidth = 0.75
        ctx.beginPath()
        ctx.arc(p.x + 1.2, p.y - 1.0, p.size * 0.86, 0, TWO_PI)
        ctx.stroke()
      }
    }

    ctx.restore()
  }

  const star = scene.shootingStar
  if (star && star.active) {
    const progress = star.life / Math.max(0.01, star.maxLife)
    const fade = Math.sin(Math.min(1, progress) * Math.PI)
    const mag = Math.hypot(star.vx, star.vy) || 1
    const tailX = star.x - (star.vx / mag) * star.length
    const tailY = star.y - (star.vy / mag) * star.length

    ctx.save()
    const grad = ctx.createLinearGradient(tailX, tailY, star.x, star.y)
    grad.addColorStop(0, 'rgba(232, 238, 255, 0)')
    grad.addColorStop(0.75, 'rgba(224, 193, 107, 0.42)')
    grad.addColorStop(1, 'rgba(255, 255, 255, 0.92)')
    ctx.globalAlpha = fade * 0.82
    ctx.strokeStyle = grad
    ctx.lineWidth = 1.4
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(tailX, tailY)
    ctx.lineTo(star.x, star.y)
    ctx.stroke()
    ctx.restore()
  }
}
