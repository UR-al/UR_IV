<template>
  <div class="preset-fields">
    <button type="button" @click="requestAction('workspace_capabilities', { refresh: true })">서버 모델 목록 새로고침</button>
    <div v-for="[key, label, group] in fields" :key="key" class="preset-field">
      <span class="preset-label">{{ label }}</span>
      <CustomSelect
        :modelValue="modelValue[key] || ''"
        @update:modelValue="v => selectModel(key, String(v ?? ''))"
        :options="optionsFor(key, group)"
        placeholder="자동 선택 (기본)"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import CustomSelect from './CustomSelect.vue'
import { requestAction } from '../stores/widgetStore.js'

const props = defineProps<{
  modelValue: Record<string, string>
  fields: readonly (readonly [string, string, string])[]
  choices: Partial<Record<string, readonly string[]>>
}>()
const emit = defineEmits<{ (e: 'update:modelValue', value: Record<string, string>): void }>()
function optionsFor(key: string, group: string): string[] {
  const list = [...(props.choices[group] || [])]
  const current = props.modelValue[key] || ''
  if (current && !list.includes(current)) list.unshift(current)
  return ['', ...list]
}
function selectModel(key: string, name: string) {
  const preset = { ...props.modelValue }
  if (name) preset[key] = name
  else delete preset[key]
  emit('update:modelValue', preset)
}
</script>

<style scoped>
.preset-fields { display: grid; gap: 8px; padding-top: 8px; }
.preset-field { display: grid; gap: 4px; }
.preset-label { color: var(--text-secondary); font-size: var(--fs-meta); }
button { border: 1px solid var(--border); border-radius: 6px; padding: 6px 8px; background: var(--bg-input); color: var(--text-primary); font: inherit; justify-self: start; cursor: pointer; }
</style>
