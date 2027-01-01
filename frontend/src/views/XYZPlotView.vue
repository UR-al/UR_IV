<template>
  <div ref="root" class="xyz-view" :class="{ narrow, wide, 'show-setup': showConfig }" @keydown.esc="leaveFull">
    <div v-if="narrow" class="mobile-heading">
      <h2><Icon name="grid" /> XYZ 실험실</h2>
      <span v-if="run" class="compact-experiment ellipsis">{{ showConfig ? '실험 설정' : run.model || '실험 결과' }}</span>
      <button v-if="run" class="lab-btn" @click="toggleConfig"><Icon :name="showConfig ? 'grid' : 'sliders'" />{{ showConfig ? '결과 보기' : '축 설정' }}</button>
    </div>
    <div class="lab-body">
      <aside v-show="showConfig" class="config-panel lab-panel" aria-label="XYZ Plot 설정">
        <header class="config-heading">
          <div class="line">
            <h2 v-if="!narrow"><Icon name="grid" :size="18" /> XYZ 실험실</h2>
            <strong v-else>실험 축</strong>
            <div class="tools">
              <button type="button" class="lab-icon" title="축 새로고침" :disabled="loading || submitting" @click="refresh">
                <Icon name="refresh" />
              </button>
              <button v-if="!narrow" type="button" class="lab-icon" title="축 설정 접기" @click="toggleConfig"><Icon name="chevron-left" /></button>
            </div>
          </div>
          <div class="engine">
            <Icon name="cpu" /><span>{{ loading ? '확인 중…' : backendName || '백엔드 미연결' }}</span>
            <span v-if="model" class="model ellipsis" :title="model">{{ model }}</span>
          </div>
        </header>
        <div class="setup-scroll">
          <div class="trial" v-if="trial">
            <div class="line">
              <button type="button" class="lab-light" @click="returnToLibrary"><Icon name="arrow-left" />조합으로</button>
              <button type="button" class="lab-light" :disabled="submitting" title="실험 전 축으로 되돌리기" @click="detach">연결 해제</button>
            </div>
            <b class="ellipsis" :title="trial.source.name">{{ trial.source.name }}</b>
            <div class="trial-members">
              <div v-for="(name,i) in trial.pair" :key="i" :title="name">
                <CustomSelect :model-value="name" :options="members" :disabled="!canSetPair"
                  @update:model-value="changePair(i,String($event))" />
              </div>
            </div>
            <div class="line">
              <button v-for="steps in [3,5]" :key="steps" type="button" class="lab-btn" :disabled="!canSetPair"
                :aria-pressed="currentRatios===ratioText(trial,steps)" @click="setRatios(steps)">{{ steps }}단계</button>
            </div>
            <small class="selectable">비중 순서　{{ members.join(' : ') }}</small>
            <p v-if="trialProblem" class="lab-alert">{{ trialProblem }}</p>
          </div>
          <div class="line setup-title">
            <b v-if="!narrow">실험 축</b>
            <button v-if="notes.length || unsupported.length" type="button" class="lab-icon" title="서버 지원 범위와 축 안내" @click="dialog='notes'"><Icon name="info" /></button>
            <button type="button" class="lab-light swap" title="가로·세로 축과 결과 교환" :disabled="disabled" @click="swap">
              <Icon name="arrows-horizontal" /> X · Y 교환
            </button>
          </div>
          <p v-if="error" class="lab-alert selectable" role="alert">{{ error }}</p>
          <template v-else-if="!loading && !definitions.length">
            <p class="explain">현재 생성 모드에서 사용할 수 있는 XYZ 축이 없습니다.</p>
            <p v-for="note in notes" :key="note" class="explain">{{ note }}</p>
          </template>
          <div class="axis-stack">
            <AxisEditor v-for="(_, i) in drafts" :key="letters[i] + (run?.requestId ?? '')"
              v-model="drafts[i]" :index="i" :axis="plan.axes[i]" :definitions="definitions"
              :disabled="disabled" :highlighted="!layout || layout.changed ? undefined : coords[i]" @pick="pickAxis(i,$event)" />
          </div>
          <p v-if="!run && !drafts.some(a => a.id) && definitions.length" class="explain">
            한 개 이상의 축을 고르세요. 숫자는 <code>20-40:5</code>처럼 범위로 입력할 수 있습니다.
          </p>
        </div>
        <footer class="config-footer">
          <p v-if="!disabled && plan.error && !trialProblem" class="lab-alert" role="alert">{{ plan.error }}</p>
          <div class="line">
            <span>조합 수</span>
            <span class="math">{{ formula }}<strong>{{ plan.count }}장</strong></span>
          </div>
          <div v-if="run" class="line progress-label" aria-live="polite">
            <span>{{ completed.length }} / {{ run.cells.length }}장 완료</span>
            <button v-if="failures.length" type="button" class="lab-light lab-alert" @click="showFailure">
              <Icon name="alert" />{{ failureText }} {{ failures.length }} <Icon name="chevron-right" />
            </button>
            <span v-else-if="removed">{{ removed }}장 제외</span>
            <span v-else-if="pending">{{ queuePaused ? '대기열 정지' : '진행 중' }}</span>
          </div>
          <div v-else class="line limit"><span>실험당 최대 256장</span></div>
          <div class="meter" v-if="run" role="progressbar" :aria-valuenow="completed.length" :aria-valuemax="run.cells.length" aria-label="생성 완료">
            <i :style="{width: (completed.length/run.cells.length)*100+'%'}" />
            <i class="bad" :style="{width: (failures.length/run.cells.length)*100+'%'}" />
          </div>
          <button class="lab-btn start" :class="{primary: !run}" type="button" :disabled="!canStart || retrying != null"
            @click="requestStart"><Icon :name="submitting ? 'hourglass' : 'play'" />{{ startTitle }}</button>
        </footer>
      </aside>
      <article v-show="!narrow || !showConfig" class="results lab-panel" :class="{ 'has-result': !!run }" aria-label="XYZ 결과">
        <header class="result-tools">
          <div class="tools">
            <button v-if="!showConfig && !narrow" type="button" class="lab-icon" title="축 설정 펼치기" @click="toggleConfig"><Icon name="panel-controls" /></button>
            <div class="lab-switch" role="group" aria-label="결과 보기">
              <button type="button" :aria-pressed="!comparing" @click="comparing=false"><Icon name="grid" />격자</button>
              <button type="button" aria-label="비교" :aria-pressed="comparing" :disabled="!canCompare"
                :title="canCompare ? '기준과 선택 비교' : '비교하려면 완료된 결과가 두 장 필요합니다.'" @click="compare"><Icon name="cards" />비교</button>
            </div>
          </div>
          <div v-if="layout && zAxis?.id" class="pager">
            <button type="button" class="lab-icon" title="이전 Z 페이지" :disabled="coords[2] === 0" @click="pickAxis(2,coords[2]-1)"><Icon name="chevron-left" /></button>
            <button class="page-current lab-light" :title="zAxis.label + ' · ' + zAxis.values[coords[2]]" @click="dialog='page'">
              <b class="axis-Z">Z</b>
              <span class="ellipsis">{{ zAxis.label }} {{ displayValue(zAxis.values[coords[2]]) }}</span>
              <small>{{ coords[2]+1 }} / {{ zAxis.values.length }}</small>
            </button>
            <button type="button" class="lab-icon" title="다음 Z 페이지" :disabled="coords[2] >= zAxis.values.length-1" @click="pickAxis(2,coords[2]+1)"><Icon name="chevron-right" /></button>
          </div>
          <span v-else-if="run" class="total ellipsis">{{ completed.length }} / {{ run.cells.length }}장</span>
          <div class="tools exports">
            <button type="button" class="lab-light csv" aria-label="CSV 내보내기" title="완료된 모든 결과의 축값 · 경로 · 라벨 저장"
              :disabled="!completed.length" @click="exportCSV"><Icon name="download" /><span>CSV 저장</span></button>
            <button v-if="!narrow" type="button" class="lab-icon wide-toggle" :title="wide ? '작업실로 돌아가기' : '결과 넓게 보기'"
              :aria-pressed="wide" @click="wide = !wide"><Icon :name="wide ? 'crop' : 'enlarge'" /></button>
          </div>
        </header>
        <div v-if="layout && (layout.changed || layout.filtered || !showConfig)" class="guide" :class="{ 'can-reset': layout.changed || layout.filtered }">
          <span v-if="layout.changed" class="saved">실행 당시</span>
          <span v-for="(a,i) in layout.axes.slice(0,2)" :key="i" class="ellipsis" :title="a.label">
            <b :class="'axis-'+letters[i]">{{ letters[i] }}</b> {{ a.label || '기본' }}
          </span>
          <button v-if="layout.changed || layout.filtered" class="lab-light restore" :disabled="!canRestore" @click="restore" title="실행 당시의 축과 순서로 복원">
            <Icon name="undo" />축 복원
          </button>
          <button v-else type="button" class="lab-light restore" :disabled="disabled" @click="swap"><Icon name="arrows-horizontal" /> 교환</button>
        </div>
        <template v-if="run && layout && selected">
          <LabCanvas :key="run.requestId" :layout="layout" :selected="selected" :pinned="pinned"
            :comparing="comparing" :coords="coords" @choose="choose" @peek="hovered=$event" />
          <div class="trial-result" v-if="run.trial && selected.path && selected.shares">
            <span class="ellipsis" :title="resultLabel">{{ resultLabel }}</span>
            <label><input type="checkbox" v-model="takeCover" /> 대표 이미지로</label>
            <button class="lab-btn primary" @click="takeRatio"><Icon name="undo" /> 이 비중 가져오기</button>
          </div>
          <footer class="selection">
            <div class="summary">
              <button v-if="pinned" type="button" class="reference" aria-label="기준 이미지 상세" @click="dialog='reference'">
                <img :src="thumbnailUrl(pinned.path,192)" @error="fallbackToOriginal($event.target,mediaUrl(pinned.path))" alt="" /><Icon name="pin" />
              </button>
              <div v-if="inspected" class="differences" :title="inspected.label + (inspected.error ? ' · '+inspected.error : '')">
                <div class="ellipsis">{{ inspected === selected ? '선택한 결과' : '미리보기' }} · {{ summary }}</div>
                <div class="chips">
                  <span v-for="delta in differences" :key="delta.letter">
                    <b :class="'axis-' + delta.letter">{{ delta.letter }}</b>
                    <template v-if="delta.from != null"><span class="ellipsis">{{ delta.from }}</span><Icon name="arrow-right" :size="11" /></template>
                    <strong class="ellipsis">{{ delta.to }}</strong>
                  </span>
                </div>
              </div>
            </div>
            <div class="actions">
              <button type="button" class="lab-btn" :disabled="!selected.path" @click="pin"><Icon name="pin" />
                {{ selected === pinned ? '기준 해제' : pinned ? '기준 변경' : '기준 고정' }}
              </button>
              <button v-if="canRetry(selected)" type="button" class="lab-btn primary" :disabled="retrying != null || submitting"
                @click="retry(selected)"><Icon name="rotate-cw" />이 칸 재시도</button>
              <button v-if="selected.path" type="button" class="lab-btn restore-photo" title="이미지 설정 부분 복원"
                aria-label="이미지 설정 부분 복원" @click="dialog='photo'"><Icon name="sliders" /><span>부분 복원</span></button>
              <button v-if="!canRetry(selected)" type="button" class="lab-btn primary" :disabled="!selected.path || !capabilityId || loading"
                @click="dialog='apply'">T2I에 적용 <Icon name="arrow-right" /></button>
            </div>
          </footer>
        </template>
        <div v-else class="empty">
          <div class="sample-grid" :style="previewStyle" aria-hidden="true">
            <i v-for="n in previewCount" :key="n" />
          </div>
          <h3>{{ planReady ? formula + plan.count + '장' : '축을 설정하고 시작하세요' }}</h3>
          <p>{{ planReady ? 'X·Y 조합은 격자에, Z 값은 별도 페이지에 표시됩니다.' : '같은 프롬프트로 설정을 바꿔가며 결과를 비교합니다.' }}</p>
          <button v-if="folded" type="button" class="lab-btn" @click="toggleConfig"><Icon name="sliders" />축 설정</button>
        </div>
        <div class="underbar">
          <span v-if="run && !showConfig" class="ellipsis" :title="run.model">
            {{ layout?.filtered ? '일부 조합 표시 · ' : '' }}{{ completed.length }} / {{ run.cells.length }}장 완료
            {{ pending && queuePaused ? ' · 대기열 정지' : '' }}{{ removed ? ' · 제외 ' + removed : '' }}
          </span>
          <button v-if="failures.length && !showConfig" class="lab-light lab-alert" @click="showFailure">{{ failureText }} {{ failures.length }} <Icon name="chevron-right" /></button>
          <span class="ellipsis" v-else-if="!run">XYZ Plot · 최대 256장</span>
          <template v-else-if="showConfig && selected">
            <span v-if="selected.seed != null" class="actual-seed">Seed {{ selected.seed }}</span>
            <span class="ellipsis" :title="selected.label">{{ selected.label }}</span>
          </template>
        </div>
      </article>
    </div>
    <div v-if="notice" class="issue-banner" role="alert"><span class="selectable">{{ notice }}</span>
      <button type="button" class="lab-icon" title="닫기" @click="notice=''"><Icon name="close" /></button>
    </div>
    <LabDialog v-if="dialog==='notes'" title="서버 지원 범위" @close="close">
      <p v-for="note in notes" :key="note" class="explain selectable">{{ note }}</p>
      <details v-if="unsupported.length" class="explain selectable">
        <summary>앱에서 실행하지 않는 서버 확장 축 ({{ unsupported.length }})</summary>{{ unsupported.join(', ') }}
      </details>
    </LabDialog>
    <LabDialog v-if="dialog==='replace'" title="새 실험 시작" @close="close">
      <p>현재 격자를 새 실험으로 바꿉니다. 저장된 이미지는 그대로 남습니다.</p>
      <p v-if="pending" class="explain">기존 대기열의 {{ pending }}장도 계속 처리됩니다. 새 격자에는 이번 실험만 표시됩니다.</p>
      <template #actions>
        <button class="lab-btn" @click="close">취소</button>
        <button class="lab-btn primary" :disabled="!canStart" @click="close(); start()">{{ plan.count }}장 시작</button>
      </template>
    </LabDialog>
    <LabDialog v-if="dialog==='page' && zAxis" :title="'Z축 · ' + zAxis.label" @close="close">
      <button v-for="(v,i) in zAxis.values" :key="i" class="list-item lab-btn" :aria-pressed="i===coords[2]" @click="pickAxis(2,i); close()">
        {{ i+1 }} · {{ displayValue(v) }}
      </button>
    </LabDialog>
    <LabDialog v-if="dialog==='failure'" title="다시 실행할 칸 선택" @close="close">
      <button v-for="cell in failures" :key="cell.index" type="button" class="list-item lab-btn" @click="reveal(cell)">
        {{ cell.label }} · {{ cell.error }}
      </button>
    </LabDialog>
    <LabDialog v-if="dialog==='reference' && pinned && layout" title="기준 이미지" @close="close">
      <img class="ref-photo" :src="mediaUrl(pinned.path)" :alt="pinned.label" />
      <p class="explain selectable">{{ pinned.label }}</p>
      <p v-if="pinned.seed != null" class="explain selectable">생성 시드 {{ pinned.seed }}</p>
      <template #actions>
        <button class="lab-light" @click="pinned=undefined; comparing=false; close()">기준 해제</button>
        <button class="lab-btn primary" :disabled="!visibleCell(layout,pinned) && !canRestore" @click="reveal(pinned)">이 칸으로 이동</button>
      </template>
    </LabDialog>
    <TransferDialog v-if="dialog==='apply' && run && selected" :run="run" :cell="selected" :backend-id="backendId" :managed="managed" @close="close" />
    <RestoreDialog v-if="dialog==='photo' && run && selected?.path" :path="selected.path" :caption="selected.label" :axes="mixAxes" @close="close" />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onActivated, onDeactivated, onMounted, onUnmounted, ref, watch } from 'vue'
