import type { Skin, Point } from './layout'

export type HubTarget = 't2i' | 'creator'
export interface Box { left: number; top: number; width: number; height: number }
export interface HubDeparture {
  skin: Skin
  target: HubTarget
  card: Box
  clip: Box
  origin: Point
  cover: string
  viewport: Point
}

// Capture the visible part of the card before the router changes the rail width.
// The SVG on the button may still be resizing, so prefer the actual ornament.
export function departurePoint(skin: Skin, card: Box, clip: Box, ornament?: Point): Point {
  const [u, v] = ({
    cosmos: [.84, .99], botanical: [.027, .97], ember: [.56, .97],
    washi: [.09, .99], abyssal: [.72, .68], glacier: [.72, .32],
  } satisfies Record<Skin, Point>)[skin]
  const [x, y] = ornament ?? [card.left + card.width * u, card.top + card.height * v]
  return [Math.max(clip.left, Math.min(x, clip.left + clip.width)),
    Math.max(clip.top, Math.min(y, clip.top + clip.height))]
}

export function captureCard(button: HTMLElement, skin: Skin, target: HubTarget): HubDeparture | undefined {
  const bounds = button.closest('.launch-hub')?.getBoundingClientRect()
  const card = button.getBoundingClientRect()
  if (!bounds || card.width < 2 || card.height < 2) return
  const left = Math.max(0, bounds.left, card.left), top = Math.max(0, bounds.top, card.top)
  const width = Math.min(window.innerWidth, bounds.right, card.right) - left
  const height = Math.min(window.innerHeight, bounds.bottom, card.bottom) - top
  if (width < 2 || height < 2) return
  const clip = { left, top, width, height }
  const ornaments: Partial<Record<Skin, string>> = {
    cosmos: '.ob-glint-fill', botanical: '.ob-leaf:last-of-type .ob-leaf-fill', ember: '.ob-ember-line',
  }
  const selector = ornaments[skin]
  const mark = selector && button.querySelector(selector)?.getBoundingClientRect()
  const ornament: Point | undefined = mark ? [mark.left + mark.width / 2, mark.top + mark.height / 2] : undefined
  const bg = button.querySelector<HTMLElement>('.card-bg, .sec-bg')
  return {
    skin, target, card: { left: card.left, top: card.top, width: card.width, height: card.height },
    clip, origin: departurePoint(skin, card, clip, ornament),
    cover: bg?.style.backgroundImage || '', viewport: [window.innerWidth, window.innerHeight],
  }
}

// A hub and its rail share one router. No DOM references, clicks or route
// parameters survive the navigation, including an aborted or superseded one.
const pending = new WeakMap<object, HubDeparture>()
export function offerDeparture(router: object, departure?: HubDeparture) {
  if (departure) pending.set(router, departure)
  else pending.delete(router)
  return () => {
    if (pending.get(router) === departure) pending.delete(router)
  }
}

export function takeDeparture(router: object, skin: Skin, target: string): HubDeparture | undefined {
  const source = pending.get(router)
  pending.delete(router)
  if (source?.target === target && source.skin === skin && source.viewport[0] === window.innerWidth
    && source.viewport[1] === window.innerHeight) return source
}
