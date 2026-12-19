import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import * as Vue from 'vue'
import * as motifRange from '../theme/controls/motifRange'
import { createRenderer, h, nextTick, type App } from 'vue'
import { parse, compileScript } from '@vue/compiler-sfc'
import ts from 'typescript'
import chatSource from './ChatView.vue?raw'
import selectSource from '../components/CustomSelect.vue?raw'
import presetSource from '../components/InstructionPresets.vue?raw'
import extractionSource from '../components/ChatExtractionCard.vue?raw'
import * as chatBridge from '../bridge.js'
import * as widgetStore from '../stores/widgetStore.js'
import * as media from '../utils/media.js'
import * as chatMarkdown from '../utils/chatMarkdown'
import * as clipboard from '../utils/clipboard'
import * as chatSettings from '../utils/chatSettings'
import * as chatStructuredOutput from '../utils/chatStructuredOutput'
import * as chatGeneration from '../utils/chatGeneration'
import * as schemaAutosave from '../composables/useSchemaAutosave'
import * as dropdownPlacement from '../utils/dropdownPlacement'
import * as ollamaPrefs from '../utils/ollamaPrefs'
import * as hostDialogs from '../utils/hostDialogs'
import * as imeComposition from '../utils/imeComposition'
import * as chatPreferences from '../composables/useChatPreferences'
import * as chatSession from '../composables/useChatSession'
import * as chatImages from '../composables/useChatImages'
import * as modalLayer from '../composables/useModalLayer'
import * as modalStack from '../utils/modalStack'
import * as dropPaths from '../utils/dropPaths'

const bridge = vi.hoisted(() => ({
  handlers: new Map<string, (raw: string) => void>(),
  listeners: new Map<string, Set<(raw: string) => void>>(),
  action: vi.fn(),
  widgets: { main_prompt_text: '', neg_prompt_text: '' } as Record<string, string>,
  backend: null as any,
}))
vi.mock('../bridge.js', () => ({
  getBackend: async () => bridge.backend,
  onBackendEvent: (name: string, callback: (raw: string) => void) => {
    const listeners = bridge.listeners.get(name) || new Set()
    listeners.add(callback); bridge.listeners.set(name, listeners)
    bridge.handlers.set(name, raw => listeners.forEach(listener => listener(raw)))
    return () => { listeners.delete(callback); if (!listeners.size) { bridge.listeners.delete(name); bridge.handlers.delete(name) } }
  },
}))
vi.mock('../stores/widgetStore.js', () => ({
  requestAction: bridge.action,
  useWidgetStore: () => ({ widgets: bridge.widgets, requestAction: bridge.action }),
}))

// Vitest's node environment normally compiles SFCs for SSR, which cannot mount.
// Compile their current source for this renderer, using the installed compiler.
function compileClient(source: string, modules: Record<string, unknown>) {
  const script = compileScript(parse(source).descriptor, { id: 'chat-regression', inlineTemplate: true })
  const code = ts.transpileModule(script.content, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText
  const exports: { default?: any } = {}
  new Function('require', 'exports', code)((id: string) => {
    if (!(id in modules)) throw Error(`Unknown component dependency: ${id}`)
    return modules[id]
  }, exports)
  return exports.default
}
const CustomSelect = compileClient(selectSource, { vue: Vue, '../utils/dropdownPlacement': dropdownPlacement })
const InstructionPresets = compileClient(presetSource, { vue: Vue, '../bridge.js': chatBridge })
const ChatExtractionCard = compileClient(extractionSource, { vue: Vue, '../utils/chatGeneration': chatGeneration })
// 바꿔 끼울 수 있는 사본 — 마크다운 캐시 테스트가 렌더 횟수를 세려고 createMarkdownMemo 만 교체한다
const markdownModule: Record<string, any> = { ...chatMarkdown }
const ChatView = compileClient(chatSource, {
  '../theme/controls/motifRange': motifRange,
  vue: Vue, '../bridge.js': chatBridge, '../stores/widgetStore.js': widgetStore,
  '../utils/media.js': media, '../utils/chatMarkdown': markdownModule, '../utils/clipboard': clipboard,
  '../utils/ollamaPrefs': ollamaPrefs, '../utils/hostDialogs': hostDialogs,
  '../utils/chatSettings': chatSettings, '../utils/chatGeneration': chatGeneration,
  '../composables/useSchemaAutosave': schemaAutosave,
  '../utils/imeComposition': imeComposition,
  // 대화 목록 · 설정은 도크 대화 패널과 나눠 쓰는 composable 로 옮겨 갔다(쓰는 곳이 없으면 버려져 테스트마다 새로 만든다)
  '../composables/useChatPreferences': chatPreferences, '../composables/useChatSession': chatSession,
  '../composables/useChatImages': chatImages, '../composables/useModalLayer': modalLayer,
  '../utils/modalStack': modalStack, '../utils/dropPaths': dropPaths,
  '../components/ChatExtractionCard.vue': { __esModule: true, default: ChatExtractionCard },
  '../components/CustomSelect.vue': { __esModule: true, default: CustomSelect },
  '../utils/chatStructuredOutput': chatStructuredOutput,
  '../components/AiAssistInstructionsSettings.vue': { __esModule: true, default: { render: () => null } },
  '../components/InstructionPresets.vue': { __esModule: true, default: InstructionPresets },
})

// Vue's public renderer boundary supplies a tiny in-memory DOM. No browser,
// Ollama process, real clipboard or user localStorage is touched by this test.
class Node {
  children: Node[] = []
  parent: Node | null = null
  props: Record<string, any> = {}
  style: Record<string, unknown> = {}
  value = ''
  constructor(public tag: string, public text = '') {}
  get tagName() { return this.tag.toUpperCase() }
  get options() { return this.children.filter(child => child.tag === 'option') }
  get textContent(): string { return this.text + this.children.map(child => child.textContent).join('') }
  addEventListener() {}
  removeEventListener() {}
  setAttribute(name: string, value: string) { this.props[name] = value }
  removeAttribute(name: string) { delete this.props[name] }
  focus() {}
  select() {}
  scrollTo() {}
  showModal() { this.props.open = true }
  close() { this.props.open = false }
  getRootNode() { return { activeElement: null } }
}
const body = new Node('body')
function insert(node: Node, parent: Node, anchor: Node | null = null) {
  if (node.parent) node.parent.children.splice(node.parent.children.indexOf(node), 1)
  node.parent = parent
  const index = anchor ? parent.children.indexOf(anchor) : -1
  parent.children.splice(index < 0 ? parent.children.length : index, 0, node)
}
const renderer = createRenderer<Node, Node>({
  createElement: tag => new Node(tag), createText: text => new Node('#text', text),
  createComment: () => new Node('#comment'),
  insert, remove: node => { if (node.parent) node.parent.children.splice(node.parent.children.indexOf(node), 1) },
  setText: (node, text) => { node.text = text },
  setElementText: (node, text) => { node.text = text; node.children = [] },
  parentNode: node => node.parent,
  nextSibling: node => node.parent?.children[node.parent.children.indexOf(node) + 1] ?? null,
  patchProp: (node, key, _old, value) => { node.props[key] = value; if (key === 'value') node.value = value },
  querySelector: () => body, setScopeId: () => {},
  insertStaticContent: (text, parent, anchor) => { const node = new Node('#static', text); insert(node, parent, anchor); return [node, node] },
})
function find(root: Node, predicate: (node: Node) => boolean): Node | undefined {
  if (predicate(root)) return root
  for (const child of root.children) { const found = find(child, predicate); if (found) return found }
}
let app: App | undefined
beforeEach(() => {
  vi.useFakeTimers()
  bridge.handlers.clear()
  bridge.listeners.clear()
  bridge.action.mockClear()
  bridge.widgets.main_prompt_text = ''
  bridge.widgets.neg_prompt_text = ''
  bridge.backend = null
  body.children = []
  const storage = new Map([['ollamaModel', 'selected-model']])
  vi.stubGlobal('localStorage', { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) })
  vi.stubGlobal('window', { addEventListener() {}, removeEventListener() {} })
  vi.stubGlobal('document', { addEventListener() {}, removeEventListener() {} })
  vi.stubGlobal('Document', class {})
  vi.stubGlobal('ShadowRoot', class {})
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('cancelAnimationFrame', () => {})
})
afterEach(() => { app?.unmount(); app = undefined; vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals() })

