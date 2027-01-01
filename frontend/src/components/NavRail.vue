<template>
  <nav
    class="nav-rail"
    :class="{ collapsed, 'workspace-arc': isWorkspaceArc && !collapsed, 'is-collapse-animating': collapseAnimating,
      'has-work-map': isWorkspaceArc && !!menuSkin && !collapsed, 'from-hub': entering, 'linked-hub': !!departure }"
    :data-rail-mode="isWorkspaceArc ? 'workspace' : 'global'"
    aria-label="탭 내비게이션"
  >
    <!-- ══ STATE 2: 모델 작업공간 — 좌측 상하 관통 대곡선 아크 작업 레일 ══ -->
    <template v-if="isWorkspaceArc && !collapsed">
      <svg v-if="!menuSkin" ref="arcSvgRef" class="rail-grand-arc" viewBox="0 0 244 820" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <radialGradient id="urArcActiveGlow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" class="arc-glow-start" />
            <stop offset="100%" class="arc-glow-end" />
          </radialGradient>
        </defs>
        <path :d="GRAND_ARC_PATH" fill="none" class="arc-ribbon" stroke-width="18" />
        <path :d="GRAND_ARC_INNER_PATH" fill="none" class="arc-inner-stroke" stroke-width="0.95" stroke-dasharray="3 6" />
        <path :d="GRAND_ARC_PATH" fill="none" class="arc-primary-stroke" stroke-width="1.5" />
        <circle :cx="activeArcPoint.x" :cy="activeArcPoint.y" r="38" fill="url(#urArcActiveGlow)" />
        <g v-if="activeSurface === 'botanical'" class="arc-vine-leaves" stroke-width="0.95" :transform="`translate(${ARC_SHIFT_X} 0)`">
          <path d="M22,78 C12,72 12,60 24,62 C27,68 26,74 22,78 Z" />
          <path d="M50,318 C40,312 40,300 52,303 C54,309 53,315 50,318 Z" />
          <path d="M38,592 C28,588 28,576 40,578 C43,584 42,590 38,592 Z" />
        </g>
      </svg>

      <div class="arc-header">
        <button
          type="button"
          class="back-hub-btn"
          aria-label="모델 허브 및 갤러리로 나가기"
          @click="goHub"
        >
          <Icon name="chevron-left" size="14" />
          <span>허브 · 갤러리</span>
        </button>
        <button
          type="button"
          class="active-model-chip"
          :title="`현재 모델: ${workspaceChipLabel} (클릭해 모델 변경)`"
          @click="goHub"
        >
          {{ workspaceChipLabel }}
        </button>
      </div>

      <WorkspaceMenu v-if="menuSkin" :key="menuSkin + ':' + userOrder.join('|')" :skin="menuSkin"
        :current="currentTab" :entries="arcEntries" :tools="toolTabs" :badge="badgeText"
        :motion-enabled="themeState.uiMotionEnabled && themeState.menuOptions.motion"
        :speed="themeState.menuOptions.speed" :show-names="menuNames(themeState.menuOptions, menuSkin)"
        :summit-flag="themeState.menuOptions.summitFlag" :entering="entering" :departure="departure"
        :paused="paused" @select="selectWorkspace" />
      <div v-else ref="arcListRef" class="arc-list" role="list" aria-label="모델 작업 선택지"
        :style="{ '--arc-x-max': `${arcPeakPx}px` }" @scroll.passive="scheduleArcMeasure">
        <div
          v-for="(entry, idx) in arcEntries"
          :key="entry.key"
          class="arc-slot"
          :class="{ 'current-slot': entry.active }"
          role="listitem"
          :data-arc-key="entry.key"
          :style="{ '--arc-x': `${entry.leftPx}px`, '--arc-wrap': `${entry.wrapPx}px` }"
        >
          <button
            type="button"
            class="arc-item"
            :class="{ active: entry.active }"
            :aria-current="entry.active ? 'page' : undefined"
            :aria-label="`${entry.code} ${entry.subtitle}`"
            @click="onArcEntryClick(entry)"
          >
            <span class="arc-node">
              <span class="arc-halo" aria-hidden="true"></span>
              <!-- 테마 시그니처 32px 활성 링 -->
              <svg v-if="activeSurface === 'cosmos'" class="arc-reticle" viewBox="0 0 24 24" fill="none" stroke-width="1.3" aria-hidden="true">
                <circle cx="12" cy="12" r="7.6" />
                <line x1="12" y1="1.4" x2="12" y2="5.4" />
                <line x1="12" y1="18.6" x2="12" y2="22.6" />
                <line x1="1.4" y1="12" x2="5.4" y2="12" />
                <line x1="18.6" y1="12" x2="22.6" y2="12" />
              </svg>
              <svg v-else-if="activeSurface === 'botanical'" class="arc-reticle" viewBox="0 0 24 24" fill="none" stroke-width="1.3" aria-hidden="true">
                <circle cx="12" cy="12" r="7.6" stroke-dasharray="14 4" />
                <path d="M16,5 C19,5 21,7 20,10 C17,10 15,8 16,5 Z" class="arc-reticle-fill" />
              </svg>
              <svg v-else-if="activeSurface === 'washi'" class="arc-reticle" viewBox="0 0 24 24" fill="none" stroke-width="1.4" aria-hidden="true">
                <path d="M12,4.2 A7.8,7.8 0 1,1 6.4,6.8" stroke-linecap="round" />
              </svg>
              <svg v-else class="arc-reticle" viewBox="0 0 24 24" fill="none" stroke-width="1.3" aria-hidden="true">
                <circle cx="12" cy="12" r="7.5" />
                <circle cx="12" cy="12" r="10.2" stroke-opacity="0.38" />
              </svg>
              <span class="arc-dot"></span>
            </span>
            <span class="arc-tick" aria-hidden="true"></span>
            <span class="arc-pill">
              <strong class="arc-code">{{ entry.code }}</strong>
              <small class="arc-sub">{{ entry.subtitle }}</small>
            </span>
          </button>

          <!-- 활성 탭의 하위 모드 칩 (T2I 프롬프트·파라미터 / I2I / Batch / Creator) -->
          <div
            v-if="entry.tab && currentTab === entry.tab.name && drawerFor(entry.tab).length"
            class="arc-sub-drawer arc-branches"
            role="group" :aria-label="entry.code + ' 하위 메뉴'"
          >
            <button
              v-for="section in drawerFor(entry.tab)"
              :key="section.id"
              type="button"
              class="arc-sub-btn"
              :class="{ open: isSectionOpen(section) }" :data-scope="section.scope"
              :aria-pressed="isSectionOpen(section)"
              :aria-current="isSectionOpen(section) ? 'true' : undefined"
              @click="goSection(section)"
            >
              <Icon :name="section.icon" size="14" />
              <span>{{ section.label }}</span>
              <span v-if="badgeText(section)" class="arc-sub-badge">{{ badgeText(section) }}</span>
            </button>
          </div>

          <!-- 도구 묶음 (이벤트 · 검색 · XYZ) 확장 칩 -->
          <div v-else-if="entry.isTools && (toolsExpanded || entry.active)" class="arc-sub-drawer arc-branches" role="group" aria-label="도구">
            <button
              v-for="toolTab in toolTabs"
              :key="toolTab.name"
              type="button"
              class="arc-sub-btn"
              :class="{ open: currentTab === toolTab.name }"
              :aria-current="currentTab === toolTab.name ? 'page' : undefined"
              @click="switchTo(toolTab)"
            >
              <Icon :name="toolTab.icon" size="14" />
              <span>{{ toolTab.title }}</span>
            </button>
          </div>
        </div>
      </div>

      <div class="rail-foot arc-foot">
        <MenuControls v-if="menuSkin" compact :paused="paused" />
        <button
          type="button"
          class="rail-toggle"
          title="레일 접기"
          aria-label="레일 접기"
          :aria-expanded="!collapsed"
          @click="toggleCollapsed"
        >
          <Icon name="chevron-left" size="16" />
        </button>
      </div>
    </template>

    <!-- ══ STATE 1: 바깥 화면 (모델 허브 · 갤러리 · 즐겨찾기 · 채팅 · 설정) 및 접힘 모드 ══ -->
    <template v-else>
      <div class="brand">
        <span class="brand-mark" aria-hidden="true"></span>
        <span v-if="!collapsed" class="brand-name">AI STUDIO PRO</span>
      </div>

      <button
        type="button"
        class="nav hub-link"
        :class="{ on: currentTab === 'hub' }"
        :aria-current="currentTab === 'hub' ? 'page' : undefined"
        :aria-label="'모델 허브 · ' + FAMILY_INFO[activeFamily].label"
        @click="goHub"
        @pointerenter="showTip('모델 허브 · ' + FAMILY_INFO[activeFamily].label, $event)"
        @pointerleave="hideTip"
      >
        <span class="ico"><Icon name="grid" size="17" /></span>
        <span v-if="!collapsed" class="t">모델 허브</span>
        <span v-if="!collapsed" class="family-pill">{{ activeFamily === 'sdxl' ? 'SDXL' : FAMILY_INFO[activeFamily].label }}</span>
      </button>

      <div class="rail-scroll">
        <template v-for="group in visibleGroups" :key="group.id">
          <div v-if="collapsed" class="grp-rule" aria-hidden="true"></div>
          <div v-else class="grp">{{ group.label }}</div>

          <template v-for="tab in group.tabs" :key="tab.name">
            <button
              type="button"
              class="nav"
              :class="{ on: currentTab === tab.name }"
              :aria-current="currentTab === tab.name ? 'page' : undefined"
              :aria-label="tab.title"
              @click="switchTo(tab)"
              @pointerenter="showTip(tab.title, $event)"
              @pointerleave="hideTip"
              @focus="showTip(tab.title, $event)"
              @blur="hideTip"
            >
              <span class="ico"><Icon :name="tab.icon" size="17" /></span>
              <span v-if="!collapsed" class="t">{{ tab.title }}</span>
            </button>

            <Transition name="drawer">
              <div v-if="currentTab === tab.name && drawerFor(tab).length" class="drawer">
                <div class="drawer-in">
                  <button
                    v-for="section in drawerFor(tab)"
                    :key="section.id"
                    type="button"
                    class="sub"
                    :class="{ open: isSectionOpen(section) }"
                    :aria-current="isSectionOpen(section) ? 'true' : undefined"
                    :aria-label="section.label"
                    @click="goSection(section)"
                    @pointerenter="showTip(section.label, $event)"
                    @pointerleave="hideTip"
                    @focus="showTip(section.label, $event)"
                    @blur="hideTip"
                  >
                    <span class="ico"><Icon :name="section.icon" size="15" /></span>
                    <span v-if="!collapsed" class="t">{{ section.label }}</span>
                    <span v-if="!collapsed && badgeText(section)" class="n">{{ badgeText(section) }}</span>
                  </button>
                </div>
              </div>
            </Transition>
          </template>
        </template>
      </div>

      <div class="rail-foot">
        <button
          type="button"
          class="rail-toggle"
          :aria-label="collapsed ? '레일 펼치기' : '레일 접기'"
          :aria-expanded="!collapsed"
          @click="toggleCollapsed"
          @pointerenter="showTip(collapsed ? '레일 펼치기' : '레일 접기', $event)"
          @pointerleave="hideTip"
        >
          <Icon :name="collapsed ? 'chevron-right' : 'chevron-left'" size="16" />
        </button>
      </div>
    </template>
  </nav>

  <!-- 접힌 상태의 이름표. 레일은 세로 스크롤을 하므로 안에 두면 잘린다 — EditorToolbar 와 같은 방식. -->
  <Teleport to="body">
    <div v-if="tip" class="nr-tip" :style="{ top: tip.top + 'px', left: tip.left + 'px' }">{{ tip.label }}</div>
  </Teleport>
