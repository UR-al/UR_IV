# 스튜디오 Routed LoRA 카드 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 패널 확장기능 맨 위(카메라 다음)에 "Routed LoRA" 카드를 더해, routed 파일 여러 개를 넣고 작가를 켜고 끄며 세기·공통 세기·상한을 정하게 한다. 카드를 끄면 지금과 똑같이 돈다.

**Architecture:** 카드 값 → JS·Python 쌍둥이 계산(`routed_plan.js` ↔ `studio_routed.py`, golden 으로 묶음)이 최종 계수를 정해 `<lora:파일:S:rc=1:sh=a:mf=m:eK=c…>` 태그로 실행 프롬프트에 싣는다. `AIStudioLoraStack` 은 `rc=1` 태그를 다시 계산하지 않고 그대로 적용한다(새 `apply_card`). 화면은 카메라 카드처럼 손으로 쓴 앞쪽 카드(`routed_view.js`), 파일 메타는 새 라우트 `/loras/routed`.

**Tech Stack:** Python 3(팩, 표준 unittest, venv), 브라우저 ES 모듈(node:test + `js_tests/fake_dom.mjs`), ComfyUI.

**Spec:** `docs/superpowers/specs/2026-12-12-studio-routed-card-design.md`

## Global Constraints

- 카드 기본 꺼짐; 꺼져 있으면 실행 프롬프트·infotext·결과가 지금과 글자 하나까지 같다(golden "카드 끔" 사례로 고정).
- 작가 세기·파일 세기·공통 수동 값 범위 0~2, 파일은 최대 8개. 숫자 표기는 Python `f"{v:g}"` = JS `formatG`.
- 상한: 카드 `cap` = `"auto"`(파일 안 L2 ≤ 1, 파일끼리 (S·a) L2 ≤ 1) 또는 `"off"`(둘 다 건너뜀).
- 공통 배율 a: `shared:"auto"` → `routed_lokr_weights.resolve_weights(shared_mode="auto")`, 숫자 → `shared_mode="manual"`.
- 같은 런 = 이름 끝 `-\d{6}` 을 뗀 문자열. 카드에 켜진 런의 LoRA 줄·직접 쓴 `<lora:…>` 는 실행 프롬프트에서 빠진다(줄은 그대로 둠).
- `strip_trigger:false`(묶은 파일) 켠 작가 트리거는 실행 프롬프트 맨 앞에 `, ` 로 이어 넣고, 다른 파일이 지우지 않는다.
- 패널엔 추가만(다른 카드 배치·접힘 불변). 큰 파일엔 연결 몇 줄만. 파일은 BOM 없는 UTF-8.
- Python 테스트는 `venv\Scripts\python.exe` 만(시스템 python 금지). JS 팩 테스트는 `cd frontend && npm run test:pack`.
- **커밋·푸시는 사용자가 요청할 때만** — 각 Task 끝의 "커밋" 단계는 "변경 목록 확인"으로 대신한다.
- `web/ai_studio/studio_logic.js`·`js_tests/studio_logic.test.mjs` 의 다른 세션 미커밋 변경(`vae_prefer`)을 덮어쓰지 않는다.
- GPU 를 쓰는 확인(ComfyUI 생성)은 사용자에게 묻고 VRAM 양을 밝힌 뒤에만.

## Review Focus

1. 카드에 저장된 파일 메타(트리거 순서)가 실제 파일과 다를 때(파일을 다시 학습·바꿈) — 카드는 다시 그릴 때 라우트로 메타를 새로 받아 작가 설정을 트리거 이름으로 옮기고, 백엔드는 `eK` 가 전문가 수를 넘으면 오류. Task 4·6 테스트.
2. 카드 켜짐 + 사용자가 프롬프트에 그 파일 트리거를 직접 씀 — 선택은 카드, 학습기 파일 트리거 글자는 지워짐(묶은 파일이 쓰는 건 남김). Task 3 테스트.
3. 카드에 든 파일이 디스크에서 사라짐 — 그 파일만 꺼진 채 실행, 다른 파일은 그대로, 오류 없음. Task 6 테스트.
4. 작가 전부 끔 + 공통 수동 0 → 그 파일은 태그를 안 만든다(아무것도 안 걸림). Task 1 테스트.
5. 예전 상태에 부모와 그 append 파일이 같이 들어 있음 → 계산은 append 파일만 적용(부모 건너뜀), 형제 append 둘이면 뒤 파일 공통 0. Task 1 테스트.