it('replaces a timed-out model-info warning with matching late success and keeps stale replies out', async () => {
  const root = new Node('root')
  app = renderer.createApp(ChatView)
  app.component('Icon', { render: () => h('span') })
  app.mount(root)
  await nextTick()
  find(root, node => String(node.props.title || '').startsWith('대화 설정'))!.props.onClick()
  await nextTick()
  const request = bridge.action.mock.calls.find(call => call[0] === 'chat_model_info')![1]
  await vi.advanceTimersByTimeAsync(15000)
  expect(root.textContent).toContain('모델 정보를 받지 못했습니다')

  bridge.handlers.get('chatModelInfo')!(JSON.stringify({ id: 'old-request', model: 'selected-model', ok: true, info: { architecture: 'stale-model' } }))
  await nextTick()
  expect(root.textContent).not.toContain('stale-model')

  bridge.handlers.get('chatModelInfo')!(JSON.stringify({ id: request.id, model: 'selected-model', ok: true,
    info: { architecture: 'qwen3', thinkingMode: 'boolean', moe: false, vision: false } }))
  await nextTick()
  expect(root.textContent).toContain('qwen3')
  expect(root.textContent).toContain('켜기/끄기 지원')
  expect(root.textContent).not.toContain('모델 정보를 받지 못했습니다')
  expect(root.textContent).not.toContain('추론 설정은 모델 기본값으로 전달합니다')
})

async function mountChat() {
  const root = new Node('root')
  app = renderer.createApp(ChatView)
  app.component('Icon', { render: () => h('span') })
  app.mount(root)
  await nextTick()
  bridge.handlers.get('chatThreads')!('[]')
  await nextTick()
  return root
}
function button(root: Node, text: string) { return find(root, node => node.tag === 'button' && node.textContent.trim() === text)! }

it('sends JSON schema only when enabled and leaves an invalid draft unsent', async () => {
  const root = await mountChat()
  const schema = find(root, n => n.props.id === 'chat-json-schema')!
  const toggle = find(root, n => n.tag === 'input' && n.props.type === 'checkbox')!
  toggle.props['onUpdate:modelValue'](true); toggle.props.onChange()
  schema.props['onUpdate:modelValue']('{broken')
  const composer = find(root, n => n.props.class === 'cmp-input')!
  composer.props['onUpdate:modelValue']('태그를 작성해 줘')
  await nextTick()
  const send = () => find(root, n => n.props.title === '보내기 (Enter)')!.props.onClick()
  send()
  expect(bridge.action.mock.calls.some(call => call[0] === 'chat_send')).toBe(false)
  expect(composer.value).toBe('태그를 작성해 줘')
  schema.props['onUpdate:modelValue']('{"type":"object","properties":{"answer":{"type":"string"}}}')
  await nextTick()
  send()
  const sent = bridge.action.mock.calls.find(call => call[0] === 'chat_send')![1]
  expect(sent.schema.type).toBe('object')
  expect(sent.generation.mode).toBe('auto')
  expect(sent.provider).toBe('ollama')
  expect(sent.system).not.toContain('AI 어시스트')
  bridge.handlers.get('chatDone')!(JSON.stringify({ id: sent.id, ok: false, content: '{partial', error: '형식 오류' }))
  await nextTick()
  expect(root.textContent).toContain('{partial')
  expect(root.textContent).toContain('형식 오류')
})

