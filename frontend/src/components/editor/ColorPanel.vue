<template>
  <div class="color-panel">
    <!-- 기본 톤 보정 (2단 슬라이더 · 수치 더블클릭으로 개별 초기화) -->
    <div class="ed-slider">
      <div class="ed-slider-head">
        <span>밝기</span>
        <span class="ed-slider-val" title="더블클릭 초기화" @dblclick="brightness = 0">{{ brightness }}</span>
      </div>
      <input type="range" v-motif-range :min="-100" :max="100" v-model.number="brightness" class="modern-slider" />
    </div>

    <div class="ed-slider">
      <div class="ed-slider-head">
        <span>대비</span>
        <span class="ed-slider-val" title="더블클릭 초기화" @dblclick="contrast = 0">{{ contrast }}</span>
      </div>
      <input type="range" v-motif-range :min="-100" :max="100" v-model.number="contrast" class="modern-slider" />
    </div>

    <div class="ed-slider">
      <div class="ed-slider-head">
        <span>채도</span>
        <span class="ed-slider-val" title="더블클릭 초기화" @dblclick="saturation = 0">{{ saturation }}</span>
      </div>
      <input type="range" v-motif-range :min="-100" :max="100" v-model.number="saturation" class="modern-slider" />
    </div>

    <div class="ed-slider">
      <div class="ed-slider-head">
        <span>하이라이트</span>
        <span class="ed-slider-val" title="더블클릭 초기화" @dblclick="highlights = 0">{{ highlights }}</span>
      </div>
      <input type="range" v-motif-range :min="-100" :max="100" v-model.number="highlights" class="modern-slider" />
    </div>

    <div class="ed-slider">
      <div class="ed-slider-head">
        <span>섀도우</span>
        <span class="ed-slider-val" title="더블클릭 초기화" @dblclick="shadows = 0">{{ shadows }}</span>
      </div>
      <input type="range" v-motif-range :min="-100" :max="100" v-model.number="shadows" class="modern-slider" />
    </div>

    <div class="cp-divider" />

    <!-- 디테일 · 질감 (언샤프 마스크 & 필름 그레인) -->
    <div class="ed-slider">
      <div class="ed-slider-head">
        <span>선명도 (언샤프)</span>
        <span class="ed-slider-val" title="더블클릭 초기화" @dblclick="sharpen = 0">{{ sharpen }}</span>
      </div>
      <input type="range" v-motif-range :min="0" :max="100" v-model.number="sharpen" class="modern-slider" />
    </div>

    <div v-if="sharpen > 0" class="ed-slider">
      <div class="ed-slider-head">
        <span>선명도 반경</span>
        <span class="ed-slider-val" title="더블클릭 초기화" @dblclick="sharpenRadius = 12">{{ (sharpenRadius / 10).toFixed(1) }}px</span>
      </div>
      <input type="range" v-motif-range :min="5" :max="40" v-model.number="sharpenRadius" class="modern-slider" />
    </div>

    <div class="ed-slider">
      <div class="ed-slider-head">
        <span>필름 그레인</span>
        <span class="ed-slider-val" title="더블클릭 초기화" @dblclick="grain = 0">{{ grain }}</span>
      </div>
      <input type="range" v-motif-range :min="0" :max="100" v-model.number="grain" class="modern-slider" />
    </div>

    <div class="btn-row">
      <button type="button" class="action-btn primary flex-2" :disabled="!hasAdjChange" @click="onApply">조정 적용</button>
      <button type="button" class="action-btn flex-1" @click="onReset">초기화</button>
    </div>

    <button type="button" class="auto-correct-btn" @click="$emit('auto-correct')">자동 보정 (명도·화이트밸런스)</button>

    <div class="cp-divider" />

    <!-- 컬러 룩 프리셋 (5종) -->
    <div class="section-label">컬러 룩 프리셋</div>
    <div class="preset-grid-3">
      <button
        v-for="preset in lookPresets"
        :key="preset.name"
        type="button"
        class="preset-btn"
        :class="{ active: activeFilter === preset.name }"
        @click="onFilterSelect(preset.name)"
      >{{ preset.label }}</button>
    </div>

    <!-- 기본 필터 프리셋 (13종, 3열 넓은 격자) -->
    <div class="section-label">필터 프리셋</div>
    <div class="preset-grid-3">
      <button
        v-for="preset in presets"
        :key="preset.name"
        type="button"
        class="preset-btn"
        :class="{ active: activeFilter === preset.name }"
        @click="onFilterSelect(preset.name)"
      >{{ preset.label }}</button>
    </div>

    <!-- 픽셀아트 옵션 -->
    <template v-if="activeFilter === 'pixelart'">
      <div class="ed-slider">
        <div class="ed-slider-head">
          <span>픽셀 크기</span>
          <span class="ed-slider-val">{{ pixelSizeLabel(pixelSize) }}</span>
        </div>
        <input type="range" v-motif-range :min="PIXEL_SIZE_MIN" :max="PIXEL_SIZE_MAX" v-model.number="pixelSize" class="modern-slider" />
      </div>
      <div class="ed-slider">
        <div class="ed-slider-head">
          <span>색 수</span>
          <span class="ed-slider-val">{{ colorsLabel(pixelColors) }}</span>
        </div>
        <input type="range" v-motif-range :min="COLORS_MIN" :max="COLORS_MAX" v-model.number="pixelColors" class="modern-slider" />
      </div>
    </template>

    <!-- 필터 강도 + 적용/해제 -->
    <div class="ed-slider">
      <div class="ed-slider-head">
        <span>필터 강도</span>
        <span class="ed-slider-val">{{ filterStrength }}%</span>
      </div>
      <input type="range" v-motif-range :min="1" :max="100" v-model.number="filterStrength" class="modern-slider" />
    </div>

    <div class="btn-row">
      <button type="button" class="action-btn primary flex-2" :disabled="!activeFilter" @click="onFilterApply">필터 적용</button>
      <button type="button" class="action-btn flex-1" :disabled="!activeFilter" @click="onFilterCancel">해제</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { vMotifRange } from '../../theme/controls/motifRange'
