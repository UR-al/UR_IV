"""대기열 고급 제어(ETA 이동 평균 · 실패 재시도 · 대기 항목 인라인 편집) 단위 테스트."""
import itertools
import json
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

from core.queue_model import QUEUE_OWNER, QueueModel, vue_queue_state
from ui.queue_coordination import (
    mark_queue_item_failed,
    queue_eta_metrics,
    record_queue_duration,
    retry_failed_queue_items,
    retry_queue_item,
    update_pending_queue_item,
)
from ui.queue_vue_sync import QueueVueSync
from widgets.queue_panel import QueuePanel


class _FakeClock:
    def __init__(self, start: float = 100.0):
        self.now = start

    def __call__(self) -> float:
        return self.now

    def advance(self, seconds: float) -> None:
        self.now += seconds


class _Signal:
    def __init__(self):
        self.values = []

    def emit(self, *args):
        self.values.append(args)


def _make_model(n: int = 0, *, clock=None, eta_window: int = 20):
    counter = itertools.count(1)
    model = QueueModel(
        id_factory=lambda: f"q{next(counter)}",
        clock=clock,
        eta_window=eta_window,
    )
    for i in range(n):
        model.add({'prompt': f'prompt {i}', 'negative_prompt': '', 'seed': -1, 'steps': 25, 'cfg_scale': 7.0})
    return model


class QueueEtaTests(unittest.TestCase):
    def test_rolling_average_duration_and_eta_across_running_and_pending(self):
        clock = _FakeClock(10.0)
        model = _make_model(4, clock=clock, eta_window=3)

        # 완료 이력이 없으면 평균·ETA 모두 None
        self.assertIsNone(model.avg_duration_sec)
        self.assertIsNone(model.eta_seconds())

        # q1 실행 (12초 소요) → consume 시 이동 평균 자동 기록
        self.assertTrue(model.claim('q1', QUEUE_OWNER))
        clock.advance(12.0)
        self.assertIsNotNone(model.consume('q1'))
        self.assertEqual(model.avg_duration_sec, 12.0)
        # 남은 대기 3건 × 12초 = 36.0초
        self.assertEqual(model.eta_seconds(), 36.0)

        # q2 실행 중 4초 경과 → 현재 항목 남은 8초 + 대기 2건(24초) = 32.0초
        self.assertTrue(model.claim('q2', QUEUE_OWNER))
        clock.advance(4.0)
        self.assertEqual(model.eta_seconds(), 32.0)

        # q2 완료(총 18초) → 평균 (12 + 18) / 2 = 15.0초, 대기 2건 × 15초 = 30.0초
        clock.advance(14.0)
        self.assertIsNotNone(model.consume('q2'))
        self.assertEqual(model.avg_duration_sec, 15.0)
        self.assertEqual(model.eta_seconds(), 30.0)

        # window=3 검증: 30초, 60초 추가 시 [18, 30, 60] 평균 36.0초
        model.record_duration(30.0)
        model.record_duration(60.0)
        self.assertEqual(model.avg_duration_sec, 36.0)

    def test_release_and_invalid_durations_do_not_pollute_average(self):
        clock = _FakeClock(0.0)
        model = _make_model(2, clock=clock)
        model.claim('q1', QUEUE_OWNER)
        clock.advance(50.0)
        self.assertTrue(model.release('q1', QUEUE_OWNER))
        self.assertIsNone(model.avg_duration_sec)

        model.record_duration(0)
        model.record_duration(-5)
        model.record_duration(float('nan'))
        model.record_duration(float('inf'))
        self.assertIsNone(model.avg_duration_sec)

    def test_eta_excludes_failed_and_done_items(self):
        model = _make_model(4)
        model.record_duration(10.0)
        model.mark_failed('q1', 'OOM')
        model.mark_done('q2')
        # pending 2건(q3, q4) × 10초 = 20.0초
        self.assertEqual(model.eta_seconds(), 20.0)
        model.mark_done('q3')
        model.mark_done('q4')
        self.assertEqual(model.eta_seconds(), 0.0)


class QueueRetryTests(unittest.TestCase):
    def test_retry_single_failed_item_resets_status_and_clears_error(self):
        model = _make_model(2)
        model.claim('q1', QUEUE_OWNER)
        self.assertTrue(model.mark_failed('q1', 'CUDA out of memory'))
        self.assertIsNone(model.processing_id)
        self.assertEqual(model.item_status('q1'), 'failed')
        self.assertEqual(model.get('q1')['error'], 'CUDA out of memory')

        # 대기 중인 q2 는 retry 대상이 아니다
        self.assertFalse(model.retry_item('q2'))
        self.assertFalse(model.retry_item('missing'))

        self.assertTrue(model.retry_item('q1'))
        item = model.get('q1')
        self.assertEqual(item['status'], 'pending')
        self.assertEqual(item['error'], '')
        self.assertEqual(item['retry_count'], 1)
        self.assertEqual(model.failed_count(), 0)

    def test_retry_failed_resets_all_failed_items_only(self):
        model = _make_model(4)
        model.mark_failed('q1', 'err 1')
        model.mark_done('q2')
        model.mark_failed('q3', 'err 3')
        self.assertEqual(model.failed_count(), 2)

        retried = model.retry_failed()
        self.assertEqual(retried, 2)
        self.assertEqual(model.failed_count(), 0)
        self.assertEqual(model.item_status('q1'), 'pending')
        self.assertEqual(model.get('q1')['error'], '')
        self.assertEqual(model.item_status('q2'), 'done')
        self.assertEqual(model.item_status('q3'), 'pending')
        self.assertEqual(model.get('q3')['error'], '')
        self.assertEqual(model.item_status('q4'), 'pending')
        self.assertEqual(model.retry_failed(), 0)


