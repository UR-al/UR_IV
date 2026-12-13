<template>
  <Teleport to="body">
    <transition name="ql-fade">
      <div
        v-if="open && currentPath"
      class="ql-overlay"
      role="dialog"
      aria-modal="true"
      :aria-label="`빠른 보기: ${currentFilename}`"
      @mousedown.self="handleClose"
    >
      <!-- 상단 단축키 안내 + 닫기 -->
      <div class="ql-top-bar">
        <div class="ql-hints" aria-hidden="true">
          <span class="ql-hint-chip"><kbd class="ql-kbd">Space</kbd> 닫기</span>
          <span class="ql-hint-chip"><kbd class="ql-kbd">←</kbd><kbd class="ql-kbd">→</kbd> 이동</span>
          <span class="ql-hint-chip"><kbd class="ql-kbd">F</kbd> 즐겨찾기</span>
          <span class="ql-hint-chip"><kbd class="ql-kbd">Del</kbd> 휴지통</span>
        </div>
        <button
          type="button"
          class="ql-close-btn"
          title="닫기 (Esc / Space)"
          aria-label="빠른 보기 닫기"
          @click="handleClose"
        >
          <Icon name="close" />
        </button>
      </div>

      <!-- 좌/우 빠른 탐색 버튼 -->
      <button
        type="button"
        class="ql-nav-btn ql-prev"
        :disabled="!canPrev"
        title="이전 이미지 (← / A)"
        aria-label="이전 이미지"
        @click.stop="step(-1)"
      >
        <Icon name="chevron-left" :size="22" />
      </button>

      <button
        type="button"
        class="ql-nav-btn ql-next"
        :disabled="!canNext"
        title="다음 이미지 (→ / D)"
        aria-label="다음 이미지"
        @click.stop="step(1)"
      >
        <Icon name="chevron-right" :size="22" />
      </button>

      <!-- 중앙 미디어 무대 -->
      <div class="ql-stage" @mousedown.self="handleClose">
        <video
          v-if="isVideo(currentPath)"
          :key="`v-${currentPath}`"
          class="ql-media"
          :src="mediaUrl(currentPath)"
          controls
          autoplay
          playsinline
        />
        <div v-else-if="isAudio(currentPath)" class="ql-audio-stage">
          <div class="ql-audio-disc"><Icon name="music" :size="44" /></div>
          <p class="ql-audio-title">{{ currentFilename }}</p>
          <audio :key="`a-${currentPath}`" :src="mediaUrl(currentPath)" controls autoplay />
        </div>
        <img
          v-else
          :key="`i-${currentPath}`"
          class="ql-media"
          :src="currentMediaUrl"
          :alt="currentFilename"
          decoding="async"
        />

        <!-- 즐겨찾기 토글 즉각 시각 피드백 배지 -->
        <transition name="ql-pop">
          <div v-if="favFeedbackText" class="ql-fav-toast" role="status" aria-live="polite">
            <Icon name="star" />
            <span>{{ favFeedbackText }}</span>
          </div>
        </transition>
      </div>

      <!-- 하단 프로스트 HUD 바 -->
      <div class="ql-hud">
        <div class="ql-hud-meta">
          <span class="ql-index-pill">{{ safeIndex + 1 }} / {{ items.length }}</span>
          <span class="ql-filename" :title="currentPath">{{ currentFilename }}</span>
          <span v-if="mediaKind(currentPath) !== 'image'" class="ql-kind-pill">{{ mediaLabel(currentPath) }}</span>
        </div>

        <div class="ql-hud-actions">
          <button
            type="button"
            ref="favoriteButton" class="ql-btn ql-fav-btn favorite-tap"
            :class="{ active: isCurrentFavorite, pulse: favPulse }"
            :aria-pressed="isCurrentFavorite"
            :title="isCurrentFavorite ? '즐겨찾기 해제 (F)' : '즐겨찾기 추가 (F)'"
            @click="onToggleFavorite"
          >
            <Icon name="star" />
            <span>{{ isCurrentFavorite ? '즐겨찾기됨' : '즐겨찾기' }}</span>
          </button>

          <button
            type="button"
            class="ql-btn ql-trash-btn"
            title="휴지통으로 이동 (Delete)"
            @click="onDeleteCurrent"
          >
            <Icon name="trash" />
            <span>삭제</span>
          </button>

          <template v-if="isImage(currentPath)">
            <span class="ql-hud-sep" aria-hidden="true"></span>
            <button
              type="button"
              class="ql-btn"
              title="에디터로 보내기"
              @click="onSendTo('editor')"
            >
              <Icon name="pencil" />
              <span>에디터</span>
            </button>
            <button
              type="button"
              class="ql-btn"
              title="I2I로 보내기"
              @click="onSendTo('i2i')"
            >
              <Icon name="image" />
              <span>I2I</span>
            </button>
            <button
              type="button"
              class="ql-btn ql-btn-accent"
              title="이미지의 프롬프트 사용"
              @click="onSendTo('prompt')"
            >
              <Icon name="sparkles" />
              <span>프롬프트 사용</span>
            </button>
          </template>
        </div>
      </div>
    </div>
  </transition>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useModalLayer } from '../composables/useModalLayer'
