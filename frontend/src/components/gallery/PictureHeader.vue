<template>
  <div class="picture-head" :class="{ cover }">
    <button v-if="cover" type="button" class="exif-preview" title="확대 및 메타데이터 편집" aria-label="이미지 확대 보기"
      :disabled="loading" @click="emit('expand')">
      <img :key="data.path" alt="" :src="thumbnailUrl(data.path, 768, mediaVersion(data.path))"
        @error="fallbackToOriginal($event.target, withUrlVersion(mediaUrl(data.path), mediaVersion(data.path)))" />
      <span class="expand-hint"><Icon name="enlarge" :size="16" /> 확대 보기</span>
    </button>
    <div v-if="cover" class="title-row">
      <h3 class="selectable" :title="data.filename">{{ stem }}</h3>
      <button type="button" class="fav-toggle favorite-tap" :class="{ 'fav-active': favorite }" :aria-pressed="favorite"
        :title="favorite ? '즐겨찾기 해제' : '즐겨찾기 추가'" :aria-label="favorite ? '즐겨찾기 해제' : '즐겨찾기 추가'"
        @click="emit('favorite', data.path, $event)"><Icon name="star" :size="17" /></button>
    </div>
    <div class="info-row">
      <div class="facts selectable">
        <span>{{ extension || data.mediaType || mediaLabel(data.path) }}</span>
        <span v-if="data.size && data.size !== '—'">{{ data.size }}</span>
        <span v-if="origin">{{ origin }}</span>
      </div>
      <nav v-if="cover && count > 1 && index >= 0" aria-label="갤러리 이미지 이동">
        <button type="button" aria-keyshortcuts="ArrowLeft" aria-label="이전 이미지" @click="emit('step', -1)"><Icon name="chevron-left" :size="14" /></button>
        <span>{{ String(index + 1).padStart(2, '0') }} / {{ String(count).padStart(2, '0') }}</span>
        <button type="button" aria-keyshortcuts="ArrowRight" aria-label="다음 이미지" @click="emit('step', 1)"><Icon name="chevron-right" :size="14" /></button>
      </nav>
      <CopyField v-if="!cover" :text="data.path" label="파일 경로 복사" />
    </div>
    <div v-if="!cover" class="file-path selectable">{{ data.path }}</div>
    <div v-if="isImage(data.path)" class="reference-row">
      <button type="button" class="pin-action" :class="{ pinned }" :disabled="loading" :aria-pressed="pinned"
        @click="emit('pin', data.path)"><Icon name="pin" :size="14" />{{ pinned ? '고정 해제' : reference ? '기준 변경' : '기준 고정' }}</button>
      <template v-if="reference && !pinned">
        <button type="button" class="pinned-file" :title="filenameOf(reference) + ' · 기준 고정 해제'"
          aria-label="기준 고정 해제" @click="emit('pin', reference)">
          <img :key="reference" alt="" :src="thumbnailUrl(reference, 96, mediaVersion(reference))"
            @error="fallbackToOriginal($event.target, withUrlVersion(mediaUrl(reference), mediaVersion(reference)))" />
          <span>{{ filenameOf(reference) }}</span>
          <Icon name="close" :size="12" />
        </button>
        <button type="button" :disabled="loading" class="compare-action" @click="emit('compare', data.path)">
          <Icon name="arrows-horizontal" :size="14" /> 비교
        </button>
      </template>
      <span v-else-if="pinned" class="pin-hint">다른 이미지를 선택해 비교하세요</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { PictureInfo } from '../../utils/galleryMetadata'
import { isSameImagePath } from '../../utils/imageDeleteResult'
import { filenameOf, isImage, mediaExtension, mediaLabel } from '../../utils/mediaKind'
import { mediaUrl, thumbnailUrl, withUrlVersion } from '../../utils/media.js'
import { mediaVersion } from '../../utils/mediaVersions'
import { fallbackToOriginal } from '../../utils/thumbFallback'
import CopyField from './CopyField.vue'

const props = withDefaults(defineProps<{
  data: PictureInfo; reference: string; cover?: boolean; favorite?: boolean; loading?: boolean
  index?: number; count?: number
}>(), { index: -1, count: 0 })
const emit = defineEmits<{
  expand: []; favorite: [path: string, event: MouseEvent]; step: [delta: number]; pin: [path: string]; compare: [path: string]
}>()
const extension = computed(() => mediaExtension(props.data.path).toUpperCase())
const stem = computed(() => props.data.filename.replace(/\.[^.]+$/, '') || props.data.filename)
const origin = computed(() => props.data.source === 'comfyui' ? 'ComfyUI' : props.data.source === 'webui' ? 'WebUI' : '')
const pinned = computed(() => isSameImagePath(props.reference, props.data.path))
</script>

