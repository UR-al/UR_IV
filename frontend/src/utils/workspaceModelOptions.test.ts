import { describe, expect, it } from 'vitest'
import {
  buildAnimaQwen35Groups,
  buildWorkspaceClipGroups,
  buildWorkspaceModelGroups,
  buildWorkspaceVaeGroups,
} from './workspaceModelOptions'

describe('workspaceModelOptions', () => {
  it('groups ANIMA diffusion models ahead of other models with auto option first', () => {
    const groups = buildWorkspaceModelGroups(
      'anima',
      'ANIMA',
      ['sdxl_base.safetensors', 'Anima-2.9B-preview-v1.safetensors', 'Anima-3.8B-v1.1.safetensors'],
      ['Anima-2.9B-preview-v1.safetensors', 'flux_dev.safetensors'],
    )
    expect(groups).toEqual([
      { label: '자동', options: [''] },
      { label: 'ANIMA 모델', primary: true, options: ['Anima-2.9B-preview-v1.safetensors', 'Anima-3.8B-v1.1.safetensors'] },
      { label: '기타 확산 모델', options: ['sdxl_base.safetensors', 'flux_dev.safetensors'] },
    ])
  })

  it('drops Forge sentinel VAE values and prioritizes ANIMA/Qwen VAEs', () => {
    const groups = buildWorkspaceVaeGroups(
      'anima',
      'ANIMA',
      ['sdxl_vae.safetensors', 'qwen_image_vae.safetensors', 'Qwen2D-Anime-dense-440k_ema_epoch_1.safetensors'],
      ['Use checkpoint default', 'Use same VAE', 'taesd.safetensors'],
    )
    expect(groups).toEqual([
      { label: '자동', options: [''] },
      { label: 'ANIMA 권장 VAE', primary: true, options: ['qwen_image_vae.safetensors', 'Qwen2D-Anime-dense-440k_ema_epoch_1.safetensors'] },
      { label: '기타 VAE', options: ['sdxl_vae.safetensors', 'taesd.safetensors'] },
    ])
  })

  it('prioritizes ANIMA Qwen 0.6B text encoders and supports fallback choices', () => {
    const groups = buildWorkspaceClipGroups(
      'anima',
      'ANIMA',
      [],
      ['clip_l.safetensors', 'qwen_3_06b_base_fp32_uncensored.safetensors'],
    )
    expect(groups).toEqual([
      { label: '자동', options: [''] },
      { label: 'ANIMA 권장 TE', primary: true, options: ['qwen_3_06b_base_fp32_uncensored.safetensors'] },
      { label: '기타 텍스트 인코더', options: ['clip_l.safetensors'] },
    ])
  })

  it('builds Qwen 3.5 expanded encoder groups and retains a saved value even offline', () => {
    const groups = buildAnimaQwen35Groups(
      ['qwen35_4b.safetensors'],
      ['qwen_3_06b_base.safetensors'],
      [],
      'custom_qwen35.safetensors',
    )
    expect(groups).toEqual([
      { label: '자동', options: [''] },
      { label: 'Qwen 3.5 확장 인코더', primary: true, options: ['qwen35_4b.safetensors', 'custom_qwen35.safetensors'] },
      { label: '기타 텍스트 인코더', options: ['qwen_3_06b_base.safetensors'] },
    ])
  })
})
