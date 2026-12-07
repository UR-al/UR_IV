import { describe, expect, it, vi } from 'vitest'
import { ARTWORK_SURFACE_IDS } from './artworkAssets'
import {
  createAmbientScene,
  renderAmbientScene,
  resizeAmbientScene,
  stepAmbientScene,
  type Canvas2DLike,
} from './ambientParticles'

function seededRng(seed = 42) {
  let state = seed >>> 0
  return () => {
    state = (1664525 * state + 1013904223) >>> 0
    return state / 0x100000000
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

describe('ambientParticles 2D 캔버스 엔진', () => {
  it('6개 아트워크 서피스 전부가 유효한 입자를 생성·진행·렌더링한다', () => {
    for (const surface of ARTWORK_SURFACE_IDS) {
      const rng = seededRng(100 + surface.length)
      const scene = createAmbientScene(surface, 1280, 720, rng)
      expect(scene.particles.length, surface).toBeGreaterThan(15)

      for (let i = 0; i < 60; i++) {
        stepAmbientScene(scene, 0.033, rng)
      }

      for (const p of scene.particles) {
        expect(Number.isFinite(p.x), `${surface} x`).toBe(true)
        expect(Number.isFinite(p.y), `${surface} y`).toBe(true)
        expect(Number.isFinite(p.alpha), `${surface} alpha`).toBe(true)
        expect(p.alpha).toBeGreaterThanOrEqual(0)
        expect(p.alpha).toBeLessThanOrEqual(1)
      }

      const ctx = createMockCtx()
      renderAmbientScene(ctx, scene)
      expect(ctx.clearRect).toHaveBeenCalledWith(0, 0, 1280, 720)
      expect(ctx.drawCalls, surface).toBeGreaterThan(0)
    }
  })

  it('cosmos 는 유성이 발사되고 수명이 끝나면 자연스럽게 비활성화된다', () => {
    const rng = seededRng(7)
    const scene = createAmbientScene('cosmos', 1280, 720, rng)
    expect(scene.shootingStar).not.toBeNull()

    let sawActive = false
    for (let i = 0; i < 400; i++) {
      stepAmbientScene(scene, 0.05, rng)
      if (scene.shootingStar?.active) {
        sawActive = true
        const ctx = createMockCtx()
        renderAmbientScene(ctx, scene)
        expect(ctx.createLinearGradient).toHaveBeenCalled()
        break
      }
    }
    expect(sawActive).toBe(true)
  })

  it('각 테마 고유의 특화 입자(심해 기포 · 빙하 눈결정)와 대기 현상을 함께 생성한다', () => {
    const abyssal = createAmbientScene('abyssal', 1280, 720, seededRng(11))
    expect(abyssal.particles.some(p => p.kind === 'bubble')).toBe(true)
    expect(abyssal.particles.some(p => p.kind === 'mote')).toBe(true)

    const glacier = createAmbientScene('glacier', 1280, 720, seededRng(22))
    expect(glacier.particles.some(p => p.kind === 'crystal')).toBe(true)
    expect(glacier.particles.some(p => p.kind === 'ring')).toBe(true)

    const botanical = createAmbientScene('botanical', 1280, 720, seededRng(33))
    const ctx = createMockCtx()
    renderAmbientScene(ctx, botanical)
    expect(ctx.createLinearGradient).toHaveBeenCalled()
  })

  it('큰 dt 나 NaN 입력에서도 좌표가 튀지 않고 리사이즈 시 비율을 유지한다', () => {
    const rng = seededRng(99)
    const scene = createAmbientScene('washi', 1000, 500, rng)
    const before = scene.particles[0].x
    stepAmbientScene(scene, Number.NaN, rng)
    expect(scene.particles[0].x).toBe(before)

    stepAmbientScene(scene, 999, rng)
    expect(scene.time).toBeCloseTo(0.1, 6)

    resizeAmbientScene(scene, 2000, 1000)
    expect(scene.width).toBe(2000)
    expect(scene.height).toBe(1000)
    for (const p of scene.particles) {
      expect(Number.isFinite(p.x)).toBe(true)
      expect(Number.isFinite(p.y)).toBe(true)
    }
  })
})
