<template>
  <section ref="editor" class="prompt-editor" aria-label="최종 프롬프트 편집기" @keydown="shortcut">
    <div class="pe-heading">
      <strong title="// 줄 주석 · /* 블록 주석 */ 은 생성에 보내지 않습니다">최종 프롬프트</strong>
      <div class="pe-modes" :class="{ tags }" role="group" aria-label="편집 방식">
        <button :aria-pressed="!tags" aria-keyshortcuts="Control+Shift+Enter"
          @click="switchMode(false)">원문 강조</button>
        <button :aria-pressed="tags" aria-keyshortcuts="Control+Shift+Enter"
          @click="switchMode(true)">태그 편집</button>
      </div>
      <button class="pe-icon pe-quiet pe-expand" :aria-pressed="expanded" :aria-label="expanded ? '편집 너비 복원' : '편집 영역 넓히기'"
        :title="expanded ? '편집 너비 복원' : '편집 영역 넓히기'" @click="resize">
        <Icon :name="expanded ? 'arrows-horizontal' : 'enlarge'" />
      </button>
    </div>
    <PromptRaw v-show="!tags" ref="raw" :parts="parts" :text="text" :selected="activeIndex"
      @input="type" @caret="remember" @inspect="inspect" @preview="preview" />
    <PromptTagList v-if="tags && !report.incomplete" ref="list" :parts="parts" :selected="activeIndex"
      @choose="choose" @rename="rename" @add="add" @move="move" @preview="preview"
      @remove="i => apply({kind:'remove',indices:[i]},i,true)" />
    <div v-if="report.incomplete" class="pe-info pe-warning" role="status">
      닫히지 않은 괄호나 주석을 확인해 주세요. 고치는 동안 원문은 그대로 유지돼요.
      <button v-if="tags" @click="switchMode(false)">원문으로</button>
    </div>
    <div class="pe-badges">
      <button v-if="report.duplicates.length" class="pe-badge pe-dup" :aria-pressed="panel==='dup'"
        :disabled="report.incomplete" @click="toggle('dup')"><Icon name="cards" /> 중복 {{ report.duplicates.length }}</button>
      <button v-if="report.conflicts.length" class="pe-badge pe-conflict" :aria-pressed="panel==='clash'"
        :disabled="report.incomplete" @click="toggle('clash')"><Icon name="alert" /> 충돌 {{ report.conflicts.length }}</button>
      <button v-if="report.loras.length" class="pe-badge pe-lora" :aria-pressed="panel==='loras' || !!selected?.lora"
        :disabled="report.incomplete" @click="pickLora"><Icon name="layers" /> LoRA {{ report.loras.length }}</button>
      <button v-if="changes.length" class="pe-badge pe-ai" :aria-pressed="panel==='changes'"
        :disabled="report.incomplete" @click="toggle('changes')"><Icon name="sparkles" /> AI {{ changes.length }}</button>
      <span v-if="!report.duplicates.length && !report.conflicts.length && !report.loras.length && !changes.length"
        class="pe-count"><Icon name="tag" /> 태그 {{ report.tags.length }}</span>
      <button class="pe-icon pe-quiet pe-legend" :aria-pressed="panel==='legend'" title="태그 색상과 표시 안내"
        aria-label="태그 색상과 표시 안내" @click="toggle('legend')"><Icon name="palette" :size="16" /></button>
    </div>
    <div v-if="panel==='add' || panel==='rename'" class="pe-inspector">
      <PromptTagInput :key="panel + cursor" :editing="panel==='rename'" :initial="panel === 'rename' ? current?.raw ?? '' : ''"
        @save="saveTag" @cancel="close" />
    </div>
    <div v-else-if="selected" :class="['pe-inspector','pe-' + selected.tone]">
      <div class="pe-row pe-detail-head">
        <strong class="pe-detail-name">{{ selected.label }}</strong>
        <small>{{ categoryNames[selected.tone] }}</small>
        <button class="pe-icon pe-quiet" aria-label="태그 정보 닫기" @click="close"><Icon name="close" /></button>
      </div>
      <PromptLora v-if="selected.lora" :name="selected.lora.name" @ready="revealControls" />
      <div v-if="selected.tunable" class="pe-weight">
        <span class="pe-weight-label">가중치</span>
        <button class="pe-icon" title="가중치 0.05 낮추기" aria-label="가중치 0.05 낮추기"
          :disabled="selected.weight <= minimum" @click="setWeight(selected.weight-.05)"><Icon name="minus" /></button>
        <input type="range" v-motif-range :min="minimum" :max="maximum" step=".05" :value="draft ?? selected.weight"
          :aria-label="selected.label + ' 가중치'" @input="draft=($event.target as HTMLInputElement).valueAsNumber"
          @change="setWeight(($event.target as HTMLInputElement).valueAsNumber)" @pointercancel="draft=undefined" />
        <button class="pe-icon" title="가중치 0.05 높이기" aria-label="가중치 0.05 높이기"
          :disabled="selected.weight >= maximum" @click="setWeight(selected.weight+.05)"><Icon name="plus" /></button>
        <output>{{ displayWeight(draft ?? selected.weight) }}</output>
      </div>
      <div class="pe-options">
        <button :disabled="prev < 0" aria-label="앞으로 이동" @click="move(cursor,prev)">
          <Icon name="arrow-left" /><span class="pe-dir-label">앞으로</span>
        </button>
        <button :disabled="next < 0" aria-label="뒤로 이동" @click="move(cursor,next)">
          <Icon name="arrow-right" /><span class="pe-dir-label">뒤로</span>
        </button>
        <button v-if="selected.tunable" title="가중치 초기화" :disabled="selected.weight===1" @click="setWeight(1)">1.0</button>
        <button v-if="selected.wildcard" class="pe-icon" aria-label="와일드카드 열기"
          @click="openWildcard(selected.wildcard,selected.raw)"><Icon name="dice" /></button>
        <button class="pe-icon" title="태그 수정" aria-label="태그 수정" @click="rename(cursor)"><Icon name="pencil" /></button>
        <button class="pe-icon pe-quiet pe-delete" title="태그 삭제" aria-label="태그 삭제" @click="remove([cursor],false)">
          <Icon name="trash" />
        </button>
      </div>
      <div v-if="tags" class="pe-key-hint">드래그 또는 Alt + 방향키로 순서 변경</div>
    </div>
    <PromptIssues v-else-if="panel && panel!=='tag'" :panel="panel" :report="report"
      :targets="panel==='loras' ? report.loras : changes" :revisions="changed"
      @select="choose" @remove="remove" @close="close" @clear="emit('clear');close()" />
    <div v-if="message" class="pe-info" role="status">{{ message }}</div>
    <PromptLora v-if="peek" :name="peek.name" :anchor="peek.anchor" />
  </section>
