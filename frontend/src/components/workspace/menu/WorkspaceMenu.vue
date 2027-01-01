<template>
  <div ref="rail" class="work-map" :data-skin="skin" :data-motion="motionEnabled && !paused ? 'on' : 'off'"
    role="group" aria-label="모델 작업 선택지" @pointerdown.capture="finishEntrance" @focusin="finishEntrance">
    <div ref="track" class="map-track">
      <svg ref="art" class="map-art" aria-hidden="true" focusable="false" />
      <div v-for="row in rows" :key="row[0].key" class="map-row" :class="{ paired: row.length === 2 }">
        <div v-for="entry in row" :key="entry.key" class="map-group"
          :data-menu="entry.key" :class="{ current: entry.active }" role="group"
          :aria-label="entry.code + ' ' + entry.subtitle">
          <template v-if="isCluster(entry.key)">
            <div class="map-plot" :style="{ height: plots[entry.key].height + 'px' }">
              <button type="button" class="map-title main-title" :class="{ explaining: peek(entry.key) }"
                :style="position(entry.key, plots[entry.key].center)"
                :aria-current="entry.active ? 'page' : undefined" :aria-label="entry.code + ' ' + entry.subtitle"
                @click="open(entry.key)">
                <b>{{ peek(entry.key)?.title || entry.code }}</b>
                <small>{{ subtitle(entry.key) }}</small>
              </button>
              <button v-for="(item, index) in actions[entry.key]" :key="item.name"
                type="button" class="map-action" :class="{ lit: peek(entry.key) === item }"
                :style="position(entry.key, plots[entry.key].points[index])"
                :data-action="item.name" :data-scope="item.section?.scope"
                :aria-label="item.title" :aria-description="hint(item)" :aria-pressed="selected(item)"
                @click="choose(item, $event)" @pointerenter="enter(item, $event)" @pointerleave="leave(item)"
                @pointerdown="hold(item, $event)" @pointercancel="clearPointer"
                @focus="focus(item, $event)" @blur="focused = null" @keydown="navigate($event, index)">
                <span class="map-glyph">
                  <Icon :name="item.icon" size="18" stroke-width="1.8" />
                  <span v-if="skin !== 'botanical'" class="map-echo" aria-hidden="true" />
                </span>
                <span v-if="skin === 'glacier' && summitFlag && selected(item)" class="summit-flag" aria-hidden="true" />
                <span v-if="hasNames(entry.key)" class="map-name" aria-hidden="true">{{ item.title }}</span>
              </button>
            </div>
          </template>
          <template v-else>
            <button type="button" class="map-title line-title" :aria-label="entry.code + ' ' + entry.subtitle"
              :aria-current="entry.active ? 'page' : undefined" @click="open(entry.key)">
              <b>{{ entry.code }}</b>
              <small v-if="!extraModes(entry).length">{{ entry.subtitle }}</small>
            </button>
            <button v-for="section in extraModes(entry)" :key="section.id" class="map-mode" type="button"
              :aria-pressed="isOpen(section)" :data-scope="section.scope" :aria-label="section.label"
              :title="section.label" @click="pick($event); emit('select', entry.key, section)">
              <span class="map-mini">
                <Icon :name="section.icon" size="17" />
                <span v-if="skin !== 'botanical'" class="map-echo" aria-hidden="true" />
              </span>
            </button>
          </template>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, shallowRef, watch, onBeforeUnmount, onMounted } from 'vue'
import { sectionsFor, type NavSection } from '../../../utils/navSections'
import { viewMode } from '../../../composables/useViewMode'
import { useMenuArt } from './useMenuArt'
import type { HubDeparture } from './hubDeparture'
import {
  isCluster, placement, modeAction, toolAction,
  type Skin, type MenuEntry, type MenuTab, type Point, type Cluster, type Shortcut,
} from './layout'

const props = defineProps<{
  skin: Skin
  entries: MenuEntry[]
  tools: MenuTab[]
  current: string
  badge: (section: NavSection) => string
  motionEnabled: boolean
  showNames: boolean
  summitFlag: boolean
  speed: number
  paused?: boolean
  entering?: boolean
  departure?: HubDeparture
}>()
const emit = defineEmits<{ select: [tab: string, section?: NavSection] }>()
const rail = ref<HTMLElement>()
const plots = computed(() => ({
  t2i: placement(props.skin, 't2i'), tools: placement(props.skin, 'tools'), batch: placement(props.skin, 'batch'),
}))
const rows = computed(() => {
  const result: MenuEntry[][] = []
  for (const entry of props.entries) {
    const prev = result[result.length - 1]
    if (props.skin === 'cosmos' && prev?.[0].key === 'i2i' && entry.key === 'inpaint') prev.push(entry)
    else result.push([entry])
  }
  return result
})
const actions = computed(() => ({
  t2i: sectionsFor('t2i').map(s => modeAction('t2i', s)),
  tools: props.tools.map(toolAction),
  batch: sectionsFor('batch').map(s => modeAction('batch', s)),
}))

