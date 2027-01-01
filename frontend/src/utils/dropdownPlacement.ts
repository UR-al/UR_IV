/** Keep a teleported menu within the viewport without moving its trigger. */
export function dropdownPlacement(
  rect: { left: number; top: number; bottom: number; width: number },
  viewport: { width: number; height: number; zoom?: number },
  preferredHeight = 240,
) {
  const margin = 8, gap = 4
  // Chromium reports the screen rect after CSS zoom. The popup inherits zoom
  // from the document root, so its fixed offsets must use logical pixels.
  const z = viewport.zoom && viewport.zoom > 0 && Number.isFinite(viewport.zoom) ? viewport.zoom : 1
  const vw = viewport.width / z, vh = viewport.height / z
  const top = rect.top / z, bottom = rect.bottom / z
  const below = Math.max(0, vh - bottom - margin - gap)
  const aboveSpace = Math.max(0, top - margin - gap)
  const above = below < preferredHeight && aboveSpace > below
  const width = Math.min(rect.width / z, Math.max(0, vw - margin * 2))
  return {
    above,
    left: Math.max(margin, Math.min(rect.left / z, vw - width - margin)),
    width,
    maxHeight: Math.min(preferredHeight, above ? aboveSpace : below),
    ...(above
      ? { bottom: Math.max(margin, vh - top + gap) }
      : { top: Math.max(margin, bottom + gap) }),
  }
}
