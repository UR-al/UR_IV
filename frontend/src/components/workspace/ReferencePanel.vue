<template>
  <WorkspaceAccordion id="workspace-references" title="레퍼런스 · 합성" icon="sparkles" :detail="referenceImages.length + ' / ' + limit + '장'">
    <div class="ws-controls">
      <label v-if="choices.length > 1">참조 방식
        <select :value="method" @change="setMethod(($event.target as HTMLSelectElement).value as ReferenceMethod)">
          <option v-for="item in choices" :key="item[0]" :value="item[0]">{{ item[1] }}</option>
        </select>
      </label>
      <div class="reference-drop" @dragover.prevent @drop.prevent="onDrop">
        <ol v-if="referenceImages.length">
          <li v-for="(path, i) in referenceImages" :key="path" draggable="true"
            @dragstart="startDrag($event, i)" @dragover.prevent @drop.stop.prevent="onDrop($event, i)">
            <img :src="mediaUrl(path)" alt="" draggable="false" />
            <div class="file"><strong>{{ activeFamily === 'qwen' ? qwenSlot(i) : '참조 ' + (i+1) }}</strong>
              <span :title="path">{{ path.split(/[\\/]/).pop() }}</span></div>
            <button type="button" title="앞으로" :disabled="i === 0" @click="move(i, i-1)"><Icon name="arrow-up" size="13" /></button>
            <button type="button" title="뒤로" :disabled="i === referenceImages.length - 1" @click="move(i, i+1)"><Icon name="arrow-down" size="13" /></button>
            <button type="button" :aria-label="'참조 ' + (i+1) + ' 삭제'" @click="setReferences(referenceImages.filter((_, j) => i !== j))"><Icon name="close" size="13" /></button>
          </li>
        </ol>
        <button type="button" class="add-reference" :disabled="busy || referenceImages.length >= limit" @click="picker?.click()">
          <Icon name="upload" size="15" />{{ busy ? '이미지 가져오는 중…' : '이미지를 끌어오거나 선택' }}
        </button>
        <input ref="picker" type="file" accept="image/png,image/jpeg,image/webp,image/bmp" multiple hidden @change="onPick" />
      </div>
      <small v-if="activeFamily === 'anima' && method === 'siglip2'">SigLIP2는 참조 한 장을 사용합니다.</small>
      <small v-if="activeFamily === 'qwen'">{{ editRoute ? '편집 원본이 <image1>입니다. 의상 이미지는 첫 참조 슬롯에 넣으세요.' : '의상 교체 시 첫 번째 이미지는 인물, 두 번째 이미지는 의상입니다.' }}</small>
      <small v-if="referenceImages.length > limit" role="status">현재 방식에서는 {{ limit }}장까지 사용합니다. 초과한 참조를 제거하세요.</small>
      <label class="ws-check"><input v-model="preserveAlpha" type="checkbox" /> 원본 PNG 알파 복원</label>
      <small>복원을 켜면 참조 PNG의 투명도를 유지하고 {{ activeFamily === 'qwen' ? '첫 번째 이미지의 알파를 결과에 적용합니다.' : '마스크 편집 결과에 원본의 알파를 적용합니다.' }}</small>
      <div v-if="activeFamily === 'qwen'" class="clothing">
        <label>의상 범위
          <select v-model="scope"><option value="top">상의</option><option value="bottom">하의</option><option value="full">전체</option></select>
        </label>
        <button type="button" @click="applyClothing">의상 교체 지시 적용</button>
      </div>
      <small v-if="feedback" role="status">{{ feedback }}</small>
    </div>
  </WorkspaceAccordion>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { onBackendEvent } from '../../bridge.js'
import { requestAction } from '../../stores/widgetStore.js'
import { useWorkspaceFamily, type ReferenceMethod } from '../../composables/useWorkspaceFamily'
import { droppedImagePaths, importDroppedImage, newPaths } from '../../utils/dropPaths'
import { mediaUrl } from '../../utils/media.js'
import WorkspaceAccordion from './WorkspaceAccordion.vue'