import { useXYZPlot } from '../composables/useXYZPlot'
import { useLoraWorkspace } from '../composables/loraWorkspace'
import { ratioText, trialMembers } from '../utils/loraLibrary'
import CustomSelect from '../components/CustomSelect.vue'
import { canRetry, displayValue, letters, valueAt, visibleCell, type LabCell } from '../utils/xyzLab'
import { mediaUrl, thumbnailUrl } from '../utils/media.js'
import { fallbackToOriginal } from '../utils/thumbFallback'
import AxisEditor from '../components/xyz/AxisEditor.vue'
import LabCanvas from '../components/xyz/LabCanvas.vue'
import LabDialog from '../components/xyz/LabDialog.vue'
import TransferDialog from '../components/xyz/TransferDialog.vue'
import RestoreDialog from '../components/gallery/RestoreDialog.vue'
import { useImageRestore } from '../composables/useImageRestore'
import { isKreaRestore } from '../utils/imageRestore'
import { transferRows } from '../utils/xyzTransfer'

const { drafts, definitions, plan, model, managed, backendId, backendName, capabilityId, notes, unsupported,
  loading, submitting, error, notice, canStart, run, layout, completed, failures, removed, pending, queuePaused,
  retrying, refresh, start, retry, exportCSV, swap, restore, trial, trialProblem, detach, setRatios, changePair } = useXYZPlot()
