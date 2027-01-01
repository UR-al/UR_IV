<template>
  <!-- 앱 전체를 덮는 층. 별도 창(QDialog)이 아니라 앱 안의 화면이라, 시작할 때
       사용자가 보는 창은 언제나 하나다. -->
  <div v-if="open" class="gate" :aria-busy="busy || undefined">
    <div class="gate-scroll" @mousedown.self="onBackdrop">
      <div
        ref="rootEl"
        class="gate-col"
        role="dialog"
        aria-modal="true"
        :aria-labelledby="idTitle"
        @keydown="onKeydown"
      >
        <!-- ── 머리말 ── -->
        <header class="gate-head">
          <div class="gate-head-text">
            <h1 :id="idTitle" class="gate-title">AI STUDIO PRO</h1>
            <p class="gate-sub">실행 중인 백엔드에 연결하거나, 아래에서 관리형 · 기존 설치 백엔드를 바로 시작할 수 있습니다.</p>
          </div>
          <!-- 닫기는 dismissible 일 때만 존재한다. 시작 게이트에는 버튼 자체가 없어야
               '닫을 수 없다'가 화면에서도 사실이 된다(비활성 버튼은 거짓말이다). -->
          <button v-if="dismissible" type="button" class="btn-quiet" @click="emit('dismiss')">
            닫기
          </button>
        </header>

        <div class="rule"></div>

        <!-- 실패는 사라지지 않는다. 부모가 error 를 비울 때까지 남는다. -->
        <div v-if="error" class="gate-error" role="alert">
          <span class="gate-error-tag">연결 실패</span>
          <span class="gate-error-msg selectable">{{ error }}</span>
          <button type="button" class="fld-btn gate-error-skip" :disabled="busy" @click="skipBackend">
            연결 없이 열기
          </button>
        </div>

        <!-- ── 1. URL 직접 연결 (WebUI / ComfyUI) ── -->
        <div class="gate-opts">
          <section class="gate-opt">
            <div class="opt-head">
              <h2 class="opt-name">WebUI</h2>
              <span class="opt-status" :class="`is-${webui.tone}`" role="status">
                {{ webui.label }}
              </span>
            </div>
            <p class="opt-note">A1111 · Forge 호환</p>

            <div class="fld">
              <span class="fld-label" :id="idWebuiUrl">주소</span>
              <input
                ref="webuiInputEl"
                v-model="webuiUrlLocal"
                class="fld-input"
                type="text"
                spellcheck="false"
                placeholder="http://127.0.0.1:7860"
                :aria-labelledby="idWebuiUrl"
                @keydown.enter.prevent="choose('webui')"
              />
            </div>

            <p v-if="webui.tone === 'alert'" class="opt-hint">
              응답이 없어도 고를 수 있습니다. 백엔드를 나중에 켜면 그때 이어집니다.
            </p>

            <button
              type="button"
              class="opt-go"
              :class="{ ready: webui.tone === 'ok' }"
              :disabled="busy"
              @click="choose('webui')"
            >
              WebUI 로 시작
            </button>
          </section>

          <section class="gate-opt">
            <div class="opt-head">
              <h2 class="opt-name">ComfyUI</h2>
              <span class="opt-status" :class="`is-${comfy.tone}`" role="status">
                {{ comfy.label }}
              </span>
            </div>
            <p class="opt-note">내장 워크플로 자동 컴파일 · 사용자 JSON 선택 가능</p>

            <div class="fld">
              <span class="fld-label" :id="idComfyUrl">주소</span>
              <input
                v-model="comfyUrlLocal"
                class="fld-input"
                type="text"
                spellcheck="false"
                placeholder="http://127.0.0.1:8188"
                :aria-labelledby="idComfyUrl"
                @keydown.enter.prevent="choose('comfyui')"
              />
            </div>

            <div class="fld">
              <span class="fld-label" :id="idWorkflow">
                워크플로
                <em class="fld-opt">선택</em>
              </span>
              <input
                v-model="workflowPathLocal"
                class="fld-input"
                type="text"
                spellcheck="false"
                placeholder="비워 두면 내장 컴파일러 사용 (선택 사항)"
                :aria-labelledby="idWorkflow"
                @keydown.enter.prevent="choose('comfyui')"
              />
              <button type="button" class="fld-btn" :disabled="busy" @click="emit('pick-workflow')">찾아보기</button>
            </div>

            <!-- 경로가 비어 있으면 내장 컴파일러 안내, 지정돼 있으면 파일 분석 결과 한 줄. -->
            <p v-if="workflowLine" class="opt-wf" :class="`is-${workflowLine.tone}`">
              {{ workflowLine.text }}
            </p>

            <p v-if="comfy.tone === 'alert'" class="opt-hint">
              응답이 없어도 고를 수 있습니다. 백엔드를 나중에 켜면 그때 이어집니다.
            </p>

            <button
              type="button"
              class="opt-go"
              :class="{ ready: comfy.tone === 'ok' }"
              :disabled="busy"
              @click="choose('comfyui')"
            >
              ComfyUI 로 시작
            </button>
          </section>
        </div>

        <div class="rule"></div>

        <!-- ── 2. 관리형 자체 백엔드 · 기존 설치 빠른 실행 ── -->
        <section class="gate-runtime" aria-label="관리형 자체 백엔드 및 기존 설치 빠른 실행">
          <div class="rt-head">
            <div class="rt-head-text">
              <h2 class="rt-title">관리형 자체 백엔드 · 기존 설치 빠른 실행</h2>
              <p class="rt-sub">
                별도 설치 없이 관리형 백엔드를 바로 설치·실행하거나, 연결된 기존 Forge · ComfyUI를 즉시 실행하고 진단합니다.
              </p>
            </div>
            <button
              type="button"
              class="fld-btn rt-diag-btn"
              :disabled="busy"
              @click="emit('open-diagnostics')"
            >
              진단 열기
            </button>
          </div>

          <div v-if="runtimeError" class="rt-error" role="alert">
            <span class="selectable">{{ runtimeError }}</span>
          </div>

          <div v-if="runtimeLoading && !runtimeLoaded" class="rt-note">
            로컬 백엔드 구성을 확인하는 중입니다…
          </div>

          <div v-else-if="!runtimeSupported" class="rt-note">
            이 환경에서는 직접 실행 제어가 제한되어 있습니다. 위 주소 연결을 사용하거나 진단 창에서 상태를 확인하세요.
          </div>

          <div v-else class="rt-grid">
            <article v-for="engine in runtimeList" :key="engine.engine" class="rt-card">
              <div class="rt-card-top">
                <div class="rt-card-names">
                  <strong class="rt-card-name">{{ engine.name }}</strong>
                  <span class="rt-pill">
                    {{ engine.sourceMode === 'existing' ? '기존 설치' : '앱 관리형' }}
                  </span>
                  <span v-if="engine.portable" class="rt-pill">포터블</span>
                </div>
                <span class="rt-state" :class="`is-${runtimeTone(engine)}`">
                  {{ runtimeStateLabel(engine) }}
                </span>
              </div>

              <p class="rt-meta selectable" :title="engine.installRoot || engine.apiUrl">
                <template v-if="engine.installRoot">
                  {{ shortPath(engine.installRoot) }} · 포트 {{ engine.port }}
                </template>
                <template v-else>
                  {{ engine.sourceMode === 'existing' ? '연결 경로 확인 필요' : '앱 전용 격리 환경 미설치' }} · 포트 {{ engine.port }}
                </template>
              </p>

              <p v-if="engine.message" class="rt-msg selectable">{{ engine.message }}</p>

              <div class="rt-actions">
                <button
                  v-if="!engine.installed && engine.sourceMode === 'managed'"
                  type="button"
                  class="rt-btn is-accent"
                  :disabled="!runtimeCanExecute || anyRuntimeBusy || busy"
                  @click="runQuickAction(engine.engine, 'use', { installIfMissing: true })"
                >
                  관리형 설치 · 시작
                </button>
                <button
                  v-else-if="engine.installed && !engine.running"
                  type="button"
                  class="rt-btn is-accent"
                  :disabled="!runtimeCanExecute || anyRuntimeBusy || busy"
                  @click="runQuickAction(engine.engine, 'use', { installIfMissing: false })"
                >
                  실행 후 연결
                </button>
                <template v-else-if="engine.running">
                  <button
                    type="button"
                    class="rt-btn is-accent"
                    :disabled="!runtimeCanExecute || anyRuntimeBusy || busy"
                    @click="runQuickAction(engine.engine, 'use', { installIfMissing: false })"
                  >
                    이 백엔드 사용
                  </button>
                  <button
                    type="button"
                    class="rt-btn"
                    :disabled="!runtimeCanExecute || anyRuntimeBusy || busy"
                    @click="runQuickAction(engine.engine, 'stop')"
                  >
                    중지
                  </button>
                </template>
                <button
                  v-else
                  type="button"
                  class="rt-btn"
                  :disabled="busy"
                  @click="emit('open-diagnostics')"
                >
                  경로 진단
                </button>
              </div>
            </article>
          </div>

          <p v-if="runtimeStatusText" class="rt-status" role="status">{{ runtimeStatusText }}</p>
        </section>

        <div class="rule"></div>

        <details v-if="dismissible" class="gate-workflow-tools">
          <summary>현재 ComfyUI 워크플로 도구</summary>
          <ComfyWorkflowControls />
        </details>

        <!-- ── 꼬리말 ── -->
        <footer class="gate-foot">
          <div class="gate-foot-actions">
            <button type="button" class="btn-quiet" :disabled="busy" @click="probeNow">
              다시 확인
            </button>
            <button type="button" class="btn-quiet gate-skip-btn" :disabled="busy" @click="skipBackend">
              백엔드 없이 시작
            </button>
          </div>
          <span v-if="busy || anyRuntimeBusy" class="gate-progress" role="status">
            {{ anyRuntimeBusy ? '백엔드 런타임을 준비하는 중…' : '연결하는 중…' }}
          </span>
        </footer>
        <div v-if="busy || anyRuntimeBusy" class="gate-bar" aria-hidden="true"><span></span></div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 백엔드 선택 게이트 — 예전 PyQt QDialog 를 대신하는 앱 내부 화면.
 *
 * URL 직접 연결(WebUI / ComfyUI)과 관리형/기존 설치 빠른 실행 · 진단을 한 화면에
 * 제공한다. ComfyUI 워크플로 JSON 은 선택 항목이며, 비워 두면 내장 컴파일러를 쓴다.
 */