</template>

<script setup lang="ts">
import { vMotifRange } from '../../theme/controls/motifRange'
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import { LEFT_WIDTH_DEFAULT, LEFT_WIDTH_MAX, useWorkspacePanels } from '../../composables/useWorkspacePanels'
import { atWeight, displayWeight, editPrompt, partAt, parsePrompt, type PromptEdit } from '../../utils/promptEditor'
import { categoryNames, categoryOf, inspectPrompt, type CategoryLookup, type DisplayPart } from '../../utils/promptDiagnostics'
import { isImeComposing } from '../../utils/imeComposition'
import { useInstantWildcards } from '../../composables/useInstantWildcards'
import { appModalStack } from '../../utils/modalStack'
import PromptRaw from './PromptRaw.vue'
import PromptTagList from './PromptTagList.vue'
import PromptTagInput from './PromptTagInput.vue'
import PromptIssues from './PromptIssues.vue'
import PromptLora from './PromptLora.vue'
import type { Suggestion } from '../../utils/promptReview'

const props = defineProps<{ text:string; negative:string; lookup:CategoryLookup; changed:Suggestion[] }>()
const emit = defineEmits<{
  edit: [text:string, op?:PromptEdit]
  negative: [text:string]
  clear: []
  'open-wildcard': [name:string]
}>()
const raw = ref<InstanceType<typeof PromptRaw>>()
const list = ref<InstanceType<typeof PromptTagList>>()
const editor = ref<HTMLElement>()
const report = computed(() => inspectPrompt(props.text,props.negative))
const parts = computed<DisplayPart[]>(() => {
  const markers = new Set(props.changed.map(c=>c.raw))
  return report.value.parts.map(p => ({
    ...p, tone:categoryOf(p,props.lookup), duplicate:report.value.repeated.has(p.index),
    conflict:report.value.clashing.has(p.index), changed:markers.has(p.raw),
  }))
})
const changes = computed(() => parts.value.filter(p => p.changed))
function showChanges() {
  if (!changes.value.length) return
  close()
  panel.value='changes'
}
defineExpose({ showChanges })
// Only scroll within the prompt column, above the fixed generation footer.
function revealControls() {
  const box=editor.value?.closest<HTMLElement>('.panel-scroll')
  const inspector=editor.value?.querySelector<HTMLElement>('.pe-inspector')
  if (!box || !inspector || !inspector.offsetHeight) return
  const b=box.getBoundingClientRect(), r=inspector.getBoundingClientRect()
  const scale=Number(document.documentElement.style.zoom)||1
  const delta=Math.min(r.bottom-b.bottom+10,r.top-b.top-12)
  if (delta>0) box.scrollTop+=delta/scale
}
type Panel = 'tag'|'rename'|'add'|'legend'|'dup'|'clash'|'loras'|'changes'|''
const panel = ref<Panel>('')
const tags = ref(false)
const caret = ref<number>()
const cursor = ref(-1)
const activeIndex = computed(() => panel.value === 'tag' || panel.value === 'rename' ? cursor.value : -1)
const current = computed(() => parts.value[cursor.value])
const selected = computed(() => panel.value==='tag' && !report.value.incomplete ? current.value : undefined)
const message = ref('')
watch([panel,cursor],() => nextTick(revealControls),{flush:'post'})
const draft = ref<number>()
const minimum = computed(() => Math.min(selected.value?.lora ? -1 : .1, selected.value?.weight ?? 1))
const maximum = computed(() => Math.max(2,selected.value?.weight ?? 1))
const prev = computed(() => neighbor(-1))
const next = computed(() => neighbor(1))
function neighbor(dir:number) {
  let i = cursor.value + dir
  while (parts.value[i]?.comment) i += dir
  return parts.value[i] ? i : -1
}
function close() { panel.value=''; draft.value=undefined; message.value=''; preview() }
function toggle(key:Panel) { const was=panel.value; close(); if (was!==key) panel.value=key }
function remember(pos:number) {
  caret.value=pos
  if (panel.value==='tag' && current.value && (pos<current.value.start || pos>current.value.end)) close()
}
function inspect(index:number) {
  if (report.value.incomplete) return
  close()
  cursor.value=index
  panel.value='tag'
}
function type(text:string) { close(); emit('edit',text) }
function choose(index:number, focus=false) {
  close()
  if (!parts.value[index] || parts.value[index].comment || report.value.incomplete) return
  cursor.value=index
  caret.value=parts.value[index].end
  panel.value='tag'
  if (tags.value) nextTick(() => list.value?.reveal(index,focus))
  else nextTick(() => raw.value?.reveal(current.value))
}
function pickLora() {
  if (selected.value?.lora) close()
  else if (report.value.loras.length===1) choose(report.value.loras[0].index)
  else toggle('loras')
}
function openWildcard(name:string,raw:string) {
  if (raw.startsWith('$$')) useInstantWildcards().openInstantWcManager(name)
  else emit('open-wildcard',name)
  nextTick(() => document.querySelector<HTMLButtonElement>('.wc-modal .close-btn')?.focus())
}
function add() { close(); panel.value='add' }
function rename(index:number) { close(); cursor.value=index; panel.value='rename' }
function saveTag(value:string) {
  if (parsePrompt(value).incomplete) { message.value='괄호와 주석이 닫혔는지 확인해 주세요.'; return }
  if (panel.value==='rename') apply({kind:'replace',index:cursor.value,value},cursor.value)
  else apply({kind:'append',value},parts.value.length)
}
function shortcut(e:KeyboardEvent) {
  if (isImeComposing(e) || appModalStack.isAnyOpen()) return
  if (e.key==='Enter' && !e.altKey && (e.ctrlKey || e.metaKey) && e.shiftKey && !(e.target instanceof HTMLInputElement)) {
    e.preventDefault(); e.stopPropagation()
    switchMode(!tags.value,true)
  } else if (e.key === 'Escape' && (panel.value || peek.value)) {
    e.stopPropagation(); close()
  } else if (e.key==='Escape' && tags.value) {
    e.stopPropagation(); switchMode(false,true)
  }
}
function switchMode(toTags:boolean,keyboard=false) {
  if (tags.value===toTags) return
  if (toTags && report.value.incomplete) { raw.value?.reveal(undefined,true); return }
  if (!tags.value) raw.value?.save()
  const old = current.value
  const keep = panel.value==='legend' || panel.value==='clash' || panel.value==='dup'
    || panel.value==='changes' || panel.value==='loras' ? panel.value : ''
  close()
  tags.value=toTags
  if (keep) { panel.value=keep; if (!tags.value) nextTick(() => raw.value?.reveal()); return }
  if (toTags) {
    const index = partAt(parts.value,caret.value)
    if (index >= 0) choose(index,keyboard)
    else add()
  } else nextTick(() => raw.value?.reveal(old,keyboard || matchMedia('(pointer:fine)').matches))
}

