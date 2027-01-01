import { describe, expect, it, vi } from 'vitest'
import { getHubCardArtworkUrl } from './hubArtworks'
import {
  HUB_ARTWORK_IDS,
  hubArtworkUrlsFor,
  predecodeImages,
  startHubArtPreload,
  type DecodableImage,
} from './hubArtPreload'
import type { ThemeState } from './applyTheme'
import { normalizeLoaders } from './generation/loaders'
import { normalizeBackdrops } from './backdrop'

function fakeImageFactory() {
  const made: Array<DecodableImage & { decodeCalls: number }> = []
  const create = () => {
    const img = {
      src: '',
      decoding: '',
      decodeCalls: 0,
      decode() { img.decodeCalls++; return Promise.resolve() },
    }
    made.push(img)
    return img
  }
  return { made, create }
}

function themeState(preset: string): ThemeState {
  return { preset, overrides: {}, artworkEnabled: true, bgAnimationEnabled: true, uiMotionEnabled: true,
    menuEnabled: true, menuOptions: { motion: true, speed: 100, names: {}, summitFlag: true },
    loaders: normalizeLoaders(), backdrops: normalizeBackdrops(), celebrationEnabled: true }
}

describe('hubArtworkUrlsFor', () => {
  it('lists exactly the covers the hub shows on that surface, without duplicates', () => {
    for (const surface of ['flat', 'cosmos', 'washi']) {
      const urls = hubArtworkUrlsFor(surface)
      const expected = [...new Set(HUB_ARTWORK_IDS.map((id) => getHubCardArtworkUrl(id, surface)))]
      expect(urls).toEqual(expected)
    }
    // 아트워크 테마: 주력 4장 + 보조 3슬롯이 함께 쓰는 world 커버 1장
    expect(hubArtworkUrlsFor('cosmos')).toHaveLength(5)
    expect(hubArtworkUrlsFor('flat')).toHaveLength(7)
  })
})

describe('predecodeImages', () => {
  it('decodes each new URL once and reuses images it already holds', async () => {
    const f = fakeImageFactory()
    const first = predecodeImages(['a.webp', 'b.webp'], new Map(), f.create)
    await first.done
    expect(f.made.map((i) => [i.src, i.decoding, i.decodeCalls])).toEqual([['a.webp', 'async', 1], ['b.webp', 'async', 1]])
    const second = predecodeImages(['b.webp', 'c.webp'], first.retained, f.create)
    await second.done
    expect(f.made.map((i) => i.src)).toEqual(['a.webp', 'b.webp', 'c.webp'])
    // 지금 묶음만 들고 있는다 — 옛 테마 커버는 놓아 준다
    expect([...second.retained.keys()]).toEqual(['b.webp', 'c.webp'])
  })

  it('swallows decode failures (offline, broken custom cover)', async () => {
    const create = () => ({ src: '', decode: () => Promise.reject(new Error('EncodingError')) })
    await expect(predecodeImages(['x.webp'], new Map(), create).done).resolves.toBeUndefined()
  })
})

describe('startHubArtPreload', () => {
  it('waits for idle, predecodes the active theme covers and warms loaders once', () => {
    const f = fakeImageFactory()
    const idle: Array<() => void> = []
    const hold: { listener: ((s: ThemeState) => void) | null } = { listener: null }
    const warm = vi.fn(() => Promise.resolve())
    const stop = startHubArtPreload({
      createImage: f.create,
      scheduleIdle: (cb) => idle.push(cb),
      getThemeState: () => themeState('cosmos'),
      subscribeTheme: (cb) => { hold.listener = cb; return () => { hold.listener = null } },
      surfaceOf: (p) => (p === 'default' ? 'flat' : String(p)),
      warm: [warm],
    })
    expect(f.made).toHaveLength(0) // 부팅 중엔 아무것도 안 한다
    expect(idle).toHaveLength(1)
    idle.shift()!()
    expect(f.made.map((i) => i.src)).toEqual(hubArtworkUrlsFor('cosmos'))
    expect(warm).toHaveBeenCalledTimes(1)

    // 같은 표면(색만 바뀜)이면 다시 하지 않는다
    hold.listener!(themeState('cosmos'))
    expect(idle).toHaveLength(0)

    // 테마가 바뀌면 그 테마 커버를 다시 미리 푼다 — 데우기는 한 번뿐
    hold.listener!(themeState('washi'))
    expect(idle).toHaveLength(1)
    idle.shift()!()
    expect(f.made.slice(5).map((i) => i.src)).toEqual(hubArtworkUrlsFor('washi'))
    expect(warm).toHaveBeenCalledTimes(1)

    stop()
    expect(hold.listener).toBeNull()
  })

  it('does nothing once stopped before the idle callback runs', () => {
    const f = fakeImageFactory()
    const idle: Array<() => void> = []
    const stop = startHubArtPreload({
      createImage: f.create,
      scheduleIdle: (cb) => idle.push(cb),
      getThemeState: () => themeState('ember'),
      subscribeTheme: () => () => {},
      surfaceOf: (p) => String(p),
    })
    stop()
    idle.forEach((cb) => cb())
    expect(f.made).toHaveLength(0)
  })
})
