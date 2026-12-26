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
import { particleAccentFromState } from '../theme/particleColor'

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

/** 사용자 강조색 덮어쓰기(프리셋 자기 강조색과 같으면 null) — 버스트 팔레트가 따라간다. */
const particleAccent = computed<string | null>(() => (
  activeSurface.value ? particleAccentFromState(themeState.value) : null
))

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
/** 테마 카드 클릭처럼 '누른 순간 → 테마 전환' 이면 옛 테마 버스트를 새 테마로 다시 뿌리기 위한 기록. */
const RESPAWN_WINDOW_MS = 700
let lastClickBurst: { x: number; y: number; scale: number; at: number } | null = null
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
  if (event.button !== 0 || props.paused || documentHidden.value) return
  const target = event.target as HTMLElement | null
  if (!target || typeof target.closest !== 'function') return
  const hit = target.closest(INTERACTIVE_SELECTOR)
  if (hit?.matches('.motif-choice')) {
    lastClickBurst = null
    return
  }
  // Keep feedback local to the map and leave the current dropdown value legible.
  if (!hit || hit.matches('.map-action, .map-mode, .map-title, .csel-display, .favorite-tap')) return
  // The selected ornament is the feedback on routes with an illustrated entrance.
  if (hit.matches('.family-card, [data-sec="sdxl"], [data-sec="creator"]')
    && themeState.value.menuEnabled && themeState.value.menuOptions.motion
    && document.querySelector('.nav-rail:not(.collapsed)[data-rail-mode="global"]')) return
  const isPrimary = hit.matches('.btn-generate, .btn-gen, .primary-button, .ct-new, .btn-pill.primary, .family-card')
  const scale = isPrimary ? 1.15 : 0.9
  // 플랫 테마에서 아트워크 테마 카드를 누른 경우에도 전환 직후 새 테마 버스트를 띄울 수 있게 자리를 기억한다.
  lastClickBurst = { x: event.clientX, y: event.clientY, scale, at: nowMs() }
  // 다른 테마 카드는 버튼을 누르고 있는 동안(click → setTheme 전) 옛 테마 색 버스트가 보이면 안 된다.
  // 여기서는 자리만 기억하고, 테마가 실제로 바뀌면 아래 watch 가 새 테마로 한 번만 뿌린다.
  // 이미 선택된 카드는 테마가 안 바뀌므로 지금 테마 색 그대로 바로 뿌린다.
  const card = hit.matches('.theme-preset') ? hit : target.closest('.theme-preset')
  if (card && !card.matches('.selected')) return
  const surface = activeSurface.value
  if (!surface || !clickFxEnabled.value) return
  spawnClickBurst(fxState, surface, event.clientX, event.clientY, Math.random, scale, particleAccent.value)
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
    spawnCelebrationBurst(fxState, surface, w, h, Math.random, particleAccent.value)
  } else if (detail.kind === 'toast' || detail.kind === 'favorite') {
    if (!clickFxEnabled.value) return
    const x = typeof detail.x === 'number' ? detail.x : w - 120
    const y = typeof detail.y === 'number' ? detail.y : 88
    spawnClickBurst(fxState, surface, x, y, Math.random, detail.kind === 'favorite' ? 0.64 : 0.85, particleAccent.value)
  }
  wakeLoop()
}

function onVisibilityChange() {
  documentHidden.value = typeof document !== 'undefined' ? Boolean(document.hidden) : false
  if (documentHidden.value) stopLoop(true)
}

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now()
}

watch([enabled, () => props.paused], ([isOn, isPaused]) => {
  if (!isOn || isPaused) stopLoop(true)
})

// 테마(서피스)·강조색이 바뀌면 옛 테마 색의 입자를 버린다. 방금 누른 자리가 있으면
// (테마 카드는 pointerdown 에서 버스트를 미뤄 둔 상태) 그 자리에 새 테마 버스트를 뿌린다.
watch([activeSurface, particleAccent], ([surface, accent]) => {
  stopLoop(true)
  const recent = lastClickBurst
  lastClickBurst = null
  if (!surface || !recent || !clickFxEnabled.value || props.paused || documentHidden.value) return
  if (nowMs() - recent.at > RESPAWN_WINDOW_MS) return
  spawnClickBurst(fxState, surface, recent.x, recent.y, Math.random, recent.scale, accent)
  wakeLoop()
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
