<template>
  <div class="pe-inspector">
    <div class="pe-row pe-detail-head">
      <strong>{{ titles[panel] }}</strong>
      <small v-if="panel==='dup'">띄어쓰기와 밑줄 통합</small>
      <small v-if="panel==='clash'">선택한 쪽만 유지</small>
      <button class="pe-icon pe-quiet" aria-label="태그 정보 닫기" @click="emit('close')"><Icon name="close" /></button>
    </div>
    <template v-if="panel==='legend'">
      <div class="pe-swatches">
        <span v-for="(label,tone) in categoryNames" :key="tone" :class="['pe-swatch','pe-' + tone]">{{ label }}</span>
      </div>
      <div class="pe-info">점선은 중복, 물결선은 충돌 후보, 실선은 AI 변경이에요. 가중치가 높을수록 배경색이 진해져요.</div>
      <div class="pe-key-hint">Ctrl + Shift + Enter로 편집 방식을 전환해요.</div>
    </template>
    <template v-else-if="panel==='dup'">
      <div v-for="group in report.duplicates" :key="group[0].index" class="pe-issue">
        <strong>{{ group.map(p => p.raw).join(' · ') }}</strong>
        <div class="pe-options">
          <button @click="remove(group.slice(1))">첫 태그만 유지</button>
          <button @click="remove(group.slice(0,-1))">마지막만 유지</button>
        </div>
      </div>
    </template>
    <template v-else-if="panel==='clash'">
      <div v-for="(c,i) in report.conflicts" :key="i" class="pe-issue">
        <strong>{{ c.reason }} · {{ c.left.raw }} / {{ c.right.raw }}</strong>
        <div class="pe-options">
          <button :disabled="c.negative && report.neg.incomplete" @click="removeKey(c.right.key,c.negative)">
            {{ c.negative ? '포지티브' : c.left.label }} 유지
          </button>
          <button @click="removeKey(c.left.key,false)">{{ c.negative ? '네거티브' : c.right.label }} 유지</button>
        </div>
      </div>
      <div v-if="report.neg.incomplete" class="pe-info">네거티브의 닫히지 않은 구문을 먼저 확인해 주세요.</div>
    </template>
    <div v-else class="pe-options" :class="{ 'pe-revisions': panel==='changes' }">
      <button v-for="p of targets" :key="p.index" @click="emit('select',p.index)">
        <span v-if="panel==='changes'" :class="{ modified:previous(p) }">{{ previous(p) ? '수정' : '추가' }}</span>
        <Icon v-else name="layers" />
        <template v-if="panel==='changes' && previous(p)">
          <del>{{ previous(p) }}</del><Icon name="arrow-right" />
        </template>
        {{ p.raw }}
      </button>
    </div>
    <div v-if="panel==='clash' || panel==='dup'" class="pe-options">
      <button class="pe-quiet" @click="emit('close')">그대로 두기</button>
    </div>
    <div v-if="panel==='changes'" class="pe-options">
      <button @click="emit('clear')">강조 표시 지우기</button>
    </div>
  </div>
</template>
<script setup lang="ts">
import { categoryNames, type inspectPrompt } from '../../utils/promptDiagnostics'
import type { PromptPart } from '../../utils/promptEditor'
import type { Suggestion } from '../../utils/promptReview'

const titles = { legend:'태그 구분', dup:'중복 태그', clash:'충돌 후보', loras:'LoRA 선택', changes:'AI가 추가하거나 수정한 태그' }
const props = defineProps<{ panel:keyof typeof titles; report:ReturnType<typeof inspectPrompt>; targets:PromptPart[]; revisions:Suggestion[] }>()
const previous = (p:PromptPart) => props.revisions.find(s=>s.raw===p.raw)?.before
const emit = defineEmits<{
  close: []
  remove: [indices:number[], negative:boolean]
  select: [index:number]
  clear: []
}>()
function remove(parts: PromptPart[]) { emit('remove',parts.map(p => p.index),false) }
function removeKey(key:string,neg:boolean) {
  const parts = neg ? props.report.neg.parts : props.report.parts
  emit('remove',parts.filter(p => p.key===key).map(p => p.index),neg)
}
</script>
<style scoped>
.pe-issue { display: grid; gap: 5px; min-width: 0; }
.pe-issue + .pe-issue { border-top: 1px solid var(--pe-edge); padding-top: 8px; }
.pe-options button { max-width: 100%; white-space: normal; overflow-wrap: anywhere; }
.pe-options.pe-revisions { display: grid; grid-template-columns: minmax(0,1fr); gap: 3px; }
.pe-options.pe-revisions button { justify-content: flex-start; flex-wrap: wrap; text-align: left; color: var(--text-primary); background: transparent; border-color: transparent; }
.pe-revisions span { color: var(--pe-ai); }
.pe-revisions del { color: var(--text-muted); }
.pe-revisions .modified { color: var(--pe-lora); }
</style>
