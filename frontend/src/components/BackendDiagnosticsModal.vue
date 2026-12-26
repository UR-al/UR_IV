<template>
  <div class="bd-overlay" @mousedown.self="close">
    <div
      class="bd-modal"
      role="dialog"
      aria-modal="true"
      aria-label="백엔드 진단 및 런타임 로그"
    >
      <OrganicThemeBorder variant="panel" inset-mode="inside" :seed="211" />

      <header class="bd-header">
        <div class="bd-title-wrap">
          <h3>백엔드 진단 및 런타임 로그</h3>
          <span class="bd-sub">
            엔진 상태 · ComfyUI 노드 팩 동기화 · 모델 경로 · 실행 인자 및 로그를 한눈에 점검합니다
          </span>
        </div>
        <div class="bd-head-actions">
          <label class="bd-probe-check" title="체크하면 새로고침 시 로컬 HTTP health 응답도 함께 확인합니다">
            <input type="checkbox" v-model="probeLive" />
            <span>연결 확인 포함</span>
          </label>
          <button
            type="button"
            class="bd-btn"
            :disabled="loading"
            @click="refreshDiagnostics"
          >
            <Icon name="refresh" />
            <span>{{ loading ? '점검 중…' : '새로고침' }}</span>
          </button>
          <button
            type="button"
            class="bd-close"
            title="닫기"
            aria-label="백엔드 진단 닫기"
            @click="close"
          >
            <Icon name="close" />
          </button>
        </div>
      </header>

      <div v-if="bannerMessage" class="bd-banner" :class="`is-${bannerTone}`" role="status">
        <span class="bd-banner-text selectable">{{ bannerMessage }}</span>
        <button type="button" class="bd-banner-dismiss" aria-label="알림 닫기" @click="bannerMessage = ''">
          <Icon name="close" />
        </button>
      </div>

      <div class="bd-body">
        <div v-if="loading && !diagnostics" class="bd-empty">
          백엔드 상태를 읽는 중입니다…
        </div>
        <div v-else-if="loadError && !diagnostics" class="bd-empty is-error">
          <p class="selectable">{{ loadError }}</p>
          <button type="button" class="bd-btn" @click="refreshDiagnostics">다시 시도</button>
        </div>

        <template v-else-if="diagnostics">
          <!-- 점검 요약 경고 -->
          <section v-if="diagnostics.issues.length > 0" class="bd-issues" aria-label="진단 알림">
            <div
              v-for="(issue, idx) in diagnostics.issues"
              :key="`${issue.code}-${idx}`"
              class="bd-issue"
              :class="`is-${issue.severity}`"
            >
              <Icon name="alert" />
              <span class="bd-issue-text selectable">{{ issue.message }}</span>
            </div>
          </section>

          <!-- 1. 엔진 상태 카드 -->
          <section class="bd-section">
            <div class="bd-sec-head">
              <h4>엔진 상태</h4>
              <span v-if="activeBackendLine" class="bd-sec-meta">{{ activeBackendLine }}</span>
            </div>
            <div class="bd-engine-grid">
              <article
                v-for="engineKey in engineOrder"
                :key="engineKey"
                class="bd-card"
                :class="{ active: engineCard(engineKey)?.active }"
              >
                <template v-if="engineCard(engineKey)">
                  <div class="bd-card-top">
                    <div class="bd-card-name-row">
                      <strong class="bd-card-name">{{ engineCard(engineKey)!.name }}</strong>
                      <span class="bd-pill is-muted">
                        {{ engineCard(engineKey)!.sourceMode === 'existing' ? '기존 설치 연결' : '앱 관리형' }}
                      </span>
                      <span v-if="engineCard(engineKey)!.portable" class="bd-pill is-info">포터블</span>
                      <span v-if="engineCard(engineKey)!.active" class="bd-pill is-accent">활성</span>
                    </div>
                    <span class="bd-state-badge" :class="engineTone(engineCard(engineKey)!)">
                      <i class="bd-dot" aria-hidden="true"></i>
                      {{ engineStateLabel(engineCard(engineKey)!) }}
                    </span>
                  </div>

                  <dl class="bd-kv-list">
                    <div class="bd-kv">
                      <dt>주소 · 포트</dt>
                      <dd class="selectable">
                        {{ engineCard(engineKey)!.apiUrl || '—' }}
                        <span v-if="engineCard(engineKey)!.liveProbe" class="bd-probe-tag" :class="engineCard(engineKey)!.liveProbe!.reachable ? 'is-ok' : 'is-alert'">
                          {{ engineCard(engineKey)!.liveProbe!.reachable
                            ? `응답 ${engineCard(engineKey)!.liveProbe!.latencyMs}ms`
                            : '응답 없음' }}
                        </span>
                      </dd>
                    </div>
                    <div class="bd-kv">
                      <dt>버전 · 브랜치</dt>
                      <dd class="selectable">
                        {{ engineCard(engineKey)!.version || '미확인' }}
                        <span class="bd-muted-inline">({{ engineCard(engineKey)!.branch || '—' }})</span>
                      </dd>
                    </div>
                    <div class="bd-kv">
                      <dt>설치 경로</dt>
                      <dd class="bd-mono selectable" :title="engineCard(engineKey)!.installRoot">
                        {{ engineCard(engineKey)!.installRoot || '미설치' }}
                      </dd>
                    </div>
                    <div class="bd-kv">
                      <dt>확장 폴더</dt>
                      <dd class="selectable" :title="engineCard(engineKey)!.extensionDir">
                        <span class="bd-mono">{{ engineCard(engineKey)!.extensionDir || '—' }}</span>
                        <span class="bd-muted-inline">
                          · {{ engineCard(engineKey)!.extensionCount }}개
                          · {{ engineCard(engineKey)!.extensionWritable ? '쓰기 승인됨' : '읽기 전용' }}
                        </span>
                      </dd>
                    </div>
                  </dl>

                  <details v-if="engineCard(engineKey)!.resolvedLaunchCommand" class="bd-args-details">
                    <summary>실행 인자 미리보기</summary>
                    <div class="bd-args-box">
                      <code class="bd-args-code selectable">{{ engineCard(engineKey)!.resolvedLaunchCommand }}</code>
                      <div class="bd-args-meta">
                        <span v-if="engineCard(engineKey)!.detectedArgsSource" class="selectable">
                          배치 가져옴: <span class="bd-mono">{{ engineCard(engineKey)!.detectedArgsSource }}</span>
                        </span>
                        <span v-if="engineCard(engineKey)!.detectedArgsDropped" class="selectable">
                          앱 제어 제외: <span class="bd-mono">{{ engineCard(engineKey)!.detectedArgsDropped }}</span>
                        </span>
                        <button
                          type="button"
                          class="bd-mini-btn"
                          @click="copyText(engineCard(engineKey)!.resolvedLaunchCommand, `${engineCard(engineKey)!.name} 실행 인자를 복사했습니다`)"
                        >
                          <Icon name="clipboard" /> 복사
                        </button>
                      </div>
                    </div>
                  </details>

                  <div v-if="studioCanExecute" class="bd-card-actions">
                    <button
                      v-if="!engineCard(engineKey)!.installed && engineCard(engineKey)!.sourceMode === 'managed'"
                      type="button"
                      class="bd-btn is-primary"
                      :disabled="runtimeActionBusy || engineCard(engineKey)!.busy"
                      @click="runEngineAction(engineKey, 'install')"
                    >
                      설치
                    </button>
                    <button
                      v-else-if="engineCard(engineKey)!.installed && !engineCard(engineKey)!.running"
                      type="button"
                      class="bd-btn is-primary"
                      :disabled="runtimeActionBusy || engineCard(engineKey)!.busy"
                      @click="runEngineAction(engineKey, 'use', { installIfMissing: false })"
                    >
                      실행 후 연결
                    </button>
                    <button
                      v-if="engineCard(engineKey)!.running"
                      type="button"
                      class="bd-btn"
                      :disabled="runtimeActionBusy || engineCard(engineKey)!.busy"
                      @click="runEngineAction(engineKey, 'stop')"
                    >
                      중지
                    </button>
                  </div>
                </template>
              </article>
            </div>
          </section>

          <!-- 2. ComfyUI 커스텀 노드 팩 동기화 -->
          <section class="bd-section">
            <div class="bd-sec-head">
              <div>
                <h4>ComfyUI 커스텀 노드 팩</h4>
                <span
                  class="bd-sec-meta selectable"
                  :class="{ 'bd-mono': Boolean(diagnostics.nodePacks.comfyCustomNodesDir) }"
                  :title="diagnostics.nodePacks.comfyCustomNodesDir"
                >
                  {{ diagnostics.nodePacks.comfyCustomNodesDir || 'ComfyUI 확장 폴더 미지정' }}
                </span>
              </div>
              <button
                type="button"
                class="bd-btn"
                :class="{ 'is-primary': diagnostics.nodePacks.anySyncNeeded }"
                :disabled="syncingPacks || !diagnostics.nodePacks.canSync"
                :title="diagnostics.nodePacks.canSync
                  ? '번들 노드 팩 두 종을 ComfyUI custom_nodes 에 원자적으로 동기화합니다'
                  : 'ComfyUI 확장 폴더 쓰기가 승인되어야 동기화할 수 있습니다'"
                @click="syncNodePacks"
              >
                <Icon name="package" />
                <span>{{ syncingPacks ? '동기화 중…' : '노드 팩 동기화' }}</span>
              </button>
            </div>

            <div class="bd-pack-grid">
              <div v-for="pack in diagnostics.nodePacks.packs" :key="pack.packId" class="bd-pack-card">
                <div class="bd-pack-top">
                  <div>
                    <strong class="bd-pack-title">{{ pack.label }}</strong>
                    <span class="bd-pack-id selectable">{{ pack.packId }}</span>
                  </div>
                  <span class="bd-pill" :class="packStatusClass(pack.status)">
                    {{ packStatusLabel(pack.status) }}
                  </span>
                </div>
                <div class="bd-pack-meta">
                  <span>번들 버전 {{ pack.bundledVersion || '—' }}</span>
                  <span>·</span>
                  <span>설치 버전 {{ pack.installedVersion || '미설치' }}</span>
                  <template v-if="pack.featureSummary && pack.featureSummary.total > 0">
                    <span>·</span>
                    <span>기능 {{ pack.featureSummary.available }}/{{ pack.featureSummary.total }}</span>
                  </template>
                  <template v-if="pack.restartRequired">
                    <span>·</span>
                    <span class="bd-warn-text">재시작 필요</span>
                  </template>
                </div>
                <div v-if="pack.error" class="bd-pack-err selectable">{{ pack.error }}</div>
              </div>
            </div>
          </section>

          <!-- 3. 모델 경로 체크리스트 -->
          <section class="bd-section">
            <div class="bd-sec-head">
              <h4>모델 경로 체크리스트</h4>
              <span class="bd-sec-meta">
                메인 모델 기준: {{ diagnostics.primaryModelEngine === 'comfyui' ? 'ComfyUI' : 'Forge Neo' }}
              </span>
            </div>
            <div class="bd-model-grid">
              <details
                v-for="cat in diagnostics.modelPaths.categories"
                :key="cat.category"
                class="bd-model-item"
                :class="{ 'is-empty': !cat.hasFiles }"
              >
                <summary class="bd-model-summary">
                  <span class="bd-model-name">{{ cat.label }}</span>
                  <span class="bd-model-count" :class="cat.hasFiles ? 'is-ok' : 'is-muted'">
                    {{ cat.hasFiles ? `${cat.totalFiles}개` : '파일 없음' }}
                    <span class="bd-muted-inline">({{ cat.directoryCount }}곳)</span>
                  </span>
                </summary>
                <div class="bd-model-dirs">
                  <div v-if="cat.directories.length === 0" class="bd-model-dir-empty">
                    연결된 폴더가 없습니다
                  </div>
                  <div v-for="dir in cat.directories" :key="dir.path" class="bd-model-dir">
                    <span class="bd-dir-dot" :class="dir.exists ? 'is-ok' : 'is-alert'" aria-hidden="true"></span>
                    <span class="bd-mono bd-dir-path selectable" :title="dir.path">{{ dir.path }}</span>
                    <span class="bd-dir-meta">
                      {{ dir.exists ? `${dir.fileCount}${dir.truncated ? '+' : ''}개` : '폴더 없음' }}
                    </span>
                    <span v-for="eng in dir.engines" :key="eng" class="bd-pill is-muted">
                      {{ eng === 'comfyui' ? 'ComfyUI' : 'Forge' }}
                    </span>
                  </div>
                </div>
              </details>
            </div>
            <div v-if="diagnostics.modelPaths.extraModelPathsFiles.length > 0" class="bd-yaml-row">
              <div
                v-for="yf in diagnostics.modelPaths.extraModelPathsFiles"
                :key="yf.kind"
                class="bd-yaml-chip"
              >
                <span class="bd-dir-dot" :class="yf.exists ? 'is-ok' : 'is-muted'" aria-hidden="true"></span>
                <span class="bd-yaml-label">{{ yf.label }}</span>
                <span class="bd-mono bd-yaml-path selectable" :title="yf.path">{{ yf.exists ? yf.path : '미생성' }}</span>
              </div>
            </div>
          </section>

          <!-- 4. 런타임 로그 뷰어 -->
          <section class="bd-section">
            <div class="bd-sec-head bd-log-head">
              <h4>런타임 로그</h4>
              <div class="bd-log-controls">
                <div class="bd-seg" role="group" aria-label="엔진 필터">
                  <button
                    v-for="opt in engineFilterOptions"
                    :key="opt.id"
                    type="button"
                    class="bd-seg-btn"
                    :class="{ active: logEngineFilter === opt.id }"
                    @click="logEngineFilter = opt.id"
                  >
                    {{ opt.label }}
                  </button>
                </div>
                <div class="bd-seg" role="group" aria-label="수준 필터">
                  <button
                    v-for="opt in levelFilterOptions"
                    :key="opt.id"
                    type="button"
                    class="bd-seg-btn"
                    :class="{ active: logLevelFilter === opt.id }"
                    @click="logLevelFilter = opt.id"
                  >
                    {{ opt.label }}
                  </button>
                </div>
                <input
                  v-model="logQuery"
                  type="text"
                  class="bd-log-search"
                  placeholder="로그 검색…"
                  aria-label="로그 키워드 검색"
                />
                <button
                  type="button"
                  class="bd-mini-btn"
                  :disabled="filteredLogs.length === 0"
                  @click="copyFilteredLogs"
                >
                  <Icon name="clipboard" />
                  <span>{{ copiedLogs ? '복사됨' : '복사' }}</span>
                </button>
              </div>
            </div>

            <div class="bd-log-box selectable" role="log" aria-live="polite">
              <div v-if="filteredLogs.length === 0" class="bd-log-empty">
                표시할 런타임 로그가 없습니다.
              </div>
              <div
                v-for="(entry, idx) in filteredLogs"
                :key="`${entry.ts}-${entry.engine}-${idx}`"
                class="bd-log-line"
                :class="`is-${entry.level}`"
              >
                <span class="bd-log-ts">{{ shortTime(entry.ts) }}</span>
                <span class="bd-log-eng">{{ entry.engine === 'comfyui' ? 'ComfyUI' : entry.engine === 'forge' ? 'Forge' : '시스템' }}</span>
                <span class="bd-log-text">{{ entry.text }}</span>
              </div>
            </div>
          </section>
        </template>
      </div>

      <footer class="bd-footer">
        <span class="bd-foot-meta">
          <template v-if="diagnostics?.collectedAt">
            최근 점검: {{ shortTime(diagnostics.collectedAt) }}
          </template>
          <template v-else>
            읽기 전용 진단 · 실행 중인 GPU 작업에 영향을 주지 않습니다
          </template>
        </span>
        <button type="button" class="bd-btn" @click="close">닫기</button>
      </footer>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import OrganicThemeBorder from './OrganicThemeBorder.vue'
