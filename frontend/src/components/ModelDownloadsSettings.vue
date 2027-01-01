<template>
  <section class="model-downloads glass-card" aria-labelledby="model-downloads-title">
    <div class="section-heading">
      <div>
        <h2 id="model-downloads-title">기능별 모델 다운로드</h2>
        <p>공유 중인 모델은 다시 받지 않습니다. 파일 크기와 SHA-256 검증 후에만 설치를 완료합니다.</p>
      </div>
      <button type="button" :disabled="!connected || pending || state.busy" @click="refresh">상태 새로고침</button>
    </div>
    <p v-if="!connected" class="note status-banner" role="status">로컬 모델 설치는 데스크톱 앱에서만 사용할 수 있습니다. 앱 연결을 기다리는 중입니다.</p>
    <template v-else>
      <div class="pack-list">
        <label v-for="pack in state.packs" :key="pack.id" class="pack" :class="{ selected: selected.includes(pack.id) }">
          <input v-model="selected" type="checkbox" :value="pack.id" :disabled="state.busy || pending" />
          <span class="pack-content">
            <span class="pack-heading">
              <strong>{{ pack.label }}</strong>
              <span class="badge" :class="{ verified: pack.verified, ready: !pack.verified && pack.ready }">{{ pack.verified ? 'SHA 검증됨' : pack.ready ? '모델 발견' : `${pack.installedCount}/${pack.fileIds.length} 파일` }}</span>
            </span>
            <span>{{ pack.description }}</span>
            <small>{{ pack.requirements }}</small>
            <small v-if="pack.downloadable === false" class="error">{{ pack.blockedReason }}</small>
          </span>
        </label>
      </div>
      <div v-if="selectedFiles.length" class="selection-summary">
        <p>선택한 {{ selected.length }}개 기능 · 중복 제외 {{ selectedFiles.length }}개 파일 · 새 다운로드 최대 {{ formatBytes(downloadBytes) }}</p>
        <p class="note">아래 실제 경로에 저장합니다. 기존 파일은 덮어쓰지 않으며, 크기가 다른 기존 파일은 직접 확인해야 합니다. 모델 준비와 백엔드·확장 설치는 별개입니다.</p>
        <details open>
          <summary>파일별 저장 위치와 출처 확인</summary>
          <ul class="file-list">
            <li v-for="file in selectedFiles" :key="file.id">
              <div><strong>{{ file.label }}</strong> · {{ formatBytes(file.size) }} · {{ statusLabel(file.status) }}</div>
              <code>{{ file.path || file.blockedReason }}</code>
              <a :href="file.sourceUrl" target="_blank" rel="noopener noreferrer">원본 모델 정보</a>
            </li>
          </ul>
        </details>
      </div>
      <div class="download-actions">
        <button type="button" class="primary" :disabled="!selected.length || pending || state.busy || blockedSelection" @click="start">선택한 모델 다운로드 / 이어받기</button>
        <button type="button" :disabled="!selected.length || pending || state.busy" @click="verify">기존 파일 SHA-256 검증</button>
        <button v-if="state.busy" type="button" :disabled="state.state === 'canceling'" @click="cancel">{{ state.state === 'canceling' ? '취소 중…' : '다운로드 / 검증 취소' }}</button>
      </div>
      <div v-if="state.busy || state.state === 'complete'" class="progress-area">
        <progress :value="progress" max="100" aria-label="모델 준비 진행률" />
        <span>{{ progress.toFixed(1) }}% · {{ formatBytes(state.downloadedBytes) }} / {{ formatBytes(state.totalBytes) }}</span>
      </div>
      <p class="note" role="status" aria-live="polite">{{ pending ? '요청 확인 중…' : state.message }}</p>
      <p v-if="state.state === 'verifying'" class="note">큰 파일의 검증에는 시간이 걸립니다. 취소하면 기존 파일과 이어받기 파일을 보존합니다.</p>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { getBackend, onBackendEvent } from '../bridge.js'
import { requestAction } from '../stores/widgetStore.js'

