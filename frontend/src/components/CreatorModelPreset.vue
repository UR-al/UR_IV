<template>
  <div class="preset-fields">
    <button type="button" @click="requestAction('workspace_capabilities', { refresh: true })">서버 모델 목록 새로고침</button>
    <label v-for="[key, label, group] in fields" :key="key">
      <span>{{ label }}</span>
      <input :value="modelValue[key] || ''" :list="'preset-' + key" placeholder="자동 선택"
        @input="selectModel(key, ($event.target as HTMLInputElement).value)" />
      <datalist :id="'preset-' + key">
        <option v-for="name in choices[group]" :key="name" :value="name" />
      </datalist>
    </label>
  </div>
</template>

<script setup lang="ts">
import { requestAction } from '../stores/widgetStore.js'

const props = defineProps<{
  modelValue: Record<string, string>
  fields: readonly (readonly [string, string, string])[]
  choices: Partial<Record<string, readonly string[]>>
}>()
const emit = defineEmits<{ (e: 'update:modelValue', value: Record<string, string>): void }>()
function selectModel(key: string, name: string) {
  const preset = { ...props.modelValue }
  if (name) preset[key] = name
  else delete preset[key]
  emit('update:modelValue', preset)
}
</script>

<style scoped>
.preset-fields { display: grid; gap: 8px; padding-top: 8px; }
label { display: grid; gap: 4px; color: var(--text-secondary); font-size: var(--fs-meta); }
button, input { border: 1px solid var(--border); border-radius: 6px; padding: 6px 8px; background: var(--bg-input); color: var(--text-primary); font: inherit; }
button { justify-self: start; cursor: pointer; }
</style>
