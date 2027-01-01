<template>
  <section class="restore-panel" aria-label="현재 T2I와 이미지의 설정 비교">
    <header class="rp-head">
      <h3><Icon name="sliders" :size="15" />설정 부분 복원</h3>
      <span v-if="changes.length" class="difference">{{ changes.length }}개 다름</span>
      <button v-if="changes.length" type="button" class="textual" @click="toggleAll">{{ all ? '선택 해제' : '전체 선택' }}</button>
    </header>
    <p v-if="blocked" class="explain" role="status">{{ blocked }}</p>
    <template v-else>
      <div v-if="changes.length" class="rp-grid legend">
        <input type="checkbox" aria-label="다른 설정 모두 선택" :checked="all" :indeterminate="!!chosen.length && !all" @change="toggleAll" />
        <span>항목</span>
        <button class="inspect" type="button" :aria-expanded="inspect" @click="inspect = !inspect">
          현재 T2I <Icon :name="inspect ? 'chevron-up' : 'chevron-down'" :size="11" />
        </button>
        <Icon name="arrow-right" :size="13" /><span>이미지 값</span>
      </div>
      <button v-else type="button" class="textual" :aria-expanded="inspect" @click="inspect = !inspect">현재 T2I 설정 보기</button>
      <RestoreValues v-if="inspect" class="current-values" :fields="currentSettings(target)" />
      <div v-for="item in changes" :key="item.id" class="choice" :class="{ chosen: checked.includes(item.id) }">
        <label class="rp-grid" :class="{ long: item.prompt, wide: !item.prompt && Math.max(item.from.length, item.to.length) > 12 }">
          <input v-model="checked" type="checkbox" :value="item.id" :aria-label="item.label + ' 복원'" />
          <b>{{ item.label }}</b>
          <template v-if="!item.prompt">
            <span class="before selectable">{{ item.from || '없음' }}</span>
            <Icon name="arrow-right" :size="13" />
            <strong class="selectable">{{ item.to }}</strong>
          </template>
          <small v-if="item.note">{{ item.note }}</small>
        </label>
        <template v-if="item.prompt">
          <div class="text-diff selectable">
            <p v-if="full || !diffs[item.id].changed || diffs[item.id].removed" class="minus"><b>−</b>
              <span>{{ full || !diffs[item.id].changed ? item.from || '없음' : diffs[item.id].removed }}</span></p>
            <p v-if="full || !diffs[item.id].changed || diffs[item.id].added" class="plus"><b>+</b>
              <span>{{ full || !diffs[item.id].changed ? item.to : diffs[item.id].added }}</span></p>
          </div>
        </template>
      </div>
      <button v-if="changes.some(r => r.prompt)" type="button" class="textual expand" :aria-pressed="full" @click="full = !full">
        <Icon :name="full ? 'chevron-up' : 'chevron-down'" :size="13" />{{ full ? '변경점만 보기' : '원문 보기' }}
      </button>
      <p v-if="!changes.length && !loading" class="explain" role="status">
        {{ same.length ? '복원할 수 있는 설정은 현재 T2I와 같습니다.' : '이 이미지에서 적용할 설정을 찾지 못했습니다.' }}
      </p>
      <details v-if="same.length" class="matching">
        <summary>동일한 설정 {{ same.length }}개<span>{{ summary }}</span></summary>
        <div v-for="r in same" :key="r.id" class="matching-value selectable"><b>{{ r.label }}</b><span>{{ r.to }}</span></div>
      </details>
      <div v-if="skipped.length || missing.length" class="exclusions">
        <p v-for="item in skipped" :key="item.id"><b>{{ item.label }}</b> {{ item.to }} · {{ item.reason }}</p>
        <p v-if="missing.length">{{ missing.join(' · ') }} 정보 없음 · 현재 값 유지</p>
      </div>
    </template>
    <details v-if="data.source === 'comfyui' || data.raw_prompt || data.raw_workflow" class="matching workflow">
      <summary>ComfyUI 워크플로 확인</summary>
      <ComfyMetadataDetails :data="data" />
    </details>
    <footer class="rp-footer">
      <p v-if="message" role="alert" class="error">{{ message }}</p>
      <p v-else-if="!blocked" aria-live="polite">{{ keep }}</p>
      <div>
        <button class="cancel" type="button" @click="emit('cancel')">취소</button>
        <button type="button" class="apply" :disabled="!chosen.length || busy" @click="apply">
          <Icon name="arrow-up" :size="14" />{{ chosen.length ? 'T2I에 ' + chosen.length + '개 적용' : '적용할 항목 선택' }}
        </button>
      </div>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, onActivated, onDeactivated, onUnmounted, ref, shallowRef, watch } from 'vue'
import { getBackend, onBackendEvent } from '../../bridge.js'
import type { LorasReadyPayload } from '../../types/bridge'
import { createLatestRequest } from '../../utils/bridgeRequest'
import { useImageRestore } from '../../composables/useImageRestore'
import { blockedReason, currentSettings, isKreaRestore, restoreRows, selectable } from '../../utils/imageRestore'
import RestoreValues from './RestoreValues.vue'
import ComfyMetadataDetails from '../ComfyMetadataDetails.vue'
import { fileMatches, imageLoras, promptParts, type LoraChoice, type RestoreRow } from '../../utils/restoreLoras'
import { compareImageTags } from '../../utils/promptDiff'
import type { PictureInfo } from '../../utils/galleryMetadata'

