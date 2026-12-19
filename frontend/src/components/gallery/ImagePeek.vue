<template>
  <Teleport to="body">
    <transition name="peek">
      <aside v-if="path" class="image-peek" :style="placement" aria-hidden="true">
        <img :key="path" :src="thumbnailUrl(path, 640, mediaVersion(path))" alt="" decoding="async"
          @error="fallbackToOriginal($event.target, withUrlVersion(mediaUrl(path), mediaVersion(path)))" />
        <div class="peek-info">
          <strong>{{ path.startsWith('data:') ? '미리보기' : filenameOf(path) }}</strong>
          <div v-if="summary">{{ summary }}</div>
          <div v-if="skin && studioPreview.model && fields.model">{{ fields.model }}</div>
          <div v-if="options.settings && fields.lora" class="peek-lora">LoRA · {{ fields.lora }}</div>
          <p v-if="options.prompt && info?.prompt">{{ info.prompt }}</p>
        </div>
      </aside>
    </transition>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, ref, shallowRef, onBeforeUnmount, onDeactivated } from 'vue'
import { mediaUrl, thumbnailUrl, withUrlVersion } from '../../utils/media.js'
import { mediaVersion } from '../../utils/mediaVersions'
import { fallbackToOriginal } from '../../utils/thumbFallback'
import { filenameOf, isImage } from '../../utils/mediaKind'
import { appModalStack } from '../../utils/modalStack'
import { metadataFields, readGalleryMetadata, type PictureInfo } from '../../utils/galleryMetadata'
import { studioPreview } from '../../composables/uiPrefs'
import { useGenerationTheme } from '../../composables/useGenerationTheme'
import { previewSummary } from '../../theme/controls/previewOptions'

const path = ref('')
const placement = ref({})
const info = shallowRef<PictureInfo | null>(null)
const fields = computed(() => metadataFields(info.value))
const { skin } = useGenerationTheme()
const options = computed(() => skin.value ? studioPreview.value : { prompt: true, settings: true })
const summary = computed(() => {
  const size = info.value?.size !== '—' && info.value?.size
  if (skin.value) {
    const { seed, steps, cfg } = fields.value
    return [size, previewSummary(studioPreview.value, { seed, steps, cfg })].filter(Boolean).join(' · ')
  }
  return [fields.value.model, size, fields.value.seed && '시드 ' + fields.value.seed].filter(Boolean).join(' · ')
})
let timer: ReturnType<typeof setTimeout> | undefined
let epoch = 0
const dismissEvents = ['scroll', 'resize', 'blur', 'keydown', 'pointerdown', 'dragstart', 'contextmenu']
function hide() {
  ++epoch
  clearTimeout(timer)
  for (const type of dismissEvents) window.removeEventListener(type, hide, true)
  path.value = ''
  info.value = null
}
function schedule(event: PointerEvent, item: string) {
  hide()
  if (event.pointerType !== 'mouse' || event.buttons || !isImage(item)
    || !matchMedia('(hover: hover) and (pointer: fine)').matches) return
  const card = event.currentTarget as HTMLElement
  const gen = epoch
  for (const type of dismissEvents) window.addEventListener(type, hide, { capture: true, passive: true })
  timer = setTimeout(async () => {
    if (gen !== epoch) return
    if (!card.isConnected || !card.matches(':hover') || appModalStack.isAnyOpen()) return hide()
    const box = card.getBoundingClientRect()
    const root = document.documentElement
    const zoom = root.getBoundingClientRect().width / root.offsetWidth || 1
    const gap = 14 * zoom
    const free = Math.max(box.left, innerWidth - box.right) - gap * 2
    const w = Math.min(342 * zoom, free)
    const textSpace = skin.value && studioPreview.value.model ? 184 : 160
    const h = Math.min(w, innerHeight - textSpace * zoom)
    if (w < 210 * zoom || h < 116 * zoom) return hide()
    const x = innerWidth - box.right > box.left ? box.right + gap : box.left - gap - w
    const y = Math.max(gap, Math.min(box.top + (box.height - h - 108 * zoom) / 2, innerHeight - h - textSpace * zoom))
    placement.value = { left: x / zoom + 'px', top: y / zoom + 'px', width: w / zoom + 'px', '--peek-height': h / zoom + 'px' }
    info.value = null
    path.value = item
    const result = await readGalleryMetadata(item)
    if (gen === epoch) info.value = result
  }, 390)
}
onBeforeUnmount(hide)
onDeactivated(hide)
defineExpose({ schedule, hide })
</script>

<style scoped>
.image-peek {
  position: fixed; z-index: calc(var(--z-modal) - 1); pointer-events: none; overflow: hidden;
  border: 1px solid var(--border-strong); border-radius: var(--radius-card);
  background: var(--bg-secondary); color: var(--text-primary);
  box-shadow: 0 14px 44px #0004, 0 2px 8px #0002;
}
.image-peek img { display: block; height: var(--peek-height); width: 100%; object-fit: contain; background: var(--bg-primary); }
.peek-info { padding: 11px 14px 13px; font-size: var(--fs-meta); display: grid; gap: 3px; max-height: 148px; overflow: hidden; }
.peek-info strong, .peek-info div { text-overflow: ellipsis; overflow: hidden; white-space: nowrap; }
.peek-info strong { font-size: var(--fs-body); }
.peek-info div { color: var(--text-secondary); }
.peek-info .peek-lora { color: var(--accent); }
.peek-info p { overflow: hidden; margin: 2px 0 0; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow-wrap: anywhere; line-height: 1.5; }
.peek-enter-active { transition: opacity 125ms ease; }
.peek-enter-from { opacity: 0; }
</style>
