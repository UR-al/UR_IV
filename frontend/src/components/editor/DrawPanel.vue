<template>
  <div class="tool-ribbon draw-ribbon" role="region" aria-label="그리기 도구 옵션">
    <div class="rb-badge">
      <span class="rb-title">{{ currentToolLabel }}</span>
      <kbd class="rb-key">{{ currentToolKey }}</kbd>
    </div>

    <!-- 색상 선택 (지우개·복원 브러시 제외) -->
    <template v-if="currentToolName !== 'draw_eraser' && currentToolName !== 'heal'">
      <span class="rb-sep" />
      <div class="rb-color-wrap">
        <button
          type="button"
          class="rb-swatch"
          :style="{ backgroundColor: currentColor }"
          title="색상 팔레트 열기/닫기"
          @click="paletteOpen = !paletteOpen"
        />
        <button type="button" class="rb-chip" title="사용자 지정 색상" @click="$emit('pick-custom-color')">색상</button>
        <div v-if="paletteOpen" class="rb-palette-pop" @pointerleave="paletteOpen = false">
          <button
            v-for="color in paletteColors"
            :key="color"
            type="button"
            class="pal-dot"
            :class="{ active: currentColor.toLowerCase() === color.toLowerCase() }"
            :style="{ backgroundColor: color }"
            @click="onPaletteClick(color)"
          />
        </div>
      </div>
    </template>

    <!-- 그라디언트 끝 색 -->
    <template v-if="currentToolName === 'gradient'">
      <span class="rb-label">→</span>
      <button
        type="button"
        class="rb-swatch small"
        :style="{ backgroundColor: gradientEndColor }"
        title="끝 색상 선택"
        @click="$emit('pick-gradient-end-color')"
      />
    </template>

    <span class="rb-sep" />

    <!-- 크기 · 경도 · 투명도 -->
    <div class="rb-slider" title="단축키 [ / ] 로 빠르게 조절">
      <span class="rb-label">{{ currentToolName === 'text_overlay' ? '글자 크기' : '크기' }}</span>
      <input type="range" v-motif-range :min="1" :max="120" v-model.number="brushSize" class="rb-range" />
      <span class="rb-val">{{ brushSize }}px</span>
    </div>

    <div v-if="currentToolName === 'pen' || currentToolName === 'draw_eraser'" class="rb-slider compact" title="100% 단단한 펜 · 낮을수록 부드러운 에어브러시">
      <span class="rb-label">경도</span>
      <input type="range" v-motif-range :min="0" :max="100" v-model.number="brushHardness" class="rb-range" />
      <span class="rb-val">{{ brushHardness }}%</span>
    </div>

    <div class="rb-slider compact">
      <span class="rb-label">투명도</span>
      <input type="range" v-motif-range :min="1" :max="100" v-model.number="brushOpacity" class="rb-range" />
      <span class="rb-val">{{ brushOpacity }}%</span>
    </div>

    <!-- 도형 채우기 토글 -->
    <button
      v-if="currentToolName === 'rect' || currentToolName === 'ellipse'"
      type="button"
      class="rb-chip"
      :class="{ active: isFilled }"
      @click="isFilled = !isFilled"
    >
      <Icon name="square" size="13" /> {{ isFilled ? '채우기 ON' : '채우기 OFF' }}
    </button>

    <!-- 텍스트 전용 옵션 (글꼴 · 외곽선 · 배경) -->
    <template v-if="currentToolName === 'text_overlay'">
      <span class="rb-sep" />
      <select class="rb-select" :value="textFont" @change="onTextFontChange" aria-label="글꼴">
        <option v-for="f in DRAW_TEXT_FONTS" :key="f" :value="f">{{ f }}</option>
      </select>
      <button type="button" class="rb-chip" :class="{ active: textStroke }" @click="textStroke = !textStroke">외곽선</button>
      <button type="button" class="rb-chip" :class="{ active: textBg }" @click="textBg = !textBg">배경 박스</button>
    </template>

    <!-- 복원 브러시 적용 -->
    <button v-if="currentToolName === 'heal'" type="button" class="rb-chip ok" @click="$emit('heal-apply')">
      복원 적용
    </button>

    <!-- 퀵 레이어 액션 -->
    <span class="rb-sep" />
    <div class="rb-utils">
      <div class="rb-slider compact" title="전체 드로잉 레이어 표시 불투명도">
        <span class="rb-label">레이어</span>
        <input type="range" v-motif-range :min="0" :max="100" v-model.number="layerOpacity" class="rb-range" />
        <span class="rb-val">{{ layerOpacity }}%</span>
      </div>
      <button type="button" class="rb-chip" title="마지막 획 되돌리기" @click="$emit('undo-stroke')">획 취소</button>
      <button type="button" class="rb-chip" title="레이어를 이미지에 병합" @click="$emit('flatten-layer')">병합</button>
      <button type="button" class="rb-chip subtle" title="드로잉 레이어 비우기" @click="$emit('clear-layer')">비우기</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { vMotifRange } from '../../theme/controls/motifRange'
import { computed, ref } from 'vue'
import { toolById } from '../../utils/editorTools'
import { DRAW_TEXT_FONTS } from '../../composables/useDrawLayer'

