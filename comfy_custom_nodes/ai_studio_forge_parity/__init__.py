"""AI Studio Pro's bundled Forge Neo compatibility nodes for ComfyUI."""
from __future__ import annotations

from .anima38_nodes import (
    NODE_CLASS_MAPPINGS as _ANIMA38_NODES,
    NODE_DISPLAY_NAME_MAPPINGS as _ANIMA38_DISPLAY_NAMES,
)
from .anima_lllite import (
    NODE_CLASS_MAPPINGS as _ANIMA_LLLITE_NODES,
    NODE_DISPLAY_NAME_MAPPINGS as _ANIMA_LLLITE_DISPLAY_NAMES,
)
from .anima_lora_nodes import NODE_CLASS_MAPPINGS as _ANIMA_LORA_NODES
from .degrid_nodes import (
    NODE_CLASS_MAPPINGS as _DEGRID_NODES,
    NODE_DISPLAY_NAME_MAPPINGS as _DEGRID_DISPLAY_NAMES,
    install_unload_release_hook as _install_degrid_unload_release_hook,
    register_degrid_folder as _register_degrid_folder,
)
from .generation import NODE_CLASS_MAPPINGS as _GENERATION_NODES
from .guidance import NODE_CLASS_MAPPINGS as _GUIDANCE_NODES
from .h3_cache_nodes import NODE_CLASS_MAPPINGS as _H3_CACHE_NODES
from .relight import NODE_CLASS_MAPPINGS as _RELIGHT_NODES
from .sam3_nodes import (
    NODE_CLASS_MAPPINGS as _SAM3_NODES,
    NODE_DISPLAY_NAME_MAPPINGS as _SAM3_DISPLAY_NAMES,
    install_unload_release_hook as _install_sam3_unload_release_hook,
)
# The four sam-extra ports (pack 1.7.0). Keep this order: importing each module registers its
# Hires checkpoint/UNET override carry in ``hires_carry`` (applied in registration order), so an
# override MODEL gets Extra Schedulers -> Extra Samplers -> Anima SPEED -> Colorcraft, with
# Colorcraft's post-CFG function added last (PLAN R2/R9/R13).
from .extra_schedulers import (
    NODE_CLASS_MAPPINGS as _EXTRA_SCHEDULER_NODES,
    NODE_DISPLAY_NAME_MAPPINGS as _EXTRA_SCHEDULER_DISPLAY_NAMES,
    install_extra_schedulers as _install_extra_schedulers,
)
from .extra_samplers_nodes import (
    NODE_CLASS_MAPPINGS as _EXTRA_SAMPLER_NODES,
    NODE_DISPLAY_NAME_MAPPINGS as _EXTRA_SAMPLER_DISPLAY_NAMES,
)
from .extra_samplers_register import install_extra_samplers as _install_extra_samplers
from .speed_nodes import (
    NODE_CLASS_MAPPINGS as _SPEED_NODES,
    NODE_DISPLAY_NAME_MAPPINGS as _SPEED_DISPLAY_NAMES,
)
from .colorcraft_nodes import (
    NODE_CLASS_MAPPINGS as _COLORCRAFT_NODES,
    NODE_DISPLAY_NAME_MAPPINGS as _COLORCRAFT_DISPLAY_NAMES,
)
# MOSS Spectrum (pack 1.9.0): registers nothing at import (no Hires carry, no sampler names).
from .moss_spectrum_nodes import (
    NODE_CLASS_MAPPINGS as _MOSS_SPECTRUM_NODES,
    NODE_DISPLAY_NAME_MAPPINGS as _MOSS_SPECTRUM_DISPLAY_NAMES,
)
# DoRA Inference Mode (pack 1.9.0): registers nothing at import and patches no ComfyUI function; the mode lives on
# the patches of the MODELs that pass through the node.
from .dora_infer_mode_nodes import (
    NODE_CLASS_MAPPINGS as _DORA_MODE_NODES,
    NODE_DISPLAY_NAME_MAPPINGS as _DORA_MODE_DISPLAY_NAMES,
)

from .studio_model_nodes import (
    NODE_CLASS_MAPPINGS as _STUDIO_MODEL_NODES,
    NODE_DISPLAY_NAME_MAPPINGS as _STUDIO_MODEL_DISPLAY_NAMES,
)
# Prompt adherence (pack 1.17.0): LoRA control, CFG schedule, word emphasis. Registers nothing at import.
from .studio_adherence_nodes import (
    NODE_CLASS_MAPPINGS as _STUDIO_ADHERENCE_NODES,
    NODE_DISPLAY_NAME_MAPPINGS as _STUDIO_ADHERENCE_DISPLAY_NAMES,
)
# Routed-LoKr native LoRA (pack 1.22.0): shared adapter + per-era experts from one file, picked by trigger or era=.
from .routed_lokr_nodes import (
    NODE_CLASS_MAPPINGS as _ROUTED_LOKR_NODES,
    NODE_DISPLAY_NAME_MAPPINGS as _ROUTED_LOKR_DISPLAY_NAMES,
    install_unload_release_hook as _install_routed_lokr_unload_release_hook,
)
from .studio_nodes import (
    NODE_CLASS_MAPPINGS as _STUDIO_NODES,
    NODE_DISPLAY_NAME_MAPPINGS as _STUDIO_DISPLAY_NAMES,
)
# MOSS-Image in fp16 (pack 1.39.0): the loader a run gets while the panel's FP16 switch is on. Registers nothing at import.
from .studio_moss_fp16 import (
    NODE_CLASS_MAPPINGS as _STUDIO_MOSS_FP16_NODES,
    NODE_DISPLAY_NAME_MAPPINGS as _STUDIO_MOSS_FP16_DISPLAY_NAMES,
)
# MOSS-Image pose, depth and outline control (pack 1.35.0, 1.36.0): the control picture, the prompts with it, its steps. Registers nothing at import.
from .studio_pose_nodes import (
    NODE_CLASS_MAPPINGS as _STUDIO_POSE_NODES,
    NODE_DISPLAY_NAME_MAPPINGS as _STUDIO_POSE_DISPLAY_NAMES,
)
from .studio_routes import register_routes as _register_studio_routes
from .lora_routes import register_lora_handlers as _register_lora_handlers


