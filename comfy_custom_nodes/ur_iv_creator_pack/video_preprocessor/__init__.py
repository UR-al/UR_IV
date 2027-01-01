import itertools
import math
import os
import sys

import av
import comfy.utils
import comfy.model_management
import folder_paths
import numpy as np
import torch
from PIL import Image, ImageDraw


def _motion_frames(frames, fps):
    """Render joints on a fresh canvas; source RGB pixels never reach H3."""
    dependency_path = os.path.join(folder_paths.base_path, 'gemma-motion-deps')
    if os.path.isdir(dependency_path) and dependency_path not in sys.path:
        sys.path.append(dependency_path)
    try:
        import mediapipe as mp
    except ImportError as error:
        raise ValueError('움직임 추출 구성요소가 없습니다. Setup-MotionMode.ps1을 실행해 주세요.') from error
    model = os.path.join(folder_paths.models_dir, 'pose', 'pose_landmarker_full.task')
    if not os.path.isfile(model):
        raise ValueError('움직임 추출 포즈 모델이 없습니다. Setup-MotionMode.ps1을 실행해 주세요.')
    options = mp.tasks.vision.PoseLandmarkerOptions(
        base_options=mp.tasks.BaseOptions(model_asset_path=model),
        running_mode=mp.tasks.vision.RunningMode.VIDEO, num_poses=1)
    # Body and simple head direction only: no facial mesh or appearance pixels.
    edges = [(11,12),(11,13),(13,15),(12,14),(14,16),(11,23),(12,24),
             (23,24),(23,25),(25,27),(24,26),(26,28),(27,31),(28,32),(0,7),(0,8)]
    output, detected = [], 0
    progress = comfy.utils.ProgressBar(len(frames))
    with mp.tasks.vision.PoseLandmarker.create_from_options(options) as detector:
        for index, frame in enumerate(frames):
            comfy.model_management.throw_exception_if_processing_interrupted()
            result = detector.detect_for_video(
                mp.Image(image_format=mp.ImageFormat.SRGB, data=frame), round(index * 1000 / fps))
            height, width = frame.shape[:2]
            canvas = Image.new('RGB', (width, height), (0, 0, 0))
            draw = ImageDraw.Draw(canvas)
            if result.pose_landmarks:
                landmarks = result.pose_landmarks[0]
                visible = lambda i: landmarks[i].visibility >= .5 and landmarks[i].presence >= .5
                if sum(visible(i) for i in [11,12,13,14,15,16,23,24,25,26,27,28]) >= 4:
                    detected += 1
                    for a, b in edges:
                        if visible(a) and visible(b):
                            points = [(round(landmarks[i].x * width), round(landmarks[i].y * height)) for i in (a,b)]
                            color = (80,220,255) if a % 2 else (255,170,80)
                            draw.line(points, fill=color, width=max(2, width // 160))
            output.append(np.asarray(canvas).copy())
            progress.update_absolute(index + 1, len(frames))
    if detected < max(1, math.ceil(len(frames) * .5)):
        raise ValueError('영상의 절반 이상에서 사람 동작을 찾지 못했습니다. 한 사람의 몸이 잘 보이는 영상을 선택해 주세요. 원본 영상으로 대체하지 않습니다.')
    return output


def _aligned_reference_size(width, height, megapixels):
    target_pixels = max(0.01, float(megapixels)) * 1024 * 1024
    scale = min(1.0, math.sqrt(target_pixels / max(1, width * height)))
    scaled_width = max(32, int(round(width * scale / 32)) * 32)
    scaled_height = max(32, int(round(height * scale / 32)) * 32)
    return scaled_width, scaled_height


def _decode_audio(source, duration):
    sample_rate = 48000
    try:
        with av.open(source, mode="r") as container:
            if not container.streams.audio:
                return {"waveform": torch.zeros((1, 2, 1), dtype=torch.float32), "sample_rate": sample_rate}

            audio_stream = container.streams.audio[0]
            sample_rate = int(audio_stream.sample_rate or 48000)
            resampler = av.audio.resampler.AudioResampler(format="fltp", layout="stereo", rate=sample_rate)
            chunks = []
            for packet in container.demux(audio_stream):
                for frame in itertools.chain.from_iterable(map(resampler.resample, packet.decode())):
                    if frame.time is not None and float(frame.time) >= duration:
                        break
                    chunks.append(frame.to_ndarray())
                else:
                    continue
                break

            if not chunks:
                return {"waveform": torch.zeros((1, 2, 1), dtype=torch.float32), "sample_rate": sample_rate}
            data = np.concatenate(chunks, axis=1)
            data = data[..., :max(1, int(duration * sample_rate))]
            waveform = torch.from_numpy(np.ascontiguousarray(data)).unsqueeze(0).float()
            return {"waveform": waveform, "sample_rate": sample_rate}
    except Exception:
        return {"waveform": torch.zeros((1, 2, 1), dtype=torch.float32), "sample_rate": sample_rate}


class GemmaVideoReferencePreprocessor:
    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "file": ("STRING", {"default": ""}),
                "megapixels": ("FLOAT", {"default": 0.2, "min": 0.01, "max": 1.0, "step": 0.01}),
                "fps": ("FLOAT", {"default": 24.0, "min": 1.0, "max": 60.0, "step": 1.0}),
                "duration": ("FLOAT", {"default": 10.0, "min": 0.1, "max": 149.0, "step": 0.1}),
                "include_audio": ("BOOLEAN", {"default": False}),
            },
            "optional": {"motion_only": ("BOOLEAN", {"default": False})}
        }

    RETURN_TYPES = ("IMAGE", "AUDIO")
    RETURN_NAMES = ("images", "audio")
    FUNCTION = "preprocess"
    CATEGORY = "Gemma Studio/video"

    def preprocess(self, file, megapixels, fps, duration, include_audio=False, motion_only=False):
        if not folder_paths.exists_annotated_filepath(file):
            raise ValueError(f"참조 영상 파일을 찾지 못했습니다: {file}")
        source = folder_paths.get_annotated_filepath(file)

        frames = []
        target_fps = max(1.0, min(24.0, float(fps)))
        duration = max(0.1, float(duration))
        frame_limit = max(1, int(math.ceil(duration * target_fps)))
        progress = comfy.utils.ProgressBar(frame_limit)

        try:
            container = av.open(source, mode="r")
        except Exception as error:
            raise ValueError(f"참조 영상을 열 수 없습니다: {error}") from error

        with container:
            if not container.streams.video:
                raise ValueError("참조 영상에 영상 스트림이 없습니다.")
            stream = container.streams.video[0]
            try:
                stream.thread_type = "AUTO"
            except Exception:
                pass
            source_fps = float(stream.average_rate) if stream.average_rate else target_fps
            output_width, output_height = _aligned_reference_size(stream.width, stream.height, megapixels)
            next_sample_time = 0.0
            first_time = None
            decoded_index = 0
            previous_image = None
            pending_frame = None
            previous_end = 0.0

            def materialize_pending():
                nonlocal previous_image, pending_frame
                if pending_frame is None:
                    return
                frame_to_convert = pending_frame
                pending_frame = None
                try:
                    resized = frame_to_convert.reformat(width=output_width, height=output_height, format="rgb24")
                    image = resized.to_ndarray()
                    if getattr(frame_to_convert, "rotation", 0):
                        rotations = int(round(frame_to_convert.rotation / 90.0)) % 4
                        if rotations:
                            image = np.rot90(image, k=rotations, axes=(0, 1)).copy()
                    previous_image = np.ascontiguousarray(image)
                except Exception:
                    pass

            def append_until(end_time):
                nonlocal next_sample_time
                limit = min(duration, end_time) - 1e-6
                if next_sample_time < limit and len(frames) < frame_limit:
                    materialize_pending()
                while previous_image is not None and next_sample_time < limit and len(frames) < frame_limit:
                    frames.append(previous_image)
                    next_sample_time = len(frames) / target_fps
                    progress.update_absolute(len(frames), frame_limit)

            for frame in container.decode(stream):
                comfy.model_management.throw_exception_if_processing_interrupted()
                timestamp = float(frame.time) if frame.time is not None else decoded_index / max(source_fps, 1.0)
                decoded_index += 1
                if first_time is None:
                    first_time = timestamp
                relative_time = max(0.0, timestamp - first_time)
                # Each source image covers its timestamp up to the next source image.
                # Repeat low-FPS frames on the target clock instead of speeding them up.
                append_until(relative_time)
                if relative_time >= duration or len(frames) >= frame_limit:
                    break

                pending_frame = frame
                frame_duration = getattr(frame, "duration", 0)
                time_base = getattr(frame, "time_base", None)
                frame_seconds = float(frame_duration * time_base) if frame_duration and time_base else 1.0 / max(source_fps, 1.0)
                previous_end = relative_time + max(0.0, frame_seconds)
            # EOF covers only the last source frame's duration, never the requested duration.
            append_until(previous_end)

        if not frames:
            raise ValueError("참조 영상에서 호환되는 프레임을 읽지 못했습니다. 영상 코덱이 손상되었을 수 있습니다.")

        if motion_only:
            frames = _motion_frames(frames, target_fps)

        # H3 requires at least five reference frames, even for a shorter source.
        while len(frames) < 5:
            frames.append(frames[-1].copy())

        # The reference node truncates down to 17*n+5. Pad only to the next
        # valid block so the last real motion/expression frames are not lost.
        alignment_count = (5 - len(frames)) % 17
        frames.extend(frames[-1].copy() for _ in range(alignment_count))

        images = torch.from_numpy(np.stack(frames, axis=0)).float().div_(255.0)
        audio = _decode_audio(source, duration) if include_audio else {
            "waveform": torch.zeros((1, 2, 1), dtype=torch.float32),
            "sample_rate": 48000,
        }
        progress.update_absolute(frame_limit, frame_limit)
        return images, audio


