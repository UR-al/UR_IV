<template>
  <div class="pnginfo-view">
    <!-- PNG Info 탭 -->
    <div v-if="subTab === 'info'" class="tab-content info-tab">
      <!-- 빈 상태: Editor v5 스타일 프로스트 드롭 카드 -->
      <div
        v-if="!imagePath"
        class="drop-stage"
        :class="{ dragging: isDragging }"
        @dragenter.prevent="onDragEnter"
        @dragover.prevent
        @dragleave.prevent="onDragLeave"
        @drop.prevent="onDrop"
        @dblclick="openFile"
      >
        <div class="drop-card">
          <OrganicThemeBorder variant="card" :seed="57" />
          <div class="drop-emblem" aria-hidden="true">
            <Icon name="file" size="34" />
          </div>
          <h2>PNG Info 메타데이터 검사기</h2>
          <p>이미지를 끌어 놓거나 파일을 선택해 프롬프트·생성 파라미터·ComfyUI 워크플로를 한눈에 확인하세요</p>
          <div class="drop-actions">
            <button
              type="button"
              class="studio-cta primary-button"
              v-host-dialog="'open_png_info_file'"
              @click.stop="openFile"
            >
              <Icon name="folder-open" size="15" /> 이미지 열기
            </button>
          </div>
          <div class="drop-hint-line">이미지 파일을 끌어 놓거나 빈 영역을 더블클릭해 열 수 있습니다</div>
          <div class="feature-list">
            <span>프롬프트 · 네거티브 분리</span>
            <span>파라미터 구조화 표시</span>
            <span>ComfyUI 워크플로 분석</span>
            <span>T2I · I2I · Inpaint · Editor 전송</span>
            <span>메타데이터 이식</span>
          </div>
        </div>
      </div>

      <!-- 로드 상태: 균형 잡힌 2컬럼 스튜디오 인스펙터 -->
      <div v-else class="studio-shell">
        <header class="studio-top-bar">
          <div class="bar-group left">
            <span class="view-badge">
              <Icon name="file" size="14" />
              <span>PNG Info</span>
            </span>
            <button
              type="button"
              class="bar-btn accent"
              v-host-dialog="'open_png_info_file'"
              @click="openFile"
              title="다른 이미지 열기"
            >
              <Icon name="folder-open" size="14" /> 열기
            </button>
          </div>

          <div class="bar-group center">
            <span class="bar-filename" :title="imagePath">{{ displayFilename }}</span>
            <span v-if="dimensionText" class="meta-pill mono">{{ dimensionText }}</span>
            <span v-if="formatText" class="meta-pill format">{{ formatText }}</span>
            <span v-if="fileSizeText" class="meta-pill mono">{{ fileSizeText }}</span>
            <span v-if="sourceLabel" class="meta-pill source" :class="{ comfy: exif.source === 'comfyui' }">{{ sourceLabel }}</span>
          </div>

          <div class="bar-group right">
            <button
              v-if="exif.raw"
              type="button"
              class="bar-btn"
              @click="copyAll"
              title="전체 메타데이터 복사"
            >
              <Icon name="clipboard" size="14" /> 전체 복사
            </button>
            <button
              type="button"
              class="bar-btn"
              @click="sendToCompare"
              title="비교 탭으로 보내기"
            >
              <Icon name="search" size="14" /> 비교로
            </button>
            <button
              type="button"
              class="bar-btn icon-only"
              @click="clearImage"
              title="이미지 닫기"
              aria-label="이미지 닫기"
            >
              <Icon name="close" size="14" />
            </button>
          </div>
        </header>

        <div class="studio-body">
          <!-- 좌측: 프로스트 프리뷰 스테이지 + 빠른 실행 바 -->
          <section
            class="preview-stage"
            :class="{ dragging: isDragging }"
            aria-label="이미지 미리보기 및 빠른 작업"
            @dragenter.prevent="onDragEnter"
            @dragover.prevent
            @dragleave.prevent="onDragLeave"
            @drop.prevent="onDrop"
          >
            <OrganicThemeBorder variant="panel" :seed="59" inset-mode="inside" />

            <div class="preview-canvas" @dblclick="openFile" title="더블클릭하거나 이미지를 끌어 놓아 교체">
              <div v-if="stageSpecBadges.length" class="stage-spec-bar">
                <span
                  v-for="badge in stageSpecBadges"
                  :key="badge.label"
                  class="stage-spec-chip"
                  :class="badge.kind"
                >
                  {{ badge.label }}
                </span>
              </div>

              <img
                :src="mediaUrl(imagePath)"
                :alt="displayFilename || '미리보기 이미지'"
                class="preview-img"
                @load="onPreviewLoad"
              />

              <div v-if="isDragging" class="drop-overlay">
                <div class="drop-overlay-pill">
                  <Icon name="folder-open" size="18" />
                  <span>여기에 놓아 메타데이터 확인</span>
                </div>
              </div>
            </div>

            <footer class="quick-action-bar">
              <div class="qa-row primary-row">
                <button
                  type="button"
                  class="qa-btn primary primary-button"
                  :disabled="!exif.raw || exif.can_apply === false"
                  @click="sendPrompt"
                  title="현재 프롬프트를 T2I 탭으로 전송"
                >
                  <Icon name="upload" size="14" />
                  <span>T2I 전송</span>
                </button>
                <button
                  type="button"
                  class="qa-btn accent-tint"
                  :disabled="!exif.raw || exif.can_apply === false"
                  @click="sendGenerate"
                  title="현재 EXIF로 즉시 생성"
                >
                  <Icon name="zap" size="14" />
                  <span>즉시 생성</span>
                </button>
                <button
                  type="button"
                  class="qa-btn"
                  :disabled="!exif.prompt"
                  @click="copySection(exif.prompt || '', 'Prompt')"
                  title="포지티브 프롬프트 복사"
                >
                  <Icon name="clipboard" size="14" />
                  <span>Prompt 복사</span>
                </button>
              </div>
              <div class="qa-row secondary-row">
                <button
                  type="button"
                  class="qa-btn compact"
                  @click="action('send_to_i2i', { path: imagePath })"
                  title="I2I 탭으로 전송"
                >
                  <Icon name="image" size="14" />
                  <span>I2I</span>
                </button>
                <button
                  type="button"
                  class="qa-btn compact"
                  @click="action('send_to_inpaint', { path: imagePath })"
                  title="Inpaint 탭으로 전송"
                >
                  <Icon name="scissors" size="14" />
                  <span>Inpaint</span>
                </button>
                <button
                  type="button"
                  class="qa-btn compact"
                  @click="action('send_to_editor', { path: imagePath })"
                  title="Editor 탭으로 전송"
                >
                  <Icon name="palette" size="14" />
                  <span>Editor</span>
                </button>
                <button
                  type="button"
                  class="qa-btn compact star"
                  @click="action('add_favorite', { path: imagePath })"
                  title="즐겨찾기에 추가"
                >
                  <Icon name="star" size="14" />
                  <span>즐겨찾기</span>
                </button>
              </div>
            </footer>
          </section>

          <!-- 우측: 스크롤 메타데이터 인스펙터 -->
          <aside class="inspector-panel" aria-label="메타데이터 인스펙터">
            <OrganicThemeBorder variant="panel" :seed="61" inset-mode="inside" />

            <div class="inspector-head">
              <RestoreSwitch v-model="restoring" :disabled="loadingExif" />
              <span v-if="sourceLabel" class="inspector-source-pill" :class="{ comfy: exif.source === 'comfyui' }">
                {{ sourceLabel }}
              </span>
            </div>

            <div class="inspector-scroll">
              <div v-if="loadingExif" class="meta-empty-card">
                <div class="empty-ico"><Icon name="hourglass" size="24" /></div>
                <h4>메타데이터를 불러오는 중…</h4>
                <p>이미지에 저장된 프롬프트와 파라미터를 분석하고 있습니다.</p>
              </div>

              <RestorePanel v-else-if="restoring" :key="imagePath" :data="restoreData" @cancel="restoring = false" />
              <template v-else-if="exif.raw">
                <!-- Positive Prompt 카드 -->
                <section v-if="exif.prompt" class="meta-card prompt-card">
                  <header class="card-head">
                    <div class="card-title-group">
                      <span class="card-pip accent" aria-hidden="true" />
                      <h4>Positive Prompt</h4>
                      <span v-if="promptTagCount" class="count-pill mono">{{ promptTagCount }} tags</span>
                      <PromptMode v-model="showTags" />
                    </div>
                    <div class="card-tools">
                      <button
                        v-if="exif.prompt.length > 360"
                        type="button"
                        class="text-toggle-btn"
                        @click="promptExpanded = !promptExpanded"
                      >
                        {{ promptExpanded ? '접기' : '펼치기' }}
                      </button>
                      <button
                        type="button"
                        class="copy-pill-btn"
                        @click="copySection(exif.prompt, 'Prompt')"
                        title="Prompt 복사"
                        aria-label="Prompt만 복사"
                      >
                        <Icon name="clipboard" size="12" /> 복사
                      </button>
                    </div>
                  </header>
                  <div v-if="showTags" class="prompt-block tag-block" :class="{ expanded: promptExpanded }">
                    <MetadataPrompt tags :text="exif.prompt" />
                  </div>
                  <pre v-else class="prompt-block selectable" :class="{ expanded: promptExpanded }">{{ exif.prompt }}</pre>
                </section>

                <!-- Negative Prompt 카드 -->
                <section v-if="exif.negative" class="meta-card negative-card">
                  <header class="card-head">
                    <div class="card-title-group">
                      <span class="card-pip alert" aria-hidden="true" />
                      <h4>Negative Prompt</h4>
                      <span v-if="negativeTagCount" class="count-pill mono">{{ negativeTagCount }} tags</span>
                      <PromptMode v-if="!exif.prompt" v-model="showTags" />
                    </div>
                    <div class="card-tools">
                      <button
                        v-if="exif.negative.length > 360"
                        type="button"
                        class="text-toggle-btn"
                        @click="negativeExpanded = !negativeExpanded"
                      >
                        {{ negativeExpanded ? '접기' : '펼치기' }}
                      </button>
                      <button
                        type="button"
                        class="copy-pill-btn"
                        @click="copySection(exif.negative, 'Negative')"
                        title="Negative 복사"
                        aria-label="Negative만 복사"
                      >
                        <Icon name="clipboard" size="12" /> 복사
                      </button>
                    </div>
                  </header>
                  <div v-if="showTags" class="prompt-block tag-block" :class="{ expanded: negativeExpanded }">
                    <MetadataPrompt tags :text="exif.negative" />
                  </div>
                  <pre v-else class="prompt-block selectable" :class="{ expanded: negativeExpanded }">{{ exif.negative }}</pre>
                </section>

                <!-- 생성 파라미터 카드 -->
                <section v-if="hasParamSection" class="meta-card params-card">
                  <header class="card-head">
                    <div class="card-title-group">
                      <Icon name="sliders" size="14" class="head-ico" />
                      <h4>생성 파라미터</h4>
                      <span v-if="paramTotalCount" class="count-pill mono">{{ paramTotalCount }}</span>
                    </div>
                    <div class="card-tools">
                      <button
                        type="button"
                        class="copy-pill-btn"
                        @click="copySection(exif.params_line || JSON.stringify(exif.params, null, 2), 'Parameters')"
                        title="Parameters 복사"
                        aria-label="Parameters 복사"
                      >
                        <Icon name="clipboard" size="12" /> 복사
                      </button>
                    </div>
                  </header>

                  <!-- 구조화된 키-값 칩 그리드 (core parameters dict 기반) -->
                  <template v-if="coreParamChips.length || extraParamItems.length">
                    <div v-if="coreParamChips.length" class="param-chip-grid">
                      <div
                        v-for="chip in coreParamChips"
                        :key="chip.key"
                        class="param-chip"
                        :class="{ wide: chip.wide }"
                      >
                        <div class="chip-top">
                          <span class="chip-key">{{ chip.key }}</span>
                          <button
                            type="button"
                            class="chip-copy"
                            :title="`${chip.key} 값 복사`"
                            :aria-label="`${chip.key} 값 복사`"
                            @click="copySection(chip.value, chip.key)"
                          >
                            <Icon name="clipboard" size="11" />
                          </button>
                        </div>
                        <div class="chip-val selectable" :title="chip.value">{{ chip.value }}</div>
                      </div>
                    </div>

                    <div v-if="extraParamItems.length" class="extra-params-wrap">
                      <div class="extra-params-head">
                        <span>추가 파라미터 ({{ extraParamItems.length }})</span>
                        <button
                          v-if="extraParamItems.length > 6"
                          type="button"
                          class="text-toggle-btn"
                          @click="showAllExtraParams = !showAllExtraParams"
                        >
                          {{ showAllExtraParams ? '간단히 보기' : `모두 보기 (+${extraParamItems.length - 6})` }}
                        </button>
                      </div>
                      <div class="param-kv-list">
                        <div
                          v-for="item in visibleExtraParams"
                          :key="item.key"
                          class="param-kv-row"
                        >
                          <span class="kv-key">{{ item.key }}</span>
                          <span class="kv-val selectable">{{ item.value }}</span>
                        </div>
                      </div>
                    </div>
                  </template>

                  <!-- 레거시 그룹 표시 폴백 (parameters dict 없이 params 그룹만 있는 경우) -->
                  <div v-else-if="groupedParamRows.length" class="param-group-list">
                    <div v-for="row in groupedParamRows" :key="row.label" class="param-group-row">
                      <span class="group-tag">{{ row.label }}</span>
                      <span class="group-val selectable">{{ row.value }}</span>
                    </div>
                  </div>

                  <!-- params_line 원문 폴백 -->
                  <pre v-else-if="exif.params_line" class="prompt-block selectable">{{ exif.params_line }}</pre>

                  <!-- sam-extra 가져오기 버튼 (계약 유지) -->
                  <div v-if="importable.length" class="sx-import">
                    <button
                      type="button"
                      class="sx-import-btn"
                      :title="IMPORT_TITLE"
                      @click="importFromImage"
                    >
                      <Icon name="sliders" size="13" />
                      <span>sam-extra 값 가져오기 ({{ importLabel }})</span>
                    </button>
                  </div>
                </section>

                <!-- 원문 폴백 카드 -->
                <section v-if="!exif.prompt && !exif.raw_prompt && !exif.raw_workflow" class="meta-card">
                  <header class="card-head">
                    <div class="card-title-group">
                      <span class="card-pip muted" aria-hidden="true" />
                      <h4>원본 메타데이터</h4>
                    </div>
                    <div class="card-tools">
                      <button
                        type="button"
                        class="copy-pill-btn"
                        @click="copySection(exif.raw, 'Raw')"
                        title="원본 메타데이터 복사"
                      >
                        <Icon name="clipboard" size="12" /> 복사
                      </button>
                    </div>
                  </header>
                  <pre class="prompt-block selectable">{{ exif.raw }}</pre>
                </section>

                <!-- ComfyUI 워크플로 상세 카드 -->
                <ComfyMetadataDetails :data="exif" />

                <!-- 메타 이식 카드 -->
                <section class="meta-card transplant-card">
                  <header class="card-head">
                    <div class="card-title-group">
                      <Icon name="layers" size="14" class="head-ico" />
                      <h4>메타 이식</h4>
                    </div>
                  </header>
                  <p class="transplant-desc">
                    이 이미지의 프롬프트와 파라미터를 다른 이미지에 삽입해 새 PNG로 저장합니다.
                  </p>
                  <div class="transplant-row">
                    <button
                      type="button"
                      class="bar-btn"
                      v-host-dialog="'pnginfo_transplant_meta'"
                      :disabled="!imagePath"
                      @click="transplantMeta"
                      title="이 이미지의 프롬프트·파라미터(ComfyUI 워크플로 포함)를 다른 이미지에 넣어 새 PNG 로 저장합니다. 대상 픽셀은 그대로입니다."
                    >
                      <Icon name="layers" size="14" /> 다른 이미지에 이식…
                    </button>
                    <label v-if="exif.raw_prompt || exif.raw_workflow" class="transplant-opt">
                      <input type="checkbox" v-model="transplantIncludeWorkflow" />
                      <span>ComfyUI 워크플로 포함</span>
                    </label>
                  </div>
                </section>
              </template>

              <!-- 메타데이터 없음 안내 카드 -->
              <div v-else class="meta-empty-card">
                <div class="empty-ico"><Icon name="info" size="26" /></div>
                <h4>임베드된 생성 메타데이터가 없습니다</h4>
                <p>이 이미지에는 WebUI·Forge 또는 ComfyUI 메타데이터가 들어 있지 않습니다. 좌측 빠른 작업 바로 I2I·Inpaint·Editor에 바로 보낼 수 있습니다.</p>
              </div>
            </div>
          </aside>
        </div>
      </div>
    </div>

    <!-- Compare 탭 -->
    <div v-if="subTab === 'compare'" class="tab-content compare-layout">
      <header class="compare-controls">
        <div class="cmp-slot">
          <span class="cmp-badge before">이전</span>
          <button type="button" class="bar-btn" v-host-dialog="'open_compare_image'" @click="loadCompareImage('before')">
            <Icon name="folder-open" size="14" /> 열기
          </button>
          <span class="cmp-name" :title="compareBefore || '선택 안 됨'">{{ beforeName || '이미지를 선택하세요' }}</span>
        </div>
        <div class="cmp-slot">
          <span class="cmp-badge after">이후</span>
          <button type="button" class="bar-btn" v-host-dialog="'open_compare_image'" @click="loadCompareImage('after')">
            <Icon name="folder-open" size="14" /> 열기
          </button>
          <span class="cmp-name" :title="compareAfter || '선택 안 됨'">{{ afterName || '이미지를 선택하세요' }}</span>
        </div>
      </header>

      <div class="compare-area">
        <div v-if="compareBefore && compareAfter" class="compare-stage-frame">
          <CompareSlider
            :before-src="mediaUrl(compareBefore)"
            :after-src="mediaUrl(compareAfter)"
          />
        </div>
        <div v-else class="compare-empty-stage">
          <div class="drop-card compact">
            <OrganicThemeBorder variant="card" :seed="63" />
            <div class="drop-emblem" aria-hidden="true">
              <Icon name="search" size="30" />
            </div>
            <h2>이미지 전후 비교</h2>
            <p>두 이미지를 선택하면 분할 비교 슬라이더와 파라미터·프롬프트 차이를 바로 확인할 수 있습니다</p>
            <div class="drop-actions">
              <button type="button" class="studio-cta primary-button" v-host-dialog="'open_compare_image'" @click="loadCompareImage('before')">
                <Icon name="folder-open" size="14" /> 이전 이미지 열기
              </button>
              <button type="button" class="studio-cta secondary" v-host-dialog="'open_compare_image'" @click="loadCompareImage('after')">
                <Icon name="folder-open" size="14" /> 이후 이미지 열기
              </button>
            </div>
            <div class="drop-hint-line">우클릭 메뉴의 "비교로 보내기"로도 이미지를 추가할 수 있습니다</div>
          </div>
        </div>
      </div>

      <!-- EXIF 비교 -->
      <section class="exif-diff" v-if="compareBefore && compareAfter && (beforeExif.raw || afterExif.raw)">
        <div class="diff-header">
          <h4>파라미터 차이</h4>
          <button type="button" class="mini-btn" @click="showDiffOnly = !showDiffOnly">
            {{ showDiffOnly ? '전체 보기' : '차이만 보기' }}
          </button>
        </div>
        <div class="diff-table">
          <div class="diff-row header">
            <span class="diff-key">Parameter</span>
            <span class="diff-val">이전</span>
            <span class="diff-val">이후</span>
          </div>
          <template v-for="row in paramDiffRows" :key="row.key">
            <div
              class="diff-row"
              :class="{ changed: row.changed, same: !row.changed }"
              v-if="!showDiffOnly || row.changed"
            >
              <span class="diff-key">{{ row.key }}</span>
              <span class="diff-val selectable" :class="{ highlight: row.changed }">{{ row.before }}</span>
              <span class="diff-val selectable" :class="{ highlight: row.changed }">{{ row.after }}</span>
            </div>
          </template>
        </div>

        <!-- 프롬프트 비교 -->
        <div class="diff-prompts" v-if="beforeExif.prompt || afterExif.prompt">
          <div class="diff-prompt-section">
            <label>프롬프트 차이</label>
            <div class="diff-tags">
              <span v-for="t in promptDiff.same" :key="'s' + t" class="dtag same">{{ t }}</span>
              <span v-for="t in promptDiff.removed" :key="'r' + t" class="dtag removed">- {{ t }}</span>
              <span v-for="t in promptDiff.added" :key="'a' + t" class="dtag added">+ {{ t }}</span>
            </div>
          </div>
        </div>
      </section>

      <!-- GIF 내보내기 (우측 하단 대기열 핀과 겹치지 않게 오른쪽 여백 확보) -->
      <footer class="gif-bar" v-if="compareBefore && compareAfter">
        <span class="gif-label">GIF 내보내기</span>
        <label class="gif-speed-label">Speed</label>
        <div class="gif-select-wrap">
          <CustomSelect v-model="gifDurationStr" :options="['Fast', 'Normal', 'Slow']" placeholder="Speed" />
        </div>
        <button type="button" class="gif-btn" @click="exportGif" :disabled="gifExporting">
          <Icon v-if="!gifExporting" name="video" size="14" />
          <span>{{ gifExporting ? 'Exporting...' : 'Export GIF' }}</span>
        </button>
        <a v-if="gifResult" :href="mediaUrl(gifResult)" class="gif-link" target="_blank">
          <Icon name="download" size="14" />
          <span>{{ gifResult.split('/').pop() }}</span>
        </a>
      </footer>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue'
