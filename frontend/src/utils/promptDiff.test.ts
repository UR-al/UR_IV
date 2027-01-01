import { describe, expect, it } from 'vitest'
import { compareImageTags, diffPromptParams, diffPromptTags, tokenizePromptTags } from './promptDiff'

describe('promptDiff', () => {
  it('counts unique tags before any display limit and preserves comparison order', () => {
    const tags = Array.from({ length: 47 }, (_, i) => 't' + i)
    const before = ['Shared', 'shared', ...tags].join(', ')
    const after = 'shared,Other\nother'
    expect(compareImageTags(before, after)).toEqual({ same: ['Shared'], removed: tags, added: ['Other'] })
    expect(compareImageTags(after, before).added).toEqual(tags)
  })

  it('tokenizes comma and newline separated tags while ignoring prompt comments', () => {
    const raw = '1girl, hatsune miku // character\n/* quality */ masterpiece, best quality\nsolo'
    expect(tokenizePromptTags(raw)).toEqual([
      '1girl',
      'hatsune miku',
      'masterpiece',
      'best quality',
      'solo',
    ])
  })

  it('computes ordered added, removed, and unchanged tags via LCS', () => {
    const res = diffPromptTags(
      '1girl, blue hair, standing, outdoor, sunset',
      '1girl, silver hair, standing, moonlight, sunset, cinematic lighting',
    )
    expect(res.hasChanges).toBe(true)
    expect(res.added).toEqual(['silver hair', 'moonlight', 'cinematic lighting'])
    expect(res.removed).toEqual(['blue hair', 'outdoor'])
    expect(res.unchanged).toEqual(['1girl', 'standing', 'sunset'])
    expect(res.entries).toEqual([
      { tag: '1girl', kind: 'unchanged' },
      { tag: 'blue hair', kind: 'removed' },
      { tag: 'silver hair', kind: 'added' },
      { tag: 'standing', kind: 'unchanged' },
      { tag: 'outdoor', kind: 'removed' },
      { tag: 'moonlight', kind: 'added' },
      { tag: 'sunset', kind: 'unchanged' },
      { tag: 'cinematic lighting', kind: 'added' },
    ])
  })

  it('treats case and repeated whitespace differences as unchanged', () => {
    const res = diffPromptTags('1girl,  Blue  Hair , solo', '1girl, blue hair, solo')
    expect(res.hasChanges).toBe(false)
    expect(res.added).toEqual([])
    expect(res.removed).toEqual([])
    expect(res.unchanged).toEqual(['1girl', 'blue hair', 'solo'])
  })

  it('handles empty inputs cleanly', () => {
    expect(diffPromptTags('', '').hasChanges).toBe(false)
    expect(diffPromptTags('', '1girl, solo')).toMatchObject({
      added: ['1girl', 'solo'],
      removed: [],
      unchanged: [],
      hasChanges: true,
    })
    expect(diffPromptTags('1girl, solo', '')).toMatchObject({
      added: [],
      removed: ['1girl', 'solo'],
      unchanged: [],
      hasChanges: true,
    })
  })

  it('diffs generation parameters including numeric normalization and size', () => {
    const res = diffPromptParams(
      { model: 'anima_v2.safetensors', steps: '28', cfg: '7.0', seed: 12345, width: 832, height: 1216 },
      { model: 'anima_v3.safetensors', steps: 28, cfg: 7, seed: -1, width: '1024', height: '1024' },
    )
    expect(res.hasChanges).toBe(true)
    expect(res.changed.map((e) => e.key)).toEqual(['model', 'size', 'seed'])
    const sizeEntry = res.entries.find((e) => e.key === 'size')!
    expect(sizeEntry).toEqual({
      key: 'size',
      label: '크기',
      before: '832×1216',
      after: '1024×1024',
      changed: true,
    })
    const cfgEntry = res.entries.find((e) => e.key === 'cfg')!
    expect(cfgEntry.changed).toBe(false)
    expect(cfgEntry.before).toBe('7')
    expect(cfgEntry.after).toBe('7')
  })
})
