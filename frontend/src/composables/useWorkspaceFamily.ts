import { computed, reactive, readonly, ref, watch } from 'vue'
import { onBackendEvent } from '../bridge.js'
import { requestAction, useWidgetStore, whenWidgetValuesLoaded } from '../stores/widgetStore.js'
import { persistUiPrefs } from './uiPrefs'
import { readStoredBool } from '../utils/uiPrefMirror'
import { modelKind } from '../utils/anima38Card'
import { readSnapref, snaprefParams, type SnaprefSettings } from '../utils/animaSnapref'
import { createTrailingDebounce, flushOnPageHide } from '../utils/trailingDebounce'
import { composeSections } from '../utils/promptPatches'
import { usePromptOrder } from './usePromptOrder'

export const FAMILY_IDS = ['anima', 'moss', 'krea2', 'qwen', 'sdxl'] as const
export type WorkspaceFamily = typeof FAMILY_IDS[number]
export const FAMILY_INFO = {
  anima: { label: 'ANIMA', tagline: '캐릭터와 화풍을 참조해 일러스트를 생성합니다.', steps: 30, cfg: 4.5, icon: 'sparkles', modelKey: 'anima_unet' },
  moss: { label: 'MOSS', tagline: '원본의 구도와 색을 살려 이미지를 편집합니다.', steps: 50, cfg: 3, icon: 'layers', modelKey: 'moss_unet' },
  krea2: { label: 'KREA2', tagline: '8단계 생성과 피사체의 정체성을 유지하는 편집.', steps: 8, cfg: 1, icon: 'wand', modelKey: 'krea2_unet' },
  qwen: { label: 'QWEN', tagline: '여러 이미지와 자연어 지시로 장면을 합성합니다.', steps: 40, cfg: 1, icon: 'cards', modelKey: 'qwen21_unet' },
  sdxl: { label: 'SDXL · 기타', tagline: '체크포인트로 생성', steps: 30, cfg: 7, icon: 'image', modelKey: 'checkpoint' },
} as const

export type TorchCompileMode = 'off' | 'inductor_dynamic' | 'inductor_static'

