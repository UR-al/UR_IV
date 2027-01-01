# 스튜디오 카메라 카드 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 스튜디오 패널 확장기능 묶음에 "카메라" 카드(입체 위젯·프리셋·X/Y/Z/롤·가중치·카메라 LoRA 스위치·태그 미리보기)를 넣고, 켜면 bsk 카메라 LoRA 형식의 가중치 태그와 `<lora:…>` 를 실행 프롬프트에 넣는다.

**Architecture:** 태그 계산·정규화·프롬프트 넣기는 순수 쌍둥이 `studio_camera.py` ↔ `web/ai_studio/camera_plan.js` 로 두고 golden 픽스처로 글자 하나까지 묶는다. `effectivePrompt`/`effective_prompt` 에서 호출한다. 화면은 `camera_widget.js`(SVG) + `camera_view.js`(카드), `panel_view.js` 엔 연결만.

**Tech Stack:** Python 3.11(unittest, venv), 바닐라 JS ES 모듈(node:test, `js_tests/fake_dom.mjs`), ComfyUI 팩.

**Spec:** `docs/superpowers/specs/2026-12-06-studio-camera-card-design.md`

## Global Constraints

- 팩 경로 `P = comfy_custom_nodes/ai_studio_forge_parity`. 새 응집 코드는 새 파일, 큰 파일엔 연결 몇 줄.
- **커밋은 사용자 요청 때만**(저장소·메모리 규칙) — 아래 태스크에 커밋 단계 없음.
- Gemini 가 다른 곳(커널)을 고치는 중: 커널·샘플러·가이던스·`speed_*`·`extra_samplers*`·`guidance*` 파일은 건드리지 않는다. 기존 파일은 고치기 직전에 다시 읽고 Edit 로만 고친다.
- AGPL 원본(KR 노드) 코드 복사 금지. 태그 단어·규칙은 스펙 "태그" 절 그대로 새로 구현.
- 카드를 끈 상태(`camera.on=false`, 기본)에서 기존 golden·테스트 결과는 한 글자도 바뀌면 안 된다.
- 테스트: `venv\Scripts\python.exe run_tests.py`, JS 는 `node --test js_tests/*.test.mjs`(P 에서; `npm run test:pack` 와 같음).
- 팩 버전 1.27.0. 설치본 `C:\ComfyUI_windows_portable\ComfyUI\custom_nodes\ai_studio_forge_parity`: ComfyUI 가 켜져 있으면 백업 뒤 바뀐 파일만 제자리 복사, 재시작은 사용자.

## Review Focus

1. 같은 시드·갤러리 후처리로 다시 뽑을 때 카메라 태그·LoRA 가 두 번 들어가지 않는다(PNG 에서 읽은 기록엔 `camera` 가 없음) — Task 4.
2. JS 와 Python 의 가중치 글자가 반올림 경계(예 x.xx5)에서도 같다 — Task 1·2 golden.
3. 프롬프트에 사용자가 이미 `from front` 같은 카메라 단어를 써 둔 경우 그 단어는 다시 넣지 않는다 — Task 3 golden.
4. 위젯에서 드래그·휠이 ComfyUI 캔버스로 새지 않는다(노드 끌림·확대) — Task 5.
5. 카메라 LoRA 파일이 폴더에 없으면 실행 상태에서 LoRA 가 빠지고 태그만 들어간다 — Task 6.

---

### Task 1: Python 카메라 계산 `studio_camera.py`

**Files:**
- Create: `P/studio_camera.py`
- Test: `tests/test_studio_camera.py`

