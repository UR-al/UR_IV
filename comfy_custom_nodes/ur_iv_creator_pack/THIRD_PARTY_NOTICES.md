# Third-Party Notices — UR_IV Creator Pack

`ur_iv_creator_pack` bundles and integrates the following third-party ComfyUI
custom nodes and extensions. Each component retains its original license.

## Included Components

- **LanPaint v2.1.0** — GNU General Public License v3.0 (GPL-3.0).
  - Upstream: <https://github.com/scraed/LanPaint>
  - Pinned commit: `32cf848e93971da380d868936e007f5611218bee`
  - Unmodified runtime source is stored under `lanpaint/` with `lanpaint/LICENSE`,
    `lanpaint/UPSTREAM.json`, and `LanPaint-LICENSE.txt`.

- **krea-reference** — MIT License, Copyright (c) 2026 Kevin Gilper.
  - Upstream: <https://github.com/kgilper/krea-reference>
  - Pinned commit: `4494390239592908d55928f1fdd3e39f58bbde17`
  - Source, recipes, `krea_reference/LICENSE`, `krea_reference/UPSTREAM.json`,
    and `KREA_REFERENCE_LICENSE.txt` are preserved intact.

- **ComfyUI-AusBoss (H3 Prompt Writer & helpers)** — MIT License, Copyright (c) 2026 ausboss.
  - Upstream: <https://github.com/ausboss/ComfyUI-AusBoss> (retrieved 2026-11-16)
  - Source workflow provenance: MiniMax H3 Pika Person Swap v1.1
    (`person_swap/upstream-v1.1.json`, `person_swap/LICENSE`, `person_swap/NOTICE`).
  - Minor compatibility fix in `person_swap/node_h3_prompt_writer.py`: guard
    against `PromptServer.instance is None` when imported outside a live HTTP server.

- **ComfyUI-Anima_IP-Adapter (SigLIP2)** — Apache License 2.0.
  - Based on <https://github.com/LuciferTC9527/ComfyUI-Anima_IP-Adapter>
    (revision `6b77cd0c367d76402174ace2be50d3cb6aa77855`).
  - License and modification notice preserved in `anima_reference/LICENSE` and
    `anima_reference/NOTICE`. Namespaced node IDs (`GemmaAnimaIPAdapter*`) avoid
    colliding with other Anima reference adapters.

- **minimax-h3-speedup (H3 Conditioning Cache)** — MIT License.
  - Adapted from `pepikir/minimax-h3-speedup` for lossless on-disk MiniMax H3
    conditioning and pose caching (`h3_conditioning_cache/`).

- **GemmaStudio Creator Nodes** (`moss_clothing`, `h3_pdmd`, `motion_booster`,
  `video_preprocessor`, `person_swap` adapters).
  - `moss_clothing` adds an optional model-agnostic companion node
    (`URIVClothingComposite`) and optional `strength` / `auto_resize` inputs
    while keeping `GemmaMossClothingComposite` and `GemmaMossClothingMask`
    backward-compatible.

- **Google MediaPipe (optional runtime dependency)** — Apache License 2.0.
  - Used only when `motion_only=True` is requested on
    `GemmaVideoReferencePreprocessor`. Not bundled in this pack; degrades
    gracefully if absent.
