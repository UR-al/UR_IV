<template>
  <div class="gallery-workspace" @keydown.capture="onWorkspaceKeyDownCapture">
    <!-- Top Filter & Action Bar -->
    <header class="gallery-toolbar">
      <div class="folder-info" role="button" tabindex="0" aria-label="출력 폴더 선택" v-host-dialog="'gallery_open_folder'" @click="openFolder" @keydown.enter.prevent="openFolder" @keydown.space.prevent="openFolder">
        <span class="icon"><Icon name="folder" /></span>
        <span class="path">{{ currentFolder || '출력 폴더를 선택하세요' }}</span>
      </div>
      
      <div class="spacer"></div>

      <!-- EXIF 검색 -->
      <div class="search-box">
        <input v-model="exifSearch" placeholder="EXIF 검색..." class="search-input"
          @keydown.enter="onExifSearchEnter" />
        <button class="search-go" @click="runExifSearch" :disabled="exifSearching">{{ exifSearching ? '...' : '검색' }}</button>
        <button class="search-clear" v-if="exifFiltered || exifSearching" :title="exifSearching ? '검색 취소' : '검색 해제'" :aria-label="exifSearching ? '검색 취소' : '검색 해제'" @click="clearExifSearch"><Icon name="close" /></button>
      </div>

      <button v-if="trashCount" type="button" class="batch-btn trash-undo" :disabled="batchBusy"
        title="이 탭의 마지막 휴지통 이동 되돌리기 (Ctrl+Z) · 히스토리와 합쳐 최대 30개, 256 MiB" @click="trash.undo">
        <Icon name="undo" /> 복구 {{ trashCount }}개
      </button>
      <div class="control-group">
        <button class="icon-btn" @click="loadImages()" title="새로고침" aria-label="새로고침"><Icon name="refresh" /></button>
        <div class="sep"></div>
        <div class="sort-chips">
          <button v-for="s in sortOptions" :key="s.val"
            class="mini-chip" :class="{ active: sortBy === s.val }"
            @click="sortBy = s.val"
          >{{ s.label }}</button>
        </div>
        <div class="sep"></div>
        <!-- 썸네일 크기 슬라이더 -->
        <div class="thumb-size-ctl" :title="`썸네일 크기: ${thumbSize}px`">
          <span class="thumb-icon-small">▫</span>
          <input type="range" v-model.number="thumbSize" min="100" max="380" step="20" class="thumb-slider" />
          <span class="thumb-icon-large">▪</span>
          <span class="thumb-size-val">{{ thumbSize }}px</span>
        </div>
        <span class="count-badge">{{ exifFiltered ? filteredImages.length + '/' : '' }}{{ images.length }}</span>
      </div>
    </header>

    <!-- Masonry-style Grid -->
    <section class="gallery-content" :class="{ 'has-batch-bar': selection.hasSelection.value }" ref="galleryContentRef" @scroll="onGalleryScroll">
      <div class="masonry-grid" :class="{ 'selection-active': selection.hasSelection.value }" :style="{ '--thumb-size': `${thumbSize}px` }">
        <div v-for="img in displayImages" :key="img" class="gallery-card"
          :class="{ selected: selection.isSelected(img) }"
          :data-path="img"
          role="button" tabindex="0" :aria-label="filenameOf(img)"
          @focus="focusedPath = img"
          @click="onCardClick($event, img)"
          @keydown.enter.self.prevent="viewImage(img)"
          @keydown.space.self.prevent="viewImage(img)"
          @contextmenu.prevent="showMenu($event, img)"
        >
          <button
            type="button"
            class="card-select-check"
            :class="{ checked: selection.isSelected(img) }"
            :aria-label="selection.isSelected(img) ? '선택 해제' : '이미지 선택'"
            :aria-pressed="selection.isSelected(img)"
            :title="selection.isSelected(img) ? '선택 해제 (Ctrl+클릭 / Shift+클릭)' : '선택 (Ctrl+클릭 / Shift+클릭)'"
            @click.stop="onCardCheckboxClick($event, img)"
          >
            <Icon v-if="selection.isSelected(img)" name="check" :size="13" />
          </button>
          <video v-if="isVideo(img)" class="gallery-media" :src="mediaUrl(img)"
            muted preload="metadata" playsinline />
          <div v-else-if="isAudio(img)" class="audio-card">
            <span class="audio-icon"><Icon name="music" /></span>
            <span class="audio-name">{{ filenameOf(img) }}</span>
            <audio :src="mediaUrl(img)" controls preload="metadata" @click.stop />
          </div>
          <img v-else :src="cardImageUrl(img)" loading="lazy" decoding="async" @error="onCardImageError($event, img)" />
          <span v-if="mediaKind(img) !== 'image' || isAnimated(img)" class="media-kind-badge">
            {{ mediaLabel(img) }}
          </span>
          <div class="card-hover-actions">
            <button class="tiny-btn" :class="{ 'fav-active': isFavoritePath(img) }" @click.stop="toggleFavoriteSingle(img)" :title="isFavoritePath(img) ? '즐겨찾기 해제' : '즐겨찾기 추가'" :aria-label="isFavoritePath(img) ? '즐겨찾기 해제' : '즐겨찾기 추가'"><Icon name="star" /></button>
            <button v-if="isImage(img)" class="tiny-btn" @click.stop="copyImageAndNotify(img)" title="이미지 복사" aria-label="이미지 복사"><Icon name="clipboard" /></button>
          </div>
        </div>
      </div>
      <div class="load-more-info" v-if="visibleCount < (exifFiltered ? filteredImages.length : images.length)">
        {{ visibleCount }} / {{ exifFiltered ? filteredImages.length : images.length }} — 스크롤하여 더 보기
      </div>
      
      <div v-if="isLoading" class="empty-placeholder">
        <OrganicThemeBorder variant="card" :seed="61" />
        <div class="spinner"></div>
        <p>불러오는 중...</p>
      </div>
      <div v-else-if="images.length === 0" class="empty-placeholder">
        <OrganicThemeBorder variant="card" :seed="61" />
        <div class="icon"><Icon name="image" /></div>
        <h2>갤러리가 비어 있습니다</h2>
        <p>이 폴더에는 볼 수 있는 이미지가 없습니다</p>
      </div>
      <div v-else-if="exifFiltered && filteredImages.length === 0" class="empty-placeholder">
        <OrganicThemeBorder variant="card" :seed="61" />
        <div class="icon"><Icon name="search" /></div>
        <h2>검색 결과가 없습니다</h2>
        <p>다른 검색어로 시도하거나 검색을 해제해 보세요</p>
      </div>
    </section>

    <!-- 이미지 확대 뷰 (풀스크린 오버레이) -->
    <UnsavedChangesDialog ref="exifDialog" />
    <transition name="fade">
      <div v-if="largeView" class="large-view-overlay" role="dialog" aria-modal="true" aria-label="이미지 확대 보기" @click.self="closeLargeView">
        <div class="large-view-panel">
          <div class="large-view-header">
            <span class="large-filename">{{ largeView.filename }}</span>
            <div class="large-actions">
              <span v-if="exifDirty" role="status">{{ exifSaving ? '저장 중' : '수정됨' }}</span>
              <button class="lv-btn" :disabled="exifSaving" @click="editFilename"><Icon name="pencil" /> 이름 변경</button>
              <button v-if="canSaveExif" class="lv-btn save" :disabled="exifSaving" @click="saveExif"><Icon name="save" /> EXIF 저장</button>
              <button v-if="isImage(largeView.path)" class="lv-btn" @click="action('send_to_i2i', { path: largeView.path })">I2I</button>
              <button v-if="isImage(largeView.path)" class="lv-btn" @click="action('send_to_inpaint', { path: largeView.path })">인페인트</button>
              <button v-if="isImage(largeView.path)" class="lv-btn" @click="action('send_to_editor', { path: largeView.path })">에디터</button>
              <button class="lv-btn" @click="quickAction('add_favorite', largeView.path)"><Icon name="star" /> 즐겨찾기</button>
              <button v-if="isImage(largeView.path)" class="lv-btn accent" :disabled="largeView.can_apply === false" @click="sendExifToT2I">프롬프트 사용</button>
              <button class="lv-close" :disabled="exifSaving" @click="closeLargeView" title="닫기" aria-label="닫기"><Icon name="close" /></button>
            </div>
          </div>
          <div class="large-view-body">
            <div class="large-img-area">
              <video v-if="isVideo(largeView.path)" :src="mediaUrl(largeView.path)" controls autoplay playsinline />
              <audio v-else-if="isAudio(largeView.path)" :src="mediaUrl(largeView.path)" controls autoplay />
              <img v-else :src="versionedMediaUrl(largeView.path)" />
            </div>
            <div class="large-exif">
              <div class="meta-card">
                <div class="meta-row"><span>종류</span><p>{{ largeView.mediaType || mediaLabel(largeView.path) }}</p></div>
                <div class="meta-row"><span>크기</span><p>{{ largeView.size }}</p></div>
                <div class="meta-row path-row"><span>경로</span><p class="selectable">{{ largeView.path }}</p></div>
              </div>
              <div v-if="largeView.prompt || exifData?.prompt" class="meta-block">
                <label>프롬프트</label>
                <div class="code-box selectable" :class="{ editable: largeView.source !== 'comfyui' }" :contenteditable="largeView.source !== 'comfyui' && !exifSaving" @blur="onExifEdit($event, 'prompt')" @keydown.escape="onExifEditEscape($event)">{{ largeView.prompt }}</div>
              </div>
              <div v-if="largeView.negative || exifData?.negative" class="meta-block mt-8">
                <label class="danger">네거티브</label>
                <div class="code-box selectable" :class="{ editable: largeView.source !== 'comfyui' }" :contenteditable="largeView.source !== 'comfyui' && !exifSaving" @blur="onExifEdit($event, 'negative')" @keydown.escape="onExifEditEscape($event)">{{ largeView.negative }}</div>
              </div>
              <div v-if="largeView.raw && !largeView.prompt && !largeView.raw_prompt && !largeView.raw_workflow" class="meta-block">
                <label>원본</label>
                <div class="code-box selectable">{{ largeView.raw }}</div>
              </div>
              <div v-if="largeViewParams" class="meta-block mt-8">
                <label>파라미터</label>
                <div class="code-box params selectable">{{ largeViewParams }}</div>
              </div>
              <ComfyMetadataDetails :data="largeView" />
            </div>
          </div>
        </div>
      </div>
    </transition>

    <!-- Slide-out EXIF Panel (간단 사이드바 — 하위호환) -->
    <transition name="slide">
      <aside v-if="exifData && !largeView && showMetadata" class="exif-sidebar">
        <div class="exif-close" role="button" tabindex="0" title="사이드바 닫기" aria-label="사이드바 닫기" @click="exifData = null" @keydown.enter.prevent="exifData = null" @keydown.space.prevent="exifData = null"><Icon name="arrow-right" /></div>
        <div class="exif-content">
          <div class="exif-preview" role="button" tabindex="0" aria-label="이미지 확대 보기" @click="largeView = exifData" @keydown.enter.self.prevent="largeView = exifData" @keydown.space.self.prevent="largeView = exifData">
            <video v-if="isVideo(exifData.path)" :src="mediaUrl(exifData.path)" muted preload="metadata" playsinline />
            <div v-else-if="isAudio(exifData.path)" class="sidebar-audio-preview">
              <span><Icon name="music" /></span>
              <audio :src="mediaUrl(exifData.path)" controls preload="metadata" @click.stop />
            </div>
            <img v-else :src="versionedMediaUrl(exifData.path)" />
            <div class="click-hint">클릭하여 확대</div>
          </div>
          <div class="exif-meta">
            <h3>메타데이터</h3>
            <div class="meta-card">
              <div class="meta-row"><span>파일</span><p class="selectable">{{ exifData.filename }}</p></div>
              <div class="meta-row"><span>종류</span><p>{{ exifData.mediaType || mediaLabel(exifData.path) }}</p></div>
              <div class="meta-row"><span>크기</span><p>{{ exifData.size }}</p></div>
            </div>

            <div v-if="exifData.prompt" class="meta-block mt-12">
              <label>프롬프트</label>
              <div class="code-box selectable">{{ exifData.prompt }}</div>
            </div>
            <div v-if="exifData.negative" class="meta-block mt-12">
              <label class="danger">네거티브</label>
              <div class="code-box selectable">{{ exifData.negative }}</div>
            </div>
            <div v-if="exifData.params" class="meta-block mt-12">
              <label>파라미터</label>
              <div class="params-grid selectable">
                <div class="param-line" v-if="exifData.params.generation"><span class="pl">생성</span><span>{{ exifData.params.generation }}</span></div>
                <div class="param-line" v-if="exifData.params.core"><span class="pl">기본</span><span>{{ exifData.params.core }}</span></div>
                <div class="param-line" v-if="exifData.params.model"><span class="pl">모델</span><span>{{ exifData.params.model }}</span></div>
                <div class="param-line" v-if="exifData.params.hires"><span class="pl">고해상도</span><span>{{ exifData.params.hires }}</span></div>
                <div class="param-line" v-if="exifData.params.extensions"><span class="pl">확장</span><span>{{ exifData.params.extensions }}</span></div>
                <div v-if="importable.length" class="param-line sx-import">
                  <button type="button" class="sx-import-btn" :title="IMPORT_TITLE" @click="importFromImage">sam-extra 값 가져오기
                    ({{ importLabel }})</button>
                </div>
                <div class="param-line" v-if="exifData.params.other"><span class="pl">기타</span><span>{{ exifData.params.other }}</span></div>
              </div>
            </div>
            <div v-else-if="sidebarParams" class="meta-block mt-12">
              <label>파라미터</label>
              <div class="code-box params">{{ sidebarParams }}</div>
            </div>
            <ComfyMetadataDetails :data="exifData" />
          </div>
          <div v-if="isImage(exifData.path)" class="exif-footer">
            <button class="main-apply-btn" :disabled="exifData.can_apply === false" @click="sendExifToT2I">T2I에서 사용</button>
            <div class="grid-2 mt-8">
              <button class="mini-action" @click="action('send_to_i2i', { path: exifData.path })">I2I</button>
              <button class="mini-action" @click="action('send_to_inpaint', { path: exifData.path })">인페인트</button>
            </div>
          </div>
        </div>
      </aside>
    </transition>

    <!-- Context Menu -->
    <transition name="pop">
      <div v-if="ctxMenu.show" ref="ctxMenuEl" class="modern-ctx-menu" :style="ctxMenuStyle">
        <div class="ctx-item" @click="ctxQuickLook"><Icon name="search" /> 빠른 보기 (Space)</div>
        <div class="ctx-item" @click="ctx('add_favorite')"><Icon name="star" /> 즐겨찾기 추가</div>
        <div class="ctx-item" @click="ctx('gallery_load_exif')"><Icon name="clipboard" /> 정보 보기</div>
        <div v-if="isImage(ctxMenu.path)" class="ctx-item" @click="ctx('send_to_i2i')"><Icon name="image" /> I2I로 보내기</div>
        <div v-if="isImage(ctxMenu.path)" class="ctx-item" @click="ctx('send_to_inpaint')"><Icon name="palette" /> 인페인트로 보내기</div>
        <div v-if="isImage(ctxMenu.path)" class="ctx-item" @click="ctx('send_to_editor')"><Icon name="pencil" /> 에디터로 보내기</div>
        <div v-if="isImage(ctxMenu.path)" class="ctx-item" @click="sendToCompare('before')"><Icon name="search" /> 비교 (이전)</div>
        <div v-if="isImage(ctxMenu.path)" class="ctx-item" @click="sendToCompare('after')"><Icon name="search" /> 비교 (이후)</div>
        <div v-if="isImage(ctxMenu.path)" class="ctx-item" @click="ctxAdetailer"><Icon name="target" /> ADetailer</div>
        <div class="ctx-separator"></div>
        <div class="ctx-item delete" @click="ctx('delete_image')"><Icon name="trash" /> 휴지통으로 이동</div>
      </div>
    </transition>

    <!-- 플로팅 프로스트 일괄 작업 바 -->
    <transition name="batch-bar">
      <div
        v-if="selection.hasSelection.value"
        class="batch-action-bar"
        role="toolbar"
        aria-label="선택한 이미지 일괄 작업"
      >
        <span class="batch-count-pill">{{ selection.selectedCount.value }}장 선택됨</span>
        <span class="batch-sep" aria-hidden="true"></span>
        <button type="button" class="batch-btn" :disabled="selection.isAllSelected.value" @click="selection.selectAll()">전체 선택</button>
        <button type="button" class="batch-btn" @click="selection.clear()">선택 해제</button>
        <span class="batch-sep" aria-hidden="true"></span>
        <button
          type="button"
          class="batch-btn"
          :disabled="batchBusy"
          @click="runBatchFavorite(!allSelectedAreFavorites)"
        >
          <Icon name="star" />
          <span>{{ allSelectedAreFavorites ? '즐겨찾기 해제' : '★ 즐겨찾기' }}</span>
        </button>
        <button
          type="button"
          class="batch-btn"
          :disabled="batchBusy"
          @click="runBatchMove"
        >
          <Icon name="folder" />
          <span>폴더 이동</span>
        </button>
        <button
          type="button"
          class="batch-btn"
          :class="{ 'compare-ready': selection.canCompare.value }"
          :disabled="!selection.canCompare.value"
          :title="selection.canCompare.value ? '선택한 이미지 2장을 슬라이더로 비교' : '이미지 2장을 선택하면 비교할 수 있습니다'"
          @click="openBatchCompare"
        >
          <Icon name="arrows-horizontal" />
          <span>2장 비교</span>
        </button>
        <span class="batch-sep" aria-hidden="true"></span>
        <button
          type="button"
          class="batch-btn danger"
          :disabled="batchBusy"
          @click="runBatchTrash"
        >
          <Icon name="trash" />
          <span>휴지통으로 이동</span>
        </button>
      </div>
    </transition>

    <!-- 2장 A/B 비교 모달 -->
    <GalleryCompareModal
      :open="compareOpen"
      :before-path="comparePaths[0]"
      :after-path="comparePaths[1]"
      @close="compareOpen = false"
    />

    <!-- Spacebar 빠른 보기 모달 -->
    <QuickLookModal
      :open="quickLookOpen"
      :items="displaySource"
      :current-index="quickLookIndex"
      :favorite-set="favoriteSet"
      @close="closeQuickLook"
      @update:current-index="(idx) => { quickLookIndex = idx }"
      @toggle-favorite="toggleFavoriteSingle"
      @delete-item="deleteFromQuickLook"
      @send-to="onQuickLookSendTo"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch, onActivated, onDeactivated, onMounted, onUnmounted } from 'vue'
