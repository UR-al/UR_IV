<template>
  <div class="prompt-mode" role="group" aria-label="프롬프트 보기">
    <button type="button" :aria-pressed="!tags" @click="tags = false">원문</button>
    <button type="button" :aria-pressed="tags" @click="tags = true">태그</button>
  </div>
</template>
<script setup lang="ts">
const tags = defineModel<boolean>({ required: true })
</script>
<style scoped>
.prompt-mode { display: inline-flex; gap: 1px; padding: 2px; border-radius: 7px; background: color-mix(in srgb, var(--text-muted) 9%, transparent); }
.prompt-mode button { color: var(--text-secondary); font-size: var(--fs-meta); font-weight: var(--fw-medium); padding: 3px 8px; border: 0; border-radius: 5px; background: none; cursor: pointer; white-space: nowrap; }
.prompt-mode button[aria-pressed=true] { background: var(--bg-button-hover); color: var(--accent); font-weight: var(--fw-bold); }
.prompt-mode button:hover { color: var(--accent); }
</style>
