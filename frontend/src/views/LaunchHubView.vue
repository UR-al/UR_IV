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
        <button v-for="id in primary" :key="id" type="button" class="family-card" :class="{ 'is-recent': recent === id }" :data-family="id" @click="enterFamily(id)">
          <!-- 모델 구역별 고유 기하학/대기 워터마크 SVG -->
          <svg v-if="id === 'anima'" class="card-art" viewBox="0 0 160 120" fill="none" aria-hidden="true">
            <circle cx="116" cy="48" r="46" stroke="currentColor" stroke-width="1" stroke-dasharray="3 5" opacity="0.45" />
            <circle cx="116" cy="48" r="28" stroke="currentColor" stroke-width="1.2" opacity="0.55" />
            <path d="M116 14 L121 43 L150 48 L121 53 L116 82 L111 53 L82 48 L111 43 Z" fill="currentColor" opacity="0.24" />
            <path d="M74 26 L76.5 34 L84.5 36.5 L76.5 39 L74 47 L71.5 39 L63.5 36.5 L71.5 34 Z" fill="currentColor" opacity="0.48" />
            <circle cx="144" cy="22" r="2.6" fill="currentColor" opacity="0.7" />
          </svg>
          <svg v-else-if="id === 'moss'" class="card-art" viewBox="0 0 160 120" fill="none" aria-hidden="true">
            <rect x="86" y="16" width="54" height="54" rx="10" stroke="currentColor" stroke-width="1.3" opacity="0.5" />
            <rect x="70" y="32" width="54" height="54" rx="10" stroke="currentColor" stroke-width="1.2" opacity="0.34" />
            <path d="M98 44 L113 29 L128 44 L113 59 Z" fill="currentColor" opacity="0.22" stroke="currentColor" stroke-width="1.1" />
            <path d="M86 34 H140 M104 16 V70 M122 16 V70" stroke="currentColor" stroke-width="0.75" opacity="0.28" />
          </svg>
          <svg v-else-if="id === 'krea2'" class="card-art" viewBox="0 0 160 120" fill="none" aria-hidden="true">
            <path d="M62 84 A56 56 0 0 1 146 22" stroke="currentColor" stroke-width="1.4" opacity="0.52" />
            <path d="M76 92 A44 44 0 0 1 148 38" stroke="currentColor" stroke-width="1" stroke-dasharray="4 4" opacity="0.4" />
            <circle cx="118" cy="50" r="21" stroke="currentColor" stroke-width="1.4" opacity="0.6" />
            <circle cx="118" cy="50" r="8" fill="currentColor" opacity="0.28" />
            <path d="M118 20 V30 M118 70 V80 M88 50 H98 M138 50 H148" stroke="currentColor" stroke-width="1.3" opacity="0.65" />
          </svg>
          <svg v-else class="card-art" viewBox="0 0 160 120" fill="none" aria-hidden="true">
            <rect x="96" y="14" width="44" height="36" rx="7" stroke="currentColor" stroke-width="1.2" opacity="0.45" />
            <rect x="74" y="34" width="48" height="38" rx="7" fill="currentColor" fill-opacity="0.1" stroke="currentColor" stroke-width="1.3" opacity="0.58" />
            <rect x="106" y="54" width="38" height="32" rx="7" stroke="currentColor" stroke-width="1.1" opacity="0.38" />
            <path d="M98 44 L101 51 L108 54 L101 57 L98 64 L95 57 L88 54 L95 51 Z" fill="currentColor" opacity="0.55" />
          </svg>

          <span class="card-top"><span class="model-icon"><Icon :name="FAMILY_INFO[id].icon" size="22" /></span>
            <span v-if="recent === id" class="recent">최근</span></span>
          <strong class="family-label">{{ FAMILY_INFO[id].label }}</strong>
          <span class="tagline">{{ FAMILY_INFO[id].tagline }}</span>
          <span class="card-foot">
            <span>{{ FAMILY_INFO[id].steps }} steps · CFG {{ FAMILY_INFO[id].cfg }}</span>
            <span class="foot-right">
              <span class="node-state" :class="{ ready: availability[id]?.available }" :title="availability[id]?.reason || ''">{{ status(id) }}</span>
              <span class="enter-arrow" aria-hidden="true"><Icon name="chevron-right" size="14" /></span>
            </span>
          </span>
        </button>
      </div>
      <div class="secondary">
        <button type="button" data-sec="sdxl" @click="enterFamily('sdxl')">
          <span class="sec-icon"><Icon name="image" size="17" /></span>
          <span><strong>SDXL · 기타</strong></span>
          <small v-if="recent === 'sdxl'" class="recent">최근</small>
          <Icon class="sec-chevron" name="chevron-right" size="14" />
        </button>
        <button type="button" data-sec="creator" @click="navigate('creator')">
          <span class="sec-icon"><Icon name="cards" size="17" /></span>
          <span><strong>Creator</strong><small>MiniMax H3 · 코믹</small></span>
          <Icon class="sec-chevron" name="chevron-right" size="14" />
        </button>
        <button type="button" data-sec="chat" @click="navigate('chat')">
          <span class="sec-icon"><Icon name="message" size="17" /></span>
          <span><strong>채팅 허브</strong><small>5대 LLM</small></span>
          <Icon class="sec-chevron" name="chevron-right" size="14" />
        </button>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { useRouter } from 'vue-router'
