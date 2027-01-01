import { describe, expect, it } from 'vitest'
import { compareImageTags, imageTags, imagePromptParts } from './promptDiff'
import { displayParameters, metadataFields, readGalleryMetadata, type PictureInfo } from './galleryMetadata'

const picture = (values: Partial<PictureInfo>) => ({ path: 'a.png', filename: 'a.png', ...values })

describe('메타데이터 패널과 비교 창', () => {
  it('비교 강조로 공백, 주석, 원문이 변하지 않는다', () => {
    const raw = 'clouds\n/* sky <lora:ghost:1> */  Sky,    <lora:sun:1>, (rain, bird:1.2), moon'
    const parts = imagePromptParts(raw, new Set(['sky', '(rain, bird:1.2)']))
    expect(parts.map(p => p.text).join('')).toBe(raw)
    expect(parts.filter(p => p.kind === 'added').map(p => p.text)).toEqual(['Sky', '(rain, bird:1.2)'])
    expect(parts.filter(p => p.kind === 'lora').map(p => p.text)).toEqual(['<lora:sun:1>'])
  })
  it('괄호·이스케이프를 보존하고 이어 붙인 LoRA를 별도로 비교한다', () => {
    const a = 'sky\\, dusk, (sea, stars:1.2), sky <lora:Harbor:0.7><lyco:X:1> // memo\nsun'
    expect(imageTags(a)).toEqual(['sky\\, dusk', '(sea, stars:1.2)', 'sky', '<lora:Harbor:0.7>', '<lyco:X:1>', 'sun'])
    expect(compareImageTags(a, a.replace('0.7', '0.4'))).toMatchObject({
      added: ['<lora:Harbor:0.4>'], removed: ['<lora:Harbor:0.7>'],
    })
  })
  it('구조화된 값과 0을 사용하고 큰 시드는 원래 숫자 그대로 표시한다', () => {
    const p = picture({
      parameters: { 'Model': 'rain, snow', 'Steps': 0, 'CFG scale': 0, Seed: Number('18446744073709551615') },
      params_line: 'Steps: 30, Seed: 18446744073709551615, Model: "rain, snow"',
      prompt: 'sky, <lora:A:0.7>', negative: 'bad hands <lyco:B:0.25>',
    })
    expect(metadataFields(p)).toMatchObject({ model: 'rain, snow', steps: '0', seed: '18446744073709551615', cfg: '0', lora: 'A:0.7 · B:0.25' })
    expect(metadataFields(picture({ params_line: 'Model: "one, two", Seed: 0, Sampler: Euler' }))).toMatchObject({
      model: 'one, two', seed: '0', sampler: 'Euler',
    })
  })
  it('PNG Info와 비교에서 끝자리만 다른 큰 시드를 구별하고 원본 값은 건드리지 않는다', () => {
    const params = { seed: Number('18446744073709551615'), Steps: 23 }
    const file = (value: string) => ({ parameters: params, params_line: 'Model: "sea, Seed: 2", Seed: ' + value })
    expect(displayParameters(file('18446744073709551614'))?.seed).toBe('18446744073709551614')
    expect(displayParameters(file('18446744073709551615'))?.seed).toBe('18446744073709551615')
    expect(displayParameters(file('broken'))).toBe(params)
    expect(displayParameters(file('5'))).toBe(params)
    expect(typeof params.seed).toBe('number')
  })
  it('ComfyUI 모델 연결 정보는 후보가 일치할 때만 표시하고 원래 태그는 수정하지 않는다', () => {
    const a = { display_loras: ['Harbor.safetensors:0.6'] }
    const p = picture({ prompt: 'sea', source: 'comfyui', prompt_candidates: [a, a] })
    expect(metadataFields(p).lora).toBe('Harbor.safetensors:0.6')
    expect(metadataFields({ ...p, prompt: 'sea <lora:Harbor.safetensors:0.6>' }).lora).toBe('Harbor.safetensors:0.6')
    expect(p.prompt).toBe('sea')
    expect(metadataFields({ ...p, prompt_candidates: [a, {}] }).lora).toBe('')
    expect(metadataFields(picture({ parameters: { 'Lora hashes': 'Lake: deadbeef' } })).lora).toBe('Lake: deadbeef')
  })
  it('같은 파일의 동시 요청은 공유하되 버전이 바뀌거나 실패하면 다시 읽는다', async () => {
    const calls: ((data: string) => void)[] = []
    const fetch = (path: string, version = '1') => readGalleryMetadata(path, version, async () => ({
      getImageExif(_p: string, cb: (data: string) => void) { calls.push(cb) },
    }))
    const a = fetch('A.png'), b = fetch('A.png'), c = fetch('A.png', '2')
    await Promise.resolve()
    expect(calls).toHaveLength(2)
    calls[1]!('{"prompt":"new","path":"untrusted.png","filename":"untrusted.png"}')
    calls[0]!('not-json')
    expect(await a).toMatchObject({ path: 'A.png', can_apply: false, unavailable: true })
    expect(await b).toEqual(await a)
    expect(await c).toMatchObject({ path: 'A.png', filename: 'A.png', prompt: 'new' })
    const retry = fetch('A.png')
    await Promise.resolve()
    calls[2]!('{"prompt":"sea"}')
    expect((await retry).prompt).toBe('sea')
  })
})