NODE_CLASS_MAPPINGS = {
    "GemmaVideoReferencePreprocessor": GemmaVideoReferencePreprocessor,
}

NODE_DISPLAY_NAME_MAPPINGS = {
    "GemmaVideoReferencePreprocessor": "Gemma Studio Reference Video Optimizer",
}


class GemmaIdentityPersonCrop:
    """Crop the detected person, without inventing a face crop or stretching it."""
    @classmethod
    def INPUT_TYPES(cls):
        return {'required': {'image': ('IMAGE',), 'bboxes': ('BOUNDING_BOX',)}}

    RETURN_TYPES = ('IMAGE',)
    FUNCTION = 'crop'
    CATEGORY = 'Gemma Studio/video'

    def crop(self, image, bboxes):
        boxes = bboxes[0] if isinstance(bboxes, list) and bboxes else []
        if not isinstance(boxes, list) or len(boxes) != 1:
            raise ValueError('기준 이미지에서 한 사람을 찾지 못했습니다. 한 사람만 있는 이미지로 바꾸거나 인물 영역 참조를 꺼 주세요.')
        box = boxes[0]
        x, y, w, h = (float(box[k]) for k in ('x', 'y', 'width', 'height'))
        if not all(math.isfinite(v) for v in (x, y, w, h)) or min(w, h) <= 0:
            raise ValueError('기준 이미지의 인물 영역이 올바르지 않습니다.')
        height, width = image.shape[1:3]
        # Modest margin retains hair/outfit edges, rather than the entire scene.
        left, top = max(0, math.floor(x - w * .06)), max(0, math.floor(y - h * .04))
        right, bottom = min(width, math.ceil(x + w * 1.06)), min(height, math.ceil(y + h * 1.04))
        if right - left < 16 or bottom - top < 16:
            raise ValueError('인물이 너무 작게 보입니다. 인물이 더 크게 보이는 기준 이미지를 선택해 주세요.')
        return (image[:1, top:bottom, left:right, :].contiguous(),)