it.each(['ollama', 'lmstudio'])('keeps image attachments and schema together for %s without locking the request mode', async provider => {
  localStorage.setItem('chatProvider', provider)
  localStorage.setItem('chatStructuredEnabled', '1')
  localStorage.setItem('chatLmStudioModel', 'vision-fixture')
  const root = await mountChat()
  const mode = find(root, n => n.props['aria-label'] === '채팅 또는 생성 모드')!
  expect(mode.props.disabled).toBe(false)
  find(root, n => n.props.class === 'chat-view')!.props.onDrop({ preventDefault() {}, dataTransfer: { files: [], getData: () => 'C:/fixture/portrait.png' } })
  find(root, n => n.props.class === 'cmp-input')!.props['onUpdate:modelValue']('첨부 이미지를 보고 JSON으로 설명해 줘')
  await nextTick()
  find(root, n => n.props.title === '보내기 (Enter)')!.props.onClick()
  const sent = bridge.action.mock.calls.find(call => call[0] === 'chat_send')![1]
  expect(sent.provider).toBe(provider)
  expect(sent.generation.mode).toBe('auto')
  expect(sent.schema.type).toBe('object')
  expect(sent.messages[0].images).toEqual(['C:/fixture/portrait.png'])
  const content = '{"tags":["portrait"],"caption":"A portrait. The subject is visible.","explanation_ko":"인물 초상"}'
  bridge.handlers.get('chatDone')!(JSON.stringify({ id: sent.id, ok: true, content, structured: true }))
  await nextTick()
  expect(find(root, n => n.tag === 'pre' && String(n.props.class).includes('msg-json'))!.textContent).toBe(content)
})

it.each(['image', 'video'])('keeps %s selected when schema is enabled and ignores schema drafts on generation and retry', async kind => {
  const root = await mountChat()
  const mode = find(root, n => n.props['aria-label'] === '채팅 또는 생성 모드')!
  mode.props['onUpdate:modelValue'](kind)
  const toggle = find(root, n => n.tag === 'input' && n.props.type === 'checkbox')!
  toggle.props['onUpdate:modelValue'](true); toggle.props.onChange()
  find(root, n => n.props.id === 'chat-json-schema')!.props['onUpdate:modelValue']('{unfinished')
  find(root, n => n.props.class === 'cmp-input')!.props['onUpdate:modelValue']('a cat in the garden')
  await nextTick()
  expect(mode.props.disabled).toBe(false)
  find(root, n => n.props.title === '보내기 (Enter)')!.props.onClick()
  const sent = bridge.action.mock.calls.find(call => call[0] === 'chat_send')![1]
  expect(sent.schema).toBeUndefined()
  expect(sent.generation.mode).toBe(kind)
  bridge.handlers.get('chatGenerationEvent')!(JSON.stringify({ id: sent.id, kind, done: true, ok: true,
    artifacts: [{ kind, path: `C:/output/result.${kind === 'image' ? 'png' : 'mp4'}` }] }))
  await nextTick()
  expect(find(root, n => kind === 'image' ? n.props.alt === '생성 결과' : n.tag === 'video')).toBeDefined()
  expect(find(root, n => n.tag === 'pre' && String(n.props.class).includes('msg-json'))).toBeUndefined()
  // Retry uses the original request, not the newly selected composer mode.
  mode.props['onUpdate:modelValue']('chat'); await nextTick()
  find(root, n => n.props.title === '같은 요청 · 현재 모델 설정으로 다시 생성')!.props.onClick()
  const calls = bridge.action.mock.calls.filter(call => call[0] === 'chat_send')
  expect(calls).toHaveLength(2)
  expect(calls[1][1].generation.mode).toBe(kind)
  expect(calls[1][1].schema).toBeUndefined()
})

it('restoring enabled schema does not force chat mode and auto media results leave JSON rendering', async () => {
  bridge.backend = { ...presetBackend(), getUiPrefs: (cb: Function) => cb(JSON.stringify({ chatSettingsV2: { structuredEnabled: true } })) }
  const root = await mountChat()
  expect(find(root, n => n.props['aria-label'] === '채팅 또는 생성 모드')!.props.disabled).toBe(false)
  find(root, n => n.props.class === 'cmp-input')!.props['onUpdate:modelValue']('고양이 이미지 만들어줘')
  await nextTick()
  find(root, n => n.props.title === '보내기 (Enter)')!.props.onClick()
  const sent = bridge.action.mock.calls.find(call => call[0] === 'chat_send')![1]
  expect(sent.generation.mode).toBe('auto')
  expect(sent.schema.type).toBe('object')
  bridge.handlers.get('chatGenerationEvent')!(JSON.stringify({ id: sent.id, kind: 'image', done: true, ok: true,
    artifacts: [{ kind: 'image', path: 'C:/output/cat.png' }] }))
  await nextTick()
  expect(find(root, n => n.props.alt === '생성 결과')).toBeDefined()
  expect(find(root, n => n.tag === 'pre' && String(n.props.class).includes('msg-json'))).toBeUndefined()
})

it('LM Studio selection uses a separate model list and does not overwrite assist Ollama preferences', async () => {
  const root = await mountChat()
  const provider = find(root, n => n.tag === 'select' && n.children.some(c => c.props.value === 'lmstudio'))!
  provider.props['onUpdate:modelValue']('lmstudio'); provider.props.onChange()
  await nextTick()
  const requests = bridge.action.mock.calls.filter(call => call[0] === 'chat_models')
  const req = requests[requests.length - 1]![1]
  bridge.handlers.get('chatModelsReady')!(JSON.stringify({ id: requests[0][1].id, provider: 'ollama', ok: true, models: ['wrong-ollama'] }))
  bridge.handlers.get('chatModelsReady')!(JSON.stringify({ id: 'stale', ok: true, models: ['wrong-lm'] }))
  bridge.handlers.get('chatModelsReady')!(JSON.stringify({ id: req.id, ok: true, models: ['lm-fixture'] }))
  await nextTick()
  expect(root.textContent).toContain('lm-fixture')
  expect(root.textContent).not.toContain('wrong-lm')
  expect(localStorage.getItem('ollamaModel')).toBe('selected-model')
  expect(localStorage.getItem('chatLmStudioModel')).toBe('lm-fixture')
  expect(bridge.action.mock.calls.filter(call => call[0] === 'save_ui_prefs').every(call => !('ollamaModel' in call[1]))).toBe(true)
})

