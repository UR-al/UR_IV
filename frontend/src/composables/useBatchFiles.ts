import { computed, reactive, ref, shallowRef } from 'vue'
import { isSameImagePath } from '../utils/imageDeleteResult'

// Input paths are unique. Worker indices only refer to a running batch,
// so never retain an index as the selected file or attach a badge to it.
export function useBatchFiles() {
  const files = ref<string[]>([])
  const selected = ref('')
  const before = ref('')
  const after = ref('')
  const job = shallowRef<{ id: string; batch: boolean }>()
  const processing = computed(() => !!job.value)
  const batching = computed(() => !!job.value?.batch)
  const done = reactive(new Set<string>())
  const failed = reactive(new Map<string, string>())

  function show(path: string, original = '', output = '') {
    selected.value = path
    before.value = original
    after.value = output
  }
  function select(index: number) {
    if (!processing.value && files.value[index]) show(files.value[index])
  }
  function remove(index: number) {
    if (processing.value || !files.value[index]) return
    const [removed] = files.value.splice(index, 1)
    done.delete(removed)
    failed.delete(removed)
    if (removed === selected.value) show(files.value[index] ?? files.value[index - 1] ?? '')
  }
  function startSingle(id: string) {
    const path = selected.value || files.value[0]
    if (processing.value || !path) return
    job.value = { id, batch: false }
    show(path)
    return path
  }
  function startBatch(id: string) {
    if (processing.value || !files.value.length) return false
    job.value = { id, batch: true }
    done.clear()
    failed.clear()
    return true
  }
  function finish() { job.value = undefined }
  function accepts(data: Record<string, unknown>) {
    const run = job.value
    if (!run) return false
    // Tagged replies include startup failures. Untagged replies also come from
    // History and Gallery. Match legacy workers by kind and original path.
    if (data.request_id) return data.request_id === run.id
    const index = typeof data.index === 'number' ? data.index : null
    if ((index !== null) !== run.batch) return false
    const expected = index === null ? selected.value : files.value[index]
    const path = data.before || data.path
    return !!expected && typeof path === 'string' && isSameImagePath(expected, path)
  }
  function result(index: number | undefined, original: string, output: string) {
    const path = index == null ? selected.value : files.value[index]
    if (!path) return
    show(path, original, output)
    done.add(path)
    failed.delete(path)
  }
  function failure(index: number | null, error: string) {
    const path = index == null ? selected.value : files.value[index]
    if (!path) return
    show(path)
    done.delete(path)
    failed.set(path, error)
  }
  return {
    files, selected, before, after, processing, batching, done, failed,
    select, remove, startSingle, startBatch, finish, accepts, result, failure,
  }
}
