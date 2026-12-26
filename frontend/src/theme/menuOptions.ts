import { ARTWORK_SURFACE_IDS, type ArtworkSurfaceId } from './artworkAssets'

export interface MenuOptions {
  motion: boolean
  summitFlag: boolean
  speed: number
  names: Partial<Record<ArtworkSurfaceId, boolean>>
}

export function menuNames(options: MenuOptions, skin: ArtworkSurfaceId): boolean {
  return options.names[skin] ?? (skin !== 'cosmos' && skin !== 'abyssal')
}

export function normalizeMenuOptions(value?: unknown): MenuOptions {
  const raw = value && typeof value === 'object' ? value as Partial<MenuOptions> : {}
  const names: MenuOptions['names'] = {}
  for (const key of ARTWORK_SURFACE_IDS) {
    const flag = raw.names?.[key]
    if (typeof flag === 'boolean') names[key] = flag
  }
  const speed = typeof raw.speed === 'number' && Number.isFinite(raw.speed) ? raw.speed : 100
  return {
    motion: typeof raw.motion === 'boolean' ? raw.motion : true,
    summitFlag: typeof raw.summitFlag === 'boolean' ? raw.summitFlag : true,
    speed: Math.max(50, Math.min(150, Math.round(speed / 5) * 5)),
    names,
  }
}
