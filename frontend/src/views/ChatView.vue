<template>
  <div class="chat-view" @dragover.prevent="dragOver = true" @dragleave="dragOver = false" @drop.prevent="onDrop">
    <!-- 대화 목록 — GemmaStudio 처럼 왼쪽 열. 최근 것이 위. -->
    <button v-if="showThreads" class="cm-thread-backdrop" type="button" aria-label="대화 목록 닫기" @click="showThreads = false"></button>
    <aside id="chat-threads" class="chat-threads" :class="{ 'mobile-open': showThreads }">
      <div class="ct-head">
        <button class="ct-new" type="button" @click="newThread" title="새 대화 (Ctrl+N)">
          <Icon name="plus" size="15" /> 새 대화
        </button>
        <div class="ct-search">
          <Icon name="search" size="13" />
          <input v-model="search" placeholder="대화 찾기" spellcheck="false" />
        </div>
      </div>
      <div class="ct-list">
        <div v-if="!visibleThreads.length" class="ct-empty">{{ search ? '맞는 대화가 없습니다' : '아직 대화가 없습니다' }}</div>
        <div v-for="t in visibleThreads" :key="t.id" class="ct-row">
        <button type="button" class="ct-item" :class="{ on: t.id === activeId }" @click="activeId = t.id; showThreads = false" :title="t.title || '새 대화'">
          <Icon name="message" size="14" />
          <span class="ct-title">{{ t.title || '새 대화' }}</span>
        </button>
        <button class="ct-del" type="button" :aria-label="`${t.title || '새 대화'} 삭제`" title="대화 삭제" @click="deleteThread(t.id)"><Icon name="close" size="12" /></button>
        </div>
      </div>
      <div class="ct-foot">
        <span class="ct-foot-label">모델 · {{ providerInfo.label }}</span>
        <CustomSelect v-if="models.length" v-model="model" :options="models" :disabled="!!busyId" placeholder="모델 선택..." @update:modelValue="saveModel" />
        <span v-else class="ct-foot-model" :class="{ 'ct-foot-none': !model }" :title="model || url">{{ model || '대화 설정에서 모델 선택' }}</span>
      </div>
    </aside>

    <!-- 대화 -->
    <section class="chat-main">
      <header class="cm-head">
        <button class="cm-tool cm-mobile-threads" type="button" aria-controls="chat-threads" :aria-expanded="showThreads" @click="showThreads = !showThreads">대화</button>
        <div class="cm-title-wrap">
          <input v-if="renaming" ref="renameRef" v-model="renameDraft" class="cm-rename" @keydown.enter="onRenameEnter" @keydown.esc="renaming = false" @blur="finishRename" />
          <h2 v-else class="cm-title" @dblclick="startRename" :title="'더블클릭해서 이름 바꾸기'">{{ active?.title || '새 대화' }}</h2>
          <div class="cm-sub-row">
            <span class="cm-sub">{{ model || '모델 없음' }}<template v-if="active?.messages.length"> · {{ active.messages.length }}개 메시지</template></span>
            <span v-if="capabilityBadges.length" class="cm-cap-badges" aria-label="모델 지원 기능">
              <span
                v-for="badge in capabilityBadges"
                :key="badge.id"
                class="cm-cap-badge"
                :class="badge.tone"
                :title="badge.title"
              >{{ badge.label }}</span>
            </span>
          </div>
        </div>
        <div class="cm-tools">
          <select v-model="provider" class="cm-provider-badge" :disabled="!!busyId" aria-label="대화 공급자 빠른 전환" @change="changeProvider">
            <option v-for="p in CHAT_PROVIDERS" :key="p.id" :value="p.id">{{ p.label }}</option>
          </select>
          <span class="cm-status" :class="{ busy: !!busyId, off: !model }">
            <span class="dot"></span>{{ busyId ? '작업 중' : (model ? '모델 선택됨' : '생성 가능 · 채팅 모델 없음') }}
          </span>
          <button class="cm-tool" type="button" title="대화 설정 — 공급자 · 모델 · 지침 · 출력" aria-controls="chat-settings" :aria-expanded="showSystem" @click="showSystem = !showSystem" :class="{ on: showSystem }"><Icon name="settings" size="14" /></button>
          <button class="cm-tool" type="button" title="Markdown 으로 내보내기" :disabled="!active?.messages.length" v-host-dialog="'chat_export'" @click="exportMarkdown"><Icon name="download" size="14" /></button>
          <button class="cm-tool" type="button" title="대화 내용 비우기" :disabled="!active?.messages.length" @click="clearMessages"><Icon name="eraser" size="14" /></button>
        </div>
      </header>

      <div id="chat-settings" v-show="showSystem" class="cm-system">
        <div class="cm-provider-row">
          <label>대화 공급자 <select v-model="provider" :disabled="!!busyId" @change="changeProvider"><option v-for="p in CHAT_PROVIDERS" :key="p.id" :value="p.id">{{ p.label }}</option></select></label>
          <label>서버 주소 <input v-model.trim="url" :disabled="!!busyId" :readonly="isCloudProvider && !canManageKeys" aria-label="대화 서버 주소"
            :placeholder="providerInfo.defaultUrl" :title="isCloudProvider && !canManageKeys ? '웹 모드는 공급자의 기본 주소를 사용합니다.' : undefined" @input="markPreferencesEdited" @change="saveConnection" /></label>
          <div class="cm-model-field">
            <span class="cm-field-label">모델</span>
            <CustomSelect
              v-if="topModelOptions.length"
              v-model="model"
              :options="topModelOptions"
              :disabled="!!busyId"
              placeholder="모델 선택..."
              @update:modelValue="onTopModelSelect"
            />
            <input
              v-else
              v-model.lazy.trim="model"
              :disabled="!!busyId"
              aria-label="대화 모델 이름"
              placeholder="모델 이름 입력..."
              @input="markPreferencesEdited"
              @change="saveModel"
            />
          </div>
          <button type="button" :disabled="modelsLoading || !!busyId" @click="requestModels">모델 목록 새로고침</button>
          <button type="button" class="cm-conn-test-btn" :disabled="connTesting || !!busyId" @click="testChatConnection">{{ connTesting ? '테스트 중…' : '연결 테스트' }}</button>
        </div>
        <div
          v-if="connTestResult"
          class="cm-conn-pill"
          :class="{ ok: connTestResult.ok, fail: !connTestResult.ok }"
          role="status"
        >
          <span class="cm-conn-dot" aria-hidden="true"></span>
          <span class="cm-conn-msg">{{ connTestResult.ok ? connTestResult.message : connTestResult.error }}</span>
          <span v-if="connTestResult.ok && connTestResult.latencyMs > 0" class="cm-conn-latency">{{ connTestResult.latencyMs }}ms</span>
        </div>
        <label class="cm-default-tagger">기본 추출 방식 <select v-model="defaultTagger" :disabled="!!busyId" @change="saveDefaultTagger"><option v-for="t in CHAT_TAGGERS" :key="t.id" :value="t.id">{{ t.label }}</option></select></label>
        <form v-if="isCloudProvider && showSystem" :key="provider" class="cm-provider-row cm-key-row" @submit.prevent="submitKey">
          <label>🔒 로컬 보안 저장소 · {{ providerInfo.label }} API 키
            <input ref="keyInput" type="password" required aria-label="공급자 API 키" autocomplete="new-password" spellcheck="false"
              :disabled="!canManageKeys || keyPending || !!busyId" :placeholder="keyConfigured ? keyMasked || '••••••••' : 'API 키 입력'" />
          </label>
          <button type="submit" :disabled="!canManageKeys || keyPending || !!busyId">키 저장</button>
          <button type="button" :disabled="!canManageKeys || !keyConfigured || keySource === 'env' || keyPending || !!busyId" @click="removeKey">키 삭제</button>
          <span role="status">{{ keyStatusText }}</span>
          <span v-if="keyError" role="alert" class="cm-schema-error">{{ keyError }}</span>
        </form>
        <p v-if="modelsError" class="cm-schema-error" role="alert">{{ modelsError }}</p>
        <p v-if="provider === 'lmstudio'" class="cm-settings-hint">LM Studio의 Developer에서 서버를 시작하세요 (기본 포트 1234). 주소는 /v1 포함·생략 모두 가능합니다. 인증 없는 로컬 서버 연결을 지원하며, 문맥 길이·모델 로딩 설정은 LM Studio에서 변경합니다. AI 어시스트의 Ollama 설정은 변경하지 않습니다.</p>
        <div class="cm-preset-head">
          <label for="chat-system-prompt">{{ editorPromptLabel }}</label>
          <button
            type="button"
            role="switch"
            class="cm-preset-switch"
            :class="{ on: presetEnabled }"
            :aria-checked="presetEnabled"
            :disabled="!!busyId"
            @click="togglePresetEnabled"
          >
            <span class="cm-switch-dot" aria-hidden="true"></span>
            <span>{{ presetEnabled ? '프리셋 ON' : '프리셋 OFF · 일반 대화' }}</span>
          </button>
        </div>
        <div class="cm-scope-tabs" role="tablist" aria-label="모델별 지침 프리셋 편집 대상">
          <button
            v-for="scope in CHAT_MODEL_PRESET_SCOPES"
            :key="scope.id"
            type="button"
            role="tab"
            class="cm-scope-tab"
            :class="{ editing: editingPresetScope === scope.id, applied: presetEnabled && activePresetScope === scope.id }"
            :aria-selected="editingPresetScope === scope.id"
            @click="selectEditingPresetScope(scope.id)"
          >
            <span>{{ scope.shortLabel }}</span>
            <span v-if="hasCustomModelPreset(scope.id, modelPresets)" class="cm-scope-dot" title="사용자 지침 저장됨" aria-hidden="true"></span>
          </button>
          <button
            v-if="!presetEnabled || editingPresetScope !== activePresetScope"
            type="button"
            class="cm-scope-action"
            :disabled="!!busyId"
            @click="selectPresetScope(editingPresetScope)"
          >이 프리셋 대화에 적용</button>
          <button
            v-if="editingPresetScope !== 'default' && hasCustomModelPreset(editingPresetScope, modelPresets)"
            type="button"
            class="cm-scope-action"
            @click="resetEditingModelPreset"
          >기본 지침 복원</button>
        </div>
        <div class="cm-preset-row">
          <select v-model="systemPreset" aria-label="지침 프리셋">
            <option value="">프리셋 선택…</option>
            <option v-for="preset in CHAT_SYSTEM_PRESETS" :key="preset.id" :value="preset.id">{{ preset.label }}</option>
            <option v-for="preset in customSystemPresets" :key="preset.id" :value="`custom:${preset.id}`">{{ preset.name }} · 내 프리셋</option>
            <option v-if="editingPresetScope === 'default' && personalSystemPrompt !== null" value="personal">저장된 개인 지침 복원</option>
          </select>
          <button type="button" :disabled="!systemPreset" @click="applySystemPreset">선택한 지침 적용</button>
          <button type="button" :disabled="chatPresetsRef?.busy" @click="chatPresetsRef?.refresh()">프리셋 새로고침</button>
          <small>{{ editingPresetScope === 'default' ? '직접 적용할 때만 변경됩니다. 개인 지침은 복원할 수 있습니다.' : `${editingScopeMeta.shortLabel} 전용 지침을 따로 저장합니다. 적용 시 ${editingScopeMeta.shortLabel} 모델만 사용합니다.` }}</small>
        </div>
        <textarea id="chat-system-prompt" v-model="editorSystemPrompt" :class="{ dimmed: !presetEnabled }" rows="3" spellcheck="false" @input="systemPreset = ''; markPreferencesEdited()" @change="saveEditorSystemPrompt"></textarea>
        <InstructionPresets ref="chatPresetsRef" scope="chat" :instructions="editorSystemPrompt" :show-picker="false" :selected-id="selectedCustomPresetId"
          @list-changed="updateChatPresets" @selected="selectCustomPreset" />
        <details class="cm-structured" :open="structuredEnabled">
          <summary>구조화된 출력 · JSON 스키마</summary>
          <label class="cm-schema-toggle"><input v-model="structuredEnabled" type="checkbox" :disabled="!!busyId" @change="saveStructured" /> JSON 스키마로 대화 응답 형식 제한</label>
          <p class="cm-settings-hint">대화 응답에 적용할 JSON 형식을 지정하세요. 첨부 이미지 설명에는 비전 모델이 필요합니다. 프롬프트 추출은 대상 생성 모델의 전용 스키마를 사용합니다.</p>
          <label for="chat-json-schema">JSON Schema (Draft 2020-12 · 참조 없는 인라인 스키마)</label>
          <textarea id="chat-json-schema" v-model="schemaText" :disabled="!!busyId" rows="9" spellcheck="false" maxlength="128000" :aria-invalid="!!schemaError" aria-describedby="chat-schema-help" @blur="schemaAutosave.flush"></textarea>
          <p class="cm-settings-hint" role="status" aria-live="polite">{{ schemaSaveStatus }}</p>
          <p v-if="schemaSaveError" class="cm-schema-error" role="alert">{{ schemaSaveError }} <button type="button" @click="schemaAutosave.flush">다시 저장</button></p>
          <button type="button" :disabled="!!busyId" @click="schemaExamplePending = !schemaExamplePending">태그·자연어·한국어 설명 예제</button>
          <span v-if="schemaExamplePending">현재 스키마를 예제로 바꿀까요? <button type="button" @click="useSchemaExample">예제로 교체</button><button type="button" @click="schemaExamplePending = false">취소</button></span>
          <p id="chat-schema-help" class="cm-settings-hint">최대 64,000자. $ref/$id 참조는 지원하지 않습니다. 답변 최대 토큰이 ‘제한 없음’이면 JSON 출력에만 4,096 토큰을 적용합니다. 완료된 응답은 스키마를 다시 검증하며 중지·잘림·불일치는 오류로 표시합니다. 형식과 충돌하는 대화 지침도 함께 조정하세요.</p>
          <p v-if="schemaError" class="cm-schema-error" role="alert">{{ schemaError }}</p>
          <InstructionPresets scope="schema" :instructions="schemaText" :disabled="!!busyId" @apply="applySchemaPreset" />
        </details>
        <div class="cm-opts">
          <label class="cm-opt">
            <span>답변 최대 토큰</span>
            <select v-model.number="chatOptions.numPredict" @change="saveChatOptions">
              <option :value="-1">제한 없음</option>
              <option v-for="n in PREDICT_CHOICES" :key="n" :value="n">{{ n.toLocaleString() }}</option>
            </select>
          </label>
          <label v-if="provider === 'ollama'" class="cm-opt">
            <span>문맥 창 (num_ctx)</span>
            <select v-model.number="chatOptions.numCtx" @change="saveChatOptions">
              <option :value="0">모델 기본</option>
              <option v-for="n in CTX_CHOICES" :key="n" :value="n">{{ n.toLocaleString() }}</option>
            </select>
          </label>
          <label class="cm-opt cm-opt-range">
            <span>온도 {{ chatOptions.temperature.toFixed(1) }}</span>
            <input type="range" v-motif-range min="0" max="2" step="0.1" v-model.number="chatOptions.temperature" aria-describedby="chat-temperature-help" @change="saveChatOptions" />
          </label>
          <span v-if="provider === 'ollama'" class="cm-opt-hint">답이 중간에 끊기면 답변 최대 토큰과 문맥 창을 확인하세요. 문맥 창이 클수록 VRAM을 더 사용합니다.</span>
        </div>
        <p id="chat-temperature-help" class="cm-settings-hint">온도는 표현의 다양성입니다. 낮을수록 보수적이고 반복 가능한 답, 높을수록 다양한 답을 만듭니다. 태그·사실 설명은 낮게, 아이디어 탐색은 높게 조절하세요. 정확도를 보장하는 설정은 아닙니다.</p>
        <div class="cm-model-info" aria-live="polite">
          <div class="cm-model-info-title"><strong>선택 모델의 실제 지원 범위</strong><button type="button" :disabled="modelInfoLoading || !model" @click="requestModelInfo">다시 확인</button></div>
          <span v-if="modelInfoLoading">모델 정보를 확인하는 중…</span>
          <span v-else-if="modelInfoError">{{ modelInfoError }} — 추론 설정은 모델 기본값으로 전달합니다.</span>
          <template v-else-if="modelInfo">
            <span>{{ modelInfo.architecture || '구조 미제공' }} · {{ modelInfo.parameterSize || '크기 미제공' }} · {{ modelInfo.quantization || '양자화 미제공' }}</span>
            <span>MoE: {{ modelInfo.moe === true ? `확인됨 · 전문가 ${modelInfo.experts}개` : modelInfo.moe === false ? '아님' : '메타데이터에 없어 확인 불가' }}<template v-if="modelInfo.activeExperts"> · 토큰당 활성 {{ modelInfo.activeExperts }}개</template></span>
            <span>이미지 이해: {{ modelInfo.vision === true ? '지원' : modelInfo.vision === false ? '미지원' : '확인 불가' }} · 추론: {{ modelInfo.thinkingMode === 'levels' ? '강도 선택 (OFF 불가)' : modelInfo.thinkingMode === 'boolean' ? '켜기/끄기 지원' : modelInfo.thinkingMode === 'none' ? '미지원' : '확인 불가' }}<template v-if="modelInfo.contextLength"> · 모델 최대 문맥 {{ modelInfo.contextLength.toLocaleString() }} 토큰</template></span>
          </template>
          <label v-if="modelInfo?.thinkingMode === 'levels'" class="cm-thinking-level">추론 강도 <select v-model="thinkingLevel" @change="saveThinkingLevel"><option value="low">낮음 · 빠르게</option><option value="medium">중간</option><option value="high">높음 · 깊게</option></select></label>
          <p v-if="provider === 'ollama'" class="cm-settings-hint">MoE는 모델 내부 구조입니다. 다른 구조를 쓰려면 모델을 변경하세요.</p>
        </div>
        <details class="cm-assist-link">
          <summary>Settings와 연동된 AI 어시스트 지침 편집 · 대화에는 적용 안 됨</summary>
          <AiAssistInstructionsSettings id-prefix="chat-ai-assist" />
        </details>
      </div>

      <div class="cm-scroll" ref="scrollRef" @scroll="onScroll" @wheel="onWheel">
        <div class="cm-col">
          <!-- 빈 상태 -->
          <div v-if="!active || !active.messages.length" class="cm-hero">
            <h3>무엇을 함께 만들어 볼까요?</h3>
            <div class="cm-hero-cards">
              <button v-for="card in HERO_CARDS" :key="card.mode" type="button" :aria-pressed="generationRequest.mode === card.mode"
                :disabled="!!busyId || !isModeAllowed(card.mode)"
                :title="!isModeAllowed(card.mode) && activeModelLock ? `${activeScopeMeta.shortLabel} 전용 프리셋에서는 사용할 수 없습니다` : undefined"
                @click="selectMode(card.mode)">
                <Icon :name="card.icon" size="23" />
                <strong>{{ card.label }}</strong><span>{{ card.hint }}</span>
              </button>
            </div>
            <div class="cm-tagger-pills" role="group" aria-label="프롬프트 추출 방식 빠른 선택">
              <button v-for="t in CHAT_TAGGERS" :key="t.id" type="button" :aria-pressed="generationRequest.mode === 'extract_prompt' && selectedTagger === t.id"
                :disabled="!!busyId || !isModeAllowed('extract_prompt')"
                @click="selectTagger(t.id)">{{ t.label }}</button>
            </div>
          </div>

          <!-- 메시지 — 말풍선이 아니라 한 열. GemmaStudio 와 같은 이유: 긴 답이 읽힌다. -->
          <article v-for="m in active?.messages || []" :key="m.id" class="msg" :class="[m.role, { pending: m.pending, error: !!m.error }]">
            <div class="msg-avatar" aria-hidden="true">{{ m.role === 'user' ? '나' : 'AI' }}</div>
            <div class="msg-body">
              <div class="msg-role">{{ m.role === 'user' ? '나' : (m.model || model || 'AI') }}<span v-if="m.evalCount" class="msg-meta"> · {{ m.evalCount.toLocaleString() }} 토큰<template v-if="m.durationMs"> · {{ (m.durationMs / 1000).toFixed(1) }}초</template></span></div>
              <div v-if="m.images?.length" class="msg-images">
                <img v-for="(src, i) in m.images" :key="i" :src="imageSrc(src)" alt="첨부 이미지" @load="onMediaLoad" />
              </div>
              <details v-if="m.thinking" class="msg-think" :open="!!m.pending">
                <summary><Icon name="bulb" size="12" /> {{ m.pending && !m.content ? '생각하는 중…' : `생각 (${m.thinking.length}자)` }}</summary>
                <pre>{{ m.thinking }}</pre>
              </details>
              <ChatExtractionCard v-if="m.role === 'assistant' && (m.generation?.kind === 'extract_prompt' || m.generationRequest?.mode === 'extract_prompt' || m.extractions?.length)"
                :message="m" :elapsed="session.elapsedSeconds(m)" :busy="!!busyId" @cancel="stop" @copy="copyText"
                @generate="session.generateFromExtraction(m, $event)"
                @send-to-t2i="(idx, mode) => session.sendExtractionToT2i(m, idx, mode)" />
              <pre v-else-if="m.role === 'assistant' && m.structured" class="msg-content msg-json">{{ m.content }}</pre>
              <div v-else-if="m.role === 'assistant'" class="msg-content md" v-html="markdownOf(m)"></div>
              <div v-else class="msg-content plain">{{ m.content }}</div>
              <div v-if="m.generation && m.generation.kind !== 'extract_prompt' && m.pending" class="msg-generation" role="status" aria-live="polite">
                <strong>{{ m.generation.kind === 'video' ? '영상 생성' : '이미지 생성' }}</strong>
                <span>{{ m.generation.message || '생성 중' }}</span>
                <small>경과 {{ session.elapsedSeconds(m) }}초</small>
                <progress v-if="m.generation.progress !== undefined" max="100" :value="m.generation.progress"></progress>
              </div>
              <div v-if="m.artifacts?.length" class="msg-artifacts">
                <figure v-for="a in m.artifacts" :key="a.path">
                  <video v-if="a.kind === 'video'" :src="mediaUrl(a.path)" controls preload="metadata" @loadedmetadata="onMediaLoad"></video>
                  <audio v-else-if="a.kind === 'audio'" :src="mediaUrl(a.path)" controls preload="metadata"></audio>
                  <img v-else :src="mediaUrl(a.path)" alt="생성 결과" @load="onMediaLoad" />
                  <figcaption><span :title="a.path">{{ a.filename || '생성 결과' }}</span>
                    <button type="button" @click="copyText(a.path)">경로 복사</button>
                    <button v-if="a.kind === 'image'" type="button" @click="addImagePath(a.path); focusComposer()">참조로 사용</button>
                  </figcaption>
                </figure>
              </div>
              <div v-if="m.pending && !m.content && !m.thinking && !m.generation && m.generationRequest?.mode !== 'extract_prompt'" class="msg-thinking"><span></span><span></span><span></span></div>
              <div v-if="m.error" class="msg-error">{{ m.error }}</div>
              <div v-else-if="m.doneReason === 'length' && !m.pending" class="msg-cut">답변 최대 토큰에 걸려 잘렸습니다 — 톱니(설정)에서 늘릴 수 있습니다</div>
              <details v-if="!m.pending && m.role === 'assistant' && !m.extractions?.length && promptPreview(m)" class="msg-transfer">
                <summary>T2I 전송 내용 확인</summary>
                <template v-if="promptPreview(m)?.prompt">
                  <p><b>긍정</b> {{ promptPreview(m)?.prompt }}</p>
                  <p><b>부정</b> {{ promptPreview(m)?.negative || '기존 값 유지' }}</p>
                </template>
                <p v-else>prompt, tags 또는 caption이 없어 전송할 수 없습니다. 원문은 복사할 수 있습니다.</p>
              </details>
              <div class="msg-actions" v-if="!m.pending">
                <button type="button" title="복사" @click="copyText(m.content)"><Icon name="clipboard" size="13" /></button>
                <template v-if="m.role === 'assistant' && m.content.trim() && !m.extractions?.length && promptPreview(m)?.prompt !== ''">
                  <button type="button" class="msg-action-pill" title="이 답변으로 T2I 프롬프트 덮어쓰기" @click="session.sendPromptToT2i(m.content, '', 'overwrite')">T2I 덮어쓰기</button>
                  <button type="button" class="msg-action-pill" title="이 답변을 T2I 기존 프롬프트에 추가" @click="session.sendPromptToT2i(m.content, '', 'append')">T2I 추가</button>
                </template>
                <button v-if="m.role === 'assistant' && isLast(m)" type="button" title="같은 요청 · 현재 모델 설정으로 다시 생성" :disabled="!!busyId" @click="regenerate"><Icon name="refresh" size="13" /></button>
              </div>
            </div>
          </article>
        </div>
      </div>

      <!-- 컴포저 — 스크롤 영역 *아래*, 흐름 안에 둔다. 위에 띄우면 마지막 메시지가 그 뒤로 숨는다. -->
      <div class="cm-bottom" ref="bottomRef">
        <button v-if="!followBottom" class="cm-jump" type="button" @click="scrollToBottom(true)" title="맨 아래로"><Icon name="arrow-down" size="14" /></button>
         <div class="cm-composer" :class="{ drag: dragOver }">
         <div class="cmp-generation-options">
           <button
             type="button"
             role="switch"
             class="cmp-preset-toggle"
             :class="{ on: presetEnabled }"
             :aria-checked="presetEnabled"
             aria-label="대화 프리셋 사용"
             :disabled="!!busyId"
             :title="presetEnabled ? '프리셋 켜짐 — 클릭하면 프리셋을 끄고 일반 대화로 전환합니다' : '프리셋 꺼짐 — 일반 대화 중 (클릭하면 프리셋 다시 켜기)'"
             @click="togglePresetEnabled"
           >
             <Icon name="sparkles" size="12" />
             <span>{{ presetEnabled ? '프리셋 ON' : '프리셋 OFF · 일반 대화' }}</span>
           </button>
           <label v-if="presetEnabled" class="cmp-preset-scope">프리셋
             <select :value="activePresetScope" :disabled="!!busyId" aria-label="모델별 대화 프리셋" @change="onPresetScopeSelect">
               <option v-for="scope in CHAT_MODEL_PRESET_SCOPES" :key="scope.id" :value="scope.id">
                 {{ scope.label }}{{ hasCustomModelPreset(scope.id, modelPresets) ? ' · 설정됨' : '' }}
               </option>
             </select>
           </label>
           <label>요청 <select v-model="composerMode" :disabled="!!busyId" aria-label="채팅 또는 생성 모드">
             <option value="auto" :disabled="!isModeAllowed('auto')">자동</option>
             <option value="chat" :disabled="!isModeAllowed('chat')">대화만</option>
             <option value="image" :disabled="!isModeAllowed('image')">이미지 생성</option>
             <option value="video" :disabled="!isModeAllowed('video')">영상 · H3 기본 품질</option>
             <option value="extract_prompt" :disabled="!isModeAllowed('extract_prompt')">이미지 → 프롬프트</option>
           </select></label>
           <label v-if="(generationRequest.mode === 'auto' || generationRequest.mode === 'image') && (canUseCurrentImageFamily || availableImageFamilies.length)">이미지 모델
             <select v-model="generationRequest.family" :disabled="!!busyId" aria-label="이미지 생성 모델">
               <option v-if="canUseCurrentImageFamily" value="current">현재 선택 모델</option>
               <option v-for="f in availableImageFamilies" :key="f.id" :value="f.id">{{ f.label }}</option>
             </select>
           </label>
           <span v-if="activeModelLock" class="cmp-lock-badge" :title="`${activeScopeMeta.shortLabel} 프리셋이 켜져 있어 ${activeScopeMeta.shortLabel} 모델만 사용합니다`">
             <Icon name="lock" size="11" /> {{ activeScopeMeta.shortLabel }} 전용
           </span>
           <template v-if="generationRequest.mode === 'extract_prompt'">
             <label>추출 대상 <select v-model="generationRequest.family" :disabled="!!busyId" aria-label="프롬프트 추출 대상 모델">
               <option v-for="f in availableExtractionFamilies" :key="f.id" :value="f.id">{{ f.label }}</option>
             </select></label>
             <label>추출 방식 <select v-model="selectedTagger" :disabled="!!busyId" aria-label="프롬프트 추출 방식">
               <option v-for="t in CHAT_TAGGERS" :key="t.id" :value="t.id">{{ t.label }}</option>
             </select></label>
             <label v-if="selectedTagger !== 'vlm'">분석 <select v-model="generationRequest.extractMode" aria-label="태그 또는 태그와 이미지 분석" :disabled="!!busyId">
               <option value="fast">빠르게 · 태그</option><option value="detailed">자세히 · 태그와 이미지</option>
             </select></label>
           </template>
           <label v-if="generationRequest.mode === 'video'">길이
             <select v-model.number="generationRequest.duration" :disabled="!!busyId" aria-label="영상 길이">
               <option :value="3">3초</option><option :value="5">5초</option><option :value="10">10초</option>
             </select>
           </label>
           <label v-if="attachments.length && generationRequest.family === 'current' && ['auto', 'image'].includes(generationRequest.mode)">변화량
             <input v-model.number="generationRequest.denoise" type="number" min="0.01" max="1" step="0.05" :disabled="!!busyId" aria-label="이미지 편집 변화량" />
           </label>
           <small v-if="generationRequest.mode === 'extract_prompt'">{{ selectedTagger === 'vlm' ? '선택한 비전 모델이 이미지를 직접 보고 프롬프트를 작성합니다.' : generationRequest.extractMode === 'detailed' ? '선택한 비전 모델이 이미지와 추출한 태그를 함께 읽습니다.' : '이미지마다 태그를 추출한 뒤 선택한 대화 모델이 프롬프트를 작성합니다.' }}</small>
           <small v-else-if="!presetEnabled && generationRequest.mode === 'chat'">프리셋 꺼짐 — 지침 없이 일반 대화로 응답합니다.</small>
           <small v-else-if="activeModelLock">{{ activeScopeMeta.shortLabel }} 프리셋 적용 중 — {{ activeScopeMeta.shortLabel }} 모델만 사용합니다.</small>
           <small v-else-if="structuredEnabled">JSON 스키마를 대화와 이미지 인식 응답에 적용합니다.</small>
         </div>
        <div v-if="attachments.length" class="cmp-attach">
          <div v-for="(a, i) in attachments" :key="i" class="cmp-thumb">
            <img :src="imageSrc(a)" :alt="`첨부 이미지 ${i + 1}`" />
            <button type="button" :aria-label="`이미지 ${i + 1} 첨부 제거`" title="첨부 제거" @click="attachments.splice(i, 1)"><Icon name="close" size="11" /></button>
          </div>
        </div>
        <textarea ref="composerRef" v-model="draft" class="cmp-input" rows="1" spellcheck="false"
          :placeholder="composerPlaceholder" aria-label="대화 입력"
          @keydown="onComposerKey" @input="autoGrow" @paste="pasteImages"></textarea>
        <div class="cmp-bar">
          <input ref="fileInput" type="file" accept="image/*" multiple hidden @change="chooseFiles" />
          <button type="button" class="cmp-attach-button" :disabled="attachments.length + preparingImages >= MAX_CHAT_IMAGES" @click="fileInput?.click()"><Icon name="image" size="14" /> 이미지 첨부 {{ attachments.length }}/{{ MAX_CHAT_IMAGES }}</button>
          <span class="cmp-hint">{{ preparingImages ? '이미지 준비 중…' : '파일 끌어 놓기 · 붙여넣기' }}</span>
          <span class="cmp-spacer"></span>
          <button v-if="modelInfo?.thinkingMode === 'boolean'" type="button" class="cmp-think" :class="{ on: deepThink }" @click="toggleThink"
            :title="deepThink ? '깊은 추론 켜짐 — 답하기 전에 생각합니다 (느리고, 생각이 접힌 블록으로 보입니다)' : '깊은 추론 꺼짐 — 바로 답합니다 (빠름)'">
            <Icon name="bulb" size="13" /> 깊은 추론
          </button>
          <span v-else-if="modelInfo?.thinkingMode === 'levels'" class="cmp-think" title="대화 설정에서 강도를 선택합니다. 이 모델은 추론을 끌 수 없습니다.">추론 {{ thinkingLevel === 'low' ? '낮음' : thinkingLevel === 'high' ? '높음' : '중간' }}</span>
          <button v-if="busyId" type="button" class="cmp-send stop" title="중지 (Esc)" @click="stop"><Icon name="stop" size="14" /></button>
          <button v-else type="button" class="cmp-send" title="보내기 (Enter)" :disabled="!canSend" @click="send"><Icon name="arrow-up" size="15" /></button>
        </div>
        </div>
      </div>
    </section>
    <dialog ref="confirmRef" class="cm-confirm" aria-labelledby="chat-confirm-title" aria-describedby="chat-confirm-description" @cancel.prevent="dismissConfirmation">
      <form @submit.prevent="confirmDeletion">
        <h3 id="chat-confirm-title">{{ confirmation?.kind === 'clear' ? '대화 내용 비우기' : '대화 삭제' }}</h3>
        <p id="chat-confirm-description">“{{ confirmation?.title || '새 대화' }}”{{ confirmation?.kind === 'clear' ? '의 메시지를 모두 비울까요?' : '를 삭제할까요?' }} 이 작업은 되돌릴 수 없습니다.</p>
        <div><button ref="confirmCancelRef" type="button" @click="dismissConfirmation">취소</button><button type="submit" class="danger">{{ confirmation?.kind === 'clear' ? '모두 비우기' : '삭제' }}</button></div>
      </form>
    </dialog>
  </div>
