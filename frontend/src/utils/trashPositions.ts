import { isSameImagePath } from './imageDeleteResult'

type Position = { path: string; index: number; before?: string; after?: string; folder: string }

export function trashResult(raw: unknown): Record<string, unknown> | null {
  try {
    const value = typeof raw === 'string' ? JSON.parse(raw) : raw
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null
  } catch { return null }
}

/** Mirror host broadcasts only for items this list actually contained.
 * This does not grant a different tab ownership of the Undo shortcut. */
export function trackTrashPositions() {
  const removed = new Map<string, Position>()
  function remember(raw: unknown, list: string[], folder = '') {
    const data = trashResult(raw)
    if (data?.removed !== true || data.ok !== true || typeof data.path !== 'string'
      || typeof data.undo_token !== 'string' || !data.undo_token) return
    const path = data.path
    const index = list.findIndex(p => isSameImagePath(p, path))
    if (index < 0) return
    removed.set(data.undo_token, { path: list[index], index, before: list[index - 1], after: list[index + 1], folder })
    if (removed.size > 30) removed.delete(removed.keys().next().value!)
  }
  function restore(raw: unknown, list: string[], folder = '') {
    const data = trashResult(raw)
    if (data?.ok !== true || data.restored !== true || typeof data.path !== 'string' || typeof data.undo_token !== 'string') return
    const pos = removed.get(data.undo_token)
    if (!pos || !isSameImagePath(pos.path, data.path)) return
    removed.delete(data.undo_token)
    if (folder !== pos.folder || list.some(p => isSameImagePath(p, pos.path))) return
    const before = list.findIndex(p => isSameImagePath(p, pos.before))
    const after = list.findIndex(p => isSameImagePath(p, pos.after))
    const index = before >= 0 ? before + 1 : after >= 0 ? after : Math.min(pos.index, list.length)
    list.splice(index, 0, pos.path)
    return pos.path
  }
  function expire(data: Record<string, unknown> | null) {
    const expired = new Set<string>()
    if (Array.isArray(data?.expired_undo_tokens)) {
      for (const token of data.expired_undo_tokens) {
        if (typeof token !== 'string') continue
        removed.delete(token)
        expired.add(token)
      }
    }
    return expired
  }
  return { remember, restore, expire }
}
