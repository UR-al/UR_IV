<template>
  <div class="tool-ribbon mask-ribbon" role="region" aria-label="마스크 도구 옵션">
    <div class="rb-badge">
      <span class="rb-title">{{ toolLabel }}</span>
      <kbd class="rb-key">{{ toolKey }}</kbd>
    </div>

    <span class="rb-sep" />

    <!-- 브러시/도구 크기 -->
    <div class="rb-slider" title="단축키 [ / ] 로 빠르게 조절">
      <span class="rb-label">크기</span>
      <input type="range" v-motif-range min="1" max="300" v-model.number="toolSize" class="rb-range" />
      <span class="rb-val">{{ toolSize }}px</span>
    </div>

    <!-- 올가미 방식 -->
    <template v-if="tool === 'lasso'">
      <span class="rb-sep" />
      <div class="rb-seg">
        <button type="button" class="rb-chip" :class="{ active: !magnetic }" @click="emit('magnetic-changed', false)">
          <Icon name="loop" size="13" /> 자유
        </button>
        <button type="button" class="rb-chip magnet" :class="{ active: magnetic }" @click="emit('magnetic-changed', true)">
          <Icon name="magnet" size="13" /> 자석
        </button>
      </div>
    </template>

    <!-- 스탬프 옵션 -->
    <template v-if="tool === 'stamp'">
      <span class="rb-sep" />
      <div class="rb-seg">
        <button type="button" class="rb-chip" :class="{ active: stampShape === 'circle' }" @click="emitParams({ stampShape: 'circle' })">원</button>
        <button type="button" class="rb-chip" :class="{ active: stampShape === 'bar' }" @click="emitParams({ stampShape: 'bar' })">띠</button>
        <button type="button" class="rb-chip" :class="{ active: stampShape === 'rect' }" @click="emitParams({ stampShape: 'rect' })">사각</button>
      </div>
      <div class="rb-slider compact">
        <span class="rb-label">간격</span>
        <input type="range" v-motif-range min="5" max="200" v-model.number="stampSpacing" class="rb-range" />
        <span class="rb-val">{{ stampSpacing }}</span>
      </div>
      <template v-if="stampShape === 'bar'">
        <div class="rb-slider compact">
          <span class="rb-label">폭</span>
          <input type="range" v-motif-range min="5" max="200" v-model.number="barW" class="rb-range" />
          <span class="rb-val">{{ barW }}</span>
        </div>
        <div class="rb-slider compact">
          <span class="rb-label">높이</span>
          <input type="range" v-motif-range min="3" max="100" v-model.number="barH" class="rb-range" />
          <span class="rb-val">{{ barH }}</span>
        </div>
      </template>
    </template>

    <!-- 지우개 옵션 -->
    <template v-if="tool === 'eraser'">
      <span class="rb-sep" />
      <div class="rb-seg">
        <button type="button" class="rb-chip" :class="{ active: !eraserRestore }" @click="emit('eraser-restore-changed', false)">마스크</button>
        <button type="button" class="rb-chip restore" :class="{ active: eraserRestore }" @click="emit('eraser-restore-changed', true)">모자이크 복원</button>
      </div>
      <div v-if="!eraserRestore" class="rb-seg">
        <button type="button" class="rb-chip" :class="{ active: eraserMode === 'brush' }" @click="emit('eraser-mode-changed', 'brush')">브러시</button>
        <button type="button" class="rb-chip" :class="{ active: eraserMode === 'box' }" @click="emit('eraser-mode-changed', 'box')">사각</button>
        <button type="button" class="rb-chip" :class="{ active: eraserMode === 'lasso' }" @click="emit('eraser-mode-changed', 'lasso')">올가미</button>
      </div>
    </template>

    <!-- 마스크 전역 유틸: 반전 · 확장/축소 · 경계 페더 · 해제 -->
    <span class="rb-sep" />
    <div class="rb-utils">
      <button type="button" class="rb-chip" title="선택 영역 반전 (배경만 선택)" @click="emit('invert-mask')">반전</button>
      <button type="button" class="rb-chip" :disabled="!hasSelection" title="마스크 4px 축소" @click="emit('morph-mask', -4)">−4px</button>
      <button type="button" class="rb-chip" :disabled="!hasSelection" title="마스크 4px 확장" @click="emit('morph-mask', 4)">+4px</button>
      <div class="rb-slider compact" title="색보정·효과 적용 시 마스크 경계 부드럽게 (Feather)">
        <span class="rb-label">페더</span>
        <input type="range" v-motif-range min="0" max="32" v-model.number="featherVal" class="rb-range" />
        <span class="rb-val">{{ featherVal }}px</span>
      </div>
      <button v-if="hasSelection" type="button" class="rb-chip subtle" title="선택 해제 (ESC)" @click="emit('clear-mask')">해제</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { vMotifRange } from '../../theme/controls/motifRange'