</template>

<script setup lang="ts">
import { vMotifRange } from '../theme/controls/motifRange'
/** 대화 탭과 도크는 세션·공급자·생성 옵션을 공유하고, 각 입력창은 자신의 초안과 첨부를 관리한다. */
import { computed, nextTick, onActivated, onDeactivated, onMounted, onUnmounted, ref, watch } from 'vue'
import { onBackendEvent } from '../bridge.js'
import { requestAction } from '../stores/widgetStore.js'
import { vHostDialog } from '../utils/hostDialogs'
import { mediaUrl } from '../utils/media.js'
import { createMarkdownMemo } from '../utils/chatMarkdown'
import { copyTextToClipboard } from '../utils/clipboard'
import {
  CHAT_MODEL_PRESET_SCOPES, CHAT_PROVIDERS, CHAT_SYSTEM_PRESETS, CHAT_TAGGERS,
  hasCustomModelPreset, modelPresetPrompt, normalizePresetScope, presetScopeMeta,
  providerInfo as getProviderInfo, selectSystemPreset,
  type ChatPresetScope, type ChatTagger,
} from '../utils/chatSettings'
import { artifactMarkdown, canSendChatInput, MAX_CHAT_IMAGES, type GenerationRequest } from '../utils/chatGeneration'
import { droppedImagePaths } from '../utils/dropPaths'
import { appModalStack } from '../utils/modalStack'
import { useModalLayer } from '../composables/useModalLayer'
import { useChatImages } from '../composables/useChatImages'
import ChatExtractionCard from '../components/ChatExtractionCard.vue'
import CustomSelect from '../components/CustomSelect.vue'
import AiAssistInstructionsSettings from '../components/AiAssistInstructionsSettings.vue'
import InstructionPresets from '../components/InstructionPresets.vue'
import { PROMPT_JSON_SCHEMA, chatPromptFields } from '../utils/chatStructuredOutput'
import { isImeComposing } from '../utils/imeComposition'
import { CTX_CHOICES, PREDICT_CHOICES, useChatPreferences } from '../composables/useChatPreferences'
import { useChatSession, type ChatMessage, type ChatThread } from '../composables/useChatSession'
import type { ActionName, AiAssistInstructions, InstructionPreset } from '../types/bridge'