import { getBackend, onBackendEvent } from '../bridge.js'
import { requestAction } from '../stores/widgetStore.js'
import { vHostDialog } from '../utils/hostDialogs'
import { useViewMode } from '../composables/useViewMode'
import { compareImageTags, imageTags } from '../utils/promptDiff'
import { displayParameters } from '../utils/galleryMetadata'
import RestoreSwitch from '../components/gallery/RestoreSwitch.vue'
import RestorePanel from '../components/gallery/RestorePanel.vue'
import { mediaUrl } from '../utils/media.js'
import CompareSlider from '../components/CompareSlider.vue'
import CustomSelect from '../components/CustomSelect.vue'
import ComfyMetadataDetails from '../components/ComfyMetadataDetails.vue'
import MetadataPrompt from '../components/gallery/MetadataPrompt.vue'
import PromptMode from '../components/gallery/PromptMode.vue'
import OrganicThemeBorder from '../components/OrganicThemeBorder.vue'
import { copyTextToClipboard } from '../utils/clipboard'
import { diffParameters } from '../utils/paramDiff'
import { droppedImagePaths } from '../utils/dropPaths'
import type { ActionName, ActionPayload, CompareGifReadyPayload } from '../types/bridge'
import { createLatestRequest, wasAbandoned } from '../utils/bridgeRequest'
import { IMPORT_LABELS, IMPORT_TITLE, importSamExtra, importText, importableFeatures } from '../utils/samExtraImport'

