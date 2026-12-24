# AGENTS.md - UR_IV (AI Studio Pro) 공통 개발 지침

PyQt6(백엔드) + Vue 3 SPA(프론트) 데스크탑 AI 이미지 생성 앱.
QWebEngineView 가 Vue SPA 를 띄우고, QWebChannel 로 Python↔Vue 가 통신한다.

**에이전트 공통 규칙의 단일 출처.** Codex 는 이 파일만 자동으로 읽고, CLAUDE.md 는 `@AGENTS.md` 로 이 파일을
불러온다. 공통 규칙은 여기만 고치고, Claude Code 전용(훅·슬래시 명령·트레일러)은 CLAUDE.md 에 둔다.

## ⚠️ 필수 규칙 (안 지켜서 실수 많았음)
- 모든 git / npm build 는 **메인 저장소 루트**에서. 워크트리(`.claude/worktrees/...`·`.codex/worktrees/...`)에서
  빌드·커밋하면 변경이 유실되거나 dist 가 안 맞는다.
- Python 은 **반드시 venv**: `venv\Scripts\python.exe run_tests.py` (표준 unittest). PATH 첫 `python` 은 의존성 없는
  3.10 → 가짜 ImportError 수십 개. run_tests.py 는 venv 로 스스로 재실행하지만 py_compile 등은 아님.
  편집 중 빠른 확인은 `--quick`(느린 통합 테스트·torch 표시 테스트 제외), 커밋 전엔 전체.
- 테스트 모듈 최상위에서 `import torch` 금지 — `tests/_optional_deps` 의 `@requires_torch` + `load_torch()`/
  `bind_torch(globals())` 로 지연 import(`tests/test_optional_deps.py` 가 검사).
- `frontend/src/` 수정 후: `cd frontend` → `npm run test`(vitest, `*.test.ts`) · `npm run test:node`(`src/studio/*.test.mjs`) ·
  `npm run type-check`(**0 errors 유지**) → `npm run build`. 빌드를 안 하면 앱은 옛 화면을 띄운다. `frontend_dist` 도 같이 커밋.
- 파일은 BOM 없는 UTF-8, `open()`/`subprocess` 에 `encoding='utf-8'`. `.bat`/`.cmd` 는 CRLF(.gitattributes).
- 커밋·푸시는 **사용자가 요청할 때만**. 메시지는 한국어 conventional: `feat:`/`fix:`/`refactor:`/`test:`/`chore:`/`docs:`
- 커밋 금지: 런타임 데이터(`config/cond_rules.json` · `config/char_global_prefs.json` ·
  `cache/session/session_backup.json`), API 키/시크릿/토큰(노출되면 재발급 안내).

## 아키텍처

```
QMainWindow
└── QStackedWidget (_main_stack)
    ├── index 0: QWebEngineView (Vue SPA — 모든 탭)
    ├── index 1: BrowserTab (Web)
    └── index 2: BackendUITab (Backend)

Vue SPA 내부:
App.vue
├── NavRail (왼쪽 세로 탭 레일 — 순서는 Settings 에서 드래그, localStorage 저장)
├── main (flex)
│   ├── left-panel (T2I/I2I/Inpaint만)
│   │   ├── PromptPanel (블록 모드 지원)
│   │   ├── Studio Tools (저장·프리셋·가중치·와일드카드·A/B 테스트·통계 … · '조건부' — 조건부 프롬프트는 이 모달에서 관리)
│   │   └── 파라미터 열 (프롬프트 열과 같은 자리를 번갈아 씀 — 기본 파라미터 · Hires.fix · ADetailer · LoRA Stack …)
│   ├── content (router-view + keep-alive) + EXIF 바 (Positive/Negative/Parameters 3탭)
│   └── right-panel (History 5개 페이지네이션)
├── QuickDock (우하단 빠른 도크 — 대기열 드로어 QueuePanel · 대화 · 메모장)
├── StatusStrip (최하단 — 백엔드 상태 · VRAM 게이지)
└── Toast 알림 시스템
```

| 파일 | 역할 |
|------|------|
| `ui/vue_bridge.py` ↔ `frontend/src/bridge.js` | QWebChannel 브리지 — 모든 시그널/슬롯 |
| `ui/generator_main.py` | 메인 윈도우 + `_handle_vue_action`; 기능별 액션은 `ui/*_actions.py` 믹스인(`_handle_*_action`) |
| `ui/widget_proxies.py` ↔ `frontend/src/stores/widgetStore.js` | 위젯 프록시와 Vue 쪽 상태 저장소 |
| `frontend/src/types/bridge.d.ts` | 브리지 계약 타입 — ActionName/BackendEvent/ActionPayloads |
| `core/exclude_rules.py` | 제외 프롬프트 문법 9종의 단일 출처. 프론트 사본 `frontend/src/utils/excludeRules.ts` 와 `excludeRules.cases.json` 골든 사례로 묶임 |
| `core/error_handler.py` | 에러 코드(`ERROR_CODES`) — 콘솔은 원문, UI 토스트는 `sanitize_for_ui`(절대 경로 가림) |
| `core/tag_database.py` | 태그 데이터 로더 — 경로·형식·필수 컬럼은 `tags_db/manifest.json` |
| `core/sam_refiner.py` · `core/edge_refiner.py` | YOLO+SAM 정밀 마스킹 · 배경 제거 알파 매팅 |

