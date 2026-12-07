<template>
  <div
    v-if="visibleSurface === 'washi'"
    class="theme-ornament-layer"
    data-ornament-surface="washi"
    aria-hidden="true"
  >
    <!-- 와시 한지 미세 섬유결 — 모서리 스탬프/HUD 장식은 제거하고 종이 질감만 은은하게 유지 -->
    <div class="washi-grain"></div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { getSurfaceForPreset, getThemeState, subscribeTheme, type ThemeState } from '../theme/applyTheme'
import { isArtworkSurface, type ArtworkSurfaceId } from '../theme/artworkAssets'

const themeState = ref<ThemeState>(getThemeState())
let unsubTheme: (() => void) | null = null

const visibleSurface = computed<ArtworkSurfaceId | null>(() => {
  if (!themeState.value.artworkEnabled) return null
  const surface = getSurfaceForPreset(themeState.value.preset)
  return isArtworkSurface(surface) ? surface : null
})

onMounted(() => {
  themeState.value = getThemeState()
  unsubTheme = subscribeTheme((next) => {
    themeState.value = next
  })
})

onUnmounted(() => {
  unsubTheme?.()
  unsubTheme = null
})
</script>

<style scoped>
.theme-ornament-layer {
  position: fixed;
  inset: 0;
  z-index: 2;
  pointer-events: none;
  overflow: hidden;
}

/* 한지 미세 섬유결 — 중앙 이미지 캔버스 가독성을 해치지 않는 극미세 텍스처 */
.washi-grain {
  position: absolute;
  inset: 0;
  opacity: 0.22;
  background-image:
    repeating-linear-gradient(
      0deg,
      rgba(155, 126, 98, 0.045) 0px,
      rgba(155, 126, 98, 0.045) 1px,
      transparent 1px,
      transparent 4px
    ),
    repeating-linear-gradient(
      90deg,
      rgba(155, 126, 98, 0.03) 0px,
      rgba(155, 126, 98, 0.03) 1px,
      transparent 1px,
      transparent 6px
    );
}
</style>
