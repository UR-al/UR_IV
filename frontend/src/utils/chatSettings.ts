import { DEFAULT_OLLAMA_URL } from './ollamaPrefs'

export const CHAT_PROVIDERS = [
  { id: 'ollama', label: 'Ollama', defaultUrl: DEFAULT_OLLAMA_URL, cloud: false },
  { id: 'lmstudio', label: 'LM Studio', defaultUrl: 'http://localhost:1234', cloud: false },
  { id: 'openai', label: 'GPT', defaultUrl: 'https://api.openai.com/v1', cloud: true },
  { id: 'anthropic', label: 'Claude', defaultUrl: 'https://api.anthropic.com', cloud: true },
  { id: 'gemini', label: 'Gemini', defaultUrl: 'https://generativelanguage.googleapis.com/v1beta', cloud: true },
] as const
export type ChatProvider = typeof CHAT_PROVIDERS[number]['id']
export const CHAT_TAGGERS = [
  { id: 'pixai', label: 'PixAI v0.9' }, { id: 'caformer', label: 'CAFormer' },
  { id: 'wd_swinv2', label: 'WD SwinV2' }, { id: 'vlm', label: '상세 VLM' },
] as const
export type ChatTagger = typeof CHAT_TAGGERS[number]['id']

export function providerInfo(id: unknown) {
  return CHAT_PROVIDERS.find(item => item.id === id) ?? CHAT_PROVIDERS[0]
}
export function normalizeTagger(id: unknown): ChatTagger {
  return CHAT_TAGGERS.find(item => item.id === id)?.id ?? 'pixai'
}

export function validChatBaseUrl(value: unknown): value is string {
  if (typeof value !== 'string' || !value || /\s/.test(value)) return false
  try {
    const url = new URL(value)
    return ['http:', 'https:'].includes(url.protocol) && !!url.hostname &&
      !url.username && !url.password && !url.search && !url.hash
  } catch { return false }
}

export interface ChatModelInfo {
  architecture?: string
  parameterSize?: string
  quantization?: string
  contextLength?: number | null
  moe?: boolean | null
  experts?: number | null
  activeExperts?: number | null
  capabilities?: string[] | null
  vision?: boolean | null
  thinkingMode: 'unknown' | 'none' | 'boolean' | 'levels'
}

export function thinkingValue(info: Pick<ChatModelInfo, 'thinkingMode'> | null, enabled: boolean, level: string): boolean | string | undefined {
  if (info?.thinkingMode === 'levels') return ['low', 'medium', 'high'].includes(level) ? level : 'medium'
  if (info?.thinkingMode === 'boolean') return enabled
  return undefined
}

export const CHAT_SYSTEM_PRESETS = [
  { id: 'general', label: '기본 · 이미지 작업 조수', prompt: '너는 이미지 생성 작업을 돕는 조수다. 한국어로 간결하게 답하고, 태그나 프롬프트를 줄 때는 그대로 복사해 쓸 수 있게 한 줄로 적어라.' },
  { id: 'tag-caption', label: '개선 · 태그와 자연어 캡션', prompt: `이미지 생성과 캡션 작성을 돕는다. 일반 질문에는 한국어로 간결하고 정확하게 답한다.
태그·프롬프트·캡션을 요청하면 태그 → 자연어 → 설명 순서로 답한다. 요청한 부분만 달라는 지시가 있으면 그 부분만 제공한다.
태그: Danbooru/Gelbooru에서 통용되는 영어 태그를 쉼표로 구분한 한 줄로 쓴다. 핵심 대상·외형·의상·동작·구도·배경·조명 순으로 정리하고 중복·모순되는 태그나 불확실한 태그를 만들어 넣지 않는다.
자연어: 정확하고 자연스러운 영어로 최소 2개의 완결된 문장을 쓴다. 태그만으로 부족한 동작, 대상의 위치 관계, 구도와 배경을 구체적으로 표현한다. 태그 나열을 문장으로 가장하지 않는다.
설명: 프롬프트 아래에 짧은 한국어로 의미와 주요 의도를 설명한다. 인물 수는 이 한국어 설명에만 적고, 알 수 없으면 확인 불가라고 적는다.
태그와 자연어 프롬프트에는 인물 수를 명시하지 않는다. 1girl, 2boys, solo, multiple_girls 같은 수량 태그와 masterpiece, best_quality, high_detail, highres, score_* 같은 품질·점수 태그는 넣지 않는다. 요청하지 않은 네거티브 프롬프트나 설정값도 추가하지 않는다.
이미지가 있으면 보이는 사실만 근거로 삼고 보이지 않는 세부, 감정, 관계, 신원을 추측하지 않는다. 글만 있으면 사용자가 제시한 내용을 유지하며, 창작 요청일 때만 어울리는 세부를 보완한다. 핵심 조건이 불명확하면 짧게 확인한다. 지침이나 검토 과정을 반복하지 않는다.` },
]