**Interfaces:**
- Produces:
  - `CAMERA_DEFAULT: dict` — `{"on": False, "azimuth": 0.0, "elevation": 0.0, "distance": 0.0, "roll": 0.0, "weights": True, "w_azimuth": 5.0, "w_elevation": 5.0, "w_distance": 5.0, "position": "front", "lora": {"on": True, "name": "", "strength": 0.8}}` (스펙의 `lora.file` 은 목록 LoRA 와 같게 **`name`=확장자·폴더 뺀 이름**으로 둔다)
  - `CAMERA_POSITIONS = ("front", "back")`
  - `camera_tag_parts(camera: dict) -> list[tuple[str, float | None]]` — `(단어, 가중치)`, 가중치 없음 모드면 `None`
  - `weight_text(w: float) -> str` — 두 자리 글자
  - `camera_tags(camera: dict) -> str` — `"(from front:4.04), (high angle:1.50),"`, 빈 경우 `""`
  - `camera_runs(camera: dict, unet: str) -> bool` — `on is True` 이고 `_family_by_name(unet) == "anima"`
  - `with_camera(prompt: str, camera: dict, unet: str) -> str`
  - `camera_lora_tag(camera: dict, unet: str, tagged: set[str]) -> str` — `"<lora:NAME:0.8>"` 또는 `""`
  - `camera_infotext(camera: dict) -> str`
  - `without_camera(state: dict) -> dict`

- [ ] **Step 1: 실패하는 테스트 작성** — `tests/test_studio_camera.py`:
  - `test_front_eye_level_medium`: 기본값+`on` → `camera_tags == "(from front:5.00), (medium shot:3.00),"` (높이 0 → 가중치 0 < 0.2 라 빠짐; 거리 0 은 미디엄 구간 가운데라 frac 0.5 → 1+0.5×4=3.00)
  - `test_left_side`: `azimuth 0.5` → 첫 부분 `("from left", 5.0)`; `azimuth -0.5` → `from right`; `azimuth 1.0` → `from behind`
  - `test_diagonal_splits_weight`: `azimuth 0.25` → `from front`·`from left` 각 2.50 (비율 cos/sin 를 합 1 로)
  - `test_elevation_bands`: `elevation 0.3` → `(high angle:1.50), (from above:1.50)`; `0.8` → `directly above`·`from above`·`aerial view` 각 4.00; `-0.5` → `low angle`·`from below` 2.50; `-0.9` → `directly below` 4.50; `0.1` → `eye-level` 0.50
  - `test_pole_gate`: `elevation 1.0` → 방위 단어 없음; `elevation 0.95` → 방위 가중치 ×0.5
  - `test_distance_bands`: `0.8` → `extreme close-up` 1+((0.8−0.7)/0.3)×4=2.33; `-0.45` → `full body` 3.00; `-0.9` → `wide shot` 3.67
  - `test_roll`: `roll 0.15` → 끝에 `(dutch angle:1.00)`; `0.14` → 없음
  - `test_weight_clamp_and_rounding`: `w_azimuth 20` → 10 으로 자름; `weight_text(4.045) == "4.05"`, `weight_text(0.125) == "0.13"`, `weight_text(2.0) == "2.00"`
  - `test_no_weights_mode`: `weights False, azimuth 0.25, elevation 0.3, distance 0` → `"from front, from left, high angle, from above,"`(가장 큰 방향 + 비율 0.5 이상, 미디엄·눈높이는 빠짐)
  - `test_with_camera_front_back_and_dedupe`: front `"1girl"` → `"(from front:5.00), (medium shot:3.00), 1girl"`; back → `"1girl, (from front:5.00), (medium shot:3.00),"`; 프롬프트 `"from front, 1girl"` → `from front` 는 다시 안 넣음; 빈 프롬프트 → 태그만; `on False` 나 `unet "moss_x.safetensors"` → 프롬프트 그대로
  - `test_lora_tag`: `name "cam"` → `"<lora:cam:0.8>"`; `lora.on False`·`name ""`·`"cam" in tagged`·`unet "anima_3.8b.safetensors"` → `""`
  - `test_infotext_text`: `camera_infotext({...on, azimuth 0.25, elevation 0.3, distance -0.3})` == `"x 0.25 y 0.3 z -0.3 roll 0 w 5/5/5 front lora on"` (숫자는 `:g`, 가중치 없음이면 `w off`)
  - `test_without_camera`: `without_camera({"camera": {...on True}})["camera"]["on"] is False`, 다른 키는 그대로, 원본은 안 바뀜