const HERO_CARDS = [
  { mode: 'image', label: '이미지 만들기', icon: 'image', hint: '장면을 묘사하거나 참조 이미지를 첨부하세요.' },
  { mode: 'video', label: '영상 만들기', icon: 'video', hint: 'H3로 장면과 움직임을 영상에 담으세요.' },
  { mode: 'extract_prompt', label: '이미지 → 프롬프트', icon: 'tag', hint: '이미지에서 모델에 맞는 프롬프트를 추출하세요.' },
] as const

// ── 공유 상태 — 설정 · 대화 목록 (도크 대화 패널과 같은 것) ──
const {
  generationRequest, composerMode, selectedTagger, models, provider, model, url, modelsError, modelsLoading,
  structuredEnabled, schemaText, schemaAutosave, schemaSaveError, schemaSaveStatus, schemaError,
  systemPrompt, personalSystemPrompt, presetEnabled, activePresetScope, modelPresets,
  activeModelLock, isModeAllowed, availableImageFamilies, availableExtractionFamilies,
  canUseCurrentImageFamily, togglePresetEnabled, selectPresetScope, setModelPresetPrompt, resetModelPresetPrompt,
  modelInfo, modelInfoError, modelInfoLoading,
  thinkingLevel, chatOptions, deepThink,
  markPreferencesEdited, saveThinkingLevel, saveChatOptions, toggleThink, saveModel, saveSystemPrompt,
  schemaProblem, saveStructured, savePreferences, changeProvider, saveConnection,
  defaultTagger, saveDefaultTagger, isCloudProvider, canManageKeys, keyConfigured, keyMasked, keyPending,
  keyError, saveApiKey, deleteApiKey,
  requestModelInfo, requestModels,
} = useChatPreferences()
const session = useChatSession()
const { activeId, busyId, active, sortedThreads, stop, flushSave } = session