import { onBackendEvent } from '../bridge.js'
import { requestAction } from '../stores/widgetStore.js'
import { getStudioClient, replyData } from '../studio/client'
import { useModalLayer } from '../composables/useModalLayer'
import type { ActionName, BackendEvent } from '../types/bridge'

interface EngineLiveProbe {
  reachable: boolean
  latencyMs: number
  error?: string
}

interface EngineDiagnostic {
  engine: 'forge' | 'comfyui'
  name: string
  protocol: string
  sourceMode: 'managed' | 'existing' | string
  installed: boolean
  running: boolean
  healthy: boolean
  owned: boolean
  busy: boolean
  active: boolean
  autoStart: boolean
  portable: boolean
  port: number
  apiUrl: string
  version: string
  branch: string
  installRoot: string
  sourceRoot: string
  pythonPath: string
  pythonExists: boolean
  extensionDir: string
  extensionWritable: boolean
  extensionDirApproved: boolean
  extensionCount: number
  detectedArgsSource: string
  detectedArgs: string
  detectedArgsDropped: string
  extraArgs: string
  importLaunchArgs: boolean
  fastFp16: boolean
  resolvedLaunchArgs: string[]
  resolvedLaunchCommand: string
  logPath: string
  message: string
  liveProbe: EngineLiveProbe | null
}

