<template>
  <div class="restore-switch" role="group" aria-label="이미지 정보 보기">
    <button type="button" :aria-pressed="!restoring" @click="restoring = false">메타데이터</button>
    <button type="button" :aria-pressed="restoring" :disabled="disabled"
      aria-description="현재 T2I와 비교하고 원하는 설정만 가져오기" @click="restoring = true">
      <Icon name="sliders" :size="13" />부분 복원
    </button>
  </div>
</template>

<script setup lang="ts">
defineProps<{ disabled?: boolean }>()
const restoring = defineModel<boolean>({ required: true })
</script>

<style scoped>
.restore-switch {
  display: flex; padding: 3px; gap: 3px; border-radius: 9px; border: 1px solid var(--rule);
  background: color-mix(in srgb, var(--bg-input) 72%, transparent); align-self: flex-start; flex: none;
  max-width: 100%; margin: 0; flex-wrap: wrap;
}
.restore-switch button {
  display: flex; align-items: center; gap: 6px; background: none; color: var(--text-secondary); font-size: 12px;
  border: 1px solid transparent; cursor: pointer; font-weight: var(--fw-bold);
  padding: 5px 10px; min-height: 29px; border-radius: 6px; white-space: nowrap;
}
.restore-switch button:hover { color: var(--text-primary); background: var(--bg-button-hover); }
.restore-switch button[aria-pressed=true] {
  color: var(--motif-key, var(--accent)); border-color: color-mix(in srgb, var(--accent) 46%, transparent);
  background: var(--accent-dim);
}
.restore-switch button:disabled { opacity: .55; cursor: default; }
</style>
