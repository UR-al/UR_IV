"""Comprehensive v2 tests for Gemini hardening, env fallback, connection tests, and 5-LLM AI Assist.

All unit tests use deterministic mocked HTTP responses (0% GPU).
An opt-in live cloud HTTPS smoke test class runs automatically when a real
Gemini key exists (via ``GEMINI_API_KEY`` / ``GOOGLE_API_KEY`` or local vault)
AND ``UR_IV_RUN_LIVE_GEMINI=1`` is set (or direct execution with a key).
"""

from __future__ import annotations

import base64
import json
import os
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

from PyQt6.QtCore import QCoreApplication, Qt, pyqtSignal

from core import secrets_store
from core.llm_providers import (
    DEFAULT_GEMINI_MODELS,
    AnthropicProvider,
    GeminiProvider,
    LLMProviderError,
    LLMRequest,
    LLMResponse,
    OpenAIProvider,
    ProviderRegistry,
    get_registry,
    is_gemini_chat_model,
    model_requires_thinking,
    model_supports_thinking,
    test_connection,
)
from tests.test_chat_generation_actions import Bridge, Host
from tests.test_llm_providers import SIMPLE_SCHEMA, _FakeHTTPResponse, _png_b64
from workers.ollama_worker import OllamaWorker, resolve_ai_assist_config


def _has_live_gemini_key() -> bool:
    return bool(secrets_store.get_api_key("gemini"))


class _ChatTestBridge(Bridge):
    chatProviderStatus = pyqtSignal(str)
    chatModelInfo = pyqtSignal(str)
    chatModelsReady = pyqtSignal(str)
    chatToken = pyqtSignal(str)