- [ ] **Step 2: 실행해 실패 확인** — `venv\Scripts\python.exe -m unittest tests.test_studio_camera` → `ModuleNotFoundError`

- [ ] **Step 3: `studio_camera.py` 구현** — 스펙 "태그" 절 규칙 그대로(방위 비율 합 1·극 근처 gate·0.2 미만 빼기·가중치 0.1~10 자르기·쉼표 단어마다 같은 가중치). `_family_by_name` 은 `studio_state` 에서 가져오지 말고(순환) `modelFamily` 이름 규칙(`moss`·`krea` 포함 여부)과 3.8B 판정(`studio_choices.unet_family(name)`, 맵 없이)을 쓴다. 이미 있는 단어 판정은 `studio_reference_pair.prompt_tags`. 반올림은 두 언어가 같게:

```python
def weight_text(w):
    micro = math.floor(w * 1_000_000 + 0.5)          # JS: Math.floor(w * 1e6 + 0.5)
    hundredths = (micro + 5_000) // 10_000            # JS: Math.floor((micro + 5000) / 10000)
    return f"{hundredths // 100}.{hundredths % 100:02d}"
```

- [ ] **Step 4: 통과 확인** — 같은 명령 → OK

### Task 2: JS 쌍둥이 `camera_plan.js` + golden

**Files:**
- Create: `P/web/ai_studio/camera_plan.js`
- Modify: `P/js_tests/fixtures/studio_logic_golden.json`(새 키 `camera_tags`, `camera_normalize`), `tests/test_studio_logic_golden.py`, `P/js_tests/studio_logic.test.mjs`

**Interfaces:**
- Consumes: Task 1 의 이름·값(같은 이름의 camelCase: `CAMERA_DEFAULT`, `cameraTagParts`, `weightText`, `cameraTags`, `cameraRuns`, `withCamera`, `cameraLoraTag`, `normalizeCamera`)
- Produces: `normalizeCamera(value) -> camera`(JS), Python 쪽 `normalize_camera(raw) -> dict` 도 `studio_camera.py` 에 추가. 둘 다 `known` 방식(모르는 키 버림), 숫자 `floatIn`/`_float`(불·비유한 거부, 범위 자르기: 축 −1..1, 가중치 0.1..10, LoRA 강도 −10..10), `position` 은 두 값 중 하나, 불은 `=== true`.

- [ ] **Step 1: 픽스처에 사례 추가** — `camera_tags`: Task 1 테스트의 입력·기댓값 전부 + 반올림 경계 2개; `camera_normalize`: 문자열 숫자 `"0.5"`, 범위 밖 `3`, `true` 가 숫자 자리에, 모르는 키, 잘못된 `position`, `lora` 가 없거나 일부만 있는 경우
- [ ] **Step 2: 테스트 추가** — Python `test_camera_golden`(두 키를 `camera_tags`/`normalize_camera` 로), JS 같은 두 테스트(`cameraTags`/`normalizeCamera`)
- [ ] **Step 3: 실패 확인** — JS `node --test js_tests/studio_logic.test.mjs` → import 실패
- [ ] **Step 4: `camera_plan.js` 구현** — Python 과 같은 규칙. 이미 있는 단어는 `reference_plan.js` 의 `promptTags`, 3.8B 는 `unetFamily(name)`(맵 없이), 계열은 `modelFamily`. LoRA 강도 글자는 `formatG`.
- [ ] **Step 5: 양쪽 통과 확인** — `venv\Scripts\python.exe -m unittest tests.test_studio_logic_golden tests.test_studio_camera`, `node --test js_tests/studio_logic.test.mjs`

### Task 3: 상태·프롬프트 연결 (양쪽)

**Files:**
- Modify: `P/studio_state.py`(`DEFAULT_STATE` :53, `normalize_state` :305, `effective_prompt` :472), `P/web/ai_studio/studio_logic.js`(`DEFAULT_STATE` :70, `withDefaults` :193, `effectivePrompt` :254), 픽스처 `default_state`·`effective_prompt`