import { computed, nextTick, onUnmounted, reactive, ref, useId, watch } from 'vue'
import ComfyWorkflowControls from './ComfyWorkflowControls.vue'
import { getStudioClient, replyData } from '../studio/client'
import { describeWorkflowLine, type GateWorkflowInfo, type WorkflowLine } from '../utils/gateWorkflowInfo'

/** 감지 결과. 'checking' 은 요청이 나갔지만 답이 안 온 상태. */
type ProbeState = 'ok' | 'fail' | 'checking'
type RuntimeEngineId = 'forge' | 'comfyui'

/** `backends/comfyui_backend.analyze_workflow()` 결과를 프론트 이름으로 옮긴 것. */
type WorkflowInfo = GateWorkflowInfo

interface GateRuntimeEngine {
  engine: RuntimeEngineId
  name: string
  sourceMode: 'managed' | 'existing'
  installed: boolean
  running: boolean
  healthy: boolean
  busy: boolean
  portable: boolean
  port: number
  apiUrl: string
  installRoot: string
  message: string
}

const props = withDefaults(defineProps<{
  /** 게이트를 보일지. */
  open: boolean
  /** 초기 WebUI 주소. */
  webuiUrl: string
  /** 초기 ComfyUI 주소. */
  comfyUrl: string
  /** 초기 ComfyUI 워크플로 경로. */
  workflowPath: string
  /** 자동 감지 결과. 없으면 '확인 중'으로 본다(열자마자 probe 를 보내므로). */
  probe?: { webui?: ProbeState; comfy?: ProbeState }
  /** 워크플로 분석 결과. 경로가 있는데 없으면 아직 분석 전이다. */
  workflowInfo?: WorkflowInfo
  /** 연결 시도 중 — 버튼을 잠그고 진행을 보인다. */
  busy?: boolean
  /** 연결 실패 메시지. 빈 문자열이면 감춘다. */
  error?: string
  /** 시작 때는 false(닫을 수 없음), 설정에서 열면 true. */
  dismissible?: boolean
}>(), {
  busy: false,
  error: '',
  dismissible: false,
})

