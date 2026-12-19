import { describe, expect, it } from 'vitest'
import { edgeHistoryIndex, historyGrid, historyPageOf, historyPageSlice, resizeHistoryPage, stepHistoryIndex } from './historyNav'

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
