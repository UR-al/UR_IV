import { getBackend } from '../bridge.js'
import { mediaVersion } from './mediaVersions'
import { filenameOf, isImage, mediaLabel } from './mediaKind'
import type { ExifParams } from './exifPayload'
import { stripPromptComments } from './promptComments'
import { imageLoraPattern } from './promptDiff'

export interface PictureInfo {
  path: string
  filename: string
  source?: string
  mediaType?: string
  size?: string
  prompt?: string
  negative?: string
  raw?: string
  params?: ExifParams | null
  params_line?: string
  parameters?: Record<string, unknown>
  can_apply?: boolean
  unavailable?: boolean
  [key: string]: any
}

export function pictureStub(path: string): PictureInfo {
  return { path, filename: filenameOf(path), mediaType: mediaLabel(path), size: '—' }
}

type Reader = { getImageExif?: (path: string, cb: (json: string) => void) => void }
const pending = new Map<string, Promise<PictureInfo>>()

/** 미리보기·패널이 동시에 읽을 때만 요청을 공유한다. 원본 워크플로는 캐시하지 않는다. */
export function readGalleryMetadata(path: string, version = mediaVersion(path), backend: () => Promise<Reader> = getBackend) {
  const stub = pictureStub(path)
  if (!path || !isImage(path)) return Promise.resolve(stub)
  const key = path + '\0' + version
  const active = pending.get(key)
  if (active) return active
  const request = new Promise<PictureInfo>((resolve) => {
    const timer = setTimeout(fail, 10000)
    function fail() {
      clearTimeout(timer)
      resolve({ ...stub, unavailable: true, can_apply: false })
    }
    backend().then(api => {
      if (!api?.getImageExif) return fail()
      api.getImageExif(path, json => {
        try {
          const data = JSON.parse(json)
          if (!data || typeof data !== 'object' || Array.isArray(data) || data.error) return fail()
          clearTimeout(timer)
          resolve({ ...stub, ...data, path, filename: stub.filename })
        } catch { fail() }
      })
    }).catch(fail)
  }).finally(() => pending.delete(key))
  pending.set(key, request)
  return request
}

function displayValue(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
}

// 구 브리지의 params_line 또는 JS 안전 정수 범위를 넘는 시드에만 사용한다.
function lineValues(line: string) {
  const result = new Map<string, string>()
  const fields = /(?:^|,)\s*([^,:]+):\s*("(?:\\.|[^"\\])*"|[^,]*)/g
  for (const [, name, value] of line.matchAll(fields)) {
    if (!name || !value) continue
    let raw = value.trim()
    if (raw.startsWith('"')) {
      try { raw = JSON.parse(raw) } catch { /* 불완전한 값도 원문 표기 */ }
    }
    result.set(name.trim().toLowerCase(), raw)
  }
  return result
}

/** JSON 숫자로 정밀도를 잃은 시드만 원본 표기로 복원한다. 생성에 쓰는 parameters는 바꾸지 않는다. */
export function displayParameters(data?: Pick<PictureInfo, 'parameters' | 'params_line'> | null) {
  const fields = data?.parameters
  if (!fields || !data?.params_line) return fields
  const key = Object.keys(fields).find(k => k.trim().toLowerCase() === 'seed')
  if (!key) return fields
  const seed = fields[key]
  if (typeof seed !== 'number' || Number.isSafeInteger(seed)) return fields
  const exact = lineValues(data.params_line).get('seed')
  return exact && /^-?\d+$/.test(exact) && Number(exact) === seed ? { ...fields, [key]: exact } : fields
}

export function connectedLoras(data?: PictureInfo | null): string[] {
  const candidates = data?.prompt_candidates
  if (!Array.isArray(candidates) || !candidates.length) return []
  const first = candidates[0]?.display_loras
  if (!Array.isArray(first) || !first.length || !first.every(v => typeof v === 'string')) return []
  // 서로 다른 샘플러의 LoRA를 하나로 합치면 이미지와 무관한 조합이 된다.
  return candidates.every(c => Array.isArray(c?.display_loras) && c.display_loras.length === first.length
    && first.every((v, i) => c.display_loras[i] === v)) ? first : []
}

export function parameterReader(data?: PictureInfo | null) {
  const fields = new Map(Object.entries(displayParameters(data) ?? {}).map(([k, v]) => [k.trim().toLowerCase(), v]))
  const legacy = !fields.size ? lineValues(data?.params_line || '') : null
  return function field(key: string) {
    return displayValue(fields.get(key)) || legacy?.get(key) || ''
  }
}

export function metadataFields(data?: PictureInfo | null) {
  const field = parameterReader(data)
  const loras = connectedLoras(data).slice()
  const fromModel = new Set(loras)
  for (const text of [data?.prompt, data?.negative]) {
    if (!text) continue
    const pieces = stripPromptComments(text).split(imageLoraPattern)
    for (let i = 1; i < pieces.length; i += 2) {
      const value = pieces[i]!.replace(/^<(?:lora|lyco):/i, '').slice(0, -1)
      if (!fromModel.has(value)) loras.push(value)
    }
  }
  return {
    model: field('model') || data?.params?.model?.replace(/^Model:\s*/i, '') || '',
    seed: field('seed'),
    sampler: field('sampler'),
    scheduler: field('schedule type') || field('scheduler'),
    steps: field('steps'),
    cfg: field('cfg scale') || field('cfg'),
    lora: loras.join(' · ') || field('lora hashes') || field('lora'),
  }
}
