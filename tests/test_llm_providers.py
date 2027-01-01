"""Unit tests for the 5-provider LLM layer (OpenAI, Anthropic, Gemini, Ollama, LM Studio)."""

from __future__ import annotations

import base64
import json
import unittest
from unittest import mock

from core.llm_providers import (
    ANTHROPIC_VERSION,
    DEFAULT_ANTHROPIC_MODELS,
    DEFAULT_GEMINI_MODELS,
    DEFAULT_OPENAI_MODELS,
    PROMPT_EXTRACTION_SCHEMAS,
    SUPPORTED_EXTRACTION_FAMILIES,
    AnthropicProvider,
    GeminiProvider,
    LLMProviderError,
    LLMRequest,
    LLMResponse,
    OpenAIProvider,
    ProviderRegistry,
    build_prompt_extraction_schema,
)
from core.structured_output import parse_schema


SIMPLE_SCHEMA = {
    "type": "object",
    "properties": {"answer": {"type": "string"}},
    "required": ["answer"],
    "additionalProperties": False,
}


class _FakeHTTPResponse:
    def __init__(self, lines=(), *, status_code=200, json_data=None, text=""):
        self.status_code = status_code
        self._lines = list(lines)
        self._json = json_data
        self.text = text
        self.encoding = "utf-8"
        self.closed = False

    def __enter__(self):
        return self

    def __exit__(self, *_exc):
        self.closed = True
        return False

    def iter_lines(self, decode_unicode=True):
        yield from self._lines

    def json(self):
        return self._json

    def close(self):
        self.closed = True


def _png_b64() -> str:
    return base64.b64encode(b"\x89PNG\r\n\x1a\n" + b"\x00" * 24).decode("ascii")


class OpenAIProviderTests(unittest.TestCase):
    def test_streaming_vision_schema_and_custom_base_url(self):
        sse_lines = [
            "data: " + json.dumps({"choices": [{"index": 0, "delta": {"reasoning_content": "plan"}, "finish_reason": None}]}),
            "data: " + json.dumps({"choices": [{"index": 0, "delta": {"content": '{"answer":'}, "finish_reason": None}]}),
            "data: " + json.dumps({"choices": [{"index": 0, "delta": {"content": '"ok"}'}, "finish_reason": "stop"}], "usage": {"completion_tokens": 17}}),
            "data: [DONE]",
        ]
        tokens, thoughts = [], []
        req = LLMRequest(
            messages=[{"role": "user", "content": "describe", "images": [_png_b64()]}],
            model="gpt-4.1",
            system_prompt="Be concise.",
            temperature=0.2,
            schema=SIMPLE_SCHEMA,
            schema_name="chat_reply",
            base_url="https://proxy.example.com",
            api_key="sk-test-openai-key-1234567890",
        )
        with mock.patch("core.llm_providers.openai_provider.requests.post", return_value=_FakeHTTPResponse(sse_lines)) as post:
            res = OpenAIProvider().stream_chat(req, on_token=tokens.append, on_thinking=thoughts.append)

        self.assertEqual(post.call_args.args[0], "https://proxy.example.com/v1/chat/completions")
        self.assertEqual(post.call_args.kwargs["headers"]["Authorization"], "Bearer sk-test-openai-key-1234567890")
        body = post.call_args.kwargs["json"]
        self.assertEqual(body["messages"][0], {"role": "system", "content": "Be concise."})
        self.assertTrue(body["messages"][1]["content"][1]["image_url"]["url"].startswith("data:image/png;base64,"))
        self.assertEqual(body["response_format"]["type"], "json_schema")
        self.assertIs(body["response_format"]["json_schema"]["strict"], True)
        self.assertEqual(body["response_format"]["json_schema"]["schema"], SIMPLE_SCHEMA)
        self.assertEqual(res.content, '{"answer":"ok"}')
        self.assertEqual(res.thinking, "plan")
        self.assertEqual(res.eval_count, 17)
        self.assertEqual(res.done_reason, "stop")
        self.assertEqual("".join(tokens), '{"answer":"ok"}')
        self.assertEqual("".join(thoughts), "plan")

    def test_o4_mini_uses_max_completion_tokens_and_reasoning_effort(self):
        sse_lines = [
            "data: " + json.dumps({"choices": [{"index": 0, "delta": {"content": "done"}, "finish_reason": "stop"}]}),
            "data: [DONE]",
        ]
        req = LLMRequest(
            messages=[{"role": "user", "content": "hi"}],
            model="o4-mini",
            temperature=0.7,
            max_tokens=512,
            think="high",
            api_key="sk-test-openai-key-1234567890",
        )
        with mock.patch("core.llm_providers.openai_provider.requests.post", return_value=_FakeHTTPResponse(sse_lines)) as post:
            OpenAIProvider().stream_chat(req)
        body = post.call_args.kwargs["json"]
        self.assertNotIn("temperature", body)
        self.assertEqual(body["max_completion_tokens"], 512)
        self.assertEqual(body["reasoning_effort"], "high")

    def test_list_models_and_error_redaction(self):
        payload = {
            "data": [
                {"id": "gpt-5.2"},
                {"id": "text-embedding-3-large"},
                {"id": "gpt-4.1"},
            ]
        }
        with mock.patch("core.llm_providers.openai_provider.requests.get", return_value=_FakeHTTPResponse(json_data=payload)):
            models = OpenAIProvider().list_models(api_key="sk-test-openai-key-1234567890")
        self.assertEqual(models, ["gpt-5.2", "gpt-4.1"])

        with mock.patch("core.llm_providers.openai_provider.requests.get", side_effect=OSError("down")):
            self.assertEqual(OpenAIProvider().list_models(api_key="sk-test-key-1234567890"), list(DEFAULT_OPENAI_MODELS))

        secret = "sk-proj-secret-leak-check-999999"
        err_resp = _FakeHTTPResponse(status_code=401, text=f'{{"error":{{"message":"Bad key {secret}"}}}}')
        with mock.patch("core.llm_providers.openai_provider.requests.post", return_value=err_resp):
            with self.assertRaises(LLMProviderError) as ctx:
                OpenAIProvider().stream_chat(LLMRequest(messages=[{"role": "user", "content": "hi"}], api_key=secret))
        self.assertNotIn(secret, str(ctx.exception))
        self.assertEqual(ctx.exception.status_code, 401)


