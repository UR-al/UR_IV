# LoRA Mix 스텝 구간 (팩 1.30.0) — 설계

승인된 화면 시안: https://claude.ai/artifact/7B8JwviJbLUjjoywQcj7DC (2026-12-20 사용자 승인 "이대로 구현").

## 왜
성격이 다른 LoRA(해칭 많은 2D · 부드러운 2D · flat · 반실사)를 한 번의 샘플링에서 역할별로 쓰고 싶다. 인페인트 없이
"얼굴형 LoRA 는 앞쪽 스텝만, 피부 LoRA 는 뒤쪽 스텝만"을 LoRA Mix 카드에서 정한다.

## 목표 / 하지 않는 것
- 목표: LoRA Mix 카드에서 LoRA 마다 메인 샘플러의 스텝 구간(시작 %~끝 %)을 정한다. 기본은 꺼짐이고 끄면 1.29.0 과 같은 결과.
- 하지 않는 것: Hires·SAM3·후처리·인페인트 패스 안에서의 구간 나누기(그 패스들은 끝 100 % 까지 가는 LoRA 구성
  하나로 샘플링한다; 아래 "뒤 패스"), routed 파일의 구간, 텍스트 인코더 쪽 구간(인코딩은 한 번뿐이다), 앱 쪽 LoRA Mix·X/Y/Z.

## 접근 (고른 것)
"Base 먼저"가 이미 쓰는 방식(샘플러 함수를 잘라 ComfyUI 샘플링을 모델만 바꿔 이어 돌림)을 N 구간으로 넓힌다.
- 다른 안 1: ComfyUI hook 키프레임 — DoRA 순서 무관 합산·블록 역할·LoRA control 과 따로 놀아 버렸다.
- 다른 안 2: 구간마다 LoRA 를 다시 로드 — DoRA 모드 노드가 스택 뒤에 있어 구간 모델이 그 변환을 못 받는다.

## 동작
- 상태: `lora_mix.steps_on`(bool, 기본 false), `lora_mix.steps`({LoRA 이름: [시작, 끝]}, 0~100 정수).
- 적용 조건: 카드 켬 + 스텝 구간 켬 + 구간이 0~100 이 아님. mix 묶음과는 무관하다(묶음에서 뺀 LoRA 도 구간을
  받는다; 구현 중 바꾼 결정). 끝 ≤ 시작이면 그 LoRA 는 적용하지 않는다(태그를 내지 않음, 카드에 빨간 테두리).
- 태그: `<lora:이름:세기:mix=style:blk=face:st=0-40>`. 손으로 쓴 태그도 `st=` 를 받는다(묶음 밖이어도 됨).
- 스텝 환산: 경계 스텝 = floor(스텝 수 × % / 100 + 0.5). 구간 [a, b] 의 LoRA 는 스텝 cut(a)+1 … cut(b) 에 켜진다.
- 상한: 구간마다 그 구간에 켜진 묶음 구성원만으로 다시 계산한다(`mix_norm`·`mix_limit`·`mix_fit` 그대로).
  크기 맞춤(||ΔW||)·강조는 전 구간 공통으로 한 번만 계산한다.
- Base 먼저와 겹치면 Base 먼저가 우선한다(그 스텝들은 LoRA 없음).
- 뒤 패스(구현 중 바꾼 결정): `AIStudioLoraControl` 이 내보내는 MODEL 은 끝 구간의 구성이다. 그래서 Hires·SAM3·
  후처리·인페인트는 끝까지 가는 LoRA 로 샘플링한다(앞쪽에서 끝난 얼굴형 LoRA 가 Hires 에서 되살아나지 않게).
  LoRA 제어 노드가 없는 그래프는 메인 샘플러가 계획을 직접 풀고, 뒤 패스는 모든 LoRA 를 쓴다(카드가 알린다).
  스튜디오는 `st=` 태그가 있으면 LoRA 제어 노드를 bypass 하지 않는다.
- 텍스트 인코더 쪽은 모든 LoRA 가 전체 세기로 한 번만 들어간다.
- 마스크 든 latent, SPEED·Spectrum, 자를 수 없는 샘플러: Base 먼저와 같은 규칙(마스크 = 구간 없이 전체, 나머지 = 거절).
- routed 파일: 구간을 받지 않는다(`st=` 는 경고 후 무시). mix 그룹에 든 routed 파일은 구간별 상한에서 크기는 세되
  세기는 처음(전체 기준) 값을 유지한다 — 다른 LoRA 가 빠진 구간에서도 올라가지 않고, 상한을 넘지도 않는다.
