import { afterEach, describe, expect, it } from 'vitest'
import type { ArtworkSurfaceId } from './artworkAssets'
import {
  getHubCardArtworkUrl,
  isBespokeHubWorldCover,
  PRIMARY_HUB_MODEL_ARTWORK_IDS,
  setHubCardCustomCover,
  type HubCardArtworkId,
} from './hubArtworks'

const ARTWORK_SURFACES: readonly ArtworkSurfaceId[] = [
  'cosmos',
  'botanical',
  'abyssal',
  'ember',
  'washi',
  'glacier',
]

const SECONDARY_IDS: readonly HubCardArtworkId[] = ['sdxl', 'creator', 'chat']

describe('hubArtworks', () => {
  afterEach(() => {
    for (const id of [...PRIMARY_HUB_MODEL_ARTWORK_IDS, ...SECONDARY_IDS]) {
      setHubCardCustomCover(id, null)
    }
  })

  it('provides 24 distinct bespoke covers across all 6 artwork themes and 4 primary models', () => {
    const urls = new Set<string>()
    for (const surface of ARTWORK_SURFACES) {
      for (const model of PRIMARY_HUB_MODEL_ARTWORK_IDS) {
        expect(isBespokeHubWorldCover(model, surface)).toBe(true)
        const url = getHubCardArtworkUrl(model, surface)
        expect(url).toBeTruthy()
        expect(url).toContain(`${surface}_${model}`)
        urls.add(url)
      }
    }
    expect(urls.size).toBe(24)
  })

  it('falls back to theme world backdrop for secondary cards and default covers on flat surfaces', () => {
    for (const surface of ARTWORK_SURFACES) {
      for (const id of SECONDARY_IDS) {
        expect(isBespokeHubWorldCover(id, surface)).toBe(false)
        expect(getHubCardArtworkUrl(id, surface)).toContain(`${surface}_world`)
      }
    }
    for (const id of [...PRIMARY_HUB_MODEL_ARTWORK_IDS, ...SECONDARY_IDS]) {
      expect(isBespokeHubWorldCover(id, 'flat')).toBe(false)
      expect(getHubCardArtworkUrl(id, 'flat')).toContain(id)
    }
  })

  it('honors safe custom cover overrides and ignores unsafe schemes', () => {
    const store = new Map<string, string>()
    const prevWindow = (globalThis as { window?: unknown }).window
    ;(globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => { store.set(k, v) },
        removeItem: (k: string) => { store.delete(k) },
      },
    }
    try {
      setHubCardCustomCover('anima', 'https://example.com/custom-anima.webp')
      expect(getHubCardArtworkUrl('anima', 'cosmos')).toBe('https://example.com/custom-anima.webp')

      setHubCardCustomCover('anima', 'javascript:alert(1)')
      expect(getHubCardArtworkUrl('anima', 'cosmos')).toContain('cosmos_anima')

      setHubCardCustomCover('anima', null)
      expect(getHubCardArtworkUrl('anima', 'cosmos')).toContain('cosmos_anima')
    } finally {
      if (prevWindow === undefined) delete (globalThis as { window?: unknown }).window
      else (globalThis as { window?: unknown }).window = prevWindow
    }
  })
})
