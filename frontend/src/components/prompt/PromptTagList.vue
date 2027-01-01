<template>
  <div ref="list" class="pe-tags" role="group" aria-label="프롬프트 태그" :class="{ dragging: over !== null }"
    @pointermove="drag" @pointerup="release" @pointercancel="cancel" @lostpointercapture="cancel"
    @keydown.esc="cancel" @pointerleave="emit('preview')">
    <template v-for="p in parts" :key="p.index">
      <span v-if="p.comment" class="pe-note">{{ p.raw }}</span>
      <button v-else type="button" class="pe-tag" :data-part="p.index"
        :class="['pe-' + p.tone, { duplicate:p.duplicate, conflict:p.conflict, changed:p.changed,
          strong:p.weight > 1, drop: over === p.index, picked: over !== null && p.index === origin }]"
        :aria-pressed="selected === p.index"
        :aria-label="[p.raw, p.duplicate && '중복', p.conflict && '충돌 후보', p.changed && 'AI 변경'].filter(Boolean).join(' · ')"
        aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight"
        @pointerdown="start($event,p.index)" @pointerenter="hover($event,p)"
        @pointerleave="emit('preview')" @click="choose($event,p.index)"
        @keydown="key($event,p.index)" @dblclick="emit('rename',p.index)">
        <Icon v-if="p.conflict" name="alert" /><Icon v-else-if="p.duplicate" name="cards" />
        <Icon v-else-if="p.lora" name="layers" /><Icon v-else-if="p.changed" name="sparkles" />
        <Icon v-else-if="p.weight !== 1" :name="p.weight > 1 ? 'chevron-up' : 'chevron-down'" />
        <span>{{ p.label }}</span>
        <small v-if="p.weight !== 1 || p.lora">{{ displayWeight(p.weight) }}</small>
      </button>
    </template>
    <button type="button" aria-label="태그 추가" class="pe-add" @click="emit('add')">
      <Icon name="plus" /><span v-if="!parts.length">태그 추가</span>
    </button>
  </div>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue'
import type { DisplayPart } from '../../utils/promptDiagnostics'
import { displayWeight } from '../../utils/promptEditor'
import { appModalStack } from '../../utils/modalStack'

const props = defineProps<{ parts: DisplayPart[]; selected: number }>()
const emit = defineEmits<{
  choose: [index: number]
  add: []
  rename: [index:number]
  move: [from:number, to:number]
  remove: [index:number]
  preview: [name?:string, anchor?:DOMRect]
}>()
const list = ref<HTMLDivElement>()
const over = ref<number|null>(null)
let origin = -1, pointer = -1, x = 0, y = 0, startX = 0, startY = 0
let frame = 0, ignoreClick = false
let handle: HTMLButtonElement | null = null