class AnthropicProviderTests(unittest.TestCase):
    def test_streaming_thinking_vision_and_headers(self):
        sse_lines = [
            "event: content_block_delta",
            "data: " + json.dumps({"type": "content_block_delta", "delta": {"type": "thinking_delta", "thinking": "step 1"}}),
            "event: content_block_delta",
            "data: " + json.dumps({"type": "content_block_delta", "delta": {"type": "text_delta", "text": "Hello Claude"}}),
            "event: message_delta",
            "data: " + json.dumps({"type": "message_delta", "delta": {"stop_reason": "end_turn"}, "usage": {"output_tokens": 23}}),
            "event: message_stop",
            "data: " + json.dumps({"type": "message_stop"}),
        ]
        tokens, thoughts = [], []
        req = LLMRequest(
            messages=[{"role": "user", "content": "look", "images": [_png_b64()]}],
            model="claude-sonnet-4-6",
            system_prompt="System rule",
            think="medium",
            temperature=0.4,
            api_key="sk-ant-api03-testkey1234567890",
        )
        with mock.patch("core.llm_providers.anthropic_provider.requests.post", return_value=_FakeHTTPResponse(sse_lines)) as post:
            res = AnthropicProvider().stream_chat(req, on_token=tokens.append, on_thinking=thoughts.append)

        self.assertEqual(post.call_args.args[0], "https://api.anthropic.com/v1/messages")
        headers = post.call_args.kwargs["headers"]
        self.assertEqual(headers["anthropic-version"], ANTHROPIC_VERSION)
        self.assertEqual(headers["x-api-key"], "sk-ant-api03-testkey1234567890")
        body = post.call_args.kwargs["json"]
        self.assertEqual(body["system"], "System rule")
        self.assertEqual(body["thinking"], {"type": "enabled", "budget_tokens": 2048})
        self.assertNotIn("temperature", body)
        self.assertEqual(body["messages"][0]["content"][0]["type"], "image")
        self.assertEqual(body["messages"][0]["content"][0]["source"]["media_type"], "image/png")
        self.assertEqual(res.content, "Hello Claude")
        self.assertEqual(res.thinking, "step 1")
        self.assertEqual(res.done_reason, "stop")
        self.assertEqual(res.eval_count, 23)
        self.assertEqual("".join(tokens), "Hello Claude")
        self.assertEqual("".join(thoughts), "step 1")

    def test_structured_output_uses_forced_tool_and_streams_input_json_delta(self):
        sse_lines = [
            "event: content_block_delta",
            "data: " + json.dumps({"type": "content_block_delta", "delta": {"type": "input_json_delta", "partial_json": '{"answer":'}}),
            "event: content_block_delta",
            "data: " + json.dumps({"type": "content_block_delta", "delta": {"type": "input_json_delta", "partial_json": '"structured"}'}}),
            "event: message_delta",
            "data: " + json.dumps({"type": "message_delta", "delta": {"stop_reason": "tool_use"}, "usage": {"output_tokens": 11}}),
            "event: message_stop",
            "data: " + json.dumps({"type": "message_stop"}),
        ]
        req = LLMRequest(
            messages=[{"role": "user", "content": "json"}],
            model="claude-sonnet-4-6",
            schema=SIMPLE_SCHEMA,
            schema_name="reply_schema",
            api_key="sk-ant-api03-testkey1234567890",
        )
        with mock.patch("core.llm_providers.anthropic_provider.requests.post", return_value=_FakeHTTPResponse(sse_lines)) as post:
            res = AnthropicProvider().stream_chat(req)

        body = post.call_args.kwargs["json"]
        self.assertEqual(body["tool_choice"], {"type": "tool", "name": "reply_schema"})
        self.assertEqual(body["tools"][0]["input_schema"], SIMPLE_SCHEMA)
        self.assertEqual(res.content, '{"answer":"structured"}')
        self.assertEqual(res.done_reason, "stop")

    def test_list_models_fallback(self):
        with mock.patch("core.llm_providers.anthropic_provider.requests.get", return_value=_FakeHTTPResponse(status_code=500)):
            self.assertEqual(
                AnthropicProvider().list_models(api_key="sk-ant-api03-testkey1234567890"),
                list(DEFAULT_ANTHROPIC_MODELS),
            )

    def test_structured_output_with_thinking_uses_response_grammar_and_error_redaction(self):
        sse_lines = [
            "event: content_block_delta",
            "data: " + json.dumps({"type": "content_block_delta", "delta": {"type": "thinking_delta", "thinking": "check"}}),
            "event: content_block_delta",
            "data: " + json.dumps({"type": "content_block_delta", "delta": {"type": "text_delta", "text": '{"answer":"ok"}'}}),
            "event: message_delta",
            "data: " + json.dumps({"type": "message_delta", "delta": {"stop_reason": "end_turn"}}),
            "event: message_stop",
            "data: " + json.dumps({"type": "message_stop"}),
        ]
        secret = "sk-ant-api03-secret-redact-9999"
        req = LLMRequest(
            messages=[{"role": "user", "content": "json"}],
            model="claude-sonnet-4-6",
            schema=SIMPLE_SCHEMA,
            think="low",
            api_key=secret,
        )
        with mock.patch("core.llm_providers.anthropic_provider.requests.post", return_value=_FakeHTTPResponse(sse_lines)) as post:
            res = AnthropicProvider().stream_chat(req)
        body = post.call_args.kwargs["json"]
        self.assertNotIn("tool_choice", body)
        self.assertEqual(body["output_config"]["format"], {"type": "json_schema", "schema": SIMPLE_SCHEMA})
        self.assertEqual(res.content, '{"answer":"ok"}')
        self.assertEqual(res.thinking, "check")

        err_resp = _FakeHTTPResponse(status_code=403, text=f'{{"error":{{"message":"Denied {secret}"}}}}')
        with mock.patch("core.llm_providers.anthropic_provider.requests.post", return_value=err_resp):
            with self.assertRaises(LLMProviderError) as ctx:
                AnthropicProvider().stream_chat(LLMRequest(messages=[{"role": "user", "content": "hi"}], api_key=secret))
        self.assertNotIn(secret, str(ctx.exception))


