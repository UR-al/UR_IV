import { computed, ref, type CSSProperties } from 'vue'

/**
 * 워크스페이스 좌·우 사이드 패널 폭 조절 · 접기 · Zen 집중 모드 상태.
 *
 * - 좌측 패널(프롬프트/파라미터): 260~520px (기본 340px)
 * - 우측 패널(히스토리): 164~340px (기본 208px)
 * - 중앙 캔버스 최소 확보 폭: 360px (뷰포트 크기에 맞춰 안전 클램프)
 * - localStorage 영속화 + Zen 토글 시 직전 좌·우 접힘 상태 복원
 */

export const WORKSPACE_PANELS_STORAGE_KEY = 'ur_iv.workspacePanels.v1'

export const LEFT_WIDTH_MIN = 260
export const LEFT_WIDTH_MAX = 520
export const LEFT_WIDTH_DEFAULT = 340

export const RIGHT_WIDTH_MIN = 164
export const RIGHT_WIDTH_MAX = 340
export const RIGHT_WIDTH_DEFAULT = 208

export const MIN_CENTER_WIDTH = 360
export const DEFAULT_RAIL_WIDTH = 64

export interface WorkspacePanelsPersisted {
  leftWidth: number
  rightWidth: number
  leftCollapsed: boolean
  rightCollapsed: boolean
}

export interface WorkspacePanelsOptions {
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null
  storageKey?: string
  getViewportWidth?: () => number
  railWidth?: number
  minCenterWidth?: number
  targetWindow?: Pick<Window, 'addEventListener' | 'removeEventListener'> | null
  onBodyResizing?: (active: boolean) => void
}

export interface DragStartEventLike {
  clientX: number
  button?: number
  type?: string
  pointerId?: number
  preventDefault?: () => void
  currentTarget?: EventTarget | null
}

function clampRange(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.round(Math.min(max, Math.max(min, value)))
}

function defaultStorage(): Pick<Storage, 'getItem' | 'setItem'> | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage
  } catch {
    // 프라이빗 모드 등 스토리지 접근 불가 시 메모리 모드로 동작
  }
  return null
}

function defaultViewportWidth(): number {
  try {
    if (typeof window !== 'undefined' && Number.isFinite(window.innerWidth) && window.innerWidth > 0) {
      return window.innerWidth
    }
  } catch {}
  return 1440
}

function defaultWindow(): Pick<Window, 'addEventListener' | 'removeEventListener'> | null {
  try {
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') return window
  } catch {}
  return null
}

function defaultBodyResizing(active: boolean): void {
  try {
    if (typeof document !== 'undefined' && document.body?.classList) {
      document.body.classList.toggle('ws-resizing', active)
    }
  } catch {}
}

