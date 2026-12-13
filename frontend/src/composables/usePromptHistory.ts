import { computed, ref } from 'vue'

/**
 * 생성 프롬프트 스냅숏 기록 싱글턴 composable.
 *
 * - 최대 60건 localStorage 영속화 (고정된 항목은 용량 정리 시 우선 보존)
 * - 연속 동일 스냅숏 자동 중복 제거
 * - 핀 고정 · 이름 변경 · 삭제 · 고정 외 비우기 · 위젯 상태 추출/복원 지원
 */

export const PROMPT_HISTORY_STORAGE_KEY = 'ur_iv.promptHistory.v1'
export const PROMPT_HISTORY_MAX = 60

export interface PromptBlocks {
  char_count: string
  character: string
  copyright: string
  artist: string
  prefix: string
  main: string
  suffix: string
  exclude: string
}

export interface PromptHistorySnapshot {
  id: string
  createdAt: number
  pinned: boolean
  label: string
  positive: string
  negative: string
  blocks: PromptBlocks
  model: string
  seed: string
  steps: string
  cfg: string
  width: string
  height: string
}

export interface PromptSnapshotInput {
  label?: string
  pinned?: boolean
  positive?: string
  negative?: string
  blocks?: Partial<PromptBlocks>
  model?: string
  seed?: string | number
  steps?: string | number
  cfg?: string | number
  width?: string | number
  height?: string | number
}

export interface PromptHistoryOptions {
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null
  storageKey?: string
  maxSnapshots?: number
  now?: () => number
  idFactory?: () => string
}

const BLOCK_KEYS: ReadonlyArray<keyof PromptBlocks> = [
  'char_count',
  'character',
  'copyright',
  'artist',
  'prefix',
  'main',
  'suffix',
  'exclude',
]

function emptyBlocks(): PromptBlocks {
  return {
    char_count: '',
    character: '',
    copyright: '',
    artist: '',
    prefix: '',
    main: '',
    suffix: '',
    exclude: '',
  }
}

function normalizeBlocks(raw?: Partial<PromptBlocks> | null): PromptBlocks {
  const base = emptyBlocks()
  if (!raw || typeof raw !== 'object') return base
  for (const key of BLOCK_KEYS) {
    base[key] = promptText(raw[key])
  }
  return base
}

// Keep spacing and line breaks in non-empty prompt text. Parameters remain normalized.
function promptText(val:unknown) {
  return typeof val==='string' && val.trim() ? val : ''
}

function normField(val: unknown): string {
  if (val === null || val === undefined) return ''
  return String(val).trim()
}

function defaultStorage(): Pick<Storage, 'getItem' | 'setItem'> | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage
  } catch {}
  return null
}

let _seq = 0
function defaultIdFactory(): string {
  _seq += 1
  return `ph_${Date.now().toString(36)}_${_seq.toString(36)}_${Math.random().toString(36).slice(2, 6)}`
}

function snapshotContentFingerprint(s: Omit<PromptHistorySnapshot, 'id' | 'createdAt' | 'pinned' | 'label'>): string {
  return JSON.stringify([
    s.positive,
    s.negative,
    s.blocks.char_count,
    s.blocks.character,
    s.blocks.copyright,
    s.blocks.artist,
    s.blocks.prefix,
    s.blocks.main,
    s.blocks.suffix,
    s.blocks.exclude,
    s.model,
    s.seed,
    s.steps,
    s.cfg,
    s.width,
    s.height,
  ])
}

function isSnapshotEmpty(s: Omit<PromptHistorySnapshot, 'id' | 'createdAt' | 'pinned' | 'label'>): boolean {
  if (s.positive || s.negative) return false
  return BLOCK_KEYS.every((k) => !s.blocks[k])
}

/** 현재 위젯 스토어에서 프롬프트·파라미터 스냅숏 입력 객체를 추출한다. */
export function extractSnapshotFromWidgets(
  widgets: Record<string, any>,
  extra?: { label?: string; model?: string },
): PromptSnapshotInput {
  const blocks: PromptBlocks = {
    char_count: promptText(widgets?.char_count_input),
    character: promptText(widgets?.character_input),
    copyright: promptText(widgets?.copyright_input),
    artist: promptText(widgets?.artist_input),
    prefix: promptText(widgets?.prefix_prompt_text),
    main: promptText(widgets?.main_prompt_text),
    suffix: promptText(widgets?.suffix_prompt_text),
    exclude: promptText(widgets?.exclude_prompt_local_input),
  }
  const composedFallback = [
    blocks.char_count,
    blocks.character,
    blocks.copyright,
    blocks.artist,
    blocks.prefix,
    blocks.main,
    blocks.suffix,
  ].filter(Boolean).join(', ')
  const positive = widgets?.total_prompt_display == null ? composedFallback : promptText(widgets.total_prompt_display)

  return {
    label: extra?.label ?? '',
    positive,
    negative: promptText(widgets?.neg_prompt_text),
    blocks,
    model: extra?.model !== undefined ? normField(extra.model) : normField(widgets?.model_combo),
    seed: normField(widgets?.seed_input),
    steps: normField(widgets?.steps_input),
    cfg: normField(widgets?.cfg_input),
    width: normField(widgets?.width_input),
    height: normField(widgets?.height_input),
  }
}

