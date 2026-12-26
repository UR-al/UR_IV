"""Lossless on-disk cache for MiniMax H3 conditioning.

Adapted from pepikir/minimax-h3-speedup (MIT). Files are created locally by
Gemma Studio and loaded with PyTorch's restricted weights-only loader.
"""

import os
import copy
import json

import folder_paths
import torch


CACHE_DIR = os.path.join(folder_paths.get_output_directory(), "h3_cache")
CACHE_SUFFIX = ".cond.pt"
MAX_CACHE_FILES = 32


class GemmaH3IdentityPriority:
    @classmethod
    def INPUT_TYPES(cls):
        return {'required': {'conditioning': ('CONDITIONING',)}}

    RETURN_TYPES = ('CONDITIONING',)
    FUNCTION = 'filter'
    CATEGORY = 'Gemma Studio/video'

    def filter(self, conditioning):
        # Keep the text encoder's video interpretation but exclude source-video
        # appearance latents from DiT reference tokens. Never mutate cached input.
        result = []
        for embedding, metadata in conditioning:
            updated = dict(metadata)
            refs = metadata.get('minimax_refs', [])
            images = [ref for ref in refs if ref.get('kind') == 'image']
            if not images:
                raise ValueError('기준 이미지 인물 우선 방식에 필요한 기준 이미지 인코딩이 없습니다.')
            updated['minimax_refs'] = images
            result.append([embedding, updated])
        return (result,)


