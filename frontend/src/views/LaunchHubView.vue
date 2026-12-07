<template>
  <section class="launch-hub" aria-labelledby="hub-title">
    <div class="hub-content">
      <header>
        <div class="hub-heading">
          <h1 id="hub-title">모델 허브</h1>
          <span class="hub-sub">작업할 모델 구역을 선택하면 최적의 워크플로와 파라미터로 바로 진입합니다</span>
        </div>
        <button type="button" class="refresh-nodes" @click="refresh"><Icon name="refresh" size="15" /> 노드 확인</button>
      </header>
      <div class="family-grid">
        <button
          v-for="id in primary"
          :key="id"
          type="button"
          class="family-card"
          :class="{ 'is-recent': recent === id }"
          :data-family="id"
          @click="enterFamily(id)"
        >
          <span class="card-bg" :style="{ backgroundImage: `url(${hubArtwork(id)})` }" aria-hidden="true"></span>
          <span class="card-scrim" aria-hidden="true"></span>

          <span class="card-top">
            <span class="model-icon"><Icon :name="FAMILY_INFO[id].icon" size="22" /></span>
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
        <button type="button" data-sec="sdxl" @click="enterFamily('sdxl')">
          <span class="sec-bg" :style="{ backgroundImage: `url(${hubArtwork('sdxl')})` }" aria-hidden="true"></span>
          <span class="sec-scrim" aria-hidden="true"></span>
          <span class="sec-icon"><Icon name="image" size="17" /></span>
          <span class="sec-copy"><strong>SDXL · 기타</strong></span>
          <small v-if="recent === 'sdxl'" class="recent">최근</small>
          <Icon class="sec-chevron" name="chevron-right" size="14" />
        </button>
        <button type="button" data-sec="creator" @click="navigate('creator')">
          <span class="sec-bg" :style="{ backgroundImage: `url(${hubArtwork('creator')})` }" aria-hidden="true"></span>
          <span class="sec-scrim" aria-hidden="true"></span>
          <span class="sec-icon"><Icon name="cards" size="17" /></span>
          <span class="sec-copy"><strong>Creator</strong><small>MiniMax H3 · 코믹</small></span>
          <Icon class="sec-chevron" name="chevron-right" size="14" />
        </button>
        <button type="button" data-sec="chat" @click="navigate('chat')">
          <span class="sec-bg" :style="{ backgroundImage: `url(${hubArtwork('chat')})` }" aria-hidden="true"></span>
          <span class="sec-scrim" aria-hidden="true"></span>
          <span class="sec-icon"><Icon name="message" size="17" /></span>
          <span class="sec-copy"><strong>채팅 허브</strong><small>5대 LLM</small></span>
          <Icon class="sec-chevron" name="chevron-right" size="14" />
        </button>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { useRouter } from 'vue-router'
import { FAMILY_INFO, useWorkspaceFamily, type WorkspaceFamily } from '../composables/useWorkspaceFamily'
import { getHubCardArtworkUrl, type HubCardArtworkId } from '../theme/hubArtworks'
import { requestAction } from '../stores/widgetStore.js'
const primary = ['anima', 'moss', 'krea2', 'qwen'] as const
const router = useRouter()
const { availability, recent, selectFamily } = useWorkspaceFamily()
function hubArtwork(id: HubCardArtworkId): string {
  return getHubCardArtworkUrl(id)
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
</script>

<style scoped>
.launch-hub { width: 100%; height: 100%; overflow: auto; color: var(--text-primary); }
.hub-content { max-width: 1080px; margin: 0 auto; padding: clamp(24px, 5vw, 72px) clamp(18px, 4vw, 64px); }
header, .card-top, .card-foot, .foot-right, .secondary button, .refresh-nodes { display: flex; align-items: center; gap: 8px; }
header, .card-top, .card-foot { justify-content: space-between; }
header { margin-bottom: 22px; flex-wrap: wrap; }
.hub-heading { display: flex; flex-direction: column; gap: 5px; }
h1 { margin: 0; font-size: clamp(23px, 3vw, 38px); letter-spacing: -0.02em; }
.hub-sub { color: var(--text-muted); font-size: var(--fs-meta); }
button { color: inherit; font: inherit; cursor: pointer; text-align: left; }

.refresh-nodes {
  position: relative; overflow: hidden;
  background: linear-gradient(135deg, color-mix(in srgb, var(--accent) 18%, transparent), color-mix(in srgb, var(--accent) 7%, transparent));
  color: var(--accent);
  border: 1px solid color-mix(in srgb, var(--accent) 55%, transparent);
  border-radius: var(--radius-base);
  padding: 8px 14px;
  font-weight: var(--fw-bold);
  box-shadow: 0 3px 12px color-mix(in srgb, var(--accent) 16%, transparent);
  transition: background 160ms ease, color 160ms ease, transform 130ms ease, box-shadow 180ms ease;
}
.refresh-nodes:hover {
  background: var(--accent-fill);
  color: var(--on-accent);
  border-color: var(--accent);
  transform: translateY(-1px);
  box-shadow: 0 6px 18px color-mix(in srgb, var(--accent) 34%, transparent);
}
.refresh-nodes:hover :deep(.icon) { transform: rotate(180deg); transition: transform 420ms cubic-bezier(0.22, 1, 0.36, 1); }

.family-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }

