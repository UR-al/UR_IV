<template>
  <div class="viewer" :class="{ generating }">
    <!-- 이미지 표시 영역 -->
    <GenerationLoader v-if="themed && loaderKind === 'full'" kind="full" :steps="steps" :eta="eta" />
    <div v-else class="image-area" :class="{ 'preview-ready': skin && imageUrl && !generating }">
      <!-- 생성 중 + 중간 그림이 오면 그걸 보여 준다 — 보던 옛 그림이 아니라 지금 만들어지는 것 -->
      <template v-if="generating && previewUrl">
        <img :src="previewUrl" alt="생성 중 미리보기" class="generated-image preview" />
      </template>
      <PreviewSurface v-else-if="skin && imageUrl && !generating" ref="surface" :src="imageSrc"
        alt="생성 이미지" image-class="generated-image" :options="studioPreview" />
      <template v-else-if="imageUrl">
        <img :key="imageSrc" :src="imageSrc" alt="Generated" class="generated-image" :class="{ dimmed: generating && !themed }" />
      </template>
      <template v-else-if="!themed">
        <div class="placeholder">
          <OrganicThemeBorder variant="card" :seed="29" />
          <div v-if="generating" class="generating-block">
            <div class="spinner" />
            <div class="gen-text">{{ statusLine }}</div>
            <div class="progress-bar">
              <div class="progress-fill" :style="{ width: progressPct + '%' }" />
            </div>
          </div>
          <template v-else>
            <div class="placeholder-icon"><Icon name="image" /></div>
            <div class="placeholder-text">{{ status || '이미지를 생성하세요' }}</div>
            <div class="placeholder-sub">좌측에서 프롬프트를 입력하고 생성 버튼을 클릭하세요</div>
          </template>
        </div>
      </template>

      <!-- 진행 카드 — 그림이 떠 있어도 항상 위에. 예전엔 그림이 있으면 창 맨 위 3px 선뿐이라
           생성 중인지 알 수 없었다. -->
      <div v-if="generating && !themed && (imageUrl || previewUrl)" class="gen-overlay" role="status" aria-live="polite">
        <div class="spinner small" />
        <div class="gen-overlay-text">
          <span class="gen-overlay-title">{{ previewUrl ? '생성 중 · 미리보기' : '생성 중' }}</span>
          <span class="gen-overlay-sub">{{ statusLine }}</span>
        </div>
        <div class="gen-overlay-bar"><div class="progress-fill" :style="{ width: progressPct + '%' }" /></div>
      </div>
    </div>

    <GenerationLoader v-if="themed && loaderKind === 'compact'" :steps="steps" :eta="eta" />

    <!-- 하단 정보 바 -->
    <div class="info-bar" v-if="imageUrl">
      <span class="info-item">
        <span class="info-label">해상도</span>
        <span class="info-val selectable">{{ displayInfo(resolution) }}</span>
      </span>
      <span v-if="!skin || studioPreview.seed" class="info-sep" aria-hidden="true" />
      <span v-if="!skin || studioPreview.seed" class="info-item">
        <span class="info-label">시드</span>
        <span class="info-val selectable">{{ displayInfo(seed) }}</span>
      </span>
      <button class="explore-btn" @click="exploreSeed" v-if="seed"><Icon name="search" /> 시드 탐색</button>
      <button v-if="skin && !generating && !surface?.failed" type="button" class="preview-zoom"
        :title="surface?.enlarged ? '전체 이미지 보기' : '이미지 확대'" :aria-label="surface?.enlarged ? '전체 이미지 보기' : '이미지 확대'" :aria-pressed="!!surface?.enlarged"
        @click="surface?.toggle()" @keydown.esc="surface?.escape($event)">
        <Icon :name="surface?.enlarged ? 'minus' : 'search'" :size="15" />{{ surface?.enlarged ? '전체' : studioPreview.zoom + '%' }}
      </button>
      <PreviewFavorite v-if="skin && !generating && !surface?.failed" :checked="favorite"
        @click="emit('toggleFavorite', imageUrl, $event.currentTarget)" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { studioPreview } from '../composables/uiPrefs'