import UnsavedChangesDialog from '../components/UnsavedChangesDialog.vue'
import { getBackend, onBackendEvent } from '../bridge.js'
import { requestAction } from '../stores/widgetStore.js'
// 이미지 복사 — 데스크톱은 호스트 Qt 클립보드, 웹은 이 브라우저 클립보드(호스트 PC 클립보드 금지)
import { copyImageAndNotify } from '../utils/clipboardImageCopy'
import { vHostDialog } from '../utils/hostDialogs'
import { isImeComposing } from '../utils/imeComposition'
import { imagePathKey, isSameImagePath, parseImageDeleteResult, withoutImagePath } from '../utils/imageDeleteResult'
import { mediaUrl, thumbnailUrl, withUrlVersion } from '../utils/media.js'
import { bumpMediaVersion, mediaVersion, recordListedMediaVersions } from '../utils/mediaVersions'
import { fallbackToOriginal } from '../utils/thumbFallback'
import {
  filenameOf, isAnimated, isAudio, isImage, isPng, isVideo, mediaKind, mediaLabel,
  replaceMediaPath, sortMediaPaths, type MediaSortKey,
} from '../utils/mediaKind'
import { createSearchTextFetcher } from '../utils/imageSearchTexts'
import { resolveExifSaveResponse, type ExifSaveRequest } from '../utils/exifSaveResponse'
import { appModalStack } from '../utils/modalStack'
import { useExifSearch } from '../composables/useExifSearch'
import { useGalleryTrash } from '../composables/useGalleryTrash'
import { useGallerySelection } from '../composables/useGallerySelection'
import { useGridPaging } from '../composables/useGridPaging'
import { useContextMenu } from '../composables/useContextMenu'
import { useModalLayer } from '../composables/useModalLayer'
import { galleryShowMetadata } from '../composables/uiPrefs'
import type { ActionName, ActionPayload, BackendEvent } from '../types/bridge'
import ComfyMetadataDetails from '../components/ComfyMetadataDetails.vue'
import GalleryCompareModal from '../components/GalleryCompareModal.vue'
import QuickLookModal, { type QuickLookSendTarget } from '../components/QuickLookModal.vue'
import OrganicThemeBorder from '../components/OrganicThemeBorder.vue'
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
  path: string
  filename: string
  mediaType?: string
  size?: string
  prompt?: string
  negative?: string
  raw?: string
  params?: ExifParams | null
  params_line?: string
  [k: string]: any
}

