import { dragRect, type Point } from './maskOps'

export type RegionKind = 'edit' | 'protect'
export interface PixelBox { x: number; y: number; width: number; height: number }
export interface InpaintRegion extends PixelBox {
  id: number
  kind: RegionKind
  caption: string
  denoise: number
}

export function regionFromDrag(a: Point, b: Point, width: number, height: number): PixelBox | null {
  const clamp = (n: number, max: number) => Math.min(max, Math.max(0, n))
  const { x1, y1, x2, y2 } = dragRect(clamp(a.x, width), clamp(a.y, height), clamp(b.x, width), clamp(b.y, height))
  return x2 > x1 && y2 > y1 ? { x: x1, y: y1, width: x2 - x1, height: y2 - y1 } : null
}

export function changeBox(box: PixelBox, key: keyof PixelBox, n: number, w: number, h: number): PixelBox {
  if (!Number.isFinite(n)) return box
  const limits = { x: w - box.width, y: h - box.height, width: w - box.x, height: h - box.y }
  return { ...box, [key]: Math.max(key === 'x' || key === 'y' ? 0 : 1, Math.min(limits[key], Math.round(n))) }
}

export function regionPayload(boxes: InpaintRegion[]) {
  const geometry = ({ x, y, width, height }: PixelBox) => ({ x, y, width, height })
  return {
    region_boxes: boxes.filter(b => b.kind === 'edit').map(b => ({ ...geometry(b), caption: b.caption, denoise: b.denoise })),
    protected_boxes: boxes.filter(b => b.kind === 'protect').map(geometry),
  }
}