function reveal(index:number, focus=false) {
  const box = list.value
  const button = box?.querySelector<HTMLButtonElement>('[data-part="' + index + '"]')
  if (!box || !button) return
  if (button.offsetTop < box.scrollTop) box.scrollTop = button.offsetTop - 5
  else if (button.offsetTop + button.offsetHeight > box.scrollTop + box.clientHeight)
    box.scrollTop = button.offsetTop + button.offsetHeight - box.clientHeight + 5
  if (focus) button.focus({ preventScroll:true })
}
defineExpose({ reveal })
function hover(e:PointerEvent,p:DisplayPart) {
  if (p.lora && e.pointerType === 'mouse' && !e.buttons && pointer < 0)
    emit('preview',p.lora.name,(e.currentTarget as HTMLElement).getBoundingClientRect())
}
function key(e:KeyboardEvent, index:number) {
  if (appModalStack.isAnyOpen()) return
  if (e.key==='Delete' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.isComposing) {
    e.preventDefault()
    e.stopPropagation()
    if (!e.repeat) emit('remove',index)
    return
  }
  const dir = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1
    : e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : 0
  if (!dir || e.ctrlKey || e.metaKey) return
  e.preventDefault()
  e.stopPropagation()
  let dest = index + dir
  while (props.parts[dest]?.comment) dest += dir
  if (!props.parts[dest]) return
  if (e.altKey) emit('move',index,dest)
  else { emit('choose',dest); reveal(dest,true) }
}
function choose(e:MouseEvent,index:number) {
  if (ignoreClick && e.detail) { ignoreClick = false; return }
  emit('choose',index)
}
function start(e:PointerEvent,index:number) {
  if (e.button || !e.isPrimary) return
  cancel()
  emit('preview')
  ignoreClick = false
  pointer = e.pointerId
  origin = index
  handle = e.currentTarget as HTMLButtonElement
  startX = e.clientX; startY = e.clientY
  handle.setPointerCapture(pointer)
}
function locate() {
  const box = list.value
  if (!box) return
  const b = box.getBoundingClientRect()
  const target = document.elementFromPoint(x,y)?.closest<HTMLElement>('[data-part]')
  if (target && box.contains(target)) over.value = Number(target.dataset.part)
  if (x < b.left || x > b.right) return
  const step = y < b.top + 17 ? -5 : y > b.bottom - 17 ? 5 : 0
  if (!step || y < b.top - 24 || y > b.bottom + 24) return
  const prev = box.scrollTop
  box.scrollTop += step
  if (box.scrollTop !== prev) frame = requestAnimationFrame(locate)
}
function drag(e:PointerEvent) {
  if (pointer !== e.pointerId) return
  x = e.clientX; y = e.clientY
  if (over.value === null && Math.hypot(x-startX,y-startY) < 6) return
  e.preventDefault()
  ignoreClick = true
  if (over.value === null) over.value = origin
  cancelAnimationFrame(frame)
  locate()
}
function release(e:PointerEvent) {
  if (pointer !== e.pointerId) return
  const b = list.value?.getBoundingClientRect()
  const dest = over.value, from = origin
  cancel()
  if (dest !== null && dest !== from && b && e.clientX >= b.left && e.clientX <= b.right
    && e.clientY >= b.top && e.clientY <= b.bottom) emit('move',from,dest)
}
function cancel() {
  cancelAnimationFrame(frame)
  if (handle?.hasPointerCapture(pointer)) handle.releasePointerCapture(pointer)
  handle = null
  pointer = -1
  over.value = null
}
watch(() => props.parts.map(p => p.raw).join('\0'),cancel)
onMounted(() => window.addEventListener('blur',cancel))
onUnmounted(() => { cancel(); window.removeEventListener('blur',cancel) })
</script>

<style scoped>
.pe-tags {
  display: flex; align-content: flex-start; align-items: center; flex-wrap: wrap;
  gap: 6px; padding: 9px; position: relative; min-height: 80px; max-height: 236px;
  overflow: auto; overscroll-behavior: contain; border-radius: calc(var(--pe-corner) + 2px);
  border: 1px solid var(--pe-edge); background: var(--bg-input);
}
.pe-tags button.pe-tag {
  min-height: 30px; padding: 5px 6px; border-color: color-mix(in srgb,var(--ink) 20%,transparent);
  color: var(--ink); background: color-mix(in srgb,var(--ink) 8%,transparent);
  cursor: grab; touch-action: none; max-width: 100%; white-space: normal; text-align: left;
  user-select: none; font-size: var(--fs-body); position: relative;
}
.pe-tag span, .pe-note { min-width: 0; overflow-wrap: anywhere; }
.pe-tag small { font-size: var(--fs-label); padding: 1px 3px; border-radius: 4px; background: color-mix(in srgb,var(--ink) 14%, transparent); }
.pe-tags button.pe-tag.strong { background: color-mix(in srgb,var(--ink) 15%,transparent); }
.pe-tag.duplicate::after, .pe-tag.changed::after {
  content: ''; position: absolute; inset: auto 4px -2px; border-bottom: 2px dotted var(--state-warn-fg);
}
.pe-tag.changed::after { border-bottom: 2px solid var(--pe-ai); }
.pe-tags button.pe-tag.conflict { border-color: color-mix(in srgb,var(--state-alert-fg) 74%,transparent); }
.pe-tag.conflict .icon { color: var(--state-alert-fg); }
.pe-tags button.pe-tag[aria-pressed=true] { border-color: var(--ink); background: color-mix(in srgb,var(--ink) 17%,transparent); }
.pe-tags button.pe-add { border-style: dashed; color: var(--text-secondary); background: transparent; min-height: 30px; }
.pe-tags.dragging, .pe-tags.dragging button { cursor: grabbing; }
.pe-tags.dragging .picked { opacity: .6; }
.pe-tags.dragging .drop { outline: 2px solid var(--accent); outline-offset: 1px; }
.pe-note { font: var(--fs-label)/1.5 var(--font-mono); color: var(--text-muted); }
@media (pointer:coarse) {
  .pe-tags button.pe-tag, .pe-tags button.pe-add { min-height: 37px; }
  .pe-tags { padding-right: 24px; }
}
</style>
