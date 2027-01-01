<template>
  <div class="generation-details" :class="{ comparing: compare && !original }">
    <p v-if="data.unavailable" class="muted" role="status">메타데이터를 읽지 못했습니다.</p>
    <p v-else-if="!hasInfo" class="muted">저장된 생성 정보가 없습니다.</p>
    <section v-for="(field, i) in prompts" :key="field">
      <header>
        <span v-if="field === 'negative'" class="negative"><Icon name="minus" :size="12" /></span>
        <Icon v-else name="list" :size="15" />
        <h4>{{ labels[field] }}</h4>
        <PromptMode v-if="!i" v-model="tags" />
        <CopyField v-if="data[field]" :text="data[field]!" :label="labels[field] + ' 복사'" />
      </header>
      <slot v-if="!tags && $slots[field]" :name="field" />
      <MetadataPrompt v-else :text="data[field] || ''" :tags="tags"
        :baseline="compare ? baseline?.[field] || '' : undefined" />
    </section>
    <section v-if="data.raw && !data.prompt && !data.raw_prompt && !data.raw_workflow">
      <header><Icon name="note" :size="15" /><h4>원본</h4><CopyField :text="data.raw" label="원본 복사" /></header>
      <div class="raw selectable">{{ data.raw }}</div>
    </section>
    <section v-if="rows.length || paramText" class="settings">
      <header><Icon name="sliders" :size="15" /><h4>생성 설정</h4>
        <CopyField v-if="paramText" :text="paramText" label="생성 설정 복사" />
      </header>
      <dl v-if="rows.length" class="field-grid selectable">
        <div v-for="row in rows" :key="row.key" :class="[row.key, { changed: row.changed }]">
          <dt>{{ captions[row.key] }}</dt>
          <dd>
            <span>{{ row.current || '—' }}</span>
            <CopyField v-if="row.key === 'seed' && row.current" :text="row.current" label="시드 복사" />
          </dd>
          <del v-if="row.changed" :title="'기준 ' + row.before">{{ row.before || '—' }}</del>
        </div>
      </dl>
      <details v-if="paramText" class="all-params" :open="!rows.length">
        <summary>전체 파라미터</summary>
        <div v-for="entry in grouped" :key="entry.key" class="param-group selectable">
          <b>{{ entry.label }}</b> {{ entry.value }}
        </div>
        <div v-if="!grouped.length" class="raw selectable">{{ paramText }}</div>
        <details v-else-if="data.params_line">
          <summary>파라미터 원문</summary>
          <div class="raw selectable">{{ data.params_line }}</div>
        </details>
      </details>
      <slot name="actions" />
    </section>
    <ComfyMetadataDetails :data="data" />
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { metadataFields, type PictureInfo } from '../../utils/galleryMetadata'
import { isSameImagePath } from '../../utils/imageDeleteResult'
import ComfyMetadataDetails from '../ComfyMetadataDetails.vue'
import CopyField from './CopyField.vue'
import MetadataPrompt from './MetadataPrompt.vue'
import PromptMode from './PromptMode.vue'

const props = defineProps<{ data: PictureInfo; baseline?: PictureInfo | null; original?: PictureInfo | null }>()
const tags = defineModel<boolean>('tags', { default: false })
const labels = { prompt: '프롬프트', negative: '네거티브' }
const compare = computed(() => !!props.baseline && !props.baseline.unavailable && !props.data.unavailable
  && !isSameImagePath(props.baseline.path, props.data.path))
const prompts = computed(() => (['prompt', 'negative'] as const).filter(key => props.data[key]
  || props.original?.[key] || (compare.value && props.baseline?.[key])))
const captions = { model: '모델', seed: '시드', sampler: '샘플러', steps: '스텝', cfg: 'CFG', scheduler: '스케줄러', lora: 'LoRA' }
const rows = computed(() => {
  const now = metadataFields(props.data)
  const base = metadataFields(compare.value ? props.baseline : null)
  return (Object.keys(captions) as (keyof typeof captions)[])
    .filter(key => now[key] || base[key])
    .map(key => ({ key, current: now[key], before: base[key], changed: compare.value && now[key] !== base[key] }))
})
const groups = { generation: '생성', core: '기본', model: '모델', hires: '고해상도', extensions: '확장', other: '기타' }
const grouped = computed(() => Object.entries(groups).map(([key, label]) => ({
  key, label, value: props.data.params?.[key],
})).filter(item => item.value))
const paramText = computed(() => props.data.params_line || grouped.value.map(entry => entry.value).join(', '))
const hasInfo = computed(() => prompts.value.length || rows.value.length || paramText.value || props.data.raw ||
  props.data.raw_prompt || props.data.raw_workflow || props.data.metadata_warnings?.length)
</script>

<style scoped>
.generation-details { min-width: 0; overflow-wrap: anywhere; }
.comparing { display: flex; flex-direction: column; }
.comparing .settings { order: -1; border-top: none; border-bottom: 1px solid var(--rule); }
.comparing .field-grid { row-gap: 7px; }
.comparing dl > div { display: flex; align-items: baseline; flex-wrap: wrap; gap: 1px 6px; }
.comparing dl > div dd { margin: 0; min-width: 0; }
.comparing dl > div del { overflow-wrap: anywhere; }
.comparing .all-params { margin-top: 6px; }
section { padding: 11px 0 13px; }
section + section { border-top: 1px solid var(--rule); }
header { display: flex; align-items: center; gap: 8px; min-height: 27px; margin-bottom: 7px; color: var(--accent); }
h4 { font-size: var(--fs-label); font-weight: var(--fw-bold); margin: 0 auto 0 0; color: var(--text-primary); }
.negative { display: inline-flex; border-radius: 50%; border: 1px solid currentColor; color: var(--state-alert-fg); }
.field-grid { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 12px 10px; margin: 0; }
.field-grid > div { grid-column: span 2; min-width: 0; }
.field-grid .model, .field-grid .seed, .field-grid .scheduler { grid-column: span 3; }
.field-grid .lora, .field-grid > div:only-child { grid-column: 1 / -1; }
.field-grid dt, .muted, .all-params { font-size: var(--fs-meta); color: var(--text-muted); line-height: 1.55; }
.field-grid dd { margin: 3px 0 0; font-weight: var(--fw-bold); display: flex; align-items: baseline; font-size: var(--fs-label); line-height: 1.5; color: var(--text-primary); }
.field-grid dd span { min-width: 0; }
.field-grid .seed dd, .steps dd, .cfg dd { font-family: var(--font-mono); font-variant-numeric: tabular-nums; }
.field-grid .lora dd { font-weight: var(--fw-medium); color: var(--accent); }
.seed .field-copy { align-self: center; margin: -5px 0; }
.field-grid .changed dd { color: var(--state-ok-fg); }
.field-grid del { color: var(--state-alert-fg); font-size: var(--fs-meta); }
.all-params { margin-top: 11px; }
.all-params summary { width: fit-content; padding: 3px 0; cursor: pointer; }
.all-params summary:hover { color: var(--accent); }
.param-group, .raw { white-space: pre-wrap; color: var(--text-secondary); line-height: 1.65; font-size: var(--fs-label); margin-top: 6px; user-select: text; }
.param-group b { color: var(--text-primary); padding-right: 4px; }
@media (max-height: 780px) {
  section { padding: 8px 0 10px; }
  .field-grid { row-gap: 8px; }
}
@media (max-width: 510px) {
  header { flex-wrap: wrap; gap: 6px; }
  .field-grid > div { grid-column: span 3; }
  .field-grid .lora { grid-column: 1 / -1; }
}
</style>