interface NodePackEntry {
  packId: string
  label: string
  bundledVersion: string
  installedVersion: string | null
  installed: boolean
  owned: boolean
  inSync: boolean
  runtimeInSync: boolean
  syncNeeded: boolean
  restartRequired: boolean
  status: string
  target: string | null
  featureSummary?: { available: number; total: number }
  error?: string
}

interface ModelDirEntry {
  path: string
  exists: boolean
  fileCount: number
  truncated?: boolean
  engines: string[]
}

interface ModelCategoryEntry {
  category: string
  label: string
  totalFiles: number
  hasFiles: boolean
  directoryCount: number
  directories: ModelDirEntry[]
}

interface ExtraModelPathsFileEntry {
  engine: string
  kind: string
  label: string
  path: string
  exists: boolean
}

interface LogEntry {
  ts: string
  engine: string
  level: 'info' | 'warn' | 'error' | string
  source: string
  text: string
}

interface DiagnosticIssue {
  severity: 'info' | 'warn' | 'error' | string
  code: string
  engine: string
  message: string
}

interface DiagnosticsReport {
  ok: boolean
  collectedAt: string
  activeEngine: string
  primaryModelEngine: string
  activeBackend: { kind: string; url: string; connected: boolean | null }
  engines: Record<string, EngineDiagnostic>
  nodePacks: {
    comfyCustomNodesDir: string
    writable: boolean
    canSync: boolean
    anySyncNeeded: boolean
    anyRestartRequired: boolean
    packs: NodePackEntry[]
  }
  modelPaths: {
    categories: ModelCategoryEntry[]
    extraModelPathsFiles: ExtraModelPathsFileEntry[]
  }
  logs: LogEntry[]
  logFiles: Record<string, string>
  issues: DiagnosticIssue[]
}

