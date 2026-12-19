<template>
  <details id="sec-lora-mix" class="ext-card mix-card" :open="loraMix.on">
    <summary class="ext-title mix-head">
      <span class="mix-title-group">
        <span>LoRA Mix</span>
        <span v-if="statusBadge" class="mix-badge" :class="{ active: loraMix.on }">
          {{ statusBadge }}
        </span>
      </span>
      <span class="mix-toggle-wrap" @click.stop>
        <ToggleSwitch v-model="loraMix.on" size="sm" />
      </span>
    </summary>

    <div class="mix-body" :class="{ dimmed: !loraMix.on }">
      <div class="mix-row">
        <label class="mix-label">정규화 방식</label>
        <div class="mix-seg" role="radiogroup" aria-label="LoRA Mix 정규화 방식">
          <button
            type="button"
            class="mix-seg-btn"
            :class="{ active: loraMix.norm === 'l2' }"
            title="L2 노름 √(Σw²): Routed LoRA와 같은 방식. 1.0+1.0 → 0.71+0.71"
            @click="loraMix.norm = 'l2'"
          >L2 (Routed)</button>
          <button
            type="button"
            class="mix-seg-btn"
            :class="{ active: loraMix.norm === 'l1' }"
            title="L1 합 Σ|w|: 전체 합을 상한에 맞춤. 1.0+1.0 → 0.50+0.50"
            @click="loraMix.norm = 'l1'"
          >L1 (합)</button>
          <button
            type="button"
            class="mix-seg-btn"
            :class="{ active: loraMix.norm === 'off' }"
            title="상한 캡을 끄고 입력 강도 그대로 적용"
            @click="loraMix.norm = 'off'"
          >끔</button>
        </div>
      </div>

      <div v-if="loraMix.norm !== 'off'" class="mix-limit-block">
        <div class="mix-row">
          <label class="mix-label" title="그룹 전체 강도 상한 (1.0 = LoRA 하나 100% 크기, 1.5 = 더 강하게 섞기)">상한</label>
          <input
            type="range" v-motif-range
            :min="MIX_LIMIT_MIN"
            :max="MIX_LIMIT_MAX"
            step="0.05"
            v-model.number="loraMix.limit"
            class="mix-slider"
          />
          <input
            type="number"
            :min="MIX_LIMIT_MIN"
            :max="MIX_LIMIT_MAX"
            step="0.05"
            v-model.number="loraMix.limit"
            class="mix-num"
            @change="clampLimit"
          />
        </div>
        <div class="mix-presets">
          <button
            v-for="preset in MIX_LIMIT_PRESETS"
            :key="preset"
            type="button"
            class="mix-preset-chip"
            :class="{ active: Math.abs(loraMix.limit - preset) < 0.001 }"
            @click="loraMix.limit = preset"
          >{{ preset.toFixed(1) }}</button>
        </div>
      </div>

      <div class="mix-checks">
        <label
          class="mix-check"
          title="각 LoRA의 실제 가중치 변화량 ||ΔW|| (LoKr 크로네커 곱 ||w1||·||w2|| / LoRA Gram 행렬)의 기하평균으로 힘을 먼저 맞춥니다"
        >
          <input type="checkbox" v-model="loraMix.equalize" />
          <span>||ΔW|| 세기 자동 맞춤 <span class="mix-sub">(LoKr 크로네커·기하평균)</span></span>
        </label>
        <label
          class="mix-check"
          title="프롬프트의 (@작가:1.5) 강조를 텍스트 대신 LoRA 믹스 비중으로 적용합니다"
        >
          <input type="checkbox" v-model="loraMix.emphasis" />
          <span>프롬프트 강조 → 비중 <span class="mix-sub">((@트리거:w))</span></span>
        </label>
        <label
          class="mix-check"
          title="상한보다 작은 묶음도 상한까지 키워서 항상 비중으로만 작동하게 합니다"
        >
          <input type="checkbox" v-model="loraMix.fit" />
          <span>항상 상한에 맞춤 <span class="mix-sub">(fit)</span></span>
        </label>
        <label
          class="mix-check"
          title="여러 DoRA LoRA를 불러온 순서와 무관하게 W0 + Σ s·(W_f - W0)로 합칩니다 (ForgeNeoDoraInferenceMode)"
        >
          <input type="checkbox" v-model="loraMix.order_free_dora" />
          <span>다중 DoRA 순서 무관 합산 <span class="mix-sub">(order-free)</span></span>
        </label>
      </div>

      <details v-if="enabledStack.length > 0" class="mix-members" :open="loraMix.on">
        <summary>묶음 대상 · 비중 조절 ({{ includedCount }} / {{ enabledStack.length }}개)</summary>
        <label class="mix-check mix-apply-all">
          <input type="checkbox" v-model="loraMix.apply_all" />
          <span>활성 LoRA 전체 자동 묶기 (style)</span>
        </label>
        <div class="mix-member-cols">
          <span>LoRA</span>
          <span class="mix-col-r" title="위 LoRA 스택의 원래 강도 (Mix를 꺼도 그대로 유지됨)">기본</span>
          <span class="mix-col-r" title="믹스 비중 배율 (0~5, 기본 1.0). 기본 강도는 건드리지 않고 (기본 × 비중)으로 섞음">비중</span>
          <span title="ANIMA DiT 40블록 층별 역할 분리 (얼굴·구조 vs 옷·피부 표면 광택 vs 5구간 탐색)">블록 역할</span>
          <span>그룹</span>
        </div>
        <div v-for="entry in enabledStack" :key="entry.name" class="mix-member-row" :class="{ excluded: isEntryExcluded(entry) }">
          <span class="mix-member-name" :title="entry.name">{{ shortFileName(entry.name) }}</span>
          <span class="mix-member-base" title="위 LoRA 스택의 원래 강도">{{ ((Number(entry.weight) || 0) / 100).toFixed(2) }}</span>
          <input
            type="number"
            class="mix-share-num"
            :min="MIX_SHARE_MIN"
            :max="MIX_SHARE_MAX"
            step="0.05"
            :disabled="isEntryExcluded(entry)"
            :value="entryShareValue(entry)"
            title="믹스 비중 배율 (0~5, 기본 1.0). 위 스택의 기본 강도는 건드리지 않고 LoRA Mix에서만 적용"
            @change="onEntryShareChange(entry, ($event.target as HTMLInputElement).value)"
          />
          <select
            class="mix-group-sel"
            :disabled="isEntryExcluded(entry)"
            :value="entryBlockSelectValue(entry)"
            title="ANIMA 블록 층 분리: 얼굴·구조(5~19번 블록만 ON) ↔ 표면·광택(얼굴 블록 0 보호 + 표면·옷 광택만 ON)"
            @change="onEntryBlockChange(entry, ($event.target as HTMLSelectElement).value)"
          >
            <option v-for="role in LORA_MIX_BLOCK_ROLES" :key="role || 'all'" :value="role">
              {{ LORA_MIX_BLOCK_LABELS[role] || role }}
            </option>
          </select>
          <select
            class="mix-group-sel"
            :value="entryGroupSelectValue(entry)"
            @change="onEntryGroupChange(entry, ($event.target as HTMLSelectElement).value)"
          >
            <option value="">{{ loraMix.apply_all ? '자동 (style)' : '제외' }}</option>
            <option value="style">style</option>
            <option value="char">char</option>
            <option value="detail">detail</option>
            <option value="off">제외</option>
          </select>
        </div>
      </details>

      <div v-if="loraMix.on && previews.length > 0" class="mix-preview">
        <div class="mix-preview-head">
          <span>실제 적용 미리보기</span>
          <span v-if="loraMix.equalize || loraMix.emphasis" class="mix-preview-note">
            + 생성 시 {{ [loraMix.equalize ? '||ΔW||' : '', loraMix.emphasis ? '(@강조)' : ''].filter(Boolean).join('·') }} 보정
          </span>
        </div>
        <div v-for="grp in previews" :key="grp.group" class="mix-preview-group">
          <div class="mix-preview-meta">
            <strong>{{ grp.group }}</strong>
            <span v-if="loraMix.norm !== 'off'">
              {{ loraMix.norm.toUpperCase() }} {{ grp.normSize.toFixed(2) }}
              <template v-if="Math.abs(grp.factor - 1) > 0.001">→ {{ (grp.normSize * grp.factor).toFixed(2) }} (×{{ grp.factor.toFixed(2) }})</template>
            </span>
          </div>
          <div class="mix-preview-items">
            <span v-for="m in grp.members" :key="m.name" class="mix-preview-chip">
              {{ m.shortName }}<template v-if="m.block">[{{ LORA_MIX_BLOCK_LABELS[m.block] || m.block }}]</template> {{ m.written.toFixed(2) }}<template v-if="Math.abs(m.final - m.written) > 0.004">→{{ m.final.toFixed(2) }}</template>
            </span>
          </div>
        </div>
      </div>

      <div v-else-if="loraMix.on && enabledStack.length === 0" class="mix-empty">
        위 LoRA 스택에 2개 이상 LoRA를 켜면 자동으로 섞입니다.
      </div>
    </div>
  </details>
