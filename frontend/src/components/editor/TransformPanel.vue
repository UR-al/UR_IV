<template>
  <div class="editor-panel">
    <!-- 1. 회전 · 수평 맞추기 · 뒤집기 -->
    <PanelSection title="회전 · 수평 · 뒤집기" storage-key="rotate" :badge="angleVal !== 0 ? `${angleVal.toFixed(1)}°` : ''">
      <div class="btn-grid-4">
        <button type="button" class="mini-btn" @click="$emit('rotate', 'ccw')" title="반시계 90°"><Icon name="rotate-ccw" /></button>
        <button type="button" class="mini-btn" @click="$emit('rotate', 'cw')" title="시계 90°"><Icon name="rotate-cw" /></button>
        <button type="button" class="mini-btn" @click="$emit('flip', 'horizontal')" title="좌우 반전"><Icon name="arrows-horizontal" /></button>
        <button type="button" class="mini-btn" @click="$emit('flip', 'vertical')" title="상하 반전"><Icon name="arrow-down" /></button>
      </div>

      <div class="ed-slider mt-8">
        <div class="ed-slider-head">
          <span>수평 미세 회전</span>
          <span class="ed-slider-val" title="더블클릭 0° 초기화" @dblclick="resetAngle">{{ angleVal.toFixed(1) }}°</span>
        </div>
        <input type="range" v-motif-range min="-45" max="45" step="0.5" v-model.number="angleVal" class="modern-slider" />
      </div>
      <label class="resize-lock">
        <input type="checkbox" v-model="angleAutoCrop" /> 회전 후 모서리 자동 크롭
      </label>
      <div v-if="angleVal !== 0" class="btn-row">
        <button type="button" class="action-btn primary" @click="applyAngle">회전 적용</button>
        <button type="button" class="action-btn" @click="resetAngle">초기화</button>
      </div>
    </PanelSection>

    <!-- 2. 자르기 (비율 프리셋 인터랙티브 프레임 + 선택 영역 자르기) -->
    <PanelSection title="자르기" storage-key="crop" :badge="cropBadge">
      <div class="control-group">
        <label>비율 프리셋</label>
        <div class="aspect-grid">
          <button
            v-for="opt in CROP_ASPECT_OPTIONS"
            :key="opt.id"
            type="button"
            class="chip-btn"
            :class="{ active: cropAspectId === opt.id }"
            @click="chooseAspect(opt.id, opt.ratio)"
          >{{ opt.label }}</button>
        </div>
      </div>

      <template v-if="!interactiveCropActive">
        <button type="button" class="action-btn primary" @click="startInteractiveCrop">
          <Icon name="crop" /> 프레임으로 자르기 시작
        </button>
      </template>
      <div v-else class="resize-box">
        <div class="resize-cur">프레임 크기 {{ interactiveCropSize }}</div>
        <div class="btn-row">
          <button type="button" class="action-btn primary" @click="$emit('interactive-crop-confirm')">자르기 적용</button>
          <button type="button" class="action-btn" @click="$emit('interactive-crop-cancel')">취소</button>
        </div>
      </div>

      <!-- 기존 선택 영역(마스크) 기반 자르기 호환 -->
      <button
        type="button"
        class="action-btn"
        :class="{ on: !!cropPending }"
        :disabled="!hasSelection && !cropPending"
        :title="hasSelection || cropPending ? '선택 영역 밖을 잘라냅니다' : '먼저 캔버스에서 남길 영역을 선택하세요'"
        @click="$emit('crop')"
      >
        <Icon name="crop" /> 선택 영역으로 자르기
      </button>
      <p v-if="!hasSelection && !cropPending && !interactiveCropActive" class="need-hint">
        위 프레임으로 자르거나, 선택 도구(M · L)로 영역 지정 후 자를 수 있습니다
      </p>
      <div v-if="cropPending" class="resize-box">
        <div class="resize-cur">자르기 결과 {{ cropPending }}</div>
        <div class="btn-row">
          <button type="button" class="action-btn primary" @click="$emit('crop-confirm')">자르기</button>
          <button type="button" class="action-btn" @click="$emit('crop-cancel')">취소</button>
        </div>
      </div>
    </PanelSection>

    <!-- 3. 캔버스 확장 (Outpaint 여백 패딩) -->
    <PanelSection title="캔버스 확장 (Outpaint)" storage-key="expandCanvas" :default-open="false" :badge="expandBadge">
      <div class="chip-grid-3">
        <button type="button" class="chip-btn" @click="setExpandPreset(128, 128, 128, 128)">+128 전체</button>
        <button type="button" class="chip-btn" @click="setExpandPreset(0, 256, 0, 256)">+256 좌우</button>
        <button type="button" class="chip-btn" @click="fitExpand16x9">16:9 맞추기</button>
      </div>
      <div class="pad-grid">
        <label class="pad-cell"><span>위</span><input class="resize-in" type="number" min="0" max="2048" step="16" v-model.number="padTop" /></label>
        <label class="pad-cell"><span>오른쪽</span><input class="resize-in" type="number" min="0" max="2048" step="16" v-model.number="padRight" /></label>
        <label class="pad-cell"><span>아래</span><input class="resize-in" type="number" min="0" max="2048" step="16" v-model.number="padBottom" /></label>
        <label class="pad-cell"><span>왼쪽</span><input class="resize-in" type="number" min="0" max="2048" step="16" v-model.number="padLeft" /></label>
      </div>
      <div class="control-group">
        <label>여백 채움</label>
        <div class="chip-grid-3">
          <button type="button" class="chip-btn" :class="{ active: expandFill === 'reflect' }" @click="expandFill = 'reflect'">반사</button>
          <button type="button" class="chip-btn" :class="{ active: expandFill === 'edge' }" @click="expandFill = 'edge'">가장자리</button>
          <button type="button" class="chip-btn" :class="{ active: expandFill === 'transparent' }" @click="expandFill = 'transparent'">투명</button>
        </div>
      </div>
      <div v-if="hasExpand" class="resize-cur">결과 {{ expandedW }} × {{ expandedH }}</div>
      <div class="btn-row">
        <button type="button" class="action-btn primary" :disabled="!hasExpand" @click="applyExpand(false)">여백 확장</button>
        <button type="button" class="action-btn" :disabled="!hasExpand" @click="resetExpand">초기화</button>
      </div>
      <button type="button" class="outpaint-btn" :disabled="!hasExpand" @click="applyExpand(true)">
        <Icon name="sparkles" /> 확장 후 인페인트로 보내기
      </button>
    </PanelSection>

    <!-- 4. 크기 변경 -->
    <PanelSection title="크기 변경" storage-key="resize" :default-open="false"
      :badge="imgWidth ? `${imgWidth}×${imgHeight}` : ''">
      <div class="resize-box">
        <div class="chip-grid-4">
          <button type="button" class="chip-btn" @click="scaleResize(0.5)">50%</button>
          <button type="button" class="chip-btn" @click="scaleResize(0.75)">75%</button>
          <button type="button" class="chip-btn" @click="scaleResize(1.5)">150%</button>
          <button type="button" class="chip-btn" @click="scaleResize(2)">200%</button>
        </div>
        <div class="resize-row">
          <label class="resize-l">W</label>
          <input class="resize-in" type="number" min="1" max="65536" v-model.number="resizeW" @input="onResizeW" />
          <span class="resize-x">×</span>
          <label class="resize-l">H</label>
          <input class="resize-in" type="number" min="1" max="65536" v-model.number="resizeH" @input="onResizeH" />
        </div>
        <label class="resize-lock">
          <input type="checkbox" v-model="keepRatio" /> 비율 유지
        </label>
        <div class="btn-row">
          <button type="button" class="action-btn primary" @click="applyResize">적용</button>
          <button type="button" class="action-btn" @click="resetResize">되돌리기</button>
        </div>
      </div>
    </PanelSection>

    <!-- 5. 원근 보정 -->
    <PanelSection title="원근 보정" storage-key="perspective" :default-open="false">
      <template v-if="!perspectiveActive">
        <button type="button" class="action-btn" @click="$emit('perspective-start')"
          title="기울어져 찍힌 사각형(액자·표지판·문서)을 정면처럼 펴줍니다">
          <Icon name="layers" /> 꼭짓점 맞추기 시작
        </button>
      </template>
      <template v-else>
        <p class="persp-hint">꼭짓점 4개를 펴고 싶은 사각형의 모서리에 맞춘 뒤 적용하세요.</p>
        <div class="btn-row">
          <button type="button" class="action-btn primary" @click="$emit('perspective-confirm')">적용</button>
          <button type="button" class="action-btn" @click="$emit('perspective-cancel')">취소</button>
        </div>
      </template>
    </PanelSection>

    <!-- 6. 격자 변형 -->
    <PanelSection title="격자 변형" storage-key="meshWarp" :default-open="false">
      <template v-if="!meshActive">
        <button type="button" class="action-btn" @click="$emit('mesh-start')"
          title="3×3 격자 점을 끌어 일부를 부드럽게 늘이거나 줄입니다">
          <Icon name="grid" /> 격자 점 맞추기 시작
        </button>
      </template>
      <template v-else>
        <p class="persp-hint">점을 끌어 모양을 다듬은 뒤 적용하세요. Ctrl+Z 는 마지막 점 이동 되돌리기</p>
        <div class="btn-row">
          <button type="button" class="action-btn primary" @click="$emit('mesh-confirm')">적용</button>
          <button type="button" class="action-btn" @click="$emit('mesh-reset')">초기화</button>
          <button type="button" class="action-btn" @click="$emit('mesh-cancel')">취소</button>
        </div>
      </template>
      <label class="resize-lock" title="켜면 테두리는 그대로 두고 안쪽 점 4개만 움직입니다">
        <input type="checkbox" :checked="meshPinEdges" @change="onPinEdgesChange" /> 가장자리 고정
      </label>
    </PanelSection>
  </div>