interface DiagnosticsEventPayload {
  action?: string
  requestId?: string
  ok?: boolean
  changed?: boolean
  restartRequired?: boolean
  message?: string
  error?: string
  diagnostics?: DiagnosticsReport
}

const emit = defineEmits<{ close: [] }>()

function close() {
  emit('close')
}

useModalLayer()

const engineOrder: Array<'forge' | 'comfyui'> = ['forge', 'comfyui']
const engineFilterOptions = [
  { id: 'all', label: '전체' },
  { id: 'forge', label: 'Forge' },
  { id: 'comfyui', label: 'ComfyUI' },
] as const
const levelFilterOptions = [
  { id: 'all', label: '전체' },
  { id: 'error', label: '오류' },
  { id: 'warn', label: '경고' },
] as const

const diagnostics = ref<DiagnosticsReport | null>(null)
const loading = ref(false)
const syncingPacks = ref(false)
const runtimeActionBusy = ref(false)
const loadError = ref('')
const bannerMessage = ref('')
const bannerTone = ref<'info' | 'ok' | 'warn' | 'alert'>('info')
const probeLive = ref(false)
const studioCanExecute = ref(false)

const logEngineFilter = ref<'all' | 'forge' | 'comfyui'>('all')
const logLevelFilter = ref<'all' | 'error' | 'warn'>('all')
const logQuery = ref('')
const copiedLogs = ref(false)

let currentRequestId = ''
let requestSeq = 0
let unsubEvent: (() => void) | null = null
let unsubStudio: (() => void) | null = null
let copyTimer: ReturnType<typeof setTimeout> | null = null
let refreshTimer: ReturnType<typeof setTimeout> | null = null

function nextRequestId(prefix: string): string {
  requestSeq += 1
  return `${prefix}-${Date.now().toString(36)}-${requestSeq}`
}

function engineCard(key: 'forge' | 'comfyui'): EngineDiagnostic | null {
  return diagnostics.value?.engines?.[key] ?? null
}

const activeBackendLine = computed(() => {
  const active = diagnostics.value?.activeBackend
  if (!active || (!active.kind && !active.url)) return ''
  const kindLabel = active.kind === 'comfyui' ? 'ComfyUI' : active.kind === 'webui' ? 'WebUI' : active.kind
  const stateLabel = active.connected === true ? '연결됨' : active.connected === false ? '응답 없음' : '확인 전'
  return `현재 앱 연결: ${kindLabel} · ${active.url || '—'} · ${stateLabel}`
})

function engineStateLabel(engine: EngineDiagnostic): string {
  if (engine.busy) return '작업 중'
  if (engine.running && engine.healthy) return '실행 중'
  if (engine.running) return '시작 중'
  if (engine.installed) return '설치됨 · 대기'
  return engine.sourceMode === 'existing' ? '경로 확인 필요' : '미설치'
}

