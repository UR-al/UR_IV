<template>
  <section class="lora-library" :class="{ studio }" aria-label="LoRA 조합">
    <div v-if="!dialog && (error || !loaded)" class="library-status" role="status">
      <span :class="{ 'lc-error': error }">{{ error || '조합을 불러오는 중…' }}</span>
      <button v-if="error" class="lc-btn" :disabled="busy" @click="reload">새로고침</button>
    </div>
    <CombinationCompare v-if="active && compareWith" :item="active" :choices="alternatives" :initial="compareWith"
      :original="dirty ? original : undefined" @close="closeCompare" @choose="chooseComparison" />
    <div v-else-if="loaded" class="library-body" ref="body">
      <section class="browser" :class="{ 'lc-sheet': studio }" aria-label="조합 목록">
        <div class="lc-line heading" v-if="!studio">
          <h2><Icon name="layers" />LoRA 조합</h2>
          <button class="lc-plain layout" type="button" title="작업실 보기" aria-label="작업실 보기" @click="switchView">
            <Icon name="image" /> <span>작업실</span>
          </button>
          <button class="lc-btn new" @click="startNew"><Icon name="plus" /> 새 조합</button>
        </div>
        <div class="lc-line filters">
          <div class="model-select" :title="filter">
            <CustomSelect :model-value="filter" :options="models" @update:model-value="filter=String($event); align()" />
          </div>
          <button class="lc-btn favorites" :aria-pressed="favorites" aria-label="즐겨찾기만 보기" title="즐겨찾기만 보기"
            @click="favorites=!favorites; align()"><Icon name="star" /><span>즐겨찾기</span></button>
          <button class="lc-plain reload" title="조합 새로고침" aria-label="조합 새로고침" :disabled="busy" @click="reload">
            <Icon name="refresh" />
          </button>
          <div v-if="studio && active" class="lc-line pages">
            <button class="lc-plain" aria-label="이전 조합" :disabled="visible.length < 2" @click="step(-1)"><Icon name="chevron-left" /></button>
            <span>{{ position }}</span>
            <button class="lc-plain" aria-label="다음 조합" :disabled="visible.length < 2" @click="step(1)"><Icon name="chevron-right" /></button>
          </div>
          <small class="lc-sub total" v-else>{{ visible.length }}개</small>
        </div>
        <div v-if="!active" class="library-empty">
          <Icon :name="favorites ? 'star' : 'layers'" :size="28" />
          <strong>{{ favorites ? '즐겨찾는 조합이 없습니다' : '첫 LoRA 조합을 만들어 보세요' }}</strong>
          <span>{{ favorites ? '카드의 별을 누르면 여기에 모입니다.' : '여러 LoRA의 순서와 강도, Mix 설정을 함께 저장합니다.' }}</span>
          <button class="lc-btn" v-if="favorites" @click="favorites=false; align()">전체 조합 보기</button>
          <button class="lc-btn" v-else @click="startNew"><Icon name="plus" /> 새 조합</button>
        </div>
        <template v-if="studio && active">
          <div class="showcase">
            <button type="button" class="hero" :aria-label="active.cover ? '대표 이미지 확대' : '대표 이미지 선택'"
              @click="dialog=active.cover ? 'zoom' : 'cover'">
              <CombinationArt :path="active.cover" full><span v-if="active.cover" class="photo-key expand"><Icon name="enlarge" /></span></CombinationArt>
            </button>
          </div>
          <div class="lc-line art-caption">
            <b class="lc-trim">{{ active.name }}</b>
            <button class="lc-plain" @click="dialog='cover'"><Icon name="image" /> 대표 이미지 변경</button>
          </div>
        </template>
        <div v-if="visible.length" ref="list" class="card-list" :class="{ strip: studio }">
          <div class="combination-card" v-for="card in visible" :key="card.id" :class="{ selected: card.id===selected }">
            <button type="button" class="pick" :aria-label="card.name" :aria-pressed="card.id===selected" @click="select(card.id)"
              :title="card.name + ' · ' + modelName(card) + ' · LoRA ' + enabledCount(card) + '/' + card.stack.length">
              <CombinationArt :path="card.cover" :mini="studio" :placeholder="studio ? card.name : '대표 이미지 없음'">
                <span v-if="card.id===selected" class="check"><Icon name="check" /></span>
                <span v-if="changed(card)" class="draft-mark" title="저장 전"></span>
                <span class="card-copy" v-if="!studio">
                  <b class="lc-trim">{{ card.name }}</b>
                  <span><Icon name="layers" /> {{ enabledCount(card) }}<small v-if="card.mix.on">Mix</small></span>
                </span>
              </CombinationArt>
            </button>
            <button v-if="!studio" type="button" class="photo-key star" :class="{ starred: card.favorite }" :disabled="busy"
              :aria-label="card.name + ' 즐겨찾기'" :aria-pressed="card.favorite" @click="star(card)"><Icon name="star" /></button>
          </div>
        </div>
      </section>
      <aside class="inspector lc-sheet" aria-label="조합 편집">
        <div v-if="studio" class="lc-line heading">
          <h2><Icon name="layers" />LoRA 조합</h2>
          <button class="lc-plain layout" aria-label="라이브러리 보기" title="라이브러리 보기" @click="switchView">
            <Icon name="grid" /> <span>목록</span>
          </button>
          <button class="lc-btn new" aria-label="새 조합" title="새 조합" @click="startNew"><Icon name="plus" /></button>
        </div>
        <template v-if="active">
          <div v-if="!studio" class="banner" :class="{ placeholder: !active.cover }">
            <button type="button" class="hero" :aria-label="active.cover ? '대표 이미지 확대' : '대표 이미지 추가'"
              @click="dialog=active.cover ? 'zoom' : 'cover'"><CombinationArt :path="active.cover" mini /></button>
            <button type="button" class="photo-key cover" @click="dialog='cover'"><Icon name="image" /> 대표 이미지</button>
          </div>
          <div class="lc-line active-name">
            <div class="name-text">
              <h3 class="lc-trim" :title="active.name">{{ active.name }}<small v-if="dirty" title="저장 전"> ●</small></h3>
              <span class="lc-sub lc-trim" :title="modelName(active)">{{ modelName(active) }}</span>
            </div>
            <div v-if="!studio" class="lc-line pages">
              <button class="lc-plain" aria-label="이전 조합" :disabled="visible.length < 2" @click="step(-1)"><Icon name="chevron-left" /></button>
              <span>{{ position }}</span>
              <button class="lc-plain" aria-label="다음 조합" :disabled="visible.length < 2" @click="step(1)"><Icon name="chevron-right" /></button>
            </div>
            <button class="lc-plain active-star" type="button" :class="{ starred: active.favorite }"
              aria-label="현재 조합 즐겨찾기" :aria-pressed="active.favorite" :disabled="busy" @click="star(active)"><Icon name="star" /></button>
          </div>
          <CombinationStack :key="active.id" :item="active" :original="original" />
          <footer class="lc-actions">
            <button ref="compareButton" class="lc-btn" :disabled="!alternatives.length" @click="compareWith=alternatives[0]"><Icon name="cards" />조합 비교</button>
            <button class="lc-btn" @click="openTrial" :disabled="members.length < 2" :title="members.length < 2 ? 'Mix에 참여할 LoRA를 두 개 이상 켜세요.' : ''"><Icon name="grid" />XYZ 비중 실험</button>
            <button class="lc-btn" :disabled="busy || !active.stack.length" @click="openSave(active)"><Icon name="save" />조합 저장</button>
            <button class="lc-btn primary" :disabled="!enabledCount(active) || busy || applied" @click="apply">
              <Icon :name="applied ? 'check' : 'arrow-right'" />{{ applied ? '적용됨' : 'T2I에 적용' }}
            </button>
            <div class="footer-note lc-line">
              <template v-if="dirty">
                <button v-if="original" class="lc-plain" @click="compareWith=original">원본과 비교</button>
                <span v-else class="lc-sub">저장 전</span>
                <button class="lc-plain" @click="dialog='reset'"><Icon name="undo" />{{ original ? '되돌리기' : '초안 버리기' }}</button>
              </template>
              <button class="lc-plain" v-else-if="applied" @click="restore.go('t2i')">T2I로 이동 <Icon name="arrow-right" /></button>
              <span class="lc-sub" v-else>{{ enabledCount(active) ? '프롬프트와 시드는 유지됩니다' : 'LoRA를 하나 이상 켜세요' }}</span>
            </div>
          </footer>
        </template>
        <div v-else class="library-empty intro">
          <strong>현재 T2I</strong>
          <span class="lc-sub">{{ modelName(live) }}</span>
          <span>LoRA {{ enabledCount(live) }} / {{ live.stack.length }} · Mix {{ live.mix.on ? '켜짐':'꺼짐' }}</span>
          <button class="lc-btn primary" v-if="live.stack.length" @click="openSave(live)"><Icon name="save" /> 현재 조합 저장</button>
          <button class="lc-btn" v-else @click="restore.go('t2i')">T2I로 이동 <Icon name="arrow-right" /></button>
        </div>
      </aside>
    </div>
    <LabDialog v-if="dialog==='new'" title="새 조합" @close="close">
      <label class="new-field">조합 이름 <input class="lc-input" placeholder="새 조합" maxlength="80" v-model="newName" /></label>
      <div class="new-field">모델 <CustomSelect :model-value="newModel" :options="modelOptions" @update:model-value="newModel=String($event)" /></div>
      <div class="new-field">시작할 스택
        <CustomSelect :model-value="newSource" :options="sources" @update:model-value="newSource=String($event)" />
      </div>
      <p class="lc-sub">{{ newSource === blank ? '만든 뒤 추가 버튼으로 LoRA를 선택하세요.' : '스택을 복사하고 현재 T2I의 Mix 설정을 가져옵니다.' }}</p>
      <template #actions>
        <button class="lc-btn" @click="close">취소</button>
        <button class="lc-btn primary" @click="newDraft">만들기</button>
      </template>
    </LabDialog>
    <CombinationSave v-if="dialog==='save' && saving" :item="saving" :saved="savedList" :stale="isStaleSave"
      :busy="busy" :error="error" @close="close" @remove="dialog='delete'" @save="commit" />
    <LabDialog v-if="dialog==='cover' && active" title="대표 이미지 변경" @close="close">
      <CoverPicker :current="active.cover" @pick="active.cover=$event; close()" />
      <template #actions>
        <button class="lc-btn" v-if="active.cover" @click="active.cover=''; close()">대표 이미지 해제</button>
        <button class="lc-btn" @click="close">취소</button>
      </template>
    </LabDialog>
    <LabDialog v-if="(dialog==='delete' || dialog==='reset') && active" :title="confirmTitle" @close="close">
      <b>{{ active.name }}</b>
      <p>{{ dialog==='delete' ? '저장한 조합만 삭제합니다. LoRA 파일과 대표 이미지, T2I의 현재 스택은 유지됩니다.' : '저장하지 않은 편집 내용이 사라집니다.' }}</p>
      <p v-if="error" class="lc-error" role="alert">{{ error }}</p>
      <template #actions>
        <button class="lc-btn" :disabled="busy" @click="close">취소</button>
        <button class="lc-btn danger" :disabled="busy" @click="discard">{{ dialog==='delete' ? '조합 삭제' : original ? '되돌리기' : '초안 버리기' }}</button>
      </template>
    </LabDialog>
    <LabDialog v-if="dialog==='apply' && active && plan" title="T2I에 조합 적용" @close="close">
      <b>{{ active.name }}</b>
      <p v-if="plan.blocked" class="lc-error">{{ plan.blocked }}</p>
      <template v-else>
        <template v-if="plan.modelChanged">
          <p>현재 모델과 조합의 모델이 다릅니다.</p>
          <p class="lc-sub">{{ modelName(live) }} → {{ modelName(active) }}</p>
          <label class="lc-line" v-if="plan.canSwitch">
            <input v-model="switchModel" type="checkbox" /> 조합에 저장된 모델로 전환
          </label>
          <p v-else>현재 작업실에서 이 모델로 전환할 수 없어 기존 모델을 유지합니다.</p>
        </template>
        <p v-if="plan.conflicts.length" class="lc-error">프롬프트나 Routed LoRA에 같은 파일이 있습니다. 생성할 때 기존 설정이 우선될 수 있습니다. {{ plan.conflicts.join(', ') }}</p>
        <p v-if="!target.comfy && active.mix.on">Mix 설정은 저장되지만 실제 적용 여부는 연결된 백엔드에 따라 달라집니다.</p>
        <p class="lc-sub">스택과 Mix를 교체합니다. 프롬프트와 시드는 유지됩니다.</p>
      </template>
      <template #actions>
        <button class="lc-btn" @click="close">취소</button>
        <button v-if="!plan.blocked" class="lc-btn primary" @click="applyNow">{{ switchModel && plan.canSwitch ? '모델과 함께 적용' : '현재 모델에 적용' }}</button>
      </template>
    </LabDialog>
    <LabDialog v-if="dialog==='trial' && active" title="XYZ 비중 실험" @close="close">
      <b>{{ active.name }}</b>
      <p v-if="trialError" class="lc-error">{{ trialError }}</p>
      <template v-else>
        <p class="lc-sub">현재 모델 {{ modelName(live) }} · 실험에만 Mix를 켭니다. 나머지 LoRA는 원래 비중을 유지합니다.</p>
        <div v-for="(name,i) in pair" :key="i" class="new-field">LoRA {{ i ? 'B' : 'A' }}
          <CustomSelect :model-value="name" :options="members" @update:model-value="pair=updatePair(pair,i,String($event))" />
        </div>
        <p>1 : 0　/　1 : 1　/　0 : 1</p>
        <p class="lc-sub">실험실에서 축을 편집하고 직접 시작할 수 있습니다.</p>
      </template>
      <template #actions>
        <button class="lc-btn" @click="close">닫기</button>
        <button class="lc-btn primary" v-if="!trialError" @click="experiment"><Icon name="grid" /> 실험실로</button>
      </template>
    </LabDialog>
    <LabDialog v-if="dialog==='zoom' && active" title="대표 이미지" wide @close="close">
      <CombinationArt class="zoom-art" :path="active.cover" full />
      <template #actions>
        <button class="lc-btn" @click="dialog='cover'">대표 이미지 변경</button>
        <button class="lc-btn primary" @click="close">닫기</button>
      </template>
    </LabDialog>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, onActivated, onDeactivated, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useLoraLibrary } from '../composables/useLoraLibrary'
