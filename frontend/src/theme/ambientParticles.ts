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
import { deriveAccentPalette, mixHex, resolveParticleAccent, rgbaHex } from './particleColor'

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
  /** 팔레트 안의 상대 자리(0~1). 강조색만 바뀔 때 같은 자리의 새 색으로 칠하는 데 쓴다. */
  tone: number
  secondaryTone?: number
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
  /** 사용자 강조색 덮어쓰기가 적용된 경우 정규화된 `#RRGGBB`, 프리셋 기본이면 null. */
  accent: string | null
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

/** 팔레트 안의 상대 자리 `tone`(0~1)을 색으로 바꾼다 — 길이가 다른 팔레트끼리도 같은 톤 배치가 유지된다. */
function paletteAt(palette: readonly string[], tone: number): string {
  return palette[Math.min(palette.length - 1, Math.floor(tone * palette.length))]
}

function toned(rng: RngFn, palette: readonly string[]): { tone: number; hue: string } {
  const tone = rng()
  return { tone, hue: paletteAt(palette, tone) }
}

function tonedSecondary(rng: RngFn, palette: readonly string[]): { secondaryTone: number; secondaryHue: string } {
  const secondaryTone = rng()
  return { secondaryTone, secondaryHue: paletteAt(palette, secondaryTone) }
}

/** 좌측 아트워크 영역에 은은한 밀도를 유지하되 전체 작업 무대에도 입자가 고르게 퍼지도록 X 좌표를 생성한다. */
function stageSpreadX(rng: RngFn, width: number, leftWeight = 0.34, leftSpan = 0.38): number {
  return rng() < leftWeight ? rng() * width * leftSpan : rng() * width
}

type AmbientKind = AmbientParticle['kind']

/**
 * 입자 종류별 팔레트. 강조색 덮어쓰기가 없으면 프리셋 고유 색, 있으면 그 강조색에서 파생한다.
 * 장면 생성과 강조색만 바뀔 때의 제자리 재채색(`recolorAmbientScene`)이 같은 표를 쓴다.
 */
function ambientPalettes(customAccent: string | null): Record<AmbientKind, string[]> {
  return {
    star: customAccent
      ? deriveAccentPalette(customAccent, 'dark', [0, -14, 18, 0, 8], [0.2, 0.02, 0.06, 0, 0.12])
      : ['#D8CCFF', '#B9A0FF', '#A88BFF', '#9A80FF', '#A0B4FF', '#B49BFF'],
    dust: customAccent
      ? deriveAccentPalette(customAccent, 'dark', [0, 14, -18], [0.02, 0.08, -0.02])
      : ['#A88BFF', '#C29BFF', '#8FA8FF'],
    firefly: customAccent
      ? deriveAccentPalette(customAccent, 'dark', [0, -10, 12, 26], [0.04, -0.02, 0.12, 0.02])
      : ['#F4CA64', '#E6B247', '#F9E498', '#B8E986'],
    mote: customAccent
      ? deriveAccentPalette(customAccent, 'dark', [0, 16, -12, 8], [0.02, 0.08, 0.1, 0.14])
      : ['#4ADEE8', '#8CA8F8', '#6CF0F4', '#B8D4FF'],
    bubble: customAccent
      ? deriveAccentPalette(customAccent, 'dark', [0, 8, -8], [0.1, 0.16, 0.04])
      : ['#8BF2FA', '#C2F6FF', '#6CDCE8'],
    ember: customAccent
      ? deriveAccentPalette(customAccent, 'dark', [0, -10, 14, -18], [0.04, 0, 0.14, -0.04])
      : ['#F6B24C', '#F08B62', '#F9D67A', '#E8613C'],
    petal: customAccent
      ? deriveAccentPalette(customAccent, 'light', [0, 8, -10, 14], [0.02, 0.1, -0.06, 0.14])
      : ['#C95A72', '#D9788C', '#B2435D', '#E394A4'],
    gold: customAccent
      ? [mixHex('#BA8D2C', customAccent, 0.35), mixHex('#CFA442', customAccent, 0.25), mixHex('#9E731D', customAccent, 0.4)]
      : ['#BA8D2C', '#CFA442', '#9E731D'],
    ring: customAccent
      ? deriveAccentPalette(customAccent, 'light', [0, 14, -12, 6], [0.06, 0.12, 0.02, 0.1])
      : ['#4B8CD6', '#6AA3E2', '#3B7CC6', '#7CB6EA'],
    crystal: customAccent
      ? deriveAccentPalette(customAccent, 'light', [0, -10, 14, -4], [-0.04, 0.04, 0.1, -0.08])
      : ['#255FA6', '#3878C4', '#4D91DB', '#1F5294'],
  }
}