// ── 이 화면의 상태 ──
const search = ref('')
const draft = ref('')
const { attachments, preparingImages, addImageFiles, addImagePath, pasteImages, clearImages } = useChatImages()
const fileInput = ref<HTMLInputElement | null>(null)
const keyInput = ref<HTMLInputElement | null>(null)
const providerInfo = computed(() => getProviderInfo(provider.value))
const keySource = ref<'vault' | 'env' | 'none'>('none')
const keyStatusText = computed(() => {
  if (!canManageKeys) return '데스크톱 앱에서 키를 관리할 수 있습니다.'
  if (keyPending.value) return '처리 중…'
  if (keySource.value === 'env') return '환경변수 (ENV) 키 사용 중'
  if (keyConfigured.value) return '보안 저장소 (Vault) 키 저장됨'
  return '저장된 키 없음'
})
interface ChatConnTestResult {
  ok: boolean
  provider: string
  model: string
  latencyMs: number
  modelCount: number
  message: string
  error: string
}
const connTesting = ref(false)
const connTestResult = ref<ChatConnTestResult | null>(null)
let connTestReqId = ''
let connTestTimer: ReturnType<typeof setTimeout> | null = null

function testChatConnection() {
  if (connTesting.value || busyId.value) return
  connTestReqId = `chat-conn-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
  const reqId = connTestReqId
  connTesting.value = true
  connTestResult.value = null
  if (connTestTimer) clearTimeout(connTestTimer)
  connTestTimer = setTimeout(() => {
    if (connTestReqId !== reqId) return
    connTesting.value = false
    connTestResult.value = {
      ok: false,
      provider: provider.value,
      model: model.value,
      latencyMs: 0,
      modelCount: 0,
      message: '',
      error: '연결 테스트 응답 시간이 초과되었습니다.',
    }
  }, 16000)
  requestAction('chat_test_connection' as ActionName, {
    id: reqId,
    provider: provider.value,
    url: url.value,
    model: model.value,
  })
}

watch([provider, url], () => {
  connTestResult.value = null
  if (connTestTimer) { clearTimeout(connTestTimer); connTestTimer = null }
  connTesting.value = false
  connTestReqId = ''
})
watch(provider, () => { keySource.value = 'none' })
watch(keyConfigured, configured => {
  if (!configured) keySource.value = 'none'
  else if (keySource.value === 'none') keySource.value = 'vault'
})

const offProviderStatus = onBackendEvent('chatProviderStatus', (raw: string) => {
  try {
    const ev = JSON.parse(raw)
    if (!ev || typeof ev !== 'object') return
    if (ev.kind === 'connection_test') {
      if (!connTestReqId || ev.id !== connTestReqId) return
      if (connTestTimer) { clearTimeout(connTestTimer); connTestTimer = null }
      connTestReqId = ''
      connTesting.value = false
      connTestResult.value = {
        ok: ev.ok === true,
        provider: String(ev.provider || provider.value),
        model: String(ev.model || model.value),
        latencyMs: Number(ev.latencyMs) || 0,
        modelCount: Number(ev.modelCount) || 0,
        message: String(ev.message || ''),
        error: String(ev.error || '연결에 실패했습니다.'),
      }
      if (connTestResult.value.ok) requestModels()
      return
    }
    if (ev.ok && ev.provider === provider.value) {
      const src = ev.source
      keySource.value = src === 'vault' || src === 'env' || src === 'none'
        ? src
        : (ev.configured ? 'vault' : 'none')
    }
  } catch {}
})

interface CapabilityBadge {
  id: string
  label: string
  tone: 'cloud' | 'local' | 'vision' | 'thinking' | 'json' | 'json-on'
  title: string
}
function inferCloudThinking(prov: string, modelName: string): boolean {
  const low = (modelName || '').trim().toLowerCase()
  if (prov === 'gemini') {
    if (!low) return true
    return low.includes('thinking') || /^gemini-(?:2\.5|[3-9](?:\.\d+)?)(?:[-.]|$)/.test(low)
  }
  if (prov === 'openai') return /^o[134](?:$|-)/.test(low) || /^gpt-[5-9](?:[.-]|$)/.test(low)
  if (prov === 'anthropic') return !low || /claude-(?:sonnet|opus|haiku)-4|claude-3-7/.test(low)
  return false
}
const capabilityBadges = computed<CapabilityBadge[]>(() => {
  const badges: CapabilityBadge[] = []
  const info = modelInfo.value
  const cloud = providerInfo.value.cloud
  badges.push({
    id: 'locality',
    label: cloud ? '클라우드' : '로컬',
    tone: cloud ? 'cloud' : 'local',
    title: cloud ? '클라우드 API 공급자 (로컬 GPU 미사용)' : '로컬 LLM 서버',
  })
  const hasVision = info ? info.vision === true : cloud
  if (hasVision) {
    badges.push({
      id: 'vision',
      label: '비전',
      tone: 'vision',
      title: '이미지 첨부 및 시각 이해 지원',
    })
  }
  const hasThinking = info
    ? (info.thinkingMode === 'boolean' || info.thinkingMode === 'levels' || !!info.capabilities?.includes('thinking'))
    : (cloud && inferCloudThinking(provider.value, model.value))
  if (hasThinking) {
    badges.push({
      id: 'thinking',
      label: '사고',
      tone: 'thinking',
      title: info?.thinkingMode === 'levels' ? '단계별 추론 지원' : '깊은 추론(사고) 지원',
    })
  }
  const hasStructured = info?.capabilities?.includes('structured')
  if (model.value || cloud || structuredEnabled.value) {
    badges.push({
      id: 'json',
      label: structuredEnabled.value ? 'JSON 켬' : hasStructured ? 'JSON 지원' : 'JSON 미확인',
      tone: structuredEnabled.value ? 'json-on' : 'json',
      title: (structuredEnabled.value ? '구조화된 출력 사용 중 · ' : '')
        + (hasStructured ? '모델에서 JSON 스키마 지원 확인' : '모델 지원 여부 미확인'),
    })
  }
  return badges
})
const topModelOptions = computed<string[]>(() => {
  const list = [...models.value]
  const current = (model.value || '').trim()
  if (current && !list.includes(current)) list.unshift(current)
  return list
})
function onTopModelSelect() {
  markPreferencesEdited()
  saveModel()
}
const schemaExamplePending = ref(false)
const systemPreset = ref('')
const editingPresetScope = ref<ChatPresetScope>(activePresetScope.value)
watch(activePresetScope, next => {
  if (!showSystem.value) editingPresetScope.value = next
})
const activeScopeMeta = computed(() => presetScopeMeta(activePresetScope.value))
const editingScopeMeta = computed(() => presetScopeMeta(editingPresetScope.value))
const editorPromptLabel = computed(() => editingPresetScope.value === 'default'
  ? '지침 — 공통 (기본) · 모든 대화의 맨 앞에 붙습니다'
  : `지침 — ${editingScopeMeta.value.shortLabel} 전용 프리셋 · 적용 시 ${editingScopeMeta.value.shortLabel} 모델만 사용`)
const editorSystemPrompt = computed({
  get: () => editingPresetScope.value === 'default'
    ? systemPrompt.value
    : modelPresetPrompt(editingPresetScope.value, systemPrompt.value, modelPresets.value),
  set: (value: string) => {
    if (editingPresetScope.value === 'default') {
      systemPrompt.value = value
    } else {
      modelPresets.value = { ...modelPresets.value, [editingPresetScope.value]: value }
    }
  },
})
const customSystemPresets = ref<InstructionPreset[]>([])
const chatPresetsRef = ref<{ refresh: () => Promise<void>; busy: boolean } | null>(null)
const selectedCustomPresetId = computed(() => systemPreset.value.startsWith('custom:') ? systemPreset.value.slice(7) : '')
const showSystem = ref(false)
const showThreads = ref(false)
const confirmation = ref<{ kind: 'clear' | 'delete'; id: string; title: string } | null>(null)
const confirmRef = ref<HTMLDialogElement | null>(null)
const confirmCancelRef = ref<HTMLButtonElement | null>(null)
let confirmationFocus: HTMLElement | null = null
const dragOver = ref(false)
const followBottom = ref(true)
const renaming = ref(false)
const renameDraft = ref('')
let renameTargetId = ''
const renameRef = ref<HTMLInputElement | null>(null)
const composerRef = ref<HTMLTextAreaElement | null>(null)
const scrollRef = ref<HTMLElement | null>(null)
const bottomRef = ref<HTMLElement | null>(null)
useModalLayer({ isOpen: () => !!confirmation.value, close: dismissConfirmation })

function submitKey() {
  const input = keyInput.value
  if (!input?.value.trim()) return
  const value = input.value.trim()
  input.value = ''
  saveApiKey(value)
}
function removeKey() {
  if (keyInput.value) keyInput.value.value = ''
  deleteApiKey()
}
function selectMode(mode: GenerationRequest['mode']) {
  composerMode.value = mode
  focusComposer()
}
function selectTagger(tagger: ChatTagger) {
  selectMode('extract_prompt')
  selectedTagger.value = tagger
}
const composerPlaceholder = computed(() => ({
  auto: '질문하거나 생성할 장면을 입력하세요',
  chat: '대화 모델에 보낼 메시지를 입력하세요',
  image: '어떤 이미지를 만들까요?',
  video: '장면과 카메라의 움직임을 묘사하세요',
  extract_prompt: '이미지를 첨부하세요. 강조할 부분이 있다면 함께 적어 주세요.',
})[composerMode.value])

const visibleThreads = computed(() => {
  const q = search.value.trim().toLowerCase()
  const list = sortedThreads.value
  return q ? list.filter((t) => (t.title || '').toLowerCase().includes(q)) : list
})
const canSend = computed(() => !!active.value && !busyId.value && !preparingImages.value &&
  canSendChatInput(composerMode.value, draft.value, attachments.value.length))

// 답의 마크다운은 메시지별로 캐시한다 — 스트리밍 중 40ms 패킷마다 화면이 다시 그려져도
// 바뀐(스트리밍 중인) 답만 다시 렌더한다. HTML 은 여전히 renderMarkdown 만 만든다.
const markdownOf = createMarkdownMemo()
const promptPreviews = new WeakMap<ChatMessage, { content: string; fields: ReturnType<typeof chatPromptFields> }>()
function promptPreview(message: ChatMessage) {
  const cached = promptPreviews.get(message)
  if (cached?.content === message.content) return cached.fields
  const fields = chatPromptFields(message.content)
  promptPreviews.set(message, { content: message.content, fields })
  return fields
}
let chatVisible = true

// 대화 목록이 알려 주는 화면 일 — 스크롤 따라가기 · 저절로 열린 빈 대화의 입력칸 포커스
const offActivity = session.onChatActivity((kind) => {
  if (!chatVisible) return
  if (kind === 'thread-opened') focusComposer()
  else if (kind === 'asked') { followBottom.value = true; nextTick(() => scrollToBottom(false)) }
  else if (followBottom.value) nextTick(() => scrollToBottom(false))
})

// ── 대화 목록 ──
function newThread() {
  session.newThread()
  focusComposer()
}
function deleteThread(id: string) {
  const t = session.threads.value.find((x) => x.id === id)
  if (t) openConfirmation('delete', t)
}
function clearMessages() {
  if (active.value) openConfirmation('clear', active.value)
}
function openConfirmation(kind: 'clear' | 'delete', thread: ChatThread) {
  confirmationFocus = document.activeElement as HTMLElement | null
  confirmation.value = { kind, id: thread.id, title: thread.title }
  nextTick(() => { if (confirmation.value) { confirmRef.value?.showModal(); confirmCancelRef.value?.focus() } })
}
function dismissConfirmation() {
  confirmRef.value?.close()
  confirmation.value = null
  nextTick(() => {
    if (!chatVisible || appModalStack.isAnyOpen()) return
    if (confirmationFocus?.isConnected) confirmationFocus.focus(); else focusComposer()
  })
}
function confirmDeletion() {
  const action = confirmation.value
  if (!action) return
  if (action.kind === 'clear') session.clearThread(action.id)
  else session.removeThread(action.id)
  dismissConfirmation()
}
function exportMarkdown() {
  const t = active.value
  if (!t || !t.messages.length) return
  const title = t.title || '새 대화'
  const parts = [`# ${title}`, '', `_${new Date(t.createdAt).toLocaleString()} · ${t.model || model.value || ''}_`, '']
  for (const m of t.messages) {
    if (m.pending) continue   // 아직 흐르는 답은 반쪽이다
    parts.push(`## ${m.role === 'user' ? '나' : (m.model || 'AI')}`, '')
    if (m.images?.length) parts.push(`(이미지 ${m.images.length}장 첨부)`, '')
    parts.push(m.content || '', '')
    if (m.artifacts?.length) parts.push(...m.artifacts.map(artifactMarkdown), '')
  }
  requestAction('chat_export', { title, markdown: parts.join('\n') })
}
function startRename() {
  if (!active.value) return
  renameTargetId = active.value.id
  renameDraft.value = active.value.title || ''
  renaming.value = true
  nextTick(() => renameRef.value?.select())
}
function onRenameEnter(e: KeyboardEvent) {
  if (isImeComposing(e)) return
  finishRename()
}
function finishRename() {
  if (!renaming.value) return
  renaming.value = false
  const thread = session.threads.value.find(t => t.id === renameTargetId)
  if (thread) { thread.title = renameDraft.value.trim().slice(0, 80); thread.updatedAt = Date.now() }
}

