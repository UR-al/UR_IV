import { parsePrompt, type PromptPart } from './promptEditor'

export const categoryNames = {
  person: '인물', visual: '외형·의상', motion: '동작·표정', scene: '배경·사물',
  light: '시간·빛', lora: 'LoRA', wildcard: '와일드카드', comment: '주석', general: '일반',
} as const
export type PromptCategory = keyof typeof categoryNames
export type CategoryLookup = (tag: string) => string
export type DisplayPart = PromptPart & {
  tone: PromptCategory
  duplicate: boolean
  conflict: boolean
  changed: boolean
}

// Mirrors the categories in core.prompt_deep_clean, with additional non-destructive hints.
const colors = 'black blonde brown red blue green white pink purple silver orange grey'.split(' ')
const opposites: [string, string[]][] = [
  ['머리색', colors.map(c => c + ' hair')],
  ['눈색', 'blue red green brown yellow purple pink grey black orange'.split(' ').map(c => c + ' eyes')],
  ['머리 길이', ['short hair', 'long hair', 'very long hair', 'medium hair']],
  ['포즈', ['standing', 'sitting', 'lying', 'kneeling', 'squatting']],
  ['시간대', ['day', 'night', 'sunset', 'sunrise']],
  ['시간대', ['night', 'daytime']], ['시간대', ['night sky', 'day']],
  ['장소', ['indoors', 'outdoors']], ['달 모양', ['full moon', 'crescent moon']],
  ['눈', ['open eyes', 'closed eyes']], ['시선', ['looking at viewer', 'looking away']],
  ['표정', ['smile', 'frown']], ['구도', ['full body', 'close-up']],
]

export function categoryOf(p: PromptPart, lookup: CategoryLookup): PromptCategory {
  if (p.comment) return 'comment'
  if (p.lora) return 'lora'
  if (p.wildcard) return 'wildcard'
  const key = p.key
  if (/^(?:\d+\+?(?:boys?|girls?|others?|people|women|men)|solo|multiple (?:girls|boys)|no humans|(?:male|female) focus|group|couple)$/.test(key)) return 'person'
  if (/(?:^| )(?:day|night|daytime|morning|evening|dusk|dawn|twilight|moon|sunrise|sunset|light|glow|moonlight|lights|sunlight|lighting|backlighting|starlight|light rays|golden hour|shooting star|aurora)$/.test(key)) return 'light'
  if (/^(?:(?:strong )?wind|windy|motion blur|hair blowing|standing|sitting|smile|dancing|jumping|floating|walking|running|flying|looking (?:at viewer|away|back))$/.test(key)) return 'motion'
  if (/(?:^| )(?:hair|eyes|scarf|jacket|skirt|shirt|cape|coat|glasses|shorts|boots|socks|pants|dress|hat|hoodie|gloves|armor)$/.test(key)) return 'visual'
  if (/(?:^| )(?:ocean|sea|seascape|coast|city|town|forest|sky|clouds?|mountains?|landscape|background|lighthouse|port|horizon|water|nature|flowers?|indoors|outdoors|beach|waves|birds?|harbor)$/.test(key)) return 'scene'
  switch (lookup(p.label)) {
    case 'bc-count': case 'bc-character': case 'bc-body': return 'person'
    case 'bc-trait': case 'bc-clothing': case 'bc-color': case 'bc-nsfw': return 'visual'
    case 'bc-action': case 'bc-expression': return 'motion'
    case 'bc-objects': case 'bc-bg': return 'scene'
    case 'bc-effect': return 'light'
    case 'wc-block': return 'wildcard'
    default: return 'general'
  }
}

export interface PromptConflict {
  left: PromptPart
  right: PromptPart
  reason: string
  negative: boolean
}

export function inspectPrompt(positive: string, negative: string) {
  const { parts, incomplete } = parsePrompt(positive)
  const byKey = new Map<string, PromptPart[]>()
  const loras: PromptPart[] = []
  const tags = parts.filter(p => !p.comment)
  for (const p of tags) {
    if (p.lora) loras.push(p)
    if (!p.key || /^(?:BREAK|AND)$/.test(p.raw)) continue
    const same = byKey.get(p.key)
    if (same) same.push(p)
    else byKey.set(p.key, [p])
  }
  const duplicates = [...byKey.values()].filter(g => g.length > 1)
  const repeated = new Set(duplicates.flatMap(g => g.map(p => p.index)))
  const conflicts: PromptConflict[] = []
  const clashing = new Set<number>()
  function conflict(left: PromptPart, right: PromptPart, reason: string, neg = false) {
    conflicts.push({ left, right, reason, negative: neg })
    for (const p of byKey.get(left.key) || []) clashing.add(p.index)
    if (!neg) for (const p of byKey.get(right.key) || []) clashing.add(p.index)
  }
  for (const [reason, keys] of opposites) {
    const present = keys.flatMap(k => byKey.get(k)?.slice(0,1) ?? [])
    for (let i = 1; i < present.length; i++) conflict(present[0],present[i],reason)
  }
  const solo = byKey.get('solo')?.[0]
  const empty = byKey.get('no humans')?.[0]
  for (const [key, group] of byKey) {
    const m = key.match(/^(\d+)\+?(?:boys?|girls?|others?|people)$/)
    const many = /^multiple (?:girls|boys)$/.test(key) || (m && +m[1] > 1)
    if (solo && many) conflict(solo,group[0],'인원')
    if (empty && (many || m || key === 'solo')) conflict(empty,group[0],'인물')
  }
  const neg = parsePrompt(negative)
  const seen = new Set<string>()
  for (const p of neg.parts) {
    const same = byKey.get(p.key)
    if (!same || seen.has(p.key) || p.lora) continue
    seen.add(p.key)
    conflict(same[0],p,'네거티브와 겹침',true)
  }
  return { parts, tags, loras, duplicates, conflicts, repeated, clashing, incomplete, neg, byKey }
}
