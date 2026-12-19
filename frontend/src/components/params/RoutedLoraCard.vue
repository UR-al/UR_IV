<template>
  <details id="sec-routed-lora" class="ext-card routed-card" :open="routed.on || routed.files.length > 0">
    <summary class="ext-title routed-head">
      <span class="routed-title-group">
        <span>Routed LoRA</span>
        <span v-if="statusBadge" class="routed-badge" :class="{ active: routed.on && plans.length > 0 }">
          {{ statusBadge }}
        </span>
      </span>
      <span class="routed-toggle-wrap" @click.stop>
        <ToggleSwitch v-model="routed.on" size="sm" />
      </span>
    </summary>

    <div v-if="!isAnima" class="routed-note warn">
      Anima 모델/작업공간에서만 적용됩니다.
    </div>

    <div v-if="routed.files.length === 0" class="routed-empty">
      Routed LoKr 파일을 추가해 작가·시대별 expert 강도를 조절하세요.
    </div>

    <div v-for="(file, fi) in routed.files" :key="file.name" class="routed-file" :class="{ dimmed: !routed.on || !file.on }">
      <div class="routed-file-head">
        <label class="routed-check"><input type="checkbox" v-model="file.on" /></label>
        <div class="routed-file-name" :title="file.name">{{ shortFileName(file.name) }}</div>
        <input
          type="range" v-motif-range min="0" max="2" step="0.05"
          v-model.number="file.strength"
          class="routed-slider file-slider"
          title="파일 전체 강도 (0~2)"
        />
        <input
          type="number" min="0" max="2" step="0.05"
          v-model.number="file.strength"
          class="routed-num"
          title="파일 강도 직접 입력"
        />
        <button type="button" class="routed-icon-btn" @click="refreshFileMeta(fi)" title="헤더 메타데이터 다시 읽기">↻</button>
        <button type="button" class="routed-icon-btn danger" @click="removeFile(fi)" title="제거" aria-label="제거">
          <Icon name="close" />
        </button>
      </div>

      <div v-if="skippedParents.has(file.meta.run)" class="routed-file-note warn">
        하위 병합 파일에 이미 포함되어 생성 시 건너뜁니다.
      </div>
      <div v-else-if="planNoteFor(file.name)" class="routed-file-note">
        {{ planNoteFor(file.name) }}
      </div>

      <div v-if="file.meta.triggers.length === 0" class="routed-file-note warn">
        Expert 정보를 찾지 못했습니다.
        <button type="button" class="routed-link-btn" @click="refreshFileMeta(fi)">다시 확인</button>
      </div>

      <div v-else class="routed-artists">
        <div
          v-for="(trigger, ti) in visibleTriggers(file, fi)"
          :key="trigger"
          class="routed-artist-row"
          :class="{ on: (file.artists[trigger] || 0) > 0 }"
        >
          <label class="routed-artist-label">
            <input
              type="checkbox"
              :checked="(file.artists[trigger] || 0) > 0"
              @change="toggleArtist(fi, trigger, ($event.target as HTMLInputElement).checked)"
            />
            <span class="routed-artist-title" :title="trigger">{{ file.meta.labels[ti] || trigger }}</span>
            <span v-if="file.meta.labels[ti] && file.meta.labels[ti] !== trigger" class="routed-artist-trig">{{ trigger }}</span>
          </label>
          <input
            type="range" v-motif-range min="0" max="2" step="0.05"
            :value="file.artists[trigger] || 0"
            @input="setArtistWeight(fi, trigger, parseFloat(($event.target as HTMLInputElement).value))"
            class="routed-slider artist-slider"
          />
          <input
            type="number" min="0" max="2" step="0.05"
            :value="file.artists[trigger] || 0"
            @change="setArtistWeight(fi, trigger, parseFloat(($event.target as HTMLInputElement).value) || 0)"
            class="routed-num"
          />
        </div>

        <button
          v-if="file.meta.triggers.length > FOLD_LIMIT"
          type="button"
          class="routed-fold-btn"
          @click="toggleExpandFile(file.name)"
        >
          {{ expandedFiles[file.name] ? '접기' : `외 ${file.meta.triggers.length - FOLD_LIMIT}명 더 보기` }}
        </button>

        <details class="routed-adv">
          <summary>고급 · 공통(shared)</summary>
          <div class="routed-adv-row">
            <select
              class="routed-sel"
              :value="file.shared === 'auto' ? 'auto' : 'manual'"
              @change="onSharedModeChange(fi, ($event.target as HTMLSelectElement).value)"
            >
              <option value="auto">자동 (1.0)</option>
              <option value="manual">직접 입력</option>
            </select>
            <template v-if="file.shared !== 'auto'">
              <input
                type="range" v-motif-range min="0" max="2" step="0.05"
                :value="file.shared"
                @input="file.shared = parseFloat(($event.target as HTMLInputElement).value)"
                class="routed-slider artist-slider"
              />
              <input
                type="number" min="0" max="2" step="0.05"
                :value="file.shared"
                @change="file.shared = Math.max(0, Math.min(2, parseFloat(($event.target as HTMLInputElement).value) || 0))"
                class="routed-num"
              />
            </template>
          </div>
        </details>
      </div>
    </div>

    <details v-if="routed.files.length > 0" class="routed-adv global">
      <summary>전역 고급 · 정규화(L2 cap{{ routed.cap === 'auto' ? ` ≤ ${formatG(routed.limit, 3)}` : ' 끔' }})</summary>
      <div class="routed-adv-row">
        <span class="routed-adv-label">자동 정규화</span>
        <select v-model="routed.cap" class="routed-sel">
          <option value="auto">자동 (넘치면 상한까지 줄임)</option>
          <option value="off">끄기 (원본 가중치 그대로)</option>
        </select>
      </div>
      <div v-if="routed.cap === 'auto'" class="routed-limit-wrap">
        <div class="routed-adv-row">
          <span class="routed-adv-label">상한</span>
          <input
            type="range" v-motif-range
            :min="ROUTED_LIMIT_MIN"
            :max="ROUTED_LIMIT_MAX"
            step="0.05"
            v-model.number="routed.limit"
            class="routed-slider routed-limit-slider"
          />
          <input
            type="number"
            :min="ROUTED_LIMIT_MIN"
            :max="ROUTED_LIMIT_MAX"
            step="0.05"
            v-model.number="routed.limit"
            class="routed-num"
            @change="clampLimit"
          />
        </div>
        <div class="routed-limit-presets">
          <button
            v-for="preset in ROUTED_LIMIT_PRESETS"
            :key="preset"
            type="button"
            class="routed-preset-chip"
            :class="{ active: Math.abs(routed.limit - preset) < 0.001 }"
            @click="routed.limit = preset"
          >{{ preset.toFixed(1) }}</button>
        </div>
      </div>
    </details>

    <div v-if="routed.on && isAnima && summaryLines.length > 0" class="routed-summary">
      <div class="routed-summary-title">실제 적용</div>
      <div v-for="line in summaryLines" :key="line.name" class="routed-summary-line">
        <span class="routed-sum-file">{{ line.shortName }}</span>
        <span class="routed-sum-vals">
          ×{{ formatG(line.strength, 3) }} ·
          <template v-for="(a, ai) in line.artists" :key="a.trigger">
            <template v-if="ai > 0">, </template>{{ a.label }} {{ formatG(a.coef, 3) }}
          </template>
          <template v-if="line.artists.length > 0"> · </template>공통 {{ formatG(line.shared, 3) }}
        </span>
      </div>
    </div>

    <div class="routed-actions">
      <button
        type="button"
        class="ext-add-btn routed-add-btn"
        :disabled="routed.files.length >= MAX_ROUTED_FILES"
        @click="togglePicker"
      >
        {{ pickerOpen ? '목록 닫기' : '+ routed 파일 추가' }}
      </button>
      <button
        v-if="hasStackEntries"
        type="button"
        class="routed-tool-btn"
        :disabled="importingFromStack"
        title="현재 LoRA 스택에 들어 있는 Routed LoRA 파일을 자동으로 가져옵니다"
        @click="importFromLoraStack"
      >
        {{ importingFromStack ? '확인 중…' : '스택에서 가져오기' }}
      </button>
    </div>

    <div v-if="pickerOpen" class="routed-picker">
      <div class="routed-picker-head">
        <input v-model="pickerQuery" class="routed-picker-search" placeholder="Routed LoRA 검색..." />
        <button type="button" class="routed-tool-btn" :disabled="loadingList" @click="loadAvailableRouted">
          {{ loadingList ? '…' : '새로고침' }}
        </button>
      </div>
      <div v-if="loadingList" class="routed-picker-msg">Routed LoRA 헤더 스캔 중…</div>
      <div v-else-if="listError" class="routed-picker-msg warn">{{ listError }}</div>
      <div v-else-if="filteredPicker.length === 0" class="routed-picker-msg">
        {{ availableRouted.length ? '검색 결과 없음' : '디스크에서 Routed LoRA(.safetensors)를 찾지 못했습니다.' }}
      </div>
      <div v-else class="routed-picker-list">
        <button
          v-for="item in filteredPicker"
          :key="item.name"
          type="button"
          class="routed-picker-item"
          @click="pickFile(item)"
        >
          <div class="routed-picker-main">
            <span class="routed-picker-name" :title="item.name">{{ shortFileName(item.name) }}</span>
            <span class="routed-picker-meta">
              {{ item.triggers.length }}명<template v-if="item.axis"> · {{ item.axis }}</template>
            </span>
          </div>
          <div class="routed-picker-trigs">{{ item.triggers.slice(0, 6).join(', ') }}</div>
        </button>
      </div>
    </div>
  </details>
