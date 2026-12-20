/**
 * 브리지 계약 타입 (Vue ↔ PyQt) — App.vue 분할/TypeScript 기반(②).
 *
 * 무엇이 어디서 강제되는가(과장 없이):
 *  - 이름: ActionName/BackendEvent 는 Python handler/signal 과 함께 갱신한다.
 *    tests/test_bridge_contract.py 가 양방향(프론트 ↔ Python) 드리프트를 잡는다.
 *  - 액션 페이로드: 아래 ActionPayloads 에 적힌 액션만, TypeScript 호출부(.ts · lang="ts")에서
 *    requestAction/action 래퍼를 거칠 때 `npm run type-check`(vue-tsc)가 모양을 검사한다.
 *    적히지 않은 액션은 `object` 로 느슨하다. `.js` 호출부(checkJs:false)는 검사되지 않는다.
 *  - 이벤트 페이로드: 시그널은 JSON 문자열이라 런타임 검증이 없다. 수신부가
 *    `JSON.parse(json) as XxxEvent` 로 이 파일의 타입에 연결해야 필드 오타가 잡힌다.
 *  Python 쪽 페이로드 키와의 일치는 사람이 맞춘다(자동 검사 없음).
 */

/** Vue가 requestAction()/action()으로 호출하는 백엔드 액션 이름. */
export type ActionName =
  | 'generate' | 'cancel_generation' | 'random_prompt' | 'swap_resolution'
  | 'set_high_res_factor' | 'set_random_resolutions' | 'set_rating_filter' | 'update_prompt_deck'
  | 'set_lora_stack' | 'set_lora_mix' | 'set_routed_lora' | 'get_routed_lora_meta' | 'list_routed_loras' | 'set_artist_locked'
  | 'save_settings' | 'save_preset_by_name'
  | 'load_preset_by_name' | 'delete_preset'
  | 'settings_export' | 'settings_import' | 'restart_app'
  | 'presets_export' | 'presets_import' | 'character_presets_export' | 'character_presets_import'
  | 'save_ui_prefs' | 'save_global_weights' | 'save_cond_rules' | 'save_tab_defaults' | 'set_tab_order'
  | 'send_to_i2i' | 'send_to_inpaint' | 'send_to_editor' | 'send_to_compare'
  | 'generate_i2i' | 'cancel_i2i' | 'generate_inpaint' | 'start_batch' | 'start_upscale' | 'start_xyz_plot'
  | 'run_adetailer_single' | 'run_adetailer_batch' | 'stop_adetailer_batch'
  | 'run_sam3_single' | 'run_sam3_batch' | 'run_refine' | 'open_ad_files' | 'open_ad_folder'
  | 'open_batch_files' | 'open_upscale_files'
  | 'caption_pick_files' | 'caption_pick_folder' | 'caption_pick_outdir' | 'caption_pick_caformer_dir'
  | 'apply_search_result' | 'add_search_to_queue' | 'export_search_results' | 'import_search_results'
  | 'reset_prompt_deck'
  | 'search_events' | 'event_add_to_queue' | 'event_generate_now'
  | 'export_event_results' | 'import_event_results'
  | 'start_queue' | 'stop_queue' | 'pause_queue' | 'resume_queue' | 'clear_queue'
  | 'remove_queue_items' | 'move_queue_item' | 'update_queue_item' | 'add_image_to_queue'
  | 'retry_queue_item' | 'retry_failed_queue'
  | 'sync_queue_state'
  | 'editor_open_file' | 'editor_save' | 'editor_save_as' | 'editor_add_yolo_model'
  | 'editor_clear_yolo_models' | 'editor_load_watermark_image' | 'editor_load_color_reference'
  | 'open_png_info_file' | 'open_compare_image' | 'pnginfo_send_prompt' | 'pnginfo_generate'
  | 'pnginfo_transplant_meta' | 'sam_extra_import'
  | 'pull_prompt_from_image' | 'explore_seed' | 'copy_to_clipboard'
  | 'gallery_open_folder' | 'gallery_send_exif_to_t2i' | 'add_favorite' | 'remove_favorite' | 'delete_image'
  | 'restore_image' | 'gallery_batch_move' | 'gallery_batch_favorite' | 'gallery_batch_trash' | 'gallery_batch_restore'
  | 'toggle_automation' | 'stop_automation' | 'set_automation_settings'
  | 'automation_override_next' | 'pause_automation' | 'resume_automation'
  | 'workflow_profile_list' | 'workflow_profile_save' | 'workflow_profile_load'
  | 'workflow_profile_delete' | 'workflow_profile_rename'
  | 'prompt_order_list' | 'prompt_order_save' | 'prompt_order_reset'
  | 'instant_wildcards_list' | 'instant_wildcards_save' | 'instant_wildcards_delete'
  | 'show_prompt_history' | 'show_api_manager' | 'open_url'
  | 'import_anima_from_forge' | 'reset_anima_guidance' | 'unload_model_request' | 'show_toast'
  | 'chat_send' | 'chat_stop' | 'chat_load' | 'chat_save' | 'chat_export' | 'chat_model_info'
  | 'chat_models' | 'chat_save_api_key' | 'chat_delete_api_key' | 'chat_get_provider_status' | 'chat_test_connection' | 'chat_extract_prompt'
  | 'memo_list' | 'memo_save' | 'memo_delete' | 'memo_sync'
  | 'get_xyz_capabilities' | 'export_xyz_csv' | 'retry_xyz_cell'
  | 'sam_extra_capabilities_get'
  | 'comfy_compatibility_refresh' | 'comfy_compatibility_save_baseline'
  | 'comfy_controls_inspect' | 'comfy_controls_save' | 'comfy_controls_clear'
  | 'comfy_quality_preset' | 'comfy_feature_preflight'
  | 'relight_preview' | 'relight_export' | 'relight_cancel'
  | 'tile_repair_options' | 'tile_repair_run' | 'tile_repair_cancel'
  | 'related_tags_query' | 'related_tags_build' | 'related_tags_cancel'
  | 'hand_reconstruction_generate' | 'hand_reconstruction_export' | 'hand_reconstruction_cancel'
  | 'native_tab_switch' | 'vue_tab_switch'
  | 'probe_backend' | 'select_backend' | 'pick_comfy_workflow'
  | 'backend_diagnostics_refresh' | 'backend_diagnostics_sync_packs'
  | 'creator_get_state' | 'creator_select_media' | 'creator_generate' | 'creator_cancel'
  | 'creator_h3_cache_status' | 'creator_h3_cache_clear'
  | 'creator_pack_status' | 'creator_pack_sync' | 'workspace_capabilities' | 'set_workspace_state' | 'qwen_clothing_swap_prompt'
  | 'model_download_status' | 'model_download_start' | 'model_download_cancel' | 'model_download_verify'
  | 'comic_plan' | 'comic_generate_all' | 'comic_animate_all'
  | 'comic_export_page' | 'comic_export_living' | 'comic_save'