def refine_pose_sequence(keypoints):
    """Filter jitter and bridge brief, bounded gaps in a single person's pose.

    Coordinates are absolute pixels in the SDPose/OpenPose canvas. Multi-person
    frames stay untouched so the existing ambiguity guard can still reject them.
    """
    import numpy as np
    result = copy.deepcopy(keypoints)
    if not result:
        return result
    sizes = {'pose_keypoints_2d': 18, 'foot_keypoints_2d': 6,
             'face_keypoints_2d': 70, 'hand_right_keypoints_2d': 21,
             'hand_left_keypoints_2d': 21}
    arrays = {name: np.zeros((len(result), count, 3), dtype=np.float64) for name, count in sizes.items()}
    in_frame = {name: np.zeros((len(result), count), dtype=bool) for name, count in sizes.items()}
    single = np.array([len(frame.get('people', [])) == 1 for frame in result])
    for t, frame in enumerate(result):
        if not single[t]:
            continue
        person = frame['people'][0]
        for name, count in sizes.items():
            raw = np.asarray(person.get(name, []), dtype=np.float64)
            if raw.size != count * 3:
                continue
            points = raw.reshape(count, 3).copy()
            valid = np.isfinite(points).all(axis=1) & (points[:, 0] >= 0) & (points[:, 1] >= 0)
            valid &= (points[:, 0] < frame['canvas_width']) & (points[:, 1] < frame['canvas_height'])
            points = np.nan_to_num(points, nan=0, posinf=0, neginf=0)
            points[~valid, 2] = 0
            arrays[name][t] = points
            in_frame[name][t] = valid
    body = arrays['pose_keypoints_2d']
    lengths = []
    for a, b in [(1, 8), (1, 11), (2, 5)]:
        good = (body[:, a, 2] >= .5) & (body[:, b, 2] >= .5)
        lengths.extend(np.linalg.norm(body[good, a, :2] - body[good, b, :2], axis=1).tolist())
    scale = max(8.0, float(np.median(lengths))) if lengths else max(8.0, min(result[0]['canvas_width'], result[0]['canvas_height']) * .2)

    # Keep moderately confident body joints when temporal and connected-joint
    # evidence agree. Do not promote hands/faces or isolated weak detections.
    original_body = body.copy()
    neighbors = [(1,2),(2,3),(3,4),(1,5),(5,6),(6,7),
                 (1,8),(8,9),(9,10),(1,11),(11,12),(12,13)]
    for t in range(1, len(result) - 1):
        if not single[t-1:t+2].all():
            continue
        window = original_body[t-1:t+2]
        stable = (window[:, :, 2] >= .3).all(axis=0)
        stable &= (np.linalg.norm(np.diff(window[:, :, :2], axis=0), axis=2) < scale * .35).all(axis=0)
        attached = np.zeros(18, dtype=bool)
        for a, b in neighbors:
            distance = np.linalg.norm(window[1, a, :2] - window[1, b, :2])
            if distance < scale * 2:
                attached[a] |= window[1, b, 2] >= .5
                attached[b] |= window[1, a, 2] >= .5
        chosen = stable & attached & (body[t, :, 2] < .5)
        body[t, chosen, 2] = .5

    def bridge_gaps(name, max_gap=3):
        # At 24 fps this covers at most 125 ms. Never extrapolate, cross a
        # multi-person frame, or restore a point explicitly outside the canvas.
        points = arrays[name]
        original = points.copy()
        for joint in range(points.shape[1]):
            confidence = original_body[:, joint, 2] if name == 'pose_keypoints_2d' else original[:, joint, 2]
            reliable = np.flatnonzero(confidence >= .5)
            for left, right in zip(reliable[:-1], reliable[1:]):
                gap = right - left - 1
                if not 1 <= gap <= max_gap or not single[left:right+1].all():
                    continue
                if not in_frame[name][left:right+1, joint].all():
                    continue
                start, end = original[left, joint, :2], original[right, joint, :2]
                if np.linalg.norm(end - start) > scale * .5:
                    continue
                # Require visible, stable shoulders to avoid bridging an identity
                # switch or a major occlusion. Partial lower bodies remain valid.
                shoulders = body[left:right+1, [2, 5], :]
                if not (shoulders[:, :, 2] >= .5).all():
                    continue
                if np.max(np.linalg.norm(shoulders[:, :, :2] - shoulders[0, :, :2], axis=2)) > scale * .5:
                    continue
                for t in range(left + 1, right):
                    xy = start + (end - start) * ((t - left) / (right - left))
                    width, height = result[t]['canvas_width'], result[t]['canvas_height']
                    margin = max(2, min(width, height) * .02)
                    if not (margin <= xy[0] < width - margin and margin <= xy[1] < height - margin):
                        continue
                    points[t, joint, :2] = xy
                    points[t, joint, 2] = max(.5, min(original[left, joint, 2], original[right, joint, 2]) * .9)

    bridge_gaps('pose_keypoints_2d')

    # Some SDPose/OpenPose exporters name the two hand arrays in reverse order.
    # Infer one sequence-wide assignment, never swap identities on crossed hands.
    right_name, left_name = 'hand_right_keypoints_2d', 'hand_left_keypoints_2d'
    def attachment_cost(name, wrist):
        good = (arrays[name][:, 0, 2] >= .5) & (body[:, wrist, 2] >= .5)
        if good.sum() < 3:
            return scale * 3
        return float(np.median(np.linalg.norm(arrays[name][good, 0, :2] - body[good, wrist, :2], axis=1)))
    normal = attachment_cost(right_name, 4) + attachment_cost(left_name, 7)
    swapped = attachment_cost(right_name, 7) + attachment_cost(left_name, 4)
    if swapped < normal * .65 and min(attachment_cost(right_name, 7), attachment_cost(left_name, 4)) < scale * .2:
        arrays[right_name], arrays[left_name] = arrays[left_name], arrays[right_name]
        for t, frame in enumerate(result):
            if single[t]:
                frame['people'][0]['_gemma_hand_labels_swapped'] = True

    def remove_spikes(points, radius, anchor=None):
        original = points.copy()
        xy = original[:, :, :2] if anchor is None else original[:, :, :2] - anchor[:, None, :2]
        for t in range(1, len(result) - 1):
            if not single[t-1:t+2].all():
                continue
            good = (original[t-1:t+2, :, 2] >= .5).all(axis=0)
            middle = (xy[t-1] + xy[t+1]) * .5
            isolated = (np.linalg.norm(xy[t-1] - xy[t+1], axis=1) < radius * .5)
            isolated &= np.linalg.norm(xy[t] - middle, axis=1) > radius
            chosen = good & isolated
            points[t, chosen, :2] = middle[chosen] + (anchor[t, :2] if anchor is not None else 0)
            points[t, chosen, 2] = np.minimum(original[t-1, chosen, 2], original[t+1, chosen, 2])

    remove_spikes(body, scale * .5)
    rejected = np.zeros(body.shape[:2], dtype=bool)
    # Learn each limb's typical projected length, allowing substantial foreshortening.
    for a, b in [(1, 2), (2, 3), (3, 4), (1, 5), (5, 6), (6, 7), (1, 8), (8, 9), (9, 10), (1, 11), (11, 12), (12, 13)]:
        good = (body[:, a, 2] >= .5) & (body[:, b, 2] >= .5)
        distance = np.linalg.norm(body[:, a, :2] - body[:, b, :2], axis=1)
        typical = float(np.median(distance[good])) if good.sum() >= 5 else scale
        bad = (good & (distance > max(typical * 2.2, scale * .65))) | rejected[:, a]
        body[bad, b, 2] = 0
        rejected[:, b] = bad

    for name, wrist in [('hand_right_keypoints_2d', 4), ('hand_left_keypoints_2d', 7)]:
        hand = arrays[name]
        anchor = body[:, wrist]
        root_error = np.linalg.norm(hand[:, 0, :2] - anchor[:, :2], axis=1)
        bad_hand = (anchor[:, 2] < .5) | (hand[:, 0, 2] < .5) | (root_error > scale * .35)
        hand[bad_hand, :, 2] = 0
        remove_spikes(hand, scale * .18, anchor)
        for finger in [1, 5, 9, 13, 17]:
            parent = 0
            for joint in range(finger, finger + 4):
                distance = np.linalg.norm(hand[:, joint, :2] - hand[:, parent, :2], axis=1)
                bad = (distance > scale * .35) | (hand[:, parent, 2] < .5)
                hand[bad, joint, 2] = 0
                parent = joint
        original = hand.copy()
        local = original[:, :, :2] - anchor[:, None, :2]
        for t in range(1, len(result) - 1):
            if not single[t-1:t+2].all():
                continue
            good = (original[t-1:t+2, :, 2] >= .5).all(axis=0)
            # Smooth only sub-joint jitter relative to the moving wrist, without lag.
            quiet = np.maximum(np.linalg.norm(local[t] - local[t-1], axis=1), np.linalg.norm(local[t] - local[t+1], axis=1)) < scale * .06
            chosen = good & quiet
            hand[t, chosen, :2] = (.2 * local[t-1, chosen] + .6 * local[t, chosen] + .2 * local[t+1, chosen]) + anchor[t, :2]

    face = arrays['face_keypoints_2d']
    for t in range(len(result)):
        good = face[t, :68, 2] >= .5
        if good.sum() < 36:
            face[t, :, 2] = 0
            continue
        visible = face[t, :68, :2][good]
        span = np.ptp(visible, axis=0)
        center = np.median(visible, axis=0)
        if min(span) < 8 or max(span) > scale * 1.5 or (body[t, 0, 2] >= .5 and np.linalg.norm(center - body[t, 0, :2]) > scale * .7):
            face[t, :, 2] = 0
        # Do not average facial landmarks: that would erase blinks and mouth changes.
    for t, frame in enumerate(result):
        if single[t]:
            for name in sizes:
                frame['people'][0][name] = arrays[name][t].reshape(-1).tolist()
    return result


