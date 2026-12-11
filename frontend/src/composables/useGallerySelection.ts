/**
 * 갤러리·즐겨찾기 다중 선택 컴포저블.
 *
 * 지원 제스처:
 *  - 체크박스 클릭: 단일 항목 토글 (Shift+체크박스는 앵커 기준 연속 범위 추가)
 *  - Ctrl+Click / Cmd+Click: 단일 항목 토글
 *  - Shift+Click: 정렬·필터된 displaySource 순서대로 연속 범위 선택(정방향·역방향 모두)
 *  - 전체 선택 / 선택 해제 / 폴더 변경·삭제·필터 시 stale 경로 자동 정리
 *
 * 경로 비교는 imagePathKey('/' vs '\\', 대소문자 정규화)를 써서 백엔드 응답 경로와 어긋나지 않는다.
 */
import { computed, getCurrentScope, ref, watch, type ComputedRef, type Ref } from 'vue'
import { imagePathKey } from '../utils/imageDeleteResult'

export interface GallerySelectionClickLike {
  ctrlKey?: boolean
  metaKey?: boolean
  shiftKey?: boolean
}

export interface GallerySelectionOptions {
  /** 현재 화면 순서대로 표시·선택 가능한 항목 목록(예: displaySource). */
  orderedItems: () => readonly string[]
  /** 2장 A/B 비교 가능 여부 판정(기본: 모든 항목 허용. 갤러리는 정지 이미지 isImage 전달). */
  isComparable?: (path: string) => boolean
}

export interface GallerySelectionController {
  /** 선택된 정규화 키 집합(반응형). */
  selectedKeys: Ref<Set<string>>
  /** 마지막으로 토글·선택한 기준 경로(Shift 범위 선택 앵커). */
  anchorPath: Ref<string | null>
  /** 현재 orderedItems 순서대로 정렬된 선택 경로 배열. */
  selectedOrdered: ComputedRef<string[]>
  selectedCount: ComputedRef<number>
  hasSelection: ComputedRef<boolean>
  isAllSelected: ComputedRef<boolean>
  /** 정확히 비교 가능한 2장이 선택됐을 때 true. */
  canCompare: ComputedRef<boolean>
  /** canCompare 가 true 일 때 [beforePath, afterPath], 아니면 null. */
  comparePair: ComputedRef<[string, string] | null>
  isSelected: (path: string) => boolean
  toggle: (path: string) => void
  selectRangeTo: (targetPath: string, additive?: boolean) => void
  handleCheckboxClick: (path: string, event?: GallerySelectionClickLike) => void
  /** 카드 클릭 처리 — 다중 선택 제스처(Ctrl/Cmd/Shift)를 소비했으면 true, 일반 클릭이면 false. */
  handleItemClick: (path: string, event?: GallerySelectionClickLike) => boolean
  selectAll: () => void
  clear: () => void
  removePaths: (paths: readonly string[]) => void
  renamePath: (oldPath: string, newPath: string) => void
  prune: (validItems?: readonly string[]) => void
}