/** Python이 vue_bridge에서 emit하고 Vue가 onBackendEvent()로 받는 시그널 이름. */
export type BackendEvent =
  | 'imageGenerated' | 'generationStarted' | 'generationError' | 'generationProgress' | 'generationPreview'
  | 'automationStatus' | 'automationSettingsLoaded'
  | 'searchResultsReady' | 'searchResultLineage' | 'searchStatus' | 'queueUpdated' | 'queueItemAdded' | 'queueCompleted'
  | 'uiPrefsLoaded' | 'condRulesLoaded' | 'loraStackLoaded' | 'globalWeightsLoaded'
  | 'promptOrderLoaded' | 'instantWildcardsList' | 'workflowProfilesList'
  | 'editorImageLoaded' | 'editorWatermarkImageLoaded' | 'editorColorReferenceLoaded' | 'editorResult' | 'editorSaveResult' | 'editorAutoSaveReady' | 'editorExportEstimateReady' | 'yoloModelUpdated' | 'i2iImageLoaded' | 'i2iJobState' | 'inpaintImageLoaded' | 'inpaintMaskLoaded'
  | 'pngInfoImageLoaded'
  | 'compareImageLoaded' | 'galleryFolderLoaded' | 'galleryImagesReady' | 'thumbnailReady'
  | 'imageSearchTextsReady'
  | 'imageDeleteResult' | 'imageRestoreResult' | 'galleryBatchResult'
  | 'upscalersReady' | 'ollamaModelsReady' | 'adetailerModelsReady'
  | 'chatToken' | 'chatDone' | 'chatThreads'
  | 'chatGenerationEvent' | 'modelDownloadEvent' | 'creatorCacheEvent' | 'chatModelInfo'
  | 'chatModelsReady' | 'chatProviderStatus' | 'aiAssistInstructionsChanged' | 'instructionPresetsChanged'
  | 'xyzCapabilitiesReceived' | 'xyzPlotEvent'
  | 'comfyWorkflowEvent' | 'comfyCompatibilityResult' | 'relightEvent' | 'handReconstructionEvent'
  | 'tileRepairResult'
  | 'relatedTagsEvent'
  | 'batchFilesSelected' | 'batchJobState' | 'adetailerResult' | 'adetailerProgress' | 'sam3Result' | 'sam3Progress'
  | 'captionFilesSelected' | 'captionProgress' | 'captionDone' | 'captionOutDirSelected'
  | 'captionModelDirSelected' | 'captionRuntimeReady'
  | 'eventSearchProgress' | 'eventSearchResults' | 'eventImportResults' | 'eventLoadStatus'
  | 'ollamaResult' | 'genNlResult' | 'vramUpdated' | 'showNotification' | 'tabChanged'
  | 'backendSelectionRequired' | 'backendProbeResult' | 'backendSelected' | 'comfyWorkflowPicked'
  | 'backendStatus' | 'backendDiagnosticsResult'
  | 'creatorStateChanged' | 'creatorProgress' | 'creatorResult' | 'creatorMediaSelected'
  | 'creatorPackStatus' | 'workspaceCapabilities' | 'qwenClothingSwapPrompt'
  | 'comicStoryboardReady' | 'comicDocumentChanged'
  | 'loraManagerUrlReady' | 'refineResult'
  | 'samExtraCapabilities'
  | 'statusMessage'
  | 'lorasReady' | 'promptLoraReady' | 'routedLoraMetaReady' | 'characterTagsOnlineReady' | 'compareGifReady'
  | 'memoState'

/** statusMessage — 파이썬 show_status 한 줄(core/status_message.py). 하단 계기 스트립이 보인다.
 *  timeoutMs 0 = 다음 문구까지 유지. at = 보낸 시각(epoch ms, getStatusMessage 재생용). */
export interface StatusMessagePayload {
  text: string
  level: 'info' | 'success' | 'warning' | 'error'
  timeoutMs: number
  at: number
}

// ── sam-extra 런타임 기능 스냅샷 (core/sam_extra_capabilities.py SamExtraCapabilities.to_dict) ──
// WebUI 연결 때 파이썬이 GET 으로 확인해 samExtraCapabilities 로 보낸다. known=false 면
// 모르는 상태 — 기능을 막지 말고 지금처럼 둔다. 서버 주소는 싣지 않는다(웹 모드).

