import { onBeforeUnmount, onMounted, onUpdated, ref, useId, watch } from 'vue'
import type { Cluster, Skin } from './layout'
import { drawMenu } from './scene'

interface AnimationProps {
  skin: Skin
  motionEnabled: boolean
  speed: number
  paused?: boolean
}

export function useMenuArt(props: AnimationProps, toolsHeld: () => boolean, names: () => boolean) {
  const track = ref<HTMLElement>()
  const art = ref<SVGSVGElement>()
  const prefix = 'work-map-' + useId()
  let media: MediaQueryList | undefined
  let view: ReturnType<typeof drawMenu> | undefined
  let visible = true
  let resize: ResizeObserver | undefined, observer: IntersectionObserver | undefined
  let frame = 0, last = 0, time = 0, orbit = 0
  let growth: Animation | undefined

  // The media query can already match before the browser delivers 'change'.
  function canMove() {
    return props.motionEnabled && !props.paused && !media?.matches && !document.hidden && visible
  }

  function pick(key: Cluster) {
    const branch = view?.scene.branches?.[key]
    if (!frame || !branch?.animate || !canMove()) return
    growth?.cancel()
    growth = branch.animate([
      { transform: 'translateX(2px) scaleX(.93)', opacity: .62 },
      { transform: 'translateX(0) scaleX(1)', opacity: 1 },
    ], { id: 'branch-grow', duration: 310, easing: 'cubic-bezier(.22,.7,.24,1)' })
  }

  function stop() {
    if (frame) cancelAnimationFrame(frame)
    growth?.cancel()
    growth = undefined
    frame = last = 0
  }
  function tick(now: number) {
    if (!view || !canMove()) return stop()
    if (!last) last = now
    const elapsed = now - last
    if (elapsed >= 32) {
      const dt = Math.min(64, elapsed) / 1000 * (props.speed / 100)
      last = now
      time += dt
      for (const effect of view.scene.effects) effect(time)
      // Only the three moving targets are held. The light trails, drifting
      // particles and the rest of the workspace keep their own clock.
      if (view.scene.orbit && !toolsHeld()) {
        orbit += dt
        view.scene.orbit(orbit, names())
      }
    }
    frame = requestAnimationFrame(tick)
  }
  function refresh() {
    if (!view || !canMove() || (!view.scene.orbit && !view.scene.effects.length)) stop()
    else if (!frame) frame = requestAnimationFrame(tick)
  }
  watch([() => props.motionEnabled, () => props.paused], refresh)
  watch(names, () => view?.scene.orbit?.(orbit, names()), { flush: 'post' })
  onUpdated(() => view?.select(names()))

  onMounted(() => {
    if (!track.value || !art.value || typeof document === 'undefined') return
    media = window.matchMedia('(prefers-reduced-motion: reduce)')
    view = drawMenu(track.value, art.value, props.skin, prefix)
    view.layout()
    view.select(names())
    view.scene.orbit?.(0, names())
    for (const effect of view.scene.effects) effect(0)
    if (typeof ResizeObserver !== 'undefined') {
      resize = new ResizeObserver(view.layout)
      resize.observe(track.value)
    }
    if (typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; refresh() })
      observer.observe(track.value)
    }
    media.addEventListener('change', refresh)
    document.addEventListener('visibilitychange', refresh)
    refresh()
  })
  onBeforeUnmount(() => {
    stop()
    observer?.disconnect()
    resize?.disconnect()
    media?.removeEventListener('change', refresh)
    if (view) {
      document.removeEventListener('visibilitychange', refresh)
      view.dispose()
      view = undefined
    }
  })
  return { track, art, pick }
}