import { emitFavoriteFx } from '../theme/themeFxParticles'
import { isImeComposing } from '../utils/imeComposition'
import { imagePathKey } from '../utils/imageDeleteResult'
import { mediaUrl, withUrlVersion } from '../utils/media.js'
import { mediaVersion } from '../utils/mediaVersions'
import { filenameOf, isAudio, isImage, isVideo, mediaKind, mediaLabel } from '../utils/mediaKind'

export type QuickLookSendTarget = 'editor' | 'i2i' | 'prompt'

const props = withDefaults(defineProps<{
  open: boolean
  items: readonly string[]
  currentIndex: number
  favoriteSet?: ReadonlySet<string>
}>(), {
  open: false,
  items: () => [],
  currentIndex: 0,
  favoriteSet: undefined,
})

const emit = defineEmits<{
  close: []
  'update:currentIndex': [index: number]
  toggleFavorite: [path: string]
  deleteItem: [path: string]
  sendTo: [payload: { target: QuickLookSendTarget; path: string }]
}>()

const safeIndex = computed(() => {
  if (!props.items.length) return -1
  return Math.max(0, Math.min(props.items.length - 1, props.currentIndex))
})

const currentPath = computed(() => (safeIndex.value >= 0 ? props.items[safeIndex.value] : ''))
const currentFilename = computed(() => (currentPath.value ? filenameOf(currentPath.value) : ''))
const canPrev = computed(() => safeIndex.value > 0)
const canNext = computed(() => safeIndex.value >= 0 && safeIndex.value < props.items.length - 1)

const versionedUrlOf = (path: string) => withUrlVersion(mediaUrl(path), mediaVersion(path))
const currentMediaUrl = computed(() => (currentPath.value ? versionedUrlOf(currentPath.value) : ''))

const normalizedFavKeys = computed(() => {
  const out = new Set<string>()
  if (!props.favoriteSet) return out
  for (const p of props.favoriteSet) {
    if (p) out.add(imagePathKey(p))
  }
  return out
})

const isCurrentFavorite = computed(() => {
  if (!currentPath.value || !props.favoriteSet) return false
  return props.favoriteSet.has(currentPath.value) || normalizedFavKeys.value.has(imagePathKey(currentPath.value))
})

const favPulse = ref(false)
const favFeedbackText = ref('')
let favTimer: ReturnType<typeof setTimeout> | null = null

function clearFavFeedback() {
  if (favTimer !== null) {
    clearTimeout(favTimer)
    favTimer = null
  }
  favPulse.value = false
  favFeedbackText.value = ''
}

function triggerFavFeedback(wasFavorite: boolean) {
  clearFavFeedback()
  favPulse.value = true
  favFeedbackText.value = wasFavorite ? '즐겨찾기 해제됨' : '즐겨찾기에 추가됨'
  favTimer = setTimeout(() => {
    favPulse.value = false
    favFeedbackText.value = ''
    favTimer = null
  }, 950)
}

function handleClose() {
  if (!props.open) return
  clearFavFeedback()
  emit('close')
}

useModalLayer({ isOpen: () => props.open, close: handleClose })

function step(delta: number) {
  if (!props.items.length || safeIndex.value < 0) return
  const next = Math.max(0, Math.min(props.items.length - 1, safeIndex.value + delta))
  if (next !== safeIndex.value) {
    emit('update:currentIndex', next)
  }
}

function jumpTo(index: number) {
  if (!props.items.length) return
  const next = Math.max(0, Math.min(props.items.length - 1, index))
  if (next !== safeIndex.value) {
    emit('update:currentIndex', next)
  }
}

const favoriteButton = ref<HTMLButtonElement>()
function onToggleFavorite() {
  if (!currentPath.value) return
  if (!isCurrentFavorite.value) emitFavoriteFx(favoriteButton.value)
  triggerFavFeedback(isCurrentFavorite.value)
  emit('toggleFavorite', currentPath.value)
}

function onDeleteCurrent() {
  if (!currentPath.value) return
  emit('deleteItem', currentPath.value)
}

function onSendTo(target: QuickLookSendTarget) {
  if (!currentPath.value || !isImage(currentPath.value)) return
  emit('sendTo', { target, path: currentPath.value })
}

// 인접 이미지 선행 로딩 — 좌/우 넘김 지연을 없애고, 캐시는 최대 48장으로 제한한다.
const preloaded = new Map<string, HTMLImageElement>()
const MAX_PRELOAD_CACHE = 48