import { useLoraWorkspace } from '../composables/loraWorkspace'
import { useImageRestore } from '../composables/useImageRestore'
import { useToasts } from '../composables/useToasts'
import { DEFAULT_LORA_MIX } from '../utils/loraMixPlan'
import { cloneCombination, enabledCount, liveCombination, modelName, planCombination, trialMembers, updatePair,
  type Combination } from '../utils/loraLibrary'
import CustomSelect from '../components/CustomSelect.vue'
import LabDialog from '../components/xyz/LabDialog.vue'
import CombinationStack from '../components/lora/CombinationStack.vue'
import CombinationArt from '../components/lora/CombinationArt.vue'
import CombinationSave from '../components/lora/CombinationSave.vue'
import CoverPicker from '../components/lora/CoverPicker.vue'
import CombinationCompare from '../components/lora/CombinationCompare.vue'

const library = useLoraLibrary()
const { active, original, busy, loaded, error, dirty, cards, visible, models, originals, filter, favorites,
  selected, index, select, align, step, changed, star } = library
const route = useRoute(), router = useRouter()
const restore = useImageRestore(), target = restore.target
const workspace = useLoraWorkspace()
const { addToast } = useToasts()
const body = ref<HTMLElement>(), list = ref<HTMLElement>(), compareButton = ref<HTMLButtonElement>()
const studio = computed(() => route.query.view === 'studio')
const position = computed(() => [index.value + 1,visible.value.length].map(n => String(n).padStart(2,'0')).join(' / '))
const live = computed(() => liveCombination(target.value, /\.(?:png|jpe?g|webp|bmp|gif|tiff)$/i.test(workspace.current.value) ? workspace.current.value : ''))
const plan = computed(() => active.value && planCombination(active.value, target.value))
const applied = computed(() => !!plan.value && !plan.value.blocked && !plan.value.modelChanged && plan.value.rows.length === 0)
const dialog = ref<''|'save'|'new'|'delete'|'cover'|'zoom'|'trial'|'apply'|'reset'>('')
const saving = shallowRef<Combination>()
const savedList = computed(() => Array.from(originals.value.values()))
const isStaleSave = computed(() => !!saving.value?.revision
  && saving.value.revision !== originals.value.get(saving.value.id)?.revision)
