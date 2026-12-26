<template>
  <details class="spectrum-settings glass-card">
    <summary>
      <span class="field-label">Spectrum 가속 · 실험 기능</span>
      <span class="spectrum-state" :class="{ on: enabled }">{{ enabled ? '사용 중' : '꺼짐' }}</span>
    </summary>
    <div class="spectrum-body">
      <p>ComfyUI의 DiTSpectrumPatch를 사용합니다. 기본값은 꺼짐이며, 속도·품질은 모델별 A/B 확인이 필요합니다. Forge와 Krea2 전용 생성에는 적용하지 않습니다.</p>
      <label class="enable"><input v-model="enabled" type="checkbox" :disabled="!connected" @change="save" /> <span>Spectrum 사용 (다음 Comfy 생성부터)</span></label>
      <div v-if="enabled" class="fields">
        <label v-for="field in fields" :key="field.key">
          <span>{{ field.label }}</span>
          <input v-model.number="values[field.key]" type="number" :min="field.min" :max="field.max" :step="field.step" @input="markEdited" @change="save" />
        </label>
      </div>
      <p v-if="enabled" class="spectrum-callout">기본 생성 샘플러에만 적용합니다. Hires·상세 보정은 별도입니다. 매번 모델을 내리거나 서버 전체 캐시를 비우지 않습니다. 준비 + 마지막 단계보다 Steps를 크게 설정하세요.</p>
      <p v-if="error" class="spectrum-error" role="alert">{{ error }}</p>
      <small>설치된 외부 Spectrum 버전의 호환성은 아래 호환 조합 안내에서 확인하세요.</small>
      <p class="spectrum-footnote">앱은 샘플러별 옵션을 분리하지만, 외부 노드 내부의 GPU 복사·훅 문제까지 수정하지는 않습니다. 오래된 Spectrum 버전에서 오류가 나면 끄고 해당 확장을 확인하세요.</p>
    </div>
  </details>
