<template>
  <section class="launch-hub" aria-labelledby="hub-title">
    <div class="hub-content">
      <header>
        <div class="hub-heading">
          <h1 id="hub-title">모델 허브</h1>
          <span class="hub-sub">작업할 모델 구역을 선택하면 좌측이 작업 전용 곡선 아크 레일로 전환됩니다</span>
        </div>
        <button type="button" class="refresh-nodes" @click="refresh"><Icon name="refresh" size="15" /> 노드 확인</button>
      </header>
      <div class="family-grid">
        <button
          v-for="(id, idx) in primary"
          :key="id"
          type="button"
          class="family-card"
          :class="{ 'is-recent': recent === id, 'has-organic': hasOrganicFrame }"
          :data-family="id"
          @click="enterFamily(id)"
        >
          <OrganicThemeBorder variant="card" :seed="13 + idx * 19" />
          <span class="card-clip" aria-hidden="true">
            <span
              class="card-bg"
              :class="{ 'is-mood': isMoodFallback(id) }"
              :style="{ backgroundImage: `url(${hubArtwork(id)})` }"
            ></span>
            <span class="card-scrim"></span>
          </span>

          <span class="card-top">
            <span class="model-eyebrow">
              <span class="model-icon"><Icon :name="FAMILY_INFO[id].icon" size="17" /></span>
              <span class="eyebrow-code">0{{ idx + 1 }}</span>
            </span>
            <span v-if="recent === id" class="recent">최근</span>
          </span>
          <strong class="family-label">{{ FAMILY_INFO[id].label }}</strong>
          <span class="tagline">{{ FAMILY_INFO[id].tagline }}</span>
          <span class="card-foot">
            <span class="spec-pill">{{ FAMILY_INFO[id].steps }} steps · CFG {{ FAMILY_INFO[id].cfg }}</span>
            <span class="foot-right">
              <span class="node-state" :class="{ ready: availability[id]?.available }" :title="availability[id]?.reason || ''">{{ status(id) }}</span>
              <span class="enter-arrow" aria-hidden="true"><Icon name="chevron-right" size="14" /></span>
            </span>
          </span>
        </button>
      </div>
      <div class="secondary">
        <button type="button" :class="{ 'has-organic': hasOrganicFrame }" data-sec="sdxl" @click="enterFamily('sdxl')">
          <OrganicThemeBorder variant="compact" :seed="97" />
          <span class="sec-clip" aria-hidden="true">
            <span class="sec-bg" :class="{ 'is-mood': isMoodFallback('sdxl') }" :style="{ backgroundImage: `url(${hubArtwork('sdxl')})` }"></span>
            <span class="sec-scrim"></span>
          </span>
          <span class="sec-icon"><Icon name="image" size="17" /></span>
          <span class="sec-copy"><strong>SDXL · 기타</strong></span>
          <small v-if="recent === 'sdxl'" class="recent">최근</small>
          <Icon class="sec-chevron" name="chevron-right" size="14" />
        </button>
        <button type="button" :class="{ 'has-organic': hasOrganicFrame }" data-sec="creator" @click="navigate('creator')">
          <OrganicThemeBorder variant="compact" :seed="113" />
          <span class="sec-clip" aria-hidden="true">
            <span class="sec-bg" :class="{ 'is-mood': isMoodFallback('creator') }" :style="{ backgroundImage: `url(${hubArtwork('creator')})` }"></span>
            <span class="sec-scrim"></span>
          </span>
          <span class="sec-icon"><Icon name="cards" size="17" /></span>
          <span class="sec-copy"><strong>Creator</strong><small>MiniMax H3 · 코믹</small></span>
          <Icon class="sec-chevron" name="chevron-right" size="14" />
        </button>
        <button type="button" :class="{ 'has-organic': hasOrganicFrame }" data-sec="chat" @click="navigate('chat')">
          <OrganicThemeBorder variant="compact" :seed="131" />
          <span class="sec-clip" aria-hidden="true">
            <span class="sec-bg" :class="{ 'is-mood': isMoodFallback('chat') }" :style="{ backgroundImage: `url(${hubArtwork('chat')})` }"></span>
            <span class="sec-scrim"></span>
          </span>
          <span class="sec-icon"><Icon name="message" size="17" /></span>
          <span class="sec-copy"><strong>채팅 허브</strong><small>5대 LLM</small></span>
          <Icon class="sec-chevron" name="chevron-right" size="14" />
        </button>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import OrganicThemeBorder from '../components/OrganicThemeBorder.vue'
