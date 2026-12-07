<template>
  <div class="editor-view" @dragover.prevent="isDragging = true" @dragleave="isDragging = false" @drop.prevent="onDrop" @pointerdown="exportPopoverOpen = false">
    <template v-if="imagePath">
      <!-- 상단 스튜디오 헤더바 -->
      <header class="top-bar">
        <div class="bar-group">
          <button type="button" class="bar-btn accent" v-host-dialog="'editor_open_file'" @click="openFile" title="열기 (Ctrl+O)">
            <Icon name="folder-open" size="14" /> 열기
          </button>
          <button type="button" class="bar-btn" @click="pasteFromClipboard" title="클립보드에서 열기 (Ctrl+V)">
            <Icon name="clipboard" size="14" /> 붙여넣기
          </button>
        </div>

        <div class="bar-group center">
          <div class="undo-pill">
            <button type="button" class="bar-btn compact" @click="onUndo" :disabled="undoStack.length <= 1 && !canvasRef?.maskUndoCount" title="실행 취소 (Ctrl+Z · 마스킹 우선)">
              <Icon name="undo" size="14" /> <span class="bar-counter">{{ Math.max(0, undoStack.length - 1) }}/{{ MAX_UNDO }}</span>
            </button>
            <button type="button" class="bar-btn compact" @click="onRedo" :disabled="redoStack.length === 0 && !canvasRef?.maskRedoCount" title="다시 실행 (Ctrl+Y)">
              <Icon name="redo" size="14" /> <span class="bar-counter">{{ redoStack.length }}</span>
            </button>
          </div>
          <span class="bar-sep" />
          <span class="bar-filename" :title="sourcePath || imagePath">
            <span v-if="isDirty" class="dirty-mark" title="저장하지 않은 변경">●</span>{{ baseName }}
          </span>
          <span class="bar-info">{{ imgWidth }}×{{ imgHeight }}{{ fileInfoExtra }}</span>
          <span v-if="autoSaveAgoText" class="bar-info autosave" :title="`마지막 자동저장: ${new Date(lastAutoSaveAt).toLocaleTimeString()}`">
            <Icon name="save" size="12" /> {{ autoSaveAgoText }}
          </span>
        </div>

        <div class="bar-group right">
          <!-- 원클릭 워크플로우 전송 (클립보드 · I2I · 인페인트+마스크) -->
          <div class="handoff-group">
            <button type="button" class="bar-btn compact" @click="copyEditedToClipboard" title="편집본을 클립보드에 복사 (Ctrl+C)">
              <Icon name="clipboard" size="14" /> 복사
            </button>
            <button type="button" class="bar-btn compact" @click="onSendI2I" title="현재 편집본(+드로잉 레이어)을 I2I로 보내기">
              I2I
            </button>
            <button
              type="button"
              class="bar-btn compact"
              :class="{ 'has-mask-send': hasSelection }"
              @click="onSendInpaint"
              :title="hasSelection ? '현재 편집본과 마스크를 함께 인페인트로 보내기' : '현재 편집본을 인페인트로 보내기'"
            >
              인페인트<span v-if="hasSelection" class="mask-pip" title="마스크 동시 전달">●</span>
            </button>
          </div>

          <span class="bar-sep" />

          <button type="button" class="bar-btn save" @click="saveImage" title="비파괴 사본 저장 (Ctrl+S)">
            <Icon name="save" size="14" /> 저장
          </button>

          <div class="export-anchor" @pointerdown.stop>
            <button
              type="button"
              class="bar-btn compact"
              :class="{ accent: exportPopoverOpen }"
              title="포맷 · 품질 · 메타데이터 제거 내보내기"
              @click="exportPopoverOpen = !exportPopoverOpen"
            >
              내보내기 ▾
            </button>
            <ExportPopover
              v-if="exportPopoverOpen"
              :estimated-bytes="exportEstimatedBytes"
              :estimating="exportEstimating"
              @close="exportPopoverOpen = false"
              @request-estimate="onRequestExportEstimate"
              @export="onExportWithOptions"
            />
          </div>

          <button type="button" class="bar-btn danger compact" @click="confirmClose" title="편집 닫기">
            <Icon name="close" size="14" />
          </button>
        </div>
      </header>

      <!-- 스튜디오 3영역 본문: [48px 좌측 도구] | [중앙 컨텍스트 리본 + 캔버스 + 하단 HUD] | [우측 리사이즈 인스펙터] -->
      <div class="editor-body">
        <EditorToolbar :model-value="currentTool" @select="selectTool" />

        <!-- 중앙: 상단 컨텍스트 도구 리본 + 풀-스튜디오 캔버스 -->
        <main class="canvas-stage-col">
          <MaskToolOptions
            v-if="toolKind === 'mask'"
            :tool="currentTool"
            :tool-size="brushSize"
            :stamp-spacing="stampSpacing"
            :stamp-shape="stampShape"
            :bar-w="barWidth"
            :bar-h="barHeight"
            :eraser-mode="eraserMode"
            :eraser-restore="eraserRestore"
            :magnetic="magneticLasso"
            :has-selection="hasSelection"
            :feather="maskFeather"
            @params-changed="onParamsChanged"
            @eraser-mode-changed="m => eraserMode = m"
            @eraser-restore-changed="v => eraserRestore = v"
            @magnetic-changed="onMagneticChanged"
            @invert-mask="onInvertMask"
            @morph-mask="onMorphMask"
            @feather-changed="v => maskFeather = v"
            @clear-mask="canvasRef?.clearSelection()"
          />
          <DrawPanel
            v-else-if="toolKind === 'draw'"
            :tool="currentTool"
            :params="drawParams"
            :layer-opacity="drawLayerOpacity"
            :gradient-end-color="drawGradientEnd"
            @params-changed="onDrawParamsChanged"
            @pick-custom-color="() => pickColor('draw')"
            @pick-gradient-end-color="() => pickColor('gradient')"
            @layer-opacity-changed="v => drawLayerOpacity = v"
            @heal-apply="applyHeal"
            @flatten-layer="applyFlatten"
            @undo-stroke="undoDrawStroke"
            @clear-layer="clearDrawLayer"
          />

          <div class="canvas-stage-wrap">
            <EditorCanvas
              ref="canvasRef"
              :image-src="imageDisplay"
              :preview-src="previewSrc"
              :pristine-src="pristineDisplay"
              :original-src="originalDisplay"
              :compare-mode="compareMode"
              :tool="currentTool"
              :brush-size="brushSize"
              :eraser-mode="eraserMode"
              :eraser-restore="eraserRestore"
              :magnetic-lasso="magneticLasso"
              :snap-radius="snapRadius"
              :stamp-spacing="stampSpacing"
              :stamp-shape="canvasStampShape"
              :bar-width="barWidth"
              :bar-height="barHeight"
              :draw-params="canvasDrawParams"
              :layer-opacity="drawLayerOpacity"
              @selection-changed="onSelectionChanged"
              @restore-ready="commitRestore"
              @color-picked="onEyedropperColor"
              @mesh-changed="onMeshChanged"
              @mesh-pin-restored="onMeshPinRestored"
              @crop-changed="onInteractiveCropChanged"
              @compare-mode-change="m => compareMode = m"
            />
          </div>
        </main>

        <!-- 우측 인스펙터 리사이즈 핸들 -->
        <div
          class="inspector-resizer"
          title="드래그해 패널 너비 조절"
          @pointerdown="startResizeInspector"
        />

        <!-- 우측: 여유로운 4탭 인스펙터 (보정 · 효과 · 변형 · 레이어) -->
        <aside class="side-panel" :style="{ width: sidePanelWidth + 'px' }">
          <OrganicThemeBorder variant="panel" :seed="41" inset-mode="inside" />
          <div class="tab-buttons" role="tablist">
            <button
              v-for="(tab, i) in tabs"
              :key="tab.label"
              type="button"
              role="tab"
              :aria-selected="activeTab === i"
              class="tab-btn"
              :class="{ active: activeTab === i }"
              @click="switchTab(i)"
            >
              {{ tab.label }}
              <span v-if="i === 3 && drawLayersList.length > 1" class="tab-count">{{ drawLayersList.length }}</span>
            </button>
          </div>

          <div class="tab-content">
            <!-- 보정 탭 -->
            <div v-show="activeTab === 0" class="editor-panel tab-stack">
              <label v-if="hasSelection" class="mask-scope-pill" :class="{ active: adjustMaskOnly }">
                <input type="checkbox" v-model="adjustMaskOnly" />
                <span>선택 영역만 보정 적용</span>
                <span v-if="maskFeather > 0" class="scope-meta">페더 {{ maskFeather }}px</span>
              </label>

              <PanelSection title="톤 · 디테일 · 필터" storage-key="basicColor">
                <ColorPanel
                  @adjustment-changed="previewAdj"
                  @apply="applyAdj"
                  @reset="resetAdj"
                  @filter-apply="applyFilter"
                  @filter-preview="previewFilter"
                  @filter-cancel="clearPreview"
                  @auto-correct="applyAutoCorrect"
                />
              </PanelSection>

              <PanelSection title="HSL 색별 보정" storage-key="hslColor" :default-open="false">
                <HslPanel
                  @preview="previewHsl"
                  @apply="applyHsl"
                  @reset="resetAdj"
                />
              </PanelSection>

              <PanelSection title="히스토그램 · 레벨 · 커브" storage-key="advColor" :default-open="false">
                <AdvancedColorPanel
                  :src="canvasSrc"
                  :active="activeTab === 0"
                  @preview="previewAdvAdj"
                  @apply="applyAdvAdj"
                  @reset="resetAdj"
                />
              </PanelSection>

              <PanelSection title="참조 색 맞추기" storage-key="colorMatch" :default-open="false">
                <ColorMatchPanel
                  :reference-path="colorReferencePath"
                  :has-mask="hasSelection"
                  @load-reference="loadColorReference"
                  @preview="previewColorMatch"
                  @apply="applyColorMatch"
                  @cancel="clearPreview"
                />
              </PanelSection>
            </div>

            <!-- 효과 탭 -->
            <div v-show="activeTab === 1" class="tab-stack">
              <EffectPanel
                :model-label="modelLabel"
                :detect-status="detectStatus"
                :default-strength="defaultEffectStrength"
                :default-detect-conf="defaultDetectConf"
                :feather="maskFeather"
                @effect-apply="applyEffect"
                @effect-preview="previewEffect"
                @cancel-selection="canvasRef?.clearSelection()"
                @add-model="openModelDialog"
                @clear-models="clearModels"
                @auto-censor="runAutoCensor"
                @auto-detect="runAutoDetect"
                @remove-bg="params => doOp('remove_bg', params)"
              />
              <div class="editor-panel">
                <PanelSection title="워터마크" storage-key="watermark" :default-open="false">
                  <WatermarkPanel
                    @apply-text="applyTextWm"
                    @apply-image="applyImageWm"
                    @load-watermark-image="loadWatermarkImage"
                    :text-color="wmTextColor"
                    :image-path="wmImagePath"
                    @preview="previewWatermark"
                    @preview-clear="clearPreview"
                    @pick-text-color="() => pickColor('wmText')"
                    @clamp-changed="v => wmClamp = v"
                  />
                </PanelSection>
              </div>
            </div>

            <!-- 변형 탭 -->
            <div v-show="activeTab === 2" class="tab-stack">
              <TransformPanel
                :img-width="imgWidth"
                :img-height="imgHeight"
                :crop-pending="cropPending"
                :interactive-crop-active="interactiveCropActive"
                :interactive-crop-size="interactiveCropSize"
                :perspective-active="perspectiveActive"
                :has-selection="hasSelection"
                @crop="doCrop"
                @crop-confirm="confirmCrop"
                @crop-cancel="cancelCrop"
                @interactive-crop-start="onStartInteractiveCrop"
                @interactive-crop-aspect="onInteractiveCropAspect"
                @interactive-crop-confirm="onConfirmInteractiveCrop"
                @interactive-crop-cancel="onCancelInteractiveCrop"
                @angle-preview="previewAngle"
                @angle-apply="applyAngle"
                @angle-reset="clearPreview"
                @expand-preview="previewExpand"
                @expand-apply="applyExpand"
                @expand-reset="clearPreview"
                @resize="doResize"
                @perspective-start="onStartPerspective"
                @perspective-confirm="onConfirmPerspective"
                @perspective-cancel="onCancelPerspective"
                :mesh-active="meshActive"
                :mesh-pin-edges="meshPinEdges"
                @mesh-start="startMesh"
                @mesh-confirm="confirmMesh"
                @mesh-cancel="cancelMesh"
                @mesh-reset="resetMesh"
                @mesh-pin-edges="setMeshPinEdges"
                @rotate="op => doOp('rotate_' + op)"
                @flip="op => doOp('flip_' + (op === 'horizontal' ? 'h' : 'v'))"
              />
              <div class="editor-panel">
                <PanelSection title="선택 영역 이동" storage-key="move" :default-open="false">
                  <MovePanel
                    ref="movePanelRef"
                    :status-text="moveStatusText"
                    :can-inpaint="canInpaint"
                    :has-selection="hasSelection"
                    @send-inpaint="onSendInpaint"
                    :can-undo="undoStack.length > 1"
                    @start-move="onStartMove"
                    @confirm-move="onConfirmMove"
                    @cancel-move="onCancelMove"
                    @undo-move="onUndo"
                  />
                </PanelSection>
              </div>
            </div>

            <!-- 레이어 탭 -->
            <div v-show="activeTab === 3" class="tab-stack">
              <LayersPanel
                :layers="drawLayersList"
                :active-layer-id="activeDrawLayerId"
                :master-opacity="drawLayerOpacity"
                @add-layer="canvasRef?.addDrawLayer?.()"
                @duplicate-layer="id => canvasRef?.duplicateDrawLayer?.(id)"
                @remove-layer="id => canvasRef?.removeDrawLayer?.(id)"
                @select-layer="id => canvasRef?.selectDrawLayer?.(id)"
                @toggle-visible="(id, v) => canvasRef?.setDrawLayerVisible?.(id, v)"
                @set-opacity="(id, op) => canvasRef?.setDrawLayerOpacity?.(id, op)"
                @set-blend-mode="(id, mode) => canvasRef?.setDrawLayerBlendMode?.(id, mode)"
                @move-layer="(id, dir) => canvasRef?.moveDrawLayer?.(id, dir)"
                @merge-down="id => canvasRef?.mergeDownDrawLayer?.(id)"
                @master-opacity-changed="v => drawLayerOpacity = v"
                @undo-stroke="undoDrawStroke"
                @clear-all="clearDrawLayer"
                @flatten-all="applyFlatten"
              />
            </div>
          </div>
        </aside>
      </div>
    </template>

    <!-- 빈 상태: 스튜디오 드롭 카드 -->
    <template v-else>
      <div class="drop-area" :class="{ dragging: isDragging }">
        <div class="drop-card">
          <OrganicThemeBorder variant="card" :seed="53" />
          <div class="drop-icon"><Icon name="palette" size="40" /></div>
          <h2>이미지 스튜디오 에디터</h2>
          <p>이미지를 끌어 놓거나 파일·클립보드에서 열어 보정·리터치·아웃페인트 준비를 시작하세요</p>
          <div class="drop-actions">
            <button type="button" class="open-btn" v-host-dialog="'editor_open_file'" @click="openFile">
              <Icon name="folder-open" size="15" /> 파일 선택
            </button>
            <button type="button" class="open-btn secondary" @click="pasteFromClipboard">
              <Icon name="clipboard" size="15" /> 클립보드 붙여넣기
            </button>
          </div>
          <div class="drop-shortcuts">
            <kbd>Ctrl+O</kbd> 열기 &nbsp;·&nbsp; <kbd>Ctrl+V</kbd> 붙여넣기 &nbsp;·&nbsp; <kbd>Ctrl+C</kbd> 복사 &nbsp;·&nbsp; <kbd>[</kbd> <kbd>]</kbd> 브러시 크기
          </div>
          <div v-if="recentFiles.length > 0" class="recent-files">
            <div class="recent-label">최근 편집</div>
            <div class="recent-list">
              <button
                v-for="path in recentFiles"
                :key="path"
                type="button"
                class="recent-item"
                :title="path"
                @click="loadImage(path)"
              >
                <span class="recent-name">{{ path.replace(/\\/g, '/').split('/').pop() }}</span>
              </button>
            </div>
          </div>
          <div class="feature-list">
            <span>톤 · HSL · 커브</span><span>5종 컬러 룩</span><span>다중 레이어 · 블렌드</span>
            <span>원본 분할 비교</span><span>비율 크롭 · 수평 회전</span><span>Outpaint 캔버스 확장</span>
            <span>SAM3 · 마스크 전달</span><span>공유용 메타 제거 내보내기</span>
          </div>
        </div>
      </div>
    </template>

    <div v-if="confirmation" class="editor-confirm-backdrop">
      <section ref="confirmPanel" class="editor-confirm" role="alertdialog" aria-modal="true"
        aria-labelledby="editor-confirm-title" aria-describedby="editor-confirm-message" tabindex="-1">
        <h2 id="editor-confirm-title">{{ confirmation.title }}</h2>
        <p id="editor-confirm-message">{{ confirmation.message }}</p>
        <div class="drop-actions">
          <button v-if="confirmation.onCancel" type="button" class="open-btn secondary" @click="dismissConfirmation">나중에</button>
          <button type="button" class="open-btn secondary" @click="resolveConfirmation(false)">{{ confirmation.cancel }}</button>
          <button type="button" class="open-btn" @click="resolveConfirmation(true)">{{ confirmation.accept }}</button>
        </div>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted, onActivated, onDeactivated } from 'vue'