const { activeFamily, referenceImages, setReferences, appendReferences, method, setMethod, preserveAlpha, applyClothingInstruction } = useWorkspaceFamily()
const adapters = {
  anima: [['snapref', 'SnapRef v2s'], ['siglip2', 'SigLIP2']],
  moss: [['snapref', 'snapref_moss'], ['i2i', 'MOSSi2iReference']],
  krea2: [['reference', 'krea-reference'], ['edit', 'Krea2Edit']],
  qwen: [], sdxl: [],
}
const choices = computed(() => adapters[activeFamily.value])
const route = useRoute()
const editRoute = computed(() => route.name === 'i2i' || route.name === 'inpaint')
const limit = computed(() => {
  if (activeFamily.value === 'anima' && method.value === 'siglip2') return 1
  if (activeFamily.value === 'qwen' && editRoute.value) return 3
  return 4
})
function qwenSlot(index: number) { return '<image' + (index + (editRoute.value ? 2 : 1)) + '>' }
const scope = ref<'full' | 'top' | 'bottom'>('full')
const feedback = ref('')
const busy = ref(false)
const picker = ref<HTMLInputElement | null>(null)
const dragType = 'application/x-uriv-workspace-slot'
function move(from: number, to: number) {
  const paths = [...referenceImages.value]
  if (![from, to].every(i => Number.isInteger(i) && i >= 0 && i < paths.length)) return
  paths.splice(to, 0, paths.splice(from, 1)[0])
  setReferences(paths)
}
function startDrag(event: DragEvent, index: number) {
  event.dataTransfer?.setData(dragType, String(index))
}
async function importImages(paths: string[], files: File[]) {
  if (busy.value) return
  busy.value = true
  feedback.value = ''
  const id = activeFamily.value
  const original = [...referenceImages.value]
  const max = limit.value
  const accepted = newPaths(original, paths).slice(0, Math.max(0, max - original.length))
  let error = ''
  try {
    for (const file of files) {
      if (original.length + accepted.length >= max) break
      const path = await importDroppedImage(file)
      if (!original.includes(path) && !accepted.includes(path)) accepted.push(path)
    }
  } catch (err) {
    error = err instanceof Error ? err.message : '이미지를 가져오지 못했습니다.'
  } finally {
    const added = appendReferences(id, accepted, id === activeFamily.value ? limit.value : max)
    if (id === activeFamily.value) {
      feedback.value = error || (added ? '' : '참조 한도는 ' + max + '장입니다. 중복 이미지는 한 번만 추가됩니다.')
    }
    busy.value = false
  }
}
function onPick(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files || [])
  input.value = ''
  if (files.length) void importImages([], files)
}
function onDrop(event: DragEvent, to = referenceImages.value.length - 1) {
  const transfer = event.dataTransfer
  if (!transfer) return
  const index = transfer.getData(dragType)
  if (index !== '') { move(Number(index), to); return }
  const { paths, unresolved } = droppedImagePaths(transfer)
  const files = unresolved ? Array.from(transfer.files).filter(f => !(f as File & { path?: string }).path && (/^image\//.test(f.type) || /\.(png|jpe?g|webp|bmp)$/i.test(f.name))).slice(-unresolved) : []
  if (paths.length || files.length) void importImages(paths, files)
}
let requestId = ''
let requestRoute = ''
let stop: (() => void) | undefined
watch(activeFamily, () => { feedback.value = ''; requestId = '' })
onMounted(() => {
  stop = onBackendEvent('qwenClothingSwapPrompt', (json: string) => {
    try {
      const value = JSON.parse(json)
      if (!requestId || value.requestId !== requestId || activeFamily.value !== 'qwen') return
      requestId = ''
      if (value.error) { feedback.value = String(value.error); return }
      if (typeof value.prompt !== 'string') return
      applyClothingInstruction(requestRoute, value.prompt, value.requestId)
      feedback.value = '메인 프롬프트에 의상 교체 지시를 적용했습니다.'
    } catch { feedback.value = '의상 교체 지시를 읽지 못했습니다.' }
  })
})
onUnmounted(() => stop?.())
function applyClothing() {
  requestRoute = String(route.name ?? 't2i')
  requestId = 'clothing-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8)
  requestAction('qwen_clothing_swap_prompt', { scope: scope.value, requestId })
}
</script>

<style scoped>
@import './workspacePanels.css';
.reference-drop { border: 1px dashed var(--border-strong); border-radius: var(--radius-base); padding: 6px; }
ol { display: grid; gap: 4px; margin: 0; padding: 0; list-style: none; }
li { display: flex; align-items: center; gap: 3px; min-width: 0; cursor: grab; }
li img { width: 32px; height: 32px; border-radius: 4px; object-fit: contain; background: var(--bg-input); }
.file { display: grid; min-width: 0; flex: 1; }
.file span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-muted); }
.file strong { font-size: var(--fs-label); }
li button { padding: 3px; }
.add-reference { width: 100%; display: flex; justify-content: center; align-items: center; gap: 5px; }
ol + .add-reference { margin-top: 5px; }
.clothing { display: grid; gap: 6px; }
</style>
