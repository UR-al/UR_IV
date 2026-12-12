import { computed, ref, watch } from 'vue'
import { getBackend, onBackendEvent } from '../bridge.js'
import { requestAction, useWidgetStore } from '../stores/widgetStore.js'
import { applyGenerationEvent, MAX_CHAT_IMAGES, type ChatArtifact, type ChatExtraction,
  type GenerationRequest, type GenerationState } from '../utils/chatGeneration'
import { appendPromptText } from '../utils/promptComments'
import { chatPromptFields } from '../utils/chatStructuredOutput'
import { createRefCountedSingleton } from '../utils/refCountedSingleton'
import { presetScopeMeta } from '../utils/chatSettings'
import { useChatPreferences } from './useChatPreferences'

/**
 * 대화 목록 · 보내기 · 스트리밍 받기 · 파일 저장.
 *
 * views/ChatView.vue 에서 **위치만 옮겼다** — 우하단 도크의 작은 대화 패널
 * (components/dock/ChatMiniPanel.vue)이 대화 탭과 같은 대화 목록을 쓰고, 한쪽에서 보낸 답이
 * 다른 쪽에도 흐르게 하려고. 상태는 Python 파일(config/chat_threads.json)에 저장한다 —
 * localStorage 는 이미지가 붙는 순간 5MB 를 넘겨 조용히 실패한다. 브리지: chat_load/chat_save/
 * chat_send/chat_stop, 시그널 chatThreads/chatToken/chatDone/chatGenerationEvent
 * (tests/test_bridge_contract.py 가 이름을 지킨다).
 *
 * 화면 일(스크롤 따라가기 · 입력칸 포커스)은 각 화면이 `onChatActivity` 로 받아서 한다 — 두 화면이
 * 동시에 떠 있어도 서로의 포커스를 뺏지 않게, 여기서는 DOM 을 만지지 않는다.
 */

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  createdAt: number
  images?: string[]
  model?: string
  thinking?: string
  evalCount?: number
  durationMs?: number
  doneReason?: string
  pending?: boolean
  requestId?: string
  error?: string
  structured?: boolean
  artifacts?: ChatArtifact[]
  extractions?: ChatExtraction[]
  generationRequest?: GenerationRequest
  generation?: GenerationState
}
export interface ChatThread {
  id: string
  title: string
  model: string
  createdAt: number
  updatedAt: number
  messages: ChatMessage[]
}

/**
 * 화면이 따라 할 일.
 * - `thread-opened`: 저절로(불러오기 · 빈 목록 · 마지막 대화 삭제) 빈 대화가 열렸다 — 대화 탭은 입력칸에 포커스.
 * - `asked`: 새 요청을 보냈다 — 맨 아래를 따라가기 시작.
 * - `stream`: 답이 자랐다(토큰 · 생각 · 생성 진행 · 끝) — 맨 아래를 보고 있었으면 계속 맨 아래.
 */
export type ChatActivity = 'thread-opened' | 'asked' | 'stream'
export type T2iPromptTransferMode = 'overwrite' | 'append'

export const chatUid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8)