import { useTabDefaultsFollower } from '../composables/useTabDefaultsFollower'
import { editorDefaultsFrom, followDefault } from '../utils/tabDefaults'
import { requestAction } from '../stores/widgetStore.js'
import { vHostDialog } from '../utils/hostDialogs'
import { getBackend, onBackendEvent } from '../bridge.js'
import { mediaUrl } from '../utils/media.js'
import { stripFileUrl } from '../utils/fileUrl'
import { isIdentity } from '../utils/curves'
import OrganicThemeBorder from '../components/OrganicThemeBorder.vue'
import EditorCanvas from '../components/editor/EditorCanvas.vue'
import ColorPanel from '../components/editor/ColorPanel.vue'
import HslPanel, { type HslBandsPayload } from '../components/editor/HslPanel.vue'
import AdvancedColorPanel from '../components/editor/AdvancedColorPanel.vue'
import WatermarkPanel from '../components/editor/WatermarkPanel.vue'
import ColorMatchPanel from '../components/editor/ColorMatchPanel.vue'
import DrawPanel from '../components/editor/DrawPanel.vue'
import MovePanel from '../components/editor/MovePanel.vue'
import MaskToolOptions from '../components/editor/MaskToolOptions.vue'
import EffectPanel from '../components/editor/EffectPanel.vue'
import TransformPanel, { type ExpandCanvasPayload } from '../components/editor/TransformPanel.vue'
import LayersPanel from '../components/editor/LayersPanel.vue'
import ExportPopover, { type ExportOptions } from '../components/editor/ExportPopover.vue'
import PanelSection from '../components/editor/PanelSection.vue'
import EditorToolbar from '../components/editor/EditorToolbar.vue'
import { toolById, toolByKey } from '../utils/editorTools'
import { isDrawTool } from '../utils/drawTools'
import type { CropRect } from '../utils/cropBox'
import type { DrawLayerMeta } from '../composables/useDrawLayer'
import {
  ImageSizeCache, aliasesFromSaveResult, editorResultForDoc, editorResultKind, hasPendingSaveFor, initialDocGen,
  isEditorDirty, parseSaveResult, referencesAutosaveFile, replacePath, saveResultAction, saveToastMessage,
  writtenPathFromSaveResult, type PendingSave, type SavedMarker,
} from '../utils/editorDocument'
import { bumpMediaVersion } from '../utils/mediaVersions'
import { PREVIEW_MAX_EDGE, PreviewGate } from '../utils/editorPreview'
import { acceptsTextPaste, pasteClipboardImage } from '../utils/clipboardImage'
import { EdgeMapCache } from '../utils/edgeMap'
import { createLatestRequest, wasAbandoned } from '../utils/bridgeRequest'
import { appModalStack } from '../utils/modalStack'
import { useModalLayer } from '../composables/useModalLayer'
import { useFocusTrap } from '../composables/useFocusTrap'
import { droppedImagePaths, importDroppedImage } from '../utils/dropPaths'
import { useColorMatch } from '../composables/useColorMatch'
import { useEditorMeshWarp } from '../composables/useEditorMeshWarp'
import type { EditorAutoSaveReadyPayload, EditorExportEstimateReadyPayload, ShowToastPayload } from '../types/bridge'

const isDragging = ref(false)
const editorActive = ref(false)
const confirmPanel = ref<HTMLElement | null>(null)
type EditorConfirmation = {
  title: string; message: string; accept: string; cancel: string
  onAccept: () => void; onCancel?: () => void
}
const confirmation = ref<EditorConfirmation | null>(null)
function dismissConfirmation() { confirmation.value = null }
function resolveConfirmation(accepted: boolean) {
  const choice = confirmation.value
  dismissConfirmation()
  if (accepted) choice?.onAccept()
  else choice?.onCancel?.()
}
useModalLayer({ isOpen: () => !!confirmation.value, close: dismissConfirmation })
useFocusTrap(confirmPanel, () => !!confirmation.value && editorActive.value)

