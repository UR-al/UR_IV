import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Vue from 'vue'
import source from './ThemeFxOverlay.vue?raw'
import * as applyTheme from '../theme/applyTheme'
import * as artworkAssets from '../theme/artworkAssets'
import * as themeFxParticles from '../theme/themeFxParticles'
import * as particleColor from '../theme/particleColor'
import { compileSfc } from '../testing/compileSfc'
import { byClass, mountFake, type Mounted } from '../testing/fakeDomRenderer'
import type { ThemeFxState } from '../theme/themeFxParticles'

const spawnClickSpy = vi.fn(themeFxParticles.spawnClickBurst)
const spawnCelebrationSpy = vi.fn(themeFxParticles.spawnCelebrationBurst)

const ThemeFxOverlay = compileSfc(source, 'theme-fx-overlay-test', {
  '../theme/applyTheme': applyTheme,
  '../theme/artworkAssets': artworkAssets,
  '../theme/themeFxParticles': {
    ...themeFxParticles,
    spawnClickBurst: spawnClickSpy,
    spawnCelebrationBurst: spawnCelebrationSpy,
  },
  '../theme/particleColor': particleColor,
})

/** 마지막 호출 인자 (tsconfig lib 이 ES2022 `Array.at` 을 모른다). */
function lastCall<T extends unknown[]>(spy: { mock: { calls: T[] } }): T {
  const calls = spy.mock.calls
  return calls[calls.length - 1]
}

let mounted: Mounted | null = null
let winListeners: Record<string, Array<(e: any) => void>> = {}
let rafQueue: Array<(ts: number) => void> = []
let clock = 1000

function setupEnv(preset: string, overrides: Record<string, string> = {}) {
  spawnClickSpy.mockClear()
  spawnCelebrationSpy.mockClear()
  winListeners = {}
  rafQueue = []
  clock = 1000
  const storage = new Map<string, string>([
    ['theme.preset', preset],
    ['theme.overrides', JSON.stringify(overrides)],
    ['theme.artworkEnabled', 'true'],
    ['theme.bgAnimationEnabled', 'true'],
    ['theme.uiMotionEnabled', 'true'],
    ['theme.celebrationEnabled', 'true'],
  ])
  vi.stubGlobal('performance', { now: () => clock })
  vi.stubGlobal('requestAnimationFrame', vi.fn((cb: (ts: number) => void) => { rafQueue.push(cb); return rafQueue.length }))
  vi.stubGlobal('cancelAnimationFrame', vi.fn(() => { rafQueue = [] }))
  vi.stubGlobal('document', {
    hidden: false,
    documentElement: { style: { setProperty() {}, colorScheme: '' }, setAttribute() {} },
    addEventListener() {},
    removeEventListener() {},
  })
  vi.stubGlobal('window', {
    innerWidth: 1440,
    innerHeight: 900,
    devicePixelRatio: 1,
    localStorage: {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => { storage.set(k, String(v)) },
    },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener(name: string, fn: (e: any) => void) { (winListeners[name] ||= []).push(fn) },
    removeEventListener(name: string, fn: (e: any) => void) {
      winListeners[name] = (winListeners[name] || []).filter(cb => cb !== fn)
    },
  })
  applyTheme.bootTheme()
}

function attachCanvas(root: Mounted['root']) {
  const canvas = byClass(root, 'theme-fx-overlay')[0] as any
  if (!canvas) return
  canvas.getContext = () => ({
    fillStyle: '', strokeStyle: '', globalAlpha: 1, lineWidth: 1, lineCap: 'butt',
    clearRect: vi.fn(), save: vi.fn(), restore: vi.fn(), setTransform: vi.fn(), beginPath: vi.fn(),
    arc: vi.fn(), fill: vi.fn(), stroke: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), bezierCurveTo: vi.fn(),
    closePath: vi.fn(), translate: vi.fn(), rotate: vi.fn(), scale: vi.fn(),
    createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
  })
}