import { FAMILY_INFO, useWorkspaceFamily, type WorkspaceFamily } from '../composables/useWorkspaceFamily'
import { requestAction } from '../stores/widgetStore.js'
const primary = ['anima', 'moss', 'krea2', 'qwen'] as const
const router = useRouter()
const { availability, recent, selectFamily } = useWorkspaceFamily()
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
  gap: 7px;
  border: 1px solid color-mix(in srgb, var(--card-accent) 28%, var(--border-strong));
  border-radius: 14px;
  background:
    radial-gradient(circle at 92% 10%, color-mix(in srgb, var(--card-accent) 22%, transparent), transparent 56%),
    radial-gradient(circle at 8% 100%, color-mix(in srgb, var(--card-accent) 10%, transparent), transparent 48%),
    var(--bg-card);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.08),
    0 8px 24px rgba(0, 0, 0, 0.14);
  transition: border-color 180ms ease, box-shadow 220ms ease, transform 180ms cubic-bezier(0.22, 1, 0.36, 1);
}

.family-card[data-family="moss"] { --card-accent: var(--state-ok-fg); }
.family-card[data-family="krea2"] { --card-accent: var(--state-info-fg); }
.family-card[data-family="qwen"] { --card-accent: var(--tag-fx); }

/* 카드 상단 흐르는 발광 리본 */
.family-card::before {
  content: '';
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 2px;
  background: linear-gradient(
    90deg,
    transparent 0%,
    color-mix(in srgb, var(--card-accent) 88%, transparent) 38%,
    rgba(255, 255, 255, 0.65) 50%,
    color-mix(in srgb, var(--card-accent) 88%, transparent) 62%,
    transparent 100%
  );
  background-size: 220% 100%;
  opacity: 0.58;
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
  background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.14), color-mix(in srgb, var(--card-accent) 18%, transparent), transparent);
  transform: translate3d(-120%, 0, 0) skewX(-20deg);
  transition: transform 640ms cubic-bezier(0.22, 1, 0.36, 1);
  pointer-events: none;
}

.family-card:hover {
  transform: translateY(-3px);
  border-color: color-mix(in srgb, var(--card-accent) 72%, var(--border-strong));
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.14),
    0 12px 28px color-mix(in srgb, var(--card-accent) 22%, transparent);
}
.family-card:hover::before { opacity: 1; }
.family-card:hover::after { transform: translate3d(380%, 0, 0) skewX(-20deg); }

.family-card.is-recent {
  border-color: var(--card-accent);
  box-shadow:
    0 0 0 1px color-mix(in srgb, var(--card-accent) 42%, transparent),
    0 10px 28px color-mix(in srgb, var(--card-accent) 24%, transparent);
}
.family-card.is-recent::before { opacity: 1; }

.card-art {
  position: absolute;
  top: 4px;
  right: 4px;
  width: 158px;
  height: 118px;
  color: var(--card-accent);
  opacity: 0.42;
  pointer-events: none;
  z-index: -1;
  transition: transform 420ms cubic-bezier(0.22, 1, 0.36, 1), opacity 260ms ease;
}
.family-card:hover .card-art {
  transform: translate3d(-4px, -4px, 0) scale(1.06);
  opacity: 0.72;
}

.model-icon {
  color: var(--card-accent);
  background: linear-gradient(145deg, color-mix(in srgb, var(--card-accent) 24%, transparent), color-mix(in srgb, var(--card-accent) 10%, transparent));
  border: 1px solid color-mix(in srgb, var(--card-accent) 38%, transparent);
  box-shadow: 0 4px 14px color-mix(in srgb, var(--card-accent) 20%, transparent);
  border-radius: 10px;
  padding: 9px;
  display: inline-flex;
  transition: transform 200ms ease, box-shadow 200ms ease;
}
.family-card:hover .model-icon {
  transform: scale(1.06);
  box-shadow: 0 6px 18px color-mix(in srgb, var(--card-accent) 34%, transparent);
}

