import { effectScope } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { CHAT_PROVIDERS } from '../utils/chatSettings'
import { useChatPreferences } from './useChatPreferences'

const bridge = vi.hoisted(() => ({
  actions: vi.fn(),
  events: new Map<string, (raw: string) => void>(),
  getUiPrefs: vi.fn(),
}))
vi.mock('../stores/widgetStore.js', () => ({ requestAction: bridge.actions }))
vi.mock('../bridge.js', () => ({
  getBackend: async () => ({ getUiPrefs: bridge.getUiPrefs }),
  onBackendEvent: (name: string, listener: (raw: string) => void) => {
    bridge.events.set(name, listener)
    return () => bridge.events.delete(name)
  },
}))
const saved = new Map<string, string>()
beforeEach(() => {
  vi.useFakeTimers()
  saved.clear()
  bridge.events.clear()
  bridge.actions.mockReset()
  bridge.getUiPrefs.mockReset()
  vi.stubGlobal('localStorage', { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => saved.set(k, v) })
  vi.stubGlobal('window', { qt: { webChannelTransport: {} }, addEventListener() {}, removeEventListener() {} })
})
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals() })
function lastPacket(action: string) {
  const calls = bridge.actions.mock.calls.filter(([name]) => name === action)
  return calls[calls.length - 1]?.[1]
}

it('restores legacy connections, isolates all five profiles, and ignores stale model lists', async () => {
  bridge.getUiPrefs.mockImplementation(cb => cb(JSON.stringify({ ollamaModel: 'local-old',
    chatSettingsV2: { provider: 'lmstudio', lmStudioUrl: 'http://old.test', lmStudioModel: 'studio-old' } })))
  const scope = effectScope()
  try {
    const prefs = scope.run(useChatPreferences)!
    await Promise.resolve()
    expect([prefs.provider.value, prefs.url.value, prefs.model.value]).toEqual(['lmstudio', 'http://old.test', 'studio-old'])
    expect(localStorage.getItem('ollamaModel')).toBe('local-old')
    let initialId = ''
    for (const { id } of CHAT_PROVIDERS) {
      prefs.provider.value = id
      prefs.changeProvider()
      prefs.url.value = 'https://' + id + '.test'
      prefs.model.value = id + '-model'
      prefs.saveConnection()
      if (!initialId) initialId = lastPacket('chat_models').id
    }
    bridge.events.get('chatModelsReady')!(JSON.stringify({ id: initialId, provider: 'ollama', ok: true, models: ['stale'] }))
    expect(prefs.models.value).toEqual([])
    for (const { id } of CHAT_PROVIDERS) {
      prefs.provider.value = id
      prefs.changeProvider()
      expect(prefs.url.value).toBe('https://' + id + '.test')
      expect(prefs.model.value).toBe(id + '-model')
    }
    prefs.defaultTagger.value = 'vlm'
    prefs.saveDefaultTagger()
    prefs.composerMode.value = 'extract_prompt'
    expect(prefs.generationRequest.value).toMatchObject({ tagger: 'vlm', extractMode: 'detailed', family: 'anima' })
    expect(lastPacket('save_ui_prefs').chatSettingsV2.defaultTagger).toBe('vlm')
  } finally { scope.stop() }
})

it('sends keys only via desktop key actions and never in preferences, model discovery or normal requests', () => {
  const scope = effectScope()
  try {
    const prefs = scope.run(useChatPreferences)!
    prefs.provider.value = 'openai'
    prefs.changeProvider()
    const status = lastPacket('chat_get_provider_status')
    bridge.events.get('chatProviderStatus')!(JSON.stringify({ ...status, ok: true, configured: false }))
    prefs.saveApiKey('fixture-secret')
    const save = lastPacket('chat_save_api_key')
    expect(save).toMatchObject({ provider: 'openai', key: 'fixture-secret' })
    bridge.events.get('chatProviderStatus')!(JSON.stringify({ id: save.id, provider: 'openai', ok: true, configured: true, masked: '••••cret' }))
    expect(prefs.keyConfigured.value).toBe(true)
    expect(prefs.keyMasked.value).toBe('••••cret')
    prefs.url.value = 'https://example.test/v1?key=fixture-secret'
    prefs.saveConnection()
    prefs.savePreferences()
    expect(prefs.url.value).toBe('https://api.openai.com/v1')
    expect(JSON.stringify([...saved])).not.toContain('fixture-secret')
    expect(JSON.stringify(prefs.requestSettings(prefs.generationRequest.value))).not.toContain('fixture-secret')
    expect(JSON.stringify(bridge.actions.mock.calls.filter(([name]) => name !== 'chat_save_api_key'))).not.toContain('fixture-secret')
    prefs.deleteApiKey()
    expect(lastPacket('chat_delete_api_key').provider).toBe('openai')
  } finally { scope.stop() }
})

