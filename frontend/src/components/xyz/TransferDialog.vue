<template>
  <LabDialog :title="undo ? 'T2I에 적용 완료' : 'T2I에 설정 적용'" @close="emit('close')">
    <div class="scene">
      <img :src="mediaUrl(cell.path)" :alt="cell.label" />
      <div>
        <small>선택한 결과 · {{ run.model || 'XYZ Plot' }}</small>
        <strong>{{ cell.label }}</strong>
      </div>
    </div>
    <p class="intro">{{ undo ? '적용한 설정' : '현재 T2I → 선택한 설정' }}</p>
    <label v-for="row in shown" :key="row.id" class="setting" :class="{ muted: !applicable(row) }">
      <input v-if="!undo" v-model="checked" type="checkbox" :value="row.id" :disabled="!applicable(row)" />
      <span class="data">
        <b>{{ row.label }}</b>
        <span class="delta">
          <span v-if="row.from">{{ row.from }}</span>
          <template v-if="applicable(row) || row.reason">
            <Icon v-if="row.from" name="arrow-right" />
            <strong>{{ row.to }}</strong>
          </template>
          <small v-else>동일</small>
        </span>
        <small v-if="row.note || row.reason">{{ row.reason || row.note }}</small>
      </span>
    </label>
    <p class="hint">{{ undo ? '실험실로 돌아가거나 T2I에서 이어서 작업하세요.' : '체크한 설정만 바뀝니다. 이미지를 새로 생성하지 않습니다.' }}</p>
    <p v-if="warning" role="alert" class="lab-alert">{{ warning }}</p>
    <template #actions>
      <button v-if="undo" class="lab-light" @click="revert"><Icon name="undo" />되돌리기</button>
      <button class="lab-btn" @click="emit('close')">{{ undo ? '실험실로' : '취소' }}</button>
      <button v-if="!undo && rows.some(applicable)" type="button" class="lab-btn primary" :disabled="!chosen.length" @click="apply">
        <Icon name="check" />{{ chosen.length }}개 적용
      </button>
      <button v-else type="button" class="lab-btn primary" @click="openT2I">T2I 보기 <Icon name="arrow-right" /></button>
    </template>
  </LabDialog>
</template>

<script setup lang="ts">
import { computed, inject, ref, shallowRef } from 'vue'
import { useRouter } from 'vue-router'
import { requestAction, useWidgetStore } from '../../stores/widgetStore.js'
import { useWorkspaceFamily } from '../../composables/useWorkspaceFamily'
import { usePromptOrder } from '../../composables/usePromptOrder'
import { mediaUrl } from '../../utils/media.js'
import type { Experiment, LabCell } from '../../utils/xyzLab'
import { xyzLoraKey, transferRows, applicable, commitTransfer, type TransferRow, type TransferTarget } from '../../utils/xyzTransfer'
import LabDialog from './LabDialog.vue'

const props = defineProps<{ run: Experiment; cell: LabCell; backendId: string; managed: boolean }>()
const emit = defineEmits<{ close: [] }>()
const router = useRouter()
const { widgets, applyPromptPatch, getProperty } = useWidgetStore()
const { activeFamily, workspaceModel, workspaceClip } = useWorkspaceFamily()
const { sectionOrder } = usePromptOrder()
const lora = inject(xyzLoraKey, undefined)
const target = computed<TransferTarget>(() => ({
  widgets, lora, order: sectionOrder.value, setPrompt: applyPromptPatch,
  family: activeFamily.value, backendId: props.backendId,
  enabled: key => getProperty(key, 'enabled') !== false,
  managed: props.managed ? {
    get model() { return workspaceModel.value }, set model(v: string) { workspaceModel.value = v },
    get clip() { return workspaceClip.value }, set clip(v: string) { workspaceClip.value = v },
  } : undefined,
}))
const rows = computed(() => transferRows(props.run, props.cell, target.value))
const checked = ref(rows.value.filter(applicable).map(r => r.id))
const chosen = computed(() => rows.value.filter(r => applicable(r) && checked.value.includes(r.id)))
const applied = shallowRef<TransferRow[]>([])
const undo = shallowRef<() => boolean>()
const warning = ref('')
const shown = computed(() => undo.value ? applied.value : rows.value)
function apply() {
  if (!chosen.value.length || undo.value) return
  try {
    applied.value = chosen.value
    undo.value = commitTransfer(applied.value, target.value)
  } catch (e) { warning.value = (e as Error).message }
}
function revert() {
  if (props.backendId !== props.run.backendId || activeFamily.value !== props.run.family) {
    warning.value = '실험을 실행한 백엔드와 작업실로 돌아가세요.'
    return
  }
  if (!undo.value?.()) { warning.value = '적용한 항목이 다시 편집되어 되돌릴 수 없습니다.'; return }
  emit('close')
}
function openT2I() {
  emit('close')
  void router.push({ name: 't2i' })
  requestAction('vue_tab_switch', { tab: 't2i' })
}
</script>

<style scoped>
.scene, .setting, .delta { display: flex; align-items: center; gap: 10px; }
.scene img { width: 92px; height: 76px; object-fit: contain; background: var(--bg-primary); border-radius: 8px; }
.scene div { min-width: 0; max-height: 115px; overflow: auto; }
.scene strong { display: block; margin-top: 5px; line-height: 1.6; }
.intro { margin: 18px 0 8px; font-weight: var(--fw-bold); }
small, .hint { font-size: 11px; color: var(--text-secondary); }
.hint { margin: 14px 0 0; line-height: 1.6; }
.setting { padding: 12px 10px; border-radius: 8px; border: 1px solid var(--rule); margin-bottom: 6px; cursor: pointer; }
.setting:has(:checked) { background: var(--accent-dim); }
.setting.muted { color: var(--text-secondary); cursor: default; }
.data { display: flex; flex: 1; flex-wrap: wrap; align-items: center; gap: 4px 10px; min-width: 0; }
.data small { flex-basis: 100%; }
.delta { margin-left: auto; min-width: 0; font-size: 12px; color: var(--text-secondary); }
.delta strong { color: var(--accent); }
.delta :deep(svg), input { flex: none; }
</style>