<style scoped>
.picture-head { position: relative; flex: none; border-bottom: 1px solid var(--rule); padding-bottom: 10px; color: var(--text-primary); }
.picture-head.cover { padding: clamp(100px,17vh,166px) 20px 0; border: none; }
.exif-preview { position: absolute; inset: 0 0 34px; padding: 0; border: none; background: var(--bg-secondary); overflow: hidden; cursor: zoom-in; width: 100%; }
.exif-preview img { width: 100%; height: 100%; position: absolute; inset: 0; object-fit: cover; object-position: 50% 17%; }
.exif-preview::after { content: ''; position: absolute; inset: 0; background: linear-gradient(to bottom, transparent 4%, color-mix(in srgb, var(--bg-secondary) 17%, transparent) 34%, color-mix(in srgb, var(--bg-secondary) 93%, transparent) 77%, var(--bg-secondary) 98%); }
.expand-hint { display: inline-flex; align-items: center; gap: 6px; position: absolute; z-index: 1; left: 50%; top: 31%; transform: translate(-50%, -50%); opacity: 0; background: #080b18a8; color: white; border-radius: 7px; padding: 7px 10px; font-size: var(--fs-label); transition: opacity 140ms ease; }
.exif-preview:hover .expand-hint, .exif-preview:focus-visible .expand-hint { opacity: 1; }
.exif-preview:focus-visible { outline-offset: -4px; }
.title-row, .info-row, .reference-row, .facts, nav, button:not(.exif-preview) { display: flex; align-items: center; gap: 7px; }
.title-row, .info-row, .reference-row { position: relative; justify-content: space-between; }
.title-row h3 { font-size: 20px; line-height: 1.45; margin: 0; font-weight: var(--fw-bold); overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.facts, .file-path, nav, .reference-row { font-size: var(--fs-meta); line-height: 1.5; color: var(--text-secondary); }
.info-row, .facts { flex-wrap: wrap; gap: 2px 8px; }
.facts span:not(:first-child)::before { content: '·'; color: var(--text-muted); margin-right: 8px; }
.file-path { overflow-wrap: anywhere; margin: 4px 0; }
.selectable { user-select: text; }
nav { font-variant-numeric: tabular-nums; gap: 2px; margin-right: -5px; }
button:not(.exif-preview) { justify-content: center; border: none; padding: 4px; min-height: 26px; min-width: 25px; gap: 5px; color: inherit; font: inherit; background: transparent; border-radius: 6px; cursor: pointer; white-space: nowrap; }
button:disabled { opacity: .65; cursor: wait; }
button.fav-toggle { color: var(--text-secondary); }
button.fav-toggle:not(.fav-active) :deep(svg) { fill: none; stroke: currentColor; stroke-width: 1.7; }
button.fav-toggle.fav-active, button.pinned { color: var(--accent); }
.reference-row { justify-content: flex-start; margin: 2px -4px 0; min-height: 30px; }
.reference-row button:not(.pinned-file) { flex-shrink: 0; }
.reference-row .pinned-file img { flex-shrink: 1; min-width: 0; }
.pin-hint { margin-left: auto; font-size: var(--fs-meta); }
button.pinned-file { margin-left: auto; min-width: 0; }
.pinned-file span { max-width: 110px; overflow: hidden; text-overflow: ellipsis; }
.pinned-file img { width: 23px; height: 23px; object-fit: cover; border-radius: 5px; }
button.compare-action { padding: 5px 9px; color: var(--accent); background: var(--accent-dim); font-weight: var(--fw-bold); }
button:not(.exif-preview):hover { background: var(--bg-button-hover); color: var(--accent); }
@media (max-height: 780px) { .picture-head.cover { padding-top: 114px; } }
@media (max-height: 620px) { .picture-head.cover { padding-top: 78px; } }
@media (max-width: 470px) {
  .picture-head.cover { padding-left: 16px; padding-right: 16px; }
  .reference-row { gap: 3px; }
  .pin-hint { white-space: normal; }
}
</style>