it('configures extraction from the hero, accepts four file paths, and reuses the selected result', async () => {
  const root = await mountChat()
  expect(root.textContent).toContain('무엇을 함께 만들어 볼까요?')
  for (const label of ['이미지 만들기', '영상 만들기', '이미지 → 프롬프트']) {
    expect(find(root, n => n.tag === 'button' && n.textContent.includes(label))).toBeDefined()
  }
  button(root, 'WD SwinV2').props.onClick()
  await nextTick()
  const send = () => find(root, n => n.props.title === '보내기 (Enter)')!
  expect(send().props.disabled).toBe(true)
  const family = find(root, n => n.props['aria-label'] === '프롬프트 추출 대상 모델')!
  expect(family.options.map(n => n.props.value)).toEqual(['anima', 'moss', 'krea2', 'qwen', 'h3'])
  family.props['onUpdate:modelValue']('h3')
  const dropped = ['file:///C:/%ED%95%9C%EA%B8%80/a%20b.jpg', 'C:/raw%20name.png', 'https://example.invalid/img.png',
    'C:/unrelated.json', 'relative/file.jpeg', 'C:/c.bmp', 'C:/d.webp', 'C:/over.png'].join('\n')
  find(root, n => n.props.class === 'chat-view')!.props.onDrop({ preventDefault() {}, dataTransfer: { files: [], getData: () => dropped } })
  await nextTick()
  send().props.onClick()
  await nextTick()
  const request = bridge.action.mock.calls.find(call => call[0] === 'chat_extract_prompt')![1]
  expect(request.messages[0].images).toEqual(['C:/한글/a b.jpg', 'C:/raw%20name.png', 'C:/c.bmp', 'C:/d.webp'])
  expect(request.generation).toMatchObject({ family: 'h3', tagger: 'wd_swinv2', extractMode: 'fast' })
  const sendEvent = (fields: object) => bridge.handlers.get('chatGenerationEvent')!(JSON.stringify({ id: request.id, kind: 'extract_prompt', ...fields }))
  sendEvent({ phase: 'writing', message: '두 번째 이미지 작성 중', progress: 60, elapsedMs: 4000 })
  await nextTick()
  const card = find(root, n => n.props['aria-label'] === '프롬프트 추출')!
  expect(card.textContent).toContain('경과 4초')
  expect(find(card, n => n.props['aria-current'] === 'step')!.textContent).toBe('프롬프트 작성')
  button(card, '취소').props.onClick()
  expect(bridge.action).toHaveBeenCalledWith('chat_stop', { id: request.id })
  sendEvent({ phase: 'complete', done: true, ok: true, results: [
    { targetFamily: 'h3', prompt: 'first shot' }, { targetFamily: 'h3', prompt: 'second shot' },
  ] })
  await nextTick()
  const second = find(card, n => n.props.class === 'extract-result' && n.textContent.includes('second shot'))!
  expect(button(second, '프롬프트 복사')).toBeDefined()
  button(second, '이 프롬프트로 영상 생성').props.onClick()
  const next = bridge.action.mock.calls.find(call => call[0] === 'chat_send')![1]
  expect(next.generation).toMatchObject({ mode: 'video', family: 'h3' })
  expect(next.messages[next.messages.length - 1].content).toBe('second shot')
})

it('only handles Ctrl+N on the active chat tab when the global modal stack is empty', async () => {
  const events = new EventTarget()
  vi.stubGlobal('window', events)
  const visible = Vue.ref(true)
  const alternate = { render: () => h('div') }
  const root = new Node('root')
  app = renderer.createApp({ setup: () => () => h(Vue.KeepAlive, () => h(visible.value ? ChatView : alternate)) })
  app.component('Icon', { render: () => h('span') })
  app.mount(root)
  await nextTick()
  bridge.handlers.get('chatThreads')!(JSON.stringify([{ id: 'test', title: '기존 대화', createdAt: 0, updatedAt: 0, messages: [{ id: 'u', role: 'user', content: 'hi' }] }]))
  await nextTick()
  find(root, n => n.tag === 'button' && n.props.title === '기존 대화')!.props.onClick()
  await nextTick()
  const shortcut = () => {
    const event = Object.assign(new Event('keydown', { cancelable: true }), { ctrlKey: true, key: 'n' })
    events.dispatchEvent(event)
    return event.defaultPrevented
  }
  const release = modalStack.appModalStack.open({})
  expect(shortcut()).toBe(false)
  release()
  find(root, n => n.props.title === '대화 내용 비우기')!.props.onClick()
  await nextTick()
  expect(modalStack.appModalStack.isAnyOpen()).toBe(true)
  expect(shortcut()).toBe(false)
  expect(modalStack.appModalStack.closeTop()).toBe(true)
  await nextTick()
  expect(modalStack.appModalStack.isAnyOpen()).toBe(false)
  visible.value = false
  await nextTick()
  expect(shortcut()).toBe(false)
  visible.value = true
  await nextTick()
  expect(shortcut()).toBe(true)
  await nextTick()
  expect(root.textContent).toContain('무엇을 함께 만들어 볼까요?')
})