---

### Task 1: Python 계산 모듈 `studio_routed.py`

**Files:**
- Create: `comfy_custom_nodes/ai_studio_forge_parity/studio_routed.py`
- Test: `tests/test_studio_routed.py`

**Interfaces:**
- Consumes: `routed_lokr_weights.resolve_weights(weights, *, matched, norm_mode, norm_limit, shared_mode, shared_strength) -> Resolved(coefs, shared, magnitude_factor, capped, off)`.
- Produces (Task 2·3·5 가 씀):
  - `ROUTED_DEFAULT = {"on": False, "cap": "auto", "files": []}`, `MAX_FILES = 8`
  - `run_of(name: str) -> str`
  - `normalize_routed(raw) -> dict` — 파일 = `{"on": bool=True, "name": str, "strength": float∈[0,2]=1, "shared": "auto" | float∈[0,2], "artists": {trigger: float∈(0,2]}, "meta": {"triggers": [str], "labels": [str], "strip_trigger": bool=True, "run": str, "parents": [str]}}`; 모르는 키·0 이하 세기·`meta.triggers` 에 없는 작가 키는 버림, 9번째부터 버림.
  - `@dataclass(frozen=True) class FilePlan: name: str; run: str; strength: float; shared: float; magnitude_factor: float; coefs: tuple[tuple[int, float], ...]; labels: tuple[str, ...]; triggers: tuple[str, ...]; strip_trigger: bool; note: str`
  - `routed_plan(routed: dict, unet: str) -> list[FilePlan]` — 카드 꺼짐·Anima 아님이면 `[]`.
  - `routed_lora_tag(plan: FilePlan) -> str`
  - `packed_triggers(plans) -> list[str]` — `strip_trigger` false 파일의 켠 작가 트리거, 파일 순서·전문가 번호 순, 중복 제거.
  - `card_runs(plans) -> set[str]`
  - `routed_infotext(plans) -> str`
  - `without_routed(state: dict) -> dict` — `routed.on = False` 사본.
  - `parse_card_options(options: tuple[tuple[str, str], ...]) -> CardOptions | None`, `CardOptions(coefs: tuple[tuple[int, float], ...], shared: float, magnitude_factor: float)` — `rc` 가 `"1"` 이 아니면 None; `eK`·`sh`·`mf` 가 숫자가 아니거나 음수·비유한이면 `ValueError`.

- [ ] **Step 1: 실패하는 테스트 작성** (`tests/test_studio_routed.py`, 메타는 7명 트리거·라벨 픽스처)