class GeminiThinkingGuardTests(unittest.TestCase):
    def test_thinking_capability_detection(self):
        for yes in (
            "gemini-2.5-pro",
            "gemini-2.5-flash",
            "gemini-2.5-flash-lite",
            "gemini-3-pro-preview",
            "gemini-3.1-flash",
            "gemini-2.0-flash-thinking-exp",
        ):
            with self.subTest(model=yes):
                self.assertTrue(model_supports_thinking(yes))

        for no in (
            "gemini-2.0-flash",
            "gemini-2.0-flash-lite",
            "gemini-1.5-pro",
            "gemini-1.5-flash",
            "gemma-3-27b-it",
            "gemini-2.5-flash-preview-tts",
        ):
            with self.subTest(model=no):
                self.assertFalse(model_supports_thinking(no))

        self.assertTrue(model_requires_thinking("gemini-2.5-pro"))
        self.assertTrue(model_requires_thinking("gemini-2.5-pro-preview-05-06"))
        self.assertTrue(model_requires_thinking("gemini-3-pro-preview"))
        self.assertFalse(model_requires_thinking("gemini-2.5-flash"))
        self.assertFalse(model_requires_thinking("gemini-2.5-flash-lite"))
        self.assertFalse(model_requires_thinking("gemini-2.0-flash"))

    def test_non_thinking_models_never_receive_thinking_config(self):
        sse = [
            "data: " + json.dumps({"candidates": [{"content": {"parts": [{"text": "ok"}]}, "finishReason": "STOP"}]})
        ]
        for model in ("gemini-2.0-flash", "gemini-1.5-pro", "gemini-1.5-flash"):
            for think in (True, False, "low", "high", None):
                with self.subTest(model=model, think=think), mock.patch(
                    "core.llm_providers.gemini_provider.requests.post",
                    return_value=_FakeHTTPResponse(sse),
                ) as post:
                    req = LLMRequest(
                        messages=[{"role": "user", "content": "hi"}],
                        model=model,
                        think=think,
                        api_key="AIzaSyFakeKeyForThinkingGuard1234",
                    )
                    res = GeminiProvider().stream_chat(req)
                self.assertEqual(res.content, "ok")
                body = post.call_args.kwargs["json"]
                self.assertNotIn("thinkingConfig", body.get("generationConfig", {}))

    def test_gemini_25_pro_omits_thinking_config_when_off_and_flash_sends_zero(self):
        sse = [
            "data: " + json.dumps({"candidates": [{"content": {"parts": [{"text": "fast"}]}, "finishReason": "STOP"}]})
        ]
        with mock.patch(
            "core.llm_providers.gemini_provider.requests.post",
            return_value=_FakeHTTPResponse(sse),
        ) as post_pro:
            GeminiProvider().stream_chat(
                LLMRequest(
                    messages=[{"role": "user", "content": "hi"}],
                    model="gemini-2.5-pro",
                    think=False,
                    api_key="AIzaSyFakeKeyForProOffTest123456",
                )
            )
        self.assertNotIn("thinkingConfig", post_pro.call_args.kwargs["json"].get("generationConfig", {}))

        with mock.patch(
            "core.llm_providers.gemini_provider.requests.post",
            return_value=_FakeHTTPResponse(sse),
        ) as post_flash:
            GeminiProvider().stream_chat(
                LLMRequest(
                    messages=[{"role": "user", "content": "hi"}],
                    model="gemini-2.5-flash",
                    think=False,
                    api_key="AIzaSyFakeKeyForFlashOffTest1234",
                )
            )
        self.assertEqual(
            post_flash.call_args.kwargs["json"]["generationConfig"]["thinkingConfig"],
            {"thinkingBudget": 0},
        )

    def test_model_info_reflects_exact_thinking_mode(self):
        prov = GeminiProvider()
        self.assertEqual(prov.get_model_info("gemini-2.5-pro")["thinkingMode"], "levels")
        self.assertEqual(prov.get_model_info("gemini-2.5-flash")["thinkingMode"], "boolean")
        self.assertEqual(prov.get_model_info("gemini-2.0-flash")["thinkingMode"], "none")
        self.assertNotIn("thinking", prov.get_model_info("gemini-2.0-flash")["capabilities"])
        self.assertIn("thinking", prov.get_model_info("gemini-2.5-flash")["capabilities"])
        self.assertIn("vision", prov.get_model_info("gemini-2.5-flash")["capabilities"])
        self.assertIn("structured", prov.get_model_info("gemini-2.5-flash")["capabilities"])