const confirmTitle = computed(() => dialog.value === 'delete' ? '저장한 조합 삭제' : original.value ? '저장한 조합으로 되돌릴까요?' : '초안을 버릴까요?')
const compareWith = shallowRef<Combination>()
const alternatives = computed(() => {
  const other = cards.value.filter(c => c.id !== selected.value)
  if (dirty.value && original.value) other.push(original.value)
  return other
})
function close() { if (!busy.value) { dialog.value = ''; saving.value = undefined } }
function closeCompare() {
  compareWith.value = undefined
  void nextTick(() => compareButton.value?.focus())
}
function chooseComparison(c: Combination) {
  closeCompare()
  if (c === original.value && dirty.value) dialog.value = 'reset'
  else library.show(c)
}
function switchView() {
  workspace.lastStudio.value = !studio.value
  void router.replace({ name:'lora', query: studio.value ? {} : { view:'studio' } })
}
function reveal() {
  if (!list.value) return
  const item = list.value.querySelector<HTMLElement>('.selected')
  if (!item) return
  // Scroll the collection only. Scrolling ancestors can hide the mobile header.
  const box = list.value.getBoundingClientRect(), card = item.getBoundingClientRect()
  if (studio.value) {
    if (card.left < box.left) list.value.scrollLeft += card.left - box.left - 7
    else if (card.right > box.right) list.value.scrollLeft += card.right - box.right + 7
  } else {
    if (card.top < box.top) list.value.scrollTop += card.top - box.top - 5
    else if (card.bottom > box.bottom) list.value.scrollTop += card.bottom - box.bottom + 5
  }
}
watch([selected,studio], () => nextTick(reveal), { flush:'post' })
watch(studio, () => { if (shown) body.value?.scrollTo(0,0) }, { flush:'post' })
watch(active, item => { workspace.selected.value = item && { id:item.id, name:item.name } })

