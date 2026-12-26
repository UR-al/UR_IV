<template>
  <section class="panel-section" :class="{ open }">
    <button type="button" class="ps-head" :aria-expanded="open" @click="toggle">
      <Icon :name="open ? 'chevron-down' : 'chevron-right'" size="14" />
      <span class="ps-title">{{ title }}</span>
      <span v-if="badge" class="ps-badge">{{ badge }}</span>
    </button>
    <div v-show="open" class="ps-body">
      <slot />
    </div>
  </section>
</template>

<script setup lang="ts">
import { ref } from 'vue'

const props = withDefaults(defineProps<{
  title: string
  badge?: string | number
  defaultOpen?: boolean
  storageKey?: string
}>(), {
  badge: '',
  defaultOpen: true,
  storageKey: '',
})

function initial(): boolean {
  if (!props.storageKey) return props.defaultOpen
  const saved = window.localStorage.getItem(`editorSection:${props.storageKey}`)
  return saved === null ? props.defaultOpen : saved === '1'
}

const open = ref(initial())

function toggle() {
  open.value = !open.value
  if (props.storageKey) {
    window.localStorage.setItem(`editorSection:${props.storageKey}`, open.value ? '1' : '0')
  }
}
</script>

<style scoped>
.panel-section {
  display: flex;
  flex-direction: column;
  background: color-mix(in srgb, var(--bg-card) 82%, transparent);
  border: 1px solid var(--border);
  border-radius: 10px;
  overflow: hidden;
  transition: border-color 160ms ease;
}
.panel-section.open {
  border-color: color-mix(in srgb, var(--border-strong) 85%, transparent);
}

.ps-head {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 38px;
  padding: 6px 12px;
  background: transparent;
  border: none;
  color: var(--text-muted);
  cursor: pointer;
  text-align: left;
}
.ps-head:hover {
  background: color-mix(in srgb, var(--bg-button) 55%, transparent);
  color: var(--text-primary);
}

.ps-title {
  flex: 1;
  color: var(--text-secondary);
  font-size: var(--fs-body);
  font-weight: var(--fw-bold);
}
.panel-section.open .ps-title {
  color: var(--text-primary);
}

.ps-badge {
  color: var(--accent);
  background: var(--accent-dim);
  padding: 2px 7px;
  border-radius: 999px;
  font-size: var(--fs-label);
  font-weight: var(--fw-medium);
  font-variant-numeric: tabular-nums;
}

.ps-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 4px 12px 12px;
  border-top: 1px solid color-mix(in srgb, var(--rule) 65%, transparent);
}
</style>