</template>

<script setup lang="ts">
import { vMotifRange } from '../../theme/controls/motifRange'
import { computed, type PropType } from 'vue'
import ToggleSwitch from '../ToggleSwitch.vue'
import type { LoraEntry } from '../../types/bridge'
import type { useLoraMix } from '../../composables/useLoraMix'
import {
  LORA_MIX_BLOCK_LABELS,
  LORA_MIX_BLOCK_ROLES,
  MIX_LIMIT_MAX,
  MIX_LIMIT_MIN,
  MIX_LIMIT_PRESETS,
  MIX_SHARE_MAX,
  MIX_SHARE_MIN,
  computeLoraMixPreview,
  effectiveMixGroup,
  sanitizeMixBlock,
  sanitizeMixShare,
} from '../../utils/loraMixPlan'
import { shortFileName } from '../../utils/routedLoraPlan'

const props = defineProps({
  mixApi: { type: Object as PropType<ReturnType<typeof useLoraMix>>, required: true },
  loraStack: { type: Array as PropType<LoraEntry[]>, required: true },
})

const { loraMix } = props.mixApi

const enabledStack = computed(() => props.loraStack.filter(l => l.enabled !== false && l.name?.trim()))
const previews = computed(() => computeLoraMixPreview(props.loraStack, loraMix))
const includedCount = computed(() => enabledStack.value.filter(l => Boolean(effectiveMixGroup(l, loraMix))).length)

