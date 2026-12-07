/**
 * 다중 드로잉 레이어(최대 5장) — 원본을 건드리지 않는 별도 레이어 스택과 11개 도구의 상태 기계.
 *
 * - 레이어별 표시/숨김, 개별 불투명도(0~100%), 블렌드 모드(일반/곱하기/스크린/오버레이/부드러운 빛)
 * - 브러시 경도(hardness 0~100%: 95% 미만이면 방사형 소프트 에어브러시)
 * - 드로잉 전용 지우개(`draw_eraser`, destination-out) — 마스크나 원본은 건드리지 않음
 * - 텍스트 외곽선(textStroke)·배경 알약(textBg)·글꼴 선택(textFont)
 * - `getOverlayBase64()` 는 보이는 모든 레이어를 합성해 단일 PNG 로 내보내므로
 *   기존 저장·자동저장·병합·전송 파이프라인과 100% 호환된다.
 */
import { ref } from 'vue'
import { floodFillMask, gradientLine, hexToRgb, normalizedRect, rgbToHex } from '../utils/drawTools'

export type LayerBlendMode = 'source-over' | 'multiply' | 'screen' | 'overlay' | 'soft-light'

export const LAYER_BLEND_MODES: ReadonlyArray<{ id: LayerBlendMode; label: string }> = [
  { id: 'source-over', label: '일반' },
  { id: 'multiply', label: '곱하기' },
  { id: 'screen', label: '스크린' },
  { id: 'overlay', label: '오버레이' },
  { id: 'soft-light', label: '부드러운 빛' },
]

export const DRAW_TEXT_FONTS: readonly string[] = [
  'Pretendard',
  'Malgun Gothic',
  'Noto Sans KR',
  'Noto Serif KR',
  'Arial',
  'Georgia',
  'Consolas',
]

export interface DrawLayerMeta {
  id: string
  name: string
  visible: boolean
  /** 0~100 */
  opacity: number
  blendMode: LayerBlendMode
}

export interface DrawParams {
  tool: string
  color: string
  /** 브러시 지름(이미지 픽셀) */
  size: number
  /** 0~1 */
  opacity: number
  filled: boolean
  gradientEnd: string
  /** 0~100 (기본 100 = 단단한 브러시, 낮을수록 부드러운 에어브러시) */
  hardness?: number
  /** 텍스트 도구 전용 옵션 */
  textFont?: string
  textStroke?: boolean
  textStrokeColor?: string
  textBg?: boolean
}

interface Bounds {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

interface UndoEntry {
  layerId: string
  x: number
  y: number
  data: ImageData
}

interface InternalLayer extends DrawLayerMeta {
  canvas: HTMLCanvasElement
  ctx: CanvasRenderingContext2D | null
}

const MAX_LAYERS = 5
const UNDO_MAX_STEPS = 24
const UNDO_MAX_BYTES = 64 * 1024 * 1024
const FILL_TOLERANCE = 20

export function useDrawLayer(options: {
  baseCanvas: () => HTMLCanvasElement | null
  visibleCanvas: () => HTMLCanvasElement | null
  params: () => DrawParams
  onColorPicked: (hex: string) => void
}) {
  const hasContent = ref(false)
  const hasHeal = ref(false)
  const undoCount = ref(0)
  const revision = ref(0)
  const textAnchor = ref<{ x: number; y: number } | null>(null)

  let layerSeq = 1
  const layerStore: InternalLayer[] = []
  const layers = ref<DrawLayerMeta[]>([])
  const activeLayerId = ref<string>('')

  const scratch = document.createElement('canvas')
  const heal = document.createElement('canvas')
  const cloneSource = document.createElement('canvas')
  const sampleBuffer = document.createElement('canvas')
  const exportBuffer = document.createElement('canvas')

  let scratchCtx: CanvasRenderingContext2D | null = null
  let healCtx: CanvasRenderingContext2D | null = null

  const undoStack: UndoEntry[] = []
  let undoBytes = 0

  let active = false
  let startX = 0
  let startY = 0
  let lastX = 0
  let lastY = 0
  let strokeBounds: Bounds | null = null
  let cloneAnchor: { x: number; y: number } | null = null
  let cloneOffset: { x: number; y: number } | null = null
  let widthPx = 0
  let heightPx = 0

  function makeLayer(name?: string): InternalLayer {
    const id = `layer-${layerSeq}`
    const label = name || `레이어 ${layerSeq}`
    layerSeq++
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, widthPx)
    canvas.height = Math.max(1, heightPx)
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    return { id, name: label, visible: true, opacity: 100, blendMode: 'source-over', canvas, ctx }
  }

