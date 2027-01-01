<template>
  <div class="canvas" :class="{ zoomed: scale > 100, moving, fill: cover && !comparing }" :style="zoomVars" @click.capture="guardClick"
    @pointerdown="begin" @pointermove="drag" @pointerup="release" @pointercancel="release" @lostpointercapture="release"
    @pointerleave="emit('peek')" @focusout="emit('peek')">
    <div v-if="!comparing || !pinned" class="matrix-scroll" ref="pane">
      <div class="matrix" :style="matrixStyle" role="group" aria-label="X·Y 결과 격자">
        <span class="corner" aria-hidden="true"><i>Y</i> / <b>X</b></span>
        <span v-for="(v, x) in axes[0].values" :key="x" class="coordinate axis-X" :class="{ here: x === coords[0] }"
          :title="axisTitle(0, v)"><i v-if="mixDots[x]" class="mix-dot" :style="{ background: mixDots[x] }" />{{ axes[0].id ? displayValue(v) : '기본' }}</span>
        <template v-for="(v, y) in axes[1].values" :key="y">
          <span class="coordinate axis-Y" :class="{ here: y === coords[1] }" :title="axisTitle(1, v)">
            {{ axes[1].id ? displayValue(v) : '기본' }}
          </span>
          <button v-for="(c, x) in rows[y]" :key="c.index" type="button"
            :data-cell="c.index" class="tile" :class="classes(c)"
            :aria-pressed="selected === c" :aria-label="tileLabel(c)"
            :title="tileLabel(c)" @click="emit('choose', c)" @keydown="navigate($event,x,y)"
            @pointerenter="peek($event,c)" @pointerleave="emit('peek')" @focus="emit('peek',c)">
            <template v-if="c.path">
              <img class="visual" loading="lazy" :draggable="false" decoding="async" alt=""
                :src="src(c.path)" @error="fallbackToOriginal($event.target, mediaUrl(c.path))" />
              <span v-if="pinned === c" class="badge ref"><Icon name="pin" />기준</span>
              <span v-if="selected === c" class="chosen"><Icon name="check" /></span>
            </template>
            <span v-else class="waiting">
              <Icon :name="cellIcon(c)" :size="17" />
              <span>{{ statusText(c) }}</span>
            </span>
          </button>
        </template>
      </div>
    </div>
    <div v-else class="pair">
      <div class="pair-tools">
        <div class="lab-switch" role="group" aria-label="비교 방식">
          <button type="button" :aria-pressed="!side" @click="side = false"><Icon name="layers" />겹쳐 보기</button>
          <button type="button" :aria-pressed="side" @click="side = true"><Icon name="cards" />나란히</button>
        </div>
        <button type="button" class="lab-light" @click="flipped = !flipped"><Icon name="arrows-horizontal" />좌우 바꾸기</button>
      </div>
      <div v-if="side" class="side-by-side">
        <div v-for="cell in pair" :key="cell.index" class="side">
          <div class="shot">
            <img class="visual" :src="mediaUrl(cell.path)" :alt="cell.label" :draggable="false" />
            <span class="badge" :class="{ref:cell === pinned}">
              <Icon :name="cell === pinned ? 'pin' : 'check'" />{{ cell === pinned ? '기준' : '선택' }}
            </span>
          </div>
          <div class="facts">
            <template v-for="(axis, i) in axes" :key="axis.id + i">
              <div v-if="axis.id" :class="['axis-' + letters[i], { different: valueAt(axis, pair[0]) !== valueAt(axis, pair[1]) }]"
                :title="cell.label">
                <b>{{ letters[i] }}</b><span>{{ axis.label }}</span><strong>{{ displayValue(valueAt(axis,cell)) }}</strong>
              </div>
            </template>
          </div>
        </div>
      </div>
      <div v-else class="overlap shot" ref="overlap" :style="{ '--cut': split + '%' }">
        <div v-for="(cell,i) in pair" :key="i" class="layer">
          <img class="visual" :src="mediaUrl(cell.path)" :alt="cell.label" :draggable="false" />
        </div>
        <span v-for="(cell,i) in pair" :key="cell.index" class="badge" :class="{ref:cell === pinned, right: i === 1}">
          <Icon :name="cell === pinned ? 'pin' : 'check'" />{{ cell === pinned ? '기준' : '선택' }}
        </span>
        <div class="divider" tabindex="0" role="slider" aria-label="비교 경계" aria-orientation="horizontal"
          :aria-valuenow="Math.round(split)" aria-valuemin="0" aria-valuemax="100" @keydown="moveDivider">
          <span><Icon name="arrows-horizontal" /></span>
        </div>
      </div>
      <div ref="pane" class="film" role="group" aria-label="비교 대상 선택">
        <button v-for="(c,i) in pageCells" :key="c.index" class="mini" type="button" :data-cell="c.index"
          :class="classes(c)" :title="tileLabel(c)" :aria-label="tileLabel(c)" :aria-pressed="selected === c"
          @click="emit('choose', c)" @keydown="navigate($event, i % columns, Math.floor(i / columns))"
          @pointerenter="peek($event,c)" @pointerleave="emit('peek')" @focus="emit('peek',c)">
          <img v-if="c.path" :src="thumbnailUrl(c.path,192)" alt="" loading="lazy" :draggable="false"
            @error="fallbackToOriginal($event.target,mediaUrl(c.path))" />
          <Icon v-else :name="cellIcon(c)" />
          <span v-if="c === pinned" class="badge ref"><Icon name="pin" /></span>
        </button>
      </div>
    </div>
  </div>
  <div class="zoom-row">
    <button v-if="!comparing" type="button" class="lab-icon fit" aria-label="격자에 원본 전체 표시"
      :aria-pressed="!cover" :title="cover ? '원본 전체 표시' : '칸에 맞게 채우기'" @click="cover = !cover; zoom(100)">
      <Icon :name="cover ? 'crop' : 'image'" />
    </button>
    <span class="zoom-caption">동시 확대</span>
    <button type="button" class="lab-icon" title="축소" :disabled="scale <= 100" @click="zoom(scale - 25)"><Icon name="minus" /></button>
    <input v-motif-range type="range" min="100" max="400" step="5" :value="scale" aria-label="동시 확대" :aria-valuetext="scale + '%'"
      @input="zoom(($event.target as HTMLInputElement).valueAsNumber)" />
    <button type="button" class="lab-icon" title="확대" :disabled="scale >= 400" @click="zoom(scale + 25)"><Icon name="plus" /></button>
    <button type="button" class="lab-light percent" title="원래 크기로 맞춤" @click="zoom(100)">{{ scale }}%</button>
    <span class="presets">
      <button type="button" class="lab-light" :aria-pressed="focus === 'person'" aria-label="인물" title="중앙을 280%로 확대 · 드래그로 위치 조절"
        @click="preset('person')"><Icon name="face-detail" />인물</button>
      <button type="button" class="lab-light" :aria-pressed="focus === 'sky'" aria-label="하늘" title="위쪽을 230%로 확대 · 드래그로 위치 조절"
        @click="preset('sky')"><Icon name="sparkles" />하늘</button>
    </span>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { mediaUrl, thumbnailUrl } from '../../utils/media.js'