```python
def test_one_artist_at_one_is_as_trained(self):
    plans = routed_plan(_card(files=[_file(artists={"@enaa97": 1.0})]), "anima-2.9b.safetensors")
    self.assertEqual(routed_lora_tag(plans[0]), "<lora:multi7-000015:1:rc=1:sh=1:mf=1:e0=1>")

def test_two_artists_capped_l2(self):          # spec 예: Ena 1 + oro9 0.5
    p = routed_plan(_card(files=[_file(artists={"@enaa97": 1.0, "@oro9": 0.5})]), ANIMA)[0]
    self.assertEqual([round(c, 3) for _e, c in p.coefs], [0.894, 0.447]); self.assertEqual(p.shared, 1.0)

def test_weak_artist_lowers_shared(self):      # Ena 0.3 → a 0.3
    self.assertAlmostEqual(routed_plan(_card(files=[_file(artists={"@enaa97": 0.3})]), ANIMA)[0].shared, 0.3)

def test_no_artist_is_shared_only(self):
    self.assertEqual(routed_lora_tag(routed_plan(_card(files=[_file(artists={})]), ANIMA)[0]),
                     "<lora:multi7-000015:1:rc=1:sh=1:mf=1>")

def test_cross_file_cap_uses_strength_times_shared(self):   # spec 결정 1 예
    plans = routed_plan(_card(files=[_file(artists={"@enaa97": 0.3}), _bj(artists={"@bjunbae": 1.0})]), ANIMA)
    self.assertAlmostEqual(plans[0].strength, 0.958, places=3); self.assertAlmostEqual(plans[1].strength, 0.958, places=3)

def test_cap_off_keeps_written(self):
    p = routed_plan(_card(cap="off", files=[_file(artists={"@enaa97": 1.5, "@oro9": 1.0})]), ANIMA)[0]
    self.assertEqual([c for _e, c in p.coefs], [1.5, 1.0])

def test_manual_shared_zero_and_no_artist_makes_no_tag(self):   # Review Focus 4
    self.assertEqual(routed_plan(_card(files=[_file(artists={}, shared=0.0)]), ANIMA), [])

def test_parent_and_child_apply_child_only(self):               # Review Focus 5
    plans = routed_plan(_card(files=[_file(), _child(parents=["multi7"])]), ANIMA)
    self.assertEqual([p.run for p in plans], ["multi7_bjunbae"])

def test_siblings_second_gets_shared_zero(self):
    plans = routed_plan(_card(files=[_child("a", parents=["multi7"]), _child("b", parents=["multi7"])]), ANIMA)
    self.assertEqual((plans[0].shared > 0, plans[1].shared), (True, 0.0)); self.assertIn("근사", plans[1].note)

def test_off_card_or_other_family_is_empty(self):
    self.assertEqual(routed_plan(_card(on=False), ANIMA), []); self.assertEqual(routed_plan(_card(), "moss.safetensors"), [])

def test_packed_triggers_and_runs(self):
    plans = routed_plan(_card(files=[_packed(artists={"@enaa97": 1.0, "@bjunbae": 0.5})]), ANIMA)
    self.assertEqual(packed_triggers(plans), ["@enaa97", "@bjunbae"])
    self.assertEqual(run_of("multi7_routed1210-000010"), "multi7_routed1210")

def test_normalize_drops_bad_values(self):
    n = normalize_routed({"on": 1, "cap": "x", "files": [{"name": "a", "strength": 9, "artists": {"@x": 1, "@enaa97": -1},
                                                           "meta": {"triggers": ["@enaa97"]}}] * 10})
    self.assertEqual((n["on"], n["cap"], len(n["files"]), n["files"][0]["strength"], n["files"][0]["artists"]),
                     (False, "auto", 8, 2.0, {}))

def test_parse_card_options(self):
    self.assertEqual(parse_card_options((("rc", "1"), ("sh", "0.5"), ("mf", "1"), ("e2", "0.25"))),
                     CardOptions(((2, 0.25),), 0.5, 1.0))
    self.assertIsNone(parse_card_options((("shared", "0.5"),)))
    with self.assertRaises(ValueError): parse_card_options((("rc", "1"), ("e1", "nan")))

def test_infotext_line(self):
    plans = routed_plan(_card(files=[_file(artists={"@enaa97": 1.0, "@oro9": 0.5})]), ANIMA)
    self.assertEqual(routed_infotext(plans), "multi7-000015: ena 0.894, oro9 0.447, shared 1")
```

- [ ] **Step 2: 실패 확인** — `venv\Scripts\python.exe -m unittest tests.test_studio_routed` → ImportError.
- [ ] **Step 3: 구현** — `routed_plan` 순서: (1) 켠 파일 중 `meta.triggers` 있는 것, 부모-자식 둘 다 있으면 부모(`run ∈ 자식.meta.parents`) 건너뜀; (2) 파일마다 `weights = [(meta.triggers.index(t), w) …]` 전문가 번호 순, `resolve_weights(weights, matched=bool(weights), norm_mode="l2" if cap=="auto" else "off", norm_limit=1, shared_mode, shared_strength)`, `off` 면 건너뜀; (3) 형제(같은 부모를 공유) 중 두 번째부터 `shared=0`·note `"공통이 두 번 걸리지 않게 공통 0 (근사)"`; (4) cap auto 이고 `sqrt(Σ (S·a)²) > 1` 이면 모든 S 에 `1/합`. 태그 = `<lora:{name}:{S:g}:rc=1:sh={a:g}:mf={mf:g}` + `:e{k}={c:g}`(번호 순) + `>`. infotext = 파일마다 `"{name}: " + ", ".join(f"{label} {c:.3g}") + f", shared {a:.3g}"` 를 `" | "` 로 잇고, note 가 있으면 `" ({note})"`.
- [ ] **Step 4: 통과 확인** — 같은 명령 → OK.
- [ ] **Step 5: 변경 목록 확인**(커밋은 사용자 요청 때).

