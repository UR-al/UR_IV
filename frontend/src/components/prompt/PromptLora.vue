<template>
  <Teleport to="body" :disabled="!anchor">
    <aside ref="card" class="pe-lora-detail" :class="{ floating:anchor }" :role="anchor ? 'tooltip' : 'status'"
      :style="anchor ? position : undefined">
      <strong v-if="anchor"><Icon name="layers" /> {{ name }}</strong>
      <span v-if="!item">LoRA 정보 확인 중…</span>
      <span v-else-if="item.status==='missing'">현재 LoRA 목록에서 찾을 수 없어요.</span>
      <span v-else-if="item.status==='ambiguous'">같은 이름의 LoRA가 여러 개예요. 하위 폴더 이름까지 지정해 주세요.</span>
      <span v-else-if="item.status!=='found'">LoRA 정보를 불러오지 못했어요.</span>
      <template v-else>
        <span v-if="item.filename || item.title!==name">{{ item.filename || item.title }}</span>
        <div v-if="info">{{ info }}</div>
        <div v-if="item.triggers?.length" class="pe-words">트리거 · {{ item.triggers.join(', ') }}</div>
        <div v-if="item.images?.length" class="pe-images">
          <img v-for="(src,i) of item.images" :key="i" :src="src" :alt="name + ' 예시 ' + (i+1)" @load="place" />
        </div>
        <small v-else>로컬 예시 이미지 없음</small>
      </template>
    </aside>
  </Teleport>
</template>
<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch, type CSSProperties } from 'vue'
import { getBackend, onBackendEvent } from '../../bridge.js'
import { createLatestRequest } from '../../utils/bridgeRequest'

interface Detail {
  requestId?:string
  status:string
  size?:number
  title?:string
  filename?:string
  base?:string
  source?:string
  triggers?:string[]
  images?:string[]
}
const props = defineProps<{ name:string; anchor?:DOMRect }>()
const emit = defineEmits<{ready:[]}>()
const item = shallowRef<Detail>()
const card = ref<HTMLElement>()
const info = computed(() => {
  const d=item.value
  return [d?.base,d?.source,d?.size ? (d.size/1048576).toFixed(1)+' MB' : ''].filter(Boolean).join(' · ')
})
const request = createLatestRequest<Detail>({ prefix:'prompt-lora',timeoutMs:12500 })
const position = ref<CSSProperties>({visibility:'hidden'})
let observer:ResizeObserver|undefined
function place() {
  if (!card.value || !props.anchor) return
  const a=props.anchor, b=card.value.getBoundingClientRect()
  const z=Number(document.documentElement.style.zoom) || 1
  const left = a.right + b.width + 12 < innerWidth ? a.right+9 : a.left-b.width-9 > 0 ? a.left-b.width-9 : a.left
  const top = left === a.left ? (a.bottom+b.height+12 < innerHeight ? a.bottom+8 : a.top-b.height-8) : a.top-12
  position.value={
    left:Math.max(6,Math.min(left,innerWidth-b.width-6))/z+'px',
    top:Math.max(6,Math.min(top,innerHeight-b.height-6))/z+'px',
  }
}
let off: (()=>void)|undefined
onMounted(() => {
  if (props.anchor) {
    observer = new ResizeObserver(place)
    if (card.value) observer.observe(card.value)
    place()
  }
  off=onBackendEvent('promptLoraReady',request.receive)
  watch(() => props.name, async name => {
    item.value=undefined
    const ticket=request.begin()
    try {
      const backend=await getBackend()
      if (ticket.id !== request.currentId) return
      if (!backend?.requestPromptLora) throw new Error('unavailable')
      backend.requestPromptLora(name,ticket.id)
      const result=await ticket.done
      if (ticket.outcome()==='cancelled' || ticket.outcome()==='superseded') return
      item.value=result ?? {status:'error'}
      if (!props.anchor) nextTick(() => emit('ready'))
    } catch {
      if (request.currentId===ticket.id) { request.cancel(); item.value={status:'error'} }
    }
  },{immediate:true})
})
onUnmounted(() => { request.cancel(); off?.(); observer?.disconnect() })
</script>
<style scoped>
.pe-lora-detail {
  color: var(--text-secondary); display: grid; gap: 5px; font-size: var(--fs-label);
  line-height: 1.5; overflow-wrap: anywhere; min-width: 0;
}
.pe-lora-detail.floating {
  position: fixed; z-index: 9500; width: min(258px,90vw); max-height: 90vh; overflow: hidden;
  border: 1px solid color-mix(in srgb,var(--accent) 35%,var(--border)); border-radius: var(--radius-card,12px);
  background: var(--bg-card); box-shadow: 0 12px 36px rgb(0 0 0 / 26%); pointer-events: none; padding: 12px;
}
.pe-lora-detail strong { color: var(--accent); font-size: var(--fs-body); }
.pe-lora-detail small { color: var(--text-muted); }
.pe-words { color: var(--text-primary); }
.pe-images { display: flex; gap: 6px; }
.pe-images img { object-fit: contain; height: 116px; min-width: 0; flex: 1; border-radius: var(--radius-base); background: var(--bg-input); }
</style>
