"""Timestamp-based 24fps trim for the Pika workflow, with matching source audio."""
import math
import av
import numpy as np
import torch
import folder_paths
import comfy.model_management


def sizes(width, height, preview, low, detail_mode=False):
    # Upstream Video Resize: .41MP, or .26MP for Fast preview.
    scale = min(1., math.sqrt((260000 if preview else 410000) / (width * height)))
    source = (max(32, round(width * scale / 32) * 32), max(32, round(height * scale / 32) * 32))
    factor = .625 if low and not detail_mode else 1.
    output = tuple(max(32, math.floor(side * factor / 32) * 32) for side in source)
    return source, output


def read_audio(path, start, seconds):
    rate = 48000
    data = np.zeros((2, round(seconds * rate)), dtype=np.float32)
    with av.open(path) as container:
        if not container.streams.audio:
            return {'waveform': torch.from_numpy(data).unsqueeze(0), 'sample_rate': rate}
        stream = container.streams.audio[0]
        origin = float(container.start_time or 0) / av.time_base
        container.seek(int((origin + start) * av.time_base), backward=True)
        resampler = av.AudioResampler(format='fltp', layout='stereo', rate=rate)
        cursor = 0
        for frame in container.decode(stream):
            comfy.model_management.throw_exception_if_processing_interrupted()
            timestamp = float(frame.time) - origin if frame.time is not None else cursor / rate
            if timestamp > start + seconds + .1:
                break
            for audio in resampler.resample(frame):
                values = audio.to_ndarray()
                time = float(audio.time) - origin if audio.time is not None else timestamp
                offset = round((time - start) * rate)
                left, right = max(0, offset), min(data.shape[1], offset + values.shape[1])
                if right > left:
                    data[:, left:right] = values[:, left-offset:right-offset]
                cursor = offset + values.shape[1]
    return {'waveform': torch.from_numpy(data).unsqueeze(0), 'sample_rate': rate}


class GemmaPersonSwapVideo:
    @classmethod
    def INPUT_TYPES(cls):
        return {'required': {
            'file': ('STRING',), 'start_seconds': ('FLOAT', {'default': 0, 'min': 0, 'max': 86400}),
            'duration': ('FLOAT', {'default': 5, 'min': 1, 'max': 10}),
            'fast_preview': ('BOOLEAN', {'default': False}), 'low_vram': ('BOOLEAN', {'default': True}),
            'include_audio': ('BOOLEAN', {'default': True}),
        }, 'optional': {'detail_mode': ('BOOLEAN', {'default': True})}}
    RETURN_TYPES = ('IMAGE', 'AUDIO', 'INT', 'INT', 'INT')
    RETURN_NAMES = ('images', 'audio', 'width', 'height', 'length')
    FUNCTION = 'load'
    CATEGORY = 'Gemma Studio/video'

    def load(self, file, start_seconds, duration, fast_preview, low_vram, include_audio, detail_mode=True):
        if not folder_paths.exists_annotated_filepath(file):
            raise ValueError('원본 영상을 찾을 수 없습니다.')
        path = folder_paths.get_annotated_filepath(file)
        start, duration = float(start_seconds), float(duration)
        if not math.isfinite(start) or not math.isfinite(duration) or start < 0 or not 1 <= duration <= 10:
            raise ValueError('시작 시간과 1~10초 교체 구간을 확인해 주세요.')
        frames, previous = [], None
        end_time = start
        with av.open(path) as container:
            if not container.streams.video:
                raise ValueError('영상 스트림이 없습니다.')
            stream = container.streams.video[0]
            try:
                stream.thread_type = 'AUTO'
            except Exception:
                pass
            origin = float(container.start_time or 0) / av.time_base
            fps = float(stream.average_rate or 24)
            source_size, output_size = sizes(stream.width, stream.height, fast_preview, low_vram, detail_mode)
            container.seek(int((origin + start) * av.time_base), backward=True)
            pending_frame = None

            def append_until(time):
                nonlocal previous, pending_frame
                limit = min(start + duration, time) - 1e-7
                if pending_frame is not None and start + len(frames) / 24 < limit:
                    frame_to_convert = pending_frame
                    pending_frame = None
                    image = frame_to_convert.reformat(width=source_size[0], height=source_size[1], format='rgb24').to_ndarray()
                    rotation = int(round(getattr(frame_to_convert, 'rotation', 0) / 90)) % 4
                    if rotation:
                        image = np.rot90(image, k=rotation).copy()
                    previous = image
                while previous is not None and start + len(frames) / 24 < limit:
                    frames.append(previous)

            for index, frame in enumerate(container.decode(stream)):
                comfy.model_management.throw_exception_if_processing_interrupted()
                time = float(frame.time) - origin if frame.time is not None else start + index / fps
                append_until(time)
                if time >= start + duration:
                    break
                # Drop frames entirely before the trim start without converting their pixels.
                if time + 1 / fps < start:
                    continue
                pending_frame = frame
                end_time = time + (float(frame.duration * frame.time_base) if frame.duration else 1 / fps)
            append_until(end_time)
        # Same floor-to-grid as the original prompt writer; never invent a long tail at EOF.
        count = ((len(frames) - 5) // 17) * 17 + 5
        if count < 22:
            raise ValueError('선택 구간에 약 1초 이상의 영상이 필요합니다. 시작 시간을 앞당겨 주세요.')
        frames = frames[:count]
        if frames[0].shape[1] != source_size[0]:
            output_size = output_size[::-1]
        seconds = count / 24
        audio = read_audio(path, start, seconds) if include_audio else {
            'waveform': torch.zeros((1, 2, round(seconds * 48000))), 'sample_rate': 48000}
        return torch.from_numpy(np.stack(frames)).float().div_(255), audio, *output_size, count