class GeminiModelFilteringAndOrderingTests(unittest.TestCase):
    def test_filters_non_chat_models_and_orders_latest_first(self):
        payload = {
            "models": [
                {"name": "models/embedding-001", "supportedGenerationMethods": ["embedContent"]},
                {"name": "models/text-embedding-004", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/aqa", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/imagen-3.0-generate-002", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/veo-2.0-generate-001", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-2.5-flash-preview-tts", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-2.5-flash-native-audio-dialog", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-robotics-er-1.5-preview", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-2.5-computer-use-preview", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/learnlm-2.0-flash-experimental", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-1.5-flash", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-2.0-flash", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-2.5-flash-lite", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-2.5-flash", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-2.5-pro", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-3-flash-preview", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-3-pro-preview", "supportedGenerationMethods": ["generateContent"]},
            ]
        }
        with mock.patch(
            "core.llm_providers.gemini_provider.requests.get",
            return_value=_FakeHTTPResponse(json_data=payload),
        ):
            models = GeminiProvider().list_models(api_key="AIzaSyFakeListModelsTestKey12345")

        self.assertEqual(
            models,
            [
                "gemini-3-pro-preview",
                "gemini-3-flash-preview",
                "gemini-2.5-pro",
                "gemini-2.5-flash",
                "gemini-2.5-flash-lite",
                "gemini-2.0-flash",
                "gemini-1.5-flash",
            ],
        )
        self.assertFalse(is_gemini_chat_model("gemini-2.5-flash-preview-tts"))
        self.assertFalse(is_gemini_chat_model("veo-3.0-generate-preview"))
        self.assertTrue(is_gemini_chat_model("gemini-2.5-flash"))


class GeminiEnvFallbackVisionAndSchemaTests(unittest.TestCase):
    def test_env_fallback_is_used_by_gemini_provider_and_never_leaked(self):
        secret = "AIzaSyEnvOnlyGeminiKey9988776655"
        sse = [
            "data: "
            + json.dumps(
                {
                    "candidates": [
                        {
                            "content": {"parts": [{"text": '{"answer":"vision-ok"}'}]},
                            "finishReason": "STOP",
                        }
                    ],
                    "usageMetadata": {"candidatesTokenCount": 7},
                }
            )
        ]
        with tempfile.TemporaryDirectory() as tmp:
            empty_vault = Path(tmp) / "empty_secrets.json"
            with mock.patch.object(secrets_store, "default_secrets_path", return_value=empty_vault), mock.patch.dict(
                os.environ, {"GEMINI_API_KEY": secret, "GOOGLE_API_KEY": ""}, clear=False
            ), mock.patch(
                "core.llm_providers.gemini_provider.requests.post",
                return_value=_FakeHTTPResponse(sse),
            ) as post:
                status = secrets_store.provider_key_status(("gemini",))
                self.assertEqual(status["gemini"]["source"], "env")
                self.assertTrue(status["gemini"]["hasKey"])
                self.assertNotIn(secret, json.dumps(status))

                req = LLMRequest(
                    messages=[{"role": "user", "content": "describe", "images": [_png_b64()]}],
                    model="gemini-2.5-flash",
                    schema=SIMPLE_SCHEMA,
                )
                res = GeminiProvider().stream_chat(req)

        self.assertEqual(post.call_args.kwargs["headers"]["x-goog-api-key"], secret)
        self.assertNotIn(secret, post.call_args.args[0])
        self.assertEqual(res.content, '{"answer":"vision-ok"}')
        gen_cfg = post.call_args.kwargs["json"]["generationConfig"]
        self.assertEqual(gen_cfg["responseMimeType"], "application/json")
        self.assertEqual(gen_cfg["responseSchema"]["required"], ["answer"])


class ConnectionTestDiagnosticsTests(unittest.TestCase):
    def test_gemini_connection_test_success_and_http_error_diagnostics_with_redaction(self):
        secret = "AIzaSySecretForDiagnosticsTest999"
        ok_payload = {
            "models": [
                {"name": "models/gemini-2.5-flash", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-2.5-pro", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/embedding-001", "supportedGenerationMethods": ["embedContent"]},
            ]
        }
        with mock.patch(
            "core.llm_providers.gemini_provider.requests.get",
            return_value=_FakeHTTPResponse(json_data=ok_payload),
        ):
            res = test_connection("gemini", model="gemini-2.5-flash", api_key=secret)
        self.assertTrue(res["ok"])
        self.assertEqual(res["provider"], "gemini")
        self.assertEqual(res["model"], "gemini-2.5-flash")
        self.assertEqual(res["modelCount"], 2)
        self.assertGreaterEqual(res["latencyMs"], 1)
        self.assertIn("연결 성공", res["message"])
        self.assertEqual(res["error"], "")

        expected_codes = {
            400: "400",
            401: "401",
            403: "403",
            404: "404",
            429: "429",
        }
        for code, needle in expected_codes.items():
            err_resp = _FakeHTTPResponse(
                status_code=code,
                text=json.dumps({"error": {"message": f"Denied with {secret}"}}),
            )
            with self.subTest(status_code=code), mock.patch(
                "core.llm_providers.gemini_provider.requests.get",
                return_value=err_resp,
            ):
                failed = test_connection("gemini", model="gemini-2.5-flash", api_key=secret)
            self.assertFalse(failed["ok"])
            self.assertIn(needle, failed["error"])
            self.assertNotIn(secret, failed["error"])
            self.assertIn(secrets_store.REDACTED, failed["error"])

    def test_connection_test_covers_all_five_providers(self):
        reg = ProviderRegistry()
        with mock.patch(
            "core.llm_providers.openai_provider.requests.get",
            return_value=_FakeHTTPResponse(json_data={"data": [{"id": "gpt-4.1"}]}),
        ):
            r = reg.test_connection("openai", api_key="sk-test-openai-conn-1234567890")
            self.assertTrue(r["ok"])
            self.assertEqual(r["modelCount"], 1)

        with mock.patch(
            "core.llm_providers.anthropic_provider.requests.get",
            return_value=_FakeHTTPResponse(json_data={"data": [{"id": "claude-sonnet-4-6"}]}),
        ):
            r = reg.test_connection("anthropic", api_key="sk-ant-api03-conn-1234567890")
            self.assertTrue(r["ok"])
            self.assertEqual(r["modelCount"], 1)

        with mock.patch(
            "core.llm_providers.registry.requests.get",
            return_value=_FakeHTTPResponse(json_data={"models": [{"name": "gemma4:e4b"}]}),
        ):
            r = reg.test_connection("ollama", base_url="http://localhost:11434")
            self.assertTrue(r["ok"])
            self.assertEqual(r["modelCount"], 1)

        with mock.patch(
            "core.llm_providers.registry.requests.get",
            return_value=_FakeHTTPResponse(json_data={"data": [{"id": "qwen3-vl"}]}),
        ):
            r = reg.test_connection("lmstudio", base_url="http://localhost:1234")
            self.assertTrue(r["ok"])
            self.assertEqual(r["modelCount"], 1)

        bad = reg.test_connection("nonexistent")
        self.assertFalse(bad["ok"])
        self.assertIn("지원하지 않는", bad["error"])

    def test_chat_test_connection_action_emits_redacted_status_and_blocks_web_redirect(self):
        if QCoreApplication.instance() is None:
            QCoreApplication.setAttribute(Qt.ApplicationAttribute.AA_ShareOpenGLContexts)
        app = QCoreApplication.instance() or QCoreApplication([])
        host = Host()
        host.vue_bridge = _ChatTestBridge(host)
        events: list[dict] = []
        host.vue_bridge.chatProviderStatus.connect(lambda raw: events.append(json.loads(raw)))

        with mock.patch.object(
            get_registry(),
            "test_connection",
            return_value={
                "ok": True,
                "provider": "gemini",
                "model": "gemini-2.5-flash",
                "latencyMs": 88,
                "modelCount": 5,
                "message": "Google Gemini 연결 성공 · 5개 모델 (88ms)",
                "error": "",
            },
        ):
            handled = host._handle_chat_action(
                "chat_test_connection",
                {"id": "conn-1", "provider": "gemini", "model": "gemini-2.5-flash"},
            )
            self.assertTrue(handled)
            end = time.monotonic() + 3
            while not events and time.monotonic() < end:
                app.processEvents()
                time.sleep(0.005)

        self.assertEqual(len(events), 1)
        self.assertEqual(events[0]["id"], "conn-1")
        self.assertEqual(events[0]["kind"], "connection_test")
        self.assertTrue(events[0]["ok"])
        self.assertEqual(events[0]["latencyMs"], 88)
        self.assertEqual(events[0]["modelCount"], 5)

        # Web mode must reject custom cloud redirect URLs before making any HTTP call.
        host.web_mode = True
        with mock.patch.object(get_registry(), "test_connection") as tc:
            host._handle_chat_action(
                "chat_test_connection",
                {"id": "conn-web", "provider": "gemini", "url": "https://evil.example/v1beta"},
            )
            end = time.monotonic() + 3
            while len(events) < 2 and time.monotonic() < end:
                app.processEvents()
                time.sleep(0.005)
        self.assertFalse(events[-1]["ok"])
        self.assertEqual(events[-1]["id"], "conn-web")
        tc.assert_not_called()


class AiAssistFiveLlmWorkerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if QCoreApplication.instance() is None:
            QCoreApplication.setAttribute(Qt.ApplicationAttribute.AA_ShareOpenGLContexts)
        cls.app = QCoreApplication.instance() or QCoreApplication(sys.argv)

    def test_resolve_ai_assist_config_preserves_legacy_ollama_and_supports_cloud_prefs(self):
        legacy = resolve_ai_assist_config({"url": "http://127.0.0.1:11434", "model": "gemma4:e4b"}, {})
        self.assertEqual(legacy["provider"], "ollama")
        self.assertEqual(legacy["model"], "gemma4:e4b")

        cloud_from_prefs = resolve_ai_assist_config(
            {"url": "http://localhost:11434", "model": "gemma4:e4b"},
            {
                "aiAssistProvider": "gemini",
                "aiAssistModel": "gemini-2.5-flash",
                "aiAssistProfiles": {"gemini": {"model": "gemini-2.5-flash"}},
            },
        )
        self.assertEqual(cloud_from_prefs["provider"], "gemini")
        self.assertEqual(cloud_from_prefs["model"], "gemini-2.5-flash")
        self.assertIn("generativelanguage.googleapis.com", cloud_from_prefs["url"])

    def test_ollama_worker_routes_cloud_and_lmstudio_through_registry_with_vision_and_cancel(self):
        for provider in ("gemini", "openai", "anthropic", "lmstudio"):
            with self.subTest(provider=provider):
                seen = []

                def fake_stream(prov, messages, **kwargs):
                    seen.append((prov, messages, kwargs))
                    return LLMResponse(
                        content="1girl, blue_eyes, sunlit_meadow",
                        done_reason="stop",
                        provider=prov,
                        model=kwargs.get("model") or "fixture",
                    )

                results, errors = [], []
                worker = OllamaWorker(
                    "http://localhost:11434",
                    "fixture-model",
                    "1girl",
                    "expand",
                    "add lighting",
                    instructions={"common": "Keep concise.", "features": {}},
                    provider=provider,
                    images=[f"data:image/png;base64,{_png_b64()}"],
                )
                worker.finished.connect(results.append)
                worker.error.connect(errors.append)
                with mock.patch.object(get_registry(), "stream_chat", side_effect=fake_stream):
                    worker.run()

                self.assertEqual(errors, [])
                self.assertEqual(len(results), 1)
                self.assertEqual(json.loads(results[0])["tags"], "1girl, blue_eyes, sunlit_meadow")
                prov_used, msgs, kw = seen[0]
                self.assertEqual(prov_used, provider)
                self.assertIn("Keep concise.", kw["system_prompt"])
                self.assertIn("images", msgs[0])
                # Must never forward Ollama's localhost:11434 to non-Ollama providers.
                self.assertNotIn("11434", kw["base_url"])

    def test_ollama_worker_redacts_secrets_and_supports_cancellation(self):
        secret = "AIzaSyWorkerSecretRedaction99999"
        errors: list[str] = []
        worker = OllamaWorker(
            "",
            "gemini-2.5-flash",
            "1girl",
            "expand",
            instructions={},
            provider="gemini",
            api_key=secret,
        )
        worker.error.connect(errors.append)
        with mock.patch.object(
            get_registry(),
            "stream_chat",
            side_effect=RuntimeError(f"boom {secret}"),
        ):
            worker.run()
        self.assertEqual(len(errors), 1)
        self.assertNotIn(secret, errors[0])
        self.assertIn(secrets_store.REDACTED, errors[0])

        # Cooperative cancellation via stop()
        cancel_results, cancel_errors = [], []
        c_worker = OllamaWorker("", "gemini-2.5-flash", "1girl", "expand", instructions={}, provider="gemini")
        c_worker.finished.connect(cancel_results.append)
        c_worker.error.connect(cancel_errors.append)

        def stopped_stream(_prov, _msgs, **kw):
            c_worker.stop()
            return LLMResponse(content="", stopped=bool(kw["should_stop"]()), provider="gemini")

        with mock.patch.object(get_registry(), "stream_chat", side_effect=stopped_stream):
            c_worker.run()
        self.assertEqual(cancel_results, [])
        self.assertTrue(cancel_errors and "취소" in cancel_errors[0])


@unittest.skipUnless(
    _has_live_gemini_key() and os.environ.get("UR_IV_RUN_LIVE_GEMINI", "").strip() in ("1", "true", "yes"),
    "Opt-in live cloud Gemini HTTPS smoke test (set GEMINI_API_KEY and UR_IV_RUN_LIVE_GEMINI=1)",
)
class LiveGeminiCloudSmokeTests(unittest.TestCase):
    """0% GPU live HTTPS smoke test against Google Gemini REST API."""

    def test_live_connection_models_streaming_thinking_and_structured_json(self):
        conn = test_connection("gemini", model="gemini-2.5-flash", timeout=20)
        self.assertTrue(conn["ok"], conn.get("error"))
        self.assertGreater(conn["modelCount"], 0)

        prov = GeminiProvider()
        models = prov.list_models(timeout=20)
        self.assertTrue(models)
        target = next((m for m in models if "2.5-flash" in m), models[0])

        tokens: list[str] = []
        stream_res = prov.stream_chat(
            LLMRequest(
                messages=[{"role": "user", "content": "Reply with exactly: OK"}],
                model=target,
                max_tokens=32,
                think=False,
                timeout=30,
            ),
            on_token=tokens.append,
        )
        self.assertTrue(stream_res.content.strip())
        self.assertEqual(stream_res.done_reason, "stop")

        json_res = prov.stream_chat(
            LLMRequest(
                messages=[{"role": "user", "content": "Return JSON with answer set to 'ready'."}],
                model=target,
                schema=SIMPLE_SCHEMA,
                max_tokens=128,
                think=False,
                timeout=30,
            )
        )
        parsed = json.loads(json_res.content)
        self.assertIn("answer", parsed)


class GeminiLiveDiscoveriesRegressionTests(unittest.TestCase):
    def test_redacts_aq_prefixed_google_api_keys(self):
        fake_aq = "AQ.Ab8RN6FakeSyntheticKeyValue0123456789_xyz"
        redacted = secrets_store.redact_secrets(f"failed with key {fake_aq}")
        self.assertNotIn("Ab8RN6Fake", redacted)
        self.assertIn(secrets_store.REDACTED, redacted)

    def test_filters_non_chat_2026_models_from_list(self):
        from core.llm_providers.gemini_provider import is_gemini_chat_model

        for excluded in (
            "gemini-3.5-transcribe",
            "gemini-nano-banana-3",
            "lyria-3.5",
            "genie-4",
            "deep-research-preview-04-2026",
        ):
            self.assertFalse(is_gemini_chat_model(excluded), excluded)
        for kept in ("gemini-3.8-flash", "gemini-4-neon", "gemini-2.5-flash", "gemma-4-31b-it"):
            self.assertTrue(is_gemini_chat_model(kept), kept)

    def test_http_402_gives_clear_korean_credit_guidance(self):
        from core.llm_providers.base import diagnose_http_error, format_http_error

        diag = diagnose_http_error("Gemini", 402, '{"error":{"message":"Your prepayment credits are depleted."}}')
        self.assertIn("402", diag)
        self.assertIn("크레딧", diag)
        err = format_http_error("Gemini", 402, '{"error":{"message":"Your prepayment credits are depleted."}}')
        self.assertEqual(err.status_code, 402)
        self.assertIn("선불 크레딧", str(err))


if __name__ == "__main__":
    unittest.main()
