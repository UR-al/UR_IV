import { describe, expect, it } from 'vitest'
import { regionFromDrag, changeBox, regionPayload, type InpaintRegion } from './inpaintRegions'

describe('source-pixel inpaint boxes', () => {
  it('normalizes reverse drags, clips at the canvas, and ignores an empty click', () => {
    expect(regionFromDrag({ x: 10.4, y: 12 }, { x: -5, y: 99 }, 20, 18)).toEqual({ x: 0, y: 12, width: 10, height: 6 })
    expect(regionFromDrag({ x: 5, y: 1 }, { x: 5, y: 1 }, 20, 18)).toBeNull()
  })

  it('keeps editable geometry in bounds and sends each region with its own controls', () => {
    const box: InpaintRegion = { x: 3, y: 4, width: 6, height: 7, id: 1, kind: 'edit', caption: 'red sleeve', denoise: 0 }
    expect(changeBox(box, 'x', 99, 20, 20).x).toBe(14)
    expect(changeBox(box, 'height', 99, 20, 20).height).toBe(16)
    expect(regionPayload([box, { ...box, id: 2, kind: 'protect' }])).toEqual({
      region_boxes: [{ x: 3, y: 4, width: 6, height: 7, caption: 'red sleeve', denoise: 0 }],
      protected_boxes: [{ x: 3, y: 4, width: 6, height: 7 }],
    })
  })
})
