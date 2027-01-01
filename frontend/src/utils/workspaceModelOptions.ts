import type { WorkspaceFamily } from '../composables/useWorkspaceFamily'

export interface ModelOptionGroup {
  label: string
  primary?: boolean
  options: string[]
}

const SENTINEL_VAES = new Set(['use checkpoint default', 'use same vae', 'automatic', 'none'])

const MODEL_MATCHERS: Partial<Record<WorkspaceFamily, RegExp>> = {
  anima: /anima/i,
  moss: /moss/i,
  krea2: /krea.?2/i,
  qwen: /qwen/i,
}

const VAE_MATCHERS: Partial<Record<WorkspaceFamily, RegExp>> = {
  anima: /qwen2d|qwen[_-]?image[_-]?vae/i,
  krea2: /qwen[_-]?image[_-]?vae/i,
  qwen: /qwen[_-]?image[_-]?vae/i,
  moss: /moss|flux|ae\./i,
}

const CLIP_MATCHERS: Partial<Record<WorkspaceFamily, RegExp>> = {
  anima: /qwen[_-]?3[_-]?0?6b/i,
  moss: /qwen.?3.?5|moss/i,
  krea2: /qwen.?3.?vl/i,
  qwen: /qwen/i,
}

function dedupeNames(lists: Array<readonly string[] | undefined>, current = '', dropSentinels = false): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  const push = (raw: unknown) => {
    if (typeof raw !== 'string') return
    const trimmed = raw.trim()
    if (!trimmed) return
    if (dropSentinels && SENTINEL_VAES.has(trimmed.toLowerCase())) return
    if (seen.has(trimmed)) return
    seen.add(trimmed)
    out.push(trimmed)
  }
  for (const list of lists) {
    if (!Array.isArray(list)) continue
    for (const item of list) push(item)
  }
  if (current) push(current)
  return out
}

function splitByMatcher(
  items: string[],
  matcher: RegExp | undefined,
  primaryLabel: string,
  otherLabel: string,
  allLabel: string,
): ModelOptionGroup[] {
  const groups: ModelOptionGroup[] = [{ label: '자동', options: [''] }]
  if (!items.length) return groups
  if (!matcher) {
    groups.push({ label: allLabel, options: items })
    return groups
  }
  const matched = items.filter(item => matcher.test(item))
  const others = items.filter(item => !matcher.test(item))
  if (matched.length) {
    groups.push({ label: primaryLabel, primary: true, options: matched })
    if (others.length) groups.push({ label: otherLabel, options: others })
  } else {
    groups.push({ label: allLabel, options: items })
  }
  return groups
}

export function buildWorkspaceModelGroups(
  family: WorkspaceFamily,
  familyLabel: string,
  primaryChoices: readonly string[] | undefined,
  fallbackChoices: readonly string[] | undefined,
  current = '',
): ModelOptionGroup[] {
  const items = dedupeNames([primaryChoices, fallbackChoices], current)
  return splitByMatcher(items, MODEL_MATCHERS[family], `${familyLabel} 모델`, '기타 확산 모델', '설치된 모델')
}

export function buildWorkspaceVaeGroups(
  family: WorkspaceFamily,
  familyLabel: string,
  primaryChoices: readonly string[] | undefined,
  fallbackChoices: readonly string[] | undefined,
  current = '',
): ModelOptionGroup[] {
  const items = dedupeNames([primaryChoices, fallbackChoices], current, true)
  return splitByMatcher(items, VAE_MATCHERS[family], `${familyLabel} 권장 VAE`, '기타 VAE', '설치된 VAE')
}

export function buildWorkspaceClipGroups(
  family: WorkspaceFamily,
  familyLabel: string,
  primaryChoices: readonly string[] | undefined,
  fallbackChoices: readonly string[] | undefined,
  current = '',
): ModelOptionGroup[] {
  const items = dedupeNames([primaryChoices, fallbackChoices], current)
  return splitByMatcher(items, CLIP_MATCHERS[family], `${familyLabel} 권장 TE`, '기타 텍스트 인코더', '설치된 텍스트 인코더')
}

export function buildAnimaQwen35Groups(
  qwen35Choices: readonly string[] | undefined,
  clipChoices: readonly string[] | undefined,
  fallbackChoices: readonly string[] | undefined,
  current = '',
): ModelOptionGroup[] {
  const items = dedupeNames([qwen35Choices, clipChoices, fallbackChoices], current)
  return splitByMatcher(items, /qwen.?3.?5/i, 'Qwen 3.5 확장 인코더', '기타 텍스트 인코더', '설치된 텍스트 인코더')
}
