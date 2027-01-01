"""Editor v5 신규 백엔드 연산·내보내기 옵션 단위 테스트 (Qt 비의존)."""
from __future__ import annotations

import os
import tempfile
import unittest

import numpy as np
from PIL import Image, PngImagePlugin

from core.editor_ops import (
    FILTERS,
    apply_filter,
    blend_with_mask,
    color_adjust_extended,
    expand_canvas,
    expand_canvas_mask,
    hsl_adjust,
    rotate_angle,
)
from core.editor_save import (
    SourceMetadata,
    encode_image,
    estimate_export_bytes,
    read_source_metadata,
    save_edited_image,
)


class EditorV5OpsTests(unittest.TestCase):
    def _sample_bgr(self, h=64, w=80) -> np.ndarray:
        img = np.zeros((h, w, 3), dtype=np.uint8)
        img[:, :w // 2] = (40, 80, 210)   # warm red-orange half
        img[:, w // 2:] = (210, 120, 40)  # cool blue half
        img[:h // 4, :] = 235             # highlight strip
        img[3 * h // 4:, :] = 20          # shadow strip
        return img

    def test_blend_with_mask_respects_mask_and_feather(self):
        orig = np.full((40, 40, 3), 20, dtype=np.uint8)
        proc = np.full((40, 40, 3), 220, dtype=np.uint8)
        mask = np.zeros((40, 40), dtype=np.uint8)
        mask[10:30, 10:30] = 255

        hard = blend_with_mask(orig, proc, mask, feather=0)
        self.assertEqual(int(hard[0, 0, 0]), 20)
        self.assertEqual(int(hard[20, 20, 0]), 220)

        soft = blend_with_mask(orig, proc, mask, feather=6)
        self.assertGreater(int(soft[10, 20, 0]), 20)
        self.assertLess(int(soft[10, 20, 0]), 220)

    def test_color_adjust_extended_highlights_shadows_sharpen_grain(self):
        bgr = self._sample_bgr()
        hi_down = color_adjust_extended(bgr, highlights=-80)
        self.assertLess(float(hi_down[:16, :].mean()), float(bgr[:16, :].mean()))

        sh_up = color_adjust_extended(bgr, shadows=80)
        self.assertGreater(float(sh_up[48:, :].mean()), float(bgr[48:, :].mean()))

        sharp = color_adjust_extended(bgr, sharpen=60, sharpen_radius=1.2)
        self.assertEqual(sharp.shape, bgr.shape)
        self.assertFalse(np.array_equal(sharp, bgr))

        grain = color_adjust_extended(bgr, grain=50)
        self.assertEqual(grain.shape, bgr.shape)
        self.assertFalse(np.array_equal(grain, bgr))

        # 알파 채널 보존
        bgra = np.dstack([bgr, np.full((64, 80), 177, dtype=np.uint8)])
        out = color_adjust_extended(bgra, highlights=-30, shadows=30, sharpen=20, grain=10)
        self.assertEqual(out.shape[2], 4)
        self.assertTrue(np.all(out[:, :, 3] == 177))

    def test_hsl_adjust_targets_requested_color_band(self):
        bgr = self._sample_bgr()
        desat_red = hsl_adjust(bgr, {'red': {'h': 0, 's': -100, 'l': 0}})
        # Red left half changes noticeably; blue right half stays nearly identical
        left_diff = np.abs(desat_red[20:44, 5:35].astype(float) - bgr[20:44, 5:35].astype(float)).mean()
        right_diff = np.abs(desat_red[20:44, 45:75].astype(float) - bgr[20:44, 45:75].astype(float)).mean()
        self.assertGreater(left_diff, 25.0)
        self.assertLess(right_diff, 3.0)

    def test_new_look_presets_exist_and_run_cleanly(self):
        bgr = self._sample_bgr()
        for name in ('cinematic', 'film_portra', 'anime_pop', 'matte_fade', 'noir'):
            self.assertIn(name, FILTERS)
            out = apply_filter(bgr, name, strength=0.8)
            self.assertEqual(out.shape, bgr.shape)
            self.assertFalse(np.array_equal(out, bgr))

    def test_rotate_angle_auto_crop_and_full_canvas(self):
        bgr = self._sample_bgr(100, 120)
        cropped = rotate_angle(bgr, 12.0, auto_crop=True)
        self.assertLess(cropped.shape[0], 100)
        self.assertLess(cropped.shape[1], 120)
        self.assertGreater(cropped.shape[0], 50)

        full = rotate_angle(bgr, 12.0, auto_crop=False)
        self.assertGreater(full.shape[0], 100)
        self.assertGreater(full.shape[1], 120)

    def test_expand_canvas_and_outpaint_mask(self):
        bgr = self._sample_bgr(40, 50)
        exp = expand_canvas(bgr, top=10, right=20, bottom=15, left=5, fill_mode='transparent')
        self.assertEqual(exp.shape, (65, 75, 4))
        self.assertEqual(int(exp[0, 0, 3]), 0)
        self.assertEqual(int(exp[10, 5, 3]), 255)

        exp_ref = expand_canvas(bgr, top=10, right=20, bottom=0, left=0, fill_mode='reflect')
        self.assertEqual(exp_ref.shape, (50, 70, 3))

        mask = expand_canvas_mask(50, 40, top=10, right=20, bottom=0, left=0, overlap=4)
        self.assertEqual(mask.shape, (50, 70))
        self.assertEqual(int(mask[2, 2]), 255)      # top padding
        self.assertEqual(int(mask[20, 65]), 255)    # right padding
        self.assertEqual(int(mask[30, 10]), 0)      # protected interior
        self.assertEqual(int(mask[11, 10]), 255)    # 4px overlap along top edge

    def test_save_quality_and_strip_metadata_and_estimate(self):
        with tempfile.TemporaryDirectory() as td:
            src = os.path.join(td, 'orig.png')
            dst_keep = os.path.join(td, 'keep.png')
            dst_strip = os.path.join(td, 'strip.png')
            dst_jpg_hi = os.path.join(td, 'hi.jpg')
            dst_jpg_lo = os.path.join(td, 'lo.jpg')

            arr = np.random.default_rng(7).integers(0, 255, size=(96, 96, 3), dtype=np.uint8)
            info = PngImagePlugin.PngInfo()
            info.add_text('parameters', 'secret prompt\nSteps: 20')
            Image.fromarray(arr).save(src, format='PNG', pnginfo=info)

            save_edited_image(src, dst_keep, metadata_path=src, strip_metadata=False)
            self.assertIn('secret prompt', read_source_metadata(dst_keep).parameters)

            save_edited_image(src, dst_strip, metadata_path=src, strip_metadata=True)
            self.assertEqual(read_source_metadata(dst_strip).parameters, '')

            r_hi = save_edited_image(src, dst_jpg_hi, quality=96)
            r_lo = save_edited_image(src, dst_jpg_lo, quality=55)
            self.assertGreater(r_hi['bytes'], r_lo['bytes'])

            est = estimate_export_bytes(src, 'JPEG', quality=55, strip_metadata=True)
            self.assertEqual(est['format'], 'JPEG')
            self.assertEqual(est['width'], 96)
            self.assertGreater(est['bytes'], 100)


if __name__ == '__main__':
    unittest.main()
