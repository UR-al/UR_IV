<template>
  <div class="comb-art" :class="{ missing: !path || failed }">
    <img v-if="path && !failed" :key="source" :src="source" alt="" :loading="full ? 'eager' : 'lazy'"
      decoding="async" draggable="false" @error="fallback" />
    <span v-else class="placeholder-copy"><Icon :name="failed ? 'image' : 'layers'" :size="26" />
      <small v-if="placeholder || !mini">{{ failed && !mini ? '원본을 찾을 수 없음' : placeholder || '대표 이미지 선택' }}</small>
    </span>
    <slot />
  </div>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { mediaUrl, thumbnailUrl, withUrlVersion } from '../../utils/media.js'
import { mediaVersion } from '../../utils/mediaVersions'
import { fallbackToOriginal } from '../../utils/thumbFallback'
const props = defineProps<{ path: string; full?: boolean; mini?: boolean; placeholder?: string }>()
const failed = ref(false)
const original = computed(() => withUrlVersion(mediaUrl(props.path), mediaVersion(props.path)))
const source = computed(() => props.full ? original.value : thumbnailUrl(props.path, props.mini ? 192 : 512, mediaVersion(props.path)))
watch(source, () => { failed.value = false })
function fallback(event: Event) {
  if (!fallbackToOriginal(event.target, original.value)) failed.value = true
}
</script>
<style scoped>
.comb-art {
  position: relative; width: 100%; height: 100%; overflow: hidden; display: grid; place-items: center; isolation: isolate;
  background: color-mix(in srgb, var(--bg-primary) 58%, transparent); border-radius: inherit;
}
.comb-art img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.comb-art.missing { background: radial-gradient(ellipse at 50% 24%,var(--accent-dim),transparent 73%),var(--flow-inset,var(--bg-card)); }
.placeholder-copy { display: grid; justify-items: center; gap: 7px; color: var(--text-secondary); font-size: 13px; padding-bottom: 5%; min-width: 0; }
.placeholder-copy small { max-width: 100%; padding-inline: 4px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.strip .placeholder-copy { gap: 2px; padding-top: 9px; }
.strip .placeholder-copy .icon { font-size: 15px !important; }
@container library (max-width: 630px) {
  .card-list:not(.strip) .placeholder-copy small { display: none; }
}
</style>