.family-label { margin-top: 6px; font-size: clamp(20px, 2.6vw, 35px); letter-spacing: .04em; }
.tagline { flex: 1; color: var(--text-secondary); font-size: var(--fs-body); max-width: 88%; line-height: 1.5; }
.card-foot { border-top: 1px solid color-mix(in srgb, var(--card-accent) 16%, var(--border)); margin-top: 12px; padding-top: 10px; flex-wrap: wrap; color: var(--text-muted); font-size: var(--fs-label); }
.enter-arrow {
  display: inline-flex;
  color: var(--card-accent);
  opacity: 0.6;
  transition: transform 180ms ease, opacity 180ms ease;
}
.family-card:hover .enter-arrow { transform: translateX(3px); opacity: 1; }

.recent, .node-state { font-size: var(--fs-label); border: 1px solid var(--border); border-radius: 12px; padding: 2px 9px; }
.recent { color: var(--on-accent); background: var(--accent-fill); border-color: transparent; font-weight: var(--fw-bold); box-shadow: 0 2px 10px var(--accent-dim); }
.ready { color: var(--state-ok-fg); background: color-mix(in srgb, var(--state-ok-fg) 15%, transparent); border-color: var(--state-ok-fg); }

.secondary { display: grid; grid-template-columns: repeat(auto-fit, minmax(175px, 1fr)); gap: 10px; margin-top: 18px; }
.secondary button {
  --sec-accent: var(--accent);
  position: relative;
  overflow: hidden;
  padding: 12px 14px;
  border: 1px solid color-mix(in srgb, var(--sec-accent) 26%, var(--border-strong));
  border-radius: 11px;
  background:
    radial-gradient(circle at 8% 50%, color-mix(in srgb, var(--sec-accent) 14%, transparent), transparent 62%),
    var(--bg-card);
  transition: border-color 160ms ease, transform 150ms cubic-bezier(0.22, 1, 0.36, 1), box-shadow 180ms ease;
}
.secondary button[data-sec="sdxl"] { --sec-accent: var(--state-warn-fg); }
.secondary button[data-sec="creator"] { --sec-accent: var(--tag-fx); }
.secondary button[data-sec="chat"] { --sec-accent: var(--state-info-fg); }
.secondary button:hover {
  transform: translateY(-2px);
  border-color: color-mix(in srgb, var(--sec-accent) 70%, var(--border-strong));
  box-shadow: 0 8px 20px color-mix(in srgb, var(--sec-accent) 18%, transparent);
}
.sec-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  flex-shrink: 0;
  border-radius: 8px;
  color: var(--sec-accent);
  background: color-mix(in srgb, var(--sec-accent) 15%, transparent);
  border: 1px solid color-mix(in srgb, var(--sec-accent) 32%, transparent);
}
.secondary button > span:nth-of-type(2) { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.secondary strong { font-size: var(--fs-body); font-weight: var(--fw-bold); }
.secondary small { display: block; color: var(--text-muted); font-size: var(--fs-label); }
.secondary small.recent { color: var(--on-accent); }
.sec-chevron { color: var(--sec-accent); opacity: 0.65; transition: transform 160ms ease, opacity 160ms ease; }
.secondary button:hover .sec-chevron { transform: translateX(3px); opacity: 1; }

button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }

/* UI 모션 ON 시 상단 리본과 워터마크의 느린 숨결 애니메이션 */
:global(:root[data-ui-motion='on']) .family-card::before {
  animation: hub-ribbon-flow 6.5s ease-in-out infinite;
}
:global(:root[data-ui-motion='on']) .family-card .card-art {
  animation: hub-art-float 9s ease-in-out infinite;
}
:global(:root[data-ui-motion='on']) .family-card:nth-child(2) .card-art { animation-delay: -2.2s; }
:global(:root[data-ui-motion='on']) .family-card:nth-child(3) .card-art { animation-delay: -4.4s; }
:global(:root[data-ui-motion='on']) .family-card:nth-child(4) .card-art { animation-delay: -6.6s; }

@keyframes hub-ribbon-flow {
  0%, 100% { background-position: 0% 50%; }
  50% { background-position: 100% 50%; }
}
@keyframes hub-art-float {
  0%, 100% { transform: translate3d(0, 0, 0); }
  50% { transform: translate3d(0, -5px, 0); }
}

@media (prefers-reduced-motion: reduce) {
  .family-card::before, .family-card .card-art { animation: none !important; }
  .family-card, .family-card::after, .secondary button, .refresh-nodes { transition: none !important; }
}
@media (max-width: 620px) { .family-grid { grid-template-columns: 1fr; } }
</style>
