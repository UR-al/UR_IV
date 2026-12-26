import { describe, expect, it, vi, afterEach } from 'vitest'
import { bootTheme, getThemeState, reconcileTheme, setTheme, type ThemePersistPayload } from '../applyTheme'
import { ARTWORK_SURFACE_IDS } from '../artworkAssets'
import { DESIGNS, normalizeLoaders } from './loaders'
import { useGenerationProgress } from '../../composables/useGenerationProgress'

afterEach(() => { vi.unstubAllGlobals() })

describe('per-theme generation art', () => {
  it('keeps all 20 approved designs, defaulting to trails and the whale', () => {
    const options = normalizeLoaders()
    expect(Object.keys(options)).toEqual(ARTWORK_SURFACE_IDS)
    for (const id of ARTWORK_SURFACE_IDS) {
      expect(DESIGNS[id].compact).toHaveLength(2)
      expect(options[id].compact).toBe('B')
      expect(DESIGNS[id].full).toHaveLength(['cosmos', 'abyssal'].includes(id) ? 2 : 1)
      expect(options[id].full).toBe(id === 'cosmos' ? 'B' : 'A')
    }
  })

  it('filters broken or unsupported preferences independently', () => {
    expect(normalizeLoaders({ cosmos: null, ember: { full: 'B', compact: 'C' }, abyssal: { full: 'B' }, a: 1 }))
      .toEqual({ ...normalizeLoaders(), abyssal: { full: 'B', compact: 'B' } })
    expect(normalizeLoaders({ washi: { compact: 'A' } }).washi).toEqual({ full: 'A', compact: 'A' })
  })

  it('round trips independently of preset changes and lets disk win after boot', () => {
    const store = new Map<string,string>()
    vi.stubGlobal('window', { localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
    } })
    bootTheme()
    const loaders = getThemeState().loaders
    loaders.cosmos = { full: 'A', compact: 'B' }
    loaders.ember.compact = 'A'
    expect(getThemeState().loaders.ember.compact).toBe('B')
    const saved: ThemePersistPayload[] = []
    setTheme({ loaders, preset: 'cosmos' }, p => saved.push(p))
    setTheme({ preset: 'glacier' })
    loaders.ember.compact = 'B'
    bootTheme()
    expect(getThemeState().loaders).toEqual(saved[0].themeGenerationLoaders)
    expect(getThemeState().loaders.ember.compact).toBe('A')
    expect(reconcileTheme({ themeGenerationLoaders: saved[0].themeGenerationLoaders })).toBeNull()
    reconcileTheme({ themeGenerationLoaders: { abyssal: { full: 'B', compact: 'A' } } })
    expect(getThemeState().loaders.abyssal).toEqual({ full: 'B', compact: 'A' })
    expect(getThemeState().loaders.cosmos.full).toBe('B')
    expect(getThemeState().preset).toBe('glacier')
  })
})

describe('generation layout', () => {
  it.each([
    [false, false, 'full'], [true, false, 'compact'], [true, true, 'compact'], [false, true, 'compact'],
  ] as const)('selects once for previous=%s and previews=%s', (previous, previews, kind) => {
    const job = useGenerationProgress()
    job.begin(previous, previews)
    expect(job.kind.value).toBe(kind)
    job.update(0, 100)
    expect(job.steps.value).toBeNull()
    job.update(8, 20)
    expect(job.steps.value).toEqual({ step: 8, total: 20 })
    expect(job.percent.value).toBe(40)
    job.preview('iVBORw0K')
    expect(job.kind.value).toBe(kind)
    expect(!!job.frame.value).toBe(previews)
    job.update(20, 20)
    expect(job.kind.value).toBe(kind)
    job.finish()
    job.update(20, 20)
    job.preview('UklGRxxxx')
    expect(job.running.value).toBe(false)
    expect(job.frame.value).toBe('')
    expect(job.steps.value).toBeNull()
    expect(job.eta.value).toBe('')
    expect(job.percent.value).toBe(0)
  })

  it('resets for consecutive jobs, ignoring invalid progress and stale frames', () => {
    const job = useGenerationProgress()
    job.begin(true, true)
    job.update(10, 24)
    job.preview('/9j/AAAA')
    job.begin(false, false)
    expect(job.kind.value).toBe('full')
    expect(job.frame.value).toBe('')
    for (const step of [Infinity, -1, NaN]) job.update(step, 24)
    job.update(1, 0)
    expect(job.steps.value).toBeNull()
    job.update(50, 24)
    expect(job.percent.value).toBe(100)
  })
})
