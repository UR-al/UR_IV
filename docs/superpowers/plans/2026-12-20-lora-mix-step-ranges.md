# LoRA Mix 스텝 구간 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** LoRA Mix 카드에서 LoRA 마다 메인 샘플러의 스텝 구간을 정해 한 번의 샘플링에서 순차 적용한다.
**Architecture:** 스택 노드가 LoRA 별 패치 위치와 구간 계획을 model_options 에 남기고, 메인 샘플러가 Base 먼저의 "잘라 이어 돌리기"를 N 구간으로 돌린다.
**Tech Stack:** Python(unittest, venv), 순수 ES 모듈 + node:test, golden JSON.
**Spec:** docs/superpowers/specs/2026-12-20-lora-mix-step-ranges-design.md

## Global Constraints
- 기본 꺼짐: `steps_on` false 또는 구간 없음이면 1.29.0 과 그래프·결과가 같다.
- Python ↔ JS 쌍은 golden 으로 묶는다. GPL/AGPL 코드 복사 금지. 커밋·푸시는 사용자 요청 때만.
- Python 은 `venv\Scripts\python.exe`. torch 는 모듈 최상위 import 금지.

## Review Focus
- 교차 어텐션 제외와 같이 켰을 때 사라진 키의 위치를 건드리지 않는가.
- DoRA 순서 무관 묶음 안의 구성원을 빼거나 곱한 뒤에도 묶음 규칙(2개 이상 + DoRA 포함)이 지켜지는가.
- 스텝 환산에서 0스텝이 되는 구간·LoRA 가 조용히 사라질 때 로그가 남는가.
- Base 먼저 100 %·마스크 latent·구간이 한 개로 합쳐지는 경우 기존 경로와 같은가.
- 같은 이름 LoRA 가 프롬프트 태그와 목록에 함께 있을 때(카드가 건너뜀) 구간이 잘못 붙지 않는가.

## Tasks
1. 순수 계획: `studio_lora_steps.py` — `parse_steps(text) -> (a,b)|None`, `tag_steps(tag)`, `step_cut(percent, steps)`,
   `percent_segments(ranges)`, `plan_step_segments(tags, norm, limit, fit) -> list[StepSegment(start,end,strengths)]`.
   Test: tests/test_studio_lora_steps.py.
2. 상태·태그 쌍: `normalize_lora_mix`(steps_on, steps), `effective_mix_steps`, `effective_prompt` 의 `:st=a-b`;
   JS `normalizeLoraMix`·`effectiveMixSteps`·studio_logic.js 태그; golden default_state·effective_prompt 사례.
3. `dora_infer_mode.edit_positions(patches, drop, scale)`; Test: tests/test_dora_infer_mode.py 에 추가.
4. 스택: `MixPlan.uncapped`, span 기록, `model_options[LORA_STEPS_KEY]`, infotext·로그. Test: tests/test_lora_stack.py.
5. 샘플러: `phase_sampler_functions`, `planned_phases`, `phased_lora_sample`, generation.py 연결·거절 문구.
   Test: tests/test_studio_adherence.py.
6. 카드 UI: `loraMixSegments`, 스텝 줄·띠·구간별 줄, CSS; golden `lora_mix_segments`; js_tests/lora_mix_*.test.mjs.
7. X/Y/Z 축 `lora_mix_steps`. Test: tests/test_xyz_capabilities.py·test_xyz_routed.py 축 목록, 새 사례.
8. 버전 1.30.0, README, 예제 워크플로 재생성, 전체 테스트, 설치본 복사.