const statusBadge = computed(() => {
  if (!loraMix.on) return ''
  const cap = loraMix.norm === 'off' ? '상한 없음' : `${loraMix.norm.toUpperCase()} ≤ ${loraMix.limit.toFixed(loraMix.limit % 1 === 0 ? 1 : 2)}`
  return loraMix.equalize ? `${cap} · ΔW` : cap
})

function clampLimit() {
  const n = Number(loraMix.limit)
  if (!Number.isFinite(n)) {
    loraMix.limit = 1.0
    return
  }
  loraMix.limit = Math.round(Math.max(MIX_LIMIT_MIN, Math.min(MIX_LIMIT_MAX, n)) * 100) / 100
}

function entryGroupSelectValue(entry: LoraEntry): string {
  return entry.mixGroup ? String(entry.mixGroup) : ''
}

function isEntryExcluded(entry: LoraEntry): boolean {
  const g = entryGroupSelectValue(entry)
  return g === 'off' || (!loraMix.apply_all && !g)
}

function entryShareValue(entry: LoraEntry): number {
  return typeof entry.mixShare === 'number' && Number.isFinite(entry.mixShare) ? entry.mixShare : 1
}

function onEntryShareChange(entry: LoraEntry, raw: string) {
  const next = sanitizeMixShare(raw)
  if (Math.abs(next - 1) < 1e-6) delete entry.mixShare
  else entry.mixShare = next
}

function onEntryGroupChange(entry: LoraEntry, value: string) {
  if (!value) delete entry.mixGroup
  else entry.mixGroup = value
}

function entryBlockSelectValue(entry: LoraEntry): string {
  return sanitizeMixBlock(entry.mixBlock)
}

function onEntryBlockChange(entry: LoraEntry, value: string) {
  const clean = sanitizeMixBlock(value)
  if (!clean) delete entry.mixBlock
  else entry.mixBlock = clean
}
</script>

<style scoped>
.mix-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; cursor: pointer; }
.mix-title-group { display: inline-flex; align-items: center; gap: 6px; min-width: 0; }
.mix-badge {
  font-size: 10px; font-weight: var(--fw-bold); padding: 1px 6px; border-radius: 999px;
  background: var(--bg-button); color: var(--text-muted); border: 1px solid var(--border);
}
.mix-badge.active { color: var(--accent); border-color: color-mix(in srgb, var(--accent) 45%, transparent); background: var(--accent-dim); }
.mix-toggle-wrap { display: inline-flex; align-items: center; }

.mix-body { display: flex; flex-direction: column; gap: 6px; margin-top: 4px; }
.mix-body.dimmed { opacity: 0.55; }
.mix-row { display: flex; align-items: center; gap: 6px; }
.mix-label { font-size: 11px; color: var(--text-secondary); flex-shrink: 0; min-width: 44px; }

