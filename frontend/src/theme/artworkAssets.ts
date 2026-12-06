/**
 * 아트워크 테마 6종의 정적 배경 이미지 레지스트리.
 *
 * Vite 의 정적 ES import 로 묶어 `base: './'`(QWebEngineView 로컬 로드)와 개발 서버
 * 모두에서 경로가 어긋나지 않게 한다.
 */
import cosmosBg from './artworks/cosmos.webp'
import botanicalBg from './artworks/botanical.webp'
import abyssalBg from './artworks/abyssal.webp'
import emberBg from './artworks/ember.webp'
import washiBg from './artworks/washi.webp'
import glacierBg from './artworks/glacier.webp'

export type ArtworkSurfaceId = 'cosmos' | 'botanical' | 'abyssal' | 'ember' | 'washi' | 'glacier'

export const ARTWORK_SURFACE_IDS: readonly ArtworkSurfaceId[] = [
  'cosmos',
  'botanical',
  'abyssal',
  'ember',
  'washi',
  'glacier',
] as const

export const ARTWORK_BY_SURFACE: Readonly<Record<ArtworkSurfaceId, string>> = {
  cosmos: cosmosBg,
  botanical: botanicalBg,
  abyssal: abyssalBg,
  ember: emberBg,
  washi: washiBg,
  glacier: glacierBg,
}

export function isArtworkSurface(surface: string | undefined | null): surface is ArtworkSurfaceId {
  return typeof surface === 'string' && surface in ARTWORK_BY_SURFACE
}

export function getArtworkUrl(surface: string | undefined | null): string | null {
  return isArtworkSurface(surface) ? ARTWORK_BY_SURFACE[surface] : null
}