export function useGallerySelection(options: GallerySelectionOptions): GallerySelectionController {
  const isComparable = options.isComparable ?? (() => true)
  const selectedKeys = ref<Set<string>>(new Set())
  const anchorPath = ref<string | null>(null)

  const selectedOrdered = computed<string[]>(() => {
    const keys = selectedKeys.value
    if (keys.size === 0) return []
    const items = options.orderedItems()
    const out: string[] = []
    const emitted = new Set<string>()
    for (const item of items) {
      const k = imagePathKey(item)
      if (keys.has(k) && !emitted.has(k)) {
        emitted.add(k)
        out.push(item)
      }
    }
    return out
  })

  const selectedCount = computed(() => selectedOrdered.value.length)
  const hasSelection = computed(() => selectedCount.value > 0)
  const isAllSelected = computed(() => {
    const items = options.orderedItems()
    return items.length > 0 && selectedCount.value === items.length
  })

  const comparePair = computed<[string, string] | null>(() => {
    const list = selectedOrdered.value
    if (list.length !== 2) return null
    if (!isComparable(list[0]) || !isComparable(list[1])) return null
    return [list[0], list[1]]
  })

  const canCompare = computed(() => comparePair.value !== null)

  function isSelected(path: string): boolean {
    if (!path || selectedKeys.value.size === 0) return false
    return selectedKeys.value.has(imagePathKey(path))
  }

  function replaceKeys(next: Set<string>) {
    selectedKeys.value = next
    if (next.size === 0) anchorPath.value = null
  }

  function toggle(path: string): void {
    if (!path) return
    const key = imagePathKey(path)
    const next = new Set(selectedKeys.value)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    selectedKeys.value = next
    anchorPath.value = next.size > 0 ? path : null
  }

  function selectRangeTo(targetPath: string, additive = false): void {
    if (!targetPath) return
    const items = options.orderedItems()
    const targetKey = imagePathKey(targetPath)
    const targetIdx = items.findIndex(item => imagePathKey(item) === targetKey)
    if (targetIdx < 0) return

    const anchorKey = anchorPath.value ? imagePathKey(anchorPath.value) : ''
    const anchorIdx = anchorKey
      ? items.findIndex(item => imagePathKey(item) === anchorKey)
      : -1

    if (anchorIdx < 0) {
      const next = additive ? new Set(selectedKeys.value) : new Set<string>()
      next.add(targetKey)
      selectedKeys.value = next
      anchorPath.value = items[targetIdx]
      return
    }

    const from = Math.min(anchorIdx, targetIdx)
    const to = Math.max(anchorIdx, targetIdx)
    const next = additive ? new Set(selectedKeys.value) : new Set<string>()
    for (let i = from; i <= to; i++) {
      next.add(imagePathKey(items[i]))
    }
    selectedKeys.value = next
  }

  function handleCheckboxClick(path: string, event?: GallerySelectionClickLike): void {
    if (event?.shiftKey && anchorPath.value) {
      selectRangeTo(path, true)
      return
    }
    toggle(path)
  }

  function handleItemClick(path: string, event?: GallerySelectionClickLike): boolean {
    if (!event) return false
    const ctrlOrMeta = Boolean(event.ctrlKey || event.metaKey)
    if (event.shiftKey) {
      selectRangeTo(path, ctrlOrMeta)
      return true
    }
    if (ctrlOrMeta) {
      toggle(path)
      return true
    }
    return false
  }

  function selectAll(): void {
    const items = options.orderedItems()
    if (items.length === 0) {
      clear()
      return
    }
    const next = new Set<string>()
    for (const item of items) next.add(imagePathKey(item))
    selectedKeys.value = next
    if (!anchorPath.value || !items.some(item => imagePathKey(item) === imagePathKey(anchorPath.value!))) {
      anchorPath.value = items[0]
    }
  }

  function clear(): void {
    if (selectedKeys.value.size === 0 && anchorPath.value === null) return
    replaceKeys(new Set())
  }

  function removePaths(paths: readonly string[]): void {
    if (!paths.length || selectedKeys.value.size === 0) return
    const drop = new Set(paths.map(imagePathKey))
    let changed = false
    const next = new Set<string>()
    for (const key of selectedKeys.value) {
      if (drop.has(key)) changed = true
      else next.add(key)
    }
    if (!changed) return
    selectedKeys.value = next
    if (anchorPath.value && drop.has(imagePathKey(anchorPath.value))) {
      anchorPath.value = selectedOrdered.value[0] ?? null
    }
  }

  function renamePath(oldPath: string, newPath: string): void {
    if (!oldPath || !newPath) return
    const oldKey = imagePathKey(oldPath)
    const newKey = imagePathKey(newPath)
    if (selectedKeys.value.has(oldKey)) {
      const next = new Set(selectedKeys.value)
      next.delete(oldKey)
      next.add(newKey)
      selectedKeys.value = next
    }
    if (anchorPath.value && imagePathKey(anchorPath.value) === oldKey) {
      anchorPath.value = newPath
    }
  }

  function prune(validItems?: readonly string[]): void {
    if (selectedKeys.value.size === 0 && anchorPath.value === null) return
    const list = validItems ?? options.orderedItems()
    const valid = new Set(list.map(imagePathKey))
    let changed = false
    const next = new Set<string>()
    for (const key of selectedKeys.value) {
      if (valid.has(key)) next.add(key)
      else changed = true
    }
    if (changed) selectedKeys.value = next
    if (anchorPath.value && !valid.has(imagePathKey(anchorPath.value))) {
      anchorPath.value = selectedOrdered.value[0] ?? null
    }
  }

  if (getCurrentScope()) {
    watch(options.orderedItems, (list) => {
      prune(list)
    })
  }

  return {
    selectedKeys,
    anchorPath,
    selectedOrdered,
    selectedCount,
    hasSelection,
    isAllSelected,
    canCompare,
    comparePair,
    isSelected,
    toggle,
    selectRangeTo,
    handleCheckboxClick,
    handleItemClick,
    selectAll,
    clear,
    removePaths,
    renamePath,
    prune,
  }
}
