/**
 * 모델 런치 허브 7종 카드 전용 추상·상징 아트워크 매핑.
 *
 * - 주력 4종(ANIMA · MOSS · KREA2 · QWEN)과 하단 3종(SDXL · Creator · 채팅 허브) 모두
 *   오프라인 번들 WebP 를 기본 제공하며, 추후 사용자가 내 갤러리 이미지로 카드 커버를
 *   교체할 수 있도록 `hub.customCover.<id>` 저장소 훅을 열어 둔다.
 */
import animaUrl from '../assets/hub/anima.webp'
import mossUrl from '../assets/hub/moss.webp'
import krea2Url from '../assets/hub/krea2.webp'
import qwenUrl from '../assets/hub/qwen.webp'
import sdxlUrl from '../assets/hub/sdxl.webp'
import creatorUrl from '../assets/hub/creator.webp'
import chatUrl from '../assets/hub/chat.webp'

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

export function getHubCardArtworkUrl(id: HubCardArtworkId): string {
  return readCustomCover(id) || DEFAULT_HUB_ARTWORK_URLS[id]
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