  function syncLayersMeta() {
    layers.value = layerStore.map(({ id, name, visible, opacity, blendMode }) => ({
      id, name, visible, opacity, blendMode,
    }))
  }

  function getActiveLayer(): InternalLayer | null {
    if (!layerStore.length) return null
    return layerStore.find((l) => l.id === activeLayerId.value) ?? layerStore[layerStore.length - 1]
  }

  function ensureBaseLayer() {
    if (!layerStore.length) {
      const first = makeLayer('레이어 1')
      layerStore.push(first)
      activeLayerId.value = first.id
      syncLayersMeta()
    }
  }

  ensureBaseLayer()

  function size() {
    return { w: widthPx, h: heightPx }
  }

  function resize(width: number, height: number) {
    widthPx = Math.max(0, Math.round(width))
    heightPx = Math.max(0, Math.round(height))
    layerSeq = 1
    layerStore.length = 0
    const base = makeLayer('레이어 1')
    layerStore.push(base)
    activeLayerId.value = base.id
    syncLayersMeta()

    for (const canvas of [scratch, heal, cloneSource, exportBuffer]) {
      canvas.width = Math.max(1, widthPx)
      canvas.height = Math.max(1, heightPx)
    }
    scratchCtx = scratch.getContext('2d')
    healCtx = heal.getContext('2d')
    undoStack.length = 0
    undoBytes = 0
    undoCount.value = 0
    hasContent.value = false
    hasHeal.value = false
    textAnchor.value = null
    cloneAnchor = null
    cloneOffset = null
    revision.value++
    render()
  }

  function clear() {
    const { w, h } = size()
    for (const l of layerStore) l.ctx?.clearRect(0, 0, w, h)
    scratchCtx?.clearRect(0, 0, w, h)
    healCtx?.clearRect(0, 0, w, h)
    undoStack.length = 0
    undoBytes = 0
    undoCount.value = 0
    hasContent.value = false
    hasHeal.value = false
    textAnchor.value = null
    revision.value++
    render()
  }

  function clearHeal() {
    const { w, h } = size()
    healCtx?.clearRect(0, 0, w, h)
    hasHeal.value = false
    render()
  }

  // ── 레이어 관리 API ────────────────────────────────────────────────────────

  function addLayer(name?: string): boolean {
    if (layerStore.length >= MAX_LAYERS) return false
    const next = makeLayer(name)
    layerStore.push(next)
    activeLayerId.value = next.id
    syncLayersMeta()
    revision.value++
    render()
    return true
  }

  function duplicateLayer(id?: string): boolean {
    if (layerStore.length >= MAX_LAYERS) return false
    const src = id ? layerStore.find((l) => l.id === id) : getActiveLayer()
    if (!src) return false
    const dup = makeLayer(`${src.name} 복사`)
    dup.opacity = src.opacity
    dup.blendMode = src.blendMode
    dup.visible = src.visible
    dup.ctx?.drawImage(src.canvas, 0, 0)
    const idx = layerStore.indexOf(src)
    layerStore.splice(idx + 1, 0, dup)
    activeLayerId.value = dup.id
    syncLayersMeta()
    hasContent.value = hasAnyLayerPixels()
    revision.value++
    render()
    return true
  }