const emit = defineEmits<{
  probe: [payload: { webuiUrl: string; comfyUrl: string }]
  select: [payload: { type: 'webui' | 'comfyui' | 'skip'; url: string; workflowPath: string; allowOffline?: boolean }]
  'pick-workflow': []
  'open-diagnostics': []
  dismiss: []
}>()

// ── 입력값 ────────────────────────────────────────────────────────────────
const webuiUrlLocal = ref(props.webuiUrl)
const comfyUrlLocal = ref(props.comfyUrl)
const workflowPathLocal = ref(props.workflowPath)

watch(() => props.webuiUrl, (v) => { webuiUrlLocal.value = v })
watch(() => props.comfyUrl, (v) => { comfyUrlLocal.value = v })
watch(() => props.workflowPath, (v) => { workflowPathLocal.value = v })

const uid = useId()
const idTitle = `${uid}-title`
const idWebuiUrl = `${uid}-webui-url`
const idComfyUrl = `${uid}-comfy-url`
const idWorkflow = `${uid}-workflow`

const rootEl = ref<HTMLElement | null>(null)
const webuiInputEl = ref<HTMLInputElement | null>(null)

// ── 상태 문구 ─────────────────────────────────────────────────────────────
const STATUS_LABEL: Record<ProbeState, string> = {
  ok: '연결됨',
  fail: '응답 없음',
  checking: '확인 중',
}
const STATUS_TONE: Record<ProbeState, 'ok' | 'alert' | 'muted'> = {
  ok: 'ok',
  fail: 'alert',
  checking: 'muted',
}

