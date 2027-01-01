<template>
  <Teleport to="body">
    <div class="ph-overlay" @mousedown.self="handleClose">
      <div class="ph-modal" role="dialog" aria-modal="true" aria-label="프롬프트 기록">
        <OrganicThemeBorder variant="panel" inset-mode="inside" :seed="211" />

        <!-- 상단 헤더 -->
        <header class="ph-header">
          <div class="ph-title-group">
            <Icon name="history" class="ph-title-ico" />
            <h3>프롬프트 기록</h3>
            <span class="ph-count-pill">{{ snapshots.length }} / 60</span>
          </div>
          <div class="ph-head-actions">
            <button type="button" class="ph-btn accent" @click="saveLiveSnapshot" title="현재 프롬프트와 파라미터를 즉시 스냅숏으로 저장">
              <Icon name="plus" /> 현재 상태 저장
            </button>
            <button
              type="button"
              class="ph-btn"
              :disabled="unpinnedCount === 0"
              @click="onClearUnpinned"
              title="고정되지 않은 스냅숏을 모두 지웁니다"
            >
              <Icon name="trash" /> 고정 외 비우기
            </button>
            <button type="button" class="ph-close" @click="handleClose" title="닫기 (Esc)" aria-label="프롬프트 기록 닫기">
              <Icon name="close" />
            </button>
          </div>
        </header>

        <!-- 2패인 본문 -->
        <div class="ph-body">
          <!-- 좌측: 검색 · 필터 · 핀 타임라인 -->
          <section class="ph-timeline" aria-label="스냅숏 타임라인">
            <div class="ph-controls">
              <div class="ph-search-box">
                <Icon name="search" class="ph-search-ico" />
                <input
                  v-model="searchQuery"
                  type="text"
                  class="ph-search-input"
                  placeholder="프롬프트 · 라벨 · 모델 검색..."
                  aria-label="프롬프트 기록 검색"
                />
                <button
                  v-if="searchQuery"
                  type="button"
                  class="ph-search-clear"
                  @click="searchQuery = ''"
                  aria-label="검색어 지우기"
                >
                  <Icon name="close" size="12" />
                </button>
              </div>
              <div class="ph-filter-tabs" role="tablist" aria-label="기록 필터">
                <button
                  type="button"
                  role="tab"
                  class="ph-filter-tab"
                  :class="{ active: filterMode === 'all' }"
                  :aria-selected="filterMode === 'all'"
                  @click="filterMode = 'all'"
                >
                  전체 <span>{{ snapshots.length }}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  class="ph-filter-tab"
                  :class="{ active: filterMode === 'pinned' }"
                  :aria-selected="filterMode === 'pinned'"
                  @click="filterMode = 'pinned'"
                >
                  고정됨 <span>{{ pinnedCount }}</span>
                </button>
              </div>
            </div>

            <div v-if="filteredSnapshots.length === 0" class="ph-empty-list">
              <template v-if="snapshots.length === 0">
                저장된 프롬프트 기록이 없습니다.<br />
                <span>이미지를 생성하거나 상단의 현재 상태 저장을 누르면 자동으로 기록됩니다.</span>
              </template>
              <template v-else>
                조건에 맞는 스냅숏이 없습니다.
              </template>
            </div>

            <div v-else class="ph-list">
              <div
                v-for="snap in filteredSnapshots"
                :key="snap.id"
                class="ph-item"
                :class="{ active: selectedId === snap.id, pinned: snap.pinned }"
                tabindex="0"
                role="button"
                @click="selectSnapshot(snap.id)"
                @keydown.enter.self.prevent="selectSnapshot(snap.id)"
              >
                <div class="ph-item-top">
                  <span class="ph-item-label">
                    <Icon v-if="snap.pinned" name="star" class="ph-pin-mark" size="12" />
                    {{ snap.label || formatTime(snap.createdAt) }}
                  </span>
                  <span v-if="snap.label" class="ph-item-time">{{ formatTime(snap.createdAt) }}</span>
                  <span class="ph-item-tools" @click.stop>
                    <button
                      type="button"
                      class="ph-mini-btn"
                      :class="{ on: snap.pinned }"
                      :title="snap.pinned ? '고정 해제' : '상단 고정'"
                      :aria-label="snap.pinned ? '스냅숏 고정 해제' : '스냅숏 고정'"
                      @click="togglePin(snap.id)"
                    >
                      <Icon name="star" size="12" />
                    </button>
                    <button
                      type="button"
                      class="ph-mini-btn danger"
                      title="스냅숏 삭제"
                      aria-label="스냅숏 삭제"
                      @click="onRemove(snap.id)"
                    >
                      <Icon name="trash" size="12" />
                    </button>
                  </span>
                </div>
                <p class="ph-item-preview">{{ snap.positive || snap.negative || '(빈 프롬프트)' }}</p>
                <div class="ph-item-meta">
                  <span v-if="snap.model" class="ph-meta-tag">{{ shortModelName(snap.model) }}</span>
                  <span v-if="snap.width && snap.height" class="ph-meta-tag">{{ snap.width }}×{{ snap.height }}</span>
                  <span v-if="snap.steps" class="ph-meta-tag">{{ snap.steps }}스텝</span>
                  <span v-if="snap.cfg" class="ph-meta-tag">CFG {{ snap.cfg }}</span>
                </div>
              </div>
            </div>
          </section>

          <!-- 우측: 상세 비교(태그 diff + 파라미터 diff) · 복원 -->
          <section class="ph-detail" aria-label="스냅숏 비교 상세">
            <div v-if="!selectedSnapshot" class="ph-empty-detail">
              좌측 타임라인에서 스냅숏을 선택하면 현재 프롬프트와의 차이를 비교할 수 있습니다.
            </div>

            <template v-else>
              <!-- 선택 항목 정보 & 라벨 인라인 편집 -->
              <div class="ph-detail-head">
                <div class="ph-label-editor">
                  <template v-if="renamingId === selectedSnapshot.id">
                    <input
                      ref="renameInputRef"
                      v-model="renameDraft"
                      type="text"
                      class="ph-rename-input"
                      placeholder="스냅숏 라벨 입력..."
                      maxlength="80"
                      @keydown.enter="onRenameEnter"
                      @keydown.escape="onRenameEscape"
                      @blur="commitRename"
                    />
                    <button type="button" class="ph-mini-btn ok" @mousedown.prevent @click="commitRename" title="저장" aria-label="라벨 저장">
                      <Icon name="check" size="13" />
                    </button>
                  </template>
                  <template v-else>
                    <h4 class="ph-detail-title">{{ selectedSnapshot.label || '이름 없는 스냅숏' }}</h4>
                    <span class="ph-detail-date">{{ formatFullTime(selectedSnapshot.createdAt) }}</span>
                    <button
                      type="button"
                      class="ph-mini-btn"
                      @click="startRename(selectedSnapshot)"
                      title="라벨 편집"
                      aria-label="스냅숏 라벨 편집"
                    >
                      <Icon name="pencil" size="12" />
                    </button>
                  </template>
                </div>

                <div class="ph-detail-mode">
                  <button
                    type="button"
                    class="ph-mode-btn"
                    :class="{ active: viewTab === 'diff' }"
                    @click="viewTab = 'diff'"
                  >
                    현재와 비교
                  </button>
                  <button
                    type="button"
                    class="ph-mode-btn"
                    :class="{ active: viewTab === 'raw' }"
                    @click="viewTab = 'raw'"
                  >
                    스냅숏 원문
                  </button>
                  <button
                    type="button"
                    class="ph-mini-btn"
                    @click="copyPrompt(selectedSnapshot)"
                    title="포지티브 프롬프트 복사"
                    aria-label="포지티브 프롬프트 복사"
                  >
                    <Icon name="clipboard" size="13" />
                  </button>
                </div>
              </div>

              <!-- 파라미터 비교 칩 -->
              <div class="ph-param-strip">
                <div
                  v-for="p in paramDiff.entries"
                  :key="p.key"
                  class="ph-param-chip"
                  :class="{ changed: p.changed }"
                >
                  <span class="ph-param-k">{{ p.label }}</span>
                  <template v-if="p.changed">
                    <span class="ph-param-old">{{ p.before || '없음' }}</span>
                    <span class="ph-param-arrow">→</span>
                    <span class="ph-param-new">{{ p.after || '없음' }}</span>
                  </template>
                  <span v-else class="ph-param-same">{{ p.before || '—' }}</span>
                </div>
              </div>

              <!-- 태그 Diff / 원문 스크롤 영역 -->
              <div class="ph-detail-scroll selectable">
                <template v-if="viewTab === 'diff'">
                  <div class="ph-diff-summary">
                    <span class="ph-diff-caption">스냅숏 → 현재 프롬프트 차이</span>
                    <span class="ph-stat ok">+{{ posDiff.added.length }} 추가</span>
                    <span class="ph-stat alert">-{{ posDiff.removed.length }} 삭제</span>
                    <span class="ph-stat muted">{{ posDiff.unchanged.length }} 유지</span>
                  </div>

                  <div v-if="posDiff.entries.length === 0" class="ph-diff-empty">
                    비교할 포지티브 태그가 없습니다.
                  </div>
                  <div v-else class="ph-tag-cloud">
                    <span
                      v-for="(entry, idx) in posDiff.entries"
                      :key="`${entry.kind}-${idx}-${entry.tag}`"
                      class="ph-tag"
                      :class="entry.kind"
                    >
                      <span v-if="entry.kind === 'added'" class="ph-tag-sign">+</span>
                      <span v-else-if="entry.kind === 'removed'" class="ph-tag-sign">−</span>
                      {{ entry.tag }}
                    </span>
                  </div>

                  <div v-if="negDiff.entries.length > 0" class="ph-neg-diff">
                    <div class="ph-diff-summary">
                      <span class="ph-diff-caption neg">네거티브 차이</span>
                      <span class="ph-stat ok">+{{ negDiff.added.length }}</span>
                      <span class="ph-stat alert">-{{ negDiff.removed.length }}</span>
                    </div>
                    <div class="ph-tag-cloud">
                      <span
                        v-for="(entry, idx) in negDiff.entries"
                        :key="`neg-${entry.kind}-${idx}-${entry.tag}`"
                        class="ph-tag"
                        :class="entry.kind"
                      >
                        <span v-if="entry.kind === 'added'" class="ph-tag-sign">+</span>
                        <span v-else-if="entry.kind === 'removed'" class="ph-tag-sign">−</span>
                        {{ entry.tag }}
                      </span>
                    </div>
                  </div>
                </template>

                <template v-else>
                  <div class="ph-raw-block">
                    <span class="ph-raw-label">포지티브 프롬프트</span>
                    <pre class="ph-raw-text">{{ selectedSnapshot.positive || '(비어 있음)' }}</pre>
                  </div>
                  <div v-if="selectedSnapshot.negative" class="ph-raw-block">
                    <span class="ph-raw-label neg">네거티브 프롬프트</span>
                    <pre class="ph-raw-text neg">{{ selectedSnapshot.negative }}</pre>
                  </div>
                  <div v-if="selectedSnapshot.blocks.exclude" class="ph-raw-block">
                    <span class="ph-raw-label">제외 규칙</span>
                    <pre class="ph-raw-text">{{ selectedSnapshot.blocks.exclude }}</pre>
                  </div>
                </template>
              </div>

              <!-- 하단 1-클릭 복원 푸터 -->
              <footer class="ph-footer">
                <span class="ph-footer-hint">복원 직전 상태는 패널 실행 취소(Ctrl+Z)로 되돌릴 수 있습니다</span>
                <div class="ph-footer-btns">
                  <button
                    type="button"
                    class="ph-restore-btn"
                    @click="emit('restore-prompt', selectedSnapshot)"
                  >
                    <Icon name="rotate-ccw" /> 프롬프트 복원
                  </button>
                  <button
                    type="button"
                    class="ph-restore-btn primary"
                    @click="emit('restore-all', selectedSnapshot)"
                  >
                    <Icon name="sliders" /> 프롬프트+파라미터 복원
                  </button>
                </div>
              </footer>
            </template>
          </section>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import OrganicThemeBorder from './OrganicThemeBorder.vue'
