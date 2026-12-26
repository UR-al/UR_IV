<template>
  <section
    v-if="data.source === 'comfyui' || data.raw_prompt || data.raw_workflow || data.metadata_warnings?.length"
    class="comfy-metadata"
    aria-label="ComfyUI 워크플로 정보"
  >
    <header class="comfy-head">
      <div class="comfy-title-group">
        <span class="comfy-dot" aria-hidden="true" />
        <h4 class="comfy-title">ComfyUI 워크플로</h4>
      </div>
      <div class="comfy-badges">
        <span v-if="data.source === 'comfyui'" class="comfy-pill">읽기 전용</span>
        <span v-if="data.prompt_candidates?.length" class="comfy-pill mono">후보 {{ data.prompt_candidates.length }}</span>
        <span v-if="data.metadata_warnings?.length" class="comfy-pill warn">주의 {{ data.metadata_warnings.length }}</span>
      </div>
    </header>

    <p v-if="data.source === 'comfyui'" class="note">
      ComfyUI · 연결에서 확인된 문장과 기본 설정만 읽습니다. T2I 전송은 원본 워크플로 전체를 복원하지 않습니다.
    </p>

    <p
      v-for="warning in data.metadata_warnings || []"
      :key="warning"
      class="warning"
      role="status"
    >
      {{ warning }}
    </p>

    <details
      v-if="data.prompt_candidates?.length && (data.metadata_ambiguous || data.prompt_candidates.length > 1)"
      class="comfy-accordion"
    >
      <summary class="accordion-head">
        <svg class="chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M9 6l6 6-6 6" />
        </svg>
        <span class="accordion-title">샘플러·인코더별 프롬프트 후보 ({{ data.prompt_candidates.length }})</span>
      </summary>
      <div class="accordion-body">
        <section v-for="candidate in data.prompt_candidates" :key="candidate.node_id" class="candidate">
          <div class="candidate-head">
            <strong>{{ candidate.sampler }} · 노드 {{ candidate.node_id }}</strong>
          </div>
          <template v-for="role in (['positive', 'negative'] as const)" :key="role">
            <div v-for="(part, index) in candidate[`${role}_parts`] || []" :key="`${role}-${index}`" class="prompt-part">
              <div class="part-heading">
                <span class="part-meta">
                  <span class="role-badge" :class="role">{{ role === 'positive' ? 'Prompt' : 'Negative' }}</span>
                  <span class="part-label">· {{ part.label }}</span>
                </span>
                <button type="button" class="mini-copy-btn" :disabled="!part.text" @click="copy(part.text)">이 문장 복사</button>
              </div>
              <pre class="code-block selectable">{{ part.text || '(빈 문장)' }}</pre>
            </div>
            <p v-if="!candidate[`${role}_known`]" class="note compact">
              {{ role === 'positive' ? 'Prompt' : 'Negative' }}: 여러 분기이거나 지원하지 않는 연결이어서 자동 적용하지 않습니다.
            </p>
          </template>
        </section>
      </div>
    </details>

    <details v-if="data.raw_prompt" class="comfy-accordion">
      <summary class="accordion-head">
        <svg class="chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M9 6l6 6-6 6" />
        </svg>
        <span class="accordion-title">원본 ComfyUI prompt JSON</span>
        <span class="accordion-meta mono">{{ formatLength(data.raw_prompt) }}</span>
      </summary>
      <div class="accordion-body">
        <div class="raw-toolbar">
          <button type="button" class="raw-copy" @click="copy(data.raw_prompt)">원본 prompt JSON 복사</button>
        </div>
        <pre class="code-block json-block selectable">{{ data.raw_prompt }}</pre>
      </div>
    </details>

    <details v-if="data.raw_workflow" class="comfy-accordion">
      <summary class="accordion-head">
        <svg class="chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M9 6l6 6-6 6" />
        </svg>
        <span class="accordion-title">원본 ComfyUI workflow JSON</span>
        <span class="accordion-meta mono">{{ formatLength(data.raw_workflow) }}</span>
      </summary>
      <div class="accordion-body">
        <div class="raw-toolbar">
          <button type="button" class="raw-copy" @click="copy(data.raw_workflow)">원본 workflow JSON 복사</button>
        </div>
        <pre class="code-block json-block selectable">{{ data.raw_workflow }}</pre>
      </div>
    </details>
  </section>
</template>

<script setup lang="ts">
import { copyTextToClipboard } from '../utils/clipboard'
import { requestAction } from '../stores/widgetStore.js'

interface PromptPart {
  node_id: string
  label: string
  text: string
}

interface Candidate {
  node_id: string
  sampler: string
  positive_parts: PromptPart[]
  negative_parts: PromptPart[]
  positive_known: boolean
  negative_known: boolean
}

defineProps<{
  data: {
    source?: string
    raw_prompt?: string
    raw_workflow?: string
    metadata_warnings?: string[]
    prompt_candidates?: Candidate[]
    metadata_ambiguous?: boolean
  }
}>()

function formatLength(raw: string): string {
  const len = raw.length
  if (len >= 1024) return `${(len / 1024).toFixed(1)} KB`
  return `${len} 자`
}

async function copy(text: string) {
  const ok = await copyTextToClipboard(text)
  requestAction('show_toast', {
    type: ok ? 'success' : 'error',
    msg: ok ? '복사되었습니다' : '클립보드에 복사하지 못했습니다',
  })
}
</script>

