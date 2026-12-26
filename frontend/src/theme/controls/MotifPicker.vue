<template>
  <section class="motif-picker" :class="{ compact }" aria-label="아트워크 테마">
    <div v-if="skin && theme.artworkEnabled" :key="skin + replay" aria-hidden="true"
      class="motif-land" :class="{ still: paused || quiet }">
      <MotifScene :skin="skin" />
    </div>
    <div class="motif-name" aria-live="polite">
      <span>테마</span>
      <strong>{{ nameOf(theme.preset) }}</strong>
    </div>
    <div class="motif-choices" role="group" aria-label="아트워크 테마 선택">
      <button v-for="id in choices" :key="id" type="button" class="motif-choice"
        :data-choice="id" :aria-pressed="skin === id" :aria-label="nameOf(id)"
        :title="PRESETS[id].label" @click="choose(id)">
        <span><MotifIcon :skin="id" /></span>
      </button>
    </div>
  </section>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { useGenerationTheme } from '../../composables/useGenerationTheme'
import { PRESETS } from '../presets'
import type { ArtworkSurfaceId } from '../artworkAssets'
import MotifIcon from './MotifIcon.vue'
import MotifScene from './MotifScene.vue'

defineProps<{ compact?: boolean; paused?: boolean }>()
const emit = defineEmits<{ select: [skin: ArtworkSurfaceId] }>()
const { theme, skin, quiet } = useGenerationTheme()
const choices: ArtworkSurfaceId[] = ['cosmos', 'botanical', 'abyssal', 'ember', 'glacier', 'washi']
const replay = ref(0)
function nameOf(id: string) { return PRESETS[id].label.split(' · ')[0] }
function choose(id: ArtworkSurfaceId) {
  if (skin.value !== id) emit('select', id)
  else if (!quiet.value) replay.value++
}
</script>

<style scoped>
.motif-picker {
  position: relative; isolation: isolate; overflow: hidden; min-width: 0;
  padding-inline: var(--pick-pad, 22px);
}
.motif-land {
  position: absolute; inset: 0 0 auto; height: 145px; z-index: -1; pointer-events: none;
  mask-image: linear-gradient(black 38%, rgb(0 0 0 / 87%) 48%, rgb(0 0 0 / 16%) 62%, transparent 78%);
}
.motif-land .panorama {
  width: 100%; height: 100%; overflow: visible;
  mask-image: linear-gradient(90deg, transparent, rgb(0 0 0 / 25%) 16%, rgb(0 0 0 / 42%) 31%, black 54%);
}
.motif-name {
  height: 83px; padding-top: 5px; display: grid; align-content: center; gap: 2px;
  font-size: 12px; line-height: 1.45; color: var(--text-secondary);
}
.motif-name strong { font-size: 22px; color: var(--text-primary); letter-spacing: -.016em; line-height: 1.35; font-weight: var(--fw-bold); }
:root:is([data-surface="washi"],[data-surface="botanical"]) .motif-name strong {
  font-family: 'Noto Serif KR','Nanum Myeongjo','Batang','AppleMyungjo','Malgun Gothic',serif;
  letter-spacing: -.024em;
}
.motif-choices { display: grid; grid-template-columns: repeat(6, minmax(0,1fr)); padding-bottom: 9px; border-bottom: 1px solid var(--border); }
.motif-choice { display: grid; place-items: center; background: transparent; border: none; min-width: 0; height: 45px; padding: 0; cursor: pointer; color: var(--text-secondary); }
.motif-choice span { position: relative; width: min(35px, 100%); height: 34px; display: grid; place-items: center; border-radius: 10px; }
.motif-choice svg { pointer-events: none; }
.motif-choice[aria-pressed="true"] span { color: var(--motif-key); background: color-mix(in srgb, var(--motif-key) 13%, var(--motif-panel)); }
.motif-choice[aria-pressed="true"] svg { stroke-width: 1.82; }
.motif-choice[data-choice="botanical"][aria-pressed="true"] span { border-radius: 50% 18% 50% 18%; }
.motif-choice[data-choice="abyssal"][aria-pressed="true"] span { border-radius: 50%; }
.motif-choice[data-choice="washi"][aria-pressed="true"] span { border-radius: 4px; }
.motif-choice span::after {
  content: ''; position: absolute; height: 2px; bottom: -4px; width: 12px; border-radius: 8px;
  background: currentColor; opacity: 0; transform: scaleX(.4);
}
.motif-choice[aria-pressed="true"] span::after { opacity: 1; transform: scaleX(1); }
.motif-picker.compact { --pick-pad: 8px; }
.compact .motif-name { height: 62px; padding-left: 5px; }
.compact .motif-name strong { font-size: 18px; }
.compact .motif-land { height: 105px; }
.compact .motif-choice span { height: 30px; width: 29px; }
.compact .motif-choice svg { width: 18px; height: 18px; }
.compact .motif-choices { padding-bottom: 6px; }
@media (hover:hover) and (pointer:fine) {
  .motif-choice[aria-pressed="false"]:hover span { color: var(--text-primary); background: var(--bg-button-hover); }
}
@media (prefers-reduced-motion:no-preference) {
  :root[data-ui-motion="on"] .motif-choice span { transition: color 150ms, background-color 150ms; }
  :root[data-ui-motion="on"] .motif-choice span::after { transition: transform 180ms var(--ur-ease-spring), opacity 140ms; }
}
@media (forced-colors:active) {
  .motif-land { display: none; }
  .motif-choice[aria-pressed="true"] span { outline: 2px solid Highlight; }
}
</style>
