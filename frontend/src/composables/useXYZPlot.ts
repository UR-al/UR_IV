import { computed, onActivated, onDeactivated, onMounted, onUnmounted, ref, watch } from 'vue'
import { getBackend, onBackendEvent } from '../bridge.js'
import { requestAction, useWidgetStore } from '../stores/widgetStore.js'
import { buildXYZCsv, acceptCapabilityEvent, type XYZAxisDefinition } from '../utils/xyzPlot'
import { emptyAxis, makeCells, makePlan, planPayload, project, recordResult, reflectQueue, restoreDraft,
  canRetry, type Experiment, type LabCell } from '../utils/xyzLab'
import { isWebMode } from '../utils/media.js'
import { useWorkspaceFamily } from './useWorkspaceFamily'

function identifier() {
  // LAN 웹 모드의 비보안 컨텍스트에서도 요청을 구별한다.
  return crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16)).join('-')
}
function decode(raw: string) {
  try { return JSON.parse(raw) } catch { return null }
}

export function useXYZPlot() {
  const { widgets } = useWidgetStore()
  const { activeFamily, recent, workspaceModel, backendKind } = useWorkspaceFamily()
  const managed = computed(() => recent.value !== null && activeFamily.value !== 'sdxl'
    && !(activeFamily.value === 'anima' && backendKind.value === 'webui'))
  const model = computed(() => String(managed.value ? workspaceModel.value || '자동 선택' : widgets.model_combo || ''))
  const definitions = ref<XYZAxisDefinition[]>([])
  const capabilityId = ref(''), backendId = ref(''), backendName = ref('')
  const loading = ref(false), submitting = ref(false), error = ref(''), notice = ref('')
  const notes = ref<string[]>([]), unsupported = ref<string[]>([])
  const drafts = ref([emptyAxis(), emptyAxis(), emptyAxis()])
  const plan = computed(() => makePlan(drafts.value, definitions.value))
  const run = ref<Experiment>()
  const layout = computed(() => run.value && project(run.value, plan.value))
  const completed = computed(() => run.value?.cells.filter(c => c.status === 'done') ?? [])
  const failures = computed(() => run.value?.cells.filter(canRetry) ?? [])
  const removed = computed(() => run.value?.cells.filter(c => c.status === 'removed').length ?? 0)
  const pending = computed(() => run.value?.cells.filter(c => c.status === 'pending' || c.status === 'running').length ?? 0)
  const canStart = computed(() => !!(capabilityId.value && !loading.value && !submitting.value && plan.value.count && !plan.value.error))
  const retrying = ref<number>()
  const queuePaused = ref(false)
  let queryId = '', ready = false, active = true, disposed = false
  let next: Experiment | undefined
  let queryTimer: ReturnType<typeof setTimeout> | undefined
  let plotTimer: ReturnType<typeof setTimeout> | undefined
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  const disconnects: Array<() => void> = []

  function refresh() {
    if (!ready || disposed) return
    clearTimeout(queryTimer)
    queryId = 'xyz-query-' + identifier()
    capabilityId.value = ''; error.value = ''; loading.value = true
    queryTimer = setTimeout(() => {
      loading.value = false; queryId = ''; error.value = '백엔드 응답이 지연되고 있습니다. 연결을 확인하고 새로고침하세요.'
    }, 50000)
    requestAction('get_xyz_capabilities', { requestId: queryId })
  }

  function receiveAxes(raw: string) {
    const event = decode(raw)
    if (!acceptCapabilityEvent(queryId, event)) return
    clearTimeout(queryTimer); loading.value = false; queryId = ''
    backendId.value = event.backendId ?? ''
    if (event.invalidated) {
      definitions.value = []; capabilityId.value = ''; backendName.value = ''
      notes.value = []; unsupported.value = []
      if (active) refresh()
      return
    }
    error.value = event.ok ? '' : event.error || '백엔드 기능을 읽지 못했습니다.'
    definitions.value = event.ok && Array.isArray(event.axes) ? event.axes : []
    capabilityId.value = event.ok ? event.capabilityId : ''
    backendName.value = event.backend === 'comfyui' ? 'ComfyUI' : event.backend === 'webui' ? 'Forge / WebUI' : ''
    notes.value = event.notes || []; unsupported.value = event.unsupported || []
    if (event.ok) drafts.value = drafts.value.map(d => definitions.value.some(a => a.id === d.id) ? d : emptyAxis())
  }

  function start() {
    if (!canStart.value || retrying.value != null) return
    const requestId = 'xyz-plot-' + identifier()
    next = { requestId, axes: plan.value.axes, backendId: backendId.value, model: model.value, family: activeFamily.value,
      prompt: String(widgets.total_prompt_display ?? ''), negative: String(widgets.neg_prompt_text ?? ''), cells: [] }
    submitting.value = true; notice.value = ''
    clearTimeout(plotTimer)
    plotTimer = setTimeout(() => {
      submitting.value = false
      notice.value = '대기열 등록 응답이 지연되고 있습니다. 대기열을 확인하세요.'
    }, 15000)
    requestAction('start_xyz_plot', { requestId, capabilityId: capabilityId.value, axes: planPayload(plan.value) })
  }

  function retry(cell: LabCell) {
    if (!run.value || !canRetry(cell) || retrying.value != null || submitting.value) return
    notice.value = ''; retrying.value = cell.index
    retryTimer = setTimeout(() => {
      retrying.value = undefined; notice.value = '재시도 응답이 지연됩니다. 대기열을 확인하세요.'
    }, 15000)
    requestAction('retry_xyz_cell', { requestId: run.value.requestId, index: cell.index, attempt: cell.attempt })
  }

  function receivePlot(raw: string) {
    const event = decode(raw)
    if (!event?.requestId) return
    if (next && event.requestId === next.requestId && event.type !== 'result' && event.type !== 'retry') {
      clearTimeout(plotTimer); submitting.value = false
      if (!event.ok) notice.value = event.error || 'XYZ 대기열 등록에 실패했습니다.'
      else {
        next.cells = makeCells(next.axes, event.itemIds)
        run.value = next
        queuePaused.value = false
        notice.value = ''
      }
      next = undefined
      return
    }
    if (!run.value || event.requestId !== run.value.requestId) return
    if (event.type === 'retry') {
      const cell = run.value.cells[event.index]
      if (!cell || cell.attempt !== event.attempt || !canRetry(cell)) return
      if (retrying.value === cell.index) { clearTimeout(retryTimer); retrying.value = undefined }
      if (!event.ok) notice.value = event.error || '재시도 등록에 실패했습니다.'
      else {
        cell.status = 'pending'; cell.error = ''; cell.attempt++; cell.itemId = event.itemId
        notice.value = ''
      }
    } else recordResult(run.value, event)
  }

  function exportCSV() {
    if (!completed.value.length) return
    const csv = buildXYZCsv(completed.value)
    if (!isWebMode()) {
      requestAction('export_xyz_csv', { csv })
      return
    }
    const blob = new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob), a = document.createElement('a')
    a.href = url
    a.download = 'xyz_plot_' + new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19) + '.csv'
    document.body.appendChild(a); a.click(); a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    requestAction('show_toast', { type: 'info', msg: 'CSV 다운로드 요청 (' + completed.value.length + '건)' })
  }

  function swap() { const [x, y, z] = drafts.value; drafts.value = [y, x, z] }
  function restore() { if (run.value) drafts.value = restoreDraft(run.value.axes) }

  onMounted(() => {
    disconnects.push(onBackendEvent('xyzCapabilitiesReceived', receiveAxes),
      onBackendEvent('xyzPlotEvent', receivePlot),
      onBackendEvent('queueUpdated', (raw: string) => {
        if (!run.value) return
        const state = decode(raw)
        if (!Array.isArray(state?.items)) return
        reflectQueue(run.value, state)
        queuePaused.value = !!state.paused || (!state.running && !state.automation && pending.value > 0)
      }))
    void getBackend().then(() => { ready = true; refresh() }).catch(() => { error.value = '백엔드 연결을 확인하세요.' })
  })
  watch(() => widgets.hires_options_group, () => { if (active) refresh() })
  onActivated(() => { active = true; if (ready) refresh() })
  onDeactivated(() => { active = false })
  onUnmounted(() => {
    disposed = true; clearTimeout(queryTimer); clearTimeout(plotTimer); clearTimeout(retryTimer)
    disconnects.forEach(disconnect => disconnect())
  })
  return { drafts, definitions, plan, model, managed, backendId, backendName, capabilityId, notes, unsupported,
    loading, submitting, error, notice, canStart, run, layout, completed, failures, removed, pending, queuePaused,
    retrying, refresh, start, retry, exportCSV, swap, restore }
}
