<template>
  <div v-if="tags && tokens.length" class="meta-tokens">
    <CopyField v-for="(item, index) in visibleTokens" :key="index" :text="item" :label="item + ' 복사'"
      :class="{ lora: imageLoraPattern.test(item), added: added.has(normalizeTagKey(item)) }">
      {{ added.has(normalizeTagKey(item)) ? '+ ' : '' }}{{ item }}
    </CopyField>
    <button v-if="visibleTokens.length < tokens.length" type="button" class="more" @click="limit += 72">
      {{ tokens.length - visibleTokens.length }}개 더 보기
    </button>
  </div>
  <div v-else-if="text" class="meta-original selectable"><template v-for="(part, i) of parts" :key="i"><ins v-if="part.kind === 'added'">{{ part.text }}</ins><strong v-else-if="part.kind === 'lora'" class="lora">{{ part.text }}</strong><template v-else>{{ part.text }}</template></template></div>
  <div v-if="diff?.removed.length" class="tag-changes selectable">
    <del>− {{ diff.removed.join(', ') }}</del>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { compareImageTags, imageLoraPattern, imagePromptParts, imageTags, normalizeTagKey } from '../../utils/promptDiff'
import CopyField from './CopyField.vue'

const props = defineProps<{ text: string; tags: boolean; baseline?: string }>()
const parts = computed(() => imagePromptParts(props.text, added.value))
const tokens = computed(() => imageTags(props.text))
const limit = ref(72)
watch(() => props.text, () => { limit.value = 72 })
const visibleTokens = computed(() => tokens.value.slice(0, limit.value))
const diff = computed(() => props.baseline === undefined ? null : compareImageTags(props.baseline, props.text))
const added = computed(() => new Set(diff.value?.added.map(normalizeTagKey)))
</script>

<style scoped>
.meta-original, .tag-changes { color: var(--text-primary); font-size: var(--fs-body); line-height: 1.73; overflow-wrap: anywhere; white-space: pre-wrap; user-select: text; }
.meta-tokens { display: flex; gap: 5px 4px; flex-wrap: wrap; font-size: var(--fs-label); }
.meta-tokens .lora, strong.lora { font-weight: var(--fw-medium); color: var(--accent); }
.meta-tokens .lora { background: var(--accent-dim); }
.meta-tokens .added, .meta-original ins { color: var(--state-ok-fg); text-decoration: underline dotted; text-underline-offset: 3px; }
.tag-changes { display: grid; gap: 2px; font-size: var(--fs-label); margin-top: 7px; }
.tag-changes del { color: var(--state-alert-fg); }
.more { font-size: var(--fs-label); color: var(--accent); border: 0; padding: 3px; background: none; cursor: pointer; }
</style>
