<template>
  <div class="preview-surface" :class="{ lit: options.glow, enlarged }"
    :style="{ '--preview-pad': options.inset + 'px', '--preview-power': options.zoom / 100 }">
    <div v-if="failed" class="preview-unavailable" role="status">이미지를 불러올 수 없습니다.</div>
    <button v-else type="button" ref="frame" class="preview-frame" :aria-label="alt + ' · ' + label" :aria-pressed="enlarged"
      @pointermove="move" @pointerleave="leave" @pointerdown="hold" @pointerup="release"
      @pointercancel="leave" @click="toggle" @keydown.esc="escape">
      <img :key="src" :src="src" :alt="alt" :class="imageClass" draggable="false" @load="sizeImage" @error="failed = true; reset()" />
      <span v-if="enlarged" class="power">{{ options.zoom }}%</span>
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onDeactivated, ref, watch } from 'vue'
import type { PreviewOptions } from './previewOptions'

const props = defineProps<{ src: string; alt: string; imageClass?: string; options: PreviewOptions }>()
const failed = ref(false)
const frame = ref<HTMLButtonElement>()
const pinned = ref(false)
const hover = ref(false)
const testingScale = ref(false)
let scaleTimer: ReturnType<typeof setTimeout> | undefined
const enlarged = computed(() => pinned.value || hover.value || testingScale.value)
const label = computed(() => enlarged.value ? '전체 이미지 보기' : '이미지 확대')
let muted = false
let touched = false
let held = false

function sizeImage(event: Event) {
  const img = event.target as HTMLImageElement
  if (img.naturalWidth && img.naturalHeight) {
    frame.value?.style.setProperty('--aspect', String(img.naturalWidth / img.naturalHeight))
    frame.value?.style.setProperty('--original', img.naturalWidth + 'px')
  }
}
function point(event: MouseEvent) {
  const node = frame.value
  if (!node) return
  const box = node.getBoundingClientRect()
  const pct = (a: number, b: number) => Math.max(0, Math.min(100, 100 * a / (b || 1))) + '%'
  node.style.setProperty('--px', pct(event.clientX - box.x, box.width))
  node.style.setProperty('--py', pct(event.clientY - box.y, box.height))
}
function move(event: PointerEvent) {
  if (held) { point(event); return }
  if (!props.options.hover || pinned.value || muted || event.pointerType === 'touch' ||
      !matchMedia('(hover:hover) and (pointer:fine)').matches) return
  point(event)
  hover.value = true
}
function hold(event: PointerEvent) {
  touched = false
  if (event.pointerType !== 'touch' || !event.isPrimary || !props.options.hover || pinned.value) return
  touched = held = true
  point(event)
  hover.value = true
}
function release() {
  if (!held) return
  held = hover.value = false
}
function leave() {
  muted = held = hover.value = false
}
function previewScale() {
  if (failed.value || pinned.value) return
  clearTimeout(scaleTimer)
  testingScale.value = true
  scaleTimer = setTimeout(() => { testingScale.value = false }, 1050)
}
function reset() {
  clearTimeout(scaleTimer)
  testingScale.value = false
  pinned.value = false
  leave()
  muted = true
  frame.value?.style.removeProperty('--px')
  frame.value?.style.removeProperty('--py')
}
function escape(event: KeyboardEvent) {
  if (!enlarged.value) return
  event.stopPropagation()
  reset()
}
function toggle(event?: MouseEvent) {
  if (failed.value) return
  if (event?.detail && touched) { touched = false; return }
  if (enlarged.value) return reset()
  if (event?.detail) point(event)
  else {
    frame.value?.style.removeProperty('--px')
    frame.value?.style.removeProperty('--py')
  }
  pinned.value = true
}
watch(() => props.src, () => { failed.value = false; reset(); muted = false })
watch(() => props.options.hover, leave)
onDeactivated(() => { reset(); muted = false })
onBeforeUnmount(() => clearTimeout(scaleTimer))
defineExpose({ toggle, reset, escape, previewScale, enlarged, failed })
</script>

<style scoped>
.preview-surface {
  flex: 1; min-height: 0; min-width: 0; position: relative; isolation: isolate; overflow: hidden;
  display: grid; place-items: center; container-type: size;
}
.preview-unavailable { color: var(--text-secondary); font-size: var(--fs-body); text-align: center; padding: 12px; }
.preview-surface.lit::before {
  content: ''; position: absolute; inset: 0; pointer-events: none; z-index: -1;
  background:
    radial-gradient(ellipse at 33% 42%,color-mix(in srgb,var(--motif-symbol) 14%,transparent),transparent 57%),
    radial-gradient(ellipse at 63% 67%,color-mix(in srgb,var(--motif-key) 10%,transparent),transparent 59%);
}
.preview-frame {
  --pad: min(var(--preview-pad), max(0px, calc((100cqmin - 72px) / 2)));
  --aspect: 1;
  width: max(1px, min(var(--original, 100cqw), 100cqw - 2 * var(--pad), (100cqh - 2 * var(--pad)) * var(--aspect)));
  aspect-ratio: var(--aspect);
  position: relative; overflow: hidden; cursor: zoom-in; background: transparent;
  border: none; padding: 0; border-radius: min(10px, var(--radius-card)); box-shadow: var(--iv-raised);
  touch-action: manipulation; -webkit-touch-callout: none;
}
.preview-frame:focus-visible { outline: 2px solid var(--motif-key); outline-offset: -3px; }
.preview-frame img {
  position: absolute; inset: 0; width: 100%; height: 100%; display: block; object-fit: contain;
  pointer-events: none; transform-origin: var(--px, 50%) var(--py, 50%);
}
.enlarged .preview-frame { cursor: zoom-out; }
.enlarged img { transform: scale(var(--preview-power)); }
.power {
  position: absolute; right: 10px; top: 10px; border-radius: 6px; padding: 4px 8px; pointer-events: none;
  font-size: 12px; font-variant-numeric: tabular-nums; background: var(--motif-panel); color: var(--text-primary);
}
@media (prefers-reduced-motion:no-preference) {
  :root[data-ui-motion="on"] .preview-frame img { transition: transform 170ms var(--ur-ease-spring); }
}
</style>