import { fallbackToOriginal } from '../../utils/thumbFallback'
import { vMotifRange } from '../../theme/controls/motifRange'
import { canRetry, displayValue, letters, valueAt, type LabCell, type Layout } from '../../utils/xyzLab'

const props = defineProps<{ layout: Layout; selected: LabCell; pinned?: LabCell; comparing: boolean; coords: number[] }>()
const emit = defineEmits<{ choose: [cell: LabCell]; peek: [cell?: LabCell] }>()
const axes = computed(() => props.layout.axes), page = computed(() => props.coords[2])
const at = (x: number, y: number, z: number) => props.layout.at(x,y,z)
const rows = computed(() => axes.value[1].values.map((_,y) => axes.value[0].values.map((__,x) => at(x,y,page.value))))
const pageCells = computed(() => rows.value.flat())
const columns = computed(() => axes.value[0].values.length)
// 두 LoRA의 위치 비율을 색으로 한 번 더 표시한다. 파일명·여러 LoRA가 섞인 표현에는 추정하지 않는다.
const mixDots = computed(() => axes.value[0].id !== 'lora_mix_shares' ? [] : axes.value[0].values.map(v => {
  const parts = v.split(/[:/]/).map(Number)
  const [a, b] = parts
  if (parts.length !== 2 || !Number.isFinite(a + b) || a < 0 || b < 0 || !a && !b) return ''
  const ratio = Math.round(100 * a / (a + b))
  return `linear-gradient(145deg,color-mix(in srgb,#ffe7a2 ${ratio}%,#9bdafc),color-mix(in srgb,#ed8851 ${ratio}%,#365cbe))`
}))
const cover = ref(true)
const side = ref(false), flipped = ref(false)
const pair = computed(() => flipped.value ? [props.selected, props.pinned!] : [props.pinned!, props.selected])
const pane = ref<HTMLElement>(), overlap = ref<HTMLElement>()
const scale = ref(100), focus = ref(''), split = ref(50), moving = ref(false)
const xPan = ref(0), yPan = ref(0)
const zoomVars = computed(() => ({ '--scale': scale.value / 100, '--xpan': xPan.value + '%', '--ypan': yPan.value + '%' }))
const matrixStyle = computed(() => {
  const cols = axes.value[0].values.length, rows = axes.value[1].values.length
  const label = !axes.value[1].id ? 35 : axes.value[1].values.some(v => v.length > 6) ? 74 : 45
  return { '--cols': cols, '--rows': rows, '--label': label + 'px' }
})
function axisTitle(i: number, v: string) { return axes.value[i].id ? axes.value[i].label + ' · ' + displayValue(v) : '기본' }
function src(path: string) {
  return (scale.value > 100 && pageCells.value.length <= 24) || pageCells.value.length <= 4
    ? mediaUrl(path) : thumbnailUrl(path, scale.value > 100 ? 768 : 512)
}
function classes(c: LabCell) {
  return { pinned: c === props.pinned, selected: c === props.selected, failed: canRetry(c), live: c.status === 'running', ready: !!c.path }
}
function cellIcon(c: LabCell) {
  if (canRetry(c)) return 'rotate-cw'
  return c.status === 'running' ? 'refresh' : c.status === 'removed' ? 'minus' : 'hourglass'
}
function statusText(c: LabCell) {
  return { pending: '대기 중', running: '생성 중', removed: '제외됨', failed: '실패 · 재시도', cancelled: '취소 · 재시도', done: '' }[c.status]
}
function tileLabel(c: LabCell) {
  return [c === props.pinned ? '기준' : '', c.label, c.seed != null ? 'Seed ' + c.seed : '', statusText(c), c.error].filter(Boolean).join(' · ')
}
function peek(e: PointerEvent, cell: LabCell) { if (e.pointerType === 'mouse' && !gesture) emit('peek', cell) }
function navigate(e: KeyboardEvent, x: number, y: number) {
  const dir: Record<string, number[]> = { ArrowLeft:[-1,0], ArrowRight:[1,0], ArrowDown:[0,1], ArrowUp:[0,-1] }
  if (!dir[e.key]) return
  e.preventDefault(); e.stopPropagation()
  const [dx,dy] = dir[e.key]
  if (x+dx < 0 || y+dy < 0 || x+dx >= axes.value[0].values.length || y+dy >= axes.value[1].values.length) return
  const cell = at(x+dx,y+dy,page.value)
  const container = (e.currentTarget as HTMLElement).parentElement
  container?.querySelector<HTMLElement>('[data-cell="' + cell.index + '"]')?.focus()
  if (cell.path && cell !== props.selected && !(props.comparing && cell === props.pinned)) emit('choose',cell)
}
watch(() => [props.selected.index, props.comparing, props.layout], async () => {
  emit('peek')
  await nextTick()
  pane.value?.querySelector<HTMLElement>('.selected')?.scrollIntoView({ block:'nearest', inline:'nearest' })
})

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n))
function pan(x: number, y: number) {
  const edge = (scale.value - 100) / 2
  xPan.value = clamp(x, -edge, edge); yPan.value = clamp(y, -edge, edge)
}
function zoom(value: number) {
  const before = scale.value
  scale.value = clamp(value, 100, 400)
  focus.value = ''
  pan(xPan.value * scale.value / before, yPan.value * scale.value / before)
}
function preset(kind: 'person' | 'sky') {
  if (focus.value === kind) return zoom(100)
  zoom(kind === 'person' ? 280 : 230)
  focus.value = kind
  pan(0, kind === 'person' ? 15 : 60)
}