function view(state: ProbeState | undefined) {
  const s: ProbeState = state ?? 'checking'
  return { label: STATUS_LABEL[s], tone: STATUS_TONE[s] }
}

const webui = computed(() => view(props.probe?.webui))
const comfy = computed(() => view(props.probe?.comfy))

// ── 워크플로 한 줄 (선택 항목 명확화) ──────────────────────────────────────
const workflowLine = computed<WorkflowLine | null>(() => {
  if (!workflowPathLocal.value.trim()) {
    return {
      tone: 'muted',
      text: '선택 항목 — 비워 두어도 Anima · MOSS · Krea2 · Qwen 내장 컴파일러로 바로 실행됩니다.',
    }
  }
  return describeWorkflowLine(workflowPathLocal.value, props.workflowInfo)
})

// ── 관리형 / 기존 설치 빠른 실행 상태 ─────────────────────────────────────
const runtimeEngines = reactive<Record<RuntimeEngineId, GateRuntimeEngine>>({
  forge: {
    engine: 'forge',
    name: 'Forge Neo',
    sourceMode: 'managed',
    installed: false,
    running: false,
    healthy: false,
    busy: false,
    portable: false,
    port: 17860,
    apiUrl: 'http://127.0.0.1:17860',
    installRoot: '',
    message: '',
  },
  comfyui: {
    engine: 'comfyui',
    name: 'ComfyUI',
    sourceMode: 'managed',
    installed: false,
    running: false,
    healthy: false,
    busy: false,
    portable: false,
    port: 18188,
    apiUrl: 'http://127.0.0.1:18188',
    installRoot: '',
    message: '',
  },
})

const runtimeList = computed(() => [runtimeEngines.forge, runtimeEngines.comfyui])
const runtimeLoaded = ref(false)
const runtimeLoading = ref(false)
const runtimeSupported = ref(false)
const runtimeCanExecute = ref(false)
const runtimeError = ref('')
const runtimeStatusText = ref('')
const anyRuntimeBusy = computed(() => runtimeList.value.some((e) => e.busy))

let unsubStudioRuntime: (() => void) | null = null

function normalizeEngineKey(raw: unknown): RuntimeEngineId | null {
  const value = String(raw || '').trim().toLowerCase()
  if (value === 'forge' || value === 'forge_neo' || value === 'forge-neo') return 'forge'
  if (value === 'comfyui' || value === 'comfy') return 'comfyui'
  return null
}

function applyEnginePatch(key: RuntimeEngineId, raw: any) {
  if (!raw || typeof raw !== 'object') return
  const target = runtimeEngines[key]
  if (typeof raw.name === 'string' && raw.name) target.name = raw.name
  if (raw.sourceMode === 'existing' || raw.sourceMode === 'managed') target.sourceMode = raw.sourceMode
  if (typeof raw.installed === 'boolean') target.installed = raw.installed
  if (typeof raw.running === 'boolean') target.running = raw.running
  if (typeof raw.healthy === 'boolean') target.healthy = raw.healthy
  if (typeof raw.busy === 'boolean') target.busy = raw.busy
  if (typeof raw.portable === 'boolean') target.portable = raw.portable
  if (typeof raw.port === 'number' && raw.port > 0) target.port = raw.port
  if (typeof raw.apiUrl === 'string' && raw.apiUrl) target.apiUrl = raw.apiUrl
  if (typeof raw.installRoot === 'string') target.installRoot = raw.installRoot
  else if (typeof raw.existingRoot === 'string') target.installRoot = raw.existingRoot
  if (typeof raw.message === 'string') target.message = raw.message
}