import PreviewSurface from '../theme/controls/PreviewSurface.vue'
import PreviewFavorite from '../theme/controls/PreviewFavorite.vue'
import { requestAction } from '../stores/widgetStore.js'
import { mediaUrl, withUrlVersion } from '../utils/media.js'
import { mediaVersion } from '../utils/mediaVersions'
import { displayInfo } from '../utils/imageInfo'
import OrganicThemeBorder from './OrganicThemeBorder.vue'
import GenerationLoader from './GenerationLoader.vue'
import { useGenerationTheme } from '../composables/useGenerationTheme'
import type { LoaderKind } from '../theme/generation/loaders'
import type { GenerationSteps } from '../utils/generationProgress'

const props = withDefaults(defineProps<{
  imageUrl?: string
  favorite?: boolean
  resolution?: string
  seed?: string
  status?: string
  /** 생성 중인가 — App 의 isGenerating. status 문자열을 파싱하던 예전 방식보다 확실하다. */
  generating?: boolean
  /** 0~100 */
  progress?: number
  /** "ETA 12s" 같은 문자열 (없으면 빈 값) */
  eta?: string
  /** 생성 중 중간 그림 (data URL) */
  previewUrl?: string
  steps?: GenerationSteps | null
  loaderKind?: LoaderKind
}>(), {
  imageUrl: '',
  favorite: false,
  resolution: '',
  seed: '',
  status: '',
  generating: false,
  progress: 0,
  eta: '',
  previewUrl: '',
  loaderKind: 'compact',
})

const emit = defineEmits<{ toggleFavorite: [path: string, target: EventTarget | null] }>()
const { skin } = useGenerationTheme()
const surface = ref<InstanceType<typeof PreviewSurface>>()
const themed = computed(() => props.generating && !!skin.value)

function exploreSeed() {
  requestAction('explore_seed', { seed: props.seed })
}

const imageSrc = computed(() => {
  if (!props.imageUrl) return ''
  return withUrlVersion(mediaUrl(props.imageUrl), mediaVersion(props.imageUrl))
})

const progressPct = computed(() => {
  if (typeof props.progress === 'number' && props.progress > 0) return Math.max(0, Math.min(100, Math.round(props.progress)))
  const m = props.status?.match(/(\d+)\/(\d+)/)
  if (m) return Math.round(parseInt(m[1]) / parseInt(m[2]) * 100)
  return 0
})

const statusLine = computed(() => {
  const m = props.status?.match(/(\d+)\/(\d+)/)
  if (m) {
    const step = parseInt(m[1], 10)
    const total = parseInt(m[2], 10)
    if (step === 0 && total === 100) return '준비 중…'
    const steps = step === 0 ? `0 / ${total} 스텝 · 준비 중…` : `${step} / ${total} 스텝`
    const pct = progressPct.value ? ` · ${progressPct.value}%` : ''
    const eta = props.eta ? ` · ${props.eta}` : ''
    return `${steps}${pct}${eta}`
  }
  const steps = props.status || '준비 중…'
  const pct = progressPct.value ? ` · ${progressPct.value}%` : ''
  const eta = props.eta ? ` · ${props.eta}` : ''
  return `${steps}${pct}${eta}`
})
</script>

<style scoped>
.viewer {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  background: transparent;
}

.image-area {
  position: relative;
  flex: 1;
  min-height: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  padding: 20px;
}

.image-area.preview-ready { padding: 0; align-items: stretch; }
.preview-zoom {
  display: inline-flex; align-items: center; gap: 5px;
  background: transparent; color: var(--text-secondary); border: none;
  min-height: 28px; padding: 0 5px; font-size: var(--fs-label); cursor: pointer;
}
.preview-zoom:is(:hover,[aria-pressed="true"]) { color: var(--motif-key); }
.generated-image {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
  border-radius: 10px;
  box-shadow: 0 12px 32px color-mix(in srgb, black 24%, transparent);
  transition: opacity 220ms ease, filter 220ms ease;
}
/* 생성 중에 남아 있는 옛 그림 — '지금 결과' 로 읽히지 않게 한 단계 물린다 */
.generated-image.dimmed { opacity: 0.45; filter: saturate(0.6); }
/* Forge 의 중간 그림은 저해상도다 — 원래 크기로 두면 손톱만 하게 뜬다. 결과가 뜰 자리를 그대로 채운다. */
.generated-image.preview { width: 100%; height: 100%; opacity: 0.95; }

