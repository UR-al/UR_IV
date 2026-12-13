import { reactive, ref, watch, nextTick, getCurrentScope, onScopeDispose } from 'vue'
import { onBackendEvent } from '../bridge.js'
import { requestAction } from '../stores/widgetStore.js'
import { createTrailingDebounce, flushOnPageHide } from '../utils/trailingDebounce'
import {
  addRoutedFile,
  normalizeRouted,
  shortFileName,
  type RoutedLoraMeta,
  type RoutedLoraState,
} from '../utils/routedLoraPlan'
import type { LoraEntry } from '../types/bridge'

export const ROUTED_LORA_SAVE_DEBOUNCE_MS = 300
const STORAGE_KEY = 'routedLora'

export interface RoutedLoraListItem extends RoutedLoraMeta {
  name: string
  label: string
  source?: string
  sourceName?: string
  backendAvailable?: boolean
}

export interface RoutedLoraDeps {
  addToast: (type: string, msg: string) => void
  saveUiPrefs: (payload: { routedLora: RoutedLoraState }) => void
  loraStack?: LoraEntry[]
}

let _reqSeq = 0
function nextReqId(prefix: string): string {
  _reqSeq += 1
  return `${prefix}:${Date.now()}:${_reqSeq}`
}

export function useRoutedLora({ addToast, saveUiPrefs, loraStack }: RoutedLoraDeps) {
  const routed = reactive<RoutedLoraState>({ on: false, cap: 'auto', limit: 1.0, files: [] })

  // Fast localStorage fallback before uiPrefsLoaded arrives
  try {
    const raw = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || 'null')
    if (raw && typeof raw === 'object') {
      const norm = normalizeRouted(raw)
      routed.on = norm.on
      routed.cap = norm.cap
      routed.limit = norm.limit
      routed.files.splice(0, routed.files.length, ...norm.files)
    }
  } catch {}

  let _initialized = false
  let _restoring = false

  function _snapshot(): RoutedLoraState {
    return normalizeRouted({
      on: routed.on,
      cap: routed.cap,
      limit: routed.limit,
      files: routed.files.map(f => ({
        on: f.on,
        name: f.name,
        strength: f.strength,
        shared: f.shared,
        artists: { ...f.artists },
        meta: {
          ...f.meta,
          triggers: [...f.meta.triggers],
          labels: [...f.meta.labels],
          parents: [...f.meta.parents],
        },
      })),
    })
  }

  const _persistDebounced = createTrailingDebounce(
    (snap: RoutedLoraState) => saveUiPrefs({ routedLora: snap }),
    ROUTED_LORA_SAVE_DEBOUNCE_MS,
  )
  flushOnPageHide(() => _persistDebounced.flush())

  function _saveState() {
    const snap = _snapshot()
    try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(snap)) } catch {}
    if (!_initialized && !snap.on && snap.files.length === 0) return
    _initialized = true
    _persistDebounced(snap)
  }

  function syncRoutedLora() {
    requestAction('set_routed_lora', { routed: _snapshot() })
  }

  watch(routed, () => {
    if (_restoring) return
    _saveState()
    syncRoutedLora()
  }, { deep: true })

  // Pending request resolvers for routedLoraMetaReady
  const _pendingMeta = new Map<string, (reply: any) => void>()
  const availableRouted = ref<RoutedLoraListItem[]>([])
  const loadingList = ref(false)
  const listError = ref('')
  const importingFromStack = ref(false)
  let _activeListReqId = ''

  const unsubMeta = onBackendEvent('routedLoraMetaReady', (json: string) => {
    try {
      const data = JSON.parse(json)
      if (!data || typeof data !== 'object') return
      const reqId = String(data.requestId || '')
      if (data.kind === 'list') {
        if (reqId && _activeListReqId && reqId !== _activeListReqId) return
        loadingList.value = false
        if (data.ok && Array.isArray(data.items)) {
          availableRouted.value = data.items
          listError.value = ''
        } else {
          listError.value = String(data.error || 'Routed LoRA 목록을 불러오지 못했습니다.')
        }
        return
      }
      if (data.kind === 'meta' && reqId && _pendingMeta.has(reqId)) {
        const resolve = _pendingMeta.get(reqId)!
        _pendingMeta.delete(reqId)
        resolve(data)
      }
    } catch {}
  })

  if (getCurrentScope()) {
    onScopeDispose(() => {
      unsubMeta()
      _persistDebounced.flush()
      _pendingMeta.clear()
    })
  }

  function fetchRoutedMeta(name: string): Promise<{ ok: boolean; meta?: RoutedLoraMeta; error?: string }> {
    const reqId = nextReqId('routed_meta')
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (_pendingMeta.delete(reqId)) {
          resolve({ ok: false, error: '메타데이터 조회 시간이 초과되었습니다.' })
        }
      }, 15_000)
      _pendingMeta.set(reqId, (reply: any) => {
        clearTimeout(timer)
        resolve({ ok: Boolean(reply?.ok), meta: reply?.meta, error: reply?.error })
      })
      const sent = requestAction('get_routed_lora_meta', { requestId: reqId, name })
      if (!sent) {
        clearTimeout(timer)
        _pendingMeta.delete(reqId)
        resolve({ ok: false, error: '백엔드 연결을 확인하세요.' })
      }
    })
  }

  function loadAvailableRouted() {
    loadingList.value = true
    listError.value = ''
    const reqId = nextReqId('routed_list')
    _activeListReqId = reqId
    const sent = requestAction('list_routed_loras', { requestId: reqId })
    if (!sent) {
      loadingList.value = false
      listError.value = '백엔드 연결을 확인하세요.'
    }
  }

  function _applyState(next: RoutedLoraState) {
    routed.on = next.on
    routed.cap = next.cap
    routed.limit = next.limit
    routed.files.splice(0, routed.files.length, ...next.files)
  }

  function addFileFromMeta(name: string, meta: RoutedLoraMeta) {
    const res = addRoutedFile(_snapshot(), name, meta)
    _applyState(res.state)
    if (res.added) {
      addToast('success', `Routed LoRA 추가: ${shortFileName(name)} (${meta.triggers.length}명)`)
    } else if (res.reason) {
      addToast('info', res.reason)
    }
    return res.added
  }

  async function addFileByName(name: string) {
    const res = await fetchRoutedMeta(name)
    if (!res.ok || !res.meta) {
      addToast('warning', res.error || `'${shortFileName(name)}'은(는) Routed LoRA 파일이 아닙니다.`)
      return false
    }
    return addFileFromMeta(name, res.meta)
  }

  async function refreshFileMeta(index: number) {
    const file = routed.files[index]
    if (!file) return
    const res = await fetchRoutedMeta(file.name)
    if (!res.ok || !res.meta) {
      addToast('warning', res.error || '메타데이터를 불러오지 못했습니다.')
      return
    }
    const keptArtists: Record<string, number> = {}
    for (const [k, v] of Object.entries(file.artists)) {
      if (res.meta.triggers.includes(k) && v > 0) keptArtists[k] = v
    }
    file.meta = {
      ...res.meta,
      name: file.name,
      triggers: [...res.meta.triggers],
      labels: [...res.meta.labels],
      parents: [...(res.meta.parents || [])],
    }
    file.artists = keptArtists
    addToast('success', `메타데이터 갱신: ${shortFileName(file.name)}`)
  }

  function removeFile(index: number) {
    if (index < 0 || index >= routed.files.length) return
    routed.files.splice(index, 1)
  }

  function toggleArtist(fileIndex: number, trigger: string, checked: boolean) {
    const file = routed.files[fileIndex]
    if (!file) return
    const next = { ...file.artists }
    if (checked) {
      next[trigger] = next[trigger] > 0 ? next[trigger] : 1.0
    } else {
      delete next[trigger]
    }
    file.artists = next
  }

  function setArtistWeight(fileIndex: number, trigger: string, weight: number) {
    const file = routed.files[fileIndex]
    if (!file) return
    const clamped = Math.max(0, Math.min(2, Number.isFinite(weight) ? weight : 0))
    const next = { ...file.artists }
    if (clamped <= 0) delete next[trigger]
    else next[trigger] = Math.round(clamped * 100) / 100
    file.artists = next
  }

  async function importFromLoraStack() {
    const entries = loraStack || []
    if (!entries.length) {
      addToast('info', 'LoRA 스택이 비어 있습니다.')
      return
    }
    importingFromStack.value = true
    let imported = 0
    try {
      for (const entry of entries) {
        if (!entry?.name) continue
        const res = await fetchRoutedMeta(entry.name)
        if (res.ok && res.meta) {
          const added = addFileFromMeta(entry.name, res.meta)
          if (added) imported += 1
        }
      }
      if (imported === 0) {
        addToast('info', '현재 LoRA 스택에 새로 추가할 Routed LoRA 파일이 없습니다.')
      }
    } finally {
      importingFromStack.value = false
    }
  }

  function restoreFromPrefs(prefs: Record<string, any> | null | undefined) {
    if (!prefs || typeof prefs !== 'object') return
    const hasDisk = prefs.routedLora && typeof prefs.routedLora === 'object'
    if (hasDisk) {
      _restoring = true
      _persistDebounced.cancel()
      const norm = normalizeRouted(prefs.routedLora)
      _applyState(norm)
      try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(norm)) } catch {}
    }
    nextTick(() => {
      if (hasDisk) { _restoring = false; _initialized = true }
      syncRoutedLora()
    })
  }

  return {
    routed,
    availableRouted,
    loadingList,
    listError,
    importingFromStack,
    syncRoutedLora,
    restoreFromPrefs,
    loadAvailableRouted,
    fetchRoutedMeta,
    addFileFromMeta,
    addFileByName,
    refreshFileMeta,
    removeFile,
    toggleArtist,
    setArtistWeight,
    importFromLoraStack,
  }
}