interface ModelFile { id: string; label: string; size: number; path: string; status: string; sourceUrl: string; blockedReason?: string }
interface ModelPack { id: string; label: string; description: string; requirements: string; fileIds: string[]; ready: boolean; verified: boolean; installedCount: number; downloadable?: boolean; blockedReason?: string }
interface DownloadState { available: boolean; busy: boolean; state: string; message: string; error: string; actionError?: string; jobId: string; downloadedBytes: number; totalBytes: number; percent: number; files: ModelFile[]; packs: ModelPack[]; selectedPackIds?: string[]; revision?: number }
const state = ref<DownloadState>({ available: false, busy: false, state: 'idle', message: '', error: '', jobId: '', downloadedBytes: 0, totalBytes: 0, percent: 0, files: [], packs: [] })
const connected = ref(false)
const pending = ref(false)
const selected = ref<string[]>([])
const localError = ref('')
let restoredSelection = false
let disposed = false
let unsubscribe: (() => void) | undefined
let timeout: ReturnType<typeof setTimeout> | undefined
const selectedPacks = computed(() => state.value.packs.filter(pack => selected.value.includes(pack.id)))
const selectedFiles = computed(() => {
  const ids = new Set(selectedPacks.value.flatMap(pack => pack.fileIds))
  return state.value.files.filter(file => ids.has(file.id))
})
const downloadBytes = computed(() => selectedFiles.value.filter(file => file.status === 'missing').reduce((total, file) => total + file.size, 0))
const blockedSelection = computed(() => selectedPacks.value.some(pack => pack.downloadable === false))
const error = computed(() => localError.value || state.value.actionError || state.value.error)
const progress = computed(() => Math.min(100, Math.max(0, Number(state.value.percent) || 0)))
function formatBytes(bytes: number) {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  return `${Math.max(0, bytes || 0).toLocaleString()} B`
}
function statusLabel(status: string) {
  return ({ missing: '다운로드 필요', present: '기존 파일 · SHA 미검증', verified: 'SHA 검증됨', mismatch: '크기 불일치 · 기존 파일 보존', blocked: '확장 설치 필요', inaccessible: '경로 접근 불가' } as Record<string, string>)[status] || status
}
function send(action: 'model_download_status' | 'model_download_start' | 'model_download_verify' | 'model_download_cancel') {
  localError.value = ''
  pending.value = true
  clearTimeout(timeout)
  timeout = setTimeout(() => { pending.value = false; localError.value = '응답을 기다리고 있습니다. 연결을 확인한 뒤 상태를 새로고침하세요.' }, 30000)
  try { requestAction(action, { packIds: [...selected.value], jobId: state.value.jobId }) }
  catch { clearTimeout(timeout); pending.value = false; localError.value = '앱 연결이 끊어졌습니다.' }
}
function refresh() { send('model_download_status') }
function start() { send('model_download_start') }
function verify() { send('model_download_verify') }
function cancel() { send('model_download_cancel') }
onMounted(async () => {
  unsubscribe = onBackendEvent('modelDownloadEvent', (raw: string) => {
    let event: Partial<DownloadState>
    try { event = JSON.parse(raw) } catch { return }
    if (!event || (event.revision !== undefined && event.revision < (state.value.revision ?? 0))) return
    clearTimeout(timeout)
    pending.value = false
    localError.value = ''
    state.value = { ...state.value, ...event }
    if (!restoredSelection && event.packs) {
      selected.value = (event.selectedPackIds || []).filter(id => event.packs?.some(pack => pack.id === id))
      restoredSelection = true
    }
  })
  const backend = await getBackend()
  if (disposed) return
  connected.value = Boolean(backend?.modelDownloadEvent)
  if (connected.value) refresh()
})
onUnmounted(() => { disposed = true; clearTimeout(timeout); unsubscribe?.() })
</script>

