<template>
  <div class="editor-panel layers-panel">
    <div class="lp-top-actions">
      <button type="button" class="action-btn primary" :disabled="layers.length >= 5" @click="emit('add-layer')">
        + 새 레이어 ({{ layers.length }}/5)
      </button>
      <button type="button" class="action-btn" :disabled="!activeLayer || layers.length >= 5" @click="emit('duplicate-layer', activeLayerId)">
        복제
      </button>
    </div>

    <!-- 레이어 스택 (위쪽 레이어가 먼저 표시됨) -->
    <div class="layer-list" role="listbox" aria-label="드로잉 레이어 목록">
      <div
        v-for="layer in reversedLayers"
        :key="layer.id"
        class="layer-item"
        :class="{ active: layer.id === activeLayerId, hidden: !layer.visible }"
        @click="emit('select-layer', layer.id)"
      >
        <button
          type="button"
          class="eye-btn"
          :title="layer.visible ? '레이어 숨기기' : '레이어 보이기'"
          @click.stop="emit('toggle-visible', layer.id, !layer.visible)"
        >
          {{ layer.visible ? '●' : '○' }}
        </button>
        <div class="layer-meta">
          <span class="layer-name">{{ layer.name }}</span>
          <span class="layer-sub">{{ blendLabel(layer.blendMode) }} · {{ layer.opacity }}%</span>
        </div>
        <div class="layer-move">
          <button type="button" class="icon-mini" title="위로" @click.stop="emit('move-layer', layer.id, 1)">↑</button>
          <button type="button" class="icon-mini" title="아래로" @click.stop="emit('move-layer', layer.id, -1)">↓</button>
          <button type="button" class="icon-mini danger" title="레이어 삭제/비우기" @click.stop="emit('remove-layer', layer.id)">×</button>
        </div>
      </div>
    </div>

    <!-- 선택된 레이어 속성 -->
    <div v-if="activeLayer" class="glass-box">
      <div class="sub-label">선택 레이어: {{ activeLayer.name }}</div>
      <div class="ed-slider">
        <div class="ed-slider-head">
          <span>레이어 불투명도</span>
          <span class="ed-slider-val">{{ activeLayer.opacity }}%</span>
        </div>
        <input
          type="range" v-motif-range min="0" max="100"
          :value="activeLayer.opacity"
          class="modern-slider"
          @input="emit('set-opacity', activeLayer.id, Number(($event.target as HTMLInputElement).value))"
        />
      </div>
      <div class="control-group">
        <label>블렌드 모드</label>
        <div class="chip-grid-3">
          <button
            v-for="m in LAYER_BLEND_MODES"
            :key="m.id"
            type="button"
            class="chip-btn"
            :class="{ active: activeLayer.blendMode === m.id }"
            @click="emit('set-blend-mode', activeLayer.id, m.id)"
          >{{ m.label }}</button>
        </div>
      </div>
      <button
        v-if="canMergeDown"
        type="button"
        class="secondary-btn"
        @click="emit('merge-down', activeLayer.id)"
      >아래 레이어와 합치기</button>
    </div>

    <!-- 전체 합성 및 병합 -->
    <div class="glass-box">
      <div class="ed-slider">
        <div class="ed-slider-head">
          <span>전체 드로잉 표시 강도</span>
          <span class="ed-slider-val">{{ masterOpacity }}%</span>
        </div>
        <input
          type="range" v-motif-range min="0" max="100"
          :value="masterOpacity"
          class="modern-slider"
          @input="emit('master-opacity-changed', Number(($event.target as HTMLInputElement).value))"
        />
      </div>
      <div class="btn-row">
        <button type="button" class="action-btn" @click="emit('undo-stroke')">획 되돌리기</button>
        <button type="button" class="action-btn" @click="emit('clear-all')">전체 비우기</button>
      </div>
      <button type="button" class="main-apply-btn" @click="emit('flatten-all')">
        이미지에 병합 (Flatten)
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { vMotifRange } from '../../theme/controls/motifRange'
import { computed } from 'vue'
import { LAYER_BLEND_MODES, type DrawLayerMeta, type LayerBlendMode } from '../../composables/useDrawLayer'

const props = withDefaults(defineProps<{
  layers?: DrawLayerMeta[]
  activeLayerId?: string
  masterOpacity?: number
}>(), {
  layers: () => [],
  activeLayerId: '',
  masterOpacity: 100,
})

const emit = defineEmits<{
  'add-layer': []
  'duplicate-layer': [id: string]
  'remove-layer': [id: string]
  'select-layer': [id: string]
  'toggle-visible': [id: string, visible: boolean]
  'set-opacity': [id: string, opacity: number]
  'set-blend-mode': [id: string, mode: LayerBlendMode]
  'move-layer': [id: string, dir: -1 | 1]
  'merge-down': [id: string]
  'master-opacity-changed': [val: number]
  'undo-stroke': []
  'clear-all': []
  'flatten-all': []
}>()

const reversedLayers = computed(() => [...props.layers].reverse())
const activeLayer = computed(() => props.layers.find((l) => l.id === props.activeLayerId) ?? props.layers[props.layers.length - 1] ?? null)
const canMergeDown = computed(() => {
  if (!activeLayer.value) return false
  return props.layers.findIndex((l) => l.id === activeLayer.value?.id) > 0
})

function blendLabel(mode: LayerBlendMode): string {
  return LAYER_BLEND_MODES.find((m) => m.id === mode)?.label ?? '일반'
}
</script>

<style scoped>
.lp-top-actions { display: flex; gap: 6px; }
.lp-top-actions .action-btn { width: auto; flex: 1; }
.layer-list { display: flex; flex-direction: column; gap: 6px; }
.layer-item {
  display: flex; align-items: center; gap: 8px;
  padding: 8px 10px; border-radius: 8px;
  background: color-mix(in srgb, var(--bg-card) 82%, transparent);
  border: 1px solid var(--border);
  cursor: pointer;
  transition: border-color 140ms ease, background 140ms ease;
}
.layer-item:hover { border-color: var(--edge); }
.layer-item.active { border-color: var(--accent); background: var(--accent-dim); }
.layer-item.hidden { opacity: 0.52; }
.eye-btn {
  width: 24px; height: 24px; border-radius: 6px; border: 1px solid var(--border);
  background: var(--bg-button); color: var(--accent); font-size: 11px; cursor: pointer;
  display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0;
}
.layer-meta { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.layer-name { font-size: var(--fs-meta); font-weight: var(--fw-bold); color: var(--text-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.layer-sub { font-size: var(--fs-label); color: var(--text-muted); }
.layer-move { display: flex; gap: 3px; }
.icon-mini {
  width: 24px; height: 24px; border-radius: 5px;
  background: var(--bg-button); border: 1px solid var(--border);
  color: var(--text-secondary); font-size: 12px; cursor: pointer;
}
.icon-mini:hover { border-color: var(--edge); color: var(--text-primary); }
.icon-mini.danger:hover { border-color: var(--state-alert-fg); color: var(--state-alert-fg); }
</style>