.mix-seg { display: flex; flex: 1; gap: 3px; }
.mix-seg-btn {
  flex: 1; padding: 3px 6px; font-size: 10px; font-weight: var(--fw-bold);
  background: var(--bg-button); border: 1px solid var(--border); border-radius: 5px;
  color: var(--text-secondary); cursor: pointer; transition: var(--transition);
}
.mix-seg-btn:hover { border-color: var(--accent); color: var(--text-primary); }
.mix-seg-btn.active { background: var(--accent-dim); border-color: var(--accent); color: var(--accent); }

.mix-limit-block { display: flex; flex-direction: column; gap: 4px; }
.mix-slider { flex: 1; min-width: 0; accent-color: var(--accent); }
.mix-num {
  width: 48px; flex-shrink: 0; background: var(--bg-input); border: 1px solid var(--border);
  border-radius: 4px; padding: 2px 4px; color: var(--accent); font-size: 11px; text-align: center; font-family: monospace;
}
.mix-presets { display: flex; gap: 4px; padding-left: 50px; }
.mix-preset-chip {
  flex: 1; padding: 2px 4px; font-size: 10px; font-family: monospace;
  background: var(--bg-button); border: 1px solid var(--border); border-radius: 4px;
  color: var(--text-muted); cursor: pointer;
}
.mix-preset-chip:hover { color: var(--accent); border-color: var(--accent); }
.mix-preset-chip.active { background: var(--accent-dim); border-color: var(--accent); color: var(--accent); font-weight: var(--fw-bold); }

.mix-checks { display: flex; flex-direction: column; gap: 4px; margin-top: 2px; }
.mix-check { display: flex; align-items: center; gap: 6px; font-size: 11px; color: var(--text-primary); cursor: pointer; }
.mix-check input { accent-color: var(--accent); flex-shrink: 0; }
.mix-sub { font-size: 10px; color: var(--text-muted); }

.mix-members { font-size: 10px; color: var(--text-muted); border-top: 1px solid var(--border); padding-top: 5px; }
.mix-members summary { cursor: pointer; user-select: none; color: var(--text-secondary); font-weight: var(--fw-bold); }
.mix-apply-all { margin: 5px 0 4px; font-size: 10px; }
.mix-member-cols, .mix-member-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 32px 44px 78px 68px;
  align-items: center;
  gap: 4px;
}
.mix-member-cols {
  font-size: 9.5px; color: var(--text-muted); padding-bottom: 2px; border-bottom: 1px solid var(--border); margin-bottom: 2px;
}
.mix-col-r { text-align: right; }
.mix-member-row { padding: 2px 0; }
.mix-member-row.excluded .mix-member-name, .mix-member-row.excluded .mix-member-base { opacity: 0.55; }
.mix-member-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-primary); font-size: 10px; }
.mix-member-base { text-align: right; font-family: monospace; font-size: 10px; color: var(--text-muted); }
.mix-share-num {
  width: 100%; background: var(--bg-input); border: 1px solid var(--border);
  border-radius: 4px; padding: 2px 3px; color: var(--accent); font-size: 10px; text-align: right; font-family: monospace;
}
.mix-share-num:disabled { opacity: 0.45; }
.mix-group-sel {
  width: 100%; background: var(--bg-input); border: 1px solid var(--border);
  border-radius: 4px; padding: 2px 4px; color: var(--text-primary); font-size: 10px;
}

.mix-preview {
  padding: 6px 8px; border-radius: 6px;
  background: color-mix(in srgb, var(--accent) 8%, var(--bg-input));
  border: 1px solid color-mix(in srgb, var(--accent) 28%, var(--border));
}
.mix-preview-head { display: flex; align-items: center; justify-content: space-between; gap: 4px; font-size: 10px; font-weight: var(--fw-bold); color: var(--accent); margin-bottom: 4px; }
.mix-preview-note { font-weight: normal; color: var(--text-muted); font-size: 9px; }
.mix-preview-group { margin-bottom: 4px; }
.mix-preview-group:last-child { margin-bottom: 0; }
.mix-preview-meta { display: flex; justify-content: space-between; font-size: 10px; color: var(--text-secondary); margin-bottom: 2px; }
.mix-preview-items { display: flex; flex-wrap: wrap; gap: 4px; }
.mix-preview-chip {
  font-size: 10px; font-family: monospace; padding: 1px 5px; border-radius: 4px;
  background: var(--bg-button); border: 1px solid var(--border); color: var(--text-primary);
}
.mix-empty { font-size: 10px; color: var(--text-muted); text-align: center; padding: 4px 0; }
</style>
