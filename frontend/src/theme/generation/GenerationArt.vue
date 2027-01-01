<template>
  <div ref="stage" class="art" aria-hidden="true">
    <div ref="field" class="field">
      <template v-if="kind === 'full'">
        <div v-if="plate" ref="picture" class="plate" :style="{ backgroundImage: 'url(' + plate + ')' }" />
        <div v-if="rear" ref="back" class="rear" :style="{ backgroundImage: 'url(' + rear + ')' }" />
        <canvas v-if="skin === 'abyssal'" ref="surface" />
      </template>
      <svg ref="svg" focusable="false" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, useId, watch } from 'vue'
import { ARTWORK_SURFACE_IDS, type ArtworkSurfaceId } from '../artworkAssets'
import { DESIGNS, type LoaderKind, type LoaderVariant } from './loaders'
import { drawScene } from './engine.js'
import { totality, binary, starMap } from './cosmos.js'
import { opening, wreath, runners } from './botanical.js'
import { swimming, lookingUp, tide, currents } from './abyssal.js'
import { inTheAlley, nightLights, lampStreet } from './ember.js'
import { landscape, enso, inkTrail } from './washi.js'
import { summit, iceCompass, climb } from './glacier.js'
import eclipse from '../hub/worlds/cosmos_krea2.webp'
import magnolia from '../hub/worlds/botanical_anima.webp'
import foliage from '../hub/worlds/botanical_world.webp'
import alley from '../hub/worlds/ember_krea2.webp'
import paper from '../hub/worlds/washi_moss.webp'
import mountain from '../hub/worlds/glacier_anima.webp'

// The parent keys this component by skin, kind and variant. A new step never rebuilds the scene.
const props = defineProps<{
  skin: ArtworkSurfaceId
  kind: LoaderKind
  variant: LoaderVariant
  fraction: number
  quiet: boolean
  paused: boolean
}>()
const { skin, kind, variant } = props
const full = kind === 'full'
const { draw, plate, rear } = (() => {
  const scenes = {
    cosmos: [totality, binary, starMap, eclipse],
    botanical: [opening, wreath, runners, magnolia, foliage],
    abyssal: [variant === 'B' ? lookingUp : swimming, tide, currents],
    ember: [inTheAlley, nightLights, lampStreet, alley],
    washi: [landscape, enso, inkTrail, paper],
    glacier: [summit, iceCompass, climb, mountain, mountain],
  } as const
  const [scene, a, b, plate, rear] = scenes[skin]
  return { draw: full ? scene : variant === 'B' ? b : a, plate, rear }
})()

const stage = ref<HTMLElement>()
const field = ref<HTMLElement>()
const picture = ref<HTMLElement>()
const back = ref<HTMLElement>()
const surface = ref<HTMLCanvasElement>()
const svg = ref<SVGSVGElement>()
const model = {
  id: 'generation-' + useId(), index: ARTWORK_SURFACE_IDS.indexOf(skin), W: 0,
  sky: variant === 'B', visibility: 1, cover: 0,
  get surface() { return surface.value },
  get back() { return back.value },
}

let paint: ReturnType<typeof drawScene> | undefined
let resize: ResizeObserver | undefined
let observer: IntersectionObserver | undefined
let active = false
let visible = false
let raf = 0
let last = 0
let elapsed = 0
let shown = props.fraction
let from = shown
let changed = 0
const frameMs = full && skin === 'abyssal' ? 1000 / 18 : 1000 / 24
// The landscape is painted with each new step. Between steps it is completely still.
const stepOnly = full && skin === 'washi'

