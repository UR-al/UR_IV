<template>
  <Teleport to="body">
    <transition name="gc-fade">
      <div
        v-if="open && beforePath && afterPath"
      class="gc-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="2장 이미지 비교"
      @mousedown.self="handleClose"
    >
      <div class="gc-panel">
        <header class="gc-header">
          <div class="gc-title-group">
            <span class="gc-title">2장 이미지 비교</span>
            <div class="gc-pair-pills">
              <span class="gc-pill gc-pill-a" :title="leftPath">
                <strong class="gc-badge">이전</strong>
                <span class="gc-pill-name">{{ filenameOf(leftPath) }}</span>
              </span>
              <button
                type="button"
                class="gc-swap-btn"
                title="좌우 바꾸기 (S)"
                aria-label="좌우 이미지 바꾸기"
                @click="swapPair"
              >
                <Icon name="arrows-horizontal" :size="15" />
                <span>좌우 바꾸기</span>
              </button>
              <span class="gc-pill gc-pill-b" :title="rightPath">
                <strong class="gc-badge">이후</strong>
                <span class="gc-pill-name">{{ filenameOf(rightPath) }}</span>
              </span>
            </div>
          </div>

          <div class="gc-header-actions">
            <button type="button" class="gc-meta-toggle" :class="{ active: sideBySide }"
              :aria-pressed="sideBySide" @click="sideBySide = !sideBySide">
              <Icon name="layers" :size="14" /> {{ sideBySide ? '겹쳐 보기' : '나란히 보기' }}
            </button>
            <button
              type="button"
              class="gc-meta-toggle"
              :class="{ active: showDiff }"
              :aria-pressed="showDiff"
              @click="showDiff = !showDiff"
            >
              <Icon name="sliders" :size="14" />
              <span>메타 비교</span>
            </button>
            <button
              type="button"
              class="gc-close-btn"
              title="닫기 (Esc)"
              aria-label="비교 창 닫기"
              @click="handleClose"
            >
              <Icon name="close" />
            </button>
          </div>
        </header>

        <div class="gc-body">
          <div class="gc-slider-stage">
            <div v-if="sideBySide" class="gc-pair">
              <img :src="leftUrl" :alt="filenameOf(leftPath)" />
              <img :src="rightUrl" :alt="filenameOf(rightPath)" />
            </div>
            <CompareSlider v-else :before-src="leftUrl" :after-src="rightUrl" />
          </div>

          <aside v-if="showDiff" class="gc-diff-pane" aria-label="메타데이터 차이">
            <div class="gc-diff-head">
              <h3>메타데이터 비교</h3>
              <span v-if="loadingMeta" class="gc-diff-status">읽는 중...</span>
            </div>

            <div class="gc-diff-table">
              <div class="gc-diff-row gc-diff-colheads">
                <span class="gc-diff-key">항목</span>
                <span class="gc-diff-val">이전 (왼쪽)</span>
                <span class="gc-diff-val">이후 (오른쪽)</span>
              </div>
              <div
                v-for="row in metaRows"
                :key="row.label"
                class="gc-diff-row"
                :class="{ changed: row.changed }"
              >
                <span class="gc-diff-key">{{ row.label }}</span>
                <span class="gc-diff-val selectable" :title="row.left">{{ row.left }}</span>
                <span class="gc-diff-val selectable" :title="row.right">{{ row.right }}</span>
              </div>
            </div>

            <p v-if="metaBefore?.unavailable || metaAfter?.unavailable" role="status" class="gc-prompt-same">
              메타데이터를 읽지 못해 태그 차이를 표시할 수 없습니다.
            </p>
            <template v-else-if="!loadingMeta">
            <div v-for="promptDiff in promptDiffs" :key="promptDiff.field" class="gc-prompt-diff">
              <div class="gc-prompt-diff-head">
                <span class="gc-prompt-label">{{ promptDiff.label }} 차이</span>
                <span class="gc-prompt-summary">{{ promptDiff.summary }}</span>
              </div>
              <div v-if="promptDiff.onlyLeft.length || promptDiff.onlyRight.length" class="gc-prompt-chips selectable">
                <span v-for="tok in promptDiff.onlyLeft" :key="`l-${tok}`" class="gc-tok gc-tok-left">− {{ tok }}</span>
                <span v-for="tok in promptDiff.onlyRight" :key="`r-${tok}`" class="gc-tok gc-tok-right">+ {{ tok }}</span>
              </div>
              <p v-else class="gc-prompt-same">두 이미지의 {{ promptDiff.label }} 태그가 같거나 기록되지 않았습니다.</p>
              <button v-if="promptDiff.hidden" type="button" class="gc-meta-toggle gc-more-tags"
                :aria-expanded="showAllTags[promptDiff.field]" @click="showAllTags[promptDiff.field] = !showAllTags[promptDiff.field]">
                {{ showAllTags[promptDiff.field] ? '접기' : `태그 ${promptDiff.hidden}개 더 보기` }}
              </button>
            </div>
            </template>
          </aside>
        </div>
      </div>
    </div>
  </transition>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useModalLayer } from '../composables/useModalLayer'
