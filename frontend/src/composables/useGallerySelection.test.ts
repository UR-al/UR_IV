import { describe, expect, it } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import { useGallerySelection } from './useGallerySelection'

describe('useGallerySelection', () => {
  it('toggles single items via checkbox or Ctrl/Meta+Click and ignores plain click', () => {
    const items = ref(['C:/img/1.png', 'C:/img/2.png', 'C:/img/3.png'])
    const sel = useGallerySelection({ orderedItems: () => items.value })

    expect(sel.handleItemClick('C:/img/1.png', {})).toBe(false)
    expect(sel.selectedCount.value).toBe(0)

    expect(sel.handleItemClick('C:/img/1.png', { ctrlKey: true })).toBe(true)
    expect(sel.isSelected('C:/img/1.png')).toBe(true)
    expect(sel.selectedCount.value).toBe(1)

    expect(sel.handleItemClick('C:/img/3.png', { metaKey: true })).toBe(true)
    expect(sel.selectedOrdered.value).toEqual(['C:/img/1.png', 'C:/img/3.png'])

    sel.handleCheckboxClick('C:/img/1.png')
    expect(sel.isSelected('C:/img/1.png')).toBe(false)
    expect(sel.selectedOrdered.value).toEqual(['C:/img/3.png'])
  })

  it('supports forward and backward Shift+Click contiguous range selection across displaySource order', () => {
    const items = ref(['a.png', 'b.png', 'c.png', 'd.png', 'e.png'])
    const sel = useGallerySelection({ orderedItems: () => items.value })

    sel.toggle('b.png')
    expect(sel.handleItemClick('d.png', { shiftKey: true })).toBe(true)
    expect(sel.selectedOrdered.value).toEqual(['b.png', 'c.png', 'd.png'])

    // Reverse range from anchor 'b.png' to 'a.png' replaces previous non-additive range
    expect(sel.handleItemClick('a.png', { shiftKey: true })).toBe(true)
    expect(sel.selectedOrdered.value).toEqual(['a.png', 'b.png'])

    // Additive Ctrl+Shift range extends selection
    expect(sel.handleItemClick('d.png', { shiftKey: true, ctrlKey: true })).toBe(true)
    expect(sel.selectedOrdered.value).toEqual(['a.png', 'b.png', 'c.png', 'd.png'])
  })

  it('supports Shift+Checkbox additive range selection and fallback when no anchor exists', () => {
    const items = ref(['1.png', '2.png', '3.png', '4.png'])
    const sel = useGallerySelection({ orderedItems: () => items.value })

    // No anchor yet -> selects clicked item and sets anchor
    sel.handleCheckboxClick('2.png', { shiftKey: true })
    expect(sel.selectedOrdered.value).toEqual(['2.png'])

    // Now anchor is 2.png -> Shift+checkbox on 4.png selects 2, 3, 4
    sel.handleCheckboxClick('4.png', { shiftKey: true })
    expect(sel.selectedOrdered.value).toEqual(['2.png', '3.png', '4.png'])
  })

  it('computes canCompare and comparePair only when exactly 2 comparable images are selected', () => {
    const items = ref(['a.png', 'b.webp', 'c.mp4', 'd.jpg'])
    const isImage = (p: string) => !p.endsWith('.mp4')
    const sel = useGallerySelection({ orderedItems: () => items.value, isComparable: isImage })

    sel.toggle('a.png')
    expect(sel.canCompare.value).toBe(false)
    expect(sel.comparePair.value).toBeNull()

    sel.toggle('c.mp4')
    expect(sel.selectedCount.value).toBe(2)
    expect(sel.canCompare.value).toBe(false) // video cannot compare in CompareSlider

    sel.toggle('c.mp4')
    sel.toggle('d.jpg')
    expect(sel.canCompare.value).toBe(true)
    expect(sel.comparePair.value).toEqual(['a.png', 'd.jpg'])

    sel.toggle('b.webp')
    expect(sel.selectedCount.value).toBe(3)
    expect(sel.canCompare.value).toBe(false)
  })

  it('selectAll, clear, removePaths, renamePath, and auto-prunes stale paths on folder change', async () => {
    const items = ref(['D:/dirA/1.png', 'D:/dirA/2.png', 'D:/dirA/3.png'])
    const scope = effectScope()
    const sel = scope.run(() => useGallerySelection({ orderedItems: () => items.value }))!

    sel.selectAll()
    expect(sel.isAllSelected.value).toBe(true)
    expect(sel.selectedCount.value).toBe(3)

    // Path normalization works on backslash / case differences
    sel.removePaths(['d:\\dirA\\2.PNG'])
    expect(sel.selectedOrdered.value).toEqual(['D:/dirA/1.png', 'D:/dirA/3.png'])

    // Rename preserves selection
    items.value = ['D:/dirA/1_renamed.png', 'D:/dirA/2.png', 'D:/dirA/3.png']
    sel.renamePath('D:/dirA/1.png', 'D:/dirA/1_renamed.png')
    await nextTick()
    expect(sel.selectedOrdered.value).toEqual(['D:/dirA/1_renamed.png', 'D:/dirA/3.png'])

    // Folder change automatically prunes stale selections
    items.value = ['D:/dirB/new1.png', 'D:/dirB/new2.png']
    await nextTick()
    expect(sel.selectedCount.value).toBe(0)
    expect(sel.hasSelection.value).toBe(false)
    expect(sel.anchorPath.value).toBeNull()

    sel.selectAll()
    expect(sel.selectedCount.value).toBe(2)
    sel.clear()
    expect(sel.selectedCount.value).toBe(0)

    scope.stop()
  })
})