it('switches all five providers from the header and discards a submitted key from the password field', async () => {
  vi.stubGlobal('window', { addEventListener() {}, removeEventListener() {}, qt: { webChannelTransport: {} } })
  const root = await mountChat()
  find(root, n => String(n.props.title || '').startsWith('대화 설정'))!.props.onClick()
  const providers = find(root, n => n.props['aria-label'] === '대화 공급자 빠른 전환')!
  expect(providers.options.map(n => n.props.value)).toEqual(['ollama', 'lmstudio', 'openai', 'anthropic', 'gemini'])
  const switchTo = async (provider: string) => {
    providers.props['onUpdate:modelValue'](provider)
    providers.props.onChange()
    await nextTick()
  }
  await switchTo('openai')
  function acknowledge(action: string, configured: boolean) {
    const calls = bridge.action.mock.calls.filter(call => call[0] === action)
    const request = calls[calls.length - 1]![1]
    bridge.handlers.get('chatProviderStatus')!(JSON.stringify({ id: request.id, provider: request.provider, ok: true, configured, masked: configured ? '••••••••1234' : '' }))
  }
  acknowledge('chat_get_provider_status', false)
  await nextTick()
  const field = find(root, n => n.props['aria-label'] === '공급자 API 키')!
  expect(field.props.type).toBe('password')
  const dummy = 'fixture-for-key-dialog'
  field.value = dummy
  find(root, n => n.tag === 'form' && String(n.props.class).includes('cm-key-row'))!.props.onSubmit({ preventDefault() {} })
  expect(field.value).toBe('')
  const sent = bridge.action.mock.calls.filter(call => JSON.stringify(call).includes(dummy))
  expect(sent).toHaveLength(1)
  expect(sent[0][0]).toBe('chat_save_api_key')
  acknowledge('chat_save_api_key', true)
  await nextTick()
  expect(field.props.placeholder).toBe('••••••••1234')
  button(root, '키 삭제').props.onClick()
  acknowledge('chat_delete_api_key', false)
  await nextTick()
  expect(field.props.placeholder).toBe('API 키 입력')
  await switchTo('ollama')
  expect(find(root, n => n.tag === 'input' && n.props.type === 'password')).toBeUndefined()
})

it('keeps failed image reads out of the composer and requires a scene for image or video generation', async () => {
  vi.stubGlobal('FileReader', class { readAsDataURL() { throw new Error('read failure') } })
  const root = await mountChat()
  const view = find(root, n => n.props.class === 'chat-view')!
  await view.props.onDrop({ preventDefault() {}, dataTransfer: { files: [{ name: 'unreadable.png', type: 'image/png' }] } })
  await vi.advanceTimersByTimeAsync(0)
  expect(bridge.action.mock.calls.some(call => call[0] === 'show_toast' && call[1].msg.includes('읽을 수 없습니다'))).toBe(true)
  expect(root.textContent).toContain('이미지 첨부 0/4')
  await view.props.onDrop({ preventDefault() {}, dataTransfer: { files: [], getData: () => 'C:/fixture/ok.png' } })
  const mode = find(root, n => n.props['aria-label'] === '채팅 또는 생성 모드')!
  for (const value of ['image', 'video']) {
    mode.props['onUpdate:modelValue'](value)
    await nextTick()
    expect(find(root, n => n.props.title === '보내기 (Enter)')!.props.disabled).toBe(true)
  }
  mode.props['onUpdate:modelValue']('extract_prompt')
  await nextTick()
  expect(find(root, n => n.props.title === '보내기 (Enter)')!.props.disabled).toBe(false)
})

it('finishes a rename on the original thread when the active conversation changes', async () => {
  const root = new Node('root')
  app = renderer.createApp(ChatView)
  app.component('Icon', { render: () => h('span') })
  app.mount(root)
  await nextTick()
  bridge.handlers.get('chatThreads')!(JSON.stringify(['첫 대화', '둘째 대화'].map((title, i) => ({
    id: String(i), title, createdAt: 1, updatedAt: 1, messages: [{ id: 'u' + i, role: 'user', content: 'hi' }],
  }))))
  await nextTick()
  const pick = async (title: string) => {
    find(root, n => n.tag === 'button' && n.props.title === title)!.props.onClick()
    await nextTick()
  }
  await pick('첫 대화')
  find(root, n => n.props.class === 'cm-title')!.props.onDblclick()
  await nextTick()
  find(root, n => n.props.class === 'cm-rename')!.props['onUpdate:modelValue']('첫 번째 작업')
  await pick('둘째 대화')
  expect(find(root, n => n.props.class === 'cm-title')!.textContent).toBe('둘째 대화')
  await pick('첫 번째 작업')
  expect(find(root, n => n.props.class === 'cm-title')!.textContent).toBe('첫 번째 작업')
})

it('named presets save explicitly, apply separately and delete only after confirmation', async () => {
  let items: any[] = []
  const apply = vi.fn()
  const reply = (preset?: any) => JSON.stringify({ ok: true, scope: 'chat', presets: items, preset })
  bridge.backend = {
    getInstructionPresets: (_scope: string, cb: Function) => cb(reply()),
    saveInstructionPreset: vi.fn((raw: string, cb: Function) => {
      const value = { ...JSON.parse(raw), id: 'one' }; items = [value]; cb(reply(value))
    }),
    deleteInstructionPreset: vi.fn((_raw: string, cb: Function) => { items = []; cb(reply()) }),
  }
  const root = new Node('root')
  app = renderer.createApp(InstructionPresets, { scope: 'chat', instructions: '내 지침', onApply: apply })
  app.mount(root); await nextTick()
  find(root, n => n.props['aria-label'] === '대화 지침 새 프리셋 이름')!.props['onUpdate:modelValue']('태그 작업')
  find(root, n => n.props['aria-label'] === '대화 지침 프리셋 내용')!.props['onUpdate:modelValue']('프리셋만의 다른 지침')
  await nextTick()
  await button(root, '새 프리셋 저장').props.onClick(); await nextTick()
  expect(apply).not.toHaveBeenCalled()
  expect(JSON.parse(bridge.backend.saveInstructionPreset.mock.calls[0][0])).toMatchObject({ scope: 'chat', instructions: '프리셋만의 다른 지침', name: '태그 작업' })
  button(root, '불러오기').props.onClick()
  expect(apply).toHaveBeenCalledWith('프리셋만의 다른 지침')
  button(root, '삭제').props.onClick(); await nextTick()
  expect(bridge.backend.deleteInstructionPreset).not.toHaveBeenCalled()
  await button(root, '삭제 확인').props.onClick(); await nextTick()
  expect(bridge.backend.deleteInstructionPreset).toHaveBeenCalledTimes(1)
  expect(apply).toHaveBeenCalledTimes(1)
  expect(root.textContent).toContain('현재 지침은 유지됩니다')
})

