<template>
  <div class="lc-sheet comparison" @keydown.esc="back">
    <header class="lc-line">
      <button ref="backButton" class="lc-plain" type="button" @click="emit('close')" aria-label="조합으로 돌아가기">
        <Icon name="arrow-left" />
      </button>
      <h2>조합 비교</h2>
      <div class="lc-line compare-modes" role="group" aria-label="비교 방식">
        <button class="lc-btn" :aria-pressed="wipe" :disabled="!canWipe" @click="side=false">겹쳐 보기</button>
        <button class="lc-btn" :aria-pressed="!wipe && !sameImage" :disabled="sameImage" @click="side=true">나란히</button>
      </div>
    </header>
    <div class="compare-body">
      <div class="pictures">
        <div class="lc-line">
          <b class="letter">A</b><strong class="lc-trim" :title="caption(a)">{{ caption(a) }}</strong>
          <button type="button" class="lc-plain" aria-label="A와 B 맞바꾸기" @click="swap"><Icon name="arrows-horizontal" /></button>
          <b class="letter b">B</b>
          <div class="other-select" :title="caption(b)">
            <CustomSelect :model-value="caption(b)" :options="options.map(caption)" @update:model-value="pick" />
          </div>
        </div>
        <div class="compare-frame" :class="{ side: !wipe && !sameImage }">
          <CombinationArt v-if="sameImage" class="shared-art" :path="a.cover" full />
          <CompareSlider v-else-if="wipe" :key="a.cover + '|' + b.cover" :before-src="url(a)" :after-src="url(b)"
            before-label="A" after-label="B" @unavailable="missing=true" />
          <template v-else>
            <button v-for="(c,i) in [a,b]" :key="i" class="inspect-image" type="button" :disabled="!c.cover"
              :aria-label="(i ? 'B' : 'A') + ' 대표 이미지 확대'" @click="zoom=c">
              <CombinationArt :path="c.cover" full placeholder="대표 이미지 없음">
                <b class="corner">{{ i ? 'B' : 'A' }}</b>
              </CombinationArt>
            </button>
          </template>
        </div>
        <div class="lc-line lc-sub">
          <span>{{ sameImage ? '같은 대표 이미지' : canWipe ? '대표 이미지' : '두 대표 이미지가 있으면 겹쳐 볼 수 있습니다.' }}</span>
          <span v-if="modelName(a) === modelName(b)" class="lc-trim">{{ modelName(a) }}</span>
        </div>
      </div>
      <aside>
        <div class="diff">
          <h3><Icon name="sliders" /> 조합 차이</h3>
          <div class="fields labels"><b>LoRA</b><b>A</b><b>B</b></div>
          <div class="fields" v-for="(r,i) in compareStacks(a,b)" :key="i">
            <div :title="r.name">{{ shortFileName(r.name) }}<small v-if="r.moved">순서 변경</small><small v-if="r.wordsChanged">트리거 변경</small></div>
            <div v-for="(entry,j) in [r.left,r.right]" :class="{ different: r.different && j===1 }" :key="j">
              <template v-if="entry">
                <b>{{ entry.enabled ? strength(entry.weight) : '꺼짐' }}</b>
                <small v-if="!entry.enabled">{{ strength(entry.weight) }}</small>
                <small>{{ LORA_MIX_BLOCK_LABELS[sanitizeMixBlock(entry.mixBlock)].replace(/^탐색\d\((.+)\)$/, '$1') }}</small>
                <BlockBand :role-name="entry.mixBlock" />
                <small v-if="entry.mixGroup || entry.mixShare != null || (j ? b : a).mix.on">{{ entry.mixGroup || '자동' }} ×{{ entry.mixShare ?? 1 }}</small>
                <small v-if="r.moved">{{ (j ? r.j : r.i) + 1 }}번째</small>
                <small v-if="r.wordsChanged">{{ entry.triggerWords?.join(', ') || '없음' }}</small>
              </template>
              <small v-else>없음</small>
            </div>
          </div>
          <div v-for="[label, from, to] in details" :key="label" class="fields info">
            <span>{{ label }}</span><span>{{ from }}</span><span class="different">{{ to }}</span>
          </div>
        </div>
        <div class="lc-line compare-actions">
          <button type="button" class="lc-btn" @click="emit('choose',a)">A 유지</button>
          <button type="button" class="lc-btn primary" @click="emit('choose',b)">B로 편집</button>
        </div>
      </aside>
    </div>
    <LabDialog v-if="zoom" :title="caption(zoom)" wide @close="zoom=undefined">
      <CombinationArt class="zoom-art" :path="zoom.cover" full />
      <template #actions><button class="lc-btn primary" @click="zoom=undefined">닫기</button></template>
    </LabDialog>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import { compareStacks, displayField, mixFields, modelName, strength, type Combination } from '../../utils/loraLibrary'
