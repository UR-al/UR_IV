"""Same-seed ComfyUI lossless speedup & pixel-fidelity benchmark.

Run after GPU training finishes against a live ComfyUI server, e.g.:
    .\\venv\\Scripts\\python.exe scripts/benchmark_comfy_lossless.py --url http://127.0.0.1:18188 --family anima

Measures warmup time, steady-state median time (s/image and s/step), optional
resolution-switch recompile latency, and pixel fidelity vs baseline
(SHA-256 bit-exact match, max channel diff, MAE, PSNR dB, and SSIM).
Never touches GPU/CUDA locally — all metrics run on CPU with PIL + NumPy.
"""
from __future__ import annotations

import argparse
from dataclasses import asdict, dataclass
import hashlib
import io
import json
import math
from pathlib import Path
import statistics
import sys
import time
from typing import Any, Mapping, Sequence

import numpy as np
from PIL import Image

REPO_ROOT = Path(__file__).resolve().parents[1]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))


@dataclass(frozen=True)
class BenchmarkProfile:
    name: str
    label: str
    lossless_expected: bool
    acceleration: Mapping[str, Any]


@dataclass(frozen=True)
class ImageMetrics:
    width: int
    height: int
    exact_bit_match: bool
    max_abs_diff: int
    mae: float
    psnr_db: float | None  # None represents +inf (exact pixel match)
    ssim: float


def compute_image_metrics(reference_png: bytes, candidate_png: bytes) -> ImageMetrics:
    """Compare decoded RGB pixels of two PNG payloads on CPU."""
    with Image.open(io.BytesIO(reference_png)) as ref_img:
        ref = np.asarray(ref_img.convert("RGB"), dtype=np.float64)
    with Image.open(io.BytesIO(candidate_png)) as cand_img:
        cand = np.asarray(cand_img.convert("RGB"), dtype=np.float64)
    if ref.shape != cand.shape:
        raise ValueError(f"Image shape mismatch: reference={ref.shape} vs candidate={cand.shape}")

    ref_bytes = ref.astype(np.uint8).tobytes()
    cand_bytes = cand.astype(np.uint8).tobytes()
    exact = hashlib.sha256(ref_bytes).digest() == hashlib.sha256(cand_bytes).digest()

    diff = np.abs(ref - cand)
    max_abs_diff = int(np.max(diff)) if diff.size else 0
    mae = float(np.mean(diff)) if diff.size else 0.0
    mse = float(np.mean((ref - cand) ** 2)) if diff.size else 0.0
    psnr_db = None if mse == 0.0 else float(10.0 * math.log10((255.0 ** 2) / mse))

    # Blockwise 8x8 luminance SSIM (fast, deterministic, pure NumPy).
    luma_w = np.array([0.299, 0.587, 0.114], dtype=np.float64)
    ref_y = np.tensordot(ref, luma_w, axes=([-1], [0]))
    cand_y = np.tensordot(cand, luma_w, axes=([-1], [0]))
    h, w = ref_y.shape
    bh, bw = h // 8, w // 8
    c1 = (0.01 * 255.0) ** 2
    c2 = (0.03 * 255.0) ** 2
    if bh >= 1 and bw >= 1:
        r_blk = ref_y[: bh * 8, : bw * 8].reshape(bh, 8, bw, 8).transpose(0, 2, 1, 3).reshape(-1, 64)
        c_blk = cand_y[: bh * 8, : bw * 8].reshape(bh, 8, bw, 8).transpose(0, 2, 1, 3).reshape(-1, 64)
        mu_r = r_blk.mean(axis=1)
        mu_c = c_blk.mean(axis=1)
        var_r = r_blk.var(axis=1)
        var_c = c_blk.var(axis=1)
        cov = ((r_blk - mu_r[:, None]) * (c_blk - mu_c[:, None])).mean(axis=1)
        num = (2.0 * mu_r * mu_c + c1) * (2.0 * cov + c2)
        den = (mu_r ** 2 + mu_c ** 2 + c1) * (var_r + var_c + c2)
        ssim = float(np.mean(num / den))
    else:
        mu_r, mu_c = float(ref_y.mean()), float(cand_y.mean())
        var_r, var_c = float(ref_y.var()), float(cand_y.var())
        cov = float(((ref_y - mu_r) * (cand_y - mu_c)).mean())
        ssim = float(((2.0 * mu_r * mu_c + c1) * (2.0 * cov + c2))
                     / ((mu_r ** 2 + mu_c ** 2 + c1) * (var_r + var_c + c2)))

    return ImageMetrics(
        width=int(w),
        height=int(h),
        exact_bit_match=exact,
        max_abs_diff=max_abs_diff,
        mae=round(mae, 5),
        psnr_db=None if psnr_db is None else round(psnr_db, 3),
        ssim=round(ssim, 6),
    )