  function removeLayer(id?: string): boolean {
    if (layerStore.length <= 1) {
      // 마지막 1장은 지우지 않고 내용만 비운다
      clear()
      return true
    }
    const targetId = id || activeLayerId.value
    const idx = layerStore.findIndex((l) => l.id === targetId)
    if (idx < 0) return false
    layerStore.splice(idx, 1)
    for (let i = undoStack.length - 1; i >= 0; i--) {
      if (undoStack[i].layerId === targetId) {
        undoBytes -= undoStack[i].data.data.byteLength
        undoStack.splice(i, 1)
      }
    }
    undoCount.value = undoStack.length
    if (activeLayerId.value === targetId) {
      activeLayerId.value = layerStore[Math.max(0, idx - 1)].id
    }
    syncLayersMeta()
    hasContent.value = hasAnyLayerPixels()
    revision.value++
    render()
    return true
  }

  function selectLayer(id: string) {
    if (layerStore.some((l) => l.id === id)) activeLayerId.value = id
  }

  function setLayerVisible(id: string, visible: boolean) {
    const l = layerStore.find((item) => item.id === id)
    if (!l || l.visible === visible) return
    l.visible = visible
    syncLayersMeta()
    revision.value++
    render()
  }

  function setLayerOpacity(id: string, opacity: number) {
    const l = layerStore.find((item) => item.id === id)
    const clamped = Math.max(0, Math.min(100, Math.round(opacity)))
    if (!l || l.opacity === clamped) return
    l.opacity = clamped
    syncLayersMeta()
    revision.value++
    render()
  }

  function setLayerBlendMode(id: string, blendMode: LayerBlendMode) {
    const l = layerStore.find((item) => item.id === id)
    if (!l || l.blendMode === blendMode) return
    l.blendMode = blendMode
    syncLayersMeta()
    revision.value++
    render()
  }

  function moveLayer(id: string, dir: -1 | 1): boolean {
    const idx = layerStore.findIndex((l) => l.id === id)
    const nextIdx = idx + dir
    if (idx < 0 || nextIdx < 0 || nextIdx >= layerStore.length) return false
    const [item] = layerStore.splice(idx, 1)
    layerStore.splice(nextIdx, 0, item)
    syncLayersMeta()
    revision.value++
    render()
    return true
  }

  function mergeDownLayer(id?: string): boolean {
    const targetId = id || activeLayerId.value
    const idx = layerStore.findIndex((l) => l.id === targetId)
    if (idx <= 0) return false
    const upper = layerStore[idx]
    const lower = layerStore[idx - 1]
    if (!lower.ctx) return false
    if (upper.visible && upper.opacity > 0) {
      lower.ctx.save()
      lower.ctx.globalAlpha = upper.opacity / 100
      lower.ctx.globalCompositeOperation = upper.blendMode
      lower.ctx.drawImage(upper.canvas, 0, 0)
      lower.ctx.restore()
    }
    layerStore.splice(idx, 1)
    activeLayerId.value = lower.id
    syncLayersMeta()
    hasContent.value = hasAnyLayerPixels()
    revision.value++
    render()
    return true
  }

  // ── 화면 갱신 ─────────────────────────────────────────────────────────────

