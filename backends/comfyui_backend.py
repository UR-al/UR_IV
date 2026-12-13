# backends/comfyui_backend.py
"""ComfyUI 백엔드 구현"""
import base64
import binascii
import copy
import io
import json
import mimetypes
import socket
import time
import uuid
import threading
import requests
import websocket
from typing import Callable, Dict, List, Optional, Tuple
from urllib.parse import quote, urlparse

from PIL import Image

from backends.base import (
    AbstractBackend, BackendInfo, GenerationResult, MediaArtifact,
    ProgressCallback,
)
from backends.comfyui_execution_error import (
    execution_error_log, execution_error_message, prompt_validation_message,
)
from backends.comfyui_progress import ProgressTracker
from backends.comfyui_preview import PreviewStream
from backends.comfyui_workflow_inspector import (
    NATIVE_CHECKPOINT_LOADERS, NATIVE_UNET_LOADERS, SAMPLER_NODES,
    SAVE_NODES, TEXT_ENCODER_NODES,
)
from core.comfy_object_info_cache import EXTERNAL_OBJECT_INFO, ObjectInfoCache
from core.comfy_schema_fetch import SchemaFetchCancelled
from core.comfy_seed import graph_main_seed, with_concrete_seed
from core.comfy_workflow_format import (
    WEB_WORKFLOW_MESSAGE, is_web_workflow, require_api_workflow,
)
from core.lenient_numbers import finite_float as _float_or, lenient_int as _int_or
from core.prompt_comments import strip_request_comments

import config
from utils.app_logger import get_logger

_logger = get_logger('comfyui')

_WS_IDLE_TIMEOUT_S = 600.0
_WS_RECV_POLL_S = 1.0
_HISTORY_POLL_S = 0.5
# ComfyUI emits execution_success milliseconds before task_done registers /history.
# Start at 20ms instead of sleeping a flat 500ms on every image.
_HISTORY_POLL_SCHEDULE = (0.02, 0.05, 0.1, 0.25, _HISTORY_POLL_S)
_REAL_REQUESTS_GET = requests.get
_REAL_REQUESTS_POST = requests.post

_MEDIA_OUTPUT_FIELDS = {
    'images': 'image',
    'animated': 'animated',
    'gifs': 'animated',
    'videos': 'video',
    'audio': 'audio',
    'files': None,
}
_IMAGE_EXTENSIONS = {'.png', '.jpg', '.jpeg', '.webp', '.bmp', '.tif', '.tiff'}
_ANIMATED_EXTENSIONS = {'.gif', '.apng'}
_VIDEO_EXTENSIONS = {'.mp4', '.webm', '.mov', '.mkv', '.avi', '.m4v'}
_AUDIO_EXTENSIONS = {'.wav', '.mp3', '.ogg', '.flac', '.m4a', '.aac', '.opus'}
_UPLOAD_IMAGE_FORMATS = {
    'PNG': ('png', 'image/png'),
    'JPEG': ('jpg', 'image/jpeg'),
    'WEBP': ('webp', 'image/webp'),
    'BMP': ('bmp', 'image/bmp'),
    'TIFF': ('tiff', 'image/tiff'),
}
_MAX_RESULT_ARTIFACTS = 64
_MAX_RESULT_BYTES = 256 * 1024 * 1024


def _base64_image_size(image_b64: str) -> Tuple[int, int]:
    """Read source dimensions without allocating a resized image or uploading it."""
    try:
        encoded = str(image_b64 or '').strip()
        if encoded[:5].casefold() == 'data:':
            header, separator, encoded = encoded.partition(',')
            if not separator or ';base64' not in header.casefold():
                raise ValueError("invalid data URI")
        compact = ''.join(encoded.split())
        compact += '=' * (-len(compact) % 4)
        raw = base64.b64decode(compact, validate=True)
        with Image.open(io.BytesIO(raw)) as image:
            width, height = image.size
            # Comfy LoadImage applies EXIF transpose before graph execution.
            if image.getexif().get(274) in {5, 6, 7, 8}:
                return height, width
            return width, height
    except (binascii.Error, OSError, ValueError) as exc:
        raise ValueError("입력 이미지가 올바르지 않습니다.") from exc


def _read_bounded_media(response, remaining_bytes: int) -> bytes:
    headers = getattr(response, 'headers', {}) or {}
    try:
        declared_length = int(headers.get('Content-Length', '0') or 0)
    except (TypeError, ValueError):
        declared_length = 0
    if declared_length > remaining_bytes:
        raise ValueError("ComfyUI 미디어 결과 총 용량이 256MiB를 초과합니다.")
    iterator = getattr(response, 'iter_content', None)
    if not callable(iterator):
        data = bytes(getattr(response, 'content', b''))
        if len(data) > remaining_bytes:
            raise ValueError("ComfyUI 미디어 결과 총 용량이 256MiB를 초과합니다.")
        return data
    data = bytearray()
    for chunk in iterator(chunk_size=1024 * 1024):
        if not chunk:
            continue
        if len(data) + len(chunk) > remaining_bytes:
            raise ValueError("ComfyUI 미디어 결과 총 용량이 256MiB를 초과합니다.")
        data.extend(chunk)
    return bytes(data)


def analyze_workflow(file_path: str) -> dict:
    """워크플로우 JSON을 분석하여 요약 정보 반환

    Returns:
        {
            'valid': bool,
            'error': str | None,
            'format': 'api' | 'web',
            'node_count': int,
            'checkpoint': str | None,
            'ksampler_type': str | None,
            'has_positive_clip': bool,
            'has_negative_clip': bool,
            'has_save_node': bool,
            'width': int | None,
            'height': int | None,
            'nodes_summary': list[str],
            'generation_blocker': str | None,  # 생성이 항상 거부하는 구조
            'model_selectable': bool,  # 앱 모델 선택이 워크플로 로더에 적용되는지
        }

    웹(편집기 저장) 포맷은 요약만 보여 주고 valid=False — 앱은 API 포맷만 실행한다
    (core/comfy_workflow_format.py). API 포맷은 구조 요약과 함께, 실제 컴파일러를
    빈 payload 로 돌려 본 결과를 generation_blocker 로 알려 준다(valid 는 유지).
    """
    import os
    result = {
        'valid': False, 'error': None, 'format': None,
        'node_count': 0, 'checkpoint': None, 'ksampler_type': None,
        'has_positive_clip': False, 'has_negative_clip': False,
        'has_save_node': False, 'width': None, 'height': None,
        'nodes_summary': [],
        'generation_blocker': None, 'model_selectable': False,
    }

    if not file_path or not os.path.exists(file_path):
        result['error'] = "파일을 찾을 수 없습니다."
        return result

    try:
        with open(file_path, 'r', encoding='utf-8') as f:
            data = json.load(f)
    except json.JSONDecodeError as e:
        result['error'] = f"JSON 파싱 오류: {e}"
        return result
    except Exception as e:
        result['error'] = f"파일 읽기 오류: {e}"
        return result

    if not isinstance(data, dict):
        result['error'] = "ComfyUI 워크플로 JSON 최상위 값은 객체여야 합니다."
        return result

    # 포맷 감지
    if is_web_workflow(data):
        result['format'] = 'web'
        nodes_by_type = {}
        for node in data.get('nodes', []):
            nt = node.get('type', 'Unknown')
            nodes_by_type[nt] = nodes_by_type.get(nt, 0) + 1

            wv = node.get('widgets_values', [])
            if nt in NATIVE_CHECKPOINT_LOADERS | NATIVE_UNET_LOADERS and wv:
                result['checkpoint'] = str(wv[0])
            elif nt in SAMPLER_NODES:
                result['ksampler_type'] = nt
            elif nt in ('EmptyLatentImage', 'ForgeNeoLatentInput'):
                try:
                    offset = 1 if nt == 'ForgeNeoLatentInput' else 0
                    result['width'] = int(wv[offset])
                    result['height'] = int(wv[offset + 1])
                except (ValueError, TypeError, IndexError):
                    pass
            elif nt in SAVE_NODES:
                result['has_save_node'] = True
            elif nt in TEXT_ENCODER_NODES:
                result['has_positive_clip'] = True

        result['node_count'] = len(data.get('nodes', []))
        result['nodes_summary'] = [f"{t} x{c}" for t, c in sorted(nodes_by_type.items())]
    else:
        result['format'] = 'api'
        nodes_by_type = {}
        for node_id, node in data.items():
            if not isinstance(node, dict):
                continue
            cls = node.get('class_type', 'Unknown')
            nodes_by_type[cls] = nodes_by_type.get(cls, 0) + 1
            inputs = node.get('inputs')
            if not isinstance(inputs, dict):
                inputs = {}  # "inputs": null/[] — 요약은 계속하고 막힘 사유로 알린다

            if cls in NATIVE_CHECKPOINT_LOADERS:
                result['checkpoint'] = inputs.get('ckpt_name')
            elif cls in NATIVE_UNET_LOADERS:
                result['checkpoint'] = inputs.get('unet_name') or inputs.get('model_name')
            elif cls in SAMPLER_NODES:
                result['ksampler_type'] = cls
            elif cls in ('EmptyLatentImage', 'ForgeNeoLatentInput'):
                try:
                    result['width'] = int(inputs.get('width', 0))
                    result['height'] = int(inputs.get('height', 0))
                except (ValueError, TypeError):
                    pass
            elif cls in SAVE_NODES:
                result['has_save_node'] = True
            elif cls in TEXT_ENCODER_NODES:
                result['has_positive_clip'] = True

        result['node_count'] = len([k for k, v in data.items() if isinstance(v, dict)])
        result['nodes_summary'] = [f"{t} x{c}" for t, c in sorted(nodes_by_type.items())]

    # 3-state 분류 (API 포맷에서만 동작 — Web 포맷은 기본값)
    # 모델 콤보 활성/잠금 결정에 사용
    result['classification'] = 'unknown'
    result['is_locked'] = False
    result['model_node_id'] = None
    result['model_class'] = ''
    result['model_param'] = ''
    result['patch_chain'] = []
    if result['format'] == 'api':
        try:
            from backends.comfyui_workflow_inspector import inspect_workflow
            ins = inspect_workflow(data)
            result['classification'] = ins.classification.value
            result['is_locked'] = ins.is_locked
            result['model_node_id'] = ins.model_node_id
            result['model_class'] = ins.model_class
            result['model_param'] = ins.model_param
            result['patch_chain'] = list(ins.patch_chain)
            if ins.sampler_class:
                result['ksampler_type'] = ins.sampler_class
            if ins.model_node_id and ins.model_param:
                result['checkpoint'] = data[ins.model_node_id].get('inputs', {}).get(ins.model_param)
            if ins.notes:
                result.setdefault('inspector_notes', []).extend(ins.notes)
        except Exception as e:
            _logger.warning(f"workflow inspector 실패: {e}")
        # 생성 컴파일러와 같은 규칙으로 '실제로 생성할 수 있는가'를 따로 알린다.
        # valid(필수 노드 존재)는 그대로 두고, 막히는 이유는 경고로 보여 준다.
        from core.comfy_workflow_structure import describe_generation_structure
        structure = describe_generation_structure(data)
        result['generation_blocker'] = structure['generation_blocker']
        result['model_selectable'] = structure['model_selectable']
        if result['generation_blocker'] is None and not result['model_selectable']:
            # 앱이 모델을 써 넣을 수 없는 로더 → 생성은 워크플로 자체 모델로 돈다.
            # 선택 화면·모델 콤보도 '워크플로가 모델 고정'으로 맞춘다.
            result['is_locked'] = True

    # 유효성 검사
    errors = []
    if result['format'] == 'web':
        errors.append(WEB_WORKFLOW_MESSAGE)
    if not result['ksampler_type']:
        errors.append("KSampler 노드 없음")
    if not result['has_positive_clip']:
        errors.append("CLIPTextEncode 노드 없음")
    if not result['has_save_node']:
        errors.append("SaveImage/PreviewImage 노드 없음")

    if errors:
        result['error'] = ", ".join(errors)
    else:
        result['valid'] = True

    return result


