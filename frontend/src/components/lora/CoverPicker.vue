<template>
  <div class="cover-picker">
    <div class="cover-tabs" role="group" aria-label="대표 이미지 위치">
      <button v-for="(tab, i) in tabs" :key="tab" type="button" class="lc-btn" :aria-pressed="source === i"
        @click="choose(i)">{{ tab }}</button>
    </div>
    <p v-if="loading" role="status">이미지를 불러오는 중…</p>
    <p v-else-if="!pictures.length">{{ error || '선택할 이미지가 없습니다.' }}</p>
    <template v-else>
      <input v-model="query" type="search" class="lc-input" placeholder="파일 이름 검색" aria-label="파일 이름 검색" />
      <div class="cover-choices">
        <button v-for="path in filtered.slice(0, limit)" :key="path" type="button" :title="path"
          :aria-label="path.split(/[\\/]/).pop()" :aria-pressed="path === current" @click="emit('pick', path)">
          <CombinationArt :path="path" mini />
          <Icon v-if="path === current" name="check" />
        </button>
      </div>
      <p v-if="!filtered.length">일치하는 이미지가 없습니다.</p>
      <button v-if="filtered.length > limit" type="button" class="lc-btn more" @click="limit += 48">더 보기 · {{ filtered.length - limit }}장 남음</button>
    </template>
    <p v-if="source === 1" class="lc-sub" :title="folder">{{ folder || 'Gallery 출력 폴더' }}</p>
    <p class="lc-sub">원본 경로만 연결됩니다. 파일을 이동한 경우 다시 선택하세요.</p>
  </div>
</template>
<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { getBackend, onBackendEvent } from '../../bridge.js'
import { recordListedMediaVersions } from '../../utils/mediaVersions'
import { useLoraWorkspace } from '../../composables/loraWorkspace'
import CombinationArt from './CombinationArt.vue'
defineProps<{ current: string }>()
const emit = defineEmits<{ pick: [path: string] }>()
const workspace = useLoraWorkspace()
const tabs = ['히스토리','Gallery','Favorites']
const source = ref(0), folder = ref(''), loading = ref(false), error = ref(''), query = ref(''), limit = ref(48)
const images = ref<string[]>([])
const pictures = computed(() => {
  const paths = source.value ? images.value : [workspace.current.value, ...workspace.history.value]
  return [...new Set(paths.filter(path => typeof path === 'string' && /\.(?:png|jpe?g|webp|bmp|gif|tiff)$/i.test(path)))]
})
const filtered = computed(() => {
  const q = query.value.trim().toLowerCase()
  return q ? pictures.value.filter(s => s.split(/[\\/]/).pop()!.toLowerCase().includes(q)) : pictures.value
})
watch(query, () => { limit.value = 48 })
let ticket = 0
let timer: ReturnType<typeof setTimeout> | undefined
function finish(files: unknown, message = '') {
  clearTimeout(timer)
  images.value = Array.isArray(files) ? files : []
  loading.value = false
  error.value = message
}
const off = onBackendEvent('galleryImagesReady', (raw: string) => {
  if (source.value !== 1 || !loading.value) return
  try {
    const data = JSON.parse(raw)
    if (data.folder !== folder.value || !Array.isArray(data.files)) return
    recordListedMediaVersions(data.files, data.versions)
    finish(data.files)
  } catch { finish([], '이미지 목록을 확인하세요.') }
})
async function choose(i: number) {
  const key = ++ticket
  source.value = i
  query.value = ''
  limit.value = 48
  finish([])
  if (!i) return
  loading.value = true
  timer = setTimeout(() => { ticket++; finish([], '응답이 늦어지고 있습니다. 다시 시도하세요.') }, 15000)
  try {
    const backend = await getBackend()
    if (key !== ticket) return
    if (i === 1 && backend?.getLastGalleryFolder && backend?.requestGalleryImages) {
      backend.getLastGalleryFolder((value: string) => {
        if (key !== ticket) return
        folder.value = value || ''
        if (!folder.value) finish(workspace.history.value)
        else backend.requestGalleryImages(folder.value)
      })
    } else if (i === 2 && backend?.getFavorites) {
      backend.getFavorites((json: string) => {
        if (key !== ticket) return
        try { finish(JSON.parse(json)) } catch { finish([], '즐겨찾기 목록을 확인하세요.') }
      })
    } else finish([], '이미지 목록에 연결할 수 없습니다.')
  } catch { if (key === ticket) finish([], '이미지 목록에 연결할 수 없습니다.') }
}
onUnmounted(() => { ticket++; clearTimeout(timer); off() })
</script>
<style scoped>
.cover-tabs { display: flex; flex-wrap: wrap; gap: 6px; }
.cover-picker { display: grid; gap: 10px; }
.cover-picker p { margin: 0; overflow-wrap: anywhere; }
.cover-choices { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(88px,100%),1fr)); gap: 8px; padding: 3px; }
.cover-choices button { position: relative; aspect-ratio: 1; border: 0; padding: 0; background: none; cursor: pointer; border-radius: 7px; }
.cover-choices button:is(:hover,[aria-pressed=true]) { outline: 2px solid var(--accent); outline-offset: 1px; }
.cover-choices button > .icon { position: absolute; top: 5px; left: 5px; padding: 2px; font-size: 18px; color: var(--on-accent); background: var(--accent-fill); border-radius: 5px; }
</style>
