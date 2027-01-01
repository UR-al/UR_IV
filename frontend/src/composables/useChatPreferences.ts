import { computed, ref, watch } from 'vue'
import { getBackend, onBackendEvent } from '../bridge.js'
import { requestAction } from '../stores/widgetStore.js'
import type { ChatProviderStatusEvent } from '../types/bridge'
import { resolveInstalledModel } from '../utils/ollamaPrefs'
import {
  CHAT_PROVIDERS, CHAT_SYSTEM_PRESETS, allowedModesForPreset, normalizeModelPresets, normalizePresetScope,
  normalizeTagger, providerInfo, resolveEffectiveSystemPrompt, resolveModeForPreset, thinkingValue,
  validChatBaseUrl, type ChatModelInfo, type ChatModelPresetFamily, type ChatModelPresetMap,
  type ChatPresetScope, type ChatProvider, type ChatTagger,
} from '../utils/chatSettings'
import { EXTRACTION_FAMILIES, IMAGE_FAMILIES, type GenerationRequest } from '../utils/chatGeneration'
import { PROMPT_JSON_SCHEMA, parseChatSchema } from '../utils/chatStructuredOutput'
import { createSchemaAutosave } from './useSchemaAutosave'
import { createRefCountedSingleton } from '../utils/refCountedSingleton'

/**
 * 대화 설정 — 공급자별 연결 · 모델 · 기본 태거 · 지침 · 추론 · 생성 옵션 · JSON 스키마.
 *
 * views/ChatView.vue 에서 **위치만 옮겼다**. 대화 탭과 우하단 도크의 작은 대화 패널
 * (components/dock/ChatMiniPanel.vue)이 같은 설정으로 보내야 해서다 — 패널이 먼저 열려도
 * (대화 탭을 한 번도 안 열어도) 같은 값을 읽는다. 상태는 쓰는 곳이 있는 동안만 산다
 * (utils/refCountedSingleton) — 대화 탭은 keep-alive 라 한 번 열면 계속 산다.
 * 설정 화면(지침 프리셋 선택 · 스키마 예제 확인 같은 표시 상태)은 ChatView 에 남았다.
 */

export interface ChatOptions { temperature: number; numPredict: number; numCtx: number }
export const DEFAULT_CHAT_OPTIONS: ChatOptions = { temperature: 0.7, numPredict: -1, numCtx: 8192 }
export const PREDICT_CHOICES = [512, 1024, 2048, 4096, 8192, 16384]
export const CTX_CHOICES = [4096, 8192, 16384, 32768, 65536, 131072]
const DEFAULT_SYSTEM = CHAT_SYSTEM_PRESETS[0].prompt
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8)

function loadChatOptions(): ChatOptions {
  const o = { ...DEFAULT_CHAT_OPTIONS }
  try {
    const raw = JSON.parse(localStorage.getItem('chatOptions.v1') || 'null')
    if (raw && typeof raw === 'object') {
      // 목록에 없는 값(구버전·손으로 고친 것)은 select 가 빈칸으로 보인다 — 기본값으로 되돌린다
      if (typeof raw.temperature === 'number' && raw.temperature >= 0 && raw.temperature <= 2) o.temperature = raw.temperature
      if (raw.numPredict === -1 || PREDICT_CHOICES.includes(raw.numPredict)) o.numPredict = raw.numPredict
      if (raw.numCtx === 0 || CTX_CHOICES.includes(raw.numCtx)) o.numCtx = raw.numCtx
    }
  } catch {}
  return o
}

// Keep the two existing settings shared with Ollama assist and older chat installs.
function connectionKeys(id: ChatProvider) {
  const prefix = id === 'ollama' ? 'ollama' : id === 'lmstudio' ? 'chatLmStudio' : 'chat.' + id + '.'
  return { model: prefix + 'Model', url: prefix + 'Url' }
}
function desktopTransport() {
  const host = window as Window & { qt?: { webChannelTransport?: unknown }; __AISTUDIO_WS_PORT__?: unknown; __AISTUDIO_WS_URL__?: unknown }
  return !!host.qt?.webChannelTransport && !host.__AISTUDIO_WS_PORT__ && !host.__AISTUDIO_WS_URL__
}
function readConnection(id: ChatProvider) {
  const keys = connectionKeys(id)
  const info = providerInfo(id)
  const baseUrl = info.cloud && !desktopTransport() ? null : localStorage.getItem(keys.url)
  return { model: localStorage.getItem(keys.model) || '',
    baseUrl: validChatBaseUrl(baseUrl) ? baseUrl : info.defaultUrl }
}

