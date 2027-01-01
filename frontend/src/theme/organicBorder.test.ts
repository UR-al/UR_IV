import { describe, expect, it } from 'vitest'
import { buildOrganicBorderSpec, buildOrganicRectPath } from './organicBorder'
import type { ArtworkSurfaceId } from './artworkAssets'

describe('organicBorder', () => {
  it('6개 아트워크 서피스 모두 유효한 닫힌 SVG 베지어 경로를 생성한다', () => {
    const surfaces: ArtworkSurfaceId[] = ['cosmos', 'botanical', 'abyssal', 'ember', 'washi', 'glacier']
    for (const surface of surfaces) {
      const spec = buildOrganicBorderSpec(surface, 360, 210, 'card', 23)
      expect(spec.primaryPath.startsWith('M')).toBe(true)
      expect(spec.primaryPath.endsWith('Z')).toBe(true)
      expect(spec.secondaryPath.startsWith('M')).toBe(true)
      expect(spec.secondaryPath.endsWith('Z')).toBe(true)
      expect(spec.primaryPath).not.toEqual(spec.secondaryPath)
    }
  })

  it('보태니컬은 덩굴 잎을, 코스모스는 성광을, 엠버는 하단 광택선을 가진다', () => {
    const bot = buildOrganicBorderSpec('botanical', 320, 200, 'card', 11)
    expect(bot.vineLeaves).toBe(true)
    expect(bot.starGlint).toBeNull()

    const cos = buildOrganicBorderSpec('cosmos', 320, 200, 'card', 11)
    expect(cos.vineLeaves).toBe(false)
    expect(cos.starGlint).not.toBeNull()

    const emb = buildOrganicBorderSpec('ember', 320, 200, 'card', 11)
    expect(emb.emberLine).not.toBeNull()

    const compactBot = buildOrganicBorderSpec('botanical', 140, 60, 'compact', 11)
    expect(compactBot.vineLeaves).toBe(false)
  })

  it('같은 시드와 크기에서는 항상 결정론적 경로를 반환한다', () => {
    const a = buildOrganicRectPath(300, 180, 12, 1.4, 34, 42)
    const b = buildOrganicRectPath(300, 180, 12, 1.4, 34, 42)
    expect(a).toBe(b)
  })
})