import { isImeComposing } from '../utils/imeComposition'
import { mediaUrl, withUrlVersion } from '../utils/media.js'
import { mediaVersion } from '../utils/mediaVersions'
import { compareImageTags } from '../utils/promptDiff'
import { filenameOf } from '../utils/mediaKind'
import CompareSlider from './CompareSlider.vue'

import { readGalleryMetadata, metadataFields, type PictureInfo as CompareExif } from '../utils/galleryMetadata'
const props = withDefaults(defineProps<{
  open: boolean
  beforePath?: string
  afterPath?: string
}>(), {
  open: false,
  beforePath: '',
  afterPath: '',
})

const emit = defineEmits<{
  close: []
}>()

const swapped = ref(false)
const showDiff = ref(true)
const loadingMeta = ref(false)
const metaBefore = ref<CompareExif | null>(null)
const metaAfter = ref<CompareExif | null>(null)
let compareGen = 0

const leftPath = computed(() => (swapped.value ? props.afterPath : props.beforePath))
const rightPath = computed(() => (swapped.value ? props.beforePath : props.afterPath))
const leftMeta = computed(() => (swapped.value ? metaAfter.value : metaBefore.value))
const rightMeta = computed(() => (swapped.value ? metaBefore.value : metaAfter.value))

const versionedUrl = (path: string) => (path ? withUrlVersion(mediaUrl(path), mediaVersion(path)) : '')
const leftUrl = computed(() => versionedUrl(leftPath.value))
const rightUrl = computed(() => versionedUrl(rightPath.value))

function swapPair() {
  swapped.value = !swapped.value
}

function handleClose() {
  if (!props.open) return
  compareGen++
  emit('close')
}

useModalLayer({ isOpen: () => props.open, close: handleClose })

const metaRows = computed(() => {
  const a = leftMeta.value, b = rightMeta.value
  const x = metadataFields(a), y = metadataFields(b)
  const labels = { model: '모델', steps: '스텝', sampler: '샘플러', scheduler: '스케줄러', cfg: 'CFG', seed: '시드', lora: 'LoRA' }
  const rows = (Object.keys(labels) as (keyof typeof labels)[])
    .filter(key => x[key] || y[key])
    .map(key => ({ label: labels[key], left: x[key] || '—', right: y[key] || '—' }))
  rows.unshift({ label: '크기', left: a?.size || '—', right: b?.size || '—' })
  return rows.map(row => ({ ...row, changed: row.left !== row.right }))
})

const sideBySide = ref(false)
const tagLimit = 28
const showAllTags = ref({ prompt: false, negative: false })
const promptDiffs = computed(() => (['prompt', 'negative'] as const).map(field => {
  const { same, removed, added } = compareImageTags(leftMeta.value?.[field], rightMeta.value?.[field])
  const summary = removed.length || added.length
    ? `공통 ${same.length} · 이전만 ${removed.length} · 이후만 ${added.length}`
    : same.length ? `동일 (${same.length}개 태그)` : '메타데이터 없음'
  return {
    summary, field, label: field === 'prompt' ? '프롬프트' : '네거티브',
    hidden: Math.max(0, removed.length - tagLimit) + Math.max(0, added.length - tagLimit),
    onlyLeft: showAllTags.value[field] ? removed : removed.slice(0, tagLimit),
    onlyRight: showAllTags.value[field] ? added : added.slice(0, tagLimit),
  }
}))

async function loadMetadata() {
  const gen = ++compareGen
  metaBefore.value = null
  metaAfter.value = null
  if (!props.open || !props.beforePath || !props.afterPath) return
  loadingMeta.value = true
  try {
    const [a, b] = await Promise.all([
      readGalleryMetadata(props.beforePath), readGalleryMetadata(props.afterPath),
    ])
    if (gen !== compareGen) return
    metaBefore.value = a
    metaAfter.value = b
  } catch {
    if (gen !== compareGen) return
    metaBefore.value = null
    metaAfter.value = null
  } finally {
    if (gen === compareGen) loadingMeta.value = false
  }
}

