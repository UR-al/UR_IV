import { expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import source from './LaunchHubView.vue?raw'
import { FAMILY_INFO, type FamilyAvailability, type WorkspaceFamily } from '../composables/useWorkspaceFamily'
import { compileSfc, stubComponentModule } from '../testing/compileSfc'
import { byClass, byTag, mountFake } from '../testing/fakeDomRenderer'

it('enters all five workspaces and keeps live node availability distinct from the last selection', async () => {
  const push = vi.fn()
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