function presetBackend() {
  let items: any[] = []
  const reply = (scope: string, preset?: any) => JSON.stringify({ ok: true, scope, presets: items.filter(item => item.scope === scope), preset })
  return {
    getInstructionPresets: vi.fn((scope: string, cb: Function) => cb(reply(scope))),
    saveInstructionPreset: vi.fn((raw: string, cb: Function) => {
      const value = JSON.parse(raw); value.id ||= `preset-${items.length + 1}`
      items = [...items.filter(item => item.id !== value.id), value]
      bridge.handlers.get('instructionPresetsChanged')?.(reply(value.scope, value))
      cb(reply(value.scope, value))
    }),
    deleteInstructionPreset: vi.fn((raw: string, cb: Function) => {
      const value = JSON.parse(raw); items = items.filter(item => item.id !== value.id)
      bridge.handlers.get('instructionPresetsChanged')?.(reply(value.scope))
      cb(reply(value.scope))
    }),
    saveChatSchemaDraft: vi.fn((schemaText: string, cb: Function) => cb(JSON.stringify({ ok: true, schemaText }))),
  }
}

it('refreshes the top preset list after save, applies explicitly, and renames/deletes the same preset', async () => {
  bridge.backend = presetBackend()
  const root = await mountChat()
  const section = find(root, n => n.props['aria-label'] === '대화 지침 사용자 프리셋')!
  const prompt = find(root, n => n.props.id === 'chat-system-prompt')!
  const original = prompt.value
  const name = find(section, n => n.tag === 'input')!
  const contents = find(section, n => n.tag === 'textarea')!
  name.props['onUpdate:modelValue']('내 태그 지침')
  contents.props['onUpdate:modelValue']('테스트 전용 새 내용')
  await nextTick()
  await button(section, '새 프리셋 저장').props.onClick(); await nextTick()
  const select = find(root, n => n.props['aria-label'] === '지침 프리셋')!
  expect(select.textContent).toContain('내 태그 지침 · 내 프리셋')
  expect(find(section, n => n.tag === 'select')).toBeUndefined()
  expect(prompt.value).toBe(original)
  button(root, '선택한 지침 적용').props.onClick(); await nextTick()
  expect(prompt.value).toBe('테스트 전용 새 내용')
  name.props['onUpdate:modelValue']('이름 수정')
  contents.props['onUpdate:modelValue']('수정된 프리셋 내용')
  await nextTick()
  button(section, '선택 프리셋 이름·내용 수정').props.onClick(); await nextTick()
  await button(section, '덮어쓰기 확인').props.onClick(); await nextTick()
  expect(select.textContent).toContain('이름 수정 · 내 프리셋')
  expect(select.textContent).not.toContain('내 태그 지침 · 내 프리셋')
  expect(prompt.value).toBe('테스트 전용 새 내용')
  const row = find(root, n => n.props.class === 'cm-preset-row')!
  await button(row, '프리셋 새로고침').props.onClick(); await nextTick()
  expect(bridge.backend.getInstructionPresets.mock.calls.filter((c: any) => c[0] === 'chat')).toHaveLength(2)
  button(section, '삭제').props.onClick(); await nextTick()
  await button(section, '삭제 확인').props.onClick(); await nextTick()
  expect(select.textContent).not.toContain('이름 수정 · 내 프리셋')
  expect(prompt.value).toBe('테스트 전용 새 내용')
})

it('autosaves unfinished schema without blur, restores named schema buttons, and keeps the toggle unchanged', async () => {
  bridge.backend = presetBackend()
  const root = await mountChat()
  const schema = find(root, n => n.props.id === 'chat-json-schema')!
  schema.props['onUpdate:modelValue']('{"type":')
  await vi.advanceTimersByTimeAsync(400)
  expect(bridge.backend.saveChatSchemaDraft.mock.calls[0][0]).toBe('{"type":')
  expect(root.textContent).toContain('입력 내용 자동 저장됨')
  expect(localStorage.getItem('chatJsonSchemaPending')).toBe('0')
  const valid = '{"type":"object","properties":{"tags":{"type":"string"}}}'
  schema.props['onUpdate:modelValue'](valid)
  const section = find(root, n => n.props['aria-label'] === '구조화된 출력 사용자 프리셋')!
  find(section, n => n.tag === 'input')!.props['onUpdate:modelValue']('태그 JSON')
  await nextTick()
  await button(section, '새 프리셋 저장').props.onClick(); await nextTick()
  expect(JSON.parse(bridge.backend.saveInstructionPreset.mock.calls[0][0])).toMatchObject({ scope: 'schema', name: '태그 JSON', instructions: valid })
  schema.props['onUpdate:modelValue']('{"type":"string"}')
  await nextTick()
  button(section, '태그 JSON').props.onClick(); await nextTick()
  expect(schema.value).toBe(valid)
  expect(button(section, '태그 JSON').props['aria-pressed']).toBe(true)
  await vi.advanceTimersByTimeAsync(400)
  const calls = bridge.backend.saveChatSchemaDraft.mock.calls
  expect(calls[calls.length - 1][0]).toBe(valid)
  expect(find(root, n => n.tag === 'input' && n.props.type === 'checkbox')!.props['onUpdate:modelValue']).toBeDefined()
  expect(localStorage.getItem('chatStructuredEnabled')).not.toBe('1')
  expect(find(root, n => n.props['aria-label'] === '지침 프리셋')!.textContent).not.toContain('태그 JSON')
})

