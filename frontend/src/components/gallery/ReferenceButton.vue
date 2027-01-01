<template>
  <button type="button" class="reference-btn" :class="{ pinned, compare }" :aria-label="title" :title="title"
    :aria-pressed="compare ? undefined : pinned" @click.stop="emit('act', path)">
    <Icon :name="compare ? 'arrows-horizontal' : 'pin'" :size="16" />
  </button>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { isSameImagePath } from '../../utils/imageDeleteResult'
import { filenameOf } from '../../utils/mediaKind'
const props = defineProps<{ path: string; reference: string }>()
const emit = defineEmits<{ act: [path: string] }>()
const pinned = computed(() => isSameImagePath(props.reference, props.path))
const compare = computed(() => !!props.reference && !pinned.value)
const title = computed(() => compare.value ? '기준 이미지와 비교 · ' + filenameOf(props.reference)
  : pinned.value ? '기준 고정 해제' : '기준 이미지로 고정')
</script>

<style scoped>
.reference-btn {
  position: absolute; z-index: 3; bottom: 8px; right: 8px; display: inline-grid; place-items: center;
  width: 30px; height: 30px; padding: 0; border-radius: 8px; border: 1px solid var(--border-strong);
  background: color-mix(in srgb, var(--bg-primary) 88%, transparent); color: var(--text-primary);
  cursor: pointer; opacity: 0; transition: opacity 120ms ease;
}
.hist-card .reference-btn { bottom: 4px; right: 4px; width: 25px; height: 25px; }
:is(.hist-card, .gallery-card):is(:hover, :focus-within) .reference-btn, .reference-btn:is(:focus-visible,.pinned) { opacity: 1; }
.reference-btn.pinned, .reference-btn:hover { background: var(--accent-fill); border-color: transparent; color: var(--on-accent); }
@media (hover: hover) {
  :is(.hist-card, .gallery-card):not(:hover):not(:focus-within) .reference-btn:not(.pinned) { pointer-events: none; }
}
@media (hover: none) { .reference-btn { opacity: 1; } }
</style>