class GemmaH3RefinePose:
    @classmethod
    def INPUT_TYPES(cls):
        return {'required': {'keypoints': ('POSE_KEYPOINT',)}, 'optional': {
            'apply_refinement': ('BOOLEAN', {'default': True}),
            'target_width': ('INT', {'default': 0, 'min': 0}),
            'target_height': ('INT', {'default': 0, 'min': 0}),
        }}

    RETURN_TYPES = ('POSE_KEYPOINT',)
    FUNCTION = 'refine'
    CATEGORY = 'minimax/controlnet'

    def refine(self, keypoints, target_width=0, target_height=0, apply_refinement=True):
        refined = refine_pose_sequence(keypoints) if apply_refinement else copy.deepcopy(keypoints)
        if target_width > 0 and target_height > 0:
            refined = fit_pose_canvas(refined, target_width, target_height)
        return (refined,)


def fit_pose_canvas(keypoints, width, height):
    """Letterbox coordinates before drawing, preventing downstream center crop."""
    result = copy.deepcopy(keypoints)
    for frame in result:
        source_width, source_height = frame['canvas_width'], frame['canvas_height']
        scale = min(width / source_width, height / source_height)
        offset_x = (width - source_width * scale) / 2
        offset_y = (height - source_height * scale) / 2
        for person in frame.get('people', []):
            for name, values in person.items():
                if not name.endswith('_keypoints_2d'):
                    continue
                for i in range(0, len(values), 3):
                    values[i] = values[i] * scale + offset_x
                    values[i+1] = values[i+1] * scale + offset_y
        frame['canvas_width'], frame['canvas_height'] = width, height
    return result


