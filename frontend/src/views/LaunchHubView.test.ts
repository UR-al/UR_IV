import { expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import source from './LaunchHubView.vue?raw'
import { FAMILY_INFO, type FamilyAvailability, type WorkspaceFamily } from '../composables/useWorkspaceFamily'
import { compileSfc, stubComponentModule } from '../testing/compileSfc'
import { byClass, byTag, mountFake } from '../testing/fakeDomRenderer'
import * as departure from '../components/workspace/menu/hubDeparture'
import * as artwork from '../theme/artworkAssets'

it('enters all five workspaces and keeps live node availability distinct from the last selection', async () => {
  const push = vi.fn().mockResolvedValue(undefined)
  const action = vi.fn()
  const recent = ref<WorkspaceFamily>('moss')
  const availability = ref<Record<string, Partial<FamilyAvailability>>>({
    anima: { checked: true, available: true },
    krea2: { checked: true, available: false, reason: 'Missing nodes' },
  })
  const selectFamily = vi.fn((id: WorkspaceFamily) => { recent.value = id })
  const artworkSpy = vi.fn((id: string, surface?: string) => `/hub/${surface || 'flat'}/${id}.webp`)
  const component = compileSfc(source, 'launch-hub', {
    'vue-router': { useRouter: () => ({ push }) },
    '../components/OrganicThemeBorder.vue': stubComponentModule('organic-border'),
    '../components/workspace/menu/hubDeparture': departure,
    '../theme/artworkAssets': artwork,
    '../composables/useWorkspaceFamily': { FAMILY_INFO, useWorkspaceFamily: () => ({ recent, selectFamily, availability }) },
    '../theme/applyTheme': {
      getThemeState: () => ({ preset: 'botanical', overrides: {}, artworkEnabled: true, bgAnimationEnabled: true, uiMotionEnabled: true, celebrationEnabled: true }),
      getSurfaceForPreset: () => 'botanical',
      subscribeTheme: () => () => {},
    },
    '../theme/hubArtworks': {
      getHubCardArtworkUrl: artworkSpy,
      isBespokeHubWorldCover: (id: string, surface?: string) => surface === 'botanical' && (id === 'anima' || id === 'moss'),
    },
    '../stores/widgetStore.js': { requestAction: action },
  })
  const view = mountFake(component)
  try {
    const cards = byClass(view.root, 'family-card')
    expect(cards.map(card => card.props['data-family'])).toEqual(['anima', 'moss', 'krea2', 'qwen'])
    expect(artworkSpy).toHaveBeenCalledWith('anima', 'botanical')
    expect(cards[0].textContent).toContain('노드 사용 가능')
    expect(cards[1].textContent).toContain('최근')
    expect(cards[1].textContent).toContain('노드 미확인')
    expect(cards[2].textContent).toContain('노드 · 모델 점검 필요')
    cards.forEach(card => card.props.onClick())
    const secondary = byTag(byClass(view.root, 'secondary')[0], 'button')
    secondary[0].props.onClick()
    await nextTick()
    expect(selectFamily.mock.calls.map(([id]) => id)).toEqual(['anima', 'moss', 'krea2', 'qwen', 'sdxl'])
    expect(push.mock.calls.slice(0, 5)).toEqual(Array.from({ length: 5 }, () => [{ name: 't2i' }]))
    expect(secondary[0].textContent).toContain('최근')
    secondary[1].props.onClick()
    secondary[2].props.onClick()
    expect(push.mock.calls.slice(-2)).toEqual([[{ name: 'creator' }], [{ name: 'chat' }]])
    byClass(view.root, 'refresh-nodes')[0].props.onClick()
    expect(action).toHaveBeenLastCalledWith('workspace_capabilities', { refresh: true })
  } finally { view.unmount() }
})

it('grows only on large hub areas and centres the block by height without clipping its top', () => {
  const style = source.slice(source.indexOf('<style scoped>'))
  // 1440x900 이하 모양의 기준값은 그대로다.
  expect(style).toMatch(/\.hub-content \{[^}]*max-width: 1080px;[^}]*margin: 0 auto;/)
  // 세로 가운데는 flex 열의 위아래 빈 칸이 맡는다 — 위 칸은 허브 높이 880 을 넘는 만큼까지만(1440x900 = 872 → 0),
  // 높이에만 걸려 레일 접기(폭 변화)로 튀지 않고, 넘치면 0 → 위에서부터 스크롤.
  expect(style).toMatch(/\.launch-hub \{[^}]*container: hub \/ size;[^}]*display: flex;[^}]*flex-direction: column;/)
  expect(style).toMatch(/\.launch-hub::before, \.launch-hub::after \{ content: ''; flex: 1 1 0; \}/)
  expect(style).toMatch(/\.launch-hub::before \{ max-height: max\(0px, 100% - 880px\); \}/)
  const at = style.indexOf('@container hub (min-width: 1500px) {')
  expect(at).toBeGreaterThan(style.indexOf('.hub-content {'))
  const block = style.slice(at)
  // 폭 질의는 크기만 바꾼다 — 자리(세로 여백)를 켜고 끄면 경계에서 블록이 한 번에 튄다.
  expect(block).not.toMatch(/margin-block/)
  expect(block).toMatch(/--hub-g: clamp\(0px, min\(100cqw - 1500px, \(100cqh - 900px\) \* 2\.5\), 860px\);/)
  // 카드는 넓어지기만 하지 않고 지금 비율대로 높이도 크며, 내용이 길면 더 늘어난다(넘치지 않음).
  expect(block).toMatch(/\.family-card \{[^}]*aspect-ratio: 476 \/ 225;[^}]*min-height: auto;/)
})
