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
      v-if="showArtwork"
      class="ambient-art"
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
import { isArtworkSurface, type ArtworkSurfaceId } from '../theme/artworkAssets'
import {
  createAmbientScene,
  recolorAmbientScene,
  renderAmbientScene,
  resizeAmbientScene,
  stepAmbientScene,
  type AmbientScene,
} from '../theme/ambientParticles'
import { particleAccentFromState } from '../theme/particleColor'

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

/** 사용자 강조색 덮어쓰기(프리셋 자기 강조색과 같으면 null) — 바뀌면 입자 팔레트를 다시 만든다. */
const particleAccent = computed<string | null>(() => (
  activeSurface.value ? particleAccentFromState(themeState.value) : null
))

const hasSurface = computed(() => activeSurface.value !== null)
const showArtwork = computed(() => hasSurface.value && themeState.value.artworkEnabled)
const fullyCovered = computed(() => {
  const id = activeSurface.value
  const backdrop = id && themeState.value.backdrops[id]
  return showArtwork.value && backdrop?.connected && backdrop.amount === 0
})
const showCanvas = computed(() => Boolean(activeSurface.value && themeState.value.bgAnimationEnabled && !reducedMotion.value))
const breathingActive = computed(() => Boolean(
  showArtwork.value &&
  !fullyCovered.value &&
  themeState.value.bgAnimationEnabled &&
  !reducedMotion.value &&
  !props.paused &&
  !documentHidden.value,
))
const shouldRunLoop = computed(() => Boolean(
  showCanvas.value &&
  !fullyCovered.value &&
  !props.paused &&
  !documentHidden.value,
))

// 60fps 상한 — QtWebEngine 은 모니터가 165 Hz 여도 60 Hz 로 그린다(12-07 실측: rAF 16.7 ms).
// 예전 30fps(33 ms)는 같은 화면의 CSS 애니메이션(60 Hz) 옆에서 입자가 한 칸씩 툭툭 건너뛰어 보였다.
// rAF 간격은 16.5~16.8 ms 로 흔들리므로 문턱을 한 프레임보다 조금 낮게 둔다 — 아니면 16.5 ms
// 프레임마다 한 번씩 건너뛰어 오히려 끊긴다. 165 Hz 브라우저(개발 서버)에서는 3프레임마다(≈55fps) 돈다.
const AMBIENT_FRAME_INTERVAL_MS = 1000 / 60
const FRAME_STEP_THRESHOLD_MS = AMBIENT_FRAME_INTERVAL_MS - 2.5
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
  const accent = particleAccent.value
  if (!scene || scene.surface !== surface) {
    scene = createAmbientScene(surface, metrics.width, metrics.height, Math.random, accent)
    return true
  }
  // 강조색만 바뀌면 장면을 새로 섞지 않고 제자리에서 색만 바꾼다 — 색 선택기를 끌 때
  // 입자가 매 입력마다 새 무작위 자리로 튀지 않게 한다.
  if (scene.accent !== accent) recolorAmbientScene(scene, accent)
  if (scene.width !== metrics.width || scene.height !== metrics.height) {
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
    if (elapsed >= FRAME_STEP_THRESHOLD_MS) {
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

// 테마(서피스)가 바뀌면 장면을 새로 만들고, 강조색만 바뀌면 제자리 재채색한 뒤 한 프레임 그린다.
// 생성 중(paused)이라 루프가 멈춰 있어도 옛 테마 프레임이 남지 않게 한다.
watch([activeSurface, particleAccent], () => {
  if (!showCanvas.value) return
  void nextTick(() => {
    if (ensureScene()) drawCurrentScene()
  })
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
  background-image: var(--theme-artwork-url);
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
  opacity: 1;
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
