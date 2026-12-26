"""Single-person UX over the original AusBoss prompt writer."""
import logging
import re

import torch
import torch.nn.functional as F

from .node_h3_prompt_writer import AusBossH3PromptWriter, _core_nodes, model_asker as _base_model_asker, NEEDS_TEXT_GENERATE
from ._h3_cast_helpers import DESCRIBE_PERSON

model_asker = _base_model_asker

_SPECIAL_TOKENS = re.compile(r'<\|[^|>]+\|>')
_ABSENCE_CLAUSE = re.compile(
    r',?\s*(?:and\s+|with\s+)*\b(?:no|without)\b\s+(?:visible\s+)?[^,.;]*?(?=\s+wearing\b|[,.;]|$)',
    flags=re.I,
)
_REFUSAL_PATTERN = re.compile(
    r'^(?:i(?:\'m|\s+am)?\s+(?:sorry|unable|cannot|can\'t)|sorry[,!.\s]|unable to|cannot\s+(?:describe|identify|process|assist))',
    flags=re.I,
)


def _vlm_image(image, max_side=768):
    """Downscale huge reference images for VLM captioning only; keeps full-res image for H3."""
    if not torch.is_tensor(image) or image.ndim != 4:
        return image
    h, w = int(image.shape[1]), int(image.shape[2])
    if max(h, w) <= max_side:
        return image
    scale = max_side / float(max(h, w))
    nh = max(32, int(round(h * scale / 16)) * 16)
    nw = max(32, int(round(w * scale / 16)) * 16)
    resized = F.interpolate(image[:1].movedim(-1, 1).float(), size=(nh, nw), mode='bilinear', align_corners=False)
    return resized.movedim(1, -1).clamp(0.0, 1.0).to(dtype=image.dtype)


def _truncate_description(text, limit=1500):
    if len(text) <= limit:
        return text
    cut = text[:limit]
    for sep in ('. ', '; ', ', ', ' '):
        idx = cut.rfind(sep)
        if idx >= limit // 2:
            return cut[:idx].strip(' .,;:')
    return cut.strip(' .,;:')


def _clean_text_candidate(text):
    raw = str(text or '')
    # Strip closed <think>...</think> blocks and any unclosed <think>... truncated at max_length.
    cleaned = re.sub(r'<think>.*?</think>', '', raw, flags=re.S | re.I)
    cleaned = re.sub(r'<think>.*$', '', cleaned, flags=re.S | re.I)
    cleaned = _SPECIAL_TOKENS.sub('', cleaned)
    cleaned = ' '.join(cleaned.split()).strip(' `"\u201c\u201d')
    cleaned = re.sub(r'^(?:description|answer|output|appearance|person)\s*:\s*', '', cleaned, flags=re.I)
    cleaned = re.sub(r'^@1\s+looks like\s+', '', cleaned, flags=re.I)
    cleaned = re.sub(r'["\u201c\u201d]', '', cleaned).strip(' .')
    if not cleaned:
        return ''
    # As in upstream add_looks: naming absent facial traits can accidentally introduce them.
    # Use word boundaries so words ending in 'no' (e.g. kimono, chino) are never mangled,
    # and keep the pre-strip text if stripping removes everything.
    stripped = _ABSENCE_CLAUSE.sub('', cleaned).strip(' .,;:')
    result = stripped or cleaned
    if len(result) > 1600:
        result = _truncate_description(result, 1500)
    return result


def clean_description(text):
    result = _clean_text_candidate(text)
    if not result or len(result) > 1600:
        raise ValueError('사진 속 인물의 외형을 자동으로 읽지 못했습니다. 다른 사진을 사용하거나 고급 설정에서 외형을 직접 입력해 주세요.')
    return result


