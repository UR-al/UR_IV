<template>
  <div class="settings-workspace" @keydown.ctrl.f.prevent="focusSearch">
    <!-- Left: Sub-navigation -->
    <aside class="settings-nav">
      <div class="nav-header">설정</div>
      <div class="settings-search-wrap">
        <Icon name="search" size="13" class="search-icon" />
        <input ref="searchInputRef" v-model="settingsSearch" class="settings-search"
          placeholder="설정 검색 (Ctrl+F)" />
        <button v-if="settingsSearch" class="search-clear" @click="settingsSearch = ''" title="지우기" aria-label="검색어 지우기"><Icon name="close" size="12" /></button>
      </div>
      <div class="nav-list" role="tablist" aria-label="설정 카테고리">
        <button v-for="tab in filteredSubTabs" :key="tab.id"
          type="button" role="tab" :aria-selected="currentTab === tab.id"
          class="nav-item" :class="{ active: currentTab === tab.id }"
          @click="currentTab = tab.id"
        >
          <Icon :name="tab.icon" size="15" />
          <span class="label">{{ tab.label }}</span>
        </button>
      </div>
      <div v-if="settingMatches.length" class="settings-search-results" aria-label="하위 설정 검색 결과">
        <button v-for="entry in settingMatches" :key="entry.id" type="button" @click="revealSetting(entry, true)">
          <small>{{ subTabs.find(tab => tab.id === entry.tab)?.label }}</small>
          <span>{{ entry.title }}</span>
        </button>
      </div>
      <div v-if="settingsSearch && filteredSubTabs.length === 0" class="nav-empty">
        검색 결과 없음
      </div>
    </aside>

    <!-- Right: Content Area -->
    <main ref="settingsBodyRef" class="settings-body">
      <div class="settings-content">
        <header v-if="activeSubTab" class="settings-page-header">
          <span class="page-header-icon" aria-hidden="true">
            <Icon :name="activeSubTab.icon" size="18" />
          </span>
          <div class="page-header-copy">
            <h1>{{ activeSubTab.label }}</h1>
            <p>{{ activeSubTab.summary }}</p>
          </div>
        </header>

        <div v-if="currentTab === 'models'" data-settings-tab="models" class="section-fade">
          <ModelDownloadsSettings />
          <section class="glass-card mt-16">
            <h3>ComfyUI 모델 가속 · 정밀도 정책</h3>
            <div class="toggle-grid">
              <div class="toggle-row">
                <label for="workspace-attention">어텐션 모드</label>
                <select id="workspace-attention" class="policy-select" :value="acceleration.attention_mode"
                  @change="setAcceleration({ attention_mode: ($event.target as HTMLSelectElement).value === 'sage' ? 'sage' : 'sdpa' })">
                  <option value="sdpa">SDPA 무손실 (기본)</option>
                  <option value="sage">SageAttention (Opt-in, 품질 저하 주의)</option>
                </select>
              </div>
              <div class="toggle-row">
                <div class="def-field">
                  <label for="workspace-torch-compile">torch.compile 무손실 커널 퓨전</label>
                  <small class="hint-inline">수학적 손실 없이 연산 커널을 합쳐 가속합니다. 동적 해상도 모드는 해상도가 바뀌어도 리컴파일을 방지하며, Inductor 디스크 캐시를 자동 사용합니다.</small>
                </div>
                <select id="workspace-torch-compile" class="policy-select" :value="acceleration.torch_compile"
                  @change="setAcceleration({ torch_compile: normalizeTorchCompileMode(($event.target as HTMLSelectElement).value) })">
                  <option value="off">끔 (기본)</option>
                  <option value="inductor_dynamic">Inductor 동적 해상도 (권장 · 해상도 변경 지원)</option>
                  <option value="inductor_static">Inductor 고정 해상도 최대 속도 (Max-Autotune)</option>
                </select>
              </div>
              <div v-for="option in accelerationSwitches" :key="option.key" class="toggle-row">
                <span>{{ option.label }}</span>
                <ToggleSwitch :model-value="acceleration[option.key]" :aria-label="option.label"
                  @update:model-value="setAcceleration({ [option.key]: $event })" />
              </div>
              <div class="toggle-row">
                <span>앱 시작 시 모델 허브 먼저 열기</span>
                <ToggleSwitch :model-value="openHubOnStart" aria-label="앱 시작 시 모델 허브 먼저 열기"
                  @update:model-value="setOpenHubOnStart" />
              </div>
            </div>
          </section>
          <section class="glass-card mt-16">
            <h3>확장 노드 팩 (ur_iv_creator_pack)</h3>
            <div class="info-row">
              <span class="desc" role="status">{{ creatorPackMessage }}</span>
              <div class="info-row-actions">
                <button class="btn-pill compact" :disabled="creatorPackBusy" @click="requestCreatorPack(false)">상태 새로고침</button>
                <button v-if="!generationApiWebMode" class="btn-pill compact primary" data-setting-label :disabled="creatorPackBusy || !creatorPackCanSync"
                  @click="requestCreatorPack(true)">데스크톱 동기화</button>
              </div>
            </div>
          </section>
          <H3CacheSettings />
          <SpectrumSettings />
          <ComfyCompatibilitySettings @open-runtime="openComfyRecipeRuntime" />
          <section class="glass-card mt-16">
            <ComfyWorkflowControls />
          </section>
        </div>
        <!-- 1. General & Backend -->
        <div v-show="currentTab === 'general'" data-settings-tab="general" class="section-fade">
          <div class="glass-card">
            <label>시스템 상태</label>
            <div class="info-stack">
              <div class="info-row">
                <span class="desc">코어 버전</span>
                <span class="val-badge">{{ appUpdate.currentDisplay || '확인 중…' }}</span>
              </div>
              <div class="info-row">
                <span class="desc">API 오케스트레이터</span>
                <button class="btn-pill compact primary" :disabled="generationApiWebMode" @click="act('show_api_manager')">백엔드 관리</button>
              </div>
            </div>
          </div>
          <div class="glass-card mt-16">
            <label>미리보기</label>
            <div class="setting-select-row">
              <div class="def-field setting-select-copy">
                <span>히스토리 미리보기 품질</span>
                <small class="hint-inline">히스토리 카드에 쓰는 썸네일 해상도. 목록 전체를 미리 만들어 두므로 위아래로 넘겨도 로딩이 없습니다. 클수록 선명하지만 캐시가 커집니다.</small>
              </div>
              <div class="setting-select-control">
                <CustomSelect :model-value="previewThumbLabel" :options="previewThumbOptions"
                  @update:model-value="setPreviewThumbByLabel($event)" />
              </div>
            </div>
          </div>
          <div class="glass-card mt-16">
            <label>VRAM</label>
            <div class="toggle-grid">
              <div class="toggle-row">
                <span>생성 후 모델 언로드
                  <small class="hint-inline">메인 생성(T2I·I2I·XYZ·대기열·자동화)이 끝나면 Forge(unload-checkpoint) / ComfyUI(/free) 에 모델을 내리게 요청합니다. 연속 작업은 마지막 장 뒤에만 내립니다. Creator Studio 는 해당 없음. Forge 는 체크포인트만 내립니다 — sam-extra 가 쥔 모델(SAM3·Anima 3.8B 등)까지 비우려면 Forge 화면의 '모델 내리기' 버튼(sam-extra 0.34.0)을 쓰세요.</small>
                </span>
                <ToggleSwitch :model-value="unloadModelsAfterGen"
                  @update:model-value="unloadModelsAfterGen = $event; saveUnloadModelsAfterGen()" />
              </div>
              <div class="toggle-row">
                <span>ComfyUI SAM3 모델을 RAM 에 보관
                  <small class="hint-inline">SAM3 의 '사용 후 언로드' 뒤에도 모델(약 3.4GB)을 ComfyUI 의 CPU RAM 에 두었다가 다음 SAM3 작업 때 옮기기만 합니다(이미지마다 체크포인트를 다시 읽지 않음, 결과는 같음). 끄면 매번 다시 읽고 보관 중인 사본도 다음 SAM3 작업에서 해제합니다. '사용 후 언로드'를 끈 SAM3 는 VRAM 에 그대로 둡니다. 위의 '생성 후 모델 언로드'(/free)는 어느 쪽이든 보관본을 해제합니다. Forge 는 설정 › Forge 탭의 sam-extra 설정을 따릅니다(기본: Forge 설정 따름).</small>
                </span>
                <ToggleSwitch :model-value="comfySam3KeepInRam"
                  @update:model-value="comfySam3KeepInRam = $event; saveComfySam3KeepInRam()" />
              </div>
            </div>
          </div>
          <div class="glass-card mt-16">
            <label>저장</label>
            <div class="toggle-grid">
              <div class="toggle-row">
                <span>Forge 출력 폴더에도 저장
                  <small class="hint-inline">기본은 꺼짐 — 앱이 결과를 generated_images 에 저장하므로 Forge 가 자기 output 폴더에 같은 이미지를 한 번 더 저장하지 않게 합니다. 켜면 T2I·I2I·Inpaint·PNG Info 생성 결과를 Forge output 에도 남깁니다(채팅·손 재구성·후처리는 제외). ComfyUI 는 워크플로의 저장 노드를 따릅니다.</small>
                </span>
                <ToggleSwitch :model-value="forgeSaveOutputs"
                  @update:model-value="forgeSaveOutputs = $event; saveForgeSaveOutputs()" />
              </div>
            </div>
          </div>
        </div>

        <!-- 2. Application updates -->
        <div v-show="currentTab === 'updates'" data-settings-tab="updates" class="section-fade app-update-section">
          <div v-if="!appUpdate.available" class="hint-banner update-readonly">
            <strong>업데이트 연결 대기</strong>
            {{ appUpdate.statusMessage || '현재 실행 환경에서 업데이트 정보를 불러오지 못했습니다.' }}
          </div>

          <section class="glass-card app-update-card">
            <header class="app-update-header">
              <div>
                <div class="app-update-eyebrow">GitHub 릴리스</div>
                <h2>AI Studio Pro 업데이트</h2>
                <p>공식 <b>UR-al/UR_IV</b> 릴리스를 확인합니다.</p>
              </div>
              <span class="app-update-state" :class="appUpdateStatusClass">{{ appUpdateStatusLabel }}</span>
            </header>

            <div class="app-update-version-grid mt-16">
              <div class="app-update-version">
                <span>현재 앱</span>
                <strong>{{ appUpdate.currentDisplay || '—' }}</strong>
                <small>{{ appUpdate.mode === 'git' ? 'Git 소스 설치' : '일반 복사본' }}</small>
              </div>
              <div class="app-update-version">
                <span>최신 안정판</span>
                <strong>{{ appUpdate.latestVersion ? `v${appUpdate.latestVersion}` : '확인 전' }}</strong>
                <small>{{ appUpdatePublishedLabel }}</small>
              </div>
            </div>

            <div class="app-update-toggle mt-16">
              <div>
                <strong>시작 후 자동 확인</strong>
                <small>12시간 간격으로 확인하며 앱 시작을 막지 않습니다.</small>
              </div>
              <ToggleSwitch
                :model-value="appUpdate.autoCheck"
                :disabled="appUpdate.busy || !appUpdate.nativeOperations"
                @update:model-value="setAppUpdateAutoCheck"
              />
            </div>

            <div v-if="appUpdate.installReason" class="app-update-notice mt-12">
              {{ appUpdate.installReason }} 기존 파일과 설정은 자동으로 덮어쓰지 않습니다.
            </div>
            <div v-if="appUpdate.lastResult?.finishedAt" class="app-update-receipt mt-12" :class="{ failed: appUpdate.lastResult.ok === false }">
              <strong>{{ appUpdate.lastResult.ok ? '최근 업데이트 완료' : '최근 업데이트 실패' }}</strong>
              <span>{{ appUpdate.lastResult.message }}</span>
            </div>
            <div v-else-if="appUpdate.developmentBuild && !appUpdate.updateAvailable" class="app-update-notice development mt-12">
              현재 앱은 최신 공개 릴리스 이후의 개발 변경을 포함합니다.
            </div>

            <div class="app-update-actions mt-16">
              <button class="btn-pill" :disabled="appUpdate.busy || !appUpdate.nativeOperations" @click="checkAppUpdate">
                {{ appUpdate.busyAction === 'check' ? '확인 중…' : '업데이트 확인' }}
              </button>
              <button class="btn-pill primary" :disabled="appUpdate.busy || !appUpdate.canInstall" @click="installAppUpdate">
                {{ appUpdate.busyAction === 'install' ? '준비 중…' : '업데이트 후 재시작' }}
              </button>
              <button class="btn-pill" @click="openAppRelease">GitHub에서 보기</button>
              <button v-if="appUpdate.updateAvailable" class="btn-pill" :disabled="appUpdate.busy || !appUpdate.nativeOperations" @click="toggleSkipAppUpdate">
                {{ appUpdate.skipped ? '알림 다시 받기' : '이번 버전 알림 끄기' }}
              </button>
            </div>
            <p v-if="appUpdate.statusMessage" class="app-update-message">{{ appUpdate.statusMessage }}</p>
            <div v-if="appUpdate.lastCheckedAt" class="app-update-checked">마지막 확인 {{ appUpdateCheckedLabel }}</div>
          </section>

          <section class="glass-card app-update-card mt-16">
            <header class="app-update-notes-head">
              <div>
                <div class="app-update-eyebrow">패치 노트</div>
                <h2>{{ appUpdate.releaseName || (appUpdate.latestVersion ? `v${appUpdate.latestVersion}` : '릴리스 노트') }}</h2>
              </div>
            </header>
            <pre class="app-update-notes">{{ appUpdate.notes || '업데이트를 확인하면 최신 패치노트가 여기에 표시됩니다.' }}</pre>
          </section>
        </div>

        <!-- 3. Network & API -->
        <div v-show="currentTab === 'api'" data-settings-tab="api" class="section-fade generation-api-section">
          <div class="hint-banner generation-api-security">
            <strong>인증 생성 게이트웨이</strong>
            로컬 앱이 인증 token이 필요한 생성 API를 제공하고, 미리 등록한 Forge/WebUI·ComfyUI로 작업을 중계합니다.
            외부 요청은 임의 URL을 지정할 수 없으며, 기본값은 <b>127.0.0.1 / OFF</b>입니다.
          </div>
          <div v-if="generationApiReadOnlyReason" class="hint-banner generation-api-readonly">
            <strong>읽기 전용</strong> {{ generationApiReadOnlyReason }}
          </div>

          <section class="glass-card generation-api-card">
            <header class="generation-api-header">
              <div>
                <div class="generation-api-eyebrow">수신 서버</div>
                <h2>이 앱을 생성 API로 사용</h2>
              </div>
              <div class="generation-api-badges">
                <span class="generation-api-badge" :class="{ on: generationApi.running }">
                  {{ generationApi.running ? '실행 중' : '중지됨' }}
                </span>
                <span class="generation-api-badge" :class="{ on: generationApi.enabled }">
                  {{ generationApi.enabled ? '자동 시작' : '수동' }}
                </span>
              </div>
            </header>

            <div class="generation-api-toggle-row">
              <div>
                <strong>앱 시작</strong>
                <small>앱을 실행할 때 서버도 함께 시작</small>
              </div>
              <ToggleSwitch v-model="generationApi.enabled" :disabled="generationApiMutationDisabled" />
            </div>

            <div class="generation-api-grid mt-16">
              <label class="generation-api-field">
                <span>바인드 호스트</span>
                <input v-model.trim="generationApi.bindHost" spellcheck="false" placeholder="127.0.0.1" :disabled="generationApiMutationDisabled" />
                <small>LAN 공유는 0.0.0.0을 명시해야 합니다.</small>
              </label>
              <label class="generation-api-field">
                <span>포트</span>
                <input v-model.number="generationApi.port" type="number" min="1024" max="65535" :disabled="generationApiMutationDisabled" />
                <small>설정 저장 시 충돌을 검증합니다.</small>
              </label>
            </div>
            <div v-if="generationApiLanExposed" class="generation-api-lan-warning">
              LAN에 평문 HTTP로 공개되어 token·prompt·입력 이미지가 암호화되지 않습니다.
              신뢰 LAN/VPN/HTTPS reverse proxy 안에서만 사용하고 방화벽 접근을 제한하세요.
            </div>

            <label class="generation-api-field mt-16">
              <span>Bearer 토큰</span>
              <div class="generation-api-secret">
                <input :type="generationApiTokenVisible ? 'text' : 'password'" :value="generationApi.token || generationApi.tokenPreview"
                  readonly spellcheck="false" placeholder="SAVE 또는 ROTATE로 token 생성" />
                <button class="btn-pill compact" @click="generationApiTokenVisible = !generationApiTokenVisible">
                  {{ generationApiTokenVisible ? '숨기기' : '보기' }}
                </button>
                <button class="btn-pill compact" :disabled="!generationApi.token" @click="copyGenerationApiToken">복사</button>
                <button class="btn-pill compact" :disabled="generationApiMutationDisabled" @click="runGenerationApiAction('rotate_token')">회전</button>
              </div>
            </label>

            <div class="generation-api-endpoint mt-16">
              <span>기본 URL</span>
              <code>{{ generationApiBaseUrl }}</code>
              <button class="btn-pill compact" @click="copyGenerationApiExample">예시 복사</button>
            </div>

            <div class="generation-api-actions mt-16">
              <button class="btn-pill primary" :disabled="generationApiMutationDisabled" @click="saveGenerationApiConfig">설정 적용</button>
              <button class="btn-pill" :disabled="generationApiMutationDisabled || generationApi.running" @click="runGenerationApiAction('start')">시작</button>
              <button class="btn-pill" :disabled="generationApiMutationDisabled || !generationApi.running" @click="runGenerationApiAction('stop')">중지</button>
              <button class="btn-pill primary" :disabled="generationApiWebMode" @click="act('show_api_manager')">백엔드 관리</button>
            </div>
            <p v-if="generationApiStatus" class="generation-api-status">{{ generationApiStatus }}</p>
          </section>

          <section class="glass-card generation-api-card mt-16">
            <header class="generation-api-header">
              <div>
                <div class="generation-api-eyebrow">허용된 원격 대상</div>
                <h2>Forge/WebUI · ComfyUI 연결</h2>
              </div>
              <button class="btn-pill compact" :disabled="generationApiMutationDisabled" @click="addGenerationApiTarget">+ 대상 추가</button>
            </header>

            <label class="generation-api-field mt-16">
              <span>기본 대상</span>
              <select v-model="generationApi.defaultTarget" :disabled="generationApiMutationDisabled">
                <option value="active">ACTIVE BACKEND (현재 앱 백엔드)</option>
                <option v-for="target in generationApi.targets" :key="target.id" :value="target.id">
                  {{ target.name || target.id }} · {{ target.engine.toUpperCase() }}
                </option>
              </select>
            </label>

            <div v-if="!generationApi.targets.length" class="generation-api-empty mt-16">
              등록된 원격 target이 없습니다. 외부 요청은 현재 활성 백엔드로 전달됩니다.
            </div>
            <article v-for="(target, index) in generationApi.targets" :key="target.localKey" class="generation-api-target mt-16">
              <div class="generation-api-target-head">
                <strong>{{ target.name || `TARGET ${index + 1}` }}</strong>
                <label class="generation-api-enabled">
                  <input v-model="target.enabled" type="checkbox" :disabled="generationApiMutationDisabled" /> 사용 중
                </label>
              </div>
              <div class="generation-api-grid">
                <label class="generation-api-field">
                  <span>이름</span>
                  <input v-model.trim="target.name" placeholder="Studio Forge" :disabled="generationApiMutationDisabled" />
                </label>
                <label class="generation-api-field">
                  <span>대상 ID</span>
                  <input v-model.trim="target.id" spellcheck="false" placeholder="studio-forge" :disabled="generationApiMutationDisabled" />
                </label>
                <label class="generation-api-field">
                  <span>엔진</span>
                  <select v-model="target.engine" :disabled="generationApiMutationDisabled">
                    <option value="webui">Forge / WebUI</option>
                    <option value="comfyui">ComfyUI</option>
                  </select>
                </label>
                <label class="generation-api-field">
                  <span>API URL</span>
                  <input v-model.trim="target.url" spellcheck="false"
                    :placeholder="target.engine === 'comfyui' ? 'http://127.0.0.1:8188' : 'http://127.0.0.1:7860'"
                    :disabled="generationApiMutationDisabled" />
                </label>
              </div>
              <div v-if="target.engine === 'comfyui'" class="generation-api-grid mt-12">
                <label class="generation-api-field">
                  <span>T2I 워크플로 프로필 경로</span>
                  <input v-model.trim="target.workflowPath" spellcheck="false" placeholder="C:\\workflows\\api_t2i.json" :disabled="generationApiMutationDisabled" />
                </label>
                <label class="generation-api-field">
                  <span>I2I 워크플로 프로필 경로</span>
                  <input v-model.trim="target.img2imgWorkflowPath" spellcheck="false" placeholder="C:\\workflows\\api_i2i.json" :disabled="generationApiMutationDisabled" />
                </label>
              </div>
              <div class="generation-api-target-actions mt-12">
                <button class="btn-pill compact" :disabled="generationApiMutationDisabled || !target.url" @click="testGenerationApiTarget(target)">테스트</button>
                <button class="btn-pill compact danger" :disabled="generationApiMutationDisabled" @click="removeGenerationApiTarget(index)">제거</button>
              </div>
            </article>
          </section>

          <section class="glass-card generation-api-card mt-16">
            <header class="generation-api-header">
              <div>
                <div class="generation-api-eyebrow">최근 요청</div>
                <h2>외부 생성 작업</h2>
              </div>
              <button class="btn-pill compact" :disabled="generationApiLoading" @click="loadGenerationApiState()">새로고침</button>
            </header>
            <div v-if="!generationApi.recentJobs.length" class="generation-api-empty mt-16">최근 외부 작업이 없습니다.</div>
            <div v-else class="generation-api-jobs mt-16">
              <div v-for="job in generationApi.recentJobs.slice(0, 8)" :key="job.id" class="generation-api-job">
                <div>
                  <strong>{{ job.mode.toUpperCase() }} · {{ job.target }}</strong>
                  <code>{{ job.id }}</code>
                </div>
                <span class="generation-api-job-state" :class="job.status">{{ job.status.toUpperCase() }}</span>
              </div>
            </div>
          </section>
        </div>

        <!-- 3. App-managed runtimes / engines -->
        <div v-show="currentTab === 'runtimes'" data-settings-tab="runtimes" class="section-fade runtime-section">
          <div class="hint-banner runtime-safety-warning">
            <strong>보안 안내</strong>
            확장 저장소는 엔진 프로세스 안에서 코드를 실행할 수 있습니다. 신뢰하는 저장소만 설치하세요.
            외부 설치의 확장 폴더에는 사용자가 경로를 선택하고 <b>저장</b>한 뒤에만 씁니다.
          </div>
          <div v-if="runtimeReadOnlyReason" class="hint-banner runtime-readonly-warning">
            <strong>읽기 전용</strong> {{ runtimeReadOnlyReason }}
          </div>

          <div v-if="runtimePrimaryCandidates.length" class="glass-card runtime-primary-card">
            <div class="runtime-primary-copy">
              <div class="runtime-eyebrow">주 모델 라이브러리</div>
              <h2>공유할 메인 모델 소스</h2>
              <p>
                실행·연결할 <b>실행 중인 런타임</b>과 모델 폴더의 기준이 되는 <b>주 모델 라이브러리</b>는
                서로 다른 설정입니다. 메인 소스는 전체 모델·LoRA를 제공하고, 다른 엔진의 중복되지 않은
                항목은 별도 UNIQUE 그룹으로 표시됩니다.
              </p>
            </div>
            <div class="runtime-primary-options">
              <button v-for="engineId in runtimePrimaryCandidates" :key="engineId"
                class="runtime-primary-option"
                :class="{ selected: primaryModelEngine === engineId }"
                :disabled="runtimeMutationDisabled(engineId) || primaryModelEngine === engineId"
                @click="setPrimaryModelEngine(engineId)">
                <span>{{ runtimeEngines[engineId].name }}</span>
                <strong>{{ primaryModelEngine === engineId ? '메인 라이브러리' : '메인으로 지정' }}</strong>
              </button>
            </div>
          </div>

          <div class="runtime-card-list">
            <article
              v-for="engineId in runtimeEngineOrder"
              :key="engineId"
              class="glass-card runtime-card"
              :class="`runtime-card-${engineId}`"
            >
              <header class="runtime-card-header">
                <div>
                  <div class="runtime-eyebrow">앱 전용 런타임</div>
                  <h2>{{ runtimeEngines[engineId].name }}</h2>
                </div>
                <div class="runtime-badges" aria-label="런타임 상태">
                  <span class="runtime-badge" :class="{ on: runtimeEngines[engineId].installed }">
                    {{ runtimeEngines[engineId].installed ? '설치됨' : '미설치' }}
                  </span>
                  <span class="runtime-badge" :class="{ on: runtimeEngines[engineId].running }">
                    {{ runtimeEngines[engineId].running ? '실행 중' : '중지됨' }}
                  </span>
                  <span class="runtime-badge health" :class="{ on: runtimeEngines[engineId].healthy }">
                    {{ runtimeEngines[engineId].healthy ? '정상' : '준비 전' }}
                  </span>
                  <span class="runtime-badge busy" :class="{ on: runtimeEngines[engineId].busy }">
                    {{ runtimeEngines[engineId].busy ? '사용 중' : '대기' }}
                  </span>
                  <span class="runtime-badge active" :class="{ on: runtimeEngines[engineId].active }">
                    {{ runtimeEngines[engineId].active ? '활성' : '비활성' }}
                  </span>
                  <span class="runtime-badge source" :class="{ existing: runtimeEngines[engineId].sourceMode === 'existing' }">
                    {{ runtimeEngines[engineId].sourceMode === 'existing' ? '외부 연결' : '앱 관리' }}
                  </span>
                  <span v-if="primaryModelEngine === engineId" class="runtime-badge primary-source">모델 메인</span>
                </div>
              </header>

              <div class="runtime-meta-grid">
                <div class="runtime-meta runtime-meta-wide">
                  <span>설치 경로</span>
                  <code :title="runtimeEngines[engineId].installRoot">{{ runtimeEngines[engineId].installRoot || 'Not installed' }}</code>
                </div>
                <div class="runtime-meta runtime-meta-wide">
                  <span>원본 경로</span>
                  <code :title="runtimeEngines[engineId].sourceRoot">{{ runtimeEngines[engineId].sourceRoot || 'Not detected' }}</code>
                </div>
                <div class="runtime-meta runtime-meta-wide">
                  <span>Python</span>
                  <code :title="runtimeEngines[engineId].pythonPath">{{ runtimeEngines[engineId].pythonPath || 'Not detected' }}</code>
                </div>
                <div class="runtime-meta runtime-meta-wide">
                  <span>앱 전용 데이터</span>
                  <code :title="runtimeEngines[engineId].dataRoot || runtimeEngines[engineId].root">
                    {{ runtimeEngines[engineId].dataRoot || runtimeEngines[engineId].root || 'Not assigned' }}
                  </code>
                </div>
                <div class="runtime-meta">
                  <span>API 엔드포인트</span>
                  <code>{{ runtimeEngines[engineId].apiUrl || 'Not assigned' }}</code>
                </div>
                <div class="runtime-meta">
                  <span>버전</span>
                  <strong>{{ runtimeEngines[engineId].version || 'Unknown' }}</strong>
                </div>
                <div class="runtime-meta runtime-meta-wide">
                  <span>업데이트 상태</span>
                  <strong :class="{ 'update-ready': runtimeEngines[engineId].updateAvailable }">
                    {{ runtimeEngines[engineId].updateStatus || 'Not checked' }}
                  </strong>
                </div>
                <div v-if="runtimeModelPathEntries(engineId).length" class="runtime-meta runtime-meta-wide runtime-model-paths">
                  <span>모델 라이브러리 경로</span>
                  <div v-for="entry in runtimeModelPathEntries(engineId)" :key="`${entry.kind}:${entry.path}`">
                    <strong>{{ entry.kind }}</strong>
                    <code :title="entry.path">{{ entry.path }}</code>
                  </div>
                </div>
              </div>

              <section class="runtime-subsection runtime-install-source">
                <div class="runtime-subheading">
                  <div>
                    <h3>기존 설치</h3>
                    <p>
                      설치된 {{ runtimeEngines[engineId].name }} 루트를 연결하면 앱 전용 복사본을 다시 받지 않습니다.
                      프로세스와 앱 데이터는 Image viewer가 별도로 관리합니다.
                    </p>
                  </div>
                  <span v-if="runtimeInstallRootDirty[engineId]" class="runtime-unsaved">저장 안 됨</span>
                </div>
                <div class="runtime-path-control runtime-install-path-control">
                  <input v-model="runtimeInstallRootDrafts[engineId]" spellcheck="false"
                    :placeholder="runtimeInstallRootPlaceholder(engineId)"
                    :disabled="runtimeMutationDisabled(engineId)"
                    @input="runtimeInstallRootDirty[engineId] = true" />
                  <button class="btn-pill compact" :disabled="runtimeMutationDisabled(engineId)"
                    :title="runtimeMutationTitle" @click="browseRuntimeInstallDirectory(engineId)">{{ runtimeDirectoryPicking === `${engineId}:install` ? '폴더 선택 중…' : '찾아보기' }}</button>
                  <button class="btn-pill compact primary"
                    :disabled="runtimeMutationDisabled(engineId) || !runtimeInstallRootDrafts[engineId].trim() || (!runtimeInstallRootDirty[engineId] && runtimeEngines[engineId].sourceMode === 'existing')"
                    :title="runtimeMutationTitle" @click="linkExistingRuntime(engineId)">연결</button>
                  <button class="btn-pill compact"
                    :disabled="runtimeMutationDisabled(engineId) || runtimeEngines[engineId].sourceMode === 'managed'"
                    :title="runtimeMutationTitle" @click="useManagedRuntime(engineId)">앱 관리 사용</button>
                </div>
                <div v-if="runtimeEngines[engineId].sourceMode === 'existing'" class="runtime-dependency-note">
                  연결된 외부 설치는 앱이 자동 업데이트하지 않습니다. <b>업데이트</b>는 비활성화되며,
                  해당 Forge/Comfy 설치의 기존 업데이트 방법을 사용해야 합니다.
                </div>
              </section>

              <div class="runtime-toggle-row">
                <div>
                  <strong>뷰어와 함께 자동 시작</strong>
                  <small>앱 시작 시 이 격리 런타임을 자동으로 실행합니다.</small>
                </div>
                <ToggleSwitch
                  :model-value="runtimeEngines[engineId].autoStart"
                  :disabled="runtimeMutationDisabled(engineId)"
                  @update:model-value="setRuntimeAutoStart(engineId, $event)"
                />
              </div>

              <section class="runtime-subsection">
                <div class="runtime-subheading">
                  <div>
                    <h3>확장 폴더</h3>
                    <p>{{ runtimeExtensionFolderHint(engineId) }}</p>
                  </div>
                  <span v-if="runtimeExtensionFolderDirty[engineId]" class="runtime-unsaved">저장 안 됨</span>
                </div>
                <div class="runtime-path-control">
                  <input
                    v-model="runtimeExtensionDrafts[engineId]"
                    spellcheck="false"
                    :placeholder="runtimeExtensionPlaceholder(engineId)"
                    :disabled="runtimeMutationDisabled(engineId)"
                    @input="runtimeExtensionFolderDirty[engineId] = true"
                  />
                  <button
                    class="btn-pill compact"
                    :disabled="runtimeMutationDisabled(engineId)"
                    :title="runtimeMutationTitle"
                    @click="browseRuntimeExtensionDirectory(engineId)"
                  >{{ runtimeDirectoryPicking === `${engineId}:extension` ? '폴더 선택 중…' : '찾아보기' }}</button>
                  <button
                    class="btn-pill compact primary"
                    :disabled="runtimeMutationDisabled(engineId) || !runtimeExtensionFolderDirty[engineId] || !runtimeExtensionDrafts[engineId].trim()"
                    :title="runtimeMutationTitle"
                    @click="saveRuntimeExtensionDirectory(engineId)"
                  >저장</button>
                </div>
              </section>

              <section class="runtime-subsection runtime-extra-args">
                <div class="runtime-subheading">
                  <div>
                    <h3>추가 실행 인자</h3>
                    <p>
                      엔진을 시작할 때 명령줄 맨 뒤에 붙습니다. 예: <code>--xformers --medvram</code>.
                      이미 실행 중이면 <b>다음 시작부터</b> 적용됩니다.
                    </p>
                  </div>
                  <span v-if="runtimeExtraArgsDirty[engineId]" class="runtime-unsaved">저장 안 됨</span>
                </div>
                <div class="runtime-path-control">
                  <input
                    v-model="runtimeExtraArgsDrafts[engineId]"
                    spellcheck="false"
                    placeholder="--xformers --medvram"
                    :disabled="runtimeMutationDisabled(engineId)"
                    @input="runtimeExtraArgsDirty[engineId] = true"
                    @keydown.enter="onRuntimeExtraArgsEnter($event, engineId)"
                  />
                  <button
                    class="btn-pill compact primary"
                    :disabled="runtimeMutationDisabled(engineId) || !runtimeExtraArgsDirty[engineId]"
                    :title="runtimeMutationTitle"
                    @click="saveRuntimeExtraArgs(engineId)"
                  >저장</button>
                </div>
                <div v-if="engineId === 'comfyui'" class="runtime-arg-presets">
                  <span class="runtime-arg-presets-label">무손실 추천 프리셋</span>
                  <button
                    type="button"
                    class="btn-pill compact"
                    :disabled="runtimeMutationDisabled(engineId)"
                    title="Anima · MOSS · Krea2 등 DiT 모델 권장 (VRAM 여유 시 풀 상주, 32GB 초과 대형 모델은 자동 CPU 오프로드로 OOM 방지)"
                    @click="applyComfyLosslessArgs('--use-pytorch-cross-attention --disable-dynamic-vram')"
                  >무손실 DiT · 32GB 권장 (OOM 방지)</button>
                  <button
                    type="button"
                    class="btn-pill compact"
                    :disabled="runtimeMutationDisabled(engineId)"
                    title="SDXL·VAE Conv2d 최적화용 channels-last + autotune (완전 무손실)"
                    @click="applyComfyLosslessArgs('--use-pytorch-cross-attention --disable-dynamic-vram --fast autotune --force-channels-last')"
                  >SDXL · VAE 특화 (+channels-last)</button>
                  <button
                    type="button"
                    class="btn-pill compact"
                    :disabled="runtimeMutationDisabled(engineId)"
                    title="소형 모델(Anima/SDXL)만 단독 실행 시 VRAM 강제 상주 (Krea2/MOSS/H3는 32GB에서 OOM 위험)"
                    @click="applyComfyLosslessArgs('--use-pytorch-cross-attention --highvram')"
                  >소형 모델 전용 (+highvram)</button>
                </div>
              </section>

              <section class="runtime-subsection runtime-launch-options" v-if="runtimeEngines[engineId].sourceMode === 'existing' || engineId === 'comfyui'">
                <div class="runtime-subheading">
                  <div>
                    <h3>실행 옵션</h3>
                    <p v-if="runtimeEngines[engineId].sourceMode === 'existing'">
                      연결한 설치의 실행 배치 파일 인자를 그대로 씁니다. 앱이 직접 정하는 것
                      (<code>--port</code> <code>--data-dir</code> <code>--api</code> <code>--theme</code> <code>--uv</code> 등)은 뺍니다.
                      위의 추가 실행 인자와 겹치면 추가 실행 인자가 이깁니다.
                    </p>
                    <p v-else>ComfyUI 실행 방식.</p>
                  </div>
                </div>
                <label class="runtime-toggle-row" v-if="runtimeEngines[engineId].sourceMode === 'existing'">
                  <div>
                    <strong>실행 배치 파일의 인자 자동 사용</strong>
                    <small v-if="runtimeEngines[engineId].detectedArgsSource">{{ fileName(runtimeEngines[engineId].detectedArgsSource) }}</small>
                    <small v-else-if="runtimeEngines[engineId].importLaunchArgs">배치 파일을 찾지 못했습니다 (webui-user.bat / run_nvidia_gpu.bat)</small>
                  </div>
                  <ToggleSwitch :model-value="runtimeEngines[engineId].importLaunchArgs" :disabled="runtimeMutationDisabled(engineId)"
                    @update:model-value="setRuntimeLaunchOption(engineId, 'importLaunchArgs', $event)" />
                </label>
                <label class="runtime-toggle-row" v-if="engineId === 'comfyui'">
                  <div>
                    <strong>fp16 accumulation 빠른 실행 <code>--fast fp16_accumulation</code></strong>
                    <small>run_nvidia_gpu_fast_fp16_accumulation.bat 와 같은 실행</small>
                  </div>
                  <ToggleSwitch :model-value="runtimeEngines[engineId].fastFp16" :disabled="runtimeMutationDisabled(engineId)"
                    @update:model-value="setRuntimeLaunchOption(engineId, 'fastFp16', $event)" />
                </label>
                <div class="runtime-detected-args" v-if="runtimeEngines[engineId].detectedArgs">
                  <span class="runtime-detected-label">가져온 인자</span>
                  <code>{{ runtimeEngines[engineId].detectedArgs }}</code>
                  <small v-if="runtimeEngines[engineId].detectedArgsDropped">뺀 것: {{ runtimeEngines[engineId].detectedArgsDropped }}</small>
                </div>
              </section>

              <div class="runtime-action-grid">
                <button class="btn-pill primary" :disabled="runtimeActionDisabled(engineId, 'install')" :title="runtimeMutationTitle" @click="runRuntimeOperation(engineId, 'install')">설치</button>
                <button class="btn-pill" :disabled="runtimeActionDisabled(engineId, 'update')" :title="runtimeMutationTitle" @click="runRuntimeOperation(engineId, 'update')">업데이트</button>
                <button class="btn-pill" :disabled="runtimeActionDisabled(engineId, 'check_update')" :title="runtimeMutationTitle" @click="runRuntimeOperation(engineId, 'check_update')">확인</button>
                <button class="btn-pill" :disabled="runtimeActionDisabled(engineId, 'start')" :title="runtimeMutationTitle" @click="runRuntimeOperation(engineId, 'start')">시작</button>
                <button class="btn-pill danger" :disabled="runtimeActionDisabled(engineId, 'stop')" :title="runtimeMutationTitle" @click="runRuntimeOperation(engineId, 'stop')">중지</button>
                <button class="btn-pill accent" :disabled="runtimeActionDisabled(engineId, 'use')" :title="runtimeMutationTitle" @click="runRuntimeOperation(engineId, 'use')">사용</button>
              </div>

              <section class="runtime-subsection runtime-extension-section">
                <div class="runtime-subheading">
                  <div>
                    <h3>확장 저장소 설치</h3>
                    <p>GitHub 저장소 URL을 검토한 뒤 이 엔진의 확장 폴더에 설치합니다.</p>
                  </div>
                </div>
                <div class="runtime-repo-control">
                  <input
                    v-model="runtimeRepoUrls[engineId]"
                    type="url"
                    spellcheck="false"
                    placeholder="https://github.com/owner/repository.git"
                    :disabled="runtimeMutationDisabled(engineId) || !runtimeExtensionWritable(engineId)"
                    @keydown.enter="onRuntimeRepoEnter($event, engineId)"
                  />
                  <button
                    class="btn-pill primary"
                    :disabled="runtimeMutationDisabled(engineId) || !runtimeExtensionWritable(engineId) || !runtimeRepoUrls[engineId].trim()"
                    :title="runtimeMutationTitle"
                    @click="installRuntimeExtension(engineId)"
                  >설치</button>
                </div>
                <div
                  v-if="runtimeEngines[engineId].extensionDirExternal && !runtimeExtensionWritable(engineId)"
                  class="runtime-dependency-note"
                >
                  기존 설치의 확장 폴더는 감지했지만 아직 쓰기 권한을 부여하지 않았습니다.
                  위에서 해당 폴더를 <b>찾아보기</b>한 뒤 <b>저장</b>해야 확장 설치·업데이트가 활성화됩니다.
                </div>

                <div class="runtime-extension-list">
                  <div v-if="runtimeEngines[engineId].extensions.length === 0" class="runtime-empty">
                    설치된 확장이 없습니다.
                  </div>
                  <div
                    v-for="extension in runtimeEngines[engineId].extensions"
                    :key="extension.id"
                    class="runtime-extension-item"
                  >
                    <div class="runtime-extension-copy">
                      <div>
                        <strong>{{ extension.name }}</strong>
                        <span v-if="extension.version">{{ extension.version }}</span>
                        <span v-if="extension.updateAvailable" class="extension-update-badge">업데이트</span>
                      </div>
                      <code :title="extension.repoUrl">{{ extension.repoUrl || extension.status || 'Local extension' }}</code>
                    </div>
                    <div class="runtime-extension-actions">
                      <button
                        class="btn-pill compact"
                        :disabled="runtimeExtensionActionDisabled(engineId, extension)"
                        :title="runtimeMutationTitle"
                        @click="runRuntimeExtensionOperation(engineId, 'check_extension', extension)"
                      >확인</button>
                      <button
                        class="btn-pill compact"
                        :class="{ accent: extension.updateAvailable }"
                        :disabled="runtimeExtensionActionDisabled(engineId, extension)"
                        :title="runtimeMutationTitle"
                        @click="runRuntimeExtensionOperation(engineId, 'update_extension', extension)"
                      >업데이트</button>
                    </div>
                  </div>
                </div>
              </section>

              <div v-if="runtimeEngines[engineId].message" class="runtime-message">
                {{ runtimeEngines[engineId].message }}
              </div>
            </article>
          </div>

          <div v-if="runtimeStatus" class="runtime-global-status" role="status">{{ runtimeStatus }}</div>
        </div>

        <!-- 4. Forge Neo model directories -->
        <div v-show="currentTab === 'forge'" data-settings-tab="forge" class="section-fade">
          <div class="hint-banner forge-hint">
            이 설정은 Image viewer가 VAE·TE를 직접 찾고 Forge 파일 구성을 확인할 때 사용합니다.
            Checkpoint와 LoRA 선택 목록은 실행 중인 Forge API가 기준이므로, 다른 폴더를 지정했다면
            Forge 시작 옵션(<code>--ckpt-dirs</code>, <code>--lora-dirs</code>,
            <code>--vae-dirs</code>, <code>--text-encoder-dirs</code>)에도 같은 폴더를 등록한 뒤
            Forge에서 목록을 새로고침하세요.
          </div>
          <div v-if="forgeReadOnlyReason" class="hint-banner forge-readonly-warning">
            <strong>읽기 전용</strong>{{ forgeReadOnlyReason }}
          </div>
          <div class="glass-card">
            <div class="forge-card-heading">
              <label>Forge Neo 모델 경로</label>
              <span v-if="forgeBusy" class="forge-scanning">스캔 중…</span>
            </div>
            <div class="forge-path-list">
              <div v-for="field in forgePathFields" :key="field.key" class="forge-path-row">
                <div class="forge-path-label">
                  <span data-setting-label :data-keywords="field.keywords">{{ field.label }}</span>
                  <small>{{ field.description }}</small>
                </div>
                <div class="forge-path-control">
                  <input
                    v-model="forgePaths[field.key]"
                    :class="{ invalid: !!forgeErrors[field.key] }"
                    :disabled="forgeEnvironmentLocked[field.key] || forgeBusy || !forgeCanMutate"
                    :title="forgeEnvironmentLocked[field.key] ? '환경 변수로 고정된 경로입니다.' : forgeMutationTitle"
                    :placeholder="forgeDefaults[field.key]"
                    spellcheck="false"
                    @input="forgeErrors[field.key] = ''"
                  />
                  <button
                    class="btn-pill compact"
                    :disabled="forgeEnvironmentLocked[field.key] || forgeBusy || !forgeCanBrowse"
                    :title="forgeBrowseTitle"
                    @click="browseForgePath(field.key)"
                  >찾아보기</button>
                </div>
                <div class="forge-path-meta">
                  <span :class="forgeEntries[field.key].exists ? 'path-ok' : 'path-missing'">
                    {{ forgeEntries[field.key].exists ? '● 폴더 확인됨' : '● 폴더 없음' }}
                  </span>
                  <span>{{ forgeEntries[field.key].count.toLocaleString() }} files</span>
                  <span v-if="forgeEnvironmentLocked[field.key]" class="env-lock">환경변수 우선</span>
                  <span v-if="forgeErrors[field.key]" class="path-error">{{ forgeErrors[field.key] }}</span>
                </div>
              </div>
            </div>
            <div class="forge-actions mt-16">
              <button class="btn-pill primary" :disabled="forgeBusy || !forgeCanMutate" :title="forgeMutationTitle" @click="saveForgePaths">경로 저장</button>
              <button class="btn-pill" :disabled="forgeBusy || !forgeCanMutate" :title="forgeMutationTitle" @click="refreshForgePaths">다시 검색</button>
              <button class="btn-pill" :disabled="forgeBusy || !forgeCanMutate" :title="forgeMutationTitle" @click="resetForgePaths">자동으로 되돌리기</button>
            </div>
            <div v-if="forgeStatus" class="forge-status mt-12">{{ forgeStatus }}</div>
          </div>
          <ForgeOptionOverridesSettings />
        </div>

        <!-- 4. Prompt Logic -->
        <div v-show="currentTab === 'prompt'" data-settings-tab="prompt" class="section-fade">
          <div class="glass-card">
            <label>프롬프트 자동화</label>
            <div class="toggle-grid">
              <div class="toggle-row">
                <span>중복 자동 정리</span>
                <ToggleSwitch :model-value="cleanDuplicates" @update:model-value="cleanDuplicates = $event; saveCleanPrefs()" />
              </div>
              <div class="toggle-row">
                <span>공백 정리</span>
                <ToggleSwitch :model-value="cleanSpaces" @update:model-value="cleanSpaces = $event; saveCleanPrefs()" />
              </div>
              <div class="toggle-row">
                <span>언더바 변환</span>
                <ToggleSwitch :model-value="cleanUnderscore" @update:model-value="cleanUnderscore = $event; saveCleanPrefs()" />
              </div>
              <div class="toggle-row">
                <span title="인물·메인 태그 등 세부 입력칸과 네거티브에 적용합니다. 최종 프롬프트는 입력창에서 원문 강조와 태그 편집을 전환할 수 있습니다.">세부 입력칸 태그 블록 모드</span>
                <ToggleSwitch :model-value="tagBlockMode" @update:model-value="setTagBlockMode($event)" />
              </div>
              <div class="toggle-row">
                <span title="이미지를 누르면 오른쪽에 메타데이터가 열립니다. 상단 사진을 누르면 확대·편집할 수 있습니다. 끄면 바로 확대합니다.">갤러리 메타데이터 패널</span>
                <ToggleSwitch :model-value="galleryShowMetadata" @update:model-value="setGalleryShowMetadata($event)" />
              </div>
              <div class="toggle-row">
                <span>캐릭터 적용 시 copyright 자동 추가</span>
                <ToggleSwitch :model-value="autoAddCopyright" @update:model-value="autoAddCopyright = $event; saveCopyrightPref()" />
              </div>
              <div class="toggle-row">
                <span>히스토리 선택 이미지 테두리 깜빡임</span>
                <ToggleSwitch :model-value="historyBlink" @update:model-value="historyBlink = $event; saveHistoryBlink()" />
              </div>
            </div>
          </div>
          <div class="glass-card mt-16">
            <label>데이터 저장</label>
            <div class="btn-row-2">
              <button class="btn-pill" @click="act('save_settings')">전역 저장</button>
              <button class="btn-pill" v-host-dialog="'show_prompt_history'" @click="act('show_prompt_history')">히스토리 열기</button>
            </div>
          </div>
        </div>

        <!-- 4. Tab Layout (Drag & Drop) -->
        <div v-show="currentTab === 'tabs'" data-settings-tab="tabs" class="section-fade">
          <div class="glass-card">
            <label>탭 순서</label>
            <p class="card-note">항목을 드래그해 왼쪽 내비게이션의 탭 순서를 원하는 대로 바꿀 수 있습니다.</p>
            <div class="drag-list mt-12">
              <div v-for="(tab, i) in tabOrder" :key="tab"
                class="drag-item"
                draggable="true"
                @dragstart="dragStart(i)" @dragover.prevent @drop="dragDrop(i)"
              >
                <span class="handle">⠿</span>
                <span class="name">{{ tabLabels[tab] ?? tab }}</span>
              </div>
            </div>
            <div class="btn-row-2 mt-16">
              <button class="btn-pill primary" @click="applyTabOrder">레이아웃 적용</button>
              <button class="btn-pill" @click="resetTabOrder">기본값으로</button>
            </div>
          </div>
        </div>

        <!-- 5. Theme -->
        <div v-show="currentTab === 'theme'" data-settings-tab="theme" class="section-fade">
          <StudioAppearance :active="currentTab === 'theme'" @select="selectThemePreset" />
          <div class="glass-card">
            <label>프리셋</label>
            <p class="theme-note">T2I 히스토리는 한 열로 두면 패널 너비에 맞춰 크게 표시합니다. 격자에서는 썸네일 크기에 따라 열 수가 바뀝니다. 아트워크 테마의 I2I와 인페인트는 격자 크기를 공유합니다. 여백·배율·잔광은 T2I 결과에, 이미지 정보는 히스토리·갤러리·즐겨찾기의 확대 미리보기에 적용됩니다. 설정은 자동 저장됩니다.</p>

            <div class="theme-group-title">기본 프리셋</div>
            <div class="theme-preset-grid">
              <button
                v-for="card in flatThemePresetCards" :key="card.id" type="button"
                class="theme-preset" :class="{ selected: card.id === themePreset }"
                :aria-pressed="card.id === themePreset"
                @click="selectThemePreset(card.id)"
              >
                <!-- 실제 색으로 칠한 축소판 — 배경·표면·글자·강조가 어떻게 보이는지 -->
                <span class="theme-preview" :style="{ background: card.colors['bg-primary'], borderColor: card.colors.border }">
                  <span class="theme-preview-bar" :style="{ background: card.colors['bg-secondary'], borderColor: card.colors.rule }">
                    <span class="theme-preview-dot" :style="{ background: card.colors.accent }"></span>
                    <span class="theme-preview-line" :style="{ background: card.colors['text-muted'] }"></span>
                  </span>
                  <span class="theme-preview-body">
                    <span class="theme-preview-card" :style="{ background: card.colors['bg-card'], borderColor: card.colors.border }">
                      <span class="theme-preview-line wide" :style="{ background: card.colors['text-primary'] }"></span>
                      <span class="theme-preview-line" :style="{ background: card.colors['text-secondary'] }"></span>
                      <span class="theme-preview-btn" :style="{ background: card.colors['accent-fill'], color: card.colors['on-accent'] }">Aa</span>
                    </span>
                    <span class="theme-preview-states">
                      <span :style="{ background: card.colors['state-info'] }"></span>
                      <span :style="{ background: card.colors['state-ok'] }"></span>
                      <span :style="{ background: card.colors['state-alert'] }"></span>
                      <span :style="{ background: card.colors['state-warn'] }"></span>
                    </span>
                  </span>
                </span>
                <span class="theme-preset-name">
                  <span>{{ card.label }}</span>
                  <Icon v-if="card.id === themePreset" name="check" size="13" />
                </span>
                <span v-if="card.signature" class="theme-preset-sig">{{ card.signature }}</span>
              </button>
            </div>

            <div class="theme-group-title mt-16">아트워크 테마</div>
            <p class="theme-note">전용 일러스트 배경과 초경량 2D 환경 입자, 테마별 고유 조형·버튼 애니메이션이 어우러지는 6종 테마입니다.</p>
            <div class="theme-preset-grid">
              <button
                v-for="card in artworkThemePresetCards" :key="card.id" type="button"
                class="theme-preset theme-preset-artwork" :class="{ selected: card.id === themePreset }"
                :data-preview-surface="card.surface"
                :aria-pressed="card.id === themePreset"
                @click="selectThemePreset(card.id)"
              >
                <span
                  class="theme-preview theme-preview-art"
                  :style="{
                    backgroundColor: card.colors['bg-primary'],
                    backgroundImage: card.artworkUrl ? `url(${card.artworkUrl})` : undefined,
                    borderColor: card.colors.border,
                  }"
                >
                  <span class="theme-preview-art-scrim" :class="card.colors.mode === 'light' ? 'light' : 'dark'">
                    <span class="theme-preview-bar" :style="{ background: card.colors['bg-secondary'], borderColor: card.colors.rule }">
                      <span class="theme-preview-dot" :style="{ background: card.colors.accent }"></span>
                      <span class="theme-preview-line" :style="{ background: card.colors['text-muted'] }"></span>
                      <span class="theme-preview-mode" :style="{ color: card.colors['text-muted'] }">{{ card.colors.mode === 'light' ? '라이트' : '다크' }}</span>
                    </span>
                    <span class="theme-preview-body">
                      <span class="theme-preview-card" :style="{ background: card.colors['bg-card'], borderColor: card.colors.border }">
                        <span class="theme-preview-line wide" :style="{ background: card.colors['text-primary'] }"></span>
                        <span class="theme-preview-line" :style="{ background: card.colors['text-secondary'] }"></span>
                        <span class="theme-preview-btn" :style="{ background: card.colors['accent-fill'], color: card.colors['on-accent'] }">Aa</span>
                      </span>
                      <span class="theme-preview-states">
                        <span :style="{ background: card.colors['state-info'] }"></span>
                        <span :style="{ background: card.colors['state-ok'] }"></span>
                        <span :style="{ background: card.colors['state-alert'] }"></span>
                        <span :style="{ background: card.colors['state-warn'] }"></span>
                      </span>
                    </span>
                  </span>
                </span>
                <span class="theme-preset-name">
                  <span>{{ card.label }}</span>
                  <Icon v-if="card.id === themePreset" name="check" size="13" />
                </span>
                <span v-if="card.signature" class="theme-preset-sig">{{ card.signature }}</span>
              </button>
            </div>
          </div>

          <div class="glass-card mt-16">
            <div class="theme-card-head">
              <label>배경 및 모션</label>
              <span class="icon-animation-stage">{{ isCurrentArtworkTheme ? '아트워크 테마 적용 중' : '기본 플랫 테마' }}</span>
            </div>
            <p class="theme-note">
              아트워크 배경, 배경 입자 애니메이션, UI 마이크로 애니메이션을 각각 독립적으로 켜고 끌 수 있습니다.
            </p>
            <div class="toggle-grid mt-12">
              <div class="toggle-row">
                <span>아트워크 배경
                  <small class="hint-inline">아트워크 테마 선택 시 왼쪽 레일과 작업 공간 뒤에 테마 일러스트를 표시합니다. 끄면 팔레트 색상만 깔끔하게 유지합니다.</small>
                </span>
                <ToggleSwitch
                  :model-value="themeArtworkEnabled"
                  @update:model-value="setThemeArtworkEnabled($event)"
                />
              </div>
              <div class="toggle-row">
                <span>배경 움직임 (생성 중 자동 일시정지)
                  <small class="hint-inline">별빛·반딧불·꽃잎 등 초경량 2D 캔버스 배경 효과를 재생합니다. 이미지 생성 중이거나 창이 가려지면 자동으로 일시정지됩니다 (VRAM 0).</small>
                </span>
                <ToggleSwitch
                  :model-value="themeBgAnimationEnabled"
                  @update:model-value="setThemeBgAnimationEnabled($event)"
                />
              </div>
              <div class="toggle-row">
                <span>테마별 작업 메뉴
                  <small class="hint-inline">프롬프트·파라미터, TOOLS, BATCH 바로가기를 함께 표시합니다. 끄면 기존 목록으로 돌아갑니다. 이름 표시 여부는 테마마다 저장됩니다.</small>
                </span>
                <ToggleSwitch
                  aria-label="테마별 작업 메뉴"
                  :model-value="themeMenuEnabled"
                  @update:model-value="setThemeMenuEnabled($event)"
                />
              </div>
              <div class="toggle-row">
                <span>UI 마이크로 애니메이션
                  <small class="hint-inline">드롭다운 열림, 버튼 촉각 피드백, 패널 펼침 전환을 적용합니다. 시스템 동작 줄이기 설정을 존중합니다.</small>
                </span>
                <ToggleSwitch
                  :model-value="themeUiMotionEnabled"
                  @update:model-value="setThemeUiMotionEnabled($event)"
                />
              </div>
              <div class="toggle-row">
                <span>생성 완료 축하 이펙트
                  <small class="hint-inline">이미지 생성이 끝났을 때 상단에서 재생되는 테마 축하 입자 효과를 끄거나 켤 수 있습니다.</small>
                </span>
                <ToggleSwitch
                  :model-value="themeCelebrationEnabled"
                  @update:model-value="setThemeCelebrationEnabled($event)"
                />
              </div>
            </div>
            <MenuControls v-if="themeMenuEnabled && isCurrentArtworkTheme" />
          </div>

          <div class="glass-card mt-16 generation-settings">
            <h3 data-keywords="테마 생성 중 진행률 로딩바 A/B 전체 화면 작은 로딩바 스텝 미리보기">이미지 생성 로딩바</h3>
            <p class="theme-note">
                T2I에서 화면이 비어 있으면 전체 연출을 보여줍니다. 기존 이미지가 있거나 스텝 미리보기가 켜져 있으면
                처음부터 이미지 아래에 작은 로딩바가 표시됩니다. I2I와 인페인트에서는 생성 버튼 위에 표시됩니다.
            </p>
            <GenerationLoaderSettings :active="currentTab === 'theme'" />
          </div>

          <div class="glass-card mt-16 icon-animation-card">
            <div class="theme-card-head">
              <label>아이콘 애니메이션</label>
              <span class="icon-animation-stage">선택 즉시 적용</span>
            </div>
            <p class="theme-note">
              없음은 아이콘을 정적으로 유지합니다. GPT는 아이콘 전체가 의미 방향으로 움직이고,
              Claude는 틀을 고정한 채 장치(뚜껑·화살·고리)만 움직입니다.
            </p>
            <div class="icon-animation-options" role="group" aria-label="아이콘 애니메이션 스타일">
              <button
                v-for="option in ICON_ANIMATION_OPTIONS" :key="option.id" type="button"
                class="icon-animation-option" :class="{ selected: iconAnimationStyle === option.id }"
                :aria-pressed="iconAnimationStyle === option.id"
                @click="setIconAnimationStyle(option.id)"
              >
                <span class="icon-animation-option-head">
                  <strong>{{ option.label }}</strong>
                  <span v-if="iconAnimationStyle === option.id" class="icon-animation-selected">선택됨</span>
                </span>
                <small>{{ option.description }}</small>
              </button>
            </div>
          </div>

          <div class="glass-card mt-16">
            <div class="theme-card-head">
              <label>색 직접 바꾸기</label>
              <button class="btn-pill" :disabled="!themeHasOverrides" @click="resetThemeOverrides">전체 되돌리기</button>
            </div>
            <p class="theme-note">
              여기서 고른 색은 프리셋을 바꿔도 유지됩니다.
              나머지 색(배경 · 글자 · 경계)은 프리셋이 정합니다.
            </p>
            <div class="theme-field-list">
              <ColorField
                v-for="field in themeFields" :key="field.key"
                :label="field.label"
                :hint="field.hint"
                :model-value="themeColor(field.key)"
                :preset-value="themePresetColor(field.key)"
                :role="field.key === 'accent' ? 'accent' : 'fill'"
                :mode="themeColors.mode"
                @update:model-value="setThemeColor(field.key, $event)"
                @reset="resetThemeColor(field.key)"
              />
            </div>
          </div>
        </div>

        <!-- 6. Shortcuts -->
        <div v-show="currentTab === 'shortcuts'" data-settings-tab="shortcuts" class="section-fade">
          <div class="hint-banner"><Icon name="info" /> 같은 단축키도 <strong>현재 활성 탭</strong>에 따라 동작이 달라집니다.
            예: <kbd>Ctrl+Z</kbd>는 Editor 탭에서는 편집 Undo, T2I/I2I/Inpaint에서는 프롬프트 칸·프롬프트 패널 버튼
            (또는 포커스가 없을 때) 프롬프트 Undo — 그 밖의 입력칸은 그 칸의 실행 취소.
            전역 키는 모든 탭에서 동일.
          </div>
          <div class="glass-card">
            <label>전역 단축키</label>
            <div class="shortcut-grid">
              <div class="s-row"><span>설정 저장</span><kbd>Ctrl + S</kbd></div>
              <div class="s-row"><span>이미지 생성</span><kbd>Ctrl + G</kbd></div>
              <div class="s-row"><span>모달/패널 닫기</span><kbd>Esc</kbd></div>
              <div class="s-row"><span>히스토리 새로고침</span><kbd>F5</kbd></div>
            </div>
          </div>
          <div class="glass-card mt-16">
            <label>히스토리 네비게이션</label>
            <div class="shortcut-grid">
              <div class="s-row"><span>이전 / 다음 이미지</span><kbd><Icon name="arrow-up" /><Icon name="arrow-down" /></kbd></div>
              <div class="s-row">
                <span>최상단 / 최하단으로 점프 (보조키 + ↑↓)</span>
                <select v-model="historyJumpModifier" @change="saveHistoryJumpModifier" class="hjm-select">
                  <option value="shiftKey">Shift</option>
                  <option value="ctrlKey">Ctrl</option>
                  <option value="altKey">Alt</option>
                </select>
              </div>
            </div>
          </div>
          <div class="glass-card mt-16">
            <label>에디터 탭 단축키</label>
            <div class="shortcut-grid">
              <div class="s-row"><span>파일 열기</span><kbd>Ctrl + O</kbd></div>
              <div class="s-row"><span>클립보드 붙여넣기</span><kbd>Ctrl + V</kbd></div>
              <div class="s-row"><span>편집 사본 저장 (원본 보존)</span><kbd>Ctrl + S</kbd></div>
              <div class="s-row"><span>다른 이름으로 저장</span><kbd>Ctrl + Shift + S</kbd></div>
              <div class="s-row"><span>편집 Undo</span><kbd>Ctrl + Z</kbd></div>
              <div class="s-row"><span>편집 Redo</span><kbd>Ctrl + Y</kbd></div>
              <div class="s-row"><span>선택 해제</span><kbd>Esc</kbd></div>
              <div class="s-row"><span>이미지 확대/축소</span><kbd>마우스 휠</kbd></div>
              <div class="s-row"><span>이미지 회전 (5°)</span><kbd>Shift + 휠</kbd></div>
              <div class="s-row"><span>확대/회전/위치 초기화</span><kbd>Ctrl 빠르게 2회</kbd></div>
              <div class="s-row"><span>화면 이동 (팬)</span><kbd>Alt + 드래그</kbd></div>
              <div class="s-row"><span>변환 초기화 (대체)</span><kbd>Alt + 더블클릭</kbd></div>
            </div>
          </div>
          <div class="glass-card mt-16">
            <label>프롬프트 편집 단축키</label>
            <div class="shortcut-grid">
              <div class="s-row"><span>프롬프트 Undo</span><kbd>Ctrl + Z</kbd></div>
              <div class="s-row"><span>프롬프트 Redo</span><kbd>Ctrl + Y / Ctrl + Shift + Z</kbd></div>
              <div class="s-row"><span>자동완성 이동</span><kbd><Icon name="arrow-up" /><Icon name="arrow-down" /></kbd></div>
              <div class="s-row"><span>자동완성 선택</span><kbd>Tab / Enter</kbd></div>
              <div class="s-row"><span>자동완성 닫기</span><kbd>Esc</kbd></div>
            </div>
          </div>
        </div>

        <!-- 7. Anima Guard -->
        <div v-show="currentTab === 'guard'" data-settings-tab="guard" class="section-fade">
          <div class="hint-banner">
            자동 해상도와 고해상도 배율 적용 시 이미지 비율을 유지하면서 최종 크기를 제한합니다.
            값은 SD 호환을 위해 저장할 때 8배수로 정렬됩니다.
          </div>
          <div class="glass-card">
            <label>Anima 해상도 가드</label>
            <div class="toggle-grid">
              <div class="toggle-row">
                <span>해상도 제한 활성화</span>
                <ToggleSwitch :model-value="animaGuardEnabled"
                  @update:model-value="animaGuardEnabled = $event; saveAnimaGuardSettings()" />
              </div>
            </div>
            <div class="defaults-grid mt-16" :class="{ 'guard-fields-disabled': !animaGuardEnabled }">
              <div class="def-field">
                <span>최대 총 면적 기준 (정사각형 한 변)</span>
                <input type="number" min="256" max="8192" step="8"
                  v-model.number="animaGuardMaxAreaSide" :disabled="!animaGuardEnabled"
                  @change="saveAnimaGuardSettings" />
              </div>
              <div class="def-field">
                <span>긴 한 변 최대값 (px)</span>
                <input type="number" min="256" max="8192" step="8"
                  v-model.number="animaGuardMaxSide" :disabled="!animaGuardEnabled"
                  @change="saveAnimaGuardSettings" />
              </div>
            </div>
            <div class="info-stack mt-16">
              <div class="info-row">
                <span class="desc">현재 총 픽셀 한도</span>
                <span class="val-badge">{{ animaGuardMaxAreaSide }} × {{ animaGuardMaxAreaSide }} · {{ animaGuardMegapixels }} MP</span>
              </div>
              <div class="info-row">
                <span class="desc">긴 변 한도</span>
                <span class="val-badge">{{ animaGuardMaxSide }} px</span>
              </div>
            </div>
            <button class="btn-pill mt-16" @click="resetAnimaGuardSettings">안전 기본값으로</button>
          </div>
        </div>

        <!-- 8. 기본값 설정 (탭별) -->
        <div v-show="currentTab === 'defaults'" data-settings-tab="defaults" class="section-fade">
          <!-- UI 크기 조절 -->
          <div class="glass-card">
            <label>UI 크기 (전역 배율)</label>
            <div class="def-field-wide">
              <div class="slider-meta-head">
                <span>폰트 · 아이콘 · 패딩 비례 확대</span>
                <span class="slider-value-chip">{{ Math.round(uiScale * 100) }}%</span>
              </div>
              <input type="range" v-motif-range min="0.8" max="1.5" step="0.05" v-model.number="uiScale"
                @input="onUiScaleChange()" @change="onUiScaleChange(true)" class="w-slider" />
              <div class="scale-presets">
                <button v-for="p in [0.9, 1.0, 1.1, 1.2, 1.3]" :key="p"
                  class="scale-btn"
                  :class="{ active: Math.abs(uiScale - p) < 0.025 }"
                  @click="uiScale = p; onUiScaleChange(true)">
                  {{ Math.round(p * 100) }}%
                </button>
              </div>
            </div>
          </div>

          <div class="glass-card mt-16">
            <label>T2I 기본값 <span class="sync-badge" v-if="t2iSynced">동기화됨</span></label>
            <p class="card-note">앱을 시작할 때 비어 있는 칸(첫 실행이면 전부)에 채웁니다. '전역 저장'을 누르면 스텝 · CFG · 너비 · 높이 · Seed 는 현재 T2I 값으로 함께 갱신됩니다. Denoising 은 I2I 화면의 처음 값입니다.</p>
            <div class="defaults-grid mt-12">
              <div class="def-field"><span>스텝</span><input type="number" v-model.number="defaults.steps" /></div>
              <div class="def-field"><span>CFG</span><input type="number" v-model.number="defaults.cfg" step="0.5" /></div>
              <div class="def-field"><span>너비</span><input type="number" v-model.number="defaults.width" /></div>
              <div class="def-field"><span>높이</span><input type="number" v-model.number="defaults.height" /></div>
              <div class="def-field"><span>Seed</span><input type="text" v-model="defaults.seed" /></div>
              <div class="def-field"><span>Denoising (I2I)</span><input type="number" v-model.number="defaults.denoising" step="0.05" /></div>
              <div class="def-field"><span>Sampler</span>
                <CustomSelect v-model="defaults.sampler" :options="['', ...samplerList]" placeholder="Auto" />
              </div>
              <div class="def-field"><span>Scheduler</span>
                <CustomSelect v-model="defaults.scheduler" :options="['', ...schedulerList]" placeholder="Auto" />
              </div>
            </div>
            <button class="btn-pill mt-16" @click="syncFromT2I">T2I에서 가져오기</button>
          </div>

          <div class="glass-card mt-16">
            <label>에디터 기본값</label>
            <p class="card-note">에디터의 마스크 브러시 크기 · 효과 세기 · YOLO 신뢰도 · 자석 올가미 스냅 반경의 처음 값입니다. 에디터에서 직접 바꾼 값은 그대로 둡니다.</p>
            <div class="defaults-grid mt-12">
              <div class="def-field"><span>브러시 크기</span><input type="number" v-model.number="defaults.brushSize" /></div>
              <div class="def-field"><span>효과 세기</span><input type="number" v-model.number="defaults.effectStrength" /></div>
              <div class="def-field"><span>YOLO 신뢰도</span><input type="number" v-model.number="defaults.yoloConf" step="0.05" /></div>
              <div class="def-field"><span>스냅 반경</span><input type="number" v-model.number="defaults.snapRadius" /></div>
            </div>
            <div class="def-field-wide mt-16">
              <div class="slider-meta-head">
                <span>사이드 패널 너비</span>
                <span class="slider-value-chip">{{ editorSidePanelWidth }}px</span>
              </div>
              <input type="range" v-motif-range min="200" max="500" step="10" v-model.number="editorSidePanelWidth"
                @input="onSidePanelWidthChange()" @change="onSidePanelWidthChange(true)" class="w-slider" />
            </div>
          </div>

          <div class="glass-card mt-16">
            <label>확장 기본값 <span class="sync-badge">첫 실행 시에만</span></label>
            <p class="card-note">저장된 생성 설정이 없는 첫 실행에만 적용합니다. 그 뒤로는 마지막으로 쓴 켜짐/꺼짐 상태를 그대로 복원합니다. NegPiP 는 항상 켜져 있습니다.</p>
            <div class="toggle-grid mt-12">
              <label class="toggle-row"><span>Hires.fix 기본 활성화 (첫 실행 시에만)</span><input type="checkbox" v-model="defaults.hires_enabled" /></label>
              <label class="toggle-row"><span>ADetailer 기본 활성화 (첫 실행 시에만)</span><input type="checkbox" v-model="defaults.ad_enabled" /></label>
              <label class="toggle-row"><span>SAM3 기본 활성화 (첫 실행 시에만)</span><input type="checkbox" v-model="defaults.sam3_enabled" /></label>
            </div>
          </div>
          <div class="btn-row-2 mt-16">
            <button class="btn-pill primary" @click="saveDefaultsNow">기본값 저장</button>
            <button class="btn-pill" @click="resetDefaultsToFactory">초기 상태로</button>
          </div>
        </div>

        <!-- 데이터 · 백업 — 설정 백업/복원 · 앱 재시작 · 프리셋 공유 (components/SettingsDataBackup.vue) -->
        <div v-show="currentTab === 'data'" data-settings-tab="data" class="section-fade">
          <SettingsDataBackup />
        </div>

        <!-- 9. AI Assist (5-LLM) -->
        <div v-show="currentTab === 'ollama'" data-settings-tab="ollama" class="section-fade">
          <div class="glass-card">
            <label>AI 어시스트 공급자 설정</label>
            <div class="input-stack">
              <div class="input-unit">
                <span class="unit-label">공급자</span>
                <select
                  v-model="aiAssistProvider"
                  class="policy-select ai-provider-select"
                  aria-label="AI 어시스트 공급자"
                  @change="onAiAssistProviderChange"
                >
                  <option v-for="item in AI_ASSIST_PROVIDERS" :key="item.id" :value="item.id">
                    {{ item.label }}
                  </option>
                </select>
              </div>
              <div class="input-unit mt-12">
                <span class="unit-label">서버 URL</span>
                <input
                  v-if="aiAssistProvider === 'ollama'"
                  v-model="ollamaUrl"
                  @change="saveOllamaUrl"
                  :placeholder="DEFAULT_OLLAMA_URL"
                />
                <input
                  v-else
                  v-model.trim="aiAssistUrl"
                  :readonly="aiAssistIsCloud && !aiAssistCanManageKeys"
                  :placeholder="aiAssistProviderInfo.defaultUrl"
                  :title="aiAssistIsCloud && !aiAssistCanManageKeys ? '웹 모드에서는 기본 API 주소를 사용합니다.' : undefined"
                  @change="saveAiAssistProfile"
                />
              </div>
              <div class="input-unit mt-12">
                <span class="unit-label">모델</span>
                <template v-if="aiAssistProvider === 'ollama'">
                  <CustomSelect v-if="ollamaModels.length" v-model="ollamaModel" :options="ollamaModels" placeholder="모델 선택..." @update:modelValue="saveOllamaModel" />
                  <input v-else v-model="ollamaModel" @change="saveOllamaModel" placeholder="gemma4:e4b, qwen3.5:9b 등" />
                </template>
                <template v-else>
                  <CustomSelect
                    v-if="aiAssistModels.length"
                    v-model="aiAssistModel"
                    :options="aiAssistModels"
                    placeholder="모델 선택..."
                    @update:modelValue="saveAiAssistProfile"
                  />
                  <input
                    v-else
                    v-model.trim="aiAssistModel"
                    :placeholder="aiAssistProviderInfo.modelPlaceholder"
                    @change="saveAiAssistProfile"
                  />
                </template>
              </div>

              <div v-if="aiAssistIsCloud" class="ai-key-box mt-12">
                <div class="ai-key-status-row">
                  <span class="unit-label">API 키 상태</span>
                  <span class="ai-key-badge" :class="aiKeySourceClass" role="status">
                    {{ aiKeySourceLabel }}<template v-if="aiKeyMasked"> · {{ aiKeyMasked }}</template>
                  </span>
                </div>
                <form v-if="aiAssistCanManageKeys" class="ai-key-form" @submit.prevent="submitAiAssistKey">
                  <input
                    ref="aiKeyInputRef"
                    type="password"
                    required
                    autocomplete="new-password"
                    spellcheck="false"
                    aria-label="AI 어시스트 API 키"
                    :disabled="aiKeyPending"
                    :placeholder="aiKeyConfigured ? (aiKeyMasked || '••••••••') : 'API 키 입력 (로컬 보안 저장소)'"
                  />
                  <button type="submit" class="btn-pill compact primary" :disabled="aiKeyPending">키 저장</button>
                  <button
                    type="button"
                    class="btn-pill compact"
                    :disabled="aiKeyPending || aiKeySource !== 'vault'"
                    @click="removeAiAssistKey"
                  >키 삭제</button>
                </form>
                <p v-else class="rec-note">API 키 저장·삭제는 데스크톱 앱에서 관리할 수 있습니다.</p>
                <p v-if="aiKeyError" class="ai-conn-error" role="alert">{{ aiKeyError }}</p>
              </div>

              <label v-if="aiAssistProvider === 'ollama'" class="ollama-unload-row mt-12">
                <input type="checkbox" v-model="ollamaUnloadOnGen" @change="saveOllamaUnloadOnGen" />
                <span>이미지 생성 시 LLM 언로드 (VRAM 확보) — 12B 등 큰 모델 + SD 공유 시 권장</span>
              </label>
            </div>
            <div class="btn-row-2 mt-16">
              <button
                type="button"
                class="btn-pill primary"
                :disabled="ollamaTesting || ollamaLoadingModels"
                @click="testAiAssistConnection"
              >{{ ollamaTesting ? '테스트 중…' : '연결 테스트' }}</button>
              <button
                type="button"
                class="btn-pill"
                :disabled="ollamaTesting || ollamaLoadingModels"
                @click="refreshAiAssistModels"
              >{{ ollamaLoadingModels ? '불러오는 중…' : '모델 새로고침' }}</button>
            </div>
            <div
              v-if="aiConnResult"
              class="ai-conn-pill mt-12"
              :class="{ ok: aiConnResult.ok, fail: !aiConnResult.ok }"
              role="status"
            >
              <span class="ai-conn-dot" aria-hidden="true"></span>
              <span class="ai-conn-text">{{ aiConnResult.ok ? aiConnResult.message : aiConnResult.error }}</span>
              <span v-if="aiConnResult.ok && aiConnResult.latencyMs > 0" class="ai-conn-latency">{{ aiConnResult.latencyMs }}ms</span>
            </div>
            <div class="info-row mt-12" v-if="activeAiAssistModels.length">
              <span class="desc">사용 가능한 모델 ({{ activeAiAssistModels.length }})</span>
              <span class="val-badge">{{ activeAiAssistModel || activeAiAssistModels[0] }}</span>
            </div>
          </div>
          <div v-if="aiAssistProvider === 'ollama'" class="glass-card mt-16">
            <label>추천 모델 — 전부 이미지를 보는(vision) 모델</label>
            <div class="recommend-grid">
              <button v-for="rec in OLLAMA_RECOMMENDED" :key="rec.name" type="button" class="rec-item"
                :class="{ best: rec.best, installed: isOllamaModelInstalled(rec.name), selected: ollamaModel === rec.name }"
                :title="isOllamaModelInstalled(rec.name) ? '설치됨 — 눌러서 선택' : `설치 안 됨 — ollama pull ${rec.name}`"
                @click="pickRecommendedOllamaModel(rec.name)">
                <span class="rec-main">
                  <span class="rec-name">{{ rec.name }}<span v-if="isOllamaModelInstalled(rec.name)" class="rec-tag">설치됨</span></span>
                  <span class="rec-desc">{{ rec.desc }}</span>
                </span>
                <span class="rec-vram">{{ rec.vram }}</span>
              </button>
            </div>
            <div class="rec-note mt-12">
              대화 탭에서 이미지를 첨부하거나 캡션을 뽑으려면 이미지를 보는 모델이어야 합니다.
              SD 와 VRAM 을 나눠 쓰면 4b~8b 급을, 24GB 급 GPU 면 27b·32b 도 됩니다.<br/>
              설치는 <code>ollama pull {{ ollamaModel || RECOMMENDED_OLLAMA_MODEL }}</code>
            </div>
          </div>
          <AiAssistInstructionsSettings />
        </div>
      </div>
    </main>
  </div>
