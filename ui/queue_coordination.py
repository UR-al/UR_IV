# ui/queue_coordination.py
"""대기열 매니저 ↔ 자동화 '큐 우선' 조정 — 같은 대기열을 두 소비자가 다투지 않게 한다.

대기열은 두 곳이 소비한다.
- 대기열 매니저(widgets/queue_manager.py) — 대기열 패널의 '시작'
- 자동화 '큐 우선'(ui/generator_actions.py _continue_automation) — 자동화가 돌면 덱보다 대기열을 먼저 낸다

생성 워커는 하나라 둘이 같이 돌면 같은 항목을 두 번 보내고, 실패한 쪽이 남의 '생성 중' 표시를 풀었다.
그 뒤 그 항목을 지우면 자동화가 맨 앞 항목(생성하지 않은 다음 항목)을 지웠다. 그래서
- 자동화가 도는 동안 대기열 '시작'은 거절한다(자동화가 대기열을 먼저 처리하므로 필요도 없다),
- 대기열이 도는 동안(일시정지 포함) 자동화 시작은 거절한다.
'생성 중' 표시 자체도 주인이 있다(core.queue_model.QUEUE_OWNER · AUTOMATION_OWNER).
"""
from __future__ import annotations

from typing import Any, Mapping, Optional

#: 자동화가 도는 동안 대기열 '시작'을 누르면
QUEUE_BLOCKED_BY_AUTOMATION = '자동화가 대기열 항목을 먼저 처리하고 있어 대기열을 따로 시작하지 않습니다'
#: 대기열이 도는 동안 자동화를 시작하면
AUTOMATION_BLOCKED_BY_QUEUE = '대기열이 실행 중입니다 — 대기열을 중지하거나 끝난 뒤 자동화를 시작하세요'
#: 생성 중인 항목을 지우려 했을 때(선택 삭제 · 전체 비우기)
RUNNING_ITEM_KEPT = '생성 중인 항목은 지울 수 없어 남겨 두었습니다 — 생성이 끝난 뒤 지우세요'
#: 실행 중이거나 완료된 항목을 인라인 편집하려 했을 때
EDIT_LOCKED_ITEM_NOTICE = '생성 중이거나 완료된 항목은 편집할 수 없습니다'


def queue_start_refusal(host: Any) -> str:
    """대기열 매니저 ``start_blocker`` — 자동화가 돌면 거절 사유, 아니면 빈 문자열."""
    return QUEUE_BLOCKED_BY_AUTOMATION if getattr(host, 'is_automating', False) else ''


def automation_start_refusal(host: Any) -> str:
    """자동화 시작 전 확인 — 대기열 매니저가 돌면(일시정지 포함) 거절 사유, 아니면 빈 문자열."""
    manager = getattr(host, 'queue_manager', None)
    return AUTOMATION_BLOCKED_BY_QUEUE if getattr(manager, 'is_running', False) else ''


def running_item_kept(panel: Any, requested_ids: Any = None) -> bool:
    """삭제·비우기 뒤에도 생성 중인 항목이 대기열에 남았는가.

    ``requested_ids`` 를 주면 그 항목이 요청에 들어 있었을 때만 True(선택 삭제),
    없으면 남아 있기만 하면 True(전체 비우기).
    """
    running_id = getattr(panel, 'current_processing_id', None)
    if running_id is None:
        return False
    if requested_ids is not None:
        try:
            if running_id not in requested_ids:
                return False
        except TypeError:
            return False
    getter = getattr(panel, 'get_item_by_id', None)
    return bool(callable(getter) and getter(running_id) is not None)


def announce(host: Any, message: str, level: str = 'warning') -> None:
    """상태줄 + 토스트로 알린다(웹 모드에도 닿는다). 둘 다 없으면 조용히 넘어간다."""
    if not message:
        return
    show = getattr(host, 'show_status', None)
    if callable(show):
        try:
            show(message)
        except Exception:
            pass
    from ui.status_line import notify_user
    notify_user(host, level, message)


def _panel_model(panel: Any):
    return getattr(panel, '_model', None)


def _notify_panel_changed(panel: Any) -> None:
    changed = getattr(panel, '_changed', None)
    if callable(changed):
        changed()


