<template>
  <div class="loader-choices">
    <div v-for="id in ARTWORK_SURFACE_IDS" :key="id" class="theme-row" :data-loader-theme="id">
      <div class="theme-line">
        <span class="name" data-setting-label :data-keywords="keywords(id)">
          <i :style="{ backgroundColor: PRESETS[id].accent }" aria-hidden="true" />
          {{ name(id) }}
          <span v-if="id === skin" class="current">사용 중</span>
        </span>
        <button type="button" class="preview-button" :aria-expanded="preview === id"
          :aria-label="name(id) + (preview === id ? ' 미리보기 닫기' : ' 로딩바 미리보기')" @click="togglePreview(id)">
          {{ preview === id ? '접기' : '미리보기' }}
          <Icon :name="preview === id ? 'chevron-up' : 'chevron-down'" size="13" />
        </button>
      </div>
      <div class="variants">
        <div v-for="kind in kinds" :key="kind" class="variant" role="group" :aria-label="name(id) + ' ' + kindsLabel[kind]">
          <span class="kind-label">{{ kindsLabel[kind] }}</span>
          <span v-if="DESIGNS[id][kind].length === 1" class="single">{{ DESIGNS[id][kind][0] }}</span>
          <div v-else class="segments">
            <button v-for="(title, index) in DESIGNS[id][kind]" :key="title" type="button"
              :aria-pressed="theme.loaders[id][kind] === letter(index)"
              @click="choose(id, kind, letter(index))">
              <span class="letter">{{ letter(index) }}</span> {{ title }}
            </button>
          </div>
        </div>
      </div>
      <div v-if="preview === id && active && onScreen" class="loader-preview">
        <div class="preview-head">
          <div role="group" aria-label="미리보기 크기" class="segments">
            <button v-for="kind in kinds" :key="kind" type="button"
              :aria-pressed="previewKind === kind" @click="previewKind = kind">{{ kindsLabel[kind] }}</button>
          </div>
          <span>예시 · 실제 생성 없음</span>
        </div>
        <div class="preview-frame" :class="previewKind">
          <GenerationLoader :preview-skin="id" :kind="previewKind" :paused="!playing"
            :steps="{ step: demoStep, total: 30 }" />
        </div>
        <div class="transport">
          <button v-if="!quiet" type="button" class="play" @click="togglePlayback"
            :aria-label="playing ? '미리보기 일시 정지' : '미리보기 재생'">
            <Icon :name="playing ? 'pause' : 'play'" size="15" />
          </button>
          <input aria-label="미리보기 스텝" type="range" v-motif-range min="0" max="30" step="1" :value="demoStep"
            @input="scrub" />
          <output>{{ demoStep }} / 30</output>
        </div>
      </div>
    </div>
    <p class="footnote">선택한 디자인은 테마마다 자동 저장됩니다. 기본 플랫 테마는 기존 진행 표시를 사용합니다.</p>
  </div>
</template>

<script setup lang="ts">
import { vMotifRange } from '../theme/controls/motifRange'
import { onActivated, onBeforeUnmount, onDeactivated, ref, watch } from 'vue'
import { ARTWORK_SURFACE_IDS, type ArtworkSurfaceId } from '../theme/artworkAssets'
import { setTheme } from '../theme/applyTheme'
import { DESIGNS, type LoaderKind, type LoaderVariant } from '../theme/generation/loaders'
import { PRESETS } from '../theme/presets'
import { useGenerationTheme } from '../composables/useGenerationTheme'
import { requestAction } from '../stores/widgetStore.js'
import GenerationLoader from './GenerationLoader.vue'

const props = defineProps<{ active: boolean }>()
const { theme, skin, quiet } = useGenerationTheme()
const kinds = ['full', 'compact'] as const
const kindsLabel = { full: '전체 화면', compact: '작은 로딩바' }
const name = (id: ArtworkSurfaceId) => PRESETS[id].label.split(' · ')[0]
const letter = (index: number): LoaderVariant => index === 0 ? 'A' : 'B'
const keywords = (id: ArtworkSurfaceId) => [
  '이미지 생성 로딩바 A/B 진행 표시', ...DESIGNS[id].full, ...DESIGNS[id].compact, id === 'abyssal' ? '어비셜' : id,
].join(' ')
const preview = ref<ArtworkSurfaceId | null>(null)
const previewKind = ref<LoaderKind>('compact')
const onScreen = ref(true)
const demoStep = ref(23)
const playing = ref(false)
let timer: ReturnType<typeof setInterval> | undefined
let initialPose = true

