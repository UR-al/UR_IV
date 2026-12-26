"""Local-only secret store for cloud LLM API keys (`user_data/llm_secrets.json`).

Security contract:
- Stored strictly inside ``user_data/llm_secrets.json`` (gitignored and excluded
  from ``core/settings_backup.py`` archives).
- On Windows, values are encrypted via DPAPI (``CryptProtectData`` /
  ``CryptUnprotectData``) under the current Windows user context and persisted
  with a ``dpapi:`` prefix. If DPAPI is unavailable or fails, storage degrades
  gracefully to a ``plain:`` prefix rather than crashing.
- Raw keys must NEVER appear in logs, error messages, UI payloads, or backups:
  always use :func:`mask_secret` for UI display and :func:`redact_secrets` for
  exceptions/logs.
"""

from __future__ import annotations

import base64
import ctypes
import os
import re
import sys
import threading
from collections.abc import Iterable
from pathlib import Path
from typing import Any

from core.storage_paths import PathInput, user_data_file
from utils.atomic_json import atomic_write_json, load_json_safe


SECRETS_FILENAME = "llm_secrets.json"
KNOWN_SECRET_PROVIDERS: tuple[str, ...] = ("openai", "anthropic", "gemini")
ENV_API_KEY_VARS: dict[str, tuple[str, ...]] = {
    "gemini": ("GEMINI_API_KEY", "GOOGLE_API_KEY"),
    "openai": ("OPENAI_API_KEY",),
    "anthropic": ("ANTHROPIC_API_KEY",),
}
DPAPI_PREFIX = "dpapi:"
PLAIN_PREFIX = "plain:"
REDACTED = "[REDACTED]"

_PROVIDER_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")
_LOCK = threading.RLock()

# Defensive redaction patterns for common API key shapes even when the key was
# not loaded from the local store (e.g. passed inline or embedded in an HTTP error).
_SECRET_PATTERNS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"\bsk-ant-[A-Za-z0-9_\-]{10,}\b"), REDACTED),
    (re.compile(r"\bsk-(?:proj-|svcacct-|live-|test-)?[A-Za-z0-9_\-]{16,}\b"), REDACTED),
    (re.compile(r"\bAIza[0-9A-Za-z_\-]{20,}\b"), REDACTED),
    (re.compile(r"\bAQ\.[0-9A-Za-z_\-.]{20,}\b"), REDACTED),
    (re.compile(r"(?i)(\bBearer\s+)[A-Za-z0-9._\-]{12,}"), rf"\1{REDACTED}"),
    (re.compile(r"(?i)([?&](?:api_)?key=)[^&\s'\"#]+"), rf"\1{REDACTED}"),
    (
        re.compile(
            r"(?i)((?:x-api-key|x-goog-api-key|api[_-]?key)[\"']?\s*[:=]\s*[\"']?)[^\s\"',}]+"
        ),
        rf"\1{REDACTED}",
    ),
)

_CRYPTPROTECT_UI_FORBIDDEN = 0x01


def default_secrets_path() -> Path:
    """Return the default gitignored path ``user_data/llm_secrets.json``."""
    return user_data_file(SECRETS_FILENAME)


def _resolve_path(path: PathInput | None) -> Path:
    if path is None:
        return default_secrets_path()
    return Path(path).expanduser()


def _normalize_provider(provider: str) -> str:
    if not isinstance(provider, str):
        raise ValueError("provider name must be a string")
    normalized = provider.strip().lower()
    if not _PROVIDER_RE.fullmatch(normalized):
        raise ValueError(f"invalid provider name: {provider!r}")
    return normalized


# ---------------------------------------------------------------------------
# Windows DPAPI helpers (optional, zero third-party deps)
# ---------------------------------------------------------------------------

