<template>
  <Teleport to="body">
    <div class="xyz-modal" @click.self="emit('close')">
      <section ref="panel" role="dialog" aria-modal="true" tabindex="-1" :aria-label="title" :class="{ wide }">
        <header>
          <h2>{{ title }}</h2>
          <button type="button" class="lab-icon" aria-label="닫기" @click="emit('close')"><Icon name="close" /></button>
        </header>
        <div class="dialog-body"><slot /></div>
        <footer v-if="$slots.actions"><slot name="actions" /></footer>
      </section>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { useFocusTrap } from '../../composables/useFocusTrap'
import { useModalLayer } from '../../composables/useModalLayer'
defineProps<{ title: string; wide?: boolean }>()
const emit = defineEmits<{ close: [] }>()
const panel = ref<HTMLElement | null>(null)
useFocusTrap(panel, true)
useModalLayer({ close: escape })
function escape() {
  if (!panel.value?.querySelector('[aria-expanded=true]')) emit('close')
}
</script>

<style src="./labControls.css"></style>
<style scoped>
.xyz-modal {
  position: fixed; inset: 0; z-index: var(--z-modal); display: grid; place-items: center;
  padding: 12px; background: rgb(4 7 16 / 54%); font-size: 13px; color: var(--text-primary);
}
section {
  display: flex; flex-direction: column; width: min(470px, 100%); max-height: min(720px, 92vh);
  min-width: 0; border: 1px solid var(--border-strong); border-radius: var(--radius-card);
  background: var(--motif-panel); box-shadow: 0 16px 72px rgb(0 0 0 / 30%);
}
header, footer { display: flex; align-items: center; gap: 8px; padding: 12px 16px; flex-wrap: wrap; }
header { justify-content: space-between; border-bottom: 1px solid var(--rule); }
h2 { font-weight: var(--fw-bold); font-size: 15px; flex: 1; overflow-wrap: anywhere; margin: 0; }
.dialog-body { min-height: 0; overflow: auto; padding: 16px; overscroll-behavior: contain; overflow-wrap: anywhere; }
section.wide { width: min(1180px, 100%); max-height: 96vh; }
footer { border-top: 1px solid var(--rule); justify-content: flex-end; }
@media (max-width: 440px) {
  header, footer { padding: 8px 10px; }
  .dialog-body { padding: 12px; }
}
</style>