function applyRuntimeSnapshot(raw: any) {
  if (!raw || typeof raw !== 'object') return
  const snap = raw.snapshot && typeof raw.snapshot === 'object' ? raw.snapshot : raw
  const engines = snap.engines && typeof snap.engines === 'object' ? snap.engines : null
  if (engines) {
    for (const [k, v] of Object.entries(engines)) {
      const id = normalizeEngineKey((v as any)?.engine || k)
      if (id) applyEnginePatch(id, v)
    }
  }
  runtimeLoaded.value = true
}

function runtimeStateLabel(engine: GateRuntimeEngine): string {
  if (engine.busy) return '작업 중…'
  if (engine.running && engine.healthy) return '실행 중'
  if (engine.running) return '준비 중'
  if (engine.installed) return '설치됨 · 대기'
  return engine.sourceMode === 'existing' ? '경로 확인 필요' : '미설치'
}

function runtimeTone(engine: GateRuntimeEngine): 'ok' | 'alert' | 'muted' {
  if (engine.running && engine.healthy) return 'ok'
  if (!engine.installed && engine.sourceMode === 'existing') return 'alert'
  return 'muted'
}

function shortPath(path: string): string {
  const parts = String(path || '').replace(/\\/g, '/').split('/').filter(Boolean)
  if (parts.length <= 2) return path
  return `${parts[0]}/…/${parts[parts.length - 1]}`
}

async function loadRuntimeSnapshot() {
  runtimeLoading.value = true
  runtimeError.value = ''
  try {
    const studio = await getStudioClient()
    runtimeSupported.value = studio.supports('runtime.snapshot')
    runtimeCanExecute.value = studio.supports('runtime.execute')
    if (!runtimeSupported.value) {
      runtimeLoaded.value = true
      return
    }
    const reply = await studio.invoke('runtime.snapshot', {})
    applyRuntimeSnapshot(replyData(reply))
    if (!unsubStudioRuntime) {
      unsubStudioRuntime = studio.subscribe('runtime', (event) => {
        const data: any = event.data && typeof event.data === 'object' ? event.data : {}
        const engineId = normalizeEngineKey(data.engine)
        const eventType = String(event.type || '').toLowerCase()
        if (data.snapshot) applyRuntimeSnapshot(data.snapshot)
        if (engineId && ['accepted', 'started', 'progress'].includes(eventType)) {
          runtimeEngines[engineId].busy = true
        }
        const updateMsg = String(data.update?.message || data.result?.message || data.error?.message || '')
        if (updateMsg) {
          runtimeStatusText.value = updateMsg
          if (engineId) runtimeEngines[engineId].message = updateMsg
        }
        if (['completed', 'failed', 'error', 'cancelled', 'canceled'].includes(eventType)) {
          if (engineId) runtimeEngines[engineId].busy = false
          if (eventType === 'error' || eventType === 'failed') {
            runtimeError.value = updateMsg || '백엔드 실행에 실패했습니다.'
          } else {
            runtimeError.value = ''
            probeNow()
          }
          void refreshRuntimeSnapshotQuiet()
        }
      })
    }
  } catch {
    runtimeSupported.value = false
    runtimeCanExecute.value = false
    runtimeLoaded.value = true
  } finally {
    runtimeLoading.value = false
  }
}

async function refreshRuntimeSnapshotQuiet() {
  try {
    const studio = await getStudioClient()
    if (!studio.supports('runtime.snapshot')) return
    const reply = await studio.invoke('runtime.snapshot', {})
    applyRuntimeSnapshot(replyData(reply))
  } catch {}
}

