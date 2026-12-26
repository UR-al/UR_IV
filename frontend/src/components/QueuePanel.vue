<template>
  <div class="queue-root">
    <!-- 항상 보이는 핀(카운트 · 실행 상태)은 우하단 도크의 버튼이 됐다(components/dock/QuickDock.vue).
         도크가 v-model:open 으로 이 드로어를 열고, 핀에 보일 상태는 defineExpose 로 읽어 간다. -->

    <!-- 플로팅 대기열 예상 남은 시간 배지(드로어가 닫혀 있고 예상 시간이 계산됐을 때) -->
    <button
      v-if="etaText && !drawerOpen"
      type="button"
      class="queue-eta-pill"
      :class="{ running: isRunning && !isPaused, paused: isPaused }"
      title="대기열 열기 — 예상 남은 시간"
      aria-label="대기열 예상 남은 시간"
      @click="drawerOpen = true"
    >
      <Icon name="hourglass" size="12" />
      <span>대기열 {{ etaText }}</span>
    </button>

    <!-- 우측 슬라이드 드로어 — 세로 리스트라 항목이 안 찌그러짐 -->
    <transition name="qd-fade">
      <div class="qd-backdrop" v-if="drawerOpen" @click="drawerOpen = false"></div>
    </transition>
    <transition name="qd-slide">
      <aside class="queue-drawer" v-if="drawerOpen" role="dialog" aria-modal="true" aria-label="대기열">
        <div class="qd-head">
          <span class="title">
            대기열
            <span class="count-badge" v-if="items.length">{{ items.length }}</span>
            <span class="running-badge" v-if="isRunning && !isPaused"><Icon name="play" /> 실행 중</span>
            <span class="paused-badge" v-if="isPaused"><Icon name="pause" /> 일시정지</span>
            <span class="eta-badge" v-if="etaText" title="예상 남은 시간"><Icon name="hourglass" size="11" /> {{ etaText }}</span>
            <span class="failed-badge" v-if="failedCount > 0">실패 {{ failedCount }}</span>
            <span class="selected-badge" v-if="selectedIds.size > 0">{{ selectedIds.size }} 선택됨</span>
          </span>
          <button class="qd-x" @click="drawerOpen = false" title="닫기 (Esc)" aria-label="대기열 닫기"><Icon name="close" /></button>
        </div>

        <div class="qd-actions">
          <button class="btn" @click="startQueue" v-if="items.length && !isRunning" :disabled="automationRunning"
            :title="automationRunning ? AUTOMATION_OWNS_QUEUE : '대기열 시작'"><Icon name="play" /> 시작</button>
          <button class="btn" @click="pauseQueue" v-if="isRunning && !isPaused" title="일시정지"><Icon name="pause" /> 일시정지</button>
          <button class="btn primary" @click="resumeQueue" v-if="isPaused" title="재개"><Icon name="play" /> 재개</button>
          <button class="btn danger" @click="stopQueue" v-if="isRunning"><Icon name="stop" /> 중지</button>
          <button class="btn warn" @click="retryFailed" v-if="failedCount > 0" title="실패한 항목 모두 다시 대기열로 되돌리기">
            <Icon name="refresh" /> 실패 {{ failedCount }}건 재시도
          </button>
          <button class="btn danger" @click="removeSelected" v-if="selectedIds.size > 0" title="선택한 항목 삭제"><Icon name="trash" /> 선택삭제 ({{ selectedIds.size }})
          </button>
          <button class="btn" @click="clearAll" v-if="items.length && !isRunning && selectedIds.size === 0"><Icon name="trash" /> 전체</button>
        </div>

        <div class="queue-progress" v-if="isRunning">
          <div class="progress-bar">
            <div class="progress-fill" :style="{ width: progressPct + '%' }"></div>
          </div>
          <span class="progress-text">
            {{ completedCount }} / {{ items.length }}
            <span v-if="etaText" class="eta">· 예상 {{ etaText }}</span>
          </span>
        </div>

        <!-- 세로 스크롤 리스트 -->
        <div class="qd-list" v-if="items.length">
          <div v-for="(item, i) in items" :key="item.id || i"
            class="q-row"
            tabindex="0"
            :class="{
              active: (i === currentIdx && isRunning) || isItemRunning(i),
              done: isItemDone(item, i),
              failed: isItemFailed(item, i),
              editing: inlineEditId !== null && item.id === inlineEditId,
              sel: item.id && selectedIds.has(item.id),
            }"
            @click="onItemClick($event, item, i)"
            @keydown.enter.self.prevent="openEdit(item, i)"
            :title="(item.prompt || '프롬프트 없음').toString().substring(0, 200)">

            <!-- 인라인 편집 모드 (대기 중 항목 전용) -->
            <div
              v-if="inlineEditId !== null && item.id === inlineEditId"
              class="q-inline-edit"
              @click.stop
              @keydown.escape="onInlineEscape"
            >
              <div class="qi-head">
                <span class="qi-title">대기열 {{ i + 1 }} 빠른 편집</span>
                <span class="qi-hint">Esc 취소</span>
              </div>
              <textarea
                v-model="inlinePrompt"
                class="qi-textarea"
                rows="3"
                placeholder="프롬프트..."
                aria-label="인라인 프롬프트 편집"
              ></textarea>
              <input
                v-model="inlineNeg"
                type="text"
                class="qi-input"
                placeholder="네거티브 프롬프트..."
                aria-label="인라인 네거티브 편집"
              />
              <div class="qi-params">
                <label class="qi-field">
                  <span>시드</span>
                  <input v-model="inlineSeed" type="text" class="qi-input" placeholder="-1" aria-label="인라인 시드 편집" />
                </label>
                <label class="qi-field">
                  <span>스텝</span>
                  <input v-model="inlineSteps" type="number" min="1" max="150" class="qi-input" placeholder="25" aria-label="인라인 스텝 편집" />
                </label>
                <label class="qi-field">
                  <span>CFG</span>
                  <input v-model="inlineCfg" type="number" step="0.5" min="0.5" max="30" class="qi-input" placeholder="7" aria-label="인라인 CFG 편집" />
                </label>
              </div>
              <div class="qi-actions">
                <button type="button" class="qi-btn" @click="cancelInlineEdit">취소</button>
                <button type="button" class="qi-btn primary" @click="saveInlineEdit(item, i)"><Icon name="save" /> 저장</button>
              </div>
            </div>

            <!-- 일반 행 표시 -->
            <template v-else>
              <span class="q-row-st" :class="{ failed: isItemFailed(item, i) }">
                <template v-if="isItemRunning(i) || (i === currentIdx && isRunning && !isPaused)"><Icon name="hourglass" /></template>
                <template v-else-if="i === currentIdx && isPaused"><Icon name="pause" /></template>
                <template v-else-if="isItemFailed(item, i)"><Icon name="alert" /></template>
                <template v-else-if="isItemDone(item, i)"><Icon name="check" /></template>
                <template v-else>{{ i + 1 }}</template>
              </span>
              <span class="q-row-body">
                <span class="q-row-prompt">{{ (item.prompt || '—').toString().slice(0, 90) || '—' }}</span>
                <span class="q-row-neg" v-if="item.negative_prompt">⊘ {{ item.negative_prompt.toString().slice(0, 60) }}</span>
                <span class="q-row-err" v-if="isItemFailed(item, i)">{{ (item.error || '생성 실패').toString().slice(0, 90) }}</span>
              </span>
              <span class="q-row-tools" :class="{ always: isItemFailed(item, i) }" @click.stop>
                <button
                  v-if="isItemFailed(item, i)"
                  class="qr-btn retry"
                  @click="retryItem(item)"
                  title="이 항목 재시도"
                  aria-label="항목 재시도"
                ><Icon name="refresh" /></button>
                <button class="qr-btn" @click="moveItem(item, 'up')" :disabled="!canMoveUp(i)" title="위로" aria-label="위로 이동"><Icon name="chevron-up" /></button>
                <button class="qr-btn" @click="moveItem(item, 'down')" :disabled="!canMoveDown(i)" title="아래로" aria-label="아래로 이동"><Icon name="chevron-down" /></button>
                <button
                  class="qr-btn edit-inline"
                  @click="startInlineEdit(item, i)"
                  :disabled="!isItemPending(item, i)"
                  :title="isItemPending(item, i) ? '인라인 편집' : '대기 중인 항목만 편집할 수 있습니다'"
                  aria-label="항목 편집"
                ><Icon name="pencil" /></button>
                <button class="qr-btn danger" @click="removeItem(item, i)" :disabled="isItemRunning(i)"
                  :title="isItemRunning(i) ? '생성 중인 항목은 지울 수 없습니다' : '삭제'" aria-label="항목 삭제"><Icon name="trash" /></button>
              </span>
            </template>
          </div>
        </div>
        <div class="queue-empty" v-else>
          대기열이 비어 있습니다<br>
          <span class="qe-hint">생성 화면에서 프롬프트를 대기열에 추가하세요</span>
        </div>
      </aside>
    </transition>

    <!-- 큐 항목 편집 모달 (행 Enter 키로 열리는 전체 편집기) -->
    <div class="qe-overlay" v-if="editItem" @mousedown.self="closeEdit">
      <div class="qe-modal" role="dialog" aria-modal="true" :aria-label="`대기열 ${editIdx + 1} 편집`">
        <div class="qe-head">
          <h3>대기열 {{ editIdx + 1 }} 편집</h3>
          <button class="qe-x" @click="closeEdit" title="닫기" aria-label="편집 닫기"><Icon name="close" /></button>
        </div>
        <label class="qe-label">프롬프트</label>
        <textarea v-model="editPrompt" class="qe-text" rows="6" placeholder="프롬프트..."></textarea>
        <label class="qe-label">네거티브</label>
        <textarea v-model="editNeg" class="qe-text" rows="3" placeholder="네거티브..."></textarea>
        <div class="qe-foot">
          <button class="qe-btn" @click="moveEdit('up')" :disabled="!canMoveUp(editRowIdx)"><Icon name="chevron-up" /> 위로</button>
          <button class="qe-btn" @click="moveEdit('down')" :disabled="!canMoveDown(editRowIdx)"><Icon name="chevron-down" /> 아래로</button>
          <button class="qe-btn danger" @click="deleteEdit" :disabled="isItemRunning(editRowIdx)"
            :title="isItemRunning(editRowIdx) ? '생성 중인 항목은 지울 수 없습니다' : '삭제'"><Icon name="trash" /> 삭제</button>
          <div class="qe-sp"></div>
          <button class="qe-btn" @click="closeEdit">취소</button>
          <button class="qe-btn primary" @click="saveEdit" :disabled="editRowLocked"><Icon name="save" /> 저장</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue'
