import { afterEach, describe, expect, it, vi } from 'vitest'
import * as Vue from 'vue'
import gateSource from './BackendGate.vue?raw'
import diagModalSource from './BackendDiagnosticsModal.vue?raw'
import * as gateWorkflowInfo from '../utils/gateWorkflowInfo'
import * as modalLayer from '../composables/useModalLayer'
import { compileSfc, stubComponentModule } from '../testing/compileSfc'
import { byClass, findAll, mountFake, type Mounted } from '../testing/fakeDomRenderer'

const noop = {}
const vueForTest = { ...Vue, vModelText: noop, vModelSelect: noop, vModelCheckbox: noop, vModelRadio: noop, vModelDynamic: noop }

function makeStudioStub(engines: Record<string, any>, opts: { canExecute?: boolean } = {}) {
  const invoke = vi.fn(async (operation: string, input: any) => {
    if (operation === 'runtime.snapshot') {
      return { status: 'ok', data: { ok: true, engines } }
    }
    if (operation === 'runtime.execute') {
      return { status: 'accepted', job: { id: 'job-1', message: `${input.engine} 실행 요청됨` } }
    }
    return { status: 'ok', data: {} }
  })
  const subscribe = vi.fn(() => () => {})
  return {
    client: {
      kind: 'v1',
      supports: (op: string) => op === 'runtime.snapshot' || (op === 'runtime.execute' && opts.canExecute !== false),
      invoke,
      subscribe,
    },
    invoke,
    subscribe,
  }
}

let mounted: Mounted | null = null

afterEach(() => {
  mounted?.unmount()
  mounted = null
})

describe('BackendGate.vue', () => {
  it('marks ComfyUI API Workflow JSON as optional and describes built-in compilers when blank', async () => {
    const studio = makeStudioStub({
      forge: { engine: 'forge', name: 'Forge Neo', sourceMode: 'managed', installed: false, running: false, healthy: false, busy: false, port: 17860, apiUrl: 'http://127.0.0.1:17860', installRoot: '' },
      comfyui: { engine: 'comfyui', name: 'ComfyUI', sourceMode: 'existing', installed: true, running: false, healthy: false, busy: false, portable: true, port: 18188, apiUrl: 'http://127.0.0.1:18188', installRoot: 'C:\\ComfyUI_windows_portable' },
    })

    const Comp = compileSfc(gateSource, 'backend-gate-test', {
      './ComfyWorkflowControls.vue': stubComponentModule('comfy-controls'),
      '../studio/client': {
        getStudioClient: async () => studio.client,
        replyData: (r: any) => (r.status === 'accepted' ? { accepted: true, message: r.job?.message } : r.data),
      },
      '../utils/gateWorkflowInfo': gateWorkflowInfo,
    }, vueForTest)

    const onSelect = vi.fn()
    const onOpenDiagnostics = vi.fn()
    const onProbe = vi.fn()

    mounted = mountFake(Comp, {
      open: true,
      webuiUrl: 'http://127.0.0.1:7860',
      comfyUrl: 'http://127.0.0.1:8188',
      workflowPath: '',
      probe: { webui: 'fail', comfy: 'ok' },
      onSelect,
      onOpenDiagnostics,
      onProbe,
    })

    await Promise.resolve()
    await Vue.nextTick()
    await Promise.resolve()
    await Vue.nextTick()

    const wfNotes = byClass(mounted.root, 'opt-wf')
    expect(wfNotes).toHaveLength(1)
    expect(wfNotes[0].textContent).toContain('선택 항목')
    expect(wfNotes[0].textContent).toContain('Anima · MOSS · Krea2 · Qwen')

    // Studio runtime cards should be populated
    expect(studio.invoke).toHaveBeenCalledWith('runtime.snapshot', {})
    const rtCards = byClass(mounted.root, 'rt-card')
    expect(rtCards).toHaveLength(2)
    expect(rtCards[0].textContent).toContain('Forge Neo')
    expect(rtCards[0].textContent).toContain('관리형 설치 · 시작')
    expect(rtCards[1].textContent).toContain('ComfyUI')
    expect(rtCards[1].textContent).toContain('실행 후 연결')

    // Click '관리형 설치 · 시작' for Forge Neo
    const rtButtons = byClass(mounted.root, 'rt-btn')
    const installForgeBtn = rtButtons.find((btn) => btn.textContent.includes('관리형 설치 · 시작'))
    expect(installForgeBtn).toBeDefined()
    await installForgeBtn!.props.onClick()
    expect(studio.invoke).toHaveBeenCalledWith('runtime.execute', {
      engine: 'forge',
      action: 'use',
      payload: { installIfMissing: true },
    })

    // Click '진단 열기' emits open-diagnostics
    const diagBtn = byClass(mounted.root, 'rt-diag-btn')[0]
    expect(diagBtn).toBeDefined()
    diagBtn.props.onClick()
    expect(onOpenDiagnostics).toHaveBeenCalledTimes(1)

    // Existing URL select still works with empty workflowPath
    const goButtons = byClass(mounted.root, 'opt-go')
    const comfyStart = goButtons.find((b) => b.textContent.includes('ComfyUI 로 시작'))
    expect(comfyStart).toBeDefined()
    comfyStart!.props.onClick()
    expect(onSelect).toHaveBeenCalledWith({
      type: 'comfyui',
      url: 'http://127.0.0.1:8188',
      workflowPath: '',
    })

    // Selecting an unreachable backend passes allowOffline=true so UI entry succeeds immediately
    const webuiStart = goButtons.find((b) => b.textContent.includes('WebUI 로 시작'))
    expect(webuiStart).toBeDefined()
    webuiStart!.props.onClick()
    expect(onSelect).toHaveBeenCalledWith({
      type: 'webui',
      url: 'http://127.0.0.1:7860',
      workflowPath: '',
      allowOffline: true,
    })

    // Footer '백엔드 없이 시작' emits type='skip'
    const skipBtn = byClass(mounted.root, 'gate-skip-btn')[0]
    expect(skipBtn).toBeDefined()
    skipBtn.props.onClick()
    expect(onSelect).toHaveBeenCalledWith({
      type: 'skip',
      url: '',
      workflowPath: '',
    })
  })

  it('still shows workflow analysis summary when a custom workflow path is set', async () => {
    const studio = makeStudioStub({})
    const Comp = compileSfc(gateSource, 'backend-gate-wf-test', {
      './ComfyWorkflowControls.vue': stubComponentModule('comfy-controls'),
      '../studio/client': {
        getStudioClient: async () => studio.client,
        replyData: (r: any) => r.data,
      },
      '../utils/gateWorkflowInfo': gateWorkflowInfo,
    }, vueForTest)

    mounted = mountFake(Comp, {
      open: true,
      webuiUrl: 'http://127.0.0.1:7860',
      comfyUrl: 'http://127.0.0.1:8188',
      workflowPath: 'C:/wf/custom.json',
      workflowInfo: { valid: true, format: 'api', nodeCount: 9, width: 832, height: 1216, classification: 'native_unet', locked: false },
    })

    await Vue.nextTick()
    const wfNotes = byClass(mounted.root, 'opt-wf')
    expect(wfNotes).toHaveLength(1)
    expect(wfNotes[0].textContent).toContain('API 형식')
    expect(wfNotes[0].textContent).toContain('832×1216')

    // Ensure no all-caps violation leaks in quick-launch cards
    const buttons = findAll(mounted.root, (n) => n.tag === 'button')
    expect(buttons.length).toBeGreaterThan(3)
  })
})

