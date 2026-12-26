<template>
  <dialog ref="dialog" class="unsaved-dialog" role="alertdialog" :aria-labelledby="titleId"
    :aria-describedby="detailsId" @keydown.stop @cancel.prevent="finish('cancel')" @close="!dialog?.open && finish('cancel')">
    <h3 :id="titleId">저장하지 않은 변경 사항</h3>
    <p :id="detailsId">{{ message }}</p>
    <div>
      <button type="button" autofocus @click="finish('cancel')">취소</button>
      <button type="button" class="discard" @click="finish('discard')">버리기</button>
      <button v-if="canSave" type="button" class="save" @click="finish('save')">저장 후 계속</button>
    </div>
  </dialog>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onDeactivated, ref, useId } from 'vue'

type Decision = 'cancel' | 'discard' | 'save'
const titleId = useId()
const detailsId = useId()
const dialog = ref<HTMLDialogElement>()
const message = ref('')
const canSave = ref(true)
let resolveDecision: ((decision: Decision) => void) | undefined

function ask(details: string, allowSave = true): Promise<Decision> {
  if (!dialog.value || resolveDecision) return Promise.resolve('cancel')
  message.value = details
  canSave.value = allowSave
  dialog.value.showModal()
  return new Promise(resolve => { resolveDecision = resolve })
}

function finish(decision: Decision) {
  if (!resolveDecision) return
  const resolve = resolveDecision
  resolveDecision = undefined
  dialog.value?.close()
  resolve(decision)
}
onBeforeUnmount(() => finish('cancel'))
onDeactivated(() => finish('cancel'))
defineExpose({ ask })
</script>

<style scoped>
.unsaved-dialog {
  width: min(400px, 94%); margin: auto; padding: 22px; max-height: 90%; overflow: auto;
  color: var(--text-primary); background: var(--bg-secondary); border: 1px solid var(--border);
  border-radius: var(--radius-card); box-shadow: 0 16px 60px rgb(0 0 0 / 25%);
}
.unsaved-dialog::backdrop { background: rgb(0 0 0 / 40%); }
h3 { font-size: 16px; margin: 0; }
p { margin: 12px 0 22px; line-height: 1.6; overflow-wrap: anywhere; }
div { display: flex; gap: 8px; flex-wrap: wrap; justify-content: flex-end; }
button {
  padding: 8px 14px; background: var(--bg-button); color: inherit;
  border: 1px solid var(--border); border-radius: var(--radius-base); font: inherit; cursor: pointer;
}
button:hover, button:focus-visible { border-color: var(--accent); }
button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.discard { color: var(--state-alert-fg); }
.save { font-weight: var(--fw-bold); border-color: var(--accent); }
</style>
