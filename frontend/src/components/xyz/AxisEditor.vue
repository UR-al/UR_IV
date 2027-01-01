<template>
  <div :class="['axis-config', 'axis-' + letter]">
    <div class="axis-line">
      <b class="axis-letter">{{ letter }}</b>
      <CustomSelect :model-value="definition?.label || ''" :options="['', ...definitions.map(d => d.label)]"
        placeholder="축 선택 안 함" :disabled="disabled" @update:model-value="choose" />
    </div>
    <div class="axis-description">
      <span :title="description">{{ description }}</span>
      <b>{{ roles[index] }} {{ definition ? axis.values.length : '' }}</b>
    </div>
    <template v-if="definition">
      <div v-if="!inline" class="value-list">
        <button v-for="(value, i) in axis.values.slice(0, 5)" :key="i" type="button"
          class="value-chip" :class="{ on: highlighted === i }" :title="displayValue(value)"
          :disabled="disabled" @click="highlighted == null ? edit() : emit('pick', i)">{{ displayValue(value) }}</button>
        <button v-if="axis.values.length > 5" class="value-chip" :disabled="disabled" @click="edit">+{{ axis.values.length - 5 }}</button>
        <button type="button" class="lab-icon" :aria-label="letter + '축 값 편집'" title="값 추가 · 순서 변경 · 제외"
          :disabled="disabled" @click="edit"><Icon name="pencil" /></button>
      </div>
      <div v-else class="entry">
        <input v-if="definition.type === 'replace'" v-model="draft.search" :disabled="disabled" placeholder="찾을 문자열 (S/R 검색어)"
          :aria-label="letter + ' 검색어'" @keydown.enter="acceptInline" />
        <CustomSelect v-if="definition.type === 'choice'" :model-value="''" :options="definition.choices"
          :disabled="disabled" placeholder="서버 값 추가" @update:model-value="v => appendChoice(draft, v)" />
        <div class="axis-line">
          <input :value="draft.text" :disabled="disabled" :placeholder="placeholder" :title="placeholder"
            :aria-label="letter + ' 축 값'" @input="setText(draft, $event)" @keydown.enter="acceptInline" />
          <button class="lab-icon" type="button" :disabled="disabled" :title="valid ? '입력 완료' : '값 편집'"
            :aria-label="letter + (valid ? '축 입력 완료' : '축 값 편집')" @click="valid ? finish() : edit()">
            <Icon :name="valid ? 'check' : 'pencil'" />
          </button>
        </div>
        <div v-if="definition.presets?.length" class="presets">
          <button v-for="preset in definition.presets" :key="preset.label" type="button" class="value-chip" :title="preset.values"
            :disabled="disabled" @click="setPreset(draft, preset.values)">{{ preset.label }}</button>
        </div>
        <small v-if="bounds">{{ bounds }}</small>
      </div>
    </template>
    <LabDialog v-if="editing && definition" :title="letter + '축 · ' + definition.label" @close="editing = false">
      <div class="entry edit">
        <label v-if="definition.type === 'replace'">찾을 문자열
          <input v-model="copy.search" placeholder="찾을 문자열 (S/R 검색어)" />
        </label>
        <CustomSelect v-if="definition.type === 'choice'" :model-value="''" :options="definition.choices"
          placeholder="서버에서 사용 가능한 값 추가" @update:model-value="v => appendChoice(copy, v)" />
        <label>축 값
          <textarea :value="copy.text" :placeholder="placeholder" rows="3" @input="setText(copy, $event)" />
        </label>
        <small>{{ bounds || placeholder }} · 쉼표를 포함한 값은 큰따옴표로 묶으세요.</small>
        <div v-if="definition.presets?.length" class="presets">
          <button v-for="preset in definition.presets" :key="preset.label" type="button" class="value-chip" :title="preset.values"
            @click="setPreset(copy, preset.values)">{{ preset.label }}</button>
        </div>
        <div class="axis-line edit-title"><span>포함할 값과 순서 · {{ order.length }}개</span>
          <button type="button" class="lab-light" @click="all">{{ order.length === items.length ? '전체 해제' : '전체 선택' }}</button>
        </div>
        <div v-for="(row, i) in items" :key="row.source" class="value-row">
          <label><input v-model="row.checked" type="checkbox" /><span>{{ displayValue(row.text) }}</span></label>
          <button type="button" class="lab-icon" :disabled="!i" :aria-label="row.text + ' 위로'" @click="move(i,-1)"><Icon name="chevron-up" /></button>
          <button type="button" class="lab-icon" :disabled="i === items.length - 1" :aria-label="row.text + ' 아래로'" @click="move(i,1)"><Icon name="chevron-down" /></button>
        </div>
        <p v-if="issue" class="lab-alert" role="alert">{{ issue }}</p>
      </div>
      <template #actions>
        <button type="button" class="lab-btn" @click="editing = false">취소</button>
        <button type="button" class="lab-btn primary" :disabled="!!issue || disabled" @click="apply"><Icon name="check" />축에 반영</button>
      </template>
    </LabDialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onDeactivated, ref, watch } from 'vue'