</template>
<script setup lang="ts">
import { onMounted, onUnmounted, reactive, ref } from 'vue'
import { getBackend, onBackendEvent } from '../bridge.js'
import { requestAction } from '../stores/widgetStore.js'
const enabled = ref(false), connected = ref(false), error = ref('')
let edited = false
const fields = [
  { key: 'window_size', label: '캐시 간격', min: 1, max: 4, step: 0.1, initial: 2 },
  { key: 'flex_window', label: '간격 증가량', min: 0, max: 1, step: 0.05, initial: 0.25 },
  { key: 'warmup_steps', label: '준비 단계', min: 1, max: 150, step: 1, initial: 6 },
  { key: 'tail_actual_steps', label: '마지막 실제 계산 단계', min: 1, max: 150, step: 1, initial: 3 },
  { key: 'blend_w', label: '예측 혼합 비율', min: 0, max: 1, step: 0.05, initial: 0.3 },
  { key: 'cheby_degree', label: '예측 차수', min: 1, max: 10, step: 1, initial: 3 },
  { key: 'ridge_lambda', label: '예측 안정화 계수', min: 0.001, max: 10, step: 0.001, initial: 0.1 },
  { key: 'history_size', label: '예측 이력 크기', min: 5, max: 256, step: 1, initial: 100 },
]
const values = reactive<Record<string, number>>(Object.fromEntries(fields.map(f => [f.key, f.initial])))
let lastValid = { ...values }
let disposed = false, disconnect: (() => void) | undefined
function markEdited() { edited = true }
function apply(raw: string) {
  // Startup/sticky replies carry no revision. Once typing begins, they must
  // not overwrite this panel's draft or its last valid, locally saved tuning.
  if (disposed || edited) return
  try {
    const prefs = JSON.parse(raw).comfySpectrum || {}
    enabled.value = prefs.enabled === true
    for (const field of fields) {
      const value = prefs[field.key]
      values[field.key] = Number.isFinite(value) && value >= field.min && value <= field.max
        && (field.step !== 1 || Number.isInteger(value)) ? value : field.initial
    }
    lastValid = { ...values }
  } catch { error.value = 'Spectrum 설정을 읽지 못했습니다.' }
}
function save() {
  edited = true
  error.value = ''
  if (!enabled.value) {
    // Disabling must also recover an invalid draft for the next ON, even when
    // the native backend does not echo save_ui_prefs through uiPrefsLoaded.
    Object.assign(values, lastValid)
    requestAction('save_ui_prefs', { comfySpectrum: { enabled: false, ...lastValid } })
    return
  }
  for (const field of fields) {
    const value = values[field.key]!
    if (!Number.isFinite(value) || value < field.min || value > field.max || (field.step === 1 && !Number.isInteger(value))) {
      error.value = `${field.label}: ${field.min}~${field.max} 범위를 확인하세요.`
      return
    }
  }
  lastValid = { ...values }
  requestAction('save_ui_prefs', { comfySpectrum: { enabled: enabled.value, ...lastValid } })
}
onMounted(async () => {
  disconnect = onBackendEvent('uiPrefsLoaded', apply)
  const backend = await getBackend()
  if (disposed) return
  connected.value = Boolean(backend?.getUiPrefs)
  backend?.getUiPrefs?.((raw: string) => { if (!disposed && !edited) apply(raw) })
})
onUnmounted(() => { disposed = true; disconnect?.() })
</script>
<style scoped>
.spectrum-settings {
  margin: 16px 0 0;
  padding: 20px 24px;
  border: 1px solid color-mix(in srgb, var(--border-strong) 45%, var(--border));
  border-radius: var(--radius-card);
  background: var(--bg-card);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  color: var(--text-primary);
  overflow-wrap: anywhere;
}
summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  cursor: pointer;
  list-style: none;
  font-size: var(--fs-title);
  font-weight: var(--fw-bold);
  color: var(--text-primary);
}
summary::-webkit-details-marker { display: none; }
summary:focus-visible { outline: 2px solid var(--accent); outline-offset: 4px; border-radius: 6px; }
.field-label { display: inline-flex; align-items: center; gap: 8px; }
.field-label::before {
  content: '';
  width: 0;
  height: 0;
  border-left: 5px solid var(--text-muted);
  border-top: 4px solid transparent;
  border-bottom: 4px solid transparent;
  transition: transform 150ms ease;
}
.spectrum-settings[open] .field-label::before {
  transform: rotate(90deg);
  border-left-color: var(--accent);
}
.spectrum-state {
  padding: 3px 10px;
  border-radius: var(--radius-pill);
  border: 1px solid color-mix(in srgb, var(--border-strong) 42%, var(--border));
  background: var(--bg-input);
  color: var(--text-muted);
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
  white-space: nowrap;
}
.spectrum-state.on {
  border-color: color-mix(in srgb, var(--state-ok-fg) 40%, transparent);
  background: color-mix(in srgb, var(--state-ok-fg) 12%, transparent);
  color: var(--state-ok-fg);
}
.spectrum-body {
  margin-top: 14px;
  padding-top: 14px;
  border-top: 1px solid color-mix(in srgb, var(--border-strong) 34%, var(--rule));
  display: flex;
  flex-direction: column;
  gap: 12px;
}
p, small {
  margin: 0;
  color: var(--text-secondary);
  font-size: var(--fs-meta);
  line-height: 1.6;
  word-break: keep-all;
}
small, .spectrum-footnote { color: var(--text-muted); font-size: var(--fs-label); }
.enable {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 0;
  padding: 12px 14px;
  border-radius: 10px;
  background: color-mix(in srgb, var(--bg-input) 82%, transparent);
  border: 1px solid color-mix(in srgb, var(--border-strong) 34%, var(--border));
  font-size: var(--fs-body);
  font-weight: var(--fw-bold);
  color: var(--text-primary);
  white-space: normal;
  cursor: pointer;
}
.fields {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(175px, 1fr));
  gap: 12px;
}
.fields label {
  min-width: 0;
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: var(--fs-meta);
  font-weight: var(--fw-medium);
  color: var(--text-secondary);
}
.fields input {
  display: block;
  width: 100%;
  height: 34px;
  box-sizing: border-box;
  padding: 0 10px;
  color: var(--text-primary);
  background: var(--bg-input);
  border: 1px solid color-mix(in srgb, var(--border-strong) 42%, var(--border));
  border-radius: 8px;
  font-family: var(--font-mono);
  font-size: var(--fs-meta);
}
.fields input:focus { border-color: var(--accent); box-shadow: 0 0 0 2px var(--accent-dim); outline: none; }
.spectrum-callout {
  padding: 10px 12px;
  border-radius: 9px;
  background: color-mix(in srgb, var(--state-info-fg) 9%, transparent);
  border: 1px solid color-mix(in srgb, var(--state-info-fg) 30%, transparent);
  color: var(--text-secondary);
}
.spectrum-error {
  padding: 9px 12px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--state-alert-fg) 10%, transparent);
  border: 1px solid color-mix(in srgb, var(--state-alert-fg) 34%, transparent);
  color: var(--state-alert-fg);
}
@media (max-width: 600px) { .spectrum-settings { padding: 16px; } }
</style>