/** 'ok' 만 판단 재료가 있다. not_applicable = ComfyUI 백엔드. */
export type SamExtraStatus = 'ok' | 'unknown' | 'unreachable' | 'error' | 'not_applicable'

/** 기능 플래그 이름 — 파이썬 FEATURE_FLAGS 와 같은 순서·철자. */
export type SamExtraFeature =
  | 'sam3' | 'anima_guidance' | 'skimmed_cfg' | 'detail_daemon' | 'optimal_scale' | 'anima38' | 'dora' | 'vae2x'
  | 'degrid'
  | 'colorcraft' | 'speed' | 'extra_schedulers' | 'extra_samplers'
  | 'lora_manager' | 'memo_routes' | 'tipo_route' | 'reference_route' | 'contract_route'
  | 'tile_repair_route'

export interface SamExtraWarning {
  /** 예: extension_missing · script_missing · args_fewer · args_more · pag_smc_auto_old_build ·
   *  sam3_keys_unknown_to_extension · sam3_cn_module_not_live · dora_choices_unknown · degrid_no_model */
  code: string
  /** 기능 플래그 이름 또는 'sam_extra'(확장 전체) */
  feature: string
  message: string
}

export interface SamExtraScriptDetail {
  present: boolean
  img2img: boolean
  live_argc: number | null
  /** 앱이 위치 인자로 보내는 스크립트만 숫자(PAG·Skimmed·DD·Anima38) */
  spec_argc: number | null
  /** 확장이 짧아서 잘릴 앱 스펙 키 */
  trailing_unmapped: string[]
  extra_live_args: number
}

/** samExtraCapabilities 이벤트 페이로드 */
export interface SamExtraCapabilitiesEvent {
  status: SamExtraStatus
  known: boolean
  checked_at: string | null
  installed: boolean
  features: Record<SamExtraFeature, boolean>
  anima_guidance_argc: number | null
  /** Detail Daemon 인자 13(Hires Pass)이 있나. false = 그 칸이 없는 빌드(모든 패스에 적용), null = 모름·스크립트 없음 */
  detail_daemon_hires: boolean | null
  version: {
    extension_version: string | null
    audited_version: string | null
    folder: string | null
    branch: string | null
    commit: string | null
    commit_date: number | null
    enabled: boolean | null
    remote: string | null
  } | Record<string, never>
  /** 키 = 소문자 스크립트 제목 */
  scripts: Record<string, SamExtraScriptDetail>
  sam3_keys: { missing_in_extension?: string[]; unknown_to_app?: string[] }
  /** Gradio /config 의 setting_sam3_* 시작값 (키에서 setting_ 을 뗀 이름) */
  options: Record<string, unknown>
  options_known: boolean
  gradio_api: string[]
  /** controlnet_models · controlnet_modules · clip_l · smc_presets · anima38_adapters ·
   *  vae2x_decoders · dora_modes · dora_insert_policies · dora_weak_scopes · degrid_models (받은 것만 —
   *  degrid_models 는 Forge 원문이라 파일이 없으면 ['None'] 이다. 쓰는 쪽이 'None' 을 뺀다) */
  choices: Record<string, string[]>
  warnings: SamExtraWarning[]
  errors: Record<string, string>
}

/** sam_extra_capabilities_get — refresh=true 면 다시 확인(30초에 한 번까지, 확인 중이면 그 결과를 기다림),
 *  아니면 마지막 스냅샷을 다시 보낸다. */
export interface SamExtraCapabilitiesGetPayload {
  refresh?: boolean
}

// ── 비동기 조회(request* 슬롯 → *Ready 이벤트) ──
// GUI 스레드를 막던 동기 슬롯의 짝. 요청 때 보낸 requestId 를 그대로 되돌려 준다
// (utils/bridgeRequest.ts 가 짝을 맞추고, 옛 요청·다른 웹 클라이언트의 응답은 버린다).

/** lorasReady — requestLoras(mode, requestId). loras 는 getLoras 와 같은 병합 카탈로그 */
export interface LorasReadyPayload {
  requestId: string
  mode: string
  loras?: Array<Record<string, unknown>>
  error?: string
}

/** characterTagsOnlineReady — requestCharacterTagsOnline(name, requestId). 이름도 되돌려 준다 */
export interface CharacterTagsOnlinePayload {
  requestId: string
  name: string
  tags?: string[]
  sampled?: number
  error?: string
}

/** compareGifReady — requestCompareGif(before, after, durationMs, loops, requestId) */
export interface CompareGifReadyPayload {
  requestId: string
  path?: string
  frames?: number
  error?: string
}

/** editorAutoSaveReady — requestEditorAutoSave(path, overlayBase64, opacity0to100, requestId).
 *  크래시 복구본을 워커에서 쓴다(core/editor_autosave.py). discarded = 쓰기 전·중에 복구본이
 *  폐기됐다(저장 성공 → editorClearAutoSave) — 남은 복구본이 없다. */
export interface EditorAutoSaveReadyPayload {
  requestId: string
  path?: string
  drawing?: boolean
  discarded?: boolean
  error?: string
}

/** editorExportEstimateReady — requestEditorEstimateExport 의 응답. */
export interface EditorExportEstimateReadyPayload {
  requestId: string
  bytes?: number
  format?: string
  width?: number
  height?: number
  error?: string
}

