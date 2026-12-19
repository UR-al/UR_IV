import { nextTick, type ObjectDirective } from 'vue'

// Keep the real input, including its exact min, max, step, events and accessible name.
// Read the browser's sanitized value after Vue has finished patching v-model.
export function rangePosition(input: Pick<HTMLInputElement, 'min' | 'max' | 'valueAsNumber'>): number {
  const min = Number(input.min) || 0
  const max = input.max === '' ? 100 : Number(input.max)
  const ratio = (input.valueAsNumber - min) / (max - min)
  return max > min && Number.isFinite(ratio) ? Math.min(1, Math.max(0, ratio)) : 0
}

function sync(input: HTMLInputElement) {
  const pos = rangePosition(input)
  const previous = input.style.getPropertyValue('--iv-ratio')
  if (String(pos) !== previous) {
    input.style.setProperty('--iv-ratio', String(pos))
    // Keep the short wake on the inside at both ends, including on narrow LoRA tracks.
    input.dataset.wake = pos < .18 || (pos <= .82 && pos < Number(previous)) ? 'right' : 'left'
  }
}

function bindRange(input: HTMLInputElement) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let dragging = false
  function clear() {
    clearTimeout(timer)
    delete input.dataset.stroke
    dragging = false
  }
  function release() {
    dragging = false
    if (input.dataset.stroke !== 'drag') return
    clearTimeout(timer)
    input.dataset.stroke = 'release'
    timer = setTimeout(clear, 690)
  }
  function move() {
    sync(input)
    if (document.documentElement.dataset.uiMotion !== 'on' ||
        document.documentElement.dataset.surface === 'flat') return
    clearTimeout(timer)
    input.dataset.stroke = 'drag'
    // Keyboard, assistive input and pointer release outside the window.
    timer = setTimeout(release, dragging ? 1100 : 150)
  }
  function down(e: PointerEvent) {
    if (e.isPrimary && e.button === 0) dragging = true
  }
  function end() {
    if (dragging) release()
  }
  input.addEventListener('input', move)
  input.addEventListener('pointerdown', down)
  input.addEventListener('pointerup', end)
  input.addEventListener('change', end)
  input.addEventListener('pointercancel', clear)
  input.addEventListener('blur', clear)
  return () => {
    clear()
    input.removeEventListener('input', move)
    input.removeEventListener('pointerdown', down)
    input.removeEventListener('pointerup', end)
    input.removeEventListener('change', end)
    input.removeEventListener('pointercancel', clear)
    input.removeEventListener('blur', clear)
  }
}

const cleanup = new WeakMap<HTMLInputElement, () => void>()
function syncAfterModel(input: HTMLInputElement) {
  // v-model may be declared on either side of this directive. On first mount
  // the browser can still be reporting a default value clamped by max.
  void nextTick(() => { if (cleanup.has(input)) sync(input) })
}
export const vMotifRange: ObjectDirective<HTMLInputElement> = {
  mounted(input) {
    if (!input.style?.setProperty || !input.addEventListener) return
    cleanup.set(input, bindRange(input))
    syncAfterModel(input)
  },
  updated(input) {
    syncAfterModel(input)
  },
  beforeUnmount(input) {
    cleanup.get(input)?.()
    cleanup.delete(input)
  },
}
