"""Routed-lokr expert weights (pack 1.25.0) — pure helpers, no torch / ComfyUI.

Two jobs, both pinned by ``tests/test_routed_lokr.py``:

* Reading one comma token of the prompt as ``t``, ``(t)`` or ``(t:w)`` when the trigger itself holds brackets
  (``@na-eun \\(ejdbvaaqup08jfy\\)``): a bracket-depth scan that skips ``\\``-escapes, so ``(@na-eun \\(x\\):1.2)`` is
  that trigger at 1.2.  A trigger written with ``\\(`` or with plain ``(`` matches either way.
* Turning the weights written on the triggers into expert coefficients for ``AIStudioRoutedLora``
  (``resolve_weights``): a cap, not a target —

      off:  c_e = w_e
      l2:   N = sqrt(sum w^2);  c_e = w_e if N <= M else M * w_e / N
      l1:   N = sum w;          c_e = w_e if N <= M else M * w_e / N         (M = norm_limit)

  so ``(@A:0.5)`` alone is that artist at 0.5, and a blend that goes over the cap keeps its ratios.  The shared
  adapter's factor ``shared`` (alpha) is ``auto`` = 1 with no trigger, 0 when every written trigger is <= 0 (the
  LoRA is off), else min(1, sum c); ``fixed_1`` = 1; ``manual`` = the node's ``shared_strength``.  The DoRA magnitude
  takes the experts at ``c_e / max(1, sum c)`` (``magnitude_factor``), so it never goes past a convex mix of the
  trained expert magnitudes.

The LoRA stack keeps the 1.23.1 rule (coefficients scaled to sum to 1, ``routed_lokr.route_prompt``).
"""
from __future__ import annotations

import math
import re
from dataclasses import dataclass
from typing import Iterable, Mapping, Optional, Sequence

NORM_MODES = ("l2", "l1", "off")
SHARED_MODES = ("auto", "fixed_1", "manual")

_NUMBER_RE = re.compile(r"^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$")


# ----------------------------------------------------------------------------------------------- trigger tokens

def canonical_trigger(text: str) -> str:
    """The comparison key of a trigger: trimmed, ``\\(`` / ``\\)`` read as ``(`` / ``)``."""
    return str(text).strip().replace("\\(", "(").replace("\\)", ")")


def _unwrap(token: str) -> Optional[str]:
    """The inside of ``(...)`` when its first ``(`` closes at the last character (escapes skipped), else None."""
    if len(token) < 2 or token[0] != "(" or token[-1] != ")":
        return None
    depth, i, n = 0, 0, len(token)
    while i < n:
        ch = token[i]
        if ch == "\\":
            i += 2
            continue
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
            if depth == 0:
                return token[1:-1] if i == n - 1 else None
        i += 1
    return None


def split_trigger_token(token: str) -> tuple[str, Optional[float]]:
    """``(name, weight)`` of one comma token: ``t`` / ``(t)`` -> weight None, ``(t:w)`` -> ``w`` (a finite number
    after the last unescaped ``:`` outside inner brackets).  Anything else is the trimmed token with weight None."""
    raw = str(token).strip()
    inner = _unwrap(raw)
    if inner is None:
        return raw, None
    depth, colon, i, n = 0, -1, 0, len(inner)
    while i < n:
        ch = inner[i]
        if ch == "\\":
            i += 2
            continue
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth = max(0, depth - 1)
        elif ch == ":" and depth == 0:
            colon = i
        i += 1
    if colon >= 0:
        number = inner[colon + 1:].strip()
        if _NUMBER_RE.match(number):
            value = float(number)
            if math.isfinite(value):
                return inner[:colon].strip(), value
    return inner.strip(), None


def trigger_lookup(triggers: Iterable[str]) -> dict[str, str]:
    """``{canonical key: trigger as the file stores it}``."""
    return {canonical_trigger(t): t for t in triggers}


def match_token(token: str, lookup: Mapping[str, str]) -> Optional[tuple[str, float]]:
    """``(trigger, weight)`` when ``token`` is one of the file's triggers written as ``t``, ``(t)`` or ``(t:w)``.
    The whole token is tried first, so a trigger that is itself in brackets (``(style)``) still matches as written."""
    whole = lookup.get(canonical_trigger(token))
    if whole is not None:
        return whole, 1.0
    name, weight = split_trigger_token(token)
    trigger = lookup.get(canonical_trigger(name))
    if trigger is None:
        return None
    return trigger, (1.0 if weight is None else weight)


# ----------------------------------------------------------------------------------------------- coefficients

@dataclass(frozen=True)
class Resolved:
    coefs: tuple[tuple[int, float], ...]   # ((expert, c_e), ...) with c_e > 0; () = no expert
    shared: float                          # alpha: the shared adapter's factor (direction and magnitude)
    magnitude_factor: float                # the DoRA magnitude takes each expert at c_e * magnitude_factor
    capped: bool                           # the cap scaled the weights down

    @property
    def off(self) -> bool:
        """Nothing to apply: no expert and no shared adapter."""
        return not self.coefs and self.shared == 0.0


