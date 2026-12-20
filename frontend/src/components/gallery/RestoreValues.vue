<template>
  <dl class="restore-values selectable" :class="{ changed }">
    <div v-for="(field, i) in fields" :key="i" :class="{ long: (field.from?.length ?? 0) + field.to.length > 60 }">
      <dt>{{ field.label }}</dt>
      <dd v-if="changed"><span>{{ field.from || '없음' }}</span><Icon name="arrow-right" :size="14" /></dd>
      <dd>{{ field.to || '없음' }}</dd>
    </div>
  </dl>
</template>

<script setup lang="ts">
defineProps<{ fields: { label: string; from?: string; to: string }[]; changed?: boolean }>()
</script>

<style scoped>
.restore-values { margin: 0; font-size: 13px; font-variant-numeric: tabular-nums; }
.restore-values > div {
  display: grid; grid-template-columns: minmax(64px, .85fr) minmax(0, 1.8fr); gap: 7px; align-items: baseline;
  padding: 9px 2px; overflow-wrap: anywhere; line-height: 1.5; color: var(--text-secondary);
}
.restore-values > div + div { border-top: 1px solid var(--rule); }
.changed > div { grid-template-columns: minmax(58px, 1fr) minmax(0, 1.3fr) minmax(0, 1fr); }
dd { margin: 0; white-space: pre-wrap; }
dd:first-of-type:not(:last-child) { display: flex; gap: 8px; justify-content: end; align-items: center; }
dd :deep(svg) { flex: none; }
dd:last-child { color: var(--text-primary); }
.changed dd:last-child { color: var(--motif-key, var(--accent)); }
.restore-values > .long { grid-template-columns: minmax(0, 1fr); }
.long dt { font-weight: var(--fw-bold); }
.long dd:first-of-type:not(:last-child) { justify-content: start; }
.long dd :deep(svg) { transform: rotate(90deg); }
</style>