### Task 2: 패널 상태·실행 프롬프트·infotext·XYZ (Python)

**Files:**
- Modify: `comfy_custom_nodes/ai_studio_forge_parity/studio_state.py` (DEFAULT_STATE 119-120 옆, `normalize_state` 378 옆, `effective_prompt` 476-489)
- Modify: `comfy_custom_nodes/ai_studio_forge_parity/studio_infotext.py:213, 273` (키 `ROUTED_KEY = "Routed"`)
- Modify: `comfy_custom_nodes/ai_studio_forge_parity/studio_infotext_read.py:138-140` (`settings["routed"] = {"on": False}`)
- Modify: `comfy_custom_nodes/ai_studio_forge_parity/xyz_plan.py:471` (`base = without_routed(base)`)
- Test: `tests/test_studio_routed.py`(추가), `tests/test_studio_infotext.py`, `tests/test_studio_infotext_read.py`, `tests/test_xyz_plan.py`

**Interfaces:**
- Consumes: Task 1 의 `routed_plan`, `routed_lora_tag`, `packed_triggers`, `card_runs`, `run_of`, `routed_infotext`, `without_routed`, `normalize_routed`.
- Produces: `DEFAULT_STATE["routed"] == ROUTED_DEFAULT`; `effective_prompt(state)` 순서 = 기존(칸 → SnapRef → 카메라) → 카드 런의 직접 쓴 `<lora:…>` 제거 → 맨 앞 묶은 파일 트리거(이미 쉼표 토큰으로 있으면 빼고, 프롬프트가 있으면 `"트리거들, " + 프롬프트`) → LoRA 줄 태그(카드 런 제외) → 카메라 LoRA → 카드 태그(계획 순).

- [ ] **Step 1: 실패하는 테스트** — `effective_prompt` 사례: (a) 카드 끔이면 기존 기대값 그대로; (b) 카드 Ena 1 + LoRA 줄 `multi7-000010` → 줄 태그 없이 `"1girl <lora:multi7-000015:1:rc=1:sh=1:mf=1:e0=1>"`; (c) 프롬프트에 직접 쓴 `<lora:multi7-000012:1>` 이 빠짐; (d) 묶은 파일 `@enaa97` → `"@enaa97, 1girl <lora:packed:1:rc=1:sh=1:mf=1:e0=1>"`, 프롬프트에 이미 `@enaa97` 이 있으면 앞에 또 안 붙음. infotext: 카드가 돌면 `Routed: multi7-000015: ena 1, shared 1`, 안 돌면 키 없음. infotext 되읽기 → `settings["routed"] == {"on": False}`. xyz: 칸 프롬프트에 카드 태그가 한 번만.
- [ ] **Step 2: 실패 확인** — `venv\Scripts\python.exe -m unittest tests.test_studio_routed tests.test_studio_infotext tests.test_studio_infotext_read tests.test_xyz_plan`.
- [ ] **Step 3: 구현** — 위 Interfaces 순서 그대로; 직접 쓴 태그 제거는 `_LORA_TAG` 와 같은 꼴의 정규식으로 이름을 읽어 `run_of(이름) in card_runs` 인 태그를 지우고 겹 공백을 하나로.
- [ ] **Step 4: 통과 확인** — 같은 명령 OK, 그리고 `venv\Scripts\python.exe run_tests.py --quick` OK(기존 golden 은 Task 5 에서 고침 — 여기서 `test_default_state_matches` 만 실패하면 Task 5 로 넘김을 메모).
- [ ] **Step 5: 변경 목록 확인.**

### Task 3: 백엔드 카드 적용 경로

**Files:**
- Modify: `comfy_custom_nodes/ai_studio_forge_parity/routed_lokr_nodes.py` (`load_routed:136`, `RoutedLokrFiles.load:170`, 새 `apply_card`)
- Modify: `comfy_custom_nodes/ai_studio_forge_parity/studio_nodes.py:112-136, 189-200` (`_apply_routed`, `apply`)
- Test: `tests/test_routed_lokr.py`

