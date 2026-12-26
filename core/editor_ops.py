# core/editor_ops.py
"""에디터 이미지 연산 — 순수 함수(테스트 가능). Qt/브리지 의존 없음.

`ui/vue_bridge.py::_editor_process_impl`이 처리하지 못하던 오퍼레이션들의 실제 구현.
그동안 프론트가 보내던 `adv_color` / `auto_correct` / 필터 프리셋 / `flatten` /
`move_region` / `perspective`는 모든 elif를 통과해 **원본을 그대로 다시 저장**했다.
사용자 입장에선 "눌렀는데 아무 일도 안 남 + undo 스택만 늘어남"이었다.

입출력 규약
- 이미지는 OpenCV BGR 또는 BGRA (uint8) numpy 배열.
- 알파가 있으면 **보존**한다. 색 연산은 BGR 채널에만 적용한다.
  (`cv2.imread`가 기본으로 알파를 버리던 버그와 짝을 이루는 규약 — 배경 제거 후
   편집해도 투명도가 살아 있어야 한다.)
"""
import cv2
import numpy as np


# ── 알파 보존 헬퍼 ──────────────────────────────────────────────────────────

def split_alpha(img: np.ndarray):
    """(bgr, alpha) 반환. 알파가 없으면 alpha는 None."""
    if img.ndim == 3 and img.shape[2] == 4:
        return img[:, :, :3].copy(), img[:, :, 3].copy()
    return img, None


def merge_alpha(bgr: np.ndarray, alpha) -> np.ndarray:
    if alpha is None:
        return bgr
    if bgr.shape[:2] != alpha.shape[:2]:
        alpha = cv2.resize(alpha, (bgr.shape[1], bgr.shape[0]),
                           interpolation=cv2.INTER_NEAREST)
    return np.dstack([bgr, alpha])


def _preserve_alpha(fn):
    """BGR만 받는 함수를 BGRA에도 안전하게 적용."""
    def wrapper(img, *args, **kwargs):
        bgr, alpha = split_alpha(img)
        return merge_alpha(fn(bgr, *args, **kwargs), alpha)
    wrapper.__name__ = getattr(fn, '__name__', 'wrapped')
    wrapper.__doc__ = fn.__doc__
    return wrapper


def _clip8(arr) -> np.ndarray:
    return np.clip(arr, 0, 255).astype(np.uint8)


def _blend(original: np.ndarray, filtered: np.ndarray, strength: float) -> np.ndarray:
    """strength(0~1)로 원본과 결과를 선형 보간. 필터 프리셋 세기 슬라이더용.

    원본 dtype 을 지킨다 — 16비트 PNG 를 uint8 로 자르면(예전 _clip8) 세기 100% 미만에서 값이 255 로
    눌려 거의 흰색(알파가 있으면 거의 검정)이 됐다."""
    s = max(0.0, min(1.0, float(strength)))
    if s >= 1.0:
        return filtered
    if s <= 0.0:
        return original
    mixed = original.astype(np.float32) * (1 - s) + filtered.astype(np.float32) * s
    dtype = original.dtype
    if dtype == np.uint8:
        return _clip8(mixed)
    if np.issubdtype(dtype, np.integer):
        info = np.iinfo(dtype)
        return np.clip(mixed, info.min, info.max).astype(dtype)
    return mixed.astype(dtype)


def blend_with_mask(original: np.ndarray, processed: np.ndarray,
                    mask: np.ndarray, feather: int = 0) -> np.ndarray:
    """마스크 영역에만 처리 결과를 합성한다(선택적 경계 페더 지원, 알파 보존)."""
    if mask is None:
        return processed
    orig_bgr, orig_alpha = split_alpha(original)
    proc_bgr, proc_alpha = split_alpha(processed)
    h, w = orig_bgr.shape[:2]
    m = mask
    if m.ndim == 3:
        m = m[:, :, 0] if m.shape[2] < 4 else cv2.cvtColor(m, cv2.COLOR_BGRA2GRAY)
    if m.shape[:2] != (h, w):
        m = cv2.resize(m, (w, h), interpolation=cv2.INTER_NEAREST)
    alpha_f = (m > 127).astype(np.float32)
    f = max(0, min(64, int(round(float(feather or 0)))))
    if f > 0:
        k = (f * 2) | 1
        alpha_f = cv2.GaussianBlur(alpha_f, (k, k), sigmaX=max(0.5, f * 0.5))
        alpha_f = np.clip(alpha_f, 0.0, 1.0)
    a3 = alpha_f[:, :, None]
    out_bgr = _clip8(orig_bgr.astype(np.float32) * (1.0 - a3) + proc_bgr.astype(np.float32) * a3)
    if orig_alpha is not None and proc_alpha is not None:
        out_a = _clip8(orig_alpha.astype(np.float32) * (1.0 - alpha_f) + proc_alpha.astype(np.float32) * alpha_f)
        return merge_alpha(out_bgr, out_a)
    return merge_alpha(out_bgr, orig_alpha if orig_alpha is not None else proc_alpha)


