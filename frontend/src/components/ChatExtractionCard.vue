<template>
  <section class="extract-card" aria-label="프롬프트 추출">
    <header>
      <strong><Icon name="tag" size="15" /> 프롬프트 추출</strong>
      <small>경과 {{ elapsed }}초</small>
      <button v-if="message.pending" type="button" :disabled="message.generation?.phase === 'stopping'" @click="emit('cancel')">{{ message.generation?.phase === 'stopping' ? '취소 중…' : '취소' }}</button>
    </header>
    <ol class="extract-steps" aria-label="추출 단계">
      <li v-for="(step, i) in stages" :key="step.phase" :class="{ reached: i <= stageIndex }"
        :aria-current="i === stageIndex ? 'step' : undefined">{{ step.label }}</li>
    </ol>
    <progress v-if="message.pending" max="100" :value="message.generation?.progress" aria-label="프롬프트 추출 진행률"></progress>
    <p v-if="status" class="extract-status" role="status">{{ status }}</p>
    <section v-for="(result, i) in message.extractions" :key="i" class="extract-result">
      <h4>{{ familyLabel(result.family) }} 프롬프트<template v-if="(message.extractions?.length || 0) > 1"> · 이미지 {{ i + 1 }}</template></h4>
      <p class="prompt">{{ result.prompt }}</p>
      <details v-if="result.negativePrompt || result.tagText || Object.keys(result.structured).length">
        <summary>추출 세부 정보</summary>
        <template v-if="result.negativePrompt"><h5>네거티브 프롬프트</h5><p class="prompt">{{ result.negativePrompt }}</p></template>
        <template v-if="result.tagText"><h5>이미지 태그</h5><p class="prompt">{{ result.tagText }}</p></template>
        <template v-if="Object.keys(result.structured).length"><h5>모델별 JSON</h5><pre>{{ JSON.stringify(result.structured, null, 2) }}</pre></template>
      </details>
      <div class="extract-actions">
        <button type="button" @click="emit('copy', result.prompt)"><Icon name="clipboard" size="13" /> 프롬프트 복사</button>
        <div class="extract-t2i-group" role="group" aria-label="T2I 프롬프트 전송 방식">
          <button
            type="button"
            class="extract-mode-btn"
            :class="{ active: t2iMode === 'overwrite' }"
            :aria-pressed="t2iMode === 'overwrite'"
            @click="t2iMode = 'overwrite'"
          >덮어쓰기</button>
          <button
            type="button"
            class="extract-mode-btn"
            :class="{ active: t2iMode === 'append' }"
            :aria-pressed="t2iMode === 'append'"
            @click="t2iMode = 'append'"
          >기존에 추가</button>
          <button
            type="button"
            class="extract-t2i-send"
            @click="emit('sendToT2i', i, t2iMode)"
          ><Icon name="arrow-up" size="13" /> T2I로 보내기</button>
        </div>
        <button type="button" :disabled="busy" @click="emit('generate', i)"><Icon :name="result.family === 'h3' ? 'video' : 'image'" size="13" /> {{ result.family === 'h3' ? '이 프롬프트로 영상 생성' : '이 프롬프트로 이미지 생성' }}</button>
      </div>
    </section>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { ChatMessage, T2iPromptTransferMode } from '../composables/useChatSession'
import { EXTRACTION_FAMILIES } from '../utils/chatGeneration'

const props = defineProps<{ message: ChatMessage; elapsed: number; busy: boolean }>()
const emit = defineEmits<{
  cancel: []
  copy: [prompt: string]
  generate: [index: number]
  sendToT2i: [index: number, mode: T2iPromptTransferMode]
}>()
const t2iMode = ref<T2iPromptTransferMode>('overwrite')
const allStages = [
  { phase: 'prepare', label: '모델 준비' }, { phase: 'tagging', label: '이미지 태그 분석' },
  { phase: 'writing', label: '프롬프트 작성' }, { phase: 'complete', label: '완료' },
]
const stages = computed(() => props.message.generationRequest?.tagger === 'vlm'
  ? allStages.filter(s => s.phase !== 'tagging') : allStages)
const stageIndex = computed(() => {
  if (props.message.extractions?.length) return stages.value.length - 1
  const phase = props.message.generation?.phase || 'prepare'
  if (props.message.error) return -1
  return stages.value.findIndex(s => s.phase === (phase === 'queued' ? 'prepare' : phase))
})
const status = computed(() => {
  const message = props.message
  if (message.extractions?.length || message.error) return ''
  if (message.pending) return message.generation?.message || stages.value[stageIndex.value]?.label
  return message.content || '추출이 종료되었습니다.'
})
function familyLabel(family: string) {
  return EXTRACTION_FAMILIES.find(item => item.id === family)?.label || family
}
</script>

<style scoped>
.extract-card { display: grid; gap: 12px; padding: 16px; border: 1px solid var(--border); border-radius: var(--radius-card); background: var(--bg-secondary); color: var(--text-primary); font-size: var(--fs-body); }
.extract-card header, .extract-card header strong, .extract-actions, .extract-card button { display: flex; align-items: center; gap: 7px; }
.extract-card header strong { margin-right: auto; }
.extract-card small, .extract-status, .extract-result summary { color: var(--text-secondary); font-size: var(--fs-meta); }
.extract-steps { display: flex; flex-wrap: wrap; gap: 4px 12px; padding: 0; margin: 0; list-style: none; }
.extract-steps li { padding-top: 5px; flex: 1 1 70px; border-top: 2px solid var(--border); color: var(--text-muted); font-size: var(--fs-label); }
.extract-steps .reached { border-color: var(--accent); color: var(--text-primary); }
.extract-card progress { width: 100%; height: 5px; accent-color: var(--accent); }
.extract-card h4, .extract-card h5, .extract-card p { margin: 0; }
.extract-result { display: grid; gap: 10px; border-top: 1px solid var(--border); padding-top: 12px; }
.extract-result h5 { margin-top: 8px; }
.extract-result .prompt, .extract-result pre { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.6; user-select: text; }
.extract-result summary { cursor: pointer; }
.extract-actions { flex-wrap: wrap; }
.extract-t2i-group { display: inline-flex; align-items: center; gap: 4px; padding: 2px; border: 1px solid var(--border); border-radius: var(--radius-base); background: var(--bg-input); }
.extract-card button { padding: 5px 9px; cursor: pointer; border: 1px solid var(--border); border-radius: var(--radius-base); background: var(--bg-button); color: var(--text-primary); font: inherit; font-size: var(--fs-meta); }
.extract-card button:hover, .extract-card button:focus-visible { border-color: var(--accent); }
.extract-card button:disabled { opacity: .5; cursor: default; }
.extract-card .extract-mode-btn { padding: 4px 8px; border-color: transparent; background: transparent; color: var(--text-secondary); font-size: var(--fs-label); }
.extract-card .extract-mode-btn.active { border-color: var(--accent); background: var(--accent-dim); color: var(--accent); font-weight: var(--fw-bold); }
.extract-card .extract-t2i-send { padding: 4px 9px; border-color: var(--accent); background: var(--accent-fill); color: var(--on-accent); font-weight: var(--fw-medium); }
.extract-card .extract-t2i-send:hover { background: var(--accent-fill-hover); }
</style>
