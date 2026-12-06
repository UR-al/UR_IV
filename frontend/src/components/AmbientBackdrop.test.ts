import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Vue from 'vue'
import source from './AmbientBackdrop.vue?raw'
import * as applyTheme from '../theme/applyTheme'
import * as artworkAssets from '../theme/artworkAssets'
import * as ambientParticles from '../theme/ambientParticles'
import { compileSfc } from '../testing/compileSfc'
import { byClass, mountFake, type Mounted } from '../testing/fakeDomRenderer'

const AmbientBackdrop = compileSfc(source, 'ambient-backdrop-test', {
  '../theme/applyTheme': applyTheme,
  '../theme/artworkAssets': artworkAssets,
  '../theme/ambientParticles': ambientParticles,
})

let mounted: Mounted | null = null
let rafQueue: Array<{ id: number; cb: (ts: number) => void }> = []
let nextRafId = 1
let cancelRafSpy: ReturnType<typeof vi.fn>
let docListeners: Record<string, Array<() => void>> = {}
let mockDocHidden = false
let mockReducedMotion = false

function setupEnv(initialPreset = 'default') {
  rafQueue = []
  nextRafId = 1
  docListeners = {}
  mockDocHidden = false
  mockReducedMotion = false

  const storage = new Map<string, string>([
    ['theme.preset', initialPreset],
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

    // 실제 틱 2회 진행 확인 (33ms 프레임 스로틀 통과)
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
})