// ── 보내기 ──
function send() {
  if (!canSend.value || !active.value) return
  if (!checkSchema()) return
  if (!session.sendMessage(active.value, draft.value.trim(), attachments.value, generationRequest.value)) return
  draft.value = ''
  clearImages()
  nextTick(autoGrow)   // v-model 이 DOM 을 비운 *뒤에* 재야 컴포저가 한 줄로 돌아온다
}
function regenerate() {
  session.regenerate(checkSchema)
}
function isLast(m: ChatMessage) {
  const msgs = active.value?.messages || []
  return msgs[msgs.length - 1] === m
}

function chooseFiles(e: Event) {
  const input = e.target as HTMLInputElement
  const files = Array.from(input.files || [])
  input.value = ''
  void addImageFiles(files)
}
const TEXT_EXT = /\.(txt|md|json|ya?ml|toml|csv|py|js|ts|vue|html?|css|xml|ini|cfg|log|sh|ps1|bat)$/i
async function addTextFile(file: File) {
  // 텍스트·코드는 본문에 펜스로 넣는다 — 모델이 파일을 "읽는" 가장 확실한 길
  const text = (await file.text()).slice(0, 100_000)
  const lang = (file.name.match(/\.(\w+)$/)?.[1] || '').toLowerCase()
  draft.value = (draft.value ? draft.value + '\n\n' : '') + `파일 \`${file.name}\`:\n\`\`\`${lang}\n${text}\n\`\`\`\n`
  nextTick(autoGrow)
}
async function onDrop(e: DragEvent) {
  dragOver.value = false
  const files = [...(e.dataTransfer?.files || [])]
  if (files.length) {
    const images = files.filter(f => f.type.startsWith('image/') || /\.(?:png|jpe?g|webp|bmp|gif|avif|tiff?)$/i.test(f.name))
    void addImageFiles(images)
    for (const file of files.filter(f => !images.includes(f) && (f.type.startsWith('text/') || TEXT_EXT.test(f.name))).slice(0, 8)) {
      try { await addTextFile(file) }
      catch { requestAction('show_toast', { type: 'error', msg: '첨부할 텍스트 파일을 읽지 못했습니다.' }) }
    }
    return
  }
  // 히스토리·갤러리 카드는 경로 텍스트로 온다 — Python 이 파일을 읽어 base64 로 넣는다
  for (const path of droppedImagePaths(e.dataTransfer).paths) addImagePath(path)
}
function imageSrc(v: string) { return v.startsWith('data:') ? v : mediaUrl(v) }

// ── 입력 ──
function onComposerKey(e: KeyboardEvent) {
  if (e.key === 'Enter' && !e.shiftKey && !isImeComposing(e)) { e.preventDefault(); send() }
  else if (e.key === 'Escape' && busyId.value) { e.preventDefault(); stop() }
}
function autoGrow() {
  const el = composerRef.value
  if (!el) return
  el.style.height = 'auto'
  el.style.height = Math.min(el.scrollHeight, 180) + 'px'
}
function focusComposer() { nextTick(() => { if (chatVisible && !appModalStack.isAnyOpen()) composerRef.value?.focus() }) }
function onGlobalKey(e: KeyboardEvent) {
  if (!chatVisible || e.defaultPrevented || isImeComposing(e) || appModalStack.isAnyOpen()) return
  if (e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey && e.key.toLowerCase() === 'n') { e.preventDefault(); newThread() }
}

// ── 스크롤 ──
let _settleUntil = 0   // 부드러운 점프 중에는 중간 scroll 이벤트가 followBottom 을 끄지 않게
function onScroll() {
  const el = scrollRef.value
  if (!el || performance.now() < _settleUntil) return
  followBottom.value = el.scrollHeight - el.scrollTop - el.clientHeight < 80
}
function onWheel(e: WheelEvent) {
  // 스트리밍 중 위로 굴리면 즉시 놓아준다 — scroll 이벤트보다 먼저 토큰이 와서 도로 끌려가지 않게
  if (e.deltaY < 0) followBottom.value = false
}
function onMediaLoad() {
  // 이미지가 늦게 떠서 내용이 자라면 맨 아래를 지킨다
  if (followBottom.value) scrollToBottom(false)
}
function scrollToBottom(smooth: boolean) {
  const el = scrollRef.value
  if (!chatVisible || !el) return
  if (smooth) _settleUntil = performance.now() + 700
  el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' })
  followBottom.value = true
}
watch(activeId, () => {
  finishRename()
  followBottom.value = true
  nextTick(() => scrollToBottom(false))
}, { flush: 'sync' })
// 스크롤 영역이 줄어들면(컴포저가 자람 · 설정 패널 열림 · 창 세로 축소) 맨 아래를 보고 있었으면 계속 맨 아래.
// 위에서 줄어들 땐 scrollTop 이 그대로라 scroll 이벤트도 안 오므로, 스크롤 영역 자체를 관찰해야 한다.
let _bottomObserver: ResizeObserver | null = null
onMounted(() => {
  if (typeof ResizeObserver === 'undefined' || !bottomRef.value) return
  _bottomObserver = new ResizeObserver(() => { if (followBottom.value) scrollToBottom(false) })
  _bottomObserver.observe(bottomRef.value)
  if (scrollRef.value) _bottomObserver.observe(scrollRef.value)
})
onUnmounted(() => { _bottomObserver?.disconnect(); _bottomObserver = null })

// ── 설정 화면 — 지침 프리셋 · 스키마 예제 (값 자체는 useChatPreferences) ──
function selectEditingPresetScope(scope: ChatPresetScope) {
  editingPresetScope.value = normalizePresetScope(scope)
  systemPreset.value = ''
}
function onPresetScopeSelect(e: Event) {
  const next = normalizePresetScope((e.target as HTMLSelectElement).value)
  selectPresetScope(next)
  editingPresetScope.value = next
}
function saveEditorSystemPrompt() {
  if (editingPresetScope.value === 'default') saveSystemPrompt()
  else setModelPresetPrompt(editingPresetScope.value, editorSystemPrompt.value)
}
function resetEditingModelPreset() {
  if (editingPresetScope.value !== 'default') {
    resetModelPresetPrompt(editingPresetScope.value)
    systemPreset.value = ''
  }
}
function applySystemPreset() {
  if (selectedCustomPresetId.value) {
    const preset = customSystemPresets.value.find(item => item.id === selectedCustomPresetId.value)
    if (preset && typeof preset.instructions === 'string') {
      setModelPresetPrompt(editingPresetScope.value, preset.instructions)
    }
    return
  }
  if (editingPresetScope.value !== 'default') {
    const builtIn = CHAT_SYSTEM_PRESETS.find(item => item.id === systemPreset.value)
    if (builtIn) setModelPresetPrompt(editingPresetScope.value, builtIn.prompt)
    return
  }
  const selected = selectSystemPreset(systemPreset.value, systemPrompt.value, personalSystemPrompt.value)
  systemPrompt.value = selected.prompt
  personalSystemPrompt.value = selected.personal
  if (selected.personal !== null) localStorage.setItem('chatPersonalSystemPrompt', selected.personal)
  localStorage.setItem('chatSystemPrompt', selected.prompt)
  savePreferences()
}
function updateChatPresets(presets: InstructionPreset[]) {
  customSystemPresets.value = presets
  if (selectedCustomPresetId.value && !presets.some(item => item.id === selectedCustomPresetId.value)) systemPreset.value = ''
}
function selectCustomPreset(id: string) {
  if (id) systemPreset.value = `custom:${id}`
  else if (selectedCustomPresetId.value) systemPreset.value = ''
}
function checkSchema(request: GenerationRequest = generationRequest.value) {
  const problem = schemaProblem(request)
  if (!problem) return true
  showSystem.value = true
  requestAction('show_toast', { type: 'error', msg: problem })
  return false
}
function applySchemaPreset(value: string | AiAssistInstructions) {
  if (typeof value === 'string' && !busyId.value) { schemaText.value = value; schemaExamplePending.value = false }
}
function useSchemaExample() { schemaText.value = PROMPT_JSON_SCHEMA; schemaExamplePending.value = false }
async function copyText(text: string) {
  const ok = await copyTextToClipboard(text)
  requestAction('show_toast', { type: ok ? 'success' : 'error',
    msg: ok ? '복사됨' : '복사하지 못했습니다. 내용을 선택하고 Ctrl+C를 눌러 주세요.' })
}