function setWeight(n:number) {
  draft.value=undefined
  const p = selected.value
  if (!p) return
  const value = atWeight(p,Math.min(maximum.value,Math.max(minimum.value,n)))
  if (value!==p.raw) apply({kind:'replace',index:p.index,value},p.index)
}
function move(from:number,to:number) {
  const focus = document.activeElement?.hasAttribute('data-part') ?? false
  apply({kind:'move',from,to},to,focus)
}
function remove(indices:number[],negative:boolean) {
  const op:PromptEdit={kind:'remove',indices}
  if (negative) emit('negative',editPrompt(props.negative,op))
  else apply(op,panel.value==='tag' ? cursor.value : undefined)
}
// Only exact, deliberate tag operations choose a new selection. Clear stale drafts on
// undo, a workspace change, AI application, or a different section being edited.
let expected:string|undefined
function apply(op:PromptEdit,index?:number,focus=false) {
  const text=editPrompt(props.text,op)
  if (text===props.text) {
    if (op.kind==='move') message.value='이 위치에서는 구분자를 확인한 뒤 원문에서 순서를 바꿔 주세요.'
    else if (panel.value==='rename') choose(cursor.value)
    return
  }
  message.value=''
  expected=text
  emit('edit',text,op)
  nextTick(() => {
    expected=undefined
    if (props.text!==text || index===undefined) return
    const dest = parts.value[Math.min(parts.value.length-1,index)]
    if (dest) choose(partAt(parts.value,dest.start),focus)
    else close()
  })
}
watch(() => props.text,value => {
  preview()
  draft.value=undefined
  if (value!==expected) {
    if (tags.value && report.value.incomplete) tags.value=false
    if (panel.value==='tag' || panel.value==='rename' || panel.value==='add') close()
    cursor.value=-1
  }
})
watch([report,changes],([r,marked]) => {
  if ((panel.value==='dup' && !r.duplicates.length) || (panel.value==='clash' && !r.conflicts.length)
    || (panel.value==='loras' && !r.loras.length) || (panel.value==='changes' && !marked.length)
    || (r.incomplete && panel.value!=='legend')) close()
})
const {leftWidth,setLeftWidth} = useWorkspacePanels()
let restoreWidth=LEFT_WIDTH_DEFAULT
const enlarged = ref<number>()
const expanded = computed(() => leftWidth.value === (enlarged.value ?? LEFT_WIDTH_MAX))
function resize() {
  if (expanded.value) { setLeftWidth(restoreWidth); enlarged.value=undefined }
  else { restoreWidth=leftWidth.value; setLeftWidth(LEFT_WIDTH_MAX); enlarged.value=leftWidth.value }
}

const peek = shallowRef<{name:string;anchor:DOMRect}>()
let timer:ReturnType<typeof setTimeout>|undefined
let pending = ''
function preview(name?:string,anchor?:DOMRect) {
  if (name && (pending===name || peek.value?.name===name || selected.value?.lora?.name===name)) return
  clearTimeout(timer)
  peek.value=undefined
  pending=''
  if (!name || !anchor) return
  pending=name
  timer=setTimeout(() => { peek.value={name,anchor}; pending='' },185)
}
function dismiss() { preview() }
onMounted(() => {
  window.addEventListener('blur',dismiss)
  window.addEventListener('scroll',dismiss,true)
  window.addEventListener('resize',dismiss)
})
onUnmounted(() => {
  dismiss()
  window.removeEventListener('blur',dismiss)
  window.removeEventListener('scroll',dismiss,true)
  window.removeEventListener('resize',dismiss)
})
</script>
<style src="./promptEditor.css"></style>
<style scoped>
.pe-warning { color: var(--state-warn-fg); margin-top: 5px; }
</style>
