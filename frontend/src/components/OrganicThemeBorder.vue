<template>
  <svg
    v-if="visibleSurface && spec"
    ref="svgRef"
    class="organic-theme-border"
    :class="{ 'is-inside': insetMode === 'inside' }"
    :viewBox="`0 0 ${size.w} ${size.h}`"
    preserveAspectRatio="none"
    aria-hidden="true"
  >
    <path
      :d="spec.secondaryPath"
      fill="none"
      class="ob-stroke-2"
      :stroke-width="spec.secondaryWidth"
      :stroke-dasharray="spec.secondaryDash || undefined"
    />
    <path
      :d="spec.primaryPath"
      fill="none"
      class="ob-stroke-1"
      :stroke-width="spec.primaryWidth"
    />

    <!-- Botanical: 19세기 식물 세밀화 펜화 감성의 작은 잎사귀 & 덩굴손 -->
    <template v-if="spec.vineLeaves">
      <g :transform="`translate(${(size.w - 30).toFixed(1)}, 8)`" fill="none" class="ob-leaf" stroke-width="1.05" stroke-linecap="round">
        <path d="M-16,1 C-6,-4 6,-4 18,3 C22,6 24,13 24,22" class="ob-stroke-1" />
        <path d="M-2,-2 C2,-9 11,-9 13,-2 C8,1 1,1 -2,-2 Z" class="ob-leaf-fill" />
        <path d="M13,5 C20,2 25,6 23,13 C17,12 13,9 13,5 Z" class="ob-leaf-fill" />
        <path d="M-10,0 C-12,-6 -7,-10 -3,-7 C-1,-5 -3,-2 -6,-3" class="ob-stroke-2" stroke-width="0.9" />
      </g>
      <g :transform="`translate(6, ${(size.h - 26).toFixed(1)})`" fill="none" class="ob-leaf" stroke-width="1.05" stroke-linecap="round">
        <path d="M0,-12 C-2,2 2,14 14,19 C22,22 32,21 42,20" class="ob-stroke-1" />
        <path d="M6,14 C1,20 5,26 12,24 C12,19 9,16 6,14 Z" class="ob-leaf-fill" />
        <path d="M22,19 C26,13 33,14 35,20 C30,22 25,22 22,19 Z" class="ob-leaf-fill" />
      </g>
    </template>

    <!-- Cosmos: 손그림 별실 윤곽 위 아주 작은 성광 1점 -->
    <g v-if="spec.starGlint" :transform="`translate(${spec.starGlint.x}, ${spec.starGlint.y})`">
      <circle r="1.7" class="ob-glint-fill" />
      <path d="M0,-6.5 V6.5 M-6.5,0 H6.5" class="ob-glint-stroke" stroke-width="0.85" />
    </g>

    <!-- Ember: 옻칠·킨츠기 하단 미세 광택선 -->
    <line
      v-if="spec.emberLine"
      :x1="spec.emberLine.x1"
      :y1="spec.emberLine.y"
      :x2="spec.emberLine.x2"
      :y2="spec.emberLine.y"
      class="ob-ember-line"
      stroke-width="1.2"
    />
  </svg>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { getSurfaceForPreset, getThemeState, subscribeTheme, type ThemeState } from '../theme/applyTheme'
import { isArtworkSurface, type ArtworkSurfaceId } from '../theme/artworkAssets'
import { buildOrganicBorderSpec, type OrganicBorderVariant } from '../theme/organicBorder'
import { borderSizeFromHost, createSettledSizer, type SettledSizer } from '../theme/organicBorderSizer'

const props = withDefaults(defineProps<{
  variant?: OrganicBorderVariant
  seed?: number
  insetMode?: 'outside' | 'inside'
}>(), {
  variant: 'card',
  seed: 17,
  insetMode: 'outside',
})

const svgRef = ref<SVGSVGElement | null>(null)
const themeState = ref<ThemeState>(getThemeState())
const size = ref({ w: 320, h: 180 })
let unsubTheme: (() => void) | null = null
let ro: ResizeObserver | null = null
let sizer: SettledSizer | null = null

const visibleSurface = computed<ArtworkSurfaceId | null>(() => {
  if (!themeState.value.artworkEnabled) return null
  const surface = getSurfaceForPreset(themeState.value.preset)
  return isArtworkSurface(surface) ? surface : null
})

const spec = computed(() => {
  if (!visibleSurface.value) return null
  return buildOrganicBorderSpec(visibleSurface.value, size.value.w, size.value.h, props.variant, props.seed)
})

// 레이아웃 크기(transform 제외)를 읽는다. 크기가 바뀌는 동안엔 경로를 다시 만들지 않고
// 마지막 모양을 늘려 쓰다가(preserveAspectRatio="none") 멎으면 한 번 정확히 다시 그린다 —
// 규칙은 theme/organicBorderSizer.ts.
function readHostSize() {
  const host = svgRef.value?.parentElement
  if (!host || !host.isConnected) return null
  return borderSizeFromHost(host.offsetWidth, host.offsetHeight, props.insetMode)
}

function detachObserver() {
  ro?.disconnect()
  ro = null
  sizer?.dispose()
  sizer = null
}

function attachObserver() {
  detachObserver()
  const host = svgRef.value?.parentElement
  if (!host) return
  sizer = createSettledSizer(readHostSize, (next) => { size.value = next })
  sizer.flush()
  if (typeof ResizeObserver !== 'undefined') {
    const s = sizer
    ro = new ResizeObserver(() => s.notify())
    ro.observe(host)
  }
}

watch(visibleSurface, () => {
  void nextTick(attachObserver)
})

onMounted(() => {
  themeState.value = getThemeState()
  unsubTheme = subscribeTheme((next) => {
    themeState.value = next
  })
  void nextTick(attachObserver)
})

onUnmounted(() => {
  detachObserver()
  unsubTheme?.()
  unsubTheme = null
})
</script>

<style scoped>
.organic-theme-border {
  position: absolute;
  inset: -2px;
  width: calc(100% + 4px);
  height: calc(100% + 4px);
  pointer-events: none;
  z-index: 6;
  overflow: visible;
}
.organic-theme-border.is-inside {
  inset: 1px;
  width: calc(100% - 2px);
  height: calc(100% - 2px);
}
/* 크기가 바뀌는 동안 마지막 모양을 늘려 쓰므로(preserveAspectRatio="none") 획 굵기는 화면 픽셀로
   고정한다. 자리 잡은 뒤엔 viewBox 가 실제 크기와 1:1 이라 보이는 모양은 그대로다. */
.organic-theme-border path,
.organic-theme-border line {
  vector-effect: non-scaling-stroke;
}
.ob-stroke-1 {
  stroke: var(--organic-stroke-1, var(--accent));
}
.ob-stroke-2 {
  stroke: var(--organic-stroke-2, var(--border-strong));
}
.ob-leaf {
  stroke: var(--organic-leaf, var(--organic-stroke-1, var(--accent)));
}
.ob-leaf-fill {
  fill: var(--organic-stroke-2, var(--accent-dim));
}
.ob-glint-fill {
  fill: var(--organic-glint, var(--accent));
  opacity: 0.92;
}
.ob-glint-stroke {
  stroke: var(--organic-glint, var(--accent));
  opacity: 0.7;
}
.ob-ember-line {
  stroke: var(--organic-glint, var(--accent));
  opacity: 0.45;
}
</style>
