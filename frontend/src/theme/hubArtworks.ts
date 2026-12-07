/**
 * 모델 런치 허브 7종 카드 아트워크 매핑 (테마 세계관 연동).
 *
 * - 기본 플랫 테마(`default` · `dark` · `light`, `surface === 'flat'`)에서는
 *   기존 7종 기본 커버를 유지한다.
 * - 아트워크 테마 6종(`cosmos` · `botanical` · `abyssal` · `ember` · `washi` · `glacier`)에서는
 *   주력 4모델(`anima` · `moss` · `krea2` · `qwen`)에 대해 6×4 = 24종 전용 실사·회화 커버
 *   (`assets/hub/worlds/<theme>_<model>.webp`)를 사용하고,
 *   보조 3슬롯(`sdxl` · `creator` · `chat`)은 해당 테마 원화의 우측 구도 커버(`<theme>_world.webp`)로 통일한다.
 * - 사용자가 직접 지정한 `hub.customCover.<id>` 가 있으면 어떤 테마에서든 최우선으로 쓴다.
 */
import animaUrl from '../assets/hub/anima.webp'
import mossUrl from '../assets/hub/moss.webp'
import krea2Url from '../assets/hub/krea2.webp'
import qwenUrl from '../assets/hub/qwen.webp'
import sdxlUrl from '../assets/hub/sdxl.webp'
import creatorUrl from '../assets/hub/creator.webp'
import chatUrl from '../assets/hub/chat.webp'

import cosmosAnimaUrl from '../assets/hub/worlds/cosmos_anima.webp'
import cosmosMossUrl from '../assets/hub/worlds/cosmos_moss.webp'
import cosmosKrea2Url from '../assets/hub/worlds/cosmos_krea2.webp'
import cosmosQwenUrl from '../assets/hub/worlds/cosmos_qwen.webp'

import botanicalAnimaUrl from '../assets/hub/worlds/botanical_anima.webp'
import botanicalMossUrl from '../assets/hub/worlds/botanical_moss.webp'
import botanicalKrea2Url from '../assets/hub/worlds/botanical_krea2.webp'
import botanicalQwenUrl from '../assets/hub/worlds/botanical_qwen.webp'

import abyssalAnimaUrl from '../assets/hub/worlds/abyssal_anima.webp'
import abyssalMossUrl from '../assets/hub/worlds/abyssal_moss.webp'
import abyssalKrea2Url from '../assets/hub/worlds/abyssal_krea2.webp'
import abyssalQwenUrl from '../assets/hub/worlds/abyssal_qwen.webp'

import emberAnimaUrl from '../assets/hub/worlds/ember_anima.webp'
import emberMossUrl from '../assets/hub/worlds/ember_moss.webp'
import emberKrea2Url from '../assets/hub/worlds/ember_krea2.webp'
import emberQwenUrl from '../assets/hub/worlds/ember_qwen.webp'

import washiAnimaUrl from '../assets/hub/worlds/washi_anima.webp'
import washiMossUrl from '../assets/hub/worlds/washi_moss.webp'
import washiKrea2Url from '../assets/hub/worlds/washi_krea2.webp'
import washiQwenUrl from '../assets/hub/worlds/washi_qwen.webp'

import glacierAnimaUrl from '../assets/hub/worlds/glacier_anima.webp'
import glacierMossUrl from '../assets/hub/worlds/glacier_moss.webp'
import glacierKrea2Url from '../assets/hub/worlds/glacier_krea2.webp'
import glacierQwenUrl from '../assets/hub/worlds/glacier_qwen.webp'

import cosmosWorldUrl from '../assets/hub/worlds/cosmos_world.webp'
import botanicalWorldUrl from '../assets/hub/worlds/botanical_world.webp'
import abyssalWorldUrl from '../assets/hub/worlds/abyssal_world.webp'
import emberWorldUrl from '../assets/hub/worlds/ember_world.webp'
import washiWorldUrl from '../assets/hub/worlds/washi_world.webp'
import glacierWorldUrl from '../assets/hub/worlds/glacier_world.webp'

import { isArtworkSurface, type ArtworkSurfaceId } from './artworkAssets'

export type HubCardArtworkId = 'anima' | 'moss' | 'krea2' | 'qwen' | 'sdxl' | 'creator' | 'chat'
export type PrimaryHubModelArtworkId = 'anima' | 'moss' | 'krea2' | 'qwen'

export const PRIMARY_HUB_MODEL_ARTWORK_IDS: readonly PrimaryHubModelArtworkId[] = [
  'anima',
  'moss',
  'krea2',
  'qwen',
] as const

const DEFAULT_HUB_ARTWORK_URLS: Record<HubCardArtworkId, string> = {
  anima: animaUrl,
  moss: mossUrl,
  krea2: krea2Url,
  qwen: qwenUrl,
  sdxl: sdxlUrl,
  creator: creatorUrl,
  chat: chatUrl,
}

const WORLD_BESPOKE_COVERS: Record<ArtworkSurfaceId, Record<PrimaryHubModelArtworkId, string>> = {
  cosmos: {
    anima: cosmosAnimaUrl,
    moss: cosmosMossUrl,
    krea2: cosmosKrea2Url,
    qwen: cosmosQwenUrl,
  },
  botanical: {
    anima: botanicalAnimaUrl,
    moss: botanicalMossUrl,
    krea2: botanicalKrea2Url,
    qwen: botanicalQwenUrl,
  },
  abyssal: {
    anima: abyssalAnimaUrl,
    moss: abyssalMossUrl,
    krea2: abyssalKrea2Url,
    qwen: abyssalQwenUrl,
  },
  ember: {
    anima: emberAnimaUrl,
    moss: emberMossUrl,
    krea2: emberKrea2Url,
    qwen: emberQwenUrl,
  },
  washi: {
    anima: washiAnimaUrl,
    moss: washiMossUrl,
    krea2: washiKrea2Url,
    qwen: washiQwenUrl,
  },
  glacier: {
    anima: glacierAnimaUrl,
    moss: glacierMossUrl,
    krea2: glacierKrea2Url,
    qwen: glacierQwenUrl,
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

function isPrimaryHubModelArtworkId(id: HubCardArtworkId): id is PrimaryHubModelArtworkId {
  return id === 'anima' || id === 'moss' || id === 'krea2' || id === 'qwen'
}

export function isBespokeHubWorldCover(id: HubCardArtworkId, surface?: string): boolean {
  if (!surface || !isArtworkSurface(surface) || !isPrimaryHubModelArtworkId(id)) return false
  return Boolean(WORLD_BESPOKE_COVERS[surface][id])
}

export function getHubCardArtworkUrl(id: HubCardArtworkId, surface?: string): string {
  const custom = readCustomCover(id)
  if (custom) return custom
  if (surface && isArtworkSurface(surface)) {
    if (isPrimaryHubModelArtworkId(id)) return WORLD_BESPOKE_COVERS[surface][id]
    return WORLD_FALLBACK_COVERS[surface]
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
