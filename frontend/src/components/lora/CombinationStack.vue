<template>
  <div class="comb-stack">
    <div class="lc-line stack-top">
      <strong><Icon name="layers" /> LoRA Stack</strong>
      <small class="lc-sub">{{ enabledCount(item) }} / {{ item.stack.length }}</small>
      <button type="button" class="lc-plain mix-open" aria-label="LoRA Mix 설정" aria-haspopup="dialog" :class="{ on: item.mix.on }"
        :title="item.mix.on ? 'LoRA Mix 설정 · ' + item.mix.norm.toUpperCase() : 'LoRA Mix 설정 · 꺼짐'"
        @click="mixOpen = true"><Icon name="sliders" /> Mix <i v-if="item.mix.on" /></button>
      <button class="lc-plain" type="button" @click="manager = true"><Icon name="plus" /> 추가</button>
    </div>
    <div class="stack-entries">
      <div v-for="(entry, i) in item.stack" :key="entry.name + i" class="stack-item" :class="{ inactive: !entry.enabled }">
        <div class="lc-line">
          <input type="checkbox" v-model="entry.enabled" :aria-label="entry.name + ' 활성화'" />
          <b class="lc-trim row-name" :title="[entry.name, ...entry.triggerWords || []].join(' · ')">{{ shortFileName(entry.name) }}</b>
          <small class="was" v-if="previous(entry) && previous(entry)!.weight !== entry.weight" title="저장된 강도">{{ strength(previous(entry)!.weight) }} →</small>
          <input type="number" class="lc-input weight" :value="strength(entry.weight)" :aria-label="entry.name + ' 강도'"
            step="0.01" min="-2" max="3" @change="setWeight($event, entry)" @keydown.enter="($event.target as HTMLInputElement).blur()" />
          <button type="button" class="lc-plain more" :aria-label="entry.name + ' 순서 변경 및 제거'" aria-haspopup="dialog"
            @click="editing = i">•••</button>
        </div>
        <div class="lc-line sliders">
          <input type="range" v-motif-range v-model.number="entry.weight" min="-200" max="300"
            :aria-label="entry.name + ' 강도 조절'" :aria-valuetext="strength(entry.weight)" />
          <button class="lc-btn block" type="button" :aria-label="entry.name + ' 블록 구간'" aria-haspopup="dialog"
            :title="LORA_MIX_BLOCK_LABELS[sanitizeMixBlock(entry.mixBlock)]" @click="openBlock(i)">
            <BlockBand :role-name="entry.mixBlock" />{{ brief(entry.mixBlock) }}<Icon name="chevron-down" :size="12" />
          </button>
        </div>
        <span v-if="item.mix.on || entry.mixBlock" class="mix-note lc-sub">
          <template v-if="!item.mix.on">Mix 꺼짐 · 블록 대기</template>
          <template v-else-if="!effectiveMixGroup(entry,item.mix)">Mix 제외</template>
          <template v-else>{{ effectiveMixGroup(entry,item.mix) }} · 비중 ×{{ entry.mixShare ?? 1 }}</template>
        </span>
      </div>
      <button v-if="!item.stack.length" class="lc-btn first" type="button" @click="manager = true">
        <Icon name="plus" /> 첫 LoRA 추가
      </button>
      <button v-if="adjusted.length" class="lc-plain reset-ratios" type="button"
        title="활성 Mix 항목의 비중만 ×1로 되돌립니다. 강도와 그룹, 블록은 유지됩니다."
        @click="resetShares">Mix 비중 초기화</button>
    </div>
    <Teleport to="body" v-if="manager">
      <LoraManagerModal draft @close="manager=false" @add="add" />
    </Teleport>
    <LabDialog v-if="mixOpen" title="조합의 LoRA Mix" @close="mixOpen=false">
      <div class="lc-line mix-toggle">
        <b>LoRA Mix 사용</b>
        <ToggleSwitch v-model="item.mix.on" aria-label="조합에 LoRA Mix 사용" />
      </div>
      <LoraMixFields class="mix-card" :lora-mix="item.mix" :lora-stack="item.stack" />
      <template #actions><button class="lc-btn primary" @click="mixOpen=false">완료</button></template>
    </LabDialog>
    <LabDialog v-if="editing != null && item.stack[editing]" :title="item.stack[editing].name" @close="editing=undefined">
      <div class="move-actions">
        <button class="lc-btn" :disabled="!editing" type="button" @click="move(-1)"><Icon name="arrow-up" /> 위로</button>
        <button class="lc-btn" :disabled="editing === item.stack.length-1" type="button" @click="move(1)"><Icon name="arrow-down" /> 아래로</button>
        <button class="lc-btn danger" type="button" @click="move(0)"><Icon name="trash" /> 조합에서 제거</button>
      </div>
      <p class="lc-sub" v-if="item.stack[editing].triggerWords?.length">{{ item.stack[editing].triggerWords.join(', ') }}</p>
    </LabDialog>
    <LabDialog v-if="blockEntry" :title="'블록 구간 · ' + shortFileName(blockEntry.name)" @close="blockEntry=undefined">
      <div class="block-roles">
        <button class="lc-btn" type="button" v-for="role in LORA_MIX_BLOCK_ROLES" :key="role" :aria-pressed="role===choice"
          @click="choice=role">{{ LORA_MIX_BLOCK_LABELS[role] }}</button>
      </div>
      <BlockBand :role-name="choice" detail class="full-band" />
      <div class="lc-line extent"><span>0</span><span>기준 블록 · {{ LORA_MIX_BLOCK_LABELS[choice] }}</span><span>39</span></div>
      <p v-if="choice && !effectiveMixGroup(blockEntry,item.mix)" class="lc-sub">구간을 적용하면 이 조합에서 Mix를 켭니다. 제외된 LoRA는 style 그룹에 넣습니다.</p>
      <template #actions>
        <button type="button" class="lc-btn" @click="blockEntry=undefined">취소</button>
        <button type="button" class="lc-btn primary" @click="setBlock"><Icon name="check" /> 구간 적용</button>
      </template>
    </LabDialog>
  </div>
