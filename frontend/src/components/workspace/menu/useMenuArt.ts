import { onBeforeUnmount, onMounted, onUpdated, ref, useId, watch } from 'vue'
import { placement, type Point, type Skin } from './layout'
import { drawMenu } from './scene'
import { MenuEntrance } from './entrance'
import type { HubDeparture } from './hubDeparture'
import { entranceDelay, landingPoint, playHubFlight } from './hubFlight'

interface AnimationProps {
  skin: Skin
  motionEnabled: boolean
  speed: number
  paused?: boolean
  entering?: boolean
  departure?: HubDeparture
}

// One transient accent per selection. Position, ambient sway, press and the
// symbol's own icon animation live on different elements or CSS properties.
const accents: Record<Exclude<Skin, 'botanical'>, [number, string, string, string]> = {
  cosmos: [390, 'rotate(-100deg) scale(.78)', 'rotate(-34deg)', 'rotate(68deg) scale(1.08)'],
  abyssal: [420, 'scale(.74)', 'scale(1.12)', 'scale(1.65)'],
  ember: [400, 'translateY(4px) scale(.83)', 'translateY(0) scale(1)', 'translateY(-9px) scale(1.16)'],
  washi: [420, 'translate(-4px,4px) rotate(-32deg) scale(.6)', 'translate(0,-2px)', 'translate(8px,-10px) rotate(51deg)'],
  glacier: [300, 'rotate(45deg) scale(.82)', 'rotate(45deg) scale(1.12)', 'rotate(45deg) scale(1.48)'],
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
  let reaction: Animation | undefined

  // The media query can already match before the browser delivers 'change'.
  function canMove() {
    return props.motionEnabled && !props.paused && !media?.matches && !document.hidden && visible
  }

  function finishEntrance() {
    if (!view?.scene.entrance) return
    view.scene.entrance.finish()
    view.scene.entrance = undefined
  }

  // Called after the active row has scrolled into view. Read viewport coordinates
  // once here, never while the animation is playing or on a menu hover.
  function connectCard() {
    const entrance = view?.scene.entrance
    const source = props.departure, el = track.value
    if (!source || !entrance || !el || !canMove() || !el.animate) return
    const list = el.parentElement
    const plot = el.querySelector<HTMLElement>('[data-menu="t2i"] .map-plot')
    if (!list || !plot) return
    const rail = list.getBoundingClientRect(), top = plot.getBoundingClientRect()
    const layout = placement(props.skin, 't2i')
    const scale = top.height / layout.height
    if (!scale || !rail.height) return
    const center = (selector: string): Point | undefined => {
      const box = el.querySelector(selector)?.getBoundingClientRect()
      if (box && box.width > 0) return [box.left + box.width / 2, box.top + box.height / 2]
    }
    const end = landingPoint(props.skin, source.target, {
      rail, scale, plot: [top.left, top.top - layout.top * scale],
      lamp: center('[data-menu="t2i"] .map-action[aria-pressed="true"]'),
      selected: center('[data-pin="' + source.target + '"]'),
      stemX: view?.stemX,
    })
    entrance.onFinish(playHubFlight(document.body, prefix, source, end, scale))
  }
  function pick(event: MouseEvent) {
    if (!view || !canMove()) return
    finishEntrance()
    const button = event?.currentTarget as HTMLElement | null
    if (!button) return
    reaction?.cancel()
    if (props.skin !== 'botanical') {
      const [duration, start, peak, end] = accents[props.skin]
      reaction = button.querySelector<HTMLElement>('.map-echo')?.animate?.([
        { opacity: 0, transform: start },
        { opacity: 1, transform: peak, offset: .32 },
        { opacity: 0, transform: end },
      ], { id: 'menu-pick', duration, easing: 'cubic-bezier(.2,.56,.34,1)' })
      return
    }
    const glyph = button.querySelector<HTMLElement>('.map-glyph') ?? button.querySelector<HTMLElement>('.map-mini')
    const direction = button.matches(':nth-of-type(odd)') ? -1 : 1
    reaction = glyph?.animate?.([
      { transform: 'rotate(0)' },
      { transform: 'rotate(' + direction * 9 + 'deg)', offset: .32 },
      { transform: 'rotate(' + direction * -1.6 + 'deg)', offset: .72 },
      { transform: 'rotate(0)' },
    ], { id: 'menu-pick', duration: 325, easing: 'cubic-bezier(.26,.62,.36,1)' })
  }

  function stop() {
    finishEntrance()
    if (frame) cancelAnimationFrame(frame)
    reaction?.cancel()
    reaction = undefined
    // Reading .matches in tick() may consume the pending change in Chromium.
    // Rest the hanging lamps here, even when no change event follows.
    if (view?.scene.rest && (!props.motionEnabled || media?.matches)) {
      view.scene.rest()
      time = 0
    }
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
  watch(() => props.entering, entering => { if (!entering) finishEntrance() })
  watch(names, () => view?.scene.orbit?.(orbit, names()), { flush: 'post' })
  onUpdated(() => view?.select(names()))

  onMounted(() => {
    if (!track.value || !art.value || typeof document === 'undefined') return
    media = window.matchMedia('(prefers-reduced-motion: reduce)')
    const list = track.value.parentElement
    // At high zoom the bottom of the tree can be entirely below the scrollport.
    // Only start the reverse brushstroke as low as the incoming ink can reach.
    const bottom = props.skin === 'washi' && props.departure && list?.clientHeight && track.value.offsetHeight
      ? Math.min(1, (list.scrollTop + list.clientHeight) / track.value.offsetHeight) : 1
    const entrance = props.entering && canMove()
      ? new MenuEntrance(props.departure ? entranceDelay(props.skin) : 0, bottom) : undefined
    view = drawMenu(track.value, art.value, props.skin, prefix, entrance)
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
  return { track, art, pick, finishEntrance, connectCard }
}