</template>

<script setup lang="ts">
import { vMotifRange } from '../../theme/controls/motifRange'
import { computed, reactive, ref, type PropType } from 'vue'
import ToggleSwitch from '../ToggleSwitch.vue'
import type { useRoutedLora, RoutedLoraListItem } from '../../composables/useRoutedLora'
import {
  MAX_ROUTED_FILES,
  ROUTED_LIMIT_MAX,
  ROUTED_LIMIT_MIN,
  ROUTED_LIMIT_PRESETS,
  formatG,
  routedPlan,
  routedSummary,
  shortFileName,
  skippedParentRuns,
  type RoutedLoraFile,
} from '../../utils/routedLoraPlan'

const FOLD_LIMIT = 8

const props = defineProps({
  routedApi: { type: Object as PropType<ReturnType<typeof useRoutedLora>>, required: true },
  isAnima: { type: Boolean, default: true },
  hasStackEntries: { type: Boolean, default: false },
})

const {
  routed,
  availableRouted,
  loadingList,
  listError,
  importingFromStack,
  loadAvailableRouted,
  addFileFromMeta,
  refreshFileMeta,
  removeFile,
  toggleArtist,
  setArtistWeight,
  importFromLoraStack,
} = props.routedApi

const pickerOpen = ref(false)
const pickerQuery = ref('')
const expandedFiles = reactive<Record<string, boolean>>({})