import { onBackendBound, onBackendEvent } from '../bridge.js'
import { requestAction } from '../stores/widgetStore.js'
import { useModalLayer } from '../composables/useModalLayer'
import { isImeComposing } from '../utils/imeComposition'
import {
  ONLY_RUNNING_ROW_NOTICE, canMoveDown as rowCanMoveDown, canMoveUp as rowCanMoveUp, clearConfirmMessage,
  isRowLocked, removableIds,
} from '../utils/queueLocks'

// 자동화가 돌면 자동화가 '큐 우선'으로 대기열을 먼저 처리한다 — 백엔드가 대기열 '시작'을 거절하므로
// 버튼을 미리 끈다(ui/queue_coordination.py). 예전엔 둘이 같은 항목을 보내 서로의 '생성 중' 표시를 풀었다.
const AUTOMATION_OWNS_QUEUE = '자동화가 대기열 항목을 먼저 처리하고 있습니다 — 자동화 중에는 따로 시작하지 않습니다'

interface QueueItem {
  id?: string
  prompt?: string
  negative_prompt?: string
  status?: 'pending' | 'running' | 'done' | 'failed' | string
  error?: string
  seed?: number | string
  steps?: number | string
  cfg?: number | string
  cfg_scale?: number | string
  _done?: boolean
  [k: string]: any
}

