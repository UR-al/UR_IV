import { describe, expect, it } from 'vitest'
import { edgeHistoryIndex, historyGrid, historyPageOf, historyPageSlice, resizeHistoryPage, stepHistoryIndex, workspaceHistoryLayout } from './historyNav'
import { normalizePreview } from '../theme/controls/previewOptions'

const LIST = ['a', 'b', 'c', 'd']

describe('stepHistoryIndex', () => {
  it('starts from the newest when nothing (or something unknown) is selected', () => {
    expect(stepHistoryIndex(LIST, '', 1)).toBe(0)
    expect(stepHistoryIndex(LIST, 'zzz', -1)).toBe(0)
  })
  it('moves one step and stops at both ends', () => {
    expect(stepHistoryIndex(LIST, 'b', 1)).toBe(2)
    expect(stepHistoryIndex(LIST, 'b', -1)).toBe(0)
    expect(stepHistoryIndex(LIST, 'a', -1)).toBe(0)
    expect(stepHistoryIndex(LIST, 'd', 1)).toBe(3)
  })
  it('has nothing to do on an empty list', () => {
    expect(stepHistoryIndex([], 'a', 1)).toBeNull()
  })
})

describe('edgeHistoryIndex', () => {
  it('jumps to the newest or the oldest', () => {
    expect(edgeHistoryIndex(LIST, 'top')).toBe(0)
    expect(edgeHistoryIndex(LIST, 'bottom')).toBe(3)
    expect(edgeHistoryIndex([], 'top')).toBeNull()
  })
})

describe('paging', () => {
  it('defaults T2I to one full-width column even with the old 68px preview setting or a wider panel', () => {
    for (const saved of [undefined, { size: 68 }, { size: 114 }, { t2iHistory: 'unknown' }]) {
      const options = normalizePreview(saved)
      for (const [width, perPage] of [[147, 5], [191, 5], [323, 3]]) {
        expect(workspaceHistoryLayout('t2i', true, options, { width, height: 612 }))
          .toEqual({ grid: false, columns: 1, perPage })
      }
    }
  })
  it('reduces the number of cards on short screens instead of squeezing all five', () => {
    const layout = (height: number) => workspaceHistoryLayout('t2i', true, normalizePreview(), { width: 191, height })
    expect(layout(375)).toEqual({ grid: false, columns: 1, perPage: 3 })
    expect(layout(80).perPage).toBe(1)
    expect(layout(0).perPage).toBe(5)
  })
  it('gives wide single-column cards more height on phones and tablets', () => {
    const layout = (width: number, height: number) =>
      workspaceHistoryLayout('t2i', true, normalizePreview(), { width, height })
    expect(layout(359, 602)).toEqual({ grid: false, columns: 1, perPage: 3 })
    expect(layout(639, 480)).toEqual({ grid: false, columns: 1, perPage: 2 })
    expect(layout(323, 866)).toEqual({ grid: false, columns: 1, perPage: 5 })
  })
  it('uses the stored tile size in grid mode and keeps the other workspaces unchanged', () => {
    const box = { width: 191, height: 612 }
    const grid = { grid: true, columns: 2, perPage: 16 }
    const options = normalizePreview({ size: 68, t2iHistory: 'grid' })
    expect(workspaceHistoryLayout('t2i', true, options, box)).toEqual(grid)
    expect(workspaceHistoryLayout('t2i', true, { ...options, size: 122 }, box)).toEqual({ grid: true, columns: 1, perPage: 4 })
    for (const tab of ['i2i', 'inpaint']) {
      expect(workspaceHistoryLayout(tab, true, normalizePreview(), box)).toEqual(grid)
      expect(workspaceHistoryLayout(tab, false, options, box)).toEqual({ grid: false, columns: 1, perPage: 5 })
    }
  })

  it('counts full squares only, including the gap between neighbouring cards', () => {
    expect(historyGrid(144, 220, 68)).toEqual({ columns: 2, perPage: 6 })
    expect(historyGrid(143.95, 219.99, 68)).toEqual({ columns: 1, perPage: 2 })
    expect(historyGrid(0, 0, 136)).toEqual({ columns: 1, perPage: 1 })
  })

  it('anchors an on-page selection but keeps the browsing position if selection is elsewhere', () => {
    expect(resizeHistoryPage(2, 14, 5, 97, 31)).toBe(6)
    expect(resizeHistoryPage(2, 14, 5, 97, 4)).toBe(5)
    expect(resizeHistoryPage(2, 14, 5, 97, 42)).toBe(5)
    expect(resizeHistoryPage(2, 14, 5, 8, -1)).toBe(1)
    expect(resizeHistoryPage(2, 14, 5, 0, -1)).toBe(0)
  })

  it('finds the page of an index and slices a page', () => {
    expect(historyPageOf(0, 5)).toBe(0)
    expect(historyPageOf(4, 5)).toBe(0)
    expect(historyPageOf(5, 5)).toBe(1)
    expect(historyPageSlice(['1', '2', '3', '4', '5', '6', '7'], 1, 5)).toEqual(['6', '7'])
    expect(historyPageSlice(['1', '2'], 3, 5)).toEqual([])
  })
})