export interface WorkspaceAcceleration {
  attention_mode: 'sdpa' | 'sage'
  torch_compile: TorchCompileMode
  compile_vae: boolean
  fast_png_transfer: boolean
  disable_live_preview: boolean
  fp32_stream: boolean
  spectrum: boolean
  qwen2d_vae: boolean
  h3_first_block_cache: boolean
  h3_pdmd_4step: boolean
  h3_motion_booster: boolean
}
const accelerationDefaults: WorkspaceAcceleration = {
  attention_mode: 'sdpa', torch_compile: 'off', compile_vae: false,
  fast_png_transfer: false, disable_live_preview: false,
  fp32_stream: true, spectrum: false, qwen2d_vae: true,
  h3_first_block_cache: true, h3_pdmd_4step: false, h3_motion_booster: false,
}
const imageAccelerationKeys = [
  'attention_mode', 'torch_compile', 'compile_vae', 'fast_png_transfer', 'disable_live_preview',
  'fp32_stream', 'spectrum', 'qwen2d_vae',
] as const
const h3Keys = ['h3_first_block_cache', 'h3_pdmd_4step', 'h3_motion_booster'] as const
const widgetKeys = [
  'char_count_input', 'character_input', 'copyright_input', 'artist_input',
  'prefix_prompt_text', 'main_prompt_text', 'suffix_prompt_text', 'exclude_prompt_local_input',
  'neg_prompt_text', 'model_combo', 'te_main_input', 'vae_main_combo',
  'steps_input', 'cfg_input', 'width_input', 'height_input', 'total_prompt_display',
] as const
const promptWidgetKeys = [
  'char_count_input', 'character_input', 'copyright_input', 'artist_input',
  'prefix_prompt_text', 'main_prompt_text', 'suffix_prompt_text', 'exclude_prompt_local_input',
  'neg_prompt_text', 'total_prompt_display',
] as const
type WidgetKey = typeof widgetKeys[number]
type WidgetSnapshot = Partial<Record<WidgetKey, string>>
export type ReferenceMethod = 'snapref' | 'siglip2' | 'i2i' | 'reference' | 'edit'
const methods: Record<WorkspaceFamily, ReferenceMethod[]> = {
  anima: ['snapref', 'siglip2'], moss: ['snapref', 'i2i'], krea2: ['reference', 'edit'],
  qwen: ['reference'], sdxl: ['reference'],
}
interface FamilySnapshot {
  widgets: WidgetSnapshot
  model: string
  clip: string
  qwen35: string
  vae: string
  references: string[]
  method: ReferenceMethod
  snapref: SnaprefSettings
  preserveAlpha: boolean
  acceleration: Partial<WorkspaceAcceleration>
}
export interface FamilyAvailability {
  family: string
  available: boolean
  checked: boolean
  reason?: string
  registered_features?: Record<string, boolean | null>
}
type Choices = Record<string, string[]>
const storageKey = 'workspaceFamilies.v1'
const widgets = () => useWidgetStore().widgets
function isFamily(value: unknown): value is WorkspaceFamily {
  return FAMILY_IDS.some(id => id === value)
}
function load() {
  try { return JSON.parse(localStorage.getItem(storageKey) || '{}') || {} } catch { return {} }
}
const saved = load()
function accelerationPatch(value: unknown): Partial<WorkspaceAcceleration> {
  if (!value || typeof value !== 'object') return {}
  const item = value as Record<string, unknown>
  const result: Partial<WorkspaceAcceleration> = {}
  if (item.attention_mode === 'sage' || item.attention_mode === 'sdpa') result.attention_mode = item.attention_mode
  if (item.torch_compile === 'off' || item.torch_compile === 'inductor_dynamic' || item.torch_compile === 'inductor_static') {
    result.torch_compile = item.torch_compile
  }
  for (const key of ['compile_vae', 'fast_png_transfer', 'disable_live_preview', 'fp32_stream', 'spectrum', 'qwen2d_vae', ...h3Keys] as const) {
    if (typeof item[key] === 'boolean') result[key] = item[key]
  }
  return result
}
function makeSnapshot(id: WorkspaceFamily, source: Record<string, any> = saved): FamilySnapshot {
  const data = source?.families?.[id]
  const values: WidgetSnapshot = {}
  for (const key of widgetKeys) {
    if (typeof data?.widgets?.[key] === 'string') values[key] = data.widgets[key]
  }
  return {
    widgets: values, model: typeof data?.model === 'string' ? data.model : '',
    clip: typeof data?.clip === 'string' ? data.clip : '',
    qwen35: typeof data?.qwen35 === 'string' ? data.qwen35 : '',
    vae: typeof data?.vae === 'string' ? data.vae : '',
    references: Array.isArray(data?.references) ? [...new Set<string>(data.references.filter((v: unknown) => typeof v === 'string' && v))].slice(0, 4) : [],
    method: methods[id].includes(data?.method) ? data.method : methods[id][0],
    snapref: readSnapref(data?.snapref, id === 'anima' && data?.references?.length === 4),
    preserveAlpha: data?.preserveAlpha !== false, acceleration: accelerationPatch(data?.acceleration),
  }
}
function hasPromptContent(snapshot: WidgetSnapshot | Record<string, unknown>): boolean {
  return promptWidgetKeys.some(key => typeof snapshot?.[key] === 'string' && String(snapshot[key]).trim().length > 0)
}
function snapshotPayload() {
  return {
    active: recent.value,
    updatedAt: localUpdatedAt,
    families: Object.fromEntries(FAMILY_IDS.map(id => [id, {
      widgets: { ...families[id].widgets },
      model: families[id].model,
      clip: families[id].clip,
      qwen35: families[id].qwen35,
      vae: families[id].vae,
      references: [...families[id].references],
      method: families[id].method,
      ...(id === 'anima' ? { snapref: { ...families[id].snapref } } : {}),
      preserveAlpha: families[id].preserveAlpha,
      acceleration: { ...families[id].acceleration },
    }])),
  }
}
const families = reactive(Object.fromEntries(FAMILY_IDS.map(id => [id, makeSnapshot(id)])) as Record<WorkspaceFamily, FamilySnapshot>)
const recent = ref<WorkspaceFamily | null>(isFamily(saved.active) ? saved.active : null)
let localUpdatedAt = typeof saved.updatedAt === 'number' ? saved.updatedAt : 0
const activeFamily = ref<WorkspaceFamily>(recent.value ?? 'sdxl')
const current = computed(() => families[activeFamily.value])
const policy = reactive<WorkspaceAcceleration>({ ...accelerationDefaults, ...accelerationPatch(saved.policy) })
const acceleration = computed(() => ({ ...policy, ...current.value.acceleration }))
const referenceImages = computed(() => current.value.references)
const openHubOnStart = ref(readStoredBool('openHubOnStart', true))
const availability = ref<Record<string, FamilyAvailability>>({})
const modelChoices = ref<Choices>({})
const backendKind = ref('')
const clothingInstruction = ref<{ route: string; prompt: string; id: string } | null>(null)
function applyClothingInstruction(route: string, prompt: string, id: string) {
  const store = useWidgetStore()
  const edits = { main_prompt_text: prompt, total_prompt_display: prompt }
  if (store.applyPromptPatch) store.applyPromptPatch(edits)
  else Object.assign(store.widgets, edits)
  clothingInstruction.value = { route, prompt, id }
}
const canUseLanpaint = computed(() => availability.value[activeFamily.value]?.registered_features?.lanpaint === true)

