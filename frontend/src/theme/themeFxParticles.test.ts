import { describe, expect, it, vi } from 'vitest'
import { relativeLuminance } from './applyTheme'
import { ARTWORK_SURFACE_IDS } from './artworkAssets'
import { PRESETS } from './presets'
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

  it('강조색이 없거나 프리셋 자기 강조색이면 테마 시그니처 버스트 색 그대로다', () => {
    for (const surface of ARTWORK_SURFACE_IDS) {
      const a = createThemeFxState()
      const b = createThemeFxState()
      spawnClickBurst(a, surface, 300, 200, seededRng(4), 1)
      spawnClickBurst(b, surface, 300, 200, seededRng(4), 1, PRESETS[surface].accent)
      expect(b.particles.map(p => p.hue), surface).toEqual(a.particles.map(p => p.hue))
      expect(b.rings.map(r => r.hue), surface).toEqual(a.rings.map(r => r.hue))
    }
  })

  it('강조색 덮어쓰기를 클릭·축하 버스트 입자와 링이 따라간다', () => {
    for (const surface of ARTWORK_SURFACE_IDS) {
      const base = createThemeFxState()
      const red = createThemeFxState()
      spawnClickBurst(base, surface, 300, 200, seededRng(4), 1)
      spawnClickBurst(red, surface, 300, 200, seededRng(4), 1, '#FF3B3B')
      const baseHues = new Set(base.particles.map(p => p.hue))
      const changed = red.particles.filter(p => !baseHues.has(p.hue)).length
      expect(changed / red.particles.length, surface).toBeGreaterThan(0.6)
      expect(red.rings[0].hue, surface).not.toBe(base.rings[0].hue)

      const party = createThemeFxState()
      spawnCelebrationBurst(party, surface, 1440, 900, seededRng(9), '#FF3B3B')
      const partyBase = createThemeFxState()
      spawnCelebrationBurst(partyBase, surface, 1440, 900, seededRng(9))
      expect(party.particles.map(p => p.hue), surface).not.toEqual(partyBase.particles.map(p => p.hue))
    }
  })

  it('라이트 테마 버스트는 밝은 강조색을 받아도 종이 배경 위에서 보이게 어둡다', () => {
    for (const surface of ['washi', 'glacier'] as const) {
      const state = createThemeFxState()
      spawnClickBurst(state, surface, 300, 200, seededRng(6), 1, '#FFE08A')
      const main = state.particles.filter(p => p.kind !== 'gold')
      for (const p of main) expect(relativeLuminance(p.hue), `${surface} ${p.hue}`).toBeLessThan(0.45)
    }
  })
})