const items = ref<QueueItem[]>([])
// 우측 드로어 열림 — 도크(components/dock/QuickDock.vue)가 v-model:open 으로 연다. 안 넘기면 제 상태로 산다.
const drawerOpen = defineModel<boolean>('open', { default: false })
const pinBump = ref(false)      // 항목 추가 시 핀(도크 버튼) 1회 강조 애니메이션
const isRunning = ref(false)
const isPaused = ref(false)
const currentIdx = ref(-1)
// 지금 실제로 생성 중인 항목(대기열 실행 · 자동화 '큐 우선' 모두) — 없으면 -1. 이 행은 지우거나 옮기지 못한다.
const processingIdx = ref(-1)
const completedCount = ref(0)
// 백엔드 이동 평균 소요 시간(초) · 총 예상 남은 시간(초)
const avgDurationSec = ref<number | null>(null)
const etaSeconds = ref<number | null>(null)
// 자동화가 도는가 — queueUpdated.automation(당겨 온 현재 상태) · automationStatus.running(이후 변화)
const automationRunning = ref(false)
const selectedIds = ref<Set<string>>(new Set())  // 다중 선택 (Shift+클릭으로 범위 선택)
const _lastClickedIdx = ref(-1)

// 항목 상태 판정
function itemStatus(item: QueueItem, i: number): 'pending' | 'running' | 'done' | 'failed' {
  if (isItemRunning(i)) return 'running'
  if (item.status === 'failed') return 'failed'
  if (item.status === 'done' || item._done) return 'done'
  if (item.status === 'running') return 'running'
  return 'pending'
}
function isItemFailed(item: QueueItem, i: number) { return itemStatus(item, i) === 'failed' }
function isItemDone(item: QueueItem, i: number) { return itemStatus(item, i) === 'done' }
function isItemPending(item: QueueItem, i: number) { return itemStatus(item, i) === 'pending' }

const failedCount = computed(() => items.value.reduce((acc, it, i) => acc + (isItemFailed(it, i) ? 1 : 0), 0))
const pendingCount = computed(() => items.value.reduce((acc, it, i) => acc + (isItemPending(it, i) ? 1 : 0), 0))

// 인라인 편집 상태 (대기 중 항목 전용)
const inlineEditId = ref<string | null>(null)
const inlinePrompt = ref('')
const inlineNeg = ref('')
const inlineSeed = ref('')
const inlineSteps = ref('')
const inlineCfg = ref('')

function startInlineEdit(item: QueueItem, i: number) {
  if (!item.id || !isItemPending(item, i)) return
  inlineEditId.value = item.id
  inlinePrompt.value = (item.prompt ?? '').toString()
  inlineNeg.value = (item.negative_prompt ?? '').toString()
  inlineSeed.value = item.seed !== undefined && item.seed !== null ? String(item.seed) : ''
  inlineSteps.value = item.steps !== undefined && item.steps !== null ? String(item.steps) : ''
  const cfgVal = item.cfg_scale ?? item.cfg
  inlineCfg.value = cfgVal !== undefined && cfgVal !== null ? String(cfgVal) : ''
}

function cancelInlineEdit() {
  inlineEditId.value = null
}

function onInlineEscape(e: KeyboardEvent) {
  if (isImeComposing(e)) return
  e.preventDefault()
  e.stopPropagation()
  cancelInlineEdit()
}

function saveInlineEdit(item: QueueItem, i: number) {
  if (!item.id || !isItemPending(item, i)) {
    cancelInlineEdit()
    return
  }
  const payload: Record<string, unknown> = {
    item_id: item.id,
    prompt: inlinePrompt.value,
    negative_prompt: inlineNeg.value,
  }
  const seedStr = String(inlineSeed.value ?? '').trim()
  if (seedStr !== '' && /^-?\d+$/.test(seedStr)) payload.seed = Number(seedStr)
  const stepsNum = Number(inlineSteps.value)
  if (String(inlineSteps.value ?? '').trim() !== '' && Number.isInteger(stepsNum) && stepsNum >= 1) {
    payload.steps = stepsNum
  }
  const cfgNum = Number(inlineCfg.value)
  if (String(inlineCfg.value ?? '').trim() !== '' && Number.isFinite(cfgNum) && cfgNum > 0) {
    payload.cfg = cfgNum
    payload.cfg_scale = cfgNum
  }
  requestAction('update_queue_item', payload as never)
  cancelInlineEdit()
}