**Interfaces:**
- Consumes: Task 1·2 함수
- Produces: `state.camera` 가 두 쪽 기본·정규화에 있음; 프롬프트 순서 = `with_camera(with_pair(assembled), camera, unet)` 뒤에 목록 LoRA 태그, 그 뒤 `camera_lora_tag(camera, unet, tagged ∪ 목록 이름)`

- [ ] **Step 1: golden `effective_prompt` 사례 추가** — 끔(기존과 같음), 켬 앞, 켬 뒤, 가중치 없이, LoRA 끔, LoRA 이름이 목록에도 있음(한 번만), MOSS 이름(아무것도 안 넣음), 3.8B 이름(태그만), 2인 레퍼런스와 함께 앞(카메라가 2인 조각보다 앞), 이미 `from front` 가 있는 프롬프트; `default_state` 에 `camera` 추가
- [ ] **Step 2: 실패 확인** — 두 golden 테스트 실패
- [ ] **Step 3: 연결** — Python `DEFAULT_STATE["camera"] = CAMERA_DEFAULT` 사본, `normalize_state` 에 `"camera": normalize_camera(raw.get("camera"))`; JS `DEFAULT_STATE.camera`, `withDefaults` 에 `else if (key === "camera") out.camera = normalizeCamera(value);`; 두 `effectivePrompt` 에 위 순서
- [ ] **Step 4: 통과 확인** — `venv\Scripts\python.exe run_tests.py --quick`, `node --test js_tests/*.test.mjs`(기존 사례 전부 그대로여야 함)

### Task 4: 다시 뽑기·XYZ·infotext 안전장치

**Files:**
- Modify: `P/web/ai_studio/studio_logic.js` `postRunState` :838, `P/xyz_plan.py` :469 옆, `P/studio_infotext.py`(키 상수 :206 근처, `_adherence_params` 또는 `build_infotext`), `P/studio_infotext_read.py` `parse_infotext` :106
- Test: `P/js_tests/run_controller.test.mjs` 또는 `studio_logic.test.mjs`, `tests/test_xyz_plan.py`, `tests/test_studio_infotext.py`, `tests/test_studio_infotext_read.py`

**Interfaces:**
- Consumes: `without_camera`, `camera_runs`, `camera_infotext`
- Produces: 상수 `CAMERA_KEY = "Camera"`(studio_infotext.py)

- [ ] **Step 1: 테스트 작성**
  - JS `postRunState`: 현재 `camera.on true`, 기록에 `camera` 없음 → 결과 `camera.on === false`; 기록에 `camera` 있음 → 기록 값; `sameSeedState` 도 같음
  - Python XYZ: 카메라 켠 base 로 계획 → 굳힌 프롬프트엔 태그가 한 번, 칸 상태의 `camera.on` 은 False
  - infotext: 켬+Anima → `Camera: "x 0.25 y 0.3 …"`; 끔 또는 MOSS → 키 없음
  - infotext 읽기: 결과 settings 의 `camera.on` 은 False
- [ ] **Step 2: 실패 확인**
- [ ] **Step 3: 구현** — `postRunState` 의 병합에 `camera: { ...current.camera, on: false }` 를 `...generation` **앞**에; `xyz_plan.py` 에서 `without_pair_words(base)` 다음 줄 `base = without_camera(base)`; infotext 는 `camera_runs` 일 때만 키 추가(값은 `_quote` 가 감쌈); 읽기는 settings 에 `"camera": {"on": False}`
- [ ] **Step 4: 통과 확인** — 해당 테스트 + `run_tests.py --quick`

### Task 5: 입체 위젯 `camera_widget.js`

**Files:**
- Create: `P/web/ai_studio/camera_widget.js`
- Modify: `P/js_tests/fake_dom.mjs`(`document.createElementNS`, 요소의 `setPointerCapture`/`releasePointerCapture`/`getBoundingClientRect`)
- Test: `P/js_tests/camera_widget.test.mjs`