# ── 확장 기본 색보정 (밝기·대비·채도 + 하이라이트·섀도우·언샤프·그레인) ──

@_preserve_alpha
def color_adjust_extended(
    bgr: np.ndarray,
    brightness: float = 0,
    contrast: float = 0,
    saturation: float = 0,
    highlights: float = 0,
    shadows: float = 0,
    sharpen: float = 0,
    sharpen_radius: float = 1.2,
    grain: float = 0,
) -> np.ndarray:
    """기본 색보정 + 하이라이트/섀도우 + 언샤프 마스크 + 필름 그레인."""
    out = bgr.copy()
    b_val = float(brightness or 0)
    c_val = float(contrast or 0)
    s_val = float(saturation or 0)
    hi_val = max(-100.0, min(100.0, float(highlights or 0)))
    sh_val = max(-100.0, min(100.0, float(shadows or 0)))
    sharp_val = max(0.0, min(100.0, float(sharpen or 0)))
    sharp_r = max(0.4, min(5.0, float(sharpen_radius or 1.2)))
    grain_val = max(0.0, min(100.0, float(grain or 0)))

    if b_val != 0:
        out = cv2.convertScaleAbs(out, alpha=1, beta=b_val)
    if c_val != 0:
        factor = (100.0 + c_val) / 100.0
        out = cv2.convertScaleAbs(out, alpha=factor, beta=0)
    if s_val != 0:
        hsv = cv2.cvtColor(out, cv2.COLOR_BGR2HSV).astype(np.float32)
        hsv[:, :, 1] *= (100.0 + s_val) / 100.0
        hsv[:, :, 1] = np.clip(hsv[:, :, 1], 0, 255)
        out = cv2.cvtColor(hsv.astype(np.uint8), cv2.COLOR_HSV2BGR)

    if hi_val != 0 or sh_val != 0:
        f = out.astype(np.float32) / 255.0
        # Rec.709 luminance in BGR order
        lum = 0.0722 * f[:, :, 0] + 0.7152 * f[:, :, 1] + 0.2126 * f[:, :, 2]
        delta = np.zeros_like(lum)
        if hi_val != 0:
            # smooth weight focusing on bright tones [0.45 .. 1.0]
            hi_w = np.clip((lum - 0.45) / 0.55, 0.0, 1.0)
            hi_w = hi_w * hi_w * (3.0 - 2.0 * hi_w)
            delta += (hi_val / 100.0) * 0.42 * hi_w
        if sh_val != 0:
            # smooth weight focusing on dark tones [0.0 .. 0.55]
            sh_w = np.clip((0.55 - lum) / 0.55, 0.0, 1.0)
            sh_w = sh_w * sh_w * (3.0 - 2.0 * sh_w)
            delta += (sh_val / 100.0) * 0.42 * sh_w
        f = np.clip(f + delta[:, :, None], 0.0, 1.0)
        out = _clip8(f * 255.0)

    if sharp_val > 0:
        blurred = cv2.GaussianBlur(out, (0, 0), sigmaX=sharp_r)
        amount = (sharp_val / 100.0) * 2.2
        f = out.astype(np.float32)
        out = _clip8(f + amount * (f - blurred.astype(np.float32)))

    if grain_val > 0:
        h, w = out.shape[:2]
        rng = np.random.default_rng(42)
        sigma = (grain_val / 100.0) * 26.0
        noise = rng.normal(0.0, sigma, size=(h, w, 1)).astype(np.float32)
        out = _clip8(out.astype(np.float32) + noise)

    return out


# ── HSL 색별 보정 (8대 색상 대역) ───────────────────────────────────────────

# OpenCV Hue 는 0~180 (도수 / 2). (중심 H, 반폭)
_HSL_BANDS: dict[str, tuple[float, float]] = {
    'red': (0.0, 15.0),
    'orange': (15.0, 14.0),
    'yellow': (30.0, 15.0),
    'green': (60.0, 24.0),
    'cyan': (90.0, 18.0),
    'blue': (115.0, 20.0),
    'purple': (140.0, 18.0),
    'magenta': (162.0, 16.0),
}


