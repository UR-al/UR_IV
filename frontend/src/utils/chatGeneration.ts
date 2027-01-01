import type { ChatTagger } from './chatSettings'

export const MAX_CHAT_IMAGES = 4
export const EXTRACTION_FAMILIES = [
  { id: 'anima', label: 'Anima' }, { id: 'moss', label: 'MOSS' }, { id: 'krea2', label: 'Krea2' },
  { id: 'qwen', label: 'Qwen' }, { id: 'h3', label: 'H3' },
] as const
export type ExtractionFamily = typeof EXTRACTION_FAMILIES[number]['id']
export const IMAGE_FAMILIES = [...EXTRACTION_FAMILIES.filter(family => family.id !== 'h3'), { id: 'sdxl', label: 'SDXL' }] as const
export interface ChatExtraction {
  family: ExtractionFamily
  prompt: string
  negativePrompt: string
  tagText: string
  structured: Record<string, unknown>
}

export interface ChatArtifact {
  kind: 'image' | 'animated' | 'video' | 'audio'
  path: string
  filename?: string
  mime?: string
}
export interface GenerationRequest {
  mode: 'auto' | 'chat' | 'image' | 'video' | 'extract_prompt'
  family: 'current' | 'sdxl' | ExtractionFamily
  duration: number
  denoise: number
  hadImage?: boolean
  extractMode?: 'fast' | 'detailed'
  tagger?: ChatTagger
  negativePrompt?: string
}
export interface GenerationState {
  kind: 'image' | 'video' | 'extract_prompt'
  phase: string
  progress?: number
  message?: string
  elapsedMs?: number
}
export function canSendChatInput(mode: GenerationRequest['mode'], text: string, imageCount: number) {
  if (imageCount > MAX_CHAT_IMAGES) return false
  if (mode === 'extract_prompt') return imageCount > 0
  if (mode === 'image' || mode === 'video') return !!text.trim()
  return !!text.trim() || imageCount > 0
}
interface MediaMessage {
  requestId?: string
  pending?: boolean
  content: string
  error?: string
  generation?: GenerationState
  artifacts?: ChatArtifact[]
  extractions?: ChatExtraction[]
  generationRequest?: GenerationRequest
}

export function applyGenerationEvent(message: MediaMessage, event: Record<string, any>): boolean {
  if (!message.pending || !message.requestId || event.id !== message.requestId) return false
  const kind = event.kind === 'extract_prompt' || event.kind === 'video' ? event.kind : 'image'
  const progress = Number(event.progress)
  message.generation = {
    kind, phase: String(event.phase || 'preparing'), message: String(event.message || ''),
    progress: Number.isFinite(progress) ? Math.max(0, Math.min(100, progress)) : message.generation?.progress,
    elapsedMs: Number.isFinite(event.elapsedMs) ? Math.max(0, event.elapsedMs) : message.generation?.elapsedMs,
  }
  if (event.done) {
    message.pending = false
    delete message.requestId
    message.content = event.stopped ? '생성을 중지했습니다.'
      : String(event.message || (event.ok ? `${kind === 'video' ? '영상' : '이미지'} 생성 완료` : '생성에 실패했습니다.'))
    message.error = event.stopped || event.ok ? '' : String(event.error || '생성에 실패했습니다')
    if (kind === 'extract_prompt' && event.ok && !event.stopped) {
      const results = Array.isArray(event.results) ? event.results : [event.result]
      message.extractions = results.slice(0, MAX_CHAT_IMAGES).flatMap((raw: any) => {
        if (!raw || typeof raw.prompt !== 'string' || !raw.prompt.trim()) return []
        const family = EXTRACTION_FAMILIES.find(item => item.id === (raw.targetFamily || raw.family || message.generationRequest?.family))?.id
        if (!family) return []
        return [{ family, prompt: raw.prompt, negativePrompt: typeof raw.negativePrompt === 'string' ? raw.negativePrompt : '',
          tagText: typeof raw.tagText === 'string' ? raw.tagText : '',
          structured: raw.structured && typeof raw.structured === 'object' && !Array.isArray(raw.structured) ? raw.structured : {} }]
      })
      message.content = message.extractions.map(item => item.prompt).join('\n\n')
      if (!message.extractions.length) message.error = '추출 결과에서 프롬프트를 확인할 수 없습니다.'
    }
    message.artifacts = event.ok && !event.stopped && Array.isArray(event.artifacts)
      ? event.artifacts.filter((a: any) => a && ['image', 'animated', 'video', 'audio'].includes(a.kind)
        && typeof a.path === 'string' && a.path && !/^(https?|data|blob|javascript|file):/i.test(a.path))
        .map((a: any) => ({ kind: a.kind, path: a.path, filename: a.filename, mime: a.mime })) : []
  }
  return true
}

export function artifactMarkdown(artifact: ChatArtifact): string {
  const url = 'file:///' + encodeURI(artifact.path.replace(/\\/g, '/'))
    .replace(/[#?()]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase())
  return `[${artifact.kind === 'video' ? '생성 영상' : artifact.kind === 'audio' ? '생성 오디오' : '생성 이미지'}](<${url}>)`
}