it('recovers an unacknowledged schema draft even if a stale disk read arrives after the new save', async () => {
  localStorage.setItem('chatJsonSchema', '{recover me')
  localStorage.setItem('chatJsonSchemaPending', '1')
  let restore: (raw: string) => void = () => {}
  bridge.backend = { ...presetBackend(), getUiPrefs: (cb: typeof restore) => { restore = cb } }
  const root = await mountChat()
  await vi.advanceTimersByTimeAsync(400)
  expect(bridge.backend.saveChatSchemaDraft.mock.calls[0][0]).toBe('{recover me')
  restore(JSON.stringify({ chatSettingsV2: { schemaText: '{"type":"string"}', systemPrompt: '복구된 지침', provider: 'lmstudio' } }))
  await nextTick()
  expect(find(root, n => n.props.id === 'chat-json-schema')!.value).toBe('{recover me')
  expect(find(root, n => n.props.id === 'chat-system-prompt')!.value).toBe('복구된 지침')
})

it('does not rewrite the thread file it just loaded and flushes a pending save on unmount', async () => {
  const root = new Node('root')
  app = renderer.createApp(ChatView)
  app.component('Icon', { render: () => h('span') })
  app.mount(root)
  await nextTick()
  const saved = { id: 'loaded', title: '저장된 대화', model: 'selected-model', createdAt: 1, updatedAt: 2,
    messages: [{ id: 'a1', role: 'assistant', content: '**이전 답**', createdAt: 1 }] }
  bridge.handlers.get('chatThreads')!(JSON.stringify([saved]))
  await nextTick()
  await vi.advanceTimersByTimeAsync(1000)
  expect(bridge.action.mock.calls.filter(call => call[0] === 'chat_save')).toHaveLength(0)

  find(root, n => n.props.class === 'cmp-input')!.props['onUpdate:modelValue']('저장될 질문')
  await nextTick()
  find(root, n => n.props.title === '보내기 (Enter)')!.props.onClick()
  await nextTick()
  await vi.advanceTimersByTimeAsync(100)   // 600ms 디바운스가 끝나기 전에 닫는다
  expect(bridge.action.mock.calls.filter(call => call[0] === 'chat_save')).toHaveLength(0)
  app!.unmount(); app = undefined
  const saves = bridge.action.mock.calls.filter(call => call[0] === 'chat_save')
  expect(saves).toHaveLength(1)
  const threads = saves[0][1].threads
  expect(JSON.stringify(threads)).toContain('저장될 질문')
  expect(threads.some((t: any) => t.id === 'loaded')).toBe(true)
})

it('re-renders only the streaming answer while token packets arrive', async () => {
  const render = vi.fn(chatMarkdown.renderMarkdown)
  markdownModule.createMarkdownMemo = () => chatMarkdown.createMarkdownMemo(render)
  onTestFinished(() => { markdownModule.createMarkdownMemo = chatMarkdown.createMarkdownMemo })
  const root = new Node('root')
  app = renderer.createApp(ChatView)
  app.component('Icon', { render: () => h('span') })
  app.mount(root)
  await nextTick()
  bridge.handlers.get('chatThreads')!('[]')
  await nextTick()
  const ask = async (text: string) => {
    find(root, n => n.props.class === 'cmp-input')!.props['onUpdate:modelValue'](text)
    await nextTick()
    find(root, n => n.props.title === '보내기 (Enter)')!.props.onClick()
    await nextTick()
    const sends = bridge.action.mock.calls.filter(call => call[0] === 'chat_send')
    return sends[sends.length - 1][1]
  }
  const OLD = '# 긴 이전 답\n\n- 항목 하나\n- 항목 둘'
  const first = await ask('첫 질문')
  bridge.handlers.get('chatDone')!(JSON.stringify({ id: first.id, ok: true, content: OLD }))
  await nextTick()
  const second = await ask('두 번째 질문')
  for (let packet = 0; packet < 5; packet++) {
    bridge.handlers.get('chatToken')!(JSON.stringify({ id: second.id, text: `조각${packet} ` }))
    await nextTick()
  }
  const answers: Node[] = []
  const collect = (node: Node) => { if (String(node.props.class).includes('msg-content md')) answers.push(node); node.children.forEach(collect) }
  collect(root)
  expect(answers.map(node => String(node.props.innerHTML))).toEqual([
    chatMarkdown.renderMarkdown(OLD), chatMarkdown.renderMarkdown('조각0 조각1 조각2 조각3 조각4 '),
  ])
  expect(render.mock.calls.filter(([source]) => source === OLD)).toHaveLength(1)
  expect(render.mock.calls.filter(([source]) => String(source).startsWith('조각0')).length).toBeGreaterThanOrEqual(5)
})

