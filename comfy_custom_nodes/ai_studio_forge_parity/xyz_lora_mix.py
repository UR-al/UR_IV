"""X/Y/Z "[LoRA Mix] 비중" axis: sweep per-LoRA mix shares/ratios across grid columns.

Supported column formats:
1. Positional ratios (`:` or `/` separated, matching the enabled mixed LoRAs from top to bottom):
   - ``1:0, 1:0.5, 1:1, 0.5:1, 0:1`` (2 LoRAs)
   - ``1:1:0, 1:0.5:0.5, 0.5:1:1`` (3 LoRAs)
2. Named shares (`+` separated, matching LoRA name, file stem, or short name, case-insensitive):
   - ``ena:1.5+uyouu:0.5`` or ``ena=1.5+uyouu=0.5``
   - ``ena, ena+uyouu, uyouu`` (named without weight -> 1.0 for listed LoRAs, 0.0 for unlisted mixed LoRAs)
3. ``없음`` / ``none`` / ``0``: sets all mixed LoRAs to share 0.0 (base model without mixed LoRAs).

"[LoRA Mix] 스텝 구간" axis (pack 1.30.0): per-LoRA step ranges of the main sampler (``st=a-b``) per column, over
every enabled list LoRA (also one kept out of the cap):
   - ``all`` / ``전체`` / ``없음``: every LoRA the whole run
   - ``0-40``: every LoRA that range
   - ``0-100:0-100:60-100``: positional, the enabled LoRAs from top to bottom
   - ``묵밥=0-40+illus=60-100`` / ``#3=0-40``: named, the others keep the card's range

Pure Python (no ComfyUI / torch).
"""
from __future__ import annotations

import math
import re
from typing import Iterable

from .lora_block_roles import is_valid_block_role_token, sanitize_block_role
from .lora_index import parse_lora_path
from .studio_lora_tags import resolve_lora_name
from .studio_state import (
    LORA_MIX_SHARE_MAX,
    LORA_MIX_SHARE_MIN,
    effective_mix_block,
    effective_mix_group,
    effective_mix_share,
    effective_mix_steps,
    normalize_lora_mix,
)

AXIS_ID = "lora_mix_shares"
BLOCKS_AXIS_ID = "lora_mix_blocks"
_BLOCKS_PREFIX = "[LoRA Mix] 블록 역할·구간 탐색"
NONE_WORDS = frozenset({"없음", "none", "-"})
_PREFIX = "[LoRA Mix] 비중"
_POS_SPLIT_RE = re.compile(r"[:/]")
_PURE_RATIO_RE = re.compile(r"^\s*\d+(?:\.\d+)?(?:\s*[:/]\s*\d+(?:\.\d+)?)*\s*$")
STEPS_AXIS_ID = "lora_mix_steps"
_STEPS_PREFIX = "[LoRA Mix] 스텝 구간"
WHOLE_RUN = (0, 100)
_WHOLE_WORDS = NONE_WORDS | {"all", "전체"}
_STEP_RANGE_RE = re.compile(r"^\s*(\d{1,3})\s*[-~]\s*(\d{1,3})\s*$")


class LoraMixAxisError(ValueError):
    pass


def _short_stem(name: str) -> str:
    base = re.split(r"[\\/]", str(name or "").strip())[-1]
    return re.sub(r"\.(safetensors|ckpt|pt|pt2|pth|bin|sft|pkl)$", "", base, flags=re.IGNORECASE)


def _read_lora_files(loras) -> list[str]:
    if loras is None:
        return []
    try:
        items = loras() if callable(loras) else loras
        return [str(x) for x in items if x]
    except Exception:
        return []


def enrich_member_aliases(member: dict, full_entry: str = "") -> dict:
    """Attach folder/display aliases (``group_label``, ``group``, ``run_short``, ``e<epoch>``) for flexible lookup."""
    name = str(member.get("name") or "").strip()
    full = str(full_entry or "").strip()
    stem = str(member.get("stem") or _short_stem(full or name)).strip()
    parsed = parse_lora_path(full or name)
    group_label = str(parsed.get("group_label") or "").strip()
    group = str(parsed.get("group") or "").strip()
    run = str(parsed.get("run") or "").strip()
    run_short = str(parsed.get("run_short") or "").strip()
    epoch = parsed.get("epoch")
    epoch_tag = f"e{epoch}" if isinstance(epoch, int) else ""

    alias_exact = tuple(dict.fromkeys(
        s for s in (group_label, group, run, run_short, epoch_tag, full) if s
    ))
    alias_sub = tuple(dict.fromkeys(
        s for s in (stem, name, group_label, group, run_short) if s
    ))
    display = f"{group_label} ({stem})" if group_label and group_label.casefold() not in stem.casefold() else stem
    return {
        **member,
        "stem": stem,
        "full_entry": full,
        "group_label": group_label,
        "alias_exact": alias_exact,
        "alias_sub": alias_sub,
        "display": display,
    }


