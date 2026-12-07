<template>
  <div
    v-if="visibleSurface"
    class="theme-ornament-layer"
    :data-ornament-surface="visibleSurface"
    aria-hidden="true"
  >
    <!-- 1. Cosmos: 천구 성도(星圖) 눈금 & 4각 성좌 코너 -->
    <template v-if="visibleSurface === 'cosmos'">
      <svg class="ornament tr" viewBox="0 0 180 180" fill="none">
        <path d="M180 0 A150 150 0 0 1 30 0" stroke="currentColor" stroke-width="0.9" stroke-dasharray="3 5" opacity="0.45" />
        <path d="M180 12 A112 112 0 0 1 68 12" stroke="currentColor" stroke-width="0.7" opacity="0.32" />
        <path d="M150 22 L152.5 31 L161.5 33.5 L152.5 36 L150 45 L147.5 36 L138.5 33.5 L147.5 31 Z" fill="currentColor" opacity="0.52" />
        <path d="M126 10 V17 M102 10 V15 M78 10 V14 M170 54 H163 M170 78 H165 M170 102 H166" stroke="currentColor" stroke-width="0.9" opacity="0.4" />
      </svg>
      <svg class="ornament bl" viewBox="0 0 160 160" fill="none">
        <path d="M12 148 H58 M12 148 V102" stroke="currentColor" stroke-width="1" opacity="0.38" />
        <circle cx="28" cy="132" r="2.2" fill="currentColor" opacity="0.5" />
        <path d="M28 132 L54 114 L78 124" stroke="currentColor" stroke-width="0.75" opacity="0.32" />
        <circle cx="54" cy="114" r="1.6" fill="currentColor" opacity="0.45" />
      </svg>
    </template>

    <!-- 2. Botanical: 야간 온실 덩굴·잎새 코너 플러리시 -->
    <template v-else-if="visibleSurface === 'botanical'">
      <svg class="ornament tr" viewBox="0 0 180 180" fill="none">
        <path d="M174 8 C144 12, 118 28, 102 58" stroke="currentColor" stroke-width="1.2" opacity="0.44" />
        <path d="M170 12 C164 46, 152 72, 128 96" stroke="currentColor" stroke-width="0.95" opacity="0.34" />
        <path d="M138 22 C130 14, 118 16, 114 26 C124 30, 134 28, 138 22 Z" fill="currentColor" opacity="0.24" stroke="currentColor" stroke-width="0.8" />
        <path d="M158 50 C148 46, 140 52, 138 62 C148 64, 156 58, 158 50 Z" fill="currentColor" opacity="0.2" stroke="currentColor" stroke-width="0.8" />
        <circle cx="114" cy="48" r="2.2" fill="currentColor" opacity="0.55" />
      </svg>
      <svg class="ornament bl" viewBox="0 0 160 160" fill="none">
        <path d="M10 150 C34 146, 56 132, 72 108" stroke="currentColor" stroke-width="1.1" opacity="0.38" />
        <path d="M36 140 C30 128, 38 118, 48 118 C48 130, 42 138, 36 140 Z" fill="currentColor" opacity="0.22" stroke="currentColor" stroke-width="0.8" />
      </svg>
    </template>

    <!-- 3. Abyssal: 심해 해류 곡선 & 소나 호 코너 -->
    <template v-else-if="visibleSurface === 'abyssal'">
      <svg class="ornament tr" viewBox="0 0 180 180" fill="none">
        <path d="M62 12 C96 28, 122 14, 156 32 C168 38, 174 52, 174 74" stroke="currentColor" stroke-width="1.1" opacity="0.4" />
        <path d="M84 26 C112 38, 132 30, 158 46" stroke="currentColor" stroke-width="0.8" stroke-dasharray="4 5" opacity="0.35" />
        <circle cx="152" cy="24" r="14" stroke="currentColor" stroke-width="0.9" opacity="0.36" />
        <circle cx="152" cy="24" r="5" stroke="currentColor" stroke-width="0.8" opacity="0.45" />
      </svg>
      <svg class="ornament bl" viewBox="0 0 160 160" fill="none">
        <path d="M8 94 C16 122, 34 140, 74 148" stroke="currentColor" stroke-width="1.1" opacity="0.36" />
        <circle cx="24" cy="134" r="5" stroke="currentColor" stroke-width="0.9" opacity="0.4" />
        <circle cx="36" cy="122" r="2.5" stroke="currentColor" stroke-width="0.8" opacity="0.34" />
      </svg>
    </template>

    <!-- 4. Ember: 칠흑 금박 기하 격자(뇌문 모티프) 코너 -->
    <template v-else-if="visibleSurface === 'ember'">
      <svg class="ornament tr" viewBox="0 0 160 160" fill="none">
        <path d="M148 12 H96 V24 H136 V64 H148 Z" stroke="currentColor" stroke-width="1.1" opacity="0.42" />
        <path d="M142 18 H114 V28 H130 V44 H142" stroke="currentColor" stroke-width="0.8" opacity="0.32" />
        <rect x="134" y="18" width="6" height="6" transform="rotate(45 137 21)" fill="currentColor" opacity="0.5" />
      </svg>
      <svg class="ornament bl" viewBox="0 0 160 160" fill="none">
        <path d="M12 148 H64 V136 H24 V96 H12 Z" stroke="currentColor" stroke-width="1.1" opacity="0.36" />
      </svg>
    </template>

    <!-- 5. Washi: 미세 한지 종이결 + 우상단 금박(金箔) & 매화 가지 -->
    <template v-else-if="visibleSurface === 'washi'">
      <div class="washi-grain"></div>
      <svg class="ornament tr" viewBox="0 0 180 180" fill="none">
        <polygon points="180,0 180,52 128,0" fill="currentColor" opacity="0.09" />
        <path d="M174 16 C148 24, 130 34, 108 54" stroke="currentColor" stroke-width="1.1" opacity="0.36" />
        <circle cx="132" cy="30" r="3.6" fill="currentColor" opacity="0.24" />
        <circle cx="118" cy="44" r="2.8" fill="currentColor" opacity="0.2" />
        <rect x="150" y="14" width="12" height="12" rx="2" stroke="currentColor" stroke-width="1" opacity="0.36" />
      </svg>
      <svg class="ornament bl" viewBox="0 0 160 160" fill="none">
        <path d="M12 148 H56 M12 144 H38" stroke="currentColor" stroke-width="0.9" opacity="0.3" />
      </svg>
    </template>

    <!-- 6. Glacier: 얼음 서리(Frost) 결정 코너 & 프리즘 사선 -->
    <template v-else-if="visibleSurface === 'glacier'">
      <svg class="ornament tr" viewBox="0 0 180 180" fill="none">
        <polygon points="180,0 180,68 112,0" fill="currentColor" opacity="0.07" />
        <path d="M150 18 V42 M139.6 24 L160.4 36 M160.4 24 L139.6 36" stroke="currentColor" stroke-width="1.1" opacity="0.45" />
        <path d="M124 14 V28 M118 17.5 L130 24.5 M130 17.5 L118 24.5" stroke="currentColor" stroke-width="0.85" opacity="0.34" />
        <path d="M172 56 L124 8" stroke="currentColor" stroke-width="0.8" opacity="0.28" />
      </svg>
      <svg class="ornament bl" viewBox="0 0 160 160" fill="none">
        <polygon points="0,160 56,160 0,104" fill="currentColor" opacity="0.06" />
        <path d="M22 128 V146 M14.2 132.5 L29.8 141.5 M29.8 132.5 L14.2 141.5" stroke="currentColor" stroke-width="1" opacity="0.38" />
      </svg>
    </template>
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
  color: var(--accent);
}

.ornament {
  position: absolute;
  width: 170px;
  height: 170px;
  pointer-events: none;
  opacity: 0.72;
}

.ornament.tr {
  top: 0;
  right: 0;
}

.ornament.bl {
  bottom: 24px;
  left: 0;
  width: 148px;
  height: 148px;
  opacity: 0.56;
}

/* 한지 미세 섬유결 — 중앙 이미지 캔버스 가독성을 해치지 않는 극미세 텍스처 */
.washi-grain {
  position: absolute;
  inset: 0;
  opacity: 0.24;
  background-image:
    repeating-linear-gradient(
      0deg,
      rgba(155, 126, 98, 0.04) 0px,
      rgba(155, 126, 98, 0.04) 1px,
      transparent 1px,
      transparent 5px
    ),
    repeating-linear-gradient(
      90deg,
      rgba(182, 152, 118, 0.03) 0px,
      rgba(182, 152, 118, 0.03) 1px,
      transparent 1px,
      transparent 7px
    );
}
</style>
