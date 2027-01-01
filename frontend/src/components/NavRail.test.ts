import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Vue from 'vue'
import { nextTick, reactive, ref } from 'vue'
import source from './NavRail.vue?raw'
import * as navRailArc from './navRailArc'
import * as navSections from '../utils/navSections'
import * as useViewMode from '../composables/useViewMode'
import * as promptTokens from '../utils/promptTokens'
import { FAMILY_INFO } from '../composables/useWorkspaceFamily'
import { compileSfc, stubComponentModule } from '../testing/compileSfc'
import * as menuOptions from '../theme/menuOptions'
import * as artworkAssets from '../theme/artworkAssets'
import menuSource from './workspace/menu/WorkspaceMenu.vue?raw'
import * as layout from './workspace/menu/layout'
import * as menuArt from './workspace/menu/useMenuArt'
import * as departure from './workspace/menu/hubDeparture'
import { ICONS } from '../icons'
import { byClass, mountFake, type Mounted } from '../testing/fakeDomRenderer'

const ROUTES = ['t2i', 'i2i', 'inpaint', 'event', 'search', 'batch', 'gallery', 'xyz', 'png', 'fav', 'settings', 'editor', 'creator', 'chat']
  .map((name) => ({ path: name === 't2i' ? '/' : `/${name}`, name, meta: { title: name.toUpperCase() } }))

// 가짜 렌더러엔 querySelector 가 없어 <Teleport to="body"> 를 풀 수 없다 — 이름표는 이 테스트 밖이라 제자리에 그린다.
const VueWithInlineTeleport = {
  ...Vue,
  Teleport: Vue.defineComponent({ setup: (_p, { slots }) => () => Vue.h(Vue.Fragment, slots.default?.()) }),
}

const route = reactive({ name: 't2i' as string })
const push = vi.fn()
const router = { push }
let menuEnabled = false
let surface = 'cosmos'

const NavRail = compileSfc(source, 'nav-rail-test', {
  'vue-router': { useRouter: () => router, useRoute: () => route },
  '../composables/useWorkspaceFamily': { FAMILY_INFO, useWorkspaceFamily: () => ({ activeFamily: ref('anima') }) },
  '../router.js': { routes: ROUTES },
  '../theme/menuOptions': menuOptions,
  './workspace/menu/hubDeparture': departure,
  '../theme/artworkAssets': artworkAssets,
  './workspace/menu/MenuControls.vue': stubComponentModule('menu-controls'),
  './workspace/menu/WorkspaceMenu.vue': { __esModule: true, default: compileSfc(menuSource, 'workspace-menu', {
    './layout': layout,
    './useMenuArt': menuArt,
    '../../../utils/navSections': navSections,
    '../../../composables/useViewMode': useViewMode,
  }) },
  '../stores/widgetStore.js': { requestAction: vi.fn(), state: { values: {} } },
  '../utils/navSections': navSections,
  '../composables/useViewMode': useViewMode,
  '../theme/applyTheme': {
    getThemeState: () => ({ preset: surface, overrides: {}, menuEnabled, menuOptions: menuOptions.normalizeMenuOptions(),
      artworkEnabled: true, bgAnimationEnabled: true, uiMotionEnabled: true, celebrationEnabled: true }),
    getSurfaceForPreset: () => surface,
    subscribeTheme: () => () => {},
  },
  '../utils/promptTokens': promptTokens,
  './navRailArc': navRailArc,
}, VueWithInlineTeleport)

/** `<style scoped>` 안에서 선택자 하나의 선언 블록. */
function rule(selector: string): string {
  const style = source.slice(source.indexOf('<style scoped>'))
  const at = style.indexOf(`\n${selector} {`)
  if (at < 0) throw new Error(`no rule ${selector}`)
  return style.slice(at, style.indexOf('}', at))
}

let view: Mounted | null = null