def retry_queue_item(panel: Any, item_id: str) -> bool:
    """실패한 대기열 항목 1건을 ``pending`` 으로 되돌리고 변경 알림을 보낸다."""
    if panel is None or not item_id:
        return False
    direct = getattr(panel, 'retry_item', None)
    if callable(direct):
        return bool(direct(item_id))
    model = _panel_model(panel)
    if model is not None and callable(getattr(model, 'retry_item', None)):
        if model.retry_item(item_id):
            _notify_panel_changed(panel)
            return True
    return False


def retry_failed_queue_items(panel: Any) -> int:
    """실패한 대기열 항목 전체를 ``pending`` 으로 되돌리고 재시도한 건수를 돌려준다."""
    if panel is None:
        return 0
    direct = getattr(panel, 'retry_failed', None)
    if callable(direct):
        return int(direct() or 0)
    model = _panel_model(panel)
    if model is not None and callable(getattr(model, 'retry_failed', None)):
        count = int(model.retry_failed() or 0)
        if count > 0:
            _notify_panel_changed(panel)
        return count
    return 0


def update_pending_queue_item(panel: Any, item_id: str, patch: Mapping[str, Any]) -> bool:
    """대기 중(``pending``) 항목의 프롬프트·파라미터를 안전하게 수정한다(실행 중·완료는 거절)."""
    if panel is None or not item_id or not isinstance(patch, Mapping):
        return False
    model = _panel_model(panel)
    if model is not None and callable(getattr(model, 'update_item', None)):
        if model.update_item(item_id, patch):
            _notify_panel_changed(panel)
            return True
        return False
    # 구형/대역 패널 폴백: 실행 중 항목만이라도 차단
    if getattr(panel, 'current_processing_id', None) == item_id:
        return False
    updater = getattr(panel, 'update_item', None)
    if callable(updater):
        return bool(updater(item_id, dict(patch)))
    return False


def mark_queue_item_failed(panel: Any, item_id: str, error: str = '') -> bool:
    """대기열 항목을 실패 상태로 표시하고 오류 메시지를 남긴다."""
    if panel is None or not item_id:
        return False
    direct = getattr(panel, 'mark_failed', None)
    if callable(direct):
        return bool(direct(item_id, error))
    model = _panel_model(panel)
    if model is not None and callable(getattr(model, 'mark_failed', None)):
        if model.mark_failed(item_id, error):
            _notify_panel_changed(panel)
            return True
    return False


def record_queue_duration(panel: Any, duration_sec: float) -> Optional[float]:
    """완료된 생성 소요 시간(초)을 대기열 모델의 이동 평균 ETA 에 반영한다."""
    model = _panel_model(panel)
    if model is not None and callable(getattr(model, 'record_duration', None)):
        return model.record_duration(duration_sec)
    return None


def queue_eta_metrics(panel: Any, *, manager: Any = None) -> tuple[Optional[float], Optional[float]]:
    """대기열 패널/매니저에서 ``(avgDurationSec, etaSeconds)`` 를 읽어 온다."""
    model = _panel_model(panel)
    if model is not None and callable(getattr(model, 'eta_seconds', None)):
        avg = getattr(model, 'avg_duration_sec', None)
        if avg is None and manager is not None:
            avg = getattr(manager, 'avg_duration_sec', None)
        eta = model.eta_seconds(avg_duration_sec=avg)
        return avg, eta
    avg_fallback = getattr(panel, 'avg_duration_sec', None)
    if avg_fallback is None and manager is not None:
        avg_fallback = getattr(manager, 'avg_duration_sec', None)
    return avg_fallback, None


__all__ = [
    'AUTOMATION_BLOCKED_BY_QUEUE',
    'EDIT_LOCKED_ITEM_NOTICE',
    'QUEUE_BLOCKED_BY_AUTOMATION',
    'RUNNING_ITEM_KEPT',
    'announce',
    'automation_start_refusal',
    'mark_queue_item_failed',
    'queue_eta_metrics',
    'queue_start_refusal',
    'record_queue_duration',
    'retry_failed_queue_items',
    'retry_queue_item',
    'running_item_kept',
    'update_pending_queue_item',
]
