<template>
  <form class="pe-entry" @submit.prevent="save">
    <div class="pe-row">
      <input ref="field" v-model="draft" :aria-label="editing ? '태그 수정' : '태그 추가'"
        :placeholder="editing ? '태그 수정' : '태그 추가…'" spellcheck="false"
        @input="suggest" @keydown="onKey" @blur="ac.close" @click="ac.close" />
      <button class="pe-icon pe-apply" type="submit" :disabled="!draft.trim()" :aria-label="editing ? '수정 적용' : '추가 적용'">
        <Icon name="check" :size="14" />
      </button>
      <button type="button" class="pe-icon pe-quiet" aria-label="입력 취소" @click="emit('cancel')">
        <Icon name="close" :size="14" />
      </button>
    </div>
    <div v-if="items.length" class="pe-suggestions" role="listbox" aria-label="태그 자동완성">
      <button v-for="(item,i) of items" :key="item.tag" type="button" role="option"
        :aria-selected="index === i" @mousedown.prevent @click="accept(item.tag)">
        {{ item.tag }} <small v-if="item.ko">{{ item.ko }}</small>
      </button>
    </div>
  </form>
</template>

<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref } from 'vue'
import { useTagAutocomplete } from '../../composables/useTagAutocomplete'
import { isImeComposing } from '../../utils/imeComposition'
import { isCaretMoveKey, isSameTagQuery, replaceTagToken, tagQueryAt, tagTokenAt, type TagQuery } from '../../utils/tagSuggest'
import { isCaretInComment } from '../../utils/promptComments'

const props = defineProps<{ editing: boolean; initial: string }>()
const emit = defineEmits<{ save: [value: string]; cancel: [] }>()
const draft = ref(props.initial)
const field = ref<HTMLInputElement>()
const ac = useTagAutocomplete()
const { items, index } = ac
let last: TagQuery | null = null
onMounted(() => { field.value?.focus(); field.value?.select() })
onUnmounted(ac.close)

function suggest() {
  const el = field.value
  if (!el || isCaretInComment(el.value, el.selectionStart ?? 0)) { ac.close(); return }
  last = tagQueryAt(el.value, el.selectionStart)
  ac.request(last.query, 'prompt-tag')
}
function accept(tag: string) {
  const el = field.value
  ac.close()
  if (!el || !isSameTagQuery(last, el.value, el.selectionStart)) return
  const next = replaceTagToken(el.value, tagTokenAt(el.value, el.selectionStart), tag)
  draft.value = next.text.replace(/, $/, '')
  nextTick(() => { el.focus(); el.setSelectionRange(next.caret, next.caret) })
}
function save() {
  if (draft.value.trim()) emit('save', draft.value.trim())
}
function onKey(e: KeyboardEvent) {
  if (isImeComposing(e)) return
  if (e.key==='Enter' && e.shiftKey && (e.metaKey || e.ctrlKey)) {
    e.stopPropagation(); e.preventDefault(); return
  }
  if (e.key === 'Escape') {
    e.stopPropagation()
    e.preventDefault()
    if (items.value.length) ac.close()
    else emit('cancel')
    return
  }
  if (items.value.length && ['ArrowDown', 'ArrowUp'].includes(e.key)) {
    e.preventDefault()
    ac.move(e.key === 'ArrowDown' ? 1 : -1)
    nextTick(() => field.value?.closest('form')?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }))
  } else if (items.value.length && (e.key === 'Tab' || (e.key === 'Enter' && !ac.queryHangul.value))) {
    e.preventDefault()
    const item = ac.selected()
    if (item) accept(item.tag)
  } else if (isCaretMoveKey(e.key)) ac.close()
}
</script>

<style scoped>
.pe-entry { margin-top: 7px; }
.pe-entry input { flex: 1; min-width: 65px; padding: 6px 8px; font-size: var(--fs-body); }
.pe-suggestions { margin-top: 3px; display: grid; grid-template-columns: minmax(0,1fr); max-height: 135px; overflow: auto; }
.pe-suggestions button { text-align: left; justify-content: space-between; overflow-wrap: anywhere; border: 0; background: transparent; padding-block: 5px; }
.pe-suggestions button[aria-selected=true] { background: var(--accent-dim); color: var(--accent); }
.pe-suggestions small { color: var(--text-muted); }
</style>