App.vue 에서 이미 떼어낸 것(거기서 찾지 말 것):
- 파라미터 열 카드 `components/params/*`(ADetailer 슬롯은 `AdSlotFields.vue`)
- 매니저 모달 `components/managers/*` — 표시만; 상태·백엔드 리스너는 `usePresetManager`·`useWildcardManager`·
  `useGlobalWeights` 같은 모듈 싱글턴 composable
- 토스트 `composables/useToasts.ts`+`ToastLayer.vue` · 전역 단축키 `utils/appShortcuts.ts` ·
  모달 ESC/↑↓ 게이팅 `utils/modalStack.ts`+`composables/useModalLayer.ts`

## 작업 방식
- **타협 구현 금지**("최소한의 연결만" 등) — 항상 완전한 구현.
- **거대 파일보다 작은 단일책임 파일.** 새 기능은 별도 모듈로: 프론트는 `frontend/src/composables/use*.ts`,
  백엔드 순수 로직은 Qt 에서 분리해 `core/`·`utils/` + 테스트.
- 큰 파일(App.vue, `ui/generator_main.py`, `ui/vue_bridge.py`)은 grep 으로 위치를 찾고 그 부분만 읽는다.
- 분할·추출은 동작 보존(위치만 이동) + 추출마다 빌드·테스트·스모크.
- App.vue 는 `<script setup>` 최상위에서 composable 을 destructure 한다 — **템플릿이 쓰는 이름 전부**(누락하면 빌드는
  통과해도 런타임에 깨짐; `App.templateBindings.test.ts` 가 검사). 공유 헬퍼(`saveUiPrefs`/`addToast`)는 주입.
- **새 모달은 setup 에서 `useModalLayer()` 를 부른다**(`App.modalLayer.test.ts` 가 `*Modal.vue` 전부 검사).
- PyQt 위젯을 직접 쓰지 않고 WidgetProxy 를 쓴다. Vue v-model 키 = 프록시 widget_id
  (`widgets.character_input` ↔ `LineEditProxy(b, 'character_input')`).
- 탭 간 이미지 전송은 `tabChanged` 먼저 → 100ms 뒤 이미지 시그널.

## 브리지 계약 (불일치 = 버그 주원인)
- 액션: Vue `requestAction(name, payload)` / `action(name)` → `_handle_vue_action` 의 `action == 'name'` 비교.
- 이벤트: Python `vue_bridge.<signal>.emit(json)` → Vue `onBackendEvent(name, cb)`, 받는 쪽은 `JSON.parse(json) as XxxEvent`.
- 새 액션은 Python 핸들러 + `bridge.d.ts`(ActionName, 필요하면 ActionPayloads) + 호출부를 같이. 페이로드 모양은 양쪽이
  똑같아야 한다(예전 버그: `target` 문자열 vs `tags` 리스트).
- 이름은 `tests/test_bridge_contract.py` 가 양방향으로 검사한다. 예외 목록(`PYTHON_INTERNAL`·`PENDING`) 쓰는 법은 그 파일 머리말.
  웹 모드 공개 목록(`web_main_ui._WEB_METHODS/_WEB_SIGNALS`)은 `tests/test_web_mode_security.py` 도 본다.

## 프론트 타입
- Vite 빌드는 타입을 검사하지 않는다 → `npm run type-check`(`vue-tsc --noEmit`)로 확인.
- `.vue` 는 전부 `<script setup lang="ts">`, props/emits 는 타입 기반(`withDefaults(defineProps<{...}>(), {...})`,
  예: `components/ToggleSwitch.vue`).
- `ActionPayloads` 에 적힌 액션은 TS 호출부에서 페이로드 모양까지 검사된다(`.js` 호출부는 검사 밖).
- 남은 `.js`(`bridge.js`·`stores/widgetStore.js` 등)는 파일 하나씩 옮기고 런타임 스모크.

## 의존성
단일 출처는 `requirements.txt`. 앱 시작 시 `core/app_startup` → `core/check_requirements.py` 가 누락분과 CUDA
torch/torchvision(별도 인덱스)을 설치한다. Python 3.10/3.11(검증 venv 3.11.9).
선택: MobileSAM — `pip install git+https://github.com/ChaoningZhang/MobileSAM.git`