<style scoped>
.model-downloads {
  margin-top: 0;
  padding: 22px 24px;
  border: 1px solid color-mix(in srgb, var(--border-strong) 45%, var(--border));
  border-radius: var(--radius-card);
  color: var(--text-primary);
  background: var(--bg-card);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
}
.section-heading {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 16px;
  padding-bottom: 12px;
  margin-bottom: 14px;
  border-bottom: 1px solid color-mix(in srgb, var(--border-strong) 34%, var(--rule));
}
.section-heading > div { min-width: 0; }
.pack-heading {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
h2 {
  font-size: var(--fs-title);
  font-weight: var(--fw-bold);
  color: var(--text-primary);
  margin: 0 0 4px;
}
p {
  line-height: 1.6;
  font-size: var(--fs-meta);
  margin: 8px 0;
  word-break: keep-all;
}
.section-heading p { margin: 0; color: var(--text-secondary); }
.note, small { color: var(--text-muted); }
.status-banner {
  margin: 0;
  padding: 11px 14px;
  border-radius: 10px;
  background: color-mix(in srgb, var(--bg-input) 82%, transparent);
  border: 1px solid color-mix(in srgb, var(--border-strong) 34%, var(--border));
  color: var(--text-secondary);
}
.pack-list {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 300px), 1fr));
  gap: 10px;
  margin: 14px 0 18px;
}
.pack {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 13px 14px;
  margin: 0;
  min-width: 0;
  white-space: normal;
  background: color-mix(in srgb, var(--bg-input) 82%, transparent);
  border: 1px solid color-mix(in srgb, var(--border-strong) 34%, var(--border));
  border-radius: 10px;
  cursor: pointer;
  transition: background 140ms ease, border-color 140ms ease, box-shadow 140ms ease;
}
.pack:hover {
  background: color-mix(in srgb, var(--bg-button) 80%, transparent);
  border-color: var(--edge);
}
.pack.selected {
  border-color: var(--accent);
  background: var(--accent-dim);
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--accent) 26%, transparent);
}
.pack input { margin-top: 3px; flex: 0 0 auto; accent-color: var(--accent); }
.pack-content {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 6px;
  flex: 1;
  min-width: 0;
  white-space: normal;
  overflow-wrap: break-word;
  word-break: keep-all;
  font-size: var(--fs-meta);
  color: var(--text-secondary);
  line-height: 1.5;
}
.pack-heading strong {
  color: var(--text-primary);
  font-size: var(--fs-body);
  font-weight: var(--fw-bold);
}
.badge {
  padding: 2px 8px;
  border-radius: var(--radius-pill);
  border: 1px solid color-mix(in srgb, var(--border-strong) 42%, var(--border));
  background: var(--bg-button);
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
  color: var(--text-muted);
  white-space: nowrap;
}
.badge.verified {
  border-color: color-mix(in srgb, var(--state-ok-fg) 40%, transparent);
  background: color-mix(in srgb, var(--state-ok-fg) 12%, transparent);
  color: var(--state-ok-fg);
}
.badge.ready {
  border-color: color-mix(in srgb, var(--state-info-fg) 40%, transparent);
  background: color-mix(in srgb, var(--state-info-fg) 12%, transparent);
  color: var(--state-info-fg);
}
small { font-size: var(--fs-label); line-height: 1.45; }
.selection-summary {
  padding: 14px 16px;
  border-radius: 10px;
  background: color-mix(in srgb, var(--bg-input) 82%, transparent);
  border: 1px solid color-mix(in srgb, var(--border-strong) 34%, var(--border));
}
.selection-summary > p:first-child { margin-top: 0; color: var(--text-primary); font-weight: var(--fw-bold); }
summary {
  cursor: pointer;
  font-size: var(--fs-meta);
  font-weight: var(--fw-bold);
  color: var(--text-primary);
  margin-top: 10px;
}
.file-list {
  list-style: none;
  padding: 0;
  margin: 12px 0 0;
  display: grid;
  gap: 10px;
  font-size: var(--fs-meta);
}
.file-list li {
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--bg-card);
  border: 1px solid var(--border);
}
code {
  display: block;
  white-space: normal;
  overflow-wrap: anywhere;
  font-family: var(--font-mono);
  font-size: var(--fs-label);
  color: var(--text-secondary);
  background: var(--bg-input);
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 4px 8px;
  margin: 6px 0;
}
a { color: var(--accent); font-weight: var(--fw-medium); }
.download-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 16px; }
button {
  flex-shrink: 0;
  min-height: 36px;
  border: 1px solid color-mix(in srgb, var(--border-strong) 45%, var(--border));
  border-radius: 9px;
  padding: 0 15px;
  background: var(--bg-button);
  color: var(--text-primary);
  cursor: pointer;
  font-size: var(--fs-meta);
  font-weight: var(--fw-bold);
  white-space: nowrap;
  transition: background 140ms ease, border-color 140ms ease;
}
button:hover:not(:disabled) { background: var(--bg-button-hover); border-color: var(--edge); }
button.primary {
  background: var(--accent-fill);
  color: var(--on-accent);
  border-color: var(--accent);
}
button.primary:hover:not(:disabled) { background: var(--accent-fill-hover); border-color: var(--accent); }
button:disabled, input:disabled { opacity: .5; cursor: not-allowed; }
button:focus-visible, input:focus-visible, summary:focus-visible, a:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.error { color: var(--state-alert-fg); overflow-wrap: anywhere; font-weight: var(--fw-medium); }
.progress-area {
  display: grid;
  gap: 6px;
  margin-top: 16px;
  padding: 12px 14px;
  border-radius: 10px;
  background: color-mix(in srgb, var(--bg-input) 82%, transparent);
  border: 1px solid color-mix(in srgb, var(--border-strong) 34%, var(--border));
  font-size: var(--fs-meta);
  font-variant-numeric: tabular-nums;
}
progress { width: 100%; height: 10px; accent-color: var(--accent); }
@media (max-width: 640px) {
  .section-heading { align-items: flex-start; flex-direction: column; }
  .model-downloads { padding: 16px; }
}
</style>
