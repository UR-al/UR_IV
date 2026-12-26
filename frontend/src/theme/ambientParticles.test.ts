import { describe, expect, it, vi } from 'vitest'
import { relativeLuminance } from './applyTheme'
import { ARTWORK_SURFACE_IDS } from './artworkAssets'
import { PRESETS } from './presets'
import {
  createAmbientScene,
  recolorAmbientScene,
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

  it('강조색 덮어쓰기가 없거나 프리셋 자기 강조색이면 프리셋 시그니처 팔레트 그대로다', () => {
    for (const surface of ARTWORK_SURFACE_IDS) {
      const base = createAmbientScene(surface, 1280, 720, seededRng(5))
      const same = createAmbientScene(surface, 1280, 720, seededRng(5), PRESETS[surface].accent)
      const none = createAmbientScene(surface, 1280, 720, seededRng(5), null)
      expect(base.accent, surface).toBeNull()
      expect(same.accent, surface).toBeNull()
      expect(same.particles.map(p => p.hue), surface).toEqual(base.particles.map(p => p.hue))
      expect(none.particles.map(p => p.hue), surface).toEqual(base.particles.map(p => p.hue))
    }
  })

  it('사용자 강조색을 덮어쓰면 모든 테마의 입자 팔레트가 그 색 계열로 바뀐다', () => {
    for (const surface of ARTWORK_SURFACE_IDS) {
      const base = createAmbientScene(surface, 1280, 720, seededRng(5))
      const green = createAmbientScene(surface, 1280, 720, seededRng(5), '#3ddc84')
      expect(green.accent, surface).toBe('#3DDC84')
      expect(green.particles.length, surface).toBe(base.particles.length)
      const baseHues = new Set(base.particles.map(p => p.hue))
      const changed = green.particles.filter(p => !baseHues.has(p.hue)).length
      expect(changed / green.particles.length, surface).toBeGreaterThan(0.6)
      // 초록 계열: G 채널이 R·B 보다 우세한 입자가 대부분 (washi 금박은 일부만 섞이므로 제외)
      const main = green.particles.filter(p => p.kind !== 'gold')
      const greenish = main.filter((p) => {
        const h = p.hue.slice(1)
        const [r, g, b] = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16))
        return g > r && g > b
      }).length
      expect(greenish / main.length, surface).toBeGreaterThan(0.6)
    }
  })

  it('라이트 테마(washi · glacier)는 밝은 강조색을 받아도 종이 배경에서 보이게 어둡게 칠한다', () => {
    for (const surface of ['washi', 'glacier'] as const) {
      const scene = createAmbientScene(surface, 1280, 720, seededRng(8), '#FFE08A')
      const main = scene.particles.filter(p => p.kind !== 'gold')
      for (const p of main) expect(relativeLuminance(p.hue), `${surface} ${p.hue}`).toBeLessThan(0.45)
      // 프리셋 기본 팔레트도 같은 기준을 지킨다
      for (const p of createAmbientScene(surface, 1280, 720, seededRng(8)).particles) {
        expect(relativeLuminance(p.hue), `${surface} preset ${p.hue}`).toBeLessThan(0.5)
      }
    }
  })

  it('cosmos 별은 무채색 흰 점이 아니라 테마 보라·청 계열로 칠한다 (유리막 아래에서 색이 읽히게)', () => {
    const scene = createAmbientScene('cosmos', 1280, 720, seededRng(3))
    const stars = scene.particles.filter(p => p.kind === 'star')
    for (const p of stars) {
      const h = p.hue.slice(1)
      const [r, g, b] = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16))
      expect(Math.max(r, g, b) - Math.min(r, g, b), p.hue).toBeGreaterThanOrEqual(45)
    }
  })

  it('recolorAmbientScene 은 위치·위상·시간을 그대로 두고, 같은 시드로 새로 만든 장면과 똑같은 색 배치로 바꾼다', () => {
    for (const surface of ARTWORK_SURFACE_IDS) {
      const scene = createAmbientScene(surface, 1280, 720, seededRng(9), '#3ddc84')
      stepAmbientScene(scene, 0.05, seededRng(2))
      const snapshot = scene.particles.map(p => [p.x, p.y, p.phase, p.angle])
      const time = scene.time
      const cooldown = scene.shootingStar?.cooldown

      expect(recolorAmbientScene(scene, '#FF5A5A'), surface).toBe(true)
      expect(scene.accent, surface).toBe('#FF5A5A')
      expect(scene.particles.map(p => [p.x, p.y, p.phase, p.angle]), surface).toEqual(snapshot)
      expect(scene.time, surface).toBe(time)
      expect(scene.shootingStar?.cooldown, surface).toBe(cooldown)
      const red = createAmbientScene(surface, 1280, 720, seededRng(9), '#FF5A5A')
      expect(scene.particles.map(p => [p.hue, p.secondaryHue]), surface)
        .toEqual(red.particles.map(p => [p.hue, p.secondaryHue]))

      // 프리셋 색으로 되돌리면 시그니처 팔레트, 같은 값이면 아무것도 안 바꾼다
      expect(recolorAmbientScene(scene, null), surface).toBe(true)
      const base = createAmbientScene(surface, 1280, 720, seededRng(9))
      expect(scene.particles.map(p => p.hue), surface).toEqual(base.particles.map(p => p.hue))
      expect(recolorAmbientScene(scene, PRESETS[surface].accent), surface).toBe(false)
      expect(scene.particles.map(p => [p.x, p.y, p.phase, p.angle]), surface).toEqual(snapshot)
    }
  })

  it('입자가 왼쪽 아트워크 띠에만 몰리지 않고 작업 무대 전체로 퍼진다', () => {
    for (const surface of ARTWORK_SURFACE_IDS) {
      const scene = createAmbientScene(surface, 1440, 900, seededRng(21))
      const xs = scene.particles.map(p => p.x / 1440)
      const leftBand = xs.filter(x => x < 0.38).length / xs.length
      const rightHalf = xs.filter(x => x >= 0.5).length / xs.length
      expect(leftBand, surface).toBeLessThan(0.7)
      expect(rightHalf, surface).toBeGreaterThan(0.25)
    }
  })
})
