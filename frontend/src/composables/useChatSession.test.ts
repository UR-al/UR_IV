import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'

const mocks = vi.hoisted(() => {
  const handlers = new Map<string, Set<(json: string) => void>>()
  return {
    handlers,
    actionSpy: vi.fn(),
    widgets: { main_prompt_text: '', neg_prompt_text: '' } as Record<string, string>,
    onBackendEvent: vi.fn((event: string, fn: (json: string) => void) => {
      if (!handlers.has(event)) handlers.set(event, new Set())
      handlers.get(event)!.add(fn)
      return () => { handlers.get(event)?.delete(fn) }
    }),
    emit(event: string, payload: unknown) {
      const raw = typeof payload === 'string' ? payload : JSON.stringify(payload)
      for (const fn of [...(handlers.get(event) || [])]) fn(raw)
    },
  }
})

vi.mock('../bridge.js', () => ({ onBackendEvent: mocks.onBackendEvent, getBackend: async () => null }))
vi.mock('../stores/widgetStore.js', () => ({
  requestAction: mocks.actionSpy,
  useWidgetStore: () => ({ widgets: mocks.widgets, requestAction: mocks.actionSpy }),
}))

describe('useChatSession save throttling (P-01)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    mocks.handlers.clear()
    mocks.actionSpy.mockReset()
    mocks.widgets.main_prompt_text = ''
    mocks.widgets.neg_prompt_text = ''
    const storage = { getItem: () => null, setItem: () => {}, removeItem: () => {} }
    vi.stubGlobal('localStorage', storage)
    vi.stubGlobal('window', {
      localStorage: storage,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('does not trigger chat_save on streaming tokens, and saves on sendMessage and onDone', async () => {
    vi.resetModules()
    const { useChatSession } = await import('./useChatSession')
    const scope = effectScope()
    const session = scope.run(() => useChatSession())!

    mocks.emit('chatThreads', [])
    vi.advanceTimersByTime(1000)
    expect(mocks.actionSpy.mock.calls.filter(([name]) => name === 'chat_save')).toHaveLength(0)

    const thread = session.active.value!
    session.sendMessage(thread, 'hello', [], { mode: 'text' } as any)
    vi.advanceTimersByTime(700)
    expect(mocks.actionSpy.mock.calls.filter(([name]) => name === 'chat_save')).toHaveLength(1)

    const reqId = session.busyId.value
    mocks.actionSpy.mockClear()

    // 50개 토큰 스트리밍 동안 chat_save 는 호출되지 않아야 한다
    for (let i = 0; i < 50; i++) {
      mocks.emit('chatToken', { id: reqId, text: 'a' })
      vi.advanceTimersByTime(100)
    }
    vi.advanceTimersByTime(1000)
    expect(mocks.actionSpy.mock.calls.filter(([name]) => name === 'chat_save')).toHaveLength(0)

    // 완료(chatDone) 시점에만 1회 저장한다
    mocks.emit('chatDone', { id: reqId, ok: true, content: 'a'.repeat(50) })
    vi.advanceTimersByTime(700)
    expect(mocks.actionSpy.mock.calls.filter(([name]) => name === 'chat_save')).toHaveLength(1)

    scope.stop()
  })
  it('keeps up to four ordered extraction results, retries with the original settings and generates from the selected card', async () => {
    const { useChatSession } = await import('./useChatSession')
    const scope = effectScope()
    try {
      const session = scope.run(useChatSession)!
      mocks.emit('chatThreads', [])
      const thread = session.active.value!
      const request = { mode: 'extract_prompt', family: 'h3', tagger: 'vlm', extractMode: 'detailed',
        duration: 5, denoise: .65 } as const
      const images = ['a', 'b', 'c', 'd']
      expect(session.sendMessage(thread, '', [...images, 'e'], request)).toBe(false)
      expect(session.sendMessage(thread, '', [], request)).toBe(false)
      expect(thread.messages).toHaveLength(0)
      expect(session.sendMessage(thread, '', images, request)).toBe(true)
      const id = session.busyId.value
      expect(mocks.actionSpy).toHaveBeenCalledWith('chat_extract_prompt', expect.objectContaining({
        messages: [{ role: 'user', content: '', images }], schema: undefined,
        generation: expect.objectContaining({ family: 'h3', tagger: 'vlm', extractMode: 'detailed' }),
      }))
      mocks.emit('chatGenerationEvent', { id, phase: 'writing', kind: 'extract_prompt', elapsedMs: 1500 })
      vi.advanceTimersByTime(2200)
      expect(session.elapsedSeconds(thread.messages[1]!)).toBe(2)
      session.stop()
      expect(mocks.actionSpy).toHaveBeenCalledWith('chat_stop', { id })
      mocks.emit('chatGenerationEvent', { id, done: true, stopped: true, ok: false, kind: 'extract_prompt',
        results: [{ prompt: 'partial', targetFamily: 'h3' }] })
      expect(thread.messages[1]!.extractions).toBeUndefined()
      expect(session.busyId.value).toBe('')
      session.regenerate()
      const retryId = session.busyId.value
      expect(retryId).not.toBe(id)
      mocks.emit('chatGenerationEvent', { id: retryId, done: true, ok: true, kind: 'extract_prompt',
        results: images.map(prompt => ({ prompt, targetFamily: 'h3', negativePrompt: 'still frame' })) })
      const result = thread.messages[1]!
      expect(result.extractions?.map(item => item.prompt)).toEqual(images)
      expect(session.generateFromExtraction(result, 2)).toBe(true)
      const sent = mocks.actionSpy.mock.calls.filter(([name]) => name === 'chat_send')
      const payload = sent[sent.length - 1]![1]
      expect(payload.messages[payload.messages.length - 1]).toEqual({ role: 'user', content: 'c', images: undefined })
      expect(payload.generation).toMatchObject({ family: 'h3', mode: 'video', negativePrompt: 'still frame', hadImage: false })
    } finally { scope.stop() }
  })
  it('merges a late history load with a live fallback thread before any whole-history save', async () => {
    const { useChatSession } = await import('./useChatSession')
    const scope = effectScope()
    try {
      const session = scope.run(useChatSession)!
      vi.advanceTimersByTime(1600)
      const local = session.active.value!
      session.sendMessage(local, 'hello', [], { mode: 'chat', family: 'current', duration: 5, denoise: .65 })
      const requestId = session.busyId.value
      vi.advanceTimersByTime(1000)
      expect(mocks.actionSpy.mock.calls.some(([name]) => name === 'chat_save')).toBe(false)
      mocks.emit('chatThreads', [{ id: 'history', title: '이전 대화', messages: [], model: '', createdAt: 0, updatedAt: 0 }])
      mocks.emit('chatDone', { id: requestId, ok: true, content: 'hello back' })
      vi.advanceTimersByTime(700)
      expect(session.active.value!.id).toBe(local.id)
      expect(session.active.value!.messages[1]!.content).toBe('hello back')
      expect(session.busyId.value).toBe('')
      const writes = mocks.actionSpy.mock.calls.filter(([name]) => name === 'chat_save')
      expect(writes).toHaveLength(1)
      expect(writes[0]![1].threads.map((thread: { id: string }) => thread.id)).toEqual([local.id, 'history'])
    } finally { scope.stop() }
  })

  it('sends only the selected prompt fields and keeps existing negatives when absent', async () => {
    const { useChatSession } = await import('./useChatSession')
    const scope = effectScope()
    try {
      const session = scope.run(useChatSession)!
      const json = { prompt: 'forest, rain', negative_prompt: 'blur', explanation_ko: '설명' }
      session.sendPromptToT2i(JSON.stringify(json))
      expect(mocks.actionSpy).toHaveBeenLastCalledWith('pnginfo_send_prompt', { prompt: 'forest, rain', negative: 'blur' })
      mocks.widgets.neg_prompt_text = 'keep this'
      session.sendPromptToT2i('sunset')
      expect(mocks.actionSpy).toHaveBeenLastCalledWith('pnginfo_send_prompt', { prompt: 'sunset', negative: 'keep this' })
      session.sendPromptToT2i(JSON.stringify({ tags: ['river', 'rain'], caption: 'The river shines.', explanation_ko: '설명' }))
      expect(mocks.actionSpy).toHaveBeenLastCalledWith('pnginfo_send_prompt', {
        prompt: 'river, rain\nThe river shines.', negative: 'keep this',
      })
      session.sendPromptToT2i('```json\n' + JSON.stringify(json) + '\n```', '', 'append')
      expect(mocks.widgets.main_prompt_text).toBe('forest, rain')
      expect(mocks.widgets.neg_prompt_text).toBe('keep this, blur')
      mocks.actionSpy.mockClear()
      expect(session.sendPromptToT2i('{"just_notes":"not a prompt"}')).toBe(false)
      expect(mocks.actionSpy).not.toHaveBeenCalledWith('pnginfo_send_prompt', expect.anything())
    } finally { scope.stop() }
  })

  it('sends prompts to T2I in explicit overwrite vs append modes', async () => {
    const { useChatSession } = await import('./useChatSession')
    const scope = effectScope()
    try {
      const session = scope.run(useChatSession)!
      expect(session.sendPromptToT2i('1girl, moonlit_garden', 'bad_hands', 'overwrite')).toBe(true)
      expect(mocks.actionSpy).toHaveBeenCalledWith('pnginfo_send_prompt', {
        prompt: '1girl, moonlit_garden',
        negative: 'bad_hands',
      })

      mocks.widgets.main_prompt_text = 'best_quality, solo'
      mocks.widgets.neg_prompt_text = 'lowres'
      expect(session.sendPromptToT2i('silver_hair, blue_eyes', 'blurry', 'append')).toBe(true)
      expect(mocks.widgets.main_prompt_text).toBe('best_quality, solo, silver_hair, blue_eyes')
      expect(mocks.widgets.neg_prompt_text).toBe('lowres, blurry')
    } finally { scope.stop() }
  })
})