import { useModalLayer } from '../composables/useModalLayer'
import {
  extractSnapshotFromWidgets,
  usePromptHistory,
  type PromptHistorySnapshot,
} from '../composables/usePromptHistory'
import { useWidgetStore, requestAction } from '../stores/widgetStore.js'
import { diffPromptParams, diffPromptTags } from '../utils/promptDiff'
import { isImeComposing } from '../utils/imeComposition'

const emit = defineEmits<{
  close: []
  'restore-prompt': [snapshot: PromptHistorySnapshot]
  'restore-all': [snapshot: PromptHistorySnapshot]
}>()

const store = useWidgetStore()
const widgets = store.widgets
const {
  snapshots,
  sortedSnapshots,
  pinnedCount,
  recordFromWidgets,
  togglePin,
  removeSnapshot,
  clearUnpinned,
  renameSnapshot,
} = usePromptHistory()

const searchQuery = ref('')
const filterMode = ref<'all' | 'pinned'>('all')
const viewTab = ref<'diff' | 'raw'>('diff')
const selectedId = ref<string>('')

const renamingId = ref<string>('')
const renameDraft = ref('')
const renameInputRef = ref<HTMLInputElement | null>(null)

const unpinnedCount = computed(() => snapshots.value.length - pinnedCount.value)