const imagePath = ref('')
const imageDisplay = ref('')
const originalPath = ref('')
const originalDisplay = computed(() => (originalPath.value ? mediaUrl(originalPath.value, true) : ''))
const compareMode = ref<'off' | 'hold' | 'split'>('off')
const previewSrc = ref('')
const canvasSrc = computed(() => previewSrc.value || imageDisplay.value)
const previewGate = new PreviewGate()
watch(imageDisplay, () => { previewSrc.value = '' })
const imgWidth = ref(0)
const imgHeight = ref(0)

// 4탭: 보정(0) · 효과(1) · 변형(2) · 레이어(3)
const activeTab = ref(Math.min(3, Math.max(0, parseInt(window.localStorage.getItem('editorActiveTab') || '0') || 0)))
const fileSize = ref(0)
const fileFormat = ref('')

const sourcePath = ref('')
let _sourceOwned = false
let _docGen = initialDocGen()
const savedMarker = ref<SavedMarker | null>(null)
const sizeCache = new ImageSizeCache()

// 우측 인스펙터 너비 (기본 320px, 280~440px 리사이즈 가능)
function readStoredPanelWidth(): number {
  const raw = parseInt(window.localStorage.getItem('editorSidePanelWidth') || '320') || 320
  return Math.max(280, Math.min(440, raw))
}
const sidePanelWidth = ref(readStoredPanelWidth())
watch(sidePanelWidth, (v) => {
  window.localStorage.setItem('editorSidePanelWidth', String(v))
})
function _syncSidePanelWidthFromStorage() {
  const v = readStoredPanelWidth()
  if (v !== sidePanelWidth.value) sidePanelWidth.value = v
}
function startResizeInspector(e: PointerEvent) {
  const startX = e.clientX
  const startW = sidePanelWidth.value
  const onMove = (ev: PointerEvent) => {
    sidePanelWidth.value = Math.max(280, Math.min(440, startW + (startX - ev.clientX)))
  }
  const onUp = () => {
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
  }
  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onUp)
}

const currentTool = ref<string>('box')
const brushSize = ref(20)
const snapRadius = ref(12)
const defaultEffectStrength = ref<number | undefined>(undefined)
const defaultDetectConf = ref<number | undefined>(undefined)
useTabDefaultsFollower((next, prev) => {
  const e = editorDefaultsFrom(next)
  const p = editorDefaultsFrom(prev)
  brushSize.value = followDefault(brushSize.value, p.brushSize, e.brushSize)
  snapRadius.value = followDefault(snapRadius.value, p.snapRadius, e.snapRadius)
  defaultEffectStrength.value = e.effectStrength
  defaultDetectConf.value = e.detectConf
})
const eraserMode = ref('brush')
const eraserRestore = ref(false)
const magneticLasso = ref(false)
const stampSpacing = ref(30)
const stampShape = ref('circle')
const barWidth = ref(40)
const barHeight = ref(15)
const maskFeather = ref(0)
const adjustMaskOnly = ref(false)

const canvasStampShape = computed(() => (currentTool.value === 'stamp' ? stampShape.value : 'circle'))
const canvasRef = ref<any>(null)
const movePanelRef = ref<any>(null)
const selection = ref<any>(null)
const modelLabel = ref('No Model Loaded')
const detectStatus = ref('')

const drawLayerOpacity = ref(100)
const isDirty = computed(() => isEditorDirty({
  imagePath: imagePath.value,
  drawRevision: Number(canvasRef.value?.drawRevision ?? 0),
  drawHasContent: !!canvasRef.value?.hasDrawContent,
  drawOpacity: drawLayerOpacity.value,
}, savedMarker.value))

const drawLayersList = computed<DrawLayerMeta[]>(() => {
  const raw = canvasRef.value?.drawLayers
  return Array.isArray(raw) ? raw : []
})
const activeDrawLayerId = computed<string>(() => String(canvasRef.value?.activeDrawLayerId || ''))

const moveStatusText = ref('마스킹을 먼저 해주세요')
const moveFillColor = ref('black')
const drawParams = ref<{
  color: string; size: number; opacity: number; filled: boolean
  hardness: number; textFont: string; textStroke: boolean; textBg: boolean
}>({
  color: '#ffffff', size: 14, opacity: 1, filled: false,
  hardness: 100, textFont: 'Pretendard', textStroke: false, textBg: false,
})
const wmClamp = ref(true)
const wmImagePath = ref('')
const wmTextColor = ref('#FFFFFF')
const drawGradientEnd = ref('#000000')

const toolKind = computed(() => toolById(currentTool.value)?.kind ?? 'mask')
const canvasDrawParams = computed(() => ({
  ...drawParams.value, tool: currentTool.value, gradientEnd: drawGradientEnd.value,
}))

const undoStack = ref<string[]>([])
const redoStack = ref<string[]>([])

const tabs = [
  { label: '보정' },
  { label: '효과' },
  { label: '변형' },
  { label: '레이어' },
]

const baseName = computed(() => {
  const full = sourcePath.value || imagePath.value
  if (!full) return ''
  const p = full.replace(/\\/g, '/')
  return p.substring(p.lastIndexOf('/') + 1) || full
})
function _formatSize(bytes: number) {
  if (!bytes) return ''
  if (bytes < 1024) return `${bytes}B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`
  return `${(bytes / 1024 / 1024).toFixed(1)}MB`
}
const fileInfoExtra = computed(() => {
  const parts = []
  if (fileFormat.value) parts.push(fileFormat.value)
  if (fileSize.value) parts.push(_formatSize(fileSize.value))
  return parts.length > 0 ? ' · ' + parts.join(' · ') : ''
})

watch(activeTab, (v) => {
  window.localStorage.setItem('editorActiveTab', String(v))
})

const recentFiles = ref<string[]>([])
function _loadRecentFiles() {
  try {
    const saved = JSON.parse(window.localStorage.getItem('editorRecentFiles') || '[]')
    if (Array.isArray(saved)) recentFiles.value = saved.slice(0, 6)
  } catch {}
}
function _pushRecentFile(path: string) {
  if (!path) return
  const arr = recentFiles.value.filter(p => p !== path)
  arr.unshift(path)
  recentFiles.value = arr.slice(0, 6)
  window.localStorage.setItem('editorRecentFiles', JSON.stringify(recentFiles.value))
}

function _resetDocTransients() {
  clearPreview()
  detectStatus.value = ''
  pristinePath.value = ''
  compareMode.value = 'off'
  exportPopoverOpen.value = false
  if (interactiveCropActive.value) onCancelInteractiveCrop()
  canvasRef.value?.resetPristine?.()
  canvasRef.value?.cancelMaskLoad?.()
}

function loadImage(path: string) {
  if (!path) return
  dismissConfirmation()
  _docGen++
  _resetDocTransients()
  undoStack.value = [path]
  redoStack.value = []
  imagePath.value = path
  originalPath.value = path
  sourcePath.value = path
  _sourceOwned = false
  canvasRef.value?.clearDrawLayer?.()
  savedMarker.value = {
    imagePath: path,
    drawRevision: Number(canvasRef.value?.drawRevision ?? 0),
    drawHadContent: false,
    drawOpacity: drawLayerOpacity.value,
  }
  sizeCache.clear()
  _pathSwaps.clear()
  imageDisplay.value = mediaUrl(path, true)
  canvasRef.value?.clearSelection(true)
  _pushRecentFile(path)
  _applyImageSize(path, imageDisplay.value)
  _loadFileInfo(path)
}

function _applyImageSize(path: string, displayUrl?: string) {
  const known = sizeCache.get(path)
  if (known) {
    imgWidth.value = known.w
    imgHeight.value = known.h
    return
  }
  const gen = _docGen
  const img = new Image()
  img.onload = () => {
    if (gen !== _docGen) return
    sizeCache.set(path, img.naturalWidth, img.naturalHeight)
    if (imagePath.value === path) {
      imgWidth.value = img.naturalWidth
      imgHeight.value = img.naturalHeight
    }
  }
  img.src = displayUrl || mediaUrl(path, true)
}

async function _loadFileInfo(path: string) {
  fileFormat.value = ''
  fileSize.value = 0
  try {
    const backend: any = await getBackend()
    if (backend.getFileInfo) {
      backend.getFileInfo(path, (json: string) => {
        try {
          const d = JSON.parse(json)
          if (d.size) fileSize.value = d.size
          if (d.format) fileFormat.value = d.format
        } catch {}
      })
    } else {
      const m = path.match(/\.([a-zA-Z0-9]+)$/)
      if (m) fileFormat.value = m[1].toUpperCase()
    }
  } catch {}
}

const MAX_UNDO = 30
function pushState(path: string, clearMask = true, size?: { width?: number; height?: number }) {
  undoStack.value.push(path)
  while (undoStack.value.length > MAX_UNDO + 1) undoStack.value.shift()
  redoStack.value = []
  imagePath.value = path
  imageDisplay.value = mediaUrl(path, true)
  if (size?.width && size?.height) sizeCache.set(path, size.width, size.height)
  _applyImageSize(path, imageDisplay.value)
  if (clearMask) canvasRef.value?.clearSelection(true)
}

function doUndo() {
  if (undoStack.value.length <= 1) return
  redoStack.value.push(undoStack.value.pop() as string)
  const path = undoStack.value[undoStack.value.length - 1]
  imagePath.value = path
  imageDisplay.value = mediaUrl(path, true)
  _applyImageSize(path, imageDisplay.value)
}
function doRedo() {
  if (redoStack.value.length === 0) return
  const path = redoStack.value.pop() as string
  undoStack.value.push(path)
  imagePath.value = path
  imageDisplay.value = mediaUrl(path, true)
  _applyImageSize(path, imageDisplay.value)
}
function onUndo() { if (canvasRef.value?.undoMask()) return; doUndo() }
function onRedo() { if (canvasRef.value?.redoMask()) return; doRedo() }

let _latestEditorJob = 0
function _captureJob(result: any) {
  if (result && typeof result.job_id === 'number' && result.job_id > _latestEditorJob) {
    _latestEditorJob = result.job_id
  }
}

// 아웃페인트 확장 완료 후 자동으로 인페인트로 보낼지 여부
let _sendExpandedToInpaint = false

async function doOp(operation: string, params: any = {}) {
  if (!imagePath.value) return
  const gen = _docGen
  const cleanPath = stripFileUrl(imagePath.value)
  if (params.preview) {
    params = { ...params, preview_token: previewGate.current(), doc_gen: gen }
  } else {
    cancelPendingPreview()
    previewGate.invalidate()
    params = { ...params, doc_gen: gen }
  }
  const backend: any = await getBackend()
  if (gen !== _docGen) return
  backend.editorProcess(cleanPath, operation, JSON.stringify(params), (json: string) => {
    try {
      const result = JSON.parse(json)
      _captureJob(result)
      if (result.error) console.error('[Editor] error:', result.error)
    } catch (e) { console.error('[Editor] parse error:', e) }
  })
}