let workspaceBoundInitialized = false
let userTouchedWorkspace = false
const persistFamiliesToDisk = createTrailingDebounce(() => {
  if (!recent.value) return
  persistUiPrefs({ workspaceFamilies: snapshotPayload() })
}, 300)
flushOnPageHide(() => persistFamiliesToDisk.flush())

function persist(syncDisk = true) {
  if (syncDisk) localUpdatedAt = Date.now()
  try { localStorage.setItem(storageKey, JSON.stringify({ active: recent.value, updatedAt: localUpdatedAt, families, policy })) } catch { /* storage disabled */ }
  if (syncDisk && recent.value) persistFamiliesToDisk()
}
function capture(): WidgetSnapshot {
  const live = widgets()
  return Object.fromEntries(widgetKeys.filter(key => live[key] != null).map(key => [key, String(live[key])]))
}
function isAnimaModel(name: string) {
  const kind = modelKind(useWidgetStore().getProperty('model_combo', 'animaKinds'), name)
  return kind === 'v2' || kind === 'anima' || (kind === 'unknown' && /anima/i.test(name))
}
function legacyFamily(): WorkspaceFamily {
  const live = widgets()
  if (String(live.generation_family_combo).toLowerCase() === 'krea2') return 'krea2'
  return isAnimaModel(String(live.model_combo ?? '')) ? 'anima' : 'sdxl'
}
function restoreCheckpoint(id: WorkspaceFamily, name?: string) {
  const live = widgets()
  const items = useWidgetStore().getProperty('model_combo', 'items')
  const choices: string[] = Array.isArray(items) ? items.filter(item => typeof item === 'string') : []
  if (name && (!choices.length || choices.includes(name))) {
    live.model_combo = name
    return
  }
  if (id !== 'anima' && id !== 'sdxl') return
  const matches = (item: string) => id === 'anima' ? isAnimaModel(item) : !isAnimaModel(item) && !/krea.?2|moss.image|qwen.image/i.test(item)
  const next = choices.includes(live.model_combo) && matches(live.model_combo) ? live.model_combo : choices.find(matches)
  if (next) live.model_combo = next
}
function restore(id: WorkspaceFamily) {
  const value = families[id].widgets
  const defaults: WidgetSnapshot = {
    steps_input: String(FAMILY_INFO[id].steps), cfg_input: String(FAMILY_INFO[id].cfg),
    width_input: '1024', height_input: '1024',
  }
  const live = widgets()
  live.generation_family_combo = id === 'krea2' ? 'Krea2' : 'Standard'
  const write = useWidgetStore().applyPromptPatch
  const batch = typeof write === 'function'
  if (batch) {
    const patch = Object.fromEntries(promptWidgetKeys.map(key => [key, value[key] ?? '']))
    // Old snapshots can contain only the individual fields. A stored empty
    // final, however, was explicitly cleared: never substitute the main field.
    patch.total_prompt_display = value.total_prompt_display ?? composeSections(value, usePromptOrder().sectionOrder.value)
    write(patch)
  }
  for (const key of widgetKeys) {
    if (batch && promptWidgetKeys.some(k => k === key)) continue
    // Older workspaces can have only the individual fields. Don't create a blank
    // override when neither the loaded snapshot nor the host supplied a final.
    if (key === 'total_prompt_display' && value[key] == null && live[key] == null) continue
    if (key === 'model_combo') {
      restoreCheckpoint(id, value.model_combo)
      continue
    }
    live[key] = value[key] ?? defaults[key] ?? ''
  }
}
function selectFamily(id: WorkspaceFamily) {
  if (!isFamily(id)) return
  userTouchedWorkspace = true
  if (activeFamily.value !== id) {
    families[activeFamily.value].widgets = capture()
    activeFamily.value = id
    restore(id)
  }
  recent.value = id
  current.value.widgets = capture()
  persist()
  syncWorkspace()
}
function setAcceleration(patch: Partial<WorkspaceAcceleration>) {
  const values = accelerationPatch(patch)
  Object.assign(policy, values)
  for (const family of FAMILY_IDS) {
    for (const key of imageAccelerationKeys) if (key in values) delete families[family].acceleration[key]
  }
  persistUiPrefs({ workspaceAcceleration: { ...policy } })
  persist()
  syncWorkspace()
}
function setFamilyAcceleration(patch: Partial<WorkspaceAcceleration>) {
  const values = accelerationPatch(patch)
  Object.assign(current.value.acceleration, Object.fromEntries(imageAccelerationKeys.filter(key => values[key] !== undefined).map(key => [key, values[key]])))
  persist()
  syncWorkspace()
}
function setOpenHubOnStart(value: boolean) {
  openHubOnStart.value = value
  persistUiPrefs({ openHubOnStart: value })
}
function restoreWorkspacePrefs(prefs: Record<string, unknown>) {
  if (typeof prefs.openHubOnStart === 'boolean') openHubOnStart.value = prefs.openHubOnStart
  let changed = false
  if (prefs.workspaceAcceleration) {
    Object.assign(policy, accelerationPatch(prefs.workspaceAcceleration))
    changed = true
  }
  const disk = prefs.workspaceFamilies
  if (disk && typeof disk === 'object' && !userTouchedWorkspace) {
    const record = disk as Record<string, any>
    const diskUpdatedAt = typeof record.updatedAt === 'number' ? record.updatedAt : 0
    const diskIsNewer = diskUpdatedAt > localUpdatedAt
    if (diskIsNewer) localUpdatedAt = diskUpdatedAt
    for (const id of FAMILY_IDS) {
      if (!record.families?.[id]) continue
      const parsed = makeSnapshot(id, record)
      const localEmpty = Object.keys(families[id].widgets).length === 0 && !families[id].model && !families[id].vae && !families[id].clip
      if (localEmpty || diskIsNewer) {
        Object.assign(families[id], parsed)
        changed = true
      } else {
        // Fill missing model/VAE/TE/Qwen3.5 selections from disk if localStorage lost them on os._exit
        if (!families[id].model && parsed.model) { families[id].model = parsed.model; changed = true }
        if (!families[id].clip && parsed.clip) { families[id].clip = parsed.clip; changed = true }
        if (!families[id].qwen35 && parsed.qwen35) { families[id].qwen35 = parsed.qwen35; changed = true }
        if (!families[id].vae && parsed.vae) { families[id].vae = parsed.vae; changed = true }
        if (!hasPromptContent(families[id].widgets) && hasPromptContent(parsed.widgets)) {
          families[id].widgets = { ...families[id].widgets, ...parsed.widgets }
          changed = true
        }
      }
    }
    if ((diskIsNewer || !recent.value) && isFamily(record.active)) {
      recent.value = record.active
      activeFamily.value = record.active
      if (workspaceBoundInitialized) {
        const live = widgets()
        if (!hasPromptContent(families[record.active].widgets) && hasPromptContent(live)) {
          families[record.active].widgets = { ...families[record.active].widgets, ...capture() }
        } else if (diskIsNewer || !hasPromptContent(live)) {
          restore(record.active)
        }
      }
      changed = true
    }
  }
  if (changed) {
    persist(false)
    syncWorkspace()
  }
}
function setReferences(paths: string[], id: WorkspaceFamily = activeFamily.value) {
  families[id].references = [...new Set(paths.filter(Boolean))].slice(0, 4)
  if (id === activeFamily.value && paths.length && !recent.value) recent.value = id
  persist()
  syncWorkspace()
}
function appendReferences(id: WorkspaceFamily, paths: string[], limit: number) {
  const existing = families[id].references
  const add = [...new Set(paths)].filter(path => path && !existing.includes(path)).slice(0, Math.max(0, limit - existing.length))
  if (add.length) setReferences([...existing, ...add], id)
  return add.length
}
function setMethod(method: ReferenceMethod) {
  if (!methods[activeFamily.value].includes(method)) return
  current.value.method = method
  persist()
  syncWorkspace()
}
const snapref = computed(() => families.anima.snapref)
function setSnapref(patch: Partial<SnaprefSettings>) {
  families.anima.snapref = readSnapref({ ...snapref.value, ...patch })
  persist()
  syncWorkspace()
}
const preserveAlpha = computed({
  get: () => current.value.preserveAlpha,
  set(value: boolean) { current.value.preserveAlpha = value; persist(); syncWorkspace() },
})
function modelField(key: 'model' | 'clip' | 'qwen35' | 'vae') {
  return computed({
    get: () => current.value[key],
    set(value: string) { current.value[key] = value; persist(); syncWorkspace() },
  })
}
const workspaceModel = modelField('model')
const workspaceClip = modelField('clip')
const workspaceQwen35 = modelField('qwen35')
const workspaceVae = modelField('vae')
function refreshWorkspaceModels() {
  requestAction('workspace_capabilities', { refresh: true })
}
function workspaceParams() {
  const id = activeFamily.value
  const live = widgets()
  const method = current.value.method
  const model = id === 'sdxl' ? live.model_combo : current.value.model
  const preset: Record<string, string> = {}
  if (model) preset[FAMILY_INFO[id].modelKey] = model
  if (id !== 'sdxl') {
    const prefix = id === 'qwen' ? 'qwen21' : id
    if (current.value.vae) preset[prefix + '_vae'] = current.value.vae
    if (current.value.clip) preset[prefix + '_clip'] = current.value.clip
    if (id === 'anima' && current.value.qwen35) preset.anima_qwen35 = current.value.qwen35
  }
  return {
    family: id, prompt: String(live.total_prompt_display ?? live.main_prompt_text ?? ''), negative_prompt: String(live.neg_prompt_text || ''),
    steps: Number(live.steps_input || FAMILY_INFO[id].steps), cfg: Number(live.cfg_input ?? FAMILY_INFO[id].cfg),
    width: Number(live.width_input || 1024), height: Number(live.height_input || 1024),
    reference_images: [...referenceImages.value], preserve_alpha: preserveAlpha.value, ...acceleration.value,
    ...(Object.keys(preset).length ? { model_preset: preset } : {}),
    ...(id === 'anima' ? (method === 'snapref' ? snaprefParams(snapref.value, referenceImages.value.length) : { reference_engine: method }) : {}),
    ...(id === 'moss' ? { reference_method: method, use_i2i_reference: method === 'i2i' } : {}),
    ...(id === 'krea2' ? { reference_method: method } : {}),
  }
}
function syncWorkspace() {
  if (recent.value) requestAction('set_workspace_state', workspaceParams())
}
function bindWorkspace() {
  let initialized = false
  const stopInitial = whenWidgetValuesLoaded(() => {
    if (recent.value) {
      const live = widgets()
      // Never wipe freshly loaded prompt_settings.json prompts with an empty/stale localStorage snapshot
      // (Chromium localStorage can lose unflushed writes when the desktop app exits via os._exit).
      if (!hasPromptContent(families[recent.value].widgets) && hasPromptContent(live)) {
        for (const key of promptWidgetKeys) {
          if (live[key] != null && String(live[key]).trim()) {
            families[recent.value].widgets[key] = String(live[key])
          }
        }
      }
      restore(recent.value)
    } else {
      activeFamily.value = legacyFamily()
    }
    initialized = true
    workspaceBoundInitialized = true
    syncWorkspace()
  })
  const stopLegacy = watch(legacyFamily, family => {
    if (initialized && !recent.value) activeFamily.value = family
  })
  let timer: ReturnType<typeof setTimeout> | undefined
  const stop = watch(capture, () => {
    if (!initialized || !recent.value) return
    userTouchedWorkspace = true
    current.value.widgets = capture()
    persist()
    clearTimeout(timer)
    timer = setTimeout(syncWorkspace, 160)
  })
  let backendConnected = false
  let capabilitiesRefreshPending = false
  const stopCaps = onBackendEvent('workspaceCapabilities', (json: string) => {
    capabilitiesRefreshPending = false
    try {
      const payload = JSON.parse(json)
      if (Array.isArray(payload.families)) availability.value = Object.fromEntries(payload.families.filter((item: FamilyAvailability) => item?.family).map((item: FamilyAvailability) => [item.family, item]))
      if (payload.modelChoices && typeof payload.modelChoices === 'object') modelChoices.value = payload.modelChoices
    } catch { /* retain the last complete discovery */ }
  })
  const stopBackend = onBackendEvent('backendStatus', (json: string) => {
    try {
      const payload = JSON.parse(json)
      const nextKind = payload?.kind ?? ''
      const nextConnected = Boolean(payload?.connected)
      const hasChoices = Boolean(
        modelChoices.value.unet?.length || modelChoices.value.vae?.length || modelChoices.value.clip?.length,
      )
      const shouldRefresh = nextKind === 'comfyui' && nextConnected && !capabilitiesRefreshPending
        && (!backendConnected || backendKind.value !== 'comfyui' || !hasChoices)
      backendKind.value = nextKind
      backendConnected = nextConnected
      if (shouldRefresh) {
        capabilitiesRefreshPending = true
        requestAction('workspace_capabilities', { refresh: true })
      }
    } catch { /* keep previous backend */ }
  })
  requestAction('workspace_capabilities')
  return () => { clearTimeout(timer); stopInitial(); stopLegacy(); stop(); stopCaps(); stopBackend() }
}
export function useWorkspaceFamily() {
  return {
    activeFamily: readonly(activeFamily), recent: readonly(recent), selectFamily, workspaceParams, syncWorkspace,
    workspaceModel, workspaceClip, workspaceQwen35, workspaceVae, refreshWorkspaceModels,
    referenceImages, setReferences, appendReferences, method: computed(() => current.value.method), setMethod, snapref, setSnapref,
    preserveAlpha, acceleration, setFamilyAcceleration, globalAcceleration: computed(() => ({ ...policy })), setAcceleration,
    h3Acceleration: computed(() => ({ ...policy })), setH3Acceleration: setAcceleration,
    openHubOnStart: readonly(openHubOnStart), setOpenHubOnStart, restoreWorkspacePrefs,
    availability, modelChoices, backendKind: readonly(backendKind), canUseLanpaint, bindWorkspace,
    clothingInstruction: readonly(clothingInstruction), applyClothingInstruction,
  }
}