</template>

<script setup lang="ts">
/**
 * 2단계 컨텍스트 세로 탭 레일.
 *
 * 1) 바깥 화면(`hub` · `gallery` · `fav` · `png` · `chat` · `settings` · `web` · `backend`):
 *    모델 허브 + 라이브러리 + 채팅 + 시스템만 단정하게 보여 첫 화면의 과밀을 없앤다.
 * 2) 작업공간(`t2i` · `i2i` · `inpaint` · `editor` · `batch` · `creator` · `event` · `search` · `xyz`):
 *    좌측 상하를 꽉 채워 관통하는 대곡선 아크 레일로 변신하며, `← 허브 · 갤러리`로 언제든 바깥 메뉴로 복귀한다.
 */
import { ref, shallowRef, computed, watch, onMounted, onUnmounted } from 'vue'
import { takeDeparture, type HubDeparture } from './workspace/menu/hubDeparture'
import WorkspaceMenu from './workspace/menu/WorkspaceMenu.vue'
import MenuControls from './workspace/menu/MenuControls.vue'
import { menuNames } from '../theme/menuOptions'
import { isArtworkSurface } from '../theme/artworkAssets'
import { useRouter, useRoute } from 'vue-router'
import { FAMILY_INFO, useWorkspaceFamily } from '../composables/useWorkspaceFamily'
import { routes } from '../router.js'
import { requestAction, state } from '../stores/widgetStore.js'
import { sectionsFor, type NavSection } from '../utils/navSections'
import { viewMode, setViewMode } from '../composables/useViewMode'
import { getSurfaceForPreset, getThemeState, subscribeTheme, type ThemeState } from '../theme/applyTheme'
import { approxTokens } from '../utils/promptTokens'
import {
  ARC_NODE_TS, ARC_SHIFT_X, ARC_Y0, ARC_Y2, ESTIMATED_ARC_PEAK_OFFSET, GRAND_ARC_INNER_PATH, GRAND_ARC_PATH,
  arcNodeOffset, arcPeakOffset, estimatedArcOffset, nextArcWrapBounds, quadArcX, roundPx, screenToArcView,
} from './navRailArc'

interface RailTab {
  /** route name, 또는 네이티브 탭 id */
  name: string
  title: string
  /** 네이티브 탭은 라우트가 없다 */
  path?: string
  native?: boolean
  icon: string
}

/**
 * 아이콘 이름은 `icons/index.ts` 에 **있는 것만** 쓴다.
 * 없는 이름은 예외 없이 빈 <svg> 로 렌더돼 버튼이 통째로 비어 보인다.
 * (tests/test_nav_rail_contract.py 가 정적으로 잡는다.)
 */
const ICON_BY_TAB: Record<string, string> = {
  t2i: 'type', i2i: 'image', inpaint: 'brush', event: 'sparkles',
  search: 'search', xyz: 'grid', creator: 'cards', chat: 'message',
  editor: 'pencil', batch: 'layers',
  gallery: 'folder', fav: 'star', png: 'info', lora: 'layers',
  settings: 'settings', web: 'globe', backend: 'cpu',
}
const FALLBACK_ICON = 'square'

const NATIVE_TABS: RailTab[] = [
  { name: 'web', title: 'Web', native: true, icon: ICON_BY_TAB.web },
  { name: 'backend', title: 'Backend', native: true, icon: ICON_BY_TAB.backend },
]