import { FAMILY_INFO, useWorkspaceFamily, type WorkspaceFamily } from '../composables/useWorkspaceFamily'
import { getSurfaceForPreset, getThemeState, subscribeTheme, type ThemeState } from '../theme/applyTheme'
import { getHubCardArtworkUrl, isBespokeHubWorldCover, type HubCardArtworkId } from '../theme/hubArtworks'
import { requestAction } from '../stores/widgetStore.js'

const primary = ['anima', 'moss', 'krea2', 'qwen'] as const
const router = useRouter()
const { availability, recent, selectFamily } = useWorkspaceFamily()

const themeState = ref<ThemeState>(getThemeState())
let unsubTheme: (() => void) | null = null

const activeSurface = computed(() => getSurfaceForPreset(themeState.value.preset))
const hasOrganicFrame = computed(() => themeState.value.artworkEnabled && activeSurface.value !== 'flat')

function hubArtwork(id: HubCardArtworkId): string {
  return getHubCardArtworkUrl(id, activeSurface.value)
}

function isMoodFallback(id: HubCardArtworkId): boolean {
  return activeSurface.value !== 'flat' && !isBespokeHubWorldCover(id, activeSurface.value)
}

function status(id: WorkspaceFamily) {
  const info = availability.value[id]
  if (!info?.checked) return '노드 미확인'
  return info.available ? '노드 사용 가능' : '노드 · 모델 점검 필요'
}

function navigate(tab: 't2i' | 'creator' | 'chat') {
  void router.push({ name: tab })
  requestAction('vue_tab_switch', { tab })
}

function enterFamily(id: WorkspaceFamily) {
  selectFamily(id)
  navigate('t2i')
}

function refresh() { requestAction('workspace_capabilities', { refresh: true }) }

onMounted(() => {
  themeState.value = getThemeState()
  unsubTheme = subscribeTheme((next) => {
    themeState.value = next
  })
})

onUnmounted(() => {
  unsubTheme?.()
  unsubTheme = null
})
</script>

<style scoped>
.launch-hub { width: 100%; height: 100%; overflow: auto; color: var(--text-primary); }
.hub-content { max-width: 1080px; margin: 0 auto; padding: clamp(24px, 4.5vw, 56px) clamp(18px, 4vw, 56px) 76px; }
header, .card-top, .model-eyebrow, .card-foot, .foot-right, .secondary button, .refresh-nodes { display: flex; align-items: center; gap: 8px; }
header, .card-top, .card-foot { justify-content: space-between; }
header { margin-bottom: 22px; flex-wrap: wrap; }
.hub-heading { display: flex; flex-direction: column; gap: 5px; }
h1 { margin: 0; font-size: clamp(22px, 2.8vw, 34px); letter-spacing: -0.02em; font-weight: var(--fw-bold); }
.hub-sub { color: var(--text-muted); font-size: var(--fs-meta); word-break: keep-all; }
button { color: inherit; font: inherit; cursor: pointer; text-align: left; }

.refresh-nodes {
  position: relative; overflow: hidden;
  background: color-mix(in srgb, var(--bg-card) 86%, transparent);
  color: var(--text-secondary);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-base);
  padding: 8px 13px;
  font-weight: var(--fw-medium);
  transition: background 160ms ease, color 160ms ease, border-color 160ms ease, transform 130ms ease;
}
.refresh-nodes:hover {
  background: color-mix(in srgb, var(--accent) 14%, var(--bg-card));
  color: var(--text-primary);
  border-color: color-mix(in srgb, var(--accent) 55%, var(--border-strong));
  transform: translateY(-1px);
}
.refresh-nodes:hover :deep(.icon) { transform: rotate(180deg); transition: transform 420ms cubic-bezier(0.22, 1, 0.36, 1); }

.family-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }

.family-card {
  --card-accent: var(--accent);
  position: relative;
  overflow: visible;
  isolation: isolate;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  padding: clamp(20px, 2.4vw, 26px) clamp(20px, 2.4vw, 26px) 18px;
  min-width: 0;
  min-height: 214px;
  gap: 6px;
  border: 1px solid var(--border-strong);
  border-radius: 12px;
  background: var(--bg-card);
  box-shadow: 0 10px 26px rgba(0, 0, 0, 0.16);
  transition: border-color 180ms ease, box-shadow 220ms ease, transform 200ms cubic-bezier(0.22, 1, 0.36, 1);
}
.family-card.has-organic {
  border-color: transparent;
}
.family-card[data-family="moss"] { --card-accent: var(--state-ok-fg); }
.family-card[data-family="krea2"] { --card-accent: var(--state-info-fg); }
.family-card[data-family="qwen"] { --card-accent: var(--tag-fx); }