@_preserve_alpha
def hsl_adjust(bgr: np.ndarray, bands: dict) -> np.ndarray:
    """8개 색상 대역(red~magenta)별 색조(h: -30~30°), 채도(s: -100~100), 명도(l: -100~100)."""
    if not isinstance(bands, dict) or not bands:
        return bgr
    active = []
    for name, cfg in bands.items():
        if name not in _HSL_BANDS or not isinstance(cfg, dict):
            continue
        dh = max(-30.0, min(30.0, float(cfg.get('h', 0) or 0)))
        ds = max(-100.0, min(100.0, float(cfg.get('s', 0) or 0)))
        dl = max(-100.0, min(100.0, float(cfg.get('l', 0) or 0)))
        if dh != 0 or ds != 0 or dl != 0:
            active.append((name, dh, ds, dl))
    if not active:
        return bgr

    hls = cv2.cvtColor(bgr, cv2.COLOR_BGR2HLS).astype(np.float32)
    hue = hls[:, :, 0]        # 0..180
    light = hls[:, :, 1]      # 0..255
    sat = hls[:, :, 2]        # 0..255
    # 무채색(채도 매우 낮음)은 특정 색상 대역 조절에서 자연스럽게 감쇠
    chroma_w = np.clip(sat / 28.0, 0.0, 1.0)

    hue_delta = np.zeros_like(hue)
    sat_delta = np.zeros_like(sat)
    light_delta = np.zeros_like(light)

    for name, dh, ds, dl in active:
        center, half_w = _HSL_BANDS[name]
        dist = np.abs(hue - center)
        dist = np.minimum(dist, 180.0 - dist)
        t = np.clip(1.0 - dist / half_w, 0.0, 1.0)
        w = 0.5 * (1.0 - np.cos(np.pi * t)) * chroma_w
        if dh != 0:
            hue_delta += (dh * 0.5) * w
        if ds != 0:
            sat_delta += (ds / 100.0) * sat * w if ds < 0 else (ds / 100.0) * (255.0 - sat) * 0.85 * w
        if dl != 0:
            light_delta += (dl / 100.0) * 80.0 * w

    hls[:, :, 0] = np.mod(hue + hue_delta, 180.0)
    hls[:, :, 1] = np.clip(light + light_delta, 0.0, 255.0)
    hls[:, :, 2] = np.clip(sat + sat_delta, 0.0, 255.0)
    return cv2.cvtColor(hls.astype(np.uint8), cv2.COLOR_HLS2BGR)


# ── 자동 보정 ───────────────────────────────────────────────────────────────

@_preserve_alpha
def auto_correct(bgr: np.ndarray) -> np.ndarray:
    """자동 보정 — LAB 명도 CLAHE + 채널별 화이트밸런스.

    단순 히스토그램 스트레치는 색이 튀기 쉬워서, 명도만 국소 대비를 올리고
    색은 gray-world 화이트밸런스로 잡는다.
    """
    lab = cv2.cvtColor(bgr, cv2.COLOR_BGR2LAB)
    lightness, a_ch, b_ch = cv2.split(lab)
    clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8))
    lightness = clahe.apply(lightness)
    out = cv2.cvtColor(cv2.merge([lightness, a_ch, b_ch]), cv2.COLOR_LAB2BGR)

    # gray-world 화이트밸런스 (채널 평균을 전체 평균에 맞춤)
    out = out.astype(np.float32)
    means = out.reshape(-1, 3).mean(axis=0)
    target = float(means.mean())
    for ch in range(3):
        if means[ch] > 1e-3:
            out[:, :, ch] *= target / means[ch]
    return _clip8(out)


# ── 고급 색 보정 (AdvancedColorPanel) ───────────────────────────────────────

@_preserve_alpha
def adv_color(bgr: np.ndarray, black_point=0, white_point=255,
              gamma=1.0, temperature=0, tint=0, curves=None) -> np.ndarray:
    """커브 + 레벨(흑/백점) + 감마 + 색온도/틴트.

    black_point/white_point: 0~255 입력 레벨
    gamma: >1 밝게, <1 어둡게 (패널이 slider/10으로 보냄)
    temperature: -100~100 (+ = 따뜻/주황, - = 차갑/파랑)
    tint: -100~100 (+ = 마젠타, - = 초록)
    curves: {'rgb'|'r'|'g'|'b': [[x, y], ...]} 0~1 제어점. None 이면 건너뛴다.

    적용 순서는 PyQt 판(`tabs/editor/advanced_color_panel._build_adjusted`, 은퇴해 삭제됨)과 같다 —
    커브 → 레벨/감마 → 색온도. 순서가 바뀌면 같은 설정이 다른 그림을 낸다.
    """
    if curves:
        from core.curves import apply_curves, is_identity
        if not is_identity(curves):
            bgr = apply_curves(bgr, curves)

    black = max(0.0, min(254.0, float(black_point)))
    white = max(black + 1.0, min(255.0, float(white_point)))
    gamma = float(gamma)
    if not (gamma > 0):
        gamma = 1.0

    # 8bit LUT 한 번으로 레벨+감마 처리 (픽셀 루프 대비 수십 배 빠름)
    ramp = np.arange(256, dtype=np.float32)
    ramp = (ramp - black) * (255.0 / (white - black))
    ramp = np.clip(ramp, 0, 255)
    ramp = 255.0 * np.power(ramp / 255.0, 1.0 / gamma)
    lut = _clip8(ramp)
    out = cv2.LUT(bgr, lut)

    temp = float(temperature)
    tnt = float(tint)
    if temp or tnt:
        out = out.astype(np.float32)
        # BGR 순서: 색온도는 B↓R↑, 틴트는 G를 반대로
        out[:, :, 2] += temp * 0.5      # R
        out[:, :, 0] -= temp * 0.5      # B
        out[:, :, 1] -= tnt * 0.5       # G
        out = _clip8(out)
    return out