</template>

<script setup lang="ts">
import { vMotifRange } from '../theme/controls/motifRange'
import { ref, reactive, computed, nextTick, onMounted, onUnmounted, onActivated, onDeactivated, watch } from 'vue'
import { useTabDefaultsEditor } from '../composables/useTabDefaultsEditor'
import { useWorkspaceFamily } from '../composables/useWorkspaceFamily'
import { createLatestRequest, wasAbandoned } from '../utils/bridgeRequest'
import { routes } from '../router.js'
import { searchSettings, type SettingSearchEntry } from '../utils/settingsSearch'
import { requestAction, useWidgetStore } from '../stores/widgetStore.js'
import { vHostDialog } from '../utils/hostDialogs'
import { isImeComposing } from '../utils/imeComposition'
import {
  appUpdateState,
  initialiseAppUpdates,
  openAppRelease,
  runAppUpdateAction,
} from '../stores/appUpdateStore'
import { getStudioClient, replyData, StudioClientError, type StudioClient } from '../studio/client'
import CustomSelect from '../components/CustomSelect.vue'
import { PREVIEW_THUMB_PRESETS, normalizePreviewThumbWidth } from '../composables/useHistoryThumbs'
import ToggleSwitch from '../components/ToggleSwitch.vue'
import ColorField from '../components/ColorField.vue'
import ModelDownloadsSettings from '../components/ModelDownloadsSettings.vue'
import H3CacheSettings from '../components/H3CacheSettings.vue'
import SettingsDataBackup from '../components/SettingsDataBackup.vue'
import SpectrumSettings from '../components/SpectrumSettings.vue'
import ForgeOptionOverridesSettings from '../components/ForgeOptionOverridesSettings.vue'
import ComfyCompatibilitySettings from '../components/ComfyCompatibilitySettings.vue'
import ComfyWorkflowControls from '../components/ComfyWorkflowControls.vue'
import AiAssistInstructionsSettings from '../components/AiAssistInstructionsSettings.vue'
import MenuControls from '../components/workspace/menu/MenuControls.vue'
import GenerationLoaderSettings from '../components/GenerationLoaderSettings.vue'
import StudioAppearance from '../theme/controls/StudioAppearance.vue'
import { DEFAULT_PRESET, EDITABLE_KEYS, PRESETS, PRESET_IDS, type EditableKey } from '../theme/presets'
import {
  getThemeState,
  isArtworkPreset,
  reconcileTheme,
  resolveTheme,
  setTheme,
  subscribeTheme,
  type ThemePersistPayload,
} from '../theme/applyTheme'
import { getArtworkUrl } from '../theme/artworkAssets'
import {
  DEFAULT_ICON_ANIMATION_STYLE,
  ICON_ANIMATION_OPTIONS,
  applyIconAnimationStyle,
  type IconAnimationStyle,
} from '../theme/iconAnimationPreference'
import {
  DEFAULT_OLLAMA_URL,
  findInstalledModel,
  isOllamaModelInstalled as isInstalledOllamaModel,
  resolveInstalledModel,
  storedOllamaModel,
  storedOllamaUrl,
} from '../utils/ollamaPrefs'
import { mirrorPrefsToStorage } from '../utils/uiPrefMirror'
import {
  galleryShowMetadata,
  persistUiPrefs,
  restoreUiFlagsFromPrefs,
  setGalleryShowMetadata,
  setTagBlockMode,
  tagBlockMode,
} from '../composables/uiPrefs'
import type { ActionName } from '../types/bridge'

