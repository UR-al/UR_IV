<template>
  <!-- C1c 계기 스트립 — 화면 맨 아래 한 줄. 왼쪽부터 백엔드 · VRAM · 모델, 오른쪽에 출력 · 스텝 · CFG. -->
  <footer class="status-strip">
    <!-- 백엔드 — 클릭 시 백엔드 진단 · 런타임 로그 모달 열기 -->
    <div
      class="ss-item ss-btn"
      role="button"
      tabindex="0"
      :title="`${backendTitle}\n클릭하여 백엔드 진단 · 로그 열기`"
      @click="openDiagnostics"
      @keydown.enter.prevent="openDiagnostics"
      @keydown.space.prevent="openDiagnostics"
    >
      <span class="ss-name">{{ backendName }}</span>
      <span class="ss-host">{{ backendHost }}</span>
      <span class="ss-state" :class="backendLevel"><i class="ss-dot" aria-hidden="true"></i>{{ backendText }}</span>
    </div>

    <span class="ss-sep" aria-hidden="true"></span>

    <!-- VRAM — 클릭하면 백엔드에 모델 unload 요청(부모가 확인 대화상자까지 맡는다) -->
    <div
      class="ss-item ss-vram"
      :class="{ live: hasVram }"
      role="button"
      :tabindex="hasVram ? 0 : -1"
      :aria-disabled="!hasVram"
      :aria-label="'VRAM ' + vramText + ' ' + vramWarnText"
      :title="hasVram ? vramTooltip : 'VRAM 정보 없음 — 백엔드가 값을 보내면 채워진다'"
      @click="clickVram"
      @keydown.enter.prevent="clickVram"
      @keydown.space.prevent="clickVram"
    >
      <span class="ss-key">VRAM</span>
      <span class="ss-meter">
        <span class="ss-meter-fill" :class="vramLevel" :style="{ width: meterWidth }"></span>
      </span>
      <span class="ss-val ss-memory">{{ vramText }}</span>
      <span class="ss-val ss-percent">{{ hasVram ? vram.pct + '%' : '—' }}</span>
      <span v-if="vramWarnText" class="ss-state" :class="vramLevel === 'critical' ? 'bad' : 'warn'">{{ vramWarnText }}</span>
    </div>

    <span class="ss-sep" aria-hidden="true"></span>

    <!-- 모델 — 클릭 시 빠른 모델/VRAM/진단 팝오버 -->
    <div
      ref="modelTriggerEl"
      class="ss-item ss-btn"
      :class="{ active: activePopover === 'model' }"
      role="button"
      tabindex="0"
      aria-haspopup="menu"
      :aria-expanded="activePopover === 'model'"
      :aria-label="'모델 ' + modelText"
      :title="`${modelTitle}\n클릭하여 모델 빠른 작업 열기`"
      @click.stop="togglePopover('model', $event)"
      @keydown.enter.prevent="togglePopover('model', $event)"
      @keydown.space.prevent="togglePopover('model', $event)"
    >
      <span class="ss-key">모델</span>
      <span class="ss-val ss-model">{{ modelText }}</span>
    </div>

    <!-- 상태 한 줄 — 파이썬 show_status(진행·완료·실패) -->
    <template v-if="statusMessage">
      <span class="ss-sep" aria-hidden="true"></span>
      <div
        class="ss-item ss-status"
        :class="statusMessage.level"
        :title="statusMessage.text"
        role="status"
        aria-live="polite"
      >
        <span class="ss-status-text">{{ statusMessage.text }}</span>
      </div>
    </template>

    <!-- 오른쪽 — 다음 생성 파라미터 (출력 W×H 클릭 시 비율 프리셋 팝오버) -->
    <div class="ss-right">
      <div
        ref="sizeTriggerEl"
        class="ss-item ss-btn"
        :class="{ active: activePopover === 'size' }"
        role="button"
        tabindex="0"
        aria-haspopup="menu"
        :aria-expanded="activePopover === 'size'"
        title="출력 해상도 — 클릭하여 빠른 비율 프리셋 선택"
        @click.stop="togglePopover('size', $event)"
        @keydown.enter.prevent="togglePopover('size', $event)"
        @keydown.space.prevent="togglePopover('size', $event)"
      >
        <span class="ss-key">출력</span>
        <span class="ss-val">{{ sizeText }}</span>
      </div>
      <span class="ss-sep" aria-hidden="true"></span>
      <div class="ss-item"><span class="ss-key">스텝</span><span class="ss-val">{{ stepsText }}</span></div>
      <span class="ss-sep" aria-hidden="true"></span>
      <div class="ss-item"><span class="ss-key">CFG</span><span class="ss-val">{{ cfgText }}</span></div>
    </div>
  </footer>

  <!-- 상향 프로스트 팝오버 (overflow:hidden 바깥 형제로 띄워 잘리지 않게) -->
  <div
    v-if="activePopover === 'size'"
    ref="popoverEl"
    class="ss-popover ss-popover-size"
    role="menu"
    aria-label="출력 해상도 빠른 프리셋"
    :style="popoverStyle"
    @mousedown.stop
  >
    <div class="ss-pop-head">
      <span class="ss-pop-title">출력 해상도</span>
      <span class="ss-pop-cur">{{ sizeText }}</span>
    </div>
    <div class="ss-preset-grid">
      <button
        v-for="preset in RESOLUTION_PRESETS"
        :key="`${preset.w}x${preset.h}`"
        type="button"
        class="ss-preset-btn"
        :class="{ active: isCurrentPreset(preset.w, preset.h) }"
        role="menuitem"
        @click="applyResolution(preset.w, preset.h)"
      >
        <span class="ss-preset-dim">{{ preset.w }}×{{ preset.h }}</span>
        <span class="ss-preset-ratio">{{ preset.ratio }}</span>
      </button>
    </div>
    <button
      type="button"
      class="ss-pop-action is-swap"
      role="menuitem"
      @click="swapResolution"
    >
      <Icon name="arrows-horizontal" />
      <span>가로⇄세로 전환</span>
    </button>
  </div>

  <div
    v-else-if="activePopover === 'model'"
    ref="popoverEl"
    class="ss-popover ss-popover-model"
    role="menu"
    aria-label="모델 빠른 메뉴"
    :style="popoverStyle"
    @mousedown.stop
  >
    <div class="ss-pop-head">
      <span class="ss-pop-title">활성 모델</span>
      <span class="ss-pop-state" :class="backendLevel">{{ backendText }}</span>
    </div>
    <div class="ss-pop-model-name selectable" :title="modelTitle">{{ modelRaw || '체크포인트 미선택' }}</div>
    <div class="ss-pop-sub">{{ backendName }} · {{ backendHost }}</div>
    <div class="ss-pop-rule"></div>
    <div class="ss-pop-actions">
      <button type="button" class="ss-pop-action" role="menuitem" @click="unloadModel">
        <Icon name="zap" />
        <span>VRAM 모델 내리기</span>
      </button>
      <button type="button" class="ss-pop-action" role="menuitem" @click="openDiagnostics">
        <Icon name="cpu" />
        <span>백엔드 진단</span>
      </button>
      <button type="button" class="ss-pop-action" role="menuitem" @click="openSettings">
        <Icon name="settings" />
        <span>설정 열기</span>
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { requestAction, useWidgetStore } from '../stores/widgetStore.js'
import { useStatusMessage } from '../composables/useStatusMessage'

