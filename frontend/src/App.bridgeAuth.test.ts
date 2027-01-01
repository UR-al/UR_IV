import { afterEach, expect, it, vi } from 'vitest'
import { connectAppBridge } from './composables/connectAppBridge'
import { createToasts } from './composables/useToasts'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('records one visible App error for the initial WS 1008 and for a mount after rejection', async () => {
  vi.useFakeTimers()
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.stubGlobal('window', Object.assign(new EventTarget(), { __AISTUDIO_WS_URL__: 'ws://bridge.test' }))
  vi.stubGlobal('location', { protocol: 'http:', hostname: 'bridge.test' })
  const sockets: Array<{ onclose?: (event: { code: number }) => void }> = []
  vi.stubGlobal('WebSocket', class {
    onclose?: (event: { code: number }) => void
    constructor() { sockets.push(this) }
  })
  const firstMount = createToasts()
  const ready = connectAppBridge(new AbortController().signal, firstMount.addToast)
  sockets[0].onclose?.({ code: 1008 })
  expect(await ready).toBe(false)
  expect(firstMount.toasts.value).toMatchObject([{ type: 'error', count: 1, msg: expect.stringMatching(/인증.*주소/) }])
  expect(firstMount.toastHistory.value).toHaveLength(1)

  const lateMount = createToasts()
  expect(await connectAppBridge(new AbortController().signal, lateMount.addToast)).toBe(false)
  expect(lateMount.toastHistory.value).toMatchObject([{ type: 'error', msg: expect.stringMatching(/인증.*주소/) }])
  expect(sockets).toHaveLength(1)
})