function engineTone(engine: EngineDiagnostic): string {
  if (engine.busy) return 'is-info'
  if (engine.running && engine.healthy) return 'is-ok'
  if (engine.running) return 'is-warn'
  if (!engine.installed && engine.sourceMode === 'existing') return 'is-alert'
  return 'is-muted'
}

function packStatusLabel(status: string): string {
  switch (status) {
    case 'up_to_date': return '최신 동기화'
    case 'outdated': return '동기화 필요'
    case 'tampered': return '복구 필요'
    case 'missing': return '미설치'
    case 'unowned_conflict': return '이름 충돌'
    case 'no_comfy_root': return '폴더 없음'
    default: return '확인 필요'
  }
}

function packStatusClass(status: string): string {
  if (status === 'up_to_date') return 'is-ok'
  if (status === 'outdated' || status === 'tampered' || status === 'missing') return 'is-warn'
  if (status === 'unowned_conflict' || status === 'error') return 'is-alert'
  return 'is-muted'
}

function shortTime(iso: string): string {
  if (!iso) return '—'
  const tIdx = iso.indexOf('T')
  if (tIdx >= 0) {
    const timePart = iso.slice(tIdx + 1).replace(/([+-]\d\d:\d\d|Z)$/, '')
    return timePart.slice(0, 8)
  }
  return iso.slice(0, 19)
}

const filteredLogs = computed(() => {
  const list = diagnostics.value?.logs ?? []
  const query = logQuery.value.trim().toLowerCase()
  return list.filter((entry) => {
    if (logEngineFilter.value !== 'all' && entry.engine !== logEngineFilter.value) return false
    if (logLevelFilter.value === 'error' && entry.level !== 'error') return false
    if (logLevelFilter.value === 'warn' && entry.level !== 'warn' && entry.level !== 'error') return false
    if (query && !entry.text.toLowerCase().includes(query)) return false
    return true
  })
})

function setBanner(tone: 'info' | 'ok' | 'warn' | 'alert', message: string) {
  bannerTone.value = tone
  bannerMessage.value = message
}

function refreshDiagnostics() {
  loading.value = true
  loadError.value = ''
  const reqId = nextRequestId('diag')
  currentRequestId = reqId
  const sent = requestAction('backend_diagnostics_refresh' as ActionName, {
    requestId: reqId,
    probeLive: probeLive.value,
    logLimit: 160,
  } as any)
  if (!sent) {
    loading.value = false
    if (!diagnostics.value) {
      loadError.value = '백엔드 브리지에 연결되지 않아 진단 정보를 불러올 수 없습니다.'
    }
  }
}

function syncNodePacks() {
  if (syncingPacks.value) return
  syncingPacks.value = true
  const reqId = nextRequestId('sync')
  currentRequestId = reqId
  setBanner('info', 'ComfyUI 번들 노드 팩 동기화를 요청했습니다…')
  const sent = requestAction('backend_diagnostics_sync_packs' as ActionName, {
    requestId: reqId,
    logLimit: 160,
  } as any)
  if (!sent) {
    syncingPacks.value = false
    setBanner('alert', '백엔드 브리지에 연결되지 않아 동기화를 실행할 수 없습니다.')
  }
}

async function runEngineAction(
  engine: 'forge' | 'comfyui',
  action: 'install' | 'use' | 'stop',
  payload: Record<string, unknown> = {},
) {
  if (runtimeActionBusy.value) return
  runtimeActionBusy.value = true
  try {
    const studio = await getStudioClient()
    if (!studio.supports('runtime.execute')) {
      setBanner('warn', '현재 환경에서는 런타임 제어 작업을 실행할 수 없습니다.')
      return
    }
    const reply = await studio.invoke('runtime.execute', { engine, action, payload })
    const data: any = replyData(reply)
    setBanner('info', String(data?.message || `${engine === 'comfyui' ? 'ComfyUI' : 'Forge Neo'} 작업을 요청했습니다.`))
    refreshTimer = setTimeout(() => refreshDiagnostics(), 350)
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    setBanner('alert', msg || '런타임 작업을 실행하지 못했습니다.')
  } finally {
    runtimeActionBusy.value = false
  }
}

async function copyText(text: string, feedback: string) {
  if (!text) return
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
    } else {
      const el = document.createElement('textarea')
      el.value = text
      el.style.position = 'fixed'
      el.style.opacity = '0'
      document.body.appendChild(el)
      el.select()
      document.execCommand('copy')
      document.body.removeChild(el)
    }
    setBanner('ok', feedback)
  } catch {
    setBanner('warn', '클립보드에 복사하지 못했습니다. 텍스트를 직접 선택해 복사해 주세요.')
  }
}

async function copyFilteredLogs() {
  const lines = filteredLogs.value
    .map((entry) => `[${shortTime(entry.ts)}] [${entry.engine}] ${entry.text}`)
    .join('\n')
  if (!lines) return
  await copyText(lines, `로그 ${filteredLogs.value.length}줄을 클립보드에 복사했습니다.`)
  copiedLogs.value = true
  if (copyTimer) clearTimeout(copyTimer)
  copyTimer = setTimeout(() => { copiedLogs.value = false }, 1800)
}