interface ExifParams {
  generation?: string
  core?: string
  model?: string
  hires?: string
  extensions?: string
  other?: string
  [k: string]: any
}

interface ExifData {
  source?: string
  raw?: string
  prompt?: string
  negative?: string
  filename?: string
  size?: string
  /** 표시 그룹 — 파라미터가 없으면 null */
  params?: ExifParams | null
  params_line?: string
  /** core 가 파싱한 원 파라미터(따옴표를 푼 값) — 비교 및 칩 표시에 쓴다 */
  parameters?: Record<string, unknown>
  [k: string]: any
}

interface ParamChip {
  key: string
  value: string
  wide: boolean
}

const CORE_PARAM_ORDER = [
  'Steps',
  'Sampler',
  'Schedule type',
  'CFG scale',
  'CFG',
  'Distilled CFG Scale',
  'Guidance',
  'Seed',
  'Size',
  'Model',
  'Model hash',
  'VAE',
  'Clip skip',
  'Denoising strength',
  'Hires upscale',
  'Hires steps',
  'Hires upscaler',
  'Shift',
]

const WIDE_PARAM_KEYS = new Set(['model', 'vae', 'hires upscaler', 'sampler'])

/** 서브탭은 왼쪽 레일의 서랍이 정한다 — 여기선 읽기만 한다. `useViewMode` 참조. */
const { mode: subTab } = useViewMode('png')
const imagePath = ref('')
const exif = ref<ExifData>({})
const restoring = ref(false)
const restoreData = computed(() => ({ ...exif.value, path: imagePath.value, filename: displayFilename.value }))
const loadingExif = ref(false)
const imgWidth = ref(0)
const imgHeight = ref(0)
const fileSize = ref(0)
const fileFormat = ref('')

// 드래그 상태 (자식 요소 경계 깜빡임 방지용 깊이 카운터)
let _dragDepth = 0
const isDragging = ref(false)
function onDragEnter() {
  _dragDepth += 1
  isDragging.value = true
}
function onDragLeave() {
  _dragDepth = Math.max(0, _dragDepth - 1)
  if (_dragDepth === 0) isDragging.value = false
}

// 긴 프롬프트 / 확장 파라미터 펼치기 상태
const showTags = ref(false)
const promptExpanded = ref(false)
const negativeExpanded = ref(false)
const showAllExtraParams = ref(false)