</template>

<script setup lang="ts">
import { vMotifRange } from '../../theme/controls/motifRange'
import { computed, ref, watch } from 'vue'
import PanelSection from './PanelSection.vue'
import { CROP_ASPECT_OPTIONS } from '../../utils/cropBox'

export interface ExpandCanvasPayload {
  top: number
  right: number
  bottom: number
  left: number
  fillMode: 'reflect' | 'edge' | 'transparent' | 'black' | 'white'
  sendToInpaint: boolean
}

const props = withDefaults(defineProps<{
  imgWidth?: number
  imgHeight?: number
  cropPending?: string
  interactiveCropActive?: boolean
  interactiveCropSize?: string
  perspectiveActive?: boolean
  hasSelection?: boolean
  meshActive?: boolean
  meshPinEdges?: boolean
}>(), {
  imgWidth: 0, imgHeight: 0, cropPending: '', interactiveCropActive: false, interactiveCropSize: '',
  perspectiveActive: false, hasSelection: false, meshActive: false, meshPinEdges: true,
})

const emit = defineEmits<{
  crop: []
  'crop-confirm': []
  'crop-cancel': []
  'interactive-crop-start': [ratio: number | null]
  'interactive-crop-aspect': [ratio: number | null]
  'interactive-crop-confirm': []
  'interactive-crop-cancel': []
  'angle-preview': [payload: { angle: number; autoCrop: boolean }]
  'angle-apply': [payload: { angle: number; autoCrop: boolean }]
  'angle-reset': []
  'expand-preview': [payload: ExpandCanvasPayload]
  'expand-apply': [payload: ExpandCanvasPayload]
  'expand-reset': []
  resize: [payload: { width: number; height: number }]
  'perspective-start': []
  'perspective-confirm': []
  'perspective-cancel': []
  'mesh-start': []
  'mesh-confirm': []
  'mesh-cancel': []
  'mesh-reset': []
  'mesh-pin-edges': [on: boolean]
  rotate: [dir: string]
  flip: [dir: string]
}>()

