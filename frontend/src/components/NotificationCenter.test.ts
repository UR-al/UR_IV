import { afterEach, expect, it, vi } from 'vitest'
import * as Vue from 'vue'
import source from './NotificationCenter.vue?raw'
import * as modalLayer from '../composables/useModalLayer'
import { createToasts } from '../composables/useToasts'
import * as relativeTime from '../utils/relativeTime'
import { compileSfc, stubComponentModule } from '../testing/compileSfc'
import * as generationTheme from '../composables/useGenerationTheme'
import { byClass, mountFake, type FakeNode, type Mounted } from '../testing/fakeDomRenderer'
import { appModalStack } from '../utils/modalStack'

let mounted: Mounted | undefined
afterEach(() => { mounted?.unmount(); vi.useRealTimers() })

it('binds the panel and bell to focus management for open, clear, Escape and backdrop close', async () => {
  vi.useFakeTimers()
  const toasts = createToasts()
  toasts.addToast('info', '새 알림')
  const trap = vi.fn<(panel: Vue.Ref<FakeNode>, open: Vue.Ref<boolean>, options: { returnFocusTo: Vue.Ref<FakeNode> }) => void>()
  const center = compileSfc(source, 'notification-center', {
    '../composables/useGenerationTheme': generationTheme,
    '../theme/controls/MotifIcon.vue': stubComponentModule('motif-icon'),
    '../composables/useFocusTrap': { useFocusTrap: trap },
    '../composables/useToasts': { useToasts: () => toasts },
    '../composables/useModalLayer': modalLayer,
    '../utils/relativeTime': relativeTime,
  }, { ...Vue, Transition: (_props: unknown, { slots }: Vue.SetupContext) => slots.default?.() })
  mounted = mountFake(center)
  const root = mounted.root
  const [panel, open, { returnFocusTo }] = trap.mock.calls[0]
  const bell = byClass(root, 'notif-bell')[0]
  expect(Vue.toRaw(returnFocusTo.value)).toBe(bell)
  const clickBell = () => bell.props.onClick({ stopPropagation() {} })
  clickBell()
  await Vue.nextTick()
  expect(open.value).toBe(true)
  expect(bell.props['aria-expanded']).toBe(true)
  expect(Vue.toRaw(panel.value)).toBe(byClass(root, 'notif-panel')[0])
  expect(panel.value.props.tabindex).toBe('-1')
  byClass(root, 'notif-clear')[0].props.onClick()
  await Vue.nextTick()
  expect(byClass(root, 'notif-empty')).toHaveLength(1)
  expect(panel.value.focused).toBe(true)
  expect(appModalStack.closeTop()).toBe(true)
  await Vue.nextTick()
  expect(panel.value).toBeNull()
  expect(open.value).toBe(false)
  clickBell()
  await Vue.nextTick()
  byClass(root, 'notif-overlay')[0].props.onClick()
  await Vue.nextTick()
  expect(panel.value).toBeNull()
  expect(bell.props['aria-expanded']).toBe(false)
})
