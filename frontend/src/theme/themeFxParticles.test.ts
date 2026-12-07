import { describe, expect, it, vi } from 'vitest'
import { ARTWORK_SURFACE_IDS } from './artworkAssets'
import type { Canvas2DLike } from './ambientParticles'
import {
  createThemeFxState,
  hasActiveThemeFx,
  MAX_FX_PARTICLES,
  renderThemeFx,
  spawnCelebrationBurst,
  spawnClickBurst,
  stepThemeFx,
} from './themeFxParticles'

function seededRng(seed = 77) {
  let s = seed >>> 0
  return () => {
    s = (1664525 * s + 1013904223) >>> 0
    return s / 0x100000000
  }
}

function createMockCtx(): Canvas2DLike & { drawCalls: number } {
  const ctx = {
    drawCalls: 0,
    fillStyle: '',
    strokeStyle: '',
    globalAlpha: 1,
    lineWidth: 1,
    lineCap: 'butt' as CanvasLineCap,
    clearRect: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(() => { ctx.drawCalls += 1 }),
    stroke: vi.fn(() => { ctx.drawCalls += 1 }),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    bezierCurveTo: vi.fn(),
    closePath: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    scale: vi.fn(),
    createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
  }
  return ctx
}

describe('themeFxParticles 클릭·생성 완료 시그니처 이펙트 엔진', () => {
  it('6개 아트워크 서피스 전부가 8~12개 클릭 입자와 링을 생성하고 수명 종료 후 유휴 상태(0)로 돌아온다', () => {
    for (const surface of ARTWORK_SURFACE_IDS) {
      const state = createThemeFxState()
      const rng = seededRng(10 + surface.length)
      spawnClickBurst(state, surface, 320, 240, rng)

      expect(state.particles.length, surface).toBeGreaterThanOrEqual(8)
      expect(state.particles.length, surface).toBeLessThanOrEqual(12)
      expect(state.rings.length, surface).toBeGreaterThanOrEqual(1)
      expect(hasActiveThemeFx(state), surface).toBe(true)

      const ctx = createMockCtx()
      stepThemeFx(state, 0.05)
      renderThemeFx(ctx, state, 1280, 720)
      expect(ctx.drawCalls, surface).toBeGreaterThan(0)

      // 2초 이상 지나면 모든 입자·링이 자연 소멸해 rAF 가 완전히 멈춘다
      for (let i = 0; i < 40; i++) stepThemeFx(state, 0.06)
      expect(hasActiveThemeFx(state), `${surface} idle cleanup`).toBe(false)
    }
  })

  it('연타 클릭에도 최대 입자 상한(MAX_FX_PARTICLES)을 넘지 않고 생성 완료 축하 버스트를 만든다', () => {
    const state = createThemeFxState()
    const rng = seededRng(99)
    for (let i = 0; i < 20; i++) {
      spawnClickBurst(state, 'ember', 200 + i * 10, 300, rng)
    }
    expect(state.particles.length).toBeLessThanOrEqual(MAX_FX_PARTICLES)

    const celeb = createThemeFxState()
    spawnCelebrationBurst(celeb, 'washi', 1440, 900, rng)
    expect(celeb.particles.length).toBeGreaterThan(16)
    expect(celeb.rings.length).toBeGreaterThanOrEqual(2)
  })
})