.card-clip,
.sec-clip {
  position: absolute;
  inset: 0;
  border-radius: inherit;
  overflow: hidden;
  z-index: -1;
  pointer-events: none;
}

.card-bg {
  position: absolute;
  inset: -2%;
  background-size: cover;
  background-position: right center;
  background-repeat: no-repeat;
  opacity: 0.96;
  transform: scale(1.01) translate3d(0, 0, 0);
  transition: transform 520ms cubic-bezier(0.22, 1, 0.36, 1), opacity 280ms ease;
}
.card-bg.is-mood {
  opacity: 0.44;
  filter: saturate(0.88);
}

/* 좌측 45% 차분한 타이포 여백 확보 + 우측 55% 실사/회화 원화 본색 보존 */
.card-scrim {
  position: absolute;
  inset: 0;
  background:
    linear-gradient(
      92deg,
      color-mix(in srgb, var(--bg-card) 95%, transparent) 0%,
      color-mix(in srgb, var(--bg-card) 74%, transparent) 38%,
      color-mix(in srgb, var(--bg-card) 14%, transparent) 66%,
      transparent 100%
    ),
    linear-gradient(
      180deg,
      transparent 74%,
      color-mix(in srgb, var(--bg-card) 72%, transparent) 100%
    );
}

.family-card:hover {
  transform: translateY(-2px);
  box-shadow: 0 14px 32px rgba(0, 0, 0, 0.24);
}
.family-card:not(.has-organic):hover {
  border-color: color-mix(in srgb, var(--card-accent) 72%, var(--border-strong));
}
.family-card:hover .card-bg {
  transform: scale(1.045) translate3d(-0.8%, -0.4%, 0);
}

.family-card.is-recent:not(.has-organic) {
  border-color: var(--card-accent);
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--card-accent) 40%, transparent);
}

.model-eyebrow {
  gap: 8px;
}
.model-icon {
  color: var(--accent);
  background: color-mix(in srgb, var(--bg-card) 78%, transparent);
  border: 1px solid color-mix(in srgb, var(--accent) 26%, var(--border));
  border-radius: 7px;
  padding: 6px;
  display: inline-flex;
  backdrop-filter: blur(8px);
}
.eyebrow-code {
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
  letter-spacing: 0.08em;
  color: var(--text-muted);
}

.family-label { margin-top: 8px; font-size: clamp(20px, 2.3vw, 28px); letter-spacing: 0.02em; font-weight: var(--fw-bold); }
.tagline { flex: 1; color: var(--text-secondary); font-size: var(--fs-body); max-width: 64%; line-height: 1.5; word-break: keep-all; }
.card-foot { border-top: 1px solid color-mix(in srgb, var(--border) 72%, transparent); margin-top: 14px; padding-top: 10px; flex-wrap: wrap; color: var(--text-secondary); font-size: var(--fs-label); }
.spec-pill { font-weight: var(--fw-medium); color: var(--text-secondary); }
.enter-arrow {
  display: inline-flex;
  color: var(--accent);
  opacity: 0.82;
  transition: transform 180ms ease, opacity 180ms ease;
}
.family-card:hover .enter-arrow { transform: translateX(3px); opacity: 1; }

.recent, .node-state {
  font-size: var(--fs-label);
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  padding: 2px 8px;
  color: var(--text-secondary);
  font-weight: var(--fw-medium);
  background: color-mix(in srgb, var(--bg-card) 92%, transparent);
  backdrop-filter: blur(8px);
}
.recent { color: var(--on-accent); background: var(--accent-fill); border-color: transparent; font-weight: var(--fw-bold); }
.ready { color: var(--state-ok-fg); background: color-mix(in srgb, var(--state-ok-fg) 14%, var(--bg-card)); border-color: color-mix(in srgb, var(--state-ok-fg) 48%, transparent); }

.secondary { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 12px; margin-top: 16px; }
.secondary button {
  --sec-accent: var(--accent);
  position: relative;
  overflow: visible;
  isolation: isolate;
  padding: 14px 16px;
  border: 1px solid var(--border-strong);
  border-radius: 12px;
  background: var(--bg-card);
  transition: border-color 160ms ease, transform 160ms cubic-bezier(0.22, 1, 0.36, 1), box-shadow 180ms ease;
}
.secondary button.has-organic {
  border-color: transparent;
}
.secondary button[data-sec="sdxl"] { --sec-accent: var(--state-warn-fg); }
.secondary button[data-sec="creator"] { --sec-accent: var(--tag-fx); }
.secondary button[data-sec="chat"] { --sec-accent: var(--state-info-fg); }

