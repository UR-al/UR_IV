import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'
import { useGalleryTrash } from './useGalleryTrash'

const actions = vi.hoisted(() => vi.fn(() => true))
vi.mock('../stores/widgetStore.js', () => ({ requestAction: actions }))
afterEach(() => { actions.mockClear() })

describe('Gallery trash', () => {
  it('reduces its undo count after the shared session budget evicts older copies', () => {
    const scope = effectScope()
    try {
      const t = scope.run(() => useGalleryTrash(ref(['a.png', 'b.png']), () => 'here'))!
      t.trash(['a.png', 'b.png'])
      const [name, req] = actions.mock.lastCall as unknown as [string, { request_id: string }]
      t.accept({ action: name, request_id: req.request_id, undo_tokens: ['a', 'b'] })
      t.remember(JSON.stringify({ path: 'c.png', removed: true, ok: true, expired_undo_tokens: ['a'] }))
      expect(t.count.value).toBe(1)
      t.remember({ path: 'd.png', removed: false, ok: false, expired_undo_tokens: ['b'] })
      expect(t.count.value).toBe(0)
      expect(t.undo()).toBe(false)
    } finally { scope.stop() }
  })

  it('only undoes its own group, retains retryable tokens and ignores unrelated results', () => {
    const scope = effectScope()
    try {
      const files = ref(['a.png', 'b.png', 'c.png'])
      const t = scope.run(() => useGalleryTrash(files, () => 'here'))!
      t.trash(['a.png', 'b.png'])
      const [name, req] = actions.mock.lastCall as unknown as [string, { request_id: string }]
      expect(name).toBe('gallery_batch_trash')
      t.accept({ action: name, request_id: 'other', undo_tokens: ['foreign'] })
      expect(t.count.value).toBe(0)
      t.accept({ action: name, request_id: req.request_id, undo_tokens: ['a', 'b'] })
      expect(t.count.value).toBe(2)
      expect(t.undo()).toBe(true)
      expect(t.undo()).toBe(false)
      const [kind, undo] = actions.mock.lastCall as unknown as [string, { request_id: string }]
      expect(kind).toBe('gallery_batch_restore')
      t.accept({ action: name, request_id: req.request_id, undo_tokens: ['expired'] })
      t.accept({ action: kind, request_id: undo.request_id, retry_tokens: ['b', 'foreign'] })
      expect(t.count.value).toBe(1)
      t.undo()
      expect(actions).toHaveBeenLastCalledWith(kind, { undo_tokens: ['b'], request_id: expect.any(String) })
    } finally { scope.stop() }
  })
})