- 스택 뒤에 덧붙은 패치(다른 LoRA 노드 등)는 모든 구간에 그대로 남는다. 스택 뒤에서 목록이 줄어들었으면
  구간을 적용하지 않고 오류로 알린다. `AIStudioRoutedLora` 가 목록 앞에 넣는 패치는 기록된 위치를 함께 옮긴다
  (`shift_step_plan`). 그 밖의 노드가 앞에 끼워 넣는 경우는 알아채지 못한다.
- 최종 리뷰에서 정한 것: 패치 구성이 같은 이웃 구간은 한 번에 돈다(같은지는 내용으로 비교). 끝 구간과 구성이 같은
  구간은 MODEL 을 그대로 쓴다. 마스크 든 latent 에 풀지 않은 계획이 오면 끝 구성으로 풀어 전체를 돈다. 스택을 두 개
  이으면 계획을 합친다. 요청 스텝 수와 다른 수를 만드는 스케줄러는 실행 전에 거절한다. SPEED(예전 방식)에서
  한 구간이 모든 스텝을 가지면 그 구간의 MODEL 로 돈다.
- 블록 역할 `hatch_late` (2026-12-20 에 설치본에서 저장소로 옮긴 다른 작업; 앞 47 % 에서 그 LoRA 를 빼는 Base 먼저식
  분리)와 스텝 구간은 같은 실행을 서로 다른 장치로 자른다. 둘을 한 MODEL 에 같이 두지 않는다: 스택이 로드 전에
  거절하고(이어진 두 스택 포함), 카드가 경고하고, X/Y/Z 계획이 칸을 만들기 전에 거절한다. 대신 쓸 것은
  `hatch_attn` + `st=47-100` (같은 블록 비율, 같은 경계 스텝). `hatch_late` 만 쓰는 실행은 옮겨 온 동작 그대로다.
- X/Y/Z: LoRA 축이 목록 LoRA 의 태그 이름을 바꿔도 그 칸의 구간·그룹·비중은 원래 목록 LoRA 의 것을 따른다.
  카드 구간이 비어 빠진 LoRA 는 어느 LoRA Mix 축에서든 카드를 끄는 칸에서 되살아난다. 스텝 구간 축은 카드에 저장된
  구간을 기본값으로 쓰고(카드가 꺼져 있어도), "켜기" 축이 끄는 칸은 축 순서와 상관없이 꺼진 채다.

## 구조
- `studio_lora_steps.py`(새, 순수): `st=` 읽기, 구간 자르기, 구간별 세기 계획.
- `studio_lora_tags.py`: `STEPS_OPTION`. `studio_lora_mix.py`: `MixPlan.uncapped`(상한 전 태그).
- `AIStudioLoraStack`: LoRA 마다 패치 위치(span)를 적고, 구간 계획을 `model_options["ai_studio_lora_steps"]` 에 남긴다.
- `studio_lora_phases.py`(새): 계획 기록(`with_step_plan`), 구간별 패치 목록(`resolve_lora_steps`),
  (모델, 끝 스텝) 목록(`lora_step_phases`; Base 먼저도 같은 기록에 실린다).
- `dora_infer_mode.regroup_edited`: 평평한 위치 기준으로 항목을 빼거나 세기를 곱한다(순서 무관 묶음 유지).
- `studio_adherence_nodes`: `AIStudioLoraControl` 이 계획을 푼다, `phased_lora_sample`(구간마다 샘플링 한 번).
- `generation._common_sample`: `lora_step_phases` + `phased_lora_sample`.
- 카드: `lora_mix_plan.js`(정규화·`effectiveMixSteps`·`loraMixSegments`), `lora_mix_view.js`(스텝 줄·띠·구간별 줄), CSS.
- X/Y/Z: `[LoRA Mix] 스텝 구간` 축(`lora_mix_steps`; 스튜디오 전용), 구운 태그의 `st=` 를 칸마다 다시 맞춘다.
- golden: `effective_prompt` 사례 + `lora_mix_segments`(JS 미리보기 ↔ Python 계획 숫자).

## 만드는 사람에게 맡긴 것
로그 문구, infotext 의 구간 표기, CSS 수치.