def _generate_description(clip, image, question, changes='', appearance=''):
    vlm_img = _vlm_image(image, max_side=768)
    # Respect unit-test monkeypatching of auto_prompt.model_asker.
    if model_asker is not _base_model_asker:
        return clean_description(model_asker(clip, vlm_img)(question, 180))

    generate = _core_nodes().get('TextGenerate')
    if generate is None or not hasattr(generate, 'execute'):
        raise RuntimeError(NEEDS_TEXT_GENERATE)

    simple_question = (
        "Describe the person in this picture in one short English noun phrase: "
        "hair color, hairstyle, and visible face details. Start with 'a man' or 'a woman'."
    )
    if appearance:
        simple_question += ' Base description: ' + appearance + '.'
    if changes:
        simple_question += ' Include this edit translated to English: ' + changes

    minimal_question = 'Briefly describe the hair and face of the person in this image in English.'
    if changes:
        minimal_question += ' Wearing/edit: ' + changes

    # Qwen3-VL-4B-Instruct (krea2) is a non-thinking model; thinking=True avoids injecting
    # an empty <think></think> block that can trigger immediate EOS on some images.
    attempts = [
        (question, 220, True, {'sampling_mode': 'on', 'temperature': 0.4, 'top_k': 20, 'top_p': 0.9, 'min_p': 0.0, 'repetition_penalty': 1.05, 'presence_penalty': 0.0, 'seed': 1}),
        (question, 220, True, {'sampling_mode': 'off'}),
        (simple_question, 220, False, {'sampling_mode': 'off'}),
        (minimal_question, 220, True, {'sampling_mode': 'on', 'temperature': 0.7, 'top_k': 40, 'top_p': 0.95, 'min_p': 0.0, 'repetition_penalty': 1.05, 'presence_penalty': 0.0, 'seed': 7}),
    ]
    last_raw = ''
    for prompt_text, max_len, thinking_flag, sampling in attempts:
        try:
            output = generate.execute(
                clip=clip,
                prompt=prompt_text,
                max_length=max_len,
                sampling_mode=sampling,
                image=vlm_img,
                thinking=thinking_flag,
            )
            raw = output.result[0] if output and getattr(output, 'result', None) else ''
        except Exception as err:
            logging.warning('PersonSwap AutoPrompt attempt failed: %s', err)
            continue
        last_raw = str(raw or '')
        candidate = _clean_text_candidate(last_raw)
        if candidate and not _REFUSAL_PATTERN.match(candidate):
            return candidate
        logging.warning('PersonSwap AutoPrompt retry (thinking=%s, empty_or_refusal=%r)', thinking_flag, last_raw[:120])

    # If the user already supplied a manual appearance and only wanted changes, keep their appearance as fallback.
    if appearance:
        return clean_description(appearance)
    logging.warning('PersonSwap AutoPrompt failed after retries; last raw output=%r', last_raw[:200])
    raise ValueError('사진 속 인물의 외형을 자동으로 읽지 못했습니다. 다른 사진을 사용하거나 고급 설정에서 외형을 직접 입력해 주세요.')


class GemmaPersonSwapAutoPrompt(AusBossH3PromptWriter):
    @classmethod
    def INPUT_TYPES(cls):
        return {'required': {
            'picture_1': ('IMAGE',), 'video': ('IMAGE',),
            'changes': ('STRING', {'default': '', 'multiline': True}),
            'target': ('STRING', {'default': ''}),
            'appearance': ('STRING', {'default': ''}),
            'clip_sound': ('BOOLEAN', {'default': True}),
        }, 'optional': {'clip': ('CLIP',), 'video_sound': ('AUDIO',)}}
    FUNCTION = 'prepare'

    def prepare(self, picture_1, video, changes='', target='', appearance='', clip_sound=True, clip=None, video_sound=None):
        changes, target, appearance = str(changes).strip(), str(target).strip(), str(appearance).strip()
        if not appearance or changes:
            if clip is None:
                raise ValueError('자동 인물 설명 모델이 필요합니다. 실사 탭의 Qwen3-VL 4B 인코더를 설치해 주세요.')
            question = (
                'Write ONLY one concise English noun phrase describing the replacement person for a video swap. '
                + DESCRIBE_PERSON + ' Only name visible positive traits; never list absent features. Do not guess hidden features. No preface, quotes, labels or explanation. '
            )
            if appearance:
                question += 'Use this user-supplied identity description as the basis: ' + appearance + '. '
            if changes:
                question += (
                    'The optional edit request below may be in Korean or another language. Apply it to the '
                    'replacement appearance, translate it into concise English, and include the requested '
                    'clothing/accessories changes in the SAME phrase (override the no-clothes rule for these requested changes). Preserve the face and hair from the '
                    'photo unless explicitly changed. Do not describe unrelated scenery or actions. '
                    'For clothing changes, use a wearing clause. Optional edit request: ' + changes
                )
            appearance = _generate_description(clip, picture_1, question, changes=changes, appearance=appearance)
        else:
            appearance = clean_description(appearance)
        target = target or 'the only person in the video'
        script = f'Replace {target} with @1.\n@1 looks like {appearance}.'
        # Pass no clip: the visual analysis above has already produced the required looks-like line.
        return self.write(script, 10, picture_1=picture_1, video=video, video_sound=video_sound,
                          video_job='swap the person', job_1='person', clip_sound=clip_sound)
