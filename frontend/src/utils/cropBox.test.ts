import { describe, expect, it } from 'vitest'
import { applyCropDrag, fitCropToRatio, hitTestCropHandle, initialCropRect } from './cropBox'
import { invertMaskData, morphMaskData } from './maskOps'

describe('cropBox geometry', () => {
  it('initializes centered crop rectangles for free and locked aspect ratios', () => {
    const free = initialCropRect(1000, 800, null)
    expect(free.x).toBeGreaterThan(0)
    expect(free.w).toBeLessThan(1000)

    const sq = initialCropRect(1000, 800, 1)
    expect(sq.w).toBe(sq.h)
    expect(sq.x + sq.w).toBeLessThanOrEqual(1000)
    expect(sq.y + sq.h).toBeLessThanOrEqual(800)

    const wide = initialCropRect(800, 1000, 16 / 9)
    expect(Math.abs(wide.w / wide.h - 16 / 9)).toBeLessThan(0.05)
  })

  it('locks ratio when dragging corner handle and clamps inside image bounds', () => {
    const start = { x: 100, y: 100, w: 400, h: 400 }
    const resized = applyCropDrag(start, 'se', -120, -60, 1000, 800, 1)
    expect(resized.w).toBe(resized.h)
    expect(resized.x).toBe(100)
    expect(resized.y).toBe(100)

    const moved = applyCropDrag(start, 'move', 900, -500, 1000, 800, 1)
    expect(moved.x).toBe(600)
    expect(moved.y).toBe(0)
    expect(moved.w).toBe(400)
  })

  it('refits existing rect to new aspect ratio and hit-tests corners + interior', () => {
    const refit = fitCropToRatio({ x: 100, y: 100, w: 400, h: 400 }, 1000, 800, 16 / 9)
    expect(Math.abs(refit.w / refit.h - 16 / 9)).toBeLessThan(0.05)
    expect(hitTestCropHandle(refit, refit.x, refit.y, 10)).toBe('nw')
    expect(hitTestCropHandle(refit, refit.x + refit.w / 2, refit.y + refit.h / 2, 10)).toBe('move')
  })
})

describe('maskOps invert & morph', () => {
  it('inverts and dilates/erodes a centered square mask accurately', () => {
    const w = 15, h = 15
    const data = new Uint8Array(w * h)
    for (let y = 5; y < 10; y++) for (let x = 5; x < 10; x++) data[y * w + x] = 255

    const grown = morphMaskData(data, w, h, 2)
    expect(grown).toBe(9 * 9)
    expect(data[3 * w + 3]).toBe(255)
    expect(data[2 * w + 2]).toBe(0)

    const shrunk = morphMaskData(data, w, h, -2)
    expect(shrunk).toBe(5 * 5)
    expect(data[5 * w + 5]).toBe(255)
    expect(data[4 * w + 4]).toBe(0)

    const inverted = invertMaskData(data)
    expect(inverted).toBe(w * h - 25)
    expect(data[0]).toBe(255)
    expect(data[7 * w + 7]).toBe(0)
  })
})