// ── 미세 회전 ──
const angleVal = ref(0)
const angleAutoCrop = ref(true)
watch([angleVal, angleAutoCrop], () => {
  if (angleVal.value === 0) emit('angle-reset')
  else emit('angle-preview', { angle: angleVal.value, autoCrop: angleAutoCrop.value })
})
function applyAngle() {
  if (angleVal.value === 0) return
  emit('angle-apply', { angle: angleVal.value, autoCrop: angleAutoCrop.value })
  angleVal.value = 0
}
function resetAngle() {
  angleVal.value = 0
  emit('angle-reset')
}

// ── 비율 크롭 ──
const cropAspectId = ref('free')
const cropAspectRatio = ref<number | null>(null)
const cropBadge = computed(() => props.interactiveCropSize || props.cropPending || '')
function chooseAspect(id: string, ratio: number | null) {
  cropAspectId.value = id
  cropAspectRatio.value = ratio
  if (props.interactiveCropActive) emit('interactive-crop-aspect', ratio)
}
function startInteractiveCrop() {
  emit('interactive-crop-start', cropAspectRatio.value)
}

// ── 캔버스 확장 (Outpaint) ──
const padTop = ref(0)
const padRight = ref(0)
const padBottom = ref(0)
const padLeft = ref(0)
const expandFill = ref<'reflect' | 'edge' | 'transparent' | 'black' | 'white'>('reflect')
const hasExpand = computed(() => padTop.value > 0 || padRight.value > 0 || padBottom.value > 0 || padLeft.value > 0)
const expandedW = computed(() => Math.max(0, props.imgWidth + Math.max(0, padLeft.value) + Math.max(0, padRight.value)))
const expandedH = computed(() => Math.max(0, props.imgHeight + Math.max(0, padTop.value) + Math.max(0, padBottom.value)))
const expandBadge = computed(() => (hasExpand.value ? `${expandedW.value}×${expandedH.value}` : ''))

