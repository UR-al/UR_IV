import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Vue from 'vue'
import source from './AmbientBackdrop.vue?raw'
import * as applyTheme from '../theme/applyTheme'
import * as artworkAssets from '../theme/artworkAssets'
import * as ambientParticles from '../theme/ambientParticles'
import * as particleColor from '../theme/particleColor'
import { compileSfc } from '../testing/compileSfc'
import { byClass, mountFake, type Mounted } from '../testing/fakeDomRenderer'

const createSceneSpy = vi.fn(ambientParticles.createAmbientScene)
const recolorSceneSpy = vi.fn(ambientParticles.recolorAmbientScene)

const AmbientBackdrop = compileSfc(source, 'ambient-backdrop-test', {
  '../theme/applyTheme': applyTheme,
  '../theme/artworkAssets': artworkAssets,
  '../theme/ambientParticles': {
    ...ambientParticles,
    createAmbientScene: createSceneSpy,
    recolorAmbientScene: recolorSceneSpy,
  },
  '../theme/particleColor': particleColor,
})

/** 마지막 호출 인자 (tsconfig lib 이 ES2022 `Array.at` 을 모른다). */
function lastCall<T extends unknown[]>(spy: { mock: { calls: T[] } }): T {
  const calls = spy.mock.calls
  return calls[calls.length - 1]
}

let mounted: Mounted | null = null
let rafQueue: Array<{ id: number; cb: (ts: number) => void }> = []
let nextRafId = 1
let cancelRafSpy: ReturnType<typeof vi.fn>
let docListeners: Record<string, Array<() => void>> = {}
let mockDocHidden = false
let mockReducedMotion = false

function setupEnv(initialPreset = 'default', overrides: Record<string, string> = {}) {
  createSceneSpy.mockClear()
  recolorSceneSpy.mockClear()
  rafQueue = []
  nextRafId = 1
  docListeners = {}
  mockDocHidden = false
  mockReducedMotion = false

  const storage = new Map<string, string>([
    ['theme.preset', initialPreset],
    ['theme.overrides', JSON.stringify(overrides)],
    ['theme.artworkEnabled', 'true'],
    ['theme.bgAnimationEnabled', 'true'],
    ['theme.uiMotionEnabled', 'true'],
  ])
  const rootEl = {
    style: { setProperty() {}, colorScheme: '' },
    setAttribute() {},
  }
  cancelRafSpy = vi.fn((id: number) => {
    rafQueue = rafQueue.filter(entry => entry.id !== id)
  })
  vi.stubGlobal('requestAnimationFrame', vi.fn((cb: (ts: number) => void) => {
    const id = nextRafId++
    rafQueue.push({ id, cb })
    return id
  }))
  vi.stubGlobal('cancelAnimationFrame', cancelRafSpy)
  vi.stubGlobal('document', {
    get hidden() { return mockDocHidden },
    documentElement: rootEl,
    addEventListener(name: string, fn: () => void) { (docListeners[name] ||= []).push(fn) },
    removeEventListener(name: string, fn: () => void) {
      docListeners[name] = (docListeners[name] || []).filter(cb => cb !== fn)
    },
  })
  vi.stubGlobal('window', {
    innerWidth: 1280,
    innerHeight: 720,
    devicePixelRatio: 1,
    localStorage: {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => { storage.set(k, String(v)) },
    },
    matchMedia: () => ({
      get matches() { return mockReducedMotion },
      addEventListener() {},
    }),
    addEventListener() {},
    removeEventListener() {},
  })

  applyTheme.bootTheme()
}

function attachMockCanvasContext(root: Mounted['root']) {
  const canvas = byClass(root, 'ambient-canvas')[0] as any
  if (!canvas) return null
  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    globalAlpha: 1,
    lineWidth: 1,
    lineCap: 'butt',
    clearRect: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    setTransform: vi.fn(),
    beginPath: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    bezierCurveTo: vi.fn(),
    closePath: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    scale: vi.fn(),
    createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
  }
  canvas.getContext = () => ctx
  canvas.width = 0
  canvas.height = 0
  return ctx
}

beforeEach(() => {
  setupEnv('default')
})

afterEach(() => {
  mounted?.unmount()
  mounted = null
  vi.unstubAllGlobals()
})