watch(
  () => [props.open, props.beforePath, props.afterPath, mediaVersion(props.beforePath), mediaVersion(props.afterPath)] as const,
  ([isOpen]) => {
    swapped.value = false
    showAllTags.value = { prompt: false, negative: false }
    if (isOpen) {
      void loadMetadata()
    } else {
      compareGen++
      metaBefore.value = metaAfter.value = null
      loadingMeta.value = false
    }
  },
  { immediate: true },
)

function onKeyDown(e: KeyboardEvent) {
  if (!props.open || isImeComposing(e)) return
  const target = e.target as { tagName?: string; isContentEditable?: boolean } | null
  const tag = String(target?.tagName || '').toUpperCase()
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return

  if (e.key === 'Escape') {
    e.preventDefault()
    e.stopPropagation()
    handleClose()
  } else if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 's' || e.key === 'S' || e.code === 'KeyS')) {
    e.preventDefault()
    e.stopPropagation()
    swapPair()
  }
}

let keyBound = false
function bindKey() {
  if (keyBound || typeof window === 'undefined') return
  window.addEventListener('keydown', onKeyDown, true)
  keyBound = true
}
function unbindKey() {
  if (!keyBound || typeof window === 'undefined') return
  window.removeEventListener('keydown', onKeyDown, true)
  keyBound = false
}

watch(() => props.open, (isOpen) => {
  if (isOpen) bindKey()
  else unbindKey()
}, { immediate: true })

onMounted(() => {
  if (props.open) bindKey()
})

onBeforeUnmount(() => {
  unbindKey()
  compareGen++
})
</script>

<style scoped>
.gc-overlay {
  position: fixed;
  inset: 0;
  z-index: var(--z-modal, 2000);
  background: color-mix(in srgb, var(--bg-primary) 80%, black);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
}

.gc-panel {
  width: min(94vw, 1380px);
  height: min(90vh, 860px);
  background: color-mix(in srgb, var(--bg-card) 96%, transparent);
  border: 1px solid var(--border-strong);
  border-radius: 16px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  box-shadow: 0 24px 60px color-mix(in srgb, black 44%, transparent);
}

.gc-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 16px;
  background: color-mix(in srgb, var(--bg-secondary) 94%, transparent);
  border-bottom: 1px solid var(--border);
  flex-shrink: 0;
}

.gc-title-group {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
  flex: 1;
}

.gc-title {
  font-size: var(--fs-body);
  font-weight: var(--fw-bold);
  color: var(--text-primary);
  white-space: nowrap;
  flex-shrink: 0;
}

.gc-pair-pills {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1;
}

.gc-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  max-width: 280px;
  height: 28px;
  padding: 0 10px;
  border-radius: 8px;
  background: var(--bg-button);
  border: 1px solid var(--border);
  font-size: var(--fs-meta);
  color: var(--text-primary);
}

.gc-badge {
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
  color: var(--accent);
  flex-shrink: 0;
}

.gc-pill-b .gc-badge {
  color: var(--state-info-fg);
}

.gc-pill-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}

.gc-swap-btn {
  height: 28px;
  padding: 0 10px;
  border-radius: 8px;
  background: var(--bg-button);
  border: 1px solid var(--border-strong);
  color: var(--text-secondary);
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
  display: inline-flex;
  align-items: center;
  gap: 5px;
  white-space: nowrap;
  cursor: pointer;
  flex-shrink: 0;
  transition: background 140ms ease, border-color 140ms ease, color 140ms ease;
}

.gc-swap-btn:hover {
  background: var(--bg-button-hover);
  border-color: var(--accent);
  color: var(--accent);
}

.gc-header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.gc-meta-toggle {
  height: 30px;
  padding: 0 11px;
  border-radius: 8px;
  background: var(--bg-button);
  border: 1px solid var(--border);
  color: var(--text-secondary);
  font-size: var(--fs-meta);
  font-weight: var(--fw-bold);
  display: inline-flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
  cursor: pointer;
  transition: background 140ms ease, border-color 140ms ease, color 140ms ease;
}

.gc-meta-toggle:hover {
  background: var(--bg-button-hover);
  border-color: var(--edge);
  color: var(--text-primary);
}

.gc-meta-toggle.active {
  background: var(--accent-dim);
  border-color: var(--accent);
  color: var(--accent);
}

.gc-close-btn {
  width: 30px;
  height: 30px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  border: 1px solid transparent;
  border-radius: 7px;
  color: var(--state-alert-fg);
  cursor: pointer;
  transition: background 140ms ease, border-color 140ms ease;
}

