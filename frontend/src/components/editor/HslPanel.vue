<template>
  <div class="hsl-panel">
    <div class="band-grid">
      <button
        v-for="band in BANDS"
        :key="band.id"
        type="button"
        class="band-chip"
        :class="{ active: activeBand === band.id, dirty: isBandDirty(band.id) }"
        @click="activeBand = band.id"
      >
        <span class="band-dot" :style="{ backgroundColor: band.swatch }" />
        <span>{{ band.label }}</span>
      </button>
    </div>

    <div class="ed-slider">
      <div class="ed-slider-head">
        <span>색조 (Hue)</span>
        <span class="ed-slider-val" title="더블클릭 초기화" @dblclick="setChannel('h', 0)">{{ current.h }}°</span>
      </div>
      <input type="range" v-motif-range min="-30" max="30" :value="current.h" class="modern-slider" @input="onInput('h', $event)" />
    </div>

    <div class="ed-slider">
      <div class="ed-slider-head">
        <span>채도 (Saturation)</span>
        <span class="ed-slider-val" title="더블클릭 초기화" @dblclick="setChannel('s', 0)">{{ current.s }}</span>
      </div>
      <input type="range" v-motif-range min="-100" max="100" :value="current.s" class="modern-slider" @input="onInput('s', $event)" />
    </div>

    <div class="ed-slider">
      <div class="ed-slider-head">
        <span>명도 (Lightness)</span>
        <span class="ed-slider-val" title="더블클릭 초기화" @dblclick="setChannel('l', 0)">{{ current.l }}</span>
      </div>
      <input type="range" v-motif-range min="-100" max="100" :value="current.l" class="modern-slider" @input="onInput('l', $event)" />
    </div>

    <div class="btn-row">
      <button type="button" class="action-btn primary" :disabled="!hasAnyChange" @click="onApply">HSL 적용</button>
      <button type="button" class="action-btn" :disabled="!hasAnyChange" @click="onResetAll">전체 초기화</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { vMotifRange } from '../../theme/controls/motifRange'
import { computed, reactive, ref } from 'vue'

export interface HslBandValue { h: number; s: number; l: number }
export type HslBandsPayload = Record<string, HslBandValue>

const BANDS = [
  { id: 'red', label: '빨강', swatch: '#E05252' },
  { id: 'orange', label: '주황', swatch: '#E88A3C' },
  { id: 'yellow', label: '노랑', swatch: '#DEC245' },
  { id: 'green', label: '초록', swatch: '#52B778' },
  { id: 'cyan', label: '청록', swatch: '#3DB5BE' },
  { id: 'blue', label: '파랑', swatch: '#4C84DC' },
  { id: 'purple', label: '보라', swatch: '#9266D8' },
  { id: 'magenta', label: '마젠타', swatch: '#D65EA5' },
] as const

const emit = defineEmits<{
  preview: [bands: HslBandsPayload]
  apply: [bands: HslBandsPayload]
  reset: []
}>()

const activeBand = ref<string>('red')
const state = reactive<Record<string, HslBandValue>>(
  Object.fromEntries(BANDS.map((b) => [b.id, { h: 0, s: 0, l: 0 }])),
)

const current = computed(() => state[activeBand.value])

function isBandDirty(id: string): boolean {
  const b = state[id]
  return Boolean(b && (b.h !== 0 || b.s !== 0 || b.l !== 0))
}

const hasAnyChange = computed(() => BANDS.some((b) => isBandDirty(b.id)))

function snapshot(): HslBandsPayload {
  const out: HslBandsPayload = {}
  for (const b of BANDS) {
    if (isBandDirty(b.id)) out[b.id] = { ...state[b.id] }
  }
  return out
}

function setChannel(key: keyof HslBandValue, val: number) {
  state[activeBand.value][key] = val
  if (hasAnyChange.value) emit('preview', snapshot())
  else emit('reset')
}

function onInput(key: keyof HslBandValue, e: Event) {
  setChannel(key, Number((e.target as HTMLInputElement).value))
}

function clearValues() {
  for (const b of BANDS) {
    state[b.id].h = 0
    state[b.id].s = 0
    state[b.id].l = 0
  }
}

function onApply() {
  if (!hasAnyChange.value) return
  emit('apply', snapshot())
  clearValues()
}

function onResetAll() {
  clearValues()
  emit('reset')
}
</script>

<style scoped>
.hsl-panel { display: flex; flex-direction: column; gap: 10px; }
.band-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 5px; }
.band-chip {
  height: 30px; padding: 0 5px; border-radius: 6px;
  background: var(--bg-button); border: 1px solid var(--border);
  color: var(--text-secondary); font-size: var(--fs-label); font-weight: var(--fw-medium);
  cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 4px;
  position: relative;
}
.band-chip:hover { border-color: var(--edge); color: var(--text-primary); }
.band-chip.active { background: var(--accent-dim); border-color: var(--accent); color: var(--text-primary); font-weight: var(--fw-bold); }
.band-chip.dirty::after {
  content: ''; position: absolute; top: 3px; right: 3px;
  width: 5px; height: 5px; border-radius: 50%; background: var(--accent);
}
.band-dot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }
</style>
