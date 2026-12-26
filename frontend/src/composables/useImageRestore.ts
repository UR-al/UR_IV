import { computed, inject, provide, shallowRef, type InjectionKey } from 'vue'
import { useRouter } from 'vue-router'
import { requestAction, useWidgetStore } from '../stores/widgetStore.js'
import { usePromptOrder } from './usePromptOrder'
import { useWorkspaceFamily, FAMILY_INFO } from './useWorkspaceFamily'
import { useToasts } from './useToasts'
import { buildWorkspaceModelGroups } from '../utils/workspaceModelOptions'
import type { LiveLora } from '../utils/xyzTransfer'
import type { RestoreRow } from '../utils/restoreLoras'
import { applyRestore, type RestoreReceipt, type RestoreTarget } from '../utils/imageRestore'

interface Applied extends RestoreReceipt { filename: string; workspace: string; from: string }
const restoreKey: InjectionKey<ReturnType<typeof provideImageRestore>> = Symbol('image-restore')

/** Scope the live target and the single undo record to this app, outside keep-alive views. */
export function provideImageRestore(lora: LiveLora, options: {
  highRes: () => boolean
  backend: () => string
  openPanel: (parameters: boolean) => void
}) {
  const router = useRouter()
  const { addToast } = useToasts()
  const { widgets, getProperty, applyPromptPatch } = useWidgetStore()
  const { sectionOrder } = usePromptOrder()
  const { activeFamily, recent, backendKind, workspaceModel, workspaceClip, modelChoices } = useWorkspaceFamily()
  const workspace = computed(() => [recent.value ?? 'legacy', backendKind.value, options.backend()].join('|'))
  const target = computed<RestoreTarget>(() => {
    const family = activeFamily.value
    const managed = recent.value !== null && family !== 'sdxl' && !(family === 'anima' && backendKind.value === 'webui')
    return {
      family, widgets, lora, order: sectionOrder.value, setPrompt: applyPromptPatch,
      backendId: workspace.value, comfy: backendKind.value === 'comfyui', highRes: options.highRes(),
      enabled: key => getProperty(key, 'enabled') !== false,
      items(key) {
        const raw: unknown = getProperty(key, 'items')
        const items = Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string' && !!v.trim()) : []
        if (key !== 'model_combo' || !managed) return items
        return buildWorkspaceModelGroups(family, FAMILY_INFO[family].label, modelChoices.value.unet, items)
          .flatMap(g => g.options).filter(Boolean)
      },
      managed: managed ? {
        get model() { return workspaceModel.value }, set model(v: string) { workspaceModel.value = v },
        get clip() { return workspaceClip.value }, set clip(v: string) { workspaceClip.value = v },
      } : undefined,
    }
  })
  const receipt = shallowRef<Applied>()
  async function go(name: string) {
    if (router.currentRoute.value.name === name) return
    await router.push({ name })
    if (router.currentRoute.value.name === name) requestAction('vue_tab_switch', { tab: name })
  }
  async function apply(rows: RestoreRow[], filename: string) {
    const result = applyRestore(rows, target.value)
    receipt.value = { ...result, filename, workspace: workspace.value, from: String(router.currentRoute.value.name) }
    await go('t2i')
    options.openPanel(result.parameters)
  }
  function undo() {
    const saved = receipt.value
    if (!saved) return
    if (saved.workspace !== workspace.value) {
      addToast('warning', '복원할 때 사용한 작업실과 백엔드에서 되돌릴 수 있습니다.')
      return
    }
    const { reverted, kept } = saved.undo()
    receipt.value = undefined
    addToast(kept ? 'info' : 'success', kept ? reverted + '개 되돌림 · 이후 편집한 ' + kept + '개 유지' : '이전 T2I 설정으로 되돌렸습니다.')
  }
  const api = { target, receipt, apply, undo, go }
  provide(restoreKey, api)
  return api
}

export function useImageRestore() {
  const ctx = inject(restoreKey)
  if (!ctx) throw new Error('이미지 복원 대상을 찾을 수 없습니다.')
  return ctx
}
