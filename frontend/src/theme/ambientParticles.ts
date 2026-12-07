/**
 * 초경량 2D 캔버스 배경 파티클 엔진 (VRAM 0 · CPU 전용).
 *
 * 6개 아트워크 테마마다 고유한 환경 현상과 입자를 그린다:
 *  - cosmos    : 반짝이는 별빛 + 4각 성광 + 인접 성좌(별자리) 선 + 성간 먼지 + 유성
 *  - botanical : 느리게 흔들리는 달빛 숲줄기(광선) + 황금빛 반딧불과 포자 잔상
 *  - abyssal   : 일렁이는 심해 커스틱 수면 파동 커튼 + 반투명 상승 기포 + 생물발광 입자
 *  - ember     : 하단 등불 열기 파동 + 꼬리를 그리며 솟아오르는 불씨 불꽃
 *  - washi     : 바람결에 흩날리는 갈라진 벚꽃잎 + 빛을 반사하는 회전 금박(金箔) 조각
 *  - glacier   : 대각선 프리즘 오로라 빛줄기 + 회전하는 6각 눈결정 + 서리 보케 링
 *
 * 순수 모듈이라 DOM 없이도 Vitest 에서 생성·스텝·경계 래핑을 직접 검증할 수 있다.
 */
import type { ArtworkSurfaceId } from './artworkAssets'