// 큐 항목 편집 모달 (행 Enter 키)
const editItem = ref<QueueItem | null>(null)
const editIdx = ref(-1)
const editPrompt = ref('')
const editNeg = ref('')
function openEdit(item: QueueItem, i: number) {
  if (inlineEditId.value && item.id === inlineEditId.value) return
  editItem.value = item
  editIdx.value = i
  editPrompt.value = (item.prompt || '').toString()
  editNeg.value = (item.negative_prompt || '').toString()
}
function closeEdit() { editItem.value = null; editIdx.value = -1 }
// 편집 중인 항목의 '지금' 위치 — 모달이 열린 사이 대기열이 줄거나 바뀌어도 id 로 다시 찾는다
const editRowIdx = computed(() => {
  const id = editItem.value?.id
  if (!id) return editIdx.value
  const i = items.value.findIndex(it => it.id === id)
  return i >= 0 ? i : -1
})
const editRowLocked = computed(() => {
  const i = editRowIdx.value
  if (i < 0) return false
  const target = items.value[i]
  return target ? !isItemPending(target, i) : false
})
function saveEdit() {
  if (editItem.value && editItem.value.id && !editRowLocked.value) {
    requestAction('update_queue_item', {
      item_id: editItem.value.id,
      prompt: editPrompt.value,
      negative_prompt: editNeg.value,
    })
  }
  closeEdit()
}
function deleteEdit() {
  if (editItem.value && editItem.value.id && !isItemRunning(editRowIdx.value)) {
    requestAction('remove_queue_items', { item_ids: [editItem.value.id] })
  }
  closeEdit()
}
function moveEdit(dir: 'up' | 'down') {
  if (editItem.value && editItem.value.id) {
    requestAction('move_queue_item', { item_id: editItem.value.id, direction: dir })
  }
  closeEdit()
}

// 실패 항목 재시도 (단건 · 전체)
function retryItem(item: QueueItem) {
  if (!item.id) return
  requestAction('retry_queue_item' as never, { item_id: item.id } as never)
}
function retryFailed() {
  if (failedCount.value <= 0) return
  requestAction('retry_failed_queue' as never, {} as never)
}

// ETA 추적: 백엔드 이동 평균 ETA 우선, 없으면 실행 중 경과 기반 폴백
const _startTime = ref(0)
const _completedAtStart = ref(0)

function formatQueueEta(sec: number | null | undefined): string {
  if (sec === null || sec === undefined || !Number.isFinite(sec) || sec <= 0) return ''
  const total = Math.max(1, Math.round(sec))
  if (total < 60) return `~${total}초`
  if (total < 3600) {
    const m = Math.floor(total / 60)
    const s = total % 60
    return s > 0 ? `~${m}분 ${s}초` : `~${m}분`
  }
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  return m > 0 ? `~${h}시간 ${m}분` : `~${h}시간`
}

const progressPct = computed(() => {
  if (items.value.length === 0) return 0
  return Math.round(completedCount.value / items.value.length * 100)
})

const etaText = computed(() => {
  if (etaSeconds.value !== null && etaSeconds.value > 0 && (isRunning.value || pendingCount.value > 0)) {
    return formatQueueEta(etaSeconds.value)
  }
  if (!isRunning.value || isPaused.value) return ''
  const done = completedCount.value - _completedAtStart.value
  const remaining = items.value.length - completedCount.value
  if (done < 1 || remaining <= 0 || _startTime.value === 0) return ''
  const elapsed = (Date.now() - _startTime.value) / 1000
  const avgPerItem = elapsed / done
  return formatQueueEta(avgPerItem * remaining)
})

// 생성 중인 항목 — 삭제·이동 금지(백엔드 QueueModel 도 같은 규칙으로 막는다)
function isItemRunning(i: number) {
  return isRowLocked(i, processingIdx.value)
}
function canMoveUp(i: number) {
  return rowCanMoveUp(i, processingIdx.value)
}
function canMoveDown(i: number) {
  return rowCanMoveDown(i, items.value.length, processingIdx.value)
}

function onItemClick(e: MouseEvent, item: QueueItem, i: number) {
  if (!item.id) return  // id 없으면 선택 불가
  if (inlineEditId.value === item.id) return
  if (e.shiftKey && _lastClickedIdx.value >= 0) {
    // 범위 선택
    const [lo, hi] = [Math.min(_lastClickedIdx.value, i), Math.max(_lastClickedIdx.value, i)]
    const next = new Set(selectedIds.value)
    for (let k = lo; k <= hi; k++) {
      const it = items.value[k]
      if (it?.id) next.add(it.id)
    }
    selectedIds.value = next
  } else if (e.ctrlKey || e.metaKey) {
    // 개별 토글
    const next = new Set(selectedIds.value)
    if (next.has(item.id)) next.delete(item.id)
    else next.add(item.id)
    selectedIds.value = next
    _lastClickedIdx.value = i
  } else {
    // 일반 클릭은 선택 해제 (현재는 아무 동작 없음)
    if (selectedIds.value.size > 0) selectedIds.value = new Set()
    _lastClickedIdx.value = i
  }
}

