<template>
  <WorkspaceAccordion id="workspace-acceleration" title="가속 · 정밀도" icon="zap" detail="무손실 기본">
    <div class="ws-controls">
      <label>Attention
        <select :value="acceleration.attention_mode" @change="setAcceleration({ attention_mode: ($event.target as HTMLSelectElement).value === 'sage' ? 'sage' : 'sdpa' })">
          <option value="sdpa">SDPA</option><option value="sage">SageAttention</option>
        </select>
      </label>
      <label v-if="activeFamily === 'moss'" class="ws-check"><input type="checkbox" :checked="acceleration.fp32_stream" @change="setAcceleration({ fp32_stream: ($event.target as HTMLInputElement).checked })" /> FP32 Stream</label>
      <label v-if="activeFamily === 'anima'" class="ws-check"><input type="checkbox" :checked="acceleration.qwen2d_vae" @change="setAcceleration({ qwen2d_vae: ($event.target as HTMLInputElement).checked })" /> Qwen2D VAE</label>
      <label v-if="activeFamily === 'moss' || activeFamily === 'anima'" class="ws-check"><input type="checkbox" :checked="acceleration.spectrum" @change="setAcceleration({ spectrum: ($event.target as HTMLInputElement).checked })" /> Spectrum</label>
    </div>
  </WorkspaceAccordion>
</template>
<script setup lang="ts">
import { useWorkspaceFamily } from '../../composables/useWorkspaceFamily'
import WorkspaceAccordion from './WorkspaceAccordion.vue'
const { activeFamily, acceleration, setFamilyAcceleration: setAcceleration } = useWorkspaceFamily()
</script>
<style scoped>
@import './workspacePanels.css';
</style>