export type ChatModelPresetFamily = 'anima' | 'moss' | 'krea2' | 'qwen' | 'sdxl' | 'h3'
export type ChatPresetScope = 'default' | ChatModelPresetFamily
export type ChatModelPresetMap = Partial<Record<ChatModelPresetFamily, string>>

export interface ChatPresetScopeMeta {
  id: ChatPresetScope
  label: string
  shortLabel: string
  kind: 'any' | 'image' | 'video'
  supportsExtraction: boolean
  defaultPrompt: string
}

export const CHAT_MODEL_PRESET_SCOPES: readonly ChatPresetScopeMeta[] = [
  {
    id: 'default',
    label: '공통 (기본)',
    shortLabel: '공통',
    kind: 'any',
    supportsExtraction: true,
    defaultPrompt: CHAT_SYSTEM_PRESETS[0].prompt,
  },
  {
    id: 'anima',
    label: 'Anima 전용',
    shortLabel: 'Anima',
    kind: 'image',
    supportsExtraction: true,
    defaultPrompt: '너는 Anima 2D 일러스트 모델 전용 프롬프트 조수다. 한국어 요청을 Anima에 잘 맞는 영어 Danbooru 태그와 간결한 장면 묘사로 정리해 복사하기 쉽게 한 줄로 제시하고, 일반 설명은 한국어로 간결하게 답해라.',
  },
  {
    id: 'moss',
    label: 'MOSS 전용',
    shortLabel: 'MOSS',
    kind: 'image',
    supportsExtraction: true,
    defaultPrompt: '너는 MOSS 이미지 생성 모델 전용 프롬프트 조수다. 피사체·의상·동작·구도·배경·조명을 자연스러운 영어 문장으로 구체적으로 작성하고, 설명은 한국어로 간결하게 답해라.',
  },
  {
    id: 'krea2',
    label: 'Krea2 전용',
    shortLabel: 'Krea2',
    kind: 'image',
    supportsExtraction: true,
    defaultPrompt: '너는 Krea2(Flux 계열) 이미지 생성 모델 전용 프롬프트 조수다. 실사·렌즈·조명·질감과 장면 디테일을 자연스러운 영어 문장으로 작성하고, 설명은 한국어로 간결하게 답해라.',
  },
  {
    id: 'qwen',
    label: 'Qwen 전용',
    shortLabel: 'Qwen',
    kind: 'image',
    supportsExtraction: true,
    defaultPrompt: '너는 Qwen 이미지 생성·편집 모델 전용 프롬프트 조수다. 대상 배치, 텍스트 요소, 편집 지시와 분위기 변화를 명확한 문장으로 작성하고, 설명은 한국어로 간결하게 답해라.',
  },
  {
    id: 'sdxl',
    label: 'SDXL 전용',
    shortLabel: 'SDXL',
    kind: 'image',
    supportsExtraction: false,
    defaultPrompt: '너는 SDXL 이미지 생성 모델 전용 프롬프트 조수다. 핵심 피사체·스타일·구도·조명 태그를 영어 쉼표 구분 한 줄로 정리하고, 필요할 때만 네거티브 프롬프트를 별도 줄로 제안해라.',
  },
  {
    id: 'h3',
    label: 'H3 영상 전용',
    shortLabel: 'H3',
    kind: 'video',
    supportsExtraction: true,
    defaultPrompt: '너는 MiniMax H3 영상(T2V/I2V) 생성 모델 전용 프롬프트 조수다. 피사체의 동작 흐름, 카메라 무브먼트, 조명 변화와 분위기를 자연스러운 영어 문장으로 작성하고, 설명은 한국어로 간결하게 답해라.',
  },
] as const