.gen-overlay {
  position: absolute;
  top: 18px;
  left: 50%;
  transform: translateX(-50%);
  display: grid;
  grid-template-columns: auto 1fr;
  column-gap: 12px;
  row-gap: 8px;
  align-items: center;
  min-width: 260px;
  max-width: min(520px, calc(100% - 40px));
  padding: 11px 16px;
  border-radius: 12px;
  background: color-mix(in srgb, var(--bg-card) 92%, transparent);
  border: 1px solid color-mix(in srgb, var(--accent) 42%, var(--border-strong));
  box-shadow: 0 12px 32px color-mix(in srgb, black 28%, transparent);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  pointer-events: none;
}
.gen-overlay-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.gen-overlay-title { font-size: var(--fs-body); font-weight: var(--fw-bold); color: var(--accent); }
.gen-overlay-sub {
  font-size: var(--fs-meta);
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  color: var(--text-secondary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.gen-overlay-bar { grid-column: 1 / -1; height: 4px; border-radius: 999px; background: var(--rule); overflow: hidden; }

/* ── 빈 상태 · 대기 프로스트 스튜디오 카드 (Editor v5 드롭 카드 규격) ── */
.placeholder {
  position: relative;
  isolation: isolate;
  width: 100%;
  max-width: 440px;
  padding: 34px 30px;
  border-radius: 16px;
  background: color-mix(in srgb, var(--bg-card) 86%, transparent);
  border: 1px solid var(--border-strong);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  box-shadow: var(--surface-card-shadow, 0 16px 40px color-mix(in srgb, black 20%, transparent));
  text-align: center;
  user-select: none;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
}

.placeholder-icon {
  width: 60px;
  height: 60px;
  border-radius: 15px;
  background: var(--accent-dim);
  border: 1px solid color-mix(in srgb, var(--accent) 32%, transparent);
  color: var(--accent);
  font-size: 26px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 6px;
}

.placeholder-text {
  font-size: 18px;
  color: var(--text-primary);
  font-weight: var(--fw-bold);
  margin: 0;
}

.placeholder-sub {
  font-size: var(--fs-body);
  color: var(--text-secondary);
  line-height: 1.55;
  margin: 0;
}

/* ── 하단 프로스트 메타 정보 바 ── */
.info-bar {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 10px 16px;
  padding: 9px 18px;
  background: color-mix(in srgb, var(--bg-secondary) 90%, transparent);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  border-top: 1px solid var(--border);
  flex-shrink: 0;
}

.info-item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fs-meta);
  white-space: nowrap;
}
.info-label {
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
  color: var(--text-muted);
}
.info-val {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  font-size: var(--fs-meta);
  font-weight: var(--fw-medium);
  color: var(--text-primary);
}
.info-sep {
  width: 1px;
  height: 14px;
  background: var(--rule);
  flex-shrink: 0;
}
.explore-btn {
  height: 28px;
  padding: 0 12px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  white-space: nowrap;
  background: var(--accent-dim);
  border: 1px solid color-mix(in srgb, var(--accent) 44%, transparent);
  border-radius: 7px;
  color: var(--accent);
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
  cursor: pointer;
  transition: background 140ms ease, border-color 140ms ease;
}
.explore-btn:hover {
  background: color-mix(in srgb, var(--accent) 22%, transparent);
  border-color: var(--accent);
}

.generating-block {
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
}
.spinner {
  width: 40px;
  height: 40px;
  margin: 0 auto 12px;
  /* 진행 표시의 '빈 부분'은 구분선 역할이라 --rule (라이트에서도 보이는 값) */
  border: 3px solid var(--rule);
  border-top: 3px solid var(--accent);
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
}
.spinner.small { width: 22px; height: 22px; margin: 0; border-width: 2.5px; }
@keyframes spin { to { transform: rotate(360deg); } }
.gen-text {
  color: var(--accent);
  font-size: 14px;
  font-weight: var(--fw-bold);
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}
.progress-bar {
  width: 220px;
  max-width: 100%;
  height: 5px;
  background: var(--rule);
  border-radius: 999px;
  margin: 12px auto 0;
  overflow: hidden;
}
.progress-fill {
  height: 100%;
  background: var(--accent);
  border-radius: 999px;
  transition: width 0.3s ease;
}
</style>