interface SubTab {
  id: string
  label: string
  icon: string
  summary: string
  keywords: string
}

type ForgePathKey = 'checkpoint_dir' | 'lora_dir' | 'vae_dir' | 'text_encoder_dir'

interface ForgePathEntry {
  exists: boolean
  count: number
}

type RuntimeEngineId = 'forge' | 'comfyui'
type RuntimeAction = 'install' | 'update' | 'check_update' | 'start' | 'stop' | 'use'
type RuntimeConfigAction = 'set_auto_start' | 'save_extension_dir' | 'install_extension'
  | 'set_install_root' | 'use_managed_install' | 'set_primary_model_engine' | 'set_extra_args' | 'set_launch_options'
type RuntimeExtensionAction = 'check_extension' | 'update_extension'

interface RuntimeExtensionState {
  id: string
  name: string
  repoUrl: string
  version: string
  updateAvailable: boolean
  status: string
  busy: boolean
}

interface RuntimeEngineState {
  engine: RuntimeEngineId
  name: string
  installed: boolean
  running: boolean
  healthy: boolean
  busy: boolean
  active: boolean
  autoStart: boolean
  sourceMode: 'managed' | 'existing'
  existingRoot: string
  root: string
  installRoot: string
  sourceRoot: string
  pythonPath: string
  dataRoot: string
  modelPaths: Record<string, string[]>
  apiUrl: string
  version: string
  updateAvailable: boolean
  updateStatus: string
  extensionDir: string
  extensionDirExternal: boolean
  extensionWritable: boolean | null
  extensions: RuntimeExtensionState[]
  message: string
  /** 사용자가 덧붙이는 실행 인자 — 한 줄 문자열. 기동 직전에 쪼개진다. */
  extraArgs: string
  /** 연결한 설치의 실행 배치 파일(webui-user.bat / run_nvidia_gpu*.bat) 인자를 자동으로 가져올지 */
  importLaunchArgs: boolean
  /** ComfyUI: `--fast fp16_accumulation` 빠른 실행 */
  fastFp16: boolean
  /** 배치 파일에서 가져와 실제로 붙는 인자 (앱이 정하는 것은 뺀 뒤) */
  detectedArgs: string
  detectedArgsSource: string
  detectedArgsDropped: string
}

type GenerationApiEngine = 'webui' | 'comfyui'

interface GenerationApiTarget {
  localKey: string
  id: string
  name: string
  engine: GenerationApiEngine
  url: string
  enabled: boolean
  workflowPath: string
  img2imgWorkflowPath: string
}

interface GenerationApiJob {
  id: string
  mode: string
  target: string
  status: string
}

// 템플릿 인라인 핸들러(82·146행)가 window.localStorage를 참조 — 셋업 스코프에 노출
const window = globalThis.window
let settingsStudioClient: StudioClient | null = null

async function studioClient(): Promise<StudioClient> {
  if (!settingsStudioClient) settingsStudioClient = await getStudioClient()
  return settingsStudioClient
}

const subTabs: SubTab[] = [
  // keywords: 사용자 검색 시 라벨 외에도 매칭할 한/영 키워드들
  { id: 'general',   label: '일반',       icon: 'settings', summary: '앱 상태, 미리보기 품질, VRAM 및 출력 저장 정책을 관리합니다.', keywords: 'general 일반 시스템 코어 버전' },
  { id: 'updates',   label: '앱 업데이트', icon: 'download', summary: '공식 GitHub 릴리스 확인, 자동 업데이트 점검 및 패치 노트를 봅니다.', keywords: 'update 업데이트 github release 릴리스 패치노트 버전 알림 재시작' },
  { id: 'api',       label: '네트워크',   icon: 'globe',    summary: '인증 생성 API 게이트웨이와 허용된 원격 백엔드 연결을 설정합니다.', keywords: 'network api 네트워크 webui comfy url 백엔드 연결' },
  { id: 'runtimes',  label: '런타임 · 엔진', icon: 'cpu',   summary: 'Forge Neo · ComfyUI 설치, 실행 옵션, 모델 메인 소스 및 확장을 관리합니다.', keywords: 'runtime engine forge neo comfyui install update start stop extension 확장 설치 업데이트 실행' },
  { id: 'models',    label: '모델 다운로드', icon: 'download', summary: '기능별 모델 다운로드, ComfyUI 가속 정책, H3 캐시 및 호환성을 관리합니다.', keywords: 'model download anima krea2 h3 cache 모델 다운로드 영상 캐시 인코딩 텍스트 인코더 vae' },
  { id: 'forge',     label: 'Forge',      icon: 'package',  summary: 'Forge Neo 모델 디렉터리와 요청별 sam-extra 옵션 덮어쓰기를 설정합니다.', keywords: 'forge neo checkpoint model lora vae te text encoder 경로 폴더 모델 로라 sam-extra 옵션 설정 덮어쓰기 override 상주 resident fp32 캐시 dedup separable sparse dave' },
  { id: 'prompt',    label: '로직',       icon: 'pencil',   summary: '프롬프트 자동 정리, 태그 블록 표시, 갤러리 메타데이터 동작을 정합니다.', keywords: 'logic 로직 프롬프트 와일드카드 wildcard 제외 exclude 조건부 history 히스토리' },
  { id: 'tabs',      label: '워크스페이스', icon: 'layers', summary: '왼쪽 내비게이션 레일에 표시되는 작업 탭의 순서를 조정합니다.', keywords: 'workspace 워크스페이스 탭 순서 tab order layout' },
  { id: 'theme',     label: '테마',       icon: 'palette',  summary: '기본 · 아트워크 프리셋, 배경 모션, 아이콘 애니메이션과 강조색을 고릅니다.', keywords: 'theme 테마 색 컬러 다크 라이트 강조색 accent color dark light icon 아이콘 animation 애니메이션 claude 클로드 gpt 아트워크 배경 모션 코스모스 보태니컬 어비설 엠버 와시 글레이셔 cosmos botanical abyssal ember washi glacier artwork motion' },
  { id: 'shortcuts', label: '단축키',     icon: 'keyboard', summary: '전역, 히스토리, 에디터, 프롬프트 편집에서 사용하는 키보드 단축키 안내입니다.', keywords: 'hotkeys shortcuts 단축키 키보드 ctrl shift z y s g' },
  { id: 'guard',     label: '가드',       icon: 'shield',   summary: '자동 해상도와 고해상도 배율 적용 시 최대 픽셀 한도를 안전하게 제한합니다.', keywords: 'anima guard 가드 자동 해상도 제한 최대 면적 픽셀 긴 변 resolution cap vram oom' },
  { id: 'defaults',  label: '기본값',     icon: 'sliders',  summary: 'UI 전역 배율과 T2I · 에디터 · 확장 기능의 초기 기본값을 조정합니다.', keywords: 'defaults 기본값 t2i i2i inpaint 해상도 steps cfg sampler 시드 denoising editor 에디터 브러시 yolo 스냅' },
  { id: 'data',      label: '데이터 · 백업', icon: 'save',  summary: '설정 ZIP 백업 · 복원, 앱 재시작 및 생성 · 캐릭터 프리셋을 공유합니다.', keywords: 'backup restore 백업 복원 내보내기 가져오기 export import zip 재시작 restart preset 프리셋 공유 캐릭터 character' },
  { id: 'ollama',    label: 'AI 어시스트', icon: 'sparkles', summary: '로컬 Ollama 연결, 비전 추천 모델 선택 및 AI 어시스트 사용자 지침을 관리합니다.', keywords: 'ollama ai assist 어시스트 자동완성 번역 사용자 지침 공통 태그 확장 추천 자연어 캡션 영문 장면 창의 네거티브 자동 변환' },
]
const currentTab = ref('general')
const activeSubTab = computed(() => subTabs.find(t => t.id === currentTab.value) ?? subTabs[0])
const { globalAcceleration: acceleration, setAcceleration, openHubOnStart, setOpenHubOnStart } = useWorkspaceFamily()
function normalizeTorchCompileMode(value: string): 'off' | 'inductor_dynamic' | 'inductor_static' {
  if (value === 'inductor_dynamic' || value === 'inductor_static') return value
  return 'off'
}
function applyComfyLosslessArgs(presetArgs: string) {
  runtimeExtraArgsDrafts.comfyui = presetArgs
  runtimeExtraArgsDirty.comfyui = presetArgs.trim() !== (runtimeEngines.comfyui.extraArgs || '').trim()
}
const accelerationSwitches = [
  { key: 'compile_vae', label: 'VAE 전용 torch.compile (무손실 · LoRA 변경 무관)' },
  { key: 'fast_png_transfer', label: '빠른 PNG 전송 (무손실 · ComfyUI 중복 저장 생략)' },
  { key: 'disable_live_preview', label: '생성 중 중간 프리뷰 끄기 (무손실 · GPU 동기화 제거)' },
  { key: 'fp32_stream', label: 'MOSS FP32 Stream' },
  { key: 'spectrum', label: 'Spectrum 가속 (Opt-in)' },
  { key: 'qwen2d_vae', label: 'Anima Qwen2D VAE' },
  { key: 'h3_first_block_cache', label: 'H3 FirstBlockCache' },
  { key: 'h3_pdmd_4step', label: 'H3 PDMD 4-step' },
  { key: 'h3_motion_booster', label: 'H3 MotionBooster V2' },
] as const
const creatorPackStates: Record<string, string> = {
  no_comfy_root: '설정된 로컬 ComfyUI 폴더가 없습니다.',
  missing: '미설치', unowned_conflict: '같은 이름의 사용자 설치 폴더가 있습니다.',
  up_to_date: '최신 버전', outdated: '업데이트 가능', tampered: '설치 파일 변경됨',
}
const creatorPackMessage = ref('상태 확인 대기')
const creatorPackBusy = ref(false)
const creatorPackCanSync = ref(false)
const packRequest = createLatestRequest<{
  requestId: string; status?: string; installedVersion?: string; restartRequired?: boolean; canSync?: boolean; error?: string
}>({ prefix: 'creator-pack', timeoutMs: 30000 })
async function requestCreatorPack(sync: boolean) {
  if (creatorPackBusy.value || (sync && (generationApiWebMode || !creatorPackCanSync.value))) return
  creatorPackBusy.value = true
  creatorPackMessage.value = sync ? '동기화 중…' : '상태 확인 중…'
  const ticket = packRequest.begin()
  if (sync) requestAction('creator_pack_sync', { requestId: ticket.id })
  else requestAction('creator_pack_status', { requestId: ticket.id })
  const result = await ticket.done
  if (wasAbandoned(ticket.outcome())) return
  creatorPackBusy.value = false
  creatorPackCanSync.value = result?.canSync === true
  creatorPackMessage.value = result ? (result.error || [
    creatorPackStates[result.status || ''] || '상태를 확인할 수 없습니다.',
    result.installedVersion && `v${result.installedVersion}`,
    result.restartRequired && 'ComfyUI를 재시작하면 변경 사항이 적용됩니다.',
  ].filter(Boolean).join(' · ')) : '응답이 없습니다. 연결을 확인한 뒤 상태를 새로고침하세요.'
}
watch(currentTab, tab => { if (tab === 'models') requestCreatorPack(false) })
const settingsSearch = ref('')
const searchInputRef = ref<HTMLInputElement | null>(null)
const settingsBodyRef = ref<HTMLElement | null>(null)
const settingEntries = ref<SettingSearchEntry[]>([])
const settingMatches = computed(() => searchSettings(settingEntries.value, settingsSearch.value))
const settingElements = new Map<string, HTMLElement>()
let settingsObserver: MutationObserver | undefined
let indexLabelsTimer: ReturnType<typeof setTimeout> | null = null
let settingHighlight: HTMLElement | null = null
function scheduleIndexSettingLabels() {
  if (indexLabelsTimer) clearTimeout(indexLabelsTimer)
  indexLabelsTimer = setTimeout(() => {
    indexLabelsTimer = null
    indexSettingLabels()
  }, 250)
}
function connectSettingsObserver() {
  if (!settingsObserver) settingsObserver = new MutationObserver(scheduleIndexSettingLabels)
  if (settingsBodyRef.value) settingsObserver.observe(settingsBodyRef.value, { childList: true, subtree: true })
}
function disconnectSettingsObserver() {
  if (indexLabelsTimer) { clearTimeout(indexLabelsTimer); indexLabelsTimer = null }
  settingsObserver?.disconnect()
}
// Most tabs already use v-show; index their labels without mounting extra tools,
// reading input values (API secrets), or maintaining a second list of controls.
function indexSettingLabels() {
  const entries: SettingSearchEntry[] = []
  settingElements.clear()
  for (const section of settingsBodyRef.value?.querySelectorAll<HTMLElement>('[data-settings-tab]') || []) {
    const tab = section.dataset.settingsTab || ''
    const seen = new Set<string>()
    const labels = section.querySelectorAll<HTMLElement>('label, h2, h3, strong, [data-setting-label], .toggle-row > span, .def-field > span, .desc, .s-row > span, .field-label, .runtime-meta > span')
    for (const element of labels) {
      const title = (element.textContent || '').replace(/\s+/g, ' ').trim()
      if (!title || title.length > 160 || seen.has(title)) continue
      seen.add(title)
      const id = `${tab}-${entries.length}`
      entries.push({ id, tab, title, keywords: element.dataset.keywords || (title === '어텐션 모드' ? 'attention SDPA 무손실 SageAttention 품질' : subTabs.find(t => t.id === tab)?.label) })
      settingElements.set(id, element)
    }
  }
  // The download panel is deliberately lazy so searching never queries disks.
  for (const title of ['기능별 모델 다운로드', 'H3 인코딩 캐시', '최대 용량 (GB)', '최대 항목 수', '캐시 비우기',
    'Spectrum 가속 · 실험 기능', 'ComfyUI 호환 조합 안내', 'ComfyUI 워크플로 도구', 'ComfyUI 모델 가속 · 정밀도 정책',
    '어텐션 모드', 'torch.compile 무손실 커널 퓨전', ...accelerationSwitches.map(o => o.label),
    '앱 시작 시 모델 허브 먼저 열기', '확장 노드 팩 (ur_iv_creator_pack)', '데스크톱 동기화']) {
    if (!entries.some(entry => entry.tab === 'models' && entry.title === title)) entries.push({
      id: `models-${title}`, tab: 'models', title,
      keywords: title === '어텐션 모드'
        ? 'attention SDPA 무손실 SageAttention 품질'
        : title === 'torch.compile 무손실 커널 퓨전'
          ? 'torch.compile inductor dynamic autotune 속도 무손실 컴파일'
          : undefined,
    })
  }
  settingEntries.value = entries
}
async function revealSetting(entry: SettingSearchEntry, focus = false) {
  currentTab.value = entry.tab
  await nextTick()
  indexSettingLabels()
  const refreshed = settingEntries.value.find(item => item.tab === entry.tab && item.title === entry.title)
  const element = refreshed ? settingElements.get(refreshed.id) : undefined
  settingHighlight?.classList.remove('settings-search-hit')
  if (!element) return
  settingHighlight = element.closest<HTMLElement>('.toggle-row, .def-field, .generation-api-field, .forge-path-row, .runtime-meta') || element
  settingHighlight.classList.add('settings-search-hit')
  settingHighlight.scrollIntoView({ block: 'center', behavior: 'auto' })
  if (focus) {
    settingHighlight.setAttribute('tabindex', '-1')
    settingHighlight.focus({ preventScroll: true })
  }
}
const filteredSubTabs = computed(() => {
  const q = settingsSearch.value.trim().toLowerCase()
  if (!q) return subTabs
  return subTabs.filter(t =>
    t.label.toLowerCase().includes(q) ||
    (t.keywords || '').toLowerCase().includes(q) ||
    settingMatches.value.some(entry => entry.tab === t.id)
  )
})
// 검색 결과가 1개면 자동 선택
watch(filteredSubTabs, (val) => {
  if (settingsSearch.value && val.length === 1 && currentTab.value !== val[0].id) {
    currentTab.value = val[0].id
  }
})
watch(settingsSearch, query => {
  settingHighlight?.classList.remove('settings-search-hit')
  if (!query.trim()) return
  const first = settingMatches.value[0]
  if (first) void revealSetting(first)
})
let stopCreatorPack: (() => void) | undefined
onMounted(() => {
  stopCreatorPack = onBackendEvent('creatorPackStatus', (json: string) => packRequest.receive(json))
  indexSettingLabels()
  connectSettingsObserver()
})
onActivated(() => {
  indexSettingLabels()
  connectSettingsObserver()
})
onDeactivated(() => {
  disconnectSettingsObserver()
})
onUnmounted(() => {
  packRequest.cancel()
  stopCreatorPack?.()
  disconnectSettingsObserver()
  if (_ollamaBusyTimer) { clearTimeout(_ollamaBusyTimer); _ollamaBusyTimer = null }
})
function onRuntimeExtraArgsEnter(e: KeyboardEvent, engineId: any) {
  if (isImeComposing(e)) return
  void saveRuntimeExtraArgs(engineId)
}
function onRuntimeRepoEnter(e: KeyboardEvent, engineId: any) {
  if (isImeComposing(e)) return
  void installRuntimeExtension(engineId)
}
function focusSearch() {
  searchInputRef.value?.focus()
  searchInputRef.value?.select()
}
const appUpdate = appUpdateState
const appUpdateStatusLabel = computed(() => {
  if (appUpdate.busy) return '확인 중'
  if (appUpdate.updateAvailable) return '업데이트 있음'
  if (appUpdate.developmentBuild && appUpdate.latestVersion) return '개발 빌드'
  if (appUpdate.latestVersion) return '최신 상태'
  return '확인 전'
})
const appUpdateStatusClass = computed(() => ({
  available: appUpdate.updateAvailable,
  current: Boolean(appUpdate.latestVersion && !appUpdate.updateAvailable),
  busy: appUpdate.busy,
}))
function formatUpdateDate(value: string): string {
  if (!value) return '날짜 정보 없음'
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleString('ko-KR')
}
const appUpdatePublishedLabel = computed(() => formatUpdateDate(appUpdate.publishedAt))
const appUpdateCheckedLabel = computed(() => formatUpdateDate(appUpdate.lastCheckedAt))
async function setAppUpdateAutoCheck(value: boolean) {
  try { await runAppUpdateAction('configure', { autoCheck: value }) } catch {}
}
async function checkAppUpdate() {
  try { await runAppUpdateAction('check') } catch {}
}
async function installAppUpdate() {
  try { await runAppUpdateAction('install') } catch {}
}
async function toggleSkipAppUpdate() {
  try {
    await runAppUpdateAction('skip', {
      version: appUpdate.skipped ? '' : appUpdate.latestVersion,
    })
  } catch {}
}
const generationApi = reactive({
  enabled: false,
  running: false,
  bindHost: '127.0.0.1',
  // core/generation_api.py DEFAULT_PORT — 관리형 Forge/ComfyUI 포트 범위 밖
  port: 17990,
  token: '',
  tokenPreview: '',
  listenUrl: '',
  defaultTarget: 'active',
  targets: [] as GenerationApiTarget[],
  recentJobs: [] as GenerationApiJob[],
})
const generationApiLoaded = ref(false)
const generationApiLoading = ref(false)
const generationApiBusy = ref(false)
const generationApiOperationId = ref('')
const generationApiBridgeAvailable = ref(false)
const generationApiNativeOperations = ref(false)
const generationApiStatus = ref('')
const generationApiTokenVisible = ref(false)
const generationApiWebMode = Boolean((window as any).__AISTUDIO_WS_PORT__ || (window as any).__AISTUDIO_WS_URL__)
const generationApiReadOnlyReason = computed(() => {
  if (generationApiWebMode) return '웹 모드에서는 서버·token·원격 target 설정을 변경할 수 없습니다.'
  if (generationApiLoaded.value && !generationApiBridgeAvailable.value) return '현재 백엔드는 생성 API 관리 기능을 제공하지 않습니다.'
  if (generationApiLoaded.value && !generationApiNativeOperations.value) return '이 환경에서는 생성 API 변경 작업이 비활성화되어 있습니다.'
  return ''
})
const generationApiMutationDisabled = computed(() =>
  generationApiBusy.value || generationApiLoading.value || !generationApiLoaded.value
  || !generationApiBridgeAvailable.value || !generationApiNativeOperations.value || generationApiWebMode
)
const generationApiLanExposed = computed(() => {
  const host = generationApi.bindHost.trim().toLowerCase()
  return !['127.0.0.1', 'localhost', '::1'].includes(host)
})
const generationApiBaseUrl = computed(() => {
  if (generationApi.listenUrl) return generationApi.listenUrl.replace(/\/$/, '')
  const configured = generationApi.bindHost.trim()
  const host = ['0.0.0.0', '::', ''].includes(configured) ? '127.0.0.1' : configured
  const displayHost = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host
  return `http://${displayHost}:${generationApi.port}`
})