// Compare
const compareBefore = ref('')
const compareAfter = ref('')
const beforeName = ref('')
const afterName = ref('')
const beforeExif = ref<ExifData>({})
const afterExif = ref<ExifData>({})
const showDiffOnly = ref(true)

function _extFromPath(path: string): string {
  const m = path.match(/\.([a-zA-Z0-9]+)(?:[?#].*)?$/)
  return m ? m[1].toUpperCase() : ''
}

function _formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

const displayFilename = computed(() => {
  if (typeof exif.value.filename === 'string' && exif.value.filename) return exif.value.filename
  if (!imagePath.value) return ''
  const norm = imagePath.value.replace(/\\/g, '/')
  return norm.substring(norm.lastIndexOf('/') + 1) || norm
})

const dimensionText = computed(() => {
  if (imgWidth.value > 0 && imgHeight.value > 0) return `${imgWidth.value} × ${imgHeight.value}`
  if (typeof exif.value.size === 'string' && exif.value.size.trim()) return exif.value.size.trim()
  return ''
})

const formatText = computed(() => fileFormat.value || _extFromPath(imagePath.value))
const fileSizeText = computed(() => _formatBytes(fileSize.value))

const sourceLabel = computed(() => {
  const src = exif.value.source
  if (src === 'comfyui') return 'ComfyUI'
  if (src === 'webui' || src === 'a1111' || src === 'forge') return 'WebUI · Forge'
  if (src === 'nai' || src === 'novelai') return 'NovelAI'
  if (exif.value.raw) return '메타데이터'
  return ''
})

const stageSpecBadges = computed(() => {
  const badges: Array<{ label: string; kind: string }> = []
  if (dimensionText.value) badges.push({ label: dimensionText.value, kind: 'mono' })
  if (formatText.value) badges.push({ label: formatText.value, kind: 'format' })
  if (fileSizeText.value) badges.push({ label: fileSizeText.value, kind: 'mono' })
  return badges
})

function countPromptTags(text?: string): number {
  if (!text) return 0
  return imageTags(text).length
}

const promptTagCount = computed(() => countPromptTags(exif.value.prompt))
const negativeTagCount = computed(() => countPromptTags(exif.value.negative))

function _parseGroupedTextEntries(p: ExifParams): Array<{ key: string; value: string }> {
  const out: Array<{ key: string; value: string }> = []
  const pushStructured = (rawText: string | undefined, fallbackKey: string, splitParts: boolean) => {
    if (!rawText) return
    const trimmed = rawText.trim()
    if (!trimmed) return
    if (!splitParts) {
      out.push({ key: fallbackKey, value: trimmed })
      return
    }
    const parts = trimmed.includes('·')
      ? trimmed.split(/\s*·\s*/)
      : trimmed.split(/,\s*(?=[A-Za-z가-힣][^:,]{0,28}:\s)/)
    const unlabeled: string[] = []
    for (const part of parts) {
      const seg = part.trim()
      if (!seg) continue
      const colonIdx = seg.indexOf(':')
      if (colonIdx > 0 && colonIdx <= 30) {
        const k = seg.slice(0, colonIdx).trim()
        const v = seg.slice(colonIdx + 1).trim()
        if (k && v) {
          out.push({ key: k, value: v })
          continue
        }
      }
      unlabeled.push(seg)
    }
    if (unlabeled.length) {
      out.push({ key: fallbackKey, value: unlabeled.join(' · ') })
    }
  }

  pushStructured(p.generation, '생성', true)
  pushStructured(p.core, '기본', true)
  pushStructured(p.model, 'Model', !!p.model && p.model.includes(':'))
  pushStructured(p.hires, '고해상도', false)
  pushStructured(p.extensions, '확장', true)
  pushStructured(p.other, '기타', true)
  return out
}

const parsedParameterEntries = computed(() => {
  const raw = displayParameters(exif.value)
  if (raw && typeof raw === 'object' && Object.keys(raw).length > 0) {
    const out: Array<{ key: string; value: string }> = []
    for (const [k, v] of Object.entries(raw)) {
      if (v === null || v === undefined) continue
      const str = String(v).trim()
      if (!str) continue
      out.push({ key: k, value: str })
    }
    if (out.length) return out
  }
  if (exif.value.params) {
    return _parseGroupedTextEntries(exif.value.params)
  }
  return [] as Array<{ key: string; value: string }>
})

const coreParamChips = computed<ParamChip[]>(() => {
  const entries = parsedParameterEntries.value
  if (!entries.length) return []
  const byLower = new Map<string, { key: string; value: string }>()
  for (const entry of entries) {
    const lk = entry.key.toLowerCase()
    if (!byLower.has(lk)) byLower.set(lk, entry)
  }
  const chips: ParamChip[] = []
  for (const wanted of CORE_PARAM_ORDER) {
    const hit = byLower.get(wanted.toLowerCase())
    if (!hit) continue
    chips.push({
      key: hit.key,
      value: hit.value,
      wide: WIDE_PARAM_KEYS.has(hit.key.toLowerCase()) || hit.value.length > 26,
    })
  }
  return chips
})

const extraParamItems = computed(() => {
  const entries = parsedParameterEntries.value
  if (!entries.length) return [] as Array<{ key: string; value: string }>
  const coreKeys = new Set(coreParamChips.value.map(c => c.key.toLowerCase()))
  return entries.filter(e => !coreKeys.has(e.key.toLowerCase()))
})

const visibleExtraParams = computed(() => {
  if (showAllExtraParams.value || extraParamItems.value.length <= 6) return extraParamItems.value
  return extraParamItems.value.slice(0, 6)
})

const groupedParamRows = computed(() => {
  const p = exif.value.params
  if (!p) return [] as Array<{ label: string; value: string }>
  const rows: Array<{ label: string; value?: string }> = [
    { label: '생성', value: p.generation },
    { label: '기본', value: p.core },
    { label: '모델', value: p.model },
    { label: '고해상도', value: p.hires },
    { label: '확장', value: p.extensions },
    { label: '기타', value: p.other },
  ]
  return rows.filter((r): r is { label: string; value: string } => !!r.value)
})

const hasParamSection = computed(() => (
  coreParamChips.value.length > 0
  || extraParamItems.value.length > 0
  || groupedParamRows.value.length > 0
  || !!exif.value.params_line
  || importable.value.length > 0
))

const paramTotalCount = computed(() => {
  if (parsedParameterEntries.value.length) return parsedParameterEntries.value.length
  return groupedParamRows.value.length
})

function onPreviewLoad(e: Event) {
  const img = e.target as HTMLImageElement | null
  if (!img) return
  if (img.naturalWidth > 0 && img.naturalHeight > 0) {
    imgWidth.value = img.naturalWidth
    imgHeight.value = img.naturalHeight
  }
}

// 비교 이미지 로드 시 EXIF도 함께 로드
const compareRequests = { before: 0, after: 0 }
async function loadCompareExif(path: string, target: 'before' | 'after') {
  const request = ++compareRequests[target]
  const currentPath = target === 'before' ? compareBefore : compareAfter
  const metadata = target === 'before' ? beforeExif : afterExif
  const current = () => request === compareRequests[target] && path === currentPath.value
  metadata.value = {}
  try {
    const backend: any = await getBackend()
    if (!current()) return
    backend?.getImageExif?.(path, (json: string) => {
      if (!current()) return
      try { metadata.value = JSON.parse(json) || {} } catch { metadata.value = {} }
    })
  } catch { /* the empty slot already reflects that EXIF was unavailable */ }
}

// 구조화된 파라미터를 비교하되 64비트 시드는 원래 자릿수를 보존한다.
const paramDiffRows = computed(() => diffParameters(displayParameters(beforeExif.value), displayParameters(afterExif.value)))

// 프롬프트 diff (태그 단위)
const promptDiff = computed(() => compareImageTags(beforeExif.value.prompt, afterExif.value.prompt))

let _loadGen = 0
async function loadImage(path: string) {
  const gen = ++_loadGen
  imagePath.value = path
  exif.value = {}
  loadingExif.value = true
  promptExpanded.value = false
  negativeExpanded.value = false
  showAllExtraParams.value = false
  imgWidth.value = 0
  imgHeight.value = 0
  fileSize.value = 0
  fileFormat.value = _extFromPath(path)

  try {
    const backend: any = await getBackend()
    if (gen !== _loadGen || imagePath.value !== path) return
    if (backend?.getFileInfo) {
      backend.getFileInfo(path, (json: string) => {
        if (gen !== _loadGen || imagePath.value !== path) return
        try {
          const info = JSON.parse(json)
          if (typeof info.size === 'number' && info.size > 0) fileSize.value = info.size
          if (typeof info.format === 'string' && info.format) fileFormat.value = info.format
        } catch {}
      })
    }
    if (backend?.getImageExif) {
      backend.getImageExif(path, (json: string) => {
        if (gen !== _loadGen || imagePath.value !== path) return
        try { exif.value = JSON.parse(json) } catch {}
        loadingExif.value = false
      })
    } else {
      loadingExif.value = false
    }
  } catch {
    if (gen === _loadGen) loadingExif.value = false
  }
}

function clearImage() {
  _loadGen += 1
  imagePath.value = ''
  exif.value = {}
  loadingExif.value = false
  imgWidth.value = 0
  imgHeight.value = 0
  fileSize.value = 0
  fileFormat.value = ''
}

function onDrop(e: DragEvent) {
  _dragDepth = 0
  isDragging.value = false
  const dropped = droppedImagePaths(e.dataTransfer)
  if (dropped.paths.length > 0) {
    loadImage(dropped.paths[0])
    return
  }
  const file: any = e.dataTransfer?.files?.[0]
  if (file?.path) {
    loadImage(file.path.replace(/\\/g, '/'))
  } else {
    const path = e.dataTransfer?.getData('text/plain')
    if (path && /[\\/]/.test(path)) loadImage(path.replace(/\\/g, '/'))
  }
}

function openFile() { requestAction('open_png_info_file') }

async function copyAll() {
  const data = exif.value
  const chunks = [data.raw || '']
  if (data.raw_prompt && data.raw_prompt !== data.raw) chunks.push(`prompt:\n${data.raw_prompt}`)
  if (data.raw_workflow && data.raw_workflow !== data.raw) chunks.push(`workflow:\n${data.raw_workflow}`)
  await copySection(chunks.filter(Boolean).join('\n\n'), '전체 메타데이터')
}

// Native Qt and browser-local clipboard share one confirmed-success contract.
async function copySection(text: string, label: string) {
  if (!text) return
  const ok = await copyTextToClipboard(text)
  requestAction('show_toast', { type: ok ? 'success' : 'error', msg: ok ? `${label} 복사됨` : '클립보드에 복사하지 못했습니다' })
}

function sendPrompt() {
  if (exif.value.can_apply !== false) {
    requestAction('pnginfo_send_prompt', {
      prompt: exif.value.prompt || '',
      negative: exif.value.negative || '',
      source: exif.value.source,
      can_apply: exif.value.can_apply,
      path: exif.value.path,
    })
  }
}

function sendGenerate() {
  if (exif.value.can_apply !== false) requestAction('pnginfo_generate', exif.value)
}

// sam-extra 카드 기능(Colorcraft·Anima SPEED) 값이 이미지에 있으면 그 카드로 가져온다(액션 sam_extra_import — 계획 X3c)
const importable = computed(() => importableFeatures(exif.value.parameters))
const importLabel = computed(() => importable.value.map(feature => IMPORT_LABELS[feature]).join('·'))
function importFromImage() { importSamExtra(importText(exif.value.parameters ?? {}, importable.value)) }
function action<K extends ActionName>(name: K, payload?: ActionPayload<K>) { requestAction(name, payload) }

// 메타 이식 — 대상 이미지·저장 위치는 호스트 대화상자(원격 웹 모드에선 v-host-dialog 가 버튼을 끈다)
const transplantIncludeWorkflow = ref(true)
function transplantMeta() {
  if (!imagePath.value) return
  requestAction('pnginfo_transplant_meta', { path: imagePath.value, include_workflow: transplantIncludeWorkflow.value })
}

function sendToCompare() {
  if (!compareBefore.value) {
    compareBefore.value = imagePath.value
    beforeName.value = imagePath.value.replace(/\\/g, '/').split('/').pop() || ''
    loadCompareExif(imagePath.value, 'before')
  } else {
    compareAfter.value = imagePath.value
    afterName.value = imagePath.value.replace(/\\/g, '/').split('/').pop() || ''
    loadCompareExif(imagePath.value, 'after')
  }
  subTab.value = 'compare'
}

async function loadCompareImage(slot: string) {
  requestAction('open_compare_image', { slot })
}

// GIF 내보내기
const gifDuration = ref(400)
const gifSpeedMap: Record<string, number> = { 'Fast': 200, 'Normal': 400, 'Slow': 700 }
const gifDurationStr = computed({
  get: () => Object.entries(gifSpeedMap).find(([, v]) => v === gifDuration.value)?.[0] || 'Normal',
  set: (v: string) => { gifDuration.value = gifSpeedMap[v] || 400 },
})
const gifExporting = ref(false)
const gifResult = ref('')
// GIF 는 워커에서 만든다(requestCompareGif → compareGifReady). 예전 동기 슬롯은 풀해상도 블렌드·
// 저장을 GUI 스레드에서 해 창이 수 초 멈췄다. 마지막 요청만 유효, 1분 안에 답이 없으면 푼다.
const gifRequest = createLatestRequest<CompareGifReadyPayload>({ timeoutMs: 60_000, prefix: 'gif' })

async function exportGif() {
  if (!compareBefore.value || !compareAfter.value) return
  gifExporting.value = true; gifResult.value = ''
  const { id, done, outcome } = gifRequest.begin()
  const backend: any = await getBackend()
  if (wasAbandoned(outcome())) return   // 백엔드를 기다리는 사이 화면이 닫혔거나 새 내보내기가 시작됐다
  if (!backend?.requestCompareGif) {
    gifRequest.cancel()
    gifExporting.value = false
    requestAction('show_toast', { type: 'error', msg: 'GIF 생성 실패: 백엔드 연결 없음' })
    return
  }
  backend.requestCompareGif(compareBefore.value, compareAfter.value, gifDuration.value, 0, id)
  const d = await done
  // 더 새 내보내기가 이어받았거나(그쪽이 마무리한다) 화면이 닫혀 버린 요청 — '응답 없음'을 띄우지 않는다.
  if (wasAbandoned(outcome())) return
  gifExporting.value = false
  if (d?.path) {
    gifResult.value = d.path
    requestAction('show_toast', { type: 'success', msg: `GIF 생성 완료 (${d.frames} frames)` })
  } else {
    requestAction('show_toast', { type: 'error', msg: `GIF 생성 실패: ${d?.error || '응답 없음'}` })
  }
}

// 이벤트 disconnect 핸들 — keep-alive로 재마운트되어도 누적 등록 방지
const _eventUnsubs: Array<() => void> = []
onMounted(() => {
  // '열기' 대화상자 결과 — PNG Info 전용 시그널. 예전엔 inpaintImageLoaded 를 같이 들어서
  // 여기서 파일을 열면 keep-alive 로 살아 있는 인페인트의 원본·마스크·undo 가 날아갔고,
  // 인페인트로 보낼 때마다 이 화면도 바뀌었다.
  _eventUnsubs.push(onBackendEvent('pngInfoImageLoaded', (path: string) => loadImage(path)))
  _eventUnsubs.push(onBackendEvent('compareGifReady', (json: string) => { gifRequest.receive(json) }))
  // 비교 이미지 수신 (우클릭 메뉴 "비교로 보내기" 또는 파일 다이얼로그)
  _eventUnsubs.push(onBackendEvent('compareImageLoaded', (json: string) => {
    try {
      const d = JSON.parse(json)
      if (!d.path || (d.slot !== 'before' && d.slot !== 'after')) return
      if (d.slot === 'before') {
        compareBefore.value = d.path; beforeName.value = d.path.replace(/\\/g, '/').split('/').pop()
        loadCompareExif(d.path, 'before')
      } else {
        compareAfter.value = d.path; afterName.value = d.path.replace(/\\/g, '/').split('/').pop()
        loadCompareExif(d.path, 'after')
      }
      subTab.value = 'compare'
    } catch {}
  }))
})

onUnmounted(() => {
  compareRequests.before++
  compareRequests.after++
  for (const off of _eventUnsubs) { try { off() } catch {} }
  _eventUnsubs.length = 0
  gifRequest.cancel()
})
</script>

<style scoped>
.pnginfo-view {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  min-width: 0;
  min-height: 0;
}

.tab-content {
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.mono {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}

/* ── 빈 상태: Editor v5 스타일 프로스트 드롭 카드 ── */
.drop-stage,
.compare-empty-stage {
  flex: 1;
  min-height: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 28px 28px 72px;
  cursor: pointer;
}

.compare-empty-stage {
  cursor: default;
}

.drop-stage.dragging .drop-card {
  border-color: var(--accent);
  transform: scale(1.01);
}

.drop-card {
  position: relative;
  isolation: isolate;
  width: 100%;
  max-width: 580px;
  padding: 36px 32px;
  border-radius: 16px;
  background: var(--surface-card-bg, color-mix(in srgb, var(--bg-card) 90%, transparent));
  border: 1px solid var(--surface-glass-border, var(--border-strong));
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  box-shadow:
    inset 0 1px 0 var(--surface-specular, transparent),
    var(--surface-card-shadow, 0 18px 46px color-mix(in srgb, black 22%, transparent));
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 12px;
  transition: border-color 160ms ease, transform 160ms ease;
}

.drop-card.compact {
  max-width: 540px;
  padding: 32px 28px;
}

.drop-emblem {
  width: 64px;
  height: 64px;
  border-radius: 16px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--accent);
  background: var(--accent-dim);
  border: 1px solid color-mix(in srgb, var(--accent) 32%, transparent);
}

.drop-card h2 {
  margin: 0;
  color: var(--text-primary);
  font-size: 21px;
  font-weight: var(--fw-bold);
  letter-spacing: -0.01em;
  word-break: keep-all;
}

.drop-card p {
  margin: 0;
  color: var(--text-secondary);
  font-size: var(--fs-body);
  line-height: 1.55;
  max-width: 440px;
  word-break: keep-all;
}

.drop-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 10px;
  margin-top: 6px;
}

.studio-cta {
  height: 40px;
  padding: 0 22px;
  background: var(--accent-fill);
  border: 1px solid transparent;
  border-radius: 9px;
  color: var(--on-accent);
  font-weight: var(--fw-bold);
  font-size: var(--fs-body);
  cursor: pointer;
  white-space: nowrap;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  transition: background 140ms ease, border-color 140ms ease, color 140ms ease, transform 120ms ease;
}

.studio-cta:hover:not(:disabled) {
  background: var(--accent-fill-hover);
  transform: translateY(-1px);
}

.studio-cta.secondary {
  background: var(--bg-button);
  color: var(--text-primary);
  border-color: var(--border-strong);
}

.studio-cta.secondary:hover:not(:disabled) {
  background: var(--bg-button-hover);
  border-color: var(--accent);
  color: var(--accent);
}

.drop-hint-line {
  color: var(--text-muted);
  font-size: var(--fs-label);
  margin-top: 2px;
  word-break: keep-all;
}

.feature-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
  justify-content: center;
}

.feature-list span {
  padding: 5px 11px;
  background: color-mix(in srgb, var(--bg-secondary) 86%, transparent);
  border: 1px solid var(--border);
  border-radius: 999px;
  color: var(--text-secondary);
  font-size: var(--fs-label);
  white-space: nowrap;
}

/* ── 로드 상태: 상단 스튜디오 헤더바 ── */
.studio-shell {
  container: png-info / inline-size;
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

/* 오른쪽 여백은 알림 종 자리다 (style.css --notif-gutter) */
.studio-top-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px var(--notif-gutter) 8px 14px;
  background: var(--surface-panel-bg, color-mix(in srgb, var(--bg-secondary) 92%, transparent));
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  border-bottom: 1px solid var(--surface-glass-border, var(--border));
  flex-shrink: 0;
}

.bar-group {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.bar-group.left,
.bar-group.right {
  flex-shrink: 0;
}

.bar-group.center {
  flex: 1;
  justify-content: center;
  overflow: hidden;
}

.view-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--text-primary);
  font-size: var(--fs-body);
  font-weight: var(--fw-bold);
  white-space: nowrap;
  padding-right: 4px;
}

