<template>
  <details id="sec-lora-mix" class="ext-card mix-card" :open="loraMix.on">
    <summary class="ext-title mix-head">
      <span class="mix-title-group">
        <span>LoRA Mix</span>
        <span v-if="statusBadge" class="mix-badge" :class="{ active: loraMix.on }">
          {{ statusBadge }}
        </span>
      </span>
      <span class="mix-toggle-wrap" @click.stop>
        <ToggleSwitch v-model="loraMix.on" size="sm" aria-label="LoRA Mix 사용" />
      </span>
    </summary>
    <LoraMixFields :lora-mix="loraMix" :lora-stack="loraStack" />
  </details>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import ToggleSwitch from '../ToggleSwitch.vue'
import LoraMixFields from '../lora/LoraMixFields.vue'
import type { LoraEntry } from '../../types/bridge'
import type { useLoraMix } from '../../composables/useLoraMix'

const props = defineProps<{ mixApi: ReturnType<typeof useLoraMix>; loraStack: LoraEntry[] }>()
const { loraMix } = props.mixApi
const statusBadge = computed(() => {
  if (!loraMix.on) return ''
  const cap = loraMix.norm === 'off' ? '상한 없음' : `${loraMix.norm.toUpperCase()} ≤ ${loraMix.limit.toFixed(loraMix.limit % 1 === 0 ? 1 : 2)}`
  return loraMix.equalize ? `${cap} · ΔW` : cap
})
</script>

<style scoped>
.mix-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; cursor: pointer; }
.mix-title-group { display: inline-flex; align-items: center; gap: 6px; min-width: 0; }
.mix-badge {
  font-size: 10px; font-weight: var(--fw-bold); padding: 1px 6px; border-radius: 999px;
  background: var(--bg-button); color: var(--text-muted); border: 1px solid var(--border);
}
.mix-badge.active { color: var(--accent); border-color: color-mix(in srgb, var(--accent) 45%, transparent); background: var(--accent-dim); }
.mix-toggle-wrap { display: inline-flex; align-items: center; }
</style>