def _init_win32_dpapi():
    """Return configured (DATA_BLOB, crypt32, kernel32) on Windows or None."""
    if sys.platform != "win32":
        return None
    try:
        from ctypes import wintypes

        class _DATA_BLOB(ctypes.Structure):
            _fields_ = [
                ("cbData", wintypes.DWORD),
                ("pbData", ctypes.POINTER(ctypes.c_char)),
            ]

        crypt32 = ctypes.WinDLL("crypt32", use_last_error=True)
        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)

        blob_ptr = ctypes.POINTER(_DATA_BLOB)
        crypt32.CryptProtectData.argtypes = [
            blob_ptr,
            wintypes.LPCWSTR,
            blob_ptr,
            ctypes.c_void_p,
            ctypes.c_void_p,
            wintypes.DWORD,
            blob_ptr,
        ]
        crypt32.CryptProtectData.restype = wintypes.BOOL

        crypt32.CryptUnprotectData.argtypes = [
            blob_ptr,
            ctypes.POINTER(wintypes.LPWSTR),
            blob_ptr,
            ctypes.c_void_p,
            ctypes.c_void_p,
            wintypes.DWORD,
            blob_ptr,
        ]
        crypt32.CryptUnprotectData.restype = wintypes.BOOL

        kernel32.LocalFree.argtypes = [ctypes.c_void_p]
        kernel32.LocalFree.restype = ctypes.c_void_p
        return _DATA_BLOB, crypt32, kernel32
    except Exception:
        return None


def _dpapi_available() -> bool:
    return _init_win32_dpapi() is not None


def _dpapi_encrypt(plaintext: str) -> str:
    """Encrypt ``plaintext`` with Windows DPAPI and return ``dpapi:<base64>``."""
    api = _init_win32_dpapi()
    if api is None:
        raise OSError("Windows DPAPI is not available on this platform")
    data_blob_cls, crypt32, kernel32 = api
    raw = plaintext.encode("utf-8")
    buf = ctypes.create_string_buffer(raw, len(raw))
    in_blob = data_blob_cls(len(raw), buf)
    out_blob = data_blob_cls()
    ok = crypt32.CryptProtectData(
        ctypes.byref(in_blob),
        "UR_IV_LLM_SECRET",
        None,
        None,
        None,
        _CRYPTPROTECT_UI_FORBIDDEN,
        ctypes.byref(out_blob),
    )
    if not ok:
        err = ctypes.get_last_error()
        raise OSError(err, f"CryptProtectData failed (error {err})")
    try:
        encrypted = ctypes.string_at(out_blob.pbData, out_blob.cbData)
    finally:
        if out_blob.pbData:
            kernel32.LocalFree(out_blob.pbData)
    encoded = base64.b64encode(encrypted).decode("ascii")
    return f"{DPAPI_PREFIX}{encoded}"


def _dpapi_decrypt(stored: str) -> str:
    """Decrypt a ``dpapi:<base64>`` token using Windows DPAPI."""
    api = _init_win32_dpapi()
    if api is None:
        raise OSError("Windows DPAPI is not available on this platform")
    data_blob_cls, crypt32, kernel32 = api
    b64 = stored[len(DPAPI_PREFIX):]
    encrypted = base64.b64decode(b64.encode("ascii"), validate=True)
    buf = ctypes.create_string_buffer(encrypted, len(encrypted))
    in_blob = data_blob_cls(len(encrypted), buf)
    out_blob = data_blob_cls()
    ok = crypt32.CryptUnprotectData(
        ctypes.byref(in_blob),
        None,
        None,
        None,
        None,
        _CRYPTPROTECT_UI_FORBIDDEN,
        ctypes.byref(out_blob),
    )
    if not ok:
        err = ctypes.get_last_error()
        raise OSError(err, f"CryptUnprotectData failed (error {err})")
    try:
        decrypted = ctypes.string_at(out_blob.pbData, out_blob.cbData)
    finally:
        if out_blob.pbData:
            kernel32.LocalFree(out_blob.pbData)
    return decrypted.decode("utf-8")


def _encode_secret(plaintext: str, *, use_dpapi: bool = True) -> str:
    if use_dpapi and _dpapi_available():
        try:
            return _dpapi_encrypt(plaintext)
        except Exception:
            # Graceful fallback when DPAPI fails (e.g. headless service account).
            pass
    return f"{PLAIN_PREFIX}{plaintext}"


def _decode_secret(stored: Any) -> str:
    if not isinstance(stored, str) or not stored:
        return ""
    if stored.startswith(DPAPI_PREFIX):
        try:
            return _dpapi_decrypt(stored)
        except Exception:
            return ""
    if stored.startswith(PLAIN_PREFIX):
        return stored[len(PLAIN_PREFIX):]
    return stored