type Gesture = { id:number; x:number; y:number; startX:number; startY:number; bounds:DOMRect; split:boolean }
let gesture: Gesture | undefined
let suppressClick = false
function begin(e: PointerEvent) {
  if (!e.isPrimary || e.button !== 0) return
  suppressClick = false
  const target = e.target as HTMLElement
  const area = target.closest<HTMLElement>('.tile.ready,.shot')
  const divider = target.closest<HTMLElement>('.divider')
  const scrub = !!divider || (scale.value === 100 && area === overlap.value)
  if (!area || (!scrub && scale.value <= 100)) return
  const bounds = area.getBoundingClientRect()
  gesture = { id:e.pointerId, x:e.clientX, y:e.clientY, startX:xPan.value, startY:yPan.value, bounds, split:scrub }
  ;(divider ?? area).setPointerCapture(e.pointerId)
  if (scrub) drag(e)
}
function drag(e: PointerEvent) {
  if (!gesture || gesture.id !== e.pointerId) return
  const { x, y, startX, startY, bounds } = gesture
  if (gesture.split) { split.value = clamp((e.clientX - bounds.left) * 100 / bounds.width, 0, 100); return }
  if (!moving.value && Math.hypot(e.clientX - x,e.clientY - y) < 4) return
  focus.value = ''; moving.value = true; suppressClick = true
  pan(startX + (e.clientX - x) * 100 / bounds.width, startY + (e.clientY - y) * 100 / bounds.height)
}
function release(e: PointerEvent) {
  if (gesture?.id !== e.pointerId) return
  gesture = undefined; moving.value = false
}
function guardClick(e: MouseEvent) {
  if (suppressClick && e.detail) { e.preventDefault(); e.stopPropagation() }
  suppressClick = false
}
function moveDivider(e: KeyboardEvent) {
  const delta = e.shiftKey ? 10 : 2
  const values: Record<string,number> = { ArrowLeft: split.value-delta, ArrowRight: split.value+delta, Home:0, End:100 }
  if (Object.prototype.hasOwnProperty.call(values, e.key)) { e.preventDefault(); split.value = clamp(values[e.key], 0, 100) }
}
</script>

<style scoped src="./labCanvas.css"></style>
