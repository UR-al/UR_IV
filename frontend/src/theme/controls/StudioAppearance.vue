<template>
  <div class="studio-appearance">
    <div class="appearance-layout">
      <div class="appearance-tools">
        <MotifPicker v-if="active && visible" @select="emit('select', $event)" />
        <div v-if="wall" class="tool-group backdrop-adjust" :key="skin!">
          <div class="group-heading">
            <h3 data-setting-label data-keywords="이어짐 기존 배경 투명도 비침 배경 연결">앱 배경</h3>
            <div class="wall-options" role="group" aria-label="앱 배경 연결">
              <button v-for="flow in [false, true]" :key="String(flow)" type="button"
                :aria-pressed="wall.connected === flow" :disabled="!theme.artworkEnabled"
                @click="changeWall({ connected: flow })">{{ flow ? '이어짐' : '기존' }}</button>
            </div>
            <button type="button" :title="wallReset" :aria-label="wallReset"
              :disabled="!theme.artworkEnabled || (wall.connected && wall.amount === DEFAULT_REVEAL)"
              @click="changeWall({ connected: true, amount: DEFAULT_REVEAL })"><Icon name="undo" :size="15" /></button>
          </div>
          <div class="measure">
            <label :for="id + 'wall'" data-keywords="투명도 이어짐">배경 비침</label>
            <output :for="id + 'wall'">{{ amount }}%</output>
            <input v-motif-range :id="id + 'wall'" type="range" min="0" :max="MAX_REVEAL" step="1"
              :value="amount" :aria-valuetext="amount + '%'" :disabled="!theme.artworkEnabled || !wall.connected"
              @input="previewWall" @change="changeWall({ amount: ($event.target as HTMLInputElement).valueAsNumber })"
              @pointercancel="cancelPreview" @blur="cancelPreview" />
          </div>
          <p>{{ !theme.artworkEnabled ? '아트워크 배경을 켜면 조절할 수 있어요.' :
            wall.connected ? wallLabel + ' 테마에서만 저장됩니다.' : '이어짐을 선택하면 비침을 조절할 수 있어요.' }}</p>
        </div>
        <div class="tool-group adjust">
          <div class="group-heading">
            <h3>미리보기</h3>
            <button type="button" title="미리보기 설정 초기화" aria-label="미리보기 설정 초기화"
              :disabled="!changed" @click="restore"><Icon name="undo" :size="15" /></button>
          </div>
          <div class="group-heading history-mode">
            <span data-setting-label data-keywords="히스토리 배치 T2I 히스토리 I2I 히스토리 인페인트 히스토리 inpaint 히스토리 T2I history I2I history inpaint history 썸네일 크기 한 열 한 줄 1열 2열 격자">작업실 히스토리</span>
            <div class="wall-options" role="group" aria-label="작업실 히스토리 배치" :aria-describedby="id + 'history-scope'">
              <button v-for="layout in historyModes" :key="layout.value" type="button"
                :aria-pressed="draft.t2iHistory === layout.value"
                @click="draft.t2iHistory = layout.value; commit()">{{ layout.label }}</button>
            </div>
          </div>
          <p :id="id + 'history-scope'" class="history-scope">T2I · I2I · 인페인트에 함께 적용됩니다.</p>
          <div class="measure" v-for="s in previewSliders" :key="s.key">
            <label :for="id + s.key">{{ s.label }}</label>
            <div class="unit">
              <input type="number" :aria-label="s.label + ' 숫자 입력'" :min="s.min" :max="s.max"
                :step="s.step" :value="draft[s.key]" inputmode="numeric"
                @change="numberChange($event, s.key)" @keydown.enter="($event.target as HTMLInputElement).blur()" />
              <span>{{ s.unit }}</span>
            </div>
            <input v-motif-range :id="id + s.key" type="range" :min="s.min" :max="s.max" :step="s.step"
              v-model.number="draft[s.key]" :aria-valuetext="draft[s.key] + s.unit"
              @input="s.key === 'zoom' && frame?.previewScale()" @change="commit" />
          </div>
        </div>
        <div class="tool-group fields">
          <h3 title="히스토리 · 갤러리 · 즐겨찾기에서 이미지 위에 마우스를 올렸을 때 표시할 정보">이미지 정보</h3>
          <label v-for="f in previewFields" :key="f.key">
            <input type="checkbox" v-model="draft[f.key]" @change="commit" />{{ f.label }}
          </label>
        </div>
        <div class="tool-group flags">
          <div v-for="flag in previewFlags" :key="flag.key">
            <span data-setting-label>{{ flag.key === 'hover' && touch ? '누르는 동안 확대' : flag.label }}</span>
            <ToggleSwitch :aria-label="flag.key === 'hover' && touch ? '누르는 동안 확대' : flag.label" :model-value="draft[flag.key]"
              @update:model-value="draft[flag.key] = $event; commit()" />
          </div>
        </div>
      </div>
      <div v-if="active && visible" class="appearance-stage">
        <PreviewSurface ref="frame" :key="sample.title" :src="sample.src" :alt="sample.title" :options="draft" />
        <div class="caption">
          <div class="sample-title">
            <strong>{{ sample.title }}</strong>
            <span>예시 이미지</span>
            <button type="button" class="sample-zoom" :title="frame?.enlarged ? '전체 이미지 보기' : '이미지 확대'"
              :aria-label="frame?.enlarged ? '전체 이미지 보기' : '이미지 확대'" :disabled="frame?.failed"
              :aria-pressed="frame?.enlarged" @click="frame?.toggle()" @keydown.esc="frame?.escape($event)">
              <Icon :name="frame?.enlarged ? 'minus' : 'search'" :size="16" />
            </button>
            <PreviewFavorite example :checked="stars.has(current)" @click="markExample" />
          </div>
          <div class="summary">{{ details }}</div>
          <p v-if="draft.prompt" class="example-prompt">{{ sample.prompt }}</p>
        </div>
      </div>
      <div v-if="active && visible" class="sample-list" :class="{ 'column-sample': draft.t2iHistory === 'column' }"
        :style="{ '--thumb': draft.size + 'px' }">
        <div class="sample-head">예시 <span>{{ examples.length }}</span></div>
        <div class="samples">
          <button v-for="(item,i) in examples" :key="item.title" type="button"
            :aria-label="item.title + (stars.has(i) ? ' · 예시 별표' : '')"
            :aria-pressed="i === current" @click="current = i" @keydown="stepExample($event, i)">
            <img :src="item.src" alt="" decoding="async" />
            <span v-if="stars.has(i)" class="preview-marked" aria-hidden="true"><Icon name="star" :size="12" /></span>
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onActivated, onDeactivated, onUnmounted, ref, useId, watch } from 'vue'
import ToggleSwitch from '../../components/ToggleSwitch.vue'
import { setStudioPreview, studioPreview } from '../../composables/uiPrefs'
import { requestAction } from '../../stores/widgetStore.js'
import { useGenerationTheme } from '../../composables/useGenerationTheme'
import { setTheme } from '../applyTheme'
import { DEFAULT_REVEAL, MAX_REVEAL, type Backdrops } from '../backdrop'
import { PRESETS } from '../presets'
import type { ArtworkSurfaceId } from '../artworkAssets'
import { vMotifRange } from './motifRange'
import { normalizePreview, previewFields, previewFlags, previewSliders, previewSummary } from './previewOptions'
import MotifPicker from './MotifPicker.vue'
import PreviewSurface from './PreviewSurface.vue'
import PreviewFavorite from './PreviewFavorite.vue'
import { emitFavoriteFx } from '../themeFxParticles'
import crescent from './preview/crescent.webp'
import summer from './preview/summer.webp'
import horizon from './preview/horizon.webp'
import snow from './preview/snow.webp'
import blossom from './preview/blossom.webp'