/** 클래스 목록으로 `matches`/`closest` 를 흉내 내는 가짜 요소 (자기 자신만 본다). */
function fakeElement(classes: string[]) {
  const matches = (selector: string) => selector.split(',').some((part) => {
    const want = part.trim().split('.').filter(Boolean)
    return part.trim().startsWith('.') && want.every(c => classes.includes(c.split(':')[0]))
  }) || (classes.includes('button') && /(^|,\s*)button/.test(selector))
  const el: any = { matches }
  el.closest = (selector: string) => (matches(selector) ? el : null)
  return el
}

/** 일반 버튼을 누른 pointerdown 을 흉내 낸다. */
function pressButton(x: number, y: number) {
  const target = fakeElement(['button'])
  for (const fn of winListeners.pointerdown || []) fn({ button: 0, target, clientX: x, clientY: y })
}

/** 설정의 테마 카드(`button.theme-preset`, 선택된 카드는 `.selected`)를 누른 pointerdown. */
function pressThemeCard(x: number, y: number, selected = false) {
  const target = fakeElement(['button', 'theme-preset', ...(selected ? ['selected'] : [])])
  for (const fn of winListeners.pointerdown || []) fn({ button: 0, target, clientX: x, clientY: y })
}

function lastFxState(): ThemeFxState {
  return lastCall(spawnClickSpy)[0]
}

beforeEach(() => setupEnv('cosmos'))

afterEach(() => {
  mounted?.unmount()
  mounted = null
  vi.unstubAllGlobals()
})