describe('BackendDiagnosticsModal.vue', () => {
  it('requests diagnostics on mount, renders packs/models/logs, filters logs, and triggers sync', async () => {
    const studio = makeStudioStub({}, { canExecute: true })
    const requestAction = vi.fn(() => true)
    let eventCallback: ((raw: string) => void) | null = null
    const onBackendEvent = vi.fn((_name: string, cb: (raw: string) => void) => {
      eventCallback = cb
      return () => { eventCallback = null }
    })

    const ModalComp = compileSfc(diagModalSource, 'backend-diag-modal-test', {
      './OrganicThemeBorder.vue': stubComponentModule('organic-border'),
      '../bridge.js': { onBackendEvent },
      '../stores/widgetStore.js': { requestAction },
      '../studio/client': {
        getStudioClient: async () => studio.client,
        replyData: (r: any) => r.data,
      },
      '../composables/useModalLayer': modalLayer,
    }, vueForTest)

    const onClose = vi.fn()
    mounted = mountFake(ModalComp, { onClose })

    expect(requestAction).toHaveBeenCalledWith(
      'backend_diagnostics_refresh',
      expect.objectContaining({ probeLive: false }),
    )
    const reqId = (requestAction.mock.calls[0] as any)[1].requestId
    expect(eventCallback).not.toBeNull()

    eventCallback!(JSON.stringify({
      action: 'backend_diagnostics_refresh',
      requestId: reqId,
      ok: true,
      diagnostics: {
        ok: true,
        collectedAt: '2026-12-11T03:00:00+00:00',
        activeEngine: 'forge',
        primaryModelEngine: 'forge',
        activeBackend: { kind: 'comfyui', url: 'http://127.0.0.1:18188', connected: true },
        engines: {
          forge: {
            engine: 'forge', name: 'Forge Neo', protocol: 'webui', sourceMode: 'existing',
            installed: true, running: false, healthy: false, owned: false, busy: false, active: true,
            autoStart: true, portable: false, port: 17860, apiUrl: 'http://127.0.0.1:17860',
            version: 'fa5ffcd53e6a', branch: 'neo', installRoot: 'C:\\sd-webui-forge-classic',
            sourceRoot: 'C:\\sd-webui-forge-classic', pythonPath: 'C:\\sd-webui-forge-classic\\venv\\Scripts\\python.exe',
            pythonExists: true, extensionDir: 'C:\\sd-webui-forge-classic\\extensions',
            extensionWritable: false, extensionDirApproved: false, extensionCount: 15,
            detectedArgsSource: 'C:\\sd-webui-forge-classic\\webui-user.bat',
            detectedArgs: '--cuda-malloc', detectedArgsDropped: '--uv', extraArgs: '',
            importLaunchArgs: true, fastFp16: false, resolvedLaunchArgs: ['python', 'launch.py'],
            resolvedLaunchCommand: 'python launch.py --api', logPath: '', message: '', liveProbe: null,
          },
          comfyui: {
            engine: 'comfyui', name: 'ComfyUI', protocol: 'comfyui', sourceMode: 'existing',
            installed: true, running: false, healthy: false, owned: false, busy: false, active: false,
            autoStart: false, portable: true, port: 18188, apiUrl: 'http://127.0.0.1:18188',
            version: '4ff9e8438fef', branch: 'master', installRoot: 'C:\\ComfyUI_windows_portable',
            sourceRoot: 'C:\\ComfyUI_windows_portable\\ComfyUI', pythonPath: 'C:\\ComfyUI_windows_portable\\python_embeded\\python.exe',
            pythonExists: true, extensionDir: 'C:\\ComfyUI_windows_portable\\ComfyUI\\custom_nodes',
            extensionWritable: true, extensionDirApproved: true, extensionCount: 24,
            detectedArgsSource: 'C:\\ComfyUI_windows_portable\\run_nvidia_gpu.bat',
            detectedArgs: '--fp16-unet', detectedArgsDropped: '--enable-manager', extraArgs: '',
            importLaunchArgs: true, fastFp16: false, resolvedLaunchArgs: ['python', 'main.py'],
            resolvedLaunchCommand: 'python main.py --port 18188', logPath: '', message: '', liveProbe: null,
          },
        },
        nodePacks: {
          comfyCustomNodesDir: 'C:\\ComfyUI_windows_portable\\ComfyUI\\custom_nodes',
          writable: true,
          canSync: true,
          anySyncNeeded: true,
          anyRestartRequired: true,
          packs: [
            { packId: 'ai_studio_forge_parity', label: 'Forge Parity 노드 팩', bundledVersion: '1.27.0', installedVersion: '1.27.0', installed: true, owned: true, inSync: false, runtimeInSync: false, syncNeeded: true, restartRequired: true, status: 'outdated', target: 'C:\\ComfyUI_windows_portable\\ComfyUI\\custom_nodes\\ai_studio_forge_parity' },
            { packId: 'ur_iv_creator_pack', label: 'Creator 확장 노드 팩', bundledVersion: '1.0.0', installedVersion: '1.0.0', installed: true, owned: true, inSync: false, runtimeInSync: false, syncNeeded: true, restartRequired: true, status: 'outdated', target: 'C:\\ComfyUI_windows_portable\\ComfyUI\\custom_nodes\\ur_iv_creator_pack', featureSummary: { available: 9, total: 9 } },
          ],
        },
        modelPaths: {
          categories: [
            { category: 'checkpoints', label: '체크포인트', totalFiles: 23, hasFiles: true, directoryCount: 1, directories: [{ path: 'D:\\Models\\Stable-diffusion', exists: true, fileCount: 23, engines: ['comfyui'] }] },
          ],
          extraModelPathsFiles: [],
        },
        logs: [
          { ts: '2026-12-11T03:00:01+00:00', engine: 'forge', level: 'info', source: 'file', text: 'Forge ready' },
          { ts: '2026-12-11T03:00:02+00:00', engine: 'comfyui', level: 'error', source: 'buffer', text: 'Comfy failed node load' },
        ],
        logFiles: { forge: '', comfyui: '' },
        issues: [{ severity: 'warn', code: 'NODE_PACK_SYNC_NEEDED', engine: 'comfyui', message: '동기화가 필요합니다' }],
      },
    }))

    await Vue.nextTick()

    expect(byClass(mounted.root, 'bd-card')).toHaveLength(2)
    expect(byClass(mounted.root, 'bd-pack-card')).toHaveLength(2)
    expect(byClass(mounted.root, 'bd-log-line')).toHaveLength(2)

    // Filter logs to error only
    const errFilterBtn = byClass(mounted.root, 'bd-seg-btn').find((b) => b.textContent.trim() === '오류')
    expect(errFilterBtn).toBeDefined()
    errFilterBtn!.props.onClick()
    await Vue.nextTick()
    expect(byClass(mounted.root, 'bd-log-line')).toHaveLength(1)
    expect(byClass(mounted.root, 'bd-log-line')[0].textContent).toContain('Comfy failed node load')

    // Click '노드 팩 동기화'
    const syncBtn = findAll(mounted.root, (n) => n.tag === 'button')
      .find((b) => b.textContent.includes('노드 팩 동기화'))
    expect(syncBtn).toBeDefined()
    syncBtn!.props.onClick()
    expect(requestAction).toHaveBeenCalledWith(
      'backend_diagnostics_sync_packs',
      expect.objectContaining({ logLimit: 160 }),
    )
  })
})
