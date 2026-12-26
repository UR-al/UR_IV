import { describe, expect, it } from 'vitest'
import { parseAxisValues, acceptCapabilityEvent, buildXYZCsv } from './xyzPlot'

describe('XYZ axis input', () => {
  it('supports decimal ranges and quoted resource names without unbounded loops', () => {
    expect(parseAxisValues('1-2:0.5', 'number')).toEqual(['1', '1.5', '2'])
    expect(parseAxisValues('"folder/model, v2.safetensors", other', 'choice')).toEqual(['folder/model, v2.safetensors', 'other'])
    expect(() => parseAxisValues('20-40:0', 'integer')).toThrow()
    expect(() => parseAxisValues('1-10000:1', 'integer')).toThrow()
  })
  it('only accepts the current backend query and clears errors without keeping old axes', () => {
    expect(acceptCapabilityEvent('new', { requestId: 'old', ok: true, axes: [{}] })).toBe(false)
    expect(acceptCapabilityEvent('new', { requestId: 'new', ok: false, axes: [] })).toBe(true)
    expect(acceptCapabilityEvent('new', { invalidated: true })).toBe(true)
  })
})

describe('XYZ result CSV', () => {
  it('keeps the recorded axis order and zero values even when the next plot uses other axes', () => {
    const results = [
      { path: 'one.png', label: 'Seed=0, Steps=24', axes: { Seed: 0, Steps: 24 } },
      { path: 'two.png', label: 'Seed=12, Steps=24', axes: { Steps: 24, Seed: 12 } },
    ]
    expect(buildXYZCsv(results)).toBe([
      'index,path,label,Seed,Steps',
      '1,one.png,"Seed=0, Steps=24",0,24',
      '2,two.png,"Seed=12, Steps=24",12,24',
    ].join('\n'))
    expect(buildXYZCsv([{ path: 'next.png', label: 'Shift=0', axes: { Shift: 0 } }]))
      .toBe('index,path,label,Shift\n1,next.png,Shift=0,0')
  })

  it('prefers structured axes to parsing commas and equals signs in the prompt', () => {
    const csv = buildXYZCsv([{
      path: '비교,1.png', label: 'Prompt S/R=sky, test=1', axes: {
        'Prompt S/R': 'sky, test=1\n"blue"', '[LoRA Mix] 블록 역할·구간 탐색': '#1=face+#2=surface',
      },
    }])
    expect(csv).toBe('index,path,label,Prompt S/R,[LoRA Mix] 블록 역할·구간 탐색\n'
      + '1,"비교,1.png","Prompt S/R=sky, test=1","sky, test=1\n""blue""",#1=face+#2=surface')
  })

  it('keeps columns aligned for older label-only results and missing values', () => {
    expect(buildXYZCsv([
      { path: 'one.png', label: 'Seed=123' },
      { path: 'two.png', label: 'Seed=456; Prompt S/R=a=b', axes: {} },
    ])).toBe([
      'index,path,label,Seed,Prompt S/R',
      '1,one.png,Seed=123,123,',
      '2,two.png,Seed=456; Prompt S/R=a=b,456,a=b',
    ].join('\n'))
  })
})
