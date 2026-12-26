import { computed, onScopeDispose, shallowRef } from 'vue'
import { getSurfaceForPreset, getThemeState, prefersReducedMotion, subscribeTheme } from '../theme/applyTheme'
import { isArtworkSurface } from '../theme/artworkAssets'

export function useGenerationTheme() {
  const theme = shallowRef(getThemeState())
  const reduced = shallowRef(prefersReducedMotion())
  onScopeDispose(subscribeTheme(next => {
    theme.value = next
    reduced.value = prefersReducedMotion()
  }))
  const skin = computed(() => {
    const surface = getSurfaceForPreset(theme.value.preset)
    return isArtworkSurface(surface) ? surface : null
  })
  const quiet = computed(() => reduced.value || !theme.value.uiMotionEnabled)
  return { theme, skin, quiet }
}