function onDiagnosticsEvent(raw: string) {
  try {
    const payload = JSON.parse(raw || '{}') as DiagnosticsEventPayload
    if (payload.requestId && currentRequestId && payload.requestId !== currentRequestId) return
    if (payload.action === 'backend_diagnostics_sync_packs') {
      syncingPacks.value = false
      if (payload.diagnostics) diagnostics.value = payload.diagnostics
      if (payload.ok) {
        setBanner(
          payload.restartRequired ? 'warn' : 'ok',
          payload.message || 'ComfyUI 노드 팩 동기화를 완료했습니다.',
        )
      } else {
        setBanner('alert', payload.error || '노드 팩 동기화에 실패했습니다.')
      }
      return
    }
    loading.value = false
    if (payload.ok && payload.diagnostics) {
      diagnostics.value = payload.diagnostics
      loadError.value = ''
    } else {
      loadError.value = payload.error || '진단 정보를 불러오지 못했습니다.'
    }
  } catch {
    loading.value = false
    syncingPacks.value = false
    loadError.value = '진단 응답을 해석하지 못했습니다.'
  }
}

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    e.preventDefault()
    e.stopPropagation()
    close()
  }
}

onMounted(async () => {
  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', onKey, true)
  }
  unsubEvent = onBackendEvent('backendDiagnosticsResult' as BackendEvent, onDiagnosticsEvent)
  refreshDiagnostics()
  try {
    const studio = await getStudioClient()
    studioCanExecute.value = studio.supports('runtime.execute')
    unsubStudio = studio.subscribe('runtime', (event) => {
      if (['completed', 'failed', 'error'].includes(String(event.type || '').toLowerCase())) {
        refreshDiagnostics()
      }
    })
  } catch {
    studioCanExecute.value = false
  }
})

onUnmounted(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('keydown', onKey, true)
  }
  unsubEvent?.()
  unsubEvent = null
  unsubStudio?.()
  unsubStudio = null
  if (copyTimer) { clearTimeout(copyTimer); copyTimer = null }
  if (refreshTimer) { clearTimeout(refreshTimer); refreshTimer = null }
})
</script>

<style scoped>
.bd-overlay {
  position: fixed;
  inset: 0;
  z-index: calc(var(--z-gate, 4000) + 100);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--sp-4);
  background: color-mix(in srgb, var(--bg-primary) 72%, transparent);
  backdrop-filter: blur(6px);
  -webkit-backdrop-filter: blur(6px);
}

.bd-modal {
  position: relative;
  width: min(1040px, 95vw);
  max-height: min(860px, 92vh);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-radius: var(--radius-card);
  background: var(--surface-panel-bg, var(--bg-secondary));
  border: 1px solid var(--surface-glass-border, var(--border-strong));
  backdrop-filter: blur(18px) saturate(1.14);
  -webkit-backdrop-filter: blur(18px) saturate(1.14);
  box-shadow: var(--surface-card-shadow, 0 20px 56px color-mix(in srgb, var(--bg-primary) 62%, transparent));
}

.bd-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-3);
  padding: var(--sp-4) var(--sp-5);
  border-bottom: 1px solid var(--rule);
  flex-shrink: 0;
}
.bd-title-wrap {
  display: flex;
  flex-direction: column;
  gap: var(--sp-1);
  min-width: 0;
}
.bd-title-wrap h3 {
  font-size: var(--fs-title);
  font-weight: var(--fw-bold);
  color: var(--text-primary);
}
.bd-sub {
  font-size: var(--fs-label);
  color: var(--text-muted);
}
.bd-head-actions {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  flex-shrink: 0;
}
.bd-probe-check {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fs-label);
  color: var(--text-secondary);
  cursor: pointer;
  padding: 0 var(--sp-2);
}
.bd-probe-check input {
  width: 14px;
  height: 14px;
}

.bd-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 6px var(--sp-3);
  background: var(--bg-button);
  border: 1px solid var(--border);
  border-radius: var(--radius-base);
  color: var(--text-primary);
  font-size: var(--fs-meta);
  font-weight: var(--fw-medium);
  cursor: pointer;
  white-space: nowrap;
  transition: var(--transition);
}
.bd-btn:hover:not(:disabled) {
  background: var(--bg-button-hover);
  border-color: var(--edge);
}
.bd-btn.is-primary {
  background: var(--accent-fill);
  border-color: var(--accent);
  color: var(--on-accent);
  font-weight: var(--fw-bold);
}
.bd-btn.is-primary:hover:not(:disabled) {
  background: var(--accent-fill-hover);
  border-color: var(--accent-fill-hover);
}
.bd-btn:disabled {
  opacity: 0.5;
  cursor: default;
}

.bd-close {
  width: 30px;
  height: 30px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--bg-button);
  border: 1px solid var(--border);
  border-radius: var(--radius-base);
  color: var(--text-secondary);
  cursor: pointer;
  transition: var(--transition);
}
.bd-close:hover {
  color: var(--text-primary);
  border-color: var(--edge);
}

.bd-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2);
  padding: var(--sp-2) var(--sp-5);
  border-bottom: 1px solid var(--rule);
  font-size: var(--fs-meta);
  background: var(--bg-card);
  color: var(--text-primary);
}
.bd-banner.is-ok { color: var(--state-ok-fg); border-left: 3px solid var(--state-ok); }
.bd-banner.is-warn { color: var(--state-warn-fg); border-left: 3px solid var(--state-warn); }
.bd-banner.is-alert { color: var(--state-alert-fg); border-left: 3px solid var(--state-alert); }
.bd-banner.is-info { color: var(--state-info-fg); border-left: 3px solid var(--state-info); }
.bd-banner-text { min-width: 0; line-height: 1.45; }
.bd-banner-dismiss {
  background: transparent;
  border: none;
  color: inherit;
  cursor: pointer;
  padding: 2px;
  flex-shrink: 0;
}

.bd-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: var(--sp-4) var(--sp-5);
  display: flex;
  flex-direction: column;
  gap: var(--sp-5);
}

