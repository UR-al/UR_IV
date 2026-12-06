"""UR_IV Creator Pack — independent companion ComfyUI custom node pack.

Bundles ported GemmaStudio Creator nodes, LanPaint v2.1.0, and krea-reference
into a single self-contained, gracefully-degrading ComfyUI extension that lives
cleanly alongside ``ai_studio_forge_parity`` without modifying it.
"""
from __future__ import annotations

import importlib
import importlib.util
import logging
import sys
from typing import Any

__version__ = "1.0.0"
PACK_ID = "ur_iv_creator_pack"
WEB_DIRECTORY = "./web"

_logger = logging.getLogger(__name__)

_SUBMODULES: tuple[tuple[str, str], ...] = (
    ("moss_clothing", ".moss_clothing"),
    ("h3_pdmd", ".h3_pdmd"),
    ("h3_motion_booster", ".motion_booster"),
    ("h3_cond_cache", ".h3_conditioning_cache"),
    ("h3_video_preproc", ".video_preprocessor"),
    ("h3_person_swap", ".person_swap"),
    ("anima_siglip2", ".anima_reference"),
    ("lanpaint", ".lanpaint"),
    ("krea_reference", ".krea_reference"),
)

NODE_CLASS_MAPPINGS: dict[str, Any] = {}
NODE_DISPLAY_NAME_MAPPINGS: dict[str, str] = {}
SUBMODULE_STATUS: dict[str, dict[str, Any]] = {}


def _load_submodules() -> None:
    for feature_key, rel_module in _SUBMODULES:
        try:
            if feature_key == "lanpaint":
                # Upstream LanPaint/__init__.py installs CI stubs into sys.modules
                # when ComfyUI is absent. Skip importing it outside a real ComfyUI
                # environment so sys.modules["comfy"] / sys.modules["nodes"] stay clean.
                if (
                    "comfy" not in sys.modules
                    and importlib.util.find_spec("comfy") is None
                ):
                    raise ModuleNotFoundError("No module named 'comfy'")

            module = importlib.import_module(rel_module, __name__)
            classes = getattr(module, "NODE_CLASS_MAPPINGS", None) or {}
            displays = getattr(module, "NODE_DISPLAY_NAME_MAPPINGS", None) or {}

            loaded_nodes: list[str] = []
            for node_id, node_cls in classes.items():
                if node_id in NODE_CLASS_MAPPINGS:
                    _logger.warning(
                        "[%s] Duplicate node ID %r in submodule %s — keeping first registration",
                        PACK_ID,
                        node_id,
                        feature_key,
                    )
                    continue
                NODE_CLASS_MAPPINGS[node_id] = node_cls
                loaded_nodes.append(node_id)

            for node_id, display_name in displays.items():
                if node_id not in NODE_DISPLAY_NAME_MAPPINGS:
                    NODE_DISPLAY_NAME_MAPPINGS[node_id] = display_name

            SUBMODULE_STATUS[feature_key] = {
                "loaded": True,
                "nodes": loaded_nodes,
                "error": None,
            }
        except Exception as exc:
            _logger.warning(
                "[%s] Optional submodule %s skipped (%s: %s)",
                PACK_ID,
                feature_key,
                type(exc).__name__,
                exc,
            )
            SUBMODULE_STATUS[feature_key] = {
                "loaded": False,
                "nodes": [],
                "error": f"{type(exc).__name__}: {exc}",
            }


_load_submodules()

__all__ = [
    "__version__",
    "PACK_ID",
    "WEB_DIRECTORY",
    "NODE_CLASS_MAPPINGS",
    "NODE_DISPLAY_NAME_MAPPINGS",
    "SUBMODULE_STATUS",
]