.bar-filename {
  color: var(--text-primary);
  font-size: var(--fs-meta);
  font-weight: var(--fw-bold);
  max-width: 280px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.meta-pill {
  padding: 3px 8px;
  border-radius: 999px;
  background: var(--bg-button);
  border: 1px solid var(--border);
  color: var(--text-secondary);
  font-size: var(--fs-label);
  font-weight: var(--fw-medium);
  white-space: nowrap;
  flex-shrink: 0;
}

.meta-pill.format {
  color: var(--text-primary);
  font-weight: var(--fw-bold);
}

.meta-pill.source {
  background: var(--accent-dim);
  border-color: color-mix(in srgb, var(--accent) 36%, transparent);
  color: var(--accent);
  font-weight: var(--fw-bold);
}

.meta-pill.source.comfy {
  background: color-mix(in srgb, var(--state-info-fg) 14%, transparent);
  border-color: color-mix(in srgb, var(--state-info-fg) 36%, transparent);
  color: var(--state-info-fg);
}

.bar-btn {
  height: 32px;
  padding: 0 12px;
  background: var(--bg-button);
  border: 1px solid var(--border);
  border-radius: 7px;
  color: var(--text-secondary);
  font-size: var(--fs-meta);
  font-weight: var(--fw-bold);
  cursor: pointer;
  white-space: nowrap;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  transition: background 140ms ease, color 140ms ease, border-color 140ms ease;
}

.bar-btn:hover:not(:disabled) {
  background: var(--bg-button-hover);
  border-color: var(--edge);
  color: var(--text-primary);
}

.bar-btn.accent {
  background: var(--accent-dim);
  border-color: color-mix(in srgb, var(--accent) 36%, transparent);
  color: var(--accent);
}

.bar-btn.accent:hover:not(:disabled) {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 22%, transparent);
}

