import type { PreviewOptions } from '../theme/controls/previewOptions'

/**
 * 오른쪽 히스토리 스트립의 키보드 이동(↑/↓, 보조키+↑/↓) — 순수 인덱스 계산(App.vue 에서 추출).
 * 목록의 0 번이 최신이다.
 */

/**
 * 지금 보는 그림에서 한 칸 이동할 인덱스. 선택이 없거나 목록에 없으면 첫 그림(0)부터,
 * 끝에서는 멈춘다. 빈 목록이면 null.
 */
export function stepHistoryIndex(list: readonly string[], current: string, dir: number): number | null {
  if (!list.length) return null
  const idx = list.indexOf(current)
  if (idx < 0) return 0
  return Math.min(list.length - 1, Math.max(0, idx + dir))
}

/** 맨 위(top = 최신) / 맨 아래(bottom = 가장 오래됨). 빈 목록이면 null. */
export function edgeHistoryIndex(list: readonly string[], edge: 'top' | 'bottom' | string): number | null {
  if (!list.length) return null
  return edge === 'top' ? 0 : list.length - 1
}

/** 인덱스가 들어 있는 페이지 번호 */
export function historyPageOf(index: number, perPage: number): number {
  return Math.floor(index / perPage)
}

/** 한 페이지에 보이는 항목 */
export function historyPageSlice<T>(list: readonly T[], page: number, perPage: number): T[] {
  const start = page * perPage
  return list.slice(start, start + perPage)
}

const HISTORY_GAP = 8
export const HISTORY_COLUMN_MAX_WIDTH = 440

/** Keep the five full-width cards on desktop. In compact workspaces the
 * history takes the whole screen, so allow more height per thumbnail. */
export function workspaceHistoryLayout(
  tab: string, themed: boolean, options: Pick<PreviewOptions, 't2iHistory' | 'size'>,
  { width, height }: { width: number; height: number },
) {
  const grid = tab === 't2i' ? options.t2iHistory === 'grid' : themed
  if (grid && width > 0 && height > 0) return { grid, ...historyGrid(width, height, options.size) }
  const minHeight = Math.max(96, Math.min(width, HISTORY_COLUMN_MAX_WIDTH) / 2)
  const perPage = tab === 't2i' && height > 0 ? Math.min(5, fitCount(height, minHeight, HISTORY_GAP)) : 5
  return { grid, columns: 1, perPage }
}

function fitCount(space: number, size: number, gap: number) {
  return Math.max(1, Math.floor((space + gap) / (size + gap)))
}

// The observer reports the content box, without padding or scrollbars.
export function historyGrid(width: number, height: number, size: number, gap = HISTORY_GAP) {
  const columns = fitCount(width, size, gap)
  const rows = fitCount(height, size, gap)
  return { columns, perPage: columns * rows }
}

/** When the user is browsing a different page, keep that page's first item in view. */
export function resizeHistoryPage(page: number, oldSize: number, newSize: number, length: number, selected: number) {
  const first = page * oldSize
  const anchor = selected >= first && selected < first + oldSize ? selected : first
  return historyPageOf(Math.max(0, Math.min(length - 1, anchor)), newSize)
}