import { computed, ref, watch } from 'vue'
import {
  COLORS_MAX, COLORS_MIN, PIXEL_SIZE_MAX, PIXEL_SIZE_MIN, colorsLabel, loadPixelArtPrefs, pixelSizeLabel,
  savePixelArtPrefs, type PixelArtOptions,
} from '../../utils/pixelArt'

export interface Adjustment {
  brightness: number
  contrast: number
  saturation: number
  highlights: number
  shadows: number
  sharpen: number
  sharpenRadius: number
  grain: number
}

interface FilterPayload {
  filter: string
  strength: number
  options?: PixelArtOptions
}

interface Preset { label: string; name: string }

const emit = defineEmits<{
  'adjustment-changed': [payload: Adjustment]
  apply: [payload: Adjustment]
  reset: []
  'auto-correct': []
  'filter-preview': [payload: FilterPayload]
  'filter-apply': [payload: FilterPayload]
  'filter-cancel': []
}>()

const brightness = ref(0)
const contrast = ref(0)
const saturation = ref(0)
const highlights = ref(0)
const shadows = ref(0)
const sharpen = ref(0)
const sharpenRadius = ref(12) // ×0.1 → 1.2px
const grain = ref(0)

const filterStrength = ref(100)
const activeFilter = ref<string | null>(null)

const lookPresets: Preset[] = [
  { label: '시네마틱', name: 'cinematic' },
  { label: '필름 포트라', name: 'film_portra' },
  { label: '애니 보정', name: 'anime_pop' },
  { label: '매트 페이드', name: 'matte_fade' },
  { label: '느와르', name: 'noir' },
]

const presets: Preset[] = [
  { label: '흑백', name: 'grayscale' },
  { label: '세피아', name: 'sepia' },
  { label: '선명하게', name: 'sharpen' },
  { label: '따뜻하게', name: 'warm' },
  { label: '차갑게', name: 'cool' },
  { label: '소프트', name: 'soft' },
  { label: '반전', name: 'invert' },
  { label: '엠보스', name: 'emboss' },
  { label: '스케치', name: 'sketch' },
  { label: '포스터', name: 'posterize' },
  { label: '비네트', name: 'vignette' },
  { label: '노이즈 제거', name: 'denoise' },
  { label: '픽셀아트', name: 'pixelart' },
]

