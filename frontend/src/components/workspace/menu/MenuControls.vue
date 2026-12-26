<template>
  <div ref="host" class="menu-controls" :class="{ compact }" @keydown.esc="escape" @focusout="focusOut">
    <button v-if="compact" ref="toggle" type="button" class="menu-toggle" :aria-expanded="open"
      :aria-controls="open ? id : undefined" aria-label="테마 설정" @click="open = !open">
      <Icon name="sliders" size="15" />
      테마 설정
      <Icon :name="open ? 'chevron-down' : 'chevron-up'" size="13" />
    </button>
    <div v-if="skin && (open || !compact)" :id="id" class="menu-options" role="group" aria-label="작업 메뉴 설정">
      <MotifPicker v-if="compact" compact :paused="paused" @select="chooseSkin" />
      <strong v-if="compact">{{ headline[skin] }}</strong>
      <div class="menu-line">
        <span data-setting-label data-keywords="테마 자동 공전 유성 해파리 숲길 등불 매화 설릉 허브 카드 작업실 진입 전환 효과">메뉴 움직임</span>
        <ToggleSwitch aria-label="메뉴 움직임" :model-value="options.motion" :disabled="blocked"
          @update:model-value="save({ motion: $event })" />
      </div>
      <div class="menu-line">
        <span data-setting-label data-keywords="테마 아이콘 이름 표시">이름 항상 표시</span>
        <ToggleSwitch aria-label="이름 항상 표시" :model-value="menuNames(options, skin)"
          @update:model-value="saveNames" />
      </div>
      <div v-if="skin === 'glacier'" class="menu-line">
        <span data-setting-label data-keywords="글레이셔 설릉 아이콘 선택 표식">정상 깃발</span>
        <ToggleSwitch aria-label="정상 깃발" :model-value="options.summitFlag"
          @update:model-value="save({ summitFlag: $event })" />
      </div>
      <label class="menu-speed">
        <span>흐름 속도</span><output>{{ draft }}%</output>
        <input type="range" v-motif-range min="50" max="150" step="5" aria-label="움직임 속도"
          :disabled="blocked || !options.motion" :value="draft" @input="draft = Number(($event.target as HTMLInputElement).value)"
          @change="save({ speed: draft })" @keydown="handleRange" />
      </label>
      <small v-if="reduced">시스템의 동작 줄이기가 적용 중입니다.</small>
      <small v-else-if="!theme.uiMotionEnabled">UI 마이크로 애니메이션이 꺼져 있습니다.</small>
      <small v-else-if="paused">이미지를 생성하는 동안 잠시 멈춥니다.</small>
      <small v-else-if="!compact">모델 허브에서 작업실로 이어지는 전환 효과도 함께 제어합니다.</small>
    </div>
  </div>
</template>

<script setup lang="ts">
import { vMotifRange } from '../../../theme/controls/motifRange'
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import ToggleSwitch from '../../ToggleSwitch.vue'
import MotifPicker from '../../../theme/controls/MotifPicker.vue'
import { getSurfaceForPreset, getThemeState, setTheme, subscribeTheme } from '../../../theme/applyTheme'
import { isArtworkSurface, type ArtworkSurfaceId } from '../../../theme/artworkAssets'
import { menuNames, type MenuOptions } from '../../../theme/menuOptions'
import { requestAction } from '../../../stores/widgetStore.js'

defineProps<{ compact?: boolean; paused?: boolean }>()
const id = useId()
const host = ref<HTMLElement>()
const toggle = ref<HTMLButtonElement>()
const open = ref(false)
const headline: Record<ArtworkSurfaceId, string> = {
  cosmos: '별의 일주와 초승달', botanical: '숲길', abyssal: '해파리', ember: '등불', washi: '매화', glacier: '설릉',
}
const theme = ref(getThemeState())
const skin = computed(() => {
  const id = getSurfaceForPreset(theme.value.preset)
  return isArtworkSurface(id) ? id : null
})
const options = computed(() => theme.value.menuOptions)
const draft = ref(options.value.speed)
const reduced = ref(false)
const blocked = computed(() => !theme.value.uiMotionEnabled || reduced.value)
let media: MediaQueryList | undefined
let unsubscribe: (() => void) | undefined

function save(change: Partial<MenuOptions>) {
  setTheme({ menuOptions: { ...options.value, ...change } }, payload => requestAction('save_ui_prefs', payload))
}
function chooseSkin(preset: ArtworkSurfaceId) {
  setTheme({ preset }, payload => requestAction('save_ui_prefs', payload))
}
function saveNames(enabled: boolean) {
  if (skin.value) save({ names: { ...options.value.names, [skin.value]: enabled } })
}
function handleRange(e: KeyboardEvent) {
  if (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End') e.stopPropagation()
}
function followOS() { reduced.value = !!media?.matches }
function outside(e: Event) {
  if (!host.value?.contains(e.target as Node)) open.value = false
}
function escape(e: KeyboardEvent) {
  if (!open.value) return
  e.stopPropagation()
  open.value = false
  toggle.value?.focus()
}
function focusOut(e: FocusEvent) {
  if (e.relatedTarget && !host.value?.contains(e.relatedTarget as Node)) open.value = false
}
watch(open, value => {
  if (value) document.addEventListener('pointerdown', outside, true)
  else document.removeEventListener('pointerdown', outside, true)
})
watch(() => options.value.speed, value => { draft.value = value })
onMounted(() => {
  theme.value = getThemeState()
  unsubscribe = subscribeTheme(state => { theme.value = state })
  media = window.matchMedia('(prefers-reduced-motion: reduce)')
  followOS()
  media.addEventListener('change', followOS)
})
onBeforeUnmount(() => {
  unsubscribe?.()
  media?.removeEventListener('change', followOS)
  document.removeEventListener('pointerdown', outside, true)
})
</script>

<style scoped>
.menu-controls { position: relative; flex: 1; min-width: 0; }
.menu-toggle {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 6px;
  height: 32px;
  color: var(--text-secondary);
  border: 0;
  font: inherit;
  font-size: 12px;
  background: transparent;
  border-radius: 5px;
  cursor: pointer;
}
.menu-toggle:is(:hover,[aria-expanded=true]) { color: var(--map-key); }
.menu-options {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px 28px;
  margin-top: 12px;
  padding: 12px 16px;
  background: var(--bg-secondary);
  color: var(--text-secondary);
  font-size: var(--fs-label);
  border-radius: var(--radius-base);
  border: 1px solid var(--border);
}
.compact .menu-options {
  position: absolute;
  left: 0;
  bottom: calc(100% + 6px);
  display: grid;
  gap: 4px;
  width: 216px;
  background: var(--motif-panel);
  border-color: var(--iv-outline);
  border-radius: var(--iv-radius);
  font-size: 12px;
  box-shadow: 0 6px 26px color-mix(in srgb, var(--bg-primary) 48%, transparent);
  max-height: calc(100vh - 100px);
  overflow-y: auto;
  overscroll-behavior: contain;
}
.compact .motif-picker { margin: -12px -16px 6px; }
.menu-options strong { color: var(--text-primary); margin-bottom: 3px; font-size: 13px; }
.menu-line, .menu-speed { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 32px; }
.menu-speed { flex: 1; flex-wrap: wrap; gap: 4px; min-width: 145px; margin: 0; }
.menu-speed input { width: 100%; margin: 0; accent-color: var(--accent); cursor: pointer; }
.menu-options :disabled { opacity: .55; cursor: default; }
.menu-options small { font-size: 11.5px; line-height: 1.45; }
</style>