# ── 필터 프리셋 (ColorPanel) ────────────────────────────────────────────────

def _f_grayscale(bgr):
    return cv2.cvtColor(cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY), cv2.COLOR_GRAY2BGR)


def _f_sepia(bgr):
    """표준 세피아 행렬. 널리 쓰이는 계수는 RGB 기준이라 BGR 입출력에 맞게 재배열한다.

    RGB 기준:  R' = .393R + .769G + .189B  /  G' = .349R + .686G + .168B
               B' = .272R + .534G + .131B
    BGR 벡터 [B,G,R]에 그대로 곱하려면 각 행의 열 순서를 (B,G,R)로 뒤집고
    행 순서도 (B',G',R')이 되게 놓아야 한다.
    """
    kernel = np.array([
        [0.131, 0.534, 0.272],   # B'
        [0.168, 0.686, 0.349],   # G'
        [0.189, 0.769, 0.393],   # R'
    ], dtype=np.float32)
    return _clip8(cv2.transform(bgr, kernel))


def _f_sharpen(bgr):
    kernel = np.array([[0, -1, 0], [-1, 5, -1], [0, -1, 0]], dtype=np.float32)
    return _clip8(cv2.filter2D(bgr, -1, kernel))


def _f_warm(bgr):
    out = bgr.astype(np.float32)
    out[:, :, 2] *= 1.12   # R
    out[:, :, 0] *= 0.92   # B
    return _clip8(out)


def _f_cool(bgr):
    out = bgr.astype(np.float32)
    out[:, :, 0] *= 1.12   # B
    out[:, :, 2] *= 0.92   # R
    return _clip8(out)


def _f_soft(bgr):
    return cv2.GaussianBlur(bgr, (0, 0), 2.0)


def _f_invert(bgr):
    return cv2.bitwise_not(bgr)


def _f_emboss(bgr):
    # 커널 합이 1이라 filter2D 결과가 이미 uint8로 잘린다 → float로 받아 +128 후 클리핑
    kernel = np.array([[-2, -1, 0], [-1, 1, 1], [0, 1, 2]], dtype=np.float32)
    embossed = cv2.filter2D(bgr.astype(np.float32), -1, kernel)
    gray = cv2.cvtColor(_clip8(embossed + 128), cv2.COLOR_BGR2GRAY)
    return cv2.cvtColor(gray, cv2.COLOR_GRAY2BGR)


def _f_sketch(bgr):
    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
    inverted = 255 - gray
    blurred = cv2.GaussianBlur(inverted, (21, 21), 0)
    # dodge blend — 0 나눗셈 방지
    sketch = cv2.divide(gray, 255 - blurred, scale=256)
    return cv2.cvtColor(sketch, cv2.COLOR_GRAY2BGR)


def _f_posterize(bgr, levels=5):
    step = max(2, int(levels))
    lut = _clip8(np.floor(np.arange(256) / (256.0 / step)) * (255.0 / (step - 1)))
    return cv2.LUT(bgr, lut)


def _f_vignette(bgr):
    h, w = bgr.shape[:2]
    kx = cv2.getGaussianKernel(w, w / 2.0)
    ky = cv2.getGaussianKernel(h, h / 2.0)
    mask = ky @ kx.T
    peak = mask.max()
    if peak > 0:
        mask = mask / peak
    return _clip8(bgr.astype(np.float32) * mask[:, :, None])


def _f_denoise(bgr):
    return cv2.fastNlMeansDenoisingColored(bgr, None, 7, 7, 7, 21)


def _f_pixelart(bgr, *, alpha=None, pixel_scale=1.0, pixel_size=8, colors=16):
    """픽셀아트 — 블록 평균 + 최근접 확대 + (선택) median cut 팔레트. 본체는 core.editor_pixel_art."""
    from core.editor_pixel_art import pixel_art
    return pixel_art(bgr, pixel_size=pixel_size, colors=colors, alpha=alpha, pixel_scale=pixel_scale)


def _f_cinematic(bgr):
    """시네마틱 룩 — 섀도우 틸 + 하이라이트 웜 골드 + 완만한 S-커브."""
    f = bgr.astype(np.float32) / 255.0
    # S-curve
    f = np.clip(f * f * (3.0 - 2.0 * f) * 0.45 + f * 0.55, 0.0, 1.0)
    lum = 0.0722 * f[:, :, 0] + 0.7152 * f[:, :, 1] + 0.2126 * f[:, :, 2]
    sh = np.clip((0.55 - lum) / 0.55, 0.0, 1.0)
    hi = np.clip((lum - 0.45) / 0.55, 0.0, 1.0)
    f[:, :, 0] = np.clip(f[:, :, 0] + 0.07 * sh - 0.05 * hi, 0.0, 1.0)  # B
    f[:, :, 1] = np.clip(f[:, :, 1] + 0.03 * sh + 0.02 * hi, 0.0, 1.0)  # G
    f[:, :, 2] = np.clip(f[:, :, 2] - 0.03 * sh + 0.08 * hi, 0.0, 1.0)  # R
    return _clip8(f * 255.0)