export interface AmbientParticle {
  kind: 'star' | 'dust' | 'firefly' | 'mote' | 'bubble' | 'ember' | 'petal' | 'gold' | 'ring' | 'crystal'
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
    const starPalette = ['#EEF2FF', '#D4C4FF', '#B89EFF', '#C6D8FF']
    for (let i = 0; i < 50; i++) {
      const baseAlpha = range(rng, 0.24, 0.84)
      particles.push({
        kind: 'star',
        x: rng() * w,
        y: rng() * h,
        vx: range(rng, -1.3, 1.3),
        vy: range(rng, -0.9, 0.9),
        size: range(rng, 0.65, 1.9),
        alpha: baseAlpha,
        baseAlpha,
        phase: rng() * TWO_PI,
        speed: range(rng, 0.8, 2.3),
        angle: 0,
        spin: 0,
        hue: pick(rng, starPalette),
      })
    }
    const dustPalette = ['#B89EFF', '#D5B8FF', '#9BB8F8']
    for (let i = 0; i < 18; i++) {
      const baseAlpha = range(rng, 0.11, 0.32)
      particles.push({
        kind: 'dust',
        x: leftBiasedX(rng, w, 0.36),
        y: rng() * h,
        vx: range(rng, 2.5, 8.5),
        vy: range(rng, -4.5, 4.5),
        size: range(rng, 1.8, 4.5),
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
      length: 105,
      life: 0,
      maxLife: 0.72,
      cooldown: range(rng, 2.6, 5.8),
    }
  } else if (surface === 'botanical') {
    const fireflyPalette = ['#F4CA64', '#E6B247', '#F9E498', '#B8E986']
    for (let i = 0; i < 28; i++) {
      const baseAlpha = range(rng, 0.22, 0.74)
      particles.push({
        kind: 'firefly',
        x: leftBiasedX(rng, w, 0.45),
        y: rng() * h,
        vx: range(rng, -7, 9),
        vy: range(rng, -11, -2.5),
        size: range(rng, 1.5, 3.7),
        alpha: baseAlpha,
        baseAlpha,
        phase: rng() * TWO_PI,
        speed: range(rng, 0.65, 1.65),
        angle: rng() * TWO_PI,
        spin: range(rng, 0.3, 0.9),
        hue: pick(rng, fireflyPalette),
      })
    }
  } else if (surface === 'abyssal') {
    const motePalette = ['#4ADEE8', '#8CA8F8', '#6CF0F4', '#B8D4FF']
    for (let i = 0; i < 24; i++) {
      const baseAlpha = range(rng, 0.18, 0.6)
      particles.push({
        kind: 'mote',
        x: leftBiasedX(rng, w, 0.4),
        y: rng() * h,
        vx: range(rng, -4, 4),
        vy: range(rng, -15, -5),
        size: range(rng, 1.4, 3.6),
        alpha: baseAlpha,
        baseAlpha,
        phase: rng() * TWO_PI,
        speed: range(rng, 0.55, 1.45),
        angle: rng() * TWO_PI,
        spin: range(rng, 0.4, 1.0),
        hue: pick(rng, motePalette),
      })
    }
    const bubblePalette = ['#8BF2FA', '#C2F6FF', '#6CDCE8']
    for (let i = 0; i < 14; i++) {
      const baseAlpha = range(rng, 0.18, 0.46)
      particles.push({
        kind: 'bubble',
        x: leftBiasedX(rng, w, 0.46),
        y: rng() * h,
        vx: range(rng, -3, 3),
        vy: range(rng, -24, -10),
        size: range(rng, 2.4, 7.2),
        alpha: baseAlpha,
        baseAlpha,
        phase: rng() * TWO_PI,
        speed: range(rng, 0.9, 1.9),
        angle: 0,
        spin: 0,
        hue: pick(rng, bubblePalette),
      })
    }
  } else if (surface === 'ember') {
    const emberPalette = ['#F6B24C', '#F08B62', '#F9D67A', '#E8613C']
    for (let i = 0; i < 32; i++) {
      const baseAlpha = range(rng, 0.24, 0.78)
      particles.push({
        kind: 'ember',
        x: leftBiasedX(rng, w, 0.4),
        y: rng() * h,
        vx: range(rng, -6, 13),
        vy: range(rng, -28, -10),
        size: range(rng, 1.1, 2.9),
        alpha: baseAlpha,
        baseAlpha,
        phase: rng() * TWO_PI,
        speed: range(rng, 1.3, 3.0),
        angle: rng() * TWO_PI,
        spin: range(rng, 0.5, 1.4),
        hue: pick(rng, emberPalette),
      })
    }
  } else if (surface === 'washi') {
    const petalPalette = ['#D98B98', '#E5AEB8', '#C67484', '#EEBCC5']
    for (let i = 0; i < 20; i++) {
      const baseAlpha = range(rng, 0.28, 0.62)
      particles.push({
        kind: 'petal',
        x: leftBiasedX(rng, w, 0.52),
        y: rng() * h,
        vx: range(rng, 9, 24),
        vy: range(rng, 12, 26),
        size: range(rng, 4.4, 8.0),
        alpha: baseAlpha,
        baseAlpha,
        phase: rng() * TWO_PI,
        speed: range(rng, 0.75, 1.65),
        angle: rng() * TWO_PI,
        spin: range(rng, -1.2, 1.2),
        hue: pick(rng, petalPalette),
      })
    }
    const goldPalette = ['#C8A046', '#DFBE64', '#B88E34']
    for (let i = 0; i < 16; i++) {
      const baseAlpha = range(rng, 0.2, 0.48)
      particles.push({
        kind: 'gold',
        x: leftBiasedX(rng, w, 0.45),
        y: rng() * h,
        vx: range(rng, 2.5, 10),
        vy: range(rng, 3.5, 11),
        size: range(rng, 1.2, 2.5),
        alpha: baseAlpha,
        baseAlpha,
        phase: rng() * TWO_PI,
        speed: range(rng, 0.95, 2.2),
        angle: rng() * TWO_PI,
        spin: range(rng, -1.1, 1.1),
        hue: pick(rng, goldPalette),
      })
    }
  } else if (surface === 'glacier') {
    const ringPalette = ['#7BAEE8', '#A5BAE8', '#68B8E0', '#9DC4EE']
    for (let i = 0; i < 14; i++) {
      const baseAlpha = range(rng, 0.14, 0.34)
      particles.push({
        kind: 'ring',
        x: leftBiasedX(rng, w, 0.44),
        y: rng() * h,
        vx: range(rng, 2, 8),
        vy: range(rng, -9, -2.5),
        size: range(rng, 5.5, 15.5),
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
    const crystalPalette = ['#4E8AD2', '#6DA8E6', '#83C2EC', '#3D74BC']
    for (let i = 0; i < 14; i++) {
      const baseAlpha = range(rng, 0.18, 0.46)
      particles.push({
        kind: 'crystal',
        x: leftBiasedX(rng, w, 0.5),
        y: rng() * h,
        vx: range(rng, -4, 9),
        vy: range(rng, 6, 16),
        size: range(rng, 3.8, 7.6),
        alpha: baseAlpha,
        baseAlpha,
        phase: rng() * TWO_PI,
        speed: range(rng, 0.55, 1.25),
        angle: rng() * TWO_PI,
        spin: range(rng, -0.55, 0.55),
        hue: pick(rng, crystalPalette),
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
  const breeze = scene.surface === 'washi' ? Math.sin(scene.time * 0.55) * 9 : 0

  for (const p of scene.particles) {
    p.phase += dt * p.speed
    p.angle += dt * p.spin

    if (p.kind === 'star') {
      p.x += p.vx * dt
      p.y += p.vy * dt
      p.alpha = p.baseAlpha * (0.4 + 0.6 * (0.5 + 0.5 * Math.sin(p.phase)))
    } else if (p.kind === 'dust') {
      p.x += p.vx * dt
      p.y += (p.vy + Math.sin(p.phase) * 3.5) * dt
      p.alpha = p.baseAlpha * (0.65 + 0.35 * Math.sin(p.phase))
    } else if (p.kind === 'firefly') {
      p.x += (p.vx + Math.sin(p.phase * 1.1 + p.angle) * 11) * dt
      p.y += (p.vy + Math.cos(p.phase * 0.85) * 6.5) * dt
      const pulse = 0.5 + 0.5 * Math.sin(p.phase)
      p.alpha = p.baseAlpha * (0.2 + 0.8 * pulse * pulse)
    } else if (p.kind === 'mote') {
      p.x += (p.vx + Math.sin(p.phase) * 7) * dt
      p.y += p.vy * dt
      p.alpha = p.baseAlpha * (0.55 + 0.45 * Math.sin(p.phase))
    } else if (p.kind === 'bubble') {
      p.x += (p.vx + Math.sin(p.phase * 1.35) * 9.5) * dt
      p.y += p.vy * dt
      p.alpha = p.baseAlpha * (0.68 + 0.32 * Math.cos(p.phase))
    } else if (p.kind === 'ember') {
      p.x += (p.vx + Math.sin(p.phase * 1.65) * 10) * dt
      p.y += p.vy * dt
      const heightRatio = Math.max(0, Math.min(1, p.y / h))
      const flicker = 0.65 + 0.35 * Math.sin(p.phase * 2.2)
      p.alpha = p.baseAlpha * flicker * (0.25 + 0.75 * heightRatio)
    } else if (p.kind === 'petal') {
      p.x += (p.vx + breeze + Math.sin(p.phase) * 13) * dt
      p.y += p.vy * dt
      p.alpha = p.baseAlpha * (0.78 + 0.22 * Math.cos(p.phase))
    } else if (p.kind === 'gold') {
      p.x += (p.vx + breeze * 0.4 + Math.cos(p.phase) * 4.5) * dt
      p.y += p.vy * dt
      p.alpha = p.baseAlpha * (0.35 + 0.65 * (0.5 + 0.5 * Math.sin(p.phase * 1.7)))
    } else if (p.kind === 'ring') {
      p.x += (p.vx + Math.sin(p.phase) * 5) * dt
      p.y += p.vy * dt
      p.alpha = p.baseAlpha * (0.62 + 0.38 * Math.sin(p.phase))
    } else if (p.kind === 'crystal') {
      p.x += (p.vx + Math.sin(p.phase * 0.9) * 6) * dt
      p.y += p.vy * dt
      p.alpha = p.baseAlpha * (0.52 + 0.48 * Math.abs(Math.cos(p.phase)))
    }

    // 경계 래핑
    if (p.x < -pad) p.x = w + pad
    else if (p.x > w + pad) p.x = -pad
    if (p.y < -pad) {
      p.y = h + pad
      if (p.kind === 'firefly' || p.kind === 'mote' || p.kind === 'bubble' || p.kind === 'ember' || p.kind === 'ring') {
        p.x = leftBiasedX(rng, w, 0.44)
      }
    } else if (p.y > h + pad) {
      p.y = -pad
      if (p.kind === 'petal' || p.kind === 'gold' || p.kind === 'crystal') {
        p.x = leftBiasedX(rng, w, 0.52)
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
        star.cooldown = range(rng, 3.6, 7.8)
      }
    } else {
      star.cooldown -= dt
      if (star.cooldown <= 0) {
        star.active = true
        star.life = 0
        star.maxLife = range(rng, 0.55, 0.92)
        star.x = range(rng, w * 0.14, w * 0.78)
        star.y = range(rng, h * 0.04, h * 0.36)
        const speed = range(rng, 380, 540)
        const theta = range(rng, 0.26, 0.54)
        star.vx = Math.cos(theta) * speed
        star.vy = Math.sin(theta) * speed
        star.length = range(rng, 82, 145)
      }
    }
  }
}

/** 테마별 고유 대기 레이어(성좌선 · 숲빛 줄기 · 심해 커스틱 · 등불 열기 · 빙하 프리즘 광선). */
function renderAtmosphericLayer(ctx: Canvas2DLike, scene: AmbientScene): void {
  const { surface, width: w, height: h, time } = scene

  if (surface === 'cosmos') {
    // 인접 밝은 별들을 가느다란 성좌(별자리) 실선으로 연결
    const bright = scene.particles.filter((p) => p.kind === 'star' && p.size > 1.15)
    let drawn = 0
    ctx.save()
    ctx.lineWidth = 0.75
    ctx.strokeStyle = 'rgba(168, 139, 255, 0.28)'
    for (let i = 0; i < bright.length && drawn < 18; i++) {
      const a = bright[i]
      for (let j = i + 1; j < bright.length && drawn < 18; j++) {
        const b = bright[j]
        const dx = a.x - b.x
        const dy = a.y - b.y
        const distSq = dx * dx + dy * dy
        if (distSq > 225 && distSq < 13225) {
          const proximity = 1 - Math.sqrt(distSq) / 115
          ctx.globalAlpha = proximity * Math.min(a.alpha, b.alpha) * 0.55
          ctx.beginPath()
          ctx.moveTo(a.x, a.y)
          ctx.lineTo(b.x, b.y)
          ctx.stroke()
          drawn += 1
        }
      }
    }
    ctx.restore()
  } else if (surface === 'botanical') {
    // 숲 캐노피 사이로 부드럽게 흔들리는 달빛·반딧불 빛줄기 3갈래
    for (let i = 0; i < 3; i++) {
      const sway = Math.sin(time * (0.24 + i * 0.08) + i * 2.1) * 26
      const topX = w * (0.06 + i * 0.14) + sway
      const botX = topX + w * 0.14
      const beamW = 36 + i * 16
      ctx.save()
      const grad = ctx.createLinearGradient(topX, 0, botX, h * 0.85)
      grad.addColorStop(0, 'rgba(226, 180, 76, 0.12)')
      grad.addColorStop(0.55, 'rgba(130, 214, 168, 0.05)')
      grad.addColorStop(1, 'rgba(226, 180, 76, 0)')
      ctx.fillStyle = grad
      ctx.globalAlpha = 0.65 + 0.25 * Math.sin(time * 0.45 + i)
      ctx.beginPath()
      ctx.moveTo(topX, 0)
      ctx.lineTo(topX + beamW, 0)
      ctx.lineTo(botX + beamW * 1.7, h * 0.88)
      ctx.lineTo(botX, h * 0.88)
      ctx.closePath()
      ctx.fill()
      ctx.restore()
    }
  } else if (surface === 'abyssal') {
    // 심해 커스틱(수면 굴절) 시안 빛 파동 리본 3줄
    for (let i = 0; i < 3; i++) {
      const baseY = h * (0.18 + i * 0.27)
      const phase = time * (0.42 + i * 0.14) + i * 1.9
      const amp = 18 + i * 7
      ctx.save()
      const grad = ctx.createLinearGradient(0, baseY, w * 0.72, baseY)
      grad.addColorStop(0, 'rgba(74, 222, 232, 0.2)')
      grad.addColorStop(0.5, 'rgba(108, 178, 248, 0.1)')
      grad.addColorStop(1, 'rgba(74, 222, 232, 0)')
      ctx.strokeStyle = grad
      ctx.lineWidth = 14 - i * 2.5
      ctx.lineCap = 'round'
      ctx.globalAlpha = 0.48 + 0.2 * Math.sin(phase)
      ctx.beginPath()
      ctx.moveTo(-20, baseY + Math.sin(phase) * amp)
      ctx.bezierCurveTo(
        w * 0.22,
        baseY + Math.cos(phase + 0.9) * amp * 1.4,
        w * 0.48,
        baseY - Math.sin(phase + 1.4) * amp * 1.2,
        w * 0.76,
        baseY + Math.cos(phase + 2.2) * amp,
      )
      ctx.stroke()
      ctx.restore()
    }
  } else if (surface === 'ember') {
    // 하단 등불 화로에서 은은히 피어오르는 주홍빛 열기 플룸
    for (let i = 0; i < 2; i++) {
      const drift = Math.sin(time * (0.55 + i * 0.2) + i * 2.4) * 22
      const baseX = w * (0.1 + i * 0.16) + drift
      const plumeW = w * 0.18
      ctx.save()
      const grad = ctx.createLinearGradient(baseX, h, baseX, h * 0.32)
      grad.addColorStop(0, 'rgba(240, 139, 98, 0.14)')
      grad.addColorStop(0.45, 'rgba(246, 178, 76, 0.06)')
      grad.addColorStop(1, 'rgba(240, 139, 98, 0)')
      ctx.fillStyle = grad
      ctx.globalAlpha = 0.6 + 0.25 * Math.sin(time * 0.9 + i)
      ctx.beginPath()
      ctx.moveTo(baseX - plumeW * 0.5, h)
      ctx.bezierCurveTo(
        baseX - plumeW * 0.25,
        h * 0.68,
        baseX + plumeW * 0.25,
        h * 0.52,
        baseX + drift * 0.5,
        h * 0.28,
      )
      ctx.bezierCurveTo(
        baseX + plumeW * 0.4,
        h * 0.55,
        baseX + plumeW * 0.6,
        h * 0.72,
        baseX + plumeW * 0.5,
        h,
      )
      ctx.closePath()
      ctx.fill()
      ctx.restore()
    }
  } else if (surface === 'glacier') {
    // 빙하 상공을 가르는 서늘한 대각선 프리즘 오로라 빛줄기
    for (let i = 0; i < 3; i++) {
      const shift = Math.sin(time * (0.28 + i * 0.09) + i * 1.7) * 24
      const x0 = w * (0.04 + i * 0.17) + shift
      const x1 = x0 + w * 0.18
      const bandW = 28 + i * 12
      ctx.save()
      const grad = ctx.createLinearGradient(x0, 0, x1, h * 0.75)
      grad.addColorStop(0, 'rgba(37, 95, 166, 0.09)')
      grad.addColorStop(0.5, 'rgba(116, 188, 240, 0.07)')
      grad.addColorStop(1, 'rgba(255, 255, 255, 0)')
      ctx.fillStyle = grad
      ctx.globalAlpha = 0.65 + 0.25 * Math.cos(time * 0.4 + i)
      ctx.beginPath()
      ctx.moveTo(x0, 0)
      ctx.lineTo(x0 + bandW, 0)
      ctx.lineTo(x1 + bandW * 1.4, h * 0.78)
      ctx.lineTo(x1, h * 0.78)
      ctx.closePath()
      ctx.fill()
      ctx.restore()
    }
  }
}

export function renderAmbientScene(ctx: Canvas2DLike, scene: AmbientScene): void {
  ctx.clearRect(0, 0, scene.width, scene.height)
  renderAtmosphericLayer(ctx, scene)

  for (const p of scene.particles) {
    if (p.alpha <= 0.01) continue
    ctx.save()

    if (p.kind === 'star') {
      ctx.globalAlpha = p.alpha
      ctx.fillStyle = p.hue
      ctx.beginPath()
      ctx.arc(p.x, p.y, p.size, 0, TWO_PI)
      ctx.fill()
      if (p.size > 1.32) {
        // 4각 성광 십자 플레어
        const arm = p.size * 3.4
        ctx.globalAlpha = p.alpha * 0.42
        ctx.strokeStyle = p.hue
        ctx.lineWidth = 0.75
        ctx.beginPath()
        ctx.moveTo(p.x - arm, p.y)
        ctx.lineTo(p.x + arm, p.y)
        ctx.moveTo(p.x, p.y - arm)
        ctx.lineTo(p.x, p.y + arm)
        ctx.stroke()
      }
    } else if (p.kind === 'dust' || p.kind === 'mote') {
      ctx.globalAlpha = p.alpha * 0.24
      ctx.fillStyle = p.hue
      ctx.beginPath()
      ctx.arc(p.x, p.y, p.size * 2.6, 0, TWO_PI)
      ctx.fill()
      ctx.globalAlpha = p.alpha
      ctx.beginPath()
      ctx.arc(p.x, p.y, p.size, 0, TWO_PI)
      ctx.fill()
    } else if (p.kind === 'firefly') {
      // 따뜻한 외곽 후광 + 포자 꼬리 + 밝은 중심
      ctx.globalAlpha = p.alpha * 0.18
      ctx.fillStyle = p.hue
      ctx.beginPath()
      ctx.arc(p.x - p.vx * 0.35, p.y - p.vy * 0.35, p.size * 1.8, 0, TWO_PI)
      ctx.fill()
      ctx.globalAlpha = p.alpha * 0.28
      ctx.beginPath()
      ctx.arc(p.x, p.y, p.size * 2.9, 0, TWO_PI)
      ctx.fill()
      ctx.globalAlpha = p.alpha
      ctx.beginPath()
      ctx.arc(p.x, p.y, p.size, 0, TWO_PI)
      ctx.fill()
    } else if (p.kind === 'bubble') {
      // 심해 반투명 기포 링 + 좌상단 반사광 초승달
      ctx.globalAlpha = p.alpha
      ctx.strokeStyle = p.hue
      ctx.lineWidth = 1.05
      ctx.beginPath()
      ctx.arc(p.x, p.y, p.size, 0, TWO_PI)
      ctx.stroke()
      ctx.globalAlpha = p.alpha * 0.85
      ctx.strokeStyle = '#FFFFFF'
      ctx.lineWidth = 0.85
      ctx.beginPath()
      ctx.arc(p.x, p.y, p.size * 0.68, Math.PI * 1.1, Math.PI * 1.48)
      ctx.stroke()
    } else if (p.kind === 'ember') {
      // 상승 궤적 불꽃 꼬리 + 불씨 중심
      ctx.globalAlpha = p.alpha * 0.45
      ctx.strokeStyle = p.hue
      ctx.lineWidth = Math.max(0.8, p.size * 0.72)
      ctx.lineCap = 'round'
      ctx.beginPath()
      ctx.moveTo(p.x, p.y)
      ctx.lineTo(p.x - p.vx * 0.24, p.y - p.vy * 0.24)
      ctx.stroke()
      ctx.globalAlpha = p.alpha * 0.26
      ctx.fillStyle = p.hue
      ctx.beginPath()
      ctx.arc(p.x, p.y, p.size * 2.7, 0, TWO_PI)
      ctx.fill()
      ctx.globalAlpha = p.alpha
      ctx.beginPath()
      ctx.arc(p.x, p.y, p.size, 0, TWO_PI)
      ctx.fill()
    } else if (p.kind === 'petal') {
      // 끝이 살짝 갈라진 벚꽃잎 실루엣
      ctx.globalAlpha = p.alpha
      ctx.fillStyle = p.hue
      ctx.translate(p.x, p.y)
      ctx.rotate(p.angle)
      const flutter = 0.52 + 0.48 * Math.abs(Math.cos(p.phase * 1.25))
      ctx.scale(flutter, 1)
      const r = p.size
      ctx.beginPath()
      ctx.moveTo(0, -r * 0.75)
      ctx.bezierCurveTo(r * 0.42, -r * 1.12, r * 0.96, -r * 0.35, r * 0.56, r * 0.48)
      ctx.bezierCurveTo(r * 0.3, r * 0.86, 0, r * 1.02, 0, r * 1.02)
      ctx.bezierCurveTo(0, r * 1.02, -r * 0.3, r * 0.86, -r * 0.56, r * 0.48)
      ctx.bezierCurveTo(-r * 0.96, -r * 0.35, -r * 0.42, -r * 1.12, 0, -r * 0.75)
      ctx.closePath()
      ctx.fill()
    } else if (p.kind === 'gold') {
      // 반짝이는 회전 금박(金箔) 마름모 조각
      ctx.globalAlpha = p.alpha
      ctx.fillStyle = p.hue
      ctx.translate(p.x, p.y)
      ctx.rotate(p.angle)
      const glint = 0.4 + 0.6 * Math.abs(Math.sin(p.phase * 1.6))
      ctx.scale(glint, 1)
      const r = p.size * 1.15
      ctx.beginPath()
      ctx.moveTo(0, -r)
      ctx.lineTo(r * 0.82, 0)
      ctx.lineTo(0, r)
      ctx.lineTo(-r * 0.82, 0)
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
    } else if (p.kind === 'crystal') {
      // 6각 회전 눈결정(빙하 스타)
      ctx.globalAlpha = p.alpha
      ctx.strokeStyle = p.hue
      ctx.lineWidth = 0.95
      ctx.lineCap = 'round'
      ctx.translate(p.x, p.y)
      ctx.rotate(p.angle)
      const r = p.size
      ctx.beginPath()
      for (let spoke = 0; spoke < 3; spoke++) {
        const a = (spoke * Math.PI) / 3
        const cx = Math.cos(a) * r
        const cy = Math.sin(a) * r
        ctx.moveTo(-cx, -cy)
        ctx.lineTo(cx, cy)
      }
      ctx.stroke()
      ctx.globalAlpha = p.alpha * 0.75
      ctx.fillStyle = '#FFFFFF'
      ctx.beginPath()
      ctx.arc(0, 0, r * 0.22, 0, TWO_PI)
      ctx.fill()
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
    grad.addColorStop(0, 'rgba(168, 139, 255, 0)')
    grad.addColorStop(0.65, 'rgba(184, 158, 255, 0.52)')
    grad.addColorStop(1, 'rgba(255, 255, 255, 0.96)')
    ctx.globalAlpha = fade * 0.88
    ctx.strokeStyle = grad
    ctx.lineWidth = 1.65
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(tailX, tailY)
    ctx.lineTo(star.x, star.y)
    ctx.stroke()
    ctx.restore()
  }
}