function preloadNeighbors() {
  if (!props.open || safeIndex.value < 0 || typeof Image === 'undefined') return
  const offsets = [-1, 1, 2]
  for (const offset of offsets) {
    const idx = safeIndex.value + offset
    if (idx < 0 || idx >= props.items.length) continue
    const path = props.items[idx]
    if (!path || !isImage(path)) continue
    const url = versionedUrlOf(path)
    if (!url || preloaded.has(url)) continue
    const img = new Image()
    img.decoding = 'async'
    img.src = url
    preloaded.set(url, img)
    if (preloaded.size > MAX_PRELOAD_CACHE) {
      const oldestKey = preloaded.keys().next().value
      if (oldestKey !== undefined) preloaded.delete(oldestKey)
    }
  }
}

watch(
  () => [props.open, safeIndex.value, props.items.length] as const,
  ([isOpen, _idx, len]) => {
    if (!isOpen) {
      clearFavFeedback()
      return
    }
    if (len === 0) {
      emit('close')
      return
    }
    if (props.currentIndex >= len) {
      emit('update:currentIndex', len - 1)
    } else if (props.currentIndex < 0) {
      emit('update:currentIndex', 0)
    }
    preloadNeighbors()
  },
  { immediate: true },
)

function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false
  const el = target as { tagName?: string; isContentEditable?: boolean }
  const tag = String(el.tagName || '').toUpperCase()
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable === true
}

function onKeyDown(e: KeyboardEvent) {
  if (!props.open) return
  if (isImeComposing(e)) return
  if (isEditableTarget(e.target)) return

  const key = e.key
  const code = e.code

  if (key === 'Escape' || key === ' ' || code === 'Space') {
    e.preventDefault()
    e.stopPropagation()
    e.stopImmediatePropagation?.()
    handleClose()
    return
  }

  if (e.ctrlKey || e.metaKey || e.altKey) return

  if (key === 'ArrowLeft' || key === 'a' || key === 'A' || code === 'KeyA') {
    e.preventDefault()
    e.stopPropagation()
    step(-1)
  } else if (key === 'ArrowRight' || key === 'd' || key === 'D' || code === 'KeyD') {
    e.preventDefault()
    e.stopPropagation()
    step(1)
  } else if (key === 'Home') {
    e.preventDefault()
    e.stopPropagation()
    jumpTo(0)
  } else if (key === 'End') {
    e.preventDefault()
    e.stopPropagation()
    jumpTo(props.items.length - 1)
  } else if (key === 'f' || key === 'F' || code === 'KeyF') {
    e.preventDefault()
    e.stopPropagation()
    onToggleFavorite()
  } else if (key === 'Delete' || key === 'Backspace') {
    e.preventDefault()
    e.stopPropagation()
    onDeleteCurrent()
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
  clearFavFeedback()
  preloaded.clear()
})
</script>

<style scoped>
.ql-overlay {
  position: fixed;
  inset: 0;
  z-index: var(--z-modal, 2000);
  background: color-mix(in srgb, var(--bg-primary) 86%, black);
  backdrop-filter: blur(18px);
  -webkit-backdrop-filter: blur(18px);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 58px 72px 92px;
}

.ql-top-bar {
  position: absolute;
  top: 16px;
  left: 20px;
  right: 20px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  pointer-events: none;
  z-index: 3;
}

.ql-hints {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 5px 12px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--bg-card) 82%, transparent);
  border: 1px solid var(--border-strong);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
}

.ql-hint-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: var(--fs-label);
  font-weight: var(--fw-medium);
  color: var(--text-secondary);
  white-space: nowrap;
}

.ql-kbd {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 20px;
  height: 19px;
  padding: 0 5px;
  border-radius: 5px;
  background: var(--bg-button);
  border: 1px solid var(--border-strong);
  color: var(--text-primary);
  font-family: var(--font-mono);
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
  line-height: 1;
}

.ql-close-btn {
  pointer-events: auto;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: color-mix(in srgb, var(--bg-card) 88%, transparent);
  border: 1px solid var(--border-strong);
  color: var(--text-primary);
  cursor: pointer;
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  transition: background 140ms ease, border-color 140ms ease, color 140ms ease, transform 140ms ease;
}

.ql-close-btn:hover {
  background: color-mix(in srgb, var(--state-alert-fg) 16%, var(--bg-card));
  border-color: var(--state-alert-fg);
  color: var(--state-alert-fg);
  transform: scale(1.05);
}

.ql-nav-btn {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  width: 44px;
  height: 44px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: color-mix(in srgb, var(--bg-card) 84%, transparent);
  border: 1px solid var(--border-strong);
  color: var(--text-primary);
  cursor: pointer;
  z-index: 3;
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  box-shadow: 0 8px 24px color-mix(in srgb, black 28%, transparent);
  transition: background 140ms ease, border-color 140ms ease, color 140ms ease, transform 140ms ease;
}