beforeEach(() => {
  vi.useFakeTimers()
  menuEnabled = false
  surface = 'cosmos'
  push.mockReset()
  route.name = 't2i'
  const storage = new Map<string, string>([['navRailCollapsed', '0']])
  vi.stubGlobal('window', Object.assign(new EventTarget(), {
    innerWidth: 1300, innerHeight: 690,
    localStorage: {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => { storage.set(k, v) },
      removeItem: (k: string) => { storage.delete(k) },
    },
  }))
  useViewMode.setViewMode('batch', 'batch')
  useViewMode.setViewMode('panel', 'prompt')
})

afterEach(() => {
  view?.unmount()
  view = null
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function railClass(): string[] {
  return String(byClass(view!.root, 'nav-rail')[0].props.class).split(/\s+/)
}

describe('Themed workspace navigation', () => {
  it('drops the hub transition on input and never reuses it for another visit', async () => {
    menuEnabled = true
    route.name = 'hub'
    view = mountFake(NavRail)
    const card = { left: 610, top: 300, width: 300, height: 210 }
    departure.offerDeparture(router, { target: 't2i', skin: 'cosmos', card, clip: card,
      viewport: [1300, 690], cover: '', origin: [803, 510] })
    route.name = 't2i'
    await nextTick()
    expect(railClass()).toContain('linked-hub')
    window.dispatchEvent(new Event('pointerdown'))
    await nextTick()
    expect(railClass()).not.toContain('linked-hub')
    expect(railClass()).not.toContain('from-hub')
    route.name = 'hub'
    await nextTick()
    route.name = 't2i'
    await nextTick()
    expect(railClass()).toContain('from-hub')
    expect(railClass()).not.toContain('linked-hub')
  })

  it('reveals the illustrated rail only on entering from the hub, without replaying it between tools', async () => {
    menuEnabled = true
    route.name = 'hub'
    const props = reactive({ paused: false })
    view = mountFake(NavRail, () => ({ ...props }))
    const go = async (name: string) => { route.name = name; await nextTick() }
    await go('t2i')
    expect(railClass()).toContain('from-hub')
    vi.advanceTimersByTime(1000)
    await nextTick()
    expect(railClass()).not.toContain('from-hub')
    await go('hub')
    await go('t2i')
    expect(railClass()).toContain('from-hub')
    window.localStorage.setItem('tabOrder', JSON.stringify(['BATCH', 'T2I']))
    window.dispatchEvent(new Event('tabOrderChanged'))
    await nextTick()
    expect(railClass()).not.toContain('from-hub')
    await go('batch')
    expect(railClass()).not.toContain('from-hub')
    await go('hub')
    await go('i2i')
    expect(railClass()).toContain('from-hub')
    props.paused = true
    await nextTick()
    expect(railClass()).not.toContain('from-hub')
    props.paused = false
    await nextTick()
    expect(railClass()).not.toContain('from-hub')
  })

  it('moves backwards from Chat to the last visible workspace group in the same order', async () => {
    menuEnabled = true
    route.name = 'chat'
    view = mountFake(NavRail)
    expect(railClass()).not.toContain('has-work-map')
    window.dispatchEvent(Object.assign(new Event('navRailNavigate'), { detail: { direction: -1 } }))
    expect(push).toHaveBeenCalledWith('/creator')
    await nextTick()
    expect(byClass(view.root, 'map-group').slice(-1)[0].props['data-menu']).toBe('creator')
  })

  it('honors the stored group order and each shortcut within TOOLS', () => {
    menuEnabled = true
    window.localStorage.setItem('tabOrder', JSON.stringify(['I2I', 'T2I', 'BATCH', 'XYZ', 'SEARCH', 'EVENT']))
    view = mountFake(NavRail)
    expect(byClass(view.root, 'map-group').slice(0, 4).map(el => el.props['data-menu'])).toEqual(['i2i', 't2i', 'batch', 'tools'])
    const tools = byClass(view.root, 'map-action').filter(el => !el.props['data-scope'])
    expect(tools.map(el => el.props['data-action'])).toEqual(['xyz', 'search', 'event'])
    tools[0].props.onClick()
    expect(push).toHaveBeenCalledWith('/xyz')
  })

  it('keeps flat presets and collapsed navigation free of illustrations', async () => {
    menuEnabled = true
    surface = 'flat'
    view = mountFake(NavRail)
    expect(byClass(view.root, 'arc-slot')).toHaveLength(7)
    expect(byClass(view.root, 'work-map')).toHaveLength(0)
    view.unmount()
    surface = 'cosmos'
    view = mountFake(NavRail)
    byClass(view.root, 'rail-toggle')[0].props.onClick()
    await nextTick()
    expect(railClass()).toContain('collapsed')
    expect(byClass(view.root, 'work-map')).toHaveLength(0)
  })

  it.each(['i2i', 'inpaint'])('keeps the current %s source when toggling panel modes', async name => {
    menuEnabled = true
    route.name = name
    const onWorkspacePage = vi.fn()
    view = mountFake(NavRail, () => ({ onWorkspacePage }))
    const nodes = byClass(view.root, 'map-action')
    for (const node of [nodes[1], nodes[0], nodes[0]]) {
      node.props.onClick()
      await nextTick()
      expect(node.props['aria-pressed']).toBe(true)
    }
    expect(onWorkspacePage.mock.calls).toEqual([['params'], ['prompt'], ['prompt']])
    expect(push).not.toHaveBeenCalled()
  })

  it('uses the saved order for the expanded workspace and nested tools', () => {
    window.localStorage.setItem('tabOrder', JSON.stringify(['I2I', 'T2I', 'XYZ', 'SEARCH', 'EVENT']))
    route.name = 'xyz'
    view = mountFake(NavRail)
    expect(byClass(view.root, 'arc-slot').slice(0, 3).map(el => el.props['data-arc-key'])).toEqual(['i2i', 't2i', 'tools'])
    expect(byClass(view.root, 'arc-sub-btn').map(el => el.props['aria-current'])).toEqual(['page', undefined, undefined])
  })

  it('offers all ten themed shortcuts before opening Batch, with no permanent captions in Cosmos', () => {
    menuEnabled = true
    view = mountFake(NavRail)
    const nodes = byClass(view.root, 'map-action')
    expect(nodes.map(el => el.props['aria-label'])).toEqual([
      '프롬프트', '파라미터', 'EVENT', 'SEARCH', 'XYZ', '일괄', '업스케일', 'ADetailer', 'SAM3', '캡션',
    ])
    expect(nodes.every(el => !el.textContent.trim())).toBe(true)
  })

  it('makes the ten shortcuts distinguishable even with names off', () => {
    const icons = [...navSections.sectionsFor('t2i'), ...navSections.sectionsFor('batch')]
      .map(s => layout.modeAction('t2i', s).icon)
    icons.push('sparkles', 'search', 'grid')
    expect(icons.every(name => ICONS[name]?.length)).toBe(true)
    expect(new Set(icons.map(name => ICONS[name].join(''))).size).toBe(10)
  })

})

describe('NavRail width motion', () => {
  it('switches between hub (196px) and workspace arc (244px) modes without a width transition', async () => {
    view = mountFake(NavRail)
    expect(railClass()).toContain('workspace-arc')
    expect(railClass()).not.toContain('is-collapse-animating')
    route.name = 'hub'
    await nextTick()
    expect(railClass()).not.toContain('workspace-arc')
    expect(railClass()).not.toContain('is-collapse-animating')
    // 폭 전환은 기본 규칙에 없다 — 모드 전환이 한 프레임에 끝난다
    expect(rule('.nav-rail')).not.toMatch(/transition/)
    expect(rule('.nav-rail')).toMatch(/width:\s*196px/)
    expect(rule('.nav-rail.workspace-arc:not(.collapsed)')).toMatch(/width:\s*244px/)
  })

  it('keeps the narrow settings rail separate from desktop and workspace choices', async () => {
    const mq = Object.assign(new EventTarget(), { matches: true })
    window.matchMedia = vi.fn(() => mq as unknown as MediaQueryList)
    route.name = 'settings'
    view = mountFake(NavRail)
    expect(railClass()).toContain('collapsed')
    byClass(view.root, 'rail-toggle')[0].props.onClick()
    await nextTick()
    expect(railClass()).not.toContain('collapsed')
    byClass(view.root, 'rail-toggle')[0].props.onClick()
    await nextTick()
    expect(window.localStorage.getItem('navRailCollapsed')).toBe('0')
    mq.matches = false
    mq.dispatchEvent(new Event('change'))
    await nextTick()
    expect(railClass()).not.toContain('collapsed')
  })

  it('animates the width only while the user collapses or expands the rail', async () => {
    view = mountFake(NavRail)
    expect(rule('.nav-rail.is-collapse-animating')).toMatch(/transition:\s*width 0\.2s/)
    byClass(view.root, 'rail-toggle')[0].props.onClick()
    await nextTick()
    expect(railClass()).toEqual(expect.arrayContaining(['collapsed', 'is-collapse-animating']))
    vi.advanceTimersByTime(300)
    await nextTick()
    expect(railClass()).toContain('collapsed')
    expect(railClass()).not.toContain('is-collapse-animating')
  })
})

describe('NavRail arc layout', () => {
  it('places every node from the arc geometry before the first measurement', () => {
    view = mountFake(NavRail)
    const slots = byClass(view.root, 'arc-slot')
    expect(slots.map((s) => s.props['data-arc-key'])).toEqual(['t2i', 'i2i', 'inpaint', 'editor', 'batch', 'creator', 'tools'])
    slots.forEach((slot, i) => {
      const expected = navRailArc.roundPx(navRailArc.estimatedArcOffset(navRailArc.ARC_NODE_TS[i]))
      expect(slot.props.style['--arc-x']).toBe(`${expected}px`)
    })
    const ribbon = byClass(view.root, 'arc-ribbon')[0]
    expect(ribbon.props.d).toBe(navRailArc.GRAND_ARC_PATH)
  })

  it('widens the list clip to the rail edge by exactly the content inset the arc math assumes', () => {
    const inset = navRailArc.ARC_CONTENT_INSET
    expect(rule('.nav-rail.workspace-arc:not(.collapsed)')).toContain(`padding: 12px 10px 30px ${inset}px`)
    expect(rule('.arc-list')).toContain(`margin-left: -${inset}px`)
    expect(rule('.arc-list')).toContain(`padding: 20px 0 14px ${inset}px`)
    // 노드 반지름(32/2) + 광채 inset 8 = 광채 반지름
    expect(rule('.arc-node')).toMatch(/width:\s*32px/)
    expect(rule('.arc-halo')).toMatch(/inset:\s*-8px/)
    expect(navRailArc.ARC_HALO_RADIUS).toBe(16 + 8)
  })

  it('expresses the arc entrance with translate/opacity only', () => {
    const style = source.slice(source.indexOf('<style scoped>'))
    const keyframes = style.match(/@keyframes ur-rail-arc-[\s\S]*?\n\}/g) || []
    expect(keyframes).toHaveLength(2)
    for (const k of keyframes) {
      const props = [...k.matchAll(/([a-z-]+):/g)].map((m) => m[1])
      expect(props.every((p) => p === 'opacity' || p === 'translate')).toBe(true)
    }
  })

  it('moves the curve and the nodes by the same distance so nodes stay on the curve while it sweeps in', () => {
    const style = source.slice(source.indexOf('<style scoped>'))
    const fromShift = (name: string) => {
      const at = style.indexOf(`@keyframes ${name} {`)
      const block = at < 0 ? '' : style.slice(at, style.indexOf('\n}', at))
      return block.match(/from \{[^}]*translate:\s*(-?[\d.]+px)/)?.[1]
    }
    expect(fromShift('ur-rail-arc-sweep')).toBeDefined()
    expect(fromShift('ur-rail-arc-sweep')).toBe(fromShift('ur-rail-arc-follow'))
  })

  it('wraps the sub-mode chips inside the list clip using the per-slot wrap bound, never the slot\'s own --arc-x', () => {
    // 슬롯은 transform 으로만 밀린다 — 줄바꿈 폭은 슬롯 폭(100%)에서 들여쓰기와 슬롯별 상한
    // (--arc-wrap, 없으면 곡선 최댓값 --arc-x-max)을 뺀다.
    expect(rule('.arc-slot')).toMatch(/transform:\s*translateX\(var\(--arc-x/)
    const drawer = rule('.arc-sub-drawer')
    const indent = drawer.match(/margin-left:\s*(\d+)px/)?.[1]
    expect(indent).toBeDefined()
    expect(drawer).toContain(`max-width: calc(100% - ${indent}px - var(--arc-wrap, var(--arc-x-max, 49px)))`)
    // 12-07 실앱 진동 회귀 방지: 칩 폭이 슬롯별 --arc-x 에 기대면 칩 줄 수 ↔ 노드 y ↔ --arc-x 가
    // 서로를 바꾸며 끝없이 돈다(ResizeObserver loop 경고). 레이아웃에 영향을 주는 규칙은
    // --arc-x 를 읽으면 안 된다 — transform 만 읽을 수 있다.
    expect(drawer).not.toMatch(/var\(--arc-x[,)]/)
    const style = source.slice(source.indexOf('<style scoped>'))
    const layoutUses = style.split('\n').filter((l) => /var\(--arc-x[,)]/.test(l) && !/transform|translate/.test(l))
    expect(layoutUses).toEqual([])
  })

  it('binds --arc-x-max on the list from the arc peak, independent of node positions', () => {
    expect(source).toMatch(/class="arc-list"[\s\S]{0,200}'--arc-x-max'/)
    expect(source).toContain('arcPeakOffset(svgRect, contentLeft)')
  })

  it('starts every slot\'s chip wrap bound at the safe curve peak before the first measurement', () => {
    view = mountFake(NavRail)
    const list = byClass(view.root, 'arc-list')[0]
    const peak = list.props.style['--arc-x-max']
    expect(peak).toBe(`${navRailArc.roundPx(navRailArc.ESTIMATED_ARC_PEAK_OFFSET)}px`)
    for (const slot of byClass(view.root, 'arc-slot')) expect(slot.props.style['--arc-wrap']).toBe(peak)
  })

  it('feeds measured node offsets into the wrap bound only through the grow-only ratchet', () => {
    // 슬롯별 실측 이동량을 줄바꿈 폭에 쓰는 길은 nextArcWrapBounds 하나뿐이다(커지기만 해서 멈춘다).
    expect(source).toContain('nextArcWrapBounds(base, next, peak)')
    const script = source.slice(source.indexOf('<script setup'), source.indexOf('</script>'))
    const assigns = script.split('\n').filter((l) => /arcWrapBounds\.value\s*=[^=]/.test(l)).map((l) => l.trim())
    expect(assigns).toEqual([
      'if (!sameNumbers(wrap, arcWrapBounds.value)) arcWrapBounds.value = wrap',
      "if (typeof requestAnimationFrame !== 'function') { arcWrapBounds.value = wrap; pendingArcWrap = null; return }",
      'if (pendingArcWrap) arcWrapBounds.value = pendingArcWrap',
      "if (!list || !svg) { measuredArcX.value = {}; measuredActivePoint.value = null; arcWrapBounds.value = {}; return }",
    ])
  })

  it('never resizes slots synchronously inside the ResizeObserver callback (that logs \'ResizeObserver loop\')', () => {
    // 콜백·스크롤은 measureArc() — 상한은 다음 프레임(queueArcWrap)에 적용된다. 바로 적용(measureArc(true))은
    // 항목 구성이 바뀐 직후 post-flush 감시(attachArcObserver)에서만 쓴다.
    expect(source).toMatch(/new ResizeObserver\(\(\) => measureArc\(\)\)/)
    expect(source).toMatch(/requestAnimationFrame\(\(\) => \{ arcFrame = 0; measureArc\(\) \}\)/)
    expect(source.match(/measureArc\(true\)/g)).toHaveLength(1)
    expect(source).toMatch(/function attachArcObserver\(\) \{[\s\S]*?measureArc\(true\)[\s\S]*?new ResizeObserver/)
    expect(source).toMatch(/function queueArcWrap[\s\S]*?requestAnimationFrame\(/)
  })
})
