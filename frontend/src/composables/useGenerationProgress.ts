import { computed, ref, shallowRef } from 'vue'
import type { LoaderKind } from '../theme/generation/loaders'
import { formatEta, normalizeSteps, previewDataUrl, progressPercent, type GenerationSteps } from '../utils/generationProgress'

/** Owned by App so leaving and returning to a kept-alive viewer never restarts a job. */
export function useGenerationProgress() {
  const running = ref(false)
  const kind = ref<LoaderKind>('full')
  const frame = ref('')
  const steps = shallowRef<GenerationSteps | null>(null)
  const percent = computed(() => steps.value ? progressPercent(steps.value.step, steps.value.total) : 0)
  const eta = ref('')
  let started = 0
  let showPreviews = false

  function finish() {
    running.value = false
    frame.value = ''
    steps.value = null
    eta.value = ''
  }

  function begin(previous: boolean, previews: boolean) {
    finish()
    // Decide from the job snapshot, never elapsed time, progress or first frame arrival.
    kind.value = previous || previews ? 'compact' : 'full'
    showPreviews = previews
    started = Date.now()
    running.value = true
  }

  function preview(b64: unknown) {
    if (!running.value || !showPreviews) return
    const url = previewDataUrl(b64)
    if (url) frame.value = url
  }

  function update(step: number, total: number) {
    if (!running.value) return
    const next = normalizeSteps(step, total)
    if (!next || (steps.value?.step === next.step && steps.value.total === next.total)) return
    steps.value = next
    eta.value = formatEta((Date.now() - started) / 1000, next.step, next.total) ?? ''
  }

  return { running, kind, percent, steps, frame, eta, begin, preview, update, finish }
}
