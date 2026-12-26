export const PROMPT_JSON_SCHEMA = JSON.stringify({
  type: 'object',
  properties: {
    tags: { type: 'array', items: { type: 'string' }, description: 'Danbooru/Gelbooru English tags' },
    caption: { type: 'string', description: 'At least two complete English sentences' },
    explanation_ko: { type: 'string', description: 'Brief Korean explanation, including the number of people' },
  },
  required: ['tags', 'caption', 'explanation_ko'],
  additionalProperties: false,
}, null, 2)

export function parseChatSchema(text: string): Record<string, unknown> {
  if (Array.from(text).length > 64000) throw Error('스키마는 64,000자 이하여야 합니다.')
  let schema: unknown
  try { schema = JSON.parse(text) } catch { throw Error('올바른 JSON을 입력하세요. 따옴표·쉼표·괄호를 확인해 주세요.') }
  if (!schema || typeof schema !== 'object' || Array.isArray(schema) || !Object.keys(schema).length) {
    throw Error('JSON 스키마는 비어 있지 않은 객체여야 합니다.')
  }
  return schema as Record<string, unknown>
}

function textField(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (Array.isArray(value) && value.every(v => typeof v === 'string')) {
    return value.map(v => v.trim()).filter(Boolean).join(', ')
  }
  return ''
}

/** Recognise the built-in tags + caption schema and common prompt pairs.
 * A null result means a plain text answer. Never send an unknown JSON blob as a prompt. */
export function chatPromptFields(content: string): { prompt: string; negative: string } | null {
  const raw = content.trim()
  const fence = raw.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)
  const text = fence ? fence[1].trim() : raw
  if (!/^[{[]/.test(text)) return null
  const invalid = { prompt: '', negative: '' }
  let data: Record<string, unknown>
  try { data = JSON.parse(text) } catch {
    // Allow prompt syntax such as {red|blue} and [day:night:0.5].
    return /^\{\s*"/.test(text) || /^```json/i.test(raw) ? invalid : null
  }
  if (Array.isArray(data)) return { prompt: textField(data), negative: '' }
  const pick = (...keys: string[]) => keys.map(k => textField(data[k])).find(Boolean) || ''
  const prompt = pick('prompt', 'positive_prompt', 'positivePrompt', 'positive')
    || [pick('tags'), pick('caption', 'natural_language', 'naturalLanguage')].filter(Boolean).join('\n')
  return { prompt, negative: pick('negative_prompt', 'negativePrompt', 'negative', 'negative_tags') }
}