const filteredSnapshots = computed(() => {
  const q = searchQuery.value.trim().toLowerCase()
  return sortedSnapshots.value.filter((snap) => {
    if (filterMode.value === 'pinned' && !snap.pinned) return false
    if (!q) return true
    return (
      snap.positive.toLowerCase().includes(q)
      || snap.negative.toLowerCase().includes(q)
      || snap.label.toLowerCase().includes(q)
      || snap.model.toLowerCase().includes(q)
    )
  })
})

watch(
  filteredSnapshots,
  (list) => {
    if (!list.length) {
      selectedId.value = ''
      return
    }
    if (!list.some((item) => item.id === selectedId.value)) {
      selectedId.value = list[0].id
    }
  },
  { immediate: true },
)

const selectedSnapshot = computed<PromptHistorySnapshot | null>(() =>
  filteredSnapshots.value.find((item) => item.id === selectedId.value) ?? null,
)

const liveSnapshot = computed(() => extractSnapshotFromWidgets(widgets))

const posDiff = computed(() =>
  selectedSnapshot.value
    ? diffPromptTags(selectedSnapshot.value.positive, liveSnapshot.value.positive)
    : { entries: [], added: [], removed: [], unchanged: [], hasChanges: false },
)

const negDiff = computed(() =>
  selectedSnapshot.value
    ? diffPromptTags(selectedSnapshot.value.negative, liveSnapshot.value.negative)
    : { entries: [], added: [], removed: [], unchanged: [], hasChanges: false },
)