.gc-close-btn:hover {
  background: color-mix(in srgb, var(--state-alert-fg) 14%, transparent);
  border-color: var(--state-alert-fg);
}

.gc-body {
  flex: 1;
  min-height: 0;
  display: flex;
  overflow: hidden;
}

.gc-slider-stage {
  flex: 1;
  min-width: 0;
  min-height: 0;
  background: var(--bg-primary);
}

.gc-pair { display: grid; grid-template-columns: 1fr 1fr; height: 100%; gap: 2px; }
.gc-pair img { object-fit: contain; min-height: 0; min-width: 0; width: 100%; height: 100%; }
.gc-diff-pane > * { flex-shrink: 0; }
.gc-diff-pane {
  width: 360px;
  max-width: 38vw;
  min-height: 0;
  overflow-y: auto;
  padding: 14px 16px 24px;
  background: var(--bg-secondary);
  border-left: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 14px;
  flex-shrink: 0;
}

.gc-diff-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.gc-diff-head h3 {
  font-size: var(--fs-meta);
  font-weight: var(--fw-bold);
  color: var(--text-primary);
}

.gc-diff-status {
  font-size: var(--fs-label);
  color: var(--text-muted);
}

.gc-diff-table {
  display: flex;
  flex-direction: column;
  border: 1px solid var(--border);
  border-radius: 10px;
  overflow: hidden;
  background: var(--bg-card);
}

.gc-diff-row {
  display: grid;
  grid-template-columns: 56px minmax(0, 1fr) minmax(0, 1fr);
  gap: 8px;
  padding: 7px 10px;
  border-bottom: 1px solid var(--rule);
  align-items: center;
}

.gc-diff-row:last-child {
  border-bottom: none;
}

.gc-diff-colheads {
  background: var(--bg-button);
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
  color: var(--text-muted);
}

.gc-diff-row.changed {
  background: color-mix(in srgb, var(--accent) 10%, transparent);
}

.gc-diff-key {
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
  color: var(--text-muted);
  white-space: nowrap;
}

.gc-diff-val {
  font-family: var(--font-mono);
  font-size: var(--fs-label);
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.gc-diff-row:not(.gc-diff-colheads) .gc-diff-val { white-space: normal; overflow-wrap: anywhere; user-select: text; }
.gc-diff-row.changed .gc-diff-val {
  font-weight: var(--fw-bold);
}

.gc-prompt-diff {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  border-radius: 10px;
  background: var(--bg-card);
  border: 1px solid var(--border);
}

.gc-prompt-diff-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.gc-prompt-label {
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
  color: var(--accent);
}

.gc-prompt-summary {
  font-size: var(--fs-label);
  color: var(--text-secondary);
}

.gc-more-tags { align-self: flex-start; }
.gc-prompt-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.gc-tok {
  display: inline-flex;
  align-items: center;
  padding: 3px 8px;
  border-radius: 6px;
  font-family: var(--font-mono);
  font-size: var(--fs-label);
  font-weight: var(--fw-medium);
  word-break: break-word;
}

.gc-tok-left {
  background: color-mix(in srgb, var(--state-alert-fg) 14%, transparent);
  border: 1px solid color-mix(in srgb, var(--state-alert-fg) 38%, transparent);
  color: var(--state-alert-fg);
}

.gc-tok-right {
  background: color-mix(in srgb, var(--state-ok-fg) 14%, transparent);
  border: 1px solid color-mix(in srgb, var(--state-ok-fg) 38%, transparent);
  color: var(--state-ok-fg);
}

.gc-prompt-same {
  font-size: var(--fs-meta);
  color: var(--text-secondary);
  line-height: 1.5;
}

.gc-fade-enter-active,
.gc-fade-leave-active {
  transition: opacity 150ms ease;
}
.gc-fade-enter-from,
.gc-fade-leave-to {
  opacity: 0;
}
@media (prefers-reduced-motion: reduce) {
  .gc-fade-enter-active, .gc-fade-leave-active { transition: none; }
}
@media (max-width: 950px) {
  .gc-title, .gc-swap-btn span { display: none; }
  .gc-header { flex-wrap: wrap; gap: 6px; padding: 8px; }
  .gc-header-actions { margin-left: auto; }
}
@media (max-width: 730px) {
  .gc-header { flex-direction: column; align-items: stretch; }
  .gc-body { flex-direction: column; }
  .gc-diff-pane { width: auto; max-width: none; max-height: 45%; border-top: 1px solid var(--border); }
  .gc-panel { width: 100%; height: 100%; }
  .gc-overlay { padding: 7px; }
  .gc-header-actions { gap: 4px; }
}
</style>