const library = useLoraWorkspace()
const takeCover = ref(false)
const members = computed(() => trial.value ? trialMembers(trial.value.source).map(e => e.name) : [])
const currentRatios = computed(() => drafts.value.find(a => a.id === 'lora_mix_shares')?.text)
const canSetPair = computed(() => !disabled.value && definitions.value.some(a => a.id==='lora_mix_shares')
  && drafts.value.some(a => !a.id || a.id === 'lora_mix_shares'))
const resultLabel = computed(() => {
  const linked = run.value?.trial
  if (!linked) return ''
  return linked.source.name + ' · ' + linked.pair.map(name => name + ' ×' + selected.value?.shares?.[name]).join(' : ')
})
function returnToLibrary() {
  if (!trial.value) return
  const studio = trial.value.workspace
  detach()
  void library.open(studio)
}
function takeRatio() {
  const linked = run.value?.trial, cell = selected.value
  if (!linked || !cell?.path || !cell.shares) return
  if (linked.source.id === trial.value?.source.id) detach()
  void library.open(linked.workspace, { result: { trial:linked, cell, cover:takeCover.value } })
}

const dialog = ref<'' | 'notes' | 'page' | 'replace' | 'apply' | 'photo' | 'reference' | 'failure'>('')
const imageRestore = useImageRestore()
// Shares and block roles belong to an experiment cell, not to its PNG prompt.
const mixAxes = computed(() => {
  if (!run.value || !selected.value || isKreaRestore(imageRestore.target.value)) return []
  const axes = run.value.axes.filter(a => ['lora_mix_shares','lora_mix_blocks'].includes(a.id))
  return transferRows({ ...run.value, axes }, selected.value, { ...imageRestore.target.value, backendId: backendId.value })
    .map(row => ({ ...row, auto: true }))
})
const close = () => { dialog.value = '' }
const root = ref<HTMLElement>(), narrow = ref(false), folded = ref(false), setupOpen = ref(false)
const wide = ref(false)
const showConfig = computed(() => narrow.value ? !run.value || setupOpen.value : !folded.value && !wide.value)
function toggleConfig() {
  if (narrow.value) setupOpen.value = !setupOpen.value
  else if (wide.value) { wide.value = false; folded.value = false }
  else folded.value = !folded.value
}
function leaveFull(event: KeyboardEvent) {
  if (event.isComposing || event.defaultPrevented || dialog.value || root.value?.querySelector('.csel.open')) return
  if (setupOpen.value) setupOpen.value = false
  else if (comparing.value) {
    comparing.value = false
    void nextTick(() => root.value?.querySelector<HTMLElement>('.matrix .selected')?.focus({ preventScroll: true }))
  } else if (wide.value) wide.value = false
  else if (folded.value && !narrow.value) folded.value = false
  else return
  event.preventDefault()
}
let observer: ResizeObserver
function resize() {
  const el = root.value
  if (el?.clientWidth) narrow.value = el.clientWidth < (el.clientHeight <= 490 ? 810 : 695)
}
onMounted(() => { resize(); observer = new ResizeObserver(resize); observer.observe(root.value!) })
onActivated(resize)
watch(trial, (linked,old) => {
  if (!linked || linked.source === old?.source) return
  wide.value = false
  folded.value = false
  setupOpen.value = true
  void nextTick(() => root.value?.querySelector('.setup-scroll')?.scrollTo(0,0))
})
onDeactivated(() => { close(); wide.value = false; hovered.value = undefined })
onUnmounted(() => observer?.disconnect())