let generationApiTargetSequence = 0

function parseGenerationApiPayload(raw: unknown): any {
  let payload: any = raw
  for (let i = 0; i < 2 && typeof payload === 'string'; i += 1) {
    payload = JSON.parse(payload || '{}')
  }
  if (payload && typeof payload === 'object' && payload.value !== undefined
    && payload.config === undefined && payload.running === undefined && payload.snapshot === undefined) {
    return parseGenerationApiPayload(payload.value)
  }
  return payload && typeof payload === 'object' ? payload : {}
}

function normalizeGenerationApiTarget(raw: any, index: number): GenerationApiTarget {
  const engine = String(raw?.engine || raw?.type || 'webui').toLowerCase() === 'comfyui'
    ? 'comfyui' as const
    : 'webui' as const
  return {
    localKey: String(raw?.localKey || `api-target-${Date.now()}-${generationApiTargetSequence++}-${index}`),
    id: String(raw?.id || raw?.targetId || ''),
    name: String(raw?.name || raw?.label || ''),
    engine,
    url: String(raw?.url || raw?.apiUrl || raw?.endpoint || ''),
    enabled: raw?.enabled !== false,
    workflowPath: String(raw?.workflowPath || raw?.txt2imgWorkflowPath || ''),
    img2imgWorkflowPath: String(raw?.img2imgWorkflowPath || ''),
  }
}

function applyGenerationApiState(raw: unknown) {
  const payload = parseGenerationApiPayload(raw)
  if (payload.ok === false && !payload.snapshot) throw new Error(String(payload.error || '생성 API 상태를 불러오지 못했습니다.'))
  const snapshot = payload.snapshot && typeof payload.snapshot === 'object' ? payload.snapshot : payload
  const config = snapshot.config && typeof snapshot.config === 'object' ? snapshot.config : snapshot
  const server = snapshot.server && typeof snapshot.server === 'object' ? snapshot.server : snapshot
  if (typeof snapshot.nativeOperations === 'boolean') generationApiNativeOperations.value = snapshot.nativeOperations
  else generationApiNativeOperations.value = !generationApiWebMode

  generationApi.enabled = Boolean(config.enabled ?? config.autoStart ?? generationApi.enabled)
  generationApi.running = Boolean(server.running ?? server.started ?? snapshot.running ?? false)
  generationApi.bindHost = String(config.bindHost ?? config.host ?? generationApi.bindHost ?? '127.0.0.1')
  generationApi.port = Number(config.port ?? generationApi.port ?? 17990)
  generationApi.defaultTarget = String(config.defaultTarget ?? config.default_target ?? 'active') || 'active'
  generationApi.listenUrl = String(server.listenUrl || server.baseUrl || snapshot.listenUrl || snapshot.baseUrl || '')

  const token = String(config.token ?? snapshot.token ?? '')
  const looksRedacted = /[*•]/.test(token)
  if (token && !looksRedacted) generationApi.token = token
  generationApi.tokenPreview = String(config.tokenPreview || snapshot.tokenPreview || (looksRedacted ? token : ''))

  const targets = config.targets ?? snapshot.targets
  if (Array.isArray(targets)) {
    generationApi.targets = targets.map(normalizeGenerationApiTarget)
  }
  const jobs = snapshot.recentJobs ?? snapshot.jobs ?? server.recentJobs
  generationApi.recentJobs = Array.isArray(jobs)
    ? jobs.map((job: any, index: number) => ({
        id: String(job?.id || job?.jobId || `job-${index}`),
        mode: String(job?.mode || job?.task || 'generation'),
        target: String(job?.target || job?.targetId || 'active'),
        status: String(job?.status || job?.state || 'unknown').toLowerCase(),
      }))
    : []
  generationApiLoaded.value = true
}

function showGenerationApiError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error)
  generationApiStatus.value = message
  generationApiBusy.value = false
  requestAction('show_toast', { type: 'error', msg: message })
}

async function loadGenerationApiState() {
  const studio = await studioClient()
  generationApiBridgeAvailable.value = studio.supports('generation_api.snapshot')
    && studio.supports('generation_api.execute')
  if (!studio.supports('generation_api.snapshot')) {
    generationApiLoaded.value = true
    generationApiNativeOperations.value = false
    return
  }
  generationApiLoading.value = true
  try {
    const reply = await studio.invoke('generation_api.snapshot', {})
    applyGenerationApiState(replyData(reply))
  } catch (error) {
    generationApiLoaded.value = true
    showGenerationApiError(error)
  } finally {
    generationApiLoading.value = false
  }
}

async function runGenerationApiAction(action: string, payload: Record<string, unknown> = {}) {
  if (generationApiMutationDisabled.value) return
  generationApiBusy.value = true
  generationApiStatus.value = `${action.replace(/_/g, ' ')} 요청 중…`
  try {
    const studio = await studioClient()
    const reply = await studio.invoke('generation_api.execute', { action, payload })
    const result: any = replyData(reply)
    if (result.ok === false || result.accepted === false) throw new Error(String(result.error || '작업이 거부되었습니다.'))
    // A very fast worker can emit completed before the slot callback returns.
    // Do not overwrite that terminal message with a stale "started" message.
    if (generationApiBusy.value) {
      generationApiOperationId.value = String(result.operationId || '')
      generationApiStatus.value = '작업을 시작했습니다…'
    }
  } catch (error) {
    showGenerationApiError(error)
  }
}

function serializeGenerationApiTarget(target: GenerationApiTarget) {
  return {
    id: target.id.trim(),
    name: target.name.trim(),
    engine: target.engine,
    url: target.url.trim(),
    enabled: target.enabled,
    workflowPath: target.workflowPath.trim(),
    img2imgWorkflowPath: target.img2imgWorkflowPath.trim(),
  }
}

function validateGenerationApiConfig() {
  const port = Number(generationApi.port)
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('PORT는 1024~65535 정수여야 합니다.')
  if (!generationApi.bindHost.trim()) throw new Error('BIND HOST를 입력하세요.')
  const ids = new Set<string>()
  for (const target of generationApi.targets) {
    const id = target.id.trim()
    if (!id || id === 'active' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(id)) {
      throw new Error('TARGET ID는 active 이외의 1~64자 영문·숫자·._- 조합으로 입력하세요.')
    }
    if (ids.has(id)) throw new Error(`중복된 TARGET ID입니다: ${id}`)
    ids.add(id)
    if (!target.name.trim()) throw new Error(`${id}: NAME을 입력하세요.`)
    try {
      const parsed = new URL(target.url.trim())
      if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('protocol')
    } catch {
      throw new Error(`${id}: http:// 또는 https:// API URL을 입력하세요.`)
    }
  }
  if (generationApi.defaultTarget !== 'active' && !ids.has(generationApi.defaultTarget)) {
    throw new Error('DEFAULT TARGET이 현재 target 목록에 없습니다.')
  }
}

async function saveGenerationApiConfig() {
  try {
    validateGenerationApiConfig()
    await runGenerationApiAction('save_config', {
      enabled: generationApi.enabled,
      bindHost: generationApi.bindHost.trim(),
      port: Number(generationApi.port),
      token: generationApi.token,
      defaultTarget: generationApi.defaultTarget,
      targets: generationApi.targets.map(serializeGenerationApiTarget),
    })
  } catch (error) {
    showGenerationApiError(error)
  }
}

function addGenerationApiTarget() {
  const existing = new Set(generationApi.targets.map(target => target.id))
  let suffix = generationApi.targets.length + 1
  while (existing.has(`remote-${suffix}`)) suffix += 1
  generationApi.targets.push(normalizeGenerationApiTarget({
    id: `remote-${suffix}`,
    name: `Remote ${suffix}`,
    engine: 'webui',
    url: 'http://127.0.0.1:7860',
    enabled: true,
  }, generationApi.targets.length))
}

function removeGenerationApiTarget(index: number) {
  const removed = generationApi.targets.splice(index, 1)[0]
  if (removed && generationApi.defaultTarget === removed.id) generationApi.defaultTarget = 'active'
}

function testGenerationApiTarget(target: GenerationApiTarget) {
  runGenerationApiAction('test_target', {
    targetId: target.id.trim(),
    target: serializeGenerationApiTarget(target),
  })
}

function handleGenerationApiEvent(raw: unknown) {
  try {
    const event = parseGenerationApiPayload(raw)
    const eventType = String(event.type || '').toLowerCase()
    if (event.snapshot) applyGenerationApiState(event.snapshot)
    if (eventType === 'reconciled') {
      // Cursor 만료 뒤 bootstrap으로 되맞춘 상태다. 완료/실패 토스트 없이
      // 놓친 terminal event 때문에 남아 있던 busy 표시만 정리한다.
      generationApiBusy.value = false
      generationApiOperationId.value = ''
      return
    }
    if (['accepted', 'started', 'progress'].includes(eventType)) {
      generationApiBusy.value = true
      generationApiOperationId.value = String(event.operationId || '')
      generationApiStatus.value = String(event.message || '작업을 시작했습니다…')
      return
    }
    generationApiBusy.value = false
    generationApiOperationId.value = ''
    const ok = eventType === 'completed' && event.ok !== false
    const errorMessage = event.error && typeof event.error === 'object'
      ? event.error.message
      : event.error
    const message = String(event.message || (ok ? '작업이 완료되었습니다.' : errorMessage || '작업에 실패했습니다.'))
    generationApiStatus.value = message
    requestAction('show_toast', { type: ok ? 'success' : 'error', msg: message })
  } catch (error) {
    showGenerationApiError(error)
  }
}

async function copyText(value: string, successMessage: string) {
  if (!value) return
  try {
    if (globalThis.navigator?.clipboard?.writeText) {
      await globalThis.navigator.clipboard.writeText(value)
    } else {
      const textarea = document.createElement('textarea')
      textarea.value = value
      textarea.style.position = 'fixed'
      textarea.style.opacity = '0'
      document.body.appendChild(textarea)
      textarea.select()
      document.execCommand('copy')
      textarea.remove()
    }
    requestAction('show_toast', { type: 'success', msg: successMessage })
  } catch {
    requestAction('show_toast', { type: 'error', msg: '클립보드에 복사하지 못했습니다.' })
  }
}

function copyGenerationApiToken() {
  copyText(generationApi.token, 'API token을 복사했습니다.')
}

function copyGenerationApiExample() {
  const token = generationApi.token || '<TOKEN>'
  const example = `curl -X POST "${generationApiBaseUrl.value}/api/v1/generations?wait=120" -H "Authorization: Bearer ${token}" -H "Content-Type: application/json" -d '{"target":"${generationApi.defaultTarget}","mode":"txt2img","payload":{"prompt":"masterpiece","width":1024,"height":1024}}'`
  copyText(example, 'API 호출 예시를 복사했습니다.')
}

function createRuntimeEngine(engine: RuntimeEngineId, name: string): RuntimeEngineState {
  return {
    engine, name,
    installed: false, running: false, healthy: false, busy: false, active: false, autoStart: false,
    sourceMode: 'managed', existingRoot: '', root: '', installRoot: '', sourceRoot: '',
    pythonPath: '', dataRoot: '', modelPaths: {}, apiUrl: '', version: '',
    updateAvailable: false, updateStatus: 'Not checked',
    extensionDir: '', extensionDirExternal: false, extensionWritable: null, extensions: [], message: '',
    extraArgs: '', importLaunchArgs: true, fastFp16: false, detectedArgs: '', detectedArgsSource: '', detectedArgsDropped: '',
  }
}

const runtimeEngineOrder: RuntimeEngineId[] = ['forge', 'comfyui']
const runtimeEngines = reactive<Record<RuntimeEngineId, RuntimeEngineState>>({
  forge: createRuntimeEngine('forge', 'Forge Neo'),
  comfyui: createRuntimeEngine('comfyui', 'ComfyUI'),
})
const runtimeExtensionDrafts = reactive<Record<RuntimeEngineId, string>>({ forge: '', comfyui: '' })
const runtimeExtensionFolderDirty = reactive<Record<RuntimeEngineId, boolean>>({ forge: false, comfyui: false })
const runtimeInstallRootDrafts = reactive<Record<RuntimeEngineId, string>>({ forge: '', comfyui: '' })
const runtimeInstallRootDirty = reactive<Record<RuntimeEngineId, boolean>>({ forge: false, comfyui: false })
const runtimeExtraArgsDrafts = reactive<Record<RuntimeEngineId, string>>({ forge: '', comfyui: '' })
const runtimeExtraArgsDirty = reactive<Record<RuntimeEngineId, boolean>>({ forge: false, comfyui: false })
const runtimeRepoUrls = reactive<Record<RuntimeEngineId, string>>({ forge: '', comfyui: '' })
const primaryModelEngine = ref<RuntimeEngineId | ''>('')
const runtimeNativeOperations = ref(false)
const runtimeBridgeAvailable = ref(false)
const runtimeLoaded = ref(false)
const runtimeLoading = ref(false)
const runtimeStatus = ref('')
const runtimeDirectoryPicking = ref('')
const runtimeWebMode = Boolean((window as any).__AISTUDIO_WS_PORT__ || (window as any).__AISTUDIO_WS_URL__)
const runtimeCanMutate = computed(() =>
  runtimeLoaded.value && runtimeBridgeAvailable.value && runtimeNativeOperations.value && !runtimeWebMode
)
const runtimeReadOnlyReason = computed(() => {
  if (runtimeWebMode) return '웹 모드에서는 설치·업데이트·프로세스·외부 폴더 작업을 사용할 수 없습니다.'
  if (runtimeLoaded.value && !runtimeBridgeAvailable.value) return '현재 백엔드는 런타임 관리 기능을 제공하지 않습니다.'
  if (runtimeLoaded.value && !runtimeNativeOperations.value) return '이 환경에서는 네이티브 런타임 작업이 비활성화되어 있습니다.'
  return ''
})
const runtimeMutationTitle = computed(() => runtimeReadOnlyReason.value || '런타임 작업 실행')
const runtimePrimaryCandidates = computed<RuntimeEngineId[]>(() =>
  runtimeEngineOrder.filter(engineId => runtimeEngines[engineId].installed)
)

const forgePathFields: Array<{ key: ForgePathKey; label: string; description: string; keywords: string }> = [
  { key: 'checkpoint_dir', label: 'CHECKPOINT / MODEL', description: 'Stable-diffusion 모델 폴더', keywords: '모델 경로 모델 폴더 checkpoint 경로 checkpoint 폴더 체크포인트 경로 체크포인트 폴더 model 경로 stable-diffusion 폴더' },
  { key: 'lora_dir', label: 'LORA', description: 'LoRA 가중치 폴더', keywords: 'LoRA 경로 LoRA 폴더 로라 경로 로라 폴더 LoRA 가중치 폴더' },
  { key: 'vae_dir', label: 'VAE', description: 'VAE 모듈 폴더', keywords: 'VAE 경로 VAE 폴더 VAE 모듈 폴더' },
  { key: 'text_encoder_dir', label: 'TEXT ENCODER (TE)', description: 'CLIP / T5 등 TE 모듈 폴더', keywords: 'TE 경로 TE 폴더 text encoder 경로 text encoder 폴더 텍스트 인코더 경로 텍스트 인코더 폴더 CLIP 경로 T5 경로' },
]
const forgePaths = reactive<Record<ForgePathKey, string>>({
  checkpoint_dir: '', lora_dir: '', vae_dir: '', text_encoder_dir: '',
})
const forgeDefaults = reactive<Record<ForgePathKey, string>>({
  checkpoint_dir: '', lora_dir: '', vae_dir: '', text_encoder_dir: '',
})
const forgeEntries = reactive<Record<ForgePathKey, ForgePathEntry>>({
  checkpoint_dir: { exists: false, count: 0 },
  lora_dir: { exists: false, count: 0 },
  vae_dir: { exists: false, count: 0 },
  text_encoder_dir: { exists: false, count: 0 },
})
const forgeEnvironmentLocked = reactive<Record<ForgePathKey, boolean>>({
  checkpoint_dir: false, lora_dir: false, vae_dir: false, text_encoder_dir: false,
})
const forgeErrors = reactive<Record<ForgePathKey, string>>({
  checkpoint_dir: '', lora_dir: '', vae_dir: '', text_encoder_dir: '',
})
const forgeBusy = ref(false)
const forgeCanBrowse = ref(false)
const forgeCanMutate = ref(false)
const forgeReadOnlyReason = computed(() => {
  if (generationApiWebMode) return '웹 모드에서는 로컬 모델 폴더를 확인할 수만 있고 변경할 수 없습니다.'
  if (!forgeCanMutate.value) return '현재 연결은 Forge 모델 폴더 변경 기능을 제공하지 않습니다.'
  return ''
})
const forgeMutationTitle = computed(() => forgeReadOnlyReason.value || 'Forge 모델 폴더 변경')
const forgeBrowseTitle = computed(() => {
  if (forgeCanBrowse.value) return '폴더 선택'
  if (generationApiWebMode) return forgeReadOnlyReason.value
  return '현재 연결은 네이티브 폴더 선택 기능을 제공하지 않습니다.'
})
const forgeStatus = ref('')
// 프롬프트 정리 토글 — ui_prefs 가 주인(Python core/prompt_cleaner_prefs, 기본값도 같다: 모두 켜짐).
// 바꾸면 곧바로 저장한다 — 예전엔 '전역 저장'을 눌러야 Python 클리너에 반영됐다(감사 #41).
const cleanDuplicates = ref(true)
const cleanSpaces = ref(true)
const cleanUnderscore = ref(true)
function saveCleanPrefs() {
  persistUiPrefs({
    cleanDuplicates: cleanDuplicates.value,
    cleanSpaces: cleanSpaces.value,
    cleanUnderscore: cleanUnderscore.value,
  })
}
// 블록 모드·갤러리 메타 — PromptPanel·Gallery 와 같은 모듈 전역 ref(composables/uiPrefs). setter 가
// 곧바로 ui_prefs 에 저장한다(예전엔 localStorage 에만 써서 재시작하면 파일 값으로 되돌아갔다).
const autoAddCopyright = ref(window.localStorage.getItem('autoAddCopyright') !== 'false')   // ③ 기본 on
const historyJumpModifier = ref(window.localStorage.getItem('historyJumpModifier') || 'shiftKey')
const iconAnimationStyle = ref<IconAnimationStyle>(DEFAULT_ICON_ANIMATION_STYLE)
const animaGuardEnabled = ref(true)
const animaGuardMaxAreaSide = ref(1536)
const animaGuardMaxSide = ref(2048)
const animaGuardMegapixels = computed(() =>
  ((animaGuardMaxAreaSide.value * animaGuardMaxAreaSide.value) / 1_000_000).toFixed(2)
)

function normalizeGuardDimension(value: unknown, fallback: number) {
  const parsed = Number(value)
  const finite = Number.isFinite(parsed) ? Math.trunc(parsed) : fallback
  return Math.floor(Math.max(256, Math.min(8192, finite)) / 8) * 8
}

function saveAnimaGuardSettings() {
  animaGuardMaxAreaSide.value = normalizeGuardDimension(animaGuardMaxAreaSide.value, 1536)
  animaGuardMaxSide.value = normalizeGuardDimension(animaGuardMaxSide.value, 2048)
  requestAction('save_ui_prefs', {
    animaGuardEnabled: animaGuardEnabled.value,
    animaGuardMaxAreaSide: animaGuardMaxAreaSide.value,
    animaGuardMaxSide: animaGuardMaxSide.value,
  })
}

function resetAnimaGuardSettings() {
  animaGuardEnabled.value = true
  animaGuardMaxAreaSide.value = 1536
  animaGuardMaxSide.value = 2048
  saveAnimaGuardSettings()
  requestAction('show_toast', { type: 'success', msg: 'Anima Guard가 안전 기본값으로 초기화되었습니다' })
}

function saveCopyrightPref() {
  persistUiPrefs({ autoAddCopyright: autoAddCopyright.value })
}

const historyBlink = ref(window.localStorage.getItem('historyBlinkSelected') !== 'false')
function saveHistoryJumpModifier() {
  const value = ['shiftKey', 'ctrlKey', 'altKey'].includes(historyJumpModifier.value)
    ? historyJumpModifier.value
    : 'shiftKey'
  historyJumpModifier.value = value
  persistUiPrefs({ historyJumpModifier: value })
}
function saveHistoryBlink() {
  persistUiPrefs({ historyBlinkSelected: historyBlink.value })
  try { window.dispatchEvent(new CustomEvent('historyBlinkChanged', { detail: { value: historyBlink.value } })) } catch {}
}

function setIconAnimationStyle(value: unknown) {
  const next = applyIconAnimationStyle(value)
  iconAnimationStyle.value = next
  requestAction('save_ui_prefs', { iconAnimationStyle: next })
}

// API에서 sampler/scheduler 목록 가져오기
const wStore = useWidgetStore()
const samplerList = computed(() => wStore.getProperty('sampler_combo', 'items') || [])
const schedulerList = computed(() => wStore.getProperty('scheduler_combo', 'items') || [])

function applyUiPrefs(prefs: any) {
  if (!prefs || typeof prefs !== 'object') return
  // localStorage 캐시는 표 한 곳(utils/uiPrefMirror)으로 — 아래는 이 화면의 ref 만 맞춘다
  const mirrored = new Set(mirrorPrefsToStorage(prefs))
  restoreUiFlagsFromPrefs(prefs)   // 블록 모드·갤러리 메타(모듈 전역 ref)
  iconAnimationStyle.value = applyIconAnimationStyle(prefs.iconAnimationStyle)
  if (typeof prefs.cleanDuplicates === 'boolean') cleanDuplicates.value = prefs.cleanDuplicates
  if (typeof prefs.cleanSpaces === 'boolean') cleanSpaces.value = prefs.cleanSpaces
  if (typeof prefs.cleanUnderscore === 'boolean') cleanUnderscore.value = prefs.cleanUnderscore
  if (typeof prefs.autoAddCopyright === 'boolean') autoAddCopyright.value = prefs.autoAddCopyright
  if (mirrored.has('historyJumpModifier')) historyJumpModifier.value = prefs.historyJumpModifier
  if (typeof prefs.historyBlinkSelected === 'boolean') {
    historyBlink.value = prefs.historyBlinkSelected
    try { window.dispatchEvent(new CustomEvent('historyBlinkChanged', { detail: { value: prefs.historyBlinkSelected } })) } catch {}
  }
  if (mirrored.has('uiScale')) {
    const restoredScale = Number(prefs.uiScale)
    uiScale.value = restoredScale
    try { window.dispatchEvent(new CustomEvent('uiScaleChanged', { detail: { value: restoredScale } })) } catch {}
  }
  if (mirrored.has('editorSidePanelWidth')) {
    editorSidePanelWidth.value = Number(prefs.editorSidePanelWidth)
    try { window.dispatchEvent(new CustomEvent('editorSidePanelWidthChanged')) } catch {}
  }
  if (typeof prefs.animaGuardEnabled === 'boolean') animaGuardEnabled.value = prefs.animaGuardEnabled
  animaGuardMaxAreaSide.value = normalizeGuardDimension(prefs.animaGuardMaxAreaSide, 1536)
  animaGuardMaxSide.value = normalizeGuardDimension(prefs.animaGuardMaxSide, 2048)
  if (mirrored.has('tabOrder')) tabOrder.value = completeTabOrder(prefs.tabOrder)
  // Ollama / AI 어시스트 설정 복원
  if (mirrored.has('ollamaUrl')) ollamaUrl.value = prefs.ollamaUrl
  if (mirrored.has('ollamaModel')) ollamaModel.value = prefs.ollamaModel
  if (typeof prefs.ollamaUnloadOnGen === 'boolean') ollamaUnloadOnGen.value = prefs.ollamaUnloadOnGen
  restoreAiAssistPrefs(prefs)
  if (typeof prefs.unloadModelsAfterGen === 'boolean') unloadModelsAfterGen.value = prefs.unloadModelsAfterGen
  if (typeof prefs.forgeSaveOutputs === 'boolean') forgeSaveOutputs.value = prefs.forgeSaveOutputs
  if (typeof prefs.comfySam3KeepInRam === 'boolean') comfySam3KeepInRam.value = prefs.comfySam3KeepInRam
  if (mirrored.has('previewThumbWidth')) previewThumbWidth.value = normalizePreviewThumbWidth(prefs.previewThumbWidth)
  // 디스크가 테마의 단일 출처다(다른 기기/프로필에서 바꾼 값이 우선). reconcileTheme 은
  // 값이 같으면 아무것도 하지 않으므로 앱 시작 시 이미 맞췄어도 중복 적용이 아니다.
  reconcileTheme(prefs)
  syncThemeState()
}

function parseRuntimePayload(raw: unknown): any {
  let payload: any = raw
  for (let i = 0; i < 2 && typeof payload === 'string'; i += 1) {
    payload = JSON.parse(payload || '{}')
  }
  if (payload && typeof payload === 'object' && payload.value !== undefined && payload.engines === undefined) {
    return parseRuntimePayload(payload.value)
  }
  return payload && typeof payload === 'object' ? payload : {}
}

function normalizeRuntimeEngineId(value: unknown): RuntimeEngineId | null {
  const key = String(value || '').trim().toLowerCase().replace(/-/g, '_')
  if (key === 'forge' || key === 'forge_neo' || key === 'webui') return 'forge'
  if (key === 'comfyui' || key === 'comfy_ui' || key === 'comfy') return 'comfyui'
  return null
}

function normalizeRuntimeExtensions(raw: unknown): RuntimeExtensionState[] {
  const entries: any[] = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object'
      ? Object.entries(raw as Record<string, unknown>).map(([id, item]) => (
          item && typeof item === 'object' ? { id, ...(item as Record<string, unknown>) } : { id, name: item }
        ))
      : []
  return entries.map((item, index) => {
    const extension = item && typeof item === 'object' ? item as Record<string, any> : {}
    const repoUrl = String(extension.repoUrl || extension.url || extension.repository || '')
    return {
      id: String(extension.id || extension.slug || extension.name || repoUrl || `extension-${index}`),
      name: String(extension.name || extension.id || extension.slug || `Extension ${index + 1}`),
      repoUrl,
      version: String(extension.version || extension.currentVersion || extension.commit || ''),
      updateAvailable: Boolean(extension.updateAvailable || extension.hasUpdate),
      status: String(extension.status || extension.updateStatus || ''),
      busy: Boolean(extension.busy),
    }
  })
}