.sec-bg {
  position: absolute;
  inset: -2%;
  background-size: cover;
  background-position: right center;
  background-repeat: no-repeat;
  opacity: 0.84;
  transform: scale(1.01);
  transition: transform 460ms cubic-bezier(0.22, 1, 0.36, 1), opacity 240ms ease;
}
.sec-bg.is-mood { opacity: 0.36; }
.sec-scrim {
  position: absolute;
  inset: 0;
  background: linear-gradient(
    94deg,
    color-mix(in srgb, var(--bg-card) 95%, transparent) 0%,
    color-mix(in srgb, var(--bg-card) 82%, transparent) 52%,
    color-mix(in srgb, var(--bg-card) 24%, transparent) 100%
  );
}

.secondary button:hover {
  transform: translateY(-2px);
  box-shadow: 0 10px 24px rgba(0, 0, 0, 0.18);
}
.secondary button:not(.has-organic):hover {
  border-color: color-mix(in srgb, var(--sec-accent) 68%, var(--border-strong));
}
.secondary button:hover .sec-bg { transform: scale(1.05); }

.sec-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  flex-shrink: 0;
  border-radius: 7px;
  color: var(--accent);
  background: color-mix(in srgb, var(--bg-card) 78%, transparent);
  border: 1px solid color-mix(in srgb, var(--accent) 26%, var(--border));
  backdrop-filter: blur(6px);
}
.sec-copy { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.secondary strong { font-size: var(--fs-body); font-weight: var(--fw-bold); }
.secondary small { display: block; color: var(--text-secondary); font-size: var(--fs-label); word-break: keep-all; }
.secondary small.recent { color: var(--on-accent); }
.sec-chevron { color: var(--accent); opacity: 0.8; transition: transform 160ms ease, opacity 160ms ease; }
.secondary button:hover .sec-chevron { transform: translateX(3px); opacity: 1; }

button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }

@media (prefers-reduced-motion: reduce) {
  .family-card, .card-bg, .sec-bg, .secondary button, .refresh-nodes { transition: none !important; }
}
@media (max-width: 620px) { .family-grid { grid-template-columns: 1fr; } }
</style>

<style>
/* :root 상태에 따른 허브 카드 라이트 블렌딩 & 에디토리얼 서체 — unscoped 분리(Vite 8 scoped 안전) */
:root[data-surface='botanical'] .launch-hub .family-label,
:root[data-surface='washi'] .launch-hub .family-label,
:root[data-surface='botanical'] .launch-hub h1,
:root[data-surface='washi'] .launch-hub h1 {
  font-family: 'Noto Serif KR', 'Batang', Georgia, serif;
}
:root[data-surface='washi'] .launch-hub .family-card,
:root[data-surface='washi'] .launch-hub .secondary button {
  border-radius: 4px;
}
:root[data-surface='ember'] .launch-hub .family-card,
:root[data-surface='ember'] .launch-hub .secondary button {
  border-radius: 5px;
}
:root[data-surface='abyssal'] .launch-hub .family-card,
:root[data-surface='abyssal'] .launch-hub .secondary button {
  border-radius: 15px;
}
:root[data-theme-mode='light'] .launch-hub .card-bg.is-mood {
  opacity: 0.52;
}
:root[data-theme-mode='light'] .launch-hub .family-card {
  box-shadow: 0 8px 22px rgba(0, 0, 0, 0.08);
}
:root[data-theme-mode='light'] .launch-hub .family-card:hover {
  box-shadow: 0 12px 28px rgba(0, 0, 0, 0.12);
}
:root[data-theme-mode='light'] .launch-hub .node-state:not(.ready) {
  background: color-mix(in srgb, var(--bg-card) 96%, transparent);
  border-color: var(--border-strong);
  color: var(--text-primary);
}
:root[data-theme-mode='light'] .launch-hub .card-scrim {
  background:
    linear-gradient(
      92deg,
      color-mix(in srgb, var(--bg-card) 96%, transparent) 0%,
      color-mix(in srgb, var(--bg-card) 82%, transparent) 42%,
      color-mix(in srgb, var(--bg-card) 18%, transparent) 68%,
      transparent 100%
    ),
    linear-gradient(
      180deg,
      transparent 74%,
      color-mix(in srgb, var(--bg-card) 74%, transparent) 100%
    );
}
:root[data-theme-mode='light'] .launch-hub .sec-scrim {
  background: linear-gradient(
    94deg,
    color-mix(in srgb, var(--bg-card) 96%, transparent) 0%,
    color-mix(in srgb, var(--bg-card) 86%, transparent) 54%,
    color-mix(in srgb, var(--bg-card) 26%, transparent) 100%
  );
}
</style>