/**
 * thumbnailReady — 청크 단위 통지(core/thumb_prefetch.py). thumb 는 file:/// URL, 실패면 ''.
 * v 는 썸네일 파일 버전(렌더 시각 ns, 문자열) — 썸네일이 있을 때만. URL 에 붙여 다시 만든 썸네일을 새로 읽는다.
 */
export interface ThumbnailReadyPayload {
  width: number
  items: Array<{ path: string; thumb: string; v?: string }>
}

// AI helper instructions are intentionally independent of Chat settings.
export type AiAssistFeature = 'expand' | 'suggest' | 'nl2tags' | 'nl_caption'
  | 'nl_scene' | 'translate' | 'creative' | 'negative' | 'auto_nl'

export interface AiAssistInstructions {
  common: string
  features: Record<AiAssistFeature, string>
}

export interface InstructionPreset {
  id: string
  name: string
  scope: 'chat' | 'assist' | 'schema'
  instructions: string | AiAssistInstructions
}

export type AiAssistInstructionsResult =
  | { ok: true; instructions: AiAssistInstructions }
  | { ok: false; error: string }

// ── Batch / Caption ──

export type CaptionEngineMode = 'caformer' | 'torii' | 'combined' | 'ollama'

export interface CaptionRuntimeSnapshot {
  clientToken: string
  requestId: number
  caformer?: { available?: boolean; modelDir?: string; error?: string }
  torii?: { available?: boolean; model?: string; error?: string }
  onnxruntime?: boolean
  error?: string
}

export interface CaptionProgressEvent {
  clientToken: string
  jobId: string
  index: number
  total: number
  path: string
  caption?: string
  txtPath?: string
  skipped?: boolean
  error?: string
}

export interface CaptionDoneEvent {
  clientToken: string
  jobId: string
  total: number
  ok: number
  failed: number
  skipped?: number
  error?: string
  status?: 'done'
}

export interface CaptionJobStatus {
  clientToken: string
  jobId: string
  status: 'idle' | 'running' | 'done'
  total?: number
  ok?: number
  failed?: number
  skipped?: number
  error?: string
  current?: number
  processed?: number
  succeeded?: number
  engine?: CaptionEngineMode
  items?: Array<CaptionProgressEvent | null>
}

export interface CaptionStartResponse {
  clientToken: string
  jobId: string
  started?: boolean
  total?: number
  error?: string
}

/** show_toast 페이로드 */
export interface ShowToastPayload { type: 'success' | 'error' | 'info' | 'warning'; msg: string }

/** batchJobState 이벤트 — Vue 일괄 처리·업스케일 진행 (core/batch_job_state.JobProgress) */
export interface BatchJobStatePayload {
  job: 'batch' | 'upscale'
  running: boolean
  total: number
  done: number
  success: number
  failed: number
  stopped: boolean
  output_dir: string
}

/** i2iJobState 이벤트 — Vue I2I 진행 (ui/i2i_actions.emit_job_state).
 *  running 이면 I2IView 가 시작 버튼을 막고 취소 버튼(cancel_i2i)을 보인다. cancelling 은 취소 요청 뒤. */
export interface I2IJobStatePayload {
  running: boolean
  cancelling: boolean
}

/** set_rating_filter 페이로드 — g/s/q/e 중 활성 등급 */
export interface SetRatingFilterPayload { ratings: string[] }

/** Search 결과 스냅숏 출처 (searchResultLineage 이벤트와 같은 모양) */
export interface SearchLineagePayload { label: string; fingerprint: string; snapshot_id: string }

/** update_prompt_deck 페이로드 (utils/searchRestore.ts buildSearchDeckUpdate · core/search_session.py).
 *  권장: 필터 결과를 base(검색 결과 전체) 배열 인덱스로 — 행 전체 직렬화 없음.
 *  하위 호환: 행 전체. lineage 가 현재 스냅숏과 다르거나 base_size 가 Python base 와
 *  다르면 Python 이 거부한다. */
export type UpdatePromptDeckPayload =
  | { indices: number[]; base_size: number; lineage: SearchLineagePayload }
  | { results: Array<Record<string, unknown>>; lineage: SearchLineagePayload }

/** import_search_results 페이로드 — 검색과 같은 결과 상한(50만, 무작위 표본). true 면 끈다. */
export interface ImportSearchResultsPayload { disable_result_cap?: boolean }

/** set_high_res_factor 페이로드 */
export interface SetHighResPayload { enabled: boolean; factor: number }

/** LoRA 스택 1개 항목. weight 단위는 경계마다 고정이다(core/lora_stack.py 문서):
 *  - 브리지(set_lora_stack / loraStackLoaded)·Python _vue_lora_entries·프로파일 v2 = 배율(0~3)
 *  - ui_prefs.loraStack·Vue loraStack(localStorage) = 정수 퍼센트(weight/100 = 배율)
 *  변환은 utils/loraUnits.ts 한 곳에서만 한다. 생성 LoRA 는 _vue_lora_entries 하나에서 파생된다. */
export interface LoraEntry {
  name: string
  weight: number
  enabled: boolean
  triggerWords: string[]
  mixGroup?: string
  mixShare?: number
  mixBlock?: string
}

/** set_lora_stack 페이로드 */
export interface SetLoraStackPayload { entries: LoraEntry[] }

// ── 자동화 ──
// 화면은 '10장 / 1시간 / 무제한' 으로 말하지만 계약은 mode + limit 두 개뿐이다.
// 단위 환산(시간 → 분)은 전부 Vue 쪽에서 끝내고, 백엔드에는 예전 그대로 보낸다.