class GeminiProviderTests(unittest.TestCase):
    def test_streaming_thoughts_vision_response_schema_and_header_auth(self):
        sse_lines = [
            "data: " + json.dumps({
                "candidates": [{
                    "content": {"parts": [{"text": "reasoning...", "thought": True}, {"text": '{"answer":'}]},
                }]
            }),
            "data: " + json.dumps({
                "candidates": [{
                    "content": {"parts": [{"text": '"gemini"}'}]},
                    "finishReason": "STOP",
                }],
                "usageMetadata": {"candidatesTokenCount": 9},
            }),
        ]
        tokens, thoughts = [], []
        schema_with_meta = {
            "$schema": "https://json-schema.org/draft/2020-12/schema",
            **SIMPLE_SCHEMA,
        }
        api_key = "AIzaSyTestGeminiKey123456789012"
        req = LLMRequest(
            messages=[{"role": "user", "content": "describe", "images": [_png_b64()]}],
            model="gemini-2.5-pro",
            system_prompt="Strict JSON",
            think="low",
            schema=schema_with_meta,
            api_key=api_key,
        )
        with mock.patch("core.llm_providers.gemini_provider.requests.post", return_value=_FakeHTTPResponse(sse_lines)) as post:
            res = GeminiProvider().stream_chat(req, on_token=tokens.append, on_thinking=thoughts.append)

        endpoint = post.call_args.args[0]
        self.assertEqual(
            endpoint,
            "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:streamGenerateContent?alt=sse",
        )
        self.assertNotIn(api_key, endpoint)
        self.assertEqual(post.call_args.kwargs["headers"]["x-goog-api-key"], api_key)

        body = post.call_args.kwargs["json"]
        self.assertEqual(body["systemInstruction"], {"parts": [{"text": "Strict JSON"}]})
        self.assertEqual(body["contents"][0]["parts"][0]["inlineData"]["mimeType"], "image/png")
        gen_cfg = body["generationConfig"]
        self.assertEqual(gen_cfg["responseMimeType"], "application/json")
        self.assertNotIn("$schema", gen_cfg["responseSchema"])
        self.assertNotIn("additionalProperties", gen_cfg["responseSchema"])
        self.assertEqual(gen_cfg["thinkingConfig"], {"includeThoughts": True, "thinkingBudget": 1024})
        self.assertEqual(res.content, '{"answer":"gemini"}')
        self.assertEqual(res.thinking, "reasoning...")
        self.assertEqual(res.done_reason, "stop")
        self.assertEqual(res.eval_count, 9)

    def test_list_models_strips_prefix_and_filters_generate_content(self):
        payload = {
            "models": [
                {"name": "models/gemini-2.5-pro", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/embedding-001", "supportedGenerationMethods": ["embedContent"]},
                {"name": "models/gemini-2.5-flash", "supportedGenerationMethods": ["generateContent"]},
            ]
        }
        with mock.patch("core.llm_providers.gemini_provider.requests.get", return_value=_FakeHTTPResponse(json_data=payload)):
            models = GeminiProvider().list_models(api_key="AIzaSyTestGeminiKey123456789012")
        self.assertEqual(models, ["gemini-2.5-pro", "gemini-2.5-flash"])

        with mock.patch("core.llm_providers.gemini_provider.requests.get", side_effect=OSError("offline")):
            self.assertEqual(GeminiProvider().list_models(api_key="AIzaSyTestGeminiKey123456789012"), list(DEFAULT_GEMINI_MODELS))

    def test_invalid_schema_and_pre_stop_fail_or_halt_before_http_across_cloud_providers(self):
        for provider, patch_target, key in (
            (OpenAIProvider(), "core.llm_providers.openai_provider.requests.post", "sk-test-1234567890abcdef"),
            (AnthropicProvider(), "core.llm_providers.anthropic_provider.requests.post", "sk-ant-api03-1234567890abcdef"),
            (GeminiProvider(), "core.llm_providers.gemini_provider.requests.post", "AIzaSyTestGeminiKey123456789012"),
        ):
            with self.subTest(provider=provider.info.id), mock.patch(patch_target) as post:
                with self.assertRaises(ValueError):
                    provider.stream_chat(LLMRequest(messages=[], schema="{invalid", api_key=key))
                stopped = provider.stream_chat(
                    LLMRequest(messages=[{"role": "user", "content": "hi"}], api_key=key),
                    should_stop=lambda: True,
                )
                self.assertTrue(stopped.stopped)
                post.assert_not_called()


class ProviderRegistryTests(unittest.TestCase):
    def test_registry_exposes_all_five_providers_and_valid_extraction_schemas(self):
        reg = ProviderRegistry()
        ids = [info.id for info in reg.list_providers()]
        self.assertEqual(ids, ["ollama", "lmstudio", "openai", "anthropic", "gemini"])

        for family in SUPPORTED_EXTRACTION_FAMILIES:
            schema = build_prompt_extraction_schema(family)
            validated = parse_schema(schema)
            self.assertEqual(validated["type"], "object")
            self.assertIn("prompt", validated["properties"])
            self.assertIs(validated["additionalProperties"], False)

    def test_registry_delegates_local_providers_without_regression(self):
        reg = ProviderRegistry()
        with mock.patch("core.llm_providers.registry.OllamaClient.chat_stream", return_value={
            "content": "local ollama reply", "thinking": "", "stopped": False, "done_reason": "stop", "eval_count": 5,
        }) as ollama_stream:
            res = reg.stream_chat("ollama", [{"role": "user", "content": "hi"}], model="gemma4:e4b")
        ollama_stream.assert_called_once()
        self.assertEqual(res.content, "local ollama reply")
        self.assertEqual(res.provider, "ollama")

        with mock.patch("core.llm_providers.registry.LMStudioClient.chat_stream", return_value={
            "content": "local lms reply", "thinking": "", "stopped": False, "done_reason": "stop", "eval_count": 6,
        }) as lms_stream:
            res = reg.stream_chat("lmstudio", [{"role": "user", "content": "hi"}], model="qwen3")
        lms_stream.assert_called_once()
        self.assertEqual(res.content, "local lms reply")
        self.assertEqual(res.provider, "lmstudio")

    def test_extract_prompt_with_llm_validates_all_five_target_families(self):
        sample_outputs = {
            "anima": {
                "prompt": "1girl, silver_hair, blue_eyes, school_uniform, masterpiece",
                "negative_prompt": "worst quality, low quality, bad hands",
                "style_tags": ["anime", "soft lighting"],
                "aspect_ratio": "2:3",
                "summary": "A silver-haired anime girl in a school uniform.",
            },
            "moss": {
                "prompt": "A serene portrait of a young woman in a linen coat standing by sunlit glass.",
                "negative_prompt": "blurry, deformed hands, watermark",
                "lighting": "warm golden afternoon backlight",
                "composition": "medium close-up at eye level",
                "aspect_ratio": "3:4",
            },
            "krea2": {
                "prompt": "Close-up editorial photograph of a silver camera resting on a weathered oak desk.",
                "camera": "50mm prime shallow depth of field",
                "mood": "warm analog film tones",
                "aspect_ratio": "3:2",
            },
            "qwen": {
                "prompt": "A minimalist poster featuring a cobalt ceramic vase on a white plinth.",
                "edit_instruction": "",
                "negative_prompt": "text artifacts, distorted edges",
                "aspect_ratio": "1:1",
            },
            "h3": {
                "prompt": "Ocean waves roll slowly across wet dark sand as golden mist drifts above the shoreline.",
                "camera_motion": "slow dolly-in",
                "subject_motion": "gentle curling waves and drifting sea spray",
                "duration_sec": 5,
                "aspect_ratio": "16:9",
            },
        }

        class _StubProvider:
            def __init__(self, reply_text: str):
                self.info = OpenAIProvider.info
                self.reply_text = reply_text
                self.requests: list[LLMRequest] = []

            def list_models(self, **_kw):
                return ["stub-model"]

            def get_model_info(self, *_a, **_kw):
                return {}

            def stream_chat(self, req: LLMRequest, **_kw):
                self.requests.append(req)
                return LLMResponse(content=self.reply_text, done_reason="stop", provider="openai", model="stub-model")

        for family, expected in sample_outputs.items():
            stub = _StubProvider(json.dumps(expected, ensure_ascii=False))
            reg = ProviderRegistry(providers={"openai": stub})
            result = reg.extract_prompt_with_llm(
                "openai",
                target_family=family,
                tags=["1girl", "sunlight"],
                model="stub-model",
            )
            self.assertTrue(result["ok"])
            self.assertEqual(result["target_family"], family)
            self.assertEqual(result["prompt"], expected["prompt"])
            self.assertEqual(result["data"], expected)
            self.assertEqual(stub.requests[0].schema, PROMPT_EXTRACTION_SCHEMAS[family])

        # Schema-violating JSON must raise LLMProviderError.
        bad_stub = _StubProvider('{"prompt": "only prompt missing required keys"}')
        bad_reg = ProviderRegistry(providers={"openai": bad_stub})
        with self.assertRaises(LLMProviderError):
            bad_reg.extract_prompt_with_llm("openai", target_family="anima", tags=["1girl"])


if __name__ == "__main__":
    unittest.main()