function moveItem(item: QueueItem, direction: 'up' | 'down') {
  if (!item.id) return
  requestAction('move_queue_item', { item_id: item.id, direction })
}

function removeItem(item: QueueItem, i: number) {
  if (isItemRunning(i)) return   // 생성 중 — 버튼도 꺼져 있다
  if (item.id && inlineEditId.value === item.id) cancelInlineEdit()
  if (item.id) {
    requestAction('remove_queue_items', { item_ids: [item.id] })
  } else {
    // fallback: id 없으면 로컬에서만 제거
    items.value.splice(i, 1)
  }
}

function removeSelected() {
  if (selectedIds.value.size === 0) return
  // 생성 중인 항목은 빼고 보낸다(선택은 유지 — 끝나면 다시 지울 수 있다)
  const runningId = items.value[processingIdx.value]?.id
  const ids = removableIds(selectedIds.value, runningId)
  if (ids.length) requestAction('remove_queue_items', { item_ids: ids })
  selectedIds.value = runningId && selectedIds.value.has(runningId) ? new Set([runningId]) : new Set()
}

function clearAll() {
  if (!items.value.length) return
  // 생성 중인 항목은 남는다 — 확인 문구에서 빼고, 그것뿐이면 지울 것이 없다고 알린다
  const message = clearConfirmMessage(items.value.length, processingIdx.value)
  if (message === null) {
    requestAction('show_toast', { type: 'warning', msg: ONLY_RUNNING_ROW_NOTICE })
    return
  }
  if (!confirm(message)) return
  cancelInlineEdit()
  requestAction('clear_queue')
  selectedIds.value = new Set()
}
function startQueue() {
  if (automationRunning.value) return   // 버튼도 꺼져 있다 — 백엔드도 거절한다
  _startTime.value = Date.now()
  _completedAtStart.value = completedCount.value
  requestAction('start_queue')
}
function stopQueue() {
  requestAction('stop_queue')
  _startTime.value = 0
}
function pauseQueue() { requestAction('pause_queue') }
function resumeQueue() { requestAction('resume_queue') }

// 핀 강조 — 항목이 큐에 추가되면 1회 펄스 (드로어 안 열어도 변화 인지)
let _bumpTimer: ReturnType<typeof setTimeout> | null = null
function _bumpPin() {
  pinBump.value = true
  if (_bumpTimer) clearTimeout(_bumpTimer)
  _bumpTimer = setTimeout(() => { pinBump.value = false }, 600)
}
// queueItemAdded가 누락되는 경로(직접 queueUpdated만 오는 경우)도 커버
watch(() => items.value.length, (n, old) => { if (n > old) _bumpPin() })

// 이벤트 disconnect 핸들 — onUnmounted에서 정리 (메모리 누수 방지)
const _unsubs: Array<() => void> = []

// (자동 재시작 기능 제거됨 — 큐는 오직 '▶ 시작' 버튼으로만 시작. 사용자 요청.)

onMounted(() => {
  // Python → Vue: 대기열 상태 실시간 동기화
  _unsubs.push(onBackendEvent('queueUpdated', (json: string) => {
    try {
      const data: any = JSON.parse(json)
      if (Array.isArray(data.items)) {
        items.value = data.items
        // 삭제된 항목의 선택 정리
        if (selectedIds.value.size > 0) {
          const validIds = new Set<string>(data.items.map((it: QueueItem) => it.id).filter(Boolean))
          const next = new Set<string>()
          for (const id of selectedIds.value) if (validIds.has(id)) next.add(id)
          if (next.size !== selectedIds.value.size) selectedIds.value = next
        }
      }
      if (typeof data.running === 'boolean') isRunning.value = data.running
      if (typeof data.paused === 'boolean') isPaused.value = data.paused
      if (typeof data.current_index === 'number') currentIdx.value = data.current_index
      processingIdx.value = typeof data.processing_index === 'number' ? data.processing_index : -1
      if (typeof data.completed === 'number') completedCount.value = data.completed
      if (typeof data.automation === 'boolean') automationRunning.value = data.automation
      if (typeof data.avgDurationSec === 'number' && Number.isFinite(data.avgDurationSec) && data.avgDurationSec > 0) {
        avgDurationSec.value = data.avgDurationSec
      } else if (data.avgDurationSec === null) {
        avgDurationSec.value = null
      }
      if (typeof data.etaSeconds === 'number' && Number.isFinite(data.etaSeconds) && data.etaSeconds >= 0) {
        etaSeconds.value = data.etaSeconds
      } else if (data.etaSeconds === null) {
        etaSeconds.value = null
      }
      // 인라인 편집 중이던 항목이 실행 시작되거나 사라지면 안전하게 편집 종료
      if (inlineEditId.value) {
        const idx = items.value.findIndex(it => it.id === inlineEditId.value)
        if (idx < 0 || !isItemPending(items.value[idx], idx)) {
          cancelInlineEdit()
        }
      }
    } catch {}
  }))

  // 아이템 추가 이벤트 — queueUpdated가 전체 목록(id 포함)을 권위 있게 보내므로
  // 여기선 핀만 1회 강조한다.
  _unsubs.push(onBackendEvent('queueItemAdded', () => { _bumpPin() }))

  // 완료 이벤트
  _unsubs.push(onBackendEvent('queueCompleted', (json: string) => {
    isRunning.value = false
    isPaused.value = false
    try {
      const data: any = JSON.parse(json)
      completedCount.value = data.total || items.value.length
    } catch {}
    _startTime.value = 0
  }))

  // 자동화가 시작·중지되면 '시작' 버튼을 따라 켜고 끈다(자동화 중엔 백엔드가 거절한다)
  _unsubs.push(onBackendEvent('automationStatus', (json: string) => {
    try {
      const data: any = JSON.parse(json)
      if (typeof data.running === 'boolean') automationRunning.value = data.running
    } catch {}
  }))

  // 현재 상태를 요청 — 백엔드가 붙은 뒤에 보내야 초기 복구된 대기열을 놓치지 않는다.
  _unsubs.push(onBackendBound(() => requestAction('sync_queue_state')))
})

