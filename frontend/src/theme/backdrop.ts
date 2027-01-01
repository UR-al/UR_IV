import { ARTWORK_SURFACE_IDS, type ArtworkSurfaceId } from './artworkAssets'

export const DEFAULT_REVEAL = 26
export const MAX_REVEAL = 55
export type Backdrops = Record<ArtworkSurfaceId, { connected: boolean; amount: number }>

// Keep the last percentage when switching to the original, divided layout.
export function normalizeBackdrops(raw?: unknown): Backdrops {
  const source = raw && typeof raw === 'object' ? raw as Partial<Backdrops> : {}
  const result = {} as Backdrops
  for (const id of ARTWORK_SURFACE_IDS) {
    const value = source[id]?.amount
    result[id] = {
      connected: source[id]?.connected !== false,
      amount: typeof value === 'number' && Number.isFinite(value)
        ? Math.max(0, Math.min(MAX_REVEAL, Math.round(value)))
        : DEFAULT_REVEAL,
    }
  }
  return result
}