const paramDiff = computed(() =>
  selectedSnapshot.value
    ? diffPromptParams(
        {
          model: selectedSnapshot.value.model,
          steps: selectedSnapshot.value.steps,
          cfg: selectedSnapshot.value.cfg,
          seed: selectedSnapshot.value.seed,
          width: selectedSnapshot.value.width,
          height: selectedSnapshot.value.height,
        },
        {
          model: liveSnapshot.value.model,
          steps: liveSnapshot.value.steps,
          cfg: liveSnapshot.value.cfg,
          seed: liveSnapshot.value.seed,
          width: liveSnapshot.value.width,
          height: liveSnapshot.value.height,
        },
      )
    : { entries: [], changed: [], hasChanges: false },
)

function selectSnapshot(id: string) {
  selectedId.value = id
  if (renamingId.value && renamingId.value !== id) renamingId.value = ''
}

function saveLiveSnapshot() {
  const created = recordFromWidgets(widgets)
  if (created) {
    selectedId.value = created.id
    requestAction('show_toast', { type: 'success', msg: '현재 프롬프트 스냅숏을 저장했습니다' })
  } else {
    requestAction('show_toast', { type: 'info', msg: '최근 기록과 같거나 프롬프트가 비어 있습니다' })
  }
}

function onRemove(id: string) {
  removeSnapshot(id)
}

