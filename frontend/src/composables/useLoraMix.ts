import { reactive, watch, nextTick, getCurrentScope, onScopeDispose } from 'vue'
import { requestAction } from '../stores/widgetStore.js'
import { createTrailingDebounce, flushOnPageHide } from '../utils/trailingDebounce'
import { DEFAULT_LORA_MIX, normalizeLoraMix, type LoraMixState } from '../utils/loraMixPlan'

export const LORA_MIX_SAVE_DEBOUNCE_MS = 300
const STORAGE_KEY = 'loraMix'

export interface LoraMixDeps {
  saveUiPrefs: (payload: { loraMix: LoraMixState }) => void
}

export function useLoraMix({ saveUiPrefs }: LoraMixDeps) {
  const loraMix = reactive<LoraMixState>({ ...DEFAULT_LORA_MIX })

  try {
    const raw = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || 'null')
    if (raw && typeof raw === 'object') {
      Object.assign(loraMix, normalizeLoraMix(raw))
    }
  } catch {}

  let _initialized = false
  let _restoring = false

  function _snapshot(): LoraMixState {
    return normalizeLoraMix({ ...loraMix })
  }

  const _persistDebounced = createTrailingDebounce(
    (snap: LoraMixState) => saveUiPrefs({ loraMix: snap }),
    LORA_MIX_SAVE_DEBOUNCE_MS,
  )
  flushOnPageHide(() => _persistDebounced.flush())

  function _saveState() {
    const snap = _snapshot()
    try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(snap)) } catch {}
    if (!_initialized && !snap.on && JSON.stringify(snap) === JSON.stringify(DEFAULT_LORA_MIX)) return
    _initialized = true
    _persistDebounced(snap)
  }

  function syncLoraMix() {
    requestAction('set_lora_mix', { loraMix: _snapshot() })
  }

  watch(loraMix, () => {
    if (_restoring) return
    _saveState()
    syncLoraMix()
  }, { deep: true })

  if (getCurrentScope()) {
    onScopeDispose(() => {
      _persistDebounced.flush()
    })
  }

  function restoreFromPrefs(prefs: Record<string, any> | null | undefined) {
    if (!prefs || typeof prefs !== 'object') return
    const hasDisk = prefs.loraMix && typeof prefs.loraMix === 'object'
    if (hasDisk) {
      _restoring = true
      _persistDebounced.cancel()
      const norm = normalizeLoraMix(prefs.loraMix)
      Object.assign(loraMix, norm)
      try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(norm)) } catch {}
    }
    nextTick(() => {
      if (hasDisk) { _restoring = false; _initialized = true }
      syncLoraMix()
    })
  }

  return {
    loraMix,
    syncLoraMix,
    restoreFromPrefs,
  }
}