/** set_automation_settings 페이로드 — 자동화 루프 설정 한 벌.
 *  `limit` 의 단위는 mode 가 정한다: count=장 수, timer=분, unlimited=안 씀. */
export interface AutomationSettings {
  mode: 'count' | 'timer' | 'unlimited'
  limit: number
  /** 한 프롬프트로 이어서 만들 장 수 (시드만 바뀐다). */
  repeat: number
  /** 장과 장 사이에 쉬는 시간(초). */
  delay: number
  allowDupes: boolean
  autoResetDeck: boolean
  /** 생성 실패 1회당 다시 시도할 횟수. */
  maxRetries: number
  /** N장마다 백엔드의 LoRA 캐시를 비운다. 0 이면 안 비운다. */
  cleanupEveryN: number
}

/** automation_override_next 페이로드 — **다음 한 장에만** 쓸 프롬프트 전문.
 *  백엔드가 한 번 쓰고 스스로 지운다. 빈 문자열이면 덮어쓰기 취소(원래 프롬프트로). */
export interface AutomationOverrideNextPayload { prompt: string }

/** workflow_profile_save 페이로드 — 현재 설정을 프로파일로 저장.
 *  `overwrite` 는 사용자가 덮어쓰기를 확인했을 때만 true. 없거나 false 면 백엔드는 이름 규칙상 같은
 *  파일('Flux.' · 'flux' → Flux.json)이 이미 있을 때 쓰지 않고 경고한다(core/workflow_profiles). */
export interface WorkflowProfileSavePayload { name: string; overwrite?: boolean }

/** automationStatus 이벤트 — 자동화 루프가 매 단계 보내는 상태.
 *  `prompt`/`paused` 는 조종석(다음 프롬프트 편집 · 일시정지 버튼) 때문에 늘어난 필드다. */
export interface AutomationStatusEvent {
  running: boolean
  paused: boolean
  count: number
  waiting: boolean
  wait_remaining_ms: number
  wait_total_ms: number
  deck_total: number
  deck_remaining: number
  deck_used: number
  allow_duplicates: boolean
  /** 다음 생성에 나갈 프롬프트 전문. 없으면 빈 문자열. */
  prompt: string
  /** `prompt` 가 다음 덱 장에 그대로 쓰이는가. false 면 생성 중인(또는 방금 생성한) 프롬프트라
   *  편집해도 다음 장을 새로 뽑을 때 버려진다 — 조종석이 편집을 막는다(core/automation_prompt_state).
   *  옛 백엔드는 안 보낸다(없으면 true 로 본다). */
  prompt_is_next?: boolean
}

// ── 시작 백엔드 게이트 ──
// 창 위에 뜨는 Vue 오버레이. 예전의 별도 QDialog 를 대체하지만, Vue 가 못 뜨면
// 그릴 방법이 없으므로 QDialog 는 비상 경로로 남아 있다(Python 쪽 폴백).

/** probe_backend 페이로드 — 두 주소를 한 번에 감지 요청 */
export interface ProbeBackendPayload { webuiUrl: string; comfyUrl: string }

/** backendProbeResult 이벤트 — 각 백엔드의 응답 여부 */
export interface BackendProbeResult { webui: 'ok' | 'fail'; comfy: 'ok' | 'fail' }

/** backendSelectionRequired 이벤트 — 게이트를 열 때 쓸 현재 설정값 */
export interface BackendSelectionRequired {
  webuiUrl: string
  comfyUrl: string
  workflowPath: string
}

/** select_backend 페이로드 — url 은 고른 쪽 주소 하나만 보낸다 */
export interface SelectBackendPayload {
  type: 'webui' | 'comfyui' | 'skip'
  url: string
  workflowPath?: string
  allowOffline?: boolean
}

/** backendSelected 이벤트 — 실패해도 게이트는 떠 있어야 하므로 error 를 함께 싣는다 */
export interface BackendSelectedResult { ok: boolean; error?: string }

/** comfyWorkflowPicked 이벤트 — 경로 + analyze_workflow 요약 */
export interface ComfyWorkflowPicked {
  path: string
  info: {
    valid: boolean
    error?: string
    format?: string
    node_count?: number
    ksampler_type?: string
    width?: number
    height?: number
    classification?: string
    is_locked?: boolean
    /** 생성 컴파일러가 항상 거부하는 구조의 이유 (없으면 null) */
    generation_blocker?: string | null
    /** 앱 모델 선택이 워크플로 로더에 적용되는지 */
    model_selectable?: boolean
  }
}

// ── 액션 페이로드 맵 ──
// requestAction(widgetStore.js JSDoc)과 뷰의 action() 래퍼가 `<K extends ActionName>` 제네릭으로
// 이 맵을 따라간다 — 적힌 액션은 호출부 페이로드 모양이 type-check 로 검사된다.
// set_automation_settings 는 호출부가 AutomationSettings 밖의 필드도 함께 보내므로 넣지 않는다.

/** 조건부 프롬프트 1개 규칙 (composables/condRules.ts ↔ core/cond_rules_store.py) */
export interface CondRule {
  enabled: boolean
  condition: string
  exists: boolean
  target: string
  action: 'add' | 'remove' | 'replace' | string
  location: 'main' | 'prefix' | 'suffix' | 'after_condition' | string
}

export interface SaveCondRulesPayload {
  enabled: boolean
  positive: CondRule[]
  negative: CondRule[]
  updatedAt?: number
  _manual?: boolean
}