function activateShortcuts() {
  chatVisible = true
  window.addEventListener('keydown', onGlobalKey)
}
function deactivateShortcuts() {
  chatVisible = false
  showThreads.value = false
  window.removeEventListener('keydown', onGlobalKey)
  if (keyInput.value) keyInput.value.value = ''
  if (confirmation.value) dismissConfirmation()
}
onMounted(activateShortcuts)
onActivated(() => {
  activateShortcuts()
  requestModels()
  if (followBottom.value) nextTick(() => scrollToBottom(false))
  focusComposer()
})
onDeactivated(deactivateShortcuts)
onDeactivated(schemaAutosave.flush)
onDeactivated(flushSave)   // keep-alive 탭 전환 — 대기 중인 대화 저장을 미루지 않는다
onUnmounted(() => {
  offActivity()
  offProviderStatus()
  if (connTestTimer) { clearTimeout(connTestTimer); connTestTimer = null }
  deactivateShortcuts()
  // 대기 중인 대화 저장 · 스키마 저장 flush 와 백엔드 구독 해제는 공유 상태가 마지막 사용자와 함께 한다
  // (도크 대화 패널이 아직 쓰고 있으면 살아서 계속 저장한다)
})
</script>

<style scoped>
.chat-view { height: 100%; display: flex; position: relative; background: var(--bg-primary); overflow: hidden; }
.cm-provider-row { display: flex; flex-wrap: wrap; align-items: end; gap: 8px; }
.cm-provider-row label, .cm-provider-row .cm-model-field { display: flex; flex: 1 1 180px; min-width: 0; flex-direction: column; gap: 4px; }
.cm-provider-row .cm-model-field { flex: 1 1 220px; }
.cm-provider-row .cm-field-label { font-size: var(--fs-label); color: var(--text-muted); }
.cm-provider-row input, .cm-provider-row select { min-width: 0; width: 100%; box-sizing: border-box; }
.cm-provider-row input, .cm-provider-row select, .cm-provider-row > button, .cm-structured button { padding: 7px 9px; color: var(--text-primary); background: var(--bg-input); border: 1px solid var(--border); border-radius: var(--radius-base); font: inherit; font-size: 12px; }
.cm-provider-row > button, .cm-structured button { background: var(--bg-button); cursor: pointer; transition: background 140ms ease, border-color 140ms ease; }
.cm-provider-row > button:hover:not(:disabled), .cm-structured button:hover:not(:disabled) { background: var(--bg-button-hover); border-color: var(--edge); }
.cm-key-row { padding: 8px 0; }
.cm-key-row span { align-self: center; font-size: var(--fs-label); color: var(--text-secondary); }
.cm-key-row .cm-schema-error { color: var(--state-alert-fg); }
.cm-default-tagger { display: flex; align-items: center; gap: 8px; white-space: nowrap; flex-wrap: nowrap; }
.cm-default-tagger select { width: auto; flex-shrink: 0; padding: 4px 6px; color: var(--text-primary); background: var(--bg-input); border: 1px solid var(--border); border-radius: var(--radius-base); }
.cm-provider-badge { width: 135px; max-width: 135px; min-width: 0; flex: 0 1 135px; text-overflow: ellipsis; padding: 4px 6px; border: 1px solid var(--border); border-radius: var(--radius-pill); color: var(--text-primary); background: var(--bg-input); font: inherit; font-size: var(--fs-meta); cursor: pointer; }
.cm-structured, .cm-assist-link { border-top: 1px solid var(--border); padding: 10px 0; min-width: 0; color: var(--text-primary); }
.cm-structured summary, .cm-assist-link summary { cursor: pointer; font-size: 12px; line-height: 1.7; }
.cm-schema-toggle { display: flex; align-items: center; gap: 8px; margin: 12px 0; }
.cm-system #chat-json-schema, .msg-json { font-family: ui-monospace, Consolas, monospace; tab-size: 2; }
.cm-schema-error { color: var(--state-alert-fg); font-size: 12px; overflow-wrap: anywhere; }
.cm-system :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.msg-json { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; padding: 12px; border: 1px solid var(--border); border-radius: 8px; background: var(--bg-input); }
.cm-tool.cm-mobile-threads, .cm-thread-backdrop { display: none; }

/* ── 대화 목록 ── */
.chat-threads { width: 268px; flex-shrink: 0; display: flex; flex-direction: column; border-right: 1px solid var(--border); background: var(--bg-secondary); }
.ct-head { padding: 12px 12px 8px; display: flex; flex-direction: column; gap: 8px; }
.ct-new { height: 36px; display: flex; align-items: center; justify-content: center; gap: 6px; border-radius: var(--radius-base); border: 1px solid transparent; background: var(--accent-fill); color: var(--on-accent); font-size: var(--fs-body); font-weight: var(--fw-bold); cursor: pointer; box-shadow: 0 2px 10px var(--accent-dim); transition: background 140ms ease, transform 120ms ease; }
.ct-new:hover { background: var(--accent-fill-hover); }
.ct-search { display: flex; align-items: center; gap: 6px; height: 30px; padding: 0 10px; border-radius: var(--radius-base); background: var(--bg-input); border: 1px solid var(--border); color: var(--text-muted); }
.ct-search input { flex: 1; min-width: 0; background: transparent; border: 0; outline: 0; color: var(--text-primary); font-size: var(--fs-meta); }
.ct-list { flex: 1; min-height: 0; overflow-y: auto; padding: 0 8px 8px; display: flex; flex-direction: column; gap: 2px; }
.ct-empty { padding: 18px 8px; color: var(--text-muted); font-size: var(--fs-meta); text-align: center; }
.ct-row { position: relative; flex-shrink: 0; }
.ct-item { position: relative; display: flex; align-items: center; gap: 8px; height: 32px; width: 100%; padding: 0 30px 0 8px; border: 0; border-radius: var(--radius-base); background: transparent; color: var(--text-secondary); font-size: var(--fs-body); text-align: left; cursor: pointer; }
.ct-item:hover { background: var(--bg-button); color: var(--text-primary); }
.ct-item.on { background: var(--accent-dim); color: var(--text-primary); }
.ct-title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ct-del { position: absolute; right: 4px; top: 6px; display: flex; opacity: 0; width: 20px; height: 20px; align-items: center; justify-content: center; border: 0; background: transparent; border-radius: 4px; color: var(--text-muted); cursor: pointer; }
.ct-row:hover .ct-del, .ct-row:focus-within .ct-del { opacity: 1; }
.ct-del:hover { background: color-mix(in srgb, var(--state-alert-fg) 14%, transparent); color: var(--state-alert-fg); }
.ct-foot { padding: 10px 12px 12px; border-top: 1px solid var(--border); display: flex; flex-direction: column; gap: 6px; }
.ct-foot-label { font-size: var(--fs-label); font-weight: var(--fw-medium); color: var(--text-muted); }
.ct-foot-model { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--fs-meta); color: var(--text-primary); }
.ct-foot-none { font-size: var(--fs-label); color: var(--text-muted); }