def mixed_members(state: dict, loras=None) -> list[dict]:
    """Ordered enabled list LoRAs participating in LoRA Mix when the axis runs (`lora_mix.on` forced True)."""
    mix = normalize_lora_mix({**(state.get("lora_mix") or {}), "on": True})
    lora_files = _read_lora_files(loras)
    members: list[dict] = []
    seen: set[str] = set()
    for item in state.get("loras") or ():
        if not isinstance(item, dict) or not item.get("on"):
            continue
        name = str(item.get("name") or "").strip()
        if not name or name in seen:
            continue
        group = effective_mix_group(name, mix)
        if not group:
            continue
        seen.add(name)
        resolved = resolve_lora_name(name, lora_files) if lora_files else None
        members.append(enrich_member_aliases({
            "name": name,
            "stem": _short_stem(name),
            "strength": float(item.get("strength", 1.0)),
            "group": group,
            "default_share": effective_mix_share(name, mix),
            "default_block": effective_mix_block(name, mix),
        }, full_entry=resolved or ""))
    return members


def _parse_weight(text: str, raw_col: str) -> float:
    try:
        val = float(text.strip())
    except ValueError:
        raise LoraMixAxisError(f'{_PREFIX}: "{raw_col}" 의 비중 "{text.strip()}" 이(가) 숫자가 아니에요') from None
    if not math.isfinite(val) or val < LORA_MIX_SHARE_MIN or val > LORA_MIX_SHARE_MAX:
        raise LoraMixAxisError(
            f'{_PREFIX}: "{raw_col}" 의 비중은 {LORA_MIX_SHARE_MIN:g}~{LORA_MIX_SHARE_MAX:g} 사이여야 해요'
        )
    return val


def _match_member(query: str, members: list[dict], raw_col: str, _PREFIX: str = _PREFIX) -> dict:
    raw_key = query.strip()
    key = raw_key.casefold()
    if not key:
        raise LoraMixAxisError(f'{_PREFIX}: "{raw_col}" 에 LoRA 이름이 비었어요')
    # 1) 1-based index `#1`, `#2`
    if key.startswith("#") and key[1:].isdigit():
        idx = int(key[1:]) - 1
        if 0 <= idx < len(members):
            return members[idx]
    key_stem = _short_stem(raw_key).casefold()
    # 2) Exact name or stem match (with or without `.safetensors` extension)
    exact = [m for m in members if key in (m["name"].casefold(), m["stem"].casefold())
             or (key_stem and key_stem in (m["name"].casefold(), m["stem"].casefold()))]
    if len(exact) == 1:
        return exact[0]
    # 3) Exact folder/display alias match (e.g. panel group label `illus`, `태솔`, `e18`)
    alias_exact = [m for m in members if any(key == a.casefold() for a in m.get("alias_exact", ()))]
    if len(alias_exact) == 1:
        return alias_exact[0]
    # 4) Substring match on stem, name, or folder/display aliases (excluding top-level model/algo folders)
    sub = [
        m for m in members
        if any(key in a.casefold() for a in m.get("alias_sub", (m["stem"], m["name"])))
    ]
    if len(sub) == 1:
        return sub[0]
    # 5) Fallback substring match against full relative path if nothing matched above
    if not sub:
        sub = [m for m in members if m.get("full_entry") and key in m["full_entry"].casefold()]
        if len(sub) == 1:
            return sub[0]
    if len(sub) > 1:
        names = ", ".join(m.get("display") or m["stem"] for m in sub)
        raise LoraMixAxisError(f'{_PREFIX}: "{query}" 가 여러 LoRA({names})와 겹쳐요. 조금 더 길게 적어 주세요')
    available = ", ".join(m.get("display") or m["stem"] for m in members)
    raise LoraMixAxisError(f'{_PREFIX}: "{query}" 는 현재 믹스 대상 LoRA({available})에 없어요')


