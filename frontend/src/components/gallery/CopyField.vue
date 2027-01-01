<template>
  <button type="button" class="field-copy" :class="{ copied, token: $slots.default }" :disabled="!text"
    :aria-label="copied ? '복사 완료' : label" :title="copied ? '복사 완료' : label" @click.stop="copy">
    <slot><Icon :name="copied ? 'check' : 'cards'" :size="15" /></slot>
  </button>
</template>

<script setup lang="ts">
import { ref, onBeforeUnmount, watch } from 'vue'
import { copyTextToClipboard } from '../../utils/clipboard'
import { requestAction } from '../../stores/widgetStore.js'
const props = defineProps<{ text: string; label: string }>()
const copied = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined
let sequence = 0
function reset() {
  sequence++
  clearTimeout(timer)
  copied.value = false
}
watch(() => props.text, reset)
onBeforeUnmount(reset)
async function copy() {
  reset()
  const current = sequence
  const ok = await copyTextToClipboard(props.text)
  if (current !== sequence) return
  if (!ok) {
    requestAction('show_toast', { type: 'error', msg: '복사하지 못했습니다. 클립보드 권한을 확인해 주세요.' })
    return
  }
  copied.value = true
  timer = setTimeout(reset, 1200)
}
</script>

<style scoped>
.field-copy { display: inline-flex; align-items: center; justify-content: center; min-width: 25px; min-height: 26px; padding: 3px; border: 0; border-radius: 6px; color: var(--text-muted); background: transparent; cursor: pointer; font: inherit; }
.field-copy.token { padding: 2px 8px; text-align: left; max-width: 100%; overflow-wrap: anywhere; background: color-mix(in srgb, var(--text-secondary) 8%, transparent); color: var(--text-primary); line-height: 1.55; }
.field-copy:hover, .field-copy:focus-visible { background: var(--accent-dim); color: var(--accent); }
.field-copy.copied { color: var(--state-ok-fg); background: color-mix(in srgb, var(--state-ok-fg) 12%, transparent); }
</style>