</template>
<script setup lang="ts">
import { computed, onDeactivated, ref } from 'vue'
import type { LoraEntry } from '../../types/bridge'
import { vMotifRange } from '../../theme/controls/motifRange'
import { useToasts } from '../../composables/useToasts'
import { enabledCount, strength, type Combination } from '../../utils/loraLibrary'
import { shortFileName } from '../../utils/routedLoraPlan'
import { effectiveMixGroup, LORA_MIX_BLOCK_ROLES, LORA_MIX_BLOCK_LABELS, sanitizeMixBlock, type MixBlockRole } from '../../utils/loraMixPlan'
import LoraManagerModal from '../LoraManagerModal.vue'
import LoraMixFields from './LoraMixFields.vue'
import ToggleSwitch from '../ToggleSwitch.vue'
import LabDialog from '../xyz/LabDialog.vue'
import BlockBand from './BlockBand.vue'

const props = defineProps<{ item: Combination; original?: Combination }>()
const manager = ref(false), mixOpen = ref(false), editing = ref<number>(), blockEntry = ref<LoraEntry>()
const choice = ref<MixBlockRole>('')
onDeactivated(() => {
  manager.value = mixOpen.value = false
  editing.value = blockEntry.value = undefined
})
const adjusted = computed(() => props.item.stack.filter(entry =>
  entry.enabled && effectiveMixGroup(entry, props.item.mix) && (entry.mixShare ?? 1) !== 1))
function resetShares() {
  for (const entry of adjusted.value) delete entry.mixShare
}
const { addToast } = useToasts()
const brief = (value?: string) => ({ '': '전체', face:'얼굴', surface:'표면', micro:'해칭',
  b1:'0~4', b2:'5~12', b3:'13~22', b4:'23~30', b5:'31~39' })[sanitizeMixBlock(value)]
