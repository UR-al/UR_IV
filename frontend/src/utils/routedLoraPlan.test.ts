import { describe, expect, it } from 'vitest'
import {
  SIBLING_NOTE,
  addRoutedFile,
  normalizeRouted,
  routedLoraTag,
  routedPlan,
  routedSummary,
  runKey,
} from './routedLoraPlan'

const MULTI_META = {
  run: 'multi7',
  triggers: ['@alpha', '@beta', '@gamma'],
  labels: ['alpha', 'beta', 'gamma'],
  axis: 'artist',
  strip_trigger: true,
  parents: [],
}

describe('routedLoraPlan', () => {
  it('computes L2-normalized artist coefficients and rc=1 tag matching studio_routed.py', () => {
    const state = normalizeRouted({
      on: true,
      cap: 'auto',
      files: [{
        on: true,
        name: 'ANIMA\\multi7-000010.safetensors',
        strength: 1.0,
        shared: 'auto',
        artists: { '@alpha': 1.0, '@beta': 1.0 },
        meta: MULTI_META,
      }],
    })
    const plans = routedPlan(state, true)
    expect(plans).toHaveLength(1)
    expect(plans[0].strength).toBeCloseTo(1.0, 6)
    expect(plans[0].shared).toBeCloseTo(1.0, 6)
    expect(plans[0].coefs[0][1]).toBeCloseTo(Math.SQRT1_2, 6)
    expect(plans[0].coefs[1][1]).toBeCloseTo(Math.SQRT1_2, 6)
    expect(routedLoraTag(plans[0])).toBe(
      '<lora:ANIMA\\multi7-000010.safetensors:1:rc=1:sh=1:mf=0.707107:e0=0.707107:e1=0.707107>',
    )
    const summary = routedSummary(plans)
    expect(summary[0].artists.map(a => a.label)).toEqual(['alpha', 'beta'])

    // Single artist at 0.5 scales auto shared to 0.5; no artist selected keeps shared-only at 1.0
    const half = routedPlan(normalizeRouted({
      on: true, cap: 'auto',
      files: [{ on: true, name: 'm.safetensors', strength: 1.0, shared: 'auto', artists: { '@alpha': 0.5 }, meta: MULTI_META }],
    }), true)
    expect(half[0].shared).toBeCloseTo(0.5, 6)
    expect(half[0].magnitude_factor).toBeCloseTo(1.0, 6)

    const sharedOnly = routedPlan(normalizeRouted({
      on: true, cap: 'auto',
      files: [{ on: true, name: 'm.safetensors', strength: 1.0, shared: 'auto', artists: {}, meta: MULTI_META }],
    }), true)
    expect(sharedOnly[0].coefs).toEqual([])
    expect(sharedOnly[0].shared).toBe(1.0)
  })

  it('skips parent run when child append file is active and zeros sibling shared', () => {
    const parent = {
      on: true, name: 'base_run.safetensors', strength: 1.0, shared: 'auto' as const,
      artists: { '@a': 1.0 },
      meta: { run: 'base_run', triggers: ['@a'], labels: ['a'], strip_trigger: true, parents: [] },
    }
    const childA = {
      on: true, name: 'child_a.safetensors', strength: 1.0, shared: 'auto' as const,
      artists: { '@a': 1.0 },
      meta: { run: 'child_a', triggers: ['@a', '@b'], labels: ['a', 'b'], strip_trigger: true, parents: ['base_run'] },
    }
    const childB = {
      on: true, name: 'child_b.safetensors', strength: 1.0, shared: 'auto' as const,
      artists: { '@c': 1.0 },
      meta: { run: 'child_b', triggers: ['@a', '@c'], labels: ['a', 'c'], strip_trigger: true, parents: ['base_run'] },
    }
    const plans = routedPlan(normalizeRouted({ on: true, cap: 'auto', files: [parent, childA, childB] }), true)
    expect(plans.map(p => p.run)).toEqual(['child_a', 'child_b'])
    expect(plans[0].shared).toBe(1.0)
    expect(plans[1].shared).toBe(0.0)
    expect(plans[1].note).toBe(SIBLING_NOTE)
  })

  it('returns empty plan when off or non-Anima, and normalizes runKey', () => {
    const { state } = addRoutedFile(normalizeRouted(null), 'ANIMA\\multi7-000012.safetensors', MULTI_META)
    expect(state.on).toBe(true)
    expect(state.files).toHaveLength(1)
    expect(routedPlan(state, false)).toEqual([])
    expect(runKey('ANIMA\\LoKr\\Multi7-000012.safetensors')).toBe('multi7')
  })

  it('honors adjustable routed.limit (e.g. 1.5) matching studio_routed.py', () => {
    const state = normalizeRouted({
      on: true,
      cap: 'auto',
      limit: 1.5,
      files: [{
        on: true,
        name: 'ANIMA\\multi7-000010.safetensors',
        strength: 1.0,
        shared: 'auto',
        artists: { '@alpha': 1.0, '@beta': 1.0 },
        meta: MULTI_META,
      }],
    })
    expect(state.limit).toBe(1.5)
    const plans = routedPlan(state, true)
    // sqrt(1^2 + 1^2) = 1.4142 <= 1.5 -> artist weights stay 1.0 each!
    expect(plans[0].coefs[0][1]).toBeCloseTo(1.0, 6)
    expect(plans[0].coefs[1][1]).toBeCloseTo(1.0, 6)
  })
})
