"""Generation progress sent to the viewer without fetching options or starting an engine."""
import json
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch


class LoaderStartTests(unittest.TestCase):
    def test_bridge_emits_an_actual_boolean_before_progress(self):
        from ui.vue_bridge import VueBridge
        bridge = VueBridge()
        events = []
        bridge.generationStarted.connect(lambda previews: events.append(('start', previews)))
        bridge.generationProgress.connect(lambda step, total: events.append(('step', step, total)))
        bridge.send_start(False)
        bridge.generationProgress.emit(3, 25)
        bridge.send_start(True)
        self.assertEqual(events, [('start', False), ('step', 3, 25), ('start', True)])
        self.assertIs(events[0][1], False)

    def test_choices_survive_a_new_bridge_and_a_partial_settings_save(self):
        from core.config_migration import save_ui_prefs
        from tests.test_vue_bridge_caption import _PrefsHost
        from ui.vue_bridge import VueBridge
        bridge = VueBridge()
        bridge.set_action_handler(_PrefsHost(bridge).handle)
        preview = {'size': 122, 'inset': 14, 'zoom': 160, 'seed': False, 'hover': True}
        options = {'cosmos': {'full': 'B', 'compact': 'A'}, 'abyssal': {'full': 'A', 'compact': 'B'}}
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'ui_prefs.json'
            save_ui_prefs(str(path), {'theme': 'ember', 'themeMenuOptions': {'speed': 75}})
            with patch('core.ui_prefs.ui_prefs_path', return_value=str(path)), \
                    patch('core.storage_paths.config_file', side_effect=lambda name: Path(tmp) / name), \
                    patch('core.forge_output_policy.update_forge_save_outputs_from_prefs'), \
                    patch('core.forge_override_settings.update_forge_option_overrides_from_prefs'):
                bridge.onAction('save_ui_prefs', json.dumps({'themeGenerationLoaders': options}))
                bridge.onAction('save_ui_prefs', json.dumps({'studioPreview': preview}))
                bridge.onAction('save_ui_prefs', '{"theme": "glacier"}')
                restored = json.loads(VueBridge().getInitialConfig())['uiPrefs']
                self.assertEqual(restored['studioPreview'], preview)
                self.assertEqual(restored['themeGenerationLoaders'], options)
                self.assertEqual(restored['themeMenuOptions'], {'speed': 75})
                self.assertEqual(restored['theme'], 'glacier')

    def test_comfy_uses_the_queued_payload(self):
        from backends.comfyui_backend import ComfyUIBackend
        backend = ComfyUIBackend('http://127.0.0.1:8188')
        self.assertTrue(backend.step_previews_enabled({}))
        for payload in (
            {'disable_live_preview': True},
            {'acceleration': {'disable_live_preview': True}},
            {'_workspace_params': {'acceleration': {'disable_live_preview': True}}},
        ):
            self.assertFalse(backend.step_previews_enabled(payload))
        self.assertTrue(backend.step_previews_enabled({'disable_live_preview': False}))

    def test_webui_uses_options_already_loaded_at_connection(self):
        from backends.webui_backend import WebUIBackend
        backend = WebUIBackend('http://127.0.0.1:7860')
        self.assertTrue(backend.step_previews_enabled({}))
        for options, expected in (
            ({'live_previews_enable': False}, False),
            ({'live_previews_enable': True, 'show_progress_every_n_steps': -1}, False),
            ({'live_previews_enable': True, 'show_progress_every_n_steps': 3}, True),
        ):
            def fetch(url, **_kwargs):
                return Mock(json=lambda: options if url.endswith('/options') else [])
            with patch('backends.webui_backend.get_with_retry', side_effect=fetch), \
                    patch('backends.webui_backend._get_retrying_once', side_effect=fetch):
                backend.get_info()
            with patch('backends.webui_backend.requests.get', side_effect=AssertionError('UI thread network')):
                self.assertIs(backend.step_previews_enabled({}), expected)

    def test_i2i_inpaint_share_only_numbers_and_ignore_replaced_workers(self):
        from ui.image_job_progress import connect_image_steps
        for job in ('i2i', 'inpaint'):
            with self.subTest(job=job):
                push = Mock()
                host = SimpleNamespace(vue_bridge=SimpleNamespace(pushWidgetProperty=push))
                worker = SimpleNamespace(progress=Mock())
                attr = '_vue_' + job + '_worker'
                setattr(host, attr, worker)
                connect_image_steps(host, worker, job)
                publish = worker.progress.connect.call_args.args[0]
                push.assert_called_once_with(job + '_job', 'steps', None)
                push.reset_mock()
                publish(0, 100, None)
                publish(0, 0, None)
                publish(3, 8, 'preview')
                publish(3, 8, 'preview2')
                setattr(host, attr, object())
                publish(4, 8, None)
                push.assert_called_once_with(job + '_job', 'steps', {'step': 3, 'total': 8})
