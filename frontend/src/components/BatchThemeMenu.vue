<template>
  <div ref="root" class="batch-map" :data-map="skin" :style="{ '--map-height': height + 'px', '--map-scale': scale }">
    <div class="bm-rail" :style="{ '--px': meta.parent[0] + 'px', '--py': meta.parent[1] + 'px' }">
      <div class="bm-stage">
        <svg ref="scene" class="bm-scene" viewBox="0 0 244 500" width="244" height="500"
          aria-hidden="true" focusable="false" fill="none" />
        <button v-if="motion" class="bm-parent" type="button" aria-current="page"
          :aria-label="`${code} ${subtitle} · ${playLabel}`" :disabled="paused" @click="play">
          <b>{{ code }}</b><small>{{ subtitle }}</small>
        </button>
        <div v-else class="bm-parent" aria-current="page"><b>{{ code }}</b><small>{{ subtitle }}</small></div>
        <div class="bm-tools" role="group" :aria-label="code + ' 작업 선택'">
          <button v-for="(section, i) in sections" :key="section.id" type="button"
            class="bm-tool" :aria-pressed="i === active" :aria-label="section.label"
            :style="{ '--bw': widths[i] + 'px' }"
            @pointerenter="hover($event, true)" @pointerleave="hover($event, false)"
            @pointerdown="hold" @focus="focusTool" @blur="releaseFocus"
            @keydown="navigate($event, i)" @click="choose(i)">
            <span class="bm-glyph" aria-hidden="true">
              <template v-if="skin === 'washi'">
                <span v-for="n in 5" :key="n" class="bm-petal" :style="{ '--a': n * 72 + 'deg' }" />
              </template>
              <Icon :name="section.icon" size="16" />
            </span>
            <span class="bm-tag">{{ section.label }}</span>
          </button>
        </div>
        <div v-if="motion" class="bm-transport">
          <button type="button" class="bm-play" :aria-pressed="isOrbit ? running : undefined"
            :disabled="paused" :title="paused ? '생성 중에는 메뉴 움직임이 일시정지됩니다' : undefined" @click="play">
            <Icon :name="isOrbit && running ? 'pause' : 'play'" size="13" />
            {{ playLabel }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import type { NavSection } from '../utils/navSections'
import { batchSkins, createBatchScene } from './batchMenuScene'

const props = defineProps<{
  skin: keyof typeof batchSkins
  code: string
  subtitle: string
  sections: NavSection[]
  active: number
  availableHeight: number
  motionEnabled: boolean
  paused?: boolean
}>()
const emit = defineEmits<{ choose: [section: NavSection]; resize: [] }>()
const root = ref<HTMLElement>()
const scene = ref<SVGSVGElement>()
const meta = computed(() => batchSkins[props.skin])
const isOrbit = computed(() => props.skin === 'cosmos')
const widths = [56, 72, 78, 62, 56]
const prefix = useId()
const running = ref(false)
const playLabel = computed(() => isOrbit.value && running.value ? '공전 멈추기' : meta.value.play)
const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
const quiet = ref(reduced.matches)
const motion = computed(() => props.motionEnabled && !quiet.value)
const height = computed(() => motion.value ? 422 : 374)
const scale = computed(() => props.availableHeight ? Math.min(1, (props.availableHeight - 6) / height.value) : 1)

let artwork: ReturnType<typeof createBatchScene> | undefined
let buttons: HTMLButtonElement[] = []
let observer: IntersectionObserver | undefined
let visible = true
let hovered = false, focused = false, pressed = false
let frame = 0, last = 0
const full = Math.PI * 2
const front = (i: number) => Math.PI / 2 - i * full / props.sections.length
let phase = front(props.active)
let turn: { from: number; by: number; ms: number; duration: number } | null = null

function cancelFrame() {
  if (frame) cancelAnimationFrame(frame)
  frame = last = 0
}
function refresh() {
  const stopped = !motion.value || props.paused || document.hidden || !visible
  if (stopped) {
    turn = null
    artwork?.stop()
  }
  if (stopped || !isOrbit.value || !artwork || pressed || (!turn && (!running.value || hovered || focused))) {
    cancelFrame()
    return
  }
  if (!frame) frame = requestAnimationFrame(step)
}

// Orbit is opt-in. Animate just the five transforms and highlights, never Vue's reactive tree.
function step(time: number) {
  frame = 0
  if (last && !turn && time - last < 30) { refresh(); return }
  const dt = last ? Math.max(0, Math.min(50, time - last)) : 0
  last = time
  if (turn) {
    turn.ms += dt
    const t = Math.min(1, turn.ms / turn.duration)
    phase = turn.from + turn.by * t * t * (3 - 2 * t)
    if (t >= 1) turn = null
  } else {
    phase = (phase + dt * full / 21000) % full
  }
  artwork?.position(phase)
  refresh()
}
function align(i: number) {
  const delta = front(i) - phase
  const by = Math.atan2(Math.sin(delta), Math.cos(delta))
  if (Math.abs(by) < 0.001) return
  turn = { from: phase, by, ms: 0, duration: 240 + Math.abs(by) * 115 }
  refresh()
}

function play() {
  if (!motion.value || props.paused) return
  if (isOrbit.value) {
    turn = null
    running.value = !running.value
    refresh()
  } else artwork?.play()
}

function choose(i: number) {
  if (i !== props.active) emit('choose', props.sections[i])
  else if (isOrbit.value && motion.value && !focused) align(i)
}

function navigate(e: KeyboardEvent, i: number) {
  const step = ['ArrowRight', 'ArrowDown'].includes(e.key) ? 1 : ['ArrowLeft', 'ArrowUp'].includes(e.key) ? -1 : 0
  if (!step && e.key !== 'Home' && e.key !== 'End') return
  e.preventDefault()
  e.stopPropagation()
  const n = buttons.length
  buttons[e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : (i + step + n) % n]?.focus()
}
function hover(e: PointerEvent, value: boolean) {
  if (e.pointerType === 'touch') return
  hovered = value
  refresh()
}
function hold() { pressed = true; turn = null; refresh() }
function release() { pressed = false; refresh() }
function focusTool(e: FocusEvent) {
  focused = (e.currentTarget as HTMLElement).matches(':focus-visible')
  if (focused) turn = null
  refresh()
}
function releaseFocus() { focused = false; refresh() }
function onMotionChange() { quiet.value = reduced.matches }

watch(() => props.active, i => {
  if (!motion.value || props.paused || document.hidden || !visible) return
  if (isOrbit.value) {
    if (!focused) align(i)
  } else artwork?.play(i)
})
// Toggling reduced motion also adds/removes the playback row while the rail stays mounted.
watch(height, () => emit('resize'), { flush: 'post' })
watch([motion, () => props.paused], () => {
  if (!motion.value) running.value = false
  refresh()
})
onMounted(() => {
  if (!scene.value || !root.value) return
  buttons = Array.from(root.value.querySelectorAll<HTMLButtonElement>('.bm-tool'))
  artwork = createBatchScene(scene.value, buttons, props.skin, prefix)
  if (isOrbit.value) {
    if (motion.value && !props.paused) phase -= Math.PI / 4
    artwork.position(phase)
    if (motion.value) align(props.active)
  } else if (motion.value && !props.paused && !document.hidden) artwork.play()
  if (typeof IntersectionObserver !== 'undefined') {
    observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; refresh() })
    observer.observe(root.value)
  }
  reduced.addEventListener('change', onMotionChange)
  document.addEventListener('visibilitychange', refresh)
  window.addEventListener('pointerup', release)
  window.addEventListener('pointercancel', release)
  window.addEventListener('blur', release)
})
onBeforeUnmount(() => {
  cancelFrame()
  observer?.disconnect()
  reduced.removeEventListener('change', onMotionChange)
  document.removeEventListener('visibilitychange', refresh)
  window.removeEventListener('pointerup', release)
  window.removeEventListener('pointercancel', release)
  window.removeEventListener('blur', release)
  artwork?.dispose()
  artwork = undefined
})
</script>

<style src="./batchMenu.css"></style>