function onClearUnpinned() {
  const removed = clearUnpinned()
  if (removed > 0) {
    requestAction('show_toast', { type: 'info', msg: `고정되지 않은 기록 ${removed}건을 비웠습니다` })
  }
}

function startRename(snap: PromptHistorySnapshot) {
  renamingId.value = snap.id
  renameDraft.value = snap.label || ''
  void nextTick(() => {
    renameInputRef.value?.focus()
    renameInputRef.value?.select()
  })
}

function commitRename() {
  if (!renamingId.value) return
  const targetId = renamingId.value
  renamingId.value = ''
  renameSnapshot(targetId, renameDraft.value)
}

function onRenameEnter(e: KeyboardEvent) {
  if (isImeComposing(e)) return
  e.preventDefault()
  commitRename()
}

function onRenameEscape(e: KeyboardEvent) {
  if (isImeComposing(e)) return
  e.preventDefault()
  e.stopPropagation()
  renamingId.value = ''
}

function copyPrompt(snap: PromptHistorySnapshot) {
  try { navigator.clipboard?.writeText(snap.positive || '') } catch {}
  requestAction('show_toast', { type: 'info', msg: '스냅숏 프롬프트를 복사했습니다' })
}

function shortModelName(name: string): string {
  const base = name.split(/[/\\]/).pop() || name
  return base.replace(/\.(safetensors|ckpt|gguf)$/i, '')
}

function formatTime(ts: number): string {
  if (!ts) return '—'
  const d = new Date(ts)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  const ss = String(d.getSeconds()).padStart(2, '0')
  return `${hh}:${mm}:${ss}`
}

