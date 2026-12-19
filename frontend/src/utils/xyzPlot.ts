export interface XYZAxisPreset {
  label: string
  values: string
}

export interface XYZAxisDefinition {
  id: string
  label: string
  type: 'integer' | 'number' | 'choice' | 'replace' | 'text'
  min?: number
  max?: number
  step?: number
  choices?: string[]
  placeholder?: string
  presets?: XYZAxisPreset[]
}

export function acceptCapabilityEvent(requestId: string, event: any): boolean {
  return event?.invalidated === true || (!!requestId && event?.requestId === requestId)
}

export function parseAxisValues(text: string, type: string): string[] {
  if (!text.trim()) return []
  if (type === 'number' || type === 'integer') {
    const number = '(-?\\d+(?:\\.\\d+)?)'
    const range = text.trim().match(new RegExp(`^${number}\\s*-\\s*${number}\\s*:\\s*${number}$`))
    if (range) {
      const start = Number(range[1]), end = Number(range[2]), step = Number(range[3])
      if (!Number.isFinite(step) || step <= 0 || end < start) throw new Error('범위 간격은 0보다 크고 끝값은 시작값 이상이어야 합니다.')
      const count = Math.floor((end - start) / step + 1e-8) + 1
      if (count > 256) throw new Error('XYZ 값은 축마다 최대 256개입니다.')
      return Array.from({ length: count }, (_, i) => String(Number((start + i * step).toFixed(8))))
    }
  }
  const values: string[] = []
  let quoted = false, value = ''
  for (let i = 0; i < text.length; i++) {
    const character = text[i]
    if (character === '"') {
      if (quoted && text[i + 1] === '"') { value += '"'; i++ }
      else quoted = !quoted
    } else if (character === ',' && !quoted) { values.push(value.trim()); value = '' }
    else value += character
  }
  if (quoted) throw new Error('값의 따옴표를 닫아 주세요.')
  values.push(value.trim())
  if (values.length > 256) throw new Error('XYZ 값은 축마다 최대 256개입니다.')
  return type === 'replace' ? values : values.filter(Boolean)
}

export function quoteAxisValue(value: string): string {
  return /[,"\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
}

export interface XYZResultImage {
  path: string
  label: string
  axes?: Record<string, unknown>
}

function resultAxes(image: XYZResultImage) {
  const values = new Map(Object.entries(image.axes ?? {}))
  if (values.size) return values

  // 축 정보 없이 "축=값, ..." 라벨만 있는 이전 결과도 지원한다.
  for (const part of image.label.split(/[,;]/)) {
    const index = part.indexOf('=')
    if (index < 1) continue
    const key = part.slice(0, index).trim()
    if (key) values.set(key, part.slice(index + 1).trim())
  }
  return values
}

export function buildXYZCsv(images: readonly XYZResultImage[]): string {
  // 편집 중인 다음 실험과 무관하게 결과에 기록된 축 순서로 열을 고정한다.
  const rows = images.map(resultAxes)
  const headers = [...new Set(rows.flatMap(row => [...row.keys()]))]
  const lines = [['index', 'path', 'label', ...headers].map(quoteAxisValue).join(',')]
  images.forEach((image, i) => {
    const values = headers.map(key => String(rows[i].get(key) ?? ''))
    lines.push([String(i + 1), image.path, image.label, ...values].map(quoteAxisValue).join(','))
  })
  return lines.join('\n')
}