def _f_film_portra(bgr):
    """필름 룩 — 부드러운 피부 톤 + 살짝 들어 올린 블랙 + 은은한 따뜻함."""
    f = bgr.astype(np.float32) / 255.0
    # Lift blacks gently (0.04) and soften highlight rolloff
    f = 0.04 + f * 0.93
    f[:, :, 2] = np.clip(f[:, :, 2] * 1.05 + 0.01, 0.0, 1.0)  # R
    f[:, :, 1] = np.clip(f[:, :, 1] * 1.02, 0.0, 1.0)         # G
    f[:, :, 0] = np.clip(f[:, :, 0] * 0.95 + 0.015, 0.0, 1.0) # B
    out = _clip8(f * 255.0)
    return color_adjust_extended(out, saturation=-8, grain=14)


def _f_anime_pop(bgr):
    """애니 보정 — 선명한 로컬 대비 + 맑은 채도 부스트."""
    lab = cv2.cvtColor(bgr, cv2.COLOR_BGR2LAB)
    l_ch, a_ch, b_ch = cv2.split(lab)
    clahe = cv2.createCLAHE(clipLimit=1.8, tileGridSize=(8, 8))
    l_ch = clahe.apply(l_ch)
    out = cv2.cvtColor(cv2.merge([l_ch, a_ch, b_ch]), cv2.COLOR_LAB2BGR)
    return color_adjust_extended(out, contrast=8, saturation=18, sharpen=22, sharpen_radius=1.0)


def _f_matte_fade(bgr):
    """매트 페이드 — 에디토리얼 필름처럼 암부를 들어 올리고 채도를 차분히 낮춤."""
    f = bgr.astype(np.float32) / 255.0
    f = 0.08 + f * 0.84
    out = _clip8(f * 255.0)
    return color_adjust_extended(out, saturation=-18, highlights=-12)


def _f_noir(bgr):
    """느와르 — 고대비 흑백 + 은은한 비네트."""
    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY).astype(np.float32) / 255.0
    gray = np.clip((gray - 0.5) * 1.38 + 0.5, 0.0, 1.0)
    out = cv2.cvtColor(_clip8(gray * 255.0), cv2.COLOR_GRAY2BGR)
    return _blend(out, _f_vignette(out), 0.55)


# ColorPanel.vue의 presets[].name 과 1:1 (이름이 어긋나면 필터가 조용히 죽는다)
FILTERS = {
    'grayscale': _f_grayscale,
    'sepia': _f_sepia,
    'sharpen': _f_sharpen,
    'warm': _f_warm,
    'cool': _f_cool,
    'soft': _f_soft,
    'invert': _f_invert,
    'emboss': _f_emboss,
    'sketch': _f_sketch,
    'posterize': _f_posterize,
    'vignette': _f_vignette,
    'denoise': _f_denoise,
    'pixelart': _f_pixelart,
    'cinematic': _f_cinematic,
    'film_portra': _f_film_portra,
    'anime_pop': _f_anime_pop,
    'matte_fade': _f_matte_fade,
    'noir': _f_noir,
}

FILTER_NAMES = tuple(FILTERS)

# 옵션을 받는 필터 — {옵션: (기본값, 최솟값, 최댓값)} 정수. ColorPanel 의 슬라이더 범위와 같다.
# 여기 있는 필터는 알파(가중 평균용)와 프리뷰 축소 배율(pixel_scale)도 함께 받는다.
FILTER_OPTIONS = {
    'pixelart': {'pixel_size': (8, 2, 64), 'colors': (16, 0, 64)},
}


def _filter_options(name: str, raw) -> dict:
    """필터 옵션을 정수로 고르고 범위로 자른다. 모르는 키·잘못된 값·dict 가 아닌 입력은 기본값."""
    spec = FILTER_OPTIONS.get(name, {})
    given = raw if isinstance(raw, dict) else {}
    out = {}
    for key, (default, lo, hi) in spec.items():
        value = given.get(key, default)
        try:
            if isinstance(value, bool):
                raise TypeError
            number = int(round(float(value)))
        except (TypeError, ValueError, OverflowError):
            number = default
        out[key] = max(lo, min(hi, number))
    return out


def apply_filter(img: np.ndarray, name: str, strength: float = 1.0, options=None,
                 pixel_scale: float = 1.0) -> np.ndarray:
    """필터 프리셋 적용. 모르는 이름이면 ValueError (조용히 무시하지 않는다).

    options: 옵션 필터(FILTER_OPTIONS)의 값. pixel_scale: 프리뷰 축소 배율(축소본 px / 원본 px).
    """
    key = str(name or '').strip().lower()
    fn = FILTERS.get(key)
    if fn is None:
        raise ValueError(f"알 수 없는 필터: {name!r} (가능: {', '.join(FILTER_NAMES)})")
    bgr, alpha = split_alpha(img)
    if key in FILTER_OPTIONS:
        filtered = fn(bgr, alpha=alpha, pixel_scale=pixel_scale, **_filter_options(key, options))
    else:
        filtered = fn(bgr)
    return merge_alpha(_blend(bgr, filtered, strength), alpha)


