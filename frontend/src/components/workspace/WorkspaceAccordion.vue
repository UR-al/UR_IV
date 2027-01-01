<template>
  <section class="workspace-panel">
    <button type="button" class="ws-header" :aria-controls="id" :aria-expanded="open" @click="open = !open">
      <Icon :name="icon" /><strong>{{ title }}</strong><span>{{ detail }}</span>
      <Icon :name="open ? 'chevron-up' : 'chevron-down'" size="13" />
    </button>
    <div :id="id" class="ur-accordion" :data-open="open" :inert="!open" :aria-hidden="!open">
      <div class="ur-accordion-body"><slot /></div>
    </div>
  </section>
</template>
<script setup lang="ts">
import { ref } from 'vue'
defineProps<{ id: string; title: string; detail: string; icon: string }>()
const open = ref(false)
</script>
<style scoped>
.workspace-panel { margin: 8px 0; background: var(--bg-card); border: 1px solid var(--border); border-radius: var(--radius-base); color: var(--text-primary); }
.ws-header { display: flex; width: 100%; align-items: center; gap: 7px; padding: 10px; cursor: pointer; border: 0; color: inherit; background: transparent; text-align: left; }
.ws-header strong { flex: 1; font-size: var(--fs-body); }
.ws-header span { color: var(--text-muted); font-size: var(--fs-label); }
</style>