class QueueInlineEditTests(unittest.TestCase):
    def test_update_item_edits_pending_item_fields(self):
        model = _make_model(2)
        ok = model.update_item('q1', {
            'prompt': '1girl, starry night',
            'negative': 'lowres, blurry',
            'seed': '98765',
            'steps': '32',
            'cfg': '6.5',
        })
        self.assertTrue(ok)
        item = model.get('q1')
        self.assertEqual(item['prompt'], '1girl, starry night')
        self.assertEqual(item['negative_prompt'], 'lowres, blurry')
        self.assertEqual(item['seed'], 98765)
        self.assertEqual(item['steps'], 32)
        self.assertEqual(item['cfg_scale'], 6.5)
        self.assertEqual(item['cfg'], 6.5)

    def test_update_item_safely_rejects_running_done_failed_and_invalid_patches(self):
        model = _make_model(3)
        model.claim('q1', QUEUE_OWNER)
        model.mark_done('q2')
        model.mark_failed('q3', 'boom')

        self.assertFalse(model.update_item('q1', {'prompt': 'blocked'}))
        self.assertEqual(model.get('q1')['prompt'], 'prompt 0')

        self.assertFalse(model.update_item('q2', {'prompt': 'blocked'}))
        self.assertEqual(model.get('q2')['prompt'], 'prompt 1')

        self.assertFalse(model.update_item('q3', {'prompt': 'blocked'}))
        self.assertEqual(model.get('q3')['prompt'], 'prompt 2')

        # 재시도해 pending 이 된 뒤에는 편집 가능
        self.assertTrue(model.retry_item('q3'))
        self.assertTrue(model.update_item('q3', {'prompt': 'fixed prompt', 'steps': 20}))
        self.assertEqual(model.get('q3')['prompt'], 'fixed prompt')
        self.assertEqual(model.get('q3')['steps'], 20)

        # 유효하지 않은 값만 담긴 패치는 거절
        self.assertFalse(model.update_item('q3', {'steps': 0, 'cfg': -2, 'seed': 'not-int'}))
        self.assertFalse(model.update_item('missing', {'prompt': 'x'}))


class QueueCoordinationAndVueSyncTests(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.panel = QueuePanel(
            state_path=Path(self._tmp.name) / 'queue_state.json',
            prefs_path=Path(self._tmp.name) / 'ui_prefs.json',
            schedule=lambda _ms, _fn: None,
            restore=False,
        )
        self.bridge = SimpleNamespace(queueUpdated=_Signal(), queueItemAdded=_Signal())
        self.manager = SimpleNamespace(is_running=True, is_paused=False, generated_count=1)
        self.host = SimpleNamespace(
            queue_panel=self.panel,
            queue_manager=self.manager,
            vue_bridge=self.bridge,
            is_automating=False,
            show_status=lambda *_: None,
        )
        self.sync = QueueVueSync(self.host, schedule=lambda _ms, _fn: None)

    def test_vue_sync_emits_eta_metrics_and_failed_count_while_preserving_legacy_helper(self):
        # legacy vue_queue_state 기본 호출은 기존 7키 계약을 그대로 유지한다
        legacy = vue_queue_state([{'id': 'a'}], running=False, paused=False, completed=0)
        self.assertEqual(
            set(legacy),
            {'items', 'running', 'paused', 'current_index', 'completed', 'processing_index', 'automation'},
        )

        a = self.panel.add_single_item({'prompt': 'first'})
        b = self.panel.add_single_item({'prompt': 'second'})
        c = self.panel.add_single_item({'prompt': 'third'})
        self.assertEqual(record_queue_duration(self.panel, 20.0), 20.0)
        self.assertTrue(mark_queue_item_failed(self.panel, a, 'backend timeout'))

        avg, eta = queue_eta_metrics(self.panel)
        self.assertEqual(avg, 20.0)
        self.assertEqual(eta, 40.0)  # b, c 대기 2건 × 20초

        self.sync.request_state()
        self.sync.flush()
        payload = json.loads(self.bridge.queueUpdated.values[-1][0])
        self.assertEqual(payload['avgDurationSec'], 20.0)
        self.assertEqual(payload['etaSeconds'], 40.0)
        self.assertEqual(payload['failedCount'], 1)

        # 인라인 수정(대기 항목 성공, 실패/실행 중 거절)
        self.assertTrue(update_pending_queue_item(self.panel, b, {'prompt': 'edited second', 'seed': 77, 'cfg': 5.5}))
        self.assertEqual(self.panel.get_item_by_id(b)['prompt'], 'edited second')
        self.assertEqual(self.panel.get_item_by_id(b)['seed'], 77)
        self.assertEqual(self.panel.get_item_by_id(b)['cfg_scale'], 5.5)

        self.panel.claim_processing(c, QUEUE_OWNER)
        self.assertFalse(update_pending_queue_item(self.panel, c, {'prompt': 'should fail'}))

        # 실패 항목 재시도
        self.assertTrue(retry_queue_item(self.panel, a))
        self.assertEqual(self.panel.get_item_by_id(a)['status'], 'pending')
        self.assertEqual(self.panel.get_item_by_id(a)['error'], '')

        mark_queue_item_failed(self.panel, a, 'err A')
        mark_queue_item_failed(self.panel, b, 'err B')
        self.assertEqual(retry_failed_queue_items(self.panel), 2)
        self.assertEqual(self.panel._model.failed_count(), 0)


if __name__ == '__main__':
    unittest.main()