NODE_CLASS_MAPPINGS['GemmaIdentityPersonCrop'] = GemmaIdentityPersonCrop


class GemmaIdentityAppearanceCrop:
    """Use detected facial landmarks, never a guessed fraction of a body box."""
    @classmethod
    def INPUT_TYPES(cls):
        return {'required': {'image': ('IMAGE',), 'keypoints': ('POSE_KEYPOINT',)}}

    RETURN_TYPES = ('IMAGE',)
    FUNCTION = 'crop'
    CATEGORY = 'Gemma Studio/video'

    def crop(self, image, keypoints):
        frame = keypoints[0] if keypoints else {}
        people = frame.get('people', [])
        if len(people) != 1:
            raise ValueError('기준 이미지에서 한 사람의 얼굴을 찾을 수 없습니다. 얼굴이 잘 보이는 이미지를 선택해 주세요.')
        points = np.asarray(people[0].get('face_keypoints_2d', []), dtype=np.float64)
        if points.size != 70 * 3:
            raise ValueError('기준 이미지의 얼굴 검출 결과가 올바르지 않습니다.')
        points = points.reshape(70, 3)[:68].copy()
        height, width = image.shape[1:3]
        cw, ch = float(frame.get('canvas_width', 0)), float(frame.get('canvas_height', 0))
        if not math.isfinite(cw + ch) or min(cw, ch) <= 0:
            raise ValueError('기준 이미지의 얼굴 좌표 크기가 올바르지 않습니다.')
        points[:, 0] *= width / cw
        points[:, 1] *= height / ch
        valid = np.isfinite(points).all(axis=1) & (points[:, 2] >= .5)
        valid &= (points[:, 0] >= 0) & (points[:, 0] < width) & (points[:, 1] >= 0) & (points[:, 1] < height)
        if valid.sum() < 36:
            raise ValueError('기준 이미지의 얼굴이 가려지거나 너무 작습니다. 얼굴이 잘 보이는 이미지를 선택하거나 얼굴 중심 참조를 꺼 주세요.')
        low, high = points[valid, :2].min(axis=0), points[valid, :2].max(axis=0)
        fw, fh = high - low
        if min(fw, fh) < 12 or not .25 < fw / fh < 3:
            raise ValueError('기준 이미지의 얼굴 영역이 너무 작거나 불안정합니다. 다른 이미지를 선택해 주세요.')
        # Include hair, ears and a little neck; omit torso/limbs and scene framing.
        left, right = max(0, math.floor(low[0] - fw * .35)), min(width, math.ceil(high[0] + fw * .35))
        top, bottom = max(0, math.floor(low[1] - fh * .65)), min(height, math.ceil(high[1] + fh * .2))
        return (image[:1, top:bottom, left:right, :].contiguous(),)


NODE_CLASS_MAPPINGS['GemmaIdentityAppearanceCrop'] = GemmaIdentityAppearanceCrop
NODE_DISPLAY_NAME_MAPPINGS['GemmaIdentityPersonCrop'] = 'Gemma Identity Person Crop'
NODE_DISPLAY_NAME_MAPPINGS['GemmaIdentityAppearanceCrop'] = 'Gemma Identity Appearance Crop'