const savedPixelArt = loadPixelArtPrefs()
const pixelSize = ref(savedPixelArt.pixel_size)
const pixelColors = ref(savedPixelArt.colors)

const hasAdjChange = computed(() =>
  brightness.value !== 0 || contrast.value !== 0 || saturation.value !== 0
  || highlights.value !== 0 || shadows.value !== 0
  || sharpen.value !== 0 || grain.value !== 0,
)

function buildAdj(): Adjustment {
  return {
    brightness: brightness.value,
    contrast: contrast.value,
    saturation: saturation.value,
    highlights: highlights.value,
    shadows: shadows.value,
    sharpen: sharpen.value,
    sharpenRadius: sharpenRadius.value / 10,
    grain: grain.value,
  }
}

function filterPayload(name: string): FilterPayload {
  const payload: FilterPayload = { filter: name, strength: filterStrength.value }
  if (name === 'pixelart') payload.options = { pixel_size: pixelSize.value, colors: pixelColors.value }
  return payload
}

watch([brightness, contrast, saturation, highlights, shadows, sharpen, sharpenRadius, grain], () => {
  emit('adjustment-changed', buildAdj())
})

watch(filterStrength, () => {
  if (activeFilter.value) emit('filter-preview', filterPayload(activeFilter.value))
})

watch([pixelSize, pixelColors], () => {
  savePixelArtPrefs({ pixel_size: pixelSize.value, colors: pixelColors.value })
  if (activeFilter.value === 'pixelart') emit('filter-preview', filterPayload('pixelart'))
})

function onApply() {
  if (!hasAdjChange.value) return
  emit('apply', buildAdj())
  resetSliders()
}

function onReset() {
  resetSliders()
  emit('reset')
}

function resetSliders() {
  brightness.value = 0
  contrast.value = 0
  saturation.value = 0
  highlights.value = 0
  shadows.value = 0
  sharpen.value = 0
  sharpenRadius.value = 12
  grain.value = 0
}

function onFilterSelect(name: string) {
  if (activeFilter.value === name) {
    onFilterCancel()
    return
  }
  activeFilter.value = name
  emit('filter-preview', filterPayload(name))
}

function onFilterApply() {
  if (!activeFilter.value) return
  emit('filter-apply', filterPayload(activeFilter.value))
  activeFilter.value = null
}

function onFilterCancel() {
  activeFilter.value = null
  emit('filter-cancel')
}
</script>

<style scoped>
.color-panel { display: flex; flex-direction: column; gap: 10px; }
.cp-divider { height: 1px; background: var(--rule); margin: 2px 0; }
.section-label { color: var(--text-secondary); font-size: var(--fs-label); font-weight: var(--fw-bold); }
.preset-grid-3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; }
.preset-btn {
  height: 32px;
  padding: 0 6px;
  background: var(--bg-button);
  color: var(--text-primary);
  border: 1px solid var(--border);
  border-radius: 7px;
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
  cursor: pointer;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.preset-btn:hover { background: var(--bg-button-hover); border-color: var(--edge); }
.preset-btn.active { background: var(--accent-fill); color: var(--on-accent); border-color: transparent; }
.auto-correct-btn {
  height: 34px;
  background: color-mix(in srgb, var(--state-ok-fg) 14%, var(--bg-button));
  color: var(--state-ok-fg);
  border: 1px solid color-mix(in srgb, var(--state-ok-fg) 45%, transparent);
  border-radius: 7px;
  font-size: var(--fs-meta);
  font-weight: var(--fw-bold);
  cursor: pointer;
}
.auto-correct-btn:hover { background: color-mix(in srgb, var(--state-ok-fg) 22%, var(--bg-button)); }
.flex-1 { flex: 1; }
.flex-2 { flex: 2; }
</style>