const newName = ref(''), newModel = ref(''), newSource = ref('')
const blank = '빈 스택', existing = '현재 T2I 스택'
const sources = computed(() => [blank, ...live.value.stack.length ? [existing] : [], ...workspace.setNames.value.map(n => '세트 · ' + n)])
const modelOptions = computed(() => [...new Set([modelName(live.value), ...target.value.items('model_combo').filter(Boolean)])])
function startNew() {
  newName.value = ''
  newModel.value = modelName(live.value)
  newSource.value = live.value.stack.length ? existing : blank
  dialog.value = 'new'
}
function newDraft() {
  const c = live.value
  const source = newSource.value
  const stack = source === blank ? [] : source === existing ? c.stack : workspace.readSet(source.slice('세트 · '.length))
  if (!Array.isArray(stack)) { addToast('warning','이 세트를 읽을 수 없습니다.'); return }
  library.create({ ...c, name: newName.value.trim() || '새 조합', stack,
    model: newModel.value === modelName(c) ? c.model : newModel.value,
    mix: source === blank ? { ...DEFAULT_LORA_MIX } : c.mix, cover: source === existing ? c.cover : '' })
  close()
}
function openSave(c: Combination) {
  error.value = ''
  saving.value = cloneCombination(c)
  dialog.value = 'save'
}
async function commit(c: Combination, replace: boolean) {
  if (await library.save(c,replace)) close()
}
async function discard() {
  if (dialog.value === 'delete' && saving.value) {
    if (isStaleSave.value || !await library.remove(saving.value)) dialog.value = 'save'
    else close()
  } else { library.reset(); close() }
}