describe('AmbientBackdrop 컴포넌트', () => {
  it('기본 플랫 테마(default)에서는 배경·캔버스를 렌더링하지 않고 rAF 도 돌리지 않는다', async () => {
    mounted = mountFake(AmbientBackdrop, { paused: false })
    await Vue.nextTick()
    expect(byClass(mounted.root, 'ambient-backdrop')).toHaveLength(0)
    expect(rafQueue).toHaveLength(0)
  })

  it('아트워크 테마(cosmos)로 전환하면 아트워크·스크림·캔버스가 켜지고, 생성 중(paused)에는 즉시 rAF 를 멈춘다', async () => {
    const paused = Vue.ref(false)
    mounted = mountFake(AmbientBackdrop, () => ({ paused: paused.value }))
    await Vue.nextTick()

    applyTheme.setTheme({ preset: 'cosmos', artworkEnabled: true, bgAnimationEnabled: true })
    await Vue.nextTick()
    const ctx = attachMockCanvasContext(mounted.root)
    await Vue.nextTick()

    expect(byClass(mounted.root, 'ambient-backdrop')).toHaveLength(1)
    expect(byClass(mounted.root, 'ambient-art')).toHaveLength(1)
    expect(byClass(mounted.root, 'ambient-scrim')).toHaveLength(1)
    expect(byClass(mounted.root, 'ambient-canvas')).toHaveLength(1)
    expect(ctx).not.toBeNull()
    expect(rafQueue.length).toBeGreaterThan(0)

    // 생성 시작(paused=true) → 즉시 cancelAnimationFrame 호출 및 루프 정지
    paused.value = true
    await Vue.nextTick()
    expect(cancelRafSpy).toHaveBeenCalled()
    expect(rafQueue).toHaveLength(0)

    // 생성 종료(paused=false) → 자동 재개
    paused.value = false
    await Vue.nextTick()
    await Vue.nextTick()
    expect(rafQueue.length).toBeGreaterThan(0)
  })

  it('비침을 바꿔도 장면을 재시작하지 않고 0%에서만 숨겨진 입자 루프를 멈춘다', async () => {
    setupEnv('cosmos')
    mounted = mountFake(AmbientBackdrop, { paused: false })
    attachMockCanvasContext(mounted.root)
    await Vue.nextTick()
    await Vue.nextTick()
    const count = createSceneSpy.mock.calls.length
    const backdrops = applyTheme.getThemeState().backdrops
    for (const amount of [55, 0, 26]) {
      backdrops.cosmos.amount = amount
      applyTheme.setTheme({ backdrops })
      await Vue.nextTick()
      await Vue.nextTick()
      expect(rafQueue.length > 0).toBe(amount > 0)
      expect(createSceneSpy).toHaveBeenCalledTimes(count)
    }
  })

  it('60fps 로 돈다 — 16.5 ms 로 흔들린 프레임도 건너뛰지 않고, 165 Hz 의 6 ms 프레임은 건너뛴다', async () => {
    setupEnv('cosmos')
    mounted = mountFake(AmbientBackdrop, { paused: false })
    const ctx = attachMockCanvasContext(mounted.root)
    await Vue.nextTick()
    await Vue.nextTick()
    expect(ctx).not.toBeNull()

    const run = (t: number) => { const next = rafQueue.shift()!; next.cb(t) }
    run(1000) // 첫 틱: 기준 시각만 잡고 그린다
    const drawsAfterFirst = ctx!.clearRect.mock.calls.length
    run(1016.5) // QtWebEngine rAF 흔들림(16.5 ms) — 반드시 한 걸음 나아간다
    expect(ctx!.clearRect.mock.calls.length).toBe(drawsAfterFirst + 1)
    run(1022.5) // 6 ms 뒤(165 Hz) — 60fps 상한이라 건너뛴다
    expect(ctx!.clearRect.mock.calls.length).toBe(drawsAfterFirst + 1)
    run(1033.2) // 앞 걸음에서 16.7 ms — 다시 나아간다
    expect(ctx!.clearRect.mock.calls.length).toBe(drawsAfterFirst + 2)
  })

  it('document.hidden 이 true 가 되면 rAF 를 즉시 정지하고, artworkEnabled/bgAnimationEnabled 를 독립 제어한다', async () => {
    setupEnv('botanical')
    mounted = mountFake(AmbientBackdrop, { paused: false })
    const ctx = attachMockCanvasContext(mounted.root)
    await Vue.nextTick()
    await Vue.nextTick()

    expect(byClass(mounted.root, 'ambient-art')).toHaveLength(1)
    expect(byClass(mounted.root, 'ambient-canvas')).toHaveLength(1)
    expect(ctx).not.toBeNull()
    expect(rafQueue.length).toBeGreaterThan(0)

    // 실제 틱 2회 진행 확인 (60fps 프레임 스로틀 통과)
    const firstTick = rafQueue.shift()!
    firstTick.cb(100)
    const secondTick = rafQueue.shift()!
    secondTick.cb(140)
    expect(ctx!.clearRect).toHaveBeenCalled()
    expect(ctx!.arc).toHaveBeenCalled()

    // 탭 숨김 → 즉시 일시정지
    mockDocHidden = true
    for (const fn of docListeners.visibilitychange || []) fn()
    await Vue.nextTick()
    expect(rafQueue).toHaveLength(0)

    // 탭 복귀 → 재개
    mockDocHidden = false
    for (const fn of docListeners.visibilitychange || []) fn()
    await Vue.nextTick()
    await Vue.nextTick()
    expect(rafQueue.length).toBeGreaterThan(0)

    // 아트워크만 끄기 → 일러스트는 숨고 캔버스는 유지 (decoupled)
    applyTheme.setTheme({ artworkEnabled: false })
    await Vue.nextTick()
    expect(byClass(mounted.root, 'ambient-art')).toHaveLength(0)
    expect(byClass(mounted.root, 'ambient-canvas')).toHaveLength(1)

    // 배경 움직임 끄기 → 캔버스 제거 및 rAF 정지
    applyTheme.setTheme({ bgAnimationEnabled: false })
    await Vue.nextTick()
    expect(byClass(mounted.root, 'ambient-canvas')).toHaveLength(0)
    expect(rafQueue).toHaveLength(0)
  })

  it('prefers-reduced-motion 이 활성이면 캔버스를 비활성화한다', async () => {
    setupEnv('washi')
    mockReducedMotion = true
    mounted = mountFake(AmbientBackdrop, { paused: false })
    await Vue.nextTick()

    expect(byClass(mounted.root, 'ambient-art')).toHaveLength(1)
    expect(byClass(mounted.root, 'ambient-canvas')).toHaveLength(0)
    expect(rafQueue).toHaveLength(0)
  })

  it('테마(서피스)를 바꾸면 새로고침 없이 새 서피스 팔레트로 장면을 다시 만든다', async () => {
    setupEnv('cosmos')
    mounted = mountFake(AmbientBackdrop, { paused: false })
    attachMockCanvasContext(mounted.root)
    await Vue.nextTick()
    await Vue.nextTick()
    expect(createSceneSpy).toHaveBeenCalledTimes(1)
    expect(createSceneSpy.mock.calls[0][0]).toBe('cosmos')
    expect(createSceneSpy.mock.calls[0][4]).toBeNull()

    applyTheme.setTheme({ preset: 'glacier' })
    await Vue.nextTick()
    await Vue.nextTick()
    const last = lastCall(createSceneSpy)
    expect(last[0]).toBe('glacier')
    expect(byClass(mounted.root, 'ambient-backdrop')[0].props['data-ambient-surface']).toBe('glacier')
  })

  it('강조색만 바뀌면(같은 서피스) 장면을 새로 섞지 않고 입자 자리는 그대로 둔 채 색만 바꾸고, 프리셋 색으로 되돌리면 시그니처 팔레트로 돌아간다', async () => {
    setupEnv('cosmos', { accent: '#3ddc84' })
    mounted = mountFake(AmbientBackdrop, { paused: false })
    attachMockCanvasContext(mounted.root)
    await Vue.nextTick()
    await Vue.nextTick()
    expect(createSceneSpy).toHaveBeenCalledTimes(1)
    expect(lastCall(createSceneSpy)[4]).toBe('#3DDC84')
    const scene = createSceneSpy.mock.results[0].value as ambientParticles.AmbientScene
    const positions = scene.particles.map(p => [p.x, p.y, p.phase])
    const greenHues = scene.particles.map(p => p.hue)

    // 색 선택기를 끄는 것처럼 여러 번 연달아 바꿔도 장면은 한 번도 새로 만들지 않는다.
    for (const accent of ['#FF5A5A', '#FF6A5A', '#FF7A5A']) {
      applyTheme.setTheme({ overrides: { accent } })
      await Vue.nextTick()
      await Vue.nextTick()
    }
    expect(createSceneSpy).toHaveBeenCalledTimes(1)
    expect(recolorSceneSpy).toHaveBeenCalledTimes(3)
    expect(scene.accent).toBe('#FF7A5A')
    expect(scene.particles.map(p => [p.x, p.y, p.phase])).toEqual(positions)
    expect(scene.particles.map(p => p.hue)).not.toEqual(greenHues)

    applyTheme.setTheme({ overrides: {} })
    await Vue.nextTick()
    await Vue.nextTick()
    expect(createSceneSpy).toHaveBeenCalledTimes(1)
    expect(scene.accent).toBeNull()
    expect(scene.particles.map(p => [p.x, p.y, p.phase])).toEqual(positions)
    expect(scene.particles.every(p => p.hue.startsWith('#'))).toBe(true)
  })

  it('생성 중(paused)에 테마를 바꿔도 루프는 멈춘 채 새 테마 장면을 한 프레임 그려 둔다', async () => {
    setupEnv('ember')
    mounted = mountFake(AmbientBackdrop, { paused: true })
    const ctx = attachMockCanvasContext(mounted.root)
    await Vue.nextTick()
    await Vue.nextTick()
    expect(rafQueue).toHaveLength(0)

    applyTheme.setTheme({ preset: 'washi' })
    await Vue.nextTick()
    await Vue.nextTick()
    expect(lastCall(createSceneSpy)[0]).toBe('washi')
    expect(ctx!.clearRect).toHaveBeenCalled()
    expect(rafQueue).toHaveLength(0)
  })
})
