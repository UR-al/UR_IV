import { ARTWORK_SURFACE_IDS, type ArtworkSurfaceId } from '../artworkAssets'

export type LoaderKind = 'full' | 'compact'
export type LoaderVariant = 'A' | 'B'
export type LoaderOptions = Record<ArtworkSurfaceId, Record<LoaderKind, LoaderVariant>>

// The first entry is A. Only the eclipse and ocean have an alternate full scene.
export const DESIGNS = {
  cosmos:    { full: ['개기일식', '일식과 별궤적'], compact: ['별의 일주', '별자리'], pivot: 0.779 },
  botanical: { full: ['목련 개화'], compact: ['꽃고리', '덩굴길'], pivot: 0.67 },
  abyssal:   { full: ['고래의 잠영', '수면'], compact: ['물방울', '물결'], pivot: 0.62 },
  ember:     { full: ['등불 골목'], compact: ['등불 고리', '등불길'], pivot: 0.665 },
  washi:     { full: ['산수화'], compact: ['먹의 원', '매화 가지'], pivot: 0.39 },
  glacier:   { full: ['구름 위로'], compact: ['나침반', '설릉'], pivot: 0.85 },
} as const satisfies Record<ArtworkSurfaceId, { full: readonly string[], compact: readonly [string, string], pivot: number }>

export function normalizeLoaders(value?: unknown): LoaderOptions {
  const raw = value && typeof value === 'object' ? value as Partial<LoaderOptions> : {}
  const options = {} as LoaderOptions
  for (const skin of ARTWORK_SURFACE_IDS) {
    const choice = raw[skin]
    const full = choice?.full
    options[skin] = {
      full: DESIGNS[skin].full.length === 1 ? 'A'
        : full === 'A' || full === 'B' ? full : skin === 'cosmos' ? 'B' : 'A',
      compact: choice?.compact === 'A' ? 'A' : 'B',
    }
  }
  return options
}
