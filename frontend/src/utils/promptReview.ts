import { atWeight, editPrompt, parsePrompt, type PromptEdit, type PromptPart } from './promptEditor'
import { composeSections, planPromptEdit, type PromptPatch } from './promptPatches'
import type { PromptSectionKey } from './promptSections'
import { stripPromptComments } from './promptComments'

export type ReviewTarget = 'final' | 'main' | 'negative'
export interface Suggestion {
  raw:string
  before?:string
  index?:number
}
export interface PromptReview {
  mode:string
  target:ReviewTarget
  fingerprint:string
  items:Suggestion[]
}
const plain = (p:PromptPart) => p.tunable && !p.comment && !p.lora && !p.wildcard
const word = (p:PromptPart) => p.key.split(' ').pop()

/** Pair alternatives only if their origin is clear. Never interpret an omission as deletion. */
export function reviewSuggestions(source:string, result:string, mode:string, context=''):Suggestion[] {
  const old = parsePrompt(source)
  const response = parsePrompt(result.trim().replace(/^\x60{3}(?:\w+)?\s*\n?|\s*\x60{3}$/g,''))
  if (old.incomplete || response.incomplete) throw new Error('괄호나 주석이 닫히지 않은 태그가 있어요. 원문과 AI 응답을 확인해 주세요.')
  const seen = new Set([...old.parts,...parsePrompt(context).parts].map(p => p.key))
  const asked = new Set(response.parts.map(p => p.key))
  const candidates = old.parts.filter(p => plain(p) && !asked.has(p.key))
  const pending:Suggestion[] = []
  for (const p of response.parts) {
    if (!p.key || !plain(p)) continue
    if (seen.has(p.key)) {
      if (mode==='suggest' && p.weight!==1) {
        const same=old.parts.filter(t => plain(t) && t.key===p.key)
        if (same.length===1 && same[0].weight!==p.weight && !pending.some(s=>s.index===same[0].index))
          pending.push({before:same[0].raw,raw:atWeight(same[0],p.weight),index:same[0].index})
      }
      continue
    }
    seen.add(p.key)
    if (mode==='suggest') {
      const matching=candidates.filter(t => word(t)===word(p) && p.key.includes(' '))
      const options=matching.length ? matching : candidates.filter(t => t.index===p.index && old.parts.length===response.parts.length)
      if (options.length===1) {
        const from=options[0]
        candidates.splice(candidates.indexOf(from),1)
        pending.push({before:from.raw,index:from.index,raw:p.weight===1 && from.weight!==1 ? atWeight(p,from.weight) : p.raw})
        continue
      }
    }
    pending.push({raw:p.raw})
  }
  return pending
}

function operations(selected:Suggestion[]):PromptEdit[] {
  const ops:PromptEdit[]=[]
  const additions:string[]=[]
  for (const item of selected) {
    if (item.index===undefined) additions.push(item.raw)
    else ops.push({kind:'replace',index:item.index,value:item.raw})
  }
  if (additions.length) ops.push({kind:'append',value:additions.join(', ')})
  return ops
}

export function applySuggestions(fields:Record<string,string>, order:readonly PromptSectionKey[],
  target:ReviewTarget, selected:Suggestion[]):PromptPatch {
  const patch:PromptPatch={total_prompt_display:fields.total_prompt_display ?? ''}
  const ops=operations(selected)
  if (target==='negative') {
    patch.neg_prompt_text=ops.reduce(editPrompt,fields.neg_prompt_text ?? '')
    return patch
  }
  if (target==='main') {
    const original=fields.main_prompt_text ?? ''
    const changed=ops.reduce(editPrompt,original)
    patch.main_prompt_text=changed
    if (composeSections(fields,order)===patch.total_prompt_display)
      patch.total_prompt_display=composeSections(fields,order,patch)
    else if (original===patch.total_prompt_display) patch.total_prompt_display=changed
    else {
      // A user may have arranged the final version independently. Project only
      // uniquely matched replacements into it, leaving all other text intact.
      let final=patch.total_prompt_display
      for (const op of ops) {
        if (op.kind==='append') final=editPrompt(final,op)
        if (op.kind==='replace') {
          const before=parsePrompt(original).parts[op.index]?.raw
          const matches=parsePrompt(final).parts.filter(t => t.raw===before)
          if (matches.length!==1) throw new Error('최종 원문에서 바꿀 태그를 특정할 수 없어요. 최종 프롬프트의 태그 AI를 사용해 주세요.')
          final=editPrompt(final,{...op,index:matches[0].index})
        }
      }
      patch.total_prompt_display=final
    }
    return patch
  }
  for (const op of ops) {
    const next=editPrompt(patch.total_prompt_display,op)
    Object.assign(patch,planPromptEdit({...fields,...patch},order,next,op))
  }
  return patch
}

export function reviewInput(text:string) {
  return stripPromptComments(text).trim()
}
