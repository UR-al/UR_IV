import { afterEach, describe, expect, it, vi } from 'vitest'
import { PRESETS, PRESET_IDS } from './presets'
import {
  applyColors,
  bootTheme,
  contrastRatio,
  getSurfaceForPreset,
  getThemeState,
  isArtworkPreset,
  reconcileTheme,
  resolveTheme,
  setTheme,
  subscribeTheme,
  type ThemePersistPayload,
  type ThemeRootLike,
} from './applyTheme'
import { ARTWORK_BY_SURFACE, ARTWORK_SURFACE_IDS, getArtworkUrl } from './artworkAssets'
import { normalizeLoaders } from './generation/loaders'
import { normalizeBackdrops } from './backdrop'

function createMockRoot(): {
  root: ThemeRootLike
  attrs: Map<string, string>
  vars: Map<string, string>
} {
  const attrs = new Map<string, string>()
  const vars = new Map<string, string>()
  const root: ThemeRootLike = {
    style: {
      setProperty(name: string, value: string) {
        vars.set(name, value)
      },
      colorScheme: '',
    },
    setAttribute(name: string, value: string) {
      attrs.set(name, value)
    },
  }
  return { root, attrs, vars }
}

function createMemoryStorage(initial: Record<string, string> = {}) {
  const store = new Map(Object.entries(initial))
  return {
    store,
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => { store.set(k, String(v)) },
    removeItem: (k: string) => { store.delete(k) },
    clear: () => { store.clear() },
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('9개 테마 프리셋 계약 (기본 3종 + 아트워크 6종)', () => {
  it('배경 이어짐은 6종 모두 26%로 시작하고 테마마다 비침과 기존 모드를 따로 기억한다', () => {
    const { root, attrs, vars } = createMockRoot()
    const storage = createMemoryStorage({ 'theme.preset': 'cosmos' })
    vi.stubGlobal('document', { documentElement: root })
    vi.stubGlobal('window', { localStorage: storage })
    bootTheme()
    const choices = getThemeState().backdrops
    expect(Object.keys(choices)).toEqual(ARTWORK_SURFACE_IDS)
    for (const choice of Object.values(choices)) expect(choice).toEqual({ connected: true, amount: 26 })
    expect(attrs.get('data-backdrop')).toBe('flow')
    expect(vars.get('--iv-reveal')).toBe('0.26')
    choices.cosmos.amount = 0
    choices.ember = { connected: false, amount: 45 }
    expect(getThemeState().backdrops.cosmos.amount).toBe(26)
    const saved: ThemePersistPayload[] = []
    setTheme({ backdrops: choices }, p => saved.push(p))
    expect(saved[0].themeBackdrops).toEqual(choices)
    expect(vars.get('--iv-reveal')).toBe('0')
    setTheme({ preset: 'ember' })
    bootTheme()
    expect(attrs.get('data-backdrop')).toBe('classic')
    expect(getThemeState().backdrops.ember.amount).toBe(45)
    setTheme({ preset: 'washi' })
    expect(vars.get('--iv-reveal')).toBe('0.26')
    reconcileTheme({ themeBackdrops: { washi: { amount: 88 }, cosmos: { amount: -20 }, ember: { amount: '5' } } })
    expect(vars.get('--iv-reveal')).toBe('0.55')
    expect(getThemeState().backdrops.cosmos.amount).toBe(0)
    expect(getThemeState().backdrops.ember.amount).toBe(26)
    reconcileTheme(saved[0])
    expect(getThemeState().backdrops).toEqual(choices)
    for (const preset of ['dark', 'default', 'light']) {
      setTheme({ preset })
      expect(attrs.get('data-backdrop')).toBe('classic')
    }
    setTheme({ preset: 'cosmos', artworkEnabled: false })
    expect(attrs.get('data-backdrop')).toBe('classic')
  })

  it('기본 3종과 아트워크 6종이 정확한 라벨·모드·서피스로 존재한다', () => {
    expect(PRESET_IDS).toEqual([
      'default', 'dark', 'light',
      'cosmos', 'botanical', 'abyssal', 'ember', 'washi', 'glacier',
    ])

    const expectedMeta: Record<string, { label: string; mode: string; surface: string }> = {
      default: { label: '기본', mode: 'dark', surface: 'flat' },
      dark: { label: '다크', mode: 'dark', surface: 'flat' },
      light: { label: '라이트', mode: 'light', surface: 'flat' },
      cosmos: { label: '코스모스 · 우주', mode: 'dark', surface: 'cosmos' },
      botanical: { label: '보태니컬 · 숲', mode: 'dark', surface: 'botanical' },
      abyssal: { label: '어비설 · 심해', mode: 'dark', surface: 'abyssal' },
      ember: { label: '엠버 · 등불', mode: 'dark', surface: 'ember' },
      washi: { label: '와시 · 벚꽃', mode: 'light', surface: 'washi' },
      glacier: { label: '글레이셔 · 빙하', mode: 'light', surface: 'glacier' },
    }

    for (const [id, meta] of Object.entries(expectedMeta)) {
      expect(PRESETS[id].label, id).toBe(meta.label)
      expect(PRESETS[id].mode, id).toBe(meta.mode)
      expect(PRESETS[id].surface, id).toBe(meta.surface)
      expect(getSurfaceForPreset(id), id).toBe(meta.surface)
      expect(isArtworkPreset(id), id).toBe(meta.surface !== 'flat')
    }
  })

  it('기본 3종(default/dark/light)의 핵심 색 토큰은 변하지 않는다', () => {
    expect(PRESETS.default['bg-primary']).toBe('#0A0A0A')
    expect(PRESETS.default.accent).toBe('#C9A227')
    expect(PRESETS.dark['bg-primary']).toBe('#050505')
    expect(PRESETS.dark.accent).toBe('#FACC15')
    expect(PRESETS.light['bg-primary']).toBe('#F4F4F2')
    expect(PRESETS.light.accent).toBe('#775C00')
  })

  it('모든 아트워크 서피스가 번들 에셋 경로를 가진다', () => {
    expect(ARTWORK_SURFACE_IDS).toHaveLength(6)
    for (const surface of ARTWORK_SURFACE_IDS) {
      expect(ARTWORK_BY_SURFACE[surface]).toBeTruthy()
      expect(getArtworkUrl(surface)).toBeTruthy()
    }
    expect(getArtworkUrl('flat')).toBeNull()
    expect(getArtworkUrl('unknown')).toBeNull()
  })

  it('9개 프리셋 전부가 모든 배경면(버튼·호버 포함)에서 WCAG AA >= 4.5:1 을 통과한다', () => {
    const bgs = ['bg-primary', 'bg-secondary', 'bg-card', 'bg-input', 'bg-button', 'bg-button-hover']
    const textKeys = [
      'text-primary', 'text-secondary', 'text-muted',
      'state-info-fg', 'state-alert-fg', 'state-ok-fg', 'state-warn-fg',
      'tag-person', 'tag-scene', 'tag-pose', 'tag-wear', 'tag-fx', 'tag-nsfw', 'tag-neutral',
    ]

    for (const id of PRESET_IDS) {
      const colors = resolveTheme(id)
      for (const fg of textKeys) {
        for (const bg of bgs) {
          expect(contrastRatio(colors[fg], colors[bg]), `${id}: ${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5)
        }
      }
      for (const bg of bgs) {
        expect(contrastRatio(colors.edge, colors[bg]), `${id}: edge on ${bg}`).toBeGreaterThanOrEqual(3.0)
      }
      for (const role of ['info', 'alert', 'ok', 'warn']) {
        expect(contrastRatio('#FFFFFF', colors[`state-${role}`]), `${id}: white on state-${role}`).toBeGreaterThanOrEqual(4.5)
      }
      expect(contrastRatio(colors['on-accent'], colors['accent-fill']), `${id}: on-accent on accent-fill`).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio(colors['on-accent'], colors['accent-fill-hover']), `${id}: on-accent on accent-fill-hover`).toBeGreaterThanOrEqual(4.5)
    }
  })
})

describe('분리된 서피스·모션 설정과 DOM 속성 계약', () => {
  it('keeps the summit flag preference when reloading or switching artwork', () => {
    const storage = createMemoryStorage({})
    vi.stubGlobal('window', { localStorage: storage })
    bootTheme()
    expect(getThemeState().menuOptions.summitFlag).toBe(true)
    const saved: ThemePersistPayload[] = []
    setTheme({ preset: 'glacier', menuOptions: { ...getThemeState().menuOptions, summitFlag: false } }, p => saved.push(p))
    expect(saved[0].themeMenuOptions.summitFlag).toBe(false)
    setTheme({ preset: 'cosmos' })
    bootTheme()
    expect(getThemeState().menuOptions.summitFlag).toBe(false)
    reconcileTheme({ themeMenuOptions: { motion: false, summitFlag: 'false' } })
    expect(getThemeState().menuOptions.summitFlag).toBe(true)
  })

  it('restores the rail speed, motion and per-theme captions from disk and the boot cache', () => {
    const storage = createMemoryStorage({})
    vi.stubGlobal('window', { localStorage: storage })
    bootTheme()
    expect(getThemeState().menuOptions).toEqual({ motion: true, speed: 100, names: {}, summitFlag: true })
    const saved: ThemePersistPayload[] = []
    setTheme({ menuOptions: { motion: false, speed: 75, names: { cosmos: true, ember: false }, summitFlag: true } }, p => saved.push(p))
    expect(saved[0].themeMenuOptions).toEqual({ motion: false, speed: 75, names: { cosmos: true, ember: false }, summitFlag: true })
    bootTheme()
    expect(getThemeState().menuOptions).toEqual(saved[0].themeMenuOptions)
    expect(reconcileTheme({ themeMenuOptions: saved[0].themeMenuOptions })).toBeNull()
    reconcileTheme({ themeMenuOptions: { motion: true, speed: 800, names: { cosmos: false, unknown: true, washi: 'no' } } })
    expect(getThemeState().menuOptions).toEqual({ motion: true, speed: 150, names: { cosmos: false }, summitFlag: true })
    expect(getThemeState().uiMotionEnabled).toBe(true)
  })

  it('메타데이터(mode/label/surface)는 CSS 변수로 내보내지 않고 data-* 속성으로 세운다', () => {
    const { root, attrs, vars } = createMockRoot()
    const colors = resolveTheme('cosmos')
    applyColors(colors, {
      preset: 'cosmos',
      artworkEnabled: true,
      bgAnimationEnabled: true,
      uiMotionEnabled: true,
      reducedMotion: false,
      root,
    })

    expect(vars.has('--mode')).toBe(false)
    expect(vars.has('--label')).toBe(false)
    expect(vars.has('--surface')).toBe(false)
    expect(vars.get('--bg-primary')).toBe('#070914')
    expect(attrs.get('data-theme-mode')).toBe('dark')
    expect(attrs.get('data-theme-preset')).toBe('cosmos')
    expect(attrs.get('data-surface')).toBe('cosmos')
    expect(attrs.get('data-artwork')).toBe('on')
    expect(attrs.get('data-bg-anim')).toBe('on')
    expect(attrs.get('data-ui-motion')).toBe('on')
  })

  it('기본 플랫 테마에서는 artworkEnabled=true 여도 data-artwork="off" 와 data-surface="flat" 이다', () => {
    const { root, attrs } = createMockRoot()
    applyColors(resolveTheme('default'), {
      preset: 'default',
      artworkEnabled: true,
      bgAnimationEnabled: true,
      uiMotionEnabled: true,
      reducedMotion: false,
      root,
    })

    expect(attrs.get('data-theme-preset')).toBe('default')
    expect(attrs.get('data-surface')).toBe('flat')
    expect(attrs.get('data-artwork')).toBe('off')
    expect(attrs.get('data-ui-motion')).toBe('on')
  })

  it('prefers-reduced-motion 이 켜지면 bg-anim 과 ui-motion 을 즉시 off 로 내린다', () => {
    const { root, attrs } = createMockRoot()
    applyColors(resolveTheme('washi'), {
      preset: 'washi',
      artworkEnabled: true,
      bgAnimationEnabled: true,
      uiMotionEnabled: true,
      reducedMotion: true,
      root,
    })

    expect(attrs.get('data-theme-mode')).toBe('light')
    expect(attrs.get('data-surface')).toBe('washi')
    expect(attrs.get('data-artwork')).toBe('on')
    expect(attrs.get('data-bg-anim')).toBe('off')
    expect(attrs.get('data-ui-motion')).toBe('off')
  })

  it('bootTheme · setTheme · reconcileTheme 가 localStorage 와 ui_prefs 페이로드를 동기화한다', () => {
    const { root, attrs } = createMockRoot()
    const storage = createMemoryStorage({
      'theme.preset': 'glacier',
      'theme.artworkEnabled': 'true',
      'theme.bgAnimationEnabled': 'false',
      'theme.uiMotionEnabled': 'true',
    })
    vi.stubGlobal('document', { documentElement: root })
    vi.stubGlobal('window', {
      localStorage: storage,
      matchMedia: () => ({ matches: false, addEventListener() {} }),
    })

    bootTheme()
    expect(getThemeState()).toMatchObject({
      preset: 'glacier',
      menuEnabled: true,
      artworkEnabled: true,
      bgAnimationEnabled: false,
      uiMotionEnabled: true,
    })
    expect(attrs.get('data-theme-preset')).toBe('glacier')
    expect(attrs.get('data-surface')).toBe('glacier')
    expect(attrs.get('data-artwork')).toBe('on')
    expect(attrs.get('data-bg-anim')).toBe('off')
    expect(attrs.get('data-ui-motion')).toBe('on')

    const persisted: ThemePersistPayload[] = []
    const observed: string[] = []
    const unsub = subscribeTheme((state) => observed.push(`${state.preset}:${state.artworkEnabled}:${state.uiMotionEnabled}`))

    setTheme({ preset: 'ember', artworkEnabled: false, uiMotionEnabled: false, menuEnabled: false }, (p) => persisted.push(p))
    expect(persisted).toHaveLength(1)
    expect(persisted[0]).toEqual({
      theme: 'ember',
      themeOverrides: {},
      themeArtworkEnabled: false,
      themeBgAnimationEnabled: false,
      themeUiMotionEnabled: false,
      themeMenuEnabled: false,
      themeMenuOptions: { motion: true, speed: 100, names: {}, summitFlag: true },
      themeGenerationLoaders: normalizeLoaders(),
      themeBackdrops: normalizeBackdrops(),
      themeCelebrationEnabled: true,
    })
    expect(storage.store.get('theme.preset')).toBe('ember')
    expect(storage.store.get('theme.artworkEnabled')).toBe('false')
    expect(storage.store.get('theme.uiMotionEnabled')).toBe('false')
    expect(storage.store.get('theme.menuEnabled')).toBe('false')
    expect(attrs.get('data-artwork')).toBe('off')
    expect(attrs.get('data-ui-motion')).toBe('off')
    expect(attrs.get('data-celebration')).toBe('on')

    setTheme({ celebrationEnabled: false }, (p) => persisted.push(p))
    expect(persisted[1].themeCelebrationEnabled).toBe(false)
    expect(storage.store.get('theme.celebrationEnabled')).toBe('false')
    expect(attrs.get('data-celebration')).toBe('off')

    // 디스크에서 온 설정으로 복원 (reconcileTheme)
    const changed = reconcileTheme({
      theme: 'abyssal',
      themeMenuEnabled: true,
      themeArtworkEnabled: true,
      themeBgAnimationEnabled: true,
      themeUiMotionEnabled: true,
      themeCelebrationEnabled: true,
    })
    expect(changed).not.toBeNull()
    expect(getThemeState().menuEnabled).toBe(true)
    expect(attrs.get('data-theme-preset')).toBe('abyssal')
    expect(attrs.get('data-surface')).toBe('abyssal')
    expect(attrs.get('data-artwork')).toBe('on')
    expect(attrs.get('data-bg-anim')).toBe('on')
    expect(attrs.get('data-ui-motion')).toBe('on')
    expect(attrs.get('data-celebration')).toBe('on')
    expect(observed).toEqual(['ember:false:false', 'ember:false:false', 'abyssal:true:true'])

    // 같은 설정으로 다시 부르면 불필요한 리페인트를 건너뛴다
    expect(
      reconcileTheme({
        theme: 'abyssal',
        themeArtworkEnabled: true,
        themeBgAnimationEnabled: true,
        themeUiMotionEnabled: true,
        themeCelebrationEnabled: true,
      }),
    ).toBeNull()

    unsub()
  })
})