function layout() {
  if (!stage.value || !field.value || !svg.value) return false
  const width = stage.value.clientWidth
  const height = stage.value.clientHeight
  if (!width || !height) return false
  model.W = width
  if (full) {
    // Keep the 16:9 artwork intact and its focal point in view, including tall split panes.
    const w = Math.min(width * 1.65, Math.max(Math.min(width, height * 2.25), height * 16 / 9))
    const h = w * 9 / 16
    const pivot = w > width ? DESIGNS[skin].pivot : 0.5
    // The summit flag reaches the top 5% of its plate. Crop the foothills first.
    const top = skin === 'glacier' ? Math.max(0, (height - h) / 2) : (height - h) / 2
    const edges = 'transparent, black 15%, black 85%, transparent'
    Object.assign(field.value.style, {
      width: w + 'px', height: h + 'px', top: top + 'px', left: (width - w) * pivot + 'px',
      maskImage: h < height - 1 ? 'linear-gradient(' + edges + ')'
        : w < width - 1 ? 'linear-gradient(to right, ' + edges + ')' : '',
    })
  }
  if (!paint) {
    paint = drawScene(model, svg.value, { draw, form: full ? 'scene' : variant === 'B' ? 'trail' : 'medal' })
  }
  if (!full && skin === 'glacier' && variant === 'A') {
    for (const label of svg.value.querySelectorAll('.axis')) {
      label.setAttribute('font-size', String(11 * 280 / Math.max(width, 70)))
    }
  }
  return true
}

function render() {
  // Reduced motion uses one still composition. Only the compact gauge and numbers track steps.
  paint?.(props.quiet && full ? .8 : shown, props.quiet ? 3.4 : elapsed, props.quiet)
  if (picture.value) picture.value.style.opacity = String(model.visibility)
  if (back.value) back.value.style.opacity = String(model.cover)
}

function tick(now: number) {
  if (!last || now - last >= frameMs - 1) {
    if (last) elapsed += Math.min(now - last, 100) / 1000
    last = now
    // Ease to the latest server sample, never extrapolate the next one.
    const t = Math.min(1, Math.max(0, (now - changed) / 205))
    shown = t === 1 ? props.fraction : from + (props.fraction - from) * (1 - (1 - t) ** 3)
    render()
    if (t === 1 && (stepOnly || shown === 1)) {
      stop()
      return
    }
  }
  raf = requestAnimationFrame(tick)
}

function stop() {
  cancelAnimationFrame(raf)
  raf = last = 0
}

function refresh() {
  if (!active || !visible || document.hidden || !layout()) {
    stop()
    return
  }
  if (props.quiet || props.paused) {
    stop()
    shown = props.fraction
    render()
  } else if (!raf) {
    shown = from = props.fraction
    render()
    if (!stepOnly && shown < 1) raf = requestAnimationFrame(tick)
  }
}

watch(() => props.fraction, value => {
  if (props.quiet && full) return
  if (props.quiet || props.paused || !active || !visible || document.hidden || !paint) {
    refresh()
    return
  }
  from = value < shown ? value : shown
  changed = performance.now()
  if (!raf) raf = requestAnimationFrame(tick)
})
watch(() => [props.quiet, props.paused], refresh)

onMounted(() => {
  active = true
  resize = new ResizeObserver(refresh)
  resize.observe(stage.value!)
  observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting
    refresh()
  })
  observer.observe(stage.value!)
  document.addEventListener('visibilitychange', refresh)
})
onActivated(() => { active = true; refresh() })
onDeactivated(() => { active = false; stop() })
onBeforeUnmount(() => {
  active = false
  stop()
  resize?.disconnect()
  observer?.disconnect()
  document.removeEventListener('visibilitychange', refresh)
  paint = undefined
})
</script>

<style scoped>
.art, .field, .plate, .rear, svg, canvas { position: absolute; inset: 0; width: 100%; height: 100%; }
.plate, .rear { background-size: 100% 100%; background-repeat: no-repeat; }
[data-skin="glacier"] .rear {
  z-index: 1;
  mask-image: linear-gradient(transparent 8%, #000 42%, #000 92%);
  filter: saturate(1.14);
}
canvas { background: #021623; }
svg { display: block; fill: none; stroke: none; overflow: visible; max-width: none; max-height: none; }
</style>