function normalizeRuntimeModelPaths(raw: unknown): Record<string, string[]> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const paths: Record<string, string[]> = {}
  for (const [kind, value] of Object.entries(raw as Record<string, unknown>)) {
    const entries = Array.isArray(value) ? value : value ? [value] : []
    paths[kind] = entries.map(path => String(path || '').trim()).filter(Boolean)
  }
  return paths
}

function runtimeModelPathEntries(engineId: RuntimeEngineId) {
  return Object.entries(runtimeEngines[engineId].modelPaths).flatMap(([kind, paths]) =>
    paths.map(path => ({ kind: kind.replace(/_/g, ' ').toUpperCase(), path }))
  )
}

function applyRuntimeEngineState(engineId: RuntimeEngineId, raw: any) {
  if (!raw || typeof raw !== 'object') return
  const current = runtimeEngines[engineId]
  const updateAvailable = Boolean(raw.updateAvailable ?? raw.hasUpdate ?? current.updateAvailable)
  const latestVersion = String(raw.latestVersion || raw.availableVersion || '')
  const extensionDirValue = raw.extensionDir ?? raw.extensionDirectory
    ?? raw.extensionFolder ?? raw.paths?.extensionDir
  const extensionDir = extensionDirValue == null ? current.extensionDir : String(extensionDirValue)
  const sourceMode = String(raw.sourceMode || current.sourceMode).toLowerCase() === 'existing'
    ? 'existing' as const
    : 'managed' as const
  const existingRoot = String(raw.existingRoot ?? current.existingRoot ?? '')
  Object.assign(current, {
    engine: engineId,
    name: String(raw.name || current.name),
    installed: Boolean(raw.installed ?? current.installed),
    running: Boolean(raw.running ?? current.running),
    healthy: Boolean(raw.healthy ?? raw.ready ?? current.healthy),
    busy: Boolean(raw.busy ?? current.busy),
    active: Boolean(raw.active ?? current.active),
    autoStart: Boolean(raw.autoStart ?? raw.autostart ?? current.autoStart),
    sourceMode,
    existingRoot,
    root: String(raw.root || raw.dataRoot || raw.isolatedRoot || current.root || ''),
    installRoot: String(raw.installRoot ?? raw.sourceRoot ?? raw.root ?? current.installRoot ?? ''),
    sourceRoot: String(raw.sourceRoot ?? current.sourceRoot ?? ''),
    pythonPath: String(raw.pythonPath ?? current.pythonPath ?? ''),
    dataRoot: String(raw.dataRoot ?? raw.root ?? current.dataRoot ?? ''),
    modelPaths: raw.modelPaths === undefined
      ? current.modelPaths
      : normalizeRuntimeModelPaths(raw.modelPaths),
    apiUrl: String(raw.apiUrl || raw.endpoint || raw.url || current.apiUrl || ''),
    version: String(raw.version || raw.currentVersion || current.version || ''),
    updateAvailable,
    updateStatus: String(
      raw.updateStatus || raw.versionStatus ||
      (updateAvailable ? `Update available${latestVersion ? ` · ${latestVersion}` : ''}` : current.updateStatus)
    ),
    extensionDir: extensionDir || current.extensionDir,
    extraArgs: raw.extraArgs === undefined ? current.extraArgs : String(raw.extraArgs ?? ''),
    importLaunchArgs: typeof raw.importLaunchArgs === 'boolean' ? raw.importLaunchArgs : current.importLaunchArgs,
    fastFp16: typeof raw.fastFp16 === 'boolean' ? raw.fastFp16 : current.fastFp16,
    detectedArgs: raw.detectedArgs === undefined ? current.detectedArgs : String(raw.detectedArgs ?? ''),
    detectedArgsSource: raw.detectedArgsSource === undefined ? current.detectedArgsSource : String(raw.detectedArgsSource ?? ''),
    detectedArgsDropped: raw.detectedArgsDropped === undefined ? current.detectedArgsDropped : String(raw.detectedArgsDropped ?? ''),
    extensionDirExternal: Boolean(raw.extensionDirExternal ?? current.extensionDirExternal),
    extensionWritable: typeof raw.extensionWritable === 'boolean'
      ? raw.extensionWritable
      : current.extensionWritable,
    extensions: normalizeRuntimeExtensions(raw.extensions ?? raw.installedExtensions ?? current.extensions),
    message: String(raw.message || raw.statusMessage || raw.error || ''),
  })
  if (extensionDir && runtimeExtensionFolderDirty[engineId]
    && extensionDir.trim() === runtimeExtensionDrafts[engineId].trim()) {
    runtimeExtensionFolderDirty[engineId] = false
  }
  if (!runtimeExtensionFolderDirty[engineId]) {
    runtimeExtensionDrafts[engineId] = current.extensionDir
  }
  if (!runtimeExtraArgsDirty[engineId]) runtimeExtraArgsDrafts[engineId] = runtimeEngines[engineId].extraArgs
  if (existingRoot && runtimeInstallRootDirty[engineId]
    && existingRoot.trim() === runtimeInstallRootDrafts[engineId].trim()) {
    runtimeInstallRootDirty[engineId] = false
  }
  if (!runtimeInstallRootDirty[engineId]) {
    runtimeInstallRootDrafts[engineId] = existingRoot
  }
}

function applyRuntimeSnapshot(raw: unknown) {
  const payload = parseRuntimePayload(raw)
  if (payload.ok === false) throw new Error(payload.error || '런타임 상태를 불러오지 못했습니다')
  const snapshot = payload.snapshot && typeof payload.snapshot === 'object' ? payload.snapshot : payload
  if (typeof snapshot.nativeOperations === 'boolean') runtimeNativeOperations.value = snapshot.nativeOperations
  else if (typeof payload.nativeOperations === 'boolean') runtimeNativeOperations.value = payload.nativeOperations
  const primary = normalizeRuntimeEngineId(snapshot.primaryModelEngine || payload.primaryModelEngine)
  if (primary) primaryModelEngine.value = primary

  const engines = snapshot.engines || snapshot.runtimes || snapshot.instances || snapshot
  if (Array.isArray(engines)) {
    for (const engine of engines) {
      const engineId = normalizeRuntimeEngineId(engine?.engine || engine?.id || engine?.kind)
      if (engineId) applyRuntimeEngineState(engineId, engine)
    }
  } else if (engines && typeof engines === 'object') {
    for (const [key, engine] of Object.entries(engines)) {
      const engineId = normalizeRuntimeEngineId((engine as any)?.engine || key)
      if (engineId) applyRuntimeEngineState(engineId, engine)
    }
  }
  runtimeLoaded.value = true
}

function showRuntimeError(error: unknown, engineId?: RuntimeEngineId) {
  const message = error instanceof Error ? error.message : String(error)
  runtimeStatus.value = message
  if (engineId) {
    runtimeEngines[engineId].busy = false
    runtimeEngines[engineId].message = message
  }
  requestAction('show_toast', { type: 'error', msg: message })
}

async function loadBackendRuntimeState() {
  const studio = await studioClient()
  runtimeBridgeAvailable.value = studio.supports('runtime.snapshot')
    && studio.supports('runtime.execute')
  if (!studio.supports('runtime.snapshot')) {
    runtimeNativeOperations.value = false
    runtimeLoaded.value = true
    return
  }
  runtimeLoading.value = true
  try {
    const reply = await studio.invoke('runtime.snapshot', {})
    applyRuntimeSnapshot(replyData(reply))
  } catch (error) {
    runtimeLoaded.value = true
    showRuntimeError(error)
  } finally {
    runtimeLoading.value = false
  }
}

function runtimeMutationDisabled(engineId: RuntimeEngineId) {
  return !runtimeCanMutate.value || runtimeLoading.value || Boolean(runtimeDirectoryPicking.value)
    || runtimeEngines[engineId].busy
    || runtimeEngineOrder.some(candidate => runtimeEngines[candidate].busy)
}

function runtimeActionDisabled(engineId: RuntimeEngineId, action: RuntimeAction) {
  if (runtimeMutationDisabled(engineId)) return true
  const engine = runtimeEngines[engineId]
  if (action === 'install') return engine.installed || engine.sourceMode === 'existing'
  if (action === 'update') return !engine.installed || engine.sourceMode === 'existing'
  if (action === 'start') return !engine.installed || engine.running
  if (action === 'stop') return !engine.running
  if (action === 'use') return !engine.healthy || engine.active
  return false
}

function runtimeExtensionActionDisabled(engineId: RuntimeEngineId, extension: RuntimeExtensionState) {
  return runtimeMutationDisabled(engineId) || !runtimeExtensionWritable(engineId) || extension.busy
}

function runtimeExtensionWritable(engineId: RuntimeEngineId) {
  const engine = runtimeEngines[engineId]
  if (typeof engine.extensionWritable === 'boolean') return engine.extensionWritable
  return engine.installed || engine.extensionDirExternal
}

function runtimeInstallRootPlaceholder(engineId: RuntimeEngineId) {
  return engineId === 'forge'
    ? 'C:\\sd-webui-forge-classic'
    : 'C:\\ComfyUI 또는 ComfyUI_windows_portable'
}

function runtimeExtensionPlaceholder(engineId: RuntimeEngineId) {
  return engineId === 'forge' ? '...\\Forge Neo\\extensions' : '...\\ComfyUI\\custom_nodes'
}

function runtimeExtensionFolderHint(engineId: RuntimeEngineId) {
  return engineId === 'forge'
    ? 'Forge extensions 폴더. 기존 설치에서는 경로를 BROWSE하고 SAVE해야 확장 쓰기를 허용합니다.'
    : 'ComfyUI custom_nodes 폴더. 기존 설치에서는 경로를 BROWSE하고 SAVE해야 확장 쓰기를 허용합니다.'
}

async function runRuntimeOperation(
  engineId: RuntimeEngineId,
  action: RuntimeAction | RuntimeConfigAction | RuntimeExtensionAction,
  payload: Record<string, unknown> = {},
) {
  if (runtimeMutationDisabled(engineId)) return false
  const engine = runtimeEngines[engineId]
  engine.busy = true
  engine.message = ''
  runtimeStatus.value = `${engine.name}: ${action.replace(/_/g, ' ')} 요청 중…`
  try {
    const studio = await studioClient()
    const reply = await studio.invoke('runtime.execute', { engine: engineId, action, payload })
    const result: any = replyData(reply)
    if (result.ok === false || result.accepted === false) {
      throw new Error(result.error || result.message || '런타임 작업이 거부되었습니다')
    }
    // accepted event 뒤 worker가 즉시 끝나면 terminal event가 invoke 응답보다
    // 먼저 올 수 있다. 그 결과를 낡은 "접수" 상태로 다시 덮지 않는다.
    if (engine.busy) {
      if (result.state) applyRuntimeEngineState(engineId, result.state)
      runtimeStatus.value = String(result.message || `${engine.name}: 작업이 접수되었습니다.`)
      requestAction('show_toast', { type: 'info', msg: runtimeStatus.value })
      await loadBackendRuntimeState()
    }
    return true
  } catch (error) {
    showRuntimeError(error, engineId)
    return false
  }
}

async function setRuntimeAutoStart(engineId: RuntimeEngineId, autoStart: boolean) {
  await runRuntimeOperation(engineId, 'set_auto_start', { autoStart })
}

async function saveRuntimeExtraArgs(engineId: RuntimeEngineId) {
  const extraArgs = runtimeExtraArgsDrafts[engineId].trim()
  const saved = await runRuntimeOperation(engineId, 'set_extra_args', { extraArgs })
  if (saved) runtimeExtraArgsDirty[engineId] = false
}

/** 실행 옵션 토글 — 배치 파일 인자 자동 사용 / ComfyUI fp16. 저장만 하고, 돌고 있으면 다음 시작부터. */
async function setRuntimeLaunchOption(engineId: RuntimeEngineId, key: 'importLaunchArgs' | 'fastFp16', value: boolean) {
  const previous = runtimeEngines[engineId][key]
  runtimeEngines[engineId][key] = value
  const saved = await runRuntimeOperation(engineId, 'set_launch_options', { [key]: value })
  if (!saved) runtimeEngines[engineId][key] = previous
}
function fileName(path: string): string {
  return (path || '').replace(/\\/g, '/').split('/').pop() || path
}

async function browseRuntimeInstallDirectory(engineId: RuntimeEngineId) {
  if (runtimeMutationDisabled(engineId)) return
  runtimeDirectoryPicking.value = `${engineId}:install`
  runtimeStatus.value = `${runtimeEngines[engineId].name}: 설치 폴더 선택 창을 여는 중…`
  await nextTick()
  try {
    const studio = await studioClient()
    const reply = await studio.invoke('native.pick_directory', { purpose: 'runtime_install', engine: engineId })
    const result: any = replyData(reply)
    if (result.cancelled) { runtimeStatus.value = '폴더 선택을 취소했습니다. 기존 설정을 유지합니다.'; return }
    if (result.ok === false) throw new Error(result.error || '기존 설치 폴더를 선택하지 못했습니다')
    const path = String(result.path || result.directory || '')
    if (!path) throw new Error('선택된 설치 폴더가 없습니다')
    runtimeInstallRootDrafts[engineId] = path
    runtimeInstallRootDirty[engineId] = true
    runtimeStatus.value = '폴더를 선택했습니다. 연결 버튼을 눌러 적용하세요. 기존 Forge 모델 경로 설정과는 별개입니다.'
  } catch (error) {
    showRuntimeError(error, engineId)
  } finally {
    runtimeDirectoryPicking.value = ''
  }
}

async function linkExistingRuntime(engineId: RuntimeEngineId) {
  const existingRoot = runtimeInstallRootDrafts[engineId].trim()
  if (!existingRoot) return
  await runRuntimeOperation(engineId, 'set_install_root', { existingRoot })
}

async function useManagedRuntime(engineId: RuntimeEngineId) {
  const changed = await runRuntimeOperation(engineId, 'use_managed_install')
  if (changed) {
    runtimeInstallRootDirty[engineId] = false
    runtimeInstallRootDrafts[engineId] = ''
  }
}

async function setPrimaryModelEngine(engineId: RuntimeEngineId) {
  await runRuntimeOperation(engineId, 'set_primary_model_engine', { primaryModelEngine: engineId })
}

async function browseRuntimeExtensionDirectory(engineId: RuntimeEngineId) {
  if (runtimeMutationDisabled(engineId)) return
  runtimeDirectoryPicking.value = `${engineId}:extension`
  runtimeStatus.value = `${runtimeEngines[engineId].name}: 확장 폴더 선택 창을 여는 중…`
  await nextTick()
  try {
    const studio = await studioClient()
    const reply = await studio.invoke('native.pick_directory', { purpose: 'runtime_extension', engine: engineId })
    const result: any = replyData(reply)
    if (result.cancelled) { runtimeStatus.value = '폴더 선택을 취소했습니다. 기존 설정을 유지합니다.'; return }
    if (result.ok === false) throw new Error(result.error || '확장 폴더를 선택하지 못했습니다')
    const path = String(result.path || result.directory || '')
    if (!path) throw new Error('선택된 확장 폴더가 없습니다')
    runtimeExtensionDrafts[engineId] = path
    runtimeExtensionFolderDirty[engineId] = true
    runtimeStatus.value = '확장 폴더를 선택했습니다. 저장 버튼을 눌러 적용하세요.'
  } catch (error) {
    showRuntimeError(error, engineId)
  } finally {
    runtimeDirectoryPicking.value = ''
  }
}

async function saveRuntimeExtensionDirectory(engineId: RuntimeEngineId) {
  const extensionDir = runtimeExtensionDrafts[engineId].trim()
  if (!extensionDir) return
  await runRuntimeOperation(engineId, 'save_extension_dir', { extensionDir })
}

async function installRuntimeExtension(engineId: RuntimeEngineId) {
  const repoUrl = runtimeRepoUrls[engineId].trim()
  if (!repoUrl) return
  await runRuntimeOperation(engineId, 'install_extension', { repoUrl })
}

function openComfyRecipeRuntime(repoUrl: string) {
  currentTab.value = 'runtimes'
  // Only prefill the reviewed catalog entry; installation remains an explicit
  // existing runtime action, including external-extension-folder approval.
  if (repoUrl === 'https://github.com/sorryhyun/ComfyUI-Spectrum-KSampler'
      && !runtimeRepoUrls.comfyui.trim()) runtimeRepoUrls.comfyui = repoUrl
}

async function runRuntimeExtensionOperation(
  engineId: RuntimeEngineId,
  action: RuntimeExtensionAction,
  extension: RuntimeExtensionState,
) {
  await runRuntimeOperation(engineId, action, {
    extensionId: extension.id,
    repoUrl: extension.repoUrl,
  })
}

function handleBackendRuntimeEvent(raw: unknown) {
  try {
    const payload = parseRuntimePayload(raw)
    const engineId = normalizeRuntimeEngineId(payload.engine || payload.engineId || payload.state?.engine)
    const eventType = String(payload.type || payload.event || '').toLowerCase()
    if (payload.snapshot || payload.engines || payload.runtimes) applyRuntimeSnapshot(payload)
    else if (engineId && payload.state) applyRuntimeEngineState(engineId, payload.state)
    if (engineId && ['accepted', 'started', 'start', 'progress'].includes(eventType)) {
      // A started snapshot is captured immediately before manager.execute()
      // marks the engine busy.  Lifecycle state therefore wins over that one
      // field while every other snapshot field remains authoritative.
      runtimeEngines[engineId].busy = true
    }

    const rawError = payload.error && typeof payload.error === 'object'
      ? payload.error.message
      : payload.error
    const message = String(payload.message || rawError || '')
    if (message) {
      runtimeStatus.value = message
      if (engineId) runtimeEngines[engineId].message = message
    }
    if (['complete', 'completed', 'failed', 'error', 'cancelled', 'canceled'].includes(eventType)) {
      if (engineId) runtimeEngines[engineId].busy = false
      if (engineId && ['complete', 'completed'].includes(eventType)
        && String(payload.action || '') === 'install_extension') {
        runtimeRepoUrls[engineId] = ''
      }
      window.setTimeout(() => { void loadBackendRuntimeState() }, 150)
    }
  } catch (error) {
    showRuntimeError(error)
  }
}

async function loadStudioBootstrap(studio: StudioClient): Promise<boolean> {
  if (!studio.supports('sync.bootstrap')) return false

  forgeBusy.value = true
  runtimeLoading.value = true
  generationApiLoading.value = true
  try {
    // 앱 업데이트 상태는 appUpdateStore 가 따로 가진다 — 여기서 받으면 버릴 git 조회만 한 번 더 돈다.
    const reply = await studio.invoke('sync.bootstrap', { includeAppUpdate: false })
    const data: any = replyData(reply)
    applyForgePathState(data.modelPaths)
    applyRuntimeSnapshot(data.runtime)
    applyGenerationApiState(data.generationApi)
    forgeCanBrowse.value = !generationApiWebMode && studio.supports('native.pick_directory')
    forgeCanMutate.value = !generationApiWebMode
      && studio.supports('model_paths.save')
      && studio.supports('model_paths.reset')
      && studio.supports('model_paths.refresh')
    runtimeBridgeAvailable.value = studio.supports('runtime.snapshot')
      && studio.supports('runtime.execute')
    generationApiBridgeAvailable.value = studio.supports('generation_api.snapshot')
      && studio.supports('generation_api.execute')
    return true
  } catch (error) {
    console.warn('[studio] bootstrap failed; retrying individual snapshots', error)
    return false
  } finally {
    forgeBusy.value = false
    runtimeLoading.value = false
    generationApiLoading.value = false
  }
}

function handleModelPathsEvent(raw: unknown) {
  try {
    const payload = parseForgePayload(raw)
    const state = payload?.snapshot && typeof payload.snapshot === 'object' ? payload.snapshot : payload
    if (state?.paths || state?.entries || state?.ok === false) applyForgePathState(state)
  } catch (error) {
    showForgeError(error)
  }
}

function parseForgePayload(raw: unknown): any {
  if (typeof raw === 'string') return JSON.parse(raw || '{}')
  return raw || {}
}

function applyForgePathState(payload: any) {
  if (payload?.ok === false || (!payload?.paths && !payload?.entries)) {
    const details = payload?.errors && typeof payload.errors === 'object' ? payload.errors : {}
    for (const field of forgePathFields) forgeErrors[field.key] = String(details[field.key] || '')
    throw new Error(payload?.error || 'Forge 경로 정보를 불러오지 못했습니다')
  }
  for (const field of forgePathFields) {
    const key = field.key
    forgePaths[key] = String(payload.paths?.[key] || '')
    forgeDefaults[key] = String(payload.defaults?.[key] || '')
    forgeEnvironmentLocked[key] = Boolean(payload.environmentLocked?.[key])
    forgeEntries[key].exists = Boolean(payload.entries?.[key]?.exists)
    forgeEntries[key].count = Number(payload.entries?.[key]?.count || 0)
    forgeErrors[key] = ''
  }
  const total = forgePathFields.reduce((sum, field) => sum + forgeEntries[field.key].count, 0)
  forgeStatus.value = `${total.toLocaleString()}개 파일을 로컬 경로에서 확인했습니다.`
}

function showForgeError(error: unknown) {
  const fieldErrors = error instanceof StudioClientError ? error.fields : undefined
  if (fieldErrors) {
    for (const field of forgePathFields) {
      forgeErrors[field.key] = String(fieldErrors[field.key] || '')
    }
  }
  const msg = error instanceof Error ? error.message : String(error)
  forgeStatus.value = msg
  requestAction('show_toast', { type: 'error', msg })
}

async function loadForgePaths() {
  const studio = await studioClient()
  forgeCanBrowse.value = !((window as any).__AISTUDIO_WS_PORT__ || (window as any).__AISTUDIO_WS_URL__)
    && studio.supports('native.pick_directory')
  forgeCanMutate.value = !generationApiWebMode
    && studio.supports('model_paths.save')
    && studio.supports('model_paths.reset')
    && studio.supports('model_paths.refresh')
  if (!studio.supports('model_paths.snapshot')) return
  forgeBusy.value = true
  try {
    const reply = await studio.invoke('model_paths.snapshot', {})
    applyForgePathState(replyData(reply))
  } catch (error) {
    showForgeError(error)
  } finally {
    forgeBusy.value = false
  }
}

async function browseForgePath(key: ForgePathKey) {
  if (!forgeCanBrowse.value) return
  forgeBusy.value = true
  try {
    const studio = await studioClient()
    const reply = await studio.invoke('native.pick_directory', { purpose: 'model_path', key })
    const payload: any = replyData(reply)
    if (payload?.cancelled) return
    if (payload?.ok === false) throw new Error(payload?.error || '폴더를 선택하지 못했습니다')
    forgePaths[key] = String(payload.path || '')
    forgeErrors[key] = ''
  } catch (error) {
    showForgeError(error)
  } finally {
    forgeBusy.value = false
  }
}

async function saveForgePaths() {
  if (!forgeCanMutate.value) return
  forgeBusy.value = true
  try {
    const studio = await studioClient()
    const reply = await studio.invoke('model_paths.save', { paths: { ...forgePaths } })
    applyForgePathState(replyData(reply))
  } catch (error) {
    showForgeError(error)
  } finally {
    forgeBusy.value = false
  }
}

async function refreshForgePaths() {
  if (!forgeCanMutate.value) return
  forgeBusy.value = true
  try {
    const studio = await studioClient()
    const reply = await studio.invoke('model_paths.refresh', {})
    applyForgePathState(replyData(reply))
    requestAction('show_toast', { type: 'success', msg: 'Forge 모델 폴더를 다시 스캔했습니다' })
  } catch (error) {
    showForgeError(error)
  } finally {
    forgeBusy.value = false
  }
}

async function resetForgePaths() {
  if (!forgeCanMutate.value) return
  forgeBusy.value = true
  try {
    const studio = await studioClient()
    const reply = await studio.invoke('model_paths.reset', {})
    applyForgePathState(replyData(reply))
  } catch (error) {
    showForgeError(error)
  } finally {
    forgeBusy.value = false
  }
}

// UI prefs 로드 시 동기화
import { onBackendEvent, getBackend } from '../bridge.js'
let disconnectBackendRuntimeEvent: (() => void) | null = null
let disconnectGenerationApiEvent: (() => void) | null = null
let disconnectModelPathsEvent: (() => void) | null = null
let disconnectOllamaModelsEvent: (() => void) | null = null
let disconnectAiModelsEvent: (() => void) | null = null
let disconnectAiProviderStatusEvent: (() => void) | null = null
let disconnectUiPrefsEvent: (() => void) | null = null
let settingsDisposed = false
onMounted(async () => {
  settingsDisposed = false
  void initialiseAppUpdates(false)
  disconnectOllamaModelsEvent = onBackendEvent('ollamaModelsReady', handleOllamaModels)
  disconnectAiModelsEvent = onBackendEvent('chatModelsReady', handleAiAssistModelsReady)
  disconnectAiProviderStatusEvent = onBackendEvent('chatProviderStatus', handleAiAssistProviderStatus)
  let studio: StudioClient
  try {
    studio = await studioClient()
  } catch (error) {
    if (!settingsDisposed) {
      const message = error instanceof Error ? error.message : String(error)
      forgeStatus.value = message
      runtimeStatus.value = message
      generationApiStatus.value = message
      runtimeLoaded.value = true
      generationApiLoaded.value = true
      requestAction('show_toast', { type: 'error', msg: `설정 연결 실패: ${message}` })
    }
    return
  }
  if (settingsDisposed) return
  disconnectBackendRuntimeEvent = studio.subscribe('runtime', event => handleBackendRuntimeEvent({
    ...(event.data && typeof event.data === 'object' ? event.data as Record<string, unknown> : {}),
    ...(event.data && typeof event.data === 'object'
      && (event.data as Record<string, unknown>).update
      && typeof (event.data as Record<string, unknown>).update === 'object'
      ? (event.data as Record<string, any>).update as Record<string, unknown>
      : {}),
    message: event.data && typeof event.data === 'object'
      ? (event.data as Record<string, any>).message
        ?? (event.data as Record<string, any>).update?.message
        ?? (event.data as Record<string, any>).result?.message
      : undefined,
    type: event.type,
    operationId: event.jobId,
  }))
  disconnectGenerationApiEvent = studio.subscribe('generation_api', event => handleGenerationApiEvent({
    ...(event.data && typeof event.data === 'object' ? event.data as Record<string, unknown> : {}),
    message: event.data && typeof event.data === 'object'
      ? (event.data as Record<string, any>).message
        ?? (event.data as Record<string, any>).result?.message
      : undefined,
    type: event.type,
    operationId: event.jobId,
  }))
  disconnectModelPathsEvent = studio.subscribe('model_paths', event => handleModelPathsEvent(event.data))
  autoLoadOllamaModels()   // AI Assistant 모델 목록 시작 시 자동 로드
  if (aiAssistProvider.value !== 'ollama') {
    requestAiAssistKeyStatus()
    requestAiAssistModels()
  }
  // defaults 로드
  const bk: any = await getBackend()
  if (settingsDisposed) return
  const bootstrapped = await loadStudioBootstrap(studio)
  if (settingsDisposed) return
  if (!bootstrapped) {
    await Promise.all([loadForgePaths(), loadBackendRuntimeState(), loadGenerationApiState()])
    if (settingsDisposed) return
  }
  await reloadTabDefaults()
  if (settingsDisposed) return
  // SettingsView는 지연 로드되므로 시작 시 1회 emit된 이벤트를 놓쳐도 파일에서 능동 복원.
  if (bk.getUiPrefs) {
    bk.getUiPrefs((json: string) => {
      try { applyUiPrefs(JSON.parse(json)) } catch {}
    })
  }
  disconnectUiPrefsEvent = onBackendEvent('uiPrefsLoaded', (json: string) => {
    try { applyUiPrefs(JSON.parse(json)) } catch {}
  })
})
// keep-alive — 다시 열릴 때 파일의 기본값을 다시 읽는다('전역 저장'이 T2I 값을 반영했을 수 있다).
// 첫 활성화는 onMounted 가 이미 읽었다.
let tabDefaultsActivatedOnce = false
onActivated(() => {
  if (!tabDefaultsActivatedOnce) { tabDefaultsActivatedOnce = true; return }
  void reloadTabDefaults()
})
onDeactivated(() => { disposeTabDefaults() })   // 대기 중인 기본값 변경을 떠나기 전에 저장
onUnmounted(() => {
  settingsDisposed = true
  disposeTabDefaults()
  disconnectBackendRuntimeEvent?.()
  disconnectBackendRuntimeEvent = null
  disconnectGenerationApiEvent?.()
  disconnectGenerationApiEvent = null
  disconnectModelPathsEvent?.()
  disconnectModelPathsEvent = null
  disconnectOllamaModelsEvent?.()
  disconnectOllamaModelsEvent = null
  disconnectAiModelsEvent?.()
  disconnectAiModelsEvent = null
  disconnectAiProviderStatusEvent?.()
  disconnectAiProviderStatusEvent = null
  disconnectUiPrefsEvent?.()
  disconnectUiPrefsEvent = null
  clearAiAssistTimers()
})
// keep-alive 로 남은 이 화면의 Ollama URL·모델은 마운트 시점 값에 머문다 — 대화 탭(ChatView.saveModel)
// 이나 부팅 자동 교체(App ensureOllamaModel)가 바꾼 뒤 여기서 저장하면 옛 모델로 되돌렸다(감사 #41).
// 다시 열릴 때 캐시(그 경로들이 모두 localStorage 에도 쓴다)에서 다시 읽는다. getUiPrefs 전체를 다시
// 적용하지는 않는다 — 이 화면의 다른 값은 바꿀 때마다 곧바로 저장되므로 파일과 같다.
onActivated(() => {
  ollamaUrl.value = storedOllamaUrl()
  ollamaModel.value = storedOllamaModel()
})
// 업데이트 초기화가 실패했으면 다시 열 때 다시 시도한다 — 실패 상태에선 패널 버튼이 모두 비활성이라
// 이것 말고 다시 시도할 계기가 없다. 성공한 초기화는 캐시라 아무 일도 안 한다.
onActivated(() => {
  void initialiseAppUpdates(false)
})

// NavRail 은 route.meta.title 을 저장 키로 쓴다. 이전 버전에 저장된 순서에는 새 탭을 덧붙인다.
const defaultOrder = routes.map(route => route.meta.title)
const tabLabels: Record<string, string> = { Creator: 'Creator Studio', 대화: '대화 (Chat)' }
function completeTabOrder(saved: unknown): string[] {
  const previous = Array.isArray(saved) ? saved.filter((item): item is string => typeof item === 'string') : []
  return [...new Set([...previous, ...defaultOrder])]
}
function _loadTabOrder() {
  try {
    const saved = JSON.parse(window.localStorage.getItem('tabOrder') || '[]')
    return completeTabOrder(saved)
  } catch {}
  return [...defaultOrder]
}
const tabOrder = ref<string[]>(_loadTabOrder())
let dragIdx = -1

function dragStart(i: number) { dragIdx = i }
function persistTabOrder() {
  persistUiPrefs({ tabOrder: tabOrder.value })
  requestAction('set_tab_order', { order: tabOrder.value })
  // TabBar에게 즉시 알림 — storage event는 같은 창 변경엔 발생 안 하므로 커스텀 이벤트 사용
  try { window.dispatchEvent(new CustomEvent('tabOrderChanged')) } catch {}
}
function dragDrop(i: number) {
  if (dragIdx < 0) return
  const item = tabOrder.value.splice(dragIdx, 1)[0]
  tabOrder.value.splice(i, 0, item)
  dragIdx = -1
  persistTabOrder()
}
const applyTabOrder = () => {
  persistTabOrder()
  requestAction('show_toast', { type: 'success', msg: '탭 순서가 적용되었습니다' })
}
const resetTabOrder = () => {
  tabOrder.value = [...defaultOrder]
  persistTabOrder()
}

