<template>
  <LabDialog :title="picking ? '대표 이미지 선택' : '조합 저장'" @close="cancel">
    <CoverPicker v-if="picking" :current="cover" @pick="pick" />
    <template v-else>
      <label class="save-name">조합 이름
        <input class="lc-input" ref="input" v-model="name" maxlength="80" placeholder="조합 이름" :disabled="busy"
          autocomplete="off" @keydown.enter.prevent="submit" />
      </label>
      <div class="save-body">
        <button type="button" class="preview-pick" :disabled="busy" @click="picking=true" aria-label="저장할 대표 이미지 선택">
          <CombinationArt :path="cover" mini /><span class="photo"><Icon name="image" /></span>
        </button>
        <div class="save-meta">
          <strong :title="modelName(item)">{{ modelName(item) }}</strong>
          <div class="lc-line" v-for="(e,i) in item.stack" :key="i">
            <span class="lc-trim" :title="e.name">{{ shortFileName(e.name) }}</span>
            <span>{{ e.enabled ? strength(e.weight) : '꺼짐' }} · {{ LORA_MIX_BLOCK_LABELS[sanitizeMixBlock(e.mixBlock)] }}</span>
          </div>
          <span class="lc-sub">Mix {{ item.mix.on ? item.mix.norm.toUpperCase() + ' · ' + item.mix.limit : '꺼짐' }}</span>
        </div>
      </div>
      <label class="lc-line" v-if="item.revision && !stale">
        <input type="checkbox" v-model="replace" :disabled="busy" /> 현재 조합에 덮어쓰기
      </label>
      <p v-if="stale" class="lc-sub">저장된 원본이 변경됐습니다. 새 이름으로 저장해 주세요.</p>
      <p v-if="problem || error" class="lc-error" role="alert">{{ problem || error }}</p>
    </template>
    <template #actions>
      <button v-if="picking && cover" type="button" class="lc-btn" @click="pick('')">대표 이미지 해제</button>
      <button v-if="!picking && !stale && item.revision" class="lc-plain danger" style="margin-right:auto" type="button"
        :disabled="busy" aria-label="이 조합 삭제" @click="emit('remove')"><Icon name="trash" /></button>
      <button class="lc-btn" type="button" :disabled="busy" @click="cancel">{{ picking ? '돌아가기' : '취소' }}</button>
      <button class="lc-btn primary" v-if="!picking" type="button" :disabled="busy || !!problem" @click="submit">
        <Icon name="check" />{{ busy ? '저장 중…' : replacing ? '덮어쓰기' : '새 조합으로 저장' }}
      </button>
    </template>
  </LabDialog>
</template>
<script setup lang="ts">
import { computed, ref, onMounted, watch } from 'vue'
import LabDialog from '../xyz/LabDialog.vue'
import CombinationArt from './CombinationArt.vue'
import CoverPicker from './CoverPicker.vue'
import { shortFileName } from '../../utils/routedLoraPlan'
import { LORA_MIX_BLOCK_LABELS, sanitizeMixBlock } from '../../utils/loraMixPlan'
import { modelName, strength, type Combination } from '../../utils/loraLibrary'
const props = defineProps<{ item: Combination; saved: Combination[]; busy: boolean; error: string; stale: boolean }>()
const emit = defineEmits<{ close: []; remove: []; save: [item: Combination, replace: boolean] }>()
const input = ref<HTMLInputElement>(), cover = ref(props.item.cover), replace = ref(false), picking = ref(false)
const replacing = computed(() => replace.value && !props.stale && !!props.item.revision)
function conflict(value: string, overwrite: boolean) {
  return props.saved.some(c => (!overwrite || c.id !== props.item.id) && c.family === props.item.family
    && c.model.toLowerCase() === props.item.model.toLowerCase() && c.name.toLowerCase() === value.trim().toLowerCase())
}
function unique() {
  const base = props.item.name || '새 조합'
  let i = 2, result = base
  while (conflict(result, false)) result = base.slice(0,72) + ' ' + i++
  return result
}
const name = ref(unique())
const problem = computed(() => !name.value.trim() ? '이름을 입력하세요.'
  : conflict(name.value, replacing.value) ? '이 모델에 이미 있는 이름입니다.' : '')
watch(replacing, (value,previous) => {
  // Switching to a copy after a conflict should keep the user's typed name.
  if (name.value === (previous ? props.item.name : unique())) name.value = value ? props.item.name : unique()
})
function pick(path: string) { cover.value = path; picking.value = false }
function cancel() {
  if (picking.value) picking.value = false
  else if (!props.busy) emit('close')
}
function submit(event: Event) {
  if (props.busy || problem.value || (event as KeyboardEvent).isComposing) return
  emit('save', { ...props.item, name: name.value.trim(), cover: cover.value }, replacing.value)
}
onMounted(() => { input.value?.focus(); input.value?.select() })
</script>
<style scoped>
.save-name { display: grid; gap: 6px; }
.save-name input { height: 36px; }
.save-body { display: grid; grid-template-columns: minmax(82px,30%) minmax(0,1fr); align-items: start; gap: 14px; margin: 16px 0; }
.preview-pick { position: relative; padding: 0; background: transparent; border: 0; border-radius: 9px; aspect-ratio: 1; overflow: hidden; cursor: pointer; }
.photo { position: absolute; right: 5px; bottom: 5px; background: rgb(4 9 22 / 80%); color: white; padding: 5px; border-radius: 5px; display: grid; }
.save-meta { display: grid; gap: 7px; font-size: 12px; }
.save-meta strong { overflow-wrap: anywhere; margin-bottom: 3px; }
.save-meta .lc-line { justify-content: space-between; }
.save-meta .lc-line span:last-child { flex: none; font-size: 11px; }
</style>