const switchModel = ref(false)
function apply() {
  const p = plan.value
  if (!p) return
  switchModel.value = false
  if (p.blocked || p.modelChanged || p.conflicts.length || (!target.value.comfy && active.value?.mix.on)) dialog.value='apply'
  else void applyNow()
}
async function applyNow() {
  const p = plan.value
  if (!p || p.blocked || !active.value || busy.value) return
  const rows = [...p.rows]
  if (switchModel.value && p.canSwitch) rows.unshift(p.modelRow)
  if (!rows.length) { close(); addToast('info','현재 T2I와 같은 조합입니다.'); await restore.go('t2i'); return }
  try {
    workspace.lastStudio.value = studio.value
    close()
    await restore.apply(rows,active.value.name)
    await nextTick()
    document.getElementById('sec-lora')?.scrollIntoView({ block:'nearest' })
  } catch (e) { addToast('warning',(e as Error).message) }
}

const members = computed(() => active.value ? trialMembers(active.value).map(entry => entry.name) : [])
const pair = ref<[string,string]>(['',''])
const trialError = computed(() => {
  if (plan.value?.blocked) return plan.value.blocked
  if (!target.value.comfy) return '비중 축은 AIStudioLoraStack을 지원하는 ComfyUI 백엔드에서 사용할 수 있습니다.'
  if (members.value.length < 2) return '믹스에 참여할 LoRA를 두 개 이상 켜세요. 제외한 항목은 Mix 설정에서 그룹을 지정할 수 있습니다.'
  if (new Set(members.value.map(n => n.toLowerCase())).size !== members.value.length)
    return '이름이 중복되는 LoRA를 확인하세요.'
  if (plan.value?.conflicts.length) return '프롬프트 또는 Routed LoRA의 중복 파일을 먼저 확인하세요. ' + plan.value.conflicts.join(', ')
  return ''
})
function openTrial() {
  pair.value = [members.value[0] || '',members.value[1] || '']
  dialog.value = 'trial'
}
function experiment() {
  if (trialError.value || !active.value) return
  close()
  void workspace.explore({ source: cloneCombination(active.value), pair: [...pair.value], workspace: studio.value })
}