function loadModelPresets(): ChatModelPresetMap {
  try {
    return normalizeModelPresets(JSON.parse(localStorage.getItem('chatModelPresets.v1') || 'null'))
  } catch {
    return {}
  }
}

function createChatPreferences() {
  const defaultTagger = ref(normalizeTagger(localStorage.getItem('chatDefaultTagger')))
  const presetEnabled = ref(localStorage.getItem('chatPresetEnabled') !== '0')
  const activePresetScope = ref<ChatPresetScope>(normalizePresetScope(localStorage.getItem('chatPresetScope')))
  const modelPresets = ref<ChatModelPresetMap>(loadModelPresets())
  const lastModeBeforePresetOff = ref<GenerationRequest['mode']>('auto')

  const activeModelLock = computed<ChatModelPresetFamily | null>(() =>
    presetEnabled.value && activePresetScope.value !== 'default' ? activePresetScope.value : null,
  )
  const allowedComposerModes = computed(() => allowedModesForPreset(presetEnabled.value, activePresetScope.value))
  const isModeAllowed = (mode: GenerationRequest['mode']) => allowedComposerModes.value.includes(mode)
  const availableImageFamilies = computed(() =>
    activeModelLock.value ? IMAGE_FAMILIES.filter(f => f.id === activeModelLock.value) : IMAGE_FAMILIES,
  )
  const availableExtractionFamilies = computed(() =>
    activeModelLock.value ? EXTRACTION_FAMILIES.filter(f => f.id === activeModelLock.value) : EXTRACTION_FAMILIES,
  )
  const canUseCurrentImageFamily = computed(() => !activeModelLock.value)

  const initialMode: GenerationRequest['mode'] = !presetEnabled.value
    ? 'chat'
    : resolveModeForPreset('auto', true, activePresetScope.value)
  const initialFamily: GenerationRequest['family'] = presetEnabled.value && activePresetScope.value !== 'default'
    ? activePresetScope.value
    : 'current'
  const generationRequest = ref<GenerationRequest>({ mode: initialMode, family: initialFamily, duration: 5, denoise: 0.65,
    extractMode: defaultTagger.value === 'vlm' ? 'detailed' : 'fast', tagger: defaultTagger.value })
  const selectedTagger = computed({
    get: () => generationRequest.value.tagger ?? defaultTagger.value,
    set: (tagger: ChatTagger) => {
      generationRequest.value.tagger = tagger
      generationRequest.value.extractMode = tagger === 'vlm' ? 'detailed' : 'fast'
    },
  })
  function syncGenerationToPresetScope(preferredMode: GenerationRequest['mode']) {
    const request = generationRequest.value
    const nextMode = resolveModeForPreset(preferredMode, presetEnabled.value, activePresetScope.value)
    request.mode = nextMode
    if (activeModelLock.value) {
      request.family = activeModelLock.value
      return
    }
    if (nextMode === 'extract_prompt' && !EXTRACTION_FAMILIES.some(f => f.id === request.family)) request.family = 'anima'
    else if (nextMode === 'video') request.family = 'h3'
    else if (nextMode !== 'extract_prompt' && request.family === 'h3') request.family = 'current'
  }
  const composerMode = computed({
    get: () => generationRequest.value.mode,
    set: (mode: GenerationRequest['mode']) => {
      syncGenerationToPresetScope(mode)
    },
  })
  const models = ref<string[]>([])
  const provider = ref<ChatProvider>(providerInfo(localStorage.getItem('chatProvider')).id)
  const connection = readConnection(provider.value)
  const model = ref(connection.model)
  const url = ref(connection.baseUrl)
  const isCloudProvider = computed(() => providerInfo(provider.value).cloud)
  const canManageKeys = desktopTransport()
  const keyConfigured = ref(false)
  const keyMasked = ref('')
  const keyError = ref('')
  const keyPending = ref(false)
  let keyRequestId = ''
  let keyMutation = false
  let keyTimer: ReturnType<typeof setTimeout> | undefined
  function newKeyRequest(mutation: boolean) {
    keyRequestId = uid()
    keyMutation = mutation
    keyPending.value = true
    keyError.value = ''
    clearTimeout(keyTimer)
    keyTimer = setTimeout(() => {
      keyPending.value = false
      keyError.value = '키 저장소 응답이 없습니다. 연결을 확인하세요.'
    }, 12000)
    return { id: keyRequestId, provider: provider.value }
  }
  function requestKeyStatus() {
    clearTimeout(keyTimer)
    keyRequestId = ''
    keyConfigured.value = false
    keyMasked.value = ''
    keyError.value = ''
    keyPending.value = false
    if (isCloudProvider.value && canManageKeys) requestAction('chat_get_provider_status', newKeyRequest(false))
  }
  function saveApiKey(raw: string) {
    if (!isCloudProvider.value || !canManageKeys || !raw.trim() || keyPending.value) return
    requestAction('chat_save_api_key', { ...newKeyRequest(true), key: raw.trim() })
  }
  function deleteApiKey() {
    if (!isCloudProvider.value || !canManageKeys || keyPending.value) return
    requestAction('chat_delete_api_key', newKeyRequest(true))
  }
  function onKeyStatus(raw: string) {
    try {
      const result: ChatProviderStatusEvent = JSON.parse(raw)
      if (!keyRequestId || result.id !== keyRequestId || result.provider !== provider.value) return
      clearTimeout(keyTimer)
      keyRequestId = ''
      keyPending.value = false
      if (!result.ok) { keyError.value = result.error || '키 저장소에 접근할 수 없습니다'; return }
      keyError.value = ''
      keyConfigured.value = result.configured === true
      keyMasked.value = keyConfigured.value && typeof result.masked === 'string' ? result.masked : ''
      if (keyMutation) requestModels()
    } catch { /* ignore malformed or stale replies */ }
  }
  const modelsError = ref('')
  const modelsLoading = ref(false)
  let modelsRequestId = ''
  let modelsTimer: ReturnType<typeof setTimeout> | undefined
  const structuredEnabled = ref(localStorage.getItem('chatStructuredEnabled') === '1')
  const schemaText = ref(localStorage.getItem('chatJsonSchema') ?? PROMPT_JSON_SCHEMA)
  const recoveringSchema = localStorage.getItem('chatJsonSchemaPending') === '1'
  const schemaAutosave = createSchemaAutosave()
  const schemaSaveError = schemaAutosave.error
  const schemaSaveStatus = computed(() => ({
    idle: '입력하면 자동 저장됩니다. 작성 중인 JSON도 보관합니다.',
    pending: '입력 내용 저장 대기 중…', saving: '입력 내용 저장 중…',
    saved: '입력 내용 자동 저장됨', error: '자동 저장하지 못했습니다. 입력 내용은 유지됩니다.',
  }[schemaAutosave.state.value]))
  let restoringSchema = false
  watch(schemaText, text => {
    if (restoringSchema) return
    markPreferencesEdited()
    // Keep an unacknowledged draft across a restart or a disconnected bridge.
    try { localStorage.setItem('chatJsonSchema', text); localStorage.setItem('chatJsonSchemaPending', '1') } catch { /* file save still runs */ }
    schemaAutosave.queue(text)
  }, { flush: 'sync' })
  watch(schemaAutosave.state, state => {
    if (state === 'saved') {
      try { localStorage.setItem('chatJsonSchemaPending', '0') } catch { /* saved on disk */ }
    }
  }, { flush: 'sync' })
  const schemaError = computed(() => { try { parseChatSchema(schemaText.value); return '' } catch (error) { return (error as Error).message } })
  let preferencesEdited = false
  function markPreferencesEdited() { preferencesEdited = true }
  let disposed = false
  const systemPrompt = ref(localStorage.getItem('chatSystemPrompt') ?? DEFAULT_SYSTEM)
  const personalSystemPrompt = ref<string | null>(localStorage.getItem('chatPersonalSystemPrompt'))
  const modelInfo = ref<ChatModelInfo | null>(null)
  const modelInfoError = ref('')
  const modelInfoLoading = ref(false)
  let modelInfoRequestId = ''
  let modelInfoTimer: ReturnType<typeof setTimeout> | null = null
  const thinkingLevel = ref(['low', 'medium', 'high'].includes(localStorage.getItem('chatThinkingLevel') || '') ? localStorage.getItem('chatThinkingLevel')! : 'medium')
  function saveThinkingLevel() { localStorage.setItem('chatThinkingLevel', thinkingLevel.value) }
  // 생성 옵션 — Ollama 기본 문맥 창(4096)은 지침 + 이미지 + 24턴 기록이면 금방 찬다. 답이 잘리면 여기서 늘린다.
  const chatOptions = ref<ChatOptions>(loadChatOptions())
  function saveChatOptions() { localStorage.setItem('chatOptions.v1', JSON.stringify(chatOptions.value)); savePreferences() }
  function ollamaOptions(): Record<string, number> {
    const o: Record<string, number> = { temperature: chatOptions.value.temperature }
    // '제한 없음' 도 -1 로 명시한다 — 모델파일이 num_predict 를 박아 둔 모델이 있다
    o.num_predict = chatOptions.value.numPredict > 0 ? chatOptions.value.numPredict : -1
    if (provider.value === 'ollama' && chatOptions.value.numCtx > 0) o.num_ctx = chatOptions.value.numCtx
    return o
  }
  // 깊은 추론 — Gemma 4 / Qwen3.x 같은 thinking 모델은 기본으로 생각부터 하느라 첫 글자가 1분 뒤에 온다.
  // GemmaStudio 처럼 빠른 답변이 기본, 원할 때만 켠다. 켜면 생각이 접힌 블록으로 같이 흐른다.
  const deepThink = ref(localStorage.getItem('chatThink') === '1')
  function toggleThink() { deepThink.value = !deepThink.value; localStorage.setItem('chatThink', deepThink.value ? '1' : '0') }

  // ── 모델 · 설정 ──
  function saveModel() {
    localStorage.setItem(connectionKeys(provider.value).model, model.value)
    if (provider.value === 'ollama') requestAction('save_ui_prefs', { ollamaModel: model.value, ollamaUrl: readConnection('ollama').baseUrl })
    savePreferences()
  }
  function saveDefaultTagger() {
    selectedTagger.value = defaultTagger.value
    localStorage.setItem('chatDefaultTagger', defaultTagger.value)
    savePreferences()
  }
  function saveSystemPrompt() {
    localStorage.setItem('chatSystemPrompt', systemPrompt.value)
    if (!CHAT_SYSTEM_PRESETS.some(preset => preset.prompt === systemPrompt.value)) {
      personalSystemPrompt.value = systemPrompt.value
      localStorage.setItem('chatPersonalSystemPrompt', systemPrompt.value)
    }
    savePreferences()
  }
  function persistModelPresets() {
    localStorage.setItem('chatModelPresets.v1', JSON.stringify(modelPresets.value))
    savePreferences()
  }
  function setModelPresetPrompt(scope: ChatPresetScope, value: string) {
    markPreferencesEdited()
    if (scope === 'default') {
      systemPrompt.value = value
      saveSystemPrompt()
      return
    }
    modelPresets.value = { ...modelPresets.value, [scope]: value }
    persistModelPresets()
  }
  function resetModelPresetPrompt(scope: ChatModelPresetFamily) {
    markPreferencesEdited()
    if (!(scope in modelPresets.value)) return
    const next = { ...modelPresets.value }
    delete next[scope]
    modelPresets.value = next
    persistModelPresets()
  }
  function setPresetEnabled(enabled: boolean) {
    if (presetEnabled.value === enabled) return
    markPreferencesEdited()
    presetEnabled.value = enabled
    localStorage.setItem('chatPresetEnabled', enabled ? '1' : '0')
    if (!enabled) {
      if (generationRequest.value.mode !== 'chat') lastModeBeforePresetOff.value = generationRequest.value.mode
      generationRequest.value.mode = 'chat'
    } else {
      const targetMode = generationRequest.value.mode === 'chat' ? lastModeBeforePresetOff.value : generationRequest.value.mode
      syncGenerationToPresetScope(targetMode)
    }
    savePreferences()
  }
  function togglePresetEnabled() {
    setPresetEnabled(!presetEnabled.value)
  }
  function selectPresetScope(scope: ChatPresetScope, options?: { enableIfOff?: boolean }) {
    markPreferencesEdited()
    const normalized = normalizePresetScope(scope)
    activePresetScope.value = normalized
    localStorage.setItem('chatPresetScope', normalized)
    if (options?.enableIfOff !== false && !presetEnabled.value) {
      presetEnabled.value = true
      localStorage.setItem('chatPresetEnabled', '1')
      const targetMode = generationRequest.value.mode === 'chat' ? lastModeBeforePresetOff.value : generationRequest.value.mode
      syncGenerationToPresetScope(targetMode)
    } else if (presetEnabled.value) {
      syncGenerationToPresetScope(generationRequest.value.mode)
    }
    savePreferences()
  }
  function enforcePresetRequest(request: GenerationRequest): GenerationRequest {
    const locked = activeModelLock.value
    if (!locked) return { ...request }
    return {
      ...request,
      mode: resolveModeForPreset(request.mode, true, locked),
      family: locked,
    }
  }
  const effectiveSystemPrompt = computed(() => resolveEffectiveSystemPrompt({
    presetEnabled: presetEnabled.value,
    activePresetScope: activePresetScope.value,
    systemPrompt: systemPrompt.value,
    modelPresets: modelPresets.value,
    requestMode: generationRequest.value.mode,
    requestFamily: generationRequest.value.family,
  }))
  function usesStructuredOutput(request: GenerationRequest) {
    return structuredEnabled.value && (request.mode === 'auto' || request.mode === 'chat')
  }
  /** 보내면 안 되는 스키마 초안이면 그 오류 문구, 괜찮으면 ''. 화면 처리(설정 열기 · 토스트)는 부르는 쪽. */
  function schemaProblem(request: GenerationRequest = generationRequest.value) {
    return usesStructuredOutput(request) ? schemaError.value : ''
  }
  function saveStructured() {
    savePreferences()
  }
  function savePreferences() {
    preferencesEdited = true
    localStorage.setItem('chatProvider', provider.value)
    localStorage.setItem('chatStructuredEnabled', structuredEnabled.value ? '1' : '0')
    localStorage.setItem('chatJsonSchema', schemaText.value)
    requestAction('save_ui_prefs', { chatSettingsV2: {
      provider: provider.value, defaultTagger: defaultTagger.value,
      // Web clients can write shared UI preferences. Keep cloud credential destinations desktop-local.
      providers: Object.fromEntries(CHAT_PROVIDERS.map(({ id, cloud }) => {
        const connection = readConnection(id)
        return [id, cloud ? { model: connection.model } : connection]
      })),
      structuredEnabled: structuredEnabled.value, schemaText: schemaText.value,
      systemPrompt: systemPrompt.value, personalSystemPrompt: personalSystemPrompt.value,
      presetEnabled: presetEnabled.value, activePresetScope: activePresetScope.value,
      modelPresets: modelPresets.value,
      options: chatOptions.value,
    } })
  }
  async function restorePreferences() {
    const backend = await getBackend()
    if (disposed || preferencesEdited) return
    requestKeyStatus(); requestModels(); requestModelInfo()
    if (!backend?.getUiPrefs) return
    backend.getUiPrefs((raw: string) => {
      if (disposed || preferencesEdited) return
      try {
        const prefs = JSON.parse(raw), saved = prefs.chatSettingsV2
        if (!saved || typeof saved !== 'object') return
        for (const { id, cloud } of CHAT_PROVIDERS) {
          const keys = connectionKeys(id)
          const profile = saved.providers?.[id]
          const oldModel = id === 'ollama' ? prefs.ollamaModel : id === 'lmstudio' ? saved.lmStudioModel : undefined
          const oldUrl = id === 'ollama' ? prefs.ollamaUrl : id === 'lmstudio' ? saved.lmStudioUrl : undefined
          // AI Assist can independently change the top-level Ollama connection.
          const name = id === 'ollama' ? oldModel ?? profile?.model : profile?.model ?? oldModel
          const baseUrl = id === 'ollama' ? oldUrl ?? profile?.baseUrl : profile?.baseUrl ?? oldUrl
          if (typeof name === 'string') localStorage.setItem(keys.model, name)
          if (!cloud && validChatBaseUrl(baseUrl)) localStorage.setItem(keys.url, baseUrl)
        }
        provider.value = providerInfo(saved.provider ?? provider.value).id
        localStorage.setItem('chatProvider', provider.value)
        const restored = readConnection(provider.value)
        model.value = restored.model
        url.value = restored.baseUrl
        if (saved.defaultTagger) {
          defaultTagger.value = normalizeTagger(saved.defaultTagger)
          selectedTagger.value = defaultTagger.value
          localStorage.setItem('chatDefaultTagger', defaultTagger.value)
        }
        if (typeof saved.systemPrompt === 'string') systemPrompt.value = saved.systemPrompt
        if (typeof saved.personalSystemPrompt === 'string') personalSystemPrompt.value = saved.personalSystemPrompt
        if (typeof saved.presetEnabled === 'boolean') {
          presetEnabled.value = saved.presetEnabled
          localStorage.setItem('chatPresetEnabled', saved.presetEnabled ? '1' : '0')
        }
        if (saved.activePresetScope !== undefined) {
          activePresetScope.value = normalizePresetScope(saved.activePresetScope)
          localStorage.setItem('chatPresetScope', activePresetScope.value)
        }
        if (saved.modelPresets && typeof saved.modelPresets === 'object') {
          modelPresets.value = normalizeModelPresets(saved.modelPresets)
          localStorage.setItem('chatModelPresets.v1', JSON.stringify(modelPresets.value))
        }
        if (!presetEnabled.value) generationRequest.value.mode = 'chat'
        else if (activePresetScope.value !== 'default') syncGenerationToPresetScope(generationRequest.value.mode)
        if (typeof saved.schemaText === 'string' && !recoveringSchema && localStorage.getItem('chatJsonSchemaPending') !== '1') {
          restoringSchema = true
          schemaText.value = saved.schemaText
          restoringSchema = false
          localStorage.setItem('chatJsonSchema', saved.schemaText)
        }
        if (saved.options && typeof saved.options === 'object') {
          localStorage.setItem('chatOptions.v1', JSON.stringify(saved.options))
          chatOptions.value = loadChatOptions()
        }
        structuredEnabled.value = saved.structuredEnabled === true
        requestKeyStatus(); requestModels()
      } catch { /* do not replace local edits on invalid saved settings */ }
    })
  }
  function changeProvider() {
    models.value = []; modelsError.value = ''
    const selected = readConnection(provider.value)
    model.value = selected.model
    url.value = selected.baseUrl
    savePreferences(); requestKeyStatus(); requestModels()
  }
  function saveConnection() {
    if (isCloudProvider.value && !canManageKeys) {
      url.value = providerInfo(provider.value).defaultUrl
      return
    }
    const baseUrl = url.value.trim() || providerInfo(provider.value).defaultUrl
    if (!validChatBaseUrl(baseUrl)) {
      url.value = readConnection(provider.value).baseUrl
      modelsError.value = '사용자 정보, 쿼리, #이 없는 HTTP(S) 서버 주소를 입력하세요.'
      return
    }
    url.value = baseUrl
    localStorage.setItem(connectionKeys(provider.value).url, baseUrl)
    models.value = []; saveModel(); requestModels(); requestModelInfo()
  }
  function requestModelInfo() {
    modelInfo.value = null
    modelInfoError.value = ''
    if (modelInfoTimer) clearTimeout(modelInfoTimer)
    modelInfoRequestId = uid()
    modelInfoLoading.value = !!model.value
    if (!model.value) return
    const id = modelInfoRequestId
    requestAction('chat_model_info', { id, url: readConnection(provider.value).baseUrl, model: model.value, provider: provider.value })
    modelInfoTimer = setTimeout(() => {
      if (modelInfoRequestId === id && modelInfoLoading.value) {
        modelInfoLoading.value = false
        modelInfoError.value = '모델 정보를 받지 못했습니다. 연결 후 다시 확인하세요'
      }
    }, 15000)
  }
  function onModelInfo(raw: string) {
    try {
      const event = JSON.parse(raw)
      if (event.id !== modelInfoRequestId || event.model !== model.value) return
      if (modelInfoTimer) clearTimeout(modelInfoTimer)
      modelInfoLoading.value = false
      if (event.ok && event.info) {
        modelInfo.value = event.info
        modelInfoError.value = ''
      }
      else modelInfoError.value = event.error || '모델 정보를 확인할 수 없습니다'
    } catch { /* stale/malformed metadata never changes the selected model */ }
  }
  watch([model, provider], requestModelInfo)
  function requestModels() {
    modelsRequestId = uid()
    const id = modelsRequestId
    clearTimeout(modelsTimer)
    modelsLoading.value = true; modelsError.value = ''
    modelsTimer = setTimeout(() => {
      if (id !== modelsRequestId) return
      modelsLoading.value = false; modelsError.value = '모델 목록 응답이 없습니다. 서버 실행과 주소를 확인하세요.'
    }, 12000)
    requestAction('chat_models', { id, provider: provider.value, url: readConnection(provider.value).baseUrl })
  }
  function onChatModels(raw: string) {
    try {
      const event = JSON.parse(raw)
      if (event.id !== modelsRequestId || (event.provider && event.provider !== provider.value)) return
      clearTimeout(modelsTimer); modelsLoading.value = false
      if (!event.ok) { models.value = []; modelsError.value = event.error || '모델 목록을 받지 못했습니다'; return }
      if (!Array.isArray(event.models)) return
      models.value = event.models.filter((item: unknown) => typeof item === 'string')
      if (models.value.length && !models.value.includes(model.value) && (!isCloudProvider.value || !model.value)) {
        model.value = provider.value === 'ollama' ? resolveInstalledModel(model.value, models.value) : models.value[0]!
        localStorage.setItem(connectionKeys(provider.value).model, model.value)
      }
      if (!models.value.length) modelsError.value = '서버가 빈 모델 목록을 반환했습니다.'
    } catch { /* obsolete/malformed model lists do not alter the selection */ }
  }

  /** chat_send 에 실을 설정 부분 — 대화 목록(useChatSession)이 요청마다 읽는다. */
  function requestSettings(request: GenerationRequest) {
    return {
      provider: provider.value,
      schema: usesStructuredOutput(request) ? parseChatSchema(schemaText.value) : undefined,
      url: readConnection(provider.value).baseUrl,
      model: model.value,
      system: resolveEffectiveSystemPrompt({
        presetEnabled: presetEnabled.value,
        activePresetScope: activePresetScope.value,
        systemPrompt: systemPrompt.value,
        modelPresets: modelPresets.value,
        requestMode: request.mode,
        requestFamily: request.family,
      }),
      think: thinkingValue(modelInfo.value, deepThink.value, thinkingLevel.value),
      options: ollamaOptions(),
    }
  }

  // ── 시작 — 예전 ChatView onMounted 의 설정 부분 ──
  const unsubs: Array<() => void> = []
  unsubs.push(onBackendEvent('chatProviderStatus', onKeyStatus))
  unsubs.push(onBackendEvent('chatModelInfo', onModelInfo))
  unsubs.push(onBackendEvent('chatModelsReady', onChatModels))
  window.addEventListener('beforeunload', schemaAutosave.flush)
  if (recoveringSchema) schemaAutosave.queue(schemaText.value)
  restorePreferences().catch(() => {})

  function dispose() {
    disposed = true; clearTimeout(modelsTimer); clearTimeout(keyTimer)
    unsubs.forEach((u) => { try { u() } catch {} })
    window.removeEventListener('beforeunload', schemaAutosave.flush)
    schemaAutosave.close()
    if (modelInfoTimer) { clearTimeout(modelInfoTimer); modelInfoTimer = null }
  }

  return {
    api: {
      generationRequest, composerMode, selectedTagger, models, provider, model, url, modelsError, modelsLoading,
      defaultTagger, saveDefaultTagger, isCloudProvider, canManageKeys, keyConfigured, keyMasked,
      keyPending, keyError, saveApiKey, deleteApiKey,
      structuredEnabled, schemaText, schemaAutosave, schemaSaveError, schemaSaveStatus, schemaError,
      systemPrompt, personalSystemPrompt, presetEnabled, activePresetScope, modelPresets,
      activeModelLock, allowedComposerModes, isModeAllowed, availableImageFamilies, availableExtractionFamilies,
      canUseCurrentImageFamily, effectiveSystemPrompt,
      setPresetEnabled, togglePresetEnabled, selectPresetScope, setModelPresetPrompt, resetModelPresetPrompt,
      enforcePresetRequest,
      modelInfo, modelInfoError, modelInfoLoading,
      thinkingLevel, chatOptions, deepThink,
      markPreferencesEdited, saveThinkingLevel, saveChatOptions, toggleThink, saveModel, saveSystemPrompt,
      usesStructuredOutput, schemaProblem, saveStructured, savePreferences, changeProvider, saveConnection,
      requestModelInfo, requestModels, requestSettings,
    },
    dispose,
  }
}

export type ChatPreferences = ReturnType<typeof createChatPreferences>['api']

/** 대화 설정 — 쓰는 컴포넌트(대화 탭 · 도크 대화 패널)가 있는 동안 하나를 나눠 쓴다. */
export const useChatPreferences = createRefCountedSingleton(createChatPreferences)