// 전역 모달 스택 연동 — 드로어·편집 모달이 열린 동안 App 단축키(Ctrl+G/F5/↑/↓ 등)가 배경에서 동작하지 않게
useModalLayer({ isOpen: () => drawerOpen.value, close: () => { drawerOpen.value = false } })
useModalLayer({ isOpen: () => !!inlineEditId.value, close: cancelInlineEdit })
useModalLayer({ isOpen: () => !!editItem.value, close: closeEdit })

// Esc — 편집 모달 → 인라인 편집 → 드로어 순으로 닫기 (IME 조합 중에는 닫지 않는다)
function _onEditKey(e: KeyboardEvent) {
  if (e.key !== 'Escape' || isImeComposing(e)) return
  if (editItem.value) { e.stopPropagation(); closeEdit() }
  else if (inlineEditId.value) { e.stopPropagation(); cancelInlineEdit() }
  else if (drawerOpen.value) { e.stopPropagation(); drawerOpen.value = false }
}
onMounted(() => {
  window.addEventListener('keydown', _onEditKey, true)
})
onUnmounted(() => {
  for (const off of _unsubs) { try { off() } catch {} }
  _unsubs.length = 0
  if (_bumpTimer) { clearTimeout(_bumpTimer); _bumpTimer = null }
  window.removeEventListener('keydown', _onEditKey, true)
})

// 도크 버튼이 핀처럼 보이려고 읽는 것 — 개수 · 실행/일시정지 · 추가 강조 · 예상 남은 시간 · 실패 수
defineExpose({ items, isRunning, isPaused, pinBump, etaText, etaSeconds, avgDurationSec, failedCount })
</script>

<style scoped>
.queue-root { display: contents; }  /* 레이아웃 흐름 차지 안 함 — 드로어는 fixed (핀은 dock/QuickDock.vue) */

/* ── 플로팅 예상 남은 시간 필(우하단 도크 핀 바로 위) ── */
.queue-eta-pill {
  position: fixed;
  right: 18px;
  bottom: 70px;
  z-index: var(--z-dock);
  display: inline-flex;
  align-items: center;
  gap: var(--sp-1);
  height: 24px;
  padding: 0 10px;
  border-radius: var(--radius-pill);
  background: color-mix(in srgb, var(--bg-secondary) 92%, transparent);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  border: 1px solid var(--border-strong);
  color: var(--accent);
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
  cursor: pointer;
  box-shadow: 0 4px 12px color-mix(in srgb, var(--bg-primary) 42%, transparent);
  transition: border-color 140ms ease, color 140ms ease, background 140ms ease;
}
.queue-eta-pill.running {
  border-color: color-mix(in srgb, var(--state-ok-fg) 65%, transparent);
  color: var(--state-ok-fg);
}
.queue-eta-pill.paused {
  border-color: color-mix(in srgb, var(--state-warn-fg) 65%, transparent);
  color: var(--state-warn-fg);
}
.queue-eta-pill:hover {
  border-color: var(--accent);
  background: var(--bg-button-hover);
}

/* ── 우측 드로어 ── */
.qd-backdrop { position: fixed; inset: 0; background: color-mix(in srgb, var(--bg-primary) 54%, transparent); z-index: var(--z-dock-panel); }
.queue-drawer {
  position: fixed; top: 0; right: 0; bottom: 0; width: min(460px, 94vw);
  z-index: var(--z-dock-panel); background: var(--bg-secondary); border-left: 1px solid var(--border);
  display: flex; flex-direction: column; box-shadow: -10px 0 36px color-mix(in srgb, var(--bg-primary) 46%, transparent);
}
.qd-head { display: flex; align-items: center; justify-content: space-between; padding: 14px 16px; border-bottom: 1px solid var(--border); }
.title { color: var(--text-secondary); font-size: 12px; font-weight: var(--fw-bold); letter-spacing: 0; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.count-badge { background: var(--accent-fill); color: var(--on-accent); padding: 1px 6px; border-radius: 8px; font-size: var(--fs-label); font-weight: var(--fw-bold); }
.running-badge { background: var(--state-ok-fg); color: var(--bg-primary); padding: 1px 6px; border-radius: 8px; font-size: var(--fs-label); font-weight: var(--fw-bold); animation: pulse 1.5s infinite; }
.paused-badge { background: var(--state-warn-fg); color: var(--bg-primary); padding: 1px 6px; border-radius: 8px; font-size: var(--fs-label); font-weight: var(--fw-bold); }
.eta-badge {
  display: inline-flex; align-items: center; gap: 3px;
  padding: 1px 7px; border-radius: 8px;
  background: var(--accent-dim); color: var(--accent);
  border: 1px solid color-mix(in srgb, var(--accent) 42%, transparent);
  font-size: var(--fs-label); font-weight: var(--fw-bold);
}
.failed-badge {
  padding: 1px 6px; border-radius: 8px;
  background: color-mix(in srgb, var(--state-alert-fg) 16%, transparent);
  color: var(--state-alert-fg);
  border: 1px solid color-mix(in srgb, var(--state-alert-fg) 42%, transparent);
  font-size: var(--fs-label); font-weight: var(--fw-bold);
}
.selected-badge { background: var(--state-info-fg); color: var(--bg-primary); padding: 1px 6px; border-radius: 8px; font-size: var(--fs-label); font-weight: var(--fw-bold); }
@keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.5; } }
.qd-x { display: inline-flex; align-items: center; justify-content: center; background: var(--bg-button); border: 1px solid var(--border); border-radius: 6px; color: var(--text-secondary); width: 30px; height: 30px; cursor: pointer; font-size: 13px; }
.qd-x:hover { color: var(--text-primary); border-color: var(--accent); }