const { message: statusMessage } = useStatusMessage()

interface BackendStatusInfo {
  kind?: string
  label?: string
  url?: string
  connected?: boolean
  error?: string
}

interface ResolutionPreset {
  w: number
  h: number
  ratio: string
}

const RESOLUTION_PRESETS: readonly ResolutionPreset[] = [
  { w: 1024, h: 1024, ratio: '1:1' },
  { w: 832, h: 1216, ratio: '2:3' },
  { w: 1216, h: 832, ratio: '3:2' },
  { w: 896, h: 1152, ratio: '3:4' },
  { w: 1152, h: 896, ratio: '4:3' },
  { w: 1344, h: 768, ratio: '7:4' },
  { w: 768, h: 1344, ratio: '4:7' },
]

const props = withDefaults(defineProps<{
  backend?: BackendStatusInfo | null
  vram?: { used: number; total: number; pct: number }
  vramLevel?: 'ok' | 'warn' | 'critical'
  vramTooltip?: string
}>(), {
  backend: null,
  vram: () => ({ used: 0, total: 0, pct: 0 }),
  vramLevel: 'ok',
  vramTooltip: '',
})

const emit = defineEmits<{
  'vram-click': []
  'open-diagnostics': []
  'open-settings': []
}>()

const wStore = useWidgetStore()
const storeWidgets = wStore.widgets

const activePopover = ref<'size' | 'model' | null>(null)
const popoverLeft = ref<number | null>(null)
const popoverRight = ref<number | null>(null)
const modelTriggerEl = ref<HTMLElement | null>(null)
const sizeTriggerEl = ref<HTMLElement | null>(null)
const popoverEl = ref<HTMLElement | null>(null)

