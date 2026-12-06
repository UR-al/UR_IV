# UR_IV Creator Pack (`ur_iv_creator_pack`)

Independent companion ComfyUI custom node pack synced via
`core/creator_node_pack.py` (ownership marker `.ur_iv_creator_pack_owner.json`).
Completely separate from `ai_studio_forge_parity` and `comfyui-krea2edit`.

## Version

`1.0.0`

## Submodules & Registered Nodes

1. **`moss_clothing`** — Clothing silhouette & colour compositing (GrabCut-guided):
   - `GemmaMossClothingComposite`
   - `GemmaMossClothingMask`
   - `URIVClothingComposite` (universal helper for Anima / MOSS / Krea2 / Qwen)
2. **`h3_pdmd`** — MiniMax H3 PDMD 4-NFE diffusers LoRA adapter:
   - `GemmaH3PDMDLoRA`
3. **`motion_booster`** — Isolated MiniMax H3 Motion Booster LoRA injection:
   - `GemmaH3MotionBooster`
4. **`h3_conditioning_cache`** — MiniMax H3 conditioning/pose caching, pose refinement, and prepared ControlNet:
   - `GemmaH3IdentityPriority`
   - `GemmaH3RefinePose`
   - `GemmaH3SaveConditioning`
   - `GemmaH3LoadConditioning`
   - `GemmaH3SavePose`
   - `GemmaH3LoadPose`
   - `GemmaH3PreparedControlNet`
5. **`video_preprocessor`** — Reference video optimizer & identity crops:
   - `GemmaVideoReferencePreprocessor`
   - `GemmaIdentityPersonCrop`
   - `GemmaIdentityAppearanceCrop`
6. **`person_swap`** — MiniMax H3 / Pika Person Swap video trim, auto-prompt & AusBoss H3 Prompt Writer:
   - `GemmaPersonSwapPrompt` (`AusBossH3PromptWriter`)
   - `GemmaPersonSwapVideo`
   - `GemmaPersonSwapAutoPrompt`
7. **`anima_reference`** — SigLIP2 Anima IP-Adapter (namespaced, non-colliding with `ComfyUI-Anima-Ref-Adapter`):
   - `GemmaAnimaIPAdapterLoader`
   - `GemmaAnimaIPAdapterApply`
   - `GemmaAnimaIPAdapterVisualize`
8. **`lanpaint`** — LanPaint v2.1.0 inpainting samplers, audio/video mask & encode/decode nodes:
   - `LanPaint_KSampler`
   - `LanPaint_KSamplerAdvanced`
   - `LanPaint_SamplerCustom`
   - `LanPaint_SamplerCustomAdvanced`
   - `LanPaint_MaskBlend`
   - `LanPaint_MiniMaxAudioEncode`
   - `LanPaint_MiniMaxAudioDecode`
   - `LanPaint_VideoMaskEditor`
   - `LanPaint_AVEncode`
   - `LanPaint_AVDecode`
   - `LanPaint_ImageEncode`
   - `LanPaint_ImageDecode`
9. **`krea_reference`** — Krea 2 Reference Stack V9 / V10 & Concept Slider V1 + custom recipes:
   - `KGKrea2ImageGuideCardV9`
   - `KGTextEncodeKreaImageReferencesV9`
   - `KGKrea2ImageGuideCardV10`
   - `KGTextEncodeKreaImageReferencesV10`
   - `KGKrea2ConceptSliderCardV1`
   - `KGKrea2ConceptSliderStackV1`

## Web Assets

Served via `WEB_DIRECTORY = "./web"` (`lanpaint_info.js`, `lanpaint_mask_math.js`,
`lanpaint_video_mask_editor.js`, `krea_reference_stack_v9_ui.js`, `recipe-builder.html`).

## Licenses

See `THIRD_PARTY_NOTICES.md`, `LanPaint-LICENSE.txt`, `KREA_REFERENCE_LICENSE.txt`,
and per-submodule `LICENSE` / `NOTICE` files.