.family-card {
  --card-accent: var(--accent);
  position: relative;
  overflow: hidden;
  isolation: isolate;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  padding: clamp(18px, 2.4vw, 28px);
  min-width: 0;
  min-height: 212px;
  gap: 7px;
  border: 1px solid color-mix(in srgb, var(--card-accent) 34%, var(--border-strong));
  border-radius: 14px;
  background: var(--bg-card);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.1),
    0 10px 26px rgba(0, 0, 0, 0.16);
  transition: border-color 180ms ease, box-shadow 220ms ease, transform 200ms cubic-bezier(0.22, 1, 0.36, 1);
}

.family-card[data-family="moss"] { --card-accent: var(--state-ok-fg); }
.family-card[data-family="krea2"] { --card-accent: var(--state-info-fg); }
.family-card[data-family="qwen"] { --card-accent: var(--tag-fx); }

/* 모델별 전용 추상·상징 아트워크 배경 레이어 */
.card-bg {
  position: absolute;
  inset: -4%;
  z-index: -2;
  background-size: cover;
  background-position: right center;
  background-repeat: no-repeat;
  opacity: 0.88;
  transform: scale(1.02) translate3d(0, 0, 0);
  transition: transform 520ms cubic-bezier(0.22, 1, 0.36, 1), opacity 280ms ease, filter 320ms ease;
  pointer-events: none;
}

/* 좌측 텍스트 영역 WCAG AA 가독성 보장 + 우측 아트워크 발색 개방 스크림 */
.card-scrim {
  position: absolute;
  inset: 0;
  z-index: -1;
  background:
    linear-gradient(
      102deg,
      color-mix(in srgb, var(--bg-card) 94%, transparent) 0%,
      color-mix(in srgb, var(--bg-card) 86%, transparent) 42%,
      color-mix(in srgb, var(--bg-card) 48%, transparent) 68%,
      color-mix(in srgb, var(--bg-card) 14%, transparent) 100%
    ),
    radial-gradient(circle at 90% 15%, color-mix(in srgb, var(--card-accent) 16%, transparent), transparent 55%);
  pointer-events: none;
}

/* 라이트 테마에서는 밝은 카드 바탕에 아트워크가 자연스럽게 스며들도록 소프트 블렌딩 (unscoped 블록에서 :root 기준으로 적용) */

/* 카드 상단 흐르는 발광 리본 */
.family-card::before {
  content: '';
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 2px;
  z-index: 2;
  background: linear-gradient(
    90deg,
    transparent 0%,
    color-mix(in srgb, var(--card-accent) 90%, transparent) 38%,
    rgba(255, 255, 255, 0.75) 50%,
    color-mix(in srgb, var(--card-accent) 90%, transparent) 62%,
    transparent 100%
  );
  background-size: 220% 100%;
  opacity: 0.65;
  transition: opacity 200ms ease;
  pointer-events: none;
}

/* 호버 시 사선 유리 광택 스윕 */
.family-card::after {
  content: '';
  position: absolute;
  top: -30%;
  bottom: -30%;
  left: -60%;
  width: 45%;
  z-index: 2;
  background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.16), color-mix(in srgb, var(--card-accent) 22%, transparent), transparent);
  transform: translate3d(-120%, 0, 0) skewX(-20deg);
  transition: transform 640ms cubic-bezier(0.22, 1, 0.36, 1);
  pointer-events: none;
}