const popoverStyle = computed(() => {
  if (popoverRight.value !== null) {
    return { right: `${popoverRight.value}px` }
  }
  if (popoverLeft.value !== null) {
    return { left: `${popoverLeft.value}px` }
  }
  return activePopover.value === 'size' ? { right: '12px' } : { left: '16px' }
})

function closePopover() {
  activePopover.value = null
}

function togglePopover(kind: 'size' | 'model', event?: Event) {
  if (activePopover.value === kind) {
    closePopover()
    return
  }
  const target = (event?.currentTarget as HTMLElement | null)
    || (kind === 'size' ? sizeTriggerEl.value : modelTriggerEl.value)
  const rect = typeof target?.getBoundingClientRect === 'function'
    ? target.getBoundingClientRect()
    : null
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280
  if (kind === 'size') {
    popoverLeft.value = null
    const rightGap = rect ? Math.max(8, Math.min(vw - 260, Math.round(vw - rect.right))) : 12
    popoverRight.value = rightGap
  } else {
    popoverRight.value = null
    const leftPos = rect ? Math.max(8, Math.min(vw - 296, Math.round(rect.left))) : 16
    popoverLeft.value = leftPos
  }
  activePopover.value = kind
}

function widgetText(id: string): string {
  const raw = (storeWidgets as Record<string, unknown>)[id]
  const value = String(raw ?? '').trim()
  return value || '—'
}

// ── 다음 생성 파라미터 (오른쪽) ────────────────────────────────────────────
const widthNum = computed(() => Number(storeWidgets.width_input) || 0)
const heightNum = computed(() => Number(storeWidgets.height_input) || 0)

const sizeText = computed(() => {
  const w = widgetText('width_input')
  const h = widgetText('height_input')
  return w === '—' || h === '—' ? '—' : `${w}×${h}`
})
const stepsText = computed(() => widgetText('steps_input'))
const cfgText = computed(() => widgetText('cfg_input'))

function isCurrentPreset(w: number, h: number): boolean {
  return widthNum.value === w && heightNum.value === h
}

function applyResolution(w: number, h: number) {
  storeWidgets.width_input = String(w)
  storeWidgets.height_input = String(h)
  closePopover()
}

function swapResolution() {
  const w = String(storeWidgets.width_input ?? '').trim()
  const h = String(storeWidgets.height_input ?? '').trim()
  if (w && h) {
    storeWidgets.width_input = h
    storeWidgets.height_input = w
  } else {
    requestAction('swap_resolution')
  }
  closePopover()
}

// ── 백엔드 ────────────────────────────────────────────────────────────────
const backendName = computed(() => {
  const b = props.backend
  if (b?.label) return b.label
  if (b?.kind === 'comfyui') return 'ComfyUI'
  if (b?.kind === 'webui') return 'WebUI'
  return '—'
})

const backendHost = computed(() => {
  const url = (props.backend?.url || '').trim()
  if (!url) return '—'
  return url.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/\/+$/, '') || '—'
})

const backendLevel = computed<'ok' | 'bad' | 'idle'>(() => {
  if (!props.backend) return 'idle'
  return props.backend.connected ? 'ok' : 'bad'
})
const backendText = computed(() => (
  backendLevel.value === 'ok' ? '연결됨' : backendLevel.value === 'bad' ? '응답 없음' : '연결 안 됨'
))
const backendTitle = computed(() => {
  const b = props.backend
  if (!b) return '백엔드 연결 안 됨 — 시작 게이트에서 백엔드를 고른다'
  const head = `${backendName.value} · ${backendHost.value} · ${backendText.value}`
  return b.error ? `${head}\n${b.error}` : head
})

function openDiagnostics() {
  closePopover()
  emit('open-diagnostics')
}

function openSettings() {
  closePopover()
  emit('open-settings')
}

function unloadModel() {
  closePopover()
  requestAction('unload_model_request', {})
  requestAction('show_toast', { type: 'info', msg: '백엔드에 모델 unload 요청 전송됨' })
}

// ── VRAM ──────────────────────────────────────────────────────────────────
const hasVram = computed(() => (props.vram?.total || 0) > 0)
const meterWidth = computed(() => `${Math.max(0, Math.min(100, props.vram?.pct || 0))}%`)
const vramText = computed(() => (
  hasVram.value ? `${props.vram.used} / ${props.vram.total} GB (${props.vram.pct}%)` : '—'
))
const vramWarnText = computed(() => {
  if (!hasVram.value) return ''
  return props.vramLevel === 'critical' ? '위험' : props.vramLevel === 'warn' ? '주의' : ''
})

function clickVram() {
  if (!hasVram.value) return
  closePopover()
  emit('vram-click')
}