.qd-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; padding: 10px 16px; border-bottom: 1px solid var(--border); }
.btn { display: inline-flex; align-items: center; gap: 4px; padding: 5px 12px; background: var(--bg-button); border: 1px solid var(--border); border-radius: 5px; color: var(--text-secondary); font-size: 11px; cursor: pointer; font-weight: var(--fw-bold); white-space: nowrap; }
.btn:hover:not(:disabled) { background: var(--bg-button-hover); color: var(--text-primary); border-color: var(--edge); }
.btn:disabled { opacity: 0.4; cursor: not-allowed; }
.btn.danger { color: var(--state-alert-fg); }
.btn.warn {
  color: var(--state-warn-fg);
  border-color: color-mix(in srgb, var(--state-warn-fg) 46%, transparent);
  background: color-mix(in srgb, var(--state-warn-fg) 12%, transparent);
}
.btn.warn:hover:not(:disabled) {
  border-color: var(--state-warn-fg);
  background: color-mix(in srgb, var(--state-warn-fg) 20%, transparent);
  color: var(--state-warn-fg);
}
.btn.primary { background: var(--accent-fill); color: var(--on-accent); border-color: transparent; }
.btn.primary:hover { background: var(--accent-fill-hover); }

/* ── 세로 리스트 (찌그러짐 없음) ── */
.qd-list { flex: 1; overflow-y: auto; padding: 8px 10px 36px; }
.q-row {
  display: flex; align-items: center; gap: 10px; padding: 9px 10px; margin: 3px 0;
  background: var(--bg-card); border: 1px solid var(--border); border-radius: 8px;
  cursor: pointer; transition: 0.12s;
}
.q-row:hover { background: var(--bg-button); border-color: var(--edge); }
.q-row.active { border-color: var(--accent); background: var(--accent-dim); }
.q-row.failed {
  border-color: color-mix(in srgb, var(--state-alert-fg) 52%, transparent);
  background: color-mix(in srgb, var(--state-alert-fg) 8%, var(--bg-card));
}
.q-row.editing {
  cursor: default;
  border-color: var(--accent);
  background: var(--bg-card);
  padding: 10px;
}
.q-row.sel { border-color: var(--state-info-fg); background: color-mix(in srgb, var(--state-info-fg) 12%, transparent); }
.q-row.done { opacity: 0.55; }
.q-row-st { flex-shrink: 0; width: 22px; text-align: center; color: var(--accent); font-weight: var(--fw-bold); font-size: 12px; }
.q-row-st.failed { color: var(--state-alert-fg); }
.q-row-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.q-row-prompt { color: var(--text-primary); font-size: 12px; line-height: 1.4; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* 네거티브 미리보기 — 다크·라이트 모두 읽히도록 상태 글자색을 보조 텍스트와 섞는다 */
.q-row-neg { color: color-mix(in srgb, var(--state-alert-fg) 82%, var(--text-muted)); font-size: var(--fs-label); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.q-row-err { color: var(--state-alert-fg); font-size: var(--fs-label); font-weight: var(--fw-medium); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.q-row-tools { flex-shrink: 0; display: flex; gap: 3px; opacity: 0; transition: 0.12s; }
.q-row-tools.always, .q-row:hover .q-row-tools, .q-row:focus-within .q-row-tools { opacity: 1; }
.qr-btn { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; background: var(--bg-button); border: 1px solid var(--border); border-radius: 5px; color: var(--text-muted); font-size: 11px; cursor: pointer; padding: 0; }
.qr-btn:hover:not(:disabled) { color: var(--text-primary); border-color: var(--accent); }
.qr-btn.retry { color: var(--state-warn-fg); border-color: color-mix(in srgb, var(--state-warn-fg) 45%, transparent); }
.qr-btn.retry:hover:not(:disabled) { color: var(--state-ok-fg); border-color: var(--state-ok-fg); }
.qr-btn.danger:hover:not(:disabled) { color: var(--state-alert-fg); border-color: var(--state-alert-fg); }
.qr-btn:disabled { opacity: 0.3; cursor: not-allowed; }

/* ── 인라인 빠른 편집 ── */
.q-inline-edit { width: 100%; display: flex; flex-direction: column; gap: 6px; }
.qi-head { display: flex; align-items: center; justify-content: space-between; }
.qi-title { font-size: var(--fs-label); font-weight: var(--fw-bold); color: var(--accent); }
.qi-hint { font-size: var(--fs-label); color: var(--text-muted); }
.qi-textarea {
  width: 100%; background: var(--bg-input); border: 1px solid var(--border); border-radius: 6px;
  padding: 6px 8px; color: var(--text-primary); font-size: var(--fs-meta); line-height: 1.45; resize: vertical;
}
.qi-input {
  width: 100%; background: var(--bg-input); border: 1px solid var(--border); border-radius: 6px;
  padding: 5px 8px; color: var(--text-primary); font-size: var(--fs-label);
}
.qi-textarea:focus, .qi-input:focus { outline: none; border-color: var(--accent); }
.qi-params { display: grid; grid-template-columns: 1.4fr 1fr 1fr; gap: 6px; }
.qi-field { display: flex; flex-direction: column; gap: 2px; margin: 0; }
.qi-field span { font-size: var(--fs-label); font-weight: var(--fw-medium); color: var(--text-muted); }
.qi-actions { display: flex; justify-content: flex-end; gap: 6px; margin-top: 2px; }
.qi-btn {
  display: inline-flex; align-items: center; gap: 4px; padding: 5px 10px;
  background: var(--bg-button); border: 1px solid var(--border); border-radius: 5px;
  color: var(--text-secondary); font-size: var(--fs-label); font-weight: var(--fw-bold); cursor: pointer;
}
.qi-btn:hover { color: var(--text-primary); border-color: var(--edge); }
.qi-btn.primary { background: var(--accent-fill); border-color: var(--accent-fill); color: var(--on-accent); }
.qi-btn.primary:hover { background: var(--accent-fill-hover); border-color: var(--accent-fill-hover); color: var(--on-accent); }

/* 드로어 슬라이드/백드롭 트랜지션 */
.qd-slide-enter-active, .qd-slide-leave-active { transition: transform 0.22s ease; }
.qd-slide-enter-from, .qd-slide-leave-to { transform: translateX(100%); }
.qd-fade-enter-active, .qd-fade-leave-active { transition: opacity 0.22s ease; }
.qd-fade-enter-from, .qd-fade-leave-to { opacity: 0; }
.qe-hint { color: var(--text-muted); font-size: var(--fs-label); }

/* 큐 항목 편집 모달 */
.qe-overlay { position: fixed; inset: 0; background: color-mix(in srgb, var(--bg-primary) 70%, transparent); z-index: var(--z-modal-nested); display: flex; align-items: center; justify-content: center; backdrop-filter: blur(3px); }
.qe-modal { width: min(620px, 92vw); max-height: 86vh; overflow-y: auto; background: var(--bg-secondary); border: 1px solid var(--border); border-radius: 12px; padding: 18px 20px; box-shadow: 0 20px 50px color-mix(in srgb, var(--bg-primary) 54%, transparent); }
.qe-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 12px; }
.qe-head h3 { font-size: 16px; font-weight: var(--fw-bold); color: var(--text-primary); }
.qe-x { display: inline-flex; align-items: center; justify-content: center; background: var(--bg-button); border: 1px solid var(--border); border-radius: 6px; color: var(--text-secondary); width: 28px; height: 28px; cursor: pointer; }
.qe-x:hover { color: var(--text-primary); border-color: var(--accent); }
.qe-label { display: block; font-size: var(--fs-label); font-weight: var(--fw-bold); color: var(--text-muted); letter-spacing: 0; margin: 8px 0 4px; }
.qe-text { width: 100%; background: var(--bg-input); border: 1px solid var(--border); border-radius: 7px; padding: 9px 11px; color: var(--text-primary); font-size: 12px; line-height: 1.5; resize: vertical; }
.qe-text:focus { outline: none; border-color: var(--accent); }
.qe-foot { display: flex; align-items: center; gap: 6px; margin-top: 14px; }
.qe-sp { flex: 1; }
.qe-btn { display: inline-flex; align-items: center; gap: 4px; background: var(--bg-button); border: 1px solid var(--border); border-radius: 6px; color: var(--text-secondary); font-size: 11px; font-weight: var(--fw-bold); padding: 7px 12px; cursor: pointer; white-space: nowrap; }
.qe-btn:hover:not(:disabled) { color: var(--text-primary); border-color: var(--accent); }
.qe-btn:disabled { opacity: 0.4; cursor: not-allowed; }
.qe-btn.danger { color: var(--state-alert-fg); }
.qe-btn.primary { background: var(--accent-fill); color: var(--on-accent); border-color: var(--accent-fill); }
.qe-btn.primary:hover { background: var(--accent-fill-hover); border-color: var(--accent-fill-hover); color: var(--on-accent); }

.queue-progress { padding: 4px 16px 8px; }
.progress-bar { width: 100%; height: 3px; background: var(--bg-input); border-radius: 2px; overflow: hidden; }
.progress-fill { height: 100%; background: var(--accent); transition: width 0.3s; }
.progress-text { font-size: var(--fs-label); color: var(--text-muted); text-align: right; margin-top: 2px; display: block; }
.progress-text .eta { color: var(--accent); font-weight: var(--fw-bold); margin-left: 4px; }

.queue-empty { padding: 12px; text-align: center; color: var(--text-muted); font-size: 11px; }
</style>