import CustomSelect from '../CustomSelect.vue'
import LabDialog from './LabDialog.vue'
import { displayValue, emptyAxis, letters, roles, validateAxis, type DraftAxis, type LabAxis } from '../../utils/xyzLab'
import { parseAxisValues, quoteAxisValue, type XYZAxisDefinition } from '../../utils/xyzPlot'

const props = defineProps<{ index: number; definitions: XYZAxisDefinition[]; axis: LabAxis; disabled: boolean; highlighted?: number }>()
const draft = defineModel<DraftAxis>({ required: true })
const emit = defineEmits<{ pick: [index: number] }>()
const letter = computed(() => letters[props.index])
const definition = computed(() => props.definitions.find(d => d.id === draft.value.id))
const description = computed(() => {
  const def = definition.value
  if (!def) return ['가로로 비교할 설정', '세로로 비교할 설정', '페이지별로 비교할 설정'][props.index]
  if (def.type === 'replace') return (def.id === 'prompt_sr' ? '프롬프트' : '네거티브') + ' · ' + (draft.value.search || '검색어')
  return ({ steps: '스텝', seed: '시드', width: '너비', height: '높이', model: '모델', sampler_name: '샘플러',
    text_encoder: '텍스트 인코더', scheduler: '스케줄러', lora_mix_shares: 'LoRA 비중', lora_mix_blocks: '블록 역할' } as Record<string,string>)[def.id] ?? def.label
})
const bounds = computed(() => {
  const d = definition.value
  if (d?.min == null) return ''
  return '허용 범위 ' + d.min + '–' + d.max + (['width', 'height'].includes(d.id) ? ' · 8 단위' : '')
})
const placeholder = computed(() => {
  const d = definition.value
  if (d?.placeholder) return d.placeholder
  if (d?.type === 'replace') return '대체값1, 대체값2 (검색어는 원본 유지)'
  return d?.type === 'integer' || d?.type === 'number' ? '값1, 값2 또는 20-40:5' : '값1, 값2'
})

const editing = ref(false), typing = ref(false)
const valid = computed(() => !!props.axis.values.length && !!definition.value)
const inline = computed(() => typing.value || !valid.value)
const copy = ref(emptyAxis())
const items = ref<{ text: string; source: number; checked: boolean }[]>([])
const order = computed(() => items.value.filter(i => i.checked).map(i => i.source))
const issue = computed(() => {
  if (!definition.value) return '축을 선택하세요.'
  try { validateAxis({ ...copy.value, order: order.value }, definition.value); return '' }
  catch (error) { return (error as Error).message }
})
watch(() => draft.value, () => { editing.value = false; typing.value = false })
onDeactivated(() => { editing.value = false })