def _safe_name(name):
    value = "".join(c for c in str(name) if c.isalnum() or c in "_-.")
    return value or "h3"


def _path(name):
    return os.path.join(CACHE_DIR, os.path.basename(str(name)))


def _to_cpu(value):
    if torch.is_tensor(value):
        return value.detach().cpu()
    if isinstance(value, dict):
        return {key: _to_cpu(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_to_cpu(item) for item in value]
    if isinstance(value, tuple):
        return tuple(_to_cpu(item) for item in value)
    return value


def _prune():
    files = sorted(
        (os.path.join(CACHE_DIR, name) for name in os.listdir(CACHE_DIR) if name.endswith(CACHE_SUFFIX)),
        key=os.path.getmtime,
        reverse=True,
    )
    for stale in files[MAX_CACHE_FILES:]:
        os.remove(stale)
        pose = stale[:-len(CACHE_SUFFIX)] + '.pose.pt'
        if os.path.isfile(pose):
            os.remove(pose)
        diagnostic = stale[:-len(CACHE_SUFFIX)] + '.pose.json'
        if os.path.isfile(diagnostic):
            os.remove(diagnostic)
        preview = stale[:-len(CACHE_SUFFIX)] + '.pose-preview.png'
        if os.path.isfile(preview):
            os.remove(preview)


class GemmaH3SaveConditioning:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "conditioning": ("CONDITIONING",),
            "filename": ("STRING", {"default": "h3"}),
        }}

    RETURN_TYPES = ()
    FUNCTION = "save"
    OUTPUT_NODE = True
    CATEGORY = "minimax/cache"

    def save(self, conditioning, filename):
        os.makedirs(CACHE_DIR, exist_ok=True)
        final_path = _path(f"{_safe_name(filename)}{CACHE_SUFFIX}")
        temporary_path = final_path + ".tmp"
        torch.save(_to_cpu(conditioning), temporary_path)
        os.replace(temporary_path, final_path)
        _prune()
        return {"ui": {"text": [f"cached {os.path.basename(final_path)}"]}}