function expandPayload(sendToInpaint: boolean): ExpandCanvasPayload {
  return {
    top: Math.max(0, Math.round(padTop.value || 0)),
    right: Math.max(0, Math.round(padRight.value || 0)),
    bottom: Math.max(0, Math.round(padBottom.value || 0)),
    left: Math.max(0, Math.round(padLeft.value || 0)),
    fillMode: expandFill.value,
    sendToInpaint,
  }
}
watch([padTop, padRight, padBottom, padLeft, expandFill], () => {
  if (hasExpand.value) emit('expand-preview', expandPayload(false))
  else emit('expand-reset')
})
function setExpandPreset(t: number, r: number, b: number, l: number) {
  padTop.value = t; padRight.value = r; padBottom.value = b; padLeft.value = l
}
function fitExpand16x9() {
  if (!props.imgWidth || !props.imgHeight) return
  const targetRatio = 16 / 9
  const curRatio = props.imgWidth / props.imgHeight
  if (curRatio < targetRatio) {
    const needW = Math.max(0, Math.round(props.imgHeight * targetRatio) - props.imgWidth)
    const half = Math.round(needW / 2)
    setExpandPreset(0, needW - half, 0, half)
  } else {
    const needH = Math.max(0, Math.round(props.imgWidth / targetRatio) - props.imgHeight)
    const half = Math.round(needH / 2)
    setExpandPreset(half, 0, needH - half, 0)
  }
}
function resetExpand() {
  padTop.value = 0; padRight.value = 0; padBottom.value = 0; padLeft.value = 0
  emit('expand-reset')
}
function applyExpand(sendToInpaint: boolean) {
  if (!hasExpand.value) return
  emit('expand-apply', expandPayload(sendToInpaint))
  padTop.value = 0; padRight.value = 0; padBottom.value = 0; padLeft.value = 0
}

// ── 리사이즈 ──
function onPinEdgesChange(e: Event) {
  emit('mesh-pin-edges', (e.target as HTMLInputElement).checked)
}
const keepRatio = ref(true)
const resizeW = ref(0)
const resizeH = ref(0)
const ratio = () => (props.imgHeight > 0 ? props.imgWidth / props.imgHeight : 1)
function resetResize() { resizeW.value = props.imgWidth; resizeH.value = props.imgHeight }
watch(() => [props.imgWidth, props.imgHeight], resetResize, { immediate: true })
function scaleResize(factor: number) {
  if (!props.imgWidth || !props.imgHeight) return
  resizeW.value = Math.max(1, Math.round(props.imgWidth * factor))
  resizeH.value = Math.max(1, Math.round(props.imgHeight * factor))
}
function onResizeW() {
  if (!keepRatio.value || !resizeW.value) return
  resizeH.value = Math.max(1, Math.round(resizeW.value / ratio()))
}
function onResizeH() {
  if (!keepRatio.value || !resizeH.value) return
  resizeW.value = Math.max(1, Math.round(resizeH.value * ratio()))
}
function applyResize() {
  const w = Math.max(1, Math.min(65536, Math.round(resizeW.value || 0)))
  const h = Math.max(1, Math.min(65536, Math.round(resizeH.value || 0)))
  if (w === props.imgWidth && h === props.imgHeight) return
  emit('resize', { width: w, height: h })
}
</script>

<style scoped>
.aspect-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 5px; }
.pad-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; }
.pad-cell { display: flex; flex-direction: column; gap: 3px; font-size: var(--fs-label); color: var(--text-muted); }
.outpaint-btn {
  height: 36px; border-radius: 8px;
  border: 1px solid color-mix(in srgb, var(--accent) 55%, transparent);
  background: var(--accent-dim); color: var(--accent);
  font-size: var(--fs-meta); font-weight: var(--fw-bold);
  cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 6px;
}
.outpaint-btn:hover:not(:disabled) { background: var(--accent-fill); color: var(--on-accent); }
</style>