export function createWorkspacePanels(options: WorkspacePanelsOptions = {}) {
  const storage = options.storage === undefined ? defaultStorage() : options.storage
  const storageKey = options.storageKey ?? WORKSPACE_PANELS_STORAGE_KEY
  const getViewportWidth = options.getViewportWidth ?? defaultViewportWidth
  const railWidth = options.railWidth ?? DEFAULT_RAIL_WIDTH
  const minCenterWidth = options.minCenterWidth ?? MIN_CENTER_WIDTH
  const targetWindow = options.targetWindow === undefined ? defaultWindow() : options.targetWindow
  const onBodyResizing = options.onBodyResizing ?? defaultBodyResizing

  function loadInitial(): WorkspacePanelsPersisted {
    const fallback: WorkspacePanelsPersisted = {
      leftWidth: LEFT_WIDTH_DEFAULT,
      rightWidth: RIGHT_WIDTH_DEFAULT,
      leftCollapsed: false,
      rightCollapsed: false,
    }
    if (!storage) return fallback
    try {
      const raw = storage.getItem(storageKey)
      if (!raw) return fallback
      const parsed = JSON.parse(raw) as Partial<WorkspacePanelsPersisted> | null
      if (!parsed || typeof parsed !== 'object') return fallback
      return {
        leftWidth: typeof parsed.leftWidth === 'number'
          ? clampRange(parsed.leftWidth, LEFT_WIDTH_MIN, LEFT_WIDTH_MAX)
          : fallback.leftWidth,
        rightWidth: typeof parsed.rightWidth === 'number'
          ? clampRange(parsed.rightWidth, RIGHT_WIDTH_MIN, RIGHT_WIDTH_MAX)
          : fallback.rightWidth,
        leftCollapsed: typeof parsed.leftCollapsed === 'boolean' ? parsed.leftCollapsed : false,
        rightCollapsed: typeof parsed.rightCollapsed === 'boolean' ? parsed.rightCollapsed : false,
      }
    } catch {
      return fallback
    }
  }

  const initial = loadInitial()
  const leftWidth = ref<number>(initial.leftWidth)
  const rightWidth = ref<number>(initial.rightWidth)
  const leftCollapsed = ref<boolean>(initial.leftCollapsed)
  const rightCollapsed = ref<boolean>(initial.rightCollapsed)
  const dragging = ref<'left' | 'right' | null>(null)

  let preZenState: { left: boolean; right: boolean } | null = null
  let cleanupDrag: (() => void) | null = null

  const isZen = computed(() => leftCollapsed.value && rightCollapsed.value)

  // The shell measures the usable space after subtracting the real menu,
  // gutters and canvas. Fit both panels without persisting a window resize.
  const panelBudget = ref<number | null>(null)
  let scale = 1
  function setPanelBudget(width: number, zoom = 1) {
    panelBudget.value = Math.max(0, Math.floor(width))
    scale = zoom > 0 ? zoom : 1
  }
  const minimum = computed(() => (leftCollapsed.value ? 0 : LEFT_WIDTH_MIN) +
    (rightCollapsed.value ? 0 : RIGHT_WIDTH_MIN))
  const needsPages = computed(() => panelBudget.value !== null && panelBudget.value < minimum.value)
  const fit = computed(() => {
    const left = leftCollapsed.value ? 0 : leftWidth.value
    const right = rightCollapsed.value ? 0 : rightWidth.value
    const room = panelBudget.value
    if (room === null || needsPages.value || left + right <= room) return { left, right }
    const minLeft = leftCollapsed.value ? 0 : LEFT_WIDTH_MIN
    const ratio = (room - minimum.value) / (left + right - minimum.value)
    const fittedLeft = minLeft + Math.round((left - minLeft) * ratio)
    return { left: fittedLeft, right: room - fittedLeft }
  })

  function availablePanelWidth(): number {
    return panelBudget.value ?? Math.max(0, getViewportWidth() - railWidth - minCenterWidth)
  }

  function clampLeftWidth(candidate: number): number {
    const maxByViewport = availablePanelWidth() - fit.value.right
    const upper = Math.max(LEFT_WIDTH_MIN, Math.min(LEFT_WIDTH_MAX, Math.floor(maxByViewport)))
    return clampRange(candidate, LEFT_WIDTH_MIN, upper)
  }

  function clampRightWidth(candidate: number): number {
    const maxByViewport = availablePanelWidth() - fit.value.left
    const upper = Math.max(RIGHT_WIDTH_MIN, Math.min(RIGHT_WIDTH_MAX, Math.floor(maxByViewport)))
    return clampRange(candidate, RIGHT_WIDTH_MIN, upper)
  }

  function persist(): void {
    if (!storage) return
    try {
      const payload: WorkspacePanelsPersisted = {
        leftWidth: leftWidth.value,
        rightWidth: rightWidth.value,
        leftCollapsed: leftCollapsed.value,
        rightCollapsed: rightCollapsed.value,
      }
      storage.setItem(storageKey, JSON.stringify(payload))
    } catch {
      // 저장 용량 초과 등 예외는 무시하고 메모리 상태 유지
    }
  }

  function clampToViewport(): void {
    if (panelBudget.value !== null) return
    let changed = false
    if (!leftCollapsed.value) {
      const nextLeft = clampLeftWidth(leftWidth.value)
      if (nextLeft !== leftWidth.value) {
        leftWidth.value = nextLeft
        changed = true
      }
    }
    if (!rightCollapsed.value) {
      const nextRight = clampRightWidth(rightWidth.value)
      if (nextRight !== rightWidth.value) {
        rightWidth.value = nextRight
        changed = true
      }
    }
    if (changed) persist()
  }

  function setLeftWidth(width: number): void {
    leftWidth.value = clampLeftWidth(width)
    persist()
  }

  function setRightWidth(width: number): void {
    rightWidth.value = clampRightWidth(width)
    persist()
  }

  function resetLeft(): void {
    setLeftWidth(LEFT_WIDTH_DEFAULT)
  }

  function resetRight(): void {
    setRightWidth(RIGHT_WIDTH_DEFAULT)
  }

  function toggleLeft(): void {
    leftCollapsed.value = !leftCollapsed.value
    if (!isZen.value) preZenState = null
    if (!leftCollapsed.value) clampToViewport()
    persist()
  }

  function toggleRight(): void {
    rightCollapsed.value = !rightCollapsed.value
    if (!isZen.value) preZenState = null
    if (!rightCollapsed.value) clampToViewport()
    persist()
  }

  function toggleZen(): void {
    if (!isZen.value) {
      preZenState = { left: leftCollapsed.value, right: rightCollapsed.value }
      leftCollapsed.value = true
      rightCollapsed.value = true
    } else {
      const restore = preZenState && !(preZenState.left && preZenState.right)
        ? preZenState
        : { left: false, right: false }
      leftCollapsed.value = restore.left
      rightCollapsed.value = restore.right
      preZenState = null
      clampToViewport()
    }
    persist()
  }

  function stopDrag(): void {
    if (cleanupDrag) {
      const fn = cleanupDrag
      cleanupDrag = null
      fn()
    }
  }

  function beginDrag(side: 'left' | 'right', e: DragStartEventLike): void {
    if (!e || (typeof e.button === 'number' && e.button !== 0)) return
    if (side === 'left' && leftCollapsed.value) return
    if (side === 'right' && rightCollapsed.value) return
    stopDrag()
    e.preventDefault?.()

    const startX = e.clientX
    const startWidth = fit.value[side]
    const other = side === 'left' ? fit.value.right : fit.value.left
    dragging.value = side
    onBodyResizing(true)

    const targetEl = e.currentTarget as (HTMLElement & {
      setPointerCapture?: (id: number) => void
      releasePointerCapture?: (id: number) => void
    }) | null
    const pointerId = typeof e.pointerId === 'number' ? e.pointerId : null
    if (targetEl && pointerId !== null && typeof targetEl.setPointerCapture === 'function') {
      try { targetEl.setPointerCapture(pointerId) } catch {}
    }

    const useMouseFallback = e.type === 'mousedown'
    const moveEventName = useMouseFallback ? 'mousemove' : 'pointermove'
    const upEventName = useMouseFallback ? 'mouseup' : 'pointerup'

    const onMove = (ev: Event) => {
      const clientX = (ev as MouseEvent).clientX
      if (typeof clientX !== 'number' || !Number.isFinite(clientX)) return
      const delta = (clientX - startX) / scale
      // Commit the other panel's fitted width only on an intentional drag.
      if (delta && panelBudget.value !== null) {
        if (side === 'left' && other) rightWidth.value = other
        if (side === 'right' && other) leftWidth.value = other
      }
      if (side === 'left') {
        leftWidth.value = clampLeftWidth(startWidth + delta)
      } else {
        rightWidth.value = clampRightWidth(startWidth - delta)
      }
    }

    const onEnd = () => {
      stopDrag()
      persist()
    }

    targetWindow?.addEventListener(moveEventName, onMove)
    targetWindow?.addEventListener(upEventName, onEnd)
    if (!useMouseFallback) {
      targetWindow?.addEventListener('pointercancel', onEnd)
    }

    cleanupDrag = () => {
      targetWindow?.removeEventListener(moveEventName, onMove)
      targetWindow?.removeEventListener(upEventName, onEnd)
      if (!useMouseFallback) {
        targetWindow?.removeEventListener('pointercancel', onEnd)
      }
      if (targetEl && pointerId !== null && typeof targetEl.releasePointerCapture === 'function') {
        try { targetEl.releasePointerCapture(pointerId) } catch {}
      }
      dragging.value = null
      onBodyResizing(false)
    }
  }

  function startDragLeft(e: DragStartEventLike): void {
    beginDrag('left', e)
  }

  function startDragRight(e: DragStartEventLike): void {
    beginDrag('right', e)
  }

  const leftPanelStyle = computed<CSSProperties>(() => (
    leftCollapsed.value ? {} : { width: `${fit.value.left}px`, flexBasis: `${fit.value.left}px` }
  ))

  const rightPanelStyle = computed<CSSProperties>(() => (
    rightCollapsed.value ? {} : { width: `${fit.value.right}px`, flexBasis: `${fit.value.right}px` }
  ))

  return {
    leftWidth,
    rightWidth,
    leftCollapsed,
    rightCollapsed,
    dragging,
    isZen,
    setPanelBudget,
    needsPages,
    leftPanelStyle,
    rightPanelStyle,
    toggleLeft,
    toggleRight,
    toggleZen,
    startDragLeft,
    startDragRight,
    stopDrag,
    setLeftWidth,
    setRightWidth,
    resetLeft,
    resetRight,
    clampToViewport,
  }
}

export type WorkspacePanels = ReturnType<typeof createWorkspacePanels>

let _singleton: WorkspacePanels | null = null

export function useWorkspacePanels(): WorkspacePanels {
  if (!_singleton) _singleton = createWorkspacePanels()
  return _singleton
}

export function resetWorkspacePanelsSingletonForTest(): void {
  _singleton?.stopDrag()
  _singleton = null
}
