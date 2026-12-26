<template>
  <div class="pe-raw" :class="{ composing }">
    <div ref="ink" class="pe-ink" aria-hidden="true"><template v-for="p in parts" :key="p.index">{{ text.slice(parts[p.index - 1]?.end ?? 0,p.start) }}<span
      :data-index="p.index" :data-lora="p.lora?.name"
      :class="['pe-' + p.tone, { duplicate:p.duplicate, conflict:p.conflict, changed:p.changed, selected:p.index === selected }]"
      :style="shade(p)">{{ p.raw }}</span></template>{{ text.slice(parts[parts.length - 1]?.end ?? 0) }}{{ text.endsWith('\n') ? '\u200b' : '' }}</div>
    <textarea ref="field" v-model="model" data-prompt-undo class="total-prompt" rows="3"
      spellcheck="false" autocapitalize="off" autocomplete="off" aria-label="최종 프롬프트" placeholder="최종 프롬프트"
      @compositionstart="composing=true" @compositionend="composing=false" @blur="composing=false"
      @pointermove="hover" @pointerleave="emit('preview')" @pointerdown="emit('preview')"
      @scroll="syncScroll" @keyup="remember" @pointerup="remember" @click="inspect"
      @select="remember" @input="remember" />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import type { DisplayPart } from '../../utils/promptDiagnostics'
import { isImeComposing } from '../../utils/imeComposition'

const props = defineProps<{ text:string; parts:DisplayPart[]; selected:number }>()
const emit = defineEmits<{
  input: [text:string]
  preview: [name?:string, anchor?:DOMRect]
  caret: [pos:number]
  inspect: [index:number]
}>()
const field = ref<HTMLTextAreaElement>()
const ink = ref<HTMLElement>()
const composing = ref(false)
const model = computed({ get: () => props.text, set: text => emit('input',text) })

function shade(p:DisplayPart) {
  if (p.comment || p.weight <= 1) return
  const strength = Math.round(Math.min(34, 7 + (p.weight - 1) * 36))
  return { backgroundColor:'color-mix(in srgb, var(--ink) ' + strength + '%, transparent)' }
}
function remember(e:Event) {
  const t = field.value
  if (!t || composing.value || isImeComposing(e as KeyboardEvent)) return
  emit('caret', t.selectionDirection === 'backward' ? t.selectionStart : t.selectionEnd)
}
function syncScroll() {
  if (!ink.value || !field.value) return
  ink.value.scrollTop = field.value.scrollTop
  ink.value.scrollLeft = field.value.scrollLeft
  emit('preview')
}
watch(() => props.text, () => nextTick(syncScroll))
function inspect(e:MouseEvent) {
  const t = field.value
  if (!t || t.selectionStart!==t.selectionEnd || composing.value || !ink.value) return
  const p=props.parts.find(p=>p.start<=t.selectionStart && p.end>=t.selectionStart)
  if (!p || !(p.lora || p.weight!==1 || p.wildcard)) return
  const span=ink.value.querySelector<HTMLElement>('[data-index="' + p.index + '"]')
  if (span && Array.from(span.getClientRects()).some(r => e.clientX>=r.left-1 && e.clientX<=r.right+1
    && e.clientY>=r.top-3 && e.clientY<=r.bottom+3)) emit('inspect',p.index)
}
function hover(e:PointerEvent) {
  if (e.pointerType !== 'mouse' || e.buttons || composing.value) return
  const spans = ink.value?.querySelectorAll<HTMLElement>('[data-lora]')
  if (!spans?.length) return
  for (const span of spans) {
    for (const b of span.getClientRects()) {
      if (e.clientX >= b.left && e.clientX <= b.right && e.clientY >= b.top-2 && e.clientY <= b.bottom+2) {
        emit('preview',span.dataset.lora,b)
        return
      }
    }
  }
  emit('preview')
}

let saved: {text:string; start:number; end:number; direction:HTMLTextAreaElement['selectionDirection']; top:number} | undefined
function save() {
  const t = field.value
  if (t) saved = { text:t.value, start:t.selectionStart, end:t.selectionEnd, direction:t.selectionDirection, top:t.scrollTop }
}
function reveal(p?:DisplayPart, focus=false) {
  const t = field.value
  if (!t) return
  if (focus) t.focus({ preventScroll:true })
  if (saved?.text === t.value && (!p || saved.start!==saved.end || (p.start<=saved.start && saved.end<=p.end))) {
    t.setSelectionRange(saved.start,saved.end,saved.direction)
    t.scrollTop = saved.top
  } else if (p) {
    t.setSelectionRange(p.end,p.end)
    const span = ink.value?.querySelector<HTMLElement>('[data-index="' + p.index + '"]')
    if (span && (span.offsetTop < t.scrollTop || span.offsetTop + span.offsetHeight > t.scrollTop + t.clientHeight))
      t.scrollTop = span.offsetTop + span.offsetHeight - t.clientHeight / 2
  }
  saved = undefined
  syncScroll()
}
defineExpose({save,reveal})
</script>

<style scoped>
.pe-raw {
  position: relative; border-radius: calc(var(--pe-corner) + 2px); overflow: hidden;
  border: 1px solid var(--pe-edge); background: var(--bg-input);
}
.pe-raw:focus-within { border-color: var(--accent); }
.pe-raw .pe-ink, .pe-raw textarea.total-prompt {
  box-sizing: border-box; display: block; width: 100%; min-width: 0; padding: 9px 10px;
  margin: 0; border: 0; border-radius: 0; resize: none; box-shadow: none; outline: none;
  font: 400 var(--fs-body)/1.65 var(--font-mono, Consolas, monospace);
  font-variant-ligatures: none; letter-spacing: 0; word-spacing: 0; tab-size: 4;
  white-space: pre-wrap; overflow-wrap: break-word; word-break: normal; text-align: left;
  overflow: hidden auto; scrollbar-gutter: stable; text-transform: none; text-indent: 0;
}
.pe-ink { pointer-events: none; user-select: none; min-height: 82px; max-height: 234px; color: var(--text-secondary); }
.pe-ink::-webkit-scrollbar-thumb, .pe-ink::-webkit-scrollbar-track { background: transparent; }
.pe-ink span { font: inherit; color: var(--ink); border-radius: 2px; text-underline-offset: 3px; }
.pe-ink span[data-lora] { text-decoration: underline dotted; background: color-mix(in srgb,var(--ink) 10%,transparent); }
.pe-ink span.duplicate { text-decoration: underline dotted var(--state-warn-fg) 2px; }
.pe-ink span.conflict { text-decoration: underline wavy var(--state-alert-fg) 1px; }
.pe-ink span.changed { box-shadow: inset 0 -2px 0 var(--pe-ai); }
.pe-ink span.selected { outline: 1px solid var(--ink); }
.pe-raw textarea.total-prompt {
  position: absolute; inset: 0; height: 100%; background: transparent;
  color: transparent; caret-color: var(--text-primary); transition: none;
}
.pe-raw textarea.total-prompt::selection { color: var(--on-accent); background: var(--accent-fill); }
.pe-raw.composing .pe-ink { visibility: hidden; }
.pe-raw.composing textarea.total-prompt { color: var(--text-primary); }
@media (forced-colors:active) {
  .pe-ink { visibility: hidden; }
  .pe-raw textarea.total-prompt { color: CanvasText; caret-color: CanvasText; }
}
</style>