interface ToolParams {
  color: string
  size: number
  opacity: number
  filled: boolean
  hardness?: number
  textFont?: string
  textStroke?: boolean
  textBg?: boolean
}

const emit = defineEmits<{
  'params-changed': [params: Partial<ToolParams>]
  'pick-custom-color': []
  'pick-gradient-end-color': []
  'heal-apply': []
  'flatten-layer': []
  'undo-stroke': []
  'clear-layer': []
  'layer-opacity-changed': [value: number]
}>()

const props = withDefaults(defineProps<{
  tool?: string
  params?: ToolParams
  layerOpacity?: number
  gradientEndColor?: string
}>(), {
  tool: 'pen',
  params: () => ({ color: '#ffffff', size: 10, opacity: 1, filled: false, hardness: 100, textFont: 'Pretendard', textStroke: false, textBg: false }),
  layerOpacity: 100,
  gradientEndColor: '#000000',
})

const paletteOpen = ref(false)
const paletteColors: string[] = [
  '#000000', '#FFFFFF', '#EF4444', '#22C55E',
  '#3B82F6', '#FACC15', '#EC4899', '#06B6D4',
  '#F97316', '#8B5CF6', '#94A3B8', '#FDE68A',
]

const currentToolName = computed(() => props.tool || 'pen')
const currentToolLabel = computed(() => toolById(currentToolName.value)?.label ?? '그리기')
const currentToolKey = computed(() => toolById(currentToolName.value)?.shortcut ?? '')
const currentColor = computed(() => props.params.color)

const brushSize = computed({
  get: () => props.params.size,
  set: (size: number) => emit('params-changed', { size }),
})
const brushHardness = computed({
  get: () => props.params.hardness ?? 100,
  set: (hardness: number) => emit('params-changed', { hardness }),
})
const brushOpacity = computed({
  get: () => Math.round((props.params.opacity ?? 1) * 100),
  set: (value: number) => emit('params-changed', { opacity: value / 100 }),
})
const isFilled = computed({
  get: () => !!props.params.filled,
  set: (filled: boolean) => emit('params-changed', { filled }),
})
const textFont = computed(() => props.params.textFont || 'Pretendard')
function onTextFontChange(e: Event) {
  emit('params-changed', { textFont: (e.target as HTMLSelectElement).value })
}
const textStroke = computed({
  get: () => !!props.params.textStroke,
  set: (v: boolean) => emit('params-changed', { textStroke: v }),
})
const textBg = computed({
  get: () => !!props.params.textBg,
  set: (v: boolean) => emit('params-changed', { textBg: v }),
})
const layerOpacity = computed({
  get: () => props.layerOpacity,
  set: (value: number) => emit('layer-opacity-changed', value),
})

function onPaletteClick(color: string) {
  emit('params-changed', { color })
  paletteOpen.value = false
}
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
  position: relative;
  z-index: 6;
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
.rb-color-wrap { position: relative; display: flex; align-items: center; gap: 5px; }
.rb-swatch {
  width: 26px; height: 26px; border-radius: 6px;
  border: 2px solid var(--border-strong); cursor: pointer; padding: 0;
}
.rb-swatch.small { width: 22px; height: 22px; }
.rb-palette-pop {
  position: absolute; top: 34px; left: 0; z-index: 30;
  display: grid; grid-template-columns: repeat(6, 26px); gap: 5px;
  padding: 8px; border-radius: 9px;
  background: var(--bg-card); border: 1px solid var(--border-strong);
  box-shadow: 0 12px 28px rgba(0, 0, 0, 0.32);
}
.pal-dot {
  width: 26px; height: 26px; border-radius: 5px;
  border: 2px solid var(--border); cursor: pointer; padding: 0;
}
.pal-dot.active, .pal-dot:hover { border-color: var(--accent); transform: scale(1.08); }
.rb-slider { display: flex; align-items: center; gap: 6px; }
.rb-label { font-size: var(--fs-label); font-weight: var(--fw-medium); color: var(--text-secondary); white-space: nowrap; }
.rb-range { width: 84px; height: 4px; accent-color: var(--accent); cursor: pointer; }
.rb-slider.compact .rb-range { width: 64px; }
.rb-val {
  min-width: 34px; text-align: right; font-size: var(--fs-label); font-weight: var(--fw-bold);
  color: var(--text-primary); font-family: 'Consolas', monospace; font-variant-numeric: tabular-nums;
}
.rb-select {
  height: 28px; padding: 0 8px; border-radius: 6px;
  background: var(--bg-input); border: 1px solid var(--border);
  color: var(--text-primary); font-size: var(--fs-label);
}
.rb-utils { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
.rb-chip {
  height: 28px; padding: 0 9px; border-radius: 6px;
  background: var(--bg-button); border: 1px solid var(--border);
  color: var(--text-secondary); font-size: var(--fs-label); font-weight: var(--fw-bold);
  cursor: pointer; display: inline-flex; align-items: center; gap: 4px; white-space: nowrap;
}
.rb-chip:hover { background: var(--bg-button-hover); border-color: var(--edge); color: var(--text-primary); }
.rb-chip.active { background: var(--accent-dim); border-color: var(--accent); color: var(--accent); }
.rb-chip.ok { background: var(--state-ok); border-color: transparent; color: var(--on-accent); }
.rb-chip.subtle { background: transparent; color: var(--text-muted); }
</style>