/**
 * 전체 탭 묶음 정의(계약 단일 출처).
 * 바깥 화면에서는 라이브러리·채팅·시스템을, 작업공간에서는 곡선 아크 작업 목록을 노출한다.
 */
const GROUPS: { id: string; label: string; names: string[] }[] = [
  { id: 'make', label: '생성', names: ['t2i', 'i2i', 'inpaint', 'event', 'search', 'xyz', 'creator', 'chat'] },
  { id: 'edit', label: '편집', names: ['editor', 'batch'] },
  { id: 'lib', label: '라이브러리', names: ['gallery', 'fav', 'png', 'lora'] },
  { id: 'sys', label: '시스템', names: ['settings', 'web', 'backend'] },
]
const GROUPED_NAMES = new Set(GROUPS.flatMap((g) => g.names))

/** 작업공간 아크 레일로 전환되는 모델 작업 라우트 집합. */
const WORKSPACE_TAB_NAMES = new Set(['t2i', 'i2i', 'inpaint', 'editor', 'batch', 'creator', 'event', 'search', 'xyz'])
const TOOL_TAB_NAMES = ['event', 'search', 'xyz'] as const

const props = defineProps<{ paused?: boolean }>()
const router = useRouter()
const route = useRoute()
const { activeFamily } = useWorkspaceFamily()

const themeState = ref<ThemeState>(getThemeState())
const activeSurface = computed(() => getSurfaceForPreset(themeState.value.preset))
let unsubTheme: (() => void) | null = null

const allTabs: RailTab[] = [
  ...routes.map((r: any) => ({
    name: r.name as string,
    title: (r.meta?.title || r.name) as string,
    path: r.path as string,
    icon: ICON_BY_TAB[r.name] || FALLBACK_ICON,
  })),
  ...NATIVE_TABS,
]
const tabByName = new Map(allTabs.map((t) => [t.name, t]))

const currentTab = ref<string>(String(route.name || 't2i'))
watch(route, (r) => { currentTab.value = String(r.name || '') })

const isWorkspaceArc = computed(() => WORKSPACE_TAB_NAMES.has(currentTab.value)
  || (currentTab.value === 'lora' && route.query.view === 'studio' && !narrow.value))
const toolsExpanded = ref(false)
const listHeight = ref(0)

const workspaceChipLabel = computed(() => {
  if (currentTab.value === 'creator') return 'CREATOR'
  return activeFamily.value === 'sdxl' ? 'SDXL' : FAMILY_INFO[activeFamily.value].label
})

// ── 좌측 상하 관통 대곡선 아크 기하 (순수 계산은 navRailArc.ts) ─────────────────
// 노드 가로 위치는 실제로 놓인 y 에서 곡선 x 를 풀어 정한다(실측 전엔 설계 t 로 어림).
const arcSvgRef = ref<SVGSVGElement | null>(null)
const arcListRef = ref<HTMLElement | null>(null)
const measuredArcX = ref<Record<string, number>>({})
const measuredActivePoint = ref<{ x: number; y: number } | null>(null)
/** 곡선 최댓값 자리의 이동량 — 하위 칩 줄바꿈 폭에 쓴다(노드 위치와 무관해야 순환이 안 생긴다). */
const measuredArcPeak = ref<number | null>(null)
const arcPeakPx = computed(() => measuredArcPeak.value ?? roundPx(ESTIMATED_ARC_PEAK_OFFSET))
/**
 * 슬롯별 칩 줄바꿈 상한(--arc-wrap). 아직 없으면 곡선 최댓값으로 줄인다(항상 클립 안).
 * nextArcWrapBounds 로 커지기만 하므로 칩 줄 수 ↔ 노드 위치 순환이 생기지 않는다.
 * 레이아웃을 바꾸는 값이라 ResizeObserver 콜백·스크롤에서는 바로 쓰지 않고 다음 프레임에 적용한다
 * (콜백 안에서 슬롯 크기를 바꾸면 'ResizeObserver loop' 경고가 난다). 항목 구성이 바뀐 직후의 첫 측정
 * (watch flush:'post' — 렌더 뒤·페인트 전)만 바로 적용해 첫 프레임부터 새 상한으로 그린다.
 */
const arcWrapBounds = ref<Record<string, number>>({})
let arcWrapSizeKey = ''
let pendingArcWrap: Record<string, number> | null = null
let arcWrapFrame = 0

interface ArcEntry {
  key: string
  code: string
  subtitle: string
  tab?: RailTab
  isTools?: boolean
  active: boolean
  leftPx: number
  /** 칩 줄바꿈에 쓰는 이동량 상한(px) — 노드 실측 이동량(leftPx)과 따로 움직인다. */
  wrapPx: number
  t: number
}

const userOrder = ref<string[]>(readUserOrder())
function tabRank(tab?: RailTab): number {
  const rank = tab ? userOrder.value.indexOf(tab.title) : -1
  return rank < 0 ? Number.MAX_SAFE_INTEGER : rank
}
const toolTabs = computed<RailTab[]>(() =>
  TOOL_TAB_NAMES.map((n) => tabByName.get(n)).filter((t): t is RailTab => Boolean(t))
    .sort((a, b) => tabRank(a) - tabRank(b)),
)
// Keep the same order when Ctrl+Tab crosses the hub/workspace boundary.
// If a future mode has no illustrated position, the list still exposes it.
const menuSkin = computed(() => {
  const surface = activeSurface.value
  return themeState.value.menuEnabled && isArtworkSurface(surface)
    && sectionsFor('batch').length === 5 && sectionsFor('t2i').length === 2 && toolTabs.value.length === 3 ? surface : null
})

const arcEntries = computed<ArcEntry[]>(() => {
  const defs: Array<{ key: string; code: string; subtitle: string; tabName?: string; isTools?: boolean }> = [
    { key: 't2i', code: 'T2I', subtitle: '텍스트 · 히스토리', tabName: 't2i' },
    { key: 'i2i', code: 'I2I', subtitle: '이미지 변환', tabName: 'i2i' },
    { key: 'inpaint', code: 'INPAINT', subtitle: '부분 수정', tabName: 'inpaint' },
    { key: 'editor', code: 'EDITOR', subtitle: '에디터', tabName: 'editor' },
    { key: 'batch', code: 'BATCH', subtitle: '일괄 처리', tabName: 'batch' },
    { key: 'creator', code: 'CREATOR', subtitle: '영상 · 코믹', tabName: 'creator' },
    { key: 'tools', code: 'TOOLS', subtitle: '이벤트 · 검색 · XYZ', isTools: true },
  ]
  // Keep the tools together at the first tool position. Append unsaved groups
  // in Settings order for illustrated menus, or their original arc order.
  const rank = (key: string) => {
    const tab = key === 'tools' ? toolTabs.value[0] : tabByName.get(key)
    const saved = tabRank(tab)
    if (saved !== Number.MAX_SAFE_INTEGER || !tab || !menuSkin.value) return saved
    return userOrder.value.length + allTabs.indexOf(tab)
  }
  defs.sort((a, b) => rank(a.key) - rank(b.key))
  return defs.map((def, idx) => {
    const t = ARC_NODE_TS[idx] ?? 0.5
    const tab = def.tabName ? tabByName.get(def.tabName) : undefined
    const active = def.isTools
      ? TOOL_TAB_NAMES.includes(currentTab.value as (typeof TOOL_TAB_NAMES)[number])
      : currentTab.value === def.tabName
    return {
      key: def.key,
      code: def.code,
      subtitle: def.subtitle,
      tab,
      isTools: def.isTools,
      active,
      leftPx: measuredArcX.value[def.key] ?? roundPx(estimatedArcOffset(t)),
      wrapPx: arcWrapBounds.value[def.key] ?? arcPeakPx.value,
      t,
    }
  })
})