export function createAmbientScene(
  surface: ArtworkSurfaceId,
  width: number,
  height: number,
  rng: RngFn = Math.random,
  accent?: string | null,
): AmbientScene {
  const w = Math.max(1, width)
  const h = Math.max(1, height)
  const particles: AmbientParticle[] = []
  let shootingStar: ShootingStar | null = null
  const customAccent = resolveParticleAccent(surface, accent)
  const palettes = ambientPalettes(customAccent)

  if (surface === 'cosmos') {
    // 흰 별 위주면 작업 영역 유리막(약 62 %) 아래에서 무채색 회색 점으로만 보인다(실측 ΔRGB 16/15/16).
    // 그래서 별도 강조색 계열로 칠하고, 흰빛은 가장 밝은 한 색에만 남긴다.
    for (let i = 0; i < 52; i++) {
      const baseAlpha = range(rng, 0.36, 0.92)
      particles.push({
        kind: 'star',
        x: rng() * w,
        y: rng() * h,
        vx: range(rng, -1.3, 1.3),
        vy: range(rng, -0.9, 0.9),
        size: range(rng, 0.7, 2.0),
        alpha: baseAlpha,
        baseAlpha,
        phase: rng() * TWO_PI,
        speed: range(rng, 0.8, 2.3),
        angle: 0,
        spin: 0,
        ...toned(rng, palettes.star),
      })
    }
    for (let i = 0; i < 20; i++) {
      const baseAlpha = range(rng, 0.26, 0.5)
      particles.push({
        kind: 'dust',
        x: stageSpreadX(rng, w, 0.34, 0.38),
        y: rng() * h,
        vx: range(rng, 2.5, 8.5),
        vy: range(rng, -4.5, 4.5),
        size: range(rng, 1.9, 4.6),
        alpha: baseAlpha,
        baseAlpha,
        phase: rng() * TWO_PI,
        speed: range(rng, 0.4, 1.1),
        angle: 0,
        spin: 0,
        ...toned(rng, palettes.dust),
      })
    }
    shootingStar = {
      active: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      length: 110,
      life: 0,
      maxLife: 0.72,
      cooldown: range(rng, 2.2, 5.2),
    }
  } else if (surface === 'botanical') {
    for (let i = 0; i < 30; i++) {
      const baseAlpha = range(rng, 0.28, 0.82)
      particles.push({
        kind: 'firefly',
        x: stageSpreadX(rng, w, 0.36, 0.42),
        y: rng() * h,
        vx: range(rng, -7, 9),
        vy: range(rng, -11, -2.5),
        size: range(rng, 1.6, 3.8),
        alpha: baseAlpha,
        baseAlpha,
        phase: rng() * TWO_PI,
        speed: range(rng, 0.65, 1.65),
        angle: rng() * TWO_PI,
        spin: range(rng, 0.3, 0.9),
        ...toned(rng, palettes.firefly),
      })
    }
  } else if (surface === 'abyssal') {
    for (let i = 0; i < 26; i++) {
      const baseAlpha = range(rng, 0.24, 0.68)
      particles.push({
        kind: 'mote',
        x: stageSpreadX(rng, w, 0.34, 0.4),
        y: rng() * h,
        vx: range(rng, -4, 4),
        vy: range(rng, -15, -5),
        size: range(rng, 1.5, 3.8),
        alpha: baseAlpha,
        baseAlpha,
        phase: rng() * TWO_PI,
        speed: range(rng, 0.55, 1.45),
        angle: rng() * TWO_PI,
        spin: range(rng, 0.4, 1.0),
        ...toned(rng, palettes.mote),
      })
    }
    for (let i = 0; i < 16; i++) {
      const baseAlpha = range(rng, 0.24, 0.54)
      particles.push({
        kind: 'bubble',
        x: stageSpreadX(rng, w, 0.36, 0.44),
        y: rng() * h,
        vx: range(rng, -3, 3),
        vy: range(rng, -24, -10),
        size: range(rng, 2.6, 7.4),
        alpha: baseAlpha,
        baseAlpha,
        phase: rng() * TWO_PI,
        speed: range(rng, 0.9, 1.9),
        angle: 0,
        spin: 0,
        ...toned(rng, palettes.bubble),
      })
    }
  } else if (surface === 'ember') {
    for (let i = 0; i < 34; i++) {
      const baseAlpha = range(rng, 0.3, 0.84)
      particles.push({
        kind: 'ember',
        x: stageSpreadX(rng, w, 0.35, 0.42),
        y: rng() * h,
        vx: range(rng, -6, 13),
        vy: range(rng, -28, -10),
        size: range(rng, 1.2, 3.0),
        alpha: baseAlpha,
        baseAlpha,
        phase: rng() * TWO_PI,
        speed: range(rng, 1.3, 3.0),
        angle: rng() * TWO_PI,
        spin: range(rng, 0.5, 1.4),
        ...toned(rng, palettes.ember),
      })
    }
  } else if (surface === 'washi') {
    for (let i = 0; i < 22; i++) {
      const baseAlpha = range(rng, 0.38, 0.72)
      particles.push({
        kind: 'petal',
        x: stageSpreadX(rng, w, 0.36, 0.46),
        y: rng() * h,
        vx: range(rng, 9, 24),
        vy: range(rng, 12, 26),
        size: range(rng, 4.6, 8.2),
        alpha: baseAlpha,
        baseAlpha,
        phase: rng() * TWO_PI,
        speed: range(rng, 0.75, 1.65),
        angle: rng() * TWO_PI,
        spin: range(rng, -1.2, 1.2),
        ...toned(rng, palettes.petal),
      })
    }
    for (let i = 0; i < 18; i++) {
      const baseAlpha = range(rng, 0.3, 0.6)
      particles.push({
        kind: 'gold',
        x: stageSpreadX(rng, w, 0.34, 0.44),
        y: rng() * h,
        vx: range(rng, 2.5, 10),
        vy: range(rng, 3.5, 11),
        size: range(rng, 1.4, 2.8),
        alpha: baseAlpha,
        baseAlpha,
        phase: rng() * TWO_PI,
        speed: range(rng, 0.95, 2.2),
        angle: rng() * TWO_PI,
        spin: range(rng, -1.1, 1.1),
        ...toned(rng, palettes.gold),
      })
    }
  } else if (surface === 'glacier') {
    for (let i = 0; i < 16; i++) {
      const baseAlpha = range(rng, 0.22, 0.46)
      particles.push({
        kind: 'ring',
        x: stageSpreadX(rng, w, 0.34, 0.44),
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
        ...toned(rng, palettes.ring),
        ...tonedSecondary(rng, palettes.ring),
      })
    }
    for (let i = 0; i < 18; i++) {
      const baseAlpha = range(rng, 0.34, 0.66)
      particles.push({
        kind: 'crystal',
        x: stageSpreadX(rng, w, 0.36, 0.46),
        y: rng() * h,
        vx: range(rng, -4, 9),
        vy: range(rng, 6, 16),
        size: range(rng, 4.2, 8.0),
        alpha: baseAlpha,
        baseAlpha,
        phase: rng() * TWO_PI,
        speed: range(rng, 0.55, 1.25),
        angle: rng() * TWO_PI,
        spin: range(rng, -0.55, 0.55),
        ...toned(rng, palettes.crystal),
      })
    }
  }

  return { surface, width: w, height: h, time: 0, particles, shootingStar, accent: customAccent }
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

/**
 * 강조색만 바뀌었을 때(서피스는 그대로) 위치·위상·시간·유성 쿨다운은 두고 색만 바꾼다.
 * 각 입자는 팔레트 안의 상대 자리(`tone`)를 새 팔레트에서도 그대로 받으므로,
 * 색 선택기를 끌어도 입자가 튀거나 색이 뒤섞이지 않고 같은 톤 배치로 부드럽게 바뀐다.
 * 반환값: 실제로 색이 바뀌었으면 true.
 */
export function recolorAmbientScene(scene: AmbientScene, accent?: string | null): boolean {
  const nextAccent = resolveParticleAccent(scene.surface, accent)
  if (nextAccent === scene.accent) return false
  const palettes = ambientPalettes(nextAccent)
  for (const p of scene.particles) {
    const palette = palettes[p.kind]
    p.hue = paletteAt(palette, p.tone)
    if (p.secondaryTone !== undefined) p.secondaryHue = paletteAt(palette, p.secondaryTone)
  }
  scene.accent = nextAccent
  return true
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
        p.x = stageSpreadX(rng, w, 0.35, 0.42)
      }
    } else if (p.y > h + pad) {
      p.y = -pad
      if (p.kind === 'petal' || p.kind === 'gold' || p.kind === 'crystal') {
        p.x = stageSpreadX(rng, w, 0.36, 0.46)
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
  const { surface, width: w, height: h, time, accent } = scene

  if (surface === 'cosmos') {
    // 인접 밝은 별들을 가느다란 성좌(별자리) 실선으로 연결
    const bright = scene.particles.filter((p) => p.kind === 'star' && p.size > 1.15)
    let drawn = 0
    ctx.save()
    ctx.lineWidth = 0.8
    ctx.strokeStyle = accent ? rgbaHex(accent, 0.32) : 'rgba(168, 139, 255, 0.3)'
    for (let i = 0; i < bright.length && drawn < 18; i++) {
      const a = bright[i]
      for (let j = i + 1; j < bright.length && drawn < 18; j++) {
        const b = bright[j]
        const dx = a.x - b.x
        const dy = a.y - b.y
        const distSq = dx * dx + dy * dy
        if (distSq > 225 && distSq < 13225) {
          const proximity = 1 - Math.sqrt(distSq) / 115
          ctx.globalAlpha = proximity * Math.min(a.alpha, b.alpha) * 0.58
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
    const beamPrimary = accent ?? '#E2B44C'
    const beamSecondary = accent ? mixHex(accent, '#82D6A8', 0.45) : '#82D6A8'
    for (let i = 0; i < 3; i++) {
      const sway = Math.sin(time * (0.24 + i * 0.08) + i * 2.1) * 26
      const topX = w * (0.06 + i * 0.14) + sway
      const botX = topX + w * 0.14
      const beamW = 36 + i * 16
      ctx.save()
      const grad = ctx.createLinearGradient(topX, 0, botX, h * 0.85)
      grad.addColorStop(0, rgbaHex(beamPrimary, 0.14))
      grad.addColorStop(0.55, rgbaHex(beamSecondary, 0.06))
      grad.addColorStop(1, rgbaHex(beamPrimary, 0))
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
    const wavePrimary = accent ?? '#4ADEE8'
    const waveSecondary = accent ? mixHex(accent, '#6CB2F8', 0.4) : '#6CB2F8'
    for (let i = 0; i < 3; i++) {
      const baseY = h * (0.18 + i * 0.27)
      const phase = time * (0.42 + i * 0.14) + i * 1.9
      const amp = 18 + i * 7
      ctx.save()
      const grad = ctx.createLinearGradient(0, baseY, w * 0.72, baseY)
      grad.addColorStop(0, rgbaHex(wavePrimary, 0.22))
      grad.addColorStop(0.5, rgbaHex(waveSecondary, 0.11))
      grad.addColorStop(1, rgbaHex(wavePrimary, 0))
      ctx.strokeStyle = grad
      ctx.lineWidth = 14 - i * 2.5
      ctx.lineCap = 'round'
      ctx.globalAlpha = 0.5 + 0.2 * Math.sin(phase)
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
    const plumePrimary = accent ?? '#F08B62'
    const plumeSecondary = accent ? mixHex(accent, '#F6B24C', 0.45) : '#F6B24C'
    for (let i = 0; i < 2; i++) {
      const drift = Math.sin(time * (0.55 + i * 0.2) + i * 2.4) * 22
      const baseX = w * (0.1 + i * 0.16) + drift
      const plumeW = w * 0.18
      ctx.save()
      const grad = ctx.createLinearGradient(baseX, h, baseX, h * 0.32)
      grad.addColorStop(0, rgbaHex(plumePrimary, 0.16))
      grad.addColorStop(0.45, rgbaHex(plumeSecondary, 0.07))
      grad.addColorStop(1, rgbaHex(plumePrimary, 0))
      ctx.fillStyle = grad
      ctx.globalAlpha = 0.62 + 0.25 * Math.sin(time * 0.9 + i)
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
    const rayPrimary = accent ?? '#255FA6'
    const raySecondary = accent ? mixHex(accent, '#74BCF0', 0.45) : '#74BCF0'
    for (let i = 0; i < 3; i++) {
      const shift = Math.sin(time * (0.28 + i * 0.09) + i * 1.7) * 24
      const x0 = w * (0.04 + i * 0.17) + shift
      const x1 = x0 + w * 0.18
      const bandW = 28 + i * 12
      ctx.save()
      const grad = ctx.createLinearGradient(x0, 0, x1, h * 0.75)
      grad.addColorStop(0, rgbaHex(rayPrimary, 0.12))
      grad.addColorStop(0.5, rgbaHex(raySecondary, 0.09))
      grad.addColorStop(1, 'rgba(255, 255, 255, 0)')
      ctx.fillStyle = grad
      ctx.globalAlpha = 0.68 + 0.25 * Math.cos(time * 0.4 + i)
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
        // 밝은 별은 제 색의 옅은 후광을 둘러 유리막 아래에서도 색(테마)이 읽히게 한다
        ctx.globalAlpha = p.alpha * 0.2
        ctx.beginPath()
        ctx.arc(p.x, p.y, p.size * 3.4, 0, TWO_PI)
        ctx.fill()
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
      ctx.lineWidth = 1.15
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
      ctx.globalAlpha = p.alpha * 0.85
      ctx.fillStyle = '#FFFFFF'
      ctx.beginPath()
      ctx.arc(0, 0, r * 0.24, 0, TWO_PI)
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
    const tailColor = scene.accent ?? '#A88BFF'
    const midColor = scene.accent ? mixHex(scene.accent, '#FFFFFF', 0.25) : '#B89EFF'
    const grad = ctx.createLinearGradient(tailX, tailY, star.x, star.y)
    grad.addColorStop(0, rgbaHex(tailColor, 0))
    grad.addColorStop(0.65, rgbaHex(midColor, 0.56))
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
