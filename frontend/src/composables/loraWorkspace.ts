import { inject, provide, ref, shallowRef, type InjectionKey, type Ref } from 'vue'
import { useRouter } from 'vue-router'
import type { LoraEntry } from '../types/bridge'
import type { LibraryTrial } from '../utils/loraLibrary'
import type { LabCell } from '../utils/xyzLab'
import { requestAction } from '../stores/widgetStore.js'

interface Entry {
  saveLive?: boolean
  cover?: string
  coverFor?: string
  result?: { trial: LibraryTrial; cell: LabCell; cover: boolean }
}
const workspaceKey: InjectionKey<ReturnType<typeof provideLoraWorkspace>> = Symbol('lora-workspace')

// The keep-alive views own their edits. Only explicit navigation carries a command.
export function provideLoraWorkspace(source: {
  history: Ref<string[]>
  current: Ref<string>
  setNames: Readonly<Ref<string[]>>
  readSet: (name: string) => LoraEntry[]
}) {
  const router = useRouter()
  const entry = shallowRef<Entry>()
  const experiment = shallowRef<LibraryTrial>()
  const lastStudio = ref(false)
  const selected = shallowRef<{ id: string; name: string }>()
  async function open(studio = true, command?: Entry) {
    entry.value = command
    lastStudio.value = studio
    const changed = router.currentRoute.value.name !== 'lora'
    await router.push({ name: 'lora', query: studio ? { view: 'studio' } : {} })
    if (changed && router.currentRoute.value.name === 'lora') requestAction('vue_tab_switch', { tab: 'lora' })
  }
  async function explore(trial: LibraryTrial) {
    experiment.value = trial
    await router.push({ name: 'xyz' })
    if (router.currentRoute.value.name === 'xyz') requestAction('vue_tab_switch', { tab: 'xyz' })
  }
  const api = { ...source, entry, experiment, lastStudio, selected, open, explore }
  provide(workspaceKey, api)
  return api
}

export function useLoraWorkspace() {
  const api = inject(workspaceKey)
  if (!api) throw new Error('LoRA 작업실을 찾을 수 없습니다.')
  return api
}
