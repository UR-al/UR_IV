<template>
  <div v-if="skin" class="generation-loader" :class="[kind, { medal, preparing: !steps }]" :data-skin="skin"
    :data-variant="variant" :data-motion="quiet || paused ? 'still' : 'on'"
    role="progressbar" :aria-label="previewSkin ? '로딩바 미리보기' : '이미지 생성'"
    :aria-valuenow="percent" :aria-valuetext="description">
    <div class="loader-layout">
      <div class="illustration">
        <GenerationArt :key="skin + kind + variant" :skin="skin" :kind="kind" :variant="variant"
          :quiet="quiet" :paused="paused" :fraction="fraction" />
      </div>
      <div class="readout">
        <div v-if="percent != null" class="number">{{ percent }}<span>%</span></div>
        <span class="phase">{{ label }}</span>
      </div>
      <div v-if="stepText" class="measure">
        <span>{{ stepText }}</span>
        <span v-if="remaining" class="eta">{{ remaining }}</span>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent } from 'vue'
import { useGenerationTheme } from '../composables/useGenerationTheme'
import type { ArtworkSurfaceId } from '../theme/artworkAssets'
import type { LoaderKind } from '../theme/generation/loaders'
import { normalizeSteps, progressPercent, type GenerationSteps } from '../utils/generationProgress'

const GenerationArt = defineAsyncComponent(() => import('../theme/generation/GenerationArt.vue'))
const props = withDefaults(defineProps<{
  kind?: LoaderKind
  steps?: GenerationSteps | null
  eta?: string
  cancelling?: boolean
  previewSkin?: ArtworkSurfaceId
  paused?: boolean
}>(), { kind: 'compact', paused: false })
const { theme, skin: current, quiet } = useGenerationTheme()
const skin = computed(() => props.previewSkin ?? current.value)
const variant = computed(() => skin.value ? theme.value.loaders[skin.value][props.kind] : 'A')
const medal = computed(() => props.kind === 'compact' && variant.value === 'A')
const steps = computed(() => props.steps ? normalizeSteps(props.steps.step, props.steps.total) : null)
const percent = computed(() => steps.value ? progressPercent(steps.value.step, steps.value.total) : undefined)
const fraction = computed(() => steps.value ? steps.value.step / steps.value.total : 0)
const label = computed(() => {
  if (props.cancelling) return '취소 중'
  if (!steps.value?.step) return '준비 중'
  return fraction.value >= 1 ? '마무리 중' : '생성 중'
})
const stepText = computed(() => steps.value ? steps.value.step + ' / ' + steps.value.total : '')
const remaining = computed(() => {
  if (!props.eta || props.eta === 'ETA 0s' || fraction.value >= 1 || props.cancelling) return ''
  const match = /^ETA (?:(\d+)m)?(\d+)s$/.exec(props.eta)
  if (!match) return props.eta
  return (match[1] ? match[1] + '분 ' : '') + Number(match[2]) + '초 남음'
})
const description = computed(() => [label.value, stepText.value, remaining.value].filter(Boolean).join(' · '))
</script>