def parse_column(text: str, members: list[dict]) -> dict[str, float]:
    """Parse one XYZ column string into ``{member_name: share_float}`` for every member in ``members``."""
    if not members:
        raise LoraMixAxisError(f"{_PREFIX}: LoRA 카드에서 믹스할 LoRA를 최소 1개 이상 켜 주세요")
    raw = str(text or "").strip()
    if not raw:
        raise LoraMixAxisError(f"{_PREFIX}: 빈 값이에요 (예: 1:0, 1:1, 0:1)")
    if raw.casefold() in NONE_WORDS or raw == "0":
        return {m["name"]: 0.0 for m in members}

    # Mode 1: pure positional numbers `1:0`, `1:0.5`, `1/1`, etc. (no `+`)
    if "+" not in raw and "=" not in raw and _PURE_RATIO_RE.match(raw):
        parts = [p.strip() for p in _POS_SPLIT_RE.split(raw)]
        if len(parts) != len(members):
            names = " : ".join(m["stem"] for m in members)
            raise LoraMixAxisError(
                f'{_PREFIX}: 현재 믹스 대상 LoRA는 {len(members)}개({names})인데 "{raw}" 에는 {len(parts)}개가 적혔어요'
            )
        return {member["name"]: _parse_weight(part, raw) for member, part in zip(members, parts)}

    # Mode 2: named tokens joined by `+` (`ena:1.5+uyouu:0.5`, `ena=1.5+uyouu=0.5`, or `ena+uyouu`)
    tokens = [tok.strip() for tok in raw.split("+")]
    if any(not tok for tok in tokens):
        raise LoraMixAxisError(f'{_PREFIX}: "{raw}" 에 빈 항목이 있어요')
    parsed_tokens: list[tuple[str, float | None]] = []
    for tok in tokens:
        if "=" in tok:
            lhs, _, rhs = tok.rpartition("=")
            weight = _parse_weight(rhs, raw)
        elif ":" in tok:
            lhs, _, rhs = tok.rpartition(":")
            weight = _parse_weight(rhs, raw)
        else:
            lhs, weight = tok, None
        member = _match_member(lhs, members, raw)
        parsed_tokens.append((member["name"], weight))

    # If any token omitted `:weight` (e.g. `ena` or `ena+uyouu`), unlisted members turn off (0.0);
    # if all tokens gave explicit weights (e.g. `ena:1.5`), unlisted members keep their default share (or 0 if all listed).
    any_implicit = any(w is None for _, w in parsed_tokens)
    out = {
        m["name"]: (0.0 if any_implicit else m["default_share"])
        for m in members
    }
    for name, w in parsed_tokens:
        out[name] = 1.0 if w is None else w
    return out


def check_columns(state: dict, values: Iterable[str], loras=None) -> list[dict]:
    """Validate every column upfront before building cells; returns ``mixed_members(state, loras)``."""
    members = mixed_members(state, loras=loras)
    if not members:
        raise LoraMixAxisError(f"{_PREFIX}: LoRA 카드에서 믹스할 LoRA를 최소 1개 이상 켜 주세요")
    for value in values:
        parse_column(value, members)
    return members


def apply_column(cell: dict, members: list[dict], value: str) -> None:
    """Write parsed per-LoRA shares into ``cell['lora_mix']['shares']``."""
    shares_map = parse_column(value, members)
    mix = dict(cell.get("lora_mix") or {})
    new_shares = dict(mix.get("shares") or {})
    for name, share in shares_map.items():
        new_shares[name] = share
    mix["shares"] = new_shares
    mix["on"] = True
    cell["lora_mix"] = mix


def _parse_role_token(token: str, raw_col: str) -> str:
    clean = token.strip()
    if not is_valid_block_role_token(clean):
        raise LoraMixAxisError(
            f'{_BLOCKS_PREFIX}: "{raw_col}" 의 블록 역할 "{clean}" 이(가) 올바르지 않아요 '
            '(all, face, surface, micro, b1, b2, b3, b4, b5 중 선택)'
        )
    return sanitize_block_role(clean)


