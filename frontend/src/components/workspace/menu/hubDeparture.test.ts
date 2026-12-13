import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { captureCard, offerDeparture, takeDeparture, type HubDeparture } from './hubDeparture'
import { entranceDelay, flightPath, landingPoint } from './hubFlight'
import { layouts, type Skin } from './layout'

const card = { left: 510, top: 260, width: 310, height: 186 }
const source: HubDeparture = {
  card, clip: card, origin: [711, 302], target: 't2i', skin: 'cosmos', cover: '', viewport: [1040, 720],
}
const skins = Object.keys(layouts) as Skin[]
beforeEach(() => vi.stubGlobal('window', { innerWidth: 1040, innerHeight: 720 }))
afterEach(() => vi.unstubAllGlobals())

describe('Hub card handoff', () => {
  it('uses the actual decoration and clips a scrolled card to the hub and window', () => {
    const button = {
      closest: () => ({ getBoundingClientRect: () => ({ left: 530, top: 190, right: 1040, bottom: 400 }) }),
      getBoundingClientRect: () => ({ ...card, right: 820, bottom: 446 }),
      querySelector: (s: string) => s === '.ob-glint-fill'
        ? { getBoundingClientRect: () => ({ left: 642, top: 425, width: 8, height: 8 }) }
        : { style: { backgroundImage: 'url("sky.webp")' } },
    } as unknown as HTMLElement
    expect(captureCard(button, 'cosmos', 't2i')).toMatchObject({
      card, clip: { left: 530, top: 260, width: 290, height: 140 }, origin: [646, 400],
      cover: 'url("sky.webp")',
    })
    window.innerWidth = 600
    expect(captureCard(button, 'abyssal', 'creator')?.origin).toEqual([600, 386.48])
    window.innerWidth = 525
    expect(captureCard(button, 'cosmos', 't2i')).toBeUndefined()
  })

  it('consumes one matching navigation and ignores late releases of superseded cards', () => {
    const router = {}, release = offerDeparture(router, source)
    const newer = { ...source }
    offerDeparture(router, newer)
    release()
    expect(takeDeparture({}, 'cosmos', 't2i')).toBeUndefined()
    expect(takeDeparture(router, 'cosmos', 't2i')).toBe(newer)
    expect(takeDeparture(router, 'cosmos', 't2i')).toBeUndefined()
    offerDeparture(router, source)()
    expect(takeDeparture(router, 'cosmos', 't2i')).toBeUndefined()
  })

  it('discards a stale route, theme or viewport without replay on the next visit', () => {
    const router = {}
    offerDeparture(router, source)
    expect(takeDeparture(router, 'cosmos', 'creator')).toBeUndefined()
    expect(takeDeparture(router, 'cosmos', 't2i')).toBeUndefined()
    offerDeparture(router, source)
    expect(takeDeparture(router, 'washi', 't2i')).toBeUndefined()
    offerDeparture(router, source)
    window.innerHeight = 610
    expect(takeDeparture(router, 'cosmos', 't2i')).toBeUndefined()
    window.innerHeight = 720
    expect(takeDeparture(router, 'cosmos', 't2i')).toBeUndefined()
  })
})

describe('Menu contact points', () => {
  const rail = { left: 5, top: 30, width: 366, height: 673 }
  it('anchors to the local plot at desktop zoom and a reordered row', () => {
    const where = { rail, scale: 1.5, plot: [5, 185] as [number, number] }
    expect(landingPoint('cosmos', 't2i', where)).toEqual([194, 383])
    expect(landingPoint('botanical', 't2i', where)).toEqual([333.5, 296])
    expect(landingPoint('washi', 't2i', { ...where, stemX: 27 })).toEqual([45.5, 700])
    expect(landingPoint('ember', 't2i', { ...where, lamp: [233, 156] })).toEqual([233, 156])
    expect(landingPoint('glacier', 'creator', { ...where, selected: [17, 675] })).toEqual([17, 675])
  })
  it.each(skins)('keeps both ends fixed when %s is clipped or launched from Creator', skin => {
    const options = { rail, scale: 1, plot: [5, -320] as [number, number], selected: [22, 533] as [number, number] }
    for (const target of ['t2i', 'creator'] as const) {
      const end = landingPoint(skin, target, options)
      expect(end).toEqual(skin === 'washi' ? [18, 701] : [22, 533])
      const d = flightPath(skin, source.origin, end, options.scale, target === 'creator')
      expect(d.startsWith('M711 302 ')).toBe(true)
      expect(d.endsWith(end.join(' '))).toBe(true)
      expect(d).not.toMatch(/NaN|Infinity/)
    }
    expect(entranceDelay(skin)).toBeGreaterThan(0)
    expect(entranceDelay(skin)).toBeLessThan(450)
  })
})