const disabled = computed(() => loading.value || submitting.value || !capabilityId.value)
const startTitle = computed(() => submitting.value ? '대기열 등록 중…' : 'XYZ Plot 시작')
const planReady = computed(() => !!plan.value.count && !plan.value.error)
const formula = computed(() => {
  const sizes = plan.value.axes.filter(a => a.id).map(a => a.values.length)
  return sizes.length > 1 ? sizes.join(' × ') + ' = ' : ''
})
const previewCols = computed(() => planReady.value ? Math.min(6,plan.value.axes[0].values.length) : 3)
const previewRows = computed(() => planReady.value ? Math.min(6,plan.value.axes[1].values.length) : 3)
const previewCount = computed(() => previewCols.value * previewRows.value)
const previewStyle = computed(() => ({ '--preview-cols':previewCols.value }))
function requestStart() {
  if (!canStart.value) return
  if (run.value && (completed.value.length || failures.value.length || pending.value)) dialog.value = 'replace'
  else start()
}

const selected = ref<LabCell>(), pinned = ref<LabCell>(), hovered = ref<LabCell>()
const comparing = ref(false)
const inspected = computed(() => hovered.value ?? selected.value)
const zAxis = computed(() => layout.value?.axes[2])
const coords = computed(() => {
  const cell = selected.value
  return cell && layout.value ? layout.value.axes.map(a => Math.max(0, a.origins.indexOf(cell.offsets[a.slot]))) : [0,0,0]
})
const canRestore = computed(() => !!run.value && !disabled.value && run.value.backendId === backendId.value
  && run.value.axes.every(a => !a.id || definitions.value.some(d => d.id === a.id)))