**Interfaces:**
- Consumes: Task 1 `parse_card_options`, `CardOptions`; 기존 `apply_routed(model, tensors, spec, weights, strength, metadata=None, *, first, shared_scale, magnitude)`.
- Produces:
  - `load_routed(path, *, register_triggers: bool = True)`, `RoutedLokrFiles.load(path, register_triggers=True)` — False 면 `_SEEN_TRIGGERS` 에 안 넣음.
  - `apply_card(model, path, text, strength, card: CardOptions, *, keep: frozenset = frozenset(), files=None) -> RoutedResult` — 전문가 번호가 `spec.num_experts` 이상이면 `RoutedLokrError`; `apply_routed(model, tensors, spec, card.coefs, strength, metadata, first=False, shared_scale=card.shared, magnitude=(card.shared, card.magnitude_factor))`; `text` 는 `spec.strip_trigger` 이면 `keep` 에 없는 그 파일 트리거만 지움; 옛 규칙 안내 로그 안 찍음; `register_triggers=False` 로 읽음.
  - 스택 `apply`: routed 태그 전부를 먼저 보고 `keep` = 묶은 파일(`strip_trigger` false) `rc` 태그의 `eK` 트리거 합집합; `rc` 태그는 `apply_card`, 아니면 지금 경로; 네거티브도 `rc` 파일은 `keep` 빼고 지움.

- [ ] **Step 1: 실패하는 테스트** — `StackRoutingTests` 처럼 `apply_card` 를 가짜로 바꾸고: (a) `<lora:routed:1:rc=1:sh=1:mf=1:e1=1> otera_ka, 1boy` → `apply_card` 가 `CardOptions(((1, 1.0),), 1.0, 1.0)` 로 불리고 프롬프트 트리거(otera_ka)는 선택에 안 쓰이며 positive 는 `"1boy"`; (b) 같은 프롬프트에 `rc` 없는 태그 → 기존 `route_and_apply` 호출 그대로(기존 테스트 전부 통과); (c) 묶은 파일(strip false) `rc` 태그 e0 + 학습기 파일 `rc` 태그가 같은 트리거를 가짐 → 그 트리거는 positive·negative 에 남음; (d) `apply_card` 실제 함수: `e9` 가 4명 파일에서 `RoutedLokrError`; `rc` 경로는 `_SEEN_TRIGGERS` 를 안 채움(`load_routed` 가짜 comfy.utils 로).
- [ ] **Step 2: 실패 확인** — `venv\Scripts\python.exe -m unittest tests.test_routed_lokr`.
- [ ] **Step 3: 구현** — Interfaces 대로. `_note_stack_routing_once` 는 `rc` 없는 경로에서만.
- [ ] **Step 4: 통과 확인** — 같은 명령 OK.
- [ ] **Step 5: 변경 목록 확인.**

### Task 4: 파일 메타 라우트 `/loras/routed`

**Files:**
- Modify: `comfy_custom_nodes/ai_studio_forge_parity/lora_routes.py` (새 `handle_routed`, `register_lora_handlers:470`)
- Modify: `comfy_custom_nodes/ai_studio_forge_parity/web/ai_studio/lora_api.js:31-36` (`routed: (name) => route(\`/loras/routed?name=${encodeURIComponent(name)}\`)`)
- Test: `tests/test_lora_routes.py`(있는 테스트 파일에 추가; 없으면 같은 이름으로 생성)

**Interfaces:**
- Produces: `GET /aistudio/studio/loras/routed?name=` → 200 `{"name", "run", "triggers", "labels", "axis", "strip_trigger", "separator", "num_experts", "parents"}` (`parents` = `ss_routed_parent` 의 `file`·`lineage[].file` 을 `run_of(stem)` 으로 바꾼 목록, 없으면 `[]`), 모르는 이름 404 `{"error"}`, routed 아님·깨진 표 422 `{"error"}`. 헤더만 읽음(`routed_spec`, `read_safetensors_metadata`).

- [ ] **Step 1: 실패하는 테스트** — 임시 폴더에 `_routed_file` 꼴 헤더 파일(7명·`ss_routed_parent` 있는 것·routed 아닌 것) → 응답 필드·상태 코드.
- [ ] **Step 2: 실패 확인** — `venv\Scripts\python.exe -m unittest tests.test_lora_routes`.
- [ ] **Step 3: 구현** — `handle_detail` 의 `_find`·`ctx.full_path` 재사용.
- [ ] **Step 4: 통과 확인.**
- [ ] **Step 5: 변경 목록 확인.**