.family-card:hover {
  transform: translateY(-3px);
  border-color: color-mix(in srgb, var(--card-accent) 78%, var(--border-strong));
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.18),
    0 14px 32px color-mix(in srgb, var(--card-accent) 26%, transparent);
}
.family-card:hover .card-bg {
  transform: scale(1.09) translate3d(-1.5%, -1%, 0);
  opacity: 1;
}
.family-card:hover::before { opacity: 1; }
.family-card:hover::after { transform: translate3d(380%, 0, 0) skewX(-20deg); }

.family-card.is-recent {
  border-color: var(--card-accent);
  box-shadow:
    0 0 0 1px color-mix(in srgb, var(--card-accent) 46%, transparent),
    0 12px 30px color-mix(in srgb, var(--card-accent) 26%, transparent);
}
.family-card.is-recent::before { opacity: 1; }

.model-icon {
  color: var(--card-accent);
  background: linear-gradient(145deg, color-mix(in srgb, var(--card-accent) 26%, var(--bg-card)), color-mix(in srgb, var(--card-accent) 12%, var(--bg-card)));
  border: 1px solid color-mix(in srgb, var(--card-accent) 44%, transparent);
  box-shadow: 0 4px 14px color-mix(in srgb, var(--card-accent) 22%, transparent);
  border-radius: 10px;
  padding: 9px;
  display: inline-flex;
  backdrop-filter: blur(8px);
  transition: transform 200ms ease, box-shadow 200ms ease;
}
.family-card:hover .model-icon {
  transform: scale(1.07);
  box-shadow: 0 6px 20px color-mix(in srgb, var(--card-accent) 36%, transparent);
}

.family-label { margin-top: 6px; font-size: clamp(21px, 2.6vw, 35px); letter-spacing: .04em; }
.tagline { flex: 1; color: var(--text-secondary); font-size: var(--fs-body); max-width: 72%; line-height: 1.5; }
.card-foot { border-top: 1px solid color-mix(in srgb, var(--card-accent) 20%, var(--border)); margin-top: 12px; padding-top: 10px; flex-wrap: wrap; color: var(--text-secondary); font-size: var(--fs-label); }
.spec-pill { font-weight: var(--fw-medium); }
.enter-arrow {
  display: inline-flex;
  color: var(--card-accent);
  opacity: 0.78;
  transition: transform 180ms ease, opacity 180ms ease;
}
.family-card:hover .enter-arrow { transform: translateX(3px); opacity: 1; }

.recent, .node-state {
  font-size: var(--fs-label);
  border: 1px solid color-mix(in srgb, var(--card-accent, var(--border)) 28%, var(--border));
  border-radius: 12px;
  padding: 2px 9px;
  background: color-mix(in srgb, var(--bg-card) 84%, transparent);
  backdrop-filter: blur(8px);
}
.recent { color: var(--on-accent); background: var(--accent-fill); border-color: transparent; font-weight: var(--fw-bold); box-shadow: 0 2px 10px var(--accent-dim); }
.ready { color: var(--state-ok-fg); background: color-mix(in srgb, var(--state-ok-fg) 18%, var(--bg-card)); border-color: var(--state-ok-fg); }

.secondary { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 10px; margin-top: 16px; }
.secondary button {
  --sec-accent: var(--accent);
  position: relative;
  overflow: hidden;
  isolation: isolate;
  padding: 14px 15px;
  border: 1px solid color-mix(in srgb, var(--sec-accent) 32%, var(--border-strong));
  border-radius: 12px;
  background: var(--bg-card);
  transition: border-color 160ms ease, transform 160ms cubic-bezier(0.22, 1, 0.36, 1), box-shadow 180ms ease;
}
.secondary button[data-sec="sdxl"] { --sec-accent: var(--state-warn-fg); }
.secondary button[data-sec="creator"] { --sec-accent: var(--tag-fx); }
.secondary button[data-sec="chat"] { --sec-accent: var(--state-info-fg); }

.sec-bg {
  position: absolute;
  inset: -4%;
  z-index: -2;
  background-size: cover;
  background-position: right center;
  background-repeat: no-repeat;
  opacity: 0.82;
  transform: scale(1.02);
  transition: transform 460ms cubic-bezier(0.22, 1, 0.36, 1), opacity 240ms ease;
  pointer-events: none;
}
.sec-scrim {
  position: absolute;
  inset: 0;
  z-index: -1;
  background: linear-gradient(
    98deg,
    color-mix(in srgb, var(--bg-card) 94%, transparent) 0%,
    color-mix(in srgb, var(--bg-card) 84%, transparent) 48%,
    color-mix(in srgb, var(--bg-card) 26%, transparent) 100%
  );
  pointer-events: none;
}
/* 라이트 테마 하단 배너 스크림은 unscoped 블록에서 :root 기준으로 적용 */