/** 선택한 스냅숏을 위젯 스토어에 복원한다(includeParams=true 면 모델·시드·스텝·CFG·해상도 포함). */
export function applySnapshotToWidgets(
  widgets: Record<string, any>,
  snapshot: PromptHistorySnapshot,
  includeParams: boolean,
  write?: (changes: Record<string,string>) => void,
): void {
  if (!widgets || !snapshot) return
  const b = snapshot.blocks ?? emptyBlocks()
  const hasAnyPositiveBlock = Boolean(
    b.char_count || b.character || b.copyright || b.artist || b.prefix || b.main || b.suffix,
  )

  const prompt = {
    char_count_input: b.char_count || '', character_input: b.character || '', copyright_input: b.copyright || '',
    artist_input: b.artist || '', prefix_prompt_text: b.prefix || '',
    main_prompt_text: hasAnyPositiveBlock ? (b.main || '') : (snapshot.positive || ''),
    suffix_prompt_text: b.suffix || '', exclude_prompt_local_input: b.exclude || '',
    neg_prompt_text: snapshot.negative || '', total_prompt_display: snapshot.positive || '',
  }
  if (write) write(prompt)
  else Object.assign(widgets, prompt)

  if (includeParams) {
    if (snapshot.steps) widgets.steps_input = snapshot.steps
    if (snapshot.cfg) widgets.cfg_input = snapshot.cfg
    if (snapshot.seed) widgets.seed_input = snapshot.seed
    if (snapshot.width) widgets.width_input = snapshot.width
    if (snapshot.height) widgets.height_input = snapshot.height
    if (snapshot.model) widgets.model_combo = snapshot.model
  }
}

function sanitizeStoredSnapshot(raw: unknown): PromptHistorySnapshot | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (typeof r.id !== 'string' || !r.id) return null
  return {
    id: r.id,
    createdAt: typeof r.createdAt === 'number' && Number.isFinite(r.createdAt) ? r.createdAt : 0,
    pinned: Boolean(r.pinned),
    label: typeof r.label === 'string' ? r.label : '',
    positive: promptText(r.positive),
    negative: promptText(r.negative),
    blocks: normalizeBlocks(r.blocks as Partial<PromptBlocks> | undefined),
    model: normField(r.model),
    seed: normField(r.seed),
    steps: normField(r.steps),
    cfg: normField(r.cfg),
    width: normField(r.width),
    height: normField(r.height),
  }
}