const images = ref<string[]>([])
const currentFolder = ref('')
const isLoading = ref(false)
const toast = (type: 'success' | 'error' | 'info' | 'warning', msg: string) => requestAction('show_toast', { type, msg })

// 썸네일 크기 — localStorage 영속, 100~380px
const thumbSize = ref(parseInt(window.localStorage.getItem('gallery_thumb_size') || '200'))
const thumbPixelRatio = Math.min(2, Math.max(1, window.devicePixelRatio || 1))
watch(thumbSize, (v) => {
  window.localStorage.setItem('gallery_thumb_size', String(v))
})
/**
 * 카드 — 정지 이미지는 썸네일(Qt aithumb: / 웹 /thumbnail), 애니메이션은 원본(움직임 유지).
 * 둘 다 내용 버전(목록의 원본 서명·앱이 덮어쓴 표시, utils/mediaVersions)을 붙인다 — 덮어쓴 파일의
 * 카드가 같은 URL 의 옛 그림으로 남지 않게.
 */
const versionedMediaUrl = (path: string) => withUrlVersion(mediaUrl(path), mediaVersion(path))
const cardImageUrl = (path: string) => isAnimated(path)
  ? versionedMediaUrl(path)
  : thumbnailUrl(path, thumbSize.value * thumbPixelRatio, mediaVersion(path))