const props = defineProps<{ active: boolean }>()
const historyModes = [{ value: 'column', label: '한 열' }, { value: 'grid', label: '격자' }] as const
const { theme, skin } = useGenerationTheme()
const wall = computed(() => skin.value && theme.value.backdrops[skin.value])
const wallLabel = computed(() => PRESETS[theme.value.preset].label.split(' · ')[0])
const wallReset = computed(() => wallLabel.value + ' 배경 초기화 · 이어짐 ' + DEFAULT_REVEAL + '%')
const pending = ref<number>()
const amount = computed(() => pending.value ?? wall.value?.amount ?? DEFAULT_REVEAL)

// A drag previews CSS only. Save once on change, without restarting the theme's effects.
function previewWall(event: Event) {
  const next = (event.target as HTMLInputElement).valueAsNumber
  if (next === wall.value?.amount) return cancelPreview()
  pending.value = next
  document.documentElement.style.setProperty('--iv-preview-reveal', String(pending.value / 100))
}
function cancelPreview() {
  if (pending.value === undefined) return
  pending.value = undefined
  document.documentElement.style.removeProperty('--iv-preview-reveal')
}
watch([() => props.active, skin, () => theme.value.artworkEnabled], cancelPreview)
onDeactivated(cancelPreview)
onUnmounted(cancelPreview)
function changeWall(patch: Partial<Backdrops[ArtworkSurfaceId]>) {
  cancelPreview()
  if (!wall.value || !skin.value || !theme.value.artworkEnabled) return
  const backdrops = { ...theme.value.backdrops, [skin.value]: { ...wall.value, ...patch } }
  setTheme({ backdrops }, ({ themeBackdrops }) => requestAction('save_ui_prefs', { themeBackdrops }))
}
const visible = ref(true)
onActivated(() => { visible.value = true })
onDeactivated(() => { visible.value = false })
const emit = defineEmits<{ select: [surface: ArtworkSurfaceId] }>()
const examples = [
  { src: crescent, title: '푸른 초승달', seed: '42261973', steps: '28', cfg: '5', prompt: 'coastal town, lighthouse, red scarf, crescent moon, shooting star, <lora:Harbor:0.85>' },
  { src: summer, title: '여름의 바다', seed: '42261807', steps: '26', cfg: '4.5', prompt: 'coastal town, lighthouse, red scarf, green leaves, blue sky, sunlight, <lora:Harbor:0.55>' },
  { src: horizon, title: '수평선', seed: '42261946', steps: '30', cfg: '5', prompt: 'night sky, sea, full moon, scarf, horizon, distant light' },
  { src: snow, title: '눈 내리는 밤', seed: '42261958', steps: '30', cfg: '4', prompt: 'moonlight, snow, pale blue sky, lighthouse, red scarf, mist' },
  { src: blossom, title: '벚꽃', seed: '42262082', steps: '24', cfg: '5.5', prompt: 'coastal town, cherry blossoms, red scarf, warm light, <lora:Petal:0.6>' },
]
const current = ref(0)
// 예시의 별표는 이 화면에서만 유지한다. 사용자의 즐겨찾기에는 쓰지 않는다.
const stars = ref(new Set<number>())
function markExample(event: MouseEvent) {
  if (stars.value.delete(current.value)) return
  stars.value.add(current.value)
  emitFavoriteFx(event.currentTarget)
}
function stepExample(event: KeyboardEvent, index: number) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  const moves: Record<string, number> = { ArrowLeft: index - 1, ArrowRight: index + 1,
    ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: examples.length - 1 }
  if (!(event.key in moves)) return
  event.preventDefault()
  const next = Math.max(0, Math.min(examples.length - 1, moves[event.key]))
  current.value = next
  const button = event.currentTarget as HTMLButtonElement
  button.parentElement?.querySelectorAll('button')[next]?.focus()
}
const touch = window.matchMedia?.('(pointer: coarse)')?.matches
const sample = computed(() => examples[current.value])
const frame = ref<InstanceType<typeof PreviewSurface>>()
const id = useId()
const draft = ref({ ...studioPreview.value })
const details = computed(() => previewSummary(draft.value, { ...sample.value, model: 'Anima 3.8B' }))
const original = normalizePreview()
const changed = computed(() => JSON.stringify(draft.value) !== JSON.stringify(original))
watch(studioPreview, next => {
  if (JSON.stringify(next) !== JSON.stringify(draft.value)) draft.value = { ...next }
})
function commit() {
  if (JSON.stringify(draft.value) !== JSON.stringify(studioPreview.value)) setStudioPreview(draft.value)
}
function restore() {
  setStudioPreview(original)
  frame.value?.reset()
}
function numberChange(event: Event, key: typeof previewSliders[number]['key']) {
  const input = event.target as HTMLInputElement
  if (Number.isFinite(input.valueAsNumber)) {
    draft.value = normalizePreview({ ...draft.value, [key]: input.valueAsNumber })
    commit()
    if (key === 'zoom') frame.value?.previewScale()
  }
  input.value = String(draft.value[key])
}
</script>