### Task 5: JS 쌍둥이 `routed_plan.js` + 상태·실행 프롬프트 연결 + golden

**Files:**
- Create: `comfy_custom_nodes/ai_studio_forge_parity/web/ai_studio/routed_plan.js`
- Modify: `web/ai_studio/studio_logic.js` (DEFAULT_STATE 71-, `withDefaults:205` 옆 `else if (key === "routed") out.routed = normalizeRouted(value)`, `effectivePrompt:259-268`, `postRunState:845-858` 에 `routed = { ...current.routed, on: false }`)
- Modify: `js_tests/fixtures/studio_logic_golden.json` (`default_state.routed`, `effective_prompt` 카드 사례, 새 `routed_plan`·`routed_normalize` 배열)
- Test: `js_tests/routed_plan.test.mjs`(새), `js_tests/studio_logic.test.mjs`(golden 루프), `tests/test_studio_logic_golden.py`(새 `test_routed_cases`), `js_tests/run_controller.test.mjs`(같은 시드 두 번 안 들어감)

**Interfaces:**
- Consumes: Task 1 Python 이 기대값의 출처.
- Produces (Task 6 이 씀): `ROUTED_DEFAULT`, `runOf(name)`, `normalizeRouted(raw)`, `routedPlan(routed, unet) -> Array<{name, run, strength, shared, magnitudeFactor, coefs: [[e, c]], labels, triggers, stripTrigger, note}>`, `routedLoraTag(plan)`, `packedTriggers(plans)`, `cardRuns(plans)`, `routedSummary(plans)`(= Python `routed_infotext` 와 같은 글), `addRoutedFile(routed, name, meta) -> {routed, note}`(부모-자식 합치기: 새 파일 `parents` 에 기존 런이 있으면 그 칸을 새 파일로 바꾸고 작가를 트리거로 옮김, 기존 파일 `parents` 에 새 런이 있으면 안 넣고 note `"이미 포함된 파일이에요"`), `refreshMeta(file, meta)`(트리거 이름으로 작가 옮김), `fillFromRows(routed, rows, metas)`.
- `cap_weights`/`resolve_weights` 계산을 Python 과 같은 연산 순서로 옮긴다(가장 큰 가중치로 나눈 단위에서 노름 계산 포함).

- [ ] **Step 1: golden 기대값 만들기** — Task 1·2 Python 함수로 사례(Task 1 테스트 사례 전부 + 카드 끔 + 묶은 파일 + 같은 런 제거)를 계산해 fixture 에 넣는 일회용 스크립트를 scratch 에서 돌림(저장소에 스크립트는 남기지 않음).
- [ ] **Step 2: 실패 확인** — `cd frontend && npm run test:pack` → routed 사례 실패; `venv\Scripts\python.exe -m unittest tests.test_studio_logic_golden` → Python 쪽 통과.
- [ ] **Step 3: 구현** — Interfaces 대로, `effectivePrompt` 는 Task 2 Python 순서와 같게.
- [ ] **Step 4: 통과 확인** — 두 명령 모두 OK, `run_controller.test.mjs` 의 같은 시드·후처리 사례(카드 태그 한 번) OK.
- [ ] **Step 5: 변경 목록 확인**(다른 세션의 `vae_prefer` 줄이 그대로인지 `git diff` 로 확인).

### Task 6: 카드 화면 + 패널·LoRA 창 연결

**Files:**
- Create: `comfy_custom_nodes/ai_studio_forge_parity/web/ai_studio/routed_view.js`
- Modify: `web/ai_studio/panel_view.js:608-636`(leading 배열 카메라 뒤에 `renderRouted(s, {...})`), `:207-227 getState`(`if (routedBlock(this.family)) state.routed.on = false;` + 목록에 없는 파일 `on=false`), `web/ai_studio/studio.css`(카드 스타일)
- Modify: `web/ai_studio/lora_browser_detail.js:119-130`(routed 파일이면 버튼 "Routed 카드에 넣기", `on.routed(name)`), `web/ai_studio/lora_browser.js:307`(같은 전달), `web/ai_studio/studio_main.js:108-112`(`onRouted` = 메타 받아 `addRoutedFile` + 카드 켬)
- Test: `js_tests/routed_view.test.mjs`(새, `fake_dom.mjs`), `js_tests/lora_browser*.test.mjs`(버튼)