const onCardImageError = (e: Event, path: string) => { fallbackToOriginal(e.target, versionedMediaUrl(path)) }

// 정렬 — 원본(백엔드 날짜순)을 바꾸지 않고 파생한다. 새로고침·탭 재진입·폴더 변경 뒤에도 칩과 순서가 맞는다.
const sortBy = ref<MediaSortKey>('date')
const sortOptions: { label: string; val: MediaSortKey }[] = [{ label: '날짜', val: 'date' }, { label: '이름', val: 'name' }]

// EXIF 검색 (composables/useExifSearch — Favorites 와 공용)
const searchTexts = createSearchTextFetcher({ getBackend, onBackendEvent })
const exifSearchState = useExifSearch({
  source: () => images.value,
  isImage,
  labelFor: (path) => `${filenameOf(path)} ${mediaLabel(path)}`,
  fetchTexts: searchTexts.fetch,
  onChange: () => paging.reset(),
})
const {
  query: exifSearch, searching: exifSearching, filtered: exifFiltered, results: filteredImages,
  run: runExifSearch, clear: clearExifSearch,
} = exifSearchState
function onExifSearchEnter(e: KeyboardEvent) {
  if (isImeComposing(e)) return
  runExifSearch()
}

const displaySource = computed(() => sortMediaPaths(exifFiltered.value ? filteredImages.value : images.value, sortBy.value))

// 카드 그리드 페이징 (composables/useGridPaging — Favorites 와 공용)
const galleryContentRef = ref<HTMLElement | null>(null)
const paging = useGridPaging({
  container: galleryContentRef,
  total: () => displaySource.value.length,
  cell: () => thumbSize.value,
  sources: [images, filteredImages, exifFiltered, thumbSize],
})
const { visibleCount, fillViewport, onScroll: onGalleryScroll } = paging
const displayImages = computed(() => displaySource.value.slice(0, visibleCount.value))

// 다중 선택 · 즐겨찾기 상태 · 빠른 보기 · 2장 비교
const selection = useGallerySelection({
  orderedItems: () => displaySource.value,
  isComparable: isImage,
})
const focusedPath = ref('')
const favoriteKeys = ref<Set<string>>(new Set())
const favoriteSet = computed(() => favoriteKeys.value)
const isFavoritePath = (path: string) => Boolean(path) && favoriteKeys.value.has(imagePathKey(path))
const allSelectedAreFavorites = computed(() => {
  const list = selection.selectedOrdered.value
  return list.length > 0 && list.every(isFavoritePath)
})

const trash = useGalleryTrash(images, () => currentFolder.value)
const trashCount = trash.count
const batchActionBusy = ref(false)
const batchBusy = computed(() => batchActionBusy.value || trash.busy.value)
let batchSeq = 0
let activeBatchReqId = ''
const compareOpen = ref(false)
const comparePaths = ref<[string, string]>(['', ''])
const quickLookOpen = ref(false)
const quickLookIndex = ref(0)
let isViewActive = true

async function loadFavoriteSet() {
  try {
    const bk: any = await getBackend()
    if (!bk?.getFavorites) return
    bk.getFavorites((json: string) => {
      try {
        const list = JSON.parse(json)
        if (!Array.isArray(list)) return
        const next = new Set<string>()
        for (const item of list) {
          if (typeof item === 'string' && item.trim()) next.add(imagePathKey(item))
        }
        favoriteKeys.value = next
      } catch {}
    })
  } catch {}
}

function toggleFavoriteSingle(path: string) {
  if (!path) return
  const key = imagePathKey(path)
  const next = new Set(favoriteKeys.value)
  if (next.has(key)) {
    next.delete(key)
    favoriteKeys.value = next
    requestAction('remove_favorite', { path })
  } else {
    next.add(key)
    favoriteKeys.value = next
    requestAction('add_favorite', { path })
  }
}

function onCardCheckboxClick(e: MouseEvent, path: string) {
  focusedPath.value = path
  selection.handleCheckboxClick(path, e)
}

function onCardClick(e: MouseEvent, path: string) {
  focusedPath.value = path
  if (selection.handleItemClick(path, e)) return
  void viewImage(path)
}

function openQuickLookFor(path: string) {
  const idx = displaySource.value.findIndex(item => isSameImagePath(item, path))
  if (idx < 0) return
  focusedPath.value = displaySource.value[idx]
  quickLookIndex.value = idx
  quickLookOpen.value = true
}

function closeQuickLook() {
  quickLookOpen.value = false
}

function deleteFromQuickLook(path: string) {
  if (!path) return
  if (!batchBusy.value) trash.trash([path])
}