<style scoped>
.studio-appearance { container: appearance / inline-size; margin-bottom: 16px; }
.appearance-layout {
  display: grid; grid-template-columns: minmax(270px, 38%) minmax(0, 1fr) auto;
  background: var(--bg-primary); border: 1px solid var(--border); border-radius: var(--iv-radius, 12px);
  overflow: hidden; color: var(--text-primary); font-size: 13px;
}
.appearance-tools { --pick-pad: 21px; background: var(--motif-panel); border-right: 1px solid var(--border); }
.tool-group { margin: 0 var(--pick-pad); padding: 13px 0; }
.tool-group + .tool-group { border-top: 1px solid var(--border); }
h3, p, label { margin: 0; }
h3 { font-size: 14px; font-weight: var(--fw-bold); line-height: 1.5; }
.tool-group label, .flags { font-weight: var(--fw-normal); font-size: 13px; color: var(--text-secondary); }
.group-heading, .flags > div, .sample-head, .sample-title { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.group-heading button, .sample-zoom {
  display: grid; place-items: center; padding: 0; width: 29px; height: 29px; flex-shrink: 0;
  color: var(--text-secondary); background: transparent; border: 0; border-radius: 6px; cursor: pointer;
}
.group-heading button:enabled:hover, .sample-zoom:hover { color: var(--motif-key); background: var(--bg-button-hover); }
.group-heading button:disabled { cursor: default; }
.wall-options { display: flex; gap: 2px; background: var(--bg-input); padding: 2px; border-radius: 8px; margin-left: auto; }
.wall-options button { width: auto; height: 26px; padding: 0 8px; font-size: 12px; white-space: nowrap; }
.wall-options button[aria-pressed=true] { background: var(--accent-dim); color: var(--accent); box-shadow: inset 0 0 0 1px var(--border-strong); }
.backdrop-adjust .group-heading { flex-wrap: wrap; gap: 5px; }
.backdrop-adjust .measure { margin-top: 7px; }
.backdrop-adjust p, .history-scope { font-size: 11px; color: var(--text-secondary); line-height: 1.55; }
.backdrop-adjust output { font-weight: var(--fw-bold); font-variant-numeric: tabular-nums; }
.adjust, .fields, .flags { display: grid; gap: 7px; }
.history-mode { flex-wrap: wrap; color: var(--text-secondary); }
.measure { display: grid; grid-template-columns: 1fr auto; align-items: center; }
.measure > input { grid-column: 1 / -1; margin: 0; --iv-gap: var(--motif-panel); }
.unit { display: flex; align-items: baseline; gap: 2px; font-size: 11px; color: var(--text-secondary); }
.unit input {
  width: 51px; border: 1px solid transparent; padding: 4px 2px; text-align: right;
  font-size: 13px; font-weight: var(--fw-bold); background: transparent; font-variant-numeric: tabular-nums;
}
.unit input:is(:focus, :hover) { border-color: var(--border-strong); background: var(--bg-input); }
.unit input::-webkit-inner-spin-button { appearance: none; }
.fields { grid-template-columns: repeat(2,1fr); gap: 8px; padding: 16px 0 18px; }
.fields h3 { grid-column: 1 / -1; margin-bottom: 4px; }
.fields label { min-height: 24px; gap: 9px; }
.fields label:has(:checked) { color: var(--text-primary); }
.flags { gap: 12px; padding-block: 18px 21px; }
.flags > div { min-height: 26px; }
.appearance-stage { display: flex; flex-direction: column; min-height: 0; min-width: 0; }
.caption { padding: 0 18px 16px; font-size: 12px; color: var(--text-secondary); }
.sample-title { justify-content: flex-start; }
.sample-title strong { font-size: 16px; color: var(--text-primary); }
.sample-title span { color: var(--text-muted); font-size: 11px; }
.sample-zoom { margin-left: auto; }
.summary { line-height: 1.65; font-variant-numeric: tabular-nums; margin-top: 6px; }
.example-prompt { min-height: 3em; margin-top: 8px; font-size: 13px; line-height: 1.5; word-break: normal; overflow-wrap: anywhere; }
.sample-list { display: flex; flex-direction: column; border-left: 1px solid var(--border); background: var(--bg-secondary); width: 168px; }
.sample-head { padding: 16px 12px 12px; color: var(--text-secondary); font-size: 12px; }
.samples { display: flex; flex-direction: column; gap: 8px; align-items: center; overflow: auto; height: 0; flex: 1; padding: 4px 6px 12px; }
.samples button {
  position: relative;
  padding: 2px; width: var(--thumb); height: var(--thumb); flex-shrink: 0; background: none;
  border: 1px solid transparent; border-radius: 9px; cursor: pointer;
}
.samples img { display: block; height: 100%; width: 100%; object-fit: cover; border-radius: 6px; }
.column-sample .samples button { width: 144px; height: 100px; }
@container appearance (width > 705px) {
  .sample-list:not(.column-sample) .samples {
    display: grid; grid-template-columns: repeat(auto-fill, var(--thumb)); place-content: start center;
  }
}
.samples button:hover { border-color: var(--edge); }
.samples button[aria-pressed="true"] { border-color: var(--motif-symbol); }
@container appearance (max-width:705px) {
  .appearance-layout { grid-template-columns: 260px minmax(0,1fr); grid-template-rows: minmax(0,1fr) auto; }
  .appearance-tools { grid-row: span 2; --pick-pad: 16px; }
  .sample-list { width: auto; border: none; border-top: 1px solid var(--border); min-width: 0; }
  .sample-head { display: none; }
  .samples { flex-direction: row; flex: none; height: auto; padding: 9px; }
}
@container appearance (max-width:530px) {
  .appearance-layout { display: flex; flex-direction: column; }
  .appearance-tools { border-right: 0; --pick-pad: clamp(8px, 5cqw, 22px); }
  .appearance-stage { min-height: min(500px, 120cqw); }
  .appearance-tools .motif-picker { max-width: 356px; margin-inline: auto; }
  .appearance-stage .preview-surface { min-height: 170px; }
  .tool-group { margin: 0 clamp(12px, 5cqw, 24px); }
  .fields { gap: 6px; }
}
@media (pointer:coarse) {
  .flags > div, .fields label { min-height: 36px; }
}
</style>