<style scoped>
.generation-loader {
  --letter: Cambria, Georgia, serif;
  --metal: var(--key);
  --falloff: none;
  position: relative;
  isolation: isolate;
  width: 100%;
  min-width: 0;
  overflow: hidden;
  pointer-events: none;
  user-select: none;
  container-type: inline-size;
  font: var(--fw-medium) var(--fs-meta)/1.4 "Segoe UI", "Malgun Gothic", sans-serif;
  font-variant-numeric: tabular-nums;
  color: var(--ink);
  background: var(--matte);
}
[data-skin="cosmos"] {
  --matte: #08091b; --ink: #f1f0ff; --sub: #d6d5f0; --key: #cdb9ff; --metal: #dfd4ff; --glint: #acb0ff; --line: #31344f;
  --falloff: linear-gradient(85deg, #04061596, transparent 42%);
}
[data-skin="botanical"] {
  --matte: #081810; --ink: #f0f6e8; --sub: #bfd0c4; --key: #f6d67e; --glint: #f3c34d; --line: #263e33;
  --falloff: linear-gradient(80deg, #05160fc4, transparent 52%);
}
[data-skin="abyssal"] {
  --matte: #03141f; --ink: #eafaff; --sub: #c7dfe6; --key: #77e6ea; --metal: #9df8fa; --glint: #98f1ff; --line: #22424f;
  --letter: "Segoe UI Light", "Segoe UI", sans-serif;
  --falloff: linear-gradient(26deg, #02101ef5, #01162461 24%, transparent 45%);
}
[data-skin="ember"] {
  --matte: #1c0e0c; --ink: #fff1e0; --sub: #dec5b5; --key: #ffc88c; --glint: #ff9a53; --line: #493027;
  --falloff: linear-gradient(19deg, #180d0bef, transparent 46%);
}
[data-skin="washi"] {
  --matte: #faf2e5; --ink: #382924; --sub: #614840; --key: #9d2635; --glint: #dc847e; --line: #e2d3bf;
  --falloff: linear-gradient(118deg, #fcf4e7c1, transparent 53%);
}
[data-skin="glacier"] {
  --matte: #eef6fc; --ink: #103654; --sub: #35506d; --key: #105596; --glint: #69b8ea; --line: #cbddec;
  --letter: "Segoe UI Light", "Segoe UI", sans-serif;
  --falloff: linear-gradient(135deg, #f3f9ffd9, transparent 64%);
}
.loader-layout {
  position: relative;
  height: 100%;
  display: flex;
  align-items: center;
  white-space: nowrap;
}
.readout, .measure {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
}
.phase { color: var(--metal); }
.number {
  font: var(--fw-normal) 29px/1 var(--letter);
  font-variant-numeric: tabular-nums lining-nums;
  letter-spacing: -.023em;
  color: var(--ink);
}
.number span { font: var(--fw-medium) max(11px, .43em)/1 "Segoe UI", sans-serif; color: var(--metal); margin-left: .12em; }
.measure { font-size: 13px; }
.eta { color: var(--sub); font-size: 12px; }
.full { flex: 1; min-height: 0; container-type: size; }
.full .illustration, .full .illustration::after { position: absolute; inset: 0; }
.full .illustration { isolation: isolate; }
.full .illustration::after { content: ""; background: var(--falloff); z-index: 2; }
.full .loader-layout {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  align-content: end;
  align-items: baseline;
  gap: 12px;
  padding: 0 5% 13.5cqh 8%;
  box-sizing: border-box;
}
.full .readout { display: contents; font-size: var(--fs-body); font-weight: var(--fw-bold); }
.full .phase { position: relative; }
.full .measure { justify-self: start; gap: 10px; color: var(--sub); }
.full .eta { padding-left: 10px; border-left: 1px solid color-mix(in srgb, var(--key) 28%, var(--line)); }
.full .number { position: relative; grid-column: 1 / -1; font-size: clamp(36px, min(10cqw, 18cqh), 86px); }
.full.preparing .phase { font-size: clamp(15px, 2.8cqw, 22px); }
.full:is([data-skin="cosmos"], [data-skin="washi"], [data-skin="glacier"]) .loader-layout { padding-bottom: 0; height: auto; }
.full[data-skin="cosmos"] .loader-layout { padding-top: 38cqh; }
.full[data-skin="washi"] .loader-layout { padding-top: 11cqh; }
.full[data-skin="glacier"] .loader-layout { padding-top: 20cqh; }
.full:is([data-skin="cosmos"], [data-skin="washi"], [data-skin="glacier"]) .illustration { height: 100cqh; }
.compact { height: 94px; flex: none; border-top: 1px solid var(--line); box-sizing: border-box; }
.compact .loader-layout {
  display: grid;
  grid-template-columns: minmax(82px, 1fr) minmax(0, 322px) minmax(82px, 1fr);
  gap: 10px;
  justify-items: center;
  max-width: 728px;
  margin: auto;
  padding-inline: 2%;
}
.compact .readout, .compact .measure { flex-direction: column; }
.compact .illustration { position: relative; width: 100%; aspect-ratio: 485 / 128; grid-column: 2; grid-row: 1; }
.compact .readout { grid-column: 1; grid-row: 1; }
.compact .measure { grid-column: 3; grid-row: 1; }
.medal .loader-layout { display: flex; justify-content: center; gap: 15px; }
.medal .illustration { width: 109px; aspect-ratio: 280 / 222; }
.medal[data-skin="glacier"] .illustration { width: 93px; top: 2px; }
.medal .readout, .medal .measure { align-items: start; min-width: 62px; }
.medal .measure { padding-left: 15px; border-left: 1px solid var(--line); }
@container (max-width: 480px) {
  .compact .loader-layout { grid-template-columns: 68px minmax(0, 1fr) 78px; gap: 7px; }
  .number { font-size: 23px; }
  .measure { font-size: 12px; }
}
@container (max-width: 390px) {
  .compact:not(.medal) .loader-layout {
    grid-template-columns: auto auto;
    grid-template-rows: 56px 24px;
    justify-content: center;
    gap: 0 12px;
    align-content: center;
  }
  .compact:not(.medal) .illustration { width: min(200px, 84cqw); grid-column: 1 / 3; grid-row: 1; }
  .compact:not(.medal) :is(.readout, .measure) { flex-direction: row; grid-row: 2; gap: 7px; }
  .compact:not(.medal) .readout { justify-self: end; }
  .compact:not(.medal) .measure { grid-column: 2; justify-self: start; }
  .compact:not(.medal).preparing .readout { grid-column: 1 / 3; justify-self: center; }
  .medal .illustration, .medal[data-skin="glacier"] .illustration { width: min(34cqw, 96px); }
  .medal .measure { padding-left: 9px; min-width: 0; }
}
@container (max-width: 260px) {
  .compact .eta { display: none; }
  .medal .readout { min-width: 48px; }
  .medal .loader-layout { gap: 5px; }
}
@container (max-width: 540px) or (max-aspect-ratio: 23/20) {
  .full .loader-layout, .full[data-skin="cosmos"] .loader-layout { height: 100%; padding: 0 4% 8cqh 6%; gap: 8px; }
  .full[data-skin="washi"] .loader-layout, .full[data-skin="glacier"] .loader-layout { padding: 10cqh 4% 0 6%; }
  .full .illustration::after { background: linear-gradient(15deg, var(--matte), transparent 46%); }
  .full:is([data-skin="washi"], [data-skin="glacier"]) .illustration::after { background: linear-gradient(140deg, var(--matte), transparent 58%); }
  .full .measure { gap: 7px; }
  .full .eta { padding-left: 7px; }
}
@container (max-width: 270px) or (max-height: 130px) {
  .full .eta { display: none; }
}
@container (max-width: 180px) {
  .full .measure { grid-column: 1 / -1; }
  .compact .measure { display: none; }
  .compact:not(.medal) .readout { grid-column: 1 / 3; justify-self: center; }
}
@container (max-width: 115px) {
  .full .number { font-size: 24px; }
  .medal .loader-layout { flex-direction: column; }
  .medal .readout { align-items: center; }
  .compact:not(.medal) .loader-layout { grid-template-rows: 35px auto; }
  .compact:not(.medal) .readout { flex-direction: column; gap: 2px; }
}
</style>