.ql-prev { left: 18px; }
.ql-next { right: 18px; }

.ql-nav-btn:hover:not(:disabled) {
  background: var(--bg-button-hover);
  border-color: var(--accent);
  color: var(--accent);
  transform: translateY(-50%) scale(1.06);
}

.ql-nav-btn:disabled {
  cursor: not-allowed;
}

.ql-stage {
  position: relative;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  display: flex;
  align-items: center;
  justify-content: center;
}

.ql-media {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
  border-radius: var(--radius-card);
  box-shadow: 0 22px 60px color-mix(in srgb, black 44%, transparent);
  background: var(--bg-secondary);
}

.ql-audio-stage {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16px;
  padding: 36px 40px;
  border-radius: 16px;
  background: color-mix(in srgb, var(--bg-card) 92%, transparent);
  border: 1px solid var(--border-strong);
  box-shadow: 0 20px 48px color-mix(in srgb, black 34%, transparent);
  min-width: min(440px, 86vw);
}

.ql-audio-disc {
  width: 84px;
  height: 84px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--accent-dim);
  border: 1px solid color-mix(in srgb, var(--accent) 44%, transparent);
  color: var(--accent);
}

.ql-audio-title {
  font-size: var(--fs-body);
  font-weight: var(--fw-bold);
  color: var(--text-primary);
  max-width: 380px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ql-audio-stage audio {
  width: 100%;
}

.ql-fav-toast {
  position: absolute;
  top: 12px;
  left: 50%;
  transform: translateX(-50%);
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 6px 14px;
  border-radius: 999px;
  background: var(--accent-fill);
  color: var(--on-accent);
  font-size: var(--fs-meta);
  font-weight: var(--fw-bold);
  box-shadow: 0 10px 26px color-mix(in srgb, black 32%, transparent);
  pointer-events: none;
}

.ql-hud {
  position: absolute;
  left: 50%;
  bottom: 20px;
  transform: translateX(-50%);
  max-width: calc(100vw - 40px);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 8px 14px;
  border-radius: 14px;
  background: color-mix(in srgb, var(--bg-card) 92%, transparent);
  border: 1px solid var(--border-strong);
  backdrop-filter: blur(16px);
  -webkit-backdrop-filter: blur(16px);
  box-shadow: 0 16px 40px color-mix(in srgb, black 36%, transparent);
  z-index: 4;
}

.ql-hud-meta {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  max-width: 380px;
}

.ql-index-pill {
  padding: 3px 9px;
  border-radius: 999px;
  background: var(--bg-button);
  border: 1px solid var(--border);
  color: var(--text-secondary);
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
  white-space: nowrap;
  flex-shrink: 0;
}

.ql-filename {
  font-size: var(--fs-meta);
  font-weight: var(--fw-bold);
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}

.ql-kind-pill {
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--accent-dim);
  border: 1px solid color-mix(in srgb, var(--accent) 40%, transparent);
  color: var(--accent);
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
  white-space: nowrap;
  flex-shrink: 0;
}

.ql-hud-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.ql-hud-sep {
  width: 1px;
  height: 20px;
  background: var(--rule);
  margin: 0 2px;
}

.ql-btn {
  height: 32px;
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
  transition: background 140ms ease, border-color 140ms ease, color 140ms ease, transform 120ms ease;
}

.ql-btn:hover {
  background: var(--bg-button-hover);
  border-color: var(--edge);
  color: var(--text-primary);
}

.ql-fav-btn.active {
  background: var(--accent-dim);
  border-color: var(--accent);
  color: var(--accent);
}

@media (prefers-reduced-motion: no-preference) {
  :root[data-ui-motion='on'] .ql-fav-btn.pulse { transform: scale(1.04); }
}

.ql-trash-btn:hover {
  background: color-mix(in srgb, var(--state-alert-fg) 14%, var(--bg-button));
  border-color: var(--state-alert-fg);
  color: var(--state-alert-fg);
}

.ql-btn-accent {
  background: var(--accent-fill);
  border-color: var(--accent);
  color: var(--on-accent);
}

.ql-btn-accent:hover {
  background: var(--accent-fill-hover);
  border-color: var(--accent-hover);
  color: var(--on-accent);
}

.ql-fade-enter-active,
.ql-fade-leave-active {
  transition: opacity 150ms ease;
}
.ql-fade-enter-from,
.ql-fade-leave-to {
  opacity: 0;
}

.ql-pop-enter-active,
.ql-pop-leave-active {
  transition: opacity 160ms ease, transform 160ms ease;
}
.ql-pop-enter-from,
.ql-pop-leave-to {
  opacity: 0;
  transform: translate(-50%, -6px) scale(0.96);
}
</style>