async function doOpWithMask(operation: string, params: any = {}) {
  if (!imagePath.value) return
  const maskB64 = canvasRef.value?.getMaskBase64?.(params.preview ? { maxEdge: PREVIEW_MAX_EDGE } : {})
  if (!maskB64) {
    if (params.preview) { clearPreview(); return }
    requestAction('show_toast', {
      type: 'warning', msg: '적용할 영역이 없습니다 — 브러시/올가미/박스로 먼저 마스킹하세요',
    })
    return
  }
  doOp(operation, { ...params, mask_base64: maskB64, feather: maskFeather.value })
}

/** 보정·필터 연산이 '선택 영역만 적용' 토글을 존중하도록 묶는다 */
function dispatchAdjustOp(operation: string, params: any, isPreview: boolean) {
  const useMask = adjustMaskOnly.value && hasSelection.value
  if (useMask) {
    const withScope = { ...params, mask_only: true, feather: maskFeather.value }
    if (isPreview) scheduleMaskPreview(operation, withScope)
    else void doOpWithMask(operation, withScope)
    return
  }
  if (isPreview) schedulePreview(operation, params)
  else void doOp(operation, params)
}

function onEditorResult(json: string) {
  try {
    const result = JSON.parse(json)
    if (!editorResultForDoc(result, _docGen)) return
    if (typeof result.job_id === 'number' && result.job_id < _latestEditorJob) {
      return
    }
    if (result.preview || result.preview_request) {
      if (!previewGate.accepts(result.preview_token)) return
      if (_previewForPath && _previewForPath !== imagePath.value) return
      if (!result.preview) {
        if (result.error) console.warn('[Editor] preview error:', result.error)
        previewSrc.value = ''
        return
      }
      previewSrc.value = result.image_base64 || ''
      return
    }
    const kind = editorResultKind(result)
    if (kind === 'mask') {
      canvasRef.value?.loadMaskFromBase64(result.mask_base64)
      detectStatus.value = `${result.detect_count || 0}개 감지됨`
    } else if (kind === 'image') {
      previewSrc.value = ''
      pushState(result.path, true, { width: result.width, height: result.height })
      if (result.operation === 'auto_censor') detectStatus.value = '완료'
      if (result.operation === 'expand_canvas' && _sendExpandedToInpaint) {
        _sendExpandedToInpaint = false
        requestAction('send_to_inpaint', {
          path: result.path,
          ...(result.outpaint_mask_base64 ? { mask_base64: result.outpaint_mask_base64 } : {}),
        })
      }
    } else if (kind === 'error') {
      _sendExpandedToInpaint = false
      console.error('[Editor] error:', result.error)
      requestAction('show_toast', { type: 'error', msg: result.error })
      if (result.operation === 'auto_censor' || result.operation === 'auto_detect') {
        detectStatus.value = result.error
      } else {
        canvasRef.value?.drawAll?.()
      }
    }
  } catch (e) { console.error('[Editor] parse error:', e) }
}

// ── 세로 툴바 ──
function selectTool(id: string) {
  const tool = toolById(id)
  if (!tool) return
  if (interactiveCropActive.value) onCancelInteractiveCrop()
  clearPreview()
  currentTool.value = id
}

// ── 마스크 반전 · 확장/축소 ──
function onInvertMask() {
  canvasRef.value?.invertMask?.()
}
function onMorphMask(deltaPx: number) {
  canvasRef.value?.morphMask?.(deltaPx)
}

// Edge map (자석 올가미)
const edgeMapCache = new EdgeMapCache()
let _edgeMapFor = ''
function _edgeMapPath() { return stripFileUrl(imagePath.value) }
async function ensureEdgeMap() {
  if (!magneticLasso.value || !imagePath.value) return
  const path = _edgeMapPath()
  if (_edgeMapFor === path) return
  const b64 = await edgeMapCache.get(path)
  const canvas = canvasRef.value
  if (!b64 || !canvas || !magneticLasso.value || _edgeMapPath() !== path) return
  _edgeMapFor = path
  canvas.loadEdgeMap(b64)
}
function onMagneticChanged(enabled: boolean) {
  magneticLasso.value = enabled
  if (enabled) void ensureEdgeMap()
}
watch(imagePath, () => {
  edgeMapCache.clear()
  _edgeMapFor = ''
  canvasRef.value?.clearEdgeMap?.()
  if (magneticLasso.value && currentTool.value === 'lasso') void ensureEdgeMap()
})
watch(currentTool, (tool) => { if (tool === 'lasso') void ensureEdgeMap() })

function onParamsChanged(params: {
  toolSize?: number; stampSpacing?: number; stampShape?: string; barW?: number; barH?: number
}) {
  if (!params) return
  if (typeof params.toolSize === 'number' && params.toolSize > 0) brushSize.value = params.toolSize
  if (typeof params.stampSpacing === 'number' && params.stampSpacing > 0) stampSpacing.value = params.stampSpacing
  if (typeof params.stampShape === 'string' && params.stampShape) stampShape.value = params.stampShape
  if (typeof params.barW === 'number' && params.barW > 0) barWidth.value = params.barW
  if (typeof params.barH === 'number' && params.barH > 0) barHeight.value = params.barH
}

// ── 모자이크 지우개 커밋 ──
const pristinePath = ref('')
const pristineDisplay = computed(() => (pristinePath.value ? mediaUrl(pristinePath.value, true) : ''))
async function commitRestore() {
  const maskB64 = canvasRef.value?.getRestoreMaskBase64?.()
  if (!maskB64) return
  if (!pristinePath.value) {
    requestAction('show_toast', {
      type: 'info', msg: '되돌릴 이전 상태가 없습니다 (효과를 먼저 적용하세요)',
    })
    canvasRef.value?.clearRestoreMask?.()
    canvasRef.value?.drawAll?.()
    return
  }
  doOp('restore', {
    mask_base64: maskB64,
    source_path: stripFileUrl(pristinePath.value),
  })
  canvasRef.value?.clearRestoreMask?.()
}

const EFFECT_OPS: Record<string, string> = { 0: 'mosaic', 1: 'censor_bar', 2: 'blur' }
function previewEffect(effectData: any) {
  if (!canvasRef.value?.getSelection?.()) { clearPreview(); return }
  const op = EFFECT_OPS[effectData?.effect] ?? 'mosaic'
  scheduleMaskPreview(op, effectData)
}
function applyEffect(effectData: any) {
  const sel = canvasRef.value?.getSelection()
  const effectMap: Record<string, string> = { 0: 'mosaic', 1: 'censor_bar', 2: 'blur' }
  const op = effectMap[effectData.effect] ?? 'mosaic'
  if (!sel) {
    requestAction('show_toast', {
      type: 'warning',
      msg: '적용할 영역이 없습니다 — 브러시/올가미/박스로 먼저 마스킹하세요',
    })
    return
  }
  pristinePath.value = imagePath.value
  doOpWithMask(op, { ...effectData, selection: sel })
}

async function openModelDialog() {
  const backend: any = await getBackend()
  if (backend.refreshYoloModels) {
    backend.refreshYoloModels((label: string) => { if (label) modelLabel.value = label })
  }
  requestAction('editor_add_yolo_model')
}
function clearModels() { requestAction('editor_clear_yolo_models') }

async function runAutoCensor(params: any) {
  if (!imagePath.value) return
  const gen = _docGen
  const cleanPath = stripFileUrl(imagePath.value)
  detectStatus.value = '감지 중...'
  const backend: any = await getBackend()
  if (gen !== _docGen) return
  const samModel = params?.samModel || 'auto'
  const payload: Record<string, any> = {
    confidence: (params?.confidence || 25) / 100,
    sam_model: samModel,
    doc_gen: gen,
  }
  if (samModel === 'sam3' && params?.excludePrompt && String(params.excludePrompt).trim()) {
    payload.exclude_prompt = String(params.excludePrompt).trim()
  }
  if (samModel === 'sam3' && params?.detectPrompt && String(params.detectPrompt).trim()) {
    payload.detect_prompt = String(params.detectPrompt).trim()
  }
  backend.editorProcess(cleanPath, 'auto_censor', JSON.stringify(payload), (json: string) => {
    try {
      const result = JSON.parse(json)
      _captureJob(result)
      if (result.error && gen === _docGen) detectStatus.value = result.error
    } catch { if (gen === _docGen) detectStatus.value = '오류' }
  })
}

async function runAutoDetect(params: any) {
  if (!imagePath.value) return
  const gen = _docGen
  const cleanPath = stripFileUrl(imagePath.value)
  detectStatus.value = '감지 중...'
  const backend: any = await getBackend()
  if (gen !== _docGen) return
  const samModel = params?.samModel || 'auto'
  const payload: Record<string, any> = {
    confidence: (params?.confidence || 25) / 100,
    sam_model: samModel,
    doc_gen: gen,
  }
  if (samModel === 'sam3' && params?.excludePrompt && String(params.excludePrompt).trim()) {
    payload.exclude_prompt = String(params.excludePrompt).trim()
  }
  if (samModel === 'sam3' && params?.detectPrompt && String(params.detectPrompt).trim()) {
    payload.detect_prompt = String(params.detectPrompt).trim()
  }
  backend.editorProcess(cleanPath, 'auto_detect', JSON.stringify(payload), (json: string) => {
    try {
      const result = JSON.parse(json)
      _captureJob(result)
      if (result.error && gen === _docGen) detectStatus.value = result.error
    } catch { if (gen === _docGen) detectStatus.value = '오류' }
  })
}

// ── 선택 영역 자르기 & 인터랙티브 비율 크롭 ──
const cropSel = ref<any>(null)
const cropPending = computed(() => {
  const s = cropSel.value
  if (!s) return ''
  return `${Math.max(0, Math.round(s.w))} × ${Math.max(0, Math.round(s.h))}`
})
function doCrop() {
  const sel = canvasRef.value?.getSelection()
  if (!sel) {
    requestAction('show_toast', { type: 'warning', msg: '먼저 자를 영역을 선택하세요' })
    return
  }
  cropSel.value = sel
}
function confirmCrop() {
  if (!cropSel.value) return
  doOp('crop', { selection: cropSel.value })
  cropSel.value = null
}
function cancelCrop() { cropSel.value = null }