// ── 테마 ────────────────────────────────────────────────────────────────────
// 색의 단일 출처는 core/theme_presets.py → theme/presets.ts 다. 여기서는 고르기만
// 하고, 계산·적용·영속은 전부 theme/applyTheme.ts 에 맡긴다.
const themePreset = ref(getThemeState().preset)
const themeOverrides = ref<Record<string, string>>(getThemeState().overrides)
const themeArtworkEnabled = ref<boolean>(getThemeState().artworkEnabled)
const themeBgAnimationEnabled = ref<boolean>(getThemeState().bgAnimationEnabled)
const themeMenuEnabled = ref(getThemeState().menuEnabled)
const themeUiMotionEnabled = ref<boolean>(getThemeState().uiMotionEnabled)
const themeCelebrationEnabled = ref<boolean>(getThemeState().celebrationEnabled)
// 작업실의 빠른 선택창에서 바꿔도 keep-alive 된 테마 카드와 배경 설정을 동기화한다.
onUnmounted(subscribeTheme(syncThemeState))

/** setTheme 이 걸러낸 결과를 되읽는다 — 화면이 실제 적용값과 어긋나지 않게. */
function syncThemeState() {
  const state = getThemeState()
  themePreset.value = state.preset
  themeOverrides.value = state.overrides
  themeArtworkEnabled.value = state.artworkEnabled
  themeBgAnimationEnabled.value = state.bgAnimationEnabled
  themeUiMotionEnabled.value = state.uiMotionEnabled
  themeMenuEnabled.value = state.menuEnabled
  themeCelebrationEnabled.value = state.celebrationEnabled
}

function persistTheme(payload: ThemePersistPayload) {
  requestAction('save_ui_prefs', payload)
}

const isCurrentArtworkTheme = computed(() => isArtworkPreset(themePreset.value))

/** 현재 최종 색 — ColorField 의 대비 계산 배경도 여기서 꺼낸다. */
const themeColors = computed(() => resolveTheme(themePreset.value, themeOverrides.value))

const THEME_SIGNATURE_COPY: Record<string, string> = {
  cosmos: '성좌 · 유성 · 오로라',
  botanical: '반딧불 · 숲빛 · 잎새',
  abyssal: '심해 파동 · 소나 · 버블',
  ember: '불씨 · 칠흑금박 · 등불',
  washi: '벚꽃잎 · 금박 · 한지인장',
  glacier: '눈결정 · 빙하프리즘',
}

// 프리셋 카드 미리보기는 **덮어쓰기를 반영한** 색으로 그린다. 프리셋 원본 색만
// 보여 주면 "고르면 이렇게 된다" 는 약속이 거짓말이 된다.
const themePresetCards = computed(() =>
  PRESET_IDS.map(id => {
    const surface = PRESETS[id].surface || 'flat'
    return {
      id,
      label: PRESETS[id].label || id,
      signature: THEME_SIGNATURE_COPY[surface] || '',
      surface,
      artworkUrl: getArtworkUrl(surface),
      colors: resolveTheme(id, themeOverrides.value),
    }
  }),
)
const flatThemePresetCards = computed(() => themePresetCards.value.filter(card => card.surface === 'flat'))
const artworkThemePresetCards = computed(() => themePresetCards.value.filter(card => card.surface !== 'flat'))

interface ThemeColorField {
  key: EditableKey
  label: string
  hint: string
}
// EDITABLE_KEYS 순서를 그대로 따른다 — 키가 늘면 설명만 채우면 된다.
const THEME_FIELD_COPY: Record<string, { label: string; hint: string }> = {
  accent: { label: '강조', hint: '주 실행 버튼과 열린 상태 · 포커스 테두리에 쓰입니다.' },
  'state-info': { label: '선택', hint: '선택된 항목과 진행 중 표시에 쓰입니다.' },
  'state-alert': { label: '알림', hint: '오류와 경고에 쓰입니다.' },
  'state-ok': { label: '연결', hint: '성공과 연결됨 표시에 쓰입니다.' },
}
const themeFields = computed<ThemeColorField[]>(() =>
  EDITABLE_KEYS.map(key => ({
    key,
    label: THEME_FIELD_COPY[key]?.label || key,
    hint: THEME_FIELD_COPY[key]?.hint || '',
  })),
)

const themeHasOverrides = computed(() => Object.keys(themeOverrides.value).length > 0)

/** 프리셋 색(덮어쓰기 이전) — ColorField 의 '되돌리기' 목적지. */
function themePresetColor(key: EditableKey): string {
  return PRESETS[themePreset.value]?.[key] || PRESETS[DEFAULT_PRESET][key]
}
function themeColor(key: EditableKey): string {
  return themeColors.value[key] || themePresetColor(key)
}

function selectThemePreset(id: string) {
  // 덮어쓰기는 일부러 유지한다 — 고른 강조색이 프리셋 전환으로 사라지면 놀란다.
  setTheme({ preset: id }, persistTheme)
}
function setThemeArtworkEnabled(value: boolean) {
  setTheme({ artworkEnabled: value }, persistTheme)
}
function setThemeBgAnimationEnabled(value: boolean) {
  setTheme({ bgAnimationEnabled: value }, persistTheme)
}
function setThemeMenuEnabled(value: boolean) {
  setTheme({ menuEnabled: value }, persistTheme)
}
function setThemeUiMotionEnabled(value: boolean) {
  setTheme({ uiMotionEnabled: value }, persistTheme)
}
function setThemeCelebrationEnabled(value: boolean) {
  setTheme({ celebrationEnabled: value }, persistTheme)
}
function setThemeColor(key: EditableKey, value: string) {
  setTheme({ overrides: { ...themeOverrides.value, [key]: value } }, persistTheme)
}
function resetThemeColor(key: EditableKey) {
  const next = { ...themeOverrides.value }
  delete next[key]
  setTheme({ overrides: next }, persistTheme)
}
function resetThemeOverrides() {
  setTheme({ overrides: {} }, persistTheme)
  requestAction('show_toast', { type: 'success', msg: '직접 바꾼 색을 모두 프리셋 기본값으로 되돌렸습니다' })
}

const act = (name: ActionName) => {
  // '전역 저장'은 프롬프트·생성 파라미터(prompt_settings.json)만 저장한다. 이 화면의 ui_prefs 값은
  // 바꿀 때마다 곧바로 저장되므로 여기서 다시 보내지 않는다 — 예전엔 keep-alive 로 남은 이 화면의
  // 낡은 ref(예: 대화 탭에서 바꾸기 전 Ollama 모델)를 통째로 다시 써서 다른 화면의 변경을 되돌렸다(감사 #41).
  requestAction(name)
  // 전역 저장은 T2I 스텝·CFG·해상도·Seed 를 기본값 파일에도 반영한다 — 이 화면의 값을 맞춰 둬야
  // 다음 기본값 편집이 옛 값을 되쓰지 않는다(audit #140).
  if (name === 'save_settings') setTimeout(() => { void reloadTabDefaults() }, 400)
}

// 기본값 설정 — 파일과 맞춘 값을 기억하고 바뀐 키만 저장(composables/useTabDefaultsEditor, audit #140).
// keep-alive 로 남는 화면이라 다시 열릴 때(onActivated)·전역 저장 뒤 파일에서 다시 읽는다.
const {
  defaults,
  reload: reloadTabDefaults,
  saveNow: saveDefaultsNow,
  resetToFactory: resetDefaultsToFactory,
  dispose: disposeTabDefaults,
} = useTabDefaultsEditor({ sendAction: requestAction, getBackend })

// 사이드 패널 너비 — localStorage로 즉시 반영하고 ui_prefs에 영속
const editorSidePanelWidth = ref(parseInt(window.localStorage.getItem('editorSidePanelWidth') || '280'))

// UI 크기 (전역 zoom) — App.vue가 _applyUiScale로 적용
const uiScale = ref(parseFloat(window.localStorage.getItem('ui.scale') || '1.0') || 1.0)
function onUiScaleChange(persist = false) {
  const v = Math.max(0.8, Math.min(1.5, uiScale.value))
  uiScale.value = v
  // 드래그 중에는 캐시만(App 의 zoom 이 읽는다), 놓을 때(change) 파일까지
  if (persist) persistUiPrefs({ uiScale: v })
  else { try { window.localStorage.setItem('ui.scale', String(v)) } catch {} }
  // 같은 창에서 즉시 반영
  try { window.dispatchEvent(new CustomEvent('uiScaleChanged', { detail: { value: v } })) } catch {}
}

// (자동화 자동 재시작 설정 제거됨 — 큐는 오직 '▶ 시작' 버튼으로만 시작. QueuePanel과 일치)
function onSidePanelWidthChange(persist = false) {
  const v = Math.max(200, Math.min(500, Math.round(editorSidePanelWidth.value)))
  editorSidePanelWidth.value = v
  // 드래그 중에는 캐시만(에디터가 읽는다), 놓을 때(change) 파일까지
  if (persist) persistUiPrefs({ editorSidePanelWidth: v })
  else { try { window.localStorage.setItem('editorSidePanelWidth', String(v)) } catch {} }
  try { window.dispatchEvent(new CustomEvent('editorSidePanelWidthChanged')) } catch {}
}

const t2iSynced = ref(false)
async function syncFromT2I() {
  const { useWidgetStore } = await import('../stores/widgetStore.js')
  const store = useWidgetStore()
  const w: any = store.widgets
  defaults.steps = parseInt(w.steps_input) || defaults.steps
  defaults.cfg = parseFloat(w.cfg_input) || defaults.cfg
  defaults.width = parseInt(w.width_input) || defaults.width
  defaults.height = parseInt(w.height_input) || defaults.height
  defaults.seed = w.seed_input || defaults.seed
  defaults.sampler = w.sampler_combo || defaults.sampler
  defaults.scheduler = w.scheduler_combo || defaults.scheduler
  t2iSynced.value = true
  setTimeout(() => { t2iSynced.value = false }, 3000)
}

// Ollama
/**
 * 추천 모델 — 전부 **이미지를 보는** 모델만. 대화 탭의 이미지 첨부와 캡션이 이걸 전제한다.
 * 이름은 Ollama 라이브러리 태그 그대로 (`ollama pull <name>`). VRAM 은 Q4 기준 대략치.
 */
const OLLAMA_RECOMMENDED: { name: string; best?: boolean; desc: string; vram: string }[] = [
  { name: 'gemma4:e4b', best: true, desc: '가장 추천 — 가볍고 빠르며 이미지·소리까지 봄, 128k 문맥', vram: 'VRAM ≈4GB' },
  { name: 'gemma4:12b', desc: '품질 우선. 여유 VRAM 이면 이걸로', vram: 'VRAM ≈8GB' },
  { name: 'gemma4:26b', desc: '26B MoE(활성 4B) — 대형 품질을 중형 속도로', vram: 'VRAM ≈16GB' },
  { name: 'qwen3.5:4b', desc: 'Qwen3.5 소형 비전 — 글자 읽기·태그 추출 강점', vram: 'VRAM ≈3GB' },
  { name: 'qwen3.5:9b', desc: 'Qwen3.5 중형 비전. 세밀한 이미지 설명', vram: 'VRAM ≈6GB' },
  { name: 'qwen3.8:27b', desc: 'Qwen 최신 27B 비전 — 가장 좋은 품질. 24GB 급 GPU', vram: 'VRAM ≈17GB' },
  { name: 'minicpm-v4.5', desc: '8B 경량 비전 — 이미지·영상 이해에 특화', vram: 'VRAM ≈5.5GB' },
  { name: 'muse-glimmer', desc: 'Meta 30B 멀티모달, 상시 로컬 에이전트용', vram: 'VRAM ≈18GB' },
]
// 'best' 추천 모델 — 백엔드 최후 기본값(core/ollama_client.DEFAULT_OLLAMA_MODEL)과 같게 유지한다
const RECOMMENDED_OLLAMA_MODEL = (OLLAMA_RECOMMENDED.find((rec) => rec.best) || OLLAMA_RECOMMENDED[0]).name
// 설치 여부는 같은 모델(:latest 무시)만 — gemma4:12b 가 있다고 gemma4:e4b 까지 '설치됨'으로 보지 않는다
function isOllamaModelInstalled(name: string): boolean {
  return isInstalledOllamaModel(name, ollamaModels.value)
}
function pickRecommendedOllamaModel(name: string) {
  // 설치돼 있으면 그 정확한 이름으로 — 없으면 이름만 적어 두고 pull 안내가 뜬다
  ollamaModel.value = findInstalledModel(name, ollamaModels.value) || name
  saveOllamaModel()
}
const ollamaUrl = ref(storedOllamaUrl())
// 저장된 모델이 없으면 '' — 목록을 받으면 설치 모델로 맞추고, 그 전엔 백엔드가 설치 모델로 정한다
const ollamaModel = ref(storedOllamaModel())
const ollamaModels = ref<string[]>([])
const ollamaUnloadOnGen = ref(window.localStorage.getItem('ollamaUnloadOnGen') === 'true')
// 히스토리 미리보기 품질 (썸네일 폭) — App.vue 의 useHistoryThumbs 가 previewThumbWidthChanged 로 즉시 반영
const previewThumbWidth = ref(normalizePreviewThumbWidth(window.localStorage.getItem('previewThumbWidth')))
// CustomSelect 는 값을 그대로 표시하므로 라벨 문자열을 옵션으로 쓰고 라벨 ↔ 폭을 여기서 맞춘다
const previewThumbOptions: string[] = PREVIEW_THUMB_PRESETS.map(p => p.label)
const previewThumbLabel = computed(() => PREVIEW_THUMB_PRESETS.find(p => p.value === previewThumbWidth.value)?.label || previewThumbOptions[1])
function setPreviewThumbByLabel(label: unknown) {
  const preset = PREVIEW_THUMB_PRESETS.find(p => p.label === String(label))
  setPreviewThumbWidth(preset ? preset.value : previewThumbWidth.value)
}
function setPreviewThumbWidth(value: unknown) {
  const w = normalizePreviewThumbWidth(value)
  previewThumbWidth.value = w
  persistUiPrefs({ previewThumbWidth: w })
  try { window.dispatchEvent(new CustomEvent('previewThumbWidthChanged', { detail: { value: w } })) } catch {}
}
// 생성 후 백엔드 모델 언로드 (기본 off) — Python 이 ui_prefs.unloadModelsAfterGen 을 읽어 결정
const unloadModelsAfterGen = ref(window.localStorage.getItem('unloadModelsAfterGen') === 'true')
function saveUnloadModelsAfterGen() {
  persistUiPrefs({ unloadModelsAfterGen: unloadModelsAfterGen.value })
}
// Forge output 폴더에도 저장 (기본 off) — WebUI 백엔드가 POST 직전에 ui_prefs.forgeSaveOutputs 로
// save_images 를 확정한다(core/forge_output_policy.py). 끄면 앱 저장본만 남는다.
const forgeSaveOutputs = ref(window.localStorage.getItem('forgeSaveOutputs') === 'true')
function saveForgeSaveOutputs() {
  persistUiPrefs({ forgeSaveOutputs: forgeSaveOutputs.value })
}
// ComfyUI SAM3 모델 RAM 보관 (기본 on) — ComfyUI 백엔드가 워크플로 컴파일 때 ui_prefs.comfySam3KeepInRam 을
// 읽어 SAM3 Mask 노드의 cache_model 로 싣는다(core/comfy_sam3_cache_policy.py). Forge 의 sam3_unload_keep_in_ram 대응.
const comfySam3KeepInRam = ref(window.localStorage.getItem('comfySam3KeepInRam') !== 'false')
function saveComfySam3KeepInRam() {
  persistUiPrefs({ comfySam3KeepInRam: comfySam3KeepInRam.value })
}

// Ollama 세 값은 각각 따로 저장한다 — 한 번에 셋을 쓰면 URL 수정이나 '언로드' 체크 하나가 이 화면의
// 낡은 모델 ref 까지 되써서 대화 탭에서 고른 모델을 되돌렸다(감사 #41). ui_prefs.json 에 즉시 반영 →
// Python 생성 경로가 읽어 언로드 판단.
function saveOllamaUrl() {
  persistUiPrefs({ ollamaUrl: ollamaUrl.value })
}
function saveOllamaModel() {
  persistUiPrefs({ ollamaModel: ollamaModel.value })
}
function saveOllamaUnloadOnGen() {
  persistUiPrefs({ ollamaUnloadOnGen: ollamaUnloadOnGen.value })
}

// ── AI 어시스트 5-LLM 공급자 설정 ──
type AiAssistProviderId = 'ollama' | 'lmstudio' | 'gemini' | 'openai' | 'anthropic'
interface AiAssistProviderDef {
  id: AiAssistProviderId
  label: string
  defaultUrl: string
  cloud: boolean
  defaultModel: string
  modelPlaceholder: string
}
const AI_ASSIST_PROVIDERS: readonly AiAssistProviderDef[] = [
  { id: 'ollama', label: 'Ollama (로컬)', defaultUrl: DEFAULT_OLLAMA_URL, cloud: false, defaultModel: '', modelPlaceholder: 'gemma4:e4b, qwen3.5:9b 등' },
  { id: 'lmstudio', label: 'LM Studio (로컬)', defaultUrl: 'http://localhost:1234', cloud: false, defaultModel: '', modelPlaceholder: '로컬 모델 ID 입력' },
  { id: 'gemini', label: 'Google Gemini', defaultUrl: 'https://generativelanguage.googleapis.com/v1beta', cloud: true, defaultModel: 'gemini-2.5-flash', modelPlaceholder: 'gemini-2.5-flash, gemini-2.5-pro 등' },
  { id: 'openai', label: 'OpenAI', defaultUrl: 'https://api.openai.com/v1', cloud: true, defaultModel: 'gpt-4.1-mini', modelPlaceholder: 'gpt-4.1-mini, gpt-5.2 등' },
  { id: 'anthropic', label: 'Anthropic', defaultUrl: 'https://api.anthropic.com', cloud: true, defaultModel: 'claude-sonnet-4-6', modelPlaceholder: 'claude-sonnet-4-6, claude-haiku-4-5 등' },
]

function _safeStorageGet(key: string): string {
  try { return String(window?.localStorage?.getItem?.(key) || '').trim() } catch { return '' }
}
function _safeStorageSet(key: string, value: string): void {
  try { window?.localStorage?.setItem?.(key, value) } catch {}
}
function _normalizeAiAssistProvider(raw: unknown): AiAssistProviderId {
  const id = String(raw || '').trim().toLowerCase()
  return AI_ASSIST_PROVIDERS.some(p => p.id === id) ? (id as AiAssistProviderId) : 'ollama'
}
function _providerDef(id: AiAssistProviderId): AiAssistProviderDef {
  return AI_ASSIST_PROVIDERS.find(p => p.id === id) || AI_ASSIST_PROVIDERS[0]
}
function _isDesktopKeyHost(): boolean {
  try {
    const host = window as Window & { qt?: { webChannelTransport?: unknown }; __AISTUDIO_WS_PORT__?: unknown; __AISTUDIO_WS_URL__?: unknown }
    return !!host?.qt?.webChannelTransport && !host.__AISTUDIO_WS_PORT__ && !host.__AISTUDIO_WS_URL__
  } catch {
    return false
  }
}
function _readAiAssistProfile(id: AiAssistProviderId): { url: string; model: string } {
  const def = _providerDef(id)
  if (id === 'ollama') return { url: ollamaUrl.value || DEFAULT_OLLAMA_URL, model: ollamaModel.value }
  const url = _safeStorageGet(`aiAssist.${id}.url`) || def.defaultUrl
  const model = _safeStorageGet(`aiAssist.${id}.model`) || def.defaultModel
  return { url, model }
}

const aiAssistProvider = ref<AiAssistProviderId>(_normalizeAiAssistProvider(_safeStorageGet('aiAssistProvider')))
const _initialAiProfile = _readAiAssistProfile(aiAssistProvider.value)
const aiAssistUrl = ref(_initialAiProfile.url)
const aiAssistModel = ref(_initialAiProfile.model)
const aiAssistModels = ref<string[]>([])
const aiAssistCanManageKeys = _isDesktopKeyHost()
const aiAssistProviderInfo = computed(() => _providerDef(aiAssistProvider.value))
const aiAssistIsCloud = computed(() => aiAssistProviderInfo.value.cloud)
const activeAiAssistUrl = computed(() => aiAssistProvider.value === 'ollama' ? ollamaUrl.value : aiAssistUrl.value)
const activeAiAssistModel = computed(() => aiAssistProvider.value === 'ollama' ? ollamaModel.value : aiAssistModel.value)
const activeAiAssistModels = computed(() => aiAssistProvider.value === 'ollama' ? ollamaModels.value : aiAssistModels.value)

const aiKeyInputRef = ref<HTMLInputElement | null>(null)
const aiKeyConfigured = ref(false)
const aiKeyMasked = ref('')
const aiKeySource = ref<'vault' | 'env' | 'none'>('none')
const aiKeyPending = ref(false)
const aiKeyError = ref('')
const aiKeySourceLabel = computed(() => {
  if (aiKeyPending.value) return '확인 중…'
  if (aiKeySource.value === 'vault') return '보안 저장소 (Vault)'
  if (aiKeySource.value === 'env') return '환경변수 (ENV)'
  return aiKeyConfigured.value ? '보안 저장소 (Vault)' : '미등록'
})
const aiKeySourceClass = computed(() => ({
  ok: aiKeySource.value === 'vault' || (aiKeyConfigured.value && aiKeySource.value !== 'env'),
  info: aiKeySource.value === 'env',
  warn: !aiKeyConfigured.value && aiKeySource.value === 'none',
}))

interface AiConnTestResult {
  ok: boolean
  provider: string
  model: string
  latencyMs: number
  modelCount: number
  message: string
  error: string
}
const aiConnResult = ref<AiConnTestResult | null>(null)
let _aiKeyReqId = ''
let _aiKeyMutated = false
let _aiKeyTimer: ReturnType<typeof setTimeout> | null = null
let _aiModelsReqId = ''
let _aiModelsTimer: ReturnType<typeof setTimeout> | null = null
let _aiConnReqId = ''
let _aiConnTimer: ReturnType<typeof setTimeout> | null = null

function _aiUid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
}
function clearAiAssistTimers() {
  if (_aiKeyTimer) { clearTimeout(_aiKeyTimer); _aiKeyTimer = null }
  if (_aiModelsTimer) { clearTimeout(_aiModelsTimer); _aiModelsTimer = null }
  if (_aiConnTimer) { clearTimeout(_aiConnTimer); _aiConnTimer = null }
}
function _buildAiAssistProfilesPayload(): Record<string, { url?: string; model: string }> {
  const out: Record<string, { url?: string; model: string }> = {}
  for (const def of AI_ASSIST_PROVIDERS) {
    const prof = _readAiAssistProfile(def.id)
    out[def.id] = def.cloud ? { model: prof.model } : prof
  }
  return out
}
function saveAiAssistProfile() {
  const id = aiAssistProvider.value
  _safeStorageSet('aiAssistProvider', id)
  if (id !== 'ollama') {
    const def = _providerDef(id)
    const nextUrl = (aiAssistUrl.value || '').trim() || def.defaultUrl
    aiAssistUrl.value = nextUrl
    _safeStorageSet(`aiAssist.${id}.url`, nextUrl)
    _safeStorageSet(`aiAssist.${id}.model`, aiAssistModel.value.trim())
  }
  persistUiPrefs({
    aiAssistProvider: id,
    aiAssistUrl: aiAssistIsCloud.value ? _providerDef(id).defaultUrl : activeAiAssistUrl.value,
    aiAssistModel: activeAiAssistModel.value,
    aiAssistProfiles: _buildAiAssistProfilesPayload(),
  })
}
function restoreAiAssistPrefs(prefs: Record<string, any>) {
  if (!prefs || typeof prefs !== 'object') return
  const profiles = prefs.aiAssistProfiles
  if (profiles && typeof profiles === 'object') {
    for (const def of AI_ASSIST_PROVIDERS) {
      if (def.id === 'ollama') continue
      const p = profiles[def.id]
      if (!p || typeof p !== 'object') continue
      if (typeof p.model === 'string') _safeStorageSet(`aiAssist.${def.id}.model`, p.model.trim())
      if (!def.cloud && typeof p.url === 'string' && p.url.trim()) _safeStorageSet(`aiAssist.${def.id}.url`, p.url.trim())
    }
  }
  if (typeof prefs.aiAssistProvider === 'string') {
    const nextProv = _normalizeAiAssistProvider(prefs.aiAssistProvider)
    aiAssistProvider.value = nextProv
    _safeStorageSet('aiAssistProvider', nextProv)
  }
  const restored = _readAiAssistProfile(aiAssistProvider.value)
  if (aiAssistProvider.value !== 'ollama') {
    aiAssistUrl.value = restored.url
    aiAssistModel.value = (typeof prefs.aiAssistModel === 'string' && prefs.aiAssistModel.trim()) || restored.model
    requestAiAssistKeyStatus()
    requestAiAssistModels()
  }
}
function onAiAssistProviderChange() {
  aiConnResult.value = null
  aiAssistModels.value = []
  const next = _readAiAssistProfile(aiAssistProvider.value)
  if (aiAssistProvider.value !== 'ollama') {
    aiAssistUrl.value = next.url
    aiAssistModel.value = next.model
  }
  saveAiAssistProfile()
  if (aiAssistProvider.value === 'ollama') {
    void autoLoadOllamaModels()
  } else {
    requestAiAssistKeyStatus()
    requestAiAssistModels()
  }
}
function requestAiAssistKeyStatus() {
  if (_aiKeyTimer) { clearTimeout(_aiKeyTimer); _aiKeyTimer = null }
  _aiKeyReqId = ''
  aiKeyConfigured.value = false
  aiKeyMasked.value = ''
  aiKeySource.value = 'none'
  aiKeyError.value = ''
  aiKeyPending.value = false
  if (!aiAssistIsCloud.value) return
  _aiKeyReqId = _aiUid('ai-key')
  _aiKeyMutated = false
  aiKeyPending.value = true
  const reqId = _aiKeyReqId
  _aiKeyTimer = setTimeout(() => {
    if (_aiKeyReqId !== reqId) return
    aiKeyPending.value = false
    aiKeyError.value = 'API 키 상태 응답이 없습니다.'
  }, 10000)
  requestAction('chat_get_provider_status', { id: reqId, provider: aiAssistProvider.value })
}
function submitAiAssistKey() {
  const input = aiKeyInputRef.value
  const raw = input?.value?.trim() || ''
  if (!aiAssistIsCloud.value || !aiAssistCanManageKeys || !raw || aiKeyPending.value) return
  if (input) input.value = ''
  _aiKeyReqId = _aiUid('ai-key-save')
  _aiKeyMutated = true
  aiKeyPending.value = true
  aiKeyError.value = ''
  const reqId = _aiKeyReqId
  if (_aiKeyTimer) clearTimeout(_aiKeyTimer)
  _aiKeyTimer = setTimeout(() => {
    if (_aiKeyReqId !== reqId) return
    aiKeyPending.value = false
    aiKeyError.value = 'API 키 저장 응답이 없습니다.'
  }, 12000)
  requestAction('chat_save_api_key', { id: reqId, provider: aiAssistProvider.value, key: raw })
}
function removeAiAssistKey() {
  if (!aiAssistIsCloud.value || !aiAssistCanManageKeys || aiKeyPending.value || aiKeySource.value !== 'vault') return
  if (aiKeyInputRef.value) aiKeyInputRef.value.value = ''
  _aiKeyReqId = _aiUid('ai-key-del')
  _aiKeyMutated = true
  aiKeyPending.value = true
  aiKeyError.value = ''
  const reqId = _aiKeyReqId
  if (_aiKeyTimer) clearTimeout(_aiKeyTimer)
  _aiKeyTimer = setTimeout(() => {
    if (_aiKeyReqId !== reqId) return
    aiKeyPending.value = false
    aiKeyError.value = 'API 키 삭제 응답이 없습니다.'
  }, 12000)
  requestAction('chat_delete_api_key', { id: reqId, provider: aiAssistProvider.value })
}
function requestAiAssistModels() {
  if (aiAssistProvider.value === 'ollama') { void loadOllamaModels(); return }
  _aiModelsReqId = _aiUid('ai-models')
  const reqId = _aiModelsReqId
  ollamaLoadingModels.value = true
  if (_aiModelsTimer) clearTimeout(_aiModelsTimer)
  _aiModelsTimer = setTimeout(() => {
    if (_aiModelsReqId !== reqId) return
    ollamaLoadingModels.value = false
  }, 12000)
  requestAction('chat_models', { id: reqId, provider: aiAssistProvider.value, url: aiAssistUrl.value })
}
function refreshAiAssistModels() {
  if (aiAssistProvider.value === 'ollama') { void loadOllamaModels(); return }
  requestAiAssistModels()
}
function testAiAssistConnection() {
  if (ollamaTesting.value || ollamaLoadingModels.value) return
  _aiConnReqId = _aiUid('ai-conn')
  const reqId = _aiConnReqId
  ollamaTesting.value = true
  aiConnResult.value = null
  if (_aiConnTimer) clearTimeout(_aiConnTimer)
  _aiConnTimer = setTimeout(() => {
    if (_aiConnReqId !== reqId) return
    ollamaTesting.value = false
    aiConnResult.value = {
      ok: false,
      provider: aiAssistProvider.value,
      model: activeAiAssistModel.value,
      latencyMs: 0,
      modelCount: 0,
      message: '',
      error: '연결 테스트 응답 시간이 초과되었습니다.',
    }
  }, 16000)
  requestAction('chat_test_connection' as ActionName, {
    id: reqId,
    provider: aiAssistProvider.value,
    url: activeAiAssistUrl.value,
    model: activeAiAssistModel.value,
  })
}
function handleAiAssistModelsReady(raw: string) {
  try {
    const ev = JSON.parse(raw)
    if (!ev || ev.id !== _aiModelsReqId || (ev.provider && ev.provider !== aiAssistProvider.value)) return
    if (_aiModelsTimer) { clearTimeout(_aiModelsTimer); _aiModelsTimer = null }
    ollamaLoadingModels.value = false
    if (!ev.ok || !Array.isArray(ev.models)) return
    const list = ev.models.filter((item: unknown): item is string => typeof item === 'string' && !!item.trim())
    aiAssistModels.value = list
    if (list.length && !aiAssistModel.value) {
      aiAssistModel.value = list[0]
      saveAiAssistProfile()
    }
  } catch {}
}
function handleAiAssistProviderStatus(raw: string) {
  try {
    const ev = JSON.parse(raw)
    if (!ev || typeof ev !== 'object') return
    if (ev.kind === 'connection_test') {
      if (!_aiConnReqId || ev.id !== _aiConnReqId) return
      if (_aiConnTimer) { clearTimeout(_aiConnTimer); _aiConnTimer = null }
      _aiConnReqId = ''
      ollamaTesting.value = false
      aiConnResult.value = {
        ok: ev.ok === true,
        provider: String(ev.provider || aiAssistProvider.value),
        model: String(ev.model || activeAiAssistModel.value),
        latencyMs: Number(ev.latencyMs) || 0,
        modelCount: Number(ev.modelCount) || 0,
        message: String(ev.message || ''),
        error: String(ev.error || '연결에 실패했습니다.'),
      }
      if (aiConnResult.value.ok) {
        requestAction('show_toast', { type: 'success', msg: aiConnResult.value.message })
        refreshAiAssistModels()
      } else {
        requestAction('show_toast', { type: 'error', msg: aiConnResult.value.error })
      }
      return
    }
    if (!_aiKeyReqId || ev.id !== _aiKeyReqId || ev.provider !== aiAssistProvider.value) return
    if (_aiKeyTimer) { clearTimeout(_aiKeyTimer); _aiKeyTimer = null }
    _aiKeyReqId = ''
    aiKeyPending.value = false
    if (!ev.ok) { aiKeyError.value = String(ev.error || 'API 키 상태를 확인하지 못했습니다.'); return }
    aiKeyError.value = ''
    aiKeyConfigured.value = ev.configured === true
    aiKeyMasked.value = aiKeyConfigured.value && typeof ev.masked === 'string' ? ev.masked : ''
    const src = ev.source
    aiKeySource.value = src === 'vault' || src === 'env' || src === 'none'
      ? src
      : (aiKeyConfigured.value ? 'vault' : 'none')
    if (_aiKeyMutated) {
      _aiKeyMutated = false
      requestAiAssistModels()
    }
  } catch {}
}

