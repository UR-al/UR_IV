import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { rangePosition, vMotifRange } from './motifRange'
import { normalizePreview, previewSummary, readPreview } from './previewOptions'
import { PRESETS } from '../presets'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('artwork controls', () => {
  it('reads the actual range including negatives, non-zero minima and invalid bounds', () => {
    const pct = (min: string, max: string, valueAsNumber: number) => rangePosition({ min, max, valueAsNumber })
    expect(pct('', '', 25)).toBe(.25)
    expect(pct('-1', '1', 0)).toBe(.5)
    expect(pct('50', '150', 100)).toBe(.5)
    expect(pct('0', '1', .75)).toBe(.75)
    expect(pct('0', '0', .5)).toBe(0)
    expect(pct('0', '1', NaN)).toBe(0)
    expect(pct('0', '1', -1)).toBe(0)
    expect(pct('0', '1', 10)).toBe(1)
  })

  it('waits for v-model, handles rapid keyboard and pointer changes and releases listeners', async () => {
    vi.useFakeTimers()
    const root = { dataset: { surface: 'ember', uiMotion: 'on' } }
    vi.stubGlobal('document', { documentElement: root })
    const props = new Map<string, string>()
    const input = Object.assign(new EventTarget(), {
      style: {
        getPropertyValue: (k: string) => props.get(k) ?? '',
        setProperty: (k: string, v: string) => props.set(k, v),
      },
      min: '-2', max: '2', valueAsNumber: 2, dataset: {} as Record<string, string>,
    }) as unknown as HTMLInputElement
    const directive = vMotifRange as Record<'mounted' | 'updated' | 'beforeUnmount', (el: HTMLInputElement) => void>
    directive.mounted(input)
    input.valueAsNumber = 0
    await nextTick()
    expect(props.get('--iv-ratio')).toBe('0.5')
    input.valueAsNumber = 1
    directive.updated(input)
    await nextTick()
    expect(props.get('--iv-ratio')).toBe('0.75')
    input.valueAsNumber = -2
    input.dispatchEvent(new Event('input'))
    expect(input.dataset).toMatchObject({ wake: 'right', stroke: 'drag' })
    vi.advanceTimersByTime(150)
    expect(input.dataset.stroke).toBe('release')
    input.dispatchEvent(Object.assign(new Event('pointerdown'), { isPrimary: true, button: 0 }))
    input.valueAsNumber = 2
    input.dispatchEvent(new Event('input'))
    vi.advanceTimersByTime(705)
    expect(input.dataset).toMatchObject({ wake: 'left', stroke: 'drag' })
    input.dispatchEvent(new Event('pointercancel'))
    expect(input.dataset.stroke).toBeUndefined()
    root.dataset.uiMotion = 'off'
    input.valueAsNumber = -1
    input.dispatchEvent(new Event('input'))
    expect(props.get('--iv-ratio')).toBe('0.25')
    expect(input.dataset.stroke).toBeUndefined()
    root.dataset.uiMotion = 'on'
    input.dispatchEvent(new Event('input'))
    directive.updated(input)
    directive.beforeUnmount(input)
    input.valueAsNumber = -2
    input.dispatchEvent(new Event('input'))
    await nextTick()
    expect(props.get('--iv-ratio')).toBe('0.25')
    expect(input.dataset.stroke).toBeUndefined()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('registers the range directive in every view, including lazy views and popovers', () => {
    const sources = import.meta.glob<string>('../../**/*.vue', { query: '?raw', import: 'default', eager: true })
    const sliders = Object.entries(sources).flatMap(([file, src]) =>
      (src.match(/<input\b[^>]*?type=["']range["'][^>]*>/g) ?? []).map(tag => ({ file, tag })))
    expect(sliders.length).toBeGreaterThan(0)
    expect(sliders.filter(({ tag }) => !tag.includes('v-motif-range'))).toEqual([])
  })

  it('keeps contrast for custom accents across all artwork themes', async () => {
    const { contrastRatio, resolveTheme } = await import('../applyTheme')
    for (const [id, preset] of Object.entries(PRESETS)) {
      if (preset.surface === 'flat') continue
      const custom = resolveTheme(id, { accent: preset['motif-panel'] })
      expect(contrastRatio(custom['motif-key'], preset['motif-panel'])).toBeGreaterThanOrEqual(4.5)
      expect(custom['motif-key']).toBe(custom['motif-symbol'])
    }
  })
})

describe('studio preview', () => {
  it('rejects damaged values, clamps to slider steps and keeps only approved display keys', () => {
    const base = normalizePreview()
    expect(base).toMatchObject({ size: 68, inset: 15, zoom: 210, hover: false, glow: true })
    expect(readPreview('invalid')).toEqual(base)
    expect(readPreview('null')).toEqual(base)
    expect(normalizePreview({ zoom: Infinity, seed: 0, prompt: 'text', hover: 'false', path: 'local' })).toEqual(base)
    expect(normalizePreview({ zoom: 182, size: 139, inset: -1, prompt: false })).toEqual({
      ...base, zoom: 180, size: 136, inset: 0, prompt: false,
    })
  })
  it('keeps seed, settings and model independently optional and never shows missing fields', () => {
    const fields = { seed: '0', cfg: '5', steps: '28', model: 'Model' }
    const opts = normalizePreview()
    expect(previewSummary(opts, fields)).toBe('시드 0　스텝 28　CFG 5')
    expect(previewSummary({ ...opts, seed: false, settings: false, model: true }, fields)).toBe('Model')
    expect(previewSummary(opts, {})).toBe('')
  })
})