let shown = false
function readEntry() {
  if (!shown || busy.value || !loaded.value || !workspace.entry.value) return
  const command = workspace.entry.value
  workspace.entry.value = undefined
  if (command.saveLive && live.value.stack.length) openSave({ ...live.value, cover: command.cover || live.value.cover })
  if (command.coverFor && command.cover) {
    const c = cards.value.find(item => item.id === command.coverFor)
    if (c) {
      library.show(c)
      active.value!.cover = command.cover
      addToast('success', '“' + c.name + '” 대표 이미지를 바꿨습니다. 조합을 저장하면 반영됩니다.')
    } else addToast('warning','선택했던 조합이 없습니다.')
  }
  if (command.result) {
    const { trial,cell,cover } = command.result
    try { library.importResult(trial,cell,cover) }
    catch (e) { addToast('warning',(e as Error).message) }
  }
}
async function reload() {
  if (await library.refresh()) readEntry()
}
watch([workspace.entry,busy], readEntry)
onActivated(async () => {
  shown = true
  workspace.lastStudio.value = studio.value
  if (!loaded.value) await reload()
  else readEntry()
  await nextTick()
  reveal()
})
onDeactivated(() => { shown = false; dialog.value = ''; compareWith.value = undefined })
</script>
<style src="../components/lora/library.css"></style>
