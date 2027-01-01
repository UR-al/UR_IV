<template>
  <Teleport to="body">
    <div class="restore-shade" @mousedown.self="emit('close')">
      <section class="restore-dialog" ref="panel" tabindex="-1" role="dialog" aria-modal="true" aria-label="이미지 설정 부분 복원">
        <header>
          <b :title="path">{{ filenameOf(path) }}</b>
          <button type="button" aria-label="닫기" @click="emit('close')"><Icon name="close" /></button>
        </header>
        <div class="restore-layout">
          <div class="source">
            <img :key="path" :src="withUrlVersion(mediaUrl(path), version)" alt="복원할 설정의 원본 이미지" />
            <p v-if="caption">{{ caption }}</p>
          </div>
          <div class="inspector" :key="path" :aria-busy="!data">
            <RestorePanel v-if="data" :data="data" :axes="axes" @cancel="emit('close')" @applied="emit('close')" />
            <p v-else role="status">이미지 설정을 읽는 중…</p>
          </div>
        </div>
      </section>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { useModalLayer } from '../../composables/useModalLayer'
import { useFocusTrap } from '../../composables/useFocusTrap'
import { readGalleryMetadata, type PictureInfo } from '../../utils/galleryMetadata'
import { filenameOf } from '../../utils/mediaKind'
import { mediaUrl, withUrlVersion } from '../../utils/media.js'
import { mediaVersion } from '../../utils/mediaVersions'
import type { RestoreRow } from '../../utils/restoreLoras'
import RestorePanel from './RestorePanel.vue'

const props = defineProps<{ path: string; caption?: string; axes?: RestoreRow[] }>()
const emit = defineEmits<{ close: [] }>()
const panel = ref<HTMLElement | null>(null)
useFocusTrap(panel, true)
useModalLayer({ close: () => emit('close') })
const data = shallowRef<PictureInfo>()
const version = computed(() => mediaVersion(props.path))
watch([() => props.path, version], async ([path, v], _, cleanup) => {
  let fresh = true
  cleanup(() => { fresh = false })
  data.value = undefined
  const next = await readGalleryMetadata(path, v)
  if (fresh) data.value = next
}, { immediate: true })
</script>

<style scoped>
.restore-shade {
  position: fixed; inset: 0; z-index: var(--z-modal); display: grid; place-items: center;
  padding: 12px; background: rgb(3 6 15 / 57%); color: var(--text-primary);
}
.restore-dialog {
  width: min(920px, 100%); height: min(728px, 94vh); max-height: 100%; min-width: 0; min-height: 0; overflow: hidden;
  display: flex; flex-direction: column; font-size: 13px; border: 1px solid var(--border-strong);
  background: var(--bg-secondary); border-radius: var(--radius-card); box-shadow: 0 15px 70px rgb(0 0 0 / 32%);
}
.restore-dialog header { display: flex; padding: 8px 14px; border-bottom: 1px solid var(--rule); align-items: center; }
.restore-dialog header b { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.restore-dialog header button {
  margin-left: auto; display: grid; place-items: center; border: 0; background: none; color: var(--text-secondary);
  border-radius: 6px; cursor: pointer; flex: none; width: 32px; height: 32px;
}
.restore-dialog header button:hover { background: var(--bg-button-hover); color: var(--text-primary); }
.restore-layout { display: grid; flex: 1; min-height: 0; grid-template-columns: minmax(0, 1fr) minmax(352px, 44%); grid-template-rows: minmax(0,1fr); }
.source { background: var(--bg-primary); display: flex; flex-direction: column; padding: 16px; gap: 12px; min-height: 0; }
.source img { width: 100%; flex: 1; object-fit: contain; min-height: 0; }
.source p { font-size: 12px; margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.inspector { overflow-y: auto; padding: 12px 18px 0; overscroll-behavior: contain; }
.inspector > .restore-panel { min-height: 100%; }
.inspector :deep(.rp-footer) { padding-bottom: 14px; }
@media (max-width: 690px) {
  .restore-layout { grid-template-columns: minmax(0,1fr); grid-template-rows: min(23vh, 192px) minmax(0, 1fr); }
  .source { padding: 8px; }
  .source p { display: none; }
  .inspector { padding: 7px 12px 0; }
}
@media (max-height: 465px) and (max-width: 690px) {
  .restore-layout { grid-template-rows: minmax(0, 1fr); }
  .source { display: none; }
}
</style>