.secondary button:hover {
  transform: translateY(-2px);
  border-color: color-mix(in srgb, var(--sec-accent) 74%, var(--border-strong));
  box-shadow: 0 10px 24px color-mix(in srgb, var(--sec-accent) 22%, transparent);
}
.secondary button:hover .sec-bg { transform: scale(1.09) translate3d(-1.5%, 0, 0); opacity: 1; }

.sec-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  flex-shrink: 0;
  border-radius: 9px;
  color: var(--sec-accent);
  background: color-mix(in srgb, var(--sec-accent) 18%, var(--bg-card));
  border: 1px solid color-mix(in srgb, var(--sec-accent) 38%, transparent);
  backdrop-filter: blur(6px);
}
.sec-copy { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.secondary strong { font-size: var(--fs-body); font-weight: var(--fw-bold); }
.secondary small { display: block; color: var(--text-secondary); font-size: var(--fs-label); }
.secondary small.recent { color: var(--on-accent); }
.sec-chevron { color: var(--sec-accent); opacity: 0.8; transition: transform 160ms ease, opacity 160ms ease; }
.secondary button:hover .sec-chevron { transform: translateX(3px); opacity: 1; }

button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }

@media (prefers-reduced-motion: reduce) {
  .family-card::before, .family-card .card-bg { animation: none !important; }
  .family-card, .family-card::after, .card-bg, .sec-bg, .secondary button, .refresh-nodes { transition: none !important; }
}
@media (max-width: 620px) { .family-grid { grid-template-columns: 1fr; } }
</style>

<style>
/* :root 상태에 따른 허브 카드 라이트 블렌딩 & 미세 호흡 모션 — scoped 안의 :global(:root) 은
   Vite 8 / LightningCSS 에서 후손 선택자가 잘려 <html> 자체에 붙을 수 있어 unscoped 로 분리한다. */
:root[data-theme-mode='light'] .launch-hub .card-bg {
  opacity: 0.78;
  filter: saturate(1.08) brightness(1.04);
}
:root[data-theme-mode='light'] .launch-hub .card-scrim {
  background:
    linear-gradient(
      102deg,
      color-mix(in srgb, var(--bg-card) 96%, transparent) 0%,
      color-mix(in srgb, var(--bg-card) 90%, transparent) 46%,
      color-mix(in srgb, var(--bg-card) 56%, transparent) 72%,
      color-mix(in srgb, var(--bg-card) 18%, transparent) 100%
    );
}
:root[data-theme-mode='light'] .launch-hub .sec-bg {
  opacity: 0.72;
  filter: brightness(1.04);
}
:root[data-theme-mode='light'] .launch-hub .sec-scrim {
  background: linear-gradient(
    98deg,
    color-mix(in srgb, var(--bg-card) 96%, transparent) 0%,
    color-mix(in srgb, var(--bg-card) 88%, transparent) 52%,
    color-mix(in srgb, var(--bg-card) 28%, transparent) 100%
  );
}
:root[data-ui-motion='on'] .launch-hub .family-card::before {
  animation: ur-hub-ribbon-flow 6.2s ease-in-out infinite;
}
:root[data-ui-motion='on'] .launch-hub .family-card:not(:hover) .card-bg {
  animation: ur-hub-art-breathe 18s ease-in-out infinite;
}
:root[data-ui-motion='on'] .launch-hub .family-card:nth-child(2) .card-bg { animation-delay: -4.5s; }
:root[data-ui-motion='on'] .launch-hub .family-card:nth-child(3) .card-bg { animation-delay: -9s; }
:root[data-ui-motion='on'] .launch-hub .family-card:nth-child(4) .card-bg { animation-delay: -13.5s; }

@keyframes ur-hub-ribbon-flow {
  0%, 100% { background-position: 0% 50%; }
  50% { background-position: 100% 50%; }
}
@keyframes ur-hub-art-breathe {
  0%, 100% { transform: scale(1.02) translate3d(0, 0, 0); }
  50% { transform: scale(1.055) translate3d(-1%, -0.8%, 0); }
}
</style>