const ollamaTesting = ref(false)
const ollamaLoadingModels = ref(false)
let _ollamaBusyTimer: ReturnType<typeof setTimeout> | null = null
function _clearOllamaBusy() {
  ollamaTesting.value = false
  ollamaLoadingModels.value = false
  if (_ollamaBusyTimer) { clearTimeout(_ollamaBusyTimer); _ollamaBusyTimer = null }
}
function _armOllamaBusyTimeout() {
  if (_ollamaBusyTimer) clearTimeout(_ollamaBusyTimer)
  _ollamaBusyTimer = setTimeout(() => { _clearOllamaBusy() }, 15000)
}
async function _requestOllamaModels(kind: 'test' | 'refresh') {
  if (ollamaTesting.value || ollamaLoadingModels.value) return
  if (kind === 'test') ollamaTesting.value = true
  else ollamaLoadingModels.value = true
  _ollamaRequestMode = 'test'
  _armOllamaBusyTimeout()
  try {
    const backend: any = await getBackend()
    // 결과는 ollamaModelsReady → handleOllamaModels (동기 ollamaListModels 는 없앴다)
    if (backend.requestOllamaModels) backend.requestOllamaModels(ollamaUrl.value)
    else _clearOllamaBusy()
  } catch {
    _clearOllamaBusy()
  }
}
async function testOllama() { await _requestOllamaModels('test') }
async function loadOllamaModels() { await _requestOllamaModels('refresh') }
// 시작 시 조용히 모델 목록 자동 로드 (caption 탭과 동일). 실패하면 Ollama 연결부터 안내.
async function autoLoadOllamaModels() {
  _ollamaRequestMode = 'auto'
  const backend: any = await getBackend()
  if (backend.requestOllamaModels) backend.requestOllamaModels(ollamaUrl.value)
}
let _ollamaRequestMode: 'test' | 'auto' | null = null
function handleOllamaModels(json: string) {
  if (!_ollamaRequestMode) return
  const mode = _ollamaRequestMode
  try {
    const payload = JSON.parse(json)
    const models = Array.isArray(payload) ? payload : payload.models
    if (!Array.isArray(payload) && payload.url && payload.url !== ollamaUrl.value) {
      _ollamaRequestMode = null
      _clearOllamaBusy()
      return
    }
    _ollamaRequestMode = null
    _clearOllamaBusy()
    if (!Array.isArray(models)) throw new Error('invalid models payload')
    ollamaModels.value = models
    if (models.length > 0) {
      if (mode === 'test') requestAction('show_toast', { type: 'success', msg: `Ollama 연결 성공! ${models.length}개 모델 발견` })
      // 백엔드 resolve_model 과 같은 규칙(utils/ollamaPrefs): 같은 모델 → 같은 계열 태그 → 첫 모델
      const next = resolveInstalledModel(ollamaModel.value, models)
      if (next && next !== ollamaModel.value) { ollamaModel.value = next; saveOllamaModel() }
    } else {
      const msg = mode === 'test'
        ? 'Ollama 연결됨 — 설치된 모델 없음'
        : 'Ollama 연결을 먼저 확인하세요 (실행 중인지 · URL · 설치된 모델). Settings → AI Assistant'
      requestAction('show_toast', { type: mode === 'test' ? 'info' : 'warning', msg })
    }
  } catch {
    _ollamaRequestMode = null
    _clearOllamaBusy()
    requestAction('show_toast', { type: 'error', msg: 'Ollama 연결 실패 — Ollama 실행/URL을 확인하세요' })
  }
}
</script>

<style scoped>
.policy-select {
  width: auto;
  min-width: 220px;
  max-width: 310px;
  height: 34px;
  padding: 0 30px 0 11px;
  border: 1px solid color-mix(in srgb, var(--border-strong) 45%, var(--border));
  border-radius: 8px;
  color: var(--text-primary);
  background-color: var(--bg-card);
  font-size: var(--fs-meta);
  font-weight: var(--fw-medium);
}
.policy-select:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px var(--accent-dim);
}
.runtime-arg-presets {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 8px;
}
.runtime-arg-presets-label {
  font-size: var(--fs-label);
  font-weight: var(--fw-medium);
  color: var(--text-muted);
  white-space: nowrap;
}

.settings-workspace {
  height: 100%;
  display: flex;
  background: var(--bg-primary);
  color: var(--text-primary);
}

/* ── 좌측 카테고리 내비게이션 ── */
.settings-nav {
  width: 244px; flex-shrink: 0; min-height: 0; overflow-y: auto;
  background: var(--bg-secondary);
  border-right: 1px solid var(--border);
  padding: 20px 10px 80px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.nav-header {
  font-size: var(--fs-title);
  font-weight: var(--fw-bold);
  color: var(--text-primary);
  letter-spacing: 0;
  padding: 2px 12px 8px;
}
.settings-search-wrap { position: relative; padding: 0 12px; margin-bottom: 12px; }
.search-icon {
  position: absolute;
  left: 22px;
  top: 50%;
  transform: translateY(-50%);
  color: var(--text-muted);
  pointer-events: none;
}
.settings-search {
  width: 100%;
  height: 34px;
  padding: 0 30px 0 31px;
  background: var(--bg-input);
  border: 1px solid color-mix(in srgb, var(--border-strong) 42%, var(--border));
  border-radius: 8px;
  color: var(--text-primary);
  font-size: var(--fs-meta);
  outline: none;
  font-family: inherit;
  transition: border-color 140ms ease, box-shadow 140ms ease, background 140ms ease;
}
.settings-search::placeholder { color: var(--text-muted); }
.settings-search:focus {
  border-color: var(--accent);
  background: var(--bg-card);
  box-shadow: 0 0 0 2px var(--accent-dim);
}
.search-clear {
  position: absolute;
  right: 17px;
  top: 50%;
  transform: translateY(-50%);
  width: 22px;
  height: 22px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: none;
  border: none;
  border-radius: 5px;
  color: var(--text-muted);
  cursor: pointer;
  padding: 0;
}
.search-clear:hover {
  background: var(--bg-button-hover);
  color: var(--state-alert-fg);
}
.nav-list {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.nav-empty {
  padding: 16px 12px;
  font-size: var(--fs-meta);
  color: var(--text-muted);
  text-align: center;
}
.settings-search-results {
  display: grid;
  gap: 6px;
  margin-top: 6px;
  padding-top: 12px;
  border-top: 1px solid var(--border);
}
.settings-search-results button {
  min-width: 0;
  display: grid;
  gap: 3px;
  text-align: left;
  padding: 9px 11px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--bg-card);
  color: var(--text-primary);
  font-size: var(--fs-meta);
  white-space: normal;
  overflow-wrap: anywhere;
  cursor: pointer;
  transition: border-color 140ms ease, background 140ms ease;
}
.settings-search-results button:hover {
  border-color: var(--edge);
  background: var(--bg-button-hover);
}
.settings-search-results small {
  color: var(--accent);
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
}
.settings-search-results button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
:deep(.settings-search-hit) { outline: 2px solid var(--accent); outline-offset: 3px; border-radius: 8px; scroll-margin: 32px; }

.nav-item {
  position: relative;
  height: 37px;
  padding: 0 12px;
  border: 1px solid transparent;
  background: transparent;
  border-radius: 9px;
  display: flex;
  align-items: center;
  gap: 10px;
  cursor: pointer;
  text-align: left;
  transition: background 140ms ease, border-color 140ms ease, color 140ms ease;
}
/* 선 아이콘은 흐려지면 형태가 안 읽힌다 — 색으로 구분한다 */
.nav-item .icon { flex-shrink: 0; color: var(--text-muted); transition: color 140ms ease; }
.nav-item .label {
  font-size: var(--fs-body);
  font-weight: var(--fw-medium);
  color: var(--text-secondary);
  letter-spacing: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.nav-item:hover {
  background: color-mix(in srgb, var(--bg-button) 75%, transparent);
  border-color: color-mix(in srgb, var(--border) 90%, transparent);
}
.nav-item:hover .icon, .nav-item:hover .label { color: var(--text-primary); }
.nav-item.active {
  background: var(--accent-dim);
  border-color: color-mix(in srgb, var(--accent) 36%, transparent);
}
.nav-item.active::before {
  content: '';
  position: absolute;
  left: 0;
  top: 7px;
  bottom: 7px;
  width: 3px;
  border-radius: 0 3px 3px 0;
  background: var(--accent);
}
.nav-item.active .icon, .nav-item.active .label {
  color: var(--accent);
  font-weight: var(--fw-bold);
}

/* ── 우측 콘텐츠 영역 ── */
.settings-body {
  flex: 1; min-width: 0; overflow-y: auto;
  padding: 28px max(40px, var(--notif-gutter)) 88px 40px;
}
.settings-content {
  max-width: 780px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.settings-page-header {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 2px 2px 16px;
  border-bottom: 1px solid color-mix(in srgb, var(--border-strong) 40%, var(--rule));
}
.page-header-icon {
  width: 40px;
  height: 40px;
  flex-shrink: 0;
  border-radius: 10px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--accent-dim);
  border: 1px solid color-mix(in srgb, var(--accent) 30%, transparent);
  color: var(--accent);
}
.page-header-copy { min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.page-header-copy h1 {
  margin: 0;
  font-size: 20px;
  font-weight: var(--fw-bold);
  color: var(--text-primary);
  line-height: 1.25;
  letter-spacing: -0.01em;
}
.page-header-copy p {
  margin: 0;
  font-size: var(--fs-meta);
  color: var(--text-secondary);
  line-height: 1.5;
  word-break: keep-all;
}

.section-fade { animation: fadeIn 0.22s ease-out; }
@keyframes fadeIn { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: translateY(0); } }

/* ── 공용 프로스티드 카드 및 섹션 헤더 ── */
.glass-card { background: var(--bg-card); border: 1px solid color-mix(in srgb, var(--border-strong) 45%, var(--border)); border-radius: var(--radius-card); padding: 22px 24px; backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px); }

.glass-card > label,
.glass-card > h3 {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin: 0 0 14px;
  padding-bottom: 11px;
  border-bottom: 1px solid color-mix(in srgb, var(--border-strong) 34%, var(--rule));
  font-size: var(--fs-title);
  font-weight: var(--fw-bold);
  color: var(--text-primary);
  letter-spacing: 0;
  line-height: 1.35;
}
.forge-card-heading,
.theme-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 11px;
  margin-bottom: 12px;
  border-bottom: 1px solid color-mix(in srgb, var(--border-strong) 34%, var(--rule));
}
.forge-card-heading > label,
.theme-card-head > label {
  margin: 0;
  font-size: var(--fs-title);
  font-weight: var(--fw-bold);
  color: var(--text-primary);
  letter-spacing: 0;
}

.card-note {
  margin: 0;
  font-size: var(--fs-meta);
  color: var(--text-secondary);
  line-height: 1.6;
  word-break: keep-all;
  overflow-wrap: break-word;
}

.info-stack { display: flex; flex-direction: column; gap: 10px; }
.info-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 16px;
  padding: 11px 14px;
  border-radius: 10px;
  background: color-mix(in srgb, var(--bg-input) 82%, transparent);
  border: 1px solid color-mix(in srgb, var(--border-strong) 34%, var(--border));
}
.info-row-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  flex-shrink: 0;
}
.desc {
  font-size: var(--fs-body);
  font-weight: var(--fw-medium);
  color: var(--text-primary);
  line-height: 1.5;
  word-break: keep-all;
}
.val-badge {
  background: var(--accent-dim);
  border: 1px solid color-mix(in srgb, var(--accent) 34%, transparent);
  padding: 4px 12px;
  border-radius: var(--radius-pill);
  font-size: var(--fs-meta);
  font-weight: var(--fw-bold);
  color: var(--accent);
  font-family: var(--font-mono);
  white-space: nowrap;
}

.setting-select-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  padding: 13px 16px;
  border-radius: 10px;
  background: color-mix(in srgb, var(--bg-input) 82%, transparent);
  border: 1px solid color-mix(in srgb, var(--border-strong) 34%, var(--border));
}
.setting-select-copy { flex: 1; min-width: 0; }
.setting-select-copy > span {
  font-size: var(--fs-body);
  font-weight: var(--fw-bold);
  color: var(--text-primary);
}
.setting-select-control {
  width: 224px;
  flex-shrink: 0;
}

/* 공용 인라인 설명 */
small.hint-inline {
  display: block;
  margin-top: 4px;
  font-size: var(--fs-meta);
  color: var(--text-muted);
  font-weight: var(--fw-normal);
  line-height: 1.58;
  word-break: keep-all;
  overflow-wrap: break-word;
}

/* 버튼 위계 보정 */
.btn-pill {
  min-height: 36px;
  padding: 7px 16px;
  border-radius: 9px;
  font-size: var(--fs-meta);
  font-weight: var(--fw-bold);
  white-space: nowrap;
}
.btn-pill.compact {
  min-width: 72px;
  min-height: 32px;
  padding: 6px 12px;
  border-radius: 8px;
  font-size: var(--fs-meta);
}

/* ── 앱 업데이트 ── */
.app-update-section { width: 100%; container-type: inline-size; }
.update-readonly {
  background: color-mix(in srgb, var(--state-warn-fg) 10%, transparent);
  border-color: color-mix(in srgb, var(--state-warn-fg) 36%, transparent);
  color: var(--text-secondary);
}
.update-readonly strong { color: var(--state-warn-fg); margin-right: 5px; }
.app-update-card { border-color: color-mix(in srgb, var(--accent) 26%, var(--border)); }
.app-update-header, .app-update-notes-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 18px;
  padding-bottom: 12px;
  border-bottom: 1px solid color-mix(in srgb, var(--border-strong) 34%, var(--rule));
}
.app-update-eyebrow {
  color: var(--accent);
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
  letter-spacing: 0.04em;
}
.app-update-header h2, .app-update-notes-head h2 {
  margin: 4px 0 0;
  color: var(--text-primary);
  font-size: 17px;
  font-weight: var(--fw-bold);
}
.app-update-header p { margin: 6px 0 0; color: var(--text-secondary); font-size: var(--fs-meta); }
.app-update-header p b { color: var(--text-primary); }
.app-update-state {
  flex-shrink: 0;
  padding: 4px 10px;
  border: 1px solid color-mix(in srgb, var(--border-strong) 45%, var(--border));
  border-radius: var(--radius-pill);
  background: var(--bg-input);
  color: var(--text-muted);
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
  white-space: nowrap;
}
.app-update-state.available {
  border-color: color-mix(in srgb, var(--state-warn-fg) 42%, transparent);
  background: color-mix(in srgb, var(--state-warn-fg) 12%, transparent);
  color: var(--state-warn-fg);
}
.app-update-state.current {
  border-color: color-mix(in srgb, var(--state-ok-fg) 42%, transparent);
  background: color-mix(in srgb, var(--state-ok-fg) 12%, transparent);
  color: var(--state-ok-fg);
}
.app-update-state.busy {
  border-color: color-mix(in srgb, var(--state-info-fg) 42%, transparent);
  background: color-mix(in srgb, var(--state-info-fg) 12%, transparent);
  color: var(--state-info-fg);
}
.app-update-version-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.app-update-version {
  min-width: 0;
  padding: 13px 15px;
  border: 1px solid color-mix(in srgb, var(--border-strong) 34%, var(--border));
  border-radius: 10px;
  background: color-mix(in srgb, var(--bg-input) 82%, transparent);
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.app-update-version span, .app-update-version small { color: var(--text-muted); font-size: var(--fs-label); }
.app-update-version strong {
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--text-primary);
  font-size: var(--fs-body);
  font-family: var(--font-mono);
  white-space: nowrap;
}
.app-update-toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  padding: 13px 15px;
  border-radius: 10px;
  border: 1px solid color-mix(in srgb, var(--border-strong) 34%, var(--border));
  background: color-mix(in srgb, var(--bg-input) 82%, transparent);
}
.app-update-toggle > div { display: flex; flex-direction: column; gap: 3px; }
.app-update-toggle strong { color: var(--text-primary); font-size: var(--fs-body); font-weight: var(--fw-bold); }
.app-update-toggle small { color: var(--text-muted); font-size: var(--fs-meta); line-height: 1.45; }
.app-update-notice {
  padding: 11px 13px;
  border: 1px solid color-mix(in srgb, var(--state-warn-fg) 36%, transparent);
  border-radius: 9px;
  background: color-mix(in srgb, var(--state-warn-fg) 10%, transparent);
  color: var(--state-warn-fg);
  font-size: var(--fs-meta);
  line-height: 1.55;
}
.app-update-notice.development {
  border-color: color-mix(in srgb, var(--state-info-fg) 36%, transparent);
  background: color-mix(in srgb, var(--state-info-fg) 10%, transparent);
  color: var(--state-info-fg);
}
.app-update-receipt {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 11px 13px;
  border: 1px solid color-mix(in srgb, var(--state-ok-fg) 36%, transparent);
  border-radius: 9px;
  background: color-mix(in srgb, var(--state-ok-fg) 10%, transparent);
  color: var(--state-ok-fg);
  font-size: var(--fs-meta);
  line-height: 1.5;
}
.app-update-receipt.failed {
  border-color: color-mix(in srgb, var(--state-alert-fg) 38%, transparent);
  background: color-mix(in srgb, var(--state-alert-fg) 10%, transparent);
  color: var(--state-alert-fg);
}
.app-update-receipt span { color: var(--text-secondary); }
.app-update-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.app-update-message {
  margin: 12px 0 0;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--bg-input);
  color: var(--text-secondary);
  font-size: var(--fs-meta);
  line-height: 1.5;
}
.app-update-checked { margin-top: 10px; color: var(--text-muted); font-size: var(--fs-label); text-align: right; }
.app-update-notes {
  max-height: 420px;
  margin: 14px 0 0;
  padding: 14px 16px;
  overflow: auto;
  white-space: pre-wrap;
  overflow-wrap: break-word;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--bg-input);
  color: var(--text-secondary);
  font-family: inherit;
  font-size: var(--fs-meta);
  line-height: 1.65;
}

@container (max-width: 460px) {
  .app-update-card { padding: 16px; }
  .app-update-header, .app-update-notes-head { flex-direction: column; gap: 10px; }
  .app-update-version-grid { grid-template-columns: 1fr; }
  .app-update-toggle { align-items: flex-start; flex-direction: column; gap: 10px; }
  .app-update-actions .btn-pill { flex: 1 1 100%; }
  .app-update-checked { text-align: left; }
}

.input-stack { display: flex; flex-direction: column; gap: 14px; }
.input-unit { display: flex; flex-direction: column; gap: 6px; }
.unit-label {
  position: static;
  background: transparent;
  padding: 0;
  font-size: var(--fs-meta);
  font-weight: var(--fw-medium);
  color: var(--text-secondary);
  letter-spacing: 0;
}

/* ── 인증 생성 API 게이트웨이 ── */
.generation-api-section { width: 100%; }
.generation-api-security {
  background: color-mix(in srgb, var(--state-info-fg) 10%, transparent);
  border-color: color-mix(in srgb, var(--state-info-fg) 34%, transparent);
  color: var(--text-secondary);
}
.generation-api-security strong { display: block; margin-bottom: 4px; color: var(--state-info-fg); letter-spacing: 0; }
.generation-api-security b { color: var(--text-primary); }
.generation-api-readonly {
  background: color-mix(in srgb, var(--state-warn-fg) 10%, transparent);
  border-color: color-mix(in srgb, var(--state-warn-fg) 36%, transparent);
  color: var(--text-secondary);
}
.generation-api-readonly strong { margin-right: 5px; color: var(--state-warn-fg); }
.generation-api-card { border-color: color-mix(in srgb, var(--state-info-fg) 22%, var(--border)); }
.generation-api-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding-bottom: 12px;
  border-bottom: 1px solid color-mix(in srgb, var(--border-strong) 34%, var(--rule));
}
.generation-api-eyebrow { color: var(--state-info-fg); font-size: var(--fs-label); font-weight: var(--fw-bold); letter-spacing: 0; }
.generation-api-header h2 { margin: 4px 0 0; color: var(--text-primary); font-size: 17px; font-weight: var(--fw-bold); }
.generation-api-badges { display: flex; align-items: center; flex-wrap: wrap; justify-content: flex-end; gap: 6px; }
.generation-api-badge {
  padding: 4px 9px;
  border: 1px solid color-mix(in srgb, var(--border-strong) 45%, var(--border));
  border-radius: var(--radius-pill);
  background: var(--bg-input);
  color: var(--text-muted);
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
  white-space: nowrap;
}
.generation-api-badge.on {
  border-color: color-mix(in srgb, var(--state-ok-fg) 42%, transparent);
  background: color-mix(in srgb, var(--state-ok-fg) 12%, transparent);
  color: var(--state-ok-fg);
}
.generation-api-toggle-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  margin-top: 16px;
  padding: 13px 15px;
  border-radius: 10px;
  border: 1px solid color-mix(in srgb, var(--border-strong) 34%, var(--border));
  background: color-mix(in srgb, var(--bg-input) 82%, transparent);
}
.generation-api-toggle-row > div { display: flex; flex-direction: column; gap: 3px; }
.generation-api-toggle-row strong { color: var(--text-primary); font-size: var(--fs-body); font-weight: var(--fw-bold); }
.generation-api-toggle-row small { color: var(--text-muted); font-size: var(--fs-meta); line-height: 1.45; }
.generation-api-toggle-row :deep(.tsw:disabled) { opacity: .45; cursor: not-allowed; }
.generation-api-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.generation-api-field { min-width: 0; display: flex; flex-direction: column; gap: 6px; margin-bottom: 0; }
.generation-api-field > span, .generation-api-endpoint > span {
  color: var(--text-secondary);
  font-size: var(--fs-meta);
  font-weight: var(--fw-medium);
  letter-spacing: 0;
}
.generation-api-field > small { color: var(--text-muted); font-size: var(--fs-label); line-height: 1.45; }
.generation-api-field input, .generation-api-field select {
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
  height: 36px;
  padding: 0 11px;
  border: 1px solid color-mix(in srgb, var(--border-strong) 42%, var(--border));
  border-radius: 8px;
  outline: none;
  background-color: var(--bg-input);
  color: var(--text-primary);
  font-family: var(--font-mono);
  font-size: var(--fs-meta);
}
.generation-api-field select { padding-right: 28px; }
.generation-api-field input:focus, .generation-api-field select:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px var(--accent-dim);
}
.generation-api-field input:disabled, .generation-api-field select:disabled { opacity: .5; cursor: not-allowed; }
.generation-api-secret { display: grid; grid-template-columns: minmax(0, 1fr) auto auto auto; gap: 7px; }
.generation-api-lan-warning {
  margin-top: 10px;
  padding: 10px 12px;
  border: 1px solid color-mix(in srgb, var(--state-alert-fg) 38%, transparent);
  border-radius: 9px;
  background: color-mix(in srgb, var(--state-alert-fg) 10%, transparent);
  color: var(--state-alert-fg);
  font-size: var(--fs-meta);
  line-height: 1.55;
}
.generation-api-endpoint {
  min-width: 0;
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 10px;
  padding: 10px 13px;
  border: 1px solid color-mix(in srgb, var(--border-strong) 34%, var(--border));
  border-radius: 9px;
  background: color-mix(in srgb, var(--bg-input) 82%, transparent);
}
.generation-api-endpoint code {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--state-info-fg);
  font-family: var(--font-mono);
  font-size: var(--fs-meta);
}
.generation-api-actions { display: grid; grid-template-columns: 1.25fr 1fr 1fr 1.2fr; gap: 8px; }
.generation-api-actions .btn-pill { min-width: 0; }
.generation-api-status {
  margin: 12px 0 0;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--bg-input);
  color: var(--text-secondary);
  font-size: var(--fs-meta);
  line-height: 1.5;
}
.generation-api-empty {
  padding: 16px;
  border: 1px dashed color-mix(in srgb, var(--border-strong) 55%, var(--border));
  border-radius: 9px;
  color: var(--text-muted);
  text-align: center;
  font-size: var(--fs-meta);
  line-height: 1.5;
}
.generation-api-target {
  padding: 16px;
  border: 1px solid color-mix(in srgb, var(--border-strong) 38%, var(--border));
  border-radius: 10px;
  background: color-mix(in srgb, var(--bg-input) 78%, transparent);
}
.generation-api-target-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 12px; }
.generation-api-target-head > strong { color: var(--text-primary); font-size: var(--fs-body); }
.generation-api-enabled {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  color: var(--text-secondary);
  font-size: var(--fs-meta);
  font-weight: var(--fw-medium);
}
.generation-api-enabled input { accent-color: var(--accent); }
.generation-api-target-actions { display: flex; justify-content: flex-end; gap: 7px; }
.generation-api-jobs { display: flex; flex-direction: column; gap: 8px; }
.generation-api-job {
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 13px;
  border: 1px solid color-mix(in srgb, var(--border-strong) 34%, var(--border));
  border-radius: 9px;
  background: color-mix(in srgb, var(--bg-input) 82%, transparent);
}
.generation-api-job > div { min-width: 0; display: flex; flex-direction: column; gap: 4px; }
.generation-api-job strong { color: var(--text-primary); font-size: var(--fs-meta); }
.generation-api-job code { overflow: hidden; text-overflow: ellipsis; color: var(--text-muted); font-size: var(--fs-label); white-space: nowrap; }
.generation-api-job-state {
  flex-shrink: 0;
  padding: 3px 9px;
  border-radius: var(--radius-pill);
  background: var(--bg-button);
  border: 1px solid var(--border);
  color: var(--text-muted);
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
}
.generation-api-job-state.completed {
  border-color: color-mix(in srgb, var(--state-ok-fg) 38%, transparent);
  background: color-mix(in srgb, var(--state-ok-fg) 12%, transparent);
  color: var(--state-ok-fg);
}
.generation-api-job-state.running {
  border-color: color-mix(in srgb, var(--state-info-fg) 38%, transparent);
  background: color-mix(in srgb, var(--state-info-fg) 12%, transparent);
  color: var(--state-info-fg);
}
.generation-api-job-state.failed, .generation-api-job-state.cancelled {
  border-color: color-mix(in srgb, var(--state-alert-fg) 38%, transparent);
  background: color-mix(in srgb, var(--state-alert-fg) 12%, transparent);
  color: var(--state-alert-fg);
}

/* ── 앱 관리 런타임 ── */
.runtime-section { width: 100%; }
.runtime-safety-warning {
  background: color-mix(in srgb, var(--state-alert-fg) 10%, transparent);
  border-color: color-mix(in srgb, var(--state-alert-fg) 36%, transparent);
}
.runtime-safety-warning strong { display: block; color: var(--state-alert-fg); margin-bottom: 4px; }
.runtime-safety-warning b { color: var(--text-primary); }
.runtime-readonly-warning {
  background: color-mix(in srgb, var(--state-warn-fg) 10%, transparent);
  border-color: color-mix(in srgb, var(--state-warn-fg) 36%, transparent);
  color: var(--text-secondary);
}
.runtime-readonly-warning strong { color: var(--state-warn-fg); margin-right: 5px; }
.runtime-primary-card {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(260px, .75fr);
  gap: 20px;
  margin-bottom: 18px;
  border-color: color-mix(in srgb, var(--state-info-fg) 34%, var(--border));
  background: linear-gradient(135deg, color-mix(in srgb, var(--state-info-fg) 9%, var(--bg-card)), var(--bg-card));
}
.runtime-primary-copy h2 { margin: 4px 0 7px; color: var(--text-primary); font-size: 17px; font-weight: var(--fw-bold); }
.runtime-primary-copy p { margin: 0; color: var(--text-secondary); font-size: var(--fs-meta); line-height: 1.6; word-break: keep-all; }
.runtime-primary-copy b { color: var(--text-primary); }
.runtime-primary-options { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; align-self: center; }
.runtime-primary-option {
  min-width: 0;
  padding: 12px;
  border: 1px solid color-mix(in srgb, var(--border-strong) 40%, var(--border));
  border-radius: 9px;
  background: var(--bg-input);
  color: var(--text-secondary);
  cursor: pointer;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  transition: border-color 140ms ease, background 140ms ease, color 140ms ease;
}
.runtime-primary-option span { font-size: var(--fs-meta); font-weight: var(--fw-bold); color: var(--text-primary); }
.runtime-primary-option strong { color: var(--text-muted); font-size: var(--fs-label); }
.runtime-primary-option:hover:not(:disabled), .runtime-primary-option.selected {
  border-color: var(--state-info-fg);
  background: color-mix(in srgb, var(--state-info-fg) 12%, transparent);
  color: var(--state-info-fg);
}
.runtime-primary-option.selected span,
.runtime-primary-option.selected strong { color: var(--state-info-fg); }
.runtime-primary-option:disabled { cursor: default; opacity: .76; }

.runtime-card-list { display: flex; flex-direction: column; gap: 18px; }
.runtime-card { position: relative; overflow: hidden; }
.runtime-card::before {
  content: '';
  position: absolute;
  inset: 0 auto 0 0;
  width: 3px;
  background: var(--runtime-accent, var(--accent));
  opacity: .9;
}
.runtime-card-forge { --runtime-accent: var(--tag-wear); }
.runtime-card-comfyui { --runtime-accent: var(--tag-scene); }
.runtime-card-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 18px;
  padding-bottom: 12px;
  border-bottom: 1px solid color-mix(in srgb, var(--border-strong) 34%, var(--rule));
}
.runtime-eyebrow { color: var(--runtime-accent); font-size: var(--fs-label); font-weight: var(--fw-bold); }
.runtime-card h2 {
  margin: 4px 0 0;
  color: var(--text-primary);
  font-size: 19px;
  font-weight: var(--fw-bold);
  letter-spacing: -0.01em;
}
.runtime-badges { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 6px; max-width: 380px; }
.runtime-badge {
  padding: 3px 9px;
  border: 1px solid color-mix(in srgb, var(--border-strong) 42%, var(--border));
  border-radius: var(--radius-pill);
  background: var(--bg-input);
  color: var(--text-muted);
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
  white-space: nowrap;
}
.runtime-badge.on {
  border-color: color-mix(in srgb, var(--state-info-fg) 42%, transparent);
  background: color-mix(in srgb, var(--state-info-fg) 12%, transparent);
  color: var(--state-info-fg);
}
.runtime-badge.health.on {
  border-color: color-mix(in srgb, var(--state-ok-fg) 42%, transparent);
  background: color-mix(in srgb, var(--state-ok-fg) 12%, transparent);
  color: var(--state-ok-fg);
}
.runtime-badge.busy.on {
  border-color: color-mix(in srgb, var(--state-warn-fg) 42%, transparent);
  background: color-mix(in srgb, var(--state-warn-fg) 12%, transparent);
  color: var(--state-warn-fg);
  animation: runtimePulse 1.25s ease-in-out infinite;
}
.runtime-badge.active.on {
  border-color: color-mix(in srgb, var(--runtime-accent) 55%, transparent);
  background: color-mix(in srgb, var(--runtime-accent) 13%, transparent);
  color: var(--runtime-accent);
}
.runtime-badge.source {
  border-color: color-mix(in srgb, var(--state-info-fg) 36%, transparent);
  background: color-mix(in srgb, var(--state-info-fg) 10%, transparent);
  color: var(--state-info-fg);
}
.runtime-badge.source.existing {
  border-color: color-mix(in srgb, var(--state-warn-fg) 40%, transparent);
  background: color-mix(in srgb, var(--state-warn-fg) 12%, transparent);
  color: var(--state-warn-fg);
}
.runtime-badge.primary-source {
  border-color: color-mix(in srgb, var(--state-ok-fg) 40%, transparent);
  background: color-mix(in srgb, var(--state-ok-fg) 12%, transparent);
  color: var(--state-ok-fg);
}
@keyframes runtimePulse { 50% { opacity: .52; } }

