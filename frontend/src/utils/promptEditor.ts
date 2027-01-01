import { commentSpans, endsInLineComment, stripPromptComments } from './promptComments'

/** UTF-16 offsets match textarea.selectionStart. A view change never serializes this list. */
export interface PromptPart {
  index: number
  start: number
  end: number
  raw: string
  label: string
  key: string
  weight: number
  comment: boolean
  tunable: boolean
  wildcard?: string
  lora?: { name: string; prefix: string; extra: string }
}
export interface ParsedPrompt { parts: PromptPart[]; incomplete: boolean }
export const promptKey = (value: string) => value.trim().toLowerCase().replace(/[\s_]+/g, ' ')
export const displayWeight = (n: number) => String(Math.round(n * 1000) / 1000)
const loraPattern = /^<(lora|lyco):([^:>\r\n]+)(?::([-+]?(?:\d+\.?\d*|\.\d+)))?((?::[^>]+)?)>$/i
const explicitWeight = /^\(([\s\S]+):([-+]?(?:\d+\.?\d*|\.\d+))\)$/
const wildcard = /^(?:__(.+)__|\$\$(.+)\$\$|~\/([^/]+)\/~)$/

function part(raw: string, index: number, start: number, comment: boolean): PromptPart {
  const result: PromptPart = {
    raw, index, start, end: start + raw.length, label: raw, weight: 1,
    key: '', comment, tunable: !comment,
  }
  if (comment) return result
  const adapter = loraPattern.exec(raw)
  const weighted = explicitWeight.exec(raw)
  const wc = wildcard.exec(raw)
  if (adapter) {
    const [, prefix, name, weight, extra] = adapter
    result.lora = { name, prefix, extra }
    result.label = name
    result.weight = Number(weight ?? 1)
    result.tunable = (!extra || weight != null) && Number.isFinite(result.weight)
    result.key = prefix.toLowerCase() + ':' + name.toLowerCase().replace(/\\/g, '/')
    return result
  }
  if (weighted) {
    result.label = weighted[1].trim()
    result.weight = Number(weighted[2])
  } else if (/^\([^:|]+\)$/.test(raw) || /^\[[^:|]+\]$/.test(raw)) {
    result.label = raw.slice(1,-1).trim()
    result.weight = raw[0] === '(' ? 1.1 : 1 / 1.1
  } else if (/^[([{<]|^(?:BREAK|AND)$/.test(raw)) result.tunable = false
  if (wc) {
    result.wildcard = wc[1] || wc[2] || wc[3]
    result.tunable = false
  }
  if (!Number.isFinite(result.weight)) { result.weight = 1; result.tunable = false }
  if (!result.label || /[<>]|__|\$\$|\\|(?:^|\s)(?:BREAK|AND)(?:\s|$)/.test(result.label)
    || commentSpans(raw).length) result.tunable = false
  result.key = result.wildcard ? raw : promptKey(stripPromptComments(result.label))
  return result
}

const pairs: Record<string, string> = { '(': ')', '[': ']', '{': '}' }
export function parsePrompt(text: string): ParsedPrompt {
  const spans = commentSpans(text)
  const parts: PromptPart[] = []
  const stack: string[] = []
  let start = 0, nextComment = 0, incomplete = false
  function add(end: number, comment = false) {
    const segment = text.slice(start, end)
    const raw = segment.trim()
    if (raw) parts.push(part(raw, parts.length, start + segment.length - segment.trimStart().length, comment))
    start = end
  }
  for (let i = 0; i < text.length; i++) {
    while (spans[nextComment]?.end <= i) nextComment++
    const span = spans[nextComment]
    if (span && i >= span.start) {
      if (!stack.length) { add(i); add(span.end, true) }
      if (span.kind === 'open') incomplete = true
      i = span.end - 1
      nextComment++
      continue
    }
    const ch = text[i]
    if (ch === '\\') { i++; continue }
    if (text.startsWith('__', i) || text.startsWith('$$', i) || text.startsWith('~/', i)) {
      const end = text.indexOf(text[i]==='~' ? '/~' : text.slice(i, i + 2), i + 2)
      if (end >= 0 && !/[\n\r]/.test(text.slice(i,end)) && (!span || end < span.start)) {
        i = end + 1
        continue
      }
    }
    if (ch === '<' && /^<[a-z][\w-]*:/i.test(text.slice(i, i+50))) {
      const end = text.indexOf('>', i)
      if (end < 0 || /[<\r\n]/.test(text.slice(i+1, end))) { incomplete = true; continue }
      if (!stack.length && /^<(?:lora|lyco):/i.test(text.slice(i,i+7))) {
        add(i)
        add(end + 1)
      }
      i = end
      continue
    }
    if (pairs[ch]) stack.push(pairs[ch])
    else if (')]}'.includes(ch)) {
      if (stack[stack.length - 1] === ch) stack.pop()
      else incomplete = true
    } else if (!stack.length && (ch === ',' || ch === '\n' || ch === '\r')) {
      add(i)
      start = i + 1
    }
  }
  add(text.length)
  return { parts, incomplete: incomplete || stack.length > 0 }
}

export function partAt(parts: readonly PromptPart[], caret: number | undefined): number {
  if (caret == null) {
    const weighted = parts.find(p => p.tunable && p.weight !== 1 && !p.lora)
    return weighted?.index ?? parts.findIndex(p => !p.comment)
  }
  const next = parts.findIndex(p => !p.comment && p.end >= caret)
  if (next >= 0) return next
  for (let i = parts.length - 1; i >= 0; i--) if (!parts[i].comment) return i
  return -1
}

export function atWeight(p: PromptPart, n: number): string {
  if (!p.tunable || !Number.isFinite(n)) return p.raw
  const weight = displayWeight(n)
  if (p.lora) {
    const { name, prefix, extra } = p.lora
    return '<' + prefix + ':' + name + ':' + weight + extra + '>'
  }
  if (weight === '1' && !/[,\r\n]/.test(p.label)) return p.label
  return '(' + p.label + ':' + weight + ')'
}

export type PromptEdit =
  | { kind: 'replace'; index: number; value: string }
  | { kind: 'remove'; indices: number[] }
  | { kind: 'move'; from: number; to: number }
  | { kind: 'append'; value: string }

/** Edit only the affected spans. Separators, spacing and comment text are not tag values. */
export function editPrompt(text: string, op: PromptEdit): string {
  const { parts, incomplete } = parsePrompt(text)
  if (incomplete) return text
  if (op.kind === 'append') {
    const value = op.value.trim()
    if (!value) return text
    const sep = endsInLineComment(text) ? '\n'
      : !text.trim() || /[\n\r]\s*$/.test(text) ? ''
      : /,\s*$/.test(text) ? (text.endsWith(',') ? ' ' : '') : ', '
    return text + sep + value
  }
  if (op.kind === 'replace') {
    const p = parts[op.index]
    if (!p || p.comment || !op.value.trim()) return text
    return text.slice(0, p.start) + op.value.trim() + text.slice(p.end)
  }
  if (op.kind === 'remove') {
    const drop = new Set(op.indices)
    const keep = parts.filter(p => p.comment || !drop.has(p.index))
    if (keep.length === parts.length) return text
    if (!keep.length) return ''
    let out = ''
    let prev: PromptPart | undefined
    for (const p of keep) {
      if (!prev) out += text.slice(0, parts[0].start)
      else if (p.index === prev.index + 1) out += text.slice(prev.end, p.start)
      else {
        const gap = text.slice(prev.end, p.start)
        const eol = gap.match(/\r\n|[\r\n]/)
        out += eol ? eol[0] : p.comment ? ' ' : ', '
      }
      out += p.raw
      prev = p
    }
    return out + text.slice(parts[parts.length - 1].end)
  }
  const { from, to } = op
  if (!parts[from] || !parts[to] || from === to || parts[from].comment || parts[to].comment) return text
  // A comment stays at its exact slot, even when a tag crosses it.
  const tags = parts.filter(t => !t.comment)
  const dest = tags.indexOf(parts[to])
  tags.splice(dest, 0, tags.splice(tags.indexOf(parts[from]), 1)[0])
  let out = '', pos = 0, k = 0
  const moved = parts.map(p => p.comment ? p : tags[k++])
  for (const p of parts) {
    const before = moved[p.index - 1]
    const now = moved[p.index]
    let gap = text.slice(pos,p.start)
    if (before && !/[\r\n,]/.test(gap) && !before.lora && !now.lora && !before.comment && !now.comment)
      gap = ',' + (gap || ' ')
    out += gap + now.raw
    pos = p.end
  }
  out += text.slice(pos)
  const check = parsePrompt(out)
  return !check.incomplete && check.parts.length === moved.length &&
    check.parts.every((p,i) => p.raw === moved[i].raw) ? out : text
}