export interface GenerateI2IPayload {
  workspace?: Record<string, unknown>
  generation_family?: 'standard' | 'krea2' | string
  image: string
  image_path: string
  reference_image?: string
  reference_path?: string
  prompt: string
  negative_prompt: string
  denoising: number
  fidelity?: number
  resize_mode: number
  width: number
  height: number
  steps: number
  cfg: number
  seed: number | string
}

export interface GenerateInpaintPayload {
  request_id?: string
  workspace_family?: 'anima' | 'moss' | 'krea2' | 'qwen' | 'sdxl'
  reference_images?: string[]
  region_boxes?: Array<{ x: number; y: number; width: number; height: number; caption: string; denoise: number }>
  protected_boxes?: Array<{ x: number; y: number; width: number; height: number }>
  clothing_mode?: 'off' | 'color' | 'contour'
  lanpaint?: boolean
  image: string
  image_path: string
  mask: string
  prompt: string
  negative_prompt: string
  denoising: number
  mask_content: number | string
  inpaint_area: number | string
  mask_blur: number
  padding: number
  steps: number
  cfg: number
  seed: number | string
}

export interface StartBatchPayload {
  files: string[]
  operation: string
  settings: Record<string, unknown>
}

export interface StartUpscalePayload {
  files: string[]
  upscaler: string
  scale: number
}

export interface StartXyzPlotPayload {
  requestId: string
  capabilityId: string
  axes: unknown
  loraCombination?: { stack: LoraEntry[]; mix: import('../utils/loraMixPlan').LoraMixState }
}

export interface UpdateQueueItemPayload {
  item_id: string
  prompt?: string
  negative_prompt?: string
  negative?: string
  seed?: number | string
  steps?: number
  cfg?: number
  cfg_scale?: number
}

export interface RemoveQueueItemsPayload {
  item_ids: string[]
}

export interface MoveQueueItemPayload {
  item_id: string
  direction: 'up' | 'down'
}

export interface ExportSearchResultsPayload {
  data: Array<Record<string, unknown>>
}

export interface ChatProviderRequest {
  id: string
  provider: import('../utils/chatSettings').ChatProvider
}

export interface ChatProviderStatusEvent extends ChatProviderRequest {
  ok: boolean
  configured: boolean
  masked: string
  source?: 'vault' | 'env' | 'none'
  kind?: 'connection_test'
  model?: string
  latencyMs?: number
  modelCount?: number
  message?: string
  error?: string
}

export interface ChatSendPayload extends ChatProviderRequest {
  model: string
  url: string
  system: string
  think?: boolean | string
  options: Record<string, number>
  schema?: object
  generation: import('../utils/chatGeneration').GenerationRequest
  messages: { role: 'user' | 'assistant'; content: string; images?: string[] }[]
}

/** 액션 이름 → 페이로드 타입. 여기 없는 액션은 ActionPayload 가 `object` 로 푼다. */
export interface ActionPayloads {
  creator_pack_status: { requestId?: string }
  creator_pack_sync: { requestId?: string }
  workspace_capabilities: { requestId?: string; refresh?: boolean }
  qwen_clothing_swap_prompt: { scope: 'full' | 'top' | 'bottom'; custom_note?: string; requestId?: string }
  chat_get_provider_status: ChatProviderRequest
  chat_test_connection: ChatProviderRequest & { url?: string; model?: string }
  chat_save_api_key: ChatProviderRequest & { key: string }
  chat_delete_api_key: ChatProviderRequest
  chat_send: ChatSendPayload
  chat_extract_prompt: ChatSendPayload
  run_adetailer_single: { path: string; settings: object; request_id?: string }
  run_adetailer_batch: { paths: string[]; settings: object; request_id?: string }
  run_sam3_single: { path: string; settings: object; request_id?: string }
  run_sam3_batch: { paths: string[]; settings: object; request_id?: string }
  delete_image: { path: string; undoable?: boolean; request_id?: string }
  restore_image: { undo_token: string; request_id: string }
  gallery_batch_move: { paths: string[]; dest_dir?: string; request_id?: string }
  gallery_batch_favorite: { paths: string[]; add: boolean; request_id?: string }
  gallery_batch_trash: { paths: string[]; undoable?: boolean; request_id?: string }
  gallery_batch_restore: { undo_tokens: string[]; request_id: string }
  show_toast: ShowToastPayload
  set_rating_filter: SetRatingFilterPayload
  set_high_res_factor: SetHighResPayload
  set_lora_stack: SetLoraStackPayload
  set_lora_mix: { loraMix: object }
  set_routed_lora: { routed: object }
  get_routed_lora_meta: { requestId?: string; name: string }
  list_routed_loras: { requestId?: string }
  update_prompt_deck: UpdatePromptDeckPayload
  import_search_results: ImportSearchResultsPayload
  export_search_results: ExportSearchResultsPayload
  automation_override_next: AutomationOverrideNextPayload
  workflow_profile_save: WorkflowProfileSavePayload
  workflow_profile_load: { name: string | number }
  workflow_profile_delete: { name: string }
  workflow_profile_rename: { old: string; new: string }
  save_preset_by_name: { name: string }
  load_preset_by_name: { name: string }
  delete_preset: { name: string }
  save_cond_rules: SaveCondRulesPayload
  generate_i2i: GenerateI2IPayload
  generate_inpaint: GenerateInpaintPayload
  start_batch: StartBatchPayload
  start_upscale: StartUpscalePayload
  start_xyz_plot: StartXyzPlotPayload
  retry_xyz_cell: { requestId: string; index: number; attempt: number }
  export_xyz_csv: { csv: string }
  update_queue_item: UpdateQueueItemPayload
  retry_queue_item: { item_id: string }
  retry_failed_queue: Record<string, never>
  remove_queue_items: RemoveQueueItemsPayload
  move_queue_item: MoveQueueItemPayload
  probe_backend: ProbeBackendPayload
  select_backend: SelectBackendPayload
  backend_diagnostics_refresh: { requestId?: string; probeLive?: boolean; logLimit?: number }
  backend_diagnostics_sync_packs: { requestId?: string; logLimit?: number }
  sam_extra_capabilities_get: SamExtraCapabilitiesGetPayload
  memo_list: MemoEmptyPayload
  memo_save: MemoSavePayload
  memo_delete: MemoDeletePayload
  memo_sync: MemoEmptyPayload
  tile_repair_options: TileRepairRequestPayload
  tile_repair_run: TileRepairRunPayload
  tile_repair_cancel: TileRepairRequestPayload
  related_tags_query: RelatedTagsQueryPayload
  related_tags_build: RelatedTagsBuildPayload
  related_tags_cancel: RelatedTagsCancelPayload
  sam_extra_import: SamExtraImportPayload
}

