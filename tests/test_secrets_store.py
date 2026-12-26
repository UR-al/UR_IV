"""Unit tests for local-only secret storage, DPAPI/fallback encryption, masking, and redaction."""

from __future__ import annotations

import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from core.secrets_store import (
    DPAPI_PREFIX,
    ENV_API_KEY_VARS,
    PLAIN_PREFIX,
    REDACTED,
    default_secrets_path,
    delete_api_key,
    get_api_key,
    get_api_key_with_source,
    has_api_key,
    mask_secret,
    masked_provider_keys,
    provider_key_status,
    redact_secrets,
    set_api_key,
)
from core.settings_backup import USER_FILES, export_settings_archive


class MaskSecretTests(unittest.TestCase):
    def test_mask_secret_handles_empty_short_and_standard_keys(self):
        self.assertEqual(mask_secret(""), "")
        self.assertEqual(mask_secret("   "), "")
        self.assertEqual(mask_secret(None), "")
        self.assertEqual(mask_secret("short"), "*****")
        self.assertEqual(mask_secret("12345678"), "********")
        self.assertEqual(mask_secret("123456789"), "12...89")
        self.assertEqual(mask_secret("sk-1234567890a1b2"), "sk-...a1b2")
        self.assertEqual(mask_secret("sk-ant-api03-abcdef123456z9y8"), "sk-...z9y8")
        self.assertEqual(mask_secret("AIzaSyDummyKey1234567890wxyz"), "AIz...wxyz")

    def test_mask_secret_never_returns_raw_key(self):
        for raw in ("a", "abcd", "12345678", "sk-1234567890a1b2", "AIzaSyA123456789012345"):
            masked = mask_secret(raw)
            self.assertNotEqual(masked, raw)
            self.assertNotIn(raw, masked)


class SecretsStoreRoundTripTests(unittest.TestCase):
    def setUp(self):
        cleared = {name: "" for names in ENV_API_KEY_VARS.values() for name in names}
        self._env_patch = mock.patch.dict(os.environ, cleared, clear=False)
        self._env_patch.start()
        self.addCleanup(self._env_patch.stop)

    def test_dpapi_or_fallback_roundtrip_and_crud(self):
        with tempfile.TemporaryDirectory() as tmp:
            store_path = Path(tmp) / "llm_secrets.json"
            secret = "sk-proj-TestSecretKey9876543210a1b2"
            set_api_key("OpenAI", secret, path=store_path, use_dpapi=True)

            self.assertTrue(has_api_key("openai", path=store_path))
            self.assertEqual(get_api_key("openai", path=store_path), secret)

            raw_disk = store_path.read_text(encoding="utf-8")
            payload = json.loads(raw_disk)
            stored_val = payload["secrets"]["openai"]
            if sys.platform == "win32":
                self.assertTrue(stored_val.startswith(DPAPI_PREFIX))
                self.assertNotIn(secret, raw_disk)
            else:
                self.assertTrue(stored_val.startswith(PLAIN_PREFIX))

            masked = masked_provider_keys(path=store_path)
            self.assertEqual(masked, {"openai": "sk-...a1b2"})
            self.assertNotIn(secret, json.dumps(masked))

            status = provider_key_status(("openai", "anthropic"), path=store_path)
            self.assertEqual(
                status,
                {
                    "openai": {"hasKey": True, "masked": "sk-...a1b2", "source": "vault"},
                    "anthropic": {"hasKey": False, "masked": "", "source": "none"},
                },
            )

            self.assertTrue(delete_api_key("openai", path=store_path))
            self.assertFalse(delete_api_key("openai", path=store_path))
            self.assertFalse(has_api_key("openai", path=store_path))
            self.assertEqual(get_api_key("openai", path=store_path), "")

    def test_graceful_fallback_when_dpapi_fails(self):
        with tempfile.TemporaryDirectory() as tmp:
            store_path = Path(tmp) / "llm_secrets.json"
            secret = "sk-ant-fallback-token-9999abcd"
            with mock.patch("core.secrets_store._dpapi_encrypt", side_effect=OSError("DPAPI blocked")):
                set_api_key("anthropic", secret, path=store_path, use_dpapi=True)

            payload = json.loads(store_path.read_text(encoding="utf-8"))
            self.assertEqual(payload["secrets"]["anthropic"], f"{PLAIN_PREFIX}{secret}")
            self.assertEqual(get_api_key("anthropic", path=store_path), secret)

    def test_setting_empty_key_deletes_entry_and_invalid_inputs_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            store_path = Path(tmp) / "llm_secrets.json"
            set_api_key("gemini", "AIzaSyTest1234567890abcdef12", path=store_path, use_dpapi=False)
            self.assertTrue(has_api_key("gemini", path=store_path))
            set_api_key("gemini", "   ", path=store_path)
            self.assertFalse(has_api_key("gemini", path=store_path))

            with self.assertRaises(ValueError):
                set_api_key("../evil", "sk-1234567890abcdef", path=store_path)
            with self.assertRaises(ValueError):
                set_api_key("openai", "sk-bad\nnewline", path=store_path)

    def test_env_fallback_precedence_source_and_redaction(self):
        with tempfile.TemporaryDirectory() as tmp:
            store_path = Path(tmp) / "llm_secrets.json"
            google_key = "AIzaSyGoogleFallbackKey1234567890"
            gemini_key = "AIzaSyGeminiPrimaryKey9876543210"
            vault_key = "AIzaSyVaultOverridesEnv1122334455"

            with mock.patch.dict(os.environ, {"GOOGLE_API_KEY": google_key}, clear=False):
                self.assertEqual(get_api_key("gemini", path=store_path), google_key)
                self.assertEqual(get_api_key_with_source("gemini", path=store_path), (google_key, "env"))
                status = provider_key_status(("gemini", "openai"), path=store_path)
                self.assertEqual(status["gemini"]["source"], "env")
                self.assertTrue(status["gemini"]["hasKey"])
                self.assertNotIn(google_key, json.dumps(status))
                self.assertEqual(status["openai"], {"hasKey": False, "masked": "", "source": "none"})
                # Redaction also scrubs env-sourced keys.
                self.assertNotIn(google_key, redact_secrets(f"err={google_key}", path=store_path))

            with mock.patch.dict(
                os.environ,
                {"GEMINI_API_KEY": gemini_key, "GOOGLE_API_KEY": google_key},
                clear=False,
            ):
                self.assertEqual(get_api_key("gemini", path=store_path), gemini_key)
                set_api_key("gemini", vault_key, path=store_path, use_dpapi=False)
                self.assertEqual(get_api_key("gemini", path=store_path), vault_key)
                self.assertEqual(provider_key_status(("gemini",), path=store_path)["gemini"]["source"], "vault")