function onQuickLookSendTo(payload: { target: QuickLookSendTarget; path: string }) {
  const { target, path } = payload
  if (!path) return
  if (target === 'editor') requestAction('send_to_editor', { path })
  else if (target === 'i2i') requestAction('send_to_i2i', { path })
  else if (target === 'prompt') requestAction('gallery_send_exif_to_t2i', { path })
  closeQuickLook()
}

function openBatchCompare() {
  const pair = selection.comparePair.value
  if (!pair) return
  comparePaths.value = pair
  compareOpen.value = true
}

function nextBatchRequestId(): string {
  activeBatchReqId = `gal-${++batchSeq}`
  return activeBatchReqId
}

function runBatchFavorite(add: boolean) {
  const paths = selection.selectedOrdered.value
  if (!paths.length || batchBusy.value) return
  batchActionBusy.value = true
  const sent = requestAction('gallery_batch_favorite' as ActionName, {
    paths,
    add,
    request_id: nextBatchRequestId(),
  } as any)
  if (!sent) batchActionBusy.value = false
}

function runBatchMove() {
  const paths = selection.selectedOrdered.value
  if (!paths.length || batchBusy.value) return
  batchActionBusy.value = true
  const sent = requestAction('gallery_batch_move' as ActionName, {
    paths,
    request_id: nextBatchRequestId(),
  } as any)
  if (!sent) batchActionBusy.value = false
}

function runBatchTrash() {
  if (!batchBusy.value) trash.trash(selection.selectedOrdered.value)
}

function applyImageRestoreResult(raw: unknown) {
  const path = trash.restore(raw)
  if (!path) return
  bumpMediaVersion(path)
  exifSearchState.invalidate(path)
  if (exifFiltered.value) void runExifSearch()
}

function applyGalleryBatchResult(raw: unknown) {
  let data: any = raw
  if (typeof raw === 'string') {
    try { data = JSON.parse(raw) } catch { return }
  }
  if (!data || typeof data !== 'object') return
  trash.accept(data)
  if (!data.request_id || data.request_id === activeBatchReqId) {
    batchActionBusy.value = false
  }
  if (data.action === 'gallery_batch_favorite') {
    if (Array.isArray(data.favorites)) {
      const next = new Set<string>()
      for (const item of data.favorites) {
        if (typeof item === 'string' && item.trim()) next.add(imagePathKey(item))
      }
      favoriteKeys.value = next
    }
    return
  }
  if (data.action === 'gallery_batch_move' && Array.isArray(data.moved) && data.moved.length) {
    const movedOld = data.moved.map((m: any) => String(m?.old || '')).filter(Boolean)
    const dropKeys = new Set(movedOld.map(imagePathKey))
    const remaining = images.value.filter(item => !dropKeys.has(imagePathKey(item)))
    if (remaining.length !== images.value.length) images.value = remaining
    for (const oldPath of movedOld) {
      exifSearchState.forget(listPathOf(oldPath))
      if (isSameImagePath(largeView.value?.path, oldPath)) closeLargeView()
      if (isSameImagePath(exifData.value?.path, oldPath)) exifData.value = null
    }
    selection.removePaths(movedOld)
    return
  }
  if (data.action === 'gallery_batch_trash' && Array.isArray(data.removed) && data.removed.length) {
    const removedList = data.removed.map((p: unknown) => String(p || '')).filter(Boolean)
    const dropKeys = new Set(removedList.map(imagePathKey))
    const remaining = images.value.filter(item => !dropKeys.has(imagePathKey(item)))
    if (remaining.length !== images.value.length) images.value = remaining
    for (const p of removedList) {
      exifSearchState.forget(listPathOf(p))
      if (isSameImagePath(largeView.value?.path, p)) closeLargeView()
      if (isSameImagePath(exifData.value?.path, p)) exifData.value = null
    }
    selection.removePaths(removedList)
  }
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false
  const el = target as HTMLElement
  const tag = String(el.tagName || '').toUpperCase()
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable === true
}

function onWorkspaceKeyDownCapture(e: KeyboardEvent) {
  if (!isViewActive || e.defaultPrevented || isImeComposing(e)) return
  if (e.ctrlKey || e.metaKey || e.altKey) return
  if (e.key !== ' ' && e.code !== 'Space') return
  if (quickLookOpen.value || compareOpen.value || largeView.value || appModalStack.isAnyOpen()) return
  const target = e.target as HTMLElement | null
  if (!target || isEditableElement(target)) return
  const tag = String(target.tagName || '').toUpperCase()
  if (tag === 'BUTTON' || tag === 'A' || tag === 'AUDIO' || tag === 'VIDEO') return
  if (target.classList.contains('gallery-card')) {
    const path = target.dataset.path
    if (!path) return
    e.preventDefault()
    e.stopPropagation()
    openQuickLookFor(path)
    return
  }
  if (target.getAttribute('role') === 'button' || target.closest('[role="button"], button, input, textarea, select')) return
  const candidate = selection.anchorPath.value || selection.selectedOrdered.value[0] || focusedPath.value
  if (candidate && displaySource.value.some(p => isSameImagePath(p, candidate))) {
    e.preventDefault()
    e.stopPropagation()
    openQuickLookFor(candidate)
  }
}

function onWindowKeyDown(e: KeyboardEvent) {
  if (!isViewActive || e.defaultPrevented || isImeComposing(e)) return
  if (quickLookOpen.value || compareOpen.value || largeView.value || appModalStack.isAnyOpen()) return
  if (isEditableElement(e.target)) return

  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'z') {
    if (!e.repeat && !batchBusy.value && trash.undo()) e.preventDefault()
    return
  }
  if (e.key === 'Escape' && selection.hasSelection.value) {
    e.preventDefault()
    selection.clear()
    return
  }
  if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'a' || e.key === 'A')) {
    if (displaySource.value.length > 0) {
      e.preventDefault()
      selection.selectAll()
    }
    return
  }
  if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key === ' ' || e.code === 'Space')) {
    const target = e.target as HTMLElement | null
    const tag = String(target?.tagName || '').toUpperCase()
    if (tag === 'BUTTON' || tag === 'A' || tag === 'AUDIO' || tag === 'VIDEO') return
    if (target?.getAttribute?.('role') === 'button' || target?.closest?.('[role="button"], button, input, textarea, select')) return
    const candidate = selection.anchorPath.value || selection.selectedOrdered.value[0] || focusedPath.value
    if (candidate && displaySource.value.some(p => isSameImagePath(p, candidate))) {
      e.preventDefault()
      openQuickLookFor(candidate)
    }
  }
}