.bd-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--sp-3);
  padding: var(--sp-6);
  color: var(--text-muted);
  font-size: var(--fs-body);
}
.bd-empty.is-error { color: var(--state-alert-fg); }

.bd-issues {
  display: flex;
  flex-direction: column;
  gap: var(--sp-2);
}
.bd-issue {
  display: flex;
  align-items: flex-start;
  gap: var(--sp-2);
  padding: var(--sp-2) var(--sp-3);
  border-radius: var(--radius-base);
  border: 1px solid var(--border);
  background: var(--surface-card-bg, var(--bg-card));
  font-size: var(--fs-meta);
  line-height: 1.45;
}
.bd-issue.is-warn {
  color: var(--state-warn-fg);
  border-color: color-mix(in srgb, var(--state-warn) 50%, var(--border));
}
.bd-issue.is-error {
  color: var(--state-alert-fg);
  border-color: color-mix(in srgb, var(--state-alert) 55%, var(--border));
}
.bd-issue-text { min-width: 0; }

.bd-section {
  display: flex;
  flex-direction: column;
  gap: var(--sp-3);
}
.bd-sec-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-3);
  flex-wrap: wrap;
}
.bd-sec-head h4 {
  font-size: var(--fs-body);
  font-weight: var(--fw-bold);
  color: var(--text-primary);
}
.bd-sec-meta {
  font-size: var(--fs-label);
  color: var(--text-muted);
}

.bd-engine-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--sp-3);
}

.bd-card {
  display: flex;
  flex-direction: column;
  gap: var(--sp-3);
  padding: var(--sp-3) var(--sp-4);
  border-radius: var(--radius-base);
  background: var(--surface-card-bg, var(--bg-card));
  border: 1px solid var(--surface-glass-border, var(--border));
}
.bd-card.active {
  border-color: color-mix(in srgb, var(--accent) 55%, var(--border));
}

.bd-card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2);
}
.bd-card-name-row {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  min-width: 0;
}
.bd-card-name {
  font-size: var(--fs-body);
  font-weight: var(--fw-bold);
  color: var(--text-primary);
}

.bd-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: var(--radius-pill);
  font-size: var(--fs-label);
  font-weight: var(--fw-medium);
  border: 1px solid var(--border);
  background: var(--bg-button);
  color: var(--text-secondary);
  white-space: nowrap;
}
.bd-pill.is-ok {
  color: var(--state-ok-fg);
  border-color: color-mix(in srgb, var(--state-ok) 55%, var(--border));
  background: color-mix(in srgb, var(--state-ok) 14%, var(--bg-button));
}
.bd-pill.is-warn {
  color: var(--state-warn-fg);
  border-color: color-mix(in srgb, var(--state-warn) 55%, var(--border));
  background: color-mix(in srgb, var(--state-warn) 14%, var(--bg-button));
}
.bd-pill.is-alert {
  color: var(--state-alert-fg);
  border-color: color-mix(in srgb, var(--state-alert) 55%, var(--border));
  background: color-mix(in srgb, var(--state-alert) 14%, var(--bg-button));
}
.bd-pill.is-info {
  color: var(--state-info-fg);
  border-color: color-mix(in srgb, var(--state-info) 55%, var(--border));
}
.bd-pill.is-accent {
  color: var(--accent);
  border-color: color-mix(in srgb, var(--accent) 55%, var(--border));
  background: var(--accent-dim);
}

.bd-state-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
  white-space: nowrap;
  color: var(--text-muted);
}
.bd-state-badge.is-ok { color: var(--state-ok-fg); }
.bd-state-badge.is-warn { color: var(--state-warn-fg); }
.bd-state-badge.is-alert { color: var(--state-alert-fg); }
.bd-state-badge.is-info { color: var(--state-info-fg); }
.bd-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
  flex-shrink: 0;
}

.bd-kv-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.bd-kv {
  display: grid;
  grid-template-columns: 82px minmax(0, 1fr);
  gap: var(--sp-2);
  align-items: baseline;
  font-size: var(--fs-label);
}
.bd-kv dt {
  color: var(--text-muted);
  font-weight: var(--fw-medium);
}
.bd-kv dd {
  color: var(--text-primary);
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bd-mono {
  font-family: var(--font-mono);
}
.bd-muted-inline {
  color: var(--text-muted);
  margin-left: 4px;
}
.bd-probe-tag {
  margin-left: 6px;
  font-weight: var(--fw-bold);
}
.bd-probe-tag.is-ok { color: var(--state-ok-fg); }
.bd-probe-tag.is-alert { color: var(--state-alert-fg); }

.bd-args-details {
  border-top: 1px solid var(--rule);
  padding-top: var(--sp-2);
}
.bd-args-details summary {
  cursor: pointer;
  font-size: var(--fs-label);
  font-weight: var(--fw-medium);
  color: var(--text-secondary);
}
.bd-args-box {
  margin-top: var(--sp-2);
  display: flex;
  flex-direction: column;
  gap: var(--sp-2);
  padding: var(--sp-2);
  border-radius: var(--radius-base);
  background: var(--bg-input);
  border: 1px solid var(--border);
}
.bd-args-code {
  font-family: var(--font-mono);
  font-size: var(--fs-label);
  color: var(--text-secondary);
  line-height: 1.5;
  word-break: break-all;
  white-space: pre-wrap;
}
.bd-args-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2);
  flex-wrap: wrap;
  font-size: var(--fs-label);
  color: var(--text-muted);
}

.bd-card-actions {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  padding-top: var(--sp-1);
}