const plans = computed(() => routedPlan(routed, props.isAnima))
const summaryLines = computed(() => routedSummary(plans.value))
const skippedParents = computed(() => skippedParentRuns(routed, props.isAnima))

const statusBadge = computed(() => {
  if (!routed.on) return routed.files.length ? 'OFF' : ''
  if (!props.isAnima) return 'Anima 전용'
  if (plans.value.length === 0) return '대기'
  const totalArtists = plans.value.reduce((acc, p) => acc + p.coefs.length, 0)
  return `${plans.value.length}파일 · ${totalArtists}명`
})

const filteredPicker = computed(() => {
  const q = pickerQuery.value.trim().toLowerCase()
  if (!q) return availableRouted.value
  return availableRouted.value.filter(item =>
    [item.name, item.label, item.axis, ...item.triggers, ...item.labels]
      .some(v => String(v || '').toLowerCase().includes(q)),
  )
})

function visibleTriggers(file: RoutedLoraFile, _fi: number): string[] {
  if (expandedFiles[file.name] || file.meta.triggers.length <= FOLD_LIMIT) {
    return file.meta.triggers
  }
  return file.meta.triggers.slice(0, FOLD_LIMIT)
}

function toggleExpandFile(name: string) {
  expandedFiles[name] = !expandedFiles[name]
}

