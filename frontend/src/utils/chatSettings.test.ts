import { describe, expect, it } from 'vitest'
import {
  CHAT_SYSTEM_PRESETS, allowedModesForPreset, normalizeModelPresets, presetScopeMeta,
  resolveEffectiveSystemPrompt, resolveModeForPreset, selectSystemPreset, thinkingValue,
} from './chatSettings'

describe('chat capability settings', () => {
  it('keeps counts in the Korean explanation below the copyable prompt', () => {
    const prompt = CHAT_SYSTEM_PRESETS[1].prompt
    expect(prompt).toContain('태그 → 자연어 → 설명')
    expect(prompt).toContain('인물 수는 이 한국어 설명에만')
    expect(prompt).toContain('최소 2개의 완결된 문장')
    expect(prompt).toContain('요청하지 않은 네거티브')
  })
  it('never sends a false off switch to GPT-OSS and leaves unknown models at default', () => {
    expect(thinkingValue({ thinkingMode: 'levels' }, false, 'low')).toBe('low')
    expect(thinkingValue({ thinkingMode: 'boolean' }, false, 'high')).toBe(false)
    expect(thinkingValue({ thinkingMode: 'none' }, true, 'high')).toBeUndefined()
    expect(thinkingValue(null, true, 'high')).toBeUndefined()
  })
  it('preserves personal instructions while an improved preset is selected', () => {
    const result = selectSystemPreset('tag-caption', '나의 개인 지침', '')
    expect(result.personal).toBe('나의 개인 지침')
    expect(result.prompt).toBe(CHAT_SYSTEM_PRESETS[1].prompt)
    expect(selectSystemPreset('personal', result.prompt, result.personal).prompt).toBe('나의 개인 지침')
    expect(selectSystemPreset('', '작성 중', '').prompt).toBe('작성 중')
    expect(selectSystemPreset('personal', 'preset', '').prompt).toBe('')
  })

  it('resolves empty system prompt when preset is OFF and per-model prompts when ON', () => {
    const modelPresets = { anima: 'ANIMA 전용 지침', h3: 'H3 I2V 전용 지침' }
    expect(resolveEffectiveSystemPrompt({
      presetEnabled: false, activePresetScope: 'anima', systemPrompt: '공통 지침', modelPresets,
      requestMode: 'chat', requestFamily: 'anima',
    })).toBe('')
    expect(resolveEffectiveSystemPrompt({
      presetEnabled: true, activePresetScope: 'anima', systemPrompt: '공통 지침', modelPresets,
      requestMode: 'auto', requestFamily: 'anima',
    })).toBe('ANIMA 전용 지침')
    expect(resolveEffectiveSystemPrompt({
      presetEnabled: true, activePresetScope: 'moss', systemPrompt: '공통 지침', modelPresets,
      requestMode: 'auto', requestFamily: 'moss',
    })).toBe(presetScopeMeta('moss').defaultPrompt)
    expect(resolveEffectiveSystemPrompt({
      presetEnabled: true, activePresetScope: 'default', systemPrompt: '공통 지침', modelPresets,
      requestMode: 'auto', requestFamily: 'current',
    })).toBe('공통 지침')
    expect(resolveEffectiveSystemPrompt({
      presetEnabled: true, activePresetScope: 'default', systemPrompt: '공통 지침', modelPresets,
      requestMode: 'auto', requestFamily: 'anima',
    })).toBe('ANIMA 전용 지침')
    expect(resolveEffectiveSystemPrompt({
      presetEnabled: true, activePresetScope: 'default', systemPrompt: '공통 지침', modelPresets,
      requestMode: 'video', requestFamily: 'h3',
    })).toBe('H3 I2V 전용 지침')
  })

  it('restricts allowed composer modes per model preset scope and sanitizes model preset maps', () => {
    expect(allowedModesForPreset(true, 'anima')).toEqual(['auto', 'chat', 'image', 'extract_prompt'])
    expect(allowedModesForPreset(true, 'sdxl')).toEqual(['auto', 'chat', 'image'])
    expect(allowedModesForPreset(true, 'h3')).toEqual(['auto', 'chat', 'video', 'extract_prompt'])
    expect(allowedModesForPreset(false, 'anima')).toEqual(['auto', 'chat', 'image', 'video', 'extract_prompt'])
    expect(resolveModeForPreset('video', true, 'anima')).toBe('image')
    expect(resolveModeForPreset('image', true, 'h3')).toBe('video')
    expect(resolveModeForPreset('extract_prompt', true, 'sdxl')).toBe('auto')
    expect(normalizeModelPresets({ anima: 'ok', h3: 'vid', invalid: 'skip', moss: 123 })).toEqual({ anima: 'ok', h3: 'vid' })
  })
})
