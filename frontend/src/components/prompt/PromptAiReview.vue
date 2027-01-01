<template>
  <section ref="reviewBox" class="prompt-editor pe-review" :class="{ docked, folded }" aria-label="AI 변경 검토">
    <div class="pe-row pe-detail-head">
      <Icon name="sparkles" /><strong>AI {{ names[review.mode] || '태그 제안' }}</strong>
      <span>{{ review.target==='main' ? '메인' : review.target==='negative' ? '' : '최종' }}</span>
      <button class="pe-icon pe-quiet" aria-label="제안 접기 또는 펼치기" :aria-expanded="!folded" @click="folded=!folded">
        <Icon :name="folded===!!docked ? 'chevron-up' : 'chevron-down'" />
      </button>
      <button class="pe-icon pe-quiet" aria-label="제안 닫기" @click="emit('cancel')"><Icon name="close" /></button>
    </div>
    <div v-show="!folded" class="pe-review-list">
      <div class="pe-review-summary"><span class="new">추가 {{ review.items.length - edits }}</span><span class="mod">수정 {{ edits }}</span></div>
      <label v-for="(item,i) in review.items" :key="i">
        <input type="checkbox" v-model="checked[i]" :disabled="stale" />
        <span :class="item.before ? 'mod' : 'new'">{{ item.before ? '수정' : '추가' }}</span>
        <span class="pe-term">
          <template v-if="item.before"><del>{{ item.before }}</del><Icon name="arrow-right" /></template>
          {{ item.raw }}
        </span>
      </label>
    </div>
    <p v-if="stale" role="status" class="pe-info">요청 후 원문이 바뀌었어요. 다시 요청하거나 편집을 되돌려 주세요.</p>
    <footer v-show="!folded" class="pe-options">
      <button class="pe-quiet" :disabled="stale" @click="checked=checked.map(() => selected.length!==checked.length)">
        {{ selected.length===checked.length ? '전체 해제' : '전체 선택' }}
      </button>
      <button @click="emit('cancel')">취소</button>
      <button class="pe-apply" :disabled="!selected.length || stale" @click="emit('accept',selected)">선택 반영 ({{ selected.length }})</button>
    </footer>
  </section>
</template>
<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import type { PromptReview, Suggestion } from '../../utils/promptReview'
const props=defineProps<{review:PromptReview;stale:boolean;docked:boolean}>()
const reviewBox=ref<HTMLElement>()
watch(() => props.docked, docked => {
  if (!docked) nextTick(() => reviewBox.value?.scrollIntoView({block:'nearest'}))
},{ immediate:true })
const emit=defineEmits<{cancel:[];accept:[items:Suggestion[]]}>()
const checked=ref(props.review.items.map(() => true))
const selected=computed(() => props.review.items.filter((_,i) => checked.value[i]))
const folded=ref(false)
const names:Record<string,string>={expand:'태그 확장',suggest:'유사 태그',nl2tags:'자연어 → 태그',negative:'네거티브'}
const edits=computed(() => props.review.items.filter(v => v.before).length)
</script>
<style scoped>
.pe-review { border-top: 1px solid var(--pe-edge); margin-top: 9px; padding: 8px 0 3px; font-size: var(--fs-label); }
.pe-detail-head { color: var(--accent); }
.pe-detail-head span { color: var(--text-muted); }
.pe-detail-head .pe-icon + .pe-icon { margin-left: 0; }
.pe-review.docked {
  background: var(--bg-card); margin: 0; padding: 0; display: flex;
  flex-direction: column; max-height: min(43vh, 348px);
}
.docked .pe-detail-head { border-bottom: 1px solid var(--border); padding: 6px 11px; flex: none; }
.docked .pe-detail-head strong { color: var(--text-primary); }
.docked .pe-review-list { max-height: none; padding: 0 10px; min-height: 44px; }
.docked .pe-options { flex: none; padding: 9px 12px; margin: 0; border-top: 1px solid var(--border); }
.docked .pe-info { padding: 6px 12px; color: var(--state-warn-fg); }
.pe-review-summary { display: flex; align-items: center; gap: 12px; padding: 5px 2px; }
.pe-review-list { max-height: 185px; overflow: auto; overscroll-behavior: contain; margin: 6px 0; }
.pe-review-list label { display: flex; align-items: center; gap: 7px; padding: 8px 2px; cursor: pointer; margin-bottom: 0; font-size: var(--fs-label); min-height: 34px; }
.pe-review-list label:has(input:not(:checked)) .pe-term { color: var(--text-muted); }
.pe-review-list label:focus-within { outline: 1px solid var(--accent); outline-offset: -1px; }
.pe-review-list label:hover { background: var(--bg-button); }
.pe-review-list input, .pe-review-list .new, .pe-review-list .mod { flex: none; }
.pe-review-list input { accent-color: var(--accent); }
.pe-review-list .new { color: var(--pe-ai); }
.pe-review-list .mod { color: var(--pe-lora); }
.pe-term { color: var(--text-primary); overflow-wrap: anywhere; }
.pe-term del { color: var(--text-muted); }
.pe-term .icon { margin: 0 4px; vertical-align: middle; }
.pe-options { margin-top: 7px; justify-content: flex-end; }
.pe-options .pe-quiet { margin-right: auto; padding-inline: 2px; }
</style>