function planNoteFor(name: string): string {
  const found = plans.value.find(p => p.name === name)
  return found?.note || ''
}

function onSharedModeChange(fi: number, mode: string) {
  const file = routed.files[fi]
  if (!file) return
  file.shared = mode === 'manual' ? 1.0 : 'auto'
}

function clampLimit() {
  const n = Number(routed.limit)
  if (!Number.isFinite(n)) {
    routed.limit = 1.0
    return
  }
  routed.limit = Math.round(Math.max(ROUTED_LIMIT_MIN, Math.min(ROUTED_LIMIT_MAX, n)) * 100) / 100
}

function togglePicker() {
  pickerOpen.value = !pickerOpen.value
  if (pickerOpen.value && availableRouted.value.length === 0 && !loadingList.value) {
    loadAvailableRouted()
  }
}

function pickFile(item: RoutedLoraListItem) {
  addFileFromMeta(item.name, item)
  pickerOpen.value = false
}
</script>

<style scoped>
.routed-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; cursor: pointer; }
.routed-title-group { display: inline-flex; align-items: center; gap: 6px; min-width: 0; }
.routed-badge {
  font-size: 10px; font-weight: var(--fw-bold); padding: 1px 6px; border-radius: 999px;
  background: var(--bg-button); color: var(--text-muted); border: 1px solid var(--border);
}
.routed-badge.active { color: var(--accent); border-color: color-mix(in srgb, var(--accent) 45%, transparent); background: var(--accent-dim); }
.routed-toggle-wrap { display: inline-flex; align-items: center; }

.routed-empty { font-size: 11px; color: var(--text-muted); text-align: center; padding: 10px 6px; }
.routed-note { font-size: 11px; color: var(--text-muted); margin: 4px 0 6px; }
.routed-note.warn, .routed-file-note.warn, .routed-picker-msg.warn { color: var(--state-alert-fg); }