function choose(label: string | number) {
  const id = props.definitions.find(d => d.label === label)?.id ?? ''
  if (id !== draft.value.id) draft.value = { ...emptyAxis(), id }
}
function finish() { typing.value = false }
function acceptInline(event: KeyboardEvent) { if (!event.isComposing && valid.value) finish() }
function refreshItems() {
  try {
    const values = parseAxisValues(copy.value.text, definition.value!.type)
    const checked = new Set(copy.value.order ?? values.map((_, i) => i))
    const indices = [...checked, ...values.map((_, i) => i).filter(i => !checked.has(i))]
    items.value = indices.map(source => ({ text: values[source], source, checked: checked.has(source) }))
  } catch { items.value = [] }
}
function edit() { copy.value = { ...draft.value }; refreshItems(); editing.value = true }
function changeText(target: DraftAxis, text: string) {
  target.text = text
  target.order = undefined
  if (editing.value) refreshItems()
  else typing.value = true
}
function setText(target: DraftAxis, event: Event) { changeText(target, (event.target as HTMLInputElement).value) }
function appendChoice(target: DraftAxis, value: string | number) {
  const text = target.text + (target.text.trim() ? ', ' : '') + quoteAxisValue(String(value))
  const rows = items.value
  changeText(target, text)
  if (editing.value && items.value.length === rows.length + 1) items.value = [...rows, items.value[rows.length]]
}
function setPreset(target: DraftAxis, text: string) { changeText(target, text); finish() }
function all() { const checked = order.value.length !== items.value.length; items.value.forEach(item => { item.checked = checked }) }
function move(i: number, dir: number) {
  const [moved] = items.value.splice(i, 1)
  items.value.splice(i + dir, 0, moved)
}
function apply() {
  if (issue.value) return
  draft.value = { ...copy.value, order: order.value }
  editing.value = false
  finish()
}
</script>

<style scoped>
.axis-config { min-width: 0; display: flex; flex-direction: column; justify-content: center; gap: 9px; padding: 16px 0; }
.axis-config + .axis-config { border-top: 1px solid var(--rule); }
.axis-line, .axis-description, .value-list, .presets, .value-row, .value-row label { display: flex; gap: 6px; align-items: center; }
.axis-line :deep(.csel), .entry :deep(.csel), .entry input { flex: 1; min-width: 0; }
.axis-line :deep(.csel-display), .entry :deep(.csel-display) { font-size: 12px; padding: 8px 10px; min-height: 34px; }
.axis-letter { display: grid; place-items: center; color: var(--ink); background: color-mix(in srgb, var(--ink) 12%, transparent); border-radius: 6px; width: 23px; height: 23px; }
.axis-description, .edit-title { justify-content: space-between; color: var(--text-secondary); font-size: 12px; }
.axis-description span, .value-chip { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.axis-description b { flex: none; color: var(--ink); font-size: 11px; font-weight: var(--fw-medium); }
.value-list, .presets { flex-wrap: wrap; gap: 5px; }
.value-chip { max-width: 100%; border: 1px solid var(--border-strong); padding: 4px 8px; border-radius: 6px; color: var(--text-primary); background: var(--bg-button); cursor: pointer; min-height: 27px; font-size: 12px; }
.value-chip.on { color: var(--accent); border-color: var(--accent); background: var(--accent-dim); }
@media (hover:hover) and (pointer:fine) {
  .value-chip:hover:enabled { color: var(--accent); border-color: var(--accent); background: var(--accent-dim); }
}
.entry { display: flex; flex-direction: column; gap: 7px; }
.entry input:not([type=checkbox]), textarea { border-radius: 6px; padding: 8px; color: var(--text-primary); background: var(--bg-input); font: inherit; border: 1px solid var(--border-strong); width: 100%; min-width: 0; }
.entry input:focus, textarea:focus { border-color: var(--accent); }
.edit > label { display: grid; gap: 6px; }
textarea { resize: vertical; min-height: 60px; }
small { color: var(--text-secondary); font-size: 11px; }
.edit-title { margin: 6px 0; }
.value-row { padding: 6px 9px; border-radius: 7px; border: 1px solid var(--rule); background: var(--bg-input); }
.value-row label { min-width: 0; flex: 1; cursor: pointer; min-height: 32px; gap: 9px; }
.value-row input { flex: none; }
@media (pointer: coarse) {
  .value-chip, .axis-line :deep(.csel-display), .entry :deep(.csel-display) { min-height: 42px; }
}
</style>