function choose(id: ArtworkSurfaceId, kind: LoaderKind, variant: LoaderVariant) {
  if (id === preview.value) previewKind.value = kind
  const loaders = theme.value.loaders
  if (loaders[id][kind] === variant) return
  setTheme({ loaders: { ...loaders, [id]: { ...loaders[id], [kind]: variant } } },
    prefs => requestAction('save_ui_prefs', prefs))
}

function pause() {
  clearInterval(timer)
  timer = undefined
  playing.value = false
}

function togglePreview(id: ArtworkSurfaceId) {
  pause()
  preview.value = preview.value === id ? null : id
  previewKind.value = 'compact'
  demoStep.value = 23
  initialPose = true
}

function scrub(e: Event) {
  pause()
  initialPose = false
  demoStep.value = (e.target as HTMLInputElement).valueAsNumber
}

// Only the explicitly opened sample has a clock. The viewer always uses backend events.
function togglePlayback() {
  if (playing.value) return pause()
  if (initialPose || demoStep.value === 30) demoStep.value = 0
  initialPose = false
  playing.value = true
  timer = setInterval(() => {
    if (document.hidden) return pause()
    demoStep.value++
    if (demoStep.value === 30) pause()
  }, 300)
}

watch([() => props.active, quiet], pause)
onDeactivated(() => { onScreen.value = false; pause() })
onActivated(() => { onScreen.value = true })
onBeforeUnmount(pause)
</script>

<style scoped>
.loader-choices { container-type: inline-size; margin-top: 12px; }
.theme-row { padding: 13px 0 16px; border-top: 1px solid var(--rule); }
.theme-line, .name, .preview-button, .segments, .segments button, .play, .preview-head, .transport {
  display: flex;
  align-items: center;
}
.theme-line, .preview-head { justify-content: space-between; flex-wrap: wrap; gap: 8px; }
.theme-line { margin-bottom: 8px; }
.name { gap: 8px; font-size: var(--fs-body); font-weight: var(--fw-bold); color: var(--text-primary); }
.name i { width: 9px; height: 9px; border-radius: 50%; border: 1px solid var(--border-strong); }
.current { color: var(--accent); font-size: var(--fs-label); font-weight: var(--fw-medium); }
button {
  border: 1px solid transparent;
  border-radius: 7px;
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  font-size: var(--fs-meta);
  cursor: pointer;
  padding: 5px 7px;
  gap: 4px;
}
button:hover { color: var(--text-primary); background: var(--bg-hover); }
button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.preview-button { color: var(--accent); }
.variants { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px 20px; }
.variant { min-width: 0; display: grid; grid-template-rows: auto 1fr; gap: 5px; }
.kind-label, .preview-head, .footnote, output { color: var(--text-secondary); font-size: var(--fs-meta); }
.single { display: flex; align-items: center; font-size: var(--fs-body); color: var(--text-primary); }
.segments {
  border: 1px solid var(--border);
  background: color-mix(in srgb, var(--bg-primary) 68%, transparent);
  padding: 3px;
  border-radius: 10px;
  align-items: stretch;
  gap: 2px;
}
.segments button { flex: 1 1 auto; justify-content: center; min-height: 30px; word-break: keep-all; }
.letter { font: var(--fw-bold) var(--fs-label)/1 var(--font-mono); }
.segments button[aria-pressed="true"] {
  background: var(--accent-dim);
  border-color: color-mix(in srgb, var(--accent) 55%, transparent);
  color: var(--text-primary);
  font-weight: var(--fw-bold);
}
.segments button[aria-pressed="true"] .letter { color: var(--accent); }
.loader-preview { margin-top: 14px; }
.preview-frame { display: flex; margin: 10px 0 6px; overflow: hidden; border-radius: 10px; }
.preview-frame.full { aspect-ratio: 16 / 10; min-height: 160px; }
.preview-frame.compact { flex-direction: column; }
.transport { gap: 12px; min-height: 30px; }
.transport input { flex: 1; min-width: 0; accent-color: var(--accent); cursor: pointer; }
.play { border-color: var(--border); }
output { font-variant-numeric: tabular-nums; min-width: 48px; text-align: end; }
.footnote { padding-top: 12px; margin: 0; border-top: 1px solid var(--rule); line-height: 1.6; }
@container (max-width: 526px) {
  .variants { grid-template-columns: minmax(0, 1fr); }
  .variant { grid-template: auto / 72px minmax(0, 1fr); align-items: center; }
}
@container (max-width: 320px) {
  .variant { grid-template: auto auto / minmax(0, 1fr); }
  .segments button { padding-inline: 3px; }
}
</style>