.bd-pack-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--sp-3);
}
.bd-pack-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: var(--sp-3);
  border-radius: var(--radius-base);
  background: var(--surface-card-bg, var(--bg-card));
  border: 1px solid var(--surface-glass-border, var(--border));
}
.bd-pack-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--sp-2);
}
.bd-pack-title {
  display: block;
  font-size: var(--fs-meta);
  font-weight: var(--fw-bold);
  color: var(--text-primary);
}
.bd-pack-id {
  display: block;
  font-family: var(--font-mono);
  font-size: var(--fs-label);
  color: var(--text-muted);
}
.bd-pack-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  font-size: var(--fs-label);
  color: var(--text-secondary);
}
.bd-warn-text {
  color: var(--state-warn-fg);
  font-weight: var(--fw-bold);
}
.bd-pack-err {
  font-size: var(--fs-label);
  color: var(--state-alert-fg);
}

.bd-model-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--sp-2);
}
.bd-model-item {
  border-radius: var(--radius-base);
  background: var(--surface-card-bg, var(--bg-card));
  border: 1px solid var(--surface-glass-border, var(--border));
  padding: var(--sp-2) var(--sp-3);
}
.bd-model-item.is-empty {
  border-style: dashed;
}
.bd-model-summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2);
  cursor: pointer;
  list-style: none;
  font-size: var(--fs-meta);
}
.bd-model-name {
  font-weight: var(--fw-medium);
  color: var(--text-primary);
}
.bd-model-count {
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
}
.bd-model-count.is-ok { color: var(--state-ok-fg); }
.bd-model-count.is-muted { color: var(--text-muted); }

.bd-model-dirs {
  margin-top: var(--sp-2);
  padding-top: var(--sp-2);
  border-top: 1px solid var(--rule);
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.bd-model-dir {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fs-label);
  min-width: 0;
}
.bd-model-dir-empty {
  font-size: var(--fs-label);
  color: var(--text-muted);
}
.bd-dir-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex-shrink: 0;
  background: var(--text-muted);
}
.bd-dir-dot.is-ok { background: var(--state-ok-fg); }
.bd-dir-dot.is-alert { background: var(--state-alert-fg); }
.bd-dir-path {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-secondary);
}
.bd-dir-meta {
  color: var(--text-primary);
  font-weight: var(--fw-medium);
  white-space: nowrap;
}

.bd-yaml-row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--sp-2);
}
.bd-yaml-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px var(--sp-2);
  border-radius: var(--radius-base);
  background: var(--bg-button);
  border: 1px solid var(--border);
  font-size: var(--fs-label);
  max-width: 100%;
}
.bd-yaml-label {
  color: var(--text-primary);
  font-weight: var(--fw-medium);
  white-space: nowrap;
}
.bd-yaml-path {
  color: var(--text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 340px;
}

.bd-log-head {
  align-items: center;
}
.bd-log-controls {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  flex-wrap: wrap;
}
.bd-seg {
  display: inline-flex;
  border-radius: var(--radius-base);
  border: 1px solid var(--border);
  background: var(--bg-input);
  overflow: hidden;
}
.bd-seg-btn {
  padding: 4px 9px;
  background: transparent;
  border: none;
  color: var(--text-secondary);
  font-size: var(--fs-label);
  font-weight: var(--fw-medium);
  cursor: pointer;
  transition: var(--transition);
}
.bd-seg-btn.active {
  background: var(--accent-fill);
  color: var(--on-accent);
  font-weight: var(--fw-bold);
}
.bd-log-search {
  width: 170px;
  padding: 5px var(--sp-2);
  font-size: var(--fs-label);
  background: var(--bg-input);
  border: 1px solid var(--border);
  border-radius: var(--radius-base);
  color: var(--text-primary);
}
.bd-log-search:focus {
  outline: none;
  border-color: var(--accent);
}

.bd-mini-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 9px;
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
.bd-mini-btn:hover:not(:disabled) {
  background: var(--bg-button-hover);
  color: var(--text-primary);
  border-color: var(--edge);
}
.bd-mini-btn:disabled {
  opacity: 0.45;
  cursor: default;
}

.bd-log-box {
  max-height: 240px;
  min-height: 110px;
  overflow-y: auto;
  padding: var(--sp-2) var(--sp-3);
  border-radius: var(--radius-base);
  background: var(--bg-input);
  border: 1px solid var(--border);
  font-family: var(--font-mono);
  font-size: var(--fs-label);
  line-height: 1.55;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.bd-log-empty {
  color: var(--text-muted);
  padding: var(--sp-3);
  text-align: center;
}
.bd-log-line {
  display: grid;
  grid-template-columns: 60px 62px minmax(0, 1fr);
  gap: var(--sp-2);
  color: var(--text-secondary);
}
.bd-log-line.is-warn { color: var(--state-warn-fg); }
.bd-log-line.is-error { color: var(--state-alert-fg); }
.bd-log-ts { color: var(--text-muted); font-family: var(--font-mono); }
.bd-log-eng { color: var(--text-primary); font-weight: var(--fw-medium); }
.bd-log-text { word-break: break-word; white-space: pre-wrap; font-family: var(--font-mono); }

.bd-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-3);
  padding: var(--sp-3) var(--sp-5);
  border-top: 1px solid var(--rule);
  flex-shrink: 0;
}
.bd-foot-meta {
  font-size: var(--fs-label);
  color: var(--text-muted);
}

@media (max-width: 780px) {
  .bd-engine-grid,
  .bd-pack-grid,
  .bd-model-grid {
    grid-template-columns: 1fr;
  }
}
</style>