.bar-btn.icon-only {
  width: 32px;
  padding: 0;
}

.bar-btn:disabled,
.qa-btn:disabled,
.mini-btn:disabled,
.copy-pill-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.bar-btn:focus-visible,
.qa-btn:focus-visible,
.mini-btn:focus-visible,
.copy-pill-btn:focus-visible,
.chip-copy:focus-visible,
.sx-import-btn:focus-visible,
.studio-cta:focus-visible,
.gif-btn:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

/* ── 2컬럼 스튜디오 본문 ── */
.studio-body {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  gap: 12px;
  padding: 12px;
  overflow: hidden;
}

/* 좌측 프로스트 프리뷰 스테이지 */
.preview-stage {
  flex: 1 1 52%;
  min-width: 320px;
  min-height: 0;
  position: relative;
  isolation: isolate;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-radius: 12px;
  background: var(--surface-panel-bg, color-mix(in srgb, var(--bg-secondary) 88%, transparent));
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  border: 1px solid var(--surface-glass-border, var(--border-strong));
  box-shadow:
    inset 0 1px 0 var(--surface-specular, transparent),
    var(--surface-card-shadow, 0 10px 28px color-mix(in srgb, black 18%, transparent));
  transition: border-color 150ms ease;
}

.preview-stage.dragging {
  border-color: var(--accent);
}

.preview-canvas {
  flex: 1;
  min-height: 0;
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 18px;
  overflow: hidden;
  cursor: pointer;
  background: color-mix(in srgb, var(--bg-primary) 54%, transparent);
}

.stage-spec-bar {
  position: absolute;
  top: 12px;
  left: 12px;
  z-index: 3;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  pointer-events: none;
}

.stage-spec-chip {
  padding: 3px 9px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--bg-card) 90%, transparent);
  border: 1px solid var(--border-strong);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  color: var(--text-primary);
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
  white-space: nowrap;
}

.stage-spec-chip.format {
  color: var(--accent);
  border-color: color-mix(in srgb, var(--accent) 42%, transparent);
}

.preview-img {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
  border-radius: 8px;
  box-shadow: var(--surface-card-shadow, 0 10px 30px color-mix(in srgb, black 28%, transparent));
}

.drop-overlay {
  position: absolute;
  inset: 10px;
  z-index: 5;
  border-radius: 10px;
  border: 2px dashed var(--accent);
  background: color-mix(in srgb, var(--bg-card) 82%, transparent);
  backdrop-filter: blur(6px);
  -webkit-backdrop-filter: blur(6px);
  display: flex;
  align-items: center;
  justify-content: center;
}

.drop-overlay-pill {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 10px 18px;
  border-radius: 999px;
  background: var(--accent-fill);
  color: var(--on-accent);
  font-size: var(--fs-body);
  font-weight: var(--fw-bold);
  white-space: nowrap;
}

