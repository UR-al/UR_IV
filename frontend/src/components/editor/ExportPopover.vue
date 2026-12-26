<template>
  <div class="export-popover" role="dialog" aria-label="내보내기 옵션" @pointerdown.stop>
    <div class="ep-head">
      <span class="ep-title">공유 · 내보내기 설정</span>
      <button type="button" class="ep-close" aria-label="닫기" @click="$emit('close')">×</button>
    </div>

    <div class="ep-field">
      <span class="ep-label">파일 형식</span>
      <div class="ep-fmt-grid">
        <button
          v-for="f in FORMATS"
          :key="f.id"
          type="button"
          class="ep-fmt-btn"
          :class="{ active: format === f.id }"
          @click="format = f.id"
        >{{ f.label }}</button>
      </div>
    </div>

    <div v-if="format !== 'PNG'" class="ep-field">
      <div class="ep-row">
        <span class="ep-label">압축 품질</span>
        <span class="ep-val">{{ quality }}%</span>
      </div>
      <input type="range" v-motif-range min="50" max="100" v-model.number="quality" class="ep-range" />
    </div>

    <label class="ep-check">
      <input type="checkbox" v-model="stripMetadata" />
      <span>프롬프트 · EXIF 메타데이터 제거 (외부 공유용)</span>
    </label>

    <div class="ep-estimate">
      <span>예상 용량</span>
      <strong class="ep-size">{{ estimateLabel }}</strong>
    </div>

    <div class="ep-actions">
      <button type="button" class="ep-btn primary" @click="doExport(false)">사본 저장</button>
      <button type="button" class="ep-btn" v-host-dialog="'editor_save_as'" @click="doExport(true)">다른 이름으로…</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { vMotifRange } from '../../theme/controls/motifRange'
import { computed, ref, watch } from 'vue'
import { vHostDialog } from '../../utils/hostDialogs'

export interface ExportOptions {
  format: 'PNG' | 'JPEG' | 'WEBP'
  quality: number
  stripMetadata: boolean
  saveAs: boolean
}

const FORMATS: ReadonlyArray<{ id: 'PNG' | 'JPEG' | 'WEBP'; label: string }> = [
  { id: 'PNG', label: 'PNG (무손실)' },
  { id: 'JPEG', label: 'JPEG' },
  { id: 'WEBP', label: 'WebP' },
]

const props = withDefaults(defineProps<{
  estimatedBytes?: number | null
  estimating?: boolean
}>(), {
  estimatedBytes: null,
  estimating: false,
})

const emit = defineEmits<{
  close: []
  'request-estimate': [opts: Omit<ExportOptions, 'saveAs'>]
  export: [opts: ExportOptions]
}>()

const format = ref<'PNG' | 'JPEG' | 'WEBP'>('WEBP')
const quality = ref(90)
const stripMetadata = ref(true)

const estimateLabel = computed(() => {
  if (props.estimating) return '계산 중…'
  const b = props.estimatedBytes
  if (typeof b !== 'number' || b <= 0) return '—'
  if (b < 1024) return `${b} B`
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`
  return `${(b / 1024 / 1024).toFixed(2)} MB`
})

watch([format, quality, stripMetadata], () => {
  emit('request-estimate', { format: format.value, quality: quality.value, stripMetadata: stripMetadata.value })
}, { immediate: true })

function doExport(saveAs: boolean) {
  emit('export', { format: format.value, quality: quality.value, stripMetadata: stripMetadata.value, saveAs })
}
</script>

<style scoped>
.export-popover {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  width: 292px;
  z-index: 40;
  padding: 14px;
  border-radius: 12px;
  background: var(--bg-card);
  border: 1px solid var(--border-strong);
  box-shadow: 0 18px 42px rgba(0, 0, 0, 0.36);
  display: flex;
  flex-direction: column;
  gap: 12px;
  color: var(--text-primary);
}
.ep-head { display: flex; align-items: center; justify-content: space-between; }
.ep-title { font-size: var(--fs-body); font-weight: var(--fw-bold); }
.ep-close {
  width: 24px; height: 24px; border-radius: 6px; border: none;
  background: transparent; color: var(--text-muted); font-size: 16px; cursor: pointer;
}
.ep-close:hover { background: var(--bg-button); color: var(--text-primary); }
.ep-field { display: flex; flex-direction: column; gap: 6px; }
.ep-row { display: flex; justify-content: space-between; align-items: center; }
.ep-label { font-size: var(--fs-label); font-weight: var(--fw-medium); color: var(--text-secondary); }
.ep-val { font-size: var(--fs-label); font-weight: var(--fw-bold); font-family: 'Consolas', monospace; }
.ep-fmt-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
.ep-fmt-btn {
  height: 32px; border-radius: 7px; border: 1px solid var(--border);
  background: var(--bg-button); color: var(--text-secondary);
  font-size: var(--fs-label); font-weight: var(--fw-bold); cursor: pointer;
}
.ep-fmt-btn.active { background: var(--accent-dim); border-color: var(--accent); color: var(--accent); }
.ep-range { width: 100%; accent-color: var(--accent); }
.ep-check {
  display: flex; align-items: center; gap: 7px;
  font-size: var(--fs-label); color: var(--text-secondary); cursor: pointer;
}
.ep-check input { accent-color: var(--accent); }
.ep-estimate {
  display: flex; justify-content: space-between; align-items: center;
  padding: 8px 10px; border-radius: 8px;
  background: var(--bg-secondary); border: 1px solid var(--border);
  font-size: var(--fs-label); color: var(--text-secondary);
}
.ep-size { color: var(--accent); font-family: 'Consolas', monospace; font-size: var(--fs-meta); }
.ep-actions { display: flex; gap: 6px; }
.ep-btn {
  flex: 1; height: 34px; border-radius: 7px; border: 1px solid var(--border);
  background: var(--bg-button); color: var(--text-primary);
  font-size: var(--fs-meta); font-weight: var(--fw-bold); cursor: pointer;
}
.ep-btn.primary { background: var(--accent-fill); color: var(--on-accent); border: none; }
.ep-btn.primary:hover { background: var(--accent-fill-hover); }
.ep-btn:hover:not(.primary) { background: var(--bg-button-hover); border-color: var(--edge); }
</style>
