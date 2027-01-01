import { computed, reactive, ref, shallowRef } from 'vue'
import { getBackend } from '../bridge.js'
import { parseBridgeReply } from '../utils/bridgeRequest'
import { cloneCombination, combinationKey, modelName, withResult, type Combination, type LibraryTrial } from '../utils/loraLibrary'
import type { LabCell } from '../utils/xyzLab'
import { useToasts } from './useToasts'

interface LibraryResponse {
  ok: boolean
  items?: Combination[]
  id?: string
  error?: string
}
type Operation = { op: 'list' } | { op: 'save'; item: Combination; id?: string; revision?: string }
  | { op: 'delete' | 'favorite'; id: string; revision: string; favorite?: boolean }

function exchange(payload: Operation) {
  const rawRequest = JSON.stringify(payload)
  return new Promise<LibraryResponse>((resolve, reject) => {
    let expired = false
    const timer = setTimeout(() => {
      expired = true
      reject(new Error('조합 저장소의 응답이 늦어지고 있습니다. 새로고침 후 확인하세요.'))
    }, 15000)
    void getBackend().then(backend => {
      // A disconnected web client must not send a timed-out save when it reconnects.
      if (expired) return
      if (!backend?.loraLibrary) throw new Error('앱을 다시 시작해 LoRA 조합 저장소에 연결하세요.')
      backend.loraLibrary(rawRequest, (raw: string) => {
        clearTimeout(timer)
        const reply = parseBridgeReply<LibraryResponse>(raw)
        if (!reply) reject(new Error('조합 저장소 응답을 확인할 수 없습니다.'))
        else resolve(reply)
      })
    }).catch(err => {
      clearTimeout(timer)
      reject(err)
    })
  })
}

/** Saved originals are immutable. Each visited card gets an independent working copy. */
export function useLoraLibrary() {
  const { addToast } = useToasts()
  const items = shallowRef<Combination[]>([])
  const drafts = reactive(new Map<string, Combination>())
  const busy = ref(false), loaded = ref(false), error = ref('')
  const filter = ref('전체 모델'), favorites = ref(false), selected = ref('')
  const originals = computed(() => new Map(items.value.map(item => [item.id, item])))
  const unsaved = computed(() => Array.from(drafts.values()).filter(c => !originals.value.has(c.id)))
  const cards = computed(() => [...unsaved.value, ...items.value.map(item => drafts.get(item.id) ?? item)])
  const models = computed(() => ['전체 모델', ...new Set(cards.value.map(modelName))])
  const visible = computed(() => cards.value.filter(c => (filter.value === '전체 모델' || modelName(c) === filter.value)
    && (!favorites.value || c.favorite)))
  const active = computed(() => drafts.get(selected.value))
  const original = computed(() => originals.value.get(selected.value))
  const index = computed(() => visible.value.findIndex(item => item.id === selected.value))
  const dirty = computed(() => !!active.value && changed(active.value))
  function changed(c: Combination) {
    const original = originals.value.get(c.id)
    return !original || (original !== c && combinationKey(original) !== combinationKey(c))
  }
  function select(id: string) {
    const item = drafts.get(id) ?? originals.value.get(id)
    if (!item) { selected.value = ''; return }
    if (!drafts.has(id)) drafts.set(id, cloneCombination(item))
    selected.value = id
  }
  function show(c: Combination) {
    if (filter.value !== '전체 모델' && filter.value !== modelName(c)) filter.value = '전체 모델'
    if (!c.favorite) favorites.value = false
    select(c.id)
  }
  function align() {
    if (!models.value.includes(filter.value)) filter.value = '전체 모델'
    if (index.value < 0) select(visible.value[0]?.id ?? '')
  }
  function step(delta: number) {
    const list = visible.value
    if (list.length) select(list[(index.value + delta + list.length) % list.length].id)
  }
  let sequence = 0
  function create(c: Combination) {
    const draft = { ...cloneCombination(c), id: 'draft-' + ++sequence, revision: '', favorite: false }
    drafts.set(draft.id, draft)
    show(draft)
  }
  function importResult(trial: LibraryTrial, cell: LabCell, cover: boolean) {
    const current = cards.value.find(item => item.id === trial.source.id)
    if (!current || combinationKey(current) !== combinationKey(trial.source)) {
      // Compare several cells without losing a previously imported result or newer edits.
      const copy = withResult(trial, trial.source, cell, cover)
      copy.name = Array.from(copy.name).slice(0, 72).join('') + ' · XYZ'
      create(copy)
      addToast('info', '원래 조합이 변경되어 실험 결과를 새 초안으로 가져왔습니다.')
      return
    }
    const updated = withResult(trial, current, cell, cover)
    drafts.set(updated.id, updated)
    show(updated)
    addToast('success', '선택한 결과의 비중을 가져왔습니다. 저장 전까지 원본은 유지됩니다.')
  }
  function reset() {
    const id = selected.value
    drafts.delete(id)
    if (originals.value.has(id)) select(id)
    align()
  }
  async function send(payload: Operation) {
    if (busy.value) return false
    busy.value = true
    error.value = ''
    try {
      const reply = await exchange(payload)
      if (Array.isArray(reply.items)) {
        const old = originals.value
        const next = new Map(reply.items.map(item => [item.id, item]))
        if (reply.ok && payload.op === 'save' && (!reply.id || !next.has(reply.id))) {
          throw new Error('저장된 조합을 확인할 수 없습니다. 새로고침 후 확인하세요.')
        }
        for (const [id, draft] of drafts) {
          const stored = next.get(id), previous = old.get(id)
          if (stored?.revision === draft.revision) continue
          if (reply.ok && payload.op === 'favorite' && payload.id === id && stored && previous?.revision === draft.revision) {
            draft.favorite = stored.favorite
            draft.revision = stored.revision
          } else if (previous && !changed(draft)) drafts.delete(id)
          else if (stored) draft.favorite = stored.favorite
        }
        items.value = reply.items
        loaded.value = true
        if (reply.ok && payload.op === 'save') {
          drafts.delete(payload.item.id) // saving as a copy leaves the original on disk
          const saved = next.get(reply.id!)
          if (saved) show(saved)
        }
        if (reply.ok && payload.op === 'delete') drafts.delete(payload.id)
        if (selected.value && !drafts.has(selected.value)) select(selected.value)
        align()
      }
      if (!reply.ok || !Array.isArray(reply.items)) throw new Error(reply.error || '조합 저장소를 확인하세요.')
      return true
    } catch (e) {
      error.value = (e as Error).message
      return false
    } finally { busy.value = false }
  }
  async function refresh() { return send({ op: 'list' }) }
  async function star(c: Combination) {
    const current = originals.value.get(c.id)
    if (!current) {
      c.favorite = !c.favorite
      align()
      return
    }
    await send({ op: 'favorite', id: c.id, revision: current.revision, favorite: !c.favorite })
  }
  async function save(c: Combination, replace: boolean) {
    const ok = await send({ op: 'save', item: c, ...(replace ? { id: c.id, revision: c.revision } : {}) })
    if (ok) addToast('success', '“' + c.name + '” 조합을 저장했습니다.')
    return ok
  }
  async function remove(c: Combination) {
    if (!originals.value.has(c.id)) { reset(); return true }
    return send({ op: 'delete', id: c.id, revision: c.revision })
  }
  return { busy, loaded, error, filter, favorites, selected, originals, cards, models, visible,
    active, original, index, dirty, changed, select, show, align, step, create, reset, refresh, star, save, remove, importResult }
}