/* ── 대화 본문 ── */
.chat-main { flex: 1; min-width: 0; display: flex; flex-direction: column; position: relative; container-type: inline-size; }
/* 오른쪽 여백은 알림 종 자리다 (style.css --notif-gutter) */
.cm-head { height: 52px; flex-shrink: 0; display: flex; align-items: center; gap: 12px; padding: 0 var(--notif-gutter) 0 20px; border-bottom: 1px solid var(--border); }
.cm-title-wrap { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.cm-title { margin: 0; font-size: 14px; font-weight: var(--fw-bold); color: var(--text-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; cursor: text; }
.cm-rename { font: inherit; font-size: 14px; font-weight: var(--fw-bold); color: var(--text-primary); background: var(--bg-input); border: 1px solid var(--accent); border-radius: 4px; padding: 2px 6px; outline: 0; }
.cm-sub-row { display: flex; align-items: center; gap: 8px; min-width: 0; }
.cm-sub { font-size: var(--fs-label); color: var(--text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cm-cap-badges { display: inline-flex; align-items: center; gap: 4px; flex-shrink: 0; }
.cm-cap-badge { display: inline-flex; align-items: center; height: 18px; padding: 0 6px; border-radius: var(--radius-pill); border: 1px solid var(--border); background: var(--bg-button); color: var(--text-secondary); font-size: var(--fs-label); font-weight: var(--fw-medium); line-height: 1; white-space: nowrap; }
.cm-cap-badge.cloud { color: var(--state-info-fg); border-color: color-mix(in srgb, var(--state-info-fg) 42%, var(--border)); background: color-mix(in srgb, var(--state-info-fg) 12%, transparent); }
.cm-cap-badge.local { color: var(--state-ok-fg); border-color: color-mix(in srgb, var(--state-ok-fg) 42%, var(--border)); background: color-mix(in srgb, var(--state-ok-fg) 12%, transparent); }
.cm-cap-badge.vision { color: var(--accent); border-color: color-mix(in srgb, var(--accent) 42%, var(--border)); background: var(--accent-dim); }
.cm-cap-badge.thinking { color: var(--state-warn-fg); border-color: color-mix(in srgb, var(--state-warn-fg) 42%, var(--border)); background: color-mix(in srgb, var(--state-warn-fg) 12%, transparent); }
.cm-cap-badge.json-on { color: var(--on-accent); border-color: var(--accent); background: var(--accent-fill); font-weight: var(--fw-bold); }
.cm-conn-test-btn { border-color: var(--accent); color: var(--accent); font-weight: var(--fw-medium); }
.cm-conn-pill { display: flex; align-items: center; gap: 8px; padding: 6px 10px; border-radius: var(--radius-base); border: 1px solid var(--border); background: var(--bg-input); font-size: var(--fs-label); color: var(--text-secondary); }
.cm-conn-pill.ok { border-color: color-mix(in srgb, var(--state-ok-fg) 45%, var(--border)); background: color-mix(in srgb, var(--state-ok-fg) 10%, var(--bg-input)); color: var(--state-ok-fg); }
.cm-conn-pill.fail { border-color: color-mix(in srgb, var(--state-alert-fg) 45%, var(--border)); background: color-mix(in srgb, var(--state-alert-fg) 10%, var(--bg-input)); color: var(--state-alert-fg); }
.cm-conn-dot { width: 7px; height: 7px; border-radius: 50%; flex-shrink: 0; background: currentColor; }
.cm-conn-msg { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.cm-conn-latency { flex-shrink: 0; padding: 1px 7px; border-radius: var(--radius-pill); border: 1px solid var(--border); background: var(--bg-button); color: var(--text-secondary); font-family: ui-monospace, Consolas, monospace; font-weight: var(--fw-bold); }
.cm-tools { display: flex; align-items: center; gap: 6px; min-width: 0; flex: 0 1 auto; }
.cm-status { display: flex; align-items: center; gap: 6px; height: 24px; padding: 0 10px; border-radius: var(--radius-pill); background: var(--bg-button); color: var(--text-secondary); font-size: var(--fs-label); white-space: nowrap; flex-shrink: 0; }
.cm-status .dot { width: 7px; height: 7px; flex-shrink: 0; border-radius: 50%; background: var(--state-ok-fg); }
.cm-status.busy .dot { background: var(--accent); animation: chat-pulse 1s ease-in-out infinite; }
.cm-status.off .dot { background: var(--state-alert-fg); }
@keyframes chat-pulse { 50% { opacity: .35; } }
.cm-tool { flex: 0 0 28px; width: 28px; height: 28px; display: flex; align-items: center; justify-content: center; border: 1px solid var(--border); border-radius: var(--radius-base); background: var(--bg-button); color: var(--text-secondary); cursor: pointer; }
.cm-tool:hover { color: var(--text-primary); border-color: var(--text-muted); }
.cm-tool.on { color: var(--accent); border-color: var(--accent); }
.cm-tool:disabled { opacity: .35; cursor: default; }
.cm-system { padding: 10px 20px; border-bottom: 1px solid var(--border); background: var(--bg-secondary); display: flex; flex-direction: column; gap: 6px; max-height: 45%; min-height: 0; overflow-y: auto; flex-shrink: 1; }
.cm-system > * { flex-shrink: 0; }
.cm-system label { font-size: var(--fs-label); font-weight: var(--fw-medium); color: var(--text-muted); }
.cm-opts { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 14px; padding-top: 2px; }
.cm-opt { display: flex; flex-direction: column; gap: 4px; font-size: var(--fs-label); color: var(--text-muted); }
.cm-opt select { height: 28px; padding: 0 8px; border-radius: var(--radius-base); border: 1px solid var(--border); background: var(--bg-input); color: var(--text-primary); font: inherit; font-size: var(--fs-meta); outline: 0; }
.cm-opt-range input { width: 140px; accent-color: var(--accent); }
.cm-opt-hint { flex-basis: 100%; font-size: var(--fs-label); color: var(--text-muted); }
.cm-settings-hint { margin: 3px 0; color: var(--text-secondary); font-size: var(--fs-label); line-height: 1.6; }
.cm-preset-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.cm-preset-switch { display: inline-flex; align-items: center; gap: 6px; height: 26px; padding: 0 10px; border-radius: var(--radius-pill); border: 1px solid var(--border-strong); background: var(--bg-button); color: var(--text-secondary); font: inherit; font-size: var(--fs-label); font-weight: var(--fw-medium); white-space: nowrap; cursor: pointer; transition: background 140ms ease, border-color 140ms ease, color 140ms ease; }
.cm-preset-switch:hover:not(:disabled) { border-color: var(--accent); color: var(--text-primary); }
.cm-preset-switch.on { border-color: var(--accent); background: var(--accent-dim); color: var(--accent); font-weight: var(--fw-bold); }
.cm-switch-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--text-muted); flex-shrink: 0; }
.cm-preset-switch.on .cm-switch-dot { background: var(--accent); }
.cm-scope-tabs { display: flex; align-items: center; flex-wrap: wrap; gap: 5px; }
.cm-scope-tab { display: inline-flex; align-items: center; gap: 5px; height: 26px; padding: 0 10px; border-radius: var(--radius-pill); border: 1px solid var(--border); background: var(--bg-input); color: var(--text-secondary); font: inherit; font-size: var(--fs-label); white-space: nowrap; cursor: pointer; transition: background 140ms ease, border-color 140ms ease, color 140ms ease; }
.cm-scope-tab:hover { border-color: var(--edge); color: var(--text-primary); }
.cm-scope-tab.editing { border-color: var(--accent); background: var(--accent-dim); color: var(--text-primary); font-weight: var(--fw-bold); }
.cm-scope-tab.applied:not(.editing) { border-color: color-mix(in srgb, var(--accent) 55%, var(--border)); color: var(--accent); }
.cm-scope-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--accent); flex-shrink: 0; }
.cm-scope-action { height: 26px; padding: 0 9px; border-radius: var(--radius-base); border: 1px solid var(--border-strong); background: var(--bg-button); color: var(--text-primary); font: inherit; font-size: var(--fs-label); white-space: nowrap; cursor: pointer; }
.cm-scope-action:hover:not(:disabled) { border-color: var(--accent); color: var(--accent); }
.cm-system textarea.dimmed { opacity: 0.6; }
.cm-preset-row { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.cm-preset-row small { color: var(--text-muted); font-size: var(--fs-label); }
.cm-preset-row select, .cm-thinking-level select { max-width: 100%; height: 28px; padding: 0 8px; color: var(--text-primary); background: var(--bg-input); border: 1px solid var(--border); border-radius: var(--radius-base); font: inherit; }
.cm-preset-row button, .cm-model-info button { padding: 5px 10px; color: var(--text-primary); background: var(--bg-button); border: 1px solid var(--border-strong); border-radius: var(--radius-base); font-size: var(--fs-label); cursor: pointer; }
.cm-preset-row button:first-of-type { background: var(--accent-dim); border-color: var(--accent); color: var(--accent); font-weight: var(--fw-bold); }
.cm-preset-row button:first-of-type:hover:not(:disabled) { background: var(--accent-fill); color: var(--on-accent); }
.cm-model-info { display: flex; flex-direction: column; gap: 5px; padding-top: 8px; border-top: 1px solid var(--border); color: var(--text-secondary); font-size: var(--fs-label); }
.cm-model-info-title { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.cm-thinking-level { display: flex; align-items: center; gap: 8px; }
.cm-confirm { width: min(420px, calc(100vw - 32px)); margin: auto; max-height: calc(100dvh - 32px); overflow: auto; padding: 22px; box-sizing: border-box; color: var(--text-primary); background: var(--bg-secondary); border: 1px solid var(--border); border-radius: var(--radius-card); box-shadow: 0 16px 60px rgba(0,0,0,.3); }
.cm-confirm::backdrop { background: rgba(0,0,0,.45); }
.cm-confirm h3 { margin: 0 0 12px; font-size: 17px; }
.cm-confirm p { margin: 0 0 20px; line-height: 1.6; overflow-wrap: anywhere; }
.cm-confirm form > div { display: flex; justify-content: flex-end; gap: 8px; }
.cm-confirm button { padding: 8px 16px; background: var(--bg-button); color: var(--text-primary); border: 1px solid var(--border); border-radius: var(--radius-base); font: inherit; cursor: pointer; }
.cm-confirm .danger { color: var(--state-alert-fg); }
.cm-confirm button:focus-visible, .ct-del:focus-visible, .cm-system select:focus-visible, .cm-system textarea:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
@media (hover: none) { .ct-del { opacity: 1; } }
.msg-meta { font-weight: normal; }
.msg-cut { font-size: var(--fs-meta); color: var(--state-alert-fg); }
.cm-system textarea { width: 100%; resize: vertical; padding: 8px 10px; border-radius: var(--radius-base); border: 1px solid var(--border); background: var(--bg-input); color: var(--text-primary); font: inherit; font-size: var(--fs-meta); line-height: 1.5; outline: 0; user-select: text; }

.cm-scroll { flex: 1; min-height: 0; overflow-y: auto; padding: 20px 20px 24px; }
.cm-col { width: min(790px, 100%); margin: 0 auto; display: flex; flex-direction: column; gap: 22px; }

.cm-hero { width: 100%; max-width: 710px; margin: clamp(12px, 7vh, 68px) auto 0; display: grid; gap: 18px; }
.cm-hero h3 { margin: 0 0 6px; font-size: clamp(21px, 2.4vw, 32px); line-height: 1.3; font-weight: var(--fw-bold); color: var(--text-primary); letter-spacing: -.045em; }
.cm-hero-cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 146px), 1fr)); gap: 10px; }
.cm-hero-cards button { display: grid; align-content: start; justify-items: start; gap: 7px; text-align: left; padding: 18px 15px; background: var(--bg-card); color: var(--text-primary); border: 1px solid var(--border-strong); border-radius: var(--radius-card); font: inherit; cursor: pointer; transition: border-color 150ms ease, transform 140ms ease, box-shadow 160ms ease; }
.cm-hero-cards button:hover { transform: translateY(-2px); box-shadow: 0 6px 18px var(--accent-dim); }
.cm-hero-cards .icon { box-sizing: content-box; margin-bottom: 6px; color: var(--accent); background: var(--accent-dim); padding: 7px; border-radius: 9px; display: inline-flex; }
.cm-hero-cards button:nth-child(2) .icon { color: var(--state-info-fg); background: color-mix(in srgb, var(--state-info-fg) 16%, transparent); }
.cm-hero-cards button:nth-child(3) .icon { color: var(--state-ok-fg); background: color-mix(in srgb, var(--state-ok-fg) 16%, transparent); }
.cm-hero-cards strong { font-size: 15px; }
.cm-hero-cards span { color: var(--text-secondary); font-size: var(--fs-meta); line-height: 1.5; }
.cm-tagger-pills { display: flex; flex-wrap: wrap; gap: 6px; }
.cm-tagger-pills button, .cmp-attach-button { display: inline-flex; align-items: center; gap: 5px; padding: 6px 11px; border-radius: var(--radius-pill); border: 1px solid var(--border-strong); color: var(--text-secondary); background: var(--bg-card); font: inherit; font-size: var(--fs-meta); cursor: pointer; transition: background 140ms ease, border-color 140ms ease, color 140ms ease; }
.cm-hero button:hover, .cmp-attach-button:hover { border-color: var(--accent); color: var(--text-primary); }
.cm-hero-cards button[aria-pressed="true"] { border-color: var(--accent); background: var(--accent-dim); box-shadow: 0 0 0 1px var(--accent), 0 6px 18px var(--accent-dim); }
.cm-tagger-pills button[aria-pressed="true"] { background: var(--accent-fill); border-color: transparent; color: var(--on-accent); font-weight: var(--fw-bold); box-shadow: 0 2px 10px var(--accent-dim); }
.cmp-attach-button:disabled, .cm-hero button:disabled { opacity: .5; cursor: default; }
.cm-hero button:focus-visible, .cmp-attach-button:focus-visible, .cm-provider-badge:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }

.msg { display: grid; grid-template-columns: 30px minmax(0, 1fr); gap: 12px; }
.msg-avatar { width: 30px; height: 30px; display: flex; align-items: center; justify-content: center; border-radius: 8px; font-size: 11px; font-weight: var(--fw-bold); background: var(--bg-button); color: var(--text-secondary); }
.msg.assistant .msg-avatar { background: var(--accent-fill); color: var(--on-accent); }
.msg-body { min-width: 0; display: flex; flex-direction: column; gap: 6px; position: relative; }
.msg-role { font-size: var(--fs-label); font-weight: var(--fw-medium); color: var(--text-muted); }
.msg-images { display: flex; flex-wrap: wrap; gap: 6px; }
.msg-images img { max-width: 220px; max-height: 220px; border-radius: 8px; border: 1px solid var(--border); object-fit: cover; }
.msg-content { color: var(--text-primary); font-size: var(--fs-body); line-height: 1.65; user-select: text; }
.msg-content.plain { white-space: pre-wrap; word-break: break-word; }
.msg-error { font-size: var(--fs-meta); color: var(--state-alert-fg); }
.msg-thinking { display: flex; gap: 4px; padding: 4px 0; }
.msg-thinking span { width: 6px; height: 6px; border-radius: 50%; background: var(--text-muted); animation: chat-dots 1.2s ease-in-out infinite; }
.msg-thinking span:nth-child(2) { animation-delay: .2s; } .msg-thinking span:nth-child(3) { animation-delay: .4s; }
@keyframes chat-dots { 0%, 80%, 100% { opacity: .25; transform: translateY(0); } 40% { opacity: 1; transform: translateY(-3px); } }
.msg-transfer { font-size: var(--fs-meta); color: var(--text-secondary); margin: 6px 0; }
.msg-transfer summary { cursor: pointer; }
.msg-transfer p { white-space: pre-wrap; overflow-wrap: anywhere; margin: 6px 0; }
.msg-transfer b { margin-right: 6px; color: var(--text-primary); }
.msg-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 4px; opacity: 0; transition: opacity .15s; }
.msg:hover .msg-actions, .msg:focus-within .msg-actions { opacity: 1; }
@media (hover: none) { .msg-actions { opacity: 1; } }
.msg-actions button { width: 24px; height: 24px; display: flex; align-items: center; justify-content: center; border: 1px solid var(--border); border-radius: 4px; background: var(--bg-button); color: var(--text-muted); cursor: pointer; }
.msg-actions button.msg-action-pill { width: auto; padding: 0 7px; font-size: var(--fs-label); color: var(--text-secondary); }
.msg-actions button:hover { color: var(--text-primary); border-color: var(--text-muted); }

/* 마크다운 — v-html 로 들어오는 태그들 (chatMarkdown.ts 가 만드는 것만) */
.md :deep(p) { margin: 0 0 8px; }
.md :deep(p:last-child) { margin-bottom: 0; }
.md :deep(h1), .md :deep(h2), .md :deep(h3) { margin: 10px 0 6px; font-weight: var(--fw-bold); color: var(--text-primary); }
.md :deep(h1) { font-size: 16px; } .md :deep(h2) { font-size: 15px; } .md :deep(h3) { font-size: 14px; }
.md :deep(ul), .md :deep(ol) { margin: 0 0 8px; padding-left: 22px; }
.md :deep(li) { margin: 2px 0; }
.md :deep(blockquote) { margin: 0 0 8px; padding: 4px 12px; border-left: 3px solid var(--accent); color: var(--text-secondary); }
.md :deep(hr) { border: 0; border-top: 1px solid var(--border); margin: 10px 0; }
.md :deep(code) { padding: 1px 5px; border-radius: 4px; background: var(--bg-input); font-family: Consolas, 'JetBrains Mono', monospace; font-size: 12px; }
.md :deep(pre) { position: relative; margin: 0 0 8px; padding: 10px 12px; border-radius: 8px; background: var(--bg-input); border: 1px solid var(--border); overflow-x: auto; }
.md :deep(pre code) { padding: 0; background: transparent; white-space: pre; }
.md :deep(pre[data-lang]:not([data-lang=""]))::before { content: attr(data-lang); position: absolute; top: 6px; right: 10px; font-size: var(--fs-label); color: var(--text-muted); }
.md :deep(a) { color: var(--accent); text-decoration: underline; }
.md :deep(strong) { font-weight: var(--fw-bold); }

.cm-jump { position: absolute; right: 24px; top: -40px; width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 50%; border: 1px solid var(--border); background: var(--bg-card); color: var(--text-secondary); cursor: pointer; box-shadow: 0 4px 14px rgba(0,0,0,.3); }
.cm-jump:hover { color: var(--accent); border-color: var(--accent); }

/* ── 컴포저 — 스크롤 영역 아래, 흐름 안의 카드 (메시지와 우하단 대기열 핀을 가리지 않는다) ── */
.cm-bottom { position: relative; flex-shrink: 0; display: flex; justify-content: center; padding: 6px 20px 54px; }
.cm-composer { position: relative; width: min(790px, 100%); display: flex; flex-direction: column; gap: 6px; padding: 10px 12px 8px; border-radius: 14px; background: var(--bg-card); border: 1px solid var(--border-strong); box-shadow: 0 8px 28px rgba(0,0,0,.22); }
.cm-composer.drag { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-dim); }
.cmp-attach { display: flex; flex-wrap: wrap; gap: 6px; }
.cmp-thumb { position: relative; width: 56px; height: 56px; }
.cmp-thumb img { width: 100%; height: 100%; object-fit: cover; border-radius: 6px; border: 1px solid var(--border); }
.cmp-thumb button { position: absolute; top: -6px; right: -6px; width: 18px; height: 18px; display: flex; align-items: center; justify-content: center; border-radius: 50%; border: 1px solid var(--border-strong); background: var(--bg-card); color: var(--text-secondary); cursor: pointer; }
.cmp-input { width: 100%; min-height: 40px; max-height: 180px; resize: none; padding: 8px 4px; background: transparent; border: 0; outline: 0; color: var(--text-primary); font: inherit; font-size: var(--fs-body); line-height: 1.5; user-select: text; }
.cmp-bar { display: flex; align-items: center; gap: 8px; }
.cmp-hint { display: flex; align-items: center; gap: 5px; color: var(--text-muted); font-size: var(--fs-label); }
.cmp-spacer { flex: 1; }
.cmp-think { display: flex; align-items: center; gap: 5px; height: 28px; padding: 0 10px; border-radius: var(--radius-pill); border: 1px solid var(--border); background: transparent; color: var(--text-muted); font-size: var(--fs-label); cursor: pointer; }
.cmp-think:hover { color: var(--text-primary); border-color: var(--text-muted); }
.cmp-think.on { color: var(--accent); border-color: var(--accent); background: var(--accent-dim); }
.msg-think { border: 1px solid var(--border); border-radius: 8px; background: var(--bg-secondary); font-size: var(--fs-meta); }
.msg-think summary { display: flex; align-items: center; gap: 6px; padding: 6px 10px; color: var(--text-muted); cursor: pointer; user-select: none; list-style: none; }
.msg-think summary::-webkit-details-marker { display: none; }
.msg-think[open] summary { border-bottom: 1px solid var(--border); }
.msg-think pre { margin: 0; padding: 8px 10px; max-height: 220px; overflow: auto; white-space: pre-wrap; word-break: break-word; color: var(--text-secondary); font: inherit; font-size: var(--fs-meta); line-height: 1.5; user-select: text; }
.cmp-send { width: 34px; height: 34px; display: flex; align-items: center; justify-content: center; border-radius: 50%; border: 0; background: var(--accent-fill); color: var(--on-accent); cursor: pointer; }
.cmp-send:disabled { opacity: .3; cursor: default; }
.cmp-send.stop { background: var(--state-alert); color: white; }
.cmp-generation-options { display: flex; flex-wrap: wrap; gap: 6px 10px; align-items: center; }
.cmp-preset-toggle { display: inline-flex; align-items: center; gap: 5px; min-height: 27px; padding: 0 10px; border-radius: var(--radius-pill); border: 1px solid var(--border-strong); background: var(--bg-input); color: var(--text-muted); font: inherit; font-size: var(--fs-label); font-weight: var(--fw-medium); white-space: nowrap; cursor: pointer; transition: background 140ms ease, border-color 140ms ease, color 140ms ease; }
.cmp-preset-toggle:hover:not(:disabled) { border-color: var(--accent); color: var(--text-primary); }
.cmp-preset-toggle.on { border-color: var(--accent); background: var(--accent-dim); color: var(--accent); font-weight: var(--fw-bold); }
.cmp-preset-toggle:disabled { opacity: 0.45; cursor: default; }
.cmp-lock-badge { display: inline-flex; align-items: center; gap: 4px; min-height: 24px; padding: 0 8px; border-radius: var(--radius-pill); border: 1px solid color-mix(in srgb, var(--accent) 45%, var(--border)); background: var(--accent-dim); color: var(--accent); font-size: var(--fs-label); font-weight: var(--fw-medium); white-space: nowrap; }
.cmp-generation-options label { display: flex; align-items: center; gap: 6px; color: var(--text-muted); font-size: var(--fs-label); white-space: nowrap; }
.cmp-generation-options select, .cmp-generation-options input { max-width: 230px; min-height: 27px; border: 1px solid var(--border); border-radius: 5px; background: var(--bg-input); color: var(--text-primary); font: inherit; }
.cmp-generation-options input { width: 64px; }
.cmp-generation-options small { flex-basis: 100%; color: var(--text-muted); font-size: var(--fs-label); }
.msg-generation { display: flex; flex-direction: column; gap: 6px; padding: 12px; border: 1px solid var(--border); border-radius: 8px; background: var(--bg-secondary); font-size: var(--fs-meta); color: var(--text-secondary); }
.msg-generation progress { width: 100%; height: 6px; accent-color: var(--accent); }
.msg-artifacts { display: flex; flex-wrap: wrap; gap: 10px; }
.msg-artifacts figure { margin: 0; max-width: 100%; min-width: 0; }
.msg-artifacts img, .msg-artifacts video { display: block; max-width: 100%; max-height: 560px; object-fit: contain; border-radius: 8px; }
.msg-artifacts figcaption { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; padding: 6px 0; color: var(--text-muted); font-size: var(--fs-label); }
.msg-artifacts figcaption span { max-width: 280px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.msg-artifacts button { background: var(--bg-button); border: 1px solid var(--border); border-radius: 4px; padding: 3px 7px; color: var(--text-secondary); cursor: pointer; }

@media (max-width: 1100px) {
  .chat-threads { width: 220px; }
}
@media (max-width: 760px) {
  .chat-threads { display: none; }
  .chat-threads.mobile-open { display: flex; position: absolute; inset: 0 auto 0 0; z-index: 5; width: min(280px, 85%); }
  .cm-thread-backdrop { display: block; position: absolute; inset: 0; z-index: 4; border: 0; background: rgb(0 0 0 / .35); }
  .cm-tool.cm-mobile-threads { display: flex; width: 40px; flex-basis: 40px; }
  .cm-head { padding: 0 var(--notif-gutter) 0 10px; gap: 8px; }
  .cm-status, .cmp-hint { display: none; }
  .cm-scroll { padding: 14px 10px; }
  .cm-bottom { padding: 6px 8px 50px; }
  .cm-composer { padding: 8px; }
  .cmp-generation-options { gap: 5px 8px; }
  .cmp-generation-options select { max-width: 185px; }
  .msg { grid-template-columns: 24px minmax(0, 1fr); gap: 8px; }
  .msg-avatar { width: 24px; height: 24px; }
}
@container (max-width: 540px) {
  .cm-head { gap: 6px; }
  .cm-status, .cmp-hint { display: none; }
  .cm-provider-badge { max-width: 95px; flex-basis: 95px; }
}
@container (max-width: 430px) {
  .cm-hero { margin-top: 6px; gap: 12px; }
  .cm-hero-cards { grid-template-columns: 1fr; gap: 6px; }
  .cm-hero-cards button { grid-template-columns: 26px 1fr; column-gap: 10px; row-gap: 2px; padding: 10px 12px; }
  .cm-hero-cards .icon { grid-row: span 2; align-self: center; margin: 0; }
  .cm-tools { gap: 3px; }
  .cm-head { min-height: 52px; height: auto; padding-block: 6px; flex-wrap: wrap; }
  .cm-title-wrap { min-width: 72px; }
  .cm-tools { margin-left: auto; }
  .cmp-bar { flex-wrap: wrap; gap: 4px; }
}
</style>