class GemmaH3LoadConditioning:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"file_name": ("STRING", {"default": ""})}}

    RETURN_TYPES = ("CONDITIONING",)
    FUNCTION = "load"
    CATEGORY = "minimax/cache"

    @classmethod
    def IS_CHANGED(cls, file_name):
        cache_path = _path(file_name)
        return os.path.getmtime(cache_path) if os.path.isfile(cache_path) else float("nan")

    @classmethod
    def VALIDATE_INPUTS(cls, file_name):
        if os.path.basename(str(file_name)) != str(file_name):
            return "Invalid MiniMax H3 conditioning cache name."
        if not str(file_name).endswith(CACHE_SUFFIX) or not os.path.isfile(_path(file_name)):
            return "MiniMax H3 conditioning cache was not found."
        return True

    def load(self, file_name):
        return (torch.load(_path(file_name), map_location="cpu", weights_only=True),)


NODE_CLASS_MAPPINGS = {
    "GemmaH3SaveConditioning": GemmaH3SaveConditioning,
    "GemmaH3LoadConditioning": GemmaH3LoadConditioning,
}


class GemmaH3SavePose:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"images": ("IMAGE",), "keypoints": ("POSE_KEYPOINT",), "file_name": ("STRING",)}, "optional": {"raw_keypoints": ("POSE_KEYPOINT",)}}

    RETURN_TYPES = ()
    FUNCTION = "save"
    OUTPUT_NODE = True
    CATEGORY = "minimax/cache"

    def save(self, images, keypoints, file_name, raw_keypoints=None):
        if len(images) != len(keypoints):
            raise ValueError('포즈 영상과 프레임별 좌표의 길이가 다릅니다.')
        first_people = keypoints[0].get('people', []) if keypoints else []
        first_visible = [p for p in first_people if sum(float(s) >= .5 for s in p.get('pose_keypoints_2d', [])[2::3]) >= 4]
        if len(first_visible) != 1:
            raise ValueError('참조 영상 첫 프레임의 포즈를 명확히 찾지 못했습니다. 한 사람의 자세가 보이는 시점부터 영상을 잘라 주세요.')
        valid = 0
        multiple = 0
        for frame in keypoints:
            people = frame.get("people", [])
            visible = [p for p in people if sum(float(s) >= .5 for s in p.get("pose_keypoints_2d", [])[2::3]) >= 4]
            valid += bool(visible)
            multiple += len(visible) > 1
        if not keypoints or valid < len(keypoints) * .5:
            raise ValueError('영상의 절반 이상에서 포즈를 찾지 못했습니다. 한 사람의 몸이 잘 보이는 영상을 사용해 주세요.')
        if multiple > len(keypoints) * .25:
            raise ValueError('여러 사람이 겹쳐 동작 대상을 정하기 어렵습니다. 한 사람만 보이는 영상을 사용해 주세요.')
        if os.path.basename(file_name) != file_name or not file_name.endswith('.pose.pt'):
            raise ValueError('Invalid pose cache name')
        os.makedirs(CACHE_DIR, exist_ok=True)
        target = _path(file_name)
        torch.save(images.detach().cpu().clamp(0, 1).mul(255).round().to(torch.uint8), target + '.tmp')
        os.replace(target + '.tmp', target)
        if raw_keypoints is not None:
            diagnostic = target[:-3] + '.json'
            with open(diagnostic + '.tmp', 'w', encoding='utf-8') as stream:
                json.dump({'raw': raw_keypoints, 'refined': keypoints}, stream, ensure_ascii=False)
            os.replace(diagnostic + '.tmp', diagnostic)
        # Show the actual control canvas, not the source RGB or inferred motion.
        from PIL import Image
        indexes = sorted(set(round(i * (len(images) - 1) / 3) for i in range(4)))
        sheet = Image.new('RGB', (240 * len(indexes), 240), 'black')
        for column, index in enumerate(indexes):
            pixels = images[index].detach().cpu().clamp(0, 1).mul(255).round().to(torch.uint8).numpy()
            picture = Image.fromarray(pixels)
            picture.thumbnail((240, 240))
            sheet.paste(picture, (column * 240 + (240-picture.width)//2, (240-picture.height)//2))
        sheet.save(target[:-3] + '-preview.png')
        return {"ui": {"text": [f'포즈 추출 완료: {valid}/{len(keypoints)} 프레임']}}


class GemmaH3LoadPose:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"file_name": ("STRING",)}}

    RETURN_TYPES = ("IMAGE",)
    FUNCTION = "load"
    CATEGORY = "minimax/cache"

    @classmethod
    def VALIDATE_INPUTS(cls, file_name):
        return True if os.path.basename(file_name) == file_name and file_name.endswith('.pose.pt') and os.path.isfile(_path(file_name)) else 'Pose cache missing or invalid'

    @classmethod
    def IS_CHANGED(cls, file_name):
        return os.path.getmtime(_path(file_name)) if os.path.isfile(_path(file_name)) else float('nan')

    def load(self, file_name):
        if self.VALIDATE_INPUTS(file_name) is not True:
            raise ValueError('Invalid pose cache')
        return (torch.load(_path(file_name), map_location='cpu', weights_only=True).float().div_(255),)