async function runQuickAction(
  engineId: RuntimeEngineId,
  action: 'use' | 'stop',
  payload: Record<string, unknown> = {},
) {
  if (!runtimeCanExecute.value || anyRuntimeBusy.value || props.busy) return
  runtimeError.value = ''
  runtimeEngines[engineId].busy = true
  runtimeStatusText.value = `${runtimeEngines[engineId].name}: ${action === 'stop' ? '중지' : '실행 및 연결'} 요청 중…`
  try {
    const studio = await getStudioClient()
    const reply = await studio.invoke('runtime.execute', { engine: engineId, action, payload })
    const result: any = replyData(reply)
    if (result?.ok === false || result?.accepted === false) {
      throw new Error(result?.error || result?.message || '런타임 작업이 거부되었습니다.')
    }
    if (result?.message) runtimeStatusText.value = String(result.message)
  } catch (error) {
    runtimeEngines[engineId].busy = false
    runtimeError.value = error instanceof Error ? error.message : String(error)
  }
}

function detachRuntimeSubscription() {
  unsubStudioRuntime?.()
  unsubStudioRuntime = null
}

// ── 동작 ──────────────────────────────────────────────────────────────────
function probeNow() {
  emit('probe', { webuiUrl: webuiUrlLocal.value.trim(), comfyUrl: comfyUrlLocal.value.trim() })
}

function choose(type: 'webui' | 'comfyui') {
  if (props.busy) return
  const tone = type === 'webui' ? webui.value.tone : comfy.value.tone
  const payload: { type: 'webui' | 'comfyui'; url: string; workflowPath: string; allowOffline?: boolean } = {
    type,
    url: (type === 'webui' ? webuiUrlLocal.value : comfyUrlLocal.value).trim(),
    workflowPath: workflowPathLocal.value.trim(),
  }
  if (tone === 'alert') payload.allowOffline = true
  emit('select', payload)
}

function skipBackend() {
  if (props.busy) return
  emit('select', { type: 'skip', url: '', workflowPath: '' })
}

function onBackdrop() {
  if (props.dismissible) emit('dismiss')
}

function focusables(): HTMLElement[] {
  const root = rootEl.value
  if (!root) return []
  const selector = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])'
  return Array.from(root.querySelectorAll<HTMLElement>(selector))
    .filter((el) => el.offsetParent !== null)
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    e.preventDefault()
    e.stopPropagation()
    if (props.dismissible) emit('dismiss')
    return
  }
  if (e.key !== 'Tab') return
  const items = focusables()
  if (items.length === 0) return
  const first = items[0] as HTMLElement
  const last = items[items.length - 1] as HTMLElement
  const active = document.activeElement
  if (e.shiftKey && (active === first || !rootEl.value?.contains(active))) {
    e.preventDefault()
    last.focus()
  } else if (!e.shiftKey && active === last) {
    e.preventDefault()
    first.focus()
  }
}

watch(() => props.open, (isOpen) => {
  if (!isOpen) {
    detachRuntimeSubscription()
    return
  }
  probeNow()
  void loadRuntimeSnapshot()
  nextTick(() => { webuiInputEl.value?.focus() })
}, { immediate: true })

onUnmounted(() => {
  detachRuntimeSubscription()
})
</script>

<style scoped>
.gate {
  position: fixed;
  inset: 0;
  z-index: var(--z-gate);
  background: var(--bg-primary);
  overflow-y: auto;
}
.gate-scroll {
  min-height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--sp-6);
}

.gate-col {
  width: 100%;
  max-width: 780px;
  display: flex;
  flex-direction: column;
  gap: var(--sp-5);
}

.rule { height: 1px; background: var(--rule); }

/* ── 머리말 ── */
.gate-head { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--sp-4); }
.gate-head-text { display: flex; flex-direction: column; gap: var(--sp-1); }
.gate-title {
  font-size: var(--fs-title);
  font-weight: var(--fw-bold);
  color: var(--text-primary);
  letter-spacing: 0.125em;
}
.gate-sub { font-size: var(--fs-meta); color: var(--text-secondary); }

/* ── 실패 ── */
.gate-error {
  display: flex;
  align-items: baseline;
  gap: var(--sp-2);
  padding-left: var(--sp-3);
  border-left: 2px solid var(--state-alert);
}
.gate-error-tag {
  flex-shrink: 0;
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
  color: var(--state-alert-fg);
}
.gate-error-msg { font-size: var(--fs-meta); color: var(--text-primary); line-height: 1.5; }