__version__ = "1.40.0"

# ComfyUI's unload-all-models (/free, OOM recovery, --disable-smart-memory)
# also releases the SAM3 bundle this pack keeps between runs. No-op outside
# ComfyUI (the app imports the relight module from this package).
_install_sam3_unload_release_hook()
# ...and the routed-lokr file cache (about 1.8 GB a file).
_install_routed_lokr_unload_release_hook()
# The same for the cached VAE DeGrid NAFNet, and ComfyUI's ``degrid`` model
# folder (ComfyUI/models/degrid, merged into an existing entry). Both no-op
# outside ComfyUI.
_install_degrid_unload_release_hook()
_register_degrid_folder()
# Sampler/scheduler names in ComfyUI's tables, in a fixed order: beta57 (``compat``, at its import)
# -> the nine Extra Schedulers -> the twelve Extra Samplers. A name another provider already holds
# is never replaced (skipped, logged once, left out of the nodes' ``owned_names``). With
# ``required=False`` neither call raises; outside ComfyUI both do nothing.
_install_extra_schedulers(required=False)
_install_extra_samplers(required=False)


def _merge_node_maps(*maps):
    merged = {}
    for mapping in maps:
        duplicates = set(merged).intersection(mapping)
        if duplicates:
            names = ", ".join(sorted(duplicates))
            raise RuntimeError(f"Duplicate AI Studio ComfyUI node IDs: {names}")
        merged.update(mapping)
    return merged


NODE_CLASS_MAPPINGS = _merge_node_maps(
    _ANIMA38_NODES,
    _ANIMA_LORA_NODES,
    _GUIDANCE_NODES,
    _GENERATION_NODES,
    _SAM3_NODES,
    _H3_CACHE_NODES,
    _RELIGHT_NODES,
    _ANIMA_LLLITE_NODES,
    _DEGRID_NODES,
    _EXTRA_SCHEDULER_NODES,
    _EXTRA_SAMPLER_NODES,
    _SPEED_NODES,
    _COLORCRAFT_NODES,
    _MOSS_SPECTRUM_NODES,
    _DORA_MODE_NODES,
    _STUDIO_NODES,
    _STUDIO_MODEL_NODES,
    _STUDIO_MOSS_FP16_NODES,
    _STUDIO_POSE_NODES,
    _STUDIO_ADHERENCE_NODES,
    _ROUTED_LOKR_NODES,
)

NODE_DISPLAY_NAME_MAPPINGS = {
    node_id: node_id.replace("ForgeNeo", "Forge Neo ")
    for node_id in NODE_CLASS_MAPPINGS
}
NODE_DISPLAY_NAME_MAPPINGS.update(_SAM3_DISPLAY_NAMES)
NODE_DISPLAY_NAME_MAPPINGS.update(_ANIMA38_DISPLAY_NAMES)
NODE_DISPLAY_NAME_MAPPINGS.update(_ANIMA_LLLITE_DISPLAY_NAMES)
NODE_DISPLAY_NAME_MAPPINGS.update(_DEGRID_DISPLAY_NAMES)
NODE_DISPLAY_NAME_MAPPINGS.update(_EXTRA_SCHEDULER_DISPLAY_NAMES)
NODE_DISPLAY_NAME_MAPPINGS.update(_EXTRA_SAMPLER_DISPLAY_NAMES)
NODE_DISPLAY_NAME_MAPPINGS.update(_SPEED_DISPLAY_NAMES)
NODE_DISPLAY_NAME_MAPPINGS.update(_COLORCRAFT_DISPLAY_NAMES)
NODE_DISPLAY_NAME_MAPPINGS.update(_MOSS_SPECTRUM_DISPLAY_NAMES)
NODE_DISPLAY_NAME_MAPPINGS.update(_DORA_MODE_DISPLAY_NAMES)
NODE_DISPLAY_NAME_MAPPINGS.update(_STUDIO_DISPLAY_NAMES)
NODE_DISPLAY_NAME_MAPPINGS.update(_STUDIO_MODEL_DISPLAY_NAMES)
NODE_DISPLAY_NAME_MAPPINGS.update(_STUDIO_MOSS_FP16_DISPLAY_NAMES)
NODE_DISPLAY_NAME_MAPPINGS.update(_STUDIO_POSE_DISPLAY_NAMES)
NODE_DISPLAY_NAME_MAPPINGS.update(_STUDIO_ADHERENCE_DISPLAY_NAMES)
NODE_DISPLAY_NAME_MAPPINGS.update(_ROUTED_LOKR_DISPLAY_NAMES)


# Anima studio web extension: ComfyUI serves every *.js under this folder (keep tests out of it).
WEB_DIRECTORY = "./web"
# Mount the studio's HTTP routes (no-op outside ComfyUI).
_register_lora_handlers()
_register_studio_routes()


__all__ = ["NODE_CLASS_MAPPINGS", "NODE_DISPLAY_NAME_MAPPINGS", "WEB_DIRECTORY"]
