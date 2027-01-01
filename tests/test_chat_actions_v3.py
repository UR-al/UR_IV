"""Headless chat action contracts; providers and taggers never load a model."""
import base64
import json
import os
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from PyQt6.QtCore import QCoreApplication, Qt, pyqtSignal

from core import secrets_store
from core.chat_generation import MediaGenerationJob, plan_chat_generation
from core.llm_providers import LLMResponse, get_registry
from tests.test_chat_generation_actions import Bridge, Host
from tests.test_llm_providers import _FakeHTTPResponse
from workers.chat_worker import ChatWorker


PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
SCHEMA = {'type': 'object', 'properties': {'ok': {'type': 'boolean'}}, 'required': ['ok']}


class ChatBridge(Bridge):
    chatProviderStatus = pyqtSignal(str)
    chatModelInfo = pyqtSignal(str)
    chatModelsReady = pyqtSignal(str)
    chatToken = pyqtSignal(str)


def collect(signal):
    events = []
    signal.connect(lambda raw: events.append(json.loads(raw)))
    return events


class ChatActionsV3Tests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if QCoreApplication.instance() is None:
            QCoreApplication.setAttribute(Qt.ApplicationAttribute.AA_ShareOpenGLContexts)
        cls.app = QCoreApplication.instance() or QCoreApplication([])

    def setUp(self):
        self.host = Host()
        self.host.vue_bridge = ChatBridge(self.host)
        self.action = self.host._handle_chat_action

    def wait_for(self, predicate):
        end = time.monotonic() + 4
        while not predicate() and time.monotonic() < end:
            self.app.processEvents()
            time.sleep(.002)
        self.assertTrue(predicate(), '요청이 완료되지 않았습니다')

    def test_chat_action_routes_each_provider_including_images_thinking_and_schema(self):
        seen = []

        def stream(provider, messages, **options):
            seen.append((provider, messages, options))
            options['on_token']('{"ok":true}')
            options['on_thinking']('계획')
            return LLMResponse(content='{"ok":true}', thinking='계획', done_reason='stop')

        tokens, completed = collect(self.host.vue_bridge.chatToken), collect(self.host.vue_bridge.chatDone)
        with patch.object(ChatWorker, 'start', ChatWorker.run), patch.object(get_registry(), 'stream_chat', stream):
            for info in get_registry().list_providers():
                self.action('chat_send', {
                    'id': info.id, 'provider': info.id, 'url': 'https://proxy.example/v1', 'model': 'fixture',
                    'system': '지침', 'think': 'low', 'schema': SCHEMA,
                    'messages': [{'role': 'user', 'content': '설명', 'images': [PNG]}],
                })
                provider, messages, opts = seen[-1]
                self.assertEqual(provider, info.id)
                self.assertEqual(messages[0], {'role': 'system', 'content': '지침'})
                self.assertEqual(messages[1]['images'], [PNG.split(',')[1]])
                self.assertEqual((opts['base_url'], opts['think'], opts['schema']), ('https://proxy.example/v1', 'low', SCHEMA))
                self.assertEqual(tokens[-1]['thinking'], '계획')
                self.assertTrue(completed[-1]['ok'], completed[-1].get('error'))

    def test_cloud_secret_actions_return_only_masked_status_and_survive_reload(self):
        statuses = collect(self.host.vue_bridge.chatProviderStatus)
        key = 'private-fixture-key-3991'
        with tempfile.TemporaryDirectory() as directory, \
                patch.object(secrets_store, 'default_secrets_path', return_value=Path(directory) / 'local.json'), \
                patch.object(secrets_store, '_dpapi_available', return_value=True), \
                patch.object(secrets_store, '_dpapi_encrypt', return_value='dpapi:opaque-fixture'), \
                patch.object(secrets_store, '_dpapi_decrypt', return_value=key):
            for provider in secrets_store.KNOWN_SECRET_PROVIDERS:
                payload = {'id': 'key-status', 'provider': provider}
                self.action('chat_save_api_key', {**payload, 'key': key})
                self.action('chat_get_provider_status', payload)
                self.assertEqual(secrets_store.get_api_key(provider), key)
                self.assertTrue(statuses[-1]['configured'])
                self.assertEqual(statuses[-1]['masked'], secrets_store.mask_secret(key))
                self.action('chat_delete_api_key', payload)
                self.assertFalse(statuses[-1]['configured'])
                self.assertTrue(statuses[-1]['ok'])
            with patch.object(secrets_store, 'set_api_key', side_effect=RuntimeError(key)):
                self.action('chat_save_api_key', {'provider': 'openai', 'key': key})
                self.assertFalse(statuses[-1]['ok'])
        self.assertNotIn(key, json.dumps(statuses))

    @unittest.skipUnless(os.name == 'nt', 'Windows DPAPI')
    def test_denied_encryption_does_not_write_a_key(self):
        statuses = collect(self.host.vue_bridge.chatProviderStatus)
        key = 'private-test-value'
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'denied.json'
            with patch.object(secrets_store, 'default_secrets_path', return_value=path), \
                    patch.object(secrets_store, '_dpapi_available', return_value=False):
                self.action('chat_save_api_key', {'provider': 'openai', 'key': key})
            self.assertFalse(path.exists())
        self.assertFalse(statuses[-1]['ok'])
        self.assertNotIn(key, json.dumps(statuses))

    def test_web_cloud_endpoints_cannot_redirect_credentialed_calls(self):
        self.host.web_mode = True
        done = collect(self.host.vue_bridge.chatDone)
        models = collect(self.host.vue_bridge.chatModelsReady)
        selection = {'id': 'web', 'model': 'test', 'provider': 'anthropic', 'url': 'https://proxy.example'}
        with patch.object(get_registry(), 'fetch_models') as fetch, patch.object(ChatWorker, 'start') as start:
            self.action('chat_models', selection)
            self.wait_for(lambda: models)
            self.assertFalse(models[-1]['ok'])
            self.action('chat_send', {**selection, 'messages': [{'role': 'user', 'content': 'hello'}]})
            self.assertFalse(done[-1]['ok'])
            fetch.assert_not_called()
            start.assert_not_called()

    def test_model_listing_uses_selected_registry_backend(self):
        models = collect(self.host.vue_bridge.chatModelsReady)
        with patch.object(get_registry(), 'fetch_models', return_value=['fixture']) as fetch:
            for info in get_registry().list_providers():
                self.action('chat_models', {'id': info.id, 'provider': info.id})
                self.wait_for(lambda: models and models[-1]['id'] == info.id)
                self.assertEqual(models[-1]['models'], ['fixture'])
                fetch.assert_called_with(info.id, base_url=info.default_base_url)

    def test_four_vision_extractions_preserve_order_cleanup_and_korean_progress(self):
        calls = []

        def vision(provider, *, image_path, **values):
            self.assertTrue(values['include_image'])
            self.assertEqual(image_path.read_bytes(), base64.b64decode(PNG.split(',')[1]))
            calls.append((image_path, threading.get_ident()))
            return {'prompt': f'결과 {len(calls)}', 'negative_prompt': '글자', 'data': {'x': 1}}

        events = collect(self.host.vue_bridge.chatGenerationEvent)
        with patch.object(get_registry(), 'extract_prompt_with_llm', vision), \
                patch('core.taggers.prompt_extractor.get_tagger', side_effect=AssertionError('VLM-only loaded an ONNX tagger')):
            self.action('chat_extract_prompt', {
                'id': 'vision', 'provider': 'gemini', 'model': 'fixture',
                'generation': {'family': 'moss', 'tagger': 'vlm', 'extractMode': 'fast'},
                'messages': [{'role': 'user', 'images': [PNG] * 4}],
            })
            self.wait_for(lambda: events and events[-1].get('done'))
        self.assertTrue(events[-1]['ok'], events[-1].get('error'))
        self.assertEqual([r['prompt'] for r in events[-1]['results']], [f'결과 {n}' for n in range(1, 5)])
        self.assertEqual(events[-1]['result']['negativePrompt'], '글자')
        self.assertEqual([e['message'] for e in events if e['message'].startswith('4/4')],
                         ['4/4 · 모델 준비', '4/4 · 이미지 분석', '4/4 · 프롬프트 작성'])
        self.assertTrue(all(e['elapsedMs'] >= 0 and e['id'] == 'vision' for e in events))
        self.assertTrue(all(tid != threading.get_ident() and not p.exists() for p, tid in calls))

    def test_auto_extraction_cancels_only_owner_before_next_image(self):
        entered, release = threading.Event(), threading.Event()

        def vision(provider, *, should_stop, **values):
            entered.set()
            release.wait(3)
            return {'stopped': should_stop(), 'prompt': ''}

        events = collect(self.host.vue_bridge.chatGenerationEvent)
        with patch.object(get_registry(), 'extract_prompt_with_llm', side_effect=vision) as extract:
            try:
                self.action('chat_send', {
                    'id': 'owned', 'provider': 'ollama', 'model': 'fixture',
                    'generation': {'mode': 'auto', 'family': 'h3', 'tagger': 'vlm'},
                    'messages': [{'role': 'user', 'content': '프롬프트 추출', 'images': [PNG, PNG]}],
                })
                self.assertTrue(entered.wait(3))
                self.action('chat_stop', {'id': 'other'})
                self.assertFalse(self.host._chat_media_job.cancelled.is_set())
                self.action('chat_stop', {'id': 'owned'})
                release.set()
                self.wait_for(lambda: events and events[-1].get('done'))
                self.assertTrue(events[-1]['stopped'])
                self.assertEqual(extract.call_count, 1)
            finally:
                release.set()

    def test_direct_edits_preserve_supported_reference_slots_and_negative_prompt(self):
        for family, images, mode in (('krea2', 2, 'krea2_edit'), ('moss', 4, 'moss_edit'), ('qwen', 4, 'qwen_composite')):
            with self.subTest(family=family):
                plan = plan_chat_generation({
                    'generation': {'mode': 'image', 'family': family, 'negativePrompt': '글자', 'denoise': .4},
                    'messages': [{'role': 'user', 'content': '장면', 'images': [PNG] * images}],
                })
                job = MediaGenerationJob('edit', plan)
                try:
                    prepared = job.prepare_creator({})
                    self.assertEqual((prepared['mode'], prepared['negative'], prepared['denoise']), (mode, '글자', .4))
                    self.assertEqual(len(prepared['sourcePaths']), images)
                    self.assertTrue(all(Path(p).is_file() for p in prepared['sourcePaths']))
                    if family == 'krea2':
                        self.assertEqual(prepared['referencePath'], prepared['sourcePaths'][1])
                finally:
                    job.close()

    def test_chat_send_dispatches_selected_creator_workflow_and_owns_result(self):
        from ui.chat_image_workflow import run_chat_image_workflow

        for family, count, mode in (('moss', 0, 'moss_t2i'), ('moss', 2, 'moss_edit'),
                                    ('qwen', 1, 'qwen_edit'), ('qwen', 4, 'qwen_composite'),
                                    ('krea2', 2, 'krea2_edit'), ('h3', 1, 'h3_i2v')):
            with self.subTest(mode=mode):
                events = collect(self.host.vue_bridge.chatGenerationEvent)
                sent = []

                def submit(prepared):
                    sent.append(prepared)
                    self.host.vue_bridge.creatorResult.emit(json.dumps({
                        'requestId': mode, 'ok': True, 'artifacts': [{'kind': 'image', 'path': 'output.png'}],
                    }))

                def submit_workflow(name, target, prepared):
                    self.assertEqual(name, mode)
                    self.assertIs(target.func, run_chat_image_workflow)
                    submit(prepared)

                with patch.object(self.host, '_ensure_creator_runtime', create=True), \
                        patch.object(self.host, '_creator_start_generation', submit, create=True), \
                        patch.object(self.host, '_creator_run_thread', submit_workflow, create=True):
                    self.action('chat_send', {
                        'id': mode, 'generation': {'mode': 'video' if family == 'h3' else 'image',
                                                   'family': family, 'negativePrompt': '글자'},
                        'messages': [{'role': 'user', 'content': '장면', 'images': [PNG] * count}],
                    })
                    self.wait_for(lambda: events and events[-1].get('done'))
                self.assertTrue(events[-1]['ok'], events[-1].get('error'))
                self.assertEqual(sent[0]['mode'], mode)
                self.assertEqual(events[-1]['artifacts'][0]['path'], 'output.png')

    def test_explicit_anima_rejects_a_different_checkpoint(self):
        done = collect(self.host.vue_bridge.chatDone)
        with patch.object(self.host, '_chat_generation_snapshot', return_value=('unrelated.safetensors', {})), \
                patch('backends.get_backend') as backend:
            self.action('chat_send', {
                'id': 'anima', 'generation': {'mode': 'image', 'family': 'anima'},
                'messages': [{'role': 'user', 'content': '장면'}],
            })
        self.assertFalse(done[-1]['ok'])
        self.assertIn('Anima', done[-1]['error'])
        backend.assert_not_called()

    def test_fifth_attachment_is_rejected_in_explicit_chat_and_auto(self):
        done = collect(self.host.vue_bridge.chatDone)
        with patch.object(ChatWorker, 'start') as start:
            for mode in ('chat', 'auto', 'image', 'extract_prompt'):
                self.action('chat_send', {
                    'id': mode, 'generation': {'mode': mode}, 'model': 'fixture',
                    'messages': [{'role': 'user', 'content': '설명', 'images': [PNG] * 5}],
                })
                self.assertFalse(done[-1]['ok'])
                self.assertIn('4장', done[-1]['error'])
            start.assert_not_called()

    def test_cloud_chat_schema_goes_through_real_serializers_and_worker_validation(self):
        # "title" is a property of the result, as well as a reserved schema annotation.
        schema = {'type': 'object', 'properties': {'title': {'type': 'string'}}, 'required': ['title']}
        content = '{"title":"장면"}'
        events = {
            'openai': [{'choices': [{'delta': {'content': content}, 'finish_reason': 'stop'}]}],
            'anthropic': [
                {'type': 'content_block_delta', 'delta': {'type': 'text_delta', 'text': content}},
                {'type': 'message_delta', 'delta': {'stop_reason': 'end_turn'}}, {'type': 'message_stop'},
            ],
            'gemini': [{'candidates': [{'content': {'parts': [{'text': content}]}, 'finishReason': 'STOP'}]}],
        }
        completed = collect(self.host.vue_bridge.chatDone)
        for provider, records in events.items():
            info = get_registry().get_provider(provider).info
            lines = ['data: ' + json.dumps(record) for record in records]
            if provider == 'openai':
                lines.append('data: [DONE]')
            with self.subTest(provider=provider), patch.object(ChatWorker, 'start', ChatWorker.run), \
                    patch(f'core.llm_providers.{provider}_provider.get_api_key', return_value='fixture'), \
                    patch('requests.post', return_value=_FakeHTTPResponse(lines)) as post:
                self.action('chat_send', {
                    'id': provider, 'provider': provider, 'model': info.default_models[0], 'think': 'medium',
                    'schema': schema, 'options': {'temperature': .7}, 'generation': {'mode': 'chat'},
                    'messages': [{'role': 'user', 'content': '제목', 'images': [PNG]}],
                })
                body = post.call_args.kwargs['json']
                if provider == 'openai':
                    grammar = body['response_format']['json_schema']['schema']
                    self.assertEqual(body['reasoning_effort'], 'medium')
                    self.assertNotIn('temperature', body)
                elif provider == 'anthropic':
                    grammar = body['output_config']['format']['schema']
                    self.assertNotIn('tool_choice', body)
                    self.assertIn('thinking', body)
                else:
                    grammar = body['generationConfig']['responseSchema']
                self.assertIn('title', grammar['properties'])
                self.assertTrue(completed[-1]['ok'], completed[-1].get('error'))
                self.assertEqual(completed[-1]['content'], content)

    def test_inband_errors_redact_even_unrecognized_provider_key_formats(self):
        secret = 'unspecified_vendor_secret_format_3991'
        completed = collect(self.host.vue_bridge.chatDone)
        for provider in ('openai', 'anthropic', 'gemini'):
            info = get_registry().get_provider(provider).info
            lines = ['data: ' + json.dumps({'type': 'error', 'error': {'message': 'invalid ' + secret}})]
            with self.subTest(provider=provider), patch.object(ChatWorker, 'start', ChatWorker.run), \
                    patch(f'core.llm_providers.{provider}_provider.get_api_key', return_value=secret), \
                    patch('requests.post', return_value=_FakeHTTPResponse(lines)):
                self.action('chat_send', {'id': provider, 'provider': provider, 'model': info.default_models[0],
                                          'messages': [{'role': 'user', 'content': 'hello'}]})
                self.assertFalse(completed[-1]['ok'])
                self.assertNotIn(secret, json.dumps(completed[-1]))
                self.assertIn('[REDACTED]', completed[-1]['error'])

    def test_cut_off_cloud_streams_and_length_limited_extractions_cannot_publish_success(self):
        from core.llm_providers import LLMProviderError, LLMRequest

        registry = get_registry()
        partials = {
            'openai': [{'choices': [{'delta': {'content': '{}'}}]}, '[DONE]'],
            'gemini': [{'candidates': [{'content': {'parts': [{'text': '{}'}]}}]}],
        }
        for provider, records in partials.items():
            lines = ['data: ' + (r if isinstance(r, str) else json.dumps(r)) for r in records]
            with self.subTest(provider=provider), patch('requests.post', return_value=_FakeHTTPResponse(lines)), \
                    self.assertRaises(LLMProviderError):
                registry.get_provider(provider).stream_chat(LLMRequest(messages=[], api_key='fixture'))
        valid = {'prompt': 'cat', 'negative_prompt': '', 'style_tags': [], 'aspect_ratio': '1:1', 'summary': 'cat'}
        with patch.object(registry, 'stream_chat', return_value=LLMResponse(content=json.dumps(valid), done_reason='length')), \
                self.assertRaisesRegex(LLMProviderError, '완료'):
            registry.extract_prompt_with_llm('gemini', target_family='anima', tags=['cat'])

    def test_vlm_switches_from_image_analysis_at_the_first_received_delta(self):
        from core.taggers.prompt_extractor import extract_generation_prompt

        stages, deltas = [], []

        def stream(provider, *, on_token, **options):
            self.assertEqual(stages, ['prepare', 'tagging'])
            on_token('하나')
            on_token('둘')
            self.assertEqual(stages, ['prepare', 'tagging', 'writing'])
            return {'prompt': '하나둘'}

        with tempfile.TemporaryDirectory() as directory, \
                patch.object(get_registry(), 'extract_prompt_with_llm', stream), \
                patch('core.taggers.prompt_extractor.get_tagger', side_effect=AssertionError('unexpected tagger')):
            path = Path(directory) / 'ref.png'
            path.write_bytes(base64.b64decode(PNG.split(',')[1]))
            result = extract_generation_prompt(path, 'anima', tagger_id='vlm', on_token=deltas.append,
                                               on_progress=lambda event: stages.append(event['stage']))
        self.assertEqual(stages, ['prepare', 'tagging', 'writing', 'complete'])
        self.assertEqual(deltas, ['하나', '둘'])
        self.assertTrue(result.ok)