/* 빠른 실행 바 (좌측 하단 도킹) */
.quick-action-bar {
  flex-shrink: 0;
  padding: 12px 14px;
  border-top: 1px solid var(--border);
  background: color-mix(in srgb, var(--bg-card) 88%, transparent);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.qa-row {
  display: grid;
  gap: 7px;
}

.qa-row.primary-row {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}

.qa-row.secondary-row {
  grid-template-columns: repeat(4, minmax(0, 1fr));
}

.qa-btn {
  height: 36px;
  padding: 0 10px;
  border-radius: 8px;
  background: var(--bg-button);
  border: 1px solid var(--border);
  color: var(--text-primary);
  font-size: var(--fs-meta);
  font-weight: var(--fw-bold);
  cursor: pointer;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  transition: background 140ms ease, border-color 140ms ease, color 140ms ease, transform 120ms ease;
}

.qa-btn:hover:not(:disabled) {
  background: var(--bg-button-hover);
  border-color: var(--edge);
}

.qa-btn.primary {
  background: var(--accent-fill);
  border-color: transparent;
  color: var(--on-accent);
}

.qa-btn.primary:hover:not(:disabled) {
  background: var(--accent-fill-hover);
  transform: translateY(-1px);
}

.qa-btn.accent-tint {
  background: var(--accent-dim);
  border-color: color-mix(in srgb, var(--accent) 42%, transparent);
  color: var(--accent);
}

.qa-btn.accent-tint:hover:not(:disabled) {
  background: color-mix(in srgb, var(--accent) 22%, transparent);
  border-color: var(--accent);
}

.qa-btn.compact {
  height: 33px;
  color: var(--text-secondary);
  font-weight: var(--fw-medium);
}

.qa-btn.compact:hover:not(:disabled) {
  color: var(--text-primary);
}

.qa-btn.star:hover:not(:disabled) {
  border-color: var(--accent);
  color: var(--accent);
}

/* ── 우측 스크롤 메타데이터 인스펙터 ── */
.inspector-panel {
  flex: 0 1 540px;
  width: clamp(410px, 46%, 580px);
  min-width: 360px;
  min-height: 0;
  position: relative;
  isolation: isolate;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-radius: 12px;
  background: var(--surface-panel-bg, color-mix(in srgb, var(--bg-secondary) 88%, transparent));
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  border: 1px solid var(--surface-glass-border, var(--border-strong));
  box-shadow:
    inset 0 1px 0 var(--surface-specular, transparent),
    var(--surface-card-shadow, 0 10px 28px color-mix(in srgb, black 18%, transparent));
}

.inspector-head {
  flex-wrap: wrap;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 14px;
  border-bottom: 1px solid var(--border);
  flex-shrink: 0;
}

.inspector-head h3 {
  margin: 0;
  color: var(--text-primary);
  font-size: var(--fs-body);
  font-weight: var(--fw-bold);
  white-space: nowrap;
}

.inspector-source-pill {
  padding: 2px 9px;
  border-radius: 999px;
  background: var(--accent-dim);
  border: 1px solid color-mix(in srgb, var(--accent) 36%, transparent);
  color: var(--accent);
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
  white-space: nowrap;
}

.inspector-source-pill.comfy {
  background: color-mix(in srgb, var(--state-info-fg) 14%, transparent);
  border-color: color-mix(in srgb, var(--state-info-fg) 36%, transparent);
  color: var(--state-info-fg);
}

.mini-btn {
  height: 28px;
  padding: 0 10px;
  border-radius: 6px;
  background: var(--bg-button);
  border: 1px solid var(--border);
  color: var(--text-secondary);
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
  cursor: pointer;
  white-space: nowrap;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  transition: background 140ms ease, border-color 140ms ease, color 140ms ease;
}

.mini-btn:hover:not(:disabled) {
  background: var(--bg-button-hover);
  border-color: var(--edge);
  color: var(--text-primary);
}

/* 하단 84px 여백으로 우하단 플로팅 '대기열' 핀과 겹침 방지 */
.inspector-scroll:has(> .restore-panel) { margin-bottom: 48px; padding-bottom: 0; }
.inspector-scroll > .restore-panel { flex: 1 0 auto; }
/* Keep both the original preview and the restore actions within the available
   width, including when the navigation rail takes most of a small window. */
@container png-info (max-width: 770px) {
  .studio-top-bar { gap: 6px; padding-left: 8px; flex-wrap: wrap; }
  .bar-group.center { display: none; }
  .studio-body { padding: 7px; gap: 7px; }
  .preview-stage, .inspector-panel { min-width: 0; }
  .inspector-panel { flex: 0 0 51%; }
  .quick-action-bar { padding: 7px; gap: 5px; }
  .qa-row { gap: 4px; }
  .qa-btn, .qa-btn.compact { padding: 0 2px; height: 32px; font-size: 11px; }
  .qa-btn :deep(svg) { display: none; }
}
@container png-info (max-width: 615px) {
  .studio-body { flex-direction: column; overflow-y: auto; }
  .preview-stage { flex: 0 0 clamp(165px, 32%, 246px); }
  .preview-canvas { padding: 5px; }
  .inspector-panel { flex: 1 0 224px; width: 100%; }
  .inspector-head { padding: 6px; }
  .view-badge { display: none; }
  .bar-group, .bar-btn { gap: 4px; }
  .bar-btn { padding: 0 7px; font-size: 11px; }
}
@container png-info (max-width: 350px) {
  .bar-btn:not(.icon-only) :deep(svg), .inspector-source-pill { display: none; }
}
.inspector-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 12px 12px 84px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

/* ── 프로스트 인스펙터 카드 ── */
.meta-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
  border-radius: 10px;
  background: var(--surface-card-bg, color-mix(in srgb, var(--bg-card) 92%, transparent));
  border: 1px solid var(--surface-glass-border, var(--border));
  box-shadow: inset 0 1px 0 var(--surface-specular, transparent);
  min-width: 0;
}

.meta-card.prompt-card {
  border-left: 3px solid var(--accent);
}

.meta-card.negative-card {
  border-left: 3px solid var(--state-alert-fg);
}

.card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 24px;
}

.card-title-group {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.card-title-group h4 {
  margin: 0;
  color: var(--text-primary);
  font-size: var(--fs-body);
  font-weight: var(--fw-bold);
  white-space: nowrap;
}

.head-ico {
  color: var(--accent);
}

.card-pip {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex-shrink: 0;
}

.card-pip.accent {
  background: var(--accent);
}

.card-pip.alert {
  background: var(--state-alert-fg);
}

.card-pip.muted {
  background: var(--text-muted);
}

.count-pill {
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--bg-button);
  border: 1px solid var(--border);
  color: var(--text-muted);
  font-size: var(--fs-label);
  font-weight: var(--fw-medium);
  white-space: nowrap;
}

.card-tools {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.text-toggle-btn {
  padding: 2px 7px;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--text-muted);
  font-size: var(--fs-label);
  font-weight: var(--fw-medium);
  cursor: pointer;
  white-space: nowrap;
}

.text-toggle-btn:hover {
  background: var(--bg-button);
  color: var(--text-primary);
}

.copy-pill-btn {
  height: 25px;
  padding: 0 9px;
  border-radius: 6px;
  background: var(--bg-button);
  border: 1px solid var(--border);
  color: var(--text-secondary);
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
  cursor: pointer;
  white-space: nowrap;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  transition: background 140ms ease, border-color 140ms ease, color 140ms ease;
}

.copy-pill-btn:hover:not(:disabled) {
  background: var(--bg-button-hover);
  border-color: var(--accent);
  color: var(--accent);
}

.prompt-block {
  margin: 0;
  padding: 10px 12px;
  max-height: 196px;
  overflow-y: auto;
  border-radius: 8px;
  background: var(--bg-input);
  border: 1px solid var(--border);
  color: var(--text-primary);
  font-family: var(--font-mono);
  font-size: var(--fs-meta);
  line-height: 1.62;
  white-space: pre-wrap;
  word-break: normal;
  overflow-wrap: break-word;
}

.prompt-card .card-head, .negative-card .card-head, .card-title-group { flex-wrap: wrap; }
.prompt-block.tag-block { white-space: normal; font-family: inherit; padding: 8px; }
.prompt-block.expanded {
  max-height: none;
}

/* ── 생성 파라미터: 키-값 칩 그리드 + 추가 목록 ── */
.param-chip-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(136px, 1fr));
  gap: 7px;
}

.param-chip {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 8px 10px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--bg-input) 90%, transparent);
  border: 1px solid var(--border);
  min-width: 0;
  transition: border-color 140ms ease;
}

.param-chip:hover {
  border-color: var(--border-strong);
}

.param-chip.wide {
  grid-column: 1 / -1;
}

.chip-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.chip-key {
  color: var(--text-muted);
  font-size: var(--fs-label);
  font-weight: var(--fw-medium);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.chip-copy {
  width: 20px;
  height: 20px;
  border-radius: 4px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  padding: 0;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  opacity: 0.55;
  transition: opacity 140ms ease, background 140ms ease, color 140ms ease;
}

.param-chip:hover .chip-copy,
.chip-copy:focus-visible {
  opacity: 1;
}

.chip-copy:hover {
  background: var(--bg-button);
  border-color: var(--border);
  color: var(--accent);
}

.chip-val {
  color: var(--text-primary);
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  font-size: var(--fs-meta);
  font-weight: var(--fw-bold);
  line-height: 1.4;
  overflow-wrap: anywhere;
}

.extra-params-wrap {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-top: 6px;
  border-top: 1px solid var(--rule);
}

.extra-params-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  color: var(--text-muted);
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
}

