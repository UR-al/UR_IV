"""Per-LoRA ANIMA DiT block roles (`<lora:name:w:mix=style:blk=ROLE>`) and fast 5-band block profiler.

Pure Python (no ComfyUI / torch at module level). Supports ANIMA 28 / 40 / 52-block depths by resampling
the canonical 40-block curves linearly when ``block_count != 40``.

Roles:
- ``""`` / ``"all"``: all blocks = 1.0 (default; uses standard fast LoRA loader)
- ``"face"``: early+middle composition, anatomy & facial-identity blocks (base=1, 0..19 = 1.0, ramp 20..22, 0 on surface 23..39)
- ``"surface"``: pure late surface/gloss/cloth rendering blocks (base=0, 0..19 = 0.0 so zero composition/anatomy takeover, ramp 20..22, 23..39 = 1.0)
- ``"micro"``: deep late micro-hatching & edge cleanup blocks only (base=0, 27..39 = 1.0, ramp 24..26, 0 on 0..23)
- ``"b1"`` .. ``"b5"``: 5 non-overlapping discovery bands covering 0..39 for rapid XYZ block identification:
  * ``b1`` (0..4): early patch / base color tone
  * ``b2`` (5..12): pose / silhouette / body proportions
  * ``b3`` (13..22): facial features / eye shape / character identity
  * ``b4`` (23..30): lighting / 3D shading / major cloth folds
  * ``b5`` (31..39): specular gloss / satin-leather sheen / fine pen hatching
"""
from __future__ import annotations

import math
from typing import Iterable, Optional

BLOCK_OPTION = "blk"
CANONICAL_BLOCKS = 40

# Canonical 40-block profiles (Anima 2.9B native depth).
# Note: face + surface == 1.0 on every block 0..39 (exact partition of unity).
_PROFILES_40: dict[str, tuple[float, ...]] = {
    "face": (
        *((1.0,) * 20),
        0.75, 0.4, 0.1,
        *((0.0,) * 17),
    ),
    "surface": (
        *((0.0,) * 20),
        0.25, 0.6, 0.9,
        *((1.0,) * 17),
    ),
    "micro": (
        *((0.0,) * 24),
        0.25, 0.55, 0.85,
        *((1.0,) * 13),
    ),
    "b1": (*((1.0,) * 5), *((0.0,) * 35)),
    "b2": (*((0.0,) * 5), *((1.0,) * 8), *((0.0,) * 27)),
    "b3": (*((0.0,) * 13), *((1.0,) * 10), *((0.0,) * 17)),
    "b4": (*((0.0,) * 23), *((1.0,) * 8), *((0.0,) * 9)),
    "b5": (*((0.0,) * 31), *((1.0,) * 9)),
}

for _role, _vec in _PROFILES_40.items():
    assert len(_vec) == CANONICAL_BLOCKS, f"{_role} has {len(_vec)} blocks, expected {CANONICAL_BLOCKS}"

BLOCK_ROLE_CHOICES: tuple[str, ...] = ("", "face", "surface", "micro", "b1", "b2", "b3", "b4", "b5")

BLOCK_ROLE_LABELS: dict[str, str] = {
    "": "전체 블록",
    "face": "얼굴·구도 (초중반)",
    "surface": "표면·광택 (후반)",
    "micro": "미세 해칭 (최후반)",
    "b1": "탐색1: 초입·색조 (0~4)",
    "b2": "탐색2: 구도·체형 (5~12)",
    "b3": "탐색3: 얼굴·인상 (13~22)",
    "b4": "탐색4: 채색·조명 (23~30)",
    "b5": "탐색5: 광택·해칭 (31~39)",
}

_ALIASES: dict[str, str] = {
    "": "",
    "all": "",
    "full": "",
    "전체": "",
    "face": "face",
    "얼굴": "face",
    "얼굴·구조": "face",
    "얼굴·구도": "face",
    "surface": "surface",
    "gloss": "surface",
    "광택": "surface",
    "표면": "surface",
    "표면·광택": "surface",
    "micro": "micro",
    "hatch": "micro",
    "해칭": "micro",
    "미세해칭": "micro",
    "b1": "b1",
    "b2": "b2",
    "b3": "b3",
    "b4": "b4",
    "b5": "b5",
}

_RMS_CACHE: dict[str, float] = {
    "": 1.0,
    **{
        k: round(math.sqrt(sum(v * v for v in vec) / CANONICAL_BLOCKS), 6)
        for k, vec in _PROFILES_40.items()
    },
}