**Interfaces:**
- Produces: `cameraWidget({ camera, onChange, memory }) -> { element, update(camera) }`
  - `onChange(patch, done)` — 드래그 중 `done=false`(다시 그리지 않음), 손 뗄 때·휠 한 번 `done=true`
  - `memory.view = { yaw, pitch }` 를 보는 방향으로 쓰고 바꿈(저장 안 함), `memory` 가 없으면 기본 yaw −0.6, pitch 0.42
  - 투영·크기는 시안(`Main.dc.html`) 과 같게: 반지름 `0.75 + (1 − distance) × 0.55`, 높이 중심 0.55, 화면 배율 66

- [ ] **Step 1: 테스트 작성** — 왼쪽 드래그 dx=+160 → `onChange({azimuth: +1 만큼 돈 값(−1..1 로 감음)}, false)` 후 pointerup 에 `done=true`; dy=−120 → elevation +1(자름); 휠 deltaY −100 → distance +0.12, 이벤트 `defaultPrevented`·`stopped`; Shift+휠 → roll; 오른쪽 드래그 → `onChange` 안 부르고 `memory.view` 만 바뀜; pointerdown 도 `stopped`; `update({...azimuth: 1})` 뒤 정면 화살표·얼굴은 그대로, 카메라 점 위치가 바뀜; 캐릭터 정면 표시 요소(`data-part="front-arrow"`, `data-part="face"`)가 있음
- [ ] **Step 2: 실패 확인**
- [ ] **Step 3: 구현** — SVG 는 `createElementNS`. 그릴 것: 바닥 원, 카메라 궤도(점선), 높이 호, 캐릭터(몸·머리), **정면 표시**(+z 쪽 바닥 큰 화살표 + "정면" 글, 얼굴 눈·코가 +z 쪽, 가슴 표시) — 보는 방향에서 캐릭터 뒤가 보이면 얼굴 대신 뒤통수 색, 카메라(롤만큼 기울임)와 캐릭터까지 점선, 왼쪽 위 읽음 글("방위 45° 높이 27° 클로즈업"), "시점 초기화" 버튼, 아래 조작 안내 한 줄. 포인터·휠은 `stopPropagation`, 휠은 `addEventListener("wheel", …, { passive: false })` + `preventDefault`. 드래그 감도 dx/160·dy/120, 휠 0.0012(롤 0.001).
- [ ] **Step 4: 통과 확인** — `node --test js_tests/camera_widget.test.mjs`

### Task 6: 카드 `camera_view.js` + 패널 연결 + CSS

**Files:**
- Create: `P/web/ai_studio/camera_view.js`, `P/js_tests/camera_view.test.mjs`
- Modify: `P/web/ai_studio/panel_view.js`(`extensions` :602 의 `leading` 을 `[renderReference(...), renderCamera(...)]` 로, `getState` :203 에 막힘·LoRA 없음 처리), `P/web/ai_studio/studio.css`(`/* 카메라 */` 블록, `ais-cam-*`)

**Interfaces:**
- Consumes: Task 2 `cameraTags`·`withCamera`·`CAMERA_DEFAULT`, Task 5 `cameraWidget`, `ext_view.js` `extLine`·`section` 방식, `lora_rows.js` `rowFace`, `studio_dom.js` `h`·`pill`·`numberBox`
- Produces: `renderCamera(state, view)`, `cameraBlock(family) -> string`(Anima 아니면 `"불가: MOSS·Krea2 에서는 카메라 카드를 못 씀"` 식 이유, 맞으면 `""`), `CAMERA_PRESETS`(정면 0,0,0 · 왼쪽 0.5,0,0 · 오른쪽 −0.5,0,0 · 뒤 1,0,0 · 위에서 0,0.5,0 · 아래에서 0,−0.5,0 · 클로즈업 0,0,0.5 · 전신 0,0,−0.45; 고르면 roll 0)
  - `view` = `{ set, family, memory, rerender, loras, refreshLoras, loraBase, loraCrossAttn }`

