<template>
  <section class="launch-hub" aria-labelledby="hub-title">
    <div class="hub-content">
      <header>
        <h1 id="hub-title">모델 허브</h1>
        <button type="button" class="refresh-nodes" @click="refresh"><Icon name="refresh" size="15" /> 노드 확인</button>
      </header>
      <div class="family-grid">
        <button v-for="id in primary" :key="id" type="button" class="family-card" :class="{ 'is-recent': recent === id }" :data-family="id" @click="enterFamily(id)">
          <span class="card-top"><span class="model-icon"><Icon :name="FAMILY_INFO[id].icon" size="22" /></span>
            <span v-if="recent === id" class="recent">최근</span></span>
          <strong class="family-label">{{ FAMILY_INFO[id].label }}</strong>
          <span class="tagline">{{ FAMILY_INFO[id].tagline }}</span>
          <span class="card-foot">
            <span>{{ FAMILY_INFO[id].steps }} steps · CFG {{ FAMILY_INFO[id].cfg }}</span>
            <span class="node-state" :class="{ ready: availability[id]?.available }" :title="availability[id]?.reason || ''">{{ status(id) }}</span>
          </span>
        </button>
      </div>
      <div class="secondary">
        <button type="button" @click="enterFamily('sdxl')"><Icon name="image" /><span>SDXL · 기타</span><small v-if="recent === 'sdxl'" class="recent">최근</small><Icon name="chevron-right" size="14" /></button>
        <button type="button" @click="navigate('creator')"><Icon name="cards" /><span>Creator <small>MiniMax H3 · 코믹</small></span><Icon name="chevron-right" size="14" /></button>
        <button type="button" @click="navigate('chat')"><Icon name="message" /><span>채팅 허브 <small>5대 LLM</small></span><Icon name="chevron-right" size="14" /></button>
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
.hub-content { max-width: 1080px; margin: 0 auto; padding: clamp(24px, 5vw, 76px) clamp(18px, 4vw, 64px); }
header, .card-top, .card-foot, .secondary button, .refresh-nodes { display: flex; align-items: center; gap: 8px; }
header, .card-top, .card-foot { justify-content: space-between; }
header { margin-bottom: 20px; }
h1 { margin: 0; font-size: clamp(23px, 3vw, 38px); }
button { color: inherit; font: inherit; cursor: pointer; text-align: left; }
.refresh-nodes { background: var(--accent-dim); color: var(--accent); border: 1px solid var(--accent); border-radius: var(--radius-base); padding: 8px 14px; font-weight: var(--fw-bold); transition: background 140ms ease, transform 120ms ease; }
.refresh-nodes:hover { background: var(--accent-fill); color: var(--on-accent); }
.secondary button { background: var(--bg-card); border: 1px solid var(--border-strong); border-radius: var(--radius-base); padding: 10px 12px; transition: border-color 140ms ease, transform 120ms ease; }
.family-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.family-card { display: flex; flex-direction: column; align-items: stretch; padding: clamp(16px, 2.4vw, 28px); min-width: 0; gap: 7px; border: 1px solid var(--border-strong); border-radius: 12px; background: var(--bg-card); transition: border-color 160ms ease, box-shadow 180ms ease, transform 140ms ease; }
.family-card.is-recent { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent-dim), 0 6px 20px var(--accent-dim); }
.family-card:hover { transform: translateY(-2px); box-shadow: 0 8px 22px var(--accent-dim); }
.model-icon { color: var(--accent); background: var(--accent-dim); border-radius: 9px; padding: 8px; display: inline-flex; }
.family-card[data-family="moss"] .model-icon { color: var(--state-ok-fg); background: color-mix(in srgb, var(--state-ok-fg) 15%, transparent); }
.family-card[data-family="krea2"] .model-icon { color: var(--state-info-fg); background: color-mix(in srgb, var(--state-info-fg) 15%, transparent); }
.family-card[data-family="qwen"] .model-icon { color: var(--tag-fx); background: color-mix(in srgb, var(--tag-fx) 15%, transparent); }
.family-label { margin-top: 5px; font-size: clamp(20px, 2.6vw, 35px); letter-spacing: .04em; }
.tagline { flex: 1; color: var(--text-secondary); font-size: var(--fs-body); }
.card-foot { border-top: 1px solid var(--border); margin-top: 12px; padding-top: 10px; flex-wrap: wrap; color: var(--text-muted); font-size: var(--fs-label); }
.recent, .node-state { font-size: var(--fs-label); border: 1px solid var(--border); border-radius: 12px; padding: 2px 8px; }
.recent { color: var(--on-accent); background: var(--accent-fill); border-color: transparent; font-weight: var(--fw-bold); }
.ready { color: var(--state-ok-fg); background: color-mix(in srgb, var(--state-ok-fg) 15%, transparent); border-color: var(--state-ok-fg); }
.secondary { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 8px; margin-top: 18px; }
.secondary button { padding: 11px 12px; }
.secondary button > span { flex: 1; }
.secondary small { display: block; color: var(--text-muted); }
.secondary small.recent { color: var(--on-accent); }
button:hover, button:focus-visible { border-color: var(--accent); }
@media (max-width: 620px) { .family-grid { grid-template-columns: 1fr; } }
</style>