def build_benchmark_profiles(*, include_near_lossless: bool = False) -> list[BenchmarkProfile]:
    """Ordered lossless profiles (and optional near-lossless SageAttention comparison)."""
    profiles = [
        BenchmarkProfile(
            name="baseline_sdpa",
            label="기준 (SDPA · SaveImage · 프리뷰 ON)",
            lossless_expected=True,
            acceleration={
                "attention_mode": "sdpa",
                "torch_compile": "off",
                "compile_vae": False,
                "fast_png_transfer": False,
                "disable_live_preview": False,
            },
        ),
        BenchmarkProfile(
            name="pipeline_fast",
            label="파이프라인 최적화 (PreviewImage + 프리뷰 OFF)",
            lossless_expected=True,
            acceleration={
                "attention_mode": "sdpa",
                "torch_compile": "off",
                "compile_vae": False,
                "fast_png_transfer": True,
                "disable_live_preview": True,
            },
        ),
        BenchmarkProfile(
            name="inductor_dynamic",
            label="Inductor 동적 해상도 + 파이프라인",
            lossless_expected=True,
            acceleration={
                "attention_mode": "sdpa",
                "torch_compile": "inductor_dynamic",
                "compile_vae": False,
                "fast_png_transfer": True,
                "disable_live_preview": True,
            },
        ),
        BenchmarkProfile(
            name="inductor_dynamic_vae",
            label="Inductor 동적 + VAE 컴파일 + 파이프라인",
            lossless_expected=True,
            acceleration={
                "attention_mode": "sdpa",
                "torch_compile": "inductor_dynamic",
                "compile_vae": True,
                "fast_png_transfer": True,
                "disable_live_preview": True,
            },
        ),
        BenchmarkProfile(
            name="inductor_static_vae",
            label="Inductor 고정 Max-Autotune + VAE + 파이프라인",
            lossless_expected=True,
            acceleration={
                "attention_mode": "sdpa",
                "torch_compile": "inductor_static",
                "compile_vae": True,
                "fast_png_transfer": True,
                "disable_live_preview": True,
            },
        ),
    ]
    if include_near_lossless:
        profiles.extend([
            BenchmarkProfile(
                name="sage_only",
                label="[참고·근사] SageAttention + 파이프라인",
                lossless_expected=False,
                acceleration={
                    "attention_mode": "sage",
                    "torch_compile": "off",
                    "compile_vae": False,
                    "fast_png_transfer": True,
                    "disable_live_preview": True,
                },
            ),
            BenchmarkProfile(
                name="sage_inductor_vae",
                label="[참고·근사] Sage + Inductor 동적 + VAE",
                lossless_expected=False,
                acceleration={
                    "attention_mode": "sage",
                    "torch_compile": "inductor_dynamic",
                    "compile_vae": True,
                    "fast_png_transfer": True,
                    "disable_live_preview": True,
                },
            ),
        ])
    return profiles


def format_markdown_report(rows: Sequence[Mapping[str, Any]]) -> str:
    lines = [
        "| 프로필 | 워밍업(초) | 정상 중앙값(초) | 배속 | 리사이즈(초) | Bit-Exact | 최대차이 | PSNR(dB) | SSIM |",
        "|---|---:|---:|---:|---:|:---:|---:|---:|---:|",
    ]
    base_median = next((r["steady_median_s"] for r in rows if r.get("steady_median_s")), None)
    for row in rows:
        if row.get("error"):
            lines.append(f"| {row['label']} | - | 오류 | - | - | - | - | - | {row['error']} |")
            continue
        steady = row["steady_median_s"]
        speedup = f"{base_median / steady:.2f}x" if base_median and steady > 0 else "-"
        resize_s = f"{row['resize_s']:.2f}" if row.get("resize_s") is not None else "-"
        m = row.get("metrics") or {}
        bit_exact = "예" if m.get("exact_bit_match") else "아니오"
        psnr = "inf" if m.get("psnr_db") is None else f"{m['psnr_db']:.2f}"
        ssim = f"{m.get('ssim', 0.0):.5f}" if "ssim" in m else "-"
        lines.append(
            f"| {row['label']} | {row['warmup_s']:.2f} | {steady:.2f} | {speedup} | "
            f"{resize_s} | {bit_exact} | {m.get('max_abs_diff', '-')} | {psnr} | {ssim} |"
        )
    return "\n".join(lines)


