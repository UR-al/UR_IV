<template>
  <span class="block-band" aria-hidden="true">
    <i v-for="(strength, i) in bands" :key="i" :style="{ opacity: .18 + strength * .82 }" />
  </span>
</template>
<script setup lang="ts">
import { computed } from 'vue'
import { sanitizeMixBlock } from '../../utils/loraMixPlan'
const props = defineProps<{ roleName?: string; detail?: boolean }>()
// lora_block_roles.py canonical 40-block display, condensed to five bins for a stack row.
const cuts = [0,5,13,23,31,40]
const bands = computed(() => {
  const role = sanitizeMixBlock(props.roleName)
  const values = Array.from({ length: 40 }, (_, i) => {
    if (!role) return 1
    if (role === 'micro') return i < 24 ? 0 : [0.25,0.55,0.85][i-24] ?? 1
    if (role === 'surface' || role === 'face') {
      const face = i < 20 ? 1 : [0.75,0.4,0.1][i-20] ?? 0
      return role === 'face' ? face : 1 - face
    }
    const n = Number(role.slice(1))
    return i >= cuts[n-1] && i < cuts[n] ? 1 : 0
  })
  return props.detail ? values : cuts.slice(1).map((end, i) => Math.max(...values.slice(cuts[i], end)))
})
</script>
<style scoped>
.block-band { display: flex; width: 23px; height: 11px; gap: 2px; color: var(--accent); }
.block-band i { flex: 1; background: currentColor; border-radius: 1px; }
</style>