const exifData = ref<ExifData | null>(null)
// sam-extra 카드 기능(Colorcraft·Anima SPEED) 값이 이미지에 있으면 그 카드로 가져온다(액션 sam_extra_import — 계획 X3c)
const importable = computed(() => importableFeatures(exifData.value?.parameters))
const importLabel = computed(() => importable.value.map(feature => IMPORT_LABELS[feature]).join('·'))
function importFromImage() { importSamExtra(importText(exifData.value?.parameters ?? {}, importable.value)) }
const largeView = ref<ExifData | null>(null)
/** 확대 뷰에서 프롬프트/네거티브를 고쳤는가 — 안 고쳤으면 저장하지 않는다 */
const exifDirty = ref(false)
const exifSaving = ref(false)
const exifDialog = ref<InstanceType<typeof UnsavedChangesDialog>>()
// 확대 뷰 세대 — 이미지를 열거나 닫으면 오른다. 늦게 온 EXIF 저장 응답이 다른 이미지(또는 다시 연 뷰)의
// 편집 표시·텍스트를 덮지 않게 한다(utils/exifSaveResponse).
let exifViewGen = 0
// Settings 와 같은 모듈 전역 ref(composables/uiPrefs) — 바꾸면 곧바로 반영된다. 예전엔 keep-alive 로
// 첫 방문 뒤 멈추지 않는 500ms setInterval 로 localStorage 를 폴링했다(감사 #145).
const showMetadata = galleryShowMetadata

// 파라미터 표시 — core 가 만든 params_line(WebUI 는 원문 꼬리 그대로, 따옴표 보존)
const largeViewParams = computed(() => largeView.value?.params_line || '')
const sidebarParams = computed(() => exifData.value?.params_line || '')
/** 'EXIF 저장' — PNG 의 A1111 parameters 만. ComfyUI 그래프는 읽기 전용. */
const canSaveExif = computed(() => !!largeView.value && isPng(largeView.value.path) && largeView.value.source === 'webui')

/** 목록에 있는 표기 그대로의 경로(검색 캐시 키) — 확대 뷰 경로와 '/'·대소문자가 달라도 찾는다 */
const listPathOf = (path: string) => images.value.find(item => isSameImagePath(item, path)) || path

async function editFilename() {
  const view = largeView.value
  if (!view) return
  const newName = window.prompt('파일 이름 변경:', view.filename)
  if (!newName || newName === view.filename) return
  const backend: any = await getBackend()
  if (!backend.renameFile) return
  const oldPath = view.path
  backend.renameFile(oldPath, newName, (json: string) => {
    let r: any = null
    try { r = JSON.parse(json) } catch { r = null }
    if (!r?.ok || !r.new_path) { toast('error', r?.error || '이름 변경 실패'); return }
    applyRename(oldPath, String(r.new_path))
    toast('success', `이름 변경: ${filenameOf(String(r.new_path))}`)
  })
}

/**
 * 백엔드가 돌려준 실제 새 경로(정리·확장자 보정 후)로 목록·검색 캐시·확대 뷰를 옮긴다.
 * 예전엔 입력한 원문만 제목에 쓰고 옛 경로를 그대로 들고 있어서, 이어서 누른 EXIF 저장과
 * I2I/인페인트/에디터 보내기가 '파일 없음'으로 실패했다.
 */
function applyRename(oldPath: string, newPath: string) {
  const listed = listPathOf(oldPath)
  const next = replaceMediaPath(images.value, oldPath, newPath)
  if (next) images.value = next
  // 새 이름에는 목록 버전이 없다 — 예전에 같은 이름이던(지운) 파일의 캐시된 카드 URL 과 겹치지 않게
  bumpMediaVersion(newPath)
  selection.renamePath(oldPath, newPath)
  exifSearchState.rename(listed, newPath)
  for (const view of [largeView.value, exifData.value]) {
    if (view && isSameImagePath(view.path, oldPath)) {
      view.path = newPath
      view.filename = filenameOf(newPath)
    }
  }
}

function onExifEdit(e: FocusEvent, field: 'prompt' | 'negative') {
  const view = largeView.value
  if (!view || view.source === 'comfyui') return
  const el = e.target as HTMLElement
  view[field] = el.innerText ?? el.textContent ?? ''
  exifDirty.value = (view.prompt || '') !== (exifData.value?.prompt || '')
    || (view.negative || '') !== (exifData.value?.negative || '')
}

function onExifEditEscape(e: KeyboardEvent) {
  const el = e.currentTarget as HTMLElement | null
  if (!el?.isContentEditable) return
  e.preventDefault()
  e.stopPropagation()
  el.blur()
}

async function saveExif(): Promise<boolean> {
  const view = largeView.value
  if (!view || !canSaveExif.value || exifSaving.value) return false
  if (!exifDirty.value) { toast('info', '바뀐 내용이 없습니다'); return true }
  const gen = exifViewGen
  const sent: ExifSaveRequest = {
    viewGen: gen, path: view.path, prompt: view.prompt || '', negative: view.negative || '',
  }
  exifSaving.value = true
  let timer: number | undefined
  try {
    const response = await new Promise<string>((resolve, reject) => {
      timer = window.setTimeout(() => reject(new Error('저장 응답을 확인하지 못했습니다. 파일을 확인해 주세요.')), 30000)
      getBackend().then((backend: any) => {
        if (gen !== exifViewGen || !backend?.saveImagePrompt) throw new Error('저장 기능을 사용할 수 없습니다.')
        backend.saveImagePrompt(sent.path, sent.prompt, sent.negative, resolve)
      }).catch(reject)
    })
    const r = JSON.parse(response)
    if (!r?.ok) throw new Error(r?.error || '저장 실패')
    exifSearchState.invalidate(listPathOf(sent.path))
    if (gen !== exifViewGen) return false
    const out = resolveExifSaveResponse({ sent, currentViewGen: exifViewGen, current: largeView.value, info: r.info })
    // The sidebar always represents the last write, even if the editor has a newer draft.
    if (out.view) largeView.value = out.view
    exifData.value = { ...(out.view || view), prompt: r.info?.prompt ?? sent.prompt, negative: r.info?.negative ?? sent.negative }
    if (out.dirty !== null) exifDirty.value = out.dirty
    toast('success', out.editedSince ? 'EXIF 저장 완료 · 추가 변경 사항이 있습니다' : 'EXIF 저장 완료')
    return !out.editedSince
  } catch (error) {
    if (gen === exifViewGen) toast('error', error instanceof Error ? error.message : '저장 실패')
    return false
  } finally {
    window.clearTimeout(timer)
    if (gen === exifViewGen) exifSaving.value = false
  }
}

async function canLeaveExif() {
  if (exifSaving.value) return false
  if (!exifDirty.value) return true
  const gen = exifViewGen
  const decision = await exifDialog.value?.ask(canSaveExif.value
    ? '편집한 프롬프트를 이 PNG 파일에 저장하고 계속할까요?'
    : '이 파일은 EXIF 저장을 지원하지 않습니다. 편집한 프롬프트를 버릴까요?', canSaveExif.value)
  if (gen !== exifViewGen) return false
  return decision === 'discard' || (decision === 'save' && await saveExif())
}

