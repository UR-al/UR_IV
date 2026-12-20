<template>
  <LabDialog :title="receipt ? '부분 복원 내역' : '현재 T2I 설정'" @close="emit('close')">
    <p v-if="receipt" class="receipt-file">{{ receipt.filename }} · {{ receipt.changes.length }}개 적용</p>
    <RestoreValues :fields="receipt?.changes ?? currentSettings(target)" :changed="!!receipt" />
    <template v-if="receipt" #actions>
      <small>적용 후 직접 수정한 항목은 유지합니다.</small>
      <button type="button" class="lab-btn" @click="emit('undo')"><Icon name="undo" />되돌리기</button>
    </template>
  </LabDialog>
</template>

<script setup lang="ts">
import LabDialog from '../xyz/LabDialog.vue'
import RestoreValues from './RestoreValues.vue'
import { currentSettings, type RestoreReceipt } from '../../utils/imageRestore'
import { useImageRestore } from '../../composables/useImageRestore'

defineProps<{ receipt?: RestoreReceipt & { filename: string } }>()
const emit = defineEmits<{ close: []; undo: [] }>()
const { target } = useImageRestore()
</script>

<style src="../xyz/labControls.css"></style>
<style scoped>
.receipt-file { margin: 0 0 6px; font-weight: var(--fw-bold); color: var(--motif-key, var(--accent)); }
small { flex: 1; min-width: 120px; font-size: 12px; line-height: 1.5; color: var(--text-secondary); }
</style>