const props = defineProps<{ data: PictureInfo; axes?: RestoreRow[] }>()
const emit = defineEmits<{ cancel: []; applied: [] }>()
const restore = useImageRestore()
const target = restore.target
const blocked = computed(() => blockedReason(props.data))
const catalog = shallowRef<LoraChoice[] | null>(null)
const loading = ref(false), visible = ref(true)
const request = createLatestRequest<LorasReadyPayload>({ prefix: 'restore-lora', timeoutMs: 30000 })
const off = onBackendEvent('lorasReady', (json: string) => request.receive(json))
onUnmounted(() => { request.cancel(); off() })
onDeactivated(() => { visible.value = false; request.cancel() })
onActivated(() => { visible.value = true })

// Reading parameters never scans a library. Only ask for the cached catalog when
// the image names an extra LoRA which would need to be added to the stack.
const needCatalog = computed(() => {
  if (!visible.value || blocked.value || isKreaRestore(target.value)) return false
  const t = target.value
  const live = [...t.lora?.stack ?? [], ...promptParts(t.widgets.total_prompt_display).tokens]
  return imageLoras(props.data).some(tag => tag.simple && !fileMatches(tag.name, live, f => [f.name]).length)
})
watch([needCatalog, () => target.value.backendId], async ([needed], _, cleanup) => {
  catalog.value = null
  loading.value = !!needed
  if (!needed) return
  const ticket = request.begin()
  cleanup(() => request.cancel())
  try {
    const backend = await getBackend()
    if (ticket.outcome() !== 'pending' || !backend?.requestLoras) return
    backend.requestLoras('', ticket.id)
    const reply = await ticket.done
    if (ticket.outcome() === 'replied' && !reply?.error && Array.isArray(reply?.loras)) {
      catalog.value = reply.loras.flatMap(l => !l || typeof l.name !== 'string' ? [] : [{
        name: l.name,
        runtimeName: typeof l.runtimeName === 'string' ? l.runtimeName : undefined,
        backendAvailable: l.backendAvailable !== false,
        triggerWords: Array.isArray(l.triggerWords) ? l.triggerWords.filter(w => typeof w === 'string') : [],
      }])
    }
  } catch { /* The unavailable row explains the failure. Other settings remain usable. */ }
  finally {
    if (ticket.outcome() !== 'cancelled' && ticket.outcome() !== 'superseded') {
      if (ticket.outcome() === 'pending') request.cancel()
      loading.value = false
    }
  }
}, { immediate: true })

const rows = computed(() => {
  if (blocked.value) return []
  return restoreRows(props.data, target.value, catalog.value, loading.value).concat(props.axes ?? [])
})
const changes = computed(() => rows.value.filter(selectable))
const same = computed(() => rows.value.filter(r => !r.reason && !r.missing && !selectable(r)))
const summary = computed(() => same.value.filter(r => r.id !== 'prompt' && r.id !== 'negative').slice(0,3).map(r => r.to).join(' · '))
const skipped = computed(() => rows.value.filter(r => r.reason))
const missing = computed(() => rows.value.filter(r => r.missing).map(r => r.label))
const full = ref(false), busy = ref(false), message = ref('')
const inspect = ref(false)
const checked = ref<string[]>([])
const chosen = computed(() => changes.value.filter(r => checked.value.includes(r.id)))
const all = computed(() => chosen.value.length > 0 && chosen.value.length === changes.value.length)
const keep = computed(() => {
  const rest = changes.value.filter(r => !checked.value.includes(r.id)).map(r => r.label)
  if (!chosen.value.length) return '현재 설정을 모두 유지합니다.'
  if (!rest.length) return '선택한 설정만 바꾸며 이미지는 생성하지 않습니다.'
  return rest.slice(0, 3).join(' · ') + (rest.length > 3 ? ' 외 ' + (rest.length - 3) + '개' : '') + ' 유지'
})
const diffs = computed(() => Object.fromEntries(changes.value.filter(r => r.prompt).map(r => {
  const diff = compareImageTags(r.from, r.to)
  return [r.id, { changed: !!(diff.added.length || diff.removed.length),
    added: diff.added.join(', '), removed: diff.removed.join(', ') }]
})))

watch([() => props.data, () => target.value.backendId, () => target.value.family], () => {
  checked.value = changes.value.filter(r => r.auto).map(r => r.id)
  message.value = ''
  full.value = false
  inspect.value = false
}, { immediate: true })
function toggleAll() {
  checked.value = all.value ? [] : changes.value.map(r => r.id)
}
async function apply() {
  if (busy.value || !chosen.value.length) return
  busy.value = true
  try {
    await restore.apply(chosen.value, props.data.filename)
    emit('applied')
  } catch (error) { message.value = (error as Error).message }
  finally { busy.value = false }
}
</script>
<style scoped src="./restorePanel.css"></style>