def parse_block_column(text: str, members: list[dict]) -> dict[str, str]:
    """Parse one `[LoRA Mix] 블록 역할·구간 탐색` column into ``{member_name: canonical_role}``."""
    if not members:
        raise LoraMixAxisError(f"{_BLOCKS_PREFIX}: LoRA 카드에서 믹스할 LoRA를 최소 1개 이상 켜 주세요")
    raw = str(text or "").strip()
    if not raw:
        raise LoraMixAxisError(f"{_BLOCKS_PREFIX}: 빈 값이에요 (예: all, b1, b2, b3, b4, b5 또는 illus=surface+묵밥=face)")

    # Mode 1: single global role (`all`, `face`, `surface`, `micro`, `b1`..`b5`) -> applies to every mixed member
    if "+" not in raw and "=" not in raw and ":" not in raw and is_valid_block_role_token(raw):
        role = _parse_role_token(raw, raw)
        return {m["name"]: role for m in members}

    # Mode 2: positional roles (`face:surface:all` matching members top-to-bottom)
    if "+" not in raw and "=" not in raw and ":" in raw:
        parts = [p.strip() for p in raw.split(":")]
        if len(parts) == len(members) and all(is_valid_block_role_token(p) for p in parts):
            return {m["name"]: _parse_role_token(p, raw) for m, p in zip(members, parts)}

    # Mode 3: named assignments joined by `+` (`illus=surface+묵밥=face`, `#1=b1`, `taesol:micro`)
    tokens = [tok.strip() for tok in raw.split("+")]
    if any(not tok for tok in tokens):
        raise LoraMixAxisError(f'{_BLOCKS_PREFIX}: "{raw}" 에 빈 항목이 있어요')
    out = {m["name"]: str(m.get("default_block") or "") for m in members}
    for tok in tokens:
        if "=" in tok:
            lhs, _, rhs = tok.rpartition("=")
        elif ":" in tok:
            lhs, _, rhs = tok.rpartition(":")
        else:
            raise LoraMixAxisError(
                f'{_BLOCKS_PREFIX}: "{raw}" 은(는) "이름=역할" 형식이어야 해요 (예: illus=surface+묵밥=face, #1=b3, 또는 단독 b1~b5)'
            )
        member = _match_member(lhs, members, raw)
        out[member["name"]] = _parse_role_token(rhs, raw)
    return out


def check_block_columns(state: dict, values: Iterable[str], loras=None) -> list[dict]:
    members = mixed_members(state, loras=loras)
    if not members:
        raise LoraMixAxisError(f"{_BLOCKS_PREFIX}: LoRA 카드에서 믹스할 LoRA를 최소 1개 이상 켜 주세요")
    for value in values:
        parse_block_column(value, members)
    return members


def apply_block_column(cell: dict, members: list[dict], value: str) -> None:
    blocks_map = parse_block_column(value, members)
    mix = dict(cell.get("lora_mix") or {})
    new_blocks = dict(mix.get("blocks") or {})
    for name, role in blocks_map.items():
        if role:
            new_blocks[name] = role
        else:
            new_blocks.pop(name, None)
    mix["blocks"] = new_blocks
    mix["on"] = True
    cell["lora_mix"] = mix


# ------------------------------------------------------------------------------- "[LoRA Mix] 스텝 구간" (1.30.0)

def step_members(state: dict, loras=None) -> list[dict]:
    """Ordered enabled list LoRAs (any mix group, also one kept out of the cap), each with ``default_steps``: the
    range the card has for it once the axis has switched the card on (the whole run when the card's 스텝 구간 option
    is off: its stored ranges are not in use)."""
    mix = normalize_lora_mix({**(state.get("lora_mix") or {}), "on": True})
    lora_files = _read_lora_files(loras)
    members: list[dict] = []
    seen: set[str] = set()
    for item in state.get("loras") or ():
        if not isinstance(item, dict) or not item.get("on"):
            continue
        name = str(item.get("name") or "").strip()
        if not name or name in seen:
            continue
        seen.add(name)
        resolved = resolve_lora_name(name, lora_files) if lora_files else None
        members.append(enrich_member_aliases({
            "name": name,
            "stem": _short_stem(name),
            "default_steps": tuple(effective_mix_steps(name, mix) or WHOLE_RUN),
        }, full_entry=resolved or ""))
    return members