_MEAN_CACHE: dict[str, float] = {
    "": 1.0,
    **{
        k: round(sum(abs(v) for v in vec) / CANONICAL_BLOCKS, 6)
        for k, vec in _PROFILES_40.items()
    },
}


def sanitize_block_role(value: object) -> str:
    """Return canonical block role key (`''`, `'face'`, `'surface'`, `'micro'`, `'b1'`..`'b5'`), or `''` if unknown."""
    if not isinstance(value, str):
        return ""
    key = value.strip().casefold()
    return _ALIASES.get(key, "")


def is_valid_block_role_token(value: object) -> bool:
    if not isinstance(value, str):
        return False
    return value.strip().casefold() in _ALIASES


def block_role_rms(role: object) -> float:
    """RMS block coverage in (0, 1] for L2 group cap sizing (`1.0` when all blocks active)."""
    return _RMS_CACHE.get(sanitize_block_role(role), 1.0)


def block_role_mean(role: object) -> float:
    """Mean block coverage in (0, 1] for L1 group cap sizing (`1.0` when all blocks active)."""
    return _MEAN_CACHE.get(sanitize_block_role(role), 1.0)


def resample_profile(role: str, block_count: int = CANONICAL_BLOCKS) -> tuple[float, ...]:
    """Return `block_count` weights (28, 40, or 52) for `role`."""
    clean = sanitize_block_role(role)
    if block_count <= 0:
        raise ValueError(f"block_count must be positive, got {block_count}")
    if not clean:
        return (1.0,) * block_count
    src = _PROFILES_40[clean]
    if block_count == CANONICAL_BLOCKS:
        return src
    if block_count == 1:
        return (src[0],)
    out: list[float] = []
    scale = (CANONICAL_BLOCKS - 1) / (block_count - 1)
    for idx in range(block_count):
        pos = idx * scale
        lo = int(math.floor(pos))
        hi = min(CANONICAL_BLOCKS - 1, lo + 1)
        frac = pos - lo
        val = src[lo] * (1.0 - frac) + src[hi] * frac
        out.append(round(val, 4))
    return tuple(out)


def block_vector_for_role(role: str, block_count: int = CANONICAL_BLOCKS) -> str:
    """Format `(block_count + 1)` comma-separated weights (leading non-block base + per-block weights).

    `base` follows `blocks[0]` so late-only roles (`surface`, `micro`, `b2..b5`) keep `x_embedder` / `t_embedder`
    at 0.0 and never hijack early global composition.
    """
    blocks = resample_profile(role, block_count)
    base = round(blocks[0], 4)
    fmt = lambda v: str(int(v)) if float(v).is_integer() else f"{v:g}"
    return ",".join(fmt(v) for v in (base, *blocks))


def profile_lora_5bands(path: str) -> Optional[dict[str, float]]:
    """Fast (~0.15s CPU) static measurement of a safetensors LoRA's ||dW||_F share across the 5 discovery bands."""
    import re
    from .studio_lora_mix import _modules, module_delta_sq

    block_re = re.compile(r"(?:lora_unet_blocks_|diffusion_model\.blocks\.)(\d+)")
    try:
        from safetensors import safe_open  # type: ignore[import-not-found]

        band_sq = {"b1": 0.0, "b2": 0.0, "b3": 0.0, "b4": 0.0, "b5": 0.0}
        with safe_open(path, framework="pt", device="cpu") as handle:
            keys: Iterable[str] = list(handle.keys())
            mods = _modules(keys)
            max_blk = 39
            for prefix in mods:
                m = block_re.search(prefix)
                if m:
                    max_blk = max(max_blk, int(m.group(1)))
            for prefix, parts in mods.items():
                m = block_re.search(prefix)
                if not m:
                    continue
                sq = module_delta_sq(handle.get_tensor, prefix, parts)
                if sq is None:
                    continue
                # Map block index into 0..39 canonical position
                b_norm = int(round(int(m.group(1)) * 39 / max(1, max_blk)))
                if b_norm <= 4:
                    band_sq["b1"] += sq
                elif b_norm <= 12:
                    band_sq["b2"] += sq
                elif b_norm <= 22:
                    band_sq["b3"] += sq
                elif b_norm <= 30:
                    band_sq["b4"] += sq
                else:
                    band_sq["b5"] += sq
        norms = {k: math.sqrt(v) for k, v in band_sq.items()}
        total = sum(norms.values()) or 1.0
        return {k: round(v / total * 100.0, 1) for k, v in norms.items()}
    except Exception:
        return None