const interactiveCropActive = ref(false)
const interactiveCropRect = ref<CropRect | null>(null)
const interactiveCropSize = computed(() => {
  const r = interactiveCropRect.value
  return r ? `${Math.round(r.w)} × ${Math.round(r.h)}` : ''
})
function onStartInteractiveCrop(ratio: number | null) {
  if (!imagePath.value) return
  cancelCanvasModes()
  cancelMesh()
  clearPreview()
  interactiveCropActive.value = true
  currentTool.value = 'crop'
  const r = canvasRef.value?.beginCrop?.(ratio)
  interactiveCropRect.value = r || null
}
function onInteractiveCropAspect(ratio: number | null) {
  const r = canvasRef.value?.setCropAspect?.(ratio)
  if (r) interactiveCropRect.value = r
}
function onInteractiveCropChanged(r: CropRect | null) {
  interactiveCropRect.value = r
}
function onConfirmInteractiveCrop() {
  const r = canvasRef.value?.endCrop?.()
  interactiveCropActive.value = false
  interactiveCropRect.value = null
  currentTool.value = 'box'
  if (!r || r.w < 2 || r.h < 2) return
  doOp('crop', { selection: r })
}
function onCancelInteractiveCrop() {
  canvasRef.value?.cancelCrop?.()
  interactiveCropActive.value = false
  interactiveCropRect.value = null
  if (currentTool.value === 'crop') currentTool.value = 'box'
}

// ── 자유 각도 회전 & 캔버스 확장 (Outpaint) ──
function previewAngle(payload: { angle: number; autoCrop: boolean }) {
  schedulePreview('rotate_angle', { angle: payload.angle, auto_crop: payload.autoCrop })
}
function applyAngle(payload: { angle: number; autoCrop: boolean }) {
  doOp('rotate_angle', { angle: payload.angle, auto_crop: payload.autoCrop })
}
function previewExpand(payload: ExpandCanvasPayload) {
  schedulePreview('expand_canvas', {
    top: payload.top, right: payload.right, bottom: payload.bottom, left: payload.left,
    fill_mode: payload.fillMode,
  })
}
function applyExpand(payload: ExpandCanvasPayload) {
  _sendExpandedToInpaint = payload.sendToInpaint
  doOp('expand_canvas', {
    top: payload.top, right: payload.right, bottom: payload.bottom, left: payload.left,
    fill_mode: payload.fillMode, return_mask: payload.sendToInpaint, overlap: 16,
  })
}

// ── 원근 보정 ──
const perspectiveActive = ref(false)
function onStartPerspective() {
  if (!imagePath.value) return
  if (interactiveCropActive.value) onCancelInteractiveCrop()
  cancelMesh()
  clearPreview()
  perspectiveActive.value = true
  currentTool.value = 'perspective'
  canvasRef.value?.beginPerspective?.()
  requestAction('show_toast', {
    type: 'info', msg: '꼭짓점 4개를 펴고 싶은 사각형 모서리에 맞춘 뒤 "적용"을 누르세요',
  })
}
function onConfirmPerspective() {
  const corners = canvasRef.value?.endPerspective?.()
  perspectiveActive.value = false
  currentTool.value = 'box'
  if (!corners) {
    requestAction('show_toast', { type: 'warning', msg: '꼭짓점 정보가 없습니다' })
    return
  }
  doOp('perspective', { corners })
}
function onCancelPerspective() {
  canvasRef.value?.cancelPerspective?.()
  perspectiveActive.value = false
  currentTool.value = 'box'
}

function showToast(type: ShowToastPayload['type'], msg: string) { requestAction('show_toast', { type, msg }) }
function cancelCanvasModes() {
  if (perspectiveActive.value) onCancelPerspective()
  if (interactiveCropActive.value) onCancelInteractiveCrop()
  if (currentTool.value === 'move') {
    onCancelMove()
    movePanelRef.value?.setMovingState?.(false)
  }
}
const {
  meshActive, meshPinEdges, startMesh, confirmMesh, cancelMesh, resetMesh, setMeshPinEdges, onMeshChanged,
  onMeshPinRestored, handleMeshKey,
} = useEditorMeshWarp({
  canvas: () => canvasRef.value,
  hasImage: () => !!imagePath.value,
  currentTool,
  imagePath,
  clearPreview,
  schedulePreview,
  doOp,
  cancelOtherModes: cancelCanvasModes,
  toast: showToast,
})

const {
  referencePath: colorReferencePath, loadReference: loadColorReference, previewColorMatch, applyColorMatch,
} = useColorMatch({
  hasMask: () => !!canvasRef.value?.getSelection?.(),
  schedulePreview,
  scheduleMaskPreview,
  doOp,
  doOpWithMask,
  clearPreview,
  toast: showToast,
})

function doResize(params?: any) { doOp('resize', params) }
function applyAdj(adj: any) { dispatchAdjustOp('color_adjust', adj, false) }
function applyAutoCorrect() { dispatchAdjustOp('auto_correct', {}, false) }
function previewHsl(bands: HslBandsPayload) { dispatchAdjustOp('hsl_adjust', { bands }, true) }
function applyHsl(bands: HslBandsPayload) { dispatchAdjustOp('hsl_adjust', { bands }, false) }

let _previewTimer: ReturnType<typeof setTimeout> | null = null
let _previewForPath = ''
function schedulePreview(operation: string, params: any) {
  if (!imagePath.value) return
  if (_previewTimer) clearTimeout(_previewTimer)
  _previewTimer = setTimeout(() => {
    _previewForPath = imagePath.value
    doOp(operation, { ...params, preview: true })
  }, 120)
}
function scheduleMaskPreview(operation: string, params: any) {
  if (!imagePath.value) return
  if (_previewTimer) clearTimeout(_previewTimer)
  _previewTimer = setTimeout(() => {
    _previewForPath = imagePath.value
    doOpWithMask(operation, { ...params, preview: true })
  }, 120)
}
function cancelPendingPreview() {
  if (_previewTimer) { clearTimeout(_previewTimer); _previewTimer = null }
}
function clearPreview() {
  cancelPendingPreview()
  previewGate.invalidate()
  previewSrc.value = ''
}

function previewAdj(adj: any) {
  if (!adj || (!adj.brightness && !adj.contrast && !adj.saturation
    && !adj.highlights && !adj.shadows && !adj.sharpen && !adj.grain)) {
    clearPreview(); return
  }
  dispatchAdjustOp('color_adjust', adj, true)
}
function previewAdvAdj(adj: any) {
  const neutral = !adj || (!adj.blackPoint && (adj.whitePoint ?? 255) === 255
    && Math.abs((adj.gamma ?? 1) - 1) < 1e-6 && !adj.temperature && !adj.tint
    && isIdentity(adj.curves))
  if (neutral) { clearPreview(); return }
  dispatchAdjustOp('adv_color', adj, true)
}
function previewFilter(payload: any) {
  if (!payload || !payload.filter || !payload.strength) { clearPreview(); return }
  dispatchAdjustOp('filter', payload, true)
}
function previewWatermark(cfg: any) {
  if (!cfg) return
  if (typeof cfg.text === 'string') {
    schedulePreview('text_watermark', { ...cfg, clamp: wmClamp.value, color: wmTextColor.value })
  } else if (wmImagePath.value) {
    schedulePreview('image_watermark', { ...cfg, clamp: wmClamp.value, watermark_path: wmImagePath.value })
  }
}
function switchTab(i: number) { clearPreview(); activeTab.value = i }
function resetAdj() { clearPreview() }
function applyFilter(payload: any) {
  if (!payload?.filter) return
  dispatchAdjustOp('filter', {
    filter: payload.filter, strength: payload.strength ?? 100,
    ...(payload.options ? { options: payload.options } : {}),
  }, false)
}
function applyAdvAdj(adj: any) { dispatchAdjustOp('adv_color', adj, false) }

// ── 드로잉 레이어 병합 ──
async function applyFlatten() {
  const overlay = canvasRef.value?.getDrawOverlayBase64?.()
  if (!overlay) {
    requestAction('show_toast', { type: 'info', msg: '병합할 드로잉이 없습니다' })
    return
  }
  doOp('flatten', { overlay_base64: overlay, opacity: drawLayerOpacity.value })
}

const _pathSwaps = new Map<string, string>()
function _consumePathSwap(from: string, to: string): boolean {
  if (!from || _pathSwaps.get(from) !== to) return false
  _pathSwaps.delete(from)
  return true
}
watch(imagePath, (p, prev) => { if (!_consumePathSwap(prev, p)) canvasRef.value?.clearDrawLayer?.() })

// ── 마스크 영역 이동 (MovePanel) ──
function onStartMove(payload: any) {
  if (!canvasRef.value?.getSelection()) {
    requestAction('show_toast', { type: 'warning', msg: '이동할 영역을 먼저 마스킹하세요' })
    movePanelRef.value?.setMovingState?.(false)
    return
  }
  cancelMesh()
  if (interactiveCropActive.value) onCancelInteractiveCrop()
  clearPreview()
  moveFillColor.value = payload?.fillColor || 'black'
  currentTool.value = 'move'
  canvasRef.value?.beginMove?.(moveFillColor.value)
  moveStatusText.value = '영역을 드래그해 옮긴 뒤 "확정"을 누르세요'
}
function onConfirmMove(payload: { rotation?: number; scale?: number } | undefined) {
  const offset = canvasRef.value?.endMove?.() || { dx: 0, dy: 0 }
  currentTool.value = 'box'
  moveStatusText.value = '마스킹을 먼저 해주세요'
  doOpWithMask('move_region', {
    dx: offset.dx, dy: offset.dy,
    rotation: Number(payload?.rotation ?? 0),
    scale: Number(payload?.scale ?? 100),
    fillColor: moveFillColor.value,
  })
}
function onCancelMove() {
  canvasRef.value?.cancelMove?.()
  currentTool.value = 'box'
  moveStatusText.value = '마스킹을 먼저 해주세요'
}

function applyTextWm(params: any) { doOp('text_watermark', { ...params, clamp: wmClamp.value, color: wmTextColor.value }) }
function applyImageWm(params: any) {
  if (!wmImagePath.value) { requestAction('show_toast', { type: 'warning', msg: '먼저 워터마크 이미지를 불러오세요' }); return }
  doOp('image_watermark', { ...params, clamp: wmClamp.value, watermark_path: wmImagePath.value })
}
function loadWatermarkImage() { requestAction('editor_load_watermark_image') }

function onDrawParamsChanged(p: Partial<{
  color: string; size: number; opacity: number; filled: boolean
  hardness: number; textFont: string; textStroke: boolean; textBg: boolean
}>) {
  if (!p) return
  const next = { ...drawParams.value }
  if (typeof p.color === 'string' && p.color) next.color = p.color
  if (typeof p.size === 'number' && p.size > 0) next.size = p.size
  if (typeof p.opacity === 'number') next.opacity = Math.max(0, Math.min(1, p.opacity))
  if (typeof p.filled === 'boolean') next.filled = p.filled
  if (typeof p.hardness === 'number') next.hardness = Math.max(0, Math.min(100, p.hardness))
  if (typeof p.textFont === 'string' && p.textFont) next.textFont = p.textFont
  if (typeof p.textStroke === 'boolean') next.textStroke = p.textStroke
  if (typeof p.textBg === 'boolean') next.textBg = p.textBg
  drawParams.value = next
}

