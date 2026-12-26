"""Backend diagnostics & node-pack sync action mixin for Vue ↔ PyQt bridge.

Standalone mixin — `@integrator` wires ``BackendDiagnosticsActionsMixin`` into
``GeneratorMainUI``, adds ``backendDiagnosticsResult = pyqtSignal(str)`` to
``ui/vue_bridge.py``, exposes it in ``web_main_ui.py`` ``_WEB_SIGNALS``, and
declares the two actions + signal in ``frontend/src/types/bridge.d.ts``.

Actions (parsed statically by ``tests/test_bridge_contract.py``):
  - ``backend_diagnostics_refresh``: ``{requestId?, probeLive?, logLimit?}``
  - ``backend_diagnostics_sync_packs``: ``{requestId?, logLimit?}``

Signal:
  - ``backendDiagnosticsResult``: JSON ``{action, requestId, ok, diagnostics?, message?, error?, ...}``
"""
from __future__ import annotations

import json
import threading
from typing import Any

from core.backend_diagnostics import (
    collect_backend_diagnostics,
    sync_comfy_node_packs_for_diagnostics,
)

_INIT_LOCK = threading.Lock()


def _active_backend_info(host: Any) -> tuple[str, str, bool | None, dict[str, Any] | None]:
    """Read current active backend kind/url/connection/cached schema without blocking."""
    kind = ""
    url = ""
    connected = getattr(host, "_backend_connected", None)
    comfy_object_info = None
    try:
        from backends import BackendType, get_backend, get_backend_type

        btype = get_backend_type()
        kind = str(getattr(btype, "value", "") or "")
        backend = get_backend()
        url = str(getattr(backend, "api_url", "") or "").strip()
        if btype == BackendType.COMFYUI:
            cache = getattr(backend, "_object_info_cache", None)
            if cache is not None and url:
                peeked = cache.peek(url)
                if isinstance(peeked, dict):
                    comfy_object_info = peeked
    except Exception:
        pass
    return kind, url, connected if isinstance(connected, bool) else None, comfy_object_info


class BackendDiagnosticsActionsMixin:
    """Handle ``backend_diagnostics_*`` Vue actions off the Qt GUI thread."""

    def _backend_diagnostics_emit(self, payload: dict[str, Any]) -> None:
        if getattr(self, "_backend_diagnostics_closed", False):
            return
        bridge = getattr(self, "vue_bridge", None)
        signal = getattr(bridge, "backendDiagnosticsResult", None)
        if signal is None:
            return
        try:
            signal.emit(json.dumps(payload, ensure_ascii=False))
        except RuntimeError:
            pass  # QObject already disposed during shutdown.

    def _handle_backend_diagnostics_action(self, action: str, payload: dict | None) -> bool:
        if action not in ("backend_diagnostics_refresh", "backend_diagnostics_sync_packs"):
            return False
        if getattr(self, "_backend_diagnostics_closed", False):
            return True

        data = payload if isinstance(payload, dict) else {}
        request_id = str(data.get("requestId", "") or "")[:100]
        web_mode = bool(getattr(self, "web_mode", False))
        try:
            log_limit = max(20, min(500, int(data.get("logLimit", 140) or 140)))
        except (TypeError, ValueError):
            log_limit = 140
        probe_live = bool(data.get("probeLive", False)) and not web_mode

        with _INIT_LOCK:
            if not hasattr(self, "_backend_diagnostics_lock"):
                self._backend_diagnostics_lock = threading.Lock()

        def work() -> None:
            event: dict[str, Any] = {
                "action": action,
                "requestId": request_id,
                "ok": False,
            }
            try:
                from core.error_handler import sanitize_for_ui

                kind, url, connected, comfy_object_info = _active_backend_info(self)
                manager = getattr(self, "_backend_diagnostics_manager", None)

                if action == "backend_diagnostics_sync_packs":
                    if web_mode:
                        event["error"] = "노드 팩 동기화는 호스트 데스크톱 앱에서만 사용할 수 있습니다."
                        self._backend_diagnostics_emit(event)
                        return
                    with self._backend_diagnostics_lock:
                        sync_fn = getattr(
                            self,
                            "_backend_diagnostics_sync_fn",
                            sync_comfy_node_packs_for_diagnostics,
                        )
                        result = sync_fn(
                            manager=manager,
                            active_backend_kind=kind,
                            active_backend_url=url,
                            active_backend_connected=connected,
                            log_limit=log_limit,
                            mask_paths=False,
                            comfy_object_info=comfy_object_info,
                        )
                    event.update(
                        ok=True,
                        changed=bool(result.get("changed")),
                        restartRequired=bool(result.get("restartRequired")),
                        message=str(result.get("message") or ""),
                        packs=result.get("packs") or {},
                        diagnostics=result.get("diagnostics"),
                    )
                else:
                    collect_fn = getattr(
                        self,
                        "_backend_diagnostics_collector",
                        collect_backend_diagnostics,
                    )
                    diagnostics = collect_fn(
                        manager=manager,
                        active_backend_kind=kind,
                        active_backend_url=url,
                        active_backend_connected=connected,
                        probe_live=probe_live,
                        log_limit=log_limit,
                        mask_paths=web_mode,
                        comfy_object_info=comfy_object_info,
                    )
                    event.update(ok=True, diagnostics=diagnostics)
            except Exception as exc:
                from core.error_handler import sanitize_for_ui

                event["error"] = sanitize_for_ui(str(exc) or type(exc).__name__, 300)
            self._backend_diagnostics_emit(event)

        worker = threading.Thread(
            target=work,
            daemon=True,
            name=f"backend-diag-{action.rsplit('_', 1)[-1]}",
        )
        self._backend_diagnostics_worker = worker
        worker.start()
        return True

    def _shutdown_backend_diagnostics(self) -> None:
        self._backend_diagnostics_closed = True


__all__ = ["BackendDiagnosticsActionsMixin"]