import { LORA_MIX_BLOCK_LABELS, sanitizeMixBlock } from '../../utils/loraMixPlan'
import { shortFileName } from '../../utils/routedLoraPlan'
import { mediaUrl, withUrlVersion } from '../../utils/media.js'
import { mediaVersion } from '../../utils/mediaVersions'
import CombinationArt from './CombinationArt.vue'
import CompareSlider from '../CompareSlider.vue'
import LabDialog from '../xyz/LabDialog.vue'
import CustomSelect from '../CustomSelect.vue'
import BlockBand from './BlockBand.vue'
const props = defineProps<{ item: Combination; choices: Combination[]; original?: Combination; initial: Combination }>()
const emit = defineEmits<{ close: []; choose: [item: Combination] }>()
const a = shallowRef(props.item), b = shallowRef(props.initial)
const backButton = ref<HTMLButtonElement>()
const side = ref(false), missing = ref(false)
const zoom = shallowRef<Combination>()
const sameImage = computed(() => !!a.value.cover && a.value.cover === b.value.cover)
const canWipe = computed(() => !sameImage.value && !!a.value.cover && !!b.value.cover && !missing.value)
const wipe = computed(() => !side.value && canWipe.value)
const all = [props.item, ...props.choices]
const options = computed(() => all.filter(c => c !== a.value))
const url = (c: Combination) => withUrlVersion(mediaUrl(c.cover),mediaVersion(c.cover))
function caption(c: Combination) {
  if (c === props.original) return c.name + ' · 저장 원본'
  if (all.filter(v => v !== props.original && v.name === c.name).length > 1) {
    return c.name + ' · ' + modelName(c) + ' (' + (all.indexOf(c)+1) + ')'
  }
  return c.name
}
function pick(label: string | number) {
  b.value = options.value.find(o => caption(o) === label) ?? b.value
}
function swap() {
  const temp = a.value
  a.value = b.value
  b.value = temp
}
const details = computed(() => {
  const result = mixFields.filter(([k]) => a.value.mix[k] !== b.value.mix[k])
    .map(([key,label]) => [label,displayField(a.value.mix[key]),displayField(b.value.mix[key])])
  if (modelName(a.value) !== modelName(b.value)) result.unshift(['모델',modelName(a.value),modelName(b.value)])
  if (a.value.family !== b.value.family) result.unshift(['작업실',a.value.family,b.value.family])
  return result
})
function back(e: KeyboardEvent) {
  if (!e.defaultPrevented && !document.querySelector('.csel.open')) emit('close')
}
watch([a,b], () => { missing.value = false })
onMounted(() => backButton.value?.focus())
</script>
<style scoped>
.comparison { display: flex; flex-direction: column; overflow: auto; container-type: inline-size; }
header { padding: 10px var(--notif-gutter) 10px 13px; border-bottom: 1px solid var(--rule); flex-wrap: wrap; }
h2, h3 { margin: 0; font-size: 15px; }
.compare-modes { margin-left: auto; gap: 4px; }
.compare-body { min-height: 0; flex: 1; display: grid; grid-template-columns: minmax(0, 1fr) clamp(257px,31%,380px); }
.pictures { display: flex; flex-direction: column; min-height: 0; min-width: 0; gap: 13px; padding: 15px; }
.letter { display: grid; place-items: center; width: 22px; height: 22px; background: var(--accent-dim); color: var(--accent); border-radius: 6px; }
.letter.b,.different { color: var(--state-ok-fg); }
.pictures strong,.other-select { min-width: 0; flex: 1; }
.pictures .lc-sub { justify-content: space-between; }
.compare-frame { flex: 1; min-height: 0; display: grid; place-items: center; border-radius: 12px; grid-template-rows: minmax(0,1fr); }
.compare-frame :deep(.compare-container) { background: transparent; max-width: 100%; max-height: 100%; border-radius: inherit; }
.compare-frame :deep(.compare-img) { border-radius: inherit; }
.compare-frame :deep(.compare-info) { display: none; }
.compare-frame.side { grid-template-columns: repeat(2,minmax(0,1fr)); gap: 10px; }
.side :deep(img), .shared-art :deep(img) { object-fit: contain; }
.inspect-image { width: 100%; height: 100%; min-width: 0; padding: 0; border: 0; background: transparent; border-radius: inherit; }
.inspect-image:enabled { cursor: zoom-in; }
.comparison .inspect-image:disabled { opacity: 1; }
.corner { position: absolute; top: 10px; left: 10px; padding: 4px 8px; background: rgb(8 11 19 / 75%); border-radius: 6px; color: white; }
aside { display: flex; flex-direction: column; min-height: 0; background: var(--flow-inset,var(--bg-card)); }
.diff { padding: 17px 14px; overflow: auto; flex: 1; overscroll-behavior: contain; }
h3 { margin-bottom: 12px; }
h3 .icon { color: var(--accent); }
.fields { display: grid; grid-template-columns: 1.4fr 1fr 1fr; gap: 6px; align-items: center; overflow-wrap: anywhere; padding: 15px 0; border-bottom: 1px solid var(--rule); }
.fields > :not(:first-child) { text-align: center; font-variant-numeric: tabular-nums; }
.fields small { display: block; margin-top: 5px; font-size: 11px; }
.fields .block-band { height: 8px; margin: 5px auto 0; }
.fields .different .block-band { color: inherit; }
.fields.labels, .fields.info { padding: 10px 0; }
.labels { color: var(--text-secondary); }
.compare-actions { padding: 12px 12px 36px; }
.compare-actions button { flex: 1; min-height: 38px; }
@container (max-width: 684px) {
  .compare-body { display: flex; flex-direction: column; min-height: auto; }
  .pictures { padding: 10px; height: clamp(285px,47vh,450px); }
  .pictures .lc-line { gap: 4px; }
  .diff { overflow: visible; }
  .compare-actions { position: sticky; bottom: 0; background: var(--motif-panel); }
  .compare-modes .lc-btn { padding-inline: 7px; }
}
</style>