describe('ThemeFxOverlay 컴포넌트', () => {
  it('허브에서 작업 메뉴로 이어지는 카드만 클릭 입자를 생략한다', async () => {
    mounted = mountFake(ThemeFxOverlay, { paused: false })
    attachCanvas(mounted.root)
    await Vue.nextTick()
    const target = fakeElement(['button', 'family-card'])
    const press = () => {
      for (const fn of winListeners.pointerdown || []) fn({ button: 0, target, clientX: 280, clientY: 260 })
    }
    const querySelector = vi.fn().mockReturnValueOnce({}).mockReturnValue(null)
    Object.assign(document, { querySelector })
    press()
    expect(spawnClickSpy).not.toHaveBeenCalled()
    press()
    expect(spawnClickSpy).toHaveBeenCalledOnce()
  })

  it('작업 메뉴의 자체 효과나 드롭다운 텍스트에 전체 화면 버스트를 겹치지 않는다', async () => {
    mounted = mountFake(ThemeFxOverlay, { paused: false })
    attachCanvas(mounted.root)
    await Vue.nextTick()
    for (const cls of ['map-action', 'map-mode', 'map-title', 'csel-display', 'favorite-tap']) {
      const target = fakeElement(['button', cls])
      for (const fn of winListeners.pointerdown || []) fn({ button: 0, target, clientX: 90, clientY: 74 })
    }
    expect(spawnClickSpy).not.toHaveBeenCalled()
    pressButton(50, 50)
    expect(spawnClickSpy).toHaveBeenCalledOnce()
  })

  it('클릭 버스트는 현재 서피스로, 강조색 덮어쓰기가 없으면 accent=null(프리셋 시그니처 색)로 뿌린다', async () => {
    mounted = mountFake(ThemeFxOverlay, { paused: false })
    attachCanvas(mounted.root)
    await Vue.nextTick()
    pressButton(200, 120)
    expect(spawnClickSpy).toHaveBeenCalledTimes(1)
    const call = spawnClickSpy.mock.calls[0]
    expect(call[1]).toBe('cosmos')
    expect([call[2], call[3]]).toEqual([200, 120])
    expect(call[6]).toBeNull()
  })

  it('즐겨찾기는 별 위치에 축소된 효과를 한 번만 표시한다', async () => {
    mounted = mountFake(ThemeFxOverlay, { paused: false })
    attachCanvas(mounted.root)
    await Vue.nextTick()
    for (const fn of winListeners[themeFxParticles.THEME_FX_EVENT] || []) fn({ detail: { kind: 'favorite', x: 60, y: 32 } })
    expect(spawnClickSpy).toHaveBeenCalledTimes(1)
    const call = spawnClickSpy.mock.calls[0]
    expect([call[1], call[2], call[3], call[5]]).toEqual(['cosmos', 60, 32, 0.64])
  })

  it('강조색 덮어쓰기를 클릭·축하 버스트에 넘긴다', async () => {
    setupEnv('washi', { accent: '#2e7dd7' })
    mounted = mountFake(ThemeFxOverlay, { paused: false })
    attachCanvas(mounted.root)
    await Vue.nextTick()
    pressButton(50, 60)
    expect(spawnClickSpy.mock.calls[0][1]).toBe('washi')
    expect(spawnClickSpy.mock.calls[0][6]).toBe('#2E7DD7')

    for (const fn of winListeners[themeFxParticles.THEME_FX_EVENT] || []) fn({ detail: { kind: 'celebrate' } })
    expect(spawnCelebrationSpy).toHaveBeenCalledTimes(1)
    expect(spawnCelebrationSpy.mock.calls[0][1]).toBe('washi')
    expect(spawnCelebrationSpy.mock.calls[0][5]).toBe('#2E7DD7')
  })

  it('다른 테마 카드를 누르고 있는 동안에는 옛 테마 버스트를 뿌리지 않고, 테마가 바뀌면 그 자리에 새 테마 버스트를 한 번만 뿌린다', async () => {
    mounted = mountFake(ThemeFxOverlay, { paused: false })
    attachCanvas(mounted.root)
    await Vue.nextTick()

    // 먼저 일반 버튼으로 cosmos 입자를 남겨 둔다(테마가 바뀌면 지워져야 한다).
    pressButton(100, 100)
    const state = lastFxState()
    expect(state.particles.every(p => p.kind === 'sparkle')).toBe(true)
    clock += 2000
    spawnClickSpy.mockClear()

    // pointerdown(누름) → 버튼을 누르고 있는 동안 → click(→ setTheme) 순서
    pressThemeCard(640, 420)
    expect(spawnClickSpy).not.toHaveBeenCalled()
    clock += 110
    await Vue.nextTick()
    expect(spawnClickSpy).not.toHaveBeenCalled()

    applyTheme.setTheme({ preset: 'glacier' })
    await Vue.nextTick()

    expect(spawnClickSpy).toHaveBeenCalledTimes(1)
    const respawn = lastCall(spawnClickSpy)
    expect(respawn[1]).toBe('glacier')
    expect([respawn[2], respawn[3]]).toEqual([640, 420])
    expect(state.particles.length).toBeGreaterThan(0)
    expect(state.particles.every(p => p.kind === 'crystal')).toBe(true)
  })

  it('이미 선택된 테마 카드를 누르면 테마가 안 바뀌므로 지금 테마 색으로 바로 뿌린다', async () => {
    mounted = mountFake(ThemeFxOverlay, { paused: false })
    attachCanvas(mounted.root)
    await Vue.nextTick()
    pressThemeCard(300, 200, true)
    expect(spawnClickSpy).toHaveBeenCalledTimes(1)
    expect(lastCall(spawnClickSpy)[1]).toBe('cosmos')
  })

  it('한참 전 클릭이면 테마가 바뀔 때 옛 입자만 지우고 다시 뿌리지 않는다', async () => {
    mounted = mountFake(ThemeFxOverlay, { paused: false })
    attachCanvas(mounted.root)
    await Vue.nextTick()
    pressButton(10, 10)
    const state = lastFxState()
    const calls = spawnClickSpy.mock.calls.length

    clock += 5000
    applyTheme.setTheme({ overrides: { accent: '#FF5A5A' } })
    await Vue.nextTick()
    expect(spawnClickSpy.mock.calls.length).toBe(calls)
    expect(state.particles).toHaveLength(0)
    expect(state.rings).toHaveLength(0)
  })

  it('플랫 테마에서는 FX 캔버스가 없고 버스트도 뿌리지 않는다', async () => {
    setupEnv('dark')
    mounted = mountFake(ThemeFxOverlay, { paused: false })
    await Vue.nextTick()
    expect(byClass(mounted.root, 'theme-fx-overlay')).toHaveLength(0)
    pressButton(10, 10)
    expect(spawnClickSpy).not.toHaveBeenCalled()
  })
})
