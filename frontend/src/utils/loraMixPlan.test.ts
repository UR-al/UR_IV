import { describe, expect, it } from 'vitest'
import { computeLoraMixPreview, normalizeLoraMix } from './loraMixPlan'

const STACK = [
  { name: 'ANIMA\\artist_a.safetensors', weight: 100, enabled: true, triggerWords: [] },
  { name: 'ANIMA\\artist_b.safetensors', weight: 100, enabled: true, triggerWords: [] },
]

describe('loraMixPlan', () => {
  it('computes L2 cap at 1.0 and allows raising limit to 1.5 (with and without fit)', () => {
    const cap1 = computeLoraMixPreview(STACK, normalizeLoraMix({ on: true, norm: 'l2', limit: 1.0 }))
    expect(cap1).toHaveLength(1)
    expect(cap1[0].group).toBe('style')
    expect(cap1[0].members[0].final).toBeCloseTo(Math.SQRT1_2, 5)
    expect(cap1[0].members[1].final).toBeCloseTo(Math.SQRT1_2, 5)

    // L2 of (1, 1) = 1.414 <= 1.5 -> unchanged when fit=false
    const cap15 = computeLoraMixPreview(STACK, normalizeLoraMix({ on: true, norm: 'l2', limit: 1.5, fit: false }))
    expect(cap15[0].factor).toBeCloseTo(1.0, 5)
    expect(cap15[0].members[0].final).toBeCloseTo(1.0, 5)

    // With fit=true, scales up to limit 1.5 (each = 1.5 / sqrt(2) ≈ 1.06066)
    const fit15 = computeLoraMixPreview(STACK, normalizeLoraMix({ on: true, norm: 'l2', limit: 1.5, fit: true }))
    expect(fit15[0].members[0].final).toBeCloseTo(1.5 / Math.SQRT2, 5)
  })

  it('supports L1 sum cap, off mode, and per-entry group exclusion', () => {
    const l1 = computeLoraMixPreview(STACK, normalizeLoraMix({ on: true, norm: 'l1', limit: 1.0 }))
    expect(l1[0].members[0].final).toBeCloseTo(0.5, 5)
    expect(l1[0].members[1].final).toBeCloseTo(0.5, 5)

    const grouped = computeLoraMixPreview([
      { ...STACK[0], mixGroup: 'style' },
      { ...STACK[1], mixGroup: 'off' },
    ], normalizeLoraMix({ on: true, norm: 'l2', limit: 1.0, apply_all: true }))
    expect(grouped).toHaveLength(1)
    expect(grouped[0].members).toHaveLength(1)
    expect(grouped[0].members[0].shortName).toBe('artist_a')
  })
})