def _parse_step_range(text: str, raw_col: str) -> tuple[int, int]:
    clean = text.strip()
    if clean.casefold() in _WHOLE_WORDS:
        return WHOLE_RUN
    match = _STEP_RANGE_RE.match(clean)
    if match is None:
        raise LoraMixAxisError(
            f'{_STEPS_PREFIX}: "{raw_col}" 의 구간 "{clean}" 은(는) "시작-끝" (0~100 %, 예: 0-40) 으로 적어 주세요')
    start, end = int(match.group(1)), int(match.group(2))
    if end > 100 or end <= start:
        raise LoraMixAxisError(f'{_STEPS_PREFIX}: "{raw_col}" 의 구간 "{clean}" 은(는) 0 <= 시작 < 끝 <= 100 이어야 해요')
    return start, end


def _is_step_range(text: str) -> bool:
    return text.strip().casefold() in _WHOLE_WORDS or _STEP_RANGE_RE.match(text) is not None


def parse_steps_column(text: str, members: list[dict]) -> dict[str, tuple[int, int]]:
    """Parse one `[LoRA Mix] 스텝 구간` column into ``{member_name: (start %, end %)}`` for every member."""
    if not members:
        raise LoraMixAxisError(f"{_STEPS_PREFIX}: LoRA 카드에서 LoRA를 최소 1개 이상 켜 주세요")
    raw = str(text or "").strip()
    if not raw:
        raise LoraMixAxisError(f"{_STEPS_PREFIX}: 빈 값이에요 (예: all, 묵밥=0-40, #3=60-100)")

    # Mode 1: one range (or all / 전체 / 없음) for every LoRA
    if _is_step_range(raw):
        shared = _parse_step_range(raw, raw)
        return {m["name"]: shared for m in members}

    # Mode 2: positional ranges (`0-100:0-100:60-100`, the enabled LoRAs from top to bottom)
    if "+" not in raw and "=" not in raw and ":" in raw:
        parts = [p.strip() for p in raw.split(":")]
        if all(_is_step_range(p) for p in parts):
            if len(parts) != len(members):
                names = " : ".join(m["stem"] for m in members)
                raise LoraMixAxisError(
                    f'{_STEPS_PREFIX}: 켜진 LoRA는 {len(members)}개({names})인데 "{raw}" 에는 {len(parts)}개가 적혔어요')
            return {m["name"]: _parse_step_range(p, raw) for m, p in zip(members, parts)}

    # Mode 3: named ranges joined by `+` (`묵밥=0-40+illus=60-100`, `#3=0-40`); the others keep the card's range
    tokens = [tok.strip() for tok in raw.split("+")]
    if any(not tok for tok in tokens):
        raise LoraMixAxisError(f'{_STEPS_PREFIX}: "{raw}" 에 빈 항목이 있어요')
    out = {m["name"]: tuple(m["default_steps"]) for m in members}
    for tok in tokens:
        if "=" in tok:
            lhs, _, rhs = tok.rpartition("=")
        elif ":" in tok:
            lhs, _, rhs = tok.rpartition(":")
        else:
            raise LoraMixAxisError(
                f'{_STEPS_PREFIX}: "{raw}" 은(는) "이름=시작-끝" 형식이어야 해요 (예: 묵밥=0-40+illus=60-100, #3=0-40, 또는 all)')
        member = _match_member(lhs, members, raw, _STEPS_PREFIX)
        out[member["name"]] = _parse_step_range(rhs, raw)
    return out


def check_steps_columns(state: dict, values: Iterable[str], loras=None) -> list[dict]:
    members = step_members(state, loras=loras)
    if not members:
        raise LoraMixAxisError(f"{_STEPS_PREFIX}: LoRA 카드에서 LoRA를 최소 1개 이상 켜 주세요")
    for value in values:
        parse_steps_column(value, members)
    return members


def apply_steps_column(cell: dict, members: list[dict], value: str) -> None:
    """Write the column's ranges into ``cell['lora_mix']['steps']`` (the whole run = no entry). The axis' switches
    turn the card and its 스텝 구간 option on; a "[LoRA Mix] 켜기" column that turns the card off stays off."""
    ranges = parse_steps_column(value, members)
    mix = dict(cell.get("lora_mix") or {})
    steps = dict(mix.get("steps") or {})
    for name, (start, end) in ranges.items():
        if (start, end) == WHOLE_RUN:
            steps.pop(name, None)
        else:
            steps[name] = [start, end]
    mix["steps"] = steps
    cell["lora_mix"] = mix
