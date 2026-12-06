<template>
  <div
    v-if="hasSurface"
    class="ambient-backdrop"
    :class="{
      'artwork-active': showArtwork,
      'breathing': breathingActive,
      'paused': paused || documentHidden,
    }"
    :data-ambient-surface="activeSurface"
    aria-hidden="true"
  >
    <div
      v-if="showArtwork && artworkUrl"
      class="ambient-art"
      :style="{ backgroundImage: `url(${artworkUrl})` }"
    ></div>
    <div v-if="showArtwork" class="ambient-scrim"></div>
    <canvas
      v-if="showCanvas"
      ref="canvasRef"
      class="ambient-canvas"
    ></canvas>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import {
  getSurfaceForPreset,
  getThemeState,
  prefersReducedMotion,
  subscribeTheme,
  type ThemeState,
} from '../theme/applyTheme'
import { getArtworkUrl, isArtworkSurface, type ArtworkSurfaceId } from '../theme/artworkAssets'
import {
  createAmbientScene,
  renderAmbientScene,
  resizeAmbientScene,
  stepAmbientScene,
  type AmbientScene,
} from '../theme/ambientParticles'

const props = withDefaults(defineProps<{
  /** 생성 중 등 GPU/CPU 우선 작업 동안 애니메이션을 즉시 일시정지한다. */
  paused?: boolean
}>(), {
  paused: false,
})

const themeState = ref<ThemeState>(getThemeState())
const reducedMotion = ref<boolean>(prefersReducedMotion())
const documentHidden = ref<boolean>(typeof document !== 'undefined' ? Boolean(document.hidden) : false)
const canvasRef = ref<HTMLCanvasElement | null>(null)

const activeSurface = computed<ArtworkSurfaceId | null>(() => {
  const surface = getSurfaceForPreset(themeState.value.preset)
  return isArtworkSurface(surface) ? surface : null
})

const hasSurface = computed(() => activeSurface.value !== null)
const artworkUrl = computed(() => getArtworkUrl(activeSurface.value))
const showArtwork = computed(() => Boolean(activeSurface.value && themeState.value.artworkEnabled && artworkUrl.value))
const showCanvas = computed(() => Boolean(activeSurface.value && themeState.value.bgAnimationEnabled && !reducedMotion.value))
const breathingActive = computed(() => Boolean(
  showArtwork.value &&
  themeState.value.bgAnimationEnabled &&
  !reducedMotion.value &&
  !props.paused &&
  !documentHidden.value,
))
const shouldRunLoop = computed(() => Boolean(
  showCanvas.value &&
  !props.paused &&
  !documentHidden.value,
))

// 초경량 30fps 상한 (VRAM 0, CPU < 1%)
const FRAME_INTERVAL_MS = 33
const MAX_DPR = 1.5

let scene: AmbientScene | null = null
let rafId = 0
let lastTimestamp = 0
let resizeRafId = 0
let unsubTheme: (() => void) | null = null

function cancelLoop() {
  if (rafId) {
    cancelAnimationFrame(rafId)
    rafId = 0
  }
  lastTimestamp = 0
}

function clearCanvas() {
  const canvas = canvasRef.value
  if (!canvas || typeof canvas.getContext !== 'function') return
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.clearRect(0, 0, canvas.width, canvas.height)
}

function syncCanvasSize(): { width: number; height: number; dpr: number } | null {
  const canvas = canvasRef.value
  if (!canvas || typeof window === 'undefined') return null
  const width = Math.max(1, Math.round(window.innerWidth || 1280))
  const height = Math.max(1, Math.round(window.innerHeight || 720))
  const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR)
  const targetW = Math.round(width * dpr)
  const targetH = Math.round(height * dpr)
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW
    canvas.height = targetH
  }
  return { width, height, dpr }
}

function ensureScene(): boolean {
  const surface = activeSurface.value
  if (!surface || !showCanvas.value) {
    scene = null
    return false
  }
  const metrics = syncCanvasSize()
  if (!metrics) return false
  if (!scene || scene.surface !== surface) {
    scene = createAmbientScene(surface, metrics.width, metrics.height)
  } else if (scene.width !== metrics.width || scene.height !== metrics.height) {
    resizeAmbientScene(scene, metrics.width, metrics.height)
  }
  return true
}