let closeColorPicker: (() => void) | undefined
function pickColor(target: 'draw' | 'gradient' | 'wmText') {
  closeColorPicker?.()
  const el = document.createElement('input')
  el.type = 'color'
  el.value = target === 'draw' ? drawParams.value.color
    : target === 'wmText' ? wmTextColor.value : drawGradientEnd.value
  el.style.position = 'fixed'; el.style.left = '-9999px'
  document.body.appendChild(el)
  const remove = () => {
    clearTimeout(timeout)
    el.remove()
    if (closeColorPicker === remove) closeColorPicker = undefined
  }
  const timeout = setTimeout(remove, 120_000)
  closeColorPicker = remove
  el.addEventListener('change', () => {
    const v = el.value
    if (target === 'draw') { drawParams.value = { ...drawParams.value, color: v } }
    else if (target === 'gradient') { drawGradientEnd.value = v }
    else { wmTextColor.value = v }
    remove()
  })
  el.addEventListener('cancel', remove, { once: true })
  el.addEventListener('blur', remove, { once: true })
  try { el.click() } catch { remove() }
}

// ── 원클릭 전송: I2I · 인페인트(+마스크) · 클립보드 복사 ──
function _handoffOverlayPayload(): Record<string, unknown> {
  const overlay = canvasRef.value?.getDrawOverlayBase64?.() || null
  return overlay ? { overlay_base64: overlay, overlay_opacity: drawLayerOpacity.value } : {}
}
function onSendI2I() {
  if (!imagePath.value) return
  requestAction('send_to_i2i', { path: imagePath.value, ..._handoffOverlayPayload() })
}
function onSendInpaint() {
  if (!imagePath.value) return
  const maskB64 = canvasRef.value?.getMaskBase64?.() || ''
  requestAction('send_to_inpaint', {
    path: imagePath.value,
    ..._handoffOverlayPayload(),
    ...(maskB64 ? { mask_base64: maskB64 } : {}),
  })
}
async function copyEditedToClipboard() {
  if (!imagePath.value) return
  // 데스크톱 Qt 클립보드 우선 (웹 모드면 브라우저 클립보드 API 폴백)
  if ((window as any).qt?.webChannelTransport) {
    requestAction('copy_to_clipboard', { path: imagePath.value, ..._handoffOverlayPayload() })
    return
  }
  try {
    const blob = await canvasRef.value?.getCompositeBlob?.()
    if (blob && navigator.clipboard && typeof (window as any).ClipboardItem === 'function') {
      await navigator.clipboard.write([new (window as any).ClipboardItem({ 'image/png': blob })])
      requestAction('show_toast', { type: 'success', msg: '이미지를 클립보드에 복사했습니다' })
      return
    }
  } catch {
    /* fall through */
  }
  requestAction('copy_to_clipboard', { path: imagePath.value, ..._handoffOverlayPayload() })
}

function applyHeal() {
  const mask = canvasRef.value?.getHealMaskBase64?.()
  if (!mask) {
    requestAction('show_toast', { type: 'info', msg: '복원할 자리를 먼저 칠하세요' })
    return
  }
  doOp('heal', { mask_base64: mask, radius: Math.max(1, Math.round(drawParams.value.size / 2)) })
  canvasRef.value?.clearHealMask?.()
}

function onEyedropperColor(hex: string) { drawParams.value = { ...drawParams.value, color: hex } }
function undoDrawStroke() {
  if (!canvasRef.value?.undoDrawStroke?.()) {
    requestAction('show_toast', { type: 'info', msg: '되돌릴 획이 없습니다' })
  }
}
function clearDrawLayer() { canvasRef.value?.clearDrawLayer?.() }
function onSelectionChanged(sel: any) { selection.value = sel }
const hasSelection = computed(() => !!selection.value)
const canInpaint = computed(() => !!imagePath.value)

let dropSequence = 0
async function onDrop(e: DragEvent) {
  isDragging.value = false
  const sequence = ++dropSequence
  const doc = _docGen
  const { paths, unresolved } = droppedImagePaths(e.dataTransfer)
  if (paths.length) { loadImage(paths[0]); return }
  const file = Array.from(e.dataTransfer?.files || []).find(f => f.type.startsWith('image/') || /\.(png|jpe?g|webp|bmp)$/i.test(f.name))
  if (!unresolved || !file) return
  try {
    const path = await importDroppedImage(file)
    if (sequence === dropSequence && doc === _docGen) loadImage(path)
  } catch (error) {
    requestAction('show_toast', { type: 'error', msg: error instanceof Error ? error.message : '이미지를 열지 못했습니다.' })
  }
}

function openFile() { requestAction('editor_open_file') }

// ── 내보내기 옵션 팝오버 (예상 용량 비동기 추정) ──
const exportPopoverOpen = ref(false)
const exportEstimatedBytes = ref<number | null>(null)
const exportEstimating = ref(false)
const exportEstimateRequest = createLatestRequest<EditorExportEstimateReadyPayload>({ timeoutMs: 30_000, prefix: 'export-est' })
let _estTimer: ReturnType<typeof setTimeout> | null = null

function onRequestExportEstimate(opts: Omit<ExportOptions, 'saveAs'>) {
  if (!imagePath.value) return
  if (_estTimer) clearTimeout(_estTimer)
  exportEstimating.value = true
  _estTimer = setTimeout(async () => {
    const gen = _docGen
    const overlay = canvasRef.value?.getDrawOverlayBase64?.() || ''
    const { id, done, outcome } = exportEstimateRequest.begin()
    try {
      const backend: any = await getBackend()
      if (wasAbandoned(outcome()) || gen !== _docGen || !backend?.requestEditorEstimateExport) {
        exportEstimating.value = false
        return
      }
      backend.requestEditorEstimateExport(
        stripFileUrl(imagePath.value),
        opts.format,
        opts.quality,
        opts.stripMetadata,
        overlay,
        Number(drawLayerOpacity.value),
        stripFileUrl(sourcePath.value || ''),
        id,
      )
      const r = await done
      if (gen !== _docGen) return
      exportEstimating.value = false
      exportEstimatedBytes.value = r && typeof r.bytes === 'number' ? r.bytes : null
    } catch {
      exportEstimating.value = false
    }
  }, 150)
}

function onExportWithOptions(opts: ExportOptions) {
  exportPopoverOpen.value = false
  _requestSave(opts.saveAs, {
    format: opts.format,
    quality: opts.format === 'PNG' ? undefined : opts.quality,
    strip_metadata: opts.stripMetadata,
  })
}

// ── 저장 ──
const _pendingSaves = new Map<number, PendingSave>()
let _saveSeq = 0
const SAVE_STALE_MS = 120_000

function _historyPaths(): string[] {
  const paths = new Set<string>([...undoStack.value, ...redoStack.value])
  if (imagePath.value) paths.add(imagePath.value)
  if (pristinePath.value) paths.add(pristinePath.value)
  return [...paths]
}

function _requestSave(saveAs: boolean, exportOpts?: { format?: string; quality?: number; strip_metadata?: boolean }) {
  if (!imagePath.value) return
  const now = Date.now()
  for (const [id, p] of _pendingSaves) if (now - p.startedAt >= SAVE_STALE_MS) _pendingSaves.delete(id)
  if (hasPendingSaveFor(_pendingSaves.values(), _docGen, now, SAVE_STALE_MS)) {
    requestAction('show_toast', { type: 'info', msg: '저장 중입니다 — 잠시 후 다시 시도하세요' })
    return
  }
  const overlay: string | null = canvasRef.value?.getDrawOverlayBase64?.() || null
  const opacity = drawLayerOpacity.value
  const id = now * 100 + (++_saveSeq % 100)
  _pendingSaves.set(id, {
    id,
    docGen: _docGen,
    imagePath: imagePath.value,
    drawRevision: Number(canvasRef.value?.drawRevision ?? 0),
    drawHadContent: !!overlay,
    drawOpacity: opacity,
    startedAt: now,
  })
  const payload: Record<string, unknown> = {
    request_id: id,
    path: imagePath.value,
    source_path: sourcePath.value,
    overwrite_source: exportOpts ? false : _sourceOwned,
    overlay_base64: overlay,
    overlay_opacity: opacity,
    protect_paths: _historyPaths(),
  }
  if (exportOpts?.format) payload.format = exportOpts.format
  if (typeof exportOpts?.quality === 'number') payload.quality = exportOpts.quality
  if (exportOpts?.strip_metadata) payload.strip_metadata = true
  if (saveAs) requestAction('editor_save_as', payload)
  else requestAction('editor_save', payload)
}
function saveImage() { _requestSave(false) }
function saveAsImage() { _requestSave(true) }

function _swapHistoryPath(from: string, to: string) {
  undoStack.value = replacePath(undoStack.value, from, to)
  redoStack.value = replacePath(redoStack.value, from, to)
  if (pristinePath.value === from) pristinePath.value = to
  if (_previewForPath === from) _previewForPath = to
  sizeCache.rename(from, to)
  if (imagePath.value === from) {
    _pathSwaps.set(from, to)
    imagePath.value = to
    imageDisplay.value = mediaUrl(to, true)
  }
}

async function _clearAutoSaveRecovery() {
  lastAutoSaveAt.value = 0
  autoSaveRequest.cancel()
  if (referencesAutosaveFile([..._historyPaths(), sourcePath.value])) return
  try {
    const backend: any = await getBackend()
    backend?.editorClearAutoSave?.(() => {})
  } catch {}
}

function onEditorSaveResult(json: string) {
  const result = parseSaveResult(json)
  if (!result) return
  const written = writtenPathFromSaveResult(result)
  if (written) bumpMediaVersion(written)
  const pending = typeof result.request_id === 'number' ? _pendingSaves.get(result.request_id) : undefined
  const action = saveResultAction(pending, result, _docGen)
  if (action === 'ignore' || !pending) return
  _pendingSaves.delete(pending.id)
  if (action === 'cancelled') return
  if (action === 'failed') {
    requestAction('show_toast', { type: 'error', msg: `저장 실패: ${result.error || '알 수 없는 오류'}` })
    return
  }
  if (action === 'stale') {
    requestAction('show_toast', { type: 'success', msg: saveToastMessage(result) })
    return
  }
  let savedImagePath = pending.imagePath
  for (const [from, to] of aliasesFromSaveResult(result)) {
    _swapHistoryPath(from, to)
    if (savedImagePath === from) savedImagePath = to
  }
  if (result.path) {
    sourcePath.value = result.path
    _sourceOwned = result.owned === true
    _loadFileInfo(result.path)
  }
  savedMarker.value = {
    imagePath: savedImagePath,
    drawRevision: pending.drawRevision,
    drawHadContent: pending.drawHadContent,
    drawOpacity: pending.drawOpacity,
  }
  _clearAutoSaveRecovery()
  requestAction('show_toast', { type: 'success', msg: saveToastMessage(result) })
}

