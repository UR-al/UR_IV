import type { NodeArt } from './drawing'

// A single visit from the hub. Only artwork and glyphs move, never buttons.
// Backwards fill holds delayed pieces until their cue and then gives the
// original transform (including any ongoing sway/orbit) back to the scene.
export class MenuEntrance {
  private animations: Animation[] = []
  private extras: SVGElement[] = []
  private cleanup: Array<() => void> = []

  constructor(readonly delay = 0, readonly visibleBottom = 1) {}

  onFinish(fn: () => void) { this.cleanup.push(fn) }

  temporary<T extends SVGElement>(el: T) {
    this.extras.push(el)
    return el
  }

  play(el: Element | null, frames: Keyframe[], delay: number, duration: number, easing = 'cubic-bezier(.22,.67,.28,1)') {
    if (!el?.animate) return
    this.animations.push(el.animate(frames, {
      id: 'menu-arrival', delay: delay + this.delay, duration, easing, fill: 'backwards',
    }))
  }

  fade(el: Element | null, delay: number, duration = 145) {
    this.play(el, [{ opacity: 0 }, { opacity: 1 }], delay, duration)
  }

  draw(path: SVGPathElement, delay: number, duration: number, reverse = false) {
    const length = Math.ceil(path.getTotalLength()) + 1
    const strokeDasharray = length + 'px ' + length + 'px'
    this.play(path, [
      { strokeDasharray, strokeDashoffset: (reverse ? -length * this.visibleBottom : length) + 'px' },
      { strokeDasharray, strokeDashoffset: '0px' },
    ], delay, duration, reverse ? 'cubic-bezier(.33,.31,.59,1)' : 'cubic-bezier(.32,.48,.45,1)')
  }

  icon(node: NodeArt, frames: Keyframe[], delay: number, duration: number, easing?: string) {
    this.play(node.button.querySelector('.map-glyph'), frames, delay, duration, easing)
    this.fade(node.button.querySelector('.map-name'), delay + duration * .6)
  }

  finish() {
    for (const fn of this.cleanup) fn()
    this.cleanup.length = 0
    for (const a of this.animations) a.cancel()
    this.animations.length = 0
    for (const el of this.extras) el.remove()
    this.extras.length = 0
  }
}