/** sam_extra_import — 붙여 넣은 infotext(전체·'Key: value' 줄·맨 값)의 카드 기능 값(Colorcraft·Anima SPEED)을 카드로
 *  (ui/sam_extra_import.py). only 가 있으면 그 기능만. 결과는 토스트(showNotification) 하나. */
export type SamExtraImportFeature = 'colorcraft' | 'speed'
export interface SamExtraImportPayload {
  text: string
  only?: SamExtraImportFeature
}

// ── Anima Tile & Repair (I2I 카드 · Forge sam-extra POST /sam-extra/tile-repair) ──
// 파이썬 ui/tile_repair_actions.py 가 라우트로 보내고 tileRepairResult 로 답한다. 기본값·범위는 원본
// (kohya sd-scripts · ComfyUI-Anima-LLLite) 그대로 — utils/tileRepair.ts · core/tile_repair_request.py.

/** 카드 설정 = 라우트 본문(이미지 제외). 모델 칸의 '' 는 확장 기본값(최신 Tile & Repair · Qwen3 TE · Qwen-Image VAE · Forge 현재 DiT). */
export interface TileRepairSettings {
  model: string
  prompt: string
  negative_prompt: string
  steps: number
  cfg_scale: number
  flow_shift: number
  multiplier: number
  short_side: number
  /** -1 = 랜덤(쓴 시드는 결과로 온다) */
  seed: number
  dit: string
  text_encoder: string
  vae: string
  unload_forge_before: boolean
}

/** tile_repair_options · tile_repair_cancel — cancel 의 requestId 는 멈출 run 의 것. */
export interface TileRepairRequestPayload {
  requestId: string
}

/** tile_repair_run — 원본은 로컬 경로(image_path)가 우선이고, 없으면 업로드 data URL(image). */
export interface TileRepairRunPayload {
  requestId: string
  image_path: string
  image: string
  settings: TileRepairSettings
}

/** GET /sam-extra/tile-repair/options 응답 그대로 — 확장 패널의 선택지·기본값·범위. */
export interface TileRepairOptions {
  version: number
  available: boolean
  /** 3채널 Anima LLLite 만(safetensors 헤더로 판별 — 4채널 인페인트 LLLite 는 빠진다) */
  models: string[]
  default_model: string | null
  dit: string[]
  text_encoder: string[]
  vae: string[]
  defaults: Record<string, string | number | boolean | null>
  ranges: Record<string, [number, number]>
  increments: Record<string, number>
}

/** tileRepairResult — action 으로 어느 요청의 답인지 가른다. ok=false 면 error(취소면 canceled=true). */
export interface TileRepairResultEvent {
  action: 'tile_repair_options' | 'tile_repair_run' | 'tile_repair_cancel'
  requestId: string
  ok: boolean
  error?: string
  canceled?: boolean
  options?: TileRepairOptions
  /** run: 앱 출력 폴더의 tile_repair/ 아래 새 PNG(infotext 는 parameters 청크) */
  path?: string
  width?: number | null
  height?: number | null
  seed?: number | null
  info?: string
  model?: string
  /** cancel: Forge 에서 멈춘 작업이 있었나 */
  stopped?: boolean
}

// ── 연관 태그 (프롬프트 패널 · ui/related_tags_actions.py → core/related_tags_service.py) ──
// 로컬 Danbooru parquet 으로 만든 동시 출현 표(cache/related_tags)에서 지금 프롬프트의 태그와 자주 함께 쓰인
// 태그를 고른다. 등급은 Python 이 등급 필터(set_rating_filter)로 정한다. 답은 모두 relatedTagsEvent 하나로 온다.

export type RelatedTagsShard = 'g' | 's' | 'q' | 'e'

/** 프롬프트 칸 원문 — 키는 utils/relatedTags.ts RELATED_TAG_FIELDS 가 위젯 id 로 잇는다. */
export interface RelatedTagsFields {
  main: string
  character: string
  copyright: string
  count: string
  prefix: string
  suffix: string
}

/** related_tags_query — negative 의 태그·제외 규칙(exclude)에 걸리는 태그는 추천하지 않는다. limit 1..32(기본 16). */
export interface RelatedTagsQueryPayload {
  requestId: string
  fields: RelatedTagsFields
  negative: string
  exclude: string
  limit?: number
  /** 보낸 화면(웹 모드 탭마다 다르다) — Python 워커는 화면마다 마지막 질의 하나를 기다리게 둔다 */
  client?: string
}