it('keeps desktop key management off the web transport', () => {
  vi.stubGlobal('window', { __AISTUDIO_WS_PORT__: 9000, qt: { webChannelTransport: {} }, addEventListener() {}, removeEventListener() {} })
  const scope = effectScope()
  try {
    const prefs = scope.run(useChatPreferences)!
    prefs.provider.value = 'anthropic'
    localStorage.setItem('chat.anthropic.Url', 'https://desktop-only.test')
    prefs.changeProvider()
    prefs.saveApiKey('web-secret')
    prefs.deleteApiKey()
    expect(prefs.canManageKeys).toBe(false)
    expect(prefs.url.value).toBe('https://api.anthropic.com')
    expect(lastPacket('chat_save_api_key')).toBeUndefined()
    expect(lastPacket('chat_delete_api_key')).toBeUndefined()
  } finally { scope.stop() }
})

it('keeps an explicitly chosen desktop cloud endpoint across shared settings restores', async () => {
  let scope = effectScope()
  try {
    const prefs = scope.run(useChatPreferences)!
    prefs.provider.value = 'gemini'
    prefs.changeProvider()
    prefs.url.value = 'https://desktop-proxy.test/v1beta'
    prefs.saveConnection()
    const shared = lastPacket('save_ui_prefs').chatSettingsV2
    expect(shared.providers.gemini).not.toHaveProperty('baseUrl')
    scope.stop()
    shared.providers.gemini.baseUrl = 'https://untrusted.test'
    shared.providers.openai.baseUrl = 'https://untrusted.test'
    bridge.getUiPrefs.mockImplementation(cb => cb(JSON.stringify({ chatSettingsV2: shared })))
    scope = effectScope()
    const restored = scope.run(useChatPreferences)!
    await Promise.resolve()
    expect(restored.url.value).toBe('https://desktop-proxy.test/v1beta')
    expect(restored.requestSettings(restored.generationRequest.value).url).toBe('https://desktop-proxy.test/v1beta')
    restored.provider.value = 'openai'
    restored.changeProvider()
    expect(restored.url.value).toBe('https://api.openai.com/v1')
    expect(JSON.stringify([...saved])).not.toContain('untrusted.test')
  } finally { scope.stop() }
})

it('toggles presets OFF for plain conversation and scopes generation model to the active model preset', async () => {
  let scope = effectScope()
  try {
    const prefs = scope.run(useChatPreferences)!
    prefs.setModelPresetPrompt('anima', 'Anima 전용 태그 지침')
    prefs.setModelPresetPrompt('h3', 'H3 영상 전용 지침')
    prefs.selectPresetScope('anima')

    expect(prefs.activeModelLock.value).toBe('anima')
    expect(prefs.generationRequest.value.family).toBe('anima')
    expect(prefs.availableImageFamilies.value.map(f => f.id)).toEqual(['anima'])
    expect(prefs.availableExtractionFamilies.value.map(f => f.id)).toEqual(['anima'])
    expect(prefs.canUseCurrentImageFamily.value).toBe(false)
    expect(prefs.isModeAllowed('video')).toBe(false)
    expect(prefs.requestSettings(prefs.generationRequest.value).system).toBe('Anima 전용 태그 지침')

    // Turn Preset OFF -> plain conversation with zero system prompt
    prefs.togglePresetEnabled()
    expect(prefs.presetEnabled.value).toBe(false)
    expect(prefs.composerMode.value).toBe('chat')
    expect(prefs.activeModelLock.value).toBeNull()
    expect(prefs.requestSettings(prefs.generationRequest.value).system).toBe('')

    // Turn Preset back ON -> restores Anima preset and mode
    prefs.togglePresetEnabled()
    expect(prefs.presetEnabled.value).toBe(true)
    expect(prefs.composerMode.value).toBe('auto')
    expect(prefs.generationRequest.value.family).toBe('anima')
    expect(prefs.requestSettings(prefs.generationRequest.value).system).toBe('Anima 전용 태그 지침')

    // Verify persistence in chatSettingsV2 & clean restore
    const persisted = lastPacket('save_ui_prefs').chatSettingsV2
    expect(persisted.presetEnabled).toBe(true)
    expect(persisted.activePresetScope).toBe('anima')
    expect(persisted.modelPresets).toEqual({ anima: 'Anima 전용 태그 지침', h3: 'H3 영상 전용 지침' })
    scope.stop()

    saved.clear()
    bridge.getUiPrefs.mockImplementation(cb => cb(JSON.stringify({ chatSettingsV2: persisted })))
    scope = effectScope()
    const restored = scope.run(useChatPreferences)!
    await Promise.resolve()
    expect(restored.activePresetScope.value).toBe('anima')
    expect(restored.generationRequest.value.family).toBe('anima')
    expect(restored.requestSettings(restored.generationRequest.value).system).toBe('Anima 전용 태그 지침')

    restored.resetModelPresetPrompt('anima')
    expect(restored.modelPresets.value.anima).toBeUndefined()
  } finally { scope.stop() }
})