# ---------------------------------------------------------------------------
# Store I/O
# ---------------------------------------------------------------------------

def _load_raw_entries(target: Path) -> dict[str, str]:
    data = load_json_safe(str(target), {}, backup_corrupt=True)
    if not isinstance(data, dict):
        return {}
    entries = data.get("secrets")
    if not isinstance(entries, dict):
        return {}
    out: dict[str, str] = {}
    for key, value in entries.items():
        if isinstance(key, str) and isinstance(value, str) and value:
            out[key.strip().lower()] = value
    return out


def _save_raw_entries(target: Path, entries: dict[str, str]) -> None:
    payload = {"version": 1, "secrets": dict(sorted(entries.items()))}
    atomic_write_json(str(target), payload, indent=2, ensure_ascii=False)
    if sys.platform != "win32":
        try:
            os.chmod(target, 0o600)
        except OSError:
            pass


# ---------------------------------------------------------------------------
# Public API
# ---------------------------------------------------------------------------

def mask_secret(key: str | None) -> str:
    """Return a strictly masked representation (e.g. ``sk-...a1b2``).

    Never returns the raw secret. Empty/whitespace inputs return ``""``.
    Short keys (<= 8 chars) return pure asterisks so no characters leak.
    """
    if not isinstance(key, str):
        return ""
    cleaned = key.strip()
    if not cleaned:
        return ""
    length = len(cleaned)
    if length <= 8:
        return "*" * max(4, length)
    if length <= 10:
        return f"{cleaned[:2]}...{cleaned[-2:]}"
    return f"{cleaned[:3]}...{cleaned[-4:]}"


def _env_api_key(provider: str) -> str:
    """Return the first non-empty standard environment API key for ``provider``."""
    for env_name in ENV_API_KEY_VARS.get(provider, ()):
        raw = os.environ.get(env_name)
        if isinstance(raw, str):
            cleaned = raw.strip()
            if cleaned:
                return cleaned
    return ""


def get_api_key_with_source(
    provider: str,
    *,
    path: PathInput | None = None,
    allow_env: bool = True,
) -> tuple[str, str]:
    """Return ``(decrypted_key, source)`` where ``source`` is ``'vault' | 'env' | 'none'``."""
    prov = _normalize_provider(provider)
    target = _resolve_path(path)
    with _LOCK:
        entries = _load_raw_entries(target)
        stored = entries.get(prov, "")
    vault_key = _decode_secret(stored).strip()
    if vault_key:
        return vault_key, "vault"
    if allow_env:
        env_key = _env_api_key(prov)
        if env_key:
            return env_key, "env"
    return "", "none"


def get_api_key(
    provider: str,
    *,
    path: PathInput | None = None,
    allow_env: bool = True,
) -> str:
    """Retrieve the API key for ``provider`` (vault first, then standard env vars), or ``""``."""
    key, _source = get_api_key_with_source(provider, path=path, allow_env=allow_env)
    return key


def set_api_key(
    provider: str,
    key: str,
    *,
    path: PathInput | None = None,
    use_dpapi: bool = True,
    require_encryption: bool = False,
) -> None:
    """Store a key, or delete it when empty. Desktop key entry requires DPAPI."""
    prov = _normalize_provider(provider)
    if key is None:
        key = ""
    if not isinstance(key, str):
        raise ValueError("API key must be a string")
    cleaned = key.strip()
    if not cleaned:
        delete_api_key(prov, path=path)
        return
    if any(ord(ch) < 0x20 or ord(ch) == 0x7F for ch in cleaned):
        raise ValueError("API key must not contain control characters")
    target = _resolve_path(path)
    encoded = _encode_secret(cleaned, use_dpapi=use_dpapi)
    if require_encryption and not encoded.startswith(DPAPI_PREFIX):
        raise OSError("로컬 보안 저장소에서 API 키를 암호화하지 못했습니다.")
    with _LOCK:
        entries = _load_raw_entries(target)
        entries[prov] = encoded
        _save_raw_entries(target, entries)


def delete_api_key(provider: str, *, path: PathInput | None = None) -> bool:
    """Delete ``provider``'s stored API key. Returns True if an entry existed."""
    prov = _normalize_provider(provider)
    target = _resolve_path(path)
    with _LOCK:
        entries = _load_raw_entries(target)
        if prov not in entries:
            return False
        del entries[prov]
        _save_raw_entries(target, entries)
        return True