function position(group: Cluster, [x, y]: Point) {
  return { '--x': x + 'px', '--y': y - plots.value[group].top + 'px' }
}
function hasNames(key: Cluster) {
  return props.showNames || (key === 't2i' && props.skin !== 'cosmos')
}
function extraModes(entry: MenuEntry) {
  return entry.active ? sectionsFor(entry.key).filter(s => s.scope !== 'panel') : []
}
function isOpen(section: NavSection) {
  return viewMode(section.scope).value === section.mode
}
function selected(item: Shortcut) {
  if (item.section?.scope === 'panel') return ['t2i', 'i2i', 'inpaint'].includes(props.current) && isOpen(item.section)
  return item.route === props.current && (!item.section || isOpen(item.section))
}
function hint(item: Shortcut) {
  if (item.section?.badge) {
    const value = props.badge(item.section)
    if (value) return item.section.badge === 'tokens' ? value + ' 토큰' : value.replace(' · ', ' · CFG ')
  }
  return item.hint
}
function subtitle(key: Cluster) {
  const item = peek(key)
  if (item) return hint(item)
  if (key === 't2i') return '텍스트 생성'
  return actions.value[key].find(selected)?.title || (key === 'batch' ? '일괄 처리' : '도구')
}
function open(key: string) {
  if (key === 'tools') {
    const tools = actions.value.tools
    emit('select', (tools.find(selected) || tools[0]).route)
  } else emit('select', key)
}
function choose(item: Shortcut, event: MouseEvent) {
  pick(event)
  emit('select', item.route, item.section)
}

const hovered = shallowRef<Shortcut | null>(null)
const focused = shallowRef<Shortcut | null>(null)
const touched = shallowRef<Shortcut | null>(null)
const pressed = shallowRef<Shortcut | null>(null)
// Resolve the visible part of the trunk before the artwork reads its start point.
onMounted(reveal)
const { track, art, pick, finishEntrance, connectCard } = useMenuArt(props, () => !!peek('tools'), () => hasNames('tools'))
let timeout: ReturnType<typeof setTimeout> | undefined
function peek(key: Cluster) {
  return [pressed.value, hovered.value, focused.value, touched.value]
    .find(item => item && actions.value[key].includes(item))
}
function clearTouch() {
  clearTimeout(timeout)
  touched.value = null
}
function clearPointer() {
  clearTouch()
  pressed.value = hovered.value = null
}
function release() {
  pressed.value = null
  if (touched.value) {
    clearTimeout(timeout)
    timeout = setTimeout(clearTouch, 1600)
  }
}
function enter(item: Shortcut, event: PointerEvent) {
  if (event.pointerType === 'touch') return
  clearTouch()
  hovered.value = item
}
function leave(item: Shortcut) {
  if (hovered.value === item) hovered.value = null
}
function hold(item: Shortcut, event: PointerEvent) {
  clearPointer()
  focused.value = null
  pressed.value = item
  if (event.pointerType === 'touch') touched.value = item
  else hovered.value = item
}
function focus(item: Shortcut, event: FocusEvent) {
  if (!pressed.value && (event.currentTarget as HTMLElement).matches(':focus-visible')) focused.value = item
}
function navigate(event: KeyboardEvent, index: number) {
  const step = ['ArrowDown', 'ArrowRight'].includes(event.key) ? 1 : ['ArrowUp', 'ArrowLeft'].includes(event.key) ? -1 : 0
  if (!step && !['Home', 'End'].includes(event.key)) return
  const buttons = (event.currentTarget as HTMLElement).parentElement!.querySelectorAll<HTMLButtonElement>('.map-action')
  event.preventDefault()
  event.stopPropagation()
  clearPointer()
  const n = buttons.length
  buttons[event.key === 'Home' ? 0 : event.key === 'End' ? n - 1 : (index + step + n) % n].focus()
}

function reveal() {
  const list = rail.value
  if (!list || !(list.scrollHeight > list.clientHeight)) return
  const group = list.querySelector<HTMLElement>('.map-group.current')
  if (!group) return
  const rect = list.getBoundingClientRect()
  const item = group.getBoundingClientRect()
  const zoom = rect.height / list.offsetHeight
  // The optional name sits below the icon and the last jellyfish can drift
  // another four pixels. Keep room for both when revealing a group.
  const gap = Math.min((props.showNames ? 18 : 6) * zoom, Math.max(0, (rect.height - item.height) / 2))
  const delta = item.top < rect.top + gap ? item.top - rect.top - gap : Math.max(0, item.bottom - rect.bottom + gap)
  list.scrollTop += delta / zoom
}
let resize: ResizeObserver | undefined
watch([() => props.current, () => props.showNames, rows], reveal, { flush: 'post' })
onMounted(() => {
  window.addEventListener('pointerup', release)
  window.addEventListener('pointercancel', clearPointer)
  window.addEventListener('blur', clearPointer)
  if (rail.value && typeof ResizeObserver !== 'undefined') {
    resize = new ResizeObserver(reveal)
    resize.observe(rail.value)
  }
  connectCard()
})
onBeforeUnmount(() => {
  clearPointer()
  resize?.disconnect()
  window.removeEventListener('pointerup', release)
  window.removeEventListener('pointercancel', clearPointer)
  window.removeEventListener('blur', clearPointer)
})
</script>

<style src="./menu.css"></style>