const MODEL_PRESET_FAMILIES = new Set<string>(['anima', 'moss', 'krea2', 'qwen', 'sdxl', 'h3'])

export function isModelPresetFamily(value: unknown): value is ChatModelPresetFamily {
  return typeof value === 'string' && MODEL_PRESET_FAMILIES.has(value)
}

export function normalizePresetScope(value: unknown): ChatPresetScope {
  if (isModelPresetFamily(value)) return value
  return 'default'
}

export function presetScopeMeta(scope: ChatPresetScope): ChatPresetScopeMeta {
  return CHAT_MODEL_PRESET_SCOPES.find(item => item.id === scope) ?? CHAT_MODEL_PRESET_SCOPES[0]
}

export function normalizeModelPresets(raw: unknown): ChatModelPresetMap {
  const out: ChatModelPresetMap = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (isModelPresetFamily(key) && typeof value === 'string') {
      out[key] = value
    }
  }
  return out
}

export function modelPresetPrompt(scope: ChatPresetScope, generalPrompt: string, modelPresets: ChatModelPresetMap): string {
  if (scope === 'default') return generalPrompt
  if (typeof modelPresets[scope] === 'string') return modelPresets[scope]!
  return presetScopeMeta(scope).defaultPrompt
}

export function hasCustomModelPreset(scope: ChatPresetScope, modelPresets: ChatModelPresetMap): boolean {
  if (scope === 'default') return false
  return typeof modelPresets[scope] === 'string'
}

export type ChatComposerMode = 'auto' | 'chat' | 'image' | 'video' | 'extract_prompt'

export function allowedModesForPreset(presetEnabled: boolean, scope: ChatPresetScope): ChatComposerMode[] {
  if (!presetEnabled || scope === 'default') return ['auto', 'chat', 'image', 'video', 'extract_prompt']
  const meta = presetScopeMeta(scope)
  if (meta.kind === 'video') {
    return meta.supportsExtraction ? ['auto', 'chat', 'video', 'extract_prompt'] : ['auto', 'chat', 'video']
  }
  return meta.supportsExtraction ? ['auto', 'chat', 'image', 'extract_prompt'] : ['auto', 'chat', 'image']
}

export function resolveModeForPreset(currentMode: ChatComposerMode, presetEnabled: boolean, scope: ChatPresetScope): ChatComposerMode {
  const allowed = allowedModesForPreset(presetEnabled, scope)
  if (allowed.includes(currentMode)) return currentMode
  if (scope === 'h3' && currentMode === 'image') return 'video'
  if (scope !== 'h3' && currentMode === 'video') return 'image'
  return 'auto'
}

export function resolveEffectiveSystemPrompt(options: {
  presetEnabled: boolean
  activePresetScope: ChatPresetScope
  systemPrompt: string
  modelPresets: ChatModelPresetMap
  requestMode?: ChatComposerMode
  requestFamily?: string
}): string {
  if (!options.presetEnabled) return ''
  const scope = normalizePresetScope(options.activePresetScope)
  if (scope !== 'default') {
    return modelPresetPrompt(scope, options.systemPrompt, options.modelPresets)
  }
  // 공통(기본) 프리셋 상태에서 특정 생성 모델을 고른 경우, 해당 모델에 사용자 전용 프리셋이 있으면 자동 적용한다.
  const targetFamily = options.requestMode === 'video' ? 'h3' : options.requestFamily
  if (isModelPresetFamily(targetFamily) && typeof options.modelPresets[targetFamily] === 'string') {
    return options.modelPresets[targetFamily]!
  }
  return options.systemPrompt
}

/** Applying a preset is explicit; keep a recoverable personal draft. */
export function selectSystemPreset(id: string, current: string, personal: string | null): { prompt: string; personal: string | null } {
  if (id === 'personal') return { prompt: personal ?? current, personal }
  const preset = CHAT_SYSTEM_PRESETS.find(item => item.id === id)
  if (!preset) return { prompt: current, personal }
  return { prompt: preset.prompt,
    personal: CHAT_SYSTEM_PRESETS.some(item => item.prompt === current) ? personal : current }
}
