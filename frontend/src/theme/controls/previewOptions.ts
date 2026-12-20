/** Only display options belong here. Never save image paths, prompts or metadata. */
export const previewSliders = [
  { key: 'size', label: '격자 썸네일 크기', unit: 'px', min: 60, max: 136, step: 2, initial: 68 },
  { key: 'inset', label: '이미지 여백', unit: 'px', min: 0, max: 48, step: 1, initial: 15 },
  { key: 'zoom', label: '확대 배율', unit: '%', min: 110, max: 250, step: 5, initial: 210 },
] as const
export const previewFields = [
  { key: 'prompt', label: '프롬프트' }, { key: 'seed', label: '시드' },
  { key: 'settings', label: '파라미터' }, { key: 'model', label: '모델명' },
] as const
export const previewFlags = [
  { key: 'hover', label: '마우스를 올리면 확대' },
  { key: 'glow', label: '배경 잔광' },
] as const

export interface PreviewOptions {
  /** Shared by T2I, I2I and inpaint. Keep the original key for saved preferences. */
  t2iHistory: 'column' | 'grid'
  size: number
  inset: number
  zoom: number
  prompt: boolean
  seed: boolean
  settings: boolean
  model: boolean
  hover: boolean
  glow: boolean
}

export function normalizePreview(value?: unknown): PreviewOptions {
  const data = value && typeof value === 'object' ? value as Partial<PreviewOptions> : {}
  // A legacy size may have been written by an unrelated preview change. Only
  // an explicit layout choice should pack workspace history into multiple columns.
  const opts = { t2iHistory: data.t2iHistory === 'grid' ? 'grid' : 'column',
    prompt: true, seed: true, settings: true, model: false, hover: false, glow: true } as PreviewOptions
  for (const { key, min, max, step, initial } of previewSliders) {
    const raw = data[key]
    const val = typeof raw === 'number' && Number.isFinite(raw) ? raw : initial
    opts[key] = Math.min(max, Math.max(min, min + Math.round((val - min) / step) * step))
  }
  for (const { key } of [...previewFields, ...previewFlags]) {
    if (typeof data[key] === 'boolean') opts[key] = data[key]
  }
  return opts
}

export function readPreview(raw?: string | null) {
  try {
    return normalizePreview(JSON.parse(raw === undefined ? localStorage.getItem('studioPreview') || '{}' : raw || '{}'))
  } catch { return normalizePreview() }
}

export function previewSummary(opts: PreviewOptions, fields: {
  seed?: string; steps?: string; cfg?: string; model?: string
}) {
  return [
    opts.seed && fields.seed && '시드 ' + fields.seed,
    opts.settings && fields.steps && '스텝 ' + fields.steps,
    opts.settings && fields.cfg && 'CFG ' + fields.cfg,
    opts.model && fields.model,
  ].filter(Boolean).join('　')
}