**Interfaces:**
- Consumes: Task 5 함수들, Task 4 `loraApi.routed(name)`.
- Produces: `renderRouted(state, view) -> Element`, `view = {set, family, memory, rerender, loras, fetchRouted(name) -> Promise<meta>, pickRouted(onPick), runState}`; `routedBlock(family) -> string`(Anima 아니면 이유 글).
- 화면 = 스펙 "화면" 스케치: 머리줄 `extLine` 켜기·▾, 파일 칸(켜기·이름+에폭·세기·✕), 작가 줄(켜기·라벨·트리거·세기), 파일 고급(공통 자동/수동 값), 카드 고급(넘치면 자동으로 줄이기/쓴 그대로), 안내 줄(프롬프트 트리거 무시·근사·이미 포함·파일 없음), 맨 아래 "실제 적용: " + `routedSummary(routedPlan(runState().routed, runState().unet))`.
- 카드를 처음 켤 때 비어 있으면 `fillFromRows`; 그릴 때 각 파일 `fetchRouted` 로 `refreshMeta`(한 번만, `memory` 에 기록).

- [ ] **Step 1: 실패하는 테스트** — 켜기, 파일 추가(가짜 `fetchRouted`)·빼기, 작가 켜기·세기 → state, 고급 두 개, 안내 줄 네 종류, 실제 적용 줄 글, 위치(카메라 카드 바로 뒤), 막힘(MOSS), getState 가 없는 파일을 끔(Review Focus 3), 메타 바뀜 → 작가 설정 트리거로 옮김(Review Focus 1), LoRA 창 routed 항목 버튼 글·콜백.
- [ ] **Step 2: 실패 확인** — `cd frontend && npm run test:pack`.
- [ ] **Step 3: 구현.**
- [ ] **Step 4: 통과 확인** — 같은 명령 OK.
- [ ] **Step 5: 변경 목록 확인.**

### Task 7: 워크플로 재생성·릴리스 1.28.0·전체 검증·배포

**Files:**
- Regenerate: `example_workflows/AI Studio Anima.json` — `venv\Scripts\python.exe tools\build_anima_studio_workflow.py`
- Modify: `comfy_custom_nodes/ai_studio_forge_parity/__init__.py:85`(`"1.28.0"`), `core/comfy_node_pack.py:150-157`(`# 1.28.0: …` 주석 — routed 카드·트리거 유지·DoRA 크기 하한 제거, `PACK_VERSION = "1.28.0"`), `README.md`("다음 버전 변경 (미커밋)" 절을 `## 1.28.0 changes` 로 바꾸고 카드 항목 추가), `tests/test_comfy_node_pack.py:247-268`(1.27.0 고정 단언을 1.28.0 으로, 새 `test_routed_card_release_is_1_28_0`)
- Test: 전체

- [ ] **Step 1: 워크플로 재생성 후** `venv\Scripts\python.exe -m unittest tests.test_studio_workflow_json` OK.
- [ ] **Step 2: 릴리스 파일 고침 후** `venv\Scripts\python.exe -m unittest tests.test_comfy_node_pack` OK.
- [ ] **Step 3: `/verify`** — venv `run_tests.py`(전체, `--with-torch`) OK, py_compile OK, `npm run test:pack` OK(프론트 `frontend/src` 는 안 건드림 → vitest·type-check·build 는 생략 사유를 적음).
- [ ] **Step 4: 사용자에게 배포 여쭘** — ComfyUI 가 켜져 있으면 설치본 백업 후 `core.comfy_node_pack.install_bundled_node_pack(r"C:\ComfyUI_windows_portable\ComfyUI\custom_nodes")` 로 제자리 복사, 재시작은 사용자. 꺼져 있으면 같은 함수만.
- [ ] **Step 5: 실제 확인(GPU, 사용자 허락 뒤)** — 같은 시드로 (1) 카드 끔 = 이전 그림, (2) 카드 Ena 1 = 옛 `@enaa97` 그림, (3) Ena 0.3 이 약해짐, (4) 파일 두 개. 결과 그림을 보여 줌.
- [ ] **Step 6: 변경 목록 정리해 사용자에게 보고**(커밋은 요청 때).