/** related_tags_build — 표를 만들 등급(비지 않은 부분집합). 이미 돌고 있으면 그 진행으로 답한다. */
export interface RelatedTagsBuildPayload {
  requestId: string
  shards: RelatedTagsShard[]
}

/** related_tags_cancel — 멈출 build 의 requestId. 따로 답하지 않는다(build 가 canceled 로 끝난다). */
export interface RelatedTagsCancelPayload {
  requestId: string
}

export interface RelatedTagSuggestion {
  /** Danbooru 표기(밑줄) */
  tag: string
  /** 한국어 이름 — 없으면 '' */
  ko: string
  /** 고른 등급의 게시물 수 */
  count: number
  /** 이 태그와 함께 쓰인 기준 태그(최대 3) */
  via: string[]
}

/** 표 만들기 진행 — progress 는 지금 등급, overall 은 전체(0..1). index 는 0부터. */
export interface RelatedTagsBuildProgress {
  shard: RelatedTagsShard
  index: number
  count: number
  progress: number
  overall: number
}

/** 질의 답의 build — 도는 표 만들기(그 requestId 로 취소한다). */
export interface RelatedTagsBuildStatus extends RelatedTagsBuildProgress {
  requestId: string
}

/** ready = 고른 등급 중 하나 이상의 표를 썼다(missing 이 남아 있을 수 있다 — 일부만 반영).
 *  missing·building = 쓸 표가 아직 없다. unavailable = 데이터도 표도 없다. */
export type RelatedTagsQueryState = 'ready' | 'missing' | 'unavailable' | 'building' | 'error'

export interface RelatedTagsQueryEvent {
  action: 'related_tags_query'
  requestId: string
  state: RelatedTagsQueryState
  tags: RelatedTagSuggestion[]
  /** 실제로 쓴 기준 태그(흔한 태그는 빠진다) */
  context: string[]
  ratings: RelatedTagsShard[]
  missing: RelatedTagsShard[]
  /** 표는 썼지만 Danbooru 데이터가 바뀌었다 — 다시 만들면 더 정확하다 */
  stale: RelatedTagsShard[]
  /** 데이터가 없어 만들 수도 없는 등급 */
  unavailable: RelatedTagsShard[]
  /** missing 을 만드는 대략 시간(초) */
  estimateSec: number
  build: RelatedTagsBuildStatus | null
  error?: string
}

/** 방송된다 — 어느 창이 시작했든 모든 패널이 진행을 본다. done·canceled 의 shards 는 이번에 만든 등급. */
export interface RelatedTagsBuildEvent {
  action: 'related_tags_build'
  requestId: string
  state: 'building' | 'done' | 'canceled' | 'error'
  progress?: RelatedTagsBuildProgress
  shards?: RelatedTagsShard[]
  error?: string
}

export type RelatedTagsEvent = RelatedTagsQueryEvent | RelatedTagsBuildEvent

// ── 메모장 (우하단 도크 · Forge sam-extra Notebook 메모와 공유) ──
// 앱은 user_data/memos.json 에 저장하고, 메모 라우트가 있는 Forge(GET /sam3-notebook/memos 200)에
// 닿으면 합친다(메모마다 updated_at 이 새 쪽이 이김 · 삭제 표시도 새 것이 이김 · 양쪽이 바뀐
// 충돌은 둘 다 남기고 로컬 것을 "<제목> (충돌 사본)" 새 id 로). 화면: components/dock/MemoPanel.vue.

/** 화면에 보이는 메모 한 장 — memoState.memos 의 원소. 시각은 ISO8601 UTC 문자열. */
export interface MemoItem {
  id: string
  title: string
  text: string
  created_at: string
  updated_at: string
}

/** 메모 동기화 상태. available=false 면 Forge 에 메모 라우트가 없거나 닿지 않는다 — 로컬에만 저장. */
export interface MemoSyncState {
  available: boolean
  target: 'forge' | 'local'
  syncing: boolean
  last_synced_at: string | null
  error: string | null
}

/** memoState — 메모 목록(삭제 표시 제외)과 동기화 상태. memo_* 액션마다, 동기화 전후마다 온다. */
export interface MemoStateEvent {
  memos: MemoItem[]
  sync: MemoSyncState
  /** memo_save 의 답에만 — 그 저장이 들어간 메모. 없으면 null */
  saved: MemoSaveResult | null
}

/** 저장 하나(request)가 들어간 메모. 충돌 사본이 됐으면 id 가 사본, conflict_of 가 원래 메모(아니면 ''). */
export interface MemoSaveResult {
  request: string
  id: string
  conflict_of: string
}

/** memo_list · memo_sync — 페이로드 없음. */
export type MemoEmptyPayload = Record<string, never>

/** memo_save — 새로 만들기와 고치기(upsert). id 는 앱이 만든다(^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$).
 *  base_updated_at: 이 편집이 기대는 저장본의 updated_at(새 메모는 null) — 충돌 판정용. */
export interface MemoSavePayload {
  id: string
  title: string
  text: string
  base_updated_at: string | null
  /** 저장을 보낸 편집기(화면 인스턴스) — 같은 낡은 base 의 이어 친 글만 그 편집기의 충돌 사본에 모은다 */
  editor?: string
  /** 이 저장의 식별자(다시 보낼 때는 같은 값) — memoState.saved.request 로 돌아온다 */
  request?: string
}

/** memo_delete — 삭제 표시(tombstone)로 바꾼다. */
export interface MemoDeletePayload {
  id: string
}

/** 액션 K 의 페이로드 타입(맵에 없으면 `object`). */
export type ActionPayload<K extends ActionName> = K extends keyof ActionPayloads ? ActionPayloads[K] : object
