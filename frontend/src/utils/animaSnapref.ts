export const snaprefModes = {
  cs: '캐릭터+그림체',
  char: '캐릭터만',
  style: '그림체만',
  mix: 'Mix · 캐릭터 + 별도 그림체',
  mix_cs: 'Mix · 원본 그림체도 유지',
} as const

export interface SnaprefSettings {
  mode: keyof typeof snaprefModes
  twoCharacters: boolean
  strength: number
  styleStrength: number
  fidelity: number
}

export function readSnapref(value?: Partial<SnaprefSettings>, legacyFour = false): SnaprefSettings {
  const number = (n: unknown, max: number) =>
    typeof n === 'number' && Number.isFinite(n) ? Math.min(max, Math.max(0, n)) : 1
  const mode = typeof value?.mode === 'string' && Object.prototype.hasOwnProperty.call(snaprefModes, value.mode)
    ? value.mode : legacyFour ? 'mix' : 'cs'
  const strength = number(value?.strength, 2)
  const styleStrength = number(value?.styleStrength, 2)
  // Mix can mute one role. In the other modes a muted role would leave no usable picture.
  return {
    mode,
    twoCharacters: value?.twoCharacters === true,
    strength: (mode === 'cs' || mode === 'char') && strength === 0 ? 1 : strength,
    styleStrength: mode === 'style' && styleStrength === 0 ? 1 : styleStrength,
    fidelity: number(value?.fidelity, 1),
  }
}

export function isSnaprefMix({ mode }: SnaprefSettings) {
  return mode === 'mix' || mode === 'mix_cs'
}

export function mixSlots(twoCharacters: boolean) {
  // Legacy four-picture jobs alternated character and style.
  return twoCharacters ? ['character', 'character_2', 'style', 'style_2'] : ['character', 'style', 'character_2', 'style_2']
}

export function snaprefParams(settings: SnaprefSettings, count: number) {
  const { mode, twoCharacters, strength, styleStrength, fidelity } = settings
  const mix = isSnaprefMix(settings)
  return {
    reference_engine: mix ? 'snapref_mix' : 'snapref',
    snapref_mode: mode === 'mix' ? 'char' : mode === 'mix_cs' ? 'cs' : mode,
    two_characters: mode !== 'style' && twoCharacters,
    reference_strength: mode === 'style' ? styleStrength : strength,
    reference_fidelity: fidelity,
    ...(mix ? { reference_roles: mixSlots(twoCharacters).slice(0, count), style_strength: styleStrength } : {}),
  }
}