.runtime-meta-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 8px;
  margin-top: 16px;
}
.runtime-meta {
  min-width: 0;
  padding: 10px 12px;
  border: 1px solid color-mix(in srgb, var(--border-strong) 34%, var(--border));
  border-radius: 9px;
  background: color-mix(in srgb, var(--bg-input) 82%, transparent);
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.runtime-meta-wide { grid-column: 1 / -1; }
.runtime-meta > span { color: var(--text-muted); font-size: var(--fs-label); font-weight: var(--fw-bold); }
.runtime-meta code, .runtime-meta strong {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-primary);
  font-family: var(--font-mono);
  font-size: var(--fs-meta);
  font-weight: var(--fw-medium);
}
.runtime-meta strong.update-ready { color: var(--state-warn-fg); }
.runtime-model-paths > div { min-width: 0; display: grid; grid-template-columns: 104px minmax(0, 1fr); gap: 8px; align-items: center; }
.runtime-model-paths > div + div { margin-top: 4px; }
.runtime-model-paths > div strong { color: var(--runtime-accent); font-size: var(--fs-label); }
.runtime-install-source b, .runtime-dependency-note b { color: var(--text-primary); }

.runtime-toggle-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  margin-top: 12px;
  padding: 12px 15px;
  border-radius: 10px;
  border: 1px solid color-mix(in srgb, var(--border-strong) 34%, var(--border));
  background: color-mix(in srgb, var(--bg-input) 82%, transparent);
  cursor: pointer;
}
.runtime-toggle-row > div { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.runtime-toggle-row strong { color: var(--text-primary); font-size: var(--fs-body); font-weight: var(--fw-bold); }
.runtime-toggle-row small { display: block; color: var(--text-muted); font-size: var(--fs-meta); line-height: 1.45; }
.runtime-toggle-row code {
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--bg-button);
  border: 1px solid var(--border);
  font-size: var(--fs-label);
  font-family: var(--font-mono);
}
.runtime-toggle-row :deep(.tsw) { flex-shrink: 0; }
.runtime-toggle-row :deep(.tsw:disabled) { opacity: .45; cursor: not-allowed; }

.runtime-subsection { margin-top: 16px; padding-top: 16px; border-top: 1px solid color-mix(in srgb, var(--border-strong) 30%, var(--rule)); }
.runtime-subheading { display: flex; align-items: flex-start; justify-content: space-between; gap: 14px; margin-bottom: 10px; }
.runtime-subheading h3 { margin: 0; color: var(--text-primary); font-size: var(--fs-body); font-weight: var(--fw-bold); }
.runtime-subheading p { margin: 4px 0 0; color: var(--text-secondary); font-size: var(--fs-meta); line-height: 1.5; word-break: keep-all; }
.runtime-unsaved, .extension-update-badge {
  flex-shrink: 0;
  padding: 3px 8px;
  border-radius: var(--radius-pill);
  background: color-mix(in srgb, var(--state-warn-fg) 14%, transparent);
  border: 1px solid color-mix(in srgb, var(--state-warn-fg) 36%, transparent);
  color: var(--state-warn-fg);
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
}
.runtime-path-control { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; gap: 8px; }
.runtime-detected-args { margin-top: 10px; display: flex; flex-wrap: wrap; align-items: baseline; gap: 8px; }
.runtime-detected-label { font-size: var(--fs-label); color: var(--text-muted); font-weight: var(--fw-bold); }
.runtime-detected-args code {
  padding: 4px 8px;
  border-radius: 6px;
  background: var(--bg-input);
  border: 1px solid var(--border);
  font-size: var(--fs-label);
  font-family: var(--font-mono);
  color: var(--text-primary);
  overflow-wrap: anywhere;
}
.runtime-detected-args small { flex-basis: 100%; color: var(--text-muted); font-size: var(--fs-label); }
.runtime-install-path-control { grid-template-columns: minmax(0, 1fr) auto auto auto; }
.runtime-repo-control { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; }
.runtime-path-control input, .runtime-repo-control input {
  width: 100%;
  min-width: 0;
  height: 36px;
  padding: 0 11px;
  border: 1px solid color-mix(in srgb, var(--border-strong) 42%, var(--border));
  border-radius: 8px;
  background: var(--bg-input);
  color: var(--text-primary);
  outline: none;
  font-family: var(--font-mono);
  font-size: var(--fs-meta);
  box-sizing: border-box;
}
.runtime-path-control input:focus, .runtime-repo-control input:focus {
  border-color: var(--runtime-accent);
  box-shadow: 0 0 0 2px var(--accent-dim);
}
.runtime-path-control input:disabled, .runtime-repo-control input:disabled { opacity: .52; cursor: not-allowed; }
.runtime-dependency-note {
  margin-top: 10px;
  padding: 10px 12px;
  border: 1px solid color-mix(in srgb, var(--state-warn-fg) 34%, transparent);
  border-radius: 9px;
  background: color-mix(in srgb, var(--state-warn-fg) 9%, transparent);
  color: var(--state-warn-fg);
  font-size: var(--fs-meta);
  line-height: 1.55;
}
.runtime-action-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; margin-top: 16px; }
.runtime-action-grid .btn-pill { min-width: 0; }
.btn-pill.danger:not(:disabled) {
  border-color: color-mix(in srgb, var(--state-alert-fg) 42%, transparent);
  color: var(--state-alert-fg);
}
.btn-pill.danger:hover:not(:disabled) {
  background: color-mix(in srgb, var(--state-alert-fg) 12%, transparent);
  border-color: var(--state-alert-fg);
}
.btn-pill.accent:not(:disabled) {
  border-color: var(--runtime-accent, var(--accent));
  color: var(--runtime-accent, var(--accent));
}
.runtime-extension-section { margin-top: 18px; }
.runtime-extension-list { display: flex; flex-direction: column; gap: 8px; margin-top: 12px; }
.runtime-empty {
  padding: 16px;
  border: 1px dashed color-mix(in srgb, var(--border-strong) 55%, var(--border));
  border-radius: 9px;
  color: var(--text-muted);
  text-align: center;
  font-size: var(--fs-meta);
}
.runtime-extension-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 11px 13px;
  border: 1px solid color-mix(in srgb, var(--border-strong) 34%, var(--border));
  border-radius: 9px;
  background: color-mix(in srgb, var(--bg-input) 82%, transparent);
}
.runtime-extension-copy { min-width: 0; display: flex; flex-direction: column; gap: 4px; }
.runtime-extension-copy > div { display: flex; align-items: center; flex-wrap: wrap; gap: 7px; }
.runtime-extension-copy strong { color: var(--text-primary); font-size: var(--fs-meta); }
.runtime-extension-copy span:not(.extension-update-badge) { color: var(--text-muted); font-size: var(--fs-label); }
.runtime-extension-copy code {
  min-width: 0;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-muted);
  font-family: var(--font-mono);
  font-size: var(--fs-label);
}
.runtime-extension-actions { flex-shrink: 0; display: flex; gap: 6px; }
.runtime-message, .runtime-global-status {
  margin-top: 12px;
  padding: 10px 12px;
  border-radius: 9px;
  background: var(--bg-input);
  border: 1px solid var(--border);
  color: var(--text-secondary);
  font-size: var(--fs-meta);
  line-height: 1.5;
}

/* ── Forge 모델 디렉터리 ── */
.forge-hint code {
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--bg-button);
  border: 1px solid var(--border);
  color: var(--accent);
  font-family: var(--font-mono);
  font-size: var(--fs-label);
}
.forge-readonly-warning {
  margin-top: 10px;
  border-color: color-mix(in srgb, var(--state-warn-fg) 36%, transparent);
  background: color-mix(in srgb, var(--state-warn-fg) 10%, transparent);
}
.forge-readonly-warning strong { color: var(--state-warn-fg); margin-right: 5px; }
.forge-scanning { color: var(--accent); font-size: var(--fs-label); font-weight: var(--fw-bold); }
.forge-path-list { display: flex; flex-direction: column; gap: 12px; margin-top: 14px; }
.forge-path-row {
  padding: 14px 16px;
  border: 1px solid color-mix(in srgb, var(--border-strong) 34%, var(--border));
  border-radius: 10px;
  background: color-mix(in srgb, var(--bg-input) 82%, transparent);
}
.forge-path-label { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; margin-bottom: 8px; }
.forge-path-label > span { color: var(--text-primary); font-size: var(--fs-body); font-weight: var(--fw-bold); }
.forge-path-label small { color: var(--text-muted); font-size: var(--fs-label); text-align: right; }
.forge-path-control { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; }
.forge-path-control input {
  min-width: 0;
  height: 36px;
  padding: 0 11px;
  border: 1px solid color-mix(in srgb, var(--border-strong) 42%, var(--border));
  border-radius: 8px;
  background: var(--bg-card);
  color: var(--text-primary);
  outline: none;
  font-family: var(--font-mono);
  font-size: var(--fs-meta);
}
.forge-path-control input:focus { border-color: var(--accent); box-shadow: 0 0 0 2px var(--accent-dim); }
.forge-path-control input.invalid {
  border-color: var(--state-alert-fg);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--state-alert-fg) 18%, transparent);
}
.forge-path-control input:disabled { opacity: .62; cursor: not-allowed; }
.forge-path-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 8px;
  color: var(--text-muted);
  font-size: var(--fs-label);
}
.path-ok { color: var(--state-ok-fg); font-weight: var(--fw-medium); }
.path-missing, .path-error { color: var(--state-alert-fg); font-weight: var(--fw-medium); }
.path-error { width: 100%; }
.env-lock {
  padding: 2px 7px;
  border-radius: var(--radius-pill);
  background: color-mix(in srgb, var(--state-info-fg) 14%, transparent);
  border: 1px solid color-mix(in srgb, var(--state-info-fg) 32%, transparent);
  color: var(--state-info-fg);
  font-weight: var(--fw-bold);
}
.forge-actions { display: grid; grid-template-columns: 1.25fr 1fr 1fr; gap: 10px; }
.forge-status { color: var(--text-secondary); font-size: var(--fs-meta); line-height: 1.5; }

/* ── 설정 토글 행 ── */
.toggle-grid { display: flex; flex-direction: column; gap: 10px; }
.toggle-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 20px;
  padding: 13px 16px;
  background: color-mix(in srgb, var(--bg-input) 82%, transparent);
  border: 1px solid color-mix(in srgb, var(--border-strong) 34%, var(--border));
  border-radius: 10px;
  cursor: pointer;
  white-space: normal;
  transition: background 140ms ease, border-color 140ms ease;
}
.toggle-row:hover {
  background: color-mix(in srgb, var(--bg-button) 80%, transparent);
  border-color: color-mix(in srgb, var(--border-strong) 62%, var(--border));
}
.toggle-row > span,
.toggle-row > label {
  flex: 1;
  min-width: 0;
  margin: 0;
  font-size: var(--fs-body);
  font-weight: var(--fw-bold);
  color: var(--text-primary);
  line-height: 1.45;
  word-break: keep-all;
}
.toggle-row :deep(.tsw) { flex-shrink: 0; }
/* 체크박스 → 토글 스위치 */
.toggle-row input[type="checkbox"] {
  appearance: none;
  -webkit-appearance: none;
  margin: 0;
  flex-shrink: 0;
  width: 40px;
  height: 22px;
  border-radius: 12px;
  background: var(--bg-button);
  border: 1px solid color-mix(in srgb, var(--border-strong) 55%, var(--border));
  position: relative;
  cursor: pointer;
  transition: background 160ms ease, border-color 160ms ease;
}
.toggle-row input[type="checkbox"]::before {
  content: '';
  position: absolute;
  top: 2px;
  left: 2px;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: var(--text-muted);
  transition: left 160ms ease, background 160ms ease;
}
.toggle-row input[type="checkbox"]:checked {
  background: color-mix(in srgb, var(--state-ok-fg) 24%, transparent);
  border-color: var(--state-ok-fg);
}
.toggle-row input[type="checkbox"]:checked::before { left: 20px; background: var(--state-ok-fg); }

.btn-row-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.mt-12 { margin-top: 12px; }
.mt-16 { margin-top: 16px; }

/* ── 탭 순서 드래그 목록 ── */
.drag-list { display: flex; flex-direction: column; gap: 7px; }
.drag-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 11px 15px;
  background: color-mix(in srgb, var(--bg-input) 82%, transparent);
  border: 1px solid color-mix(in srgb, var(--border-strong) 34%, var(--border));
  border-radius: 9px;
  cursor: grab;
  transition: background 140ms ease, border-color 140ms ease, transform 140ms ease;
}
.drag-item:hover {
  background: color-mix(in srgb, var(--bg-button) 80%, transparent);
  border-color: var(--edge);
}
.drag-item:active { cursor: grabbing; background: var(--bg-button-hover); transform: scale(0.99); }
.drag-item .handle { color: var(--text-muted); font-size: 14px; }
.drag-item .name { font-size: var(--fs-body); font-weight: var(--fw-bold); letter-spacing: 0; color: var(--text-primary); }

/* ── 테마 ── */
.theme-note {
  margin: 0;
  color: var(--text-secondary);
  font-size: var(--fs-meta);
  line-height: 1.6;
  word-break: keep-all;
}
.icon-animation-stage {
  padding: 4px 10px;
  border: 1px solid color-mix(in srgb, var(--accent) 32%, var(--border));
  border-radius: var(--radius-pill);
  background: var(--accent-dim);
  color: var(--accent);
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
  white-space: nowrap;
}
.icon-animation-options { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; margin-top: 14px; }
.icon-animation-option {
  min-width: 0;
  min-height: 82px;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  padding: 13px;
  border: 1px solid color-mix(in srgb, var(--border-strong) 38%, var(--border));
  border-radius: 10px;
  background: color-mix(in srgb, var(--bg-input) 82%, transparent);
  color: var(--text-secondary);
  text-align: left;
  cursor: pointer;
  transition: border-color 140ms ease, background 140ms ease, color 140ms ease;
}
.icon-animation-option:hover { border-color: var(--edge); color: var(--text-primary); background: var(--bg-button); }
.icon-animation-option.selected {
  border-color: var(--accent);
  background: var(--accent-dim);
  color: var(--accent);
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--accent) 28%, transparent);
}
.icon-animation-option-head { width: 100%; display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.icon-animation-selected {
  padding: 2px 7px;
  border-radius: var(--radius-pill);
  background: var(--accent-fill);
  color: var(--on-accent);
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
}
.icon-animation-option strong { font-size: var(--fs-body); font-weight: var(--fw-bold); color: var(--text-primary); }
.icon-animation-option.selected strong { color: var(--accent); }
.icon-animation-option small { color: var(--text-muted); font-size: var(--fs-label); line-height: 1.48; word-break: keep-all; }

.theme-preset-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; margin-top: 12px; }
.theme-group-title {
  margin-top: 16px;
  margin-bottom: 4px;
  color: var(--text-primary);
  font-size: var(--fs-body);
  font-weight: var(--fw-bold);
}
.theme-preset {
  min-width: 0;
  padding: 9px;
  border: 1px solid color-mix(in srgb, var(--border-strong) 38%, var(--border));
  border-radius: 10px;
  background: color-mix(in srgb, var(--bg-input) 82%, transparent);
  cursor: pointer;
  transition: border-color 140ms ease, box-shadow 140ms ease, transform 140ms ease;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.theme-preset:hover { border-color: var(--edge); transform: translateY(-1px); }
.theme-preset.selected {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 7%, var(--bg-input));
  box-shadow: 0 0 0 2px var(--accent-dim);
}
.theme-preset-name {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  color: var(--text-primary);
  font-size: var(--fs-meta);
  font-weight: var(--fw-bold);
}
.theme-preset.selected .theme-preset-name { color: var(--accent); }
.theme-preset-sig {
  display: block;
  text-align: center;
  color: var(--text-muted);
  font-size: var(--fs-label);
  line-height: 1.35;
  margin-top: -3px;
  word-break: keep-all;
}
/* 프리셋 카드 미리보기 안의 도트·카드 모서리도 테마 고유 조형을 축소 반영 */
.theme-preset-artwork[data-preview-surface="cosmos"] .theme-preview-dot {
  border-radius: 0; width: 8px; height: 8px;
  clip-path: polygon(50% 0%, 64% 36%, 100% 50%, 64% 64%, 50% 100%, 36% 64%, 0% 50%, 36% 36%);
}
.theme-preset-artwork[data-preview-surface="botanical"] .theme-preview-dot { border-radius: 1px 6px 1px 6px; }
.theme-preset-artwork[data-preview-surface="botanical"] .theme-preview-card { border-radius: 10px 3px 10px 3px; }
.theme-preset-artwork[data-preview-surface="ember"] .theme-preview-dot { border-radius: 1px; transform: rotate(45deg); }
.theme-preset-artwork[data-preview-surface="ember"] .theme-preview-card { border-radius: 3px; }
.theme-preset-artwork[data-preview-surface="washi"] .theme-preview-dot {
  border-radius: 2px;
  box-shadow: inset 0 0 0 1px color-mix(in srgb, white 78%, transparent);
}
.theme-preset-artwork[data-preview-surface="glacier"] .theme-preview-dot {
  border-radius: 0; width: 7px; height: 7px;
  clip-path: polygon(50% 0%, 93% 25%, 93% 75%, 50% 100%, 7% 75%, 7% 25%);
}

/* 미리보기 안쪽은 토큰이 아니라 그 프리셋의 색을 인라인으로 받는다 */
.theme-preview { display: block; overflow: hidden; height: 94px; border: 1px solid; border-radius: 7px; }
.theme-preview-art {
  background-size: cover;
  background-position: left center;
  background-repeat: no-repeat;
  position: relative;
}
.theme-preview-art-scrim {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
}
.theme-preview-art-scrim.dark {
  background: linear-gradient(
    90deg,
    color-mix(in srgb, black 10%, transparent) 0%,
    color-mix(in srgb, black 45%, transparent) 45%,
    color-mix(in srgb, black 72%, transparent) 100%
  );
}
.theme-preview-art-scrim.light {
  background: linear-gradient(
    90deg,
    color-mix(in srgb, white 10%, transparent) 0%,
    color-mix(in srgb, white 46%, transparent) 48%,
    color-mix(in srgb, white 74%, transparent) 100%
  );
}
.theme-preview-art .theme-preview-bar,
.theme-preview-art .theme-preview-card {
  opacity: 0.92;
}
.theme-preview-mode {
  margin-left: auto;
  font-size: 9px;
  font-weight: var(--fw-medium);
  flex-shrink: 0;
}
.theme-preview-bar { display: flex; align-items: center; gap: 5px; height: 17px; padding: 0 6px; border-bottom: 1px solid; }
.theme-preview-dot { width: 6px; height: 6px; border-radius: 50%; flex-shrink: 0; }
.theme-preview-line { display: block; width: 60%; height: 3px; border-radius: 2px; opacity: .8; }
.theme-preview-line.wide { width: 85%; height: 4px; opacity: 1; }
.theme-preview-body { display: flex; flex-direction: column; gap: 6px; padding: 8px; }
.theme-preview-card {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 5px;
  padding: 7px;
  border: 1px solid;
  border-radius: 5px;
}
.theme-preview-btn { padding: 1px 8px 2px; border-radius: 4px; font-size: 9px; font-weight: var(--fw-bold); line-height: 1.6; }
.theme-preview-states { display: flex; gap: 4px; }
.theme-preview-states > span { flex: 1; height: 5px; border-radius: 3px; }

.theme-field-list { display: flex; flex-direction: column; gap: 14px; margin-top: 16px; }
.theme-field-list > :deep(.cf) {
  padding: 14px 15px;
  border-radius: 10px;
  background: color-mix(in srgb, var(--bg-input) 78%, transparent);
  border: 1px solid color-mix(in srgb, var(--border-strong) 34%, var(--border));
}

/* ── 단축키 ── */
.shortcut-grid { display: flex; flex-direction: column; gap: 2px; }
.s-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 16px;
  padding: 10px 12px;
  border-radius: 8px;
  border-bottom: 1px solid color-mix(in srgb, var(--rule) 55%, transparent);
  transition: background 140ms ease;
}
.s-row:last-child { border-bottom: none; }
.s-row:hover { background: var(--bg-button-hover); }
.s-row span { font-size: var(--fs-body); color: var(--text-primary); }
.hjm-select {
  width: auto;
  min-width: 104px;
  height: 32px;
  background-color: var(--bg-input);
  border: 1px solid color-mix(in srgb, var(--border-strong) 45%, var(--border));
  border-radius: 7px;
  color: var(--text-primary);
  font-size: var(--fs-meta);
  font-weight: var(--fw-bold);
  padding: 0 28px 0 10px;
  cursor: pointer;
}
kbd {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  min-width: 24px;
  padding: 4px 10px 5px;
  margin: 0 1px;
  background: var(--bg-button);
  border: 1px solid color-mix(in srgb, var(--border-strong) 65%, var(--border));
  border-bottom-width: 2px;
  border-radius: 6px;
  box-shadow: 0 1px 0 color-mix(in srgb, var(--border-strong) 50%, transparent);
  color: var(--text-primary);
  font-family: var(--font-mono);
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
  line-height: 1;
  white-space: nowrap;
  flex-shrink: 0;
  vertical-align: middle;
}
.hint-banner {
  background: color-mix(in srgb, var(--state-info-fg) 10%, transparent);
  border: 1px solid color-mix(in srgb, var(--state-info-fg) 34%, transparent);
  border-radius: 10px;
  padding: 13px 16px;
  margin-bottom: 16px;
  font-size: var(--fs-meta);
  line-height: 1.6;
  color: var(--text-secondary);
  word-break: keep-all;
}
.hint-banner kbd { font-size: var(--fs-label); padding: 2px 7px 3px; }
.hint-banner strong { color: var(--accent); }

/* ── 기본값 · 슬라이더 ── */
.defaults-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px 14px; }
.def-field { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.def-field > span { font-size: var(--fs-meta); font-weight: var(--fw-medium); color: var(--text-secondary); }
.def-field input, .def-field select {
  height: 36px;
  padding: 0 12px;
  font-size: var(--fs-body);
  border-color: color-mix(in srgb, var(--border-strong) 42%, var(--border));
}
.def-field-wide { display: flex; flex-direction: column; gap: 8px; }
.slider-meta-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-size: var(--fs-body);
  color: var(--text-secondary);
  font-weight: var(--fw-medium);
}
.slider-value-chip {
  padding: 2px 9px;
  border-radius: var(--radius-pill);
  background: var(--accent-dim);
  border: 1px solid color-mix(in srgb, var(--accent) 32%, transparent);
  color: var(--accent);
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  font-size: var(--fs-meta);
  font-weight: var(--fw-bold);
}
.guard-fields-disabled { opacity: 0.48; }
.w-slider {
  width: 100%;
  height: 6px;
  padding: 0;
  border: none;
  border-radius: 999px;
  background: var(--bg-input);
  accent-color: var(--accent);
  cursor: pointer;
}

/* UI 크기 프리셋 버튼 */
.scale-presets { display: flex; gap: 7px; margin-top: 4px; }
.scale-btn {
  flex: 1;
  height: 34px;
  padding: 0 8px;
  background: var(--bg-input);
  border: 1px solid color-mix(in srgb, var(--border-strong) 42%, var(--border));
  border-radius: 8px;
  color: var(--text-secondary);
  font-size: var(--fs-meta);
  font-weight: var(--fw-bold);
  cursor: pointer;
  transition: background 140ms ease, border-color 140ms ease, color 140ms ease;
  font-family: var(--font-mono);
}
.scale-btn:hover { background: var(--bg-button-hover); color: var(--text-primary); border-color: var(--edge); }
.scale-btn.active {
  background: var(--accent-dim);
  border-color: var(--accent);
  color: var(--accent);
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--accent) 26%, transparent);
}
.sync-badge {
  background: color-mix(in srgb, var(--state-ok-fg) 14%, transparent);
  border: 1px solid color-mix(in srgb, var(--state-ok-fg) 36%, transparent);
  color: var(--state-ok-fg);
  padding: 2px 8px;
  border-radius: var(--radius-pill);
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
}

/* ── Ollama / AI Assist ── */
.ai-provider-select {
  width: 100%;
  max-width: none;
}
.ai-key-box {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 14px;
  border-radius: 10px;
  background: color-mix(in srgb, var(--bg-input) 82%, transparent);
  border: 1px solid color-mix(in srgb, var(--border-strong) 34%, var(--border));
}
.ai-key-status-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.ai-key-badge {
  display: inline-flex;
  align-items: center;
  padding: 3px 10px;
  border-radius: var(--radius-pill);
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
  background: var(--bg-button);
  border: 1px solid var(--border);
  color: var(--text-secondary);
}
.ai-key-badge.ok {
  color: var(--state-ok-fg);
  border-color: color-mix(in srgb, var(--state-ok-fg) 42%, var(--border));
  background: color-mix(in srgb, var(--state-ok-fg) 12%, transparent);
}
.ai-key-badge.info {
  color: var(--state-info-fg);
  border-color: color-mix(in srgb, var(--state-info-fg) 42%, var(--border));
  background: color-mix(in srgb, var(--state-info-fg) 12%, transparent);
}
.ai-key-badge.warn {
  color: var(--state-warn-fg);
  border-color: color-mix(in srgb, var(--state-warn-fg) 42%, var(--border));
  background: color-mix(in srgb, var(--state-warn-fg) 12%, transparent);
}
.ai-key-form {
  display: flex;
  gap: 8px;
  align-items: center;
  flex-wrap: wrap;
}
.ai-key-form input {
  flex: 1 1 200px;
  min-width: 0;
}
.ai-conn-pill {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 9px 12px;
  border-radius: 10px;
  border: 1px solid var(--border);
  background: var(--bg-input);
  font-size: var(--fs-meta);
  color: var(--text-primary);
}
.ai-conn-pill.ok {
  border-color: color-mix(in srgb, var(--state-ok-fg) 45%, var(--border));
  background: color-mix(in srgb, var(--state-ok-fg) 10%, var(--bg-input));
  color: var(--state-ok-fg);
}
.ai-conn-pill.fail {
  border-color: color-mix(in srgb, var(--state-alert-fg) 45%, var(--border));
  background: color-mix(in srgb, var(--state-alert-fg) 10%, var(--bg-input));
  color: var(--state-alert-fg);
}
.ai-conn-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
  background: currentColor;
}
.ai-conn-text {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}
.ai-conn-latency {
  flex-shrink: 0;
  padding: 2px 8px;
  border-radius: var(--radius-pill);
  background: var(--bg-button);
  border: 1px solid var(--border);
  color: var(--text-secondary);
  font-size: var(--fs-label);
  font-family: var(--font-mono);
  font-weight: var(--fw-bold);
}
.ai-conn-error {
  margin: 0;
  font-size: var(--fs-label);
  color: var(--state-alert-fg);
  overflow-wrap: anywhere;
}
.ollama-unload-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 14px;
  border-radius: 10px;
  background: color-mix(in srgb, var(--bg-input) 82%, transparent);
  border: 1px solid color-mix(in srgb, var(--border-strong) 34%, var(--border));
  font-size: var(--fs-meta);
  color: var(--text-primary);
  cursor: pointer;
  line-height: 1.5;
  white-space: normal;
  word-break: keep-all;
}
.ollama-unload-row input { accent-color: var(--accent); flex-shrink: 0; }

.recommend-grid { display: flex; flex-direction: column; gap: 8px; }
.rec-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 14px;
  padding: 12px 15px;
  background: color-mix(in srgb, var(--bg-input) 82%, transparent);
  border: 1px solid color-mix(in srgb, var(--border-strong) 34%, var(--border));
  border-radius: 10px;
  text-align: left;
  cursor: pointer;
  font: inherit;
  color: inherit;
  transition: border-color 140ms ease, background 140ms ease;
}
.rec-item:hover { border-color: var(--edge); background: color-mix(in srgb, var(--bg-button) 80%, transparent); }
.rec-item.best {
  border-color: color-mix(in srgb, var(--accent) 42%, var(--border));
  background: color-mix(in srgb, var(--accent) 6%, var(--bg-input));
}
.rec-item.installed { border-color: color-mix(in srgb, var(--state-ok-fg) 52%, var(--border)); }
.rec-item.selected { background: var(--accent-dim); border-color: var(--accent); }
.rec-main { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.rec-name {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  font-size: var(--fs-body);
  font-weight: var(--fw-bold);
  color: var(--text-primary);
  font-family: var(--font-mono);
}
.rec-item.best .rec-name { color: var(--accent); }
.rec-tag {
  padding: 1px 7px;
  border-radius: var(--radius-pill);
  background: color-mix(in srgb, var(--state-ok-fg) 14%, transparent);
  border: 1px solid color-mix(in srgb, var(--state-ok-fg) 36%, transparent);
  color: var(--state-ok-fg);
  font-family: inherit;
  font-size: var(--fs-label);
  font-weight: var(--fw-bold);
}
.rec-desc { font-size: var(--fs-meta); color: var(--text-secondary); line-height: 1.45; word-break: keep-all; }
.rec-vram {
  flex-shrink: 0;
  padding: 4px 10px;
  border-radius: var(--radius-pill);
  background: var(--bg-button);
  border: 1px solid var(--border);
  color: var(--text-secondary);
  font-size: var(--fs-label);
  font-family: var(--font-mono);
  font-weight: var(--fw-bold);
  white-space: nowrap;
}
.rec-note {
  font-size: var(--fs-meta);
  color: var(--text-muted);
  line-height: 1.65;
  word-break: keep-all;
}
.rec-note code {
  background: var(--bg-button);
  border: 1px solid var(--border);
  padding: 2px 8px;
  border-radius: 5px;
  font-family: var(--font-mono);
  font-size: var(--fs-label);
  color: var(--accent);
}

/* ── 반응형 ── */
@media (max-width: 820px) {
  .settings-nav { width: 196px; }
  .settings-body { padding: 24px max(24px, var(--notif-gutter)) 88px 24px; }
  .setting-select-row { flex-direction: column; align-items: stretch; gap: 10px; }
  .setting-select-control { width: 100%; }
  .generation-api-actions { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .runtime-primary-card { grid-template-columns: 1fr; }
  .runtime-card-header { flex-direction: column; }
  .runtime-badges { justify-content: flex-start; max-width: none; }
  .forge-path-label { align-items: flex-start; flex-direction: column; gap: 3px; }
  .forge-path-label small { text-align: left; }
  .forge-actions { grid-template-columns: 1fr; }
}

@media (max-width: 620px) {
  .settings-workspace { flex-direction: column; }
  .settings-nav {
    width: 100%; max-height: 184px; padding: 10px; border-right: 0; border-bottom: 1px solid var(--border);
    overflow-y: auto; box-sizing: border-box;
  }
  .nav-list { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px; }
  .nav-item { height: 36px; padding: 0 10px; }
  .nav-item .label { font-size: var(--fs-meta); }
  .theme-preset-grid { grid-template-columns: 1fr; }
  .icon-animation-options { grid-template-columns: 1fr; }
  .defaults-grid { grid-template-columns: 1fr; }
  .settings-body { padding: 16px 14px 88px; }
  .glass-card { padding: 18px; }
  .info-row { flex-direction: column; align-items: flex-start; }
  .policy-select { width: 100%; min-width: 0; max-width: none; }
  .generation-api-header { flex-direction: column; }
  .generation-api-badges { justify-content: flex-start; }
  .generation-api-grid { grid-template-columns: 1fr; }
  .generation-api-secret { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .generation-api-secret input { grid-column: 1 / -1; }
  .generation-api-endpoint { grid-template-columns: 1fr auto; }
  .generation-api-endpoint > span { grid-column: 1 / -1; }
  .generation-api-actions { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .runtime-meta-grid { grid-template-columns: 1fr; }
  .runtime-meta-wide { grid-column: auto; }
  .runtime-toggle-row { align-items: flex-start; }
  .runtime-path-control, .runtime-repo-control, .runtime-install-path-control { grid-template-columns: 1fr 1fr; }
  .runtime-path-control input, .runtime-repo-control input { grid-column: 1 / -1; }
  .runtime-action-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .runtime-extension-item { align-items: flex-start; flex-direction: column; }
  .runtime-extension-actions { width: 100%; }
  .runtime-extension-actions .btn-pill { flex: 1; }
}

@media (max-width: 520px) {
  .generation-api-section { box-sizing: border-box; padding-right: 104px; }
  .generation-api-secret { grid-template-columns: 1fr; }
  .generation-api-secret input { grid-column: auto; }
}
</style>