// ── 모델 ──────────────────────────────────────────────────────────────────
const modelRaw = computed(() => String(storeWidgets.model_combo ?? '').trim())
const modelText = computed(() => {
  const raw = modelRaw.value
  if (!raw) return '—'
  const base = raw.split(/[\\/]/).pop() || raw
  return base.replace(/\s*\[[0-9a-f]{6,}\]\s*$/i, '').replace(/\.(safetensors|ckpt|pt|pth|sft)$/i, '').trim() || raw
})
const modelTitle = computed(() => modelRaw.value || '체크포인트 미선택')

// ── 전역 닫기 (바깥 클릭 / ESC) ────────────────────────────────────────────
function onDocMousedown(e: MouseEvent) {
  if (!activePopover.value) return
  const target = e.target as Node | null
  if (popoverEl.value && target && popoverEl.value.contains(target)) return
  if (modelTriggerEl.value && target && modelTriggerEl.value.contains(target)) return
  if (sizeTriggerEl.value && target && sizeTriggerEl.value.contains(target)) return
  closePopover()
}

function onWindowKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && activePopover.value) {
    e.preventDefault()
    e.stopPropagation()
    closePopover()
  }
}

onMounted(() => {
  if (typeof document !== 'undefined') {
    document.addEventListener('mousedown', onDocMousedown)
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', onWindowKeydown, true)
  }
})

onUnmounted(() => {
  if (typeof document !== 'undefined') {
    document.removeEventListener('mousedown', onDocMousedown)
  }
  if (typeof window !== 'undefined') {
    window.removeEventListener('keydown', onWindowKeydown, true)
  }
})
</script>

<style scoped>
/* 높이 28px 은 `.main-workspace { padding-bottom: 28px }` 와 짝이다. */
.status-strip {
  position: fixed; bottom: 0; left: 0; right: 0; height: 28px; z-index: var(--z-chrome, 500);
  display: flex; align-items: center; gap: clamp(8px, 3vw - 10px, var(--sp-5));
  padding: 0 clamp(8px, 2vw, var(--sp-4));
  background: var(--bg-primary); border-top: 1px solid var(--rule);
  font-size: var(--fs-label); line-height: 1; white-space: nowrap;
  container-type: inline-size;
  overflow: auto hidden;
  scrollbar-width: none;
  scroll-padding-inline: var(--sp-4);
}
.status-strip::-webkit-scrollbar { display: none; }
.ss-item { display: flex; align-items: center; gap: 8px; min-width: 0; flex-shrink: 0; }
.ss-btn {
  cursor: pointer;
  padding: 4px 6px;
  margin: -4px -6px;
  border-radius: 5px;
  transition: var(--transition);
}
.ss-btn:hover,
.ss-btn.active {
  background: var(--bg-button);
}
.ss-btn:hover .ss-val,
.ss-btn.active .ss-val {
  color: var(--text-primary);
}
.ss-btn:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 1px;
}

.ss-sep { width: 1px; height: 12px; background: var(--rule); flex-shrink: 0; }
.ss-right { margin-left: auto; display: flex; align-items: center; gap: var(--sp-4); flex-shrink: 0; }

.ss-name { color: var(--text-primary); font-weight: var(--fw-bold); }
.ss-host { color: var(--text-muted); }
.ss-key { color: var(--text-muted); }
.ss-val { color: var(--text-secondary); font-size: var(--fs-meta); }

.ss-state { display: flex; align-items: center; gap: 4px; font-weight: var(--fw-bold); color: var(--text-muted); }
.ss-state.ok { color: var(--state-ok-fg); }
.ss-state.bad { color: var(--state-alert-fg); }
.ss-state.warn { color: var(--state-warn-fg); }
.ss-dot { width: 6px; height: 6px; border-radius: 50%; background: currentColor; flex-shrink: 0; }

.ss-vram { cursor: default; }
.ss-percent { display: none; }
.ss-vram.live { cursor: pointer; }
.ss-vram.live:hover .ss-val { color: var(--text-primary); }
.ss-vram.live:hover .ss-meter-fill { filter: brightness(1.2); }
.ss-vram:focus-visible { outline: 1px solid var(--accent); outline-offset: 2px; border-radius: 4px; }
.ss-meter {
  width: 64px; height: 4px; border-radius: 2px; overflow: hidden;
  background: var(--bg-button); flex-shrink: 0;
}
.ss-meter-fill { display: block; height: 100%; width: 0; background: var(--state-ok); transition: width 1s ease; }
.ss-meter-fill.warn { background: var(--state-warn); }
.ss-meter-fill.critical { background: var(--state-alert); }

.ss-model { max-width: 220px; overflow: hidden; text-overflow: ellipsis; }

