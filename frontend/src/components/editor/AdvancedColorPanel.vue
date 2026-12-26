<template>
  <div class="advanced-color-panel">
    <HistogramChart
      :hists="hists"
      :has-data="hasData"
      :notice="notice"
      :black-point="blackPoint"
      :white-point="whitePoint"
    />

    <div class="divider" />

    <CurvesEditor
      :curves="curves"
      :hists="hists"
      :has-data="hasData"
      @change="onCurvesChange"
    />

    <div class="divider" />

    <div class="section-header">레벨 (Levels)</div>
    <div class="ed-slider">
      <div class="ed-slider-head">
        <span>블랙 포인트</span>
        <span class="ed-slider-val" title="더블클릭 초기화" @dblclick="blackPoint = 0">{{ blackPoint }}</span>
      </div>
      <input type="range" v-motif-range :min="0" :max="255" v-model.number="blackPoint" class="modern-slider" />
    </div>

    <div class="ed-slider">
      <div class="ed-slider-head">
        <span>화이트 포인트</span>
        <span class="ed-slider-val" title="더블클릭 초기화" @dblclick="whitePoint = 255">{{ whitePoint }}</span>
      </div>
      <input type="range" v-motif-range :min="0" :max="255" v-model.number="whitePoint" class="modern-slider" />
    </div>

    <div class="ed-slider">
      <div class="ed-slider-head">
        <span>감마</span>
        <span class="ed-slider-val" title="더블클릭 초기화" @dblclick="gamma = 10">{{ (gamma / 10).toFixed(1) }}</span>
      </div>
      <input type="range" v-motif-range :min="1" :max="30" v-model.number="gamma" class="modern-slider" />
    </div>

    <div class="divider" />

    <div class="section-header">색온도 · 틴트</div>
    <div class="ed-slider">
      <div class="ed-slider-head">
        <span>색온도</span>
        <span class="ed-slider-val" title="더블클릭 초기화" @dblclick="temperature = 0">{{ temperature }}</span>
      </div>
      <input type="range" v-motif-range :min="-100" :max="100" v-model.number="temperature" class="modern-slider" />
    </div>

    <div class="ed-slider">
      <div class="ed-slider-head">
        <span>틴트</span>
        <span class="ed-slider-val" title="더블클릭 초기화" @dblclick="tint = 0">{{ tint }}</span>
      </div>
      <input type="range" v-motif-range :min="-100" :max="100" v-model.number="tint" class="modern-slider" />
    </div>

    <div class="btn-row">
      <button type="button" class="action-btn primary flex-2" @click="onApply">적용</button>
      <button type="button" class="action-btn flex-1" @click="onReset">초기화</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { vMotifRange } from '../../theme/controls/motifRange'
import { ref, watch } from 'vue'
import HistogramChart from './HistogramChart.vue'
import CurvesEditor from './CurvesEditor.vue'
import { useImageHistogram } from '../../composables/useImageHistogram'
import { identityCurves, type Curves } from '../../utils/curves'

const props = withDefaults(defineProps<{
  src?: string
  active?: boolean
}>(), { src: '', active: false })

interface ColorAdjustments {
  blackPoint: number
  whitePoint: number
  gamma: number
  temperature: number
  tint: number
  curves: Curves
}

const emit = defineEmits<{
  preview: [payload: ColorAdjustments]
  apply: [payload: ColorAdjustments]
  reset: []
}>()

const { hists, hasData, notice } = useImageHistogram(() => props.src, () => props.active)

const blackPoint = ref(0)
const whitePoint = ref(255)
const gamma = ref(10)
const temperature = ref(0)
const tint = ref(0)
const curves = ref<Curves>(identityCurves())

watch([blackPoint, whitePoint, gamma, temperature, tint], () => {
  emitPreview()
})

function onCurvesChange(next: Curves) {
  curves.value = next
  emitPreview()
}

function payload(): ColorAdjustments {
  return {
    blackPoint: blackPoint.value,
    whitePoint: whitePoint.value,
    gamma: gamma.value / 10.0,
    temperature: temperature.value,
    tint: tint.value,
    curves: curves.value,
  }
}

function emitPreview() { emit('preview', payload()) }
function onApply() { emit('apply', payload()); resetControls() }
function onReset() { resetControls(); emit('reset') }
function resetControls() {
  blackPoint.value = 0
  whitePoint.value = 255
  gamma.value = 10
  temperature.value = 0
  tint.value = 0
  curves.value = identityCurves()
}
</script>

<style scoped>
.advanced-color-panel { display: flex; flex-direction: column; gap: 10px; }
.section-header { color: var(--text-secondary); font-size: var(--fs-label); font-weight: var(--fw-bold); }
.divider { height: 1px; background-color: var(--rule); margin: 2px 0; }
.flex-1 { flex: 1; }
.flex-2 { flex: 2; }
</style>