  function drawLayersToContext(ctx: CanvasRenderingContext2D, includeLiveScratch: boolean) {
    const cur = getActiveLayer()
    const p = options.params()
    const isEraseScratch = includeLiveScratch && active && p.tool === 'draw_eraser'

    for (const l of layerStore) {
      if (!l.visible || l.opacity <= 0) continue
      const isCur = cur && l.id === cur.id
      ctx.save()
      ctx.globalAlpha = l.opacity / 100
      ctx.globalCompositeOperation = l.blendMode
      if (isCur && isEraseScratch) {
        // 지우개 프리뷰: 현재 레이어에서 scratch 를 destination-out 한 임시 합성
        const { w, h } = size()
        if (exportBuffer.width !== w || exportBuffer.height !== h) {
          exportBuffer.width = w
          exportBuffer.height = h
        }
        const ectx = exportBuffer.getContext('2d')
        if (ectx) {
          ectx.clearRect(0, 0, w, h)
          ectx.globalCompositeOperation = 'source-over'
          ectx.globalAlpha = 1
          ectx.drawImage(l.canvas, 0, 0)
          ectx.globalCompositeOperation = 'destination-out'
          ectx.globalAlpha = strokeOpacity()
          ectx.drawImage(scratch, 0, 0)
          ctx.drawImage(exportBuffer, 0, 0)
        } else {
          ctx.drawImage(l.canvas, 0, 0)
        }
      } else {
        ctx.drawImage(l.canvas, 0, 0)
        if (isCur && includeLiveScratch && active && p.tool !== 'heal') {
          ctx.globalAlpha = (l.opacity / 100) * strokeOpacity()
          ctx.drawImage(scratch, 0, 0)
        }
      }
      ctx.restore()
    }
  }

