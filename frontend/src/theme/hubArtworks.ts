/**
 * 모델 런치 허브 7종 카드 아트워크 매핑 (테마 세계관 연동).
 *
 * - 기본 플랫 테마(`default` · `dark` · `light`, `surface === 'flat'`)에서는
 *   기존 7종 기본 커버를 유지한다.
 * - 아트워크 테마 6종(`cosmos` · `botanical` · `abyssal` · `ember` · `washi` · `glacier`)에서는
 *   테마별 전용 실사·회화 커버(`assets/hub/worlds/<theme>_<model>.webp`)를 우선 사용하고,
 *   아직 개별 제작 전인 슬롯은 해당 테마 원화의 우측 구도 커버(`<theme>_world.webp`)로 통일한다.
 * - 사용자가 직접 지정한 `hub.customCover.<id>` 가 있으면 어떤 테마에서든 최우선으로 쓴다.
 */
import animaUrl from '../assets/hub/anima.webp'
import mossUrl from '../assets/hub/moss.webp'
import krea2Url from '../assets/hub/krea2.webp'
import qwenUrl from '../assets/hub/qwen.webp'
import sdxlUrl from '../assets/hub/sdxl.webp'
import creatorUrl from '../assets/hub/creator.webp'
import chatUrl from '../assets/hub/chat.webp'

import botanicalAnimaUrl from '../assets/hub/worlds/botanical_anima.webp'
import botanicalMossUrl from '../assets/hub/worlds/botanical_moss.webp'
import emberAnimaUrl from '../assets/hub/worlds/ember_anima.webp'
import washiAnimaUrl from '../assets/hub/worlds/washi_anima.webp'
import abyssalAnimaUrl from '../assets/hub/worlds/abyssal_anima.webp'

import cosmosWorldUrl from '../assets/hub/worlds/cosmos_world.webp'
import botanicalWorldUrl from '../assets/hub/worlds/botanical_world.webp'
import abyssalWorldUrl from '../assets/hub/worlds/abyssal_world.webp'
import emberWorldUrl from '../assets/hub/worlds/ember_world.webp'
import washiWorldUrl from '../assets/hub/worlds/washi_world.webp'
import glacierWorldUrl from '../assets/hub/worlds/glacier_world.webp'

import { isArtworkSurface, type ArtworkSurfaceId } from './artworkAssets'

export type HubCardArtworkId = 'anima' | 'moss' | 'krea2' | 'qwen' | 'sdxl' | 'creator' | 'chat'

const DEFAULT_HUB_ARTWORK_URLS: Record<HubCardArtworkId, string> = {
  anima: animaUrl,
  moss: mossUrl,
  krea2: krea2Url,
  qwen: qwenUrl,
  sdxl: sdxlUrl,
  creator: creatorUrl,
  chat: chatUrl,
}

const WORLD_BESPOKE_COVERS: Partial<Record<ArtworkSurfaceId, Partial<Record<HubCardArtworkId, string>>>> = {
  botanical: {
    anima: botanicalAnimaUrl,
    moss: botanicalMossUrl,
  },
  ember: {
    anima: emberAnimaUrl,
  },
  washi: {
    anima: washiAnimaUrl,
  },
  abyssal: {
    anima: abyssalAnimaUrl,
  },
}

const WORLD_FALLBACK_COVERS: Record<ArtworkSurfaceId, string> = {
  cosmos: cosmosWorldUrl,
  botanical: botanicalWorldUrl,
  abyssal: abyssalWorldUrl,
  ember: emberWorldUrl,
  washi: washiWorldUrl,
  glacier: glacierWorldUrl,
}

const CUSTOM_COVER_PREFIX = 'hub.customCover.'

function readCustomCover(id: HubCardArtworkId): string | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null
    const raw = window.localStorage.getItem(`${CUSTOM_COVER_PREFIX}${id}`)?.trim()
    if (!raw) return null
    // 안전한 URL 스킴(data:image, blob:, http/https, 상대경로)만 허용
    if (/^(data:image\/|blob:|https?:\/\/|\/|\.\/)/i.test(raw)) return raw
    return null
  } catch {
    return null
  }
}

export function isBespokeHubWorldCover(id: HubCardArtworkId, surface?: string): boolean {
  if (!surface || !isArtworkSurface(surface)) return false
  return Boolean(WORLD_BESPOKE_COVERS[surface]?.[id])
}

export function getHubCardArtworkUrl(id: HubCardArtworkId, surface?: string): string {
  const custom = readCustomCover(id)
  if (custom) return custom
  if (surface && isArtworkSurface(surface)) {
    return WORLD_BESPOKE_COVERS[surface]?.[id] || WORLD_FALLBACK_COVERS[surface]
  }
  return DEFAULT_HUB_ARTWORK_URLS[id]
}

export function setHubCardCustomCover(id: HubCardArtworkId, url: string | null): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return
    const key = `${CUSTOM_COVER_PREFIX}${id}`
    if (!url || !url.trim()) window.localStorage.removeItem(key)
    else window.localStorage.setItem(key, url.trim())
  } catch {
    /* 저장소 차단 무시 */
  }
}