async function loadImages() {
  isLoading.value = true
  const folder = currentFolder.value
  const backend: any = await getBackend()
  // 결과는 galleryImagesReady(워커 스레드 스캔). 목 모드(개발 서버)엔 슬롯이 없어 로딩만 푼다.
  if (backend.requestGalleryImages) {
    backend.requestGalleryImages(folder)
  } else {
    isLoading.value = false
  }
}

/** `versions` — 목록과 같은 순서의 원본 서명(ui/vue_bridge._gallery_images_payload). */
function applyGalleryImages(folder: string, list: unknown, versions?: unknown) {
  if (folder !== currentFolder.value || !Array.isArray(list)) return
  recordListedMediaVersions(list, versions)
  images.value = list as string[]
  paging.keep(images.value.length)
  isLoading.value = false
}

async function closeLargeView() {
  if (!await canLeaveExif()) return
  exifViewGen++
  largeView.value = null
  exifDirty.value = false
  // 응답이 끝내 안 오면(웹 모드 연결 끊김) 다음 뷰의 저장 버튼이 잠긴 채 남았다
  exifSaving.value = false
  // metadata OFF면 사이드바도 닫기
  if (!showMetadata.value) exifData.value = null
}
useModalLayer({ isOpen: () => !!largeView.value, close: closeLargeView })

const openFolder = () => requestAction('gallery_open_folder')
const viewImage = async (path: string) => {
  if (largeView.value && !await canLeaveExif()) return
  exifViewGen++
  const gen = exifViewGen
  exifDirty.value = false
  exifSaving.value = false
  const basic: ExifData = {
    path,
    filename: filenameOf(path),
    mediaType: mediaLabel(path),
    size: '—',
  }
  if (!isImage(path)) {
    largeView.value = { ...basic }
    exifData.value = basic
    return
  }
  const backend: any = await getBackend()
  if (gen !== exifViewGen) return
  if (!backend.getImageExif) {
    largeView.value = { ...basic }
    exifData.value = basic
    return
  }
  backend.getImageExif(path, (json: string) => {
    if (gen !== exifViewGen) return
    try {
      const d = JSON.parse(json)
      // 경로는 목록의 표기를 유지한다(삭제·이름 변경·검색 캐시가 같은 키를 쓴다)
      const data = d?.error ? basic : { ...basic, ...d, path, filename: basic.filename, mediaType: basic.mediaType }
      largeView.value = { ...data }  // 확대 뷰에서만 편집
      exifData.value = data   // 사이드바 데이터 (showMetadata로 표시 여부 제어)
    } catch {
      largeView.value = { ...basic }
      exifData.value = basic
    }
  })
}

// 우클릭 메뉴 — 화면 밖 보정(composables/useContextMenu, Favorites·히스토리와 같은 규칙)
const { menu: ctxMenu, menuEl: ctxMenuEl, style: ctxMenuStyle, open: showMenu, hide: hideMenu } =
  useContextMenu({ width: 220, height: 380 })

function ctx(actionName: ActionName | 'gallery_load_exif') {
  const path = ctxMenu.value.path
  if (actionName === 'gallery_load_exif') viewImage(path)
  else if (actionName === 'delete_image') deleteFromQuickLook(path)
  else requestAction(actionName, { path })
  // 삭제는 여기서 목록을 건드리지 않는다 — 휴지통 이동이 실패해도 목록에서 먼저 사라지면
  // 파일은 남았는데 갤러리에서만 없어진다. imageDeleteResult 가 오면 뺀다.
  hideMenu()
}

/** 백엔드 삭제 결과 반영 — 실제로 파일이 없어졌을 때(removed)만 목록·검색·확대 뷰에서 뺀다. */
function applyImageDeleteResult(raw: unknown) {
  const result = parseImageDeleteResult(raw)
  if (!result) return
  trash.remember(raw)
  if (!result.removed) return
  const listed = listPathOf(result.path)
  const next = withoutImagePath(images.value, result.path)
  if (next) images.value = next   // EXIF 필터 결과는 현재 목록과의 교집합이라 함께 빠진다
  selection.removePaths([result.path])
  exifSearchState.forget(listed)
  if (isSameImagePath(largeView.value?.path, result.path)) largeView.value = null
  if (isSameImagePath(exifData.value?.path, result.path)) exifData.value = null
}
const quickAction = (name: ActionName, path: string) => requestAction(name, { path })
const ctxQuickLook = () => { const path = ctxMenu.value.path; hideMenu(); openQuickLookFor(path) }
const sendToCompare = (slot: string) => { requestAction('send_to_compare', { path: ctxMenu.value.path, slot }); hideMenu() }
const ctxAdetailer = () => { requestAction('run_adetailer_single', { path: ctxMenu.value.path, settings: { ad_model: 'face_yolov8n.pt', ad_confidence: 0.3, ad_denoise: 0.4 } }); hideMenu() }
/** 확대 뷰(편집한 프롬프트 포함)의 core 파싱 결과를 그대로 보낸다 — 백엔드가 raw 를 다시 쪼개지 않는다 */
const sendExifToT2I = () => {
  const data = largeView.value || exifData.value
  if (data && data.can_apply !== false) requestAction('gallery_send_exif_to_t2i', { path: data.path, metadata: data })
}
const action = <K extends ActionName>(name: K, payload?: ActionPayload<K>) => requestAction(name, payload)

// onBackendEvent disconnect 핸들 — unmount 시 정리
let _galleryFolderUnsub: (() => void) | null = null
let _galleryImagesUnsub: (() => void) | null = null
let _imageRestoreUnsub: (() => void) | null = null
let _imageDeleteUnsub: (() => void) | null = null
let _galleryBatchUnsub: (() => void) | null = null
let initialFolderLoaded = false