  function render() {
    const visible = options.visibleCanvas()
    if (!visible) return
    const { w, h } = size()
    if (!w || !h) return
    if (visible.width !== w || visible.height !== h) {
      visible.width = w
      visible.height = h
    }
    const ctx = visible.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, w, h)
    drawLayersToContext(ctx, true)
    if (hasHeal.value) {
      ctx.save()
      ctx.globalAlpha = 0.45
      ctx.drawImage(heal, 0, 0)
      ctx.restore()
    }
  }

  function strokeOpacity(): number {
    return Math.max(0, Math.min(1, options.params().opacity ?? 1))
  }

  function brushHardness(): number {
    const h = options.params().hardness
    return typeof h === 'number' ? Math.max(0, Math.min(100, h)) : 100
  }

  // ── 되돌리기 ──────────────────────────────────────────────────────────────

  function expand(x: number, y: number, pad = 0) {
    const minX = x - pad
    const minY = y - pad
    const maxX = x + pad
    const maxY = y + pad
    if (!strokeBounds) {
      strokeBounds = { minX, minY, maxX, maxY }
      return
    }
    strokeBounds.minX = Math.min(strokeBounds.minX, minX)
    strokeBounds.minY = Math.min(strokeBounds.minY, minY)
    strokeBounds.maxX = Math.max(strokeBounds.maxX, maxX)
    strokeBounds.maxY = Math.max(strokeBounds.maxY, maxY)
  }

  function pushUndo(layer: InternalLayer, bounds: Bounds) {
    if (!layer.ctx) return
    const { w, h } = size()
    const x = Math.max(0, Math.floor(bounds.minX))
    const y = Math.max(0, Math.floor(bounds.minY))
    const right = Math.min(w, Math.ceil(bounds.maxX) + 1)
    const bottom = Math.min(h, Math.ceil(bounds.maxY) + 1)
    if (right <= x || bottom <= y) return
    const data = layer.ctx.getImageData(x, y, right - x, bottom - y)
    undoStack.push({ layerId: layer.id, x, y, data })
    undoBytes += data.data.byteLength
    while (undoStack.length > UNDO_MAX_STEPS || (undoBytes > UNDO_MAX_BYTES && undoStack.length > 1)) {
      const dropped = undoStack.shift()
      if (dropped) undoBytes -= dropped.data.data.byteLength
    }
    undoCount.value = undoStack.length
  }

  function undo(): boolean {
    const entry = undoStack.pop()
    if (!entry) return false
    undoBytes -= entry.data.data.byteLength
    undoCount.value = undoStack.length
    const layer = layerStore.find((l) => l.id === entry.layerId)
    if (!layer?.ctx) return undo()
    layer.ctx.putImageData(entry.data, entry.x, entry.y)
    hasContent.value = undoStack.length > 0 || hasAnyLayerPixels()
    revision.value++
    render()
    return true
  }

  function hasAnyLayerPixels(): boolean {
    const { w, h } = size()
    if (!w || !h) return false
    for (const l of layerStore) {
      if (!l.ctx) continue
      const pixels = l.ctx.getImageData(0, 0, w, h).data
      for (let i = 3; i < pixels.length; i += 4) {
        if (pixels[i] !== 0) return true
      }
    }
    return false
  }

  function commitScratch() {
    const { w, h } = size()
    const layer = getActiveLayer()
    if (!layer?.ctx || !scratchCtx || !strokeBounds) return
    pushUndo(layer, strokeBounds)
    layer.ctx.save()
    const isEraser = options.params().tool === 'draw_eraser'
    layer.ctx.globalCompositeOperation = isEraser ? 'destination-out' : 'source-over'
    layer.ctx.globalAlpha = strokeOpacity()
    layer.ctx.drawImage(scratch, 0, 0)
    layer.ctx.restore()
    scratchCtx.clearRect(0, 0, w, h)
    strokeBounds = null
    hasContent.value = isEraser ? hasAnyLayerPixels() : true
    revision.value++
  }

  // ── 합성본 읽기 (스포이트 · 채우기 · 클론) ─────────────────────────────────

  function compositeInto(target: HTMLCanvasElement): CanvasRenderingContext2D | null {
    const base = options.baseCanvas()
    const { w, h } = size()
    if (!base || !w || !h) return null
    if (target.width !== w || target.height !== h) {
      target.width = w
      target.height = h
    }
    const ctx = target.getContext('2d', { willReadFrequently: true })
    if (!ctx) return null
    ctx.clearRect(0, 0, w, h)
    ctx.drawImage(base, 0, 0)
    drawLayersToContext(ctx, false)
    return ctx
  }

  function samplePixel(x: number, y: number): string | null {
    const ctx = compositeInto(sampleBuffer)
    if (!ctx) return null
    const { w, h } = size()
    const px = Math.round(x)
    const py = Math.round(y)
    if (px < 0 || py < 0 || px >= w || py >= h) return null
    const d = ctx.getImageData(px, py, 1, 1).data
    return rgbToHex(d[0], d[1], d[2])
  }

  // ── 도구별 그리기 ─────────────────────────────────────────────────────────

  function strokeStyle(ctx: CanvasRenderingContext2D) {
    const p = options.params()
    ctx.strokeStyle = p.tool === 'draw_eraser' ? '#000000' : p.color
    ctx.fillStyle = p.tool === 'draw_eraser' ? '#000000' : p.color
    ctx.lineWidth = Math.max(1, p.size)
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
  }

  function stampSoftDab(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number, color: string, hardnessPct: number) {
    const [r, g, b] = hexToRgb(color)
    const inner = Math.max(0, Math.min(0.95, (hardnessPct / 100) * 0.85))
    const grad = ctx.createRadialGradient(x, y, radius * inner, x, y, radius)
    grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, 1)`)
    grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`)
    ctx.fillStyle = grad
    ctx.beginPath()
    ctx.arc(x, y, radius, 0, Math.PI * 2)
    ctx.fill()
  }

  function drawPenSegment(x1: number, y1: number, x2: number, y2: number) {
    if (!scratchCtx) return
    const p = options.params()
    const hardness = brushHardness()
    const sizePx = Math.max(1, p.size)
    const color = p.tool === 'draw_eraser' ? '#000000' : p.color

    if (hardness >= 95 || sizePx <= 2) {
      strokeStyle(scratchCtx)
      scratchCtx.beginPath()
      scratchCtx.moveTo(x1, y1)
      scratchCtx.lineTo(x2, y2)
      scratchCtx.stroke()
    } else {
      const radius = sizePx / 2
      const dist = Math.hypot(x2 - x1, y2 - y1)
      const step = Math.max(1, radius * 0.22)
      const steps = Math.max(1, Math.ceil(dist / step))
      for (let i = 0; i <= steps; i++) {
        const t = steps === 0 ? 1 : i / steps
        stampSoftDab(scratchCtx, x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, radius, color, hardness)
      }
    }
    const pad = Math.max(2, Math.ceil(sizePx / 2) + 2)
    expand(x1, y1, pad)
    expand(x2, y2, pad)
  }

  function drawShapePreview(x2: number, y2: number) {
    if (!scratchCtx) return
    const { w, h } = size()
    const p = options.params()
    scratchCtx.clearRect(0, 0, w, h)
    strokeStyle(scratchCtx)
    strokeBounds = null

    if (p.tool === 'line') {
      scratchCtx.beginPath()
      scratchCtx.moveTo(startX, startY)
      scratchCtx.lineTo(x2, y2)
      scratchCtx.stroke()
    } else if (p.tool === 'rect') {
      const r = normalizedRect(startX, startY, x2, y2)
      if (p.filled) scratchCtx.fillRect(r.x, r.y, r.w, r.h)
      else scratchCtx.strokeRect(r.x, r.y, r.w, r.h)
    } else if (p.tool === 'ellipse') {
      const r = normalizedRect(startX, startY, x2, y2)
      if (r.w > 0 && r.h > 0) {
        scratchCtx.beginPath()
        scratchCtx.ellipse(r.x + r.w / 2, r.y + r.h / 2, r.w / 2, r.h / 2, 0, 0, Math.PI * 2)
        if (p.filled) scratchCtx.fill()
        else scratchCtx.stroke()
      }
    } else if (p.tool === 'gradient') {
      const line = gradientLine(startX, startY, x2, y2)
      if (line) {
        const grad = scratchCtx.createLinearGradient(line.x1, line.y1, line.x2, line.y2)
        grad.addColorStop(0, p.color)
        grad.addColorStop(1, p.gradientEnd)
        scratchCtx.fillStyle = grad
        scratchCtx.fillRect(0, 0, w, h)
      }
    }

    const pad = Math.max(1, p.size)
    if (p.tool === 'gradient') {
      expand(0, 0)
      expand(w, h)
    } else {
      expand(startX, startY, pad)
      expand(x2, y2, pad)
    }
  }

  function applyFloodFill(x: number, y: number) {
    const ctx = compositeInto(sampleBuffer)
    if (!ctx || !scratchCtx) return
    const { w, h } = size()
    const image = ctx.getImageData(0, 0, w, h)
    const result = floodFillMask(image.data, w, h, x, y, FILL_TOLERANCE)
    if (!result) return

    const bw = result.maxX - result.minX + 1
    const bh = result.maxY - result.minY + 1
    const patch = scratchCtx.createImageData(bw, bh)
    const [r, g, b] = hexToRgb(options.params().color)
    for (let py = 0; py < bh; py++) {
      for (let px = 0; px < bw; px++) {
        if (!result.mask[(py + result.minY) * w + (px + result.minX)]) continue
        const o = (py * bw + px) * 4
        patch.data[o] = r
        patch.data[o + 1] = g
        patch.data[o + 2] = b
        patch.data[o + 3] = 255
      }
    }
    scratchCtx.putImageData(patch, result.minX, result.minY)
    strokeBounds = { minX: result.minX, minY: result.minY, maxX: result.maxX, maxY: result.maxY }
  }

  function stampCloneDab(x: number, y: number, radius: number) {
    if (!scratchCtx || !cloneOffset) return
    scratchCtx.save()
    scratchCtx.beginPath()
    scratchCtx.arc(x, y, radius, 0, Math.PI * 2)
    scratchCtx.clip()
    scratchCtx.drawImage(cloneSource, -cloneOffset.x, -cloneOffset.y)
    scratchCtx.restore()
    expand(x, y, radius + 1)
  }

  function stampCloneAlong(x1: number, y1: number, x2: number, y2: number) {
    const radius = Math.max(1, options.params().size / 2)
    const distance = Math.hypot(x2 - x1, y2 - y1)
    const step = Math.max(1, radius / 4)
    const dabs = Math.max(1, Math.ceil(distance / step))
    for (let i = 1; i <= dabs; i++) {
      const t = i / dabs
      stampCloneDab(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, radius)
    }
  }

  function paintHeal(x1: number, y1: number, x2: number, y2: number) {
    if (!healCtx) return
    healCtx.strokeStyle = '#00C853'
    healCtx.lineWidth = Math.max(1, options.params().size)
    healCtx.lineCap = 'round'
    healCtx.lineJoin = 'round'
    healCtx.beginPath()
    healCtx.moveTo(x1, y1)
    healCtx.lineTo(x2, y2)
    healCtx.stroke()
    hasHeal.value = true
  }

  // ── 포인터 상태 기계 ───────────────────────────────────────────────────────

  function begin(x: number, y: number, event: PointerEvent): boolean {
    const p = options.params()
    startX = x; startY = y
    lastX = x; lastY = y
    strokeBounds = null

    if (p.tool === 'eyedropper') {
      const hex = samplePixel(x, y)
      if (hex) options.onColorPicked(hex)
      return true
    }

    if (p.tool === 'text_overlay') {
      textAnchor.value = { x, y }
      return true
    }

    if (p.tool === 'fill') {
      active = true
      applyFloodFill(x, y)
      commitScratch()
      active = false
      render()
      return true
    }

    if (p.tool === 'clone_stamp') {
      if (event.altKey) {
        cloneAnchor = { x: Math.round(x), y: Math.round(y) }
        cloneOffset = null
        return true
      }
      if (!cloneAnchor) return true
      compositeInto(cloneSource)
      cloneOffset = { x: cloneAnchor.x - Math.round(x), y: cloneAnchor.y - Math.round(y) }
      active = true
      stampCloneDab(x, y, Math.max(1, p.size / 2))
      render()
      return true
    }

    if (p.tool === 'heal') {
      active = true
      paintHeal(x, y, x, y)
      render()
      return true
    }

    active = true
    if (p.tool === 'pen' || p.tool === 'draw_eraser') drawPenSegment(x, y, x, y)
    else drawShapePreview(x, y)
    render()
    return true
  }

  function move(x: number, y: number): boolean {
    if (!active) return false
    const p = options.params()
    if (p.tool === 'pen' || p.tool === 'draw_eraser') {
      drawPenSegment(lastX, lastY, x, y)
    } else if (p.tool === 'heal') {
      paintHeal(lastX, lastY, x, y)
    } else if (p.tool === 'clone_stamp') {
      stampCloneAlong(lastX, lastY, x, y)
    } else {
      drawShapePreview(x, y)
    }
    lastX = x; lastY = y
    render()
    return true
  }

  function end(): boolean {
    if (!active) return false
    active = false
    const p = options.params()
    if (p.tool !== 'heal') commitScratch()
    render()
    return true
  }

  /** 텍스트 도구가 입력을 마쳤을 때 (폰트 · 외곽선 · 배경 박스 지원). */
  function commitText(text: string) {
    const anchor = textAnchor.value
    textAnchor.value = null
    if (!anchor || !scratchCtx || !text.trim()) return
    const p = options.params()
    const fontSize = Math.max(12, p.size)
    const fontFamily = p.textFont || 'Pretendard'
    scratchCtx.save()
    scratchCtx.font = `600 ${fontSize}px '${fontFamily}', 'Malgun Gothic', system-ui, sans-serif`
    scratchCtx.textBaseline = 'top'
    const textW = scratchCtx.measureText(text).width
    const padX = p.textBg ? Math.round(fontSize * 0.35) : 0
    const padY = p.textBg ? Math.round(fontSize * 0.2) : 0
    const strokeW = p.textStroke ? Math.max(2, Math.round(fontSize * 0.12)) : 0

    if (p.textBg) {
      const rx = anchor.x - padX
      const ry = anchor.y - padY
      const rw = textW + padX * 2
      const rh = fontSize * 1.25 + padY * 2
      scratchCtx.fillStyle = 'rgba(0, 0, 0, 0.58)'
      scratchCtx.beginPath()
      const rad = Math.min(12, Math.round(fontSize * 0.25))
      scratchCtx.roundRect?.(rx, ry, rw, rh, rad)
      if (!scratchCtx.roundRect) scratchCtx.rect(rx, ry, rw, rh)
      scratchCtx.fill()
    }
    if (p.textStroke) {
      scratchCtx.strokeStyle = p.textStrokeColor || '#000000'
      scratchCtx.lineWidth = strokeW
      scratchCtx.lineJoin = 'round'
      scratchCtx.strokeText(text, anchor.x, anchor.y)
    }
    scratchCtx.fillStyle = p.color
    scratchCtx.fillText(text, anchor.x, anchor.y)
    scratchCtx.restore()

    const margin = Math.max(padX, strokeW) + 4
    strokeBounds = {
      minX: anchor.x - margin,
      minY: anchor.y - Math.max(padY, strokeW) - 4,
      maxX: anchor.x + textW + margin,
      maxY: anchor.y + fontSize * 1.45 + Math.max(padY, strokeW) + 4,
    }
    active = true
    commitScratch()
    active = false
    render()
  }

  function cancelText() {
    textAnchor.value = null
  }

  // ── 내보내기 ──────────────────────────────────────────────────────────────

  /** 보이는 모든 레이어를 합성한 PNG base64. 그린 게 없으면 null. */
  function getOverlayBase64(): string | null {
    const { w, h } = size()
    if (!w || !h) return null
    if (exportBuffer.width !== w || exportBuffer.height !== h) {
      exportBuffer.width = w
      exportBuffer.height = h
    }
    const ectx = exportBuffer.getContext('2d', { willReadFrequently: true })
    if (!ectx) return null
    ectx.clearRect(0, 0, w, h)
    drawLayersToContext(ectx, false)
    const pixels = ectx.getImageData(0, 0, w, h).data
    for (let i = 3; i < pixels.length; i += 4) {
      if (pixels[i] !== 0) return exportBuffer.toDataURL('image/png')
    }
    return null
  }

  function getHealMaskBase64(): string | null {
    if (!hasHeal.value || !healCtx) return null
    const { w, h } = size()
    const source = healCtx.getImageData(0, 0, w, h)
    const out = document.createElement('canvas')
    out.width = w
    out.height = h
    const ctx = out.getContext('2d')
    if (!ctx) return null
    const mask = ctx.createImageData(w, h)
    let any = false
    for (let i = 0; i < source.data.length; i += 4) {
      const on = source.data[i + 3] > 0 ? 255 : 0
      if (on) any = true
      mask.data[i] = on
      mask.data[i + 1] = on
      mask.data[i + 2] = on
      mask.data[i + 3] = 255
    }
    if (!any) return null
    ctx.putImageData(mask, 0, 0)
    return out.toDataURL('image/png')
  }

  return {
    hasContent,
    hasHeal,
    undoCount,
    revision,
    textAnchor,
    layers,
    activeLayerId,
    addLayer,
    duplicateLayer,
    removeLayer,
    selectLayer,
    setLayerVisible,
    setLayerOpacity,
    setLayerBlendMode,
    moveLayer,
    mergeDownLayer,
    resize,
    clear,
    clearHeal,
    render,
    begin,
    move,
    end,
    undo,
    commitText,
    cancelText,
    getOverlayBase64,
    getHealMaskBase64,
  }
}
