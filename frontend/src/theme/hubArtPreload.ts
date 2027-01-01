/**
 * 모델 허브 커버 미리 디코드 — 첫 허브 진입이 등장 애니메이션 도중에 이미지를 푸느라 끊기지 않게.
 *
 * 허브 카드 커버는 CSS background-image 라 화면에 처음 그려질 때 내려받고·풀고·GPU 로 올린다.
 * 그게 0.25 s 등장 애니메이션과 겹치면 첫 진입 몇 프레임이 늦는다(실측: 커버 5장 디코드 + 큰 래스터
 * 플러시로 66 ms 프레임). 앱이 한가할 때(requestIdleCallback) 현재 테마의 커버를 `img.decode()` 로
 * 미리 풀어 둔다. 같은 URL 이면 브라우저 메모리 캐시의 같은 이미지라 CSS 배경이 그대로 재사용한다.
 *
 * - 테마(=표면)가 바뀌면 새 커버 묶음을 다시 미리 푼다. 지금 묶음만 참조를 들고 있어 옛 묶음은 놓아 준다.
 * - `warm` 로더(예: 허브 화면 청크 import)는 처음 한 번 같은 한가한 때에 부른다.
 * - 실패(오프라인·잘못된 사용자 커버)는 조용히 넘긴다 — 그때는 예전처럼 진입 때 푼다.
 */
import { getSurfaceForPreset, getThemeState, subscribeTheme, type ThemeState } from './applyTheme'
import { getHubCardArtworkUrl, type HubCardArtworkId } from './hubArtworks'

export const HUB_ARTWORK_IDS: readonly HubCardArtworkId[] = ['anima', 'moss', 'krea2', 'qwen', 'sdxl', 'creator', 'chat']

/** 허브가 이 표면에서 실제로 쓸 커버 URL(중복 제거, 허브 표시 순서). */
export function hubArtworkUrlsFor(surface: string): string[] {
  const out: string[] = []
  for (const id of HUB_ARTWORK_IDS) {
    const url = getHubCardArtworkUrl(id, surface)
    if (url && !out.includes(url)) out.push(url)
  }
  return out
}

export interface DecodableImage {
  src: string
  decoding?: string
  decode?: () => Promise<void>
}

export interface HubArtPreloadDeps {
  createImage?: () => DecodableImage
  scheduleIdle?: (cb: () => void) => void
  getThemeState?: () => ThemeState
  subscribeTheme?: (cb: (next: ThemeState) => void) => () => void
  surfaceOf?: (preset?: string) => string
  /** 한 번만 데워 둘 것(예: `() => import('../views/LaunchHubView.vue')`). */
  warm?: Array<() => unknown>
}

function defaultCreateImage(): DecodableImage {
  return new Image()
}

function defaultScheduleIdle(cb: () => void) {
  const w = typeof window !== 'undefined' ? (window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }) : null
  if (w?.requestIdleCallback) w.requestIdleCallback(() => cb(), { timeout: 2000 })
  else setTimeout(cb, 200)
}

/**
 * URL 들을 미리 디코드한다. 이미 들고 있는 URL 은 다시 만들지 않는다.
 * 반환된 Map 이 참조를 들고 있어야 이미지가 캐시에서 일찍 밀려나지 않는다.
 */
export function predecodeImages(
  urls: readonly string[],
  retained: Map<string, DecodableImage>,
  createImage: () => DecodableImage = defaultCreateImage,
): { retained: Map<string, DecodableImage>; done: Promise<void> } {
  const next = new Map<string, DecodableImage>()
  const pending: Promise<void>[] = []
  for (const url of urls) {
    const have = retained.get(url)
    if (have) {
      next.set(url, have)
      continue
    }
    const img = createImage()
    img.decoding = 'async'
    img.src = url
    next.set(url, img)
    if (typeof img.decode === 'function') pending.push(img.decode().catch(() => undefined))
  }
  return { retained: next, done: Promise.all(pending).then(() => undefined) }
}

/** 부팅 때 한 번 부른다. 멈춤 함수를 돌려준다(테스트·HMR 용). */
export function startHubArtPreload(deps: HubArtPreloadDeps = {}): () => void {
  const createImage = deps.createImage ?? defaultCreateImage
  const scheduleIdle = deps.scheduleIdle ?? defaultScheduleIdle
  const readTheme = deps.getThemeState ?? getThemeState
  const subscribe = deps.subscribeTheme ?? subscribeTheme
  const surfaceOf = deps.surfaceOf ?? getSurfaceForPreset

  let retained = new Map<string, DecodableImage>()
  let stopped = false
  let warmed = false
  let lastKey = ''
  let queued = false
  let latestPreset: string | null = null

  const run = () => {
    queued = false
    if (stopped) return
    const surface = surfaceOf(latestPreset ?? readTheme().preset)
    const urls = hubArtworkUrlsFor(surface)
    lastKey = `${surface}|${urls.join('|')}`
    retained = predecodeImages(urls, retained, createImage).retained
    if (!warmed) {
      warmed = true
      for (const load of deps.warm ?? []) {
        try {
          const r = load()
          if (r && typeof (r as Promise<unknown>).catch === 'function') (r as Promise<unknown>).catch(() => undefined)
        } catch { /* 데우기 실패는 진입 때 다시 로드한다 */ }
      }
    }
  }

  const queue = () => {
    if (queued || stopped) return
    queued = true
    scheduleIdle(run)
  }

  queue()
  const unsubscribe = subscribe((next) => {
    latestPreset = next.preset
    const surface = surfaceOf(next.preset)
    const key = `${surface}|${hubArtworkUrlsFor(surface).join('|')}`
    if (key !== lastKey) queue()
  })

  return () => {
    stopped = true
    unsubscribe()
    retained = new Map()
  }
}
