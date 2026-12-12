import { computed, onScopeDispose, ref, shallowRef, type Ref } from 'vue'
import { requestAction } from '../stores/widgetStore.js'
import { trackTrashPositions, trashResult } from '../utils/trashPositions'

function tokens(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return [...new Set(value.filter((t): t is string => typeof t === 'string' && !!t))].slice(-30)
}

/** A gallery and a favorites view may both receive the same host signals.
 * Mirror restored files in both, but give the undo group to its sender only. */
export function useGalleryTrash(files: Ref<string[]>, folder: () => string) {
  const positions = trackTrashPositions()
  const groups = ref<string[][]>([])
  const pending = shallowRef<{ id: string; undo: boolean }>()
  const busy = computed(() => !!pending.value)
  const count = computed(() => groups.value[groups.value.length - 1]?.length ?? 0)
  let timer: ReturnType<typeof setTimeout> | undefined

  function finish() {
    clearTimeout(timer)
    pending.value = undefined
  }
  onScopeDispose(finish)

  function begin(undo: boolean) {
    const id = globalThis.crypto?.randomUUID?.() ?? `gallery-${Date.now()}-${Math.random()}`
    pending.value = { id, undo }
    timer = setTimeout(() => {
      finish()
      requestAction('show_toast', { type: 'warning', msg: '휴지통 응답이 없습니다. 새로고침 후 파일을 확인해 주세요.' })
    }, 30000)
    return id
  }
  function trash(paths: string[]) {
    if (busy.value || !paths.length) return
    if (!requestAction('gallery_batch_trash', { paths, undoable: true, request_id: begin(false) })) finish()
  }
  function undo() {
    const group = groups.value[groups.value.length - 1]
    if (busy.value || !group?.length) return false
    const sent = requestAction('gallery_batch_restore', { undo_tokens: [...group], request_id: begin(true) })
    if (!sent) finish()
    return sent
  }
  function accept(data: Record<string, unknown>) {
    const request = pending.value
    if (!request || data.request_id !== request.id) return
    if (request.undo && data.action === 'gallery_batch_restore') {
      const previous = groups.value.pop() || []
      const retry = tokens(data.retry_tokens).filter(t => previous.includes(t))
      if (retry.length) groups.value.push(retry)
    } else if (!request.undo && data.action === 'gallery_batch_trash') {
      const group = tokens(data.undo_tokens)
      if (group.length) {
        let room = 30 - group.length
        const retained: string[][] = []
        for (const older of [...groups.value].reverse()) {
          if (!room) break
          const kept = older.slice(-room)
          retained.unshift(kept)
          room -= kept.length
        }
        groups.value = [...retained, group]
      }
    } else return
    finish()
  }
  function remember(raw: unknown) {
    const data = trashResult(raw)
    const expired = positions.expire(data)
    if (expired.size) {
      groups.value = groups.value.map(group => group.filter(t => !expired.has(t))).filter(group => group.length)
    }
    positions.remember(data, files.value, folder())
  }
  const restore = (raw: unknown) => positions.restore(raw, files.value, folder())
  return { trash, undo, accept, remember, restore, count, busy }
}
