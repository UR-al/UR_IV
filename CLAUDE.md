# UR_IV — Claude Code 작업 가이드

@AGENTS.md

공통 규칙(필수 규칙·구조·작업 방식·브리지·타입)은 위에서 불러오는 AGENTS.md 에만 적는다. 여기엔 Claude Code 전용만 둔다.

## 검증 / 배포
- `/verify` — venv 테스트(전체) + py_compile + (프론트 수정 시) vitest · node --test · type-check · 빌드. **커밋 안 함**.
  `.claude/commands/` 와 Codex 용 `.agents/skills/source-command-*` 는 로컬 전용 사본이라 둘을 같이 고친다.
- `/ship` — 지금은 Claude Code **내장 명령**이 돈다: 커밋·푸시하고 PR 이 없으면 열며, 병합될 때까지 최대 7일 지켜본다.
  사용자가 직접 칠 때만 돈다. 옛 저장소용(검증→빌드→커밋→푸시)은 `.claude/_hold/commands/ship.md` 에 보관돼 있고 돌지 않는다.
- 커밋 메시지 끝에 `Co-Authored-By: Claude ...` 트레일러.

## 테스트
- `.py` 를 고치면 PostToolUse 훅(`tools/hook_run_tests.py`)이 `--quick` 을 돌린다. 느린 모듈·torch 테스트는 고친 파일과
  직접 관련된 것만 더하므로, 커밋 전엔 전체를 따로 돌린다.
- `--quick` 이 torch 때문에 실패하면 stderr 끝의 '처음 import 한 곳'을 보고 그 import 를 함수 안으로 옮긴다.
- 소요 시간·테스트 수는 문서에 적지 않는다(금방 낡는다). 단일 출처는 `run_tests.py` 의 SLOW_MODULES 주석이고,
  다시 잴 땐 `venv\Scripts\python.exe run_tests.py --durations 15`.
