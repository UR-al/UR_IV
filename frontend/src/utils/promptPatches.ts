import { stripPromptComments } from './promptComments'
import { editPrompt, parsePrompt, type PromptEdit, type PromptPart } from './promptEditor'
import { DEFAULT_PROMPT_SECTIONS, type PromptSectionKey } from './promptSections'

export const promptWidgets = {
  char_count: 'char_count_input', character: 'character_input', copyright: 'copyright_input',
  artist: 'artist_input', prefix: 'prefix_prompt_text', main: 'main_prompt_text', suffix: 'suffix_prompt_text',
} as const
export type PromptPatch = Record<string,string>
type Values = Record<string,unknown>

const value = (fields: Values, key: string) => String(fields[key] ?? '')
const positive = 'total_prompt_display'
const main = promptWidgets.main

export function composeSections(fields: Values, order: readonly PromptSectionKey[] = DEFAULT_PROMPT_SECTIONS, changes?: PromptPatch) {
  return order.map(key => {
    const field = promptWidgets[key]
    return stripPromptComments(changes?.[field] ?? value(fields, field)).trim()
  }).filter(Boolean).join(', ')
}

function spliceWithinField(prev: string, next: string, fields: Values, order: readonly PromptSectionKey[]) {
  // A free-text edit spanning several fields is an explicit final override.
  // Never guess a new artist/character from a paste or an unfinished expression.
  let start = 0, end = prev.length, dest = next.length
  while (start < end && start < dest && prev[start] === next[start]) start++
  while (end > start && dest > start && prev[end-1] === next[dest-1]) { end--; dest-- }
  let pos = 0
  for (const section of order) {
    const field = promptWidgets[section]
    const original = value(fields, field)
    const clean = stripPromptComments(original).trim()
    if (!clean) continue
    if (start >= pos && end <= pos + clean.length) {
      // Do not turn an appended clause into part of a character name or fixed suffix.
      if (field!==main && start===end && /[,\r\n]/.test(next.slice(start,dest))) return {}
      // Find the original span, retaining whitespace and comments not touched by this edit.
      const before = clean.slice(start-pos, end-pos)
      const text = next.slice(start,dest)
      const offset = original.indexOf(clean)
      if (offset !== -1 && !original.includes('//') && !original.includes('/*')) {
        const at = offset + start-pos
        return { [field]: original.slice(0,at) + text + original.slice(at + before.length) }
      }
      const visible = parsePrompt(clean).parts
      const source = parsePrompt(original).parts.filter(p => !p.comment)
      const index = visible.findIndex(p => p.start <= start-pos && p.end >= end-pos)
      if (index >= 0 && visible.length === source.length && visible[index].raw === source[index].raw) {
        const at = source[index].start + start-pos - visible[index].start
        return { [field]: original.slice(0,at) + text + original.slice(at + before.length) }
      }
      return {}
    }
    pos += clean.length + 2
  }
  return {}
}

/** Match by occurrence, not by value. Duplicate tags can belong to different source fields. */
function origins(fields: Values, order: readonly PromptSectionKey[], before: PromptPart[]) {
  const pool=new Map<string,{field:string;part:PromptPart}[]>()
  for (const section of order) {
    const field = promptWidgets[section]
    for (const part of parsePrompt(value(fields,field)).parts) {
      if (part.comment) continue
      const row=pool.get(part.raw) ?? []
      row.push({field,part})
      pool.set(part.raw,row)
    }
  }
  const counts=new Map<string,number>()
  for (const p of before) if (!p.comment) counts.set(p.raw,(counts.get(p.raw)??0)+1)
  const used=new Map<string,number>()
  return before.map(p => {
    if (p.comment || pool.get(p.raw)?.length!==counts.get(p.raw)) return
    const n=used.get(p.raw) ?? 0
    used.set(p.raw,n+1)
    return pool.get(p.raw)?.[n]
  })
}

/** A positive edit is sent with its exact final text in the same bridge call as affected sections.
 * Only project changes with unambiguous ownership back into the component fields.
 */