const activeArcPoint = computed(() => {
  if (measuredActivePoint.value) return measuredActivePoint.value
  const found = arcEntries.value.find((e) => e.active) || arcEntries.value[0]
  const t = found?.t ?? ARC_NODE_TS[0]
  return {
    x: roundPx(quadArcX(t)),
    y: roundPx(ARC_Y0 + t * (ARC_Y2 - ARC_Y0)),
  }
})

/** 레이아웃이 끝난 뒤 각 노드의 실제 y 로 곡선 x 를 구한다 — ResizeObserver/스크롤에서 프레임당 한 번. */
function measureArc(applyWrapNow = false) {
  const list = arcListRef.value
  const svg = arcSvgRef.value
  const rail = svg?.parentElement
  if (!list || !svg || !rail || typeof list.getBoundingClientRect !== 'function') return
  // 곡선 SVG 는 레일의 padding box 를 inset:0 으로 덮는다. SVG 자신의 rect 는 등장 애니메이션
  // (translate)이 섞이므로 변형 없는 레일 상자에서 같은 사각형을 만든다.
  const railRect = rail.getBoundingClientRect()
  // DOMRects include root CSS zoom, client sizes, padding and offsets do not.
  // Keep the SVG and the list in the same local (unzoomed) coordinate space.
  const scale = rail.offsetWidth && railRect.width ? railRect.width / rail.offsetWidth : 1
  const svgRect = {
    left: rail.clientLeft,
    top: rail.clientTop,
    width: rail.clientWidth,
    height: rail.clientHeight,
  }
  if (!svgRect.width || !svgRect.height) return
  // Don't resize children in a ResizeObserver delivery. User scrolling never
  // updates listHeight, so a manual scroll isn't pulled back to the active row.
  if (applyWrapNow) listHeight.value = list.clientHeight
  else if (listHeight.value !== list.clientHeight && !heightFrame) {
    heightFrame = requestAnimationFrame(() => {
      heightFrame = 0
      listHeight.value = list.clientHeight
    })
  }
  const listRect = list.getBoundingClientRect()
  const cs = window.getComputedStyle(list)
  const clipLeft = (listRect.left - railRect.left) / scale + (parseFloat(cs.borderLeftWidth) || 0)
  const contentLeft = clipLeft + (parseFloat(cs.paddingLeft) || 0)
  const peak = roundPx(arcPeakOffset(svgRect, contentLeft))
  if (peak !== measuredArcPeak.value) measuredArcPeak.value = peak
  const next: Record<string, number> = {}
  let active: { x: number; y: number } | null = null
  list.querySelectorAll<HTMLElement>('.arc-slot').forEach((slot) => {
    const key = slot.dataset.arcKey
    const node = slot.querySelector<HTMLElement>('.arc-node')
    if (!key || !node) return
    const nr = node.getBoundingClientRect()
    const cy = (nr.top + nr.height / 2 - railRect.top) / scale
    const offset = roundPx(arcNodeOffset(cy, svgRect, contentLeft, clipLeft))
    next[key] = offset
    if (slot.querySelector('.arc-item.active')) {
      const p = screenToArcView(contentLeft + offset, cy, svgRect)
      active = { x: roundPx(p.x), y: roundPx(p.y) }
    }
  })
  const prev = measuredArcX.value
  const keys = Object.keys(next)
  if (keys.length !== Object.keys(prev).length || keys.some((k) => prev[k] !== next[k])) measuredArcX.value = next
  const a = active as { x: number; y: number } | null
  const pa = measuredActivePoint.value
  if (!a || !pa || a.x !== pa.x || a.y !== pa.y) measuredActivePoint.value = a

  // 칩 줄바꿈 상한 — 레일 크기가 그대로면 이어서(커지기만), 바뀌었으면 새로 시작한다.
  const sizeKey = `${roundPx(svgRect.width)}x${roundPx(svgRect.height)}|${roundPx(contentLeft - svgRect.left)}`
  const base = sizeKey === arcWrapSizeKey ? (pendingArcWrap ?? arcWrapBounds.value) : {}
  arcWrapSizeKey = sizeKey
  const wrap = nextArcWrapBounds(base, next, peak)
  if (applyWrapNow) {
    cancelArcWrapFrame()
    if (!sameNumbers(wrap, arcWrapBounds.value)) arcWrapBounds.value = wrap
  } else if (!sameNumbers(wrap, pendingArcWrap ?? arcWrapBounds.value)) {
    queueArcWrap(wrap)
  }
}

function sameNumbers(a: Record<string, number>, b: Record<string, number>): boolean {
  const ka = Object.keys(a)
  return ka.length === Object.keys(b).length && ka.every((k) => a[k] === b[k])
}

function queueArcWrap(wrap: Record<string, number>) {
  pendingArcWrap = wrap
  if (typeof requestAnimationFrame !== 'function') { arcWrapBounds.value = wrap; pendingArcWrap = null; return }
  if (arcWrapFrame) return
  arcWrapFrame = requestAnimationFrame(() => {
    arcWrapFrame = 0
    if (pendingArcWrap) arcWrapBounds.value = pendingArcWrap
    pendingArcWrap = null
  })
}