def _check_mode(value: str, choices: Sequence[str], name: str) -> str:
    mode = str(value)
    if mode not in choices:
        raise ValueError(f"{name} must be one of {', '.join(choices)} (got {value!r})")
    return mode


def _sum(values: Iterable[float]) -> float:
    """Left to right, as routed_plan.js adds: the builtin sum() is compensated from Python 3.12, so the venv's 3.11 and
    ComfyUI's 3.13 would differ in the last bit (12-12 ruling)."""
    total = 0.0
    for value in values:
        total += value
    return total


def cap_weights(weights: Sequence[tuple[int, float]], norm_mode: str = "l2",
                norm_limit: float = 1.0) -> tuple[tuple[tuple[int, float], ...], bool]:
    """``((expert, c), ...), capped``: the positive weights, scaled down to ``norm_limit`` when their l2 / l1 norm is
    over it (``off``: as written)."""
    mode = _check_mode(norm_mode, NORM_MODES, "norm_mode")
    limit = float(norm_limit)
    if not math.isfinite(limit) or limit <= 0:
        raise ValueError(f"norm_limit must be a number above 0 (got {norm_limit!r})")
    positive = tuple((int(e), float(w)) for e, w in weights if math.isfinite(float(w)) and float(w) > 0)
    if mode == "off" or not positive:
        return positive, False
    peak = max(w for _e, w in positive)              # norms in units of the largest weight: no overflow to inf
    unit = [w / peak for _e, w in positive]
    unit_norm = math.hypot(*unit) if mode == "l2" else math.fsum(unit)
    if peak * unit_norm <= limit:
        return positive, False
    return tuple((e, limit * u / unit_norm) for (e, _w), u in zip(positive, unit)), True


def resolve_weights(weights: Sequence[tuple[int, float]], *, matched: bool, norm_mode: str = "l2",
                    norm_limit: float = 1.0, shared_mode: str = "auto", shared_strength: float = 1.0) -> Resolved:
    """The coefficients for ``weights`` (``((expert, w), ...)`` as written; ``matched`` = a trigger or an explicit
    expert/era selection was given, even when every weight is <= 0)."""
    coefs, capped = cap_weights(weights, norm_mode, norm_limit)
    total = _sum(c for _e, c in coefs)
    mode = _check_mode(shared_mode, SHARED_MODES, "shared_mode")
    if mode == "fixed_1":
        shared = 1.0
    elif mode == "manual":
        shared = float(shared_strength)
        if not math.isfinite(shared) or shared < 0:
            raise ValueError(f"shared_strength must be 0 or more (got {shared_strength!r})")
    elif not matched:
        shared = 1.0                       # no trigger: shared adapter only, as trained
    elif not coefs:
        shared = 0.0                       # (@A:0): the LoRA is off
    else:
        shared = min(1.0, total)
    return Resolved(coefs, shared, 1.0 / max(1.0, total), capped)


def describe_resolved(triggers: Sequence[str], source: str, weights: Sequence[tuple[int, float]], resolved: Resolved,
                      *, matched: bool, norm_mode: str, norm_limit: float) -> str:
    """The node's one-line ``selection``: ``trigger | l2<=1.0 | shared=1.00 | @A:1.50->0.83, @B:1.00->0.55``."""
    shared = f"shared={resolved.shared:.2f}"
    if not resolved.coefs:
        if not matched:
            head = "shared only" if source == "shared only" else "shared only (no trigger)"
        else:
            head = "disabled (all <= 0)" if resolved.shared == 0.0 else "no expert (all <= 0)"
        return f"{head} | {shared}"
    written = {int(e): float(w) for e, w in weights}
    parts = []
    for e, c in resolved.coefs:
        w, c_text = f"{written.get(e, c):.2f}", f"{c:.2f}"
        name = triggers[e] if 0 <= e < len(triggers) else f"expert {e}"
        parts.append(f"{name}:{w}->{c_text}" if w != c_text else f"{name}:{c_text}")
    limit = f"{float(norm_limit):g}"
    if not any(ch in limit for ch in ".en"):     # 1 -> "1.0" (inf/nan never reach here: cap_weights refuses them)
        limit += ".0"
    norm = "off" if norm_mode == "off" else f"{norm_mode}<={limit}"
    return f"{source} | {norm} | {shared} | {', '.join(parts)}"


__all__ = [
    "NORM_MODES", "Resolved", "SHARED_MODES", "canonical_trigger", "cap_weights", "describe_resolved", "match_token",
    "resolve_weights", "split_trigger_token", "trigger_lookup",
]