onMounted(async () => {
  isViewActive = true
  window.addEventListener('keydown', onWindowKeyDown)
  _galleryImagesUnsub = onBackendEvent('galleryImagesReady', (json: string) => {
    try {
      const payload = JSON.parse(json)
      applyGalleryImages(payload.folder || '', payload.files, payload.versions)
    } catch {}
  })
  // 삭제·일괄 결과는 await 전에 구독한다 — 늦게 붙으면 먼저 온 결과를 놓친다.
  _imageDeleteUnsub = onBackendEvent('imageDeleteResult', applyImageDeleteResult)
  _imageRestoreUnsub = onBackendEvent('imageRestoreResult', applyImageRestoreResult)
  _galleryBatchUnsub = onBackendEvent('galleryBatchResult' as BackendEvent, applyGalleryBatchResult)
  // 폴더가 바뀌면 옛 폴더의 검색 결과·선택을 남기지 않는다
  _galleryFolderUnsub = onBackendEvent('galleryFolderLoaded', (f: string) => {
    currentFolder.value = f
    selection.clear()
    closeQuickLook()
    compareOpen.value = false
    clearExifSearch()
    paging.reset()
    loadImages()
  })
  void loadFavoriteSet()
  // 마지막 폴더 경로 로드 후 이미지 로드
  const bk: any = await getBackend()
  if (bk.getLastGalleryFolder) {
    bk.getLastGalleryFolder((f: string) => {
      if (f) currentFolder.value = f
      initialFolderLoaded = true
      loadImages()  // 경로 설정 후 로드
    })
  } else {
    initialFolderLoaded = true
    loadImages()
  }
})
// keep-alive 재진입마다 새로 읽는다 — 최초 마운트 직후의 중복 호출은 initialFolderLoaded 로 방지
onActivated(() => {
  isViewActive = true
  if (initialFolderLoaded) loadImages()
  if (initialFolderLoaded) void loadFavoriteSet()
  fillViewport()
})
onDeactivated(() => {
  paging.reset()
  isViewActive = false
  closeQuickLook()
  compareOpen.value = false
})
onUnmounted(() => {
  exifViewGen++
  isViewActive = false
  window.removeEventListener('keydown', onWindowKeyDown)
  if (_galleryFolderUnsub) _galleryFolderUnsub()
  if (_galleryImagesUnsub) _galleryImagesUnsub()
  if (_imageDeleteUnsub) _imageDeleteUnsub()
  if (_imageRestoreUnsub) _imageRestoreUnsub()
  if (_galleryBatchUnsub) _galleryBatchUnsub()
  searchTexts.dispose()
})
</script>

<style scoped>

.folder-info .path { max-width: 380px; }

/* 카드 안 이미지·영상·오디오·종류 배지는 galleryShared.css (즐겨찾기와 공용) */

.exif-close {
  position: absolute;
  top: 16px;
  left: -18px;
  width: 36px;
  height: 36px;
  background: var(--bg-card);
  border: 1px solid var(--border-strong);
  border-radius: 50%;
  color: var(--text-primary);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  box-shadow: 0 4px 14px color-mix(in srgb, black 22%, transparent);
  transition: background 140ms ease, border-color 140ms ease, color 140ms ease;
}
.exif-close:hover {
  background: var(--bg-button-hover);
  border-color: var(--accent);
  color: var(--accent);
}

.exif-preview {
  width: 100%;
  aspect-ratio: 1;
  overflow: hidden;
  position: relative;
  cursor: pointer;
  border-bottom: 1px solid var(--border);
  background: var(--bg-primary);
}
.exif-preview img, .exif-preview video { width: 100%; height: 100%; object-fit: contain; background: var(--bg-primary); }
.sidebar-audio-preview { width: 100%; height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 20px; background: var(--bg-primary); color: var(--accent); font-size: 42px; }
.sidebar-audio-preview audio { width: 85%; }

.meta-card {
  background: color-mix(in srgb, var(--bg-card) 86%, transparent);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 4px 12px;
}
.meta-card .meta-row:last-child { border-bottom: none; }
.meta-row p { font-size: var(--fs-meta); font-weight: var(--fw-bold); color: var(--text-primary); text-align: right; min-width: 0; overflow-wrap: anywhere; }
.meta-row.path-row { align-items: flex-start; }
.meta-row.path-row p { max-width: 240px; word-break: break-all; text-align: right; font-size: var(--fs-label); font-weight: var(--fw-medium); color: var(--text-secondary); }

.meta-block {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  background: color-mix(in srgb, var(--bg-card) 82%, transparent);
  border: 1px solid var(--border);
  border-radius: 10px;
}
.meta-block label { font-size: var(--fs-label); font-weight: var(--fw-bold); color: var(--accent); margin: 0; }
.meta-block label.danger { color: var(--state-alert-fg); }
.code-box {
  background: var(--bg-input);
  border: 1px solid var(--border);
  padding: 10px 12px;
  border-radius: 8px;
  font-family: var(--font-mono);
  font-size: var(--fs-meta);
  line-height: 1.65;
  color: var(--text-primary);
  word-break: normal;
  overflow-wrap: break-word;
  max-height: 280px;
  overflow-y: auto;
}

.params-grid {
  background: var(--bg-input);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 8px 12px;
}
.param-line {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding: 5px 0;
  font-size: var(--fs-label);
  line-height: 1.45;
  color: var(--text-primary);
  border-bottom: 1px solid var(--rule);
  font-family: var(--font-mono);
}
.param-line:last-child { border-bottom: none; }
.sx-import-btn {
  height: 26px;
  padding: 0 10px;
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
  border-radius: 6px;
  cursor: pointer;
  font-family: inherit;
  white-space: nowrap;
  background: var(--bg-button);
  border: 1px dashed var(--border-strong);
  color: var(--text-secondary);
  transition: background 140ms ease, border-color 140ms ease, color 140ms ease;
}
.sx-import-btn:hover { background: var(--bg-button-hover); border-color: var(--accent); color: var(--accent); }
.pl { font-size: var(--fs-label); font-weight: var(--fw-bold); color: var(--accent); letter-spacing: 0; min-width: 48px; flex-shrink: 0; }

.mini-action {
  flex: 1;
  height: 36px;
  background: var(--bg-button);
  border: 1px solid var(--border);
  border-radius: 8px;
  color: var(--text-secondary);
  font-size: var(--fs-meta);
  font-weight: var(--fw-bold);
  white-space: nowrap;
  cursor: pointer;
  transition: background 140ms ease, border-color 140ms ease, color 140ms ease;
}
.mini-action:hover {
  background: var(--bg-button-hover);
  border-color: var(--edge);
  color: var(--text-primary);
}

.ctx-item.delete { color: var(--state-alert-fg); }
.ctx-item.delete:hover {
  background: color-mix(in srgb, var(--state-alert-fg) 12%, transparent);
  color: var(--state-alert-fg);
}

/* 보조 저장 버튼: 프롬프트 사용(--accent-fill) 주 CTA 와 시선 경쟁하지 않게 상태 틴트 톤으로 정리 */
.lv-btn.save {
  background: color-mix(in srgb, var(--state-ok-fg) 14%, transparent);
  border: 1px solid color-mix(in srgb, var(--state-ok-fg) 46%, transparent);
  color: var(--state-ok-fg);
}
.lv-btn.save:hover:not(:disabled) {
  background: var(--state-ok);
  border-color: var(--state-ok);
  color: white;
}

.large-img-area img, .large-img-area video { max-width: 100%; max-height: 100%; object-fit: contain; border-radius: 6px; }
.large-img-area audio { width: min(620px, 90%); }

.code-box.editable { cursor: text; border: 1px solid var(--border-strong); }
.code-box.editable:focus { border-color: var(--accent); box-shadow: 0 0 0 2px var(--accent-dim); outline: none; }

.spinner { width: 32px; height: 32px; border: 3px solid var(--rule); border-top-color: var(--accent); border-radius: 50%; animation: spin 0.7s linear infinite; margin: 0 auto 10px; }
@keyframes spin { to { transform: rotate(360deg); } }

</style>