export function createPromptHistory(options: PromptHistoryOptions = {}) {
  const storage = options.storage === undefined ? defaultStorage() : options.storage
  const storageKey = options.storageKey ?? PROMPT_HISTORY_STORAGE_KEY
  const maxSnapshots = Math.max(1, options.maxSnapshots ?? PROMPT_HISTORY_MAX)
  const now = options.now ?? (() => Date.now())
  const idFactory = options.idFactory ?? defaultIdFactory

  function loadInitial(): PromptHistorySnapshot[] {
    if (!storage) return []
    try {
      const raw = storage.getItem(storageKey)
      if (!raw) return []
      const parsed = JSON.parse(raw)
      if (!Array.isArray(parsed)) return []
      const clean: PromptHistorySnapshot[] = []
      const seen = new Set<string>()
      for (const entry of parsed) {
        const snap = sanitizeStoredSnapshot(entry)
        if (!snap || seen.has(snap.id)) continue
        seen.add(snap.id)
        clean.push(snap)
      }
      return clean.slice(0, maxSnapshots)
    } catch {
      return []
    }
  }

  const snapshots = ref<PromptHistorySnapshot[]>(loadInitial())
  const showPromptHistory = ref(false)

  /** 고정된 항목을 위로, 같은 그룹 안에서는 최신순으로 정렬한 표시용 목록 */
  const sortedSnapshots = computed(() =>
    [...snapshots.value].sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
      return b.createdAt - a.createdAt
    }),
  )

  const pinnedCount = computed(() => snapshots.value.filter((s) => s.pinned).length)

  function persist(): void {
    if (!storage) return
    try {
      storage.setItem(storageKey, JSON.stringify(snapshots.value))
    } catch {
      // 저장 공간 부족 시에도 메모리 상태는 유지
    }
  }

  function trimToMax(list: PromptHistorySnapshot[]): PromptHistorySnapshot[] {
    if (list.length <= maxSnapshots) return list
    const next = list.slice()
    // 오래된 비고정 항목부터 우선 제거
    while (next.length > maxSnapshots) {
      let dropIndex = -1
      for (let i = next.length - 1; i >= 0; i--) {
        if (!next[i].pinned) {
          dropIndex = i
          break
        }
      }
      if (dropIndex < 0) dropIndex = next.length - 1
      next.splice(dropIndex, 1)
    }
    return next
  }

  function recordSnapshot(input: PromptSnapshotInput): PromptHistorySnapshot | null {
    const blocks = normalizeBlocks(input?.blocks)
    const fallbackPositive = [
      blocks.char_count,
      blocks.character,
      blocks.copyright,
      blocks.artist,
      blocks.prefix,
      blocks.main,
      blocks.suffix,
    ].filter(Boolean).join(', ')

    const content = {
      positive: input?.positive == null ? fallbackPositive : promptText(input.positive),
      negative: promptText(input?.negative),
      blocks,
      model: normField(input?.model),
      seed: normField(input?.seed),
      steps: normField(input?.steps),
      cfg: normField(input?.cfg),
      width: normField(input?.width),
      height: normField(input?.height),
    }

    if (isSnapshotEmpty(content)) return null

    const latest = snapshots.value[0]
    if (latest && snapshotContentFingerprint(latest) === snapshotContentFingerprint(content)) {
      return null
    }

    const entry: PromptHistorySnapshot = {
      id: idFactory(),
      createdAt: now(),
      pinned: Boolean(input?.pinned),
      label: normField(input?.label),
      ...content,
    }

    snapshots.value = trimToMax([entry, ...snapshots.value])
    persist()
    return entry
  }

  function recordFromWidgets(
    widgets: Record<string, any>,
    extra?: { label?: string; model?: string },
  ): PromptHistorySnapshot | null {
    return recordSnapshot(extractSnapshotFromWidgets(widgets, extra))
  }

  function togglePin(id: string): boolean {
    const idx = snapshots.value.findIndex((s) => s.id === id)
    if (idx < 0) return false
    const updated = snapshots.value.slice()
    updated[idx] = { ...updated[idx], pinned: !updated[idx].pinned }
    snapshots.value = updated
    persist()
    return true
  }

  function removeSnapshot(id: string): boolean {
    const next = snapshots.value.filter((s) => s.id !== id)
    if (next.length === snapshots.value.length) return false
    snapshots.value = next
    persist()
    return true
  }

  function clearUnpinned(): number {
    const before = snapshots.value.length
    const next = snapshots.value.filter((s) => s.pinned)
    const removed = before - next.length
    if (removed > 0) {
      snapshots.value = next
      persist()
    }
    return removed
  }

  function renameSnapshot(id: string, label: string): boolean {
    const idx = snapshots.value.findIndex((s) => s.id === id)
    if (idx < 0) return false
    const cleanLabel = normField(label).slice(0, 80)
    const updated = snapshots.value.slice()
    updated[idx] = { ...updated[idx], label: cleanLabel }
    snapshots.value = updated
    persist()
    return true
  }

  function openPromptHistory(): void {
    showPromptHistory.value = true
  }

  function closePromptHistory(): void {
    showPromptHistory.value = false
  }

  return {
    snapshots,
    sortedSnapshots,
    pinnedCount,
    showPromptHistory,
    openPromptHistory,
    closePromptHistory,
    recordSnapshot,
    recordFromWidgets,
    togglePin,
    removeSnapshot,
    clearUnpinned,
    renameSnapshot,
  }
}

export type PromptHistoryStore = ReturnType<typeof createPromptHistory>

let _singleton: PromptHistoryStore | null = null

export function usePromptHistory(): PromptHistoryStore {
  if (!_singleton) _singleton = createPromptHistory()
  return _singleton
}

/** App.vue 생성 시점 등에서 싱글턴 프롬프트 기록에 현재 위젯 상태를 바로 저장하는 헬퍼. */
export function recordCurrentSnapshot(
  widgets: Record<string, any>,
  extra?: { label?: string; model?: string },
): PromptHistorySnapshot | null {
  return usePromptHistory().recordFromWidgets(widgets, extra)
}

export function resetPromptHistorySingletonForTest(): void {
  _singleton = null
}