class ComfyUIBackend(AbstractBackend):
    """ComfyUI API 백엔드"""

    def __init__(self, api_url: str, *, workflow_path: Optional[str] = None,
                 img2img_workflow_path: Optional[str] = None):
        super().__init__(api_url)
        # ``None`` means follow the process-wide legacy config. An explicit
        # string (including an empty one) belongs to this backend/profile only.
        self._workflow_path_override = workflow_path
        self._img2img_workflow_path_override = img2img_workflow_path
        self._prompt_lock = threading.Lock()
        self._current_prompt_id = None
        self._node_pack_preflight_done = False
        self._last_generation_context: Optional[dict] = None
        # Short-lived /object_info snapshot for graph compilation only
        # (core/comfy_object_info_cache.py). Live callers use get_object_info().
        self._object_info_cache = ObjectInfoCache()
        # Generation API profile jobs: per-endpoint snapshots shared across the
        # per-job backend instances (tests swap in an isolated registry).
        self._external_object_info_caches = EXTERNAL_OBJECT_INFO
        # Compile-warning causes (VAE DeGrid left out) already checked against a
        # live /object_info for one URL — ``_compile_graph`` refetches the
        # schema at most once per distinct cause (see _schema_checked_causes).
        self._schema_causes_url = ""
        self._schema_causes: set = set()
        self._http = requests.Session()

    def _http_get(self, url: str, **kwargs):
        if requests.get is _REAL_REQUESTS_GET:
            return self._http.get(url, **kwargs)
        return requests.get(url, **kwargs)

    def _http_post(self, url: str, **kwargs):
        if requests.post is _REAL_REQUESTS_POST:
            return self._http.post(url, **kwargs)
        return requests.post(url, **kwargs)

    @staticmethod
    def _payload_disables_preview(payload: Optional[Dict]) -> bool:
        if not isinstance(payload, dict):
            return False
        if payload.get('disable_live_preview') is True:
            return True
        accel = payload.get('acceleration')
        if isinstance(accel, dict) and accel.get('disable_live_preview') is True:
            return True
        ws = payload.get('_workspace_params')
        if isinstance(ws, dict):
            ws_accel = ws.get('acceleration')
            if isinstance(ws_accel, dict) and ws_accel.get('disable_live_preview') is True:
                return True
        return False

    def step_previews_enabled(self, payload: Dict) -> bool:
        return not self._payload_disables_preview(payload)

    def _configured_workflow_path(self, mode: str) -> str:
        if mode == 'img2img':
            if self._img2img_workflow_path_override is not None:
                return self._img2img_workflow_path_override
            return getattr(config, 'COMFYUI_WORKFLOW_IMG2IMG_PATH', '')
        if self._workflow_path_override is not None:
            return self._workflow_path_override
        return getattr(config, 'COMFYUI_WORKFLOW_PATH', '')

    def get_backend_type(self) -> str:
        return "comfyui"

    def interrupt(self):
        """Cancel only this adapter's prompt without interrupting another client."""
        with self._prompt_lock:
            pid = self._current_prompt_id
        if pid:
            self._cancel_prompt(pid)

    def _cancel_prompt(self, pid: str) -> None:
        """Cancel only this prompt, never with a global interrupt.

        ``/api/jobs/{id}/cancel`` checks and interrupts under the host's queue
        mutex, so it cannot hit another client's prompt that started in the
        gap. Hosts without that route get a dequeue plus a targeted interrupt.
        """
        try:
            response = requests.post(
                f'{self.api_url}/api/jobs/{quote(str(pid), safe="")}/cancel',
                timeout=5,
            )
            if response.status_code not in (404, 405):
                response.raise_for_status()
                _logger.info("ComfyUI job cancel 요청 전송: %s", pid)
                return
            # Dequeue before reading the queue: once removed it cannot start
            # later, and one that started before the delete is seen running.
            response = requests.post(
                f'{self.api_url}/queue', json={'delete': [pid]}, timeout=5
            )
            response.raise_for_status()
            _logger.info("ComfyUI 대기 prompt 삭제 요청 전송: %s", pid)
            queue_response = requests.get(f'{self.api_url}/queue', timeout=5)
            queue_response.raise_for_status()
            queue_state = queue_response.json()

            def prompt_ids(key):
                entries = queue_state.get(key, []) if isinstance(queue_state, dict) else []
                return {
                    str(entry[1])
                    for entry in entries
                    if isinstance(entry, (list, tuple)) and len(entry) > 1
                }

            if pid in prompt_ids('queue_running'):
                # The host only interrupts when this id is the running one.
                response = requests.post(
                    f'{self.api_url}/interrupt', json={'prompt_id': pid}, timeout=5
                )
                response.raise_for_status()
                _logger.info("현재 ComfyUI prompt interrupt 요청 전송: %s", pid)
        except Exception as e:
            _logger.debug(f"interrupt 실패(무시): {e}")

    def unload_models(self) -> bool:
        """생성 후 VRAM 회수 — ComfyUI 의 /free 로 모델 언로드 + 캐시 해제.

        WebUI 백엔드의 unload_models() 와 같은 이름이라 generator 쪽은 백엔드 종류를 몰라도
        된다. /free 는 즉시 ACK 만 돌려주는 비동기 요청이다(완료 장벽이 아님).
        """
        try:
            response = requests.post(
                f'{self.api_url}/free',
                json={'unload_models': True, 'free_memory': True},
                timeout=10,
            )
            response.raise_for_status()
            _logger.info("ComfyUI /free 요청 전송 (unload_models + free_memory)")
            return True
        except Exception as e:
            _logger.warning("ComfyUI /free 실패: %s", e)
            return False

    def unload_checkpoint(self) -> bool:
        """'생성 후 모델 언로드' 설정용 — ComfyUI 에선 /free 가 곧 그것이다."""
        return self.unload_models()

    def test_connection(self) -> bool:
        """ComfyUI 연결 상태 확인"""
        try:
            r = requests.get(f'{self.api_url}/system_stats', timeout=5)
            return r.status_code == 200
        except Exception:
            return False

    def get_info(self) -> BackendInfo:
        """ComfyUI /object_info에서 모델/샘플러/스케줄러 추출"""
        info = BackendInfo()

        obj_info = self.get_object_info()

        # 체크포인트 모델
        ckpt_node = obj_info.get('CheckpointLoaderSimple', {})
        ckpt_input = ckpt_node.get('input', {}).get('required', {})
        models = ckpt_input.get('ckpt_name', [[]])[0]
        if isinstance(models, list):
            info.models = list(models)
            info.checkpoints = ["Use same checkpoint"] + models

        # Native diffusion-model workflows (Anima/Krea/etc.) use UNETLoader
        # rather than CheckpointLoaderSimple.  Expose both without duplicates so
        # the same main model selector remains useful for app-owned workflows.
        unet_node = obj_info.get('UNETLoader', {})
        unet_input = unet_node.get('input', {}).get('required', {})
        unets = unet_input.get('unet_name', [[]])[0]
        if isinstance(unets, list):
            seen = {str(item).replace('\\', '/').casefold() for item in info.models}
            for item in unets:
                marker = str(item).replace('\\', '/').casefold()
                if marker not in seen:
                    seen.add(marker)
                    info.models.append(item)

        # 샘플러
        ksampler_node = obj_info.get('KSampler', {})
        ksampler_input = ksampler_node.get('input', {}).get('required', {})
        samplers = ksampler_input.get('sampler_name', [[]])[0]
        if isinstance(samplers, list):
            info.samplers = samplers

        # 스케줄러
        schedulers = ksampler_input.get('scheduler', [[]])[0]
        if isinstance(schedulers, list):
            info.schedulers = schedulers

        # 업스케일러
        try:
            upscale_node = obj_info.get('UpscaleModelLoader', {})
            upscale_input = upscale_node.get('input', {}).get('required', {})
            upscalers = upscale_input.get('model_name', [[]])[0]
            if isinstance(upscalers, list):
                info.upscalers = upscalers
        except Exception:
            pass

        # VAE
        try:
            vae_node = obj_info.get('VAELoader', {})
            vae_input = vae_node.get('input', {}).get('required', {})
            vae_list = vae_input.get('vae_name', [[]])[0]
            if isinstance(vae_list, list):
                info.vae = ["Use same VAE"] + vae_list
        except Exception:
            pass

        # Anima 3.8B 카드의 v1 어댑터 선택지 — Forge 기능 스냅샷(choices.anima38_adapters)의 ComfyUI 짝(P9 리뷰 2)
        from core.anima38 import comfy_adapter_choices
        info.anima38_adapters = comfy_adapter_choices(obj_info)
        # VAE DeGrid 카드의 모델 선택지 — Forge 기능 스냅샷(choices.degrid_models)의 ComfyUI 짝. 노드가 없으면(팩 1.5.0
        # 이전) None 이라 카드가 '팩 업데이트 필요' 를 보이고, 컴파일러는 DeGrid 를 빼고 알린다
        from core.vae_degrid import comfy_model_choices
        info.degrid_models = comfy_model_choices(obj_info)
        # SAM3 '얼굴 안에서만 찾기' — 팩 1.8.0 의 face_crop 입력과 얼굴 검출기(ultralytics) 여부. 카드가 켜기를 막고 이유를 보인다
        from core.sam3_face_crop import comfy_support
        info.sam3_face_crop_comfy = comfy_support(obj_info)

        return info

    def get_object_info(self) -> dict:
        """Return the complete ComfyUI node/resource capability document.

        Model-family workflow runners use the full schema both to fail before
        queueing missing nodes and to resolve server-native model path choices.
        """
        from core.http_retry import get_with_retry

        import time

        api_url = self.api_url
        started = time.perf_counter()
        response = get_with_retry(
            f'{api_url}/object_info', timeout=15, retries=3,
        )
        data = response.json()
        if not isinstance(data, dict):
            raise RuntimeError("ComfyUI /object_info 응답이 객체가 아닙니다")
        # 스키마 크기(수 MB)와 왕복 시간 — 컴파일 스냅샷이 얼마나 아끼는지 로그로 잰다.
        content = getattr(response, 'content', None)
        size = len(content) if isinstance(content, (bytes, bytearray)) else -1
        _logger.debug(
            "ComfyUI /object_info %.0fms, %d bytes, %d nodes",
            (time.perf_counter() - started) * 1000, size, len(data),
        )
        # Every live fetch (connect/get_info, inspector, XYZ) refreshes the
        # compile snapshot, so the next compile starts from the newest schema.
        self._object_info_cache.store(api_url, data)
        # SAM3 '얼굴 안에서만 찾기' 상태도 새 문서로 — 팩 설치·재시작 뒤 생성(_preflight_bundled_node_pack 다음 새 스키마),
        # 카드 ↻, 재연결이 받은 문서가 카드의 켜기 게이트를 바꾼다(core/sam3_face_crop.watch_comfy_support)
        try:
            from core.sam3_face_crop import publish_comfy_support

            publish_comfy_support(self, data)
        except Exception as exc:
            _logger.debug("SAM3 face crop support publish skipped: %s", exc)
        return data

    def _compile_object_info(self, *, fresh: bool = False) -> Tuple[dict, bool]:
        """``(/object_info, from_cache)`` for graph compilation.

        Reuses this instance's snapshot for the same URL within the cache TTL
        (one generation plus its post-processing passes no longer re-download
        the multi-MB schema per pass).  ``fresh=True`` forces a live fetch.
        """
        return self._object_info_cache.get(
            self.api_url, self.get_object_info, fresh=fresh,
        )

    def get_object_info_bounded(
        self, cancel_check: Optional[Callable[[], bool]] = None,
    ) -> dict:
        """``/object_info`` of a possibly remote target (Generation API profiles).

        Unlike ``get_object_info`` (local runtime, retried, uncapped): no
        redirects, a 32 MiB cap and one attempt that polls ``cancel_check``
        between chunks (core/comfy_schema_fetch.py).
        """
        from core.comfy_schema_fetch import fetch_object_info_bounded

        return fetch_object_info_bounded(self.api_url, cancel_check=cancel_check)

    def _external_object_info(
        self, cancel_check: Optional[Callable[[], bool]] = None, *, fresh: bool = False,
    ) -> Tuple[dict, bool]:
        """``(/object_info, from_cache)`` for ``generate_workflow``.

        The Generation API builds a new backend per job, so the snapshot is
        shared per endpoint (``EXTERNAL_OBJECT_INFO``) and repeated API jobs
        within the TTL reuse one download.
        """
        cache = self._external_object_info_caches.for_url(self.api_url)
        return cache.get(
            self.api_url,
            lambda: self.get_object_info_bounded(cancel_check),
            fresh=fresh,
        )

    @staticmethod
    def _is_loopback_url(value: str) -> bool:
        try:
            host = (urlparse(value).hostname or '').strip('[]').casefold()
        except (TypeError, ValueError):
            return False
        return host in {'127.0.0.1', 'localhost', '::1'}

    @staticmethod
    def _same_local_endpoint(left: str, right: str) -> bool:
        try:
            a, b = urlparse(left), urlparse(right)
            a_port = a.port or (443 if a.scheme == 'https' else 80)
            b_port = b.port or (443 if b.scheme == 'https' else 80)
            return a_port == b_port
        except (TypeError, ValueError):
            return False

    def _preflight_bundled_node_pack(self) -> None:
        """Install app-owned nodes only into the matching configured local runtime."""
        if self._node_pack_preflight_done or not self._is_loopback_url(self.api_url):
            return
        from core.backend_runtime import get_backend_runtime_manager
        from core.comfy_node_pack import install_bundled_node_pack

        manager = get_backend_runtime_manager()
        snapshot = manager.snapshot()
        engine = (snapshot.get('engines') or {}).get('comfyui') or {}
        extension_dir = str(engine.get('extensionDir') or '').strip()
        runtime_url = str(engine.get('apiUrl') or '').strip()
        if not extension_dir or (runtime_url and not self._same_local_endpoint(self.api_url, runtime_url)):
            # A different user-run local ComfyUI must not receive files by accident.
            _logger.info(
                "번들 노드 자동 설치 건너뜀: 현재 API와 설정된 ComfyUI 런타임이 다름 (%s / %s)",
                self.api_url, runtime_url or '미설정',
            )
            self._node_pack_preflight_done = True
            return
        if not bool(engine.get('extensionWritable')):
            # An auto-detected external custom_nodes directory is intentionally
            # read-only until the user explicitly approves it in Settings.  A
            # previously installed pack can still be used because live schema
            # validation below is read-only.
            _logger.info(
                "번들 노드 자동 설치 건너뜀: ComfyUI 확장 폴더 쓰기가 승인되지 않음 (%s)",
                extension_dir,
            )
            self._node_pack_preflight_done = True
            return
        result = install_bundled_node_pack(extension_dir)
        if result.changed and not getattr(result, 'restart_required', True):
            # README/LICENSE 같은 문서만 달랐다: 실행 중인 ComfyUI 는 이미 같은
            # .py/.json 을 쓰므로 파일만 갱신하고 재시작·생성 중단은 하지 않는다.
            _logger.info("AI Studio ComfyUI 노드 팩 문서만 갱신(재시작 불필요): %s", result.target)
        elif result.changed:
            _logger.info("AI Studio ComfyUI 노드 팩 설치/갱신: %s", result.target)
            # The node set/schema changes with the new pack (after a restart):
            # never compile against the pre-install snapshot.
            self._object_info_cache.invalidate()
            self._forget_schema_causes()
            if bool(engine.get('owned')) and bool(engine.get('running')):
                # Comfy imports custom nodes only during startup.  Restart only
                # the process owned by this runtime manager; an external
                # user.bat process is never stopped implicitly.
                manager.execute('comfyui', 'stop')
                started = manager.execute(
                    'comfyui', 'start', {'installIfMissing': False},
                )
                restarted_url = str(started.get('apiUrl') or '').strip()
                if restarted_url:
                    self.api_url = restarted_url.rstrip('/')
                self._object_info_cache.invalidate()
                self._forget_schema_causes()
                _logger.info("관리형 ComfyUI 재시작으로 번들 노드 팩 적용 완료")
            else:
                raise RuntimeError(
                    "AI Studio ComfyUI 노드 팩을 설치/갱신했습니다. "
                    "현재 ComfyUI는 앱이 시작한 프로세스가 아니므로 외부 ComfyUI를 "
                    "한 번 재시작한 뒤 다시 생성하세요."
                )
        self._node_pack_preflight_done = True

    def _workflow_compiler(self, *, fresh: bool = False):
        """Run the local install preflight, then bind compilation to capabilities.

        The capability document is this instance's short-lived snapshot
        (``_compile_object_info``); ``fresh=True`` refetches it.  The returned
        compiler's ``object_info_cached`` says which one it got, so
        ``_compile_graph`` can retry a failed compile once with a fresh one.
        """
        from core.comfy_sam3_cache_policy import comfy_sam3_keep_in_ram_from_prefs_file
        from core.comfy_workflow_compiler import ComfyWorkflowCompiler

        self._preflight_bundled_node_pack()
        object_info, cached = self._compile_object_info(fresh=fresh)
        # 설정 'ComfyUI SAM3 모델 RAM 보관'(ui_prefs.comfySam3KeepInRam) → SAM3 Mask cache_model.
        return ComfyWorkflowCompiler(
            object_info,
            sam3_keep_in_ram=comfy_sam3_keep_in_ram_from_prefs_file(),
            object_info_cached=cached,
        )

    def _compile_graph(self, build: Callable, warnings: Optional[list] = None):
        """Compile with ``build(compiler)``; retry once on a fresh schema.

        A snapshot can predate a model/LoRA the user just added or a node
        pack reload, so a compile error raised while using the cached
        document is retried once against a live ``/object_info``.  Errors on
        a fresh document are real and propagate unchanged.

        ``warnings`` is the list ``build`` hands to ``compile(warnings=...)``
        (a feature left out instead of failing: VAE DeGrid).  A cached
        compile is recompiled on a live schema only for warnings a schema
        can change (``core.comfy_degrid_report.schema_fixable_causes``: node
        class missing, input contract mismatch, model not listed) — never for
        a custom workflow without a place for the node — and at most once per
        distinct cause: a cause already seen on a live document is not
        refetched again (an old pack would otherwise cost one multi-MB
        download per generation).  ``build`` clears the list itself, so only
        the last compile's warnings remain.
        """
        from core.comfy_workflow_compiler import WorkflowCompileError

        compiler = self._workflow_compiler()
        cached = getattr(compiler, 'object_info_cached', False) is True
        try:
            graph = build(compiler)
        except WorkflowCompileError as exc:
            if not cached:
                raise
            _logger.info("캐시된 ComfyUI 스키마로 컴파일 실패 → 새로 받아 1회 재시도: %s", exc)
            return build(self._workflow_compiler(fresh=True))
        if warnings is None:
            return graph
        from core.comfy_degrid_report import schema_fixable_causes

        causes = schema_fixable_causes(warnings)
        if not cached:
            self._remember_schema_causes(causes)   # seen on a live document already
            return graph
        unchecked = causes - self._schema_checked_causes()
        if not unchecked:
            if causes:
                _logger.debug("ComfyUI 스키마에서 이미 확인한 원인이라 다시 받지 않음: %s",
                              "; ".join(reason for _cause, reason in sorted(causes)))
            return graph
        _logger.info(
            "캐시된 ComfyUI 스키마로 일부 기능을 뺐음 → 새로 받아 1회 다시 컴파일: %s",
            "; ".join(reason for _cause, reason in sorted(unchecked)),
        )
        graph = build(self._workflow_compiler(fresh=True))
        self._remember_schema_causes(causes | schema_fixable_causes(warnings))
        return graph

    def _schema_checked_causes(self) -> set:
        """Causes (``(cause, reason)``) already checked on a live schema of this URL."""
        url = str(self.api_url or '').strip().rstrip('/')
        if getattr(self, '_schema_causes_url', '') != url:
            return set()
        return set(getattr(self, '_schema_causes', ()) or ())

    def _remember_schema_causes(self, causes) -> None:
        if not causes:
            return
        url = str(self.api_url or '').strip().rstrip('/')
        known = self._schema_checked_causes()
        if len(known) >= 64:
            known = set()   # bound: distinct model names only grow
        known.update(causes)
        self._schema_causes_url, self._schema_causes = url, known

    def _forget_schema_causes(self) -> None:
        """A new pack/restart can fix every cause — check each once more."""
        self._schema_causes_url, self._schema_causes = "", set()

    def get_system_stats(self) -> dict:
        """GPU/VRAM 상태 조회"""
        try:
            r = requests.get(f'{self.api_url}/system_stats', timeout=3)
            if r.status_code == 200:
                data = r.json()
                devices = data.get('devices', [])
                if devices:
                    dev = devices[0]
                    return {
                        'vram_used': dev.get('vram_total', 0) - dev.get('vram_free', 0),
                        'vram_total': dev.get('vram_total', 0),
                        'vram_free': dev.get('vram_free', 0),
                    }
        except Exception:
            pass
        return {}

    def get_loras(self) -> list:
        """ComfyUI LoRA 목록 반환"""
        try:
            resp = requests.get(
                f'{self.api_url}/object_info/LoraLoader', timeout=10
            )
            resp.raise_for_status()
            obj_info = resp.json()
            lora_node = obj_info.get('LoraLoader', {})
            lora_input = lora_node.get('input', {}).get('required', {})
            names = lora_input.get('lora_name', [[]])[0]
            if isinstance(names, list):
                return [
                    {'name': n, 'alias': n, 'path': '', 'trigger_words': []}
                    for n in names
                ]
        except Exception as e:
            _logger.warning(f"ComfyUI LoRA 목록 로드 실패: {e}")
        return []

    # ── 사용자 워크플로 로드 ──

    def _load_configured_workflow(self, mode: str) -> Optional[dict]:
        """Load an optional advanced workflow; no path means use the app graph.

        Only ComfyUI API-format JSON is accepted (core/comfy_workflow_format.py):
        the editor's web format needs ComfyUI's own graph conversion.
        """
        workflow_path = self._configured_workflow_path(mode)
        if not workflow_path:
            return None
        from core.path_safety import safe_config_file, UnsafePathError
        try:
            safe_path = safe_config_file(workflow_path, must_exist=True)
        except UnsafePathError as exc:
            raise RuntimeError(f"워크플로우 파일 경로가 유효하지 않습니다: {exc}") from exc
        with open(safe_path, 'r', encoding='utf-8') as handle:
            data = json.load(handle)
        data = require_api_workflow(data)
        _logger.info("고급 ComfyUI 워크플로우 로드 (노드 %d개)", len(data))
        return data

    # ── 생성 및 결과 수신 ──

    def _queue_and_wait(self, workflow: dict,
                        progress_callback: Optional[ProgressCallback] = None,
                        cancel_check: Optional[Callable[[], bool]] = None,
                        *, allow_empty_outputs: bool = False,
                        disable_preview: bool = False) -> GenerationResult:
        """워크플로우를 큐에 넣고 WebSocket으로 결과 대기"""
        ws = None
        try:
            if cancel_check and cancel_check():
                return GenerationResult(success=False, error="사용자가 작업을 취소했습니다.")
            # ★ 요청마다 고유 client_id 생성
            client_id = str(uuid.uuid4())

            # ★ WebSocket 먼저 연결 (프롬프트 제출 전에 연결해야 메시지를 놓치지 않음)
            ws_url = self.api_url.replace('http://', 'ws://').replace('https://', 'wss://')
            _logger.info(f"WebSocket 연결: {ws_url}/ws?clientId={client_id}")
            # WSS일 때만 인증서 검증(로컬 루프백은 http/ws라 해당 없음).
            ws_kwargs = {'timeout': 600}
            if ws_url.startswith('wss://'):
                import ssl
                try:
                    import certifi
                    ws_kwargs['sslopt'] = {
                        'cert_reqs': ssl.CERT_REQUIRED,
                        'ca_certs': certifi.where(),
                        'check_hostname': True,
                    }
                except ImportError:
                    ws_kwargs['sslopt'] = {
                        'cert_reqs': ssl.CERT_REQUIRED,
                        'check_hostname': True,
                    }
            ws = websocket.create_connection(
                f'{ws_url}/ws?clientId={client_id}',
                **ws_kwargs,
            )
            if progress_callback and not disable_preview:
                # New servers can attach prompt IDs to binary previews. Older
                # servers ignore feature negotiation and retain event-1 frames.
                ws.send(json.dumps({
                    'type': 'feature_flags',
                    'data': {'supports_preview_metadata': True},
                }))

            # 프롬프트 제출
            if cancel_check and cancel_check():
                return GenerationResult(success=False, error="사용자가 작업을 취소했습니다.")
            _logger.info("프롬프트 제출 중...")
            extra_data: Optional[dict] = None
            if disable_preview:
                extra_data = {'preview_method': 'none'}
            elif progress_callback:
                extra_data = {'preview_method': 'auto'}
            prompt_response = self._http_post(
                f'{self.api_url}/prompt',
                json={
                    'prompt': workflow, 'client_id': client_id,
                    **({'extra_data': extra_data} if extra_data else {}),
                },
                timeout=30
            )

            if prompt_response.status_code != 200:
                error_text = prompt_response.text
                try:
                    error_msg = prompt_validation_message(prompt_response.json(), workflow, error_text)
                except ValueError:
                    error_msg = error_text

                from core.error_handler import sanitize_for_ui
                _logger.error(f"프롬프트 제출 실패: {error_msg}")
                return GenerationResult(
                    success=False,
                    error=f"ComfyUI 큐 등록 실패 (HTTP {prompt_response.status_code}): "
                          f"{sanitize_for_ui(error_msg, max_len=2000)}"
                )

            resp_data = prompt_response.json()
            prompt_id = resp_data.get('prompt_id')
            if not prompt_id:
                return GenerationResult(success=False, error="prompt_id를 받지 못했습니다.")

            # 노드 에러 확인 (200이어도 에러가 있을 수 있음)
            node_errors = resp_data.get('node_errors', {})
            if node_errors:
                details = prompt_validation_message(resp_data, workflow, '')
                if details:
                    _logger.warning("노드 경고: %s", details)

            _logger.info(f"프롬프트 등록 완료: {prompt_id}")
            with self._prompt_lock:
                self._current_prompt_id = prompt_id
            if cancel_check and cancel_check():
                self._cancel_prompt(prompt_id)
                return GenerationResult(success=False, error="사용자가 작업을 취소했습니다.")

            # 결과 대기. 워크플로우 전체를 아는 순수 tracker가 노드별 이벤트를
            # 기존 3인자 progress callback 형식의 단조 증가 퍼센트로 변환한다.
            tracker = ProgressTracker(workflow)
            if allow_empty_outputs:
                return self._wait_for_result(
                    ws, prompt_id, progress_callback, tracker=tracker,
                    cancel_check=cancel_check, allow_empty_outputs=True,
                )
            if cancel_check is None:
                return self._wait_for_result(
                    ws, prompt_id, progress_callback, tracker=tracker
                )
            return self._wait_for_result(
                ws, prompt_id, progress_callback, tracker=tracker,
                cancel_check=cancel_check,
            )

        except requests.exceptions.RequestException as e:
            _logger.error(f"API 요청 실패: {e}")
            return GenerationResult(success=False, error=f"ComfyUI API 요청 실패: {e}")
        except websocket.WebSocketException as e:
            _logger.error(f"WebSocket 오류: {e}")
            return GenerationResult(success=False, error=f"ComfyUI WebSocket 오류: {e}")
        except Exception as e:
            _logger.error(f"생성 오류: {e}", exc_info=True)
            return GenerationResult(success=False, error=f"ComfyUI 생성 오류: {e}")
        finally:
            prompt_id_value = locals().get('prompt_id')
            if prompt_id_value:
                with self._prompt_lock:
                    if self._current_prompt_id == prompt_id_value:
                        self._current_prompt_id = None
            if ws:
                try:
                    ws.close()
                except Exception:
                    pass

    def _wait_for_result(self, ws, prompt_id: str,
                         progress_callback: Optional[ProgressCallback],
                         tracker: Optional[ProgressTracker] = None,
                         cancel_check: Optional[Callable[[], bool]] = None,
                         *, allow_empty_outputs: bool = False) -> GenerationResult:
        """WebSocket 메시지를 수신하며 결과 대기"""
        _logger.info(f"결과 대기 중... (prompt_id={prompt_id})")
        tracker = tracker or ProgressTracker({})
        previews = PreviewStream(prompt_id)
        active_prompt_id = None
        prefer_sampler_steps = getattr(progress_callback, '_prefer_sampler_steps', None) is True
        planned_steps = getattr(tracker, 'planned_sampler_steps', None)
        last_progress = (0, planned_steps) if (prefer_sampler_steps and planned_steps) else (0, 100)
        idle_timeout_s = float(_WS_IDLE_TIMEOUT_S)
        idle_deadline = time.monotonic() + idle_timeout_s
        settimeout = getattr(ws, 'settimeout', None)
        if callable(settimeout):
            try:
                settimeout(_WS_RECV_POLL_S)
            except Exception:
                pass
        ws_timeout_cls = getattr(websocket, 'WebSocketTimeoutException', None)
        timeout_errors: tuple = (
            (ws_timeout_cls, TimeoutError, socket.timeout)
            if isinstance(ws_timeout_cls, type) and issubclass(ws_timeout_cls, BaseException)
            else (TimeoutError, socket.timeout)
        )

        while True:
            if cancel_check and cancel_check():
                self._cancel_prompt(prompt_id)
                return GenerationResult(success=False, error="사용자가 작업을 취소했습니다.")
            if time.monotonic() >= idle_deadline:
                self._cancel_prompt(prompt_id)
                _logger.error(f"ComfyUI WebSocket 응답 시간 초과 ({int(idle_timeout_s)}초 무응답)")
                return GenerationResult(
                    success=False,
                    error=f"ComfyUI WebSocket 응답 시간 초과 ({int(idle_timeout_s)}초 동안 진행 신호 없음)",
                )
            try:
                msg = ws.recv()
            except timeout_errors:
                continue
            idle_deadline = time.monotonic() + idle_timeout_s
            if isinstance(msg, bytes):
                if progress_callback:
                    preview = previews.consume(msg)
                    if preview is not None:
                        progress_callback(*last_progress, preview)
                continue

            data = json.loads(msg)
            if not isinstance(data, dict):
                continue
            msg_type = data.get('type', '')
            event_data = data.get('data')
            if not isinstance(event_data, dict):
                continue

            # status는 전역 큐 이벤트지만 실행 이벤트는 prompt_id가 붙는다.
            # 같은 client websocket에 섞인 다른 작업의 이벤트는 무시한다.
            event_prompt_id = event_data.get('prompt_id')
            if msg_type == 'progress_state' and not event_prompt_id and active_prompt_id is None:
                nodes = event_data.get('nodes')
                if not isinstance(nodes, dict) or not any(
                    isinstance(node, dict) and node.get('state') in ('running', 'finished')
                    for node in nodes.values()
                ):
                    # An anonymous snapshot of idle/pending nodes does not start a job.
                    continue
            activity = msg_type in ('execution_start', 'execution_cached', 'executed', 'progress', 'progress_state') or (
                msg_type == 'executing' and event_data.get('node') is not None
            )
            if activity:
                # On older per-job sockets even the first execution event can be anonymous.
                active_prompt_id = event_prompt_id or active_prompt_id or prompt_id
            if event_prompt_id and event_prompt_id != prompt_id:
                previews.observe(data)
                continue
            if not event_prompt_id and active_prompt_id not in (None, prompt_id) and msg_type != 'status':
                continue
            if msg_type == 'executing':
                if 'node' not in event_data:
                    continue
                # Some hosts announce idle at connection time on our per-job socket.
                # Legacy streams may omit IDs throughout the actual execution.
                if event_data['node'] is None and (event_prompt_id or active_prompt_id) != prompt_id:
                    continue
            if msg_type == 'execution_success' and event_prompt_id != prompt_id:
                continue
            previews.observe(data)

            progress_update = tracker.consume(data)
            if progress_update is not None:
                if prefer_sampler_steps and progress_update.sampler_total:
                    last_progress = (progress_update.sampler_step or 0, progress_update.sampler_total)
                else:
                    last_progress = (progress_update.step, progress_update.total)
                if progress_callback:
                    progress_callback(*last_progress, None)

            if msg_type == 'execution_error':
                return self._execution_failure(event_data)
            if msg_type == 'execution_interrupted':
                # interrupt() 호출로 서버가 실행을 중단함
                _logger.info("실행 중단됨 (interrupt)")
                return GenerationResult(success=False, error="생성 취소됨")

            if msg_type == 'execution_success':
                # ComfyUI emits this before task_done publishes the history entry.
                return self._fetch_result_artifacts(
                    prompt_id, allow_empty_outputs=allow_empty_outputs,
                    wait_for_history=True, cancel_check=cancel_check,
                )
            if msg_type == 'executing' and event_data['node'] is None:
                _logger.info("실행 완료")
                break

        # 히스토리의 모든 미디어 결과 가져오기
        if allow_empty_outputs:
            return self._fetch_result_artifacts(prompt_id, allow_empty_outputs=True)
        return self._fetch_result_artifacts(prompt_id)

    @staticmethod
    def _media_kind(output_field: str, filename: str,
                    mime: Optional[str] = None) -> Optional[str]:
        """Infer a stable artifact kind from Comfy's field and file metadata."""
        extension = '.' + filename.rsplit('.', 1)[-1].lower() if '.' in filename else ''
        if mime:
            clean_mime = mime.split(';', 1)[0].strip().lower()
            if clean_mime.startswith('video/'):
                return 'video'
            if clean_mime.startswith('audio/'):
                return 'audio'
            if clean_mime in ('image/gif', 'image/apng'):
                return 'animated'

        if extension in _VIDEO_EXTENSIONS:
            return 'video'
        if extension in _AUDIO_EXTENSIONS:
            return 'audio'
        if extension in _ANIMATED_EXTENSIONS:
            return 'animated'
        if output_field in ('animated', 'gifs'):
            return 'animated'
        if extension in _IMAGE_EXTENSIONS:
            return 'image'
        return _MEDIA_OUTPUT_FIELDS.get(output_field)

    @staticmethod
    def _response_mime(response, filename: str) -> Optional[str]:
        headers = getattr(response, 'headers', {}) or {}
        content_type = headers.get('Content-Type') or headers.get('content-type')
        if content_type:
            return content_type.split(';', 1)[0].strip().lower()
        guessed, _encoding = mimetypes.guess_type(filename)
        return guessed

    @staticmethod
    def _execution_failure(event_data) -> GenerationResult:
        _logger.error("실행 오류: %s", execution_error_log(event_data))
        return GenerationResult(success=False, error=f"ComfyUI 실행 오류:\n{execution_error_message(event_data)}")

    def _fetch_result_artifacts(self, prompt_id: str, *, allow_empty_outputs: bool = False,
                                wait_for_history: bool = False,
                                cancel_check: Optional[Callable[[], bool]] = None) -> GenerationResult:
        """Download every image, animation, video, and audio history output."""
        _logger.info(f"결과 미디어 다운로드 중... (prompt_id={prompt_id})")

        deadline = time.monotonic() + _WS_IDLE_TIMEOUT_S if wait_for_history else None
        poll_attempt = 0
        while True:
            if cancel_check and cancel_check():
                self._cancel_prompt(prompt_id)
                return GenerationResult(success=False, error="사용자가 작업을 취소했습니다.")
            history_response = self._http_get(f'{self.api_url}/history/{prompt_id}', timeout=10)
            history_response.raise_for_status()
            history = history_response.json()
            if deadline is None or not isinstance(history, dict) or prompt_id in history:
                break
            if time.monotonic() >= deadline:
                return GenerationResult(success=False, error="ComfyUI 실행 완료 후 히스토리 등록 대기 시간 초과")
            delay = _HISTORY_POLL_SCHEDULE[min(poll_attempt, len(_HISTORY_POLL_SCHEDULE) - 1)]
            poll_attempt += 1
            time.sleep(delay)

        prompt_history = history.get(prompt_id, {}) if isinstance(history, dict) else {}
        if not isinstance(prompt_history, dict):
            return GenerationResult(success=False, error="ComfyUI 히스토리 형식이 올바르지 않습니다.")
        status = prompt_history.get('status', {})
        if isinstance(status, dict):
            messages = status.get('messages')
            if isinstance(messages, list):
                for event in reversed(messages):
                    if isinstance(event, (list, tuple)) and len(event) >= 2 and event[0] == 'execution_error':
                        return self._execution_failure(event[1])
            if status.get('status_str') == 'error':
                return GenerationResult(success=False, error="ComfyUI 히스토리에 실행 실패가 기록되었습니다.")
        outputs = prompt_history.get('outputs', {})
        if not isinstance(outputs, dict):
            return GenerationResult(success=False, error="ComfyUI 출력 형식이 올바르지 않습니다.")

        # Encoding/cache preparation is an explicit non-media workflow. Never
        # accept a missing, running, or failed history entry as a successful pass.
        if allow_empty_outputs:
            if (not isinstance(status, dict) or status.get('completed') is not True
                    or status.get('status_str') != 'success'):
                return GenerationResult(success=False, error="ComfyUI 준비 작업의 성공 완료를 확인할 수 없습니다.")

        if not outputs and not allow_empty_outputs:
            _logger.error("히스토리에 출력 데이터 없음")
            return GenerationResult(
                success=False,
                error="ComfyUI 히스토리에서 출력을 찾을 수 없습니다.\n"
                      "워크플로우에 미디어 저장 노드가 있는지 확인하세요."
            )

        artifacts: List[MediaArtifact] = []
        seen: set = set()
        failed_downloads: List[str] = []
        total_bytes = 0

        for raw_node_id, node_output in outputs.items():
            if not isinstance(node_output, dict):
                continue
            node_id = str(raw_node_id)
            # Known Comfy fields are handled explicitly by ``_media_kind``;
            # custom nodes with a different field name still work when their
            # file extension identifies a supported media type.
            for raw_output_field, raw_items in node_output.items():
                if not isinstance(raw_items, list):
                    continue
                output_field = str(raw_output_field)
                for item in raw_items:
                    if not isinstance(item, dict):
                        continue
                    filename = str(item.get('filename', '')).strip()
                    if not filename:
                        continue
                    initial_kind = self._media_kind(output_field, filename)
                    if initial_kind is None:
                        continue

                    subfolder = str(item.get('subfolder', ''))
                    storage_type = str(item.get('type', 'output'))
                    identity = (storage_type, subfolder, filename)
                    if identity in seen:
                        continue
                    if len(seen) >= _MAX_RESULT_ARTIFACTS:
                        return GenerationResult(
                            success=False,
                            error=f"ComfyUI 미디어 결과는 최대 {_MAX_RESULT_ARTIFACTS}개까지 허용됩니다.",
                        )
                    seen.add(identity)

                    media_response = None
                    try:
                        media_response = self._http_get(
                            f'{self.api_url}/view',
                            params={
                                'filename': filename,
                                'subfolder': subfolder,
                                'type': storage_type,
                            },
                            timeout=60,
                            stream=True,
                        )
                        media_response.raise_for_status()
                        media_data = _read_bounded_media(
                            media_response, _MAX_RESULT_BYTES - total_bytes
                        )
                        total_bytes += len(media_data)
                    except ValueError as exc:
                        return GenerationResult(success=False, error=str(exc))
                    except requests.exceptions.RequestException as exc:
                        _logger.warning(f"미디어 다운로드 실패 ({filename}): {exc}")
                        failed_downloads.append(filename)
                        continue
                    finally:
                        close_response = getattr(media_response, 'close', None)
                        if callable(close_response):
                            close_response()

                    mime = self._response_mime(media_response, filename)
                    kind = self._media_kind(output_field, filename, mime) or initial_kind
                    metadata = {
                        key: value for key, value in item.items()
                        if key != 'filename'
                    }
                    metadata.update({
                        'node_id': node_id,
                        'output_field': output_field,
                        'subfolder': subfolder,
                        'storage_type': storage_type,
                    })
                    artifacts.append(MediaArtifact(
                        kind=kind,
                        data=media_data,
                        filename=filename,
                        mime=mime,
                        metadata=metadata,
                    ))

        if not artifacts:
            if allow_empty_outputs and not failed_downloads:
                return GenerationResult(success=True, info={
                    'prompt_id': prompt_id, 'node_outputs': outputs,
                    'artifact_count': 0, 'artifact_filenames': [],
                })
            _logger.error("출력 노드에 지원되는 미디어 없음")
            detail = ""
            if failed_downloads:
                detail = "\n다운로드 실패: " + ", ".join(failed_downloads)
            return GenerationResult(
                success=False,
                error="ComfyUI 출력에서 지원되는 미디어를 찾을 수 없습니다.\n"
                      "이미지, 애니메이션, 영상 또는 오디오 저장 노드를 확인하세요."
                      + detail,
            )

        primary = next(
            (artifact for artifact in artifacts if artifact.kind == 'image'),
            None,
        ) or next(
            (artifact for artifact in artifacts if artifact.kind == 'animated'),
            None,
        )
        gen_info = {
            'prompt_id': prompt_id,
            'node_outputs': outputs,
            'filename': primary.filename if primary else artifacts[0].filename,
            'artifact_count': len(artifacts),
            'artifact_filenames': [artifact.filename for artifact in artifacts],
        }
        if failed_downloads:
            gen_info['artifact_download_errors'] = failed_downloads

        _logger.info(f"미디어 {len(artifacts)}개 수신 완료")
        return GenerationResult(
            success=True,
            image_data=primary.data if primary else None,
            info=gen_info,
            artifacts=artifacts,
        )

    # ── 공개 API ──

    def run_workflow(self, workflow: Dict,
                     progress_callback: Optional[ProgressCallback] = None,
                     cancel_check: Optional[Callable[[], bool]] = None,
                     *, allow_empty_outputs: bool = False,
                     disable_preview: bool = False) -> GenerationResult:
        """Run an already prepared API-format workflow.

        Model-specific workflow packs can use this seam without depending on
        websocket, history, progress, or media-download implementation details.
        """
        if not isinstance(workflow, dict) or not any(
            isinstance(node, dict) and node.get('class_type')
            for node in workflow.values()
        ):
            return GenerationResult(
                success=False,
                error="ComfyUI API 형식의 워크플로우가 필요합니다.",
            )
        extra_kwargs: Dict = {}
        if allow_empty_outputs:
            extra_kwargs['allow_empty_outputs'] = True
        if disable_preview:
            extra_kwargs['disable_preview'] = True
        if extra_kwargs:
            return self._queue_and_wait(workflow, progress_callback, cancel_check, **extra_kwargs)
        if cancel_check is None:
            return self._queue_and_wait(workflow, progress_callback)
        return self._queue_and_wait(workflow, progress_callback, cancel_check)

    def generate_workflow(self, mode: str, workflow: Dict, model_name: str,
                          payload: Dict,
                          progress_callback: Optional[ProgressCallback] = None,
                          cancel_check: Optional[Callable[[], bool]] = None,
                          ) -> GenerationResult:
        """Generate from a caller-approved workflow without mutating caller data.

        Used by Generation API ComfyUI profiles.  ``mode`` accepts the
        normalized API names and their short UI aliases; the workflow must be
        ComfyUI API format.  For img2img, the first ``init_images`` entry is
        uploaded into the workflow's ``LoadImage`` node.  The payload is then
        applied with the app compiler's rules (``map_external_workflow``: the
        main sampler of a single- or multi-pass graph, Forge sampler names,
        txt2img denoise 1.0, LoRA tags → loader nodes, model on a rewritable
        loader) without inserting bundled nodes, so a stock/remote ComfyUI
        keeps working.  The seed actually queued is reported as
        ``result.info['seed']``; prompt LoRAs the target lacks are skipped
        like Forge and listed in ``result.info['warnings']``.
        """
        # 프롬프트 주석(// · /* */)은 보내지 않는다 — Forge 입구와 같은 방어선(core/prompt_comments)
        payload = strip_request_comments(payload)
        mode_aliases = {
            'txt2img': 'txt2img',
            't2i': 'txt2img',
            'img2img': 'img2img',
            'i2i': 'img2img',
        }
        normalized_mode = mode_aliases.get(str(mode or '').strip().lower())
        if normalized_mode is None:
            return GenerationResult(
                success=False,
                error="mode는 txt2img(t2i) 또는 img2img(i2i)여야 합니다.",
            )
        if not isinstance(workflow, dict):
            return GenerationResult(
                success=False,
                error="ComfyUI 워크플로우는 JSON 객체여야 합니다.",
            )
        if not isinstance(payload, dict):
            return GenerationResult(
                success=False,
                error="생성 payload는 JSON 객체여야 합니다.",
            )

        if is_web_workflow(workflow):
            return GenerationResult(success=False, error=WEB_WORKFLOW_MESSAGE)

        try:
            if cancel_check and cancel_check():
                return GenerationResult(success=False, error="사용자가 작업을 취소했습니다.")
            prepared = copy.deepcopy(workflow)
            # One concrete seed for the whole job, reported back below.
            prepared_payload = with_concrete_seed(copy.deepcopy(payload))

            if normalized_mode == 'img2img':
                init_images = prepared_payload.get('init_images', [])
                if not isinstance(init_images, list) or not init_images:
                    return GenerationResult(
                        success=False,
                        error="입력 이미지가 없습니다.",
                    )
                load_image_id = self._find_load_image_node(prepared)
                if load_image_id is None:
                    return GenerationResult(
                        success=False,
                        error="img2img 워크플로우에 LoadImage 노드가 없습니다.",
                    )
                uploaded_filename = (
                    self._upload_image(init_images[0])
                    if cancel_check is None
                    else self._upload_image(init_images[0], cancel_check)
                )
                prepared[load_image_id].setdefault('inputs', {})['image'] = uploaded_filename
                prepared_payload.setdefault('denoising_strength', 0.75)

            if cancel_check and cancel_check():
                return GenerationResult(success=False, error="사용자가 작업을 취소했습니다.")
            prepared, warnings = self._map_external_workflow(
                prepared, normalized_mode, model_name, prepared_payload, cancel_check,
            )
            if cancel_check and cancel_check():
                return GenerationResult(success=False, error="사용자가 작업을 취소했습니다.")
            if cancel_check is None:
                result = self.run_workflow(prepared, progress_callback)
            else:
                result = self.run_workflow(prepared, progress_callback, cancel_check)
            result = self._with_reported_seed(result, prepared, prepared_payload)
            if warnings and isinstance(result, GenerationResult):
                info = dict(result.info or {})
                info['warnings'] = list(info.get('warnings') or []) + list(warnings)
                result.info = info
            return result
        except SchemaFetchCancelled:
            return GenerationResult(success=False, error="사용자가 작업을 취소했습니다.")
        except Exception as exc:
            _logger.error("외부 워크플로우 생성 오류: %s", exc, exc_info=True)
            return GenerationResult(
                success=False,
                error=f"ComfyUI 워크플로우 생성 오류: {exc}",
            )

    def _map_external_workflow(self, workflow: Dict, mode: str, model_name: str,
                               payload: Dict,
                               cancel_check: Optional[Callable[[], bool]] = None,
                               ) -> Tuple[dict, List[str]]:
        """Map the payload onto a profile workflow against the target's schema.

        The schema is the endpoint's shared snapshot (``_external_object_info``).
        A snapshot can predate a model/LoRA added a moment ago, so a compile
        error — or a prompt LoRA reported missing — on a cached document is
        retried once against a fresh one.  Other warnings (a split-schedule
        sampler kept as authored) do not depend on the schema and never cost
        a re-download.  No node-pack preflight: a profile may be a remote
        ComfyUI.
        """
        from core.comfy_workflow_compiler import ComfyWorkflowCompiler, WorkflowCompileError

        def build(object_info: dict) -> Tuple[dict, List[str], List[str]]:
            warnings: List[str] = []
            missing_loras: List[str] = []
            graph = ComfyWorkflowCompiler(object_info).map_external_workflow(
                workflow, mode, model_name, payload,
                warnings=warnings, missing_loras=missing_loras,
            )
            return graph, warnings, missing_loras

        object_info, cached = self._external_object_info(cancel_check)
        if cancel_check and cancel_check():
            raise SchemaFetchCancelled("사용자가 작업을 취소했습니다.")
        try:
            graph, warnings, missing_loras = build(object_info)
            if not (cached and missing_loras):
                return self._log_external_warnings(graph, warnings)
            _logger.info("캐시된 ComfyUI 스키마에 없는 LoRA → 새로 받아 1회 재확인: %s", missing_loras)
        except WorkflowCompileError as exc:
            if not cached:
                raise
            _logger.info("캐시된 ComfyUI 스키마로 매핑 실패 → 새로 받아 1회 재시도: %s", exc)
        object_info, _cached = self._external_object_info(cancel_check, fresh=True)
        if cancel_check and cancel_check():
            raise SchemaFetchCancelled("사용자가 작업을 취소했습니다.")
        graph, warnings, _missing_loras = build(object_info)
        return self._log_external_warnings(graph, warnings)

    @staticmethod
    def _log_external_warnings(graph: dict, warnings: List[str]) -> Tuple[dict, List[str]]:
        for warning in warnings:
            _logger.warning("외부 워크플로우: %s", warning)
        return graph, warnings

    def upload_media(self, data: bytes, filename: str,
                     mime: str = 'application/octet-stream',
                     overwrite: bool = True,
                     cancel_check: Optional[Callable[[], bool]] = None) -> str:
        """Upload one input artifact and return its ComfyUI input name."""
        clean_filename = str(filename or '').strip()
        if (
            not clean_filename
            or clean_filename in ('.', '..')
            or '/' in clean_filename
            or '\\' in clean_filename
        ):
            raise ValueError("filename은 경로가 아닌 안전한 파일명이어야 합니다.")
        if not isinstance(data, (bytes, bytearray, memoryview)):
            raise TypeError("data는 bytes 계열이어야 합니다.")

        if cancel_check and cancel_check():
            raise RuntimeError("사용자가 작업을 취소했습니다.")
        response = requests.post(
            f'{self.api_url}/upload/image',
            files={'image': (clean_filename, bytes(data), mime)},
            data={'overwrite': 'true' if overwrite else 'false'},
            timeout=60,
        )
        response.raise_for_status()
        result = response.json()
        stored_name = str(result.get('name', '')).strip()
        if not stored_name:
            raise RuntimeError("업로드 응답에 파일명이 없습니다.")
        subfolder = str(result.get('subfolder', '')).strip('/\\')
        remote_name = f"{subfolder}/{stored_name}" if subfolder else stored_name
        _logger.info(f"미디어 업로드 완료: {remote_name}")
        return remote_name

    def txt2img(self, model_name: str, payload: Dict,
                progress_callback: Optional[ProgressCallback] = None,
                cancel_check: Optional[Callable[[], bool]] = None) -> GenerationResult:
        """텍스트→이미지 생성 (설정 workflow 또는 앱 소유 기본 graph)."""
        # 프롬프트 주석(// · /* */)은 그래프·저장 문맥(_last_generation_context)에 넣지 않는다 — Forge 와 같은 방어선
        payload = strip_request_comments(payload)
        try:
            if cancel_check and cancel_check():
                return GenerationResult(success=False, error="사용자가 작업을 취소했습니다.")
            _logger.info(f"=== ComfyUI txt2img 시작 ===")
            _logger.info(f"모델: {model_name}")
            _logger.info(f"워크플로우 경로: {self._configured_workflow_path('txt2img') or '(미설정)'}")
            # Forge picks one seed for -1; every pass (base, Hires, ADetailer,
            # SAM3) uses it and it is reported back (info['seed']).
            job_payload = with_concrete_seed(payload)
            custom_workflow = self._load_configured_workflow('txt2img')
            from core.comfy_workflow_controls import generation_workflow_controls
            controls = generation_workflow_controls(
                self.api_url, self._configured_workflow_path('txt2img'), custom_workflow, payload, 'txt2img',
            )
            compile_warnings: List[dict] = []

            def build(compiler):
                compile_warnings.clear()   # 재시도(새 스키마)한 마지막 컴파일의 경고만
                return compiler.compile(
                    'txt2img', model_name, job_payload, workflow=custom_workflow,
                    workflow_controls=controls, warnings=compile_warnings,
                )

            workflow = self._compile_graph(build, compile_warnings)
            self._last_generation_context = {
                'model_name': model_name, 'payload': copy.deepcopy(dict(payload)),
            }
            disable_preview = self._payload_disables_preview(job_payload)
            if disable_preview:
                result = self._queue_and_wait(workflow, progress_callback, cancel_check, disable_preview=True)
            elif cancel_check is None:
                result = self._queue_and_wait(workflow, progress_callback)
            else:
                result = self._queue_and_wait(workflow, progress_callback, cancel_check)
            result = self._with_reported_seed(result, workflow, job_payload)
            return self._with_result_notices(result, job_payload, compile_warnings)

        except FileNotFoundError as e:
            _logger.error(f"워크플로우 파일 없음: {e}")
            return GenerationResult(success=False, error=f"워크플로우 파일을 찾을 수 없습니다:\n{e}")
        except json.JSONDecodeError as e:
            _logger.error(f"워크플로우 JSON 파싱 실패: {e}")
            return GenerationResult(success=False, error=f"워크플로우 JSON 파싱 실패:\n{e}")
        except RuntimeError as e:
            _logger.error(f"워크플로우 처리 오류: {e}")
            return GenerationResult(success=False, error=str(e))
        except Exception as e:
            _logger.error(f"예기치 못한 오류: {e}", exc_info=True)
            return GenerationResult(success=False, error=f"ComfyUI 생성 오류: {e}")

    @staticmethod
    def _with_reported_seed(result: GenerationResult, graph: dict,
                            payload: Dict) -> GenerationResult:
        """Report the seed that was actually queued, like Forge's info.seed.

        The graph's single main sampler is authoritative (workflow controls
        are applied after compilation); graphs without one fall back to the
        job's concrete payload seed.  Viewer, '시드 탐색' and gen_stats read
        ``info['seed']``.
        """
        if not isinstance(result, GenerationResult) or not result.success:
            return result
        seed = graph_main_seed(graph) if isinstance(graph, dict) else None
        if seed is None:
            seed = _int_or(payload.get('seed') if isinstance(payload, dict) else None, -1)
        if seed >= 0:
            info = dict(result.info or {})
            info['seed'] = seed
            result.info = info
        return result

    @staticmethod
    def _with_result_notices(result: GenerationResult, payload: Dict,
                             compile_warnings: List[dict]) -> GenerationResult:
        """sam-extra 결과를 Forge 결과처럼 알린다(info 의 sam-extra 알림 — UI 가 토스트로 띄운다).

        * VAE DeGrid — 컴파일러가 노드를 뺐으면(팩 1.5.0 이전·모델 없음·사용자 워크플로에 자리 없음) 그 이유를, 노드가
          돌았으면 이미지마다 리포트(``ui.ai_studio_degrid`` — 실패해도 이미지는 그대로 저장된다)를 Forge 와 같은 규칙으로
          읽는다(core/comfy_degrid_report).
        * Anima SPEED·Extra Samplers — 컴파일러가 노드를 뺀 이유(SPEED 건너뜀·설정 오류)와 Spectrum 아래 Dy 보조 스텝
          건너뜀을 Forge 결과와 같은 알림으로(core/comfy_compile_notices — Forge 도 알리지 않는 경고는 로그만).
        실패한 생성에는 붙이지 않는다(오류가 따로 보인다).
        """
        if not isinstance(result, GenerationResult) or not result.success:
            return result
        from core import comfy_compile_notices, comfy_degrid_report

        info = result.info if isinstance(result.info, dict) else {}
        notices = [*comfy_degrid_report.result_notices(payload, info.get('node_outputs'), compile_warnings),
                   *comfy_compile_notices.compile_warning_notices(compile_warnings)]
        if notices:
            result.info = comfy_degrid_report.merge_into_info(info, notices)
        return result

    def _upload_image(self, image_b64: str,
                      cancel_check: Optional[Callable[[], bool]] = None) -> str:
        """ComfyUI에 이미지 업로드 → 파일명 반환"""
        if not isinstance(image_b64, str) or not image_b64.strip():
            raise ValueError("입력 이미지는 base64 문자열이어야 합니다.")

        encoded = image_b64.strip()
        if encoded[:5].lower() == 'data:':
            header, separator, encoded = encoded.partition(',')
            if not separator or ';base64' not in header.lower():
                raise ValueError("입력 이미지 data URI가 올바르지 않습니다.")

        compact = ''.join(encoded.split())
        compact += '=' * (-len(compact) % 4)
        try:
            image_bytes = base64.b64decode(compact, validate=True)
        except (binascii.Error, ValueError) as exc:
            raise ValueError("입력 이미지 base64가 올바르지 않습니다.") from exc
        if not image_bytes:
            raise ValueError("입력 이미지가 비어 있습니다.")

        try:
            with Image.open(io.BytesIO(image_bytes)) as image:
                image_format = str(image.format or '').upper()
                image.verify()
        except (OSError, ValueError) as exc:
            raise ValueError("지원되는 입력 이미지 파일이 아닙니다.") from exc

        format_info = _UPLOAD_IMAGE_FORMATS.get(image_format)
        if format_info is None:
            raise ValueError("입력 이미지는 PNG/JPEG/WebP/BMP/TIFF만 지원합니다.")
        extension, mime = format_info
        # 내용 해시 이름: 서로 다른 입력(원본/마스크, 대기열의 다른 작업)은 절대 같은
        # 이름을 쓰지 않고, 같은 원본을 N번 처리해도 input 폴더에 사본이 쌓이지 않는다.
        # overwrite=false 면 ComfyUI 가 같은 이름·같은 내용의 파일을 다시 쓰지 않고
        # 그 이름을 돌려준다(내용이 다르면 'name (1).ext' 로 저장해 그 이름을 준다).
        # 규칙은 Krea2 업로드와 공유한다(core/comfy_upload_names.py).
        from core.comfy_upload_names import content_upload_name

        filename = content_upload_name(image_bytes, 'input', extension)
        if cancel_check is None:
            return self.upload_media(image_bytes, filename, mime, overwrite=False)
        return self.upload_media(
            image_bytes, filename, mime, overwrite=False, cancel_check=cancel_check
        )

    def _find_load_image_node(self, workflow: dict) -> Optional[str]:
        """LoadImage 노드 ID 찾기"""
        for node_id, node in workflow.items():
            if not isinstance(node, dict):
                continue
            if node.get('class_type') == 'LoadImage':
                return node_id
        return None

    def img2img(self, model_name: str, payload: Dict,
                progress_callback: Optional[ProgressCallback] = None,
                cancel_check: Optional[Callable[[], bool]] = None) -> GenerationResult:
        """이미지→이미지/인페인트 생성 (custom workflow가 없어도 동작)."""
        payload = strip_request_comments(payload)   # 프롬프트 주석은 보내지 않는다(txt2img 와 같다)
        try:
            if cancel_check and cancel_check():
                return GenerationResult(success=False, error="사용자가 작업을 취소했습니다.")
            _logger.info("=== ComfyUI img2img 시작 ===")
            init_images = payload.get('init_images', [])
            if not isinstance(init_images, list) or not init_images:
                return GenerationResult(success=False, error="입력 이미지가 없습니다.")
            uploaded_filename = (
                self._upload_image(init_images[0])
                if cancel_check is None
                else self._upload_image(init_images[0], cancel_check)
            )
            mask_value = next((
                payload.get(key) for key in ('mask', 'mask_image', 'mask_base64')
                if isinstance(payload.get(key), str) and payload.get(key).strip()
            ), '')
            uploaded_mask = ''
            if mask_value:
                uploaded_mask = (
                    self._upload_image(mask_value)
                    if cancel_check is None
                    else self._upload_image(mask_value, cancel_check)
                )
            mode = 'inpaint' if mask_value or payload.get('use_image_alpha_as_mask') else 'img2img'
            job_payload = with_concrete_seed(payload)
            custom_workflow = self._load_configured_workflow('img2img')
            from core.comfy_workflow_controls import generation_workflow_controls
            controls = generation_workflow_controls(
                self.api_url, self._configured_workflow_path('img2img'), custom_workflow, payload, 'img2img',
            )
            compile_warnings: List[dict] = []

            def build(compiler):
                compile_warnings.clear()   # 재시도(새 스키마)한 마지막 컴파일의 경고만
                return compiler.compile(
                    mode, model_name, job_payload, workflow=custom_workflow,
                    uploaded_image=uploaded_filename, uploaded_mask=uploaded_mask,
                    workflow_controls=controls, warnings=compile_warnings,
                )

            workflow = self._compile_graph(build, compile_warnings)
            self._last_generation_context = {
                'model_name': model_name, 'payload': copy.deepcopy(dict(payload)),
            }

            disable_preview = self._payload_disables_preview(job_payload)
            if disable_preview:
                result = self._queue_and_wait(workflow, progress_callback, cancel_check, disable_preview=True)
            elif cancel_check is None:
                result = self._queue_and_wait(workflow, progress_callback)
            else:
                result = self._queue_and_wait(workflow, progress_callback, cancel_check)
            result = self._with_reported_seed(result, workflow, job_payload)
            return self._with_result_notices(result, job_payload, compile_warnings)

        except RuntimeError as e:
            _logger.error(f"img2img 오류: {e}")
            return GenerationResult(success=False, error=str(e))
        except Exception as e:
            _logger.error(f"img2img 예외: {e}", exc_info=True)
            return GenerationResult(success=False, error=f"ComfyUI img2img 오류: {e}")

    @staticmethod
    def _result_as_base64(
        result: GenerationResult, operation: str, *, prefer_last: bool = False,
    ) -> str:
        if not result.success:
            raise RuntimeError(result.error or f"ComfyUI {operation} 실패")
        if prefer_last:
            image_artifacts = [
                artifact for artifact in (result.artifacts or [])
                if artifact.kind in {'image', 'animated'} and artifact.data
            ]
            if image_artifacts:
                return base64.b64encode(image_artifacts[-1].data).decode('ascii')
        if not result.image_data:
            raise RuntimeError(f"ComfyUI {operation} 결과에 이미지가 없습니다.")
        return base64.b64encode(result.image_data).decode('ascii')

    def _saved_generation_context(self, settings: Dict) -> Tuple[str, dict]:
        """Resolve a model context for standalone detail operations."""
        if self._last_generation_context:
            base = copy.deepcopy(self._last_generation_context)
            model_name = str(settings.get('model') or base.get('model_name') or '').strip()
            payload = dict(base.get('payload') or {})
        else:
            saved = {}
            try:
                with open(config.PROMPT_SETTINGS_FILE, 'r', encoding='utf-8') as handle:
                    loaded = json.load(handle)
                    if isinstance(loaded, dict):
                        saved = loaded
            except (OSError, ValueError, TypeError) as exc:
                _logger.warning("저장된 생성 설정 읽기 실패: %s", exc)
            model_name = str(settings.get('model') or saved.get('model') or '').strip()
            modules = []
            vae_name = str(saved.get('vae_main') or '').strip()
            if vae_name:
                modules.append(vae_name)
            te_value = saved.get('te_main') or ''
            if isinstance(te_value, str):
                modules.extend(item.strip() for item in te_value.split(',') if item.strip())
            elif isinstance(te_value, list):
                modules.extend(str(item).strip() for item in te_value if str(item).strip())
            payload = {
                'prompt': str(saved.get('main_prompt') or ''),
                'negative_prompt': str(saved.get('negative_prompt') or ''),
                'sampler_name': str(saved.get('sampler') or 'euler'),
                'scheduler': str(saved.get('scheduler') or 'normal'),
                'steps': _int_or(saved.get('steps'), 28),
                'cfg_scale': _float_or(saved.get('cfg'), 7.0),
                'seed': _int_or(saved.get('seed'), -1),
                'alwayson_scripts': copy.deepcopy(saved.get('alwayson_scripts') or {}),
            }
            if saved.get('shift') is not None:
                payload['distilled_cfg_scale'] = _float_or(saved['shift'], 1.0)
            if modules:
                payload['forge_additional_modules'] = modules
        if not model_name:
            raise RuntimeError(
                "단독 ComfyUI 후처리에 사용할 생성 모델이 없습니다. "
                "먼저 모델을 선택해 생성하거나 settings.model을 지정하세요."
            )
        payload.update({key: value for key, value in settings.items() if key in {
            'forge_additional_modules', 'weight_dtype', 'clip_type', 'comfy_clip_type',
            'clip_device', 'sampler_name', 'scheduler', 'steps', 'cfg_scale', 'seed',
            'distilled_cfg_scale',
        }})
        # Explicit API settings override saved scripts case-insensitively, just
        # like the compiler's lookup, without mutating either caller dictionary.
        scripts = copy.deepcopy(payload.get('alwayson_scripts') or {})
        if not isinstance(scripts, dict):
            scripts = {}
        overrides = settings.get('alwayson_scripts')
        if isinstance(overrides, dict):
            for name, block in overrides.items():
                scripts = {key: value for key, value in scripts.items()
                           if str(key).strip().casefold() != str(name).strip().casefold()}
                scripts[name] = copy.deepcopy(block)
        payload['alwayson_scripts'] = scripts
        return model_name, payload

    _AUX_KINDS = {'adetailer': 'adetailer', 'sam3': 'sam3', 'refine': 'refine'}   # kind → alwayson_propagation AUX_*

    @staticmethod
    def _replace_sampling_blocks(scripts: dict, envelope: Dict, kind: str, settings: Dict,
                                 actual_model: str = '') -> dict:
        """봉투(클릭한 순간의 T2I 패널 — P7)가 있으면 저장 문맥의 샘플링 블록을 봉투 값으로 **교체**한다.

        저장 문맥(마지막 생성)의 PROPAGATION 제목(가이던스·NegPiP·Anima38 …)은 모두 빼고 봉투의 이 패스 몫을
        넣는다 — 생성 뒤 가이던스를 껐으면 보조 패스에도 없다. 명시 ``settings['alwayson_scripts']``(외부 호출자)가
        봉투보다 우선한다(그 제목은 저장 문맥 값도 봉투 값도 덮지 않는다 — _saved_generation_context 가 이미 넣었다).
        모델에 묶인 블록(Anima38 — T2I 모델 종류로 만들었다)은 이 패스가 실제로 쓰는 모델(``actual_model`` — 저장 문맥의
        모델)이 봉투 모델과 같을 때만 넣는다(critic A7, core/alwayson_propagation.drop_model_bound).
        """
        from core import alwayson_propagation as ap

        overrides = settings.get('alwayson_scripts')
        explicit = ({str(name).strip().casefold() for name in overrides}
                    if isinstance(overrides, dict) else set())
        out = {name: block for name, block in scripts.items()
               if ap.canonical_title(name) not in ap.PROPAGATION or str(name).strip().casefold() in explicit}
        blocks = ap.blocks_for(envelope, ComfyUIBackend._AUX_KINDS[kind], backend=ap.BACKEND_COMFY,
                               aux_settings=settings)
        blocks, dropped = ap.drop_model_bound(blocks, envelope_model=envelope.get('model'), actual_model=actual_model)
        if dropped:
            _logger.info("%s: 저장된 생성 모델(%s)이 메인 생성 모델(%s)과 달라(또는 몰라) 전달하지 않음 — %s",
                         ap.aux_label(ComfyUIBackend._AUX_KINDS[kind]), actual_model or '모름',
                         envelope.get('model') or '모름', ', '.join(dropped))
        for title, block in blocks.items():
            if title.casefold() not in explicit:
                out[title] = block
        return out

    def _standalone_detail(self, image_b64: str, settings: Dict, kind: str) -> str:
        from core.alwayson_propagation import take_envelope

        settings, envelope = take_envelope(settings)
        model_name, payload = self._saved_generation_context(settings)
        # This action requests a new, explicit image pass. A previous T2I
        # quality preset is not part of its reusable model/conditioning context.
        payload.pop('_comfy_detail_passes', None)
        payload.pop('_comfy_workflow_snapshot', None)
        width, height = _base64_image_size(image_b64)
        # SAM3 "only masked" samples its crop at Forge's p.width/p.height. For a
        # standalone pass Forge sends width/height = the input image size
        # (webui_backend sam3()/refine()/_build_postprocess_payload), so the
        # extension samples at the image size — never at whatever txt2img ran
        # last. Pin it explicitly so the preserved generation payload (its
        # pre-Hires size or a stale key) can never leak into this pass.
        # Only in-generation SAM3 samples at the base size, which the compiler
        # takes from that generation's own payload width/height.
        # Prior image passes never carry over. Model/conditioning scripts (Anima
        # bypass/semantic negative, NegPiP, guidance, Detail Daemon) come from the
        # envelope — the T2I panel at click time, same as the Forge path (P7) —
        # or, without one (API callers), from the saved generation context.
        # 메인 요청 전용 블록(Rule.passes 가 빈 행 — VAE DeGrid 같은 최종 이미지 블록)은 메인 생성 결과에만 한 번: 봉투
        # 없는 API 호출자의 저장 문맥에서도 뗀다(봉투가 있으면 _replace_sampling_blocks 가 PROPAGATION 제목을 모두 뗀다).
        # 명시 settings['alwayson_scripts'] 로 다시 넣어도 compile_postprocess 는 DeGrid 를 만들지 않는다(D1).
        from core.alwayson_propagation import canonical_title, main_only_titles
        final_only = set(main_only_titles())
        scripts = {name: block for name, block in payload['alwayson_scripts'].items()
                   if str(name).strip().casefold() not in {'adetailer', 'sam3 mask'}
                   and canonical_title(name) not in final_only}
        if envelope is not None:
            scripts = self._replace_sampling_blocks(scripts, envelope, kind, settings, model_name)
        if kind == 'adetailer':
            # Forge 단독/배치 ADetailer 의 img2img 프롬프트 = ad_prompt, 네거티브 = ad_negative 뿐이다(webui_backend
            # adetailer → _build_postprocess_payload). 빈 ad_prompt 슬롯은 그 빈 프롬프트를 물려받아(!adetailer.py
            # _get_prompt) LoRA 없이 '' 를 인코딩한다 — 저장된 마지막 T2I 프롬프트(태그 포함)·네거티브로 채우지 않는다.
            prompt = str(settings.get('prompt') or settings.get('ad_prompt') or '')
            negative_prompt = str(settings.get('negative_prompt') or settings.get('ad_negative') or '')
        else:
            # SAM3/Refine: 빈 인페인트 프롬프트는 저장된 프롬프트로 채운다(sam3_args.build_state 가 아래에서 읽는다).
            prompt = str(settings.get('prompt') or settings.get('ad_prompt') or payload.get('prompt') or '')
            negative_prompt = str(settings.get('negative_prompt') or settings.get('ad_negative')
                                  or payload.get('negative_prompt') or '')
        payload.update({
            '_sam3_processing_width': width,
            '_sam3_processing_height': height,
            'init_images': [image_b64], 'width': width, 'height': height,
            'denoising_strength': 0.0,
            # Forge 경로(webui_backend adetailer/sam3/refine)처럼 서버 output 에
            # 사본을 남기지 않는다. 결과는 앱이 받아 직접 저장한다.
            'save_images': False,
            'prompt': prompt,
            'negative_prompt': negative_prompt,
            'alwayson_scripts': scripts,
        })
        if kind == 'adetailer':
            args = settings.get('adetailer_args')
            if not isinstance(args, list):
                slot = {
                    'ad_tab_enable': True,
                    'ad_model': str(settings.get('ad_model') or 'face_yolov8n.pt'),
                    'ad_prompt': str(settings.get('ad_prompt') or ''),
                    'ad_negative_prompt': str(settings.get('ad_negative') or ''),
                    'ad_confidence': _float_or(settings.get('ad_confidence'), 0.3),
                    'ad_denoising_strength': _float_or(settings.get('ad_denoise'), 0.4),
                    'ad_dilate_erode': _int_or(settings.get('ad_dilate_erode'), 4),
                    'ad_mask_blur': _int_or(settings.get('ad_mask_blur'), 4),
                    'ad_inpaint_only_masked': True,
                    'ad_inpaint_only_masked_padding': _int_or(settings.get('ad_padding'), 32),
                    'ad_use_steps': False, 'ad_steps': _int_or(settings.get('steps'), 28),
                    'ad_use_cfg_scale': False, 'ad_cfg_scale': _float_or(settings.get('cfg_scale'), 7.0),
                    'ad_use_sampler': False,
                }
                args = [True, False, slot]
            payload['alwayson_scripts']['ADetailer'] = {'args': args}
        else:
            from core import sam3_args
            state = sam3_args.build_state(
                settings,
                prompt=str(payload.get('prompt') or ''),
                negative_prompt=str(payload.get('negative_prompt') or ''),
            )
            payload['alwayson_scripts'][sam3_args.SCRIPT_SAM3] = {'args': [state]}
        # 프롬프트 주석(// · /* */)은 보내지 않는다 — Forge 단독 패스(_run_img2img_postprocess)와 같은 방어선
        payload = strip_request_comments(payload)
        # One seed for every ADetailer/SAM3 pass of this job (-1 → drawn once),
        # stable across the compile retry below.
        payload = with_concrete_seed(payload)
        uploaded = self._upload_image(image_b64)
        detailer_class = 'ForgeNeoSAM3Refine' if kind == 'refine' else 'ForgeNeoSAM3Detailer'
        workflow = self._compile_graph(lambda compiler: compiler.compile_postprocess(
            model_name, payload, uploaded_image=uploaded,
            sam3_detailer_class=detailer_class,
        ))
        return self._result_as_base64(
            self._queue_and_wait(workflow), kind, prefer_last=(kind == 'refine'),
        )

    def upscale(self, image_b64: str, settings: Dict) -> str:
        """Run a standalone ComfyUI pixel/model upscale graph."""
        width, height = _base64_image_size(image_b64)
        uploaded = self._upload_image(image_b64)
        workflow = self._compile_graph(lambda compiler: compiler.compile_upscale(
            uploaded, settings, source_width=width, source_height=height,
        ))
        return self._result_as_base64(self._queue_and_wait(workflow), '업스케일')

    def adetailer(self, image_b64: str, settings: Dict) -> str:
        """Run the bundled Forge-compatible ADetailer node."""
        return self._standalone_detail(image_b64, settings, 'adetailer')

    def sam3(self, image_b64: str, settings: Dict) -> str:
        """Run the bundled SAM3 mask/detailer nodes."""
        if str(settings.get('sam3_mode') or 'Inpaint').strip().casefold() == 'mask only':
            from core import sam3_args

            state = sam3_args.build_state(settings)
            payload = strip_request_comments({
                'alwayson_scripts': {sam3_args.SCRIPT_SAM3: {'args': [state]}},
            })
            uploaded = self._upload_image(image_b64)
            workflow = self._compile_graph(lambda compiler: compiler.compile_sam3_mask_only(
                payload, uploaded_image=uploaded,
            ))
            return self._result_as_base64(self._queue_and_wait(workflow), 'sam3 mask')
        return self._standalone_detail(image_b64, settings, 'sam3')

    def refine(self, image_b64: str, settings: Dict) -> str:
        """Run Forge SAM3 Refine semantics through the shared Comfy detailer."""
        from core.refine_prompt import build_refine_prompts

        prompts = build_refine_prompts(
            main_prompt=settings.get('main_prompt', ''),
            main_negative=settings.get('main_negative', ''),
            target=settings.get('target', ''),
            replacement=settings.get('replacement', ''),
            negative=settings.get('negative', ''),
            inherit_main=bool(settings.get('inherit_main', True)),
            inherit_negative=bool(settings.get('inherit_negative', True)),
        )
        prepared = dict(settings)
        prepared.update({
            'sam3_mode': 'Inpaint',
            'sam3_prompt': str(settings.get('target') or 'face'),
            'sam3_inpaint_prompt': prompts['prompt'],
            'sam3_negative_prompt': prompts['negative_prompt'],
            'prompt': prompts['prompt'],
            'negative_prompt': prompts['negative_prompt'],
        })
        return self._standalone_detail(image_b64, prepared, 'refine')
