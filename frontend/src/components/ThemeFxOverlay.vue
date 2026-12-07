<template>
  <canvas
    v-if="enabled"
    ref="canvasRef"
    class="theme-fx-overlay"
    aria-hidden="true"
  ></canvas>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import {
  getSurfaceForPreset,
  getThemeState,
  prefersReducedMotion,
  subscribeTheme,
  type ThemeState,
} from '../theme/applyTheme'
import { isArtworkSurface, type ArtworkSurfaceId } from '../theme/artworkAssets'
import {
  createThemeFxState,
  hasActiveThemeFx,
  renderThemeFx,
  spawnCelebrationBurst,
  spawnClickBurst,
  stepThemeFx,
  THEME_FX_EVENT,
  type ThemeFxEventDetail,
} from '../theme/themeFxParticles'

const props = withDefaults(defineProps<{
  /** 생성 중에는 모든 FX 를 즉시 일시정지한다 (VRAM 0 · CPU 0). */
  paused?: boolean
}>(), {
  paused: false,
})

const INTERACTIVE_SELECTOR = [
  'button:not(:disabled)',
  '[role="button"]:not([aria-disabled="true"])',
  '.family-card',
  '.theme-preset',
  '.nav',
].join(', ')

const themeState = ref<ThemeState>(getThemeState())
const reducedMotion = ref<boolean>(prefersReducedMotion())
const documentHidden = ref<boolean>(typeof document !== 'undefined' ? Boolean(document.hidden) : false)
const canvasRef = ref<HTMLCanvasElement | null>(null)

const activeSurface = computed<ArtworkSurfaceId | null>(() => {
  const surface = getSurfaceForPreset(themeState.value.preset)
  return isArtworkSurface(surface) ? surface : null
})

const clickFxEnabled = computed(() => Boolean(
  activeSurface.value &&
  themeState.value.uiMotionEnabled &&
  !reducedMotion.value,
))

const celebrationEnabled = computed(() => Boolean(
  activeSurface.value &&
  themeState.value.celebrationEnabled &&
  !reducedMotion.value,
))

const enabled = computed(() => clickFxEnabled.value || celebrationEnabled.value)

const fxState = createThemeFxState()
const MAX_DPR = 1.5
let rafId = 0
let lastTs = 0
let unsubTheme: (() => void) | null = null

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

function stopLoop(clear = false) {
  if (rafId) {
    cancelAnimationFrame(rafId)
    rafId = 0
  }
  lastTs = 0
  if (clear) {
    fxState.particles.length = 0
    fxState.rings.length = 0
    const canvas = canvasRef.value
    const ctx = canvas && typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null
    if (canvas && ctx) ctx.clearRect(0, 0, canvas.width, canvas.height)
  }
}

function drawFrame() {
  const canvas = canvasRef.value
  const metrics = syncCanvasSize()
  if (!canvas || !metrics || typeof canvas.getContext !== 'function') return
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.save()
  ctx.setTransform(metrics.dpr, 0, 0, metrics.dpr, 0, 0)
  renderThemeFx(ctx, fxState, metrics.width, metrics.height)
  ctx.restore()
}

function tick(now: number) {
  rafId = 0
  if (!enabled.value || props.paused || documentHidden.value) {
    stopLoop(true)
    return
  }
  const dt = lastTs ? (now - lastTs) / 1000 : 0.016
  lastTs = now
  stepThemeFx(fxState, dt)
  drawFrame()

  if (hasActiveThemeFx(fxState)) {
    rafId = requestAnimationFrame(tick)
  } else {
    lastTs = 0
  }
}

function wakeLoop() {
  if (!enabled.value || props.paused || documentHidden.value) return
  if (!rafId && hasActiveThemeFx(fxState)) {
    lastTs = 0
    drawFrame()
    rafId = requestAnimationFrame(tick)
  }
}

function onPointerDown(event: PointerEvent) {
  if (!clickFxEnabled.value || props.paused || documentHidden.value) return
  if (event.button !== 0) return
  const surface = activeSurface.value
  if (!surface) return
  const target = event.target as HTMLElement | null
  if (!target || typeof target.closest !== 'function') return
  const hit = target.closest(INTERACTIVE_SELECTOR)
  if (!hit) return
  const isPrimary = hit.matches('.btn-generate, .btn-gen, .primary-button, .ct-new, .btn-pill.primary, .family-card')
  spawnClickBurst(fxState, surface, event.clientX, event.clientY, Math.random, isPrimary ? 1.15 : 0.9)
  wakeLoop()
}

function onThemeFxEvent(event: Event) {
  if (!enabled.value || props.paused || documentHidden.value) return
  const surface = activeSurface.value
  if (!surface) return
  const detail = (event as CustomEvent<ThemeFxEventDetail>).detail
  if (!detail) return
  const w = typeof window !== 'undefined' ? window.innerWidth || 1280 : 1280
  const h = typeof window !== 'undefined' ? window.innerHeight || 720 : 720
  if (detail.kind === 'celebrate') {
    if (!celebrationEnabled.value) return
    spawnCelebrationBurst(fxState, surface, w, h)
  } else if (detail.kind === 'toast') {
    if (!clickFxEnabled.value) return
    const x = typeof detail.x === 'number' ? detail.x : w - 120
    const y = typeof detail.y === 'number' ? detail.y : 88
    spawnClickBurst(fxState, surface, x, y, Math.random, 0.85)
  }
  wakeLoop()
}

function onVisibilityChange() {
  documentHidden.value = typeof document !== 'undefined' ? Boolean(document.hidden) : false
  if (documentHidden.value) stopLoop(true)
}

watch([enabled, () => props.paused], ([isOn, isPaused]) => {
  if (!isOn || isPaused) stopLoop(true)
})

onMounted(() => {
  themeState.value = getThemeState()
  reducedMotion.value = prefersReducedMotion()
  unsubTheme = subscribeTheme((next) => {
    themeState.value = next
    reducedMotion.value = prefersReducedMotion()
  })
  if (typeof window !== 'undefined') {
    window.addEventListener('pointerdown', onPointerDown, { passive: true })
    window.addEventListener(THEME_FX_EVENT, onThemeFxEvent)
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange)
  }
})

onUnmounted(() => {
  stopLoop(true)
  unsubTheme?.()
  unsubTheme = null
  if (typeof window !== 'undefined') {
    window.removeEventListener('pointerdown', onPointerDown)
    window.removeEventListener(THEME_FX_EVENT, onThemeFxEvent)
  }
  if (typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', onVisibilityChange)
  }
})
</script>

<style scoped>
.theme-fx-overlay {
  position: fixed;
  inset: 0;
  width: 100%;
  height: 100%;
  z-index: 9200;
  pointer-events: none;
}
</style>
