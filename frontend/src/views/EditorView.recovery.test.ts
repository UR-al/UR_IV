import { afterEach, expect, it, vi } from 'vitest'
import { KeepAlive, defineComponent, h, nextTick, ref } from 'vue'
import { mountFake, type Mounted } from '../testing/fakeDomRenderer'
import { compileSfc, stubComponentModule } from '../testing/compileSfc'
import { appModalStack } from '../utils/modalStack'
import source from './EditorView.vue?raw'

const backend = vi.hoisted(() => ({
  editorCheckAutoSave: vi.fn((reply: (json: string) => void) => reply('{"exists":true,"path":"old.png","basename":"old.png"}')),
  editorClearAutoSave: vi.fn(),
}))
vi.mock('../bridge.js', () => ({ getBackend: async () => backend, onBackendEvent: () => () => {} }))
// The fake renderer has no browser focus API. Focus behavior has its own DOM tests.
vi.mock('../composables/useFocusTrap', () => ({ useFocusTrap: () => {} }))
let mounted: Mounted | undefined
afterEach(() => { mounted?.unmount(); vi.unstubAllGlobals() })

it('checks recovery only on first activation and Escape keeps the previous work', async () => {
  const storage = { getItem: () => null, setItem: vi.fn() }
  vi.stubGlobal('window', Object.assign(new EventTarget(), { localStorage: storage }))
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('document', new EventTarget())
  const imports = [...source.matchAll(/from '(\.\.\/[^']+)'/g)].map(m => m[1])
  const modules: Record<string, unknown> = {}
  for (const name of new Set(imports)) {
    if (name.includes('/types/')) continue
    if (name.endsWith('.vue')) modules[name] = stubComponentModule('editor-child')
    else if (name === '../bridge.js') modules[name] = await import('../bridge.js')
    else if (name === '../composables/useFocusTrap') modules[name] = await import('../composables/useFocusTrap')
    else modules[name] = await vi.importActual(name)
  }
  const EditorView = compileSfc(source, 'editor-recovery', modules)
  mounted = mountFake(EditorView)
  await nextTick()
  expect(backend.editorCheckAutoSave).not.toHaveBeenCalled()
  mounted.unmount()
  const editing = ref(true)
  const other = defineComponent(() => () => h('div'))
  mounted = mountFake(defineComponent(() => () => h(KeepAlive, null, {
    default: () => h(editing.value ? EditorView : other),
  })))
  await nextTick()
  await nextTick()
  expect(backend.editorCheckAutoSave).toHaveBeenCalledTimes(1)
  expect(appModalStack.isAnyOpen()).toBe(true)
  expect(mounted.root.textContent).toContain('old.png')
  appModalStack.closeTop()
  await nextTick()
  expect(appModalStack.isAnyOpen()).toBe(false)
  expect(backend.editorClearAutoSave).not.toHaveBeenCalled()
  editing.value = false
  await nextTick()
  editing.value = true
  await nextTick()
  expect(backend.editorCheckAutoSave).toHaveBeenCalledTimes(1)
})