async function pasteFromClipboard() {
  try {
    const outcome = await pasteClipboardImage()
    if (outcome.kind === 'path') {
      loadImage(outcome.path)
      requestAction('show_toast', { type: 'success', msg: '클립보드 이미지 로드 완료' })
    } else {
      requestAction('show_toast', { type: outcome.kind, msg: outcome.msg })
    }
  } catch (e: any) {
    console.error('[Editor] 클립보드 접근 실패:', e)
    requestAction('show_toast', { type: 'error', msg: '클립보드 이미지를 불러오지 못했습니다' })
  }
}

function confirmClose() {
  if (!isDirty.value) { resetEditor(); return }
  confirmation.value = {
    title: '편집 닫기', message: '저장하지 않은 변경 사항을 버리고 닫을까요?',
    accept: '버리고 닫기', cancel: '계속 편집', onAccept: resetEditor,
  }
}
function resetEditor() {
  _resetDocTransients()
  imagePath.value = ''; imageDisplay.value = ''; originalPath.value = ''
  undoStack.value = []; redoStack.value = []
  sourcePath.value = ''; savedMarker.value = null
  _sourceOwned = false
  sizeCache.clear(); _pathSwaps.clear()
  _docGen++
}

async function refreshYoloLabel() {
  const backend: any = await getBackend()
  if (backend.getYoloModelLabel) {
    backend.getYoloModelLabel((label: string) => { if (label) modelLabel.value = label })
  }
}

let _lastCtrlTime = 0
const CTRL_DOUBLE_TAP_MS = 300

onActivated(() => {
  editorActive.value = true
  if (!recoveryChecked) {
    recoveryChecked = true
    void _checkAutoSaveRecovery()
  }
})
onDeactivated(() => {
  editorActive.value = false
  compareMode.value = 'off'
  exportPopoverOpen.value = false
  closeColorPicker?.()
  ++dropSequence
})

function adjustActiveBrushSize(delta: number) {
  if (isDrawTool(currentTool.value)) {
    const next = Math.max(1, Math.min(120, drawParams.value.size + delta))
    drawParams.value = { ...drawParams.value, size: next }
  } else {
    brushSize.value = Math.max(1, Math.min(300, brushSize.value + delta))
  }
}

function onEditorKeyUp(e: KeyboardEvent) {
  if (e.key === '\\' && compareMode.value === 'hold') {
    compareMode.value = 'off'
  }
}

function onEditorKeyDown(e: KeyboardEvent) {
  const { value: _editorActive } = editorActive
  if (!_editorActive || appModalStack.isAnyOpen()) return
  if (handleMeshKey(e)) return
  if (e.key === 'Control' && !e.altKey && !e.shiftKey) {
    const now = Date.now()
    if (now - _lastCtrlTime < CTRL_DOUBLE_TAP_MS) {
      _lastCtrlTime = 0
      if (imagePath.value && canvasRef.value?.resetTransform) {
        canvasRef.value.resetTransform()
        requestAction('show_toast', { type: 'info', msg: '확대/회전/위치 초기화' })
      }
    } else {
      _lastCtrlTime = now
    }
    return
  }

  if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'o') {
    e.preventDefault(); openFile(); return
  }
  if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'v') {
    if (acceptsTextPaste(document.activeElement)) return
    e.preventDefault(); pasteFromClipboard(); return
  }
  if (!imagePath.value) return

  if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'c') {
    if (acceptsTextPaste(document.activeElement)) return
    const selText = window.getSelection?.()?.toString?.()
    if (selText) return
    e.preventDefault(); void copyEditedToClipboard(); return
  }
  if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 's') { e.preventDefault(); saveAsImage(); return }
  if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 's') { e.preventDefault(); saveImage(); return }
  if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'z') {
    e.preventDefault(); e.stopImmediatePropagation()
    onRedo(); return
  }
  if (e.ctrlKey && e.key.toLowerCase() === 'z') {
    e.preventDefault(); e.stopImmediatePropagation()
    onUndo(); return
  }
  if (e.ctrlKey && e.key.toLowerCase() === 'y') {
    e.preventDefault(); e.stopImmediatePropagation()
    onRedo(); return
  }
  if (e.key === 'Escape') {
    if (exportPopoverOpen.value) { exportPopoverOpen.value = false; return }
    if (interactiveCropActive.value) { onCancelInteractiveCrop(); return }
    if (perspectiveActive.value) { onCancelPerspective(); return }
    canvasRef.value?.clearSelection()
    return
  }

  const el = document.activeElement as HTMLElement | null
  const typing = !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)

  if (!typing && !e.ctrlKey && !e.altKey && !e.metaKey) {
    // \ 홀드 = 원본 즉시 비교
    if (e.key === '\\') {
      if (compareMode.value !== 'hold') compareMode.value = 'hold'
      return
    }
    // [ / ] 브러시 크기 조절
    if (e.key === '[' || e.key === ']') {
      e.preventDefault()
      const step = e.shiftKey ? 1 : 5
      adjustActiveBrushSize(e.key === '[' ? -step : step)
      return
    }
    // 0 = 화면 맞춤, 1 = 100% 전환
    if (e.key === '0') { e.preventDefault(); canvasRef.value?.resetTransform?.(); return }
    if (e.key === '1') { e.preventDefault(); canvasRef.value?.toggleZoom100?.(); return }
  }

  if (!typing && !perspectiveActive.value && !meshActive.value && !interactiveCropActive.value && currentTool.value !== 'move') {
    const tool = toolByKey(e.key, { ctrl: e.ctrlKey, alt: e.altKey, meta: e.metaKey })
    if (tool) {
      e.preventDefault()
      selectTool(tool.id)
      requestAction('show_toast', { type: 'info', msg: `${tool.label} (${tool.shortcut})` })
      return
    }
  }
  if (e.key === 'Enter' && interactiveCropActive.value) {
    e.preventDefault()
    onConfirmInteractiveCrop()
    return
  }
  if (e.key === 'Enter' && perspectiveActive.value) {
    e.preventDefault()
    onConfirmPerspective()
  }
}

// ── 5분 자동 저장 ──
let _autoSaveTimer: ReturnType<typeof setInterval> | null = null
const AUTO_SAVE_INTERVAL_MS = 5 * 60 * 1000
const lastAutoSaveAt = ref(0)
const _nowTick = ref(0)
const autoSaveAgoText = computed(() => {
  void _nowTick.value
  if (!lastAutoSaveAt.value) return ''
  const sec = Math.floor((Date.now() - lastAutoSaveAt.value) / 1000)
  if (sec < 60) return `${sec}초 전`
  if (sec < 3600) return `${Math.floor(sec / 60)}분 전`
  return `${Math.floor(sec / 3600)}시간 전`
})
let _autoSaveTickTimer: ReturnType<typeof setInterval> | null = null
const autoSaveRequest = createLatestRequest<EditorAutoSaveReadyPayload>({ timeoutMs: 120_000, prefix: 'autosave' })
async function _tryAutoSave() {
  if (!isDirty.value || !imagePath.value) return
  if (autoSaveRequest.pending) return
  const path = stripFileUrl(imagePath.value)
  const overlay: string = canvasRef.value?.getDrawOverlayBase64?.() || ''
  const opacity = Number(drawLayerOpacity.value)
  const gen = _docGen
  const { id, done, outcome } = autoSaveRequest.begin()
  try {
    const backend: any = await getBackend()
    if (wasAbandoned(outcome())) return
    if (!backend?.requestEditorAutoSave) { autoSaveRequest.cancel(); return }
    backend.requestEditorAutoSave(path, overlay, Number.isFinite(opacity) ? opacity : 100, id)
  } catch {
    autoSaveRequest.cancel()
    return
  }
  const r = await done
  if (!r) {
    if (outcome() === 'timeout') console.warn('[Editor] auto-save: 응답 없음')
    return
  }
  if (r.path) {
    if (gen === _docGen) lastAutoSaveAt.value = Date.now()
  } else if (r.error) {
    console.warn('[Editor] auto-save failed:', r.error)
  }
}

function _openRecoveredWork(backend: any) {
  if (!backend?.editorRecoverAutoSave) return
  const doc = _docGen
  backend.editorRecoverAutoSave((json: string) => {
    if (doc !== _docGen) return
    try {
      const r = JSON.parse(json)
      if (!r.path) {
        requestAction('show_toast', { type: 'error', msg: r.error || '복구 실패' })
        return
      }
      loadImage(r.path)
      savedMarker.value = null
      requestAction('show_toast', { type: 'success', msg: '이전 작업 복구됨' })
    } catch {}
  })
}

async function _checkAutoSaveRecovery() {
  const doc = _docGen
  try {
    const backend: any = await getBackend()
    if (backend.editorCheckAutoSave) {
      backend.editorCheckAutoSave((json: string) => {
        try {
          const r = JSON.parse(json)
          if (r.path && r.exists && doc === _docGen && !imagePath.value) {
            confirmation.value = {
              title: '이전 작업 복구',
              message: `${r.basename || '편집 중인 이미지'} · ${r.age_minutes ?? '?'}분 전 자동 저장. 작업을 다시 열까요?`,
              accept: '복구', cancel: '복구본 삭제',
              onAccept: () => _openRecoveredWork(backend),
              onCancel: () => backend.editorClearAutoSave?.(() => {}),
            }
          }
        } catch {}
      })
    }
  } catch {}
}

const unsubs: Array<() => void> = []

onMounted(() => {
  unsubs.push(onBackendEvent('editorImageLoaded', (path: string) => loadImage(path)))
  unsubs.push(onBackendEvent('editorWatermarkImageLoaded', (path: string) => { wmImagePath.value = path }))
  unsubs.push(onBackendEvent('yoloModelUpdated', (label: string) => { modelLabel.value = label }))
  unsubs.push(onBackendEvent('editorResult', onEditorResult))
  unsubs.push(onBackendEvent('editorSaveResult', onEditorSaveResult))
  unsubs.push(onBackendEvent('editorAutoSaveReady', (json: string) => { autoSaveRequest.receive(json) }))
  unsubs.push(onBackendEvent('editorExportEstimateReady', (json: string) => { exportEstimateRequest.receive(json) }))
  refreshYoloLabel()
  _loadRecentFiles()
  document.addEventListener('keydown', onEditorKeyDown)
  document.addEventListener('keyup', onEditorKeyUp)
  _autoSaveTimer = setInterval(_tryAutoSave, AUTO_SAVE_INTERVAL_MS)
  _autoSaveTickTimer = setInterval(() => { _nowTick.value++ }, 60_000)
  window.addEventListener('storage', _syncSidePanelWidthFromStorage)
  window.addEventListener('editorSidePanelWidthChanged', _syncSidePanelWidthFromStorage)
})
onUnmounted(() => {
  closeColorPicker?.()
  if (_estTimer) clearTimeout(_estTimer)
  ++dropSequence
  unsubs.splice(0).forEach((u) => u())
  document.removeEventListener('keydown', onEditorKeyDown)
  document.removeEventListener('keyup', onEditorKeyUp)
  if (_autoSaveTimer) clearInterval(_autoSaveTimer)
  if (_autoSaveTickTimer) clearInterval(_autoSaveTickTimer)
  autoSaveRequest.cancel()
  exportEstimateRequest.cancel()
  window.removeEventListener('storage', _syncSidePanelWidthFromStorage)
  window.removeEventListener('editorSidePanelWidthChanged', _syncSidePanelWidthFromStorage)
})
</script>