function formatFullTime(ts: number): string {
  if (!ts) return '—'
  const d = new Date(ts)
  const mon = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${mon}-${day} ${formatTime(ts)}`
}

function handleClose() {
  emit('close')
}

function onKeydown(e: KeyboardEvent) {
  if (e.key !== 'Escape' || isImeComposing(e)) return
  if (renamingId.value) {
    e.preventDefault()
    e.stopPropagation()
    renamingId.value = ''
    return
  }
  e.stopPropagation()
  handleClose()
}

// App.modalLayer.test.ts 계약: setup 최상위에서 조건 없이 1회 호출
useModalLayer({ close: handleClose })

onMounted(() => {
  window.addEventListener('keydown', onKeydown, true)
})
onUnmounted(() => {
  window.removeEventListener('keydown', onKeydown, true)
})
</script>

<style scoped>
.ph-overlay {
  position: fixed;
  inset: 0;
  z-index: var(--z-modal);
  background: color-mix(in srgb, var(--bg-primary) 72%, transparent);
  backdrop-filter: blur(6px);
  -webkit-backdrop-filter: blur(6px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--sp-4);
}

.ph-modal {
  position: relative;
  width: min(1060px, 95vw);
  height: min(720px, 88vh);
  background: color-mix(in srgb, var(--bg-secondary) 94%, transparent);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-card);
  box-shadow: 0 24px 64px color-mix(in srgb, var(--bg-primary) 64%, transparent);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.ph-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-3);
  padding: var(--sp-3) var(--sp-4);
  border-bottom: 1px solid var(--border);
  background: color-mix(in srgb, var(--bg-card) 82%, transparent);
}

.ph-title-group {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
}

.ph-title-ico {
  color: var(--accent);
}

.ph-title-group h3 {
  font-size: var(--fs-title);
  font-weight: var(--fw-bold);
  color: var(--text-primary);
  letter-spacing: 0;
}

.ph-count-pill {
  padding: 2px var(--sp-2);
  border-radius: var(--radius-pill);
  background: var(--bg-button);
  border: 1px solid var(--border);
  color: var(--text-muted);
  font-size: var(--fs-label);
  font-weight: var(--fw-medium);
}

.ph-head-actions {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
}

.ph-btn {
  display: inline-flex;
  align-items: center;
  gap: var(--sp-1);
  height: 30px;
  padding: 0 var(--sp-3);
  background: var(--bg-button);
  border: 1px solid var(--border);
  border-radius: var(--radius-base);
  color: var(--text-secondary);
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
  cursor: pointer;
  white-space: nowrap;
  transition: border-color 140ms ease, color 140ms ease, background 140ms ease;
}

.ph-btn:hover:not(:disabled) {
  border-color: var(--edge);
  background: var(--bg-button-hover);
  color: var(--text-primary);
}

.ph-btn.accent {
  background: var(--accent-dim);
  border-color: color-mix(in srgb, var(--accent) 46%, transparent);
  color: var(--accent);
}

.ph-btn.accent:hover:not(:disabled) {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 22%, transparent);
}

.ph-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  background: var(--bg-button);
  border: 1px solid var(--border);
  border-radius: var(--radius-base);
  color: var(--text-secondary);
  cursor: pointer;
}

.ph-close:hover {
  border-color: var(--accent);
  color: var(--text-primary);
}

.ph-body {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: 320px 1fr;
}

/* ── 좌측 타임라인 ── */
.ph-timeline {
  display: flex;
  flex-direction: column;
  min-height: 0;
  border-right: 1px solid var(--border);
  background: color-mix(in srgb, var(--bg-primary) 54%, transparent);
}

.ph-controls {
  padding: var(--sp-3);
  border-bottom: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: var(--sp-2);
}

.ph-search-box {
  position: relative;
  display: flex;
  align-items: center;
}

.ph-search-ico {
  position: absolute;
  left: 10px;
  color: var(--text-muted);
  pointer-events: none;
}

.ph-search-input {
  width: 100%;
  padding: 6px 28px 6px 30px;
  font-size: var(--fs-meta);
  background: var(--bg-input);
  border: 1px solid var(--border);
  border-radius: var(--radius-base);
  color: var(--text-primary);
}

.ph-search-clear {
  position: absolute;
  right: 6px;
  width: 20px;
  height: 20px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  border: none;
  color: var(--text-muted);
  cursor: pointer;
}

.ph-search-clear:hover {
  color: var(--text-primary);
}

.ph-filter-tabs {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--sp-1);
}

.ph-filter-tab {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--sp-1);
  height: 28px;
  background: var(--bg-button);
  border: 1px solid var(--border);
  border-radius: var(--radius-base);
  color: var(--text-secondary);
  font-size: var(--fs-label);
  font-weight: var(--fw-medium);
  cursor: pointer;
}

.ph-filter-tab.active {
  background: var(--accent-dim);
  border-color: var(--accent);
  color: var(--accent);
  font-weight: var(--fw-bold);
}

.ph-filter-tab span {
  font-size: var(--fs-label);
  color: inherit;
  opacity: 0.8;
}

.ph-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: var(--sp-2);
  display: flex;
  flex-direction: column;
  gap: var(--sp-1);
}

.ph-item {
  padding: var(--sp-2) var(--sp-3);
  border-radius: var(--radius-base);
  border: 1px solid var(--border);
  background: var(--bg-card);
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: var(--sp-1);
  transition: border-color 120ms ease, background 120ms ease;
}

.ph-item:hover {
  border-color: var(--edge);
  background: var(--bg-button);
}

.ph-item.active {
  border-color: var(--accent);
  background: var(--accent-dim);
}

.ph-item.pinned:not(.active) {
  border-color: color-mix(in srgb, var(--accent) 42%, var(--border));
}

.ph-item-top {
  display: flex;
  align-items: center;
  gap: var(--sp-1);
}

.ph-item-label {
  display: inline-flex;
  align-items: center;
  gap: var(--sp-1);
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
  color: var(--text-primary);
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ph-pin-mark {
  color: var(--accent);
}

.ph-item-time {
  font-size: var(--fs-label);
  color: var(--text-muted);
  flex-shrink: 0;
}

.ph-item-tools {
  margin-left: auto;
  display: inline-flex;
  gap: 2px;
  opacity: 0.75;
}

.ph-item:hover .ph-item-tools,
.ph-item.active .ph-item-tools {
  opacity: 1;
}

.ph-mini-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  background: var(--bg-button);
  border: 1px solid var(--border);
  border-radius: var(--radius-base);
  color: var(--text-muted);
  cursor: pointer;
  padding: 0;
}

.ph-mini-btn:hover {
  color: var(--text-primary);
  border-color: var(--edge);
}

.ph-mini-btn.on {
  color: var(--accent);
  border-color: color-mix(in srgb, var(--accent) 55%, transparent);
}

.ph-mini-btn.ok {
  color: var(--state-ok-fg);
  border-color: var(--state-ok-fg);
}

.ph-mini-btn.danger:hover {
  color: var(--state-alert-fg);
  border-color: var(--state-alert-fg);
}

.ph-item-preview {
  font-size: var(--fs-meta);
  line-height: 1.4;
  color: var(--text-secondary);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
}

.ph-item-meta {
  display: flex;
  flex-wrap: wrap;
  gap: var(--sp-1);
}

.ph-meta-tag {
  padding: 1px 6px;
  border-radius: var(--radius-base);
  background: var(--bg-secondary);
  border: 1px solid var(--border);
  color: var(--text-muted);
  font-size: var(--fs-label);
  max-width: 140px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ph-empty-list,
.ph-empty-detail {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  padding: var(--sp-5);
  color: var(--text-muted);
  font-size: var(--fs-meta);
  line-height: 1.6;
}

.ph-empty-list span {
  margin-top: var(--sp-1);
  font-size: var(--fs-label);
}

/* ── 우측 상세 비교 ── */
.ph-detail {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}

.ph-detail-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2);
  padding: var(--sp-3) var(--sp-4);
  border-bottom: 1px solid var(--border);
}

.ph-label-editor {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  min-width: 0;
  flex: 1;
}

.ph-detail-title {
  font-size: var(--fs-body);
  font-weight: var(--fw-bold);
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ph-detail-date {
  font-size: var(--fs-label);
  color: var(--text-muted);
  flex-shrink: 0;
}

.ph-rename-input {
  max-width: 260px;
  padding: 4px 8px;
  font-size: var(--fs-meta);
  background: var(--bg-input);
  border: 1px solid var(--accent);
  border-radius: var(--radius-base);
  color: var(--text-primary);
}

.ph-detail-mode {
  display: flex;
  align-items: center;
  gap: var(--sp-1);
  flex-shrink: 0;
}

.ph-mode-btn {
  height: 26px;
  padding: 0 var(--sp-2);
  background: var(--bg-button);
  border: 1px solid var(--border);
  border-radius: var(--radius-base);
  color: var(--text-secondary);
  font-size: var(--fs-label);
  font-weight: var(--fw-medium);
  cursor: pointer;
}

.ph-mode-btn.active {
  background: var(--accent-dim);
  border-color: var(--accent);
  color: var(--accent);
  font-weight: var(--fw-bold);
}

.ph-param-strip {
  display: flex;
  flex-wrap: wrap;
  gap: var(--sp-2);
  padding: var(--sp-2) var(--sp-4);
  border-bottom: 1px solid var(--border);
  background: color-mix(in srgb, var(--bg-card) 68%, transparent);
}

.ph-param-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px var(--sp-2);
  border-radius: var(--radius-base);
  background: var(--bg-button);
  border: 1px solid var(--border);
  font-size: var(--fs-label);
  color: var(--text-secondary);
}

.ph-param-chip.changed {
  border-color: color-mix(in srgb, var(--state-info-fg) 48%, transparent);
  background: color-mix(in srgb, var(--state-info-fg) 10%, var(--bg-card));
}

.ph-param-k {
  font-weight: var(--fw-bold);
  color: var(--text-muted);
}

.ph-param-old {
  color: var(--state-alert-fg);
  text-decoration: line-through;
  opacity: 0.88;
}

.ph-param-arrow {
  color: var(--text-muted);
}

.ph-param-new {
  color: var(--state-ok-fg);
  font-weight: var(--fw-bold);
}

.ph-param-same {
  color: var(--text-primary);
}

.ph-detail-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: var(--sp-3) var(--sp-4);
  display: flex;
  flex-direction: column;
  gap: var(--sp-3);
}

.ph-diff-summary {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  flex-wrap: wrap;
}

.ph-diff-caption {
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
  color: var(--text-secondary);
}

.ph-diff-caption.neg {
  color: var(--state-alert-fg);
}

.ph-stat {
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
  padding: 1px 7px;
  border-radius: var(--radius-pill);
}

.ph-stat.ok {
  color: var(--state-ok-fg);
  background: color-mix(in srgb, var(--state-ok-fg) 14%, transparent);
}

.ph-stat.alert {
  color: var(--state-alert-fg);
  background: color-mix(in srgb, var(--state-alert-fg) 14%, transparent);
}

.ph-stat.muted {
  color: var(--text-muted);
  background: var(--bg-button);
}

.ph-diff-empty {
  color: var(--text-muted);
  font-size: var(--fs-meta);
  padding: var(--sp-3) 0;
}

.ph-tag-cloud {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.ph-tag {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 3px 9px;
  border-radius: var(--radius-base);
  font-size: var(--fs-meta);
  line-height: 1.35;
  border: 1px solid var(--border);
  background: var(--bg-button);
  color: var(--text-secondary);
  word-break: break-word;
}

.ph-tag.added {
  color: var(--state-ok-fg);
  border-color: color-mix(in srgb, var(--state-ok-fg) 48%, transparent);
  background: color-mix(in srgb, var(--state-ok-fg) 14%, transparent);
  font-weight: var(--fw-medium);
}

.ph-tag.removed {
  color: var(--state-alert-fg);
  border-color: color-mix(in srgb, var(--state-alert-fg) 48%, transparent);
  background: color-mix(in srgb, var(--state-alert-fg) 14%, transparent);
  text-decoration: line-through;
}

.ph-tag-sign {
  font-weight: var(--fw-bold);
}

.ph-neg-diff {
  padding-top: var(--sp-3);
  border-top: 1px solid var(--rule);
  display: flex;
  flex-direction: column;
  gap: var(--sp-2);
}

.ph-raw-block {
  display: flex;
  flex-direction: column;
  gap: var(--sp-1);
}

.ph-raw-label {
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
  color: var(--text-muted);
}

.ph-raw-label.neg {
  color: var(--state-alert-fg);
}

.ph-raw-text {
  margin: 0;
  padding: var(--sp-3);
  border-radius: var(--radius-base);
  border: 1px solid var(--border);
  background: var(--bg-input);
  color: var(--text-primary);
  font-family: var(--font-mono);
  font-size: var(--fs-meta);
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-word;
}

.ph-raw-text.neg {
  color: var(--state-alert-fg);
  border-color: color-mix(in srgb, var(--state-alert-fg) 36%, transparent);
}

.ph-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-3);
  padding: var(--sp-3) var(--sp-4);
  border-top: 1px solid var(--border);
  background: color-mix(in srgb, var(--bg-card) 82%, transparent);
  flex-wrap: wrap;
}

.ph-footer-hint {
  font-size: var(--fs-label);
  color: var(--text-muted);
}

.ph-footer-btns {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
}

.ph-restore-btn {
  display: inline-flex;
  align-items: center;
  gap: var(--sp-1);
  height: 34px;
  padding: 0 var(--sp-3);
  border-radius: var(--radius-base);
  border: 1px solid var(--border-strong);
  background: var(--bg-button);
  color: var(--text-primary);
  font-size: var(--fs-meta);
  font-weight: var(--fw-bold);
  cursor: pointer;
  white-space: nowrap;
  transition: border-color 140ms ease, background 140ms ease;
}

.ph-restore-btn:hover {
  border-color: var(--accent);
  background: var(--bg-button-hover);
  color: var(--accent);
}

.ph-restore-btn.primary {
  background: var(--accent-fill);
  border-color: var(--accent-fill);
  color: var(--on-accent);
}

.ph-restore-btn.primary:hover {
  background: var(--accent-fill-hover);
  border-color: var(--accent-fill-hover);
  color: var(--on-accent);
}

@media (max-width: 760px) {
  .ph-body {
    grid-template-columns: 1fr;
    grid-template-rows: 220px 1fr;
  }
  .ph-timeline {
    border-right: none;
    border-bottom: 1px solid var(--border);
  }
}
</style>
