import { describe, expect, it } from 'vitest'
import { relativeLuminance } from './applyTheme'
import { PRESETS } from './presets'
import {
  deriveAccentPalette,
  hexToRgb255,
  hlsToHex,
  mixHex,
  particleAccentFromState,
  resolveParticleAccent,
  rgb255ToHls,
  rgbaHex,
} from './particleColor'

describe('particleColor — 입자 색 공용 계산', () => {
  it('HLS 왕복이 원래 색으로 돌아온다', () => {
    for (const hex of ['#A88BFF', '#E2B44C', '#4ADEE8', '#F08B62', '#9B324D', '#255FA6', '#808080']) {
      const [h, l, s] = rgb255ToHls(...hexToRgb255(hex))
      expect(hlsToHex(h, l, s)).toBe(hex)
    }
  })

  it('mixHex · rgbaHex', () => {
    expect(mixHex('#000000', '#FFFFFF', 0)).toBe('#000000')
    expect(mixHex('#000000', '#FFFFFF', 1)).toBe('#FFFFFF')
    expect(mixHex('#000000', '#FFFFFF', 0.5)).toBe('#808080')
    expect(rgbaHex('#A88BFF', 0.3)).toBe('rgba(168, 139, 255, 0.3)')
    expect(rgbaHex('#A88BFF', 4)).toBe('rgba(168, 139, 255, 1)')
  })

  it('프리셋 자기 강조색·잘못된 값은 null, 다른 색은 정규화해서 돌려준다', () => {
    expect(resolveParticleAccent('cosmos', null)).toBeNull()
    expect(resolveParticleAccent('cosmos', 'nope')).toBeNull()
    expect(resolveParticleAccent('cosmos', PRESETS.cosmos.accent)).toBeNull()
    expect(resolveParticleAccent('cosmos', PRESETS.cosmos.accent.toLowerCase())).toBeNull()
    expect(resolveParticleAccent('cosmos', '#3ddc84')).toBe('#3DDC84')
    expect(resolveParticleAccent('washi', '#2e7')).toBe('#22EE77')
  })

  it('테마 상태에서 강조색 덮어쓰기를 꺼낸다', () => {
    expect(particleAccentFromState({ preset: 'cosmos', overrides: {} })).toBeNull()
    expect(particleAccentFromState({ preset: 'cosmos', overrides: { accent: '#A88BFF' } })).toBeNull()
    expect(particleAccentFromState({ preset: 'glacier', overrides: { accent: '#ff5a5a' } })).toBe('#FF5A5A')
    // 강조색이 아닌 덮어쓰기는 입자와 무관
    expect(particleAccentFromState({ preset: 'ember', overrides: { 'state-ok': '#00FF00' } })).toBeNull()
  })

  it('다크 테마 팔레트는 밝게, 라이트 테마 팔레트는 어둡게 눌러 배경에 묻히지 않는다', () => {
    for (const accent of ['#3DDC84', '#FFE08A', '#1B2A6B', '#FF5A5A', '#F2F2F2']) {
      const dark = deriveAccentPalette(accent, 'dark', [0, 12, -12, 20])
      const light = deriveAccentPalette(accent, 'light', [0, 12, -12, 20])
      expect(dark).toHaveLength(4)
      for (const c of dark) expect(relativeLuminance(c), `${accent} dark ${c}`).toBeGreaterThan(0.2)
      for (const c of light) expect(relativeLuminance(c), `${accent} light ${c}`).toBeLessThan(0.45)
    }
  })

  it('강조색 색상(hue)을 따라간다 — 초록 강조색이면 초록 계열', () => {
    const [h] = rgb255ToHls(...hexToRgb255(deriveAccentPalette('#3DDC84', 'dark', [0])[0]))
    const [accentH] = rgb255ToHls(...hexToRgb255('#3DDC84'))
    expect(Math.abs(h - accentH)).toBeLessThan(0.01)
  })
})