.routed-file {
  background: var(--bg-button); border: 1px solid var(--border); border-radius: 6px;
  padding: 6px 8px; margin-bottom: 6px;
}
.routed-file.dimmed { opacity: 0.55; }
.routed-file-head { display: flex; align-items: center; gap: 5px; }
.routed-check input { accent-color: var(--accent); }
.routed-file-name { flex: 1; min-width: 0; font-size: 11px; font-weight: var(--fw-bold); color: var(--text-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.routed-slider { accent-color: var(--accent); }
.file-slider { width: 54px; }
.artist-slider { width: 52px; }
.routed-num {
  width: 44px; flex-shrink: 0; background: var(--bg-input); border: 1px solid var(--border);
  border-radius: 4px; padding: 2px 3px; color: var(--accent); font-size: 10px; text-align: center; font-family: monospace;
}
.routed-icon-btn { background: none; border: none; color: var(--text-muted); cursor: pointer; font-size: 12px; padding: 0 2px; }
.routed-icon-btn:hover { color: var(--accent); }
.routed-icon-btn.danger { color: var(--state-alert-fg); }

.routed-file-note { font-size: 10px; color: var(--text-muted); margin: 4px 0 2px; }
.routed-link-btn { background: none; border: none; color: var(--accent); cursor: pointer; text-decoration: underline; font-size: 10px; margin-left: 4px; }

.routed-artists { margin-top: 6px; display: flex; flex-direction: column; gap: 3px; }
.routed-artist-row {
  display: flex; align-items: center; gap: 5px; padding: 2px 4px; border-radius: 4px;
  background: color-mix(in srgb, var(--bg-input) 55%, transparent);
}
.routed-artist-row.on { background: color-mix(in srgb, var(--accent) 12%, transparent); }
.routed-artist-label { display: flex; align-items: center; gap: 4px; flex: 1; min-width: 0; cursor: pointer; font-size: 11px; }
.routed-artist-label input { accent-color: var(--accent); flex-shrink: 0; }
.routed-artist-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-primary); }
.routed-artist-trig { font-size: 10px; color: var(--text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.routed-fold-btn {
  align-self: flex-start; margin-top: 2px; background: none; border: none; color: var(--accent);
  font-size: 10px; cursor: pointer; padding: 2px 4px;
}

.routed-adv { margin-top: 4px; font-size: 10px; color: var(--text-muted); }
.routed-adv summary { cursor: pointer; user-select: none; }
.routed-adv.global { margin: 4px 0 6px; }
.routed-adv-row { display: flex; align-items: center; gap: 6px; margin-top: 4px; }
.routed-adv-label { font-size: 10px; color: var(--text-secondary); }
.routed-sel {
  flex: 1; min-width: 0; background: var(--bg-input); border: 1px solid var(--border);
  border-radius: 4px; padding: 3px 5px; color: var(--text-primary); font-size: 10px;
}
.routed-limit-wrap { display: flex; flex-direction: column; gap: 4px; margin-top: 4px; }
.routed-limit-slider { flex: 1; min-width: 0; }
.routed-limit-presets { display: flex; gap: 4px; padding-left: 34px; }
.routed-preset-chip {
  flex: 1; padding: 2px 4px; font-size: 10px; font-family: monospace;
  background: var(--bg-button); border: 1px solid var(--border); border-radius: 4px;
  color: var(--text-muted); cursor: pointer;
}
.routed-preset-chip:hover { color: var(--accent); border-color: var(--accent); }
.routed-preset-chip.active { background: var(--accent-dim); border-color: var(--accent); color: var(--accent); font-weight: var(--fw-bold); }

.routed-summary {
  margin: 6px 0; padding: 6px 8px; border-radius: 6px;
  background: color-mix(in srgb, var(--accent) 8%, var(--bg-input));
  border: 1px solid color-mix(in srgb, var(--accent) 28%, var(--border));
}
.routed-summary-title { font-size: 10px; font-weight: var(--fw-bold); color: var(--accent); margin-bottom: 3px; }
.routed-summary-line { font-size: 10px; line-height: 1.45; color: var(--text-primary); word-break: break-word; }
.routed-sum-file { font-weight: var(--fw-bold); margin-right: 4px; }
.routed-sum-vals { color: var(--text-secondary); }

.routed-actions { display: flex; gap: 6px; margin-top: 4px; }
.routed-add-btn { flex: 1; margin-top: 0; }
.ext-add-btn {
  padding: 7px 8px; background: var(--bg-button); border: 1px dashed var(--border); border-radius: 6px;
  color: var(--text-secondary); font-size: var(--fs-label); font-weight: var(--fw-bold); cursor: pointer;
}
.ext-add-btn:disabled { opacity: 0.45; cursor: not-allowed; }
.routed-tool-btn {
  background: var(--bg-button); border: 1px solid var(--border); border-radius: 5px;
  color: var(--text-secondary); font-size: 10px; font-weight: var(--fw-bold); padding: 4px 8px; cursor: pointer; flex-shrink: 0;
}
.routed-tool-btn:hover:not(:disabled) { color: var(--accent); border-color: var(--accent); }
.routed-tool-btn:disabled { opacity: 0.45; cursor: not-allowed; }

.routed-picker {
  margin-top: 6px; padding: 6px; border-radius: 6px;
  background: var(--bg-input); border: 1px solid var(--border);
}
.routed-picker-head { display: flex; gap: 4px; margin-bottom: 6px; }
.routed-picker-search {
  flex: 1; min-width: 0; background: var(--bg-button); border: 1px solid var(--border);
  border-radius: 4px; padding: 4px 6px; color: var(--text-primary); font-size: 11px;
}
.routed-picker-msg { font-size: 11px; color: var(--text-muted); text-align: center; padding: 8px 4px; }
.routed-picker-list { display: flex; flex-direction: column; gap: 4px; max-height: 200px; overflow-y: auto; }
.routed-picker-item {
  text-align: left; padding: 5px 7px; border-radius: 5px; cursor: pointer;
  background: var(--bg-button); border: 1px solid transparent; color: var(--text-primary);
}
.routed-picker-item:hover { border-color: var(--accent); }
.routed-picker-main { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.routed-picker-name { font-size: 11px; font-weight: var(--fw-bold); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.routed-picker-meta { font-size: 10px; color: var(--accent); flex-shrink: 0; }
.routed-picker-trigs { font-size: 10px; color: var(--text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-top: 2px; }
</style>