export function planPromptEdit(fields: Values, order: readonly PromptSectionKey[], next: string, op?: PromptEdit): PromptPatch {
  const prev = value(fields, positive)
  if (prev === next) return {}
  const total = { [positive]: next }
  const rawMain = value(fields, main)
  const composed = composeSections(fields, order)
  if (prev === rawMain && !order.some(k => k !== 'main' && stripPromptComments(value(fields,promptWidgets[k])).trim())) {
    return { [main]: next, ...total }
  }
  if (!op && prev===composed) {
    const within = spliceWithinField(prev,next,fields,order)
    if (Object.keys(within).length) return { ...within,...total }
  }
  if (!op) {
    // Once the user has reordered across section boundaries, keep projecting single-tag
    // edits and appends by identity. A multiline paste must not wipe unrelated fields.
    const old=parsePrompt(prev), changed=parsePrompt(next)
    if (changed.incomplete || old.incomplete) return total
    const a=old.parts, b=changed.parts
    let i=0
    while (i<a.length && a[i].raw===b[i]?.raw) i++
    if (i===a.length && b.length>i && !b.slice(i).some(p=>p.comment)) {
      op={kind:'append',value:next.slice(b[i].start)}
    } else if (a.length===b.length && b[i] && !b[i].comment && a.slice(i+1).every(t=>t.raw===b[t.index].raw)) {
      op={kind:'replace',index:i,value:b[i].raw}
    } else if (a.length===b.length+1 && a.slice(i+1).every(t=>t.raw===b[t.index-1].raw)) {
      op={kind:'remove',indices:[i]}
    } else return total
  }
  if (op.kind === 'append') {
    // A cleared/replaced final may have detached the old main text. Never blend
    // that text with the replacement. The original boxes can still be rejoined.
    if (prev !== composed && rawMain) {
      const visible = new Set(parsePrompt(prev).parts.map(p => p.raw))
      if (parsePrompt(rawMain).parts.some(p => !p.comment && !visible.has(p.raw))) return total
    }
    return { [main]: editPrompt(rawMain,op), ...total }
  }
  const source = origins(fields,order,parsePrompt(prev).parts)
  const updates: PromptPatch = {}
  if (op.kind === 'remove') {
    const removals = new Map<string,number[]>()
    for (const index of op.indices) {
      const item = source[index]
      if (!item) return total
      const drop = removals.get(item.field) ?? []
      drop.push(item.part.index)
      removals.set(item.field,drop)
    }
    for (const [field,indices] of removals)
      updates[field] = editPrompt(value(fields,field), { kind:'remove', indices })
  } else if (op.kind === 'move') {
    const from = source[op.from], to = source[op.to]
    if (!from || !to || from.field !== to.field) return total
    updates[from.field] = editPrompt(value(fields,from.field), { kind:'move', from:from.part.index, to:to.part.index })
  } else {
    const target = source[op.index]
    if (!target) return total
    updates[target.field] = editPrompt(value(fields,target.field), { ...op, index:target.part.index })
  }
  return { ...updates, ...total }
}

/** Preserve cross-section moves when the user subsequently types in a source box.
 * Unrelated final-only text and comments stay in place. Never silently replace a
 * detached final prompt with a concatenation of the original boxes. */
export function planSectionEdit(fields:Values, order:readonly PromptSectionKey[], field:string, next:string):PromptPatch {
  const prev=value(fields,positive), original=value(fields,field)
  const patch={ [field]:next }
  const assembled=composeSections(fields,order)
  if (prev===assembled) return { ...patch,[positive]:composeSections(fields,order,patch) }
  const final=parsePrompt(prev)
  const fallback={...patch,[positive]:prev}
  if (final.incomplete || next===original) return fallback
  const old=parsePrompt(original).parts.filter(p=>!p.comment)
  const updated=parsePrompt(next).parts.filter(p=>!p.comment)
  if (old.length===updated.length && old.every((p,i)=>p.raw===updated[i].raw)) return fallback
  const mapping=origins(fields,order,final.parts)
  // Keep a tag's position when only its spelling or weight changed.
  let first=0, a=old.length, b=updated.length
  while (first<a && first<b && old[first].raw===updated[first].raw) first++
  while (a>first && b>first && old[a-1].raw===updated[b-1].raw) { a--; b-- }
  const positions=old.slice(first,a).map(p=>mapping.findIndex(m=>m?.field===field && m.part.index===p.index))
  if (positions.some(i=>i<0)) return fallback
  if (positions.length===0) {
    const additions=updated.slice(first,b).map(p=>p.raw).join(', ')
    return { ...patch, [positive]:editPrompt(prev,{kind:'append',value:additions}) }
  }
  if (b===first) return { ...patch,[positive]:editPrompt(prev,{kind:'remove',indices:positions}) }
  const replaceCount=Math.min(positions.length,b-first)
  const replacements=new Map<number,string>()
  for (let i=0;i<replaceCount;i++) {
    const end=i===replaceCount-1 ? b : first+i+1
    replacements.set(positions[i],updated.slice(first+i,end).map(p=>p.raw).join(', '))
  }
  let result=prev
  for (const i of positions.slice(0,replaceCount).sort((x,y)=>y-x)) {
    const p=final.parts[i]
    result=result.slice(0,p.start)+replacements.get(i)+result.slice(p.end)
  }
  if (positions.length>replaceCount)
    result=editPrompt(result,{kind:'remove',indices:positions.slice(replaceCount)})
  return { ...patch,[positive]:result }
}