class SecretRedactionAndIsolationTests(unittest.TestCase):
    def test_redact_secrets_scrubs_stored_extra_and_pattern_keys(self):
        with tempfile.TemporaryDirectory() as tmp:
            store_path = Path(tmp) / "llm_secrets.json"
            custom_secret = "my-custom-provider-token-778899"
            set_api_key("custom", custom_secret, path=store_path, use_dpapi=False)

            text = (
                f"custom={custom_secret} "
                "openai=sk-proj-1234567890abcdef1234 "
                "claude=sk-ant-api03-1234567890abcdef "
                "gemini=AIzaSyTestKey1234567890ABCDEF "
                "url=https://example.com?key=secretQueryValue99 "
                "auth=Bearer supersecrettokenvalue12345 "
                "hdr=x-goog-api-key: inlineHeaderSecret99"
            )
            redacted = redact_secrets(
                text,
                extra_secrets=("extra-ephemeral-token-5555",),
                path=store_path,
            )
            for leaked in (
                custom_secret,
                "sk-proj-1234567890abcdef1234",
                "sk-ant-api03-1234567890abcdef",
                "AIzaSyTestKey1234567890ABCDEF",
                "secretQueryValue99",
                "supersecrettokenvalue12345",
                "inlineHeaderSecret99",
            ):
                self.assertNotIn(leaked, redacted)
            self.assertIn(REDACTED, redacted)

    def test_secrets_file_lives_under_user_data_and_is_excluded_from_settings_backup(self):
        path = default_secrets_path()
        self.assertEqual(path.name, "llm_secrets.json")
        self.assertEqual(path.parent.name, "user_data")
        self.assertNotIn("llm_secrets.json", USER_FILES)

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            secret_file = root / "user_data" / "llm_secrets.json"
            set_api_key("openai", "sk-never-backup-1234567890", path=secret_file, use_dpapi=False)
            archive = root / "backup.zip"
            exported = export_settings_archive(archive, project_root=root)
            self.assertEqual(exported, 0)


if __name__ == "__main__":
    unittest.main()