<script lang="ts">
let recoveryChecked = false
</script>

<style scoped>
.editor-view { width: 100%; height: 100%; display: flex; flex-direction: column; overflow: hidden; }
.editor-confirm-backdrop { position: fixed; inset: 0; z-index: 950; display: grid; place-items: center; background: rgba(0, 0, 0, 0.55); backdrop-filter: blur(4px); }
.editor-confirm { max-width: min(390px, 90vw); background: var(--bg-card); color: var(--text-primary); border: 1px solid var(--border-strong); border-radius: 14px; padding: 22px; box-shadow: 0 20px 50px rgba(0, 0, 0, 0.35); }
.editor-confirm h2 { margin: 0; font-size: 16px; font-weight: var(--fw-bold); }
.editor-confirm p { margin: 12px 0 20px; overflow-wrap: anywhere; color: var(--text-secondary); line-height: 1.5; }

/* ── 상단 스튜디오 헤더바 ── */
.top-bar {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  padding: 7px var(--notif-gutter) 7px 12px;
  background: color-mix(in srgb, var(--bg-secondary) 92%, transparent);
  backdrop-filter: blur(12px);
  flex-shrink: 0;
  border-bottom: 1px solid var(--border);
  position: relative;
  z-index: 12;
}
.bar-group { display: flex; align-items: center; gap: 6px; min-width: 0; }
.bar-group.center { flex: 1; justify-content: center; overflow: hidden; }
.bar-group.right { flex-shrink: 0; }
.undo-pill, .handoff-group {
  display: inline-flex; align-items: center; gap: 4px; flex-shrink: 0;
  padding: 2px; border-radius: 8px;
  background: color-mix(in srgb, var(--bg-primary) 55%, transparent);
  border: 1px solid var(--border);
}
.bar-btn {
  height: 32px; padding: 0 12px;
  background: var(--bg-button); border: 1px solid var(--border); border-radius: 7px;
  color: var(--text-secondary); font-size: var(--fs-meta); font-weight: var(--fw-bold);
  cursor: pointer; white-space: nowrap;
  display: inline-flex; align-items: center; gap: 5px;
  transition: background 140ms ease, color 140ms ease, border-color 140ms ease;
}
.bar-btn.compact { height: 28px; padding: 0 9px; font-size: var(--fs-label); border-color: transparent; background: transparent; }
.export-anchor > .bar-btn.compact,
.bar-group.right > .bar-btn.danger.compact {
  background: var(--bg-button);
  border-color: var(--border);
}
.bar-btn:hover:not(:disabled) { background: var(--bg-button-hover); color: var(--text-primary); border-color: var(--edge); }
.bar-btn:disabled { opacity: 0.34; cursor: not-allowed; }
.bar-btn.accent { border-color: var(--accent-dim); color: var(--accent); background: var(--accent-dim); }
.bar-btn.save { background: var(--accent-fill); color: var(--on-accent); border: none; padding: 0 14px; }
.bar-btn.save:hover { background: var(--accent-fill-hover); }
.bar-btn.danger { color: var(--state-alert-fg); }
.bar-btn.danger:hover { background: color-mix(in srgb, var(--state-alert-fg) 14%, transparent); border-color: var(--state-alert-fg); }
.bar-btn.has-mask-send { color: var(--accent); }
.mask-pip { color: var(--accent); font-size: 9px; margin-left: 1px; }
.bar-sep { width: 1px; height: 18px; background: var(--rule); flex-shrink: 0; }
.bar-info { color: var(--text-muted); font-size: var(--fs-label); font-family: 'Consolas', monospace; white-space: nowrap; }
.bar-info.autosave { color: var(--state-ok-fg); display: inline-flex; align-items: center; gap: 3px; }
.bar-filename {
  color: var(--text-primary); font-size: var(--fs-meta); font-weight: var(--fw-bold);
  max-width: 240px; min-width: 0; flex-shrink: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.dirty-mark { color: var(--state-warn-fg); margin-right: 4px; font-size: 13px; vertical-align: middle; }
.bar-counter { color: var(--text-muted); font-size: var(--fs-label); font-family: 'Consolas', monospace; font-variant-numeric: tabular-nums; }
.export-anchor { position: relative; }

/* ── 스튜디오 3영역 본문 ── */
.editor-body { flex: 1; display: flex; min-height: 0; overflow: hidden; }
.canvas-stage-col {
  flex: 1; min-width: 0; min-height: 0;
  display: flex; flex-direction: column; overflow: hidden;
}
.canvas-stage-wrap { flex: 1; min-height: 0; position: relative; overflow: hidden; }

.inspector-resizer {
  width: 5px; flex-shrink: 0; cursor: col-resize;
  background: transparent;
  border-left: 1px solid var(--border);
  transition: background 140ms ease;
}
.inspector-resizer:hover { background: var(--accent-dim); }

/* ── 우측 인스펙터 ── */
.side-panel {
  position: relative;
  isolation: isolate;
  flex-shrink: 0;
  background: color-mix(in srgb, var(--bg-secondary) 88%, transparent);
  backdrop-filter: blur(12px);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.tab-buttons {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 5px;
  padding: 10px 10px 8px;
  border-bottom: 1px solid var(--border);
  flex-shrink: 0;
}
.tab-btn {
  height: 34px;
  background: color-mix(in srgb, var(--bg-button) 65%, transparent);
  border: 1px solid transparent;
  border-radius: 8px;
  color: var(--text-secondary);
  font-size: var(--fs-meta);
  font-weight: var(--fw-bold);
  cursor: pointer;
  white-space: nowrap;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
}
.tab-btn:hover { background: var(--bg-button-hover); color: var(--text-primary); }
.tab-btn.active {
  background: var(--accent-dim);
  border-color: var(--accent);
  color: var(--accent);
}
.tab-count {
  font-size: 10px; padding: 0 5px; border-radius: 999px;
  background: var(--accent-fill); color: var(--on-accent);
  font-weight: var(--fw-bold);
}
.tab-content { flex: 1; overflow-y: auto; overflow-x: hidden; padding-bottom: 68px; }
.tab-stack { display: flex; flex-direction: column; gap: 8px; }

.mask-scope-pill {
  display: flex; align-items: center; gap: 8px;
  padding: 9px 11px; border-radius: 9px;
  background: color-mix(in srgb, var(--bg-card) 86%, transparent);
  border: 1px solid var(--border);
  font-size: var(--fs-meta); font-weight: var(--fw-bold); color: var(--text-secondary);
  cursor: pointer;
}
.mask-scope-pill.active {
  background: var(--accent-dim); border-color: var(--accent); color: var(--accent);
}
.mask-scope-pill input { accent-color: var(--accent); }
.scope-meta { margin-left: auto; font-size: var(--fs-label); font-weight: var(--fw-medium); opacity: 0.85; }

/* ── 빈 상태 드롭 카드 ── */
.drop-area {
  flex: 1; display: flex; align-items: center; justify-content: center; overflow-y: auto; padding: 28px 28px 68px;
}
.drop-area.dragging .drop-card { border-color: var(--accent); transform: scale(1.01); }
.drop-card {
  position: relative; isolation: isolate;
  width: 100%; max-width: 600px;
  padding: 36px 32px;
  border-radius: 16px;
  background: color-mix(in srgb, var(--bg-card) 86%, transparent);
  border: 1px solid var(--border-strong);
  backdrop-filter: blur(14px);
  box-shadow: 0 18px 46px rgba(0, 0, 0, 0.22);
  display: flex; flex-direction: column; align-items: center; text-align: center; gap: 12px;
  transition: border-color 160ms ease, transform 160ms ease;
}
.drop-icon { color: var(--accent); opacity: 0.85; }
.drop-card h2 { margin: 0; color: var(--text-primary); font-size: 22px; font-weight: var(--fw-bold); letter-spacing: -0.01em; }
.drop-card p { margin: 0; color: var(--text-secondary); font-size: var(--fs-body); line-height: 1.5; max-width: 440px; }
.drop-actions { display: flex; gap: 10px; margin-top: 6px; }
.open-btn {
  height: 40px; padding: 0 22px; background: var(--accent-fill); border: none; border-radius: 9px;
  color: var(--on-accent); font-weight: var(--fw-bold); font-size: var(--fs-body); cursor: pointer;
  display: inline-flex; align-items: center; gap: 7px;
}
.open-btn:hover { background: var(--accent-fill-hover); }
.open-btn.secondary { background: var(--bg-button); color: var(--text-primary); border: 1px solid var(--border-strong); }
.open-btn.secondary:hover { border-color: var(--accent); color: var(--accent); }
.drop-shortcuts { color: var(--text-muted); font-size: var(--fs-label); margin-top: 4px; }
.drop-shortcuts kbd {
  background: var(--bg-button); color: var(--accent); padding: 2px 6px; border-radius: 4px;
  border: 1px solid var(--border); font-family: 'Consolas', monospace; font-size: var(--fs-label);
}
.recent-files { width: 100%; margin-top: 10px; text-align: left; }
.recent-label { color: var(--text-secondary); font-size: var(--fs-label); font-weight: var(--fw-bold); padding: 0 2px 6px; }
.recent-list { display: flex; flex-wrap: wrap; gap: 6px; }
.recent-item {
  padding: 6px 12px; background: var(--bg-button); border: 1px solid var(--border);
  border-radius: 7px; color: var(--text-secondary); font-size: var(--fs-label); cursor: pointer;
  max-width: 240px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.recent-item:hover { background: var(--bg-button-hover); border-color: var(--accent); color: var(--accent); }
.feature-list { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; justify-content: center; }
.feature-list span {
  padding: 5px 11px; background: color-mix(in srgb, var(--bg-secondary) 85%, transparent);
  border: 1px solid var(--border); border-radius: 999px; color: var(--text-secondary); font-size: var(--fs-label);
}
</style>