/* ── 두 선택지 ── */
.gate-opts {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--sp-6);
  align-items: start;
}
.gate-opt + .gate-opt { border-left: 1px solid var(--rule); padding-left: var(--sp-6); }
.gate-opt { display: flex; flex-direction: column; gap: var(--sp-3); }

.opt-head { display: flex; align-items: baseline; justify-content: space-between; gap: var(--sp-2); }
.opt-name { font-size: var(--fs-body); font-weight: var(--fw-bold); color: var(--text-primary); }
.opt-status { font-size: var(--fs-meta); font-weight: var(--fw-medium); white-space: nowrap; }
.opt-status.is-ok { color: var(--state-ok-fg); }
.opt-status.is-alert { color: var(--state-alert-fg); }
.opt-status.is-muted { color: var(--text-muted); }
.opt-note { font-size: var(--fs-label); color: var(--text-muted); margin-top: calc(var(--sp-2) * -1); }

.opt-hint { font-size: var(--fs-label); color: var(--text-secondary); line-height: 1.5; }
.opt-wf { font-size: var(--fs-label); line-height: 1.5; word-break: break-word; }
.opt-wf.is-muted { color: var(--text-muted); }
.opt-wf.is-warn { color: var(--state-warn-fg); }
.opt-wf.is-alert { color: var(--state-alert-fg); }

/* ── 입력 ── */
.fld { display: flex; align-items: center; gap: var(--sp-2); }
.fld-label {
  flex: 0 0 54px;
  display: flex;
  flex-direction: column;
  font-size: var(--fs-label);
  font-weight: var(--fw-medium);
  color: var(--text-muted);
  line-height: 1.25;
}
.fld-opt {
  font-style: normal;
  font-size: var(--fs-label);
  color: var(--text-muted);
  opacity: 0.85;
}
.fld-input {
  flex: 1 1 auto;
  min-width: 0;
  padding: var(--sp-2) var(--sp-3);
  font-size: var(--fs-meta);
  background: var(--bg-input);
  border: 1px solid var(--border);
  border-radius: var(--radius-base);
  color: var(--text-primary);
}
.fld-input:focus { border-color: var(--accent); outline: none; background: var(--bg-input); }
.fld-input::placeholder { color: var(--text-muted); }

.fld-btn {
  flex: 0 0 auto;
  padding: var(--sp-2) var(--sp-3);
  background: var(--bg-button);
  border: 1px solid var(--border);
  border-radius: var(--radius-base);
  color: var(--text-secondary);
  font-size: var(--fs-label);
  font-weight: var(--fw-medium);
  cursor: pointer;
  white-space: nowrap;
  transition: var(--transition);
}
.fld-btn:hover:not(:disabled) { background: var(--bg-button-hover); color: var(--text-primary); border-color: var(--edge); }
.fld-btn:disabled { cursor: default; opacity: 0.5; }

/* ── 시작 버튼 ── */
.opt-go {
  margin-top: var(--sp-1);
  min-height: 40px;
  padding: 0 var(--sp-4);
  background: var(--bg-button);
  border: 1px solid var(--border);
  border-radius: var(--radius-base);
  color: var(--text-primary);
  font-size: var(--fs-body);
  font-weight: var(--fw-medium);
  cursor: pointer;
  transition: var(--transition);
}
.opt-go:hover:not(:disabled) { background: var(--bg-button-hover); border-color: var(--edge); }
.opt-go.ready {
  background: var(--accent-fill);
  border-color: var(--accent);
  color: var(--on-accent);
  font-weight: var(--fw-bold);
}
.opt-go.ready:hover:not(:disabled) { background: var(--accent-fill-hover); border-color: var(--accent-fill-hover); }
.opt-go:disabled { cursor: default; opacity: 0.55; }