function cancelArcWrapFrame() {
  if (arcWrapFrame && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(arcWrapFrame)
  arcWrapFrame = 0
  pendingArcWrap = null
}

/**
 * 항목 구성이 바뀌면(활성 항목·칩 서랍) 커지기만 하던 상한을 새로 시작한다 — 이전 구성의 최댓값을
 * 끌고 가면 칩이 다시 필요 이상으로 줄바꿈된다. 지금 그려진 값은 다음 측정이 덮을 때까지 둔다.
 */
function resetArcWrap() {
  cancelArcWrapFrame()
  arcWrapSizeKey = ''
}

let arcRo: ResizeObserver | null = null
let arcFrame = 0
let heightFrame = 0
function scheduleArcMeasure() {
  if (arcFrame || typeof requestAnimationFrame !== 'function') return
  arcFrame = requestAnimationFrame(() => { arcFrame = 0; measureArc() })
}
function detachArcObserver() {
  arcRo?.disconnect()
  arcRo = null
  if (arcFrame && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(arcFrame)
  arcFrame = 0
  if (heightFrame) cancelAnimationFrame(heightFrame)
  heightFrame = 0
  resetArcWrap()
}
function attachArcObserver() {
  detachArcObserver()
  const list = arcListRef.value
  const svg = arcSvgRef.value
  if (!list || !svg) { measuredArcX.value = {}; measuredActivePoint.value = null; arcWrapBounds.value = {}; return }
  measureArc(true)
  if (typeof ResizeObserver === 'undefined') return
  // 결과 통지는 레이아웃 직후·페인트 전에 온다 — 여기서 재면 첫 프레임부터 곡선 위에 그려진다.
  arcRo = new ResizeObserver(() => measureArc())
  arcRo.observe(svg)
  arcRo.observe(list)
  list.querySelectorAll('.arc-slot').forEach((slot) => arcRo?.observe(slot))
}
watch([arcListRef, arcSvgRef], attachArcObserver, { flush: 'post' })
function revealCurrentSlot() {
  // On short windows reveal the current choices without scrolling the app itself.
  const list = arcListRef.value
  const slot = list?.querySelector?.<HTMLElement>('.current-slot')
  if (!list || !slot || list.scrollHeight <= list.clientHeight) return
  const bounds = list.getBoundingClientRect()
  const item = slot.getBoundingClientRect()
  const zoom = bounds.height / list.offsetHeight || 1
  const delta = item.height >= bounds.height || item.top < bounds.top
    ? item.top - bounds.top : Math.max(0, item.bottom - bounds.bottom)
  list.scrollTop += delta / zoom
}
watch([arcListRef, currentTab, userOrder, listHeight], revealCurrentSlot, { flush: 'post' })
// 활성 항목·하위 칩이 바뀌면 슬롯 수·높이가 달라진다 — 새 슬롯도 관찰 대상에 넣는다.
watch(() => arcEntries.value.map((e) => `${e.key}:${e.active}`).join('|') + `|${currentTab.value}|${toolsExpanded.value}`,
  () => { if (arcListRef.value) attachArcObserver() }, { flush: 'post' })

function onArcEntryClick(entry: ArcEntry) {
  if (entry.isTools) {
    toolsExpanded.value = !toolsExpanded.value
    if (toolsExpanded.value && !entry.active && toolTabs.value[0]) {
      switchTo(toolTabs.value[0])
    }
    return
  }
  if (entry.tab) {
    toolsExpanded.value = false
    switchTo(entry.tab)
  }
}

function selectWorkspace(name: string, section?: NavSection) {
  // These three routes share a single panel. Keep its source image and mask.
  if (section?.scope === 'panel' && ['t2i', 'i2i', 'inpaint'].includes(currentTab.value)) {
    goSection(section)
    return
  }
  const tab = tabByName.get(name)
  if (!tab) return
  if (name !== currentTab.value) switchTo(tab)
  else if (!section && ['t2i', 'i2i', 'inpaint'].includes(name)) emit('workspace-page', 'image')
  if (section) goSection(section)
}

function goHub() {
  currentTab.value = 'hub'
  void router.push('/hub')
  requestAction('vue_tab_switch', { tab: 'hub' })
  emit('tab-changed', 'hub')
}

// ── 사용자 지정 탭 순서 ────────────────────────────────────────────────
function readUserOrder(): string[] {
  try {
    const saved = JSON.parse(window.localStorage.getItem('tabOrder') || '[]')
    return Array.isArray(saved) ? saved : []
  } catch { return [] }
}
function _onTabOrderChange() {
  const next = readUserOrder()
  if (JSON.stringify(next) !== JSON.stringify(userOrder.value)) userOrder.value = next
}
function _onStorageEvent(e: StorageEvent) {
  if (e.key === 'tabOrder' || e.key === null) _onTabOrderChange()
}

const groups = computed(() => {
  const byName: Record<string, RailTab> = {}
  allTabs.forEach((t) => { byName[t.name] = t })

  return GROUPS.map((g) => {
    const names = [...g.names]
    if (g.id === 'sys') names.push(...allTabs.filter((t) => !GROUPED_NAMES.has(t.name)).map((t) => t.name))

    const tabs = names.map((n) => byName[n]).filter(Boolean)
    tabs.sort((a, b) => tabRank(a) - tabRank(b))
    return { ...g, tabs }
  }).filter((g) => g.tabs.length > 0)
})

/**
 * 바깥 화면(허브·갤러리·즐겨찾기·채팅·설정)에서는 라이브러리·대화·시스템만 깔끔하게 표시한다.
 * 접힌 작업공간(52px)에서는 작업 탭 묶음만 아이콘으로 유지한다.
 */
const workspaceTabs = computed(() => arcEntries.value.flatMap(entry =>
  entry.isTools ? toolTabs.value : entry.tab ? [entry.tab] : [],
))
const visibleGroups = computed(() => {
  if (isWorkspaceArc.value) {
    const chat = tabByName.get('chat')
    return [{ id: 'workspace', label: '작업', tabs: [...workspaceTabs.value, ...(chat ? [chat] : [])] }]
  }
  const chatTab = tabByName.get('chat')
  const libGroup = groups.value.find((g) => g.id === 'lib')
  const sysGroup = groups.value.find((g) => g.id === 'sys')
  const result: Array<{ id: string; label: string; tabs: RailTab[] }> = []
  if (libGroup) result.push(libGroup)
  if (chatTab) result.push({ id: 'chat-grp', label: '대화', tabs: [chatTab] })
  if (sysGroup) result.push(sysGroup)
  return result
})

// ── 전환 ───────────────────────────────────────────────────────────────
const emit = defineEmits<{
  'tab-changed': [name: string]
  'workspace-page': [page: 'prompt' | 'params' | 'image']
}>()

function switchTo(tab: RailTab) {
  currentTab.value = tab.name
  if (tab.native) {
    requestAction('native_tab_switch', { tab: tab.name })
  } else {
    void router.push(tab.path as string)
    requestAction('vue_tab_switch', { tab: tab.name })
  }
  emit('tab-changed', tab.name)
}

/** Ctrl+Tab / Ctrl+Shift+Tab — 보이는 순서(묶음 포함) 그대로 다음/이전 탭. */
function _onNavigate(e: Event) {
  const direction = (e as CustomEvent).detail?.direction || 1
  const outside = groups.value.flatMap(g => g.tabs).filter(t => !WORKSPACE_TAB_NAMES.has(t.name))
  const flat = [...workspaceTabs.value, ...outside]
  if (!flat.length) return
  const cur = flat.findIndex((t) => t.name === currentTab.value)
  if (cur < 0) { switchTo(flat[0]); return }
  let next = cur + direction
  if (next < 0) next = flat.length - 1
  if (next >= flat.length) next = 0
  switchTo(flat[next])
}

// ── 서랍 ───────────────────────────────────────────────────────────────
function drawerFor(tab: RailTab): NavSection[] {
  return sectionsFor(tab.name)
}

function isSectionOpen(section: NavSection): boolean {
  return viewMode(section.scope).value === section.mode
}

function goSection(section: NavSection) {
  setViewMode(section.scope, section.mode)
  // On small screens a different page may cover the already selected mode.
  if (section.scope === 'panel' && (section.mode === 'params' || section.mode === 'prompt')) {
    emit('workspace-page', section.mode)
  }
}

/**
 * 오른쪽 숫자.
 * `approxTokens` 규칙: total + Math.max(0, chunks.length - 1), 주석 제외 (`PromptPanel.vue` 와 공유).
 */
function badgeText(section: NavSection): string {
  if (section.badge === 'tokens') {
    const n = approxTokens(state.values.total_prompt_display)
    return n ? String(n) : ''
  }
  if (section.badge === 'steps-cfg') {
    const steps = String(state.values.steps_input ?? '').trim()
    const cfg = String(state.values.cfg_input ?? '').trim()
    if (!steps && !cfg) return ''
    return `${steps || '–'} · ${cfg || '–'}`
  }
  return ''
}

// ── 접기 ───────────────────────────────────────────────────────────────
const COLLAPSE_KEY = 'navRailCollapsed'
const desktopCollapsed = ref(readCollapsed())
// 작은 창에서 설정과 갤러리가 가려지지 않도록 아이콘 레일로 시작한다.
// 작업실의 전용 메뉴와 데스크톱에 저장한 펼침 상태는 유지한다.
const narrowRail = window.matchMedia?.('(max-width: 780px)')
const narrow = ref(!!narrowRail?.matches)
const expandedHere = ref(false)
const useCompactRail = computed(() => narrow.value && !isWorkspaceArc.value)
const collapsed = computed(() => useCompactRail.value ? !expandedHere.value : desktopCollapsed.value)
function resizeRail() {
  narrow.value = !!narrowRail?.matches
  expandedHere.value = false
  hideTip()
}
watch(currentTab, () => { expandedHere.value = false })

// The same navigation can be announced by the router and by the desktop
// bridge. Animate the committed hub → workspace change once, never a remount.
const entering = ref(false)
const departure = shallowRef<HubDeparture>()
watch([currentTab, menuSkin, collapsed, () => props.paused,
  () => themeState.value.uiMotionEnabled && themeState.value.menuOptions.motion, userOrder],
  ([tab, skin, closed, busy, motion], [previous], onCleanup) => {
    if (previous !== 'hub' || !WORKSPACE_TAB_NAMES.has(tab) || !skin || closed || busy || !motion) return
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    if (reduced?.matches || globalThis.document?.hidden) return
    departure.value = takeDeparture(router, skin, tab)
    entering.value = true
    const events = departure.value ? new AbortController() : undefined
    const finish = () => {
      clearTimeout(timer)
      events?.abort()
      entering.value = false
      departure.value = undefined
    }
    const timer = setTimeout(finish, departure.value ? 1380 : 950)
    if (events) {
      // Give the workspace back on the first interaction, including its panels.
      const options = { signal: events.signal, capture: true, passive: true }
      for (const name of ['pointerdown', 'keydown', 'wheel', 'resize']) window.addEventListener(name, finish, options)
      window.addEventListener('blur', finish, { signal: events.signal })
      reduced?.addEventListener('change', finish, options)
      globalThis.document?.addEventListener('visibilitychange', finish, options)
    }
    onCleanup(finish)
  })
function readCollapsed(): boolean {
  try { return window.localStorage.getItem(COLLAPSE_KEY) === '1' } catch { return false }
}
// 폭 애니메이션은 사용자가 직접 접고 펼 때만 쓴다. 허브 ↔ 작업공간 모드 전환(196 ↔ 244 px)에
// 폭 전환을 걸면 매 프레임 본문 전체가 다시 배치돼(허브 카드 크기·위치, 유기 테두리 재생성)
// 진입이 뚝뚝 끊겨 보였다 — 그 전환은 한 번에 바꾸고 움직임은 transform/opacity 로만 낸다.
const COLLAPSE_ANIM_MS = 260
const collapseAnimating = ref(false)
let collapseAnimTimer: ReturnType<typeof setTimeout> | null = null
function toggleCollapsed() {
  collapseAnimating.value = true
  if (collapseAnimTimer) clearTimeout(collapseAnimTimer)
  collapseAnimTimer = setTimeout(() => { collapseAnimating.value = false; collapseAnimTimer = null }, COLLAPSE_ANIM_MS)
  hideTip()
  if (useCompactRail.value) {
    expandedHere.value = !expandedHere.value
    return
  }
  desktopCollapsed.value = !desktopCollapsed.value
  try { window.localStorage.setItem(COLLAPSE_KEY, desktopCollapsed.value ? '1' : '0') } catch {}
}

// ── 이름표 ─────────────────────────────────────────────────────────────
const tip = ref<{ label: string; top: number; left: number } | null>(null)
function showTip(label: string, event: Event) {
  if (!collapsed.value) return
  const el = event.currentTarget as HTMLElement | null
  if (!el) return
  const rect = el.getBoundingClientRect()
  tip.value = { label, top: Math.round(rect.top + rect.height / 2), left: Math.round(rect.right + 8) }
}
function hideTip() { tip.value = null }

onMounted(() => {
  narrowRail?.addEventListener?.('change', resizeRail)
  themeState.value = getThemeState()
  unsubTheme = subscribeTheme((next) => { themeState.value = next })
  window.addEventListener('storage', _onStorageEvent)
  window.addEventListener('tabOrderChanged', _onTabOrderChange)
  window.addEventListener('navRailNavigate', _onNavigate)
})
onUnmounted(() => {
  narrowRail?.removeEventListener?.('change', resizeRail)
  unsubTheme?.()
  unsubTheme = null
  window.removeEventListener('storage', _onStorageEvent)
  window.removeEventListener('tabOrderChanged', _onTabOrderChange)
  window.removeEventListener('navRailNavigate', _onNavigate)
  detachArcObserver()
  if (collapseAnimTimer) clearTimeout(collapseAnimTimer)
  collapseAnimTimer = null
})
</script>

<style scoped>
.nav-rail {
  position: relative;
  width: 196px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  padding-bottom: 28px;
  background: var(--bg-primary);
  border-right: 1px solid var(--rule);
  z-index: 100;
  overflow: hidden;
}
/* 폭은 접기/펼치기 때만 움직인다(위 스크립트 주석). 모드 전환은 한 프레임에 끝나고,
   아크 쪽 움직임은 아래 ur-rail-arc-* (transform/opacity) 가 낸다. */
.nav-rail.is-collapse-animating {
  transition: width 0.2s cubic-bezier(0.22, 1, 0.36, 1);
}
.nav-rail.collapsed { width: 52px; }
.nav-rail.workspace-arc:not(.collapsed) {
  width: 244px;
  padding: 12px 10px 30px 14px;
}
.nav-rail.workspace-arc.has-work-map:not(.collapsed) {
  container: menu-rail / size;
  padding: 8px 0 28px;
}

/* ── STATE 2: 상하 관통 대곡선 아크 레일 ── */
.rail-grand-arc {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  z-index: 0;
}
/* 아크 모드로 들어올 때: 곡선이 왼쪽에서 쓸려 들어오고(opacity) 항목이 함께 붙는다.
   예전 폭 전환(0.2s)과 같은 곡선·길이. 레이아웃은 건드리지 않는다(translate/opacity 만).
   곡선과 항목의 이동 거리는 같아야 한다 — 다르면 등장 중 노드가 그려진 곡선에서 벗어난다.
   항목은 opacity 를 쓰지 않는다 — 불투명도 애니메이션 중엔 pill 의 backdrop-filter 가
   비추는 배경이 바뀌어 끝날 때 한 번 번쩍인다. */
.nav-rail.workspace-arc .rail-grand-arc {
  animation: ur-rail-arc-sweep 0.2s cubic-bezier(0.22, 1, 0.36, 1) both;
}
.nav-rail.workspace-arc:not(.has-work-map) .arc-header,
.nav-rail.workspace-arc .arc-slot {
  animation: ur-rail-arc-follow 0.2s cubic-bezier(0.22, 1, 0.36, 1) both;
}
@keyframes ur-rail-arc-sweep {
  from { opacity: 0; translate: -10px 0; }
  to { opacity: 1; translate: 0 0; }
}
@keyframes ur-rail-arc-follow {
  from { translate: -10px 0; }
  to { translate: 0 0; }
}
:root[data-ui-motion='off'] .nav-rail .rail-grand-arc,
:root[data-ui-motion='off'] .nav-rail .arc-header,
:root[data-ui-motion='off'] .nav-rail .arc-slot,
:root[data-ui-motion='off'] .nav-rail.is-collapse-animating {
  animation: none;
  transition: none;
}
@media (prefers-reduced-motion: reduce) {
  .nav-rail.workspace-arc .rail-grand-arc,
  .nav-rail.workspace-arc .arc-header,
  .nav-rail.workspace-arc .arc-slot,
  .nav-rail.is-collapse-animating {
    animation: none;
    transition: none;
  }
}
.arc-ribbon {
  stroke: var(--accent);
  stroke-opacity: 0.1;
}
.arc-inner-stroke {
  stroke: var(--organic-stroke-2, var(--border-strong));
  opacity: 0.8;
}
.arc-primary-stroke {
  stroke: var(--organic-stroke-1, var(--edge));
}
.arc-glow-start {
  stop-color: var(--accent);
  stop-opacity: 0.44;
}
.arc-glow-end {
  stop-color: var(--accent);
  stop-opacity: 0;
}
.arc-vine-leaves {
  fill: var(--organic-stroke-2, var(--accent-dim));
  stroke: var(--organic-leaf, var(--accent));
  opacity: 0.8;
}

.arc-header {
  position: relative;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 2px 2px 6px;
  flex-shrink: 0;
}
.back-hub-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 6px 10px;
  border-radius: var(--radius-base);
  border: 1px solid var(--border-strong);
  background: color-mix(in srgb, var(--bg-card) 84%, transparent);
  color: var(--text-primary);
  font: inherit;
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
  cursor: pointer;
  backdrop-filter: blur(10px);
  transition: border-color 150ms ease, transform 150ms ease;
}
.back-hub-btn:hover {
  border-color: var(--accent);
  transform: translateX(-2px);
}
.active-model-chip {
  display: inline-flex;
  align-items: center;
  padding: 5px 9px;
  border-radius: var(--radius-base);
  background: color-mix(in srgb, var(--accent) 16%, var(--bg-card));
  border: 1px solid color-mix(in srgb, var(--accent) 44%, transparent);
  color: var(--accent);
  font: inherit;
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
  letter-spacing: 0.06em;
  cursor: pointer;
}

/* 목록은 세로 스크롤러라 가로가 잘린다(overflow-x: hidden). 클립 가장자리를 레일 왼쪽 끝까지
   넓히고(margin-left: -14px) 같은 만큼 패딩으로 되돌려 내용 위치는 그대로 둔다 — 곡선 두 끝 노드의
   링·광채가 목록 가장자리에서 세로로 잘리지 않는다. 노드 x 는 navRailArc.ts 가 이 내용 상자 기준으로 푼다. */
.arc-list {
  position: relative;
  z-index: 2;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  margin-left: -14px;
  padding: 20px 0 14px 14px;
}
.arc-slot {
  position: relative;
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
  transform: translateX(var(--arc-x, 0px));
}
.arc-item {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 7px;
  border: none;
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  cursor: pointer;
  text-align: left;
  padding: 2px 0;
  opacity: 0.9;
  transition: opacity 170ms ease, color 170ms ease;
}
.arc-item:hover { opacity: 1; color: var(--text-primary); }
.arc-item.active { opacity: 1; }

.arc-node {
  position: relative;
  width: 32px;
  height: 32px;
  display: grid;
  place-items: center;
  flex-shrink: 0;
  margin-left: -16px;
}
.arc-halo {
  position: absolute;
  inset: -8px;
  border-radius: 50%;
  background: radial-gradient(circle, var(--arc-glow, var(--accent-dim)) 0%, transparent 70%);
  opacity: 0;
  transition: opacity 220ms ease;
  pointer-events: none;
}
.arc-item.active .arc-halo { opacity: 1; }

.arc-dot {
  width: 6.5px;
  height: 6.5px;
  border-radius: 50%;
  background: var(--text-secondary);
  border: 1.5px solid color-mix(in srgb, var(--bg-primary) 80%, transparent);
  transition: all 180ms ease;
}
.arc-item:hover .arc-dot { background: var(--text-primary); transform: scale(1.2); }
.arc-item.active .arc-dot {
  width: 8px;
  height: 8px;
  background: var(--accent);
  border-color: var(--organic-glint, var(--text-primary));
  box-shadow: 0 0 12px var(--arc-glow, var(--accent-dim));
}

.arc-reticle {
  position: absolute;
  inset: 0;
  stroke: var(--accent);
  opacity: 0;
  transform: scale(0.6) rotate(-24deg);
  transition: all 260ms cubic-bezier(0.22, 1, 0.36, 1);
  pointer-events: none;
}
.arc-reticle-fill {
  fill: var(--organic-stroke-2, var(--accent-dim));
}
.arc-item.active .arc-reticle {
  opacity: 1;
  transform: scale(1) rotate(0deg);
}

.arc-tick {
  width: 9px;
  height: 1px;
  background: color-mix(in srgb, var(--text-secondary) 38%, transparent);
  transition: all 200ms ease;
  flex-shrink: 0;
}
.arc-item.active .arc-tick {
  width: 15px;
  height: 2px;
  border-radius: 2px;
  background: var(--accent);
  box-shadow: 0 0 8px var(--arc-glow, var(--accent-dim));
}

.arc-pill {
  display: inline-flex;
  flex-direction: column;
  gap: 1px;
  padding: 4px 9px;
  border-radius: 8px;
  border: 1px solid color-mix(in srgb, var(--border) 62%, transparent);
  background: color-mix(in srgb, var(--bg-card) 74%, transparent);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  transition: all 200ms cubic-bezier(0.22, 1, 0.36, 1);
}
.arc-item:hover:not(.active) .arc-pill {
  background: color-mix(in srgb, var(--bg-card) 88%, transparent);
  border-color: color-mix(in srgb, var(--accent) 44%, var(--border));
}
.arc-item.active .arc-pill {
  padding: 6px 11px 6px 10px;
  background: linear-gradient(
    120deg,
    color-mix(in srgb, var(--accent) 20%, var(--bg-card)),
    color-mix(in srgb, var(--accent) 7%, var(--bg-card))
  );
  border-color: color-mix(in srgb, var(--accent) 52%, transparent);
  border-left: 2.5px solid var(--accent);
  box-shadow: 0 6px 18px -4px var(--arc-glow, var(--accent-dim)), inset 0 1px 0 rgba(255, 255, 255, 0.14);
  backdrop-filter: blur(10px);
}
.arc-code {
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
  letter-spacing: 0.06em;
  color: var(--text-primary);
  line-height: 1.2;
}
.arc-sub {
  font-size: var(--fs-label);
  color: var(--text-secondary);
  line-height: 1.2;
}
.arc-item.active .arc-code {
  font-size: var(--fs-body);
  color: var(--text-primary);
}
.arc-item.active .arc-sub {
  color: var(--accent);
  font-weight: var(--fw-medium);
}

.arc-sub-drawer {
  margin-left: 24px;
  margin-top: 5px;
  /* 슬롯은 transform 으로만 --arc-x 만큼 밀리므로 줄바꿈 폭을 줄여야 칩이 목록 클립
     (overflow-x: hidden) 오른쪽 끝에서 세로로 잘리지 않는다. 100% = 슬롯(목록 내용 상자) 폭.
     슬롯 자신의 --arc-x 로 줄이면 칩 줄 수 ↔ 노드 위치가 서로를 바꾸며 끝없이 진동한다.
     --arc-wrap 은 커지기만 하는 슬롯별 상한(nextArcWrapBounds), 없으면 곡선 최댓값(--arc-x-max). */
  max-width: calc(100% - 24px - var(--arc-wrap, var(--arc-x-max, 49px)));
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.arc-sub-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: 1px solid var(--border-strong);
  background: color-mix(in srgb, var(--bg-card) 78%, transparent);
  color: var(--text-secondary);
  font: inherit;
  font-size: 10px;
  font-weight: var(--fw-medium);
  border-radius: 5px;
  padding: 2px 7px;
  cursor: pointer;
}
.arc-sub-btn:hover { color: var(--text-primary); border-color: var(--accent); }
.arc-sub-btn.open {
  background: var(--accent-fill);
  color: var(--on-accent);
  border-color: transparent;
  font-weight: var(--fw-bold);
}
.arc-sub-badge {
  opacity: 0.82;
  font-size: 9.5px;
}

/* Linked submenus stay readable in the flat palette and when illustrations are off. */
.arc-sub-drawer.arc-branches {
  margin: 5px 0 0 40px;
  max-width: calc(100% - 40px - var(--arc-wrap, var(--arc-x-max, 49px)));
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 2px;
}
.arc-branches .arc-sub-btn {
  position: relative;
  border-color: transparent;
  border-radius: var(--radius-base);
  background: transparent;
  text-align: left;
  font-size: var(--fs-meta);
  min-height: 28px;
  padding: 4px 6px;
  gap: 6px;
}
.arc-branches .arc-sub-btn::before {
  content: '';
  position: absolute;
  left: -12px;
  bottom: 50%;
  width: 10px;
  height: calc(100% + 4px);
  border-left: 1px solid var(--border-strong);
  border-bottom: 1px solid var(--border-strong);
  border-bottom-left-radius: 8px;
  pointer-events: none;
}
.arc-branches .arc-sub-btn:first-child::before { height: calc(50% + 7px); }
.arc-branches .arc-sub-btn:hover { color: var(--text-primary); background: var(--bg-button); }
.arc-branches .arc-sub-btn.open {
  color: var(--text-primary);
  font-weight: var(--fw-bold);
  background: color-mix(in srgb, var(--accent) 14%, var(--bg-card));
  border-color: color-mix(in srgb, var(--accent) 45%, var(--border));
}
.arc-branches .arc-sub-btn.open::before { border-color: var(--accent); }
.arc-branches .arc-sub-btn.open .icon { color: var(--accent); }
.arc-branches .arc-sub-badge {
  margin-left: auto;
  min-width: 0;
  text-overflow: ellipsis;
  overflow: hidden;
  white-space: nowrap;
}
.arc-sub-btn[data-scope="panel"] + [data-scope="i2i"] { margin-top: 6px; }
.arc-sub-btn[data-scope="panel"] + [data-scope="i2i"]::before { height: 52%; }
:root[data-surface=botanical] .arc-branches .arc-sub-btn { border-radius: 4px 14px; }
:root[data-surface=cosmos] .arc-branches .arc-sub-btn { border-radius: 16px; }
@media (pointer: coarse) {
  .arc-branches .arc-sub-btn { min-height: 38px; }
}
.arc-foot {
  position: relative;
  z-index: 2;
  border-top: none;
  padding: 0;
}

/* ── 브랜드 (바깥 화면) ── */
.brand {
  display: flex; align-items: center; gap: 10px;
  height: 52px; padding: 0 var(--sp-4);
  flex-shrink: 0;
}
.nav-rail.collapsed .brand { padding: 0; justify-content: center; }
.brand-mark {
  width: 20px; height: 20px; border-radius: 6px;
  background: var(--accent);
  flex-shrink: 0;
}
.brand-name {
  font-size: var(--fs-body);
  font-weight: var(--fw-bold);
  color: var(--text-primary);
  letter-spacing: 0.08em;
  white-space: nowrap;
}

.rail-scroll {
  flex: 1;
  overflow-y: auto;
  overflow-x: hidden;
  padding-bottom: var(--sp-6);
}

/* ── 묶음 라벨 ── */
.grp {
  font-size: var(--fs-label);
  font-weight: var(--fw-medium);
  color: var(--text-muted);
  letter-spacing: 0;
  padding: 0 var(--sp-4);
  margin: var(--sp-4) 0 var(--sp-1);
  white-space: nowrap;
}
.grp-rule {
  height: 1px; background: var(--rule);
  margin: var(--sp-3) 11px var(--sp-2);
}

/* ── 탭 행 ── */
.nav {
  display: flex; align-items: center; gap: var(--sp-3);
  height: 30px; padding: 0 var(--sp-3);
  margin: 0 var(--sp-2);
  width: calc(100% - var(--sp-4));
  border: none; border-radius: var(--radius-base);
  background: transparent;
  color: var(--text-secondary);
  font-size: var(--fs-body);
  text-align: left; white-space: nowrap; overflow: hidden;
  cursor: pointer;
}
.nav:hover { color: var(--text-primary); }
.hub-link { flex-shrink: 0; }
.family-pill { color: var(--accent); background: var(--accent-dim); border-radius: 12px; padding: 1px 6px; font-size: var(--fs-label); }
.nav:hover .ico { color: var(--text-secondary); }
.nav.on {
  background: var(--bg-button);
  color: var(--text-primary);
  font-weight: var(--fw-bold);
}
.nav.on:hover { background: var(--bg-button-hover); }
.nav .ico { display: flex; color: var(--text-muted); }
.nav.on .ico { color: var(--text-secondary); }
.nav .t { flex: 1; overflow: hidden; text-overflow: ellipsis; }

.nav-rail.collapsed .nav {
  width: 30px; height: 30px;
  margin: 0 11px; padding: 0;
  justify-content: center;
}

/* ── 서랍 여닫힘 ── */
.drawer { display: grid; grid-template-rows: 1fr; }
.drawer-in { min-height: 0; overflow: hidden; }
.drawer-enter-active, .drawer-leave-active {
  transition: grid-template-rows 220ms cubic-bezier(.22, .61, .36, 1), opacity 180ms ease;
}
.drawer-enter-from, .drawer-leave-to { grid-template-rows: 0fr; opacity: 0; }
@media (prefers-reduced-motion: reduce) {
  .drawer-enter-active, .drawer-leave-active { transition: none; }
}

/* ── 하위 행(서랍) ── */
.sub {
  position: relative;
  display: flex; align-items: center; gap: var(--sp-3);
  height: 26px; padding: 0 var(--sp-3) 0 17px;
  margin: 0 var(--sp-2);
  width: calc(100% - var(--sp-4));
  border: none; border-radius: var(--radius-base);
  background: transparent;
  color: var(--text-muted);
  font-size: var(--fs-meta);
  text-align: left; white-space: nowrap;
  cursor: pointer;
}
.sub:hover { color: var(--text-secondary); }
.sub.open { background: var(--accent-dim); color: var(--text-primary); }
.sub.open::before {
  content: '';
  position: absolute; left: 7px; top: 6px; bottom: 6px;
  width: 2px; border-radius: 1px;
  background: var(--accent);
}
.sub .t { flex: 1; overflow: hidden; text-overflow: ellipsis; }
.sub .ico { display: flex; color: var(--text-muted); }
.sub.open .ico { color: var(--accent); }

.nav-rail.collapsed .sub {
  width: 26px; height: 26px;
  margin: 0 13px; padding: 0;
  justify-content: center;
}
.nav-rail.collapsed .sub.open::before { display: none; }

.nav .n, .sub .n {
  margin-left: auto;
  font-size: var(--fs-label);
  color: var(--text-muted);
}

/* ── 접기 버튼 ── */
.rail-foot {
  flex-shrink: 0;
  display: flex; justify-content: flex-end;
  padding: var(--sp-1) 0;
  border-top: 1px solid var(--rule);
}
.nav-rail.collapsed .rail-foot { justify-content: center; }
.rail-toggle {
  width: 30px; height: 30px;
  margin: 0 11px;
  display: flex; align-items: center; justify-content: center;
  background: transparent; border: none; border-radius: var(--radius-base);
  color: var(--text-muted);
  cursor: pointer;
}
.rail-toggle:hover { background: var(--bg-button); color: var(--text-primary); }
</style>

<style>
/* Teleport 로 body 에 붙으므로 scoped 가 아니다 — 이름을 nr- 로 좁게 유지한다. */
.nr-tip {
  position: fixed;
  transform: translateY(-50%);
  padding: var(--sp-1) var(--sp-2);
  background: var(--bg-card);
  border: 1px solid var(--edge);
  border-radius: var(--radius-base);
  color: var(--text-primary);
  font-size: var(--fs-body);
  font-weight: var(--fw-medium);
  white-space: nowrap;
  pointer-events: none;
  z-index: 3000;
}
</style>
