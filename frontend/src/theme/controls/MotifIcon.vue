<template>
  <svg class="motif-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none"
    stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
    <g v-if="skin === 'cosmos'">
    <path d="M5.3 13.2a7 7 0 0 1 12.1-5.7M18.9 10.5a7 7 0 0 1-11.7 6.7"/>
    <path d="M5.7 12.3c-3.1 2.1-4.8 4-4.1 5.1 1 1.8 6.7-.3 11.5-3 5.5-3.1 10-7.1 9.2-8.7-.5-1-3.1-.5-5.4.5"/>
    <circle cx="7.6" cy="2.5" r="1" fill="currentColor" stroke="none"/>
    </g>
    <g v-else-if="skin === 'botanical'">
    <path d="M3 21c.7-3.4 5-7.7 11.9-12.3M6.4 16.2C2 8.3 10.7 4.5 20.8 2.4c.4 10.3-2.4 18.7-13 16.2M10.2 13.2l5.5-.6"/>
    </g>
    <g v-else-if="skin === 'abyssal'">
    <path d="M2.2 14C5 14 5.2 11.5 8 11.5s3.6 2.5 6.3 2.5 4-2.5 7.5-2.5M2.2 19.1c2.9 0 3.1-2.4 6-2.4s3.4 2.4 6.1 2.4 4-2.4 7.5-2.4"/>
    <circle cx="13.5" cy="6.8" r="2.6"/><circle cx="19.8" cy="3" r=".9" stroke="none" fill="currentColor"/>
    </g>
    <g v-else-if="skin === 'ember'">
    <path d="M12 1v2.4M7.2 3.4h9.6M7.9 4c-4.5 1.9-5 11.4.1 13.3h8c5.2-2 4.6-11.5.1-13.3M7.3 17.3h9.4M12 17.5v5M9.6 19.8h4.8M9 7.5a12 12 0 0 0 0 6M15.1 7.5a12 12 0 0 1 0 6"/>
    </g>
    <g v-else-if="skin === 'glacier'">
    <path d="M1.7 20l7.7-13 3.2 5.3 3.4-6.2L23 20H1.7Zm4.4-7.4 2.3.5 1.3-1.5 1.6 2.4 1.3-1.7m3.4-6.2V1.8l4.1 1.3-3.8 1.2"/>
    </g>
    <g v-else-if="skin === 'washi'">
    <path d="M12 3c3-1.1 4.3 1.6 3.8 5 4.5-2.2 8.6 1.9 4.6 5.2-.9.7-1.9 1-3.4 1.3 5.2 4.4.5 10.1-3.5 5.5L12 17.8c-1.1 2-3.7 5.1-6 3.2-2.1-1.7-.9-4.8 1-6.5-2.6-.3-6.3-2.1-4.8-5.1 1.1-2.3 4.1-2.2 6-1.4C7.8 5 8.9 2 12 3Z"/>
    <circle cx="12" cy="12.5" r="1.65"/>
    </g>
  </svg>
</template>

<script setup lang="ts">
import type { ArtworkSurfaceId } from '../artworkAssets'
defineProps<{ skin: ArtworkSurfaceId }>()
</script>

<style scoped>
.motif-icon { display: block; width: 21px; height: 21px; flex: none; }
</style>