const failureText = computed(() => {
  const cancelled = failures.value.filter(c => c.status === 'cancelled').length
  return !cancelled ? '실패' : cancelled === failures.value.length ? '취소' : '실패·취소'
})
const differences = computed(() => {
  const cell = inspected.value, base = pinned.value
  if (!cell || !layout.value) return []
  return layout.value.axes.flatMap((a,i) => {
    if (!a.id) return []
    const value = valueAt(a,cell), from = base && base !== cell ? valueAt(a,base) : undefined
    if (from === value) return []
    return [{ letter: letters[i], from: from == null ? undefined : displayValue(from), to: displayValue(value) }]
  })
})
const summary = computed(() => {
  const cell = inspected.value
  if (!cell) return ''
  if (canRetry(cell)) return cell.error || '재시도 가능'
  if (cell.status === 'removed') return '대기열에서 제외됨'
  if (!cell.path) return cell.status === 'running' ? '생성 중' : '대기 중'
  if (pinned.value === cell) return '기준 이미지'
  return pinned.value ? '기준 대비 ' + differences.value.length + '개 변경' : '기준을 고정해 비교하세요'
})

watch(run, () => {
  takeCover.value = false
  selected.value = layout.value?.at(0,0,0)
  pinned.value = undefined; hovered.value = undefined; comparing.value = false; setupOpen.value = false
  close()
})
watch(layout, view => {
  hovered.value = undefined
  if (view && selected.value && !visibleCell(view, selected.value)) {
    selected.value = view.at(0,0,0); comparing.value = false
  }
})
watch(() => completed.value.length, (n, previous) => {
  if (n && !previous && !selected.value?.path && !canRetry(selected.value)) {
    const first = completed.value.find(cell => layout.value && visibleCell(layout.value,cell))
    if (first) selected.value = first
  }
})
function reveal(cell: LabCell) {
  if (layout.value && !visibleCell(layout.value,cell)) restore()
  selected.value = cell; comparing.value = false; hovered.value = undefined
  setupOpen.value = false; close()
}
function showFailure() {
  if (failures.value.length === 1) reveal(failures.value[0])
  else dialog.value = 'failure'
}
function pickAxis(i: number, offset: number) {
  if (!layout.value) return
  const next = [...coords.value]
  next[i] = offset
  const cell = layout.value.at(next[0],next[1],next[2])
  if (cell) {
    selected.value = cell; hovered.value = undefined
    if (!cell.path || cell === pinned.value) comparing.value = false
  }
}
function pin() {
  pinned.value = selected.value === pinned.value ? undefined : selected.value
  comparing.value = false
}
const available = computed(() => completed.value.filter(c => layout.value && visibleCell(layout.value,c)))
const canCompare = computed(() => available.value.length > 1 || !!pinned.value && available.value.some(c => c !== pinned.value))
function compare() {
  if (!canCompare.value || !layout.value) return
  if (!selected.value?.path) selected.value = available.value[0]
  const current = selected.value!
  if (!pinned.value || current === pinned.value) {
    // 같은 페이지에서 바뀐 축 수가 가장 적은 결과를 우선 짝지어 준다.
    const z = layout.value.axes[2].slot
    const distance = (c: LabCell) => c.offsets.reduce((n, v, i) => n + (v === current.offsets[i] ? 0 : i === z ? 4 : 1), 0)
    const nearest = available.value.filter(c => c !== current).sort((a,b) => distance(a)-distance(b))[0]
    if (!nearest) return
    if (!pinned.value) pinned.value = nearest
    else selected.value = nearest
  }
  comparing.value = true; hovered.value = undefined
}
function choose(cell: LabCell) {
  hovered.value = undefined
  if (canRetry(cell)) { reveal(cell); retry(cell); return }
  if (comparing.value && cell === pinned.value) { dialog.value = 'reference'; return }
  if (!comparing.value && cell === selected.value && pinned.value && cell !== pinned.value && cell.path) { compare(); return }
  selected.value = cell
  if (!cell.path || cell === pinned.value) comparing.value = false
}
</script>