NODE_CLASS_MAPPINGS.update({'GemmaH3SavePose': GemmaH3SavePose, 'GemmaH3LoadPose': GemmaH3LoadPose})
NODE_CLASS_MAPPINGS['GemmaH3RefinePose'] = GemmaH3RefinePose


class GemmaH3PreparedControlNet:
    """Encode the pose before sampling so the sampler retains its activation reserve.

    The upstream lazy encoder restores loaded models without the sampler's
    memory_required argument. Preparing here avoids that mid-step reload.
    """
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "model": ("MODEL",), "model_patch": ("MODEL_PATCH",), "vae": ("VAE",),
            "control_video": ("IMAGE",), "latent": ("LATENT",),
            "strength": ("FLOAT", {"default": 1.0, "min": 0.1, "max": 2.0}),
            "start_percent": ("FLOAT", {"default": 0.0}),
            "end_percent": ("FLOAT", {"default": 1.0}),
        }}

    RETURN_TYPES = ("MODEL",)
    FUNCTION = "prepare"
    CATEGORY = "minimax/controlnet"

    def prepare(self, model, model_patch, vae, control_video, latent, strength, start_percent, end_percent):
        from comfy_extras.nodes_minimax_h3 import MiniMaxH3FunControlPatch
        import comfy.model_management
        sampling = model.get_model_object("model_sampling")
        patch = MiniMaxH3FunControlPatch(
            model_patch, vae, control_video[..., :3].movedim(-1, 1), None, None,
            strength, float(sampling.percent_to_sigma(start_percent)),
            float(sampling.percent_to_sigma(end_percent)),
        )
        # No diffusion model is resident yet; only the VAE is needed here.
        comfy.model_management.unload_all_models()
        patch.prepare_control_latent(latent["samples"].unbind()[0].shape)
        comfy.model_management.unload_all_models()
        patched = model.clone()
        patch.register(patched)
        return (patched,)


NODE_CLASS_MAPPINGS['GemmaH3PreparedControlNet'] = GemmaH3PreparedControlNet

NODE_DISPLAY_NAME_MAPPINGS = {
    "GemmaH3IdentityPriority": "Gemma MiniMax H3 Identity Priority",
    "GemmaH3RefinePose": "Gemma MiniMax H3 Refine Pose",
    "GemmaH3SaveConditioning": "Gemma MiniMax H3 Save Conditioning",
    "GemmaH3LoadConditioning": "Gemma MiniMax H3 Load Conditioning",
    "GemmaH3SavePose": "Gemma MiniMax H3 Save Pose",
    "GemmaH3LoadPose": "Gemma MiniMax H3 Load Pose",
    "GemmaH3PreparedControlNet": "Gemma MiniMax H3 Prepared ControlNet",
}

NODE_CLASS_MAPPINGS['GemmaH3IdentityPriority'] = GemmaH3IdentityPriority