# ── 마스크 영역 이동 (MovePanel) ────────────────────────────────────────────

def _fill_hole(bgr: np.ndarray, mask: np.ndarray, fill_color: str) -> np.ndarray:
    """잘라낸 자리를 채운다. 'black'/'white'는 단색, 그 외는 주변 픽셀로 inpaint."""
    out = bgr.copy()
    key = str(fill_color or 'black').strip().lower()
    if key == 'white':
        out[mask > 127] = 255
    elif key == 'black':
        out[mask > 127] = 0
    else:
        out = cv2.inpaint(out, (mask > 127).astype(np.uint8), 3, cv2.INPAINT_TELEA)
    return out


@_preserve_alpha
def heal(bgr: np.ndarray, mask: np.ndarray, radius: int = 3) -> np.ndarray:
    """복원 브러시 — 마스크로 칠한 자리를 주변 픽셀로 메운다.

    `cv2.inpaint` 는 8UC1 마스크만 받는다. 프론트가 보내는 것은 PNG 라 3~4채널로
    디코딩되므로 여기서 단일 채널로 줄인다. 크기가 다르면 최근접으로 맞춘다 —
    보간하면 마스크 가장자리에 중간값이 생겨 칠하지 않은 곳까지 지워진다.
    """
    if mask is None:
        return bgr
    if mask.ndim == 3:
        mask = mask[:, :, 0] if mask.shape[2] < 4 else cv2.cvtColor(mask, cv2.COLOR_BGRA2GRAY)
    h, w = bgr.shape[:2]
    if mask.shape[:2] != (h, w):
        mask = cv2.resize(mask, (w, h), interpolation=cv2.INTER_NEAREST)
    binary = (mask > 127).astype(np.uint8)
    if not np.any(binary):
        return bgr
    return cv2.inpaint(bgr, binary, max(1, int(radius)), cv2.INPAINT_TELEA)


def move_region(img: np.ndarray, mask: np.ndarray, dx: float = 0, dy: float = 0,
                rotation: float = 0, scale: float = 100,
                fill_color: str = 'black') -> np.ndarray:
    """마스크 영역을 잘라 이동/회전/확대해 다시 합성하고, 원래 자리는 채운다.

    rotation: 도(degree), scale: 퍼센트(100 = 등배).
    회전/확대는 마스크 영역의 무게중심을 기준으로 한다.
    """
    bgr, alpha = split_alpha(img)
    h, w = bgr.shape[:2]
    if mask is None or not np.any(mask > 127):
        return img

    binary = (mask > 127).astype(np.uint8) * 255

    # 잘라낸 자리 채우기 (원본에서 먼저)
    base = _fill_hole(bgr, binary, fill_color)

    # 이동/회전/확대 변환 — 마스크 무게중심 기준
    moments = cv2.moments(binary, binaryImage=True)
    if moments['m00'] > 0:
        cx = moments['m10'] / moments['m00']
        cy = moments['m01'] / moments['m00']
    else:
        cx, cy = w / 2.0, h / 2.0

    factor = max(0.01, float(scale) / 100.0)
    matrix = cv2.getRotationMatrix2D((cx, cy), float(rotation), factor)
    matrix[0, 2] += float(dx)
    matrix[1, 2] += float(dy)

    moved_pixels = cv2.warpAffine(bgr, matrix, (w, h), flags=cv2.INTER_LINEAR,
                                  borderMode=cv2.BORDER_CONSTANT, borderValue=(0, 0, 0))
    moved_mask = cv2.warpAffine(binary, matrix, (w, h), flags=cv2.INTER_NEAREST,
                                borderMode=cv2.BORDER_CONSTANT, borderValue=0)

    keep = moved_mask > 127
    out = base
    out[keep] = moved_pixels[keep]

    if alpha is not None:
        alpha_base = _fill_hole(cv2.cvtColor(alpha, cv2.COLOR_GRAY2BGR), binary, 'black')[:, :, 0]
        alpha_moved = cv2.warpAffine(alpha, matrix, (w, h), flags=cv2.INTER_NEAREST,
                                     borderMode=cv2.BORDER_CONSTANT, borderValue=0)
        alpha_base[keep] = alpha_moved[keep]
        alpha = alpha_base
    return merge_alpha(out, alpha)


# ── 원근 보정 (perspective) ─────────────────────────────────────────────────