- [ ] **Step 1: 테스트 작성** (`ext_view.test.mjs` 의 단일 카드 방식)
  - 켜기 pill → `camera.on true`, 카드 펼침; 처음 켤 때 `lora.name` 이 비어 있고 목록에 `.../anima_npu_lora_bsk_co-00001160.safetensors` 가 있으면 `name = "anima_npu_lora_bsk_co-00001160"`
  - 프리셋 "왼쪽" → `azimuth 0.5, elevation 0, distance 0, roll 0`
  - X 숫자 칸 `3` → 1 로 자름; 슬라이더 input 은 다시 그리지 않고(`set` 두 번째 인자 false) 미리보기 글이 바뀜
  - 가중치 섹션 접힘/펼침(`camera/weights`), "가중치 없이" → `weights false`
  - LoRA 스위치 끔 → 미리보기 최종 프롬프트에 `<lora:` 없음, 태그는 있음
  - 목록에 파일 없음 → "없음" 표시
  - `view.loraBase > 0` 또는 교차 어텐션 제외가 켜짐 → 안내 글 "카메라 LoRA 도 늦게/약하게 걸려요"
  - `family "moss"` → pill 비활성 + 이유
  - PanelView 전체: 확장기능 `leading` 에 레퍼런스 다음 카메라 카드, `.ais-scroll` 최상위 묶음 수 그대로(4), 카드 접힘 상태에선 `createElementNS` 안 부름; `getState()` 가 MOSS 면 `camera.on false`, 목록이 받아졌는데 파일이 없으면 `camera.lora.on false`
- [ ] **Step 2: 실패 확인**
- [ ] **Step 3: 구현** — 시안 순서: 위젯 → 프리셋 → X/Y/Z/롤(슬라이더+`numberBox`, 옆에 "왼쪽에서 45°"·"위에서 27°"·"클로즈업"·"더치 앵글" 설명) → 가중치(접힘) → LoRA 줄(파일 선택: `bsk`·`camera` 든 파일 위로, 강도 `numberBox` −10..10 step 0.05, pill, 찾음/없음) → 태그 미리보기 + 넣는 곳 앞/뒤 + 최종 프롬프트 한 줄(`withCamera` 로 만든 것). 슬라이더·숫자 칸·위젯 드래그는 `set(fn)` + 제자리 갱신, 스위치·프리셋·섹션은 `set(fn, true)`.
- [ ] **Step 4: 통과 확인** — `node --test js_tests/*.test.mjs` 전부

### Task 7: 버전·문서·검증·설치

**Files:**
- Modify: `core/comfy_node_pack.py`(1.27.0 주석+`PACK_VERSION`), `P/__init__.py`, `P/README.md`(`## 1.27.0 changes`: 카드 구성, 태그 규칙은 bsk 카메라 LoRA 형식에 맞춰 새로 구현했다는 것, LoRA 스위치, 정면 표시, Anima 만·3.8B 는 태그만, 다시 뽑기 때 꺼짐, `Camera` infotext), `tests/test_comfy_node_pack.py`(1.27.0 릴리스 테스트 + 버전 고정 줄), `tests/test_comfy_dora_infer_mode.py`·`tests/test_comfy_moss_spectrum.py`(버전 고정 줄)

- [ ] **Step 1: 버전·README·릴리스 테스트**(README 문구 키: `` `camera_plan.js` ``, `` `studio_camera.py` ``, `` `Camera` ``)
- [ ] **Step 2: 예제 워크플로** — `venv\Scripts\python.exe tools/build_anima_studio_workflow.py` 실행 뒤 diff 가 없거나 패널 기본값만 바뀌었는지 확인
- [ ] **Step 3: 전체 검증** — `venv\Scripts\python.exe run_tests.py` OK, `node --test js_tests/*.test.mjs` OK
- [ ] **Step 4: 설치** — ComfyUI 8188 확인 → 켜져 있으면 설치본 백업 + 바뀐 파일만 복사 + 소유 표시 갱신(꺼져 있으면 `install_bundled_node_pack`), 재시작은 사용자에게