def has_api_key(
    provider: str,
    *,
    path: PathInput | None = None,
    allow_env: bool = True,
) -> bool:
    """Return True iff ``provider`` has a non-empty decryptable vault or env API key."""
    return bool(get_api_key(provider, path=path, allow_env=allow_env))


def masked_provider_keys(
    providers: Iterable[str] | None = None,
    *,
    path: PathInput | None = None,
    allow_env: bool = True,
) -> dict[str, str]:
    """Return a mapping of provider id -> masked secret string.

    When ``providers`` is omitted, returns all stored vault providers (plus any
    known providers configured via environment variables when ``allow_env=True``).
    When ``providers`` is explicitly given, every listed provider is included
    with ``""`` when unset.
    """
    target = _resolve_path(path)
    with _LOCK:
        entries = _load_raw_entries(target)
        if providers is None:
            result: dict[str, str] = {}
            for prov, stored in sorted(entries.items()):
                plain = _decode_secret(stored).strip()
                if plain:
                    result[prov] = mask_secret(plain)
            if allow_env:
                for prov in KNOWN_SECRET_PROVIDERS:
                    if prov not in result:
                        env_key = _env_api_key(prov)
                        if env_key:
                            result[prov] = mask_secret(env_key)
            return result
        result = {}
        for raw_prov in providers:
            prov = _normalize_provider(raw_prov)
            plain = _decode_secret(entries.get(prov, "")).strip()
            if not plain and allow_env:
                plain = _env_api_key(prov)
            result[prov] = mask_secret(plain) if plain else ""
        return result


def provider_key_status(
    providers: Iterable[str] | None = None,
    *,
    path: PathInput | None = None,
    allow_env: bool = True,
) -> dict[str, dict[str, Any]]:
    """UI-safe key presence + masked preview + source payload per provider."""
    target_providers = tuple(providers) if providers is not None else KNOWN_SECRET_PROVIDERS
    out: dict[str, dict[str, Any]] = {}
    for raw_prov in target_providers:
        prov = _normalize_provider(raw_prov)
        key, source = get_api_key_with_source(prov, path=path, allow_env=allow_env)
        preview = mask_secret(key) if key else ""
        out[prov] = {"hasKey": bool(preview), "masked": preview, "source": source}
    return out


def redact_secrets(
    text: Any,
    *,
    extra_secrets: Iterable[str] = (),
    path: PathInput | None = None,
) -> str:
    """Scrub known stored secrets and common API key token patterns from text."""
    if text is None:
        return ""
    result = text if isinstance(text, str) else str(text)
    if not result:
        return ""

    known: set[str] = set()
    for secret in extra_secrets or ():
        if isinstance(secret, str):
            cleaned = secret.strip()
            if len(cleaned) >= 4:
                known.add(cleaned)

    try:
        for env_names in ENV_API_KEY_VARS.values():
            for env_name in env_names:
                raw_env = os.environ.get(env_name)
                if isinstance(raw_env, str):
                    cleaned = raw_env.strip()
                    if len(cleaned) >= 4:
                        known.add(cleaned)
    except Exception:
        pass

    try:
        target = _resolve_path(path)
        if target.is_file():
            with _LOCK:
                entries = _load_raw_entries(target)
            for stored in entries.values():
                plain = _decode_secret(stored).strip()
                if len(plain) >= 4:
                    known.add(plain)
    except Exception:
        # Redaction must never raise while formatting an error message.
        pass

    for secret in sorted(known, key=len, reverse=True):
        if secret in result:
            result = result.replace(secret, REDACTED)

    for pattern, replacement in _SECRET_PATTERNS:
        result = pattern.sub(replacement, result)
    return result


__all__ = [
    "DPAPI_PREFIX",
    "ENV_API_KEY_VARS",
    "KNOWN_SECRET_PROVIDERS",
    "PLAIN_PREFIX",
    "REDACTED",
    "SECRETS_FILENAME",
    "default_secrets_path",
    "delete_api_key",
    "get_api_key",
    "get_api_key_with_source",
    "has_api_key",
    "mask_secret",
    "masked_provider_keys",
    "provider_key_status",
    "redact_secrets",
    "set_api_key",
]