import { computed } from 'vue'
import { toolById } from '../../utils/editorTools'

interface MaskToolParams {
  toolSize: number; stampSpacing: number; stampShape: string; barW: number; barH: number
}

const props = withDefaults(defineProps<{
  tool?: string
  toolSize?: number
  stampSpacing?: number
  stampShape?: string
  barW?: number
  barH?: number
  eraserMode?: string
  eraserRestore?: boolean
  magnetic?: boolean
  hasSelection?: boolean
  feather?: number
}>(), {
  tool: 'box', toolSize: 20, stampSpacing: 30, stampShape: 'circle', barW: 40, barH: 15,
  eraserMode: 'brush', eraserRestore: false, magnetic: false, hasSelection: false, feather: 0,
})

const emit = defineEmits<{
  'params-changed': [payload: Partial<MaskToolParams>]
  'eraser-mode-changed': [mode: string]
  'eraser-restore-changed': [val: boolean]
  'magnetic-changed': [val: boolean]
  'invert-mask': []
  'morph-mask': [deltaPx: number]
  'feather-changed': [val: number]
  'clear-mask': []
}>()

const toolLabel = computed(() => toolById(props.tool)?.label ?? '도구')
const toolKey = computed(() => toolById(props.tool)?.shortcut ?? '')

function emitParams(patch: Partial<MaskToolParams>) {
  emit('params-changed', patch)
}

function field<K extends keyof MaskToolParams>(key: K) {
  return computed({
    get: () => props[key] as MaskToolParams[K],
    set: (value: MaskToolParams[K]) => emitParams({ [key]: value } as Partial<MaskToolParams>),
  })
}
const toolSize = field('toolSize')
const stampSpacing = field('stampSpacing')
const barW = field('barW')
const barH = field('barH')
const featherVal = computed({
  get: () => props.feather,
  set: (v: number) => emit('feather-changed', v),
})
</script>

<style scoped>
.tool-ribbon {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 10px;
  min-height: 44px;
  padding: 6px 14px;
  background: color-mix(in srgb, var(--bg-secondary) 90%, transparent);
  border-bottom: 1px solid var(--border);
  flex-shrink: 0;
}
.rb-badge { display: flex; align-items: center; gap: 6px; }
.rb-title { font-size: var(--fs-body); font-weight: var(--fw-bold); color: var(--text-primary); white-space: nowrap; }
.rb-key {
  min-width: 20px; padding: 1px 6px; border-radius: 4px;
  background: var(--bg-button); border: 1px solid var(--border-strong);
  color: var(--accent); font-size: var(--fs-label); font-weight: var(--fw-bold);
  text-align: center; font-family: 'Consolas', monospace;
}
.rb-sep { width: 1px; height: 20px; background: var(--rule); flex-shrink: 0; }
.rb-slider { display: flex; align-items: center; gap: 7px; }
.rb-label { font-size: var(--fs-label); font-weight: var(--fw-medium); color: var(--text-secondary); white-space: nowrap; }
.rb-range { width: 92px; height: 4px; accent-color: var(--accent); cursor: pointer; }
.rb-slider.compact .rb-range { width: 68px; }
.rb-val {
  min-width: 34px; text-align: right; font-size: var(--fs-label); font-weight: var(--fw-bold);
  color: var(--text-primary); font-family: 'Consolas', monospace; font-variant-numeric: tabular-nums;
}
.rb-seg, .rb-utils { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
.rb-chip {
  height: 28px; padding: 0 9px; border-radius: 6px;
  background: var(--bg-button); border: 1px solid var(--border);
  color: var(--text-secondary); font-size: var(--fs-label); font-weight: var(--fw-bold);
  cursor: pointer; display: inline-flex; align-items: center; gap: 4px; white-space: nowrap;
}
.rb-chip:hover:not(:disabled) { background: var(--bg-button-hover); border-color: var(--edge); color: var(--text-primary); }
.rb-chip.active { background: var(--accent-dim); border-color: var(--accent); color: var(--accent); }
.rb-chip.magnet.active { background: color-mix(in srgb, var(--state-info-fg) 15%, transparent); border-color: var(--state-info-fg); color: var(--state-info-fg); }
.rb-chip.restore.active { background: color-mix(in srgb, var(--state-warn-fg) 15%, transparent); border-color: var(--state-warn-fg); color: var(--state-warn-fg); }
.rb-chip.subtle { background: transparent; color: var(--text-muted); }
.rb-chip:disabled { opacity: 0.4; cursor: not-allowed; }
</style>