def perspective(img: np.ndarray, corners, width=None, height=None) -> np.ndarray:
    """네 꼭짓점을 직사각형으로 편다.

    corners: [[x,y] x4] — 좌상, 우상, 우하, 좌하 순서.
    """
    pts = np.array(corners, dtype=np.float32)
    if pts.shape != (4, 2):
        raise ValueError(f"perspective: 꼭짓점 4개가 필요합니다 (받음: {pts.shape})")

    if width is None or height is None:
        # 대변 길이의 최댓값으로 출력 크기 추정
        widths = [np.linalg.norm(pts[1] - pts[0]), np.linalg.norm(pts[2] - pts[3])]
        heights = [np.linalg.norm(pts[3] - pts[0]), np.linalg.norm(pts[2] - pts[1])]
        width = int(max(widths)) if width is None else int(width)
        height = int(max(heights)) if height is None else int(height)
    width = max(1, int(width))
    height = max(1, int(height))

    dst = np.array([[0, 0], [width - 1, 0], [width - 1, height - 1], [0, height - 1]],
                   dtype=np.float32)
    matrix = cv2.getPerspectiveTransform(pts, dst)
    return cv2.warpPerspective(img, matrix, (width, height), flags=cv2.INTER_LINEAR)


# ── 레이어 병합 (DrawPanel) ─────────────────────────────────────────────────

def flatten(img: np.ndarray, overlay_bgra=None, opacity: float = 1.0) -> np.ndarray:
    """드로잉 오버레이(BGRA)를 베이스 이미지에 알파 합성.

    overlay가 없으면 원본을 그대로 돌려준다(그릴 게 없으면 병합도 없음).
    """
    if overlay_bgra is None:
        return img
    base_bgr, base_alpha = split_alpha(img)
    h, w = base_bgr.shape[:2]

    over = overlay_bgra
    if over.shape[:2] != (h, w):
        over = cv2.resize(over, (w, h), interpolation=cv2.INTER_LINEAR)
    if over.ndim == 3 and over.shape[2] == 4:
        over_bgr = over[:, :, :3].astype(np.float32)
        over_a = (over[:, :, 3].astype(np.float32) / 255.0) * max(0.0, min(1.0, float(opacity)))
    else:
        over_bgr = over[:, :, :3].astype(np.float32)
        over_a = np.full((h, w), max(0.0, min(1.0, float(opacity))), dtype=np.float32)

    over_a3 = over_a[:, :, None]
    out = _clip8(base_bgr.astype(np.float32) * (1 - over_a3) + over_bgr * over_a3)

    if base_alpha is not None:
        # 오버레이가 불투명하게 덮은 곳은 알파도 불투명해진다
        merged_a = _clip8(np.maximum(base_alpha.astype(np.float32), over_a * 255.0))
        return merge_alpha(out, merged_a)
    return out


# ── 자유 각도 회전 (수평 맞추기) ─────────────────────────────────────────────

def _rotated_rect_with_max_area(w: int, h: int, angle_rad: float) -> tuple[int, int]:
    """회전한 직사각형 안에 들어가는 최대 축정렬 사각형 (w, h)."""
    if w <= 0 or h <= 0:
        return max(1, w), max(1, h)
    width_is_longer = w >= h
    side_long, side_short = (w, h) if width_is_longer else (h, w)
    sin_a = abs(np.sin(angle_rad))
    cos_a = abs(np.cos(angle_rad))
    if side_short <= 2.0 * sin_a * cos_a * side_long or abs(sin_a - cos_a) < 1e-10:
        x = 0.5 * side_short
        wr, hr = (x / sin_a, x / cos_a) if width_is_longer else (x / cos_a, x / sin_a)
    else:
        cos_2a = cos_a * cos_a - sin_a * sin_a
        wr = (w * cos_a - h * sin_a) / cos_2a
        hr = (h * cos_a - w * sin_a) / cos_2a
    return max(1, int(round(wr))), max(1, int(round(hr)))