<style scoped>
.xyz-view {
  --pad: 15px; --surface: var(--motif-panel);
  position: relative; height: 100%; display: flex; flex-direction: column; padding: 10px;
  color: var(--text-primary); font-size: 12px; gap: 8px; container-type: inline-size;
}
.lab-body { flex: 1; display: flex; gap: 10px; min-height: 0; }
:global(.app-container:not([data-compact-page]):has(.main-workspace[data-tab=xyz] .xyz-view.wide) > .nav-rail) { display: none; }
.lab-panel {
  display: flex; flex-direction: column; overflow: hidden; min-width: 0; min-height: 0;
  border: 1px solid var(--border-strong); border-radius: var(--radius-card); background: var(--surface);
}
.config-panel { width: clamp(226px, 28cqi, 317px); flex: none; }
.trial { display: grid; grid-template-columns: minmax(0,1fr); gap: 7px; padding: 10px 0; border-bottom: 1px solid var(--rule); }
.trial small { color: var(--text-secondary); overflow-wrap: anywhere; line-height: 1.5; font-size: 11px; }
.trial .lab-btn { flex: 1; }
.trial .lab-btn[aria-pressed=true] { color: var(--accent); background: var(--accent-dim); border-color: var(--accent); }
.trial-members { display: grid; grid-template-columns: minmax(0,1fr) minmax(0,1fr); gap: 6px; }
.trial-members :deep(.csel) { width: 100%; min-width: 0; }
.trial-result {
  display: flex; align-items: center; flex-wrap: wrap; gap: 8px; padding: 8px var(--pad); border-top: 1px solid var(--rule);
  font-size: 11.5px; background: var(--accent-dim);
}
.trial-result span { flex: 1 1 92px; font-weight: var(--fw-bold); }
.trial-result label { display: flex; align-items: center; gap: 5px; cursor: pointer; }
.trial-result button { margin-left: auto; }
.config-heading { border-bottom: 1px solid var(--rule); padding: 14px var(--pad); background: linear-gradient(115deg,var(--accent-dim),transparent 88%); }
.line, .mobile-heading, .result-tools, .setup-title, .tools, .engine, h2, .pager, .guide, .selection, .summary, .actions, .chips, .chips > span, .underbar, .issue-banner {
  display: flex; align-items: center; gap: 7px; min-width: 0;
}
.line, .mobile-heading, .result-tools, .selection { justify-content: space-between; }
h2 { font-size: 16px; letter-spacing: -.3px; font-weight: var(--fw-bold); white-space: nowrap; }
h2 :deep(svg) { color: var(--motif-key); }
.tools { gap: 2px; }
.engine { margin-top: 7px; font-size: 11px; color: var(--text-secondary); white-space: nowrap; }
.engine :deep(svg) { flex: none; }
.model { margin-left: 3px; padding-left: 9px; border-left: 1px solid var(--border-strong); }
.ellipsis { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.setup-scroll { flex: 1; min-height: 0; overflow: auto; padding: 10px var(--pad); display: flex; flex-direction: column; overscroll-behavior: contain; }
.setup-title { flex: none; justify-content: flex-start; gap: 2px; }
.swap { margin-left: auto; }
.axis-stack { flex: 1 0 auto; display: grid; grid-template-rows: repeat(3, minmax(min-content, 1fr)); max-height: 600px; }
.axis-stack > * { min-height: min-content; }
.explain { color: var(--text-secondary); font-size: 12px; line-height: 1.6; overflow-wrap: anywhere; margin: 8px 0; }
.explain summary { cursor: pointer; font-weight: var(--fw-bold); }
code, .math { font-family: var(--font-mono); }
.config-footer { padding: 14px var(--pad); border-top: 1px solid var(--rule); flex: none; }
.config-footer p { margin-bottom: 8px; }
.math { font-size: 12px; }
.math strong { color: var(--accent); font-size: 14px; margin-left: 4px; }
.progress-label, .limit { color: var(--text-secondary); font-size: 11px; margin-top: 6px; min-height: 30px; }
.progress-label .lab-light, .underbar .lab-light { padding-inline: 1px; gap: 3px; }
.meter { height: 4px; display: flex; background: var(--rule); border-radius: 3px; overflow: hidden; margin-top: 5px; }
.meter i { background: var(--accent); }
.meter .bad { background: var(--state-alert-fg); }
.lab-btn.start { width: 100%; margin-top: 12px; min-height: 38px; font-size: 13px; }
.lab-btn.start:not(.primary) { background: var(--accent-dim); color: var(--accent); border-color: color-mix(in srgb,var(--accent) 42%,transparent); }
.lab-btn.start:hover:enabled { background: var(--accent-fill-hover); color: var(--on-accent); }
.results { flex: 1; container: results / size; overflow-y: auto; overscroll-behavior: contain; }
.result-tools { flex: none; min-height: 56px; padding: 8px var(--notif-gutter) 8px 11px; border-bottom: 1px solid var(--rule); }
.result-tools > .tools { flex: none; }
.total, .underbar { color: var(--text-secondary); font-size: 11px; }
.pager { gap: 1px; flex: 0 1 auto; }
.pager .page-current { min-width: 0; flex: 0 1 auto; font-size: 12px; padding-inline: 4px; color: var(--text-primary); }
.page-current small { flex: none; color: var(--text-secondary); font-size: 11px; }
.guide { padding: 5px 12px; border-bottom: 1px solid var(--rule); font-size: 11px; }
.guide .saved { flex: none; color: var(--text-secondary); }
.restore { margin-left: auto; }
.guide b, .chips b, .page-current b { color: var(--ink); }
.selection { padding: 10px var(--pad); border-top: 1px solid var(--rule); min-height: 65px; gap: 9px; flex: none; }
.actions { flex: none; }
@container results (max-width: 630px) {
  .actions .restore-photo { flex: none; padding: 5px 7px; }
  .restore-photo span { display: none; }
}
.reference {
  height: 43px; width: 51px; flex: none; position: relative; border: none; background: var(--bg-primary);
  padding: 0; border-radius: 7px; overflow: hidden; cursor: pointer;
}
.reference img { width: 100%; height: 100%; object-fit: cover; }
.reference :deep(svg) { position: absolute; top: 1px; left: 1px; padding: 1px; background: rgb(4 7 16 / 78%); color: #ffda86; border-radius: 3px; }
.differences { min-width: 0; display: grid; gap: 4px; color: var(--text-secondary); }
.differences > div { min-width: 0; }
.chips { flex-wrap: wrap; gap: 3px 9px; max-height: 57px; overflow: auto; }
.chips > span { gap: 4px; min-width: 0; }
.chips :deep(svg) { flex: none; }
.chips strong { color: var(--text-primary); font-weight: var(--fw-bold); }
.underbar { border-top: 1px solid var(--rule); padding: 2px 168px 2px var(--pad); min-height: 40px; flex: none; gap: 14px; }
.actual-seed { flex: none; font-family: var(--font-mono); }
.empty { display: flex; align-items: center; justify-content: center; text-align: center; flex: 1; flex-direction: column; gap: 9px; min-height: 0; padding: 12px; background: var(--bg-primary); }
.empty h3 { font-size: 16px; }
.empty p { color: var(--text-secondary); line-height: 1.6; }
.sample-grid { display: grid; grid-template-columns: repeat(var(--preview-cols),minmax(0,1fr)); gap: 5px; margin-bottom: 8px; max-width: 75%; }
.sample-grid i { width: min(44px,9cqw,6cqh); aspect-ratio: 1; border-radius: 5px; border: 1px solid var(--border-strong); background: var(--surface); }
.sample-grid i:nth-child(3n+2), .sample-grid i:first-child { background: var(--accent-dim); }
.sample-grid i:nth-child(5) { border-color: var(--accent); }
.issue-banner {
  position: absolute; top: 66px; left: 16px; right: 16px; z-index: 12; justify-content: space-between;
  border: 1px solid var(--state-alert-fg); color: var(--state-alert-fg); background: var(--bg-card);
  border-radius: 8px; padding: 7px 12px; overflow-wrap: anywhere; max-height: 35%; overflow: auto;
}
.list-item.lab-btn { width: 100%; justify-content: flex-start; white-space: normal; text-align: left; margin: 4px 0; }
.ref-photo { width: 100%; max-height: 48vh; object-fit: contain; border-radius: var(--radius-base); background: var(--bg-primary); }
.xyz-view.narrow { --pad: 12px; padding: 7px; }
.mobile-heading { padding-right: var(--notif-gutter); min-height: 43px; flex: none; }
.mobile-heading h2 { font-size: 15px; }
.compact-experiment { display: none; color: var(--text-secondary); padding-inline: 4px; }
.mobile-heading button { flex: none; }
.narrow .config-panel { width: 100%; }
.narrow .config-heading { padding-block: 7px; }
.narrow .result-tools { padding-right: 10px; }
.narrow .config-footer { padding: 10px var(--pad) 45px; }
.narrow .underbar { padding-right: min(46%, 168px); }
:global([data-compact-page] .xyz-view.narrow) { padding: 0; gap: 4px; }
:global([data-compact-page] .xyz-view.narrow .mobile-heading) { padding-right: 0; }
:global([data-compact-page] .xyz-view.narrow .mobile-heading:not(:has(button))),
:global([data-compact-page] .xyz-view.narrow .mobile-heading h2) { display: none; }
:global([data-compact-page] .xyz-view.narrow .compact-experiment) { display: block; }
:global([data-compact-page] .xyz-view.narrow .underbar) { padding-right: 10px; min-height: 32px; }
:global([data-compact-page] .xyz-view.narrow .config-footer) { padding-bottom: 10px; }
@container results (max-width: 560px) {
  .csv span { display: none; }
  .selection { padding: 8px 10px; }
  .reference { width: 40px; }
  .actions { gap: 5px; }
  .differences { font-size: 11px; }
}
@container results (max-width: 485px) {
  .result-tools { flex-wrap: wrap; column-gap: 2px; row-gap: 2px; min-height: 48px; padding-block: 5px; }
  .result-tools:has(.pager) { display: grid; grid-template-columns: 1fr auto; }
  .pager { grid-row: 2; grid-column: 1 / -1; justify-content: center; }
  .result-tools:has(.pager) .exports { grid-row: 1; grid-column: 2; }
  .selection { flex-direction: column; align-items: stretch; gap: 7px; }
  .actions .lab-btn { flex: 1; }
  .summary { min-height: 40px; }
  .underbar { gap: 6px; }
}
@container results (max-height: 490px) {
  .selection { padding-block: 5px; min-height: 42px; }
  .summary { display: none; }
  .actions { margin-left: auto; }
  .result-tools { padding-block: 2px; min-height: 39px; }
  .guide { display: none; }
}
@container results (max-height: 660px) and (max-width: 485px) {
  .guide:not(.can-reset) { display: none; }
  .selection { padding-block: 5px; gap: 4px; }
  .summary { min-height: 32px; }
  .reference { height: 32px; }
}
@media (max-height: 540px) {
  .config-panel { overflow-y: auto; }
  .setup-scroll { overflow: visible; flex: none; }
}
/* 낮은 가로 창에서는 겹쳐 보기의 이미지와 조작부를 나란히 둔다. */
@media (max-height: 510px) {
  @container (min-width: 510px) {
    .results.has-result {
      display: grid; grid-template-columns: minmax(0,1fr) 226px;
      grid-template-rows: auto minmax(100px,1fr) auto auto;
      grid-template-areas: "tools tools" "canvas zoom" "canvas actions" "footer footer";
    }
    .results.has-result:has(.trial-result) {
      grid-template-rows: auto minmax(100px,1fr) auto auto auto;
      grid-template-areas: "tools tools" "canvas zoom" "canvas actions" "trial trial" "footer footer";
    }
    .trial-result { grid-area: trial; }
  }
  @container results (max-height: 490px) {
    .result-tools { grid-area: tools; }
    .selection { grid-area: actions; padding: 6px 4px; flex-direction: row; }
    .actions { margin: auto; gap: 4px; flex-wrap: wrap; justify-content: center; }
    .actions .lab-btn { padding-inline: 6px; }
    .underbar { grid-area: footer; min-height: 36px; }
  }
}
</style>