.param-kv-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.param-kv-row {
  display: grid;
  grid-template-columns: minmax(96px, 34%) 1fr;
  gap: 8px;
  align-items: baseline;
  padding: 5px 8px;
  border-radius: 6px;
  background: color-mix(in srgb, var(--bg-secondary) 72%, transparent);
  border: 1px solid color-mix(in srgb, var(--border) 75%, transparent);
  font-size: var(--fs-label);
}

.kv-key {
  color: var(--text-muted);
  font-weight: var(--fw-bold);
  overflow-wrap: break-word;
  word-break: keep-all;
}

.kv-val {
  color: var(--text-primary);
  font-family: var(--font-mono);
  line-height: 1.45;
  overflow-wrap: anywhere;
}

.param-group-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.param-group-row {
  display: flex;
  align-items: baseline;
  gap: 10px;
  padding: 7px 9px;
  border-radius: 7px;
  background: var(--bg-input);
  border: 1px solid var(--border);
  font-size: var(--fs-meta);
}

.group-tag {
  min-width: 56px;
  flex-shrink: 0;
  color: var(--accent);
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
  white-space: nowrap;
}

.group-val {
  flex: 1;
  min-width: 0;
  color: var(--text-primary);
  font-family: var(--font-mono);
  font-size: var(--fs-label);
  line-height: 1.5;
  overflow-wrap: break-word;
}

.sx-import {
  padding-top: 6px;
  border-top: 1px solid var(--rule);
}

.sx-import-btn {
  height: 30px;
  padding: 0 12px;
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
  border-radius: 7px;
  cursor: pointer;
  background: var(--accent-dim);
  border: 1px dashed color-mix(in srgb, var(--accent) 52%, transparent);
  color: var(--accent);
  display: inline-flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
  transition: background 140ms ease, border-color 140ms ease;
}

.sx-import-btn:hover {
  background: color-mix(in srgb, var(--accent) 22%, transparent);
  border-color: var(--accent);
}

/* 메타 이식 카드 */
.transplant-desc {
  margin: 0;
  color: var(--text-secondary);
  font-size: var(--fs-meta);
  line-height: 1.5;
  word-break: keep-all;
}

.transplant-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}

.transplant-opt {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fs-meta);
  color: var(--text-secondary);
  cursor: pointer;
  margin: 0;
  white-space: nowrap;
}

/* 빈 메타데이터 / 로딩 안내 카드 */
.meta-empty-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 8px;
  padding: 32px 20px;
  border-radius: 10px;
  background: color-mix(in srgb, var(--bg-card) 82%, transparent);
  border: 1px dashed var(--border-strong);
}

.empty-ico {
  width: 48px;
  height: 48px;
  border-radius: 12px;
  background: var(--bg-button);
  border: 1px solid var(--border);
  color: var(--text-muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.meta-empty-card h4 {
  margin: 0;
  color: var(--text-primary);
  font-size: var(--fs-body);
  font-weight: var(--fw-bold);
  word-break: keep-all;
}

.meta-empty-card p {
  margin: 0;
  color: var(--text-secondary);
  font-size: var(--fs-meta);
  line-height: 1.55;
  max-width: 340px;
  word-break: keep-all;
}

/* ── Compare 탭 ── */
.compare-layout {
  display: flex;
  flex-direction: column;
}

.compare-controls {
  display: flex;
  gap: 12px;
  padding: 10px var(--notif-gutter) 10px 14px;
  background: color-mix(in srgb, var(--bg-secondary) 90%, transparent);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  border-bottom: 1px solid var(--border);
  flex-shrink: 0;
}

.cmp-slot {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1;
  min-width: 0;
  padding: 6px 10px;
  border-radius: 9px;
  background: color-mix(in srgb, var(--bg-card) 84%, transparent);
  border: 1px solid var(--border);
}

.cmp-badge {
  padding: 2px 8px;
  border-radius: 999px;
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
  white-space: nowrap;
  flex-shrink: 0;
}

.cmp-badge.before {
  background: var(--accent-dim);
  color: var(--accent);
}

.cmp-badge.after {
  background: color-mix(in srgb, var(--state-info-fg) 14%, transparent);
  color: var(--state-info-fg);
}

.cmp-name {
  font-size: var(--fs-meta);
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  flex: 1;
  min-width: 0;
}

.compare-area {
  flex: 1;
  min-height: 0;
  position: relative;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.compare-stage-frame {
  flex: 1;
  min-height: 0;
  margin: 12px;
  border-radius: 12px;
  overflow: hidden;
  border: 1px solid var(--border);
  box-shadow: var(--surface-card-shadow, 0 10px 28px color-mix(in srgb, black 20%, transparent));
}

/* EXIF Diff */
.exif-diff {
  padding: 12px 16px 20px;
  border-top: 1px solid var(--border);
  background: color-mix(in srgb, var(--bg-secondary) 88%, transparent);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  flex-shrink: 0;
  max-height: 280px;
  overflow-y: auto;
}

.diff-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
}

.diff-header h4 {
  margin: 0;
  font-size: var(--fs-meta);
  font-weight: var(--fw-bold);
  color: var(--text-primary);
}

.diff-table {
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-family: var(--font-mono);
}

.diff-row {
  display: grid;
  grid-template-columns: 150px 1fr 1fr;
  gap: 10px;
  padding: 5px 10px;
  border-radius: 6px;
  font-size: var(--fs-label);
}

.diff-row.header {
  font-weight: var(--fw-bold);
  color: var(--text-muted);
  border-bottom: 1px solid var(--border);
  border-radius: 0;
}

.diff-row.changed {
  background: color-mix(in srgb, var(--state-alert-fg) 10%, transparent);
}

.diff-row.same {
  opacity: 0.65;
}

.diff-key {
  color: var(--text-secondary);
  font-weight: var(--fw-bold);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.diff-val {
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.diff-val.highlight {
  color: var(--state-alert-fg);
  font-weight: var(--fw-bold);
}

.diff-prompts {
  margin-top: 12px;
}

.diff-prompt-section label {
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
  color: var(--text-secondary);
  margin-bottom: 6px;
  display: block;
}

.diff-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.dtag {
  padding: 3px 8px;
  border-radius: 5px;
  font-size: var(--fs-label);
  font-family: var(--font-mono);
}

.dtag.same {
  background: var(--bg-button);
  color: var(--text-secondary);
  border: 1px solid var(--border);
}

.dtag.added {
  background: color-mix(in srgb, var(--state-ok-fg) 12%, transparent);
  color: var(--state-ok-fg);
  border: 1px solid color-mix(in srgb, var(--state-ok-fg) 34%, transparent);
}

.dtag.removed {
  background: color-mix(in srgb, var(--state-alert-fg) 12%, transparent);
  color: var(--state-alert-fg);
  border: 1px solid color-mix(in srgb, var(--state-alert-fg) 34%, transparent);
  text-decoration: line-through;
}

/* GIF Export Bar — 우하단 대기열 핀과 겹치지 않게 오른쪽 여백 확보 */
.gif-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  padding: 10px 164px 12px 16px;
  border-top: 1px solid var(--border);
  background: color-mix(in srgb, var(--bg-secondary) 92%, transparent);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  flex-shrink: 0;
}

.gif-label {
  font-size: var(--fs-meta);
  font-weight: var(--fw-bold);
  color: var(--text-primary);
  white-space: nowrap;
}

.gif-speed-label {
  font-size: var(--fs-label);
  color: var(--text-muted);
  margin: 0;
  white-space: nowrap;
}

.gif-select-wrap {
  width: 112px;
}

.gif-btn {
  height: 32px;
  padding: 0 14px;
  background: var(--accent-fill);
  border: none;
  border-radius: 7px;
  color: var(--on-accent);
  font-size: var(--fs-meta);
  font-weight: var(--fw-bold);
  cursor: pointer;
  white-space: nowrap;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  transition: background 140ms ease;
}

.gif-btn:hover:not(:disabled) {
  background: var(--accent-fill-hover);
}

.gif-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.gif-link {
  font-size: var(--fs-meta);
  color: var(--state-info-fg);
  text-decoration: none;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  white-space: nowrap;
}

.gif-link:hover {
  text-decoration: underline;
}
</style>
