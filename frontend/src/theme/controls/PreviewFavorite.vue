<template>
  <button type="button" class="preview-favorite favorite-tap" :aria-label="label" :title="label" :aria-pressed="checked">
    <Icon name="star" :size="17" />
  </button>
</template>

<script setup lang="ts">
import { computed } from 'vue'
const props = defineProps<{ checked: boolean; example?: boolean }>()
const label = computed(() => props.example
  ? (props.checked ? '예시 별표 해제' : '예시 별표 표시')
  : (props.checked ? '즐겨찾기 해제' : '즐겨찾기 추가'))
</script>

<style scoped>
.preview-favorite {
  display: inline-grid; place-items: center; cursor: pointer; flex: none; width: 29px; height: 29px;
  background: transparent; color: var(--text-secondary); padding: 0; border: none; border-radius: 6px;
}
.preview-favorite[aria-pressed="false"] svg { fill: none; stroke: currentColor; }
.preview-favorite[aria-pressed="true"] { color: var(--motif-key); }
@media (hover:hover) and (pointer:fine) {
  .preview-favorite:hover { color: var(--motif-key); background: var(--bg-button-hover); }
}
</style>