.ss-status { flex: 1 1 auto; min-width: 64px; color: var(--text-secondary); font-size: var(--fs-meta); }
.ss-status-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.ss-status.success { color: var(--state-ok-fg); }
.ss-status.warning { color: var(--state-warn-fg); }
.ss-status.error { color: var(--state-alert-fg); font-weight: var(--fw-medium); }

/* 확대율까지 반영한 표시줄 안쪽 폭에 맞춰 줄인다. 수치와 버튼이 겹치면 가로로 넘길 수 있다. */
@container (max-width: 960px) {
  .ss-host { display: none; }
  .ss-name, .ss-model { max-width: 110px; overflow: hidden; text-overflow: ellipsis; }
  .ss-right { gap: 10px; }
  .ss-item { gap: 5px; }
  .ss-meter { width: 36px; }
}
@container (max-width: 700px) {
  .ss-meter { display: none; }
  .ss-model, .ss-name { max-width: 64px; }
  .ss-right { gap: 7px; }
}
@container (max-width: 530px) {
  .ss-name, .ss-model { display: none; }
  .ss-right .ss-btn .ss-key { display: none; }
  .ss-item { gap: 4px; }
  .ss-right { gap: 5px; }
  .ss-btn { margin-inline: -3px; padding-inline: 3px; }
}
@container (max-width: 425px) {
  .ss-memory, .ss-right .ss-sep { display: none; }
  .ss-percent { display: inline; }
  .ss-right { gap: 9px; }
}

/* ── 상향 프로스트 팝오버 ── */
.ss-popover {
  position: fixed;
  bottom: 34px;
  z-index: var(--z-dock-menu, 1260);
  display: flex;
  flex-direction: column;
  gap: var(--sp-2);
  padding: var(--sp-3);
  border-radius: var(--radius-card);
  background: var(--surface-panel-bg, var(--bg-secondary));
  border: 1px solid var(--surface-glass-border, var(--border-strong));
  backdrop-filter: blur(16px) saturate(1.14);
  -webkit-backdrop-filter: blur(16px) saturate(1.14);
  box-shadow: var(--surface-card-shadow, 0 14px 36px color-mix(in srgb, var(--bg-primary) 55%, transparent));
}
.ss-popover-size { width: 256px; }
.ss-popover-model { width: 288px; }

.ss-pop-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2);
}
.ss-pop-title {
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
  color: var(--text-muted);
}
.ss-pop-cur {
  font-family: var(--font-mono);
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
  color: var(--accent);
}
.ss-pop-state {
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
  color: var(--text-muted);
}
.ss-pop-state.ok { color: var(--state-ok-fg); }
.ss-pop-state.bad { color: var(--state-alert-fg); }

.ss-preset-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}
.ss-preset-btn {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 6px 8px;
  border-radius: var(--radius-base);
  border: 1px solid var(--border);
  background: var(--bg-button);
  color: var(--text-primary);
  cursor: pointer;
  transition: var(--transition);
}
.ss-preset-btn:hover {
  background: var(--bg-button-hover);
  border-color: var(--edge);
}
.ss-preset-btn.active {
  background: var(--accent-dim);
  border-color: var(--accent);
  color: var(--accent);
}
.ss-preset-dim {
  font-family: var(--font-mono);
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
}
.ss-preset-ratio {
  font-size: var(--fs-label);
  color: var(--text-muted);
}
.ss-preset-btn.active .ss-preset-ratio {
  color: var(--accent);
}

.ss-pop-model-name {
  font-size: var(--fs-meta);
  font-weight: var(--fw-medium);
  color: var(--text-primary);
  word-break: break-all;
  line-height: 1.4;
}
.ss-pop-sub {
  font-size: var(--fs-label);
  color: var(--text-muted);
}
.ss-pop-rule {
  height: 1px;
  background: var(--rule);
}
.ss-pop-actions {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.ss-pop-action {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  width: 100%;
  padding: 7px 10px;
  border-radius: var(--radius-base);
  border: 1px solid var(--border);
  background: var(--bg-button);
  color: var(--text-primary);
  font-size: var(--fs-meta);
  font-weight: var(--fw-medium);
  cursor: pointer;
  text-align: left;
  transition: var(--transition);
}
.ss-pop-action:hover {
  background: var(--bg-button-hover);
  border-color: var(--edge);
}
.ss-pop-action.is-swap {
  justify-content: center;
  color: var(--accent);
  border-color: color-mix(in srgb, var(--accent) 40%, var(--border));
}
.ss-pop-action.is-swap:hover {
  border-color: var(--accent);
  background: var(--accent-dim);
}
</style>