function drawCurrentScene() {
  const canvas = canvasRef.value
  if (!canvas || !scene || typeof canvas.getContext !== 'function') return
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const dpr = Math.min((typeof window !== 'undefined' ? window.devicePixelRatio : 1) || 1, MAX_DPR)
  ctx.save()
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  renderAmbientScene(ctx, scene)
  ctx.restore()
}

function tick(now: number) {
  rafId = 0
  if (!shouldRunLoop.value || !scene) return

  if (!lastTimestamp) {
    lastTimestamp = now
    drawCurrentScene()
  } else {
    const elapsed = now - lastTimestamp
    if (elapsed >= FRAME_INTERVAL_MS) {
      lastTimestamp = now
      stepAmbientScene(scene, elapsed / 1000)
      drawCurrentScene()
    }
  }

  if (shouldRunLoop.value) {
    rafId = requestAnimationFrame(tick)
  }
}

function syncLoop() {
  if (!showCanvas.value) {
    cancelLoop()
    scene = null
    clearCanvas()
    return
  }
  if (!shouldRunLoop.value) {
    // 생성 중·숨김 상태에서는 rAF 만 즉시 멈추고 마지막 프레임을 조용히 유지한다.
    cancelLoop()
    return
  }
  void nextTick(() => {
    if (!shouldRunLoop.value) return
    if (!ensureScene()) return
    if (!rafId) {
      lastTimestamp = 0
      drawCurrentScene()
      rafId = requestAnimationFrame(tick)
    }
  })
}

function onVisibilityChange() {
  documentHidden.value = typeof document !== 'undefined' ? Boolean(document.hidden) : false
}

function onWindowResize() {
  if (!showCanvas.value || resizeRafId) return
  resizeRafId = requestAnimationFrame(() => {
    resizeRafId = 0
    if (ensureScene()) drawCurrentScene()
  })
}

watch([activeSurface, showCanvas, shouldRunLoop], () => {
  syncLoop()
})

onMounted(() => {
  themeState.value = getThemeState()
  reducedMotion.value = prefersReducedMotion()
  unsubTheme = subscribeTheme((next) => {
    themeState.value = next
    reducedMotion.value = prefersReducedMotion()
  })
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange)
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('resize', onWindowResize)
  }
  syncLoop()
})

onUnmounted(() => {
  cancelLoop()
  if (resizeRafId) {
    cancelAnimationFrame(resizeRafId)
    resizeRafId = 0
  }
  unsubTheme?.()
  unsubTheme = null
  if (typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', onVisibilityChange)
  }
  if (typeof window !== 'undefined') {
    window.removeEventListener('resize', onWindowResize)
  }
  scene = null
})
</script>

<style scoped>
.ambient-backdrop {
  position: fixed;
  inset: 0;
  z-index: 0;
  pointer-events: none;
  overflow: hidden;
  contain: strict;
}

.ambient-art {
  position: absolute;
  inset: -2%;
  background-size: cover;
  background-position: left center;
  background-repeat: no-repeat;
  opacity: var(--ambient-art-opacity, 0.92);
  transform: scale(1) translate3d(0, 0, 0);
  transform-origin: 14% 50%;
  transition: opacity 280ms ease;
  will-change: transform;
}

.ambient-backdrop.breathing .ambient-art {
  animation: ambient-breathe 26s ease-in-out infinite;
}

.ambient-backdrop.paused .ambient-art {
  animation-play-state: paused;
}

.ambient-scrim {
  position: absolute;
  inset: 0;
  background: var(--ambient-scrim-gradient, none);
  transition: opacity 260ms ease;
}

.ambient-canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
  opacity: 0.92;
  transition: opacity 220ms ease;
}

.ambient-backdrop.paused .ambient-canvas {
  opacity: 0.55;
}

@keyframes ambient-breathe {
  0%, 100% {
    transform: scale(1) translate3d(0, 0, 0);
  }
  50% {
    transform: scale(1.028) translate3d(0.4%, -0.35%, 0);
  }
}

@media (prefers-reduced-motion: reduce) {
  .ambient-backdrop.breathing .ambient-art {
    animation: none;
    transform: none;
  }
}
</style>