function createChatSession() {
  const prefs = useChatPreferences()
  const threads = ref<ChatThread[]>([])
  const activeId = ref('')
  const busyId = ref('')
  const listeners = new Set<(kind: ChatActivity) => void>()
  function notify(kind: ChatActivity) {
    for (const listener of [...listeners]) { try { listener(kind) } catch {} }
  }
  /** 화면이 스크롤·포커스를 맞추려고 듣는다. 돌려받은 함수로 해제. */
  function onChatActivity(listener: (kind: ChatActivity) => void) {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }

  const active = computed(() => threads.value.find((t) => t.id === activeId.value) || null)
  const now = ref(Date.now())
  let clock: ReturnType<typeof setInterval> | undefined
  watch(busyId, id => {
    clearInterval(clock)
    if (id) {
      now.value = Date.now()
      clock = setInterval(() => { now.value = Date.now() }, 1000)
    }
  }, { flush: 'sync' })
  function elapsedSeconds(message: ChatMessage) {
    const duration = Math.max(message.generation?.elapsedMs || 0, message.pending ? now.value - message.createdAt : 0)
    return Math.floor(duration / 1000)
  }
  /** 최근 것이 위 — 대화 탭 목록(검색 필터 전)과 도크 패널의 대화 고르기가 같은 순서를 쓴다. */
  const sortedThreads = computed(() => [...threads.value].sort((a, b) => b.updatedAt - a.updatedAt))

  // ── 저장 — 파일로, 지연해서 ──
  let saveTimer: ReturnType<typeof setTimeout> | null = null
  // 방금 파일에서 읽어 온 목록을 그대로 다시 쓰지 않게, 불러온 직후의 변경 알림 한 번은 건너뛴다
  let skipLoadedSave = false
  let historyLoaded = false
  let disposed = false
  function saveNow() {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null }
    const snapshot = threads.value.map((t) => ({
      ...t,
      messages: t.messages.filter((m) => !m.pending).map(({ pending, requestId, ...rest }) => rest),
    }))
    requestAction('chat_save', { threads: snapshot })
  }
  function scheduleSave() {
    if (!historyLoaded) return
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(saveNow, 600)
  }
  /** 대기 중인 저장을 지금 보낸다 — 탭 전환·창 닫기 직전 600ms 안의 변경을 잃지 않게. */
  function flushSave() {
    if (saveTimer) saveNow()
  }
  // 스레드 메타(id·제목)만 얕게 감시한다 — base64 이미지가 포함된 messages 트리 deep watch 제거(P-01).
  // 메시지 변경은 sendMessage/clearThread/removeThread/onDone/onGeneration 에서 명시적으로 scheduleSave() 한다.
  watch(
    () => threads.value.map((t) => `${t.id}\0${t.title}`),
    (next, prev) => {
      if (skipLoadedSave || !prev) return
      if (next.length !== prev.length || next.some((v, i) => v !== prev[i])) scheduleSave()
    },
    { flush: 'sync' },
  )

  // ── 대화 목록 ──
  /** 빈 대화를 연다(이미 빈 대화가 있으면 그걸 쓴다 — 빈 것이 쌓이지 않게). 포커스는 부르는 화면이 한다. */
  function newThread() {
    const empty = threads.value.find((t) => !t.messages.length)
    if (empty) { activeId.value = empty.id; return }
    const t: ChatThread = { id: chatUid(), title: '', model: prefs.model.value, createdAt: Date.now(), updatedAt: Date.now(), messages: [] }
    threads.value.unshift(t)
    activeId.value = t.id
  }
  function openEmptyThread() { newThread(); notify('thread-opened') }
  function stopIfAnswering(thread: ChatThread | undefined) {
    // The target is captured when the dialog opens; another thread stays untouched.
    if (busyId.value && thread?.messages.some(m => m.requestId === busyId.value)) stop()
  }
  /** 대화 내용 비우기(확인은 화면이 받는다). */
  function clearThread(id: string) {
    const thread = threads.value.find(t => t.id === id)
    stopIfAnswering(thread)
    if (thread) { thread.messages = []; thread.title = ''; thread.updatedAt = Date.now(); scheduleSave() }
  }
  /** 대화 삭제(확인은 화면이 받는다). 마지막 대화였으면 빈 대화를 새로 연다. */
  function removeThread(id: string) {
    const thread = threads.value.find(t => t.id === id)
    stopIfAnswering(thread)
    if (!thread) return
    threads.value = threads.value.filter(t => t.id !== thread.id)
    if (activeId.value === thread.id) activeId.value = threads.value[0]?.id || ''
    if (!threads.value.length) openEmptyThread()
    scheduleSave()
  }

  // ── 보내기 · 받기 ──
  /** 사용자 메시지를 붙이고 답을 요청한다. 스키마 검사 · 입력칸 비우기는 부르는 화면이 한다. */
  function sendMessage(thread: ChatThread, text: string, images: string[], request: GenerationRequest) {
    if (busyId.value) return false
    const effective = prefs.enforcePresetRequest(request)
    if (images.length > MAX_CHAT_IMAGES || (effective.mode === 'extract_prompt' && !images.length)) {
      requestAction('show_toast', { type: 'warning', msg: images.length
        ? `이미지는 최대 ${MAX_CHAT_IMAGES}장까지 첨부할 수 있습니다.` : '프롬프트를 추출할 이미지를 첨부하세요.' })
      return false
    }
    const user: ChatMessage = { id: chatUid(), role: 'user', content: text, createdAt: Date.now() }
    user.generationRequest = { ...effective, hadImage: images.length > 0 }
    user.generationRequest.tagger ??= prefs.defaultTagger.value
    if (effective.mode === 'extract_prompt' && (effective.family === 'current' || effective.family === 'sdxl')) user.generationRequest.family = 'anima'
    if (images.length) user.images = [...images]
    thread.messages.push(user)
    if (!thread.title) thread.title = (text || '이미지').replace(/\s+/g, ' ').slice(0, 36)
    scheduleSave()
    ask(thread)
    return true
  }
  function generateFromExtraction(message: ChatMessage, index = 0) {
    const item = message.extractions?.[index]
    const thread = threads.value.find(t => t.messages.some(m => m.id === message.id))
    if (!thread || !item?.prompt || busyId.value) return false
    const locked = prefs.activeModelLock.value
    if (locked && locked !== item.family) {
      const lockLabel = presetScopeMeta(locked).shortLabel
      const itemLabel = presetScopeMeta(item.family).shortLabel
      requestAction('show_toast', {
        type: 'warning',
        msg: `${lockLabel} 프리셋 적용 중에는 ${lockLabel} 모델만 사용할 수 있습니다. 프리셋을 공통 또는 ${itemLabel}로 바꾸세요.`,
      })
      return false
    }
    return sendMessage(thread, item.prompt, [], {
      mode: item.family === 'h3' ? 'video' : 'image', family: item.family,
      duration: prefs.generationRequest.value.duration, denoise: prefs.generationRequest.value.denoise,
      negativePrompt: item.negativePrompt,
    })
  }
  function transferPrompt(cleaned: string, cleanedNeg: string, mode: T2iPromptTransferMode) {
    if (!cleaned) {
      requestAction('show_toast', { type: 'warning', msg: '전송할 프롬프트가 비어 있습니다.' })
      return false
    }
    const store = typeof useWidgetStore === 'function' ? useWidgetStore() : null
    if (mode === 'append') {
      if (store?.widgets) {
        const current = String(store.widgets.main_prompt_text || '').trim().replace(/[,\s]+$/, '')
        store.widgets.main_prompt_text = appendPromptText(current, cleaned)
        if (cleanedNeg) {
          const currentNeg = String(store.widgets.neg_prompt_text || '').trim().replace(/[,\s]+$/, '')
          store.widgets.neg_prompt_text = appendPromptText(currentNeg, cleanedNeg)
        }
        requestAction('show_toast', { type: 'success', msg: 'T2I 기존 프롬프트에 추가했습니다.' })
        return true
      }
    }
    requestAction('pnginfo_send_prompt', { prompt: cleaned, negative: cleanedNeg || String(store?.widgets?.neg_prompt_text || '') })
    return true
  }
  function sendPromptToT2i(prompt: string, negativePrompt = '', mode: T2iPromptTransferMode = 'overwrite') {
    const fields = chatPromptFields(prompt)
    if (fields && !fields.prompt) {
      requestAction('show_toast', { type: 'warning', msg: 'JSON에서 prompt, tags 또는 caption을 찾을 수 없습니다. 원문을 복사해 주세요.' })
      return false
    }
    return transferPrompt(fields?.prompt ?? prompt.trim(), negativePrompt.trim() || fields?.negative || '', mode)
  }
  function sendExtractionToT2i(message: ChatMessage, index = 0, mode: T2iPromptTransferMode = 'overwrite') {
    const item = message.extractions?.[index]
    if (!item?.prompt) return false
    return transferPrompt(item.prompt.trim(), item.negativePrompt?.trim() || '', mode)
  }
  function ask(thread: ChatThread, retryRequest?: GenerationRequest) {
    const requestId = chatUid()
    const latestUser = [...thread.messages].reverse().find(m => m.role === 'user')
    const request = { ...(retryRequest || latestUser?.generationRequest || prefs.generationRequest.value) }
    const model = prefs.model.value
    const assistant: ChatMessage = { id: chatUid(), role: 'assistant', content: '', createdAt: Date.now(), pending: true, requestId, model }
    assistant.generationRequest = request
    assistant.structured = prefs.usesStructuredOutput(request)
    if (request.mode === 'extract_prompt') assistant.generation = { kind: 'extract_prompt', phase: 'prepare', message: '모델 준비', progress: 0 }
    thread.messages.push(assistant)
    thread.model = model
    thread.updatedAt = Date.now()
    busyId.value = requestId
    notify('asked')
    const payload = {
      id: requestId,
      ...prefs.requestSettings(request),
      generation: request,
      messages: thread.messages
        .filter((m) => !m.pending && !m.error)
        .map((m) => ({ role: m.role, content: m.content, images: m.images })),
    }
    if (request.mode === 'extract_prompt') requestAction('chat_extract_prompt', payload)
    else requestAction('chat_send', payload)
  }
  function stop() {
    if (!busyId.value) return
    requestAction('chat_stop', { id: busyId.value })
  }
  /**
   * 마지막 답을 같은 요청으로 다시 받는다. `check` 는 그 요청을 보내도 되는지(스키마 초안 등)를
   * 화면이 판단한다 — 안 되면 false 를 돌려주고 스스로 알린다.
   */
  function regenerate(check: (request: GenerationRequest) => boolean = () => true) {
    const thread = active.value
    if (!thread || busyId.value) return
    const last = thread.messages[thread.messages.length - 1]
    const request = last?.generationRequest || [...thread.messages].reverse().find(m => m.role === 'user')?.generationRequest || prefs.generationRequest.value
    if (!check(request)) return
    if (last?.role === 'assistant') {
      thread.messages.pop()
      scheduleSave()
    }
    ask(thread, request)
  }
  function findPending(requestId: string): ChatMessage | null {
    if (!requestId || requestId !== busyId.value) return null
    for (const t of threads.value) {
      const m = t.messages.find((x) => x.requestId === requestId)
      if (m) return m
    }
    return null
  }
  function onToken(json: string) {
    try {
      const { id, text, thinking } = JSON.parse(json)
      const m = findPending(id)
      if (!m) return
      if (thinking) m.thinking = (m.thinking || '') + thinking
      if (!text) { if (thinking) notify('stream'); return }
      m.content += text
      notify('stream')
    } catch {}
  }
  function onDone(json: string) {
    try {
      const d = JSON.parse(json)
      const m = findPending(d.id)
      if (m) {
        if (typeof d.content === 'string' && d.content.length >= m.content.length) m.content = d.content
        if (!d.ok) m.error = d.error || '응답을 받지 못했습니다'
        else if (d.stopped) m.error = m.content ? '' : '중지됨'
        if (typeof d.evalCount === 'number') m.evalCount = d.evalCount
        if (typeof d.durationMs === 'number') m.durationMs = d.durationMs
        if (typeof d.doneReason === 'string' && d.doneReason) m.doneReason = d.doneReason
        m.pending = false
        delete m.requestId
        const t = threads.value.find((x) => x.messages.includes(m))
        if (t) t.updatedAt = Date.now()
        // 끝나면 액션 줄·메타가 생기고 생각 블록이 접혀 높이가 바뀐다 — 보고 있던 맨 아래를 지킨다
        notify('stream')
        scheduleSave()
      }
      if (busyId.value === d.id) busyId.value = ''
    } catch { /* a malformed packet cannot end the current request */ }
  }
  function onGeneration(json: string) {
    try {
      const event = JSON.parse(json)
      const message = findPending(event.id)
      if (!message) {
        // A thread can be removed while its backend stop request is still in flight.
        if (event.done && event.id === busyId.value) busyId.value = ''
        return
      }
      if (!applyGenerationEvent(message, event)) return
      // Auto mode may route to media after sending: this is not a JSON response.
      message.structured = false
      if (event.model) message.model = String(event.model)
      const thread = threads.value.find(t => t.messages.includes(message))
      if (thread) thread.updatedAt = Date.now()
      if (event.done && busyId.value === event.id) {
        if (message.generation && !Number.isFinite(event.elapsedMs)) message.generation.elapsedMs = Math.max(0, Date.now() - message.createdAt)
        busyId.value = ''
      }
      notify('stream')
      if (event.done) scheduleSave()
    } catch { /* unrelated or malformed events do not release another request */ }
  }

  // ── 시작 — 예전 ChatView onMounted 의 대화 부분 ──
  const unsubs: Array<() => void> = []
  unsubs.push(onBackendEvent('chatThreads', (json: string) => {
    try {
      const list = JSON.parse(json)
      if (Array.isArray(list) && !historyLoaded) {
        // 파일에서 막 읽은 목록 — 이 대입으로 생기는 저장 한 번은 건너뛴다(같은 내용 재기록 방지).
        // 불러오기가 목록을 통째로 바꾸므로 그 전에 걸린 저장도 의미가 없다.
        if (saveTimer) { clearTimeout(saveTimer); saveTimer = null }
        // The fallback thread may already contain an in-flight request when the host finishes reading history.
        // Keep that exact message object and merge its thread before permitting whole-history saves.
        const local = threads.value.filter(thread => thread.messages.length || thread.title)
        const localIds = new Set(local.map(thread => thread.id))
        historyLoaded = true
        skipLoadedSave = true
        try {
          threads.value = [...local, ...list.filter(thread => thread && !localIds.has(thread.id))]
          if (!active.value) openEmptyThread()
        } finally {
          skipLoadedSave = false
        }
        if (local.length) scheduleSave()
        return
      }
    } catch {}
    // GemmaStudio 처럼 열 때마다 빈 새 대화에서 시작한다 — 기존 기록은 목록에 남는다
    if (!activeId.value) openEmptyThread()
  }))
  unsubs.push(onBackendEvent('chatToken', onToken))
  unsubs.push(onBackendEvent('chatDone', onDone))
  unsubs.push(onBackendEvent('chatGenerationEvent', onGeneration))
  window.addEventListener('beforeunload', flushSave)
  getBackend().then(() => { if (!disposed && !historyLoaded) requestAction('chat_load') }).catch(() => {})
  // 백엔드가 목록을 안 돌려줘도(웹 모드·개발 서버) 빈 대화 하나는 있어야 입력이 된다
  const emptyFallback = setTimeout(() => { if (!threads.value.length) openEmptyThread() }, 1500)

  function dispose() {
    disposed = true
    clearTimeout(emptyFallback); clearInterval(clock)
    unsubs.forEach((u) => { try { u() } catch {} })
    window.removeEventListener('beforeunload', flushSave)
    flushSave()   // 예전엔 타이머만 지워 마지막 600ms 안의 변경이 사라졌다
    listeners.clear()
  }

  return {
    api: {
      threads, activeId, busyId, active, sortedThreads,
      onChatActivity, newThread, clearThread, removeThread,
      sendMessage, stop, regenerate, flushSave, elapsedSeconds,
      generateFromExtraction, sendPromptToT2i, sendExtractionToT2i,
    },
    dispose,
  }
}

export type ChatSession = ReturnType<typeof createChatSession>['api']

/** 대화 목록 — 대화 탭과 도크 대화 패널이 같은 것을 쓴다(쓰는 곳이 있는 동안만 산다). */
export const useChatSession = createRefCountedSingleton(createChatSession)