<style scoped>
.comfy-metadata {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
  padding: 12px;
  border-radius: 10px;
  background: var(--surface-card-bg, color-mix(in srgb, var(--bg-card) 88%, transparent));
  border: 1px solid var(--surface-glass-border, var(--border));
  box-shadow: inset 0 1px 0 var(--surface-specular, transparent);
  font-size: var(--fs-meta);
}

.comfy-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.comfy-title-group {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.comfy-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--state-info-fg);
  flex-shrink: 0;
}

.comfy-title {
  margin: 0;
  color: var(--text-primary);
  font-size: var(--fs-body);
  font-weight: var(--fw-bold);
  white-space: nowrap;
}

.comfy-badges {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
}

.comfy-pill {
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--bg-button);
  border: 1px solid var(--border);
  color: var(--text-secondary);
  font-size: var(--fs-label);
  font-weight: var(--fw-medium);
  white-space: nowrap;
}

.comfy-pill.warn {
  background: color-mix(in srgb, var(--state-warn-fg) 12%, transparent);
  border-color: color-mix(in srgb, var(--state-warn-fg) 35%, transparent);
  color: var(--state-warn-fg);
  font-weight: var(--fw-bold);
}

.mono {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}

.note,
.warning {
  margin: 0;
  padding: 8px 10px;
  border-radius: 7px;
  line-height: 1.55;
  word-break: keep-all;
  overflow-wrap: break-word;
  font-size: var(--fs-meta);
}

.note {
  background: color-mix(in srgb, var(--bg-secondary) 75%, transparent);
  border: 1px solid var(--border);
  border-left: 3px solid var(--state-info-fg);
  color: var(--text-secondary);
}

.note.compact {
  margin-top: 6px;
  padding: 6px 9px;
  font-size: var(--fs-label);
}

.warning {
  background: color-mix(in srgb, var(--state-warn-fg) 10%, transparent);
  border: 1px solid color-mix(in srgb, var(--state-warn-fg) 32%, transparent);
  border-left: 3px solid var(--state-warn-fg);
  color: var(--state-warn-fg);
  font-weight: var(--fw-medium);
}

.comfy-accordion {
  border-radius: 8px;
  background: color-mix(in srgb, var(--bg-secondary) 70%, transparent);
  border: 1px solid var(--border);
  overflow: hidden;
  transition: border-color 150ms ease;
}

.comfy-accordion[open] {
  border-color: color-mix(in srgb, var(--border-strong) 85%, transparent);
}

.accordion-head {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 9px 11px;
  cursor: pointer;
  list-style: none;
  color: var(--text-secondary);
  transition: background 140ms ease, color 140ms ease;
}

.accordion-head::-webkit-details-marker {
  display: none;
}

.accordion-head:hover {
  background: color-mix(in srgb, var(--bg-button) 65%, transparent);
  color: var(--text-primary);
}

.chevron {
  flex-shrink: 0;
  color: var(--text-muted);
  transition: transform 150ms ease, color 150ms ease;
}

.comfy-accordion[open] > .accordion-head .chevron {
  transform: rotate(90deg);
  color: var(--accent);
}

.accordion-title {
  flex: 1;
  min-width: 0;
  color: var(--text-primary);
  font-size: var(--fs-meta);
  font-weight: var(--fw-bold);
  word-break: keep-all;
}

.accordion-meta {
  flex-shrink: 0;
  color: var(--text-muted);
  font-size: var(--fs-label);
  white-space: nowrap;
}

.accordion-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 10px 11px 11px;
  border-top: 1px solid color-mix(in srgb, var(--rule) 75%, transparent);
}

.candidate {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
  border-radius: 7px;
  background: color-mix(in srgb, var(--bg-card) 88%, transparent);
  border: 1px solid var(--border);
}

.candidate-head strong {
  color: var(--text-primary);
  font-size: var(--fs-meta);
  font-weight: var(--fw-bold);
  word-break: keep-all;
}

.prompt-part {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.part-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px;
}

.part-meta {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
}

.role-badge {
  padding: 1px 7px;
  border-radius: 999px;
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
  white-space: nowrap;
}

.role-badge.positive {
  background: var(--accent-dim);
  color: var(--accent);
}

.role-badge.negative {
  background: color-mix(in srgb, var(--state-alert-fg) 12%, transparent);
  color: var(--state-alert-fg);
}

.part-label {
  color: var(--text-secondary);
  font-size: var(--fs-label);
  font-weight: var(--fw-medium);
}

.raw-toolbar {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}

.code-block {
  margin: 0;
  padding: 9px 10px;
  max-height: 240px;
  overflow-y: auto;
  border-radius: 6px;
  background: var(--bg-input);
  border: 1px solid var(--border);
  color: var(--text-primary);
  font-family: var(--font-mono);
  font-size: var(--fs-label);
  line-height: 1.55;
  white-space: pre-wrap;
  word-break: normal;
  overflow-wrap: break-word;
}

.json-block {
  overflow-wrap: anywhere;
  color: var(--text-secondary);
}

.mini-copy-btn,
.raw-copy {
  height: 26px;
  padding: 0 10px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg-button);
  color: var(--text-secondary);
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
  cursor: pointer;
  white-space: nowrap;
  transition: background 140ms ease, border-color 140ms ease, color 140ms ease;
}

.mini-copy-btn:hover:not(:disabled),
.raw-copy:hover:not(:disabled) {
  background: var(--bg-button-hover);
  border-color: var(--edge);
  color: var(--text-primary);
}

.mini-copy-btn:disabled,
.raw-copy:disabled {
  opacity: 0.48;
  cursor: not-allowed;
}

.mini-copy-btn:focus-visible,
.raw-copy:focus-visible,
.accordion-head:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
</style>