const previous = (entry: LoraEntry) => props.original?.stack.find(e => e.name === entry.name)
function setWeight(event: Event, entry: LoraEntry) {
  const input = event.target as HTMLInputElement
  if (Number.isFinite(input.valueAsNumber) && input.validity.valid) entry.weight = Math.round(input.valueAsNumber * 100)
  else addToast('warning', '강도는 -2.00부터 3.00까지 소수점 두 자리로 입력하세요.')
  input.value = strength(entry.weight)
}
function add(p: { name: string; weight: number; triggerWords: string[] }) {
  const list = props.item.stack
  const found = list.find(e => e.name === p.name)
  const weight = Math.round(p.weight * 100)
  if (found) {
    found.weight = weight
    found.enabled = true
    if (p.triggerWords.length) found.triggerWords = [...p.triggerWords]
  } else list.push({ ...p, weight, triggerWords: [...p.triggerWords], enabled: true })
  addToast('success', p.name + (found ? ' 강도 변경' : ' · 조합에 추가'))
}
function move(delta: number) {
  if (editing.value == null) return
  const list = props.item.stack
  const [row] = list.splice(editing.value, 1)
  if (delta) list.splice(editing.value + delta, 0, row)
  editing.value = undefined
}
function openBlock(i: number) {
  blockEntry.value = props.item.stack[i]
  choice.value = sanitizeMixBlock(blockEntry.value.mixBlock)
}
function setBlock() {
  const entry = blockEntry.value!
  if (choice.value) {
    props.item.mix.on = true
    if (!effectiveMixGroup(entry,props.item.mix)) entry.mixGroup = 'style'
    entry.mixBlock = choice.value
  } else delete entry.mixBlock
  blockEntry.value = undefined
}
</script>
<style scoped>
.comb-stack { container-type: inline-size; min-height: 0; flex: 1; display: flex; flex-direction: column; }
.stack-top { flex: none; padding: 9px 0; border-top: 1px solid var(--rule); }
.stack-top strong { display: flex; align-items: center; gap: 6px; font-size: 13px; }
.stack-top strong .icon { color: var(--accent); font-size: 16px; }
.stack-top .lc-plain { padding-inline: 4px; }
.mix-open { margin-left: auto; }
.mix-open.on { color: var(--accent); }
.reset-ratios { margin: 2px 0 6px auto; font-size: 11px; }
.mix-toggle { justify-content: space-between; margin-bottom: 12px; }
.mix-open i { height: 5px; width: 5px; border-radius: 50%; background: currentColor; }
.stack-entries { overflow-y: auto; overscroll-behavior: contain; flex: 1; padding-inline: 2px; }
@container library (max-width: 630px) {
  .stack-entries { overscroll-behavior: auto; scroll-padding-bottom: 146px; }
}
.stack-item { padding: 12px 0 10px; }
.stack-item + .stack-item { border-top: 1px solid var(--rule); }
.stack-item.inactive .row-name, .stack-item.inactive .sliders { opacity: .63; }
.row-name { flex: 1; font-size: 13px; }
.was { font-size: 11px; color: var(--text-secondary); }
.weight { width: 58px; padding: 5px 2px; appearance: textfield; font-weight: var(--fw-bold); text-align: center; font-variant-numeric: tabular-nums; }
.weight::-webkit-inner-spin-button,.weight::-webkit-outer-spin-button { appearance: none; margin: 0; }
.more { width: 24px; padding: 0; font-size: 11px; }
.sliders { margin-top: 7px; gap: 14px; }
.sliders input { min-width: 0; flex: 1; width: 0; }
.block { width: 104px; min-height: 29px; font-size: 11px; padding-inline: 6px; justify-content: space-between; }
.mix-note { display: block; font-size: 10.5px; margin-top: 1px; }
.first { width: 100%; margin-top: 7px; min-height: 44px; border-style: dashed; }
.move-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.move-actions .danger { margin-left: auto; }
.block-roles { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); gap: 5px; }
.block-roles .lc-btn { overflow-wrap: anywhere; }
.block-roles .lc-btn { padding-inline: 5px; font-size: 12px; }
.full-band { width: 100%; height: 26px; margin: 20px 0 8px; }
.extent { justify-content: space-between; font-size: 11px; color: var(--text-secondary); }
@container (max-width: 264px) {
  .stack-top { gap: 4px; }
  .stack-top .lc-sub, .stack-top strong .icon { display: none; }
  .stack-item .lc-line { gap: 4px; }
  .block { width: 89px; }
}
@media (max-width: 435px) {
  .mix-card :deep(.mix-member-row) { grid-template-columns: 1fr 42px minmax(61px,1fr) minmax(60px,1fr); }
  .mix-card :deep(.mix-member-name) { grid-column: 1 / -1; }
  .mix-card :deep(.mix-member-cols) { display: none; }
  .mix-card :deep(.mix-row), .mix-card :deep(.mix-seg) { flex-wrap: wrap; }
}
</style>