/* ── 관리형 · 기존 설치 빠른 실행 ── */
.gate-runtime {
  display: flex;
  flex-direction: column;
  gap: var(--sp-3);
}
.rt-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--sp-3);
}
.rt-head-text {
  display: flex;
  flex-direction: column;
  gap: var(--sp-1);
}
.rt-title {
  font-size: var(--fs-body);
  font-weight: var(--fw-bold);
  color: var(--text-primary);
}
.rt-sub {
  font-size: var(--fs-label);
  color: var(--text-secondary);
  line-height: 1.45;
}
.rt-diag-btn {
  color: var(--accent);
  border-color: color-mix(in srgb, var(--accent) 45%, var(--border));
}
.rt-diag-btn:hover:not(:disabled) {
  border-color: var(--accent);
  color: var(--accent);
}
.rt-error {
  padding-left: var(--sp-3);
  border-left: 2px solid var(--state-alert);
  font-size: var(--fs-label);
  color: var(--state-alert-fg);
}
.rt-note {
  font-size: var(--fs-label);
  color: var(--text-muted);
}
.rt-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--sp-3);
}
.rt-card {
  display: flex;
  flex-direction: column;
  gap: var(--sp-2);
  padding: var(--sp-3);
  border-radius: var(--radius-base);
  background: var(--surface-card-bg, var(--bg-card));
  border: 1px solid var(--surface-glass-border, var(--border));
}
.rt-card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2);
}
.rt-card-names {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.rt-card-name {
  font-size: var(--fs-meta);
  font-weight: var(--fw-bold);
  color: var(--text-primary);
}
.rt-pill {
  padding: 2px 7px;
  border-radius: var(--radius-pill);
  border: 1px solid var(--border);
  background: var(--bg-button);
  color: var(--text-secondary);
  font-size: var(--fs-label);
  font-weight: var(--fw-medium);
}
.rt-state {
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
  white-space: nowrap;
}
.rt-state.is-ok { color: var(--state-ok-fg); }
.rt-state.is-alert { color: var(--state-alert-fg); }
.rt-state.is-muted { color: var(--text-muted); }
.rt-meta {
  font-size: var(--fs-label);
  color: var(--text-muted);
  font-family: var(--font-mono);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.rt-msg {
  font-size: var(--fs-label);
  color: var(--text-secondary);
  line-height: 1.4;
}
.rt-actions {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  margin-top: var(--sp-1);
}
.rt-btn {
  padding: 6px var(--sp-3);
  border-radius: var(--radius-base);
  border: 1px solid var(--border);
  background: var(--bg-button);
  color: var(--text-primary);
  font-size: var(--fs-label);
  font-weight: var(--fw-medium);
  cursor: pointer;
  transition: var(--transition);
}
.rt-btn:hover:not(:disabled) {
  background: var(--bg-button-hover);
  border-color: var(--edge);
}
.rt-btn.is-accent {
  background: var(--accent-fill);
  border-color: var(--accent);
  color: var(--on-accent);
  font-weight: var(--fw-bold);
}
.rt-btn.is-accent:hover:not(:disabled) {
  background: var(--accent-fill-hover);
  border-color: var(--accent-fill-hover);
}
.rt-btn:disabled {
  opacity: 0.5;
  cursor: default;
}
.rt-status {
  font-size: var(--fs-label);
  color: var(--text-secondary);
}

.gate-workflow-tools summary {
  cursor: pointer;
  font-size: var(--fs-meta);
  color: var(--text-secondary);
}

/* ── 꼬리말 ── */
.gate-foot { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-3); }
.gate-foot-actions { display: flex; align-items: center; gap: var(--sp-4); flex-wrap: wrap; }
.gate-error-skip { margin-left: auto; flex-shrink: 0; }
.gate-progress { font-size: var(--fs-label); color: var(--text-secondary); }

.btn-quiet {
  background: transparent;
  border: none;
  padding: var(--sp-1) 0;
  color: var(--text-muted);
  font-size: var(--fs-meta);
  cursor: pointer;
  transition: var(--transition);
}
.btn-quiet:hover:not(:disabled) { color: var(--text-primary); }
.btn-quiet:disabled { cursor: default; }

.gate-bar { height: 2px; background: var(--rule); overflow: hidden; }
.gate-bar span {
  display: block;
  width: 40%;
  height: 100%;
  background: var(--accent);
  animation: gate-slide 1.1s ease-in-out infinite;
}
@keyframes gate-slide {
  0% { transform: translateX(-100%); }
  100% { transform: translateX(250%); }
}
@media (prefers-reduced-motion: reduce) {
  .gate-bar span { animation: none; width: 100%; }
}

@media (max-width: 720px) {
  .gate-opts,
  .rt-grid { grid-template-columns: 1fr; }
  .gate-opt + .gate-opt {
    border-left: none;
    padding-left: 0;
    border-top: 1px solid var(--rule);
    padding-top: var(--sp-5);
  }
}
</style>