def rotate_angle(img: np.ndarray, angle_deg: float = 0.0, auto_crop: bool = True) -> np.ndarray:
    """임의 각도(-45°~+45°) 회전. 양수 = 시계 방향(직관적 수평 보정).

    auto_crop=True 이면 회전 뒤 모서리 여백이 없도록 최대 내접 사각형으로 자동 크롭한다.
    """
    angle = max(-45.0, min(45.0, float(angle_deg or 0.0)))
    if abs(angle) < 1e-4:
        return img
    h, w = img.shape[:2]
    # OpenCV getRotationMatrix2D 는 양수가 반시계 방향이라 부호를 뒤집어 시계 방향을 양수로 맞춘다
    mat = cv2.getRotationMatrix2D((w / 2.0, h / 2.0), -angle, 1.0)
    if auto_crop:
        rotated = cv2.warpAffine(img, mat, (w, h), flags=cv2.INTER_CUBIC,
                                 borderMode=cv2.BORDER_REFLECT_101)
        cw, ch = _rotated_rect_with_max_area(w, h, np.deg2rad(angle))
        x1 = max(0, (w - cw) // 2)
        y1 = max(0, (h - ch) // 2)
        return rotated[y1:y1 + ch, x1:x1 + cw].copy()

    # 전체 포함 캔버스 확장 (투명 배경 또는 검은 배경)
    rad = np.deg2rad(abs(angle))
    cos_a, sin_a = float(np.cos(rad)), float(np.sin(rad))
    nw = max(1, int(round(w * cos_a + h * sin_a)))
    nh = max(1, int(round(h * cos_a + w * sin_a)))
    mat[0, 2] += (nw - w) / 2.0
    mat[1, 2] += (nh - h) / 2.0
    if img.ndim == 3 and img.shape[2] == 4:
        return cv2.warpAffine(img, mat, (nw, nh), flags=cv2.INTER_CUBIC,
                              borderMode=cv2.BORDER_CONSTANT, borderValue=(0, 0, 0, 0))
    return cv2.warpAffine(img, mat, (nw, nh), flags=cv2.INTER_CUBIC,
                          borderMode=cv2.BORDER_CONSTANT, borderValue=(0, 0, 0))


# ── 캔버스 확장 (Outpaint 여백 패딩) ────────────────────────────────────────

MAX_EXPAND_PAD = 2048
MAX_EXPAND_EDGE = 8192


def _clamp_pad(val) -> int:
    try:
        return max(0, min(MAX_EXPAND_PAD, int(round(float(val or 0)))))
    except (TypeError, ValueError):
        return 0


def expand_canvas(
    img: np.ndarray,
    top: int = 0,
    right: int = 0,
    bottom: int = 0,
    left: int = 0,
    fill_mode: str = 'reflect',
) -> np.ndarray:
    """상·하·좌·우 캔버스 여백을 확장한다(아웃페인팅 준비용).

    fill_mode: 'reflect'(기본, 자연스러운 경계) | 'edge'(가장자리 반복) |
               'transparent'(알파 0) | 'black' | 'white'
    """
    t, r, b, l = _clamp_pad(top), _clamp_pad(right), _clamp_pad(bottom), _clamp_pad(left)
    if t == 0 and r == 0 and b == 0 and l == 0:
        return img
    h, w = img.shape[:2]
    if w + l + r > MAX_EXPAND_EDGE or h + t + b > MAX_EXPAND_EDGE:
        raise ValueError(f'캔버스 확장 결과는 최대 {MAX_EXPAND_EDGE}px 까지만 지원합니다')
    mode = str(fill_mode or 'reflect').strip().lower()
    if mode == 'transparent':
        bgr, alpha = split_alpha(img)
        if alpha is None:
            alpha = np.full((h, w), 255, dtype=np.uint8)
        bgra = merge_alpha(bgr, alpha)
        return cv2.copyMakeBorder(bgra, t, b, l, r, cv2.BORDER_CONSTANT, value=(0, 0, 0, 0))
    if mode == 'black':
        val = (0, 0, 0, 255) if (img.ndim == 3 and img.shape[2] == 4) else (0, 0, 0)
        return cv2.copyMakeBorder(img, t, b, l, r, cv2.BORDER_CONSTANT, value=val)
    if mode == 'white':
        val = (255, 255, 255, 255) if (img.ndim == 3 and img.shape[2] == 4) else (255, 255, 255)
        return cv2.copyMakeBorder(img, t, b, l, r, cv2.BORDER_CONSTANT, value=val)
    if mode == 'edge':
        return cv2.copyMakeBorder(img, t, b, l, r, cv2.BORDER_REPLICATE)
    # 기본 'reflect' — 패딩이 원본 변보다 크면 edge 로 안전 폴백
    if t >= h or b >= h or l >= w or r >= w:
        return cv2.copyMakeBorder(img, t, b, l, r, cv2.BORDER_REPLICATE)
    return cv2.copyMakeBorder(img, t, b, l, r, cv2.BORDER_REFLECT_101)


def expand_canvas_mask(
    orig_w: int,
    orig_h: int,
    top: int = 0,
    right: int = 0,
    bottom: int = 0,
    left: int = 0,
    overlap: int = 16,
) -> np.ndarray:
    """확장된 여백 영역을 흰색(255)으로 칠한 아웃페인팅용 마스크 생성.

    overlap > 0 이면 새 여백이 맞닿은 원본 테두리 안쪽으로 overlap px 만큼 겹쳐
    인페인트 경계가 자연스럽게 이어지게 한다.
    """
    t, r, b, l = _clamp_pad(top), _clamp_pad(right), _clamp_pad(bottom), _clamp_pad(left)
    nh = orig_h + t + b
    nw = orig_w + l + r
    mask = np.full((nh, nw), 255, dtype=np.uint8)
    ov = max(0, min(64, int(round(float(overlap or 0)))))
    kx1 = l + (ov if l > 0 else 0)
    ky1 = t + (ov if t > 0 else 0)
    kx2 = l + orig_w - (ov if r > 0 else 0)
    ky2 = t + orig_h - (ov if b > 0 else 0)
    if kx2 > kx1 and ky2 > ky1:
        mask[ky1:ky2, kx1:kx2] = 0
    return mask