def _run_once(backend, family: str, params: dict, object_info: dict, *, disable_preview: bool) -> tuple[float, bytes]:
    from core.comfy_choice_resolver import check_required_nodes, resolve_choices
    from core.comfy_workflows import build_family_workflow

    built = build_family_workflow(family, "t2i", params, object_info=object_info)
    check_required_nodes(built, set(object_info))
    resolve_choices(built, object_info)

    t0 = time.perf_counter()
    res = backend.run_workflow(
        built["workflow"],
        progress_callback=(None if disable_preview else (lambda *_a: None)),
        disable_preview=disable_preview,
    )
    elapsed = time.perf_counter() - t0
    if not res.success or not res.image_data:
        raise RuntimeError(res.error or "No image returned by ComfyUI")
    return elapsed, res.image_data


def run_benchmark(args: argparse.Namespace) -> list[dict[str, Any]]:
    from backends.comfyui_backend import ComfyUIBackend

    backend = ComfyUIBackend(args.url)
    object_info = backend.get_object_info()
    if not isinstance(object_info, dict) or not object_info:
        raise RuntimeError(f"ComfyUI /object_info를 불러오지 못했습니다: {args.url}")

    profiles = build_benchmark_profiles(include_near_lossless=args.include_near_lossless)
    baseline_png: bytes | None = None
    rows: list[dict[str, Any]] = []

    base_params: dict[str, Any] = {
        "prompt": args.prompt,
        "negative_prompt": args.negative_prompt,
        "seed": args.seed,
        "steps": args.steps,
        "cfg": args.cfg,
        "width": args.width,
        "height": args.height,
    }
    if args.checkpoint:
        base_params["checkpoint"] = args.checkpoint

    for profile in profiles:
        print(f"[bench] Running {profile.name}: {profile.label} ...", flush=True)
        disable_preview = bool(profile.acceleration.get("disable_live_preview", False))
        params = {**base_params, "acceleration": dict(profile.acceleration)}
        try:
            warmup_s, first_png = _run_once(backend, args.family, params, object_info, disable_preview=disable_preview)
            steady_times: list[float] = []
            last_png = first_png
            for _ in range(max(1, args.runs)):
                elapsed, last_png = _run_once(backend, args.family, params, object_info, disable_preview=disable_preview)
                steady_times.append(elapsed)
            resize_s: float | None = None
            if args.test_resize:
                alt_params = {**params, "width": args.alt_width, "height": args.alt_height}
                resize_s, _ = _run_once(backend, args.family, alt_params, object_info, disable_preview=disable_preview)
            if baseline_png is None:
                baseline_png = last_png
            metrics = compute_image_metrics(baseline_png, last_png)
            rows.append({
                "name": profile.name,
                "label": profile.label,
                "lossless_expected": profile.lossless_expected,
                "warmup_s": round(warmup_s, 4),
                "steady_times_s": [round(t, 4) for t in steady_times],
                "steady_median_s": round(statistics.median(steady_times), 4),
                "resize_s": None if resize_s is None else round(resize_s, 4),
                "metrics": asdict(metrics),
            })
        except Exception as exc:
            rows.append({
                "name": profile.name,
                "label": profile.label,
                "lossless_expected": profile.lossless_expected,
                "error": str(exc),
            })
    return rows


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Benchmark ComfyUI lossless speedup profiles with same-seed PSNR/SSIM.")
    parser.add_argument("--url", default="http://127.0.0.1:18188", help="ComfyUI server URL")
    parser.add_argument("--family", default="anima", choices=("anima", "moss", "krea2", "qwen", "sdxl"))
    parser.add_argument("--checkpoint", default="", help="Optional SDXL checkpoint override")
    parser.add_argument("--prompt", default="1girl, silver hair, botanical greenhouse, morning sunlight, crisp lineart")
    parser.add_argument("--negative-prompt", default="blurry, low quality")
    parser.add_argument("--seed", type=int, default=424242)
    parser.add_argument("--steps", type=int, default=20)
    parser.add_argument("--cfg", type=float, default=4.5)
    parser.add_argument("--width", type=int, default=1024)
    parser.add_argument("--height", type=int, default=1024)
    parser.add_argument("--runs", type=int, default=2, help="Steady-state runs after 1 warmup run")
    parser.add_argument("--test-resize", action="store_true", help="Also time an alternate resolution pass")
    parser.add_argument("--alt-width", type=int, default=832)
    parser.add_argument("--alt-height", type=int, default=1216)
    parser.add_argument("--include-near-lossless", action="store_true", help="Include SageAttention comparison rows")
    parser.add_argument("--json-out", default="", help="Optional path to save full JSON benchmark report")
    args = parser.parse_args(argv)

    rows = run_benchmark(args)
    print()
    print(format_markdown_report(rows))
    if args.json_out:
        out_path = Path(args.json_out)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(rows, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"\nSaved JSON report: {out_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