it('runs connection test with latency pill, renders capability badges, and sends extraction to T2I in overwrite or append mode', async () => {
  vi.stubGlobal('window', { addEventListener() {}, removeEventListener() {}, qt: { webChannelTransport: {} } })
  const root = await mountChat()
  find(root, n => String(n.props.title || '').startsWith('대화 설정'))!.props.onClick()
  await nextTick()

  // Switch to Gemini and verify capability badges + connection test feedback
  const provSelect = find(root, n => n.props['aria-label'] === '대화 공급자 빠른 전환')!
  provSelect.props['onUpdate:modelValue']('gemini')
  provSelect.props.onChange()
  await nextTick()

  const badges = find(root, n => n.props['aria-label'] === '모델 지원 기능')!
  expect(badges.textContent).toContain('클라우드')
  expect(badges.textContent).toContain('비전')
  expect(badges.textContent).toContain('JSON 미확인')
  expect(badges.textContent).not.toContain('JSON 지원')

  const testBtn = button(root, '연결 테스트')
  testBtn.props.onClick()
  await nextTick()
  const testCall = bridge.action.mock.calls.find(call => call[0] === 'chat_test_connection')
  expect(testCall).toBeDefined()
  expect(testCall![1].provider).toBe('gemini')
  bridge.handlers.get('chatProviderStatus')!(JSON.stringify({
    id: testCall![1].id,
    kind: 'connection_test',
    ok: true,
    provider: 'gemini',
    model: 'gemini-2.5-flash',
    latencyMs: 142,
    modelCount: 6,
    message: 'Google Gemini 연결 성공 · 6개 모델 (142ms)',
    error: '',
  }))
  await nextTick()
  expect(root.textContent).toContain('142ms')
  expect(root.textContent).toContain('연결 성공')

  // Extraction card T2I overwrite vs append mode
  button(root, 'WD SwinV2').props.onClick()
  await nextTick()
  find(root, n => n.props.class === 'chat-view')!.props.onDrop({
    preventDefault() {},
    dataTransfer: { files: [], getData: () => 'C:/fixture/sample.png' },
  })
  await nextTick()
  find(root, n => n.props.title === '보내기 (Enter)')!.props.onClick()
  await nextTick()
  const extractReq = bridge.action.mock.calls.find(call => call[0] === 'chat_extract_prompt')![1]
  bridge.handlers.get('chatGenerationEvent')!(JSON.stringify({
    id: extractReq.id,
    kind: 'extract_prompt',
    phase: 'complete',
    done: true,
    ok: true,
    results: [{ targetFamily: 'anima', prompt: '1girl, starry_sky', negativePrompt: 'blurry' }],
  }))
  await nextTick()
  const card = find(root, n => n.props['aria-label'] === '프롬프트 추출')!
  button(card, 'T2I로 보내기').props.onClick()
  expect(bridge.action).toHaveBeenCalledWith('pnginfo_send_prompt', {
    prompt: '1girl, starry_sky',
    negative: 'blurry',
  })

  bridge.widgets.main_prompt_text = 'masterpiece'
  bridge.widgets.neg_prompt_text = 'lowres'
  button(card, '기존에 추가').props.onClick()
  await nextTick()
  button(card, 'T2I로 보내기').props.onClick()
  expect(bridge.widgets.main_prompt_text).toBe('masterpiece, 1girl, starry_sky')
  expect(bridge.widgets.neg_prompt_text).toBe('lowres, blurry')
})

it('supports preset ON/OFF for plain chat and per-model presets that lock generation to that model', async () => {
  const root = await mountChat()
  const composer = () => find(root, n => n.props.class === 'cmp-input')!
  const sendBtn = () => find(root, n => n.props.title === '보내기 (Enter)')!
  const toggleBtn = () => find(root, n => n.props['aria-label'] === '대화 프리셋 사용')!

  // 1. Toggle preset OFF -> switches to plain chat and sends empty system prompt
  toggleBtn().props.onClick()
  await nextTick()
  expect(toggleBtn().props['aria-checked']).toBe(false)
  expect(find(root, n => n.props['aria-label'] === '모델별 대화 프리셋')).toBeUndefined()

  composer().props['onUpdate:modelValue']('오늘 점심 뭐 먹을까?')
  await nextTick()
  sendBtn().props.onClick()
  await nextTick()
  const plainSend = bridge.action.mock.calls.filter(call => call[0] === 'chat_send').pop()![1]
  expect(plainSend.system).toBe('')
  expect(plainSend.generation.mode).toBe('chat')
  bridge.handlers.get('chatDone')!(JSON.stringify({ id: plainSend.id, ok: true, content: '김치찌개 추천!' }))
  await nextTick()

  // 2. Toggle preset back ON and configure Anima-specific preset
  toggleBtn().props.onClick()
  await nextTick()
  expect(toggleBtn().props['aria-checked']).toBe(true)

  // Open settings, edit Anima tab, and apply Anima preset
  find(root, n => String(n.props.title || '').startsWith('대화 설정'))!.props.onClick()
  await nextTick()
  const animaTab = find(root, n => n.props.role === 'tab' && n.textContent.trim() === 'Anima')!
  animaTab.props.onClick()
  await nextTick()
  const promptBox = find(root, n => n.props.id === 'chat-system-prompt')!
  promptBox.props['onUpdate:modelValue']('Anima 전용 테스트 지침')
  promptBox.props.onChange()
  await nextTick()

  // Select Anima in the composer preset dropdown -> locks image model to Anima only
  const presetSelect = find(root, n => n.props['aria-label'] === '모델별 대화 프리셋')!
  presetSelect.props.onChange({ target: { value: 'anima' } })
  await nextTick()

  const imageModelSelect = find(root, n => n.props['aria-label'] === '이미지 생성 모델')!
  expect(imageModelSelect.options.map(o => o.props.value)).toEqual(['anima'])
  const modeSelect = find(root, n => n.props['aria-label'] === '채팅 또는 생성 모드')!
  expect(modeSelect.options.find(o => o.props.value === 'video')!.props.disabled).toBe(true)

  composer().props['onUpdate:modelValue']('은발 소녀 프롬프트 써줘')
  await nextTick()
  sendBtn().props.onClick()
  await nextTick()
  const animaSend = bridge.action.mock.calls.filter(call => call[0] === 'chat_send').pop()![1]
  expect(animaSend.system).toBe('Anima 전용 테스트 지침')
  expect(animaSend.generation.family).toBe('anima')
  bridge.handlers.get('chatDone')!(JSON.stringify({ id: animaSend.id, ok: true, content: 'silver hair, glowing eyes' }))
  await nextTick()

  // 3. Switch to H3 preset -> disables image mode and uses separate H3 prompt
  presetSelect.props.onChange({ target: { value: 'h3' } })
  await nextTick()
  expect(find(root, n => n.props['aria-label'] === '이미지 생성 모델')).toBeUndefined()
  expect(modeSelect.options.find(o => o.props.value === 'image')!.props.disabled).toBe(true)
  expect(modeSelect.options.find(o => o.props.value === 'video')!.props.disabled).toBe(false)

  composer().props['onUpdate:modelValue']('카메라 줌인 장면 프롬프트')
  await nextTick()
  sendBtn().props.onClick()
  await nextTick()
  const h3Send = bridge.action.mock.calls.filter(call => call[0] === 'chat_send').pop()![1]
  expect(h3Send.system).toContain('MiniMax H3')
  expect(h3Send.generation.family).toBe('h3')
})
