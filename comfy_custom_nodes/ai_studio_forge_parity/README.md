# AI Studio Forge Neo parity nodes

This node pack is bundled with AI Studio Pro and installed into the selected
ComfyUI `custom_nodes` directory. Part of it is the execution layer used by
the app's default ComfyUI workflow compiler (no workflow JSON is required for
normal T2I, I2I, inpaint, upscale, ADetailer, or SAM3 jobs); the rest are
public nodes for user-built ComfyUI workflows. See "Nodes by consumer".

## Nodes by consumer

### Built by the app compiler

`core/comfy_workflow_compiler.py` (and the Creator H3 path in
`core/creator_workflows.py`) emits these nodes. The compiler follows Forge's
`save_images`: only payloads that send `save_images=True` (the main
T2I/I2I/inpaint generation) end in Comfy's core `SaveImage`, leaving a copy in
ComfyUI/output. Every other compiled graph (post-processing, ADetailer/SAM3/
Refine, upscale, SAM3 mask-only, chat, hand repair) ends in core
`PreviewImage`, so its result is returned through ComfyUI's temp folder and
read back the same way. Creator workflows keep their own `SaveImage` nodes.

- Loaders/prompts: `ForgeNeoAnimaQwen35Loader`, `ForgeNeoAnimaQwen35Prompt`,
  `ForgeNeoAnima38V2Loader`, `ForgeNeoAnima38V2Prompt`,
  `ForgeNeoAnimaLoraLoader`
- Model patches/guidance: `ForgeNeoModelSamplingShift`, `ForgeNeoNegPip`,
  `ForgeNeoSkimmedCFG`, `ForgeNeoAnimaGuidanceSuite`,
  `ForgeNeoAnimaDetailDaemon`, `ForgeNeoAnimaOptimalScale` (pack 1.6.0+; before
  the suite so its post-CFG function runs first)
- Sampling: `ForgeNeoLatentInput`, `ForgeNeoKSamplerCNS`, `ForgeNeoHiresFix`
- sam-extra features (pack 1.7.0+; each only when its feature is on, in this MODEL
  order): `ForgeNeoExtraSchedulers` (right after the flow shift, only when the
  request carries the Extra Schedulers values and a pass uses `laplace`, `custom`,
  `flow_cosmos_rho7` or `flow_cosmos_dynamic`; without the node those four use the
  defaults), `ForgeNeoExtraSamplerSettings` (only when an ER SDE
  value differs from the defaults, on the MODEL every pass uses, before the
  guidance stack), then per main pass after Detail Daemon `ForgeNeoAnimaSpeed`
  and `ForgeNeoColorcraft` (last). Detailer passes get neither of the last two,
  as in Forge
- Detailers: `ForgeNeoADetailer`, `ForgeNeoSAM3Mask`, `ForgeNeoSAM3Detailer`,
  `ForgeNeoSAM3Refine`
- Creator H3 conditioning cache: `ForgeNeoH3ConditioningCachePrepare`,
  `ForgeNeoH3ConditioningCacheLoad`
- Final image post-process: `ForgeNeoAnimaVAEDeGrid` (pack 1.5.0+; after the
  last image extension, before the save/preview node, main generations only —
  see "Anima VAE DeGrid")

### Custom ComfyUI workflows only

The app compiler never emits these. They stay registered because saved user
workflows and the embedded ComfyUI editor reference them, and the workflow
inspector recognises them.

- `ForgeNeoAnimaLoraLoaderModelOnly`, `ForgeNeoLoraBlockWeight`
- `ForgeNeoAnimaDAVE`, `ForgeNeoAnimaModGuidance`, `ForgeNeoAnimaSafePAG`,
  `ForgeNeoDCWCWMSMC`
- `ForgeNeoCNSSamplerPatch` (SAMPLER -> SAMPLER, the inputs of
  namemechan/comfyui-cns_sampler_patch; use with `SamplerCustomAdvanced`)
- `ForgeNeoCharacterReference`, `ForgeNeoReferencePrompt`,
  `ForgeNeoReferenceOutput`, `ForgeNeoMaskSelector`
- `ForgeNeoAnimaPiD`, `ForgeNeoAnimaVAE2x`, `ForgeNeoSAM3TileRepair`
- `ForgeNeoAnimaTileRepair` (Anima Tile & Repair ControlNet-LLLite, pack
  1.4.0+)
- `ForgeNeoSaveImage`, `AIStudioRelight`
- `ForgeNeoMossSpectrum` (Spectrum forecasting for MOSS-Image, pack 1.9.0+; see "1.9.0 changes")
- `ForgeNeoDoraInferenceMode` (sam-extra's DoRA Inference Mode for the DoRA patches on a MODEL, pack 1.9.0+;
  after the LoRA loaders; see "1.9.0 changes")
- `AIStudioLoraStack` (Anima studio: strips Forge `<lora:name:strength>` tags from the positive/negative prompts and
  applies them to MODEL and CLIP through `ForgeNeoAnimaLoraLoader`; a LoRA file it cannot find is skipped with one
  warning line; a routed-lokr file is applied natively, see "1.22.0 changes"; LoRAs tagged `mix=<group>` share a
  strength cap, `mix_norm` / `mix_limit`, see "1.25.0 changes"; `mix_equalize` / `mix_emphasis` / `mix_fit`, see
  "1.26.0 changes")
- `AIStudioRoutedLora` (one routed-lokr file: shared adapter + the expert picked by its trigger word in `text`, an expert
  index or an era position; returns the text without the trigger, pack 1.22.0+; trigger weights under a cap, see
  "1.25.0 changes")
- `AIStudioSaveForge` (Anima studio: saves PNGs with a Forge-style `parameters` chunk built from the studio state
  (`Steps, Sampler, Schedule type, CFG scale, Shift, Seed, Size, Model, VAE`, plus `Denoising strength` and the `Hires …`
  keys when they apply) next to ComfyUI's `prompt` / `workflow` chunks, so the app's PNG Info and Forge read the files)
- `AIStudioUpscaleImage` (Anima studio: `enabled` off passes the image through; on runs Forge's Extras upscale from
  `studio_upscale.py`: by a factor or to a size, up to two upscale models or Lanczos / Nearest, colour correction, tiles)
- `AIStudioPromptEncode` (Anima studio: `forge_syntax` off is `CLIPTextEncode`; on, Forge's prompt editing
  `[a:b:step]` / `[a::step]` / `[:b:step]` / `[a|b]` (nested, `\[` escapes) is worked out for `steps` and each segment
  is encoded once and set to its share of the steps with `ConditioningSetTimestepRange`; weights `(x:1.2)` are left to
  the Anima tokenizer, which reads them as Forge's Anima path does; `layout` holds MOSS-Image's boxes, see "1.34.0 changes". What matches Forge and what does not:
  `studio_forge_parity.md`)
- `AIStudioPanel`, `AIStudioResultView`, `AIStudioXYZView`, `AIStudioExifView` (Anima studio: the control panel, the
  result/gallery view, the X/Y/Z panel and the EXIF panel; the studio JS in `web/ai_studio` draws them, each keeps its state in one hidden `STRING`; no outputs,
  so ComfyUI never runs them)
- `AIStudioSwitch` (Anima studio: `select` 0 passes `a`, 1 passes `b`; both inputs are optional and lazy, so only the
  chosen model family's nodes (2.9B/base or 3.8B) run)
- `AIStudioTextEncoderLoader` (Anima studio: `CLIPLoader` for the three families; also reads a MOSS text encoder saved with
  bare `language_model.` / `visual.` keys)
- `AIStudioAttention` (Anima studio: the attention backend of a MODEL through core's `set_model_optimized_attention`, `launch`
  = what ComfyUI was started with)
- `AIStudioInpaintDetailer` (Anima studio: `ForgeNeoSAM3Detailer` for the mask editor's mask, with `mask_blur`, `batch_size` and
  `tell_empty_mask`)
- `AIStudioMossStream`, `AIStudioAnimaReference`, `AIStudioKrea2Reference` (Anima studio: thin nodes over the optional
  ComfyUI-MOSS-Toolkit, SnapRef, SnapRef Moss, ComfyUI-Anima-Ref-Adapter and comfyui-krea2edit packs; bypassed unless the
  panel uses them. `AIStudioAnimaReference` is MOSS-Image's reference too, see "1.32.0 changes".
  `AIStudioMossStream` also carries MOSS-Image's layer skip, which needs no other pack; see "1.20.0 changes")
- `AIStudioPoseSkeleton` (a picture in the input folder -> its DWPose skeleton, its depth or its outlines at the generation's size),
  `AIStudioMossPose` (both prompts with that control picture, for MOSS-Image with the control LoRA of its kind) and
  `AIStudioControlSteps` (the control LoRA and its prompts for the first steps only, then the MODEL and the prompts without them);
  pack 1.35.0+, see "1.35.0 changes" and "1.36.0 changes"
- `AIStudioMossFP16Loader` (a MOSS-Image file -> MODEL in fp16 with fp16 accumulation, for the fp32 stream only; the studio puts
  it in place of `UNETLoader` when a run is queued; pack 1.39.0+, see "1.39.0 changes")
- `AIStudioMossReferenceStream` (MODEL -> MODEL, pack 1.32.0+: right after a SnapRef Moss node, so its read works beside the
  fp32 stream and torch.compile (1.32.1); the app's MOSS workspace graph (`core/comfy_workflows/families/moss.py`) puts it there)
- `AIStudioLoraControl`, `AIStudioCFGSchedule`, `AIStudioWordEmphasis` (Anima studio, 1.17.0: LoRA Base 먼저 / 교차 어텐션 제외,
  a CFG per step and cross-attention emphasis of listed words; see "1.17.0 changes")

`ForgeNeoKSamplerCNS` and `ForgeNeoHiresFix` also take an optional `forge_noise` input (default off; the app compiler
never sets it) for the Anima studio's "Forge-like noise": each image's initial noise from its own seed (`seed + i`), as
Forge Neo draws it, and the sampler seed `(last image seed + 100000) % 65536`, the global seed Forge leaves for SDE
samplers such as EXP Heun 2 x0 SDE (`studio_forge_noise.py`; not with SPEED).

When the app generates from an ANIMA custom workflow it keeps
`ForgeNeoLoraBlockWeight` and `ForgeNeoAnimaLoraLoaderModelOnly` in the active
model chain as they are (they already handle the 28/40/52-block layouts) and
remaps only a core `LoraLoader` to `ForgeNeoAnimaLoraLoader`. Other LoRA nodes
(including core `LoraLoaderModelOnly`) are rejected before queueing.

## 1.41.2 changes

- `Hires fix` 설정이 `후처리` 카드의 스위치 아래로 들어갔다. 업스케일·SAM3 처럼 꺼 두면 한 줄로 접히고, 켜면 주요 설정이, `▾` 를 누르면 전부
  펼쳐진다. 전에는 t2i 탭에 설정이 늘 펼쳐져 있고 켜짐 표시가 없어서 항상 켜진 것처럼 보였다. 설정값과 나오는 그림은 그대로다.
- i2i 탭에서는 결과 크기 대신, i2i 생성에는 Hires 가 없다는 안내가 나온다.

## 1.41.1 changes

- `LLM 내리기` 와 `LLM 자동 내리기` 가 Strata 앱에서 켠 모델도 내린다. 전에는 모델이 올라와 있어도 "올라와 있는 LLM 이 없음" 이라고 했다.
  앱은 모델을 켤 때 등록된 포트 대신 새 포트(18500 부터)와 임의로 만든 API 키를 쓰는데, 버튼은 등록된 포트만 물어봤다.
  - 포트와 키는 앱이 만든 실행 설정(`%USERPROFILE%\.strata\data\native-instances\*.json`, `STRATA_HOME` 이 있으면 그 아래)에서 읽는다.
    키는 그 서버에 내리라고 할 때만 보내고, 화면이나 기록에 남기지 않는다.
- 실행 설정에 `api_key` 를 적어 둔 Strata 서버도 내린다.

## 1.41.0 changes

- **프롬프트 목록** (제어판 프롬프트 카드 맨 위). 프롬프트를 여러 개 적어 두고 `생성` 을 한 번 누르면 켜진 줄을 위에서부터 차례로 뽑는다.
  켜진 줄이 없으면 지금 고른 줄을 다시 뽑는다. X/Y/Z 를 켜 두면 줄마다 격자가 하나씩 나온다.
  - 줄마다 따로 가진 칸은 인물 수·캐릭터·프롬프트 셋이고, 칸 앞의 파란 번호가 어느 줄의 글인지 알려 준다. 나머지 칸(선행 고정, 작가,
    네거티브 …)과 LoRA·크기·X/Y/Z 같은 설정은 모든 줄이 함께 쓴다. 줄의 차례가 온 때의 것을 쓰므로 도는 중에도 다음 줄부터 바꿀 수 있다.
  - `LLM 답 붙여넣기`: LLM 이 쓴 답을 통째로 읽어 프롬프트마다 한 줄로 넣는다. 복사해 둔 글이 있으면 바로 읽는다. 읽는 모양은 코드 블록
    (앞의 `**1. 제목** (1boy)` 이 이름과 인물 수가 된다), 번호·제목·글머리표를 붙인 글, 빈 줄로 나눈 글이다. 앞뒤의 말과 네거티브
    프롬프트는 넣지 않는다.
  - 도는 중에는 `생성` 이 `뒤에 넣기` 로 바뀐다(Ctrl+Enter 도 같다). 지금 칸에 있는 프롬프트를 맨 뒤에 줄 세운다. 도는 중에 새로 적거나 고친
    줄은 `쓰는 중` 이라서, `뒤에 넣기` 나 줄의 스위치를 누르기 전에는 뽑지 않고 다음 `생성` 때 뽑는다.
  - `건너뛰기` 는 지금 줄만 그만두고 다음 줄로 간다. `정지` 는 다 멈추고, 못 뽑은 줄은 켜진 채로 남아서 `생성` 을 다시 누르면 이어진다.
    다 뽑은 줄(✓)은 꺼져 있어서 다시 뽑지 않는다.
  - 뽑지 못한 줄은 `못 뽑음` 과 이유(마우스를 올리면)를 남기고 다음 줄로 넘어간다. 첫 줄이 시작하지 못하면 거기서 멈추고 이유를 알린다.
  - 목록은 브라우저가 돌린다. 페이지를 닫으면 남은 줄은 뽑지 않고, 줄의 차례가 왔을 때 다른 워크플로가 열려 있어도 거기서 끝난다
    (못 뽑은 줄은 켜진 채로 남는다).
  - 그림에는 그 그림의 프롬프트만 저장된다(갤러리의 Hires·SAM3·업스케일·같은 시드도 같다). 목록은 워크플로 파일에 저장되고 그림에는
    들어가지 않는다.
  - ComfyUI 의 되돌리기(Ctrl+Z)는 글과 설정만 되돌린다. 뽑은 표시와 줄 선 것은 그대로라서, 도는 중에 눌러도 같은 줄을 두 번 뽑지 않는다.
- **크기 줄** (프롬프트 카드 바로 아래): `1MP` 1024x1024, `1.5MP` 1536x1536, `2MP` 2048x2048 을 한 번에 고른다. `3:4`·`2:3` 은 긴 변을 그대로
  두고 짧은 변을 줄이고, `⇅` 는 가로세로를 바꾼다. 이름은 부르는 이름이고 실제 화소 수는 1.0 / 2.4 / 4.2 MP 다. i2i 탭에서는 i2i 의 크기다.
- **장수와 시간**: `생성` 버튼이 누르면 나올 장수를, 목록과 X/Y/Z 창이 걸릴 시간을 미리 말한다. 도는 중에는 남은 시간과 끝나는 시각이 나온다.
  시간은 이 PC 에서 실제로 걸린 시간을 브라우저에 기억해 두고 잰다. 아직 뽑아 본 적 없는 모델 계열은 시간 없이 장수만 나온다.
- **결과 창**: 프롬프트마다 진행 막대가 하나씩 있고, 갤러리는 프롬프트별로 묶인다. X/Y/Z 썸네일에는 번호 대신 칸마다 다른 말(LoRA 이름, 에폭,
  강도)이 붙는다. 갤러리는 120장까지 남는다. 도는 중에 갤러리의 그림을 누르면 그 그림이 크게 보이고, `미리보기` 를 누르거나 다음 그림이
  나오면 지금 그리는 그림으로 돌아간다.
- **접힌 설정**: 모델·샘플링 카드와 X/Y/Z 의 LoRA 줄·`설정도 같이 비교`·옵션은 한 줄로 접혀 지금 값만 보인다. 누르면 펼쳐진다. 총 장수와 오류는
  X/Y/Z 창 맨 위에 나온다.
- 네 창의 높이가 브라우저 창에 맞는다(960~1400). 아래에 있는 엔진 노드는 겹치는 만큼 한 번 내려간다.
- 프롬프트 칸에서 Ctrl+Z 가 다른 것을 누른 뒤에도 이어진다. 전에는 스위치 하나만 눌러도 되돌릴 것이 사라졌다.
- 1.40.0 의 `생성할 때 자동` 스위치는 이름이 `LLM 자동 내리기` 로 바뀌었다.

## 1.40.0 changes

- **모델 내리기 버튼 두 개** (제어판 맨 위, `생성` 왼쪽). MOSS-Image 와 24GB 급 LLM 은 카드 한 장에 같이 못 올라가므로, 왔다 갔다 할 때
  먼저 쓰던 쪽을 VRAM 에서 내린다.
  - `이미지 모델 내리기`: ComfyUI 에 올라온 모델을 모두 내린다. 가중치를 RAM 으로 되돌려 적느라 MOSS 는 4~5초 걸린다
    (`--disable-dynamic-vram` 으로 켠 ComfyUI 는 10초). RAM 에 남아서 다음 그림은 빨리 시작한다: 2048x2048 4스텝 한 장이 처음에는 85초,
    내렸다가 프롬프트를 바꿔 다시 뽑으면 23초(RTX 5090).
  - `LLM 내리기`: 이 PC 의 Ollama 와 Strata 에 올라온 모델을 모두 내린다(1~2초). 답하는 중이면 그 답이 끝난 뒤에 내려간다.
  - `생성할 때 자동` (`LLM 내리기` 옆 스위치, 기본 끔): 켜 두면 생성을 시작하기 전에 LLM 을 먼저 내린다. X/Y/Z, 같은 시드, Hires, SAM3
    도 같다. LLM 이 답하는 중이면 그 답이 끝날 때까지 기다리고, `정지` 로 그만둘 수 있다. 내리지 못하면 이유를 알리고 그대로 생성한다.
    워크플로나 그림이 아니라 ComfyUI 설정(`AIStudio.LlmFirst`)에 저장된다. 그림은 바뀌지 않아서 X/Y/Z 축은 없다.
  - 생성 중에는 첫 버튼이 `끝나면 이미지 모델 내리기` 로 바뀐다. 눌러 두면 X/Y/Z 까지 모두 끝난 뒤 내리고, 다시 누르면 취소된다.
  - 끝나면 결과 쪽에 내린 것과 VRAM 사용량(전 → 후, 다른 프로그램 몫 포함)이 나온다.
  - 내리는 중에 `생성` 을 누르면 다 내린 뒤에 시작한다.
- ComfyUI 쪽은 ComfyUI 의 `/free` 와 같은 길이다. 작업 스레드가 그림과 그림 사이에 내리므로 샘플링 도중에 끼어들지 않는다.
- Ollama 주소는 `OLLAMA_HOST` 를 따르고, 없으면 `127.0.0.1:11434` 다. Strata 는 앱에 등록된 모델의 실행 설정
  (`%LOCALAPPDATA%\Strata\install\strata-*.json`)에서 포트를 읽고, 그 포트가 Strata 라고 답할 때만(`/health`) `POST /unload` 를 보낸다.
  Strata 앱이 켠 모델과 API 키를 건 서버는 1.41.1 부터 내린다.
- VRAM 사용량은 드라이버가 센 값(NVML, `nvidia-smi` 와 같음)이고, `nvidia-ml-py` 가 없으면 빠진다. Windows 에서 CUDA 가 세는 값에는 다른
  프로그램 몫이 빠진다: LLM 까지 31GB 가 차 있을 때 2.9GB 로 나왔다. ComfyUI 도 그 값을 보고 모델을 올리므로 LLM 이 있는 줄 모른다.
  그래서 생성하기 전에 LLM 을 먼저 내린다.
- 경로: `POST /aistudio/studio/unload` `{what: "image" | "llm"}` (`studio_unload.py`).

## 1.39.0 changes

- **MOSS-Image 를 bf16 대신 FP16 으로 계산한다** (`studio_moss_fp16.py`). 모델 카드의 fp32 stream 옆 `FP16 연산` 스위치고, 기본 켬이다.
  X/Y/Z 축은 `[MOSS] FP16 연산`.
  - 더 정확하다. 같은 시드의 1024x1024 한 장을 전부 fp32 로 뽑은 그림과 비교했다(SSIM, 1 이 똑같음): 전 0.954, FP16 0.994.
  - 더 빠르다. RTX 5090, 2048x2048 에서 한 스텝 3.37초 → 3.07초(-9 %). 1024x1024 에서는 약 20 %.
  - 전에 뽑은 그림을 같은 시드로 다시 뽑으면 잔 세부가 달라진다. 똑같이 뽑으려면 끈다.
  - Sage 어텐션을 같이 쓰면 2048x2048 한 스텝이 2.32초(-31 %)다. 그 그림은 SSIM 0.982 로, bf16 으로 PyTorch 어텐션을 쓴 전보다 가깝다.
- **fp32 stream 을 켰을 때만 쓴다.** MOSS 는 블록 사이에 흐르는 값이 FP16 한계 65,504 에 거의 닿아서(2048x2048 에서 64,096) 그냥 FP16 으로
  돌리면 큰 그림이 까맣게 나온다([KBlueLeaf 의 측정](https://huggingface.co/KBlueLeaf/MOSS-Image-FP16-fixed)). stream 을 켜면 그 값은 fp32 로
  흐르고 블록 안의 곱셈만 FP16 이다.
- 레퍼런스(SnapRef)나 구도 제어를 켠 그림은 전처럼 bf16 이다. 그 그림들을 읽는 계산은 stream 밖에서 돈다.
- 가중치도 FP16 으로 읽는다. LoRA 를 bf16 가중치에 합치면 거기서 다시 반올림된다. 양자화 파일(INT8 등)은 전과 같다.
- torch.compile 노드와 같이 쓸 수 있다. FP16 누산을 켜면 ComfyUI 는 블록마다 곱셈 하나를 comfy_kitchen 의 함수로 보내는데, torch.compile 이 그 함수를
  추적하지 못해 생성이 멈췄다(comfy_kitchen 0.2.42). 그 곱셈도 나머지와 같은 길로 돌린다. 그림은 같고 속도 차이는 없었다.
- X/Y/Z 에서 fp32 stream, 레퍼런스, 구도 제어를 끄고 켜면 FP16 도 같이 바뀐다. 그때마다 모델을 다시 읽으므로 그 축을 바깥쪽으로 돌린다.
- 1.39.0 전에 뽑은 MOSS 그림을 `같은 시드` 로 다시 뽑거나 후처리하면 그 그림처럼 bf16 으로 계산한다.
- 노드: `AIStudioMossFP16Loader`. 생성할 때 요청에서 `UNETLoader` 자리에 넣으므로 저장한 워크플로를 고칠 필요가 없다. 로더의 `weight_dtype` 을 직접
  바꿔 둔 워크플로는 그대로 둔다.
- 이미지 정보에 `MOSS precision: fp16` 이 남는다. 없는 MOSS 그림은 bf16 으로 뽑은 것이라 설정을 가져오면 꺼진다.

## 1.38.0 changes

- **프롬프트 자동완성이 한국어를 뜻으로도 찾는다** (`studio_tag_meaning.py`). 전에는 글자가 맞아야 해서 `비에 젖은 옷` 은 결과가 없었다. 이제
  `wet_clothes` 가 나온다. 뜻으로 찾은 줄에는 `뜻` 표시가 붙고, 마우스를 올리면 태그 설명이 나온다.
  - 직접 만든 질문 100개에서 맞는 태그가 5등 안에 나온 비율: 앞의 60개(점수를 맞춘 것) 13% → 98%, 따로 둔 40개 25% → 98%. 한 번에 약 0.05초.
  - 띄어쓰기가 있으면 똑같은 말, 앞이 같은 말 3개, 뜻, 나머지 순서다. 한 낱말이면 앞이 같은 말이 먼저고 빈자리를 뜻으로 채운다. 캐릭터, 작품,
    작가 이름을 다 적었으면 뜻으로 찾지 않는다. 두 글자부터 40자까지, 일반 태그만 찾는다. 영어는 전과 같다.
  - 글자를 더 치는 동안 뜻으로 찾은 줄은 남아 있지만 선택은 풀린다. 새 답이 올 때까지 Tab 과 Enter 는 원래 일을 한다.
- CPU 에서만 돌고(스레드 2개) VRAM 을 쓰지 않는다. 첫 한글을 칠 때 모델을 읽는다(약 1초, RAM 약 400MB).
- **파일은 팩에 들어 있지 않다.** `ComfyUI/models/tag_search` 에 없으면 전처럼 글자로만 찾는다. 만드는 법은 앱 저장소의 `tools/build_tag_search.py` 에
  있다. 태그 설명과 벡터는 [joykst96](https://huggingface.co/datasets/joykst96/danbooru-tags-embeddinggemma-2) 의 것이고
  [mengod-hf](https://huggingface.co/datasets/mengod-hf/danbooru-tags-kr) 의 한글화가 바탕이다(CC BY 4.0). 모델은
  [embeddinggemma-2](https://huggingface.co/onnx-community/embeddinggemma-2-ONNX) 다(Apache 2.0).

## 1.37.0 changes

- **X/Y/Z 의 LoRA 축에서 에폭을 골라 켠다.** 줄마다 그 런의 에폭이 칩으로 나온다. 누르면 켜고 끄고, Shift+클릭은 구간을 켠다. `전부`, `전부 해제`,
  `지금 것만`(다른 LoRA 는 `끝만`) 버튼이 있다. 프롬프트에 있는 에폭보다 앞의 것도 고를 수 있다. 전에는 고른 파일에서 뒤로만 갔다.
- **설정도 같이 비교한다** (`xyz_lora_sets.py`, `web/ai_studio/xyz_lora_sets.js`). 켠 에폭마다 켠 값을 모두 조합해서 돈다.
  - 강도, 거는 때(스텝 구간, 태그의 `st=`), 트리거 있음/없음, 블록(태그의 `blk=`, Anima 만), 그리고 `LoRA 없이도 한 장`.
  - 켠 것이 없는 설정은 프롬프트에 있는 값 그대로다(금색 테). 줄마다 `이 LoRA 만 강도` 를 따로 줄 수 있다.
  - 거는 때는 인페인트에서 듣지 않아서(메인 샘플러를 안 쓴다) 그때는 계획을 거부한다.
- **격자를 표로 그린다**: 에폭이 세로, 설정이 가로다. `가로 ↔ 세로` 로 바꾼다. Y 나 Z 를 같이 쓰면 그 표가 값마다 하나씩 나란히 놓인다. LoRA 축
  앞에 다른 축이 있거나 에폭이나 설정이 하나뿐이면 전처럼 한 줄이다. 만들어질 격자는 패널에 미리 보인다(`/xyz/plan` 의 `lora_table`).
- **큰 격자도 만든다.** 전에는 그림 넓이의 합이 100 MP 를 넘으면 거부했다. 이제 격자 그림만 줄여서 저장하고 개별 그림은 원래 크기로 둔다. 범례까지
  합친 격자는 Pillow 가 여는 한계(약 179 MP)를 넘지 않는다. 줄어드는 정도는 예상 장수 아래에 나온다. 한 번에 256장까지다.
- 전에 저장한 블록(`epoch_mode`, `strength`)은 같은 에폭과 강도가 켜진 채로 열린다. LoRA 창에서 한 런의 에폭을 여럿 체크하면 한 줄로 들어간다.

## 1.36.1 changes

- **X/Y/Z 격자의 긴 범례를 줄인다.** Prompt S/R 값으로 프롬프트를 통째로 넣으면 전문이 범례로 그려져서, 2048x2048 9장짜리 격자의 89 % 가
  글자였다(6144x55527). 이제 범례가 여섯 줄을 넘는 값은 `#2 Prompt S/R: 1boy, solo…` 처럼 번호와 앞부분 세 줄로 줄인다. 번호는 그
  축에서 몇 번째 값인지다.
  - 여섯 줄까지는 전과 똑같이 그린다. 전문은 전처럼 격자 PNG 의 `X Values`, `Y Values`, `Z Values` 에 남는다.

## 1.36.0 changes

- **포즈 카드가 구도 제어 카드가 됐다** (MOSS-Image 전용, 기본 끔). 종류를 고른다.
  - **포즈**: 관절, 손, 얼굴 방향만 따라간다(1.35.0 과 같다). **깊이**: 입체감과 앞뒤를 따라간다. 원근이 센 구도나 겹친 두 사람에 맞다.
    **윤곽선**: 선을 그대로 따라간다. 같은 그림을 다른 그림체로 바꿀 때 맞다. 깊이와 윤곽선은 체형과 옷 모양까지 따라온다.
  - 필요한 LoRA(팩에 들어 있지 않다, 이름으로 찾는다): `moss_image_sft_depth_control_lora.safetensors`
    ([깊이](https://huggingface.co/thedeoxen/MOSS-Image-depth-control-lora)), `moss_image_sft_canny_control_lora.safetensors`
    ([윤곽선](https://huggingface.co/thedeoxen/MOSS-Image-canny-control-lora)). 사진에서 뽑는 노드는 comfyui_controlnet_aux 의 것이다. 깊이는
    [Depth Anything V2 Large](https://huggingface.co/depth-anything/Depth-Anything-V2-Large)(약 1.3GB, CC BY-NC 4.0 비상업용)를 쓴다. 윤곽선은 모델이 필요 없다.
  - 이미 뽑아 둔 깊이 그림(가까울수록 흰 흑백)이나 윤곽선 그림(검은 바탕에 흰 선)도 그대로 쓸 수 있다. 종류에 안 맞는 그림이면 생성을 멈추고 알린다.
  - 전체 보이게에서 남는 자리: 포즈와 윤곽선은 검게 비우고, 깊이는 가장자리 값을 이어서 채운다(검정은 "아주 먼 벽" 이 된다).
  - 윤곽선은 문턱값 두 개로 선의 양을 정한다. 생성 크기에서 바로 뽑으므로 선이 흐려지지 않는다.
- **거는 구간**: 구도 LoRA 와 구도 그림을 앞쪽 몇 % 의 스텝에만 건다(5~100, 기본 100 = 끝까지). 그 뒤 스텝은 LoRA 도 그림도 없이 프롬프트로
  그린다. 노이즈와 스케줄은 하나로 이어진다. 원본과 너무 같게 나오거나 깊이에서 그림이 어두울 때 줄여 본다. 구간 경계에서 모델 가중치를 한 번 더 합친다.
  - LoRA 스텝 구간, Base 먼저와 같이 된다. 중간에서 자를 수 없는 샘플러(Restart 등)는 멈추고 알린다. 마스크가 있는 latent 는 나누지 않고 끝까지 건다.
  - Spectrum 은 구간이 바뀔 때 새로 시작하므로 덜 빨라진다.
- X/Y/Z 축: `[MOSS] 구도 종류`, `[MOSS] 구도 거는 구간 %` 가 새로 생겼다. 1.35.0 의 `포즈` 축들은 `구도 제어`, `구도 세기`, `구도 포즈: 손`, `구도 포즈: 얼굴` 로
  이름만 바뀌었다. 저장 정보는 그대로 `MOSS pose` 다.
- **배치 박스 카드의 JSON** ("JSON 열기"). 카드가 보내는 MOSS 레이아웃 JSON 을 보여 준다. 한 줄로 복사하거나 `.json` 으로 저장한다(저장은 크기가
  적힌 공식 초안 형식).
  - 다른 빌더, 노드, 챗봇이 만든 JSON 을 붙여 넣거나 파일로 열어 "카드에 넣기" 를 누르면 박스가 된다. 모델용 형식(`abs_centralized`, `yxyx`)과 초안
    형식(`abs`, `xyxy`)을 둘 다 읽고, `layout_json` 으로 감싼 작업 파일과 앞뒤에 다른 말이 붙은 답도 읽는다. 프롬프트와 크기는 고른 때만 바꾼다.
    "넣기 전으로" 로 되돌린다.
  - 카드에 자리가 없는 것(모르는 항목, 색 이름, 그림 밖의 박스)은 무엇을 뺐는지 알린다. 박스의 `tags` 는 설명 뒤에 붙인다.
  - 그림 전체 줄: 구성(`summary.canvas`: 한 장면, 여러 칸, 콜라주), 매체·장르(`summary.meta`), 전체 색(`summary.palette`). 비우면 보내지 않고, 전과 같은
    JSON 이 나간다. 박스는 50개까지로 늘었다.

## 1.35.0 changes

- **포즈 카드** (스튜디오 확장기능 묶음, MOSS-Image 전용, 기본 끔). 그림 속 인물의 자세를 따라 그린다. 넣은 그림에서 DWPose 로 뼈대를 뽑고,
  포즈 LoRA 가 그 뼈대를 따른다. 검은 바탕의 OpenPose·DWPose 뼈대 그림은 그대로 쓸 수 있다.
  - 필요한 것(팩에 들어 있지 않다): [thedeoxen/MOSS-Image-pose-control-lora](https://huggingface.co/thedeoxen/MOSS-Image-pose-control-lora) 의
    `moss_image_sft_pose_control_lora.safetensors` 를 LoRA 폴더에(하위 폴더도 된다, 이름으로 찾는다). 사진에서 뽑으려면
    [comfyui_controlnet_aux](https://github.com/Fannovel16/comfyui_controlnet_aux). 이 노드가 처음 쓸 때 DWPose 모델 약 350MB 를 받는다.
  - 뼈대는 생성 크기의 검은 화면에 맞춰 넣는다: 전체 보이게(비율이 다르면 여백) 또는 꽉 채우기(가장자리 자름). 손과 얼굴은 따로 끌 수 있다.
    "뼈대 보기" 는 모델 없이 뼈대만 뽑아 보여 준다. "갤러리 그림 쓰기" 는 갤러리에서 고른 그림을 넣는다.
  - 메인 샘플러에만 건다. Hires, SAM3, 디테일러는 포즈 LoRA 와 뼈대 없이 돈다. 인페인트에서는 듣지 않고, 켜져 있으면 알린다.
  - 배치 박스, 프롬프트 편집, NegPiP, fp32 stream, 레이어 스킵, Spectrum 과 같이 된다. MOSS 레퍼런스(SnapRef)와는 같이 못 쓴다: SnapRef
    Moss 가 다른 참고 그림이 있으면 멈추기 때문이고, 둘 다 켜면 생성하지 않고 알린다.
  - LoRA 는 MOSS-Image-SFT 로 학습됐다. 이름에 sft 가 없는 체크포인트면 카드가 알린다. 권장은 세기 1, 굳어 보이면 0.7 쪽, 30스텝, CFG 4.
  - 저장 정보 `MOSS pose`. 설정 가져오기가 되돌린다. X/Y/Z 축: `[MOSS] 포즈`, `포즈: 손`, `포즈: 얼굴`, `포즈 세기`.
  - 노드: `AIStudioPoseSkeleton`, `AIStudioMossPose`. 생성할 때 요청에 끼워 넣으므로 저장된 워크플로를 고칠 필요는 없다.

## 1.34.0 changes

- **배치 박스 카드** (스튜디오 확장기능 묶음, MOSS-Image 전용, 기본 끔). 그림 위에 박스를 그려서 인물, 물체, 글자의 자리를 정한다.
  MOSS-Image 의 레이아웃 프롬프트(OpenMOSS USERGUIDE 의 "Layout Prompts (Experimental)")를 쓰므로 모델, LoRA, 외부 노드가 더 필요 없다.
  - 프롬프트에는 장면 전체를, 박스에는 그 자리에 올 것을 적는다. 글자 박스는 그림에 쓸 글자를 따로 적는다. 박스는 20개까지고, 번호가
    클수록 앞에 있다. 설명(글자 박스는 글자)이 없는 박스는 점선으로 보이고 빼고 생성한다.
  - 자리는 그림에 대한 비율로 저장한다. 크기를 바꾸면 박스가 따라가고, Hires 는 커진 크기로 좌표를 다시 계산해서 인코딩한다.
    자체 프롬프트를 쓰는 Hires 는 그 프롬프트만 쓴다.
  - SAM3 디테일러, Refine, 타일, 인페인트 "마스크만" 은 잘라 낸 부분만 보므로 박스 없이 프롬프트만 받는다.
  - 와일드카드, 프롬프트 편집(`[a:b:0.5]`), Prompt S/R 이 같이 된다. 박스 설명의 `<lora:...>` 는 듣지 않고, 있으면 알린다.
  - 저장 정보 `MOSS layout`. 설정 가져오기가 되돌린다. X/Y/Z 축 `[MOSS] 배치 박스` 로 켠 것과 끈 것을 비교한다.
  - 공식 문서가 실험 기능이라고 적은 것이라 자리가 어긋날 수 있다. 일반 캡션으로 배운 LoRA 는 이 형식에서 약해질 수 있다.
  - 노드: `AIStudioPromptEncode` 의 숨은 선택 입력 `layout`(비면 전과 같다). 저장된 워크플로를 고칠 필요는 없다.

## 1.33.0 changes

- **MOSS Spectrum 스위치** (스튜디오 모델 · 샘플링 카드의 "Spectrum" 줄, MOSS 를 골랐을 때만 보임, 기본 끔). 앞쪽 6스텝과 마지막
  3스텝은 늘 계산하고, 그 사이 스텝 일부를 앞 스텝들로 예측한다. 터보 LoRA 와 달리 모델과 스텝 수는 그대로다. 구도는 거의 같고
  디테일은 다시 그려진다.
  - 강도: 세밀하게(0.25, 기본), 보통(0.5), 빠르게(1). 줄에 "50스텝 중 22 계산" 처럼 실제로 계산하는 스텝 수가 나온다.
  - 전에는 `moss-image` 로더의 모델에서만 됐다. 이제 스튜디오가 쓰는 ComfyUI 기본 로더(`UNETLoader`)의 MOSS 에서도 된다
    (`ForgeNeoMossSpectrum` 도 같다). 출력부와 특징의 정의는 ComfyUI-Spectrum-KSampler 2.13.7 의 `model_patch_moss.py`(MIT)를
    따르고, ComfyUI 함수는 복사하지 않고 부른다. 특징은 훅이 아니라 `patches_replace` 로 받아서 torch.compile 과 같이 쓸 수 있다.
  - fp32 stream, 레이어 스킵, 표준 SLG, MOSS 레퍼런스와 같이 쓸 수 있다. 켜 두면 Hires 등 뒤 패스에도 걸린다.
  - 예측에 쓸 특징을 VRAM 에 둔다: 1536x2048, 50스텝, 세밀하게에서 약 3.3GB. fp32 stream 의 특징은 bf16 으로 줄여서 담고, 자리가
    모자라면 첫 스텝 뒤에 ComfyUI 에 비워 달라고 한다(글자 인코더가 RAM 으로 내려간다).
  - 저장 정보 `MOSS Spectrum: 0.25`. 설정 가져오기가 되돌린다.
  - 노드: `AIStudioMossStream` 뒤쪽 선택 입력 `spectrum`, `spectrum_flex`.
- **켜고 끄는 것은 모두 X/Y/Z 로 비교한다** (`xyz_switches.py`, 축 목록의 "켜기 / 끄기" 묶음 35개): 프롬프트 칸 7개와 네거티브, NegPiP,
  MOSS fp32 stream, 레퍼런스(인원 태그, SnapRef 가이던스), 카메라(가중치, LoRA), Routed, LoRA Mix 의 자동 묶기와 스텝 구간, Hires,
  업스케일, SAM3 세부 스위치, Forge처럼과 그 네 항목. MOSS 묶음에는 `[MOSS] Spectrum 켜기`, `[MOSS] Spectrum 강도` 가 생겼다.
  - 프롬프트 칸, 네거티브, 카메라, 레퍼런스, Routed 는 프롬프트의 글을 바꾸므로 켠 칸과 끈 칸의 프롬프트를 따로 만든다. 그 축과 Prompt S/R
    을 같이 쓰면 찾을 글이 없는 칸은 그대로 둔다.
  - 모든 칸이 같은 그림이 될 축(다른 계열의 스위치, 빈 프롬프트 칸, i2i 의 Hires 등)은 이유를 말하고 멈춘다.
  - 축이 켠 기능에 필요한 파일이나 그림이 없으면 하나도 넣기 전에 알린다.
  - 뺀 것: SAM3 의 VRAM 비우기, RAM 에 남기기, 마스크 저장, 오버레이로 보기(그림이 같다).

## 1.32.1 changes

- **torch.compile 과 MOSS 레퍼런스를 같이 쓸 때의 오류**: 그래프에 `TorchCompileModelAdvanced`(KJNodes)나 앱의 torch.compile 이 있으면
  SnapRef Moss 가 컴파일된 블록을 고치려다 `Module [OptimizedModule] is missing the required "forward" function` 으로 멈췄고, 그 뒤엔
  레퍼런스를 꺼도 `RecursionError` 가 나서 ComfyUI 를 다시 켜야 했다. 이제 레퍼런스를 쓰는 실행만 컴파일하지 않은 블록으로 돈다
  (`studio_moss_reference.guard_moss_read`). 컴파일로 빨라지는 만큼은 그 실행에서 빠지고, 레퍼런스가 없는 실행은 그대로 컴파일해서 돈다.
- `AIStudioMossReferenceStream` 이 두 가지를 다 맡는다. 앱의 MOSS 그래프는 레퍼런스가 있으면 FP32 Stream 과 상관없이 이 노드를 넣는다.

## 1.32.0 changes

- **MOSS 레퍼런스** (스튜디오 확장기능 묶음의 레퍼런스 카드). 지금까지 MOSS 에서는 카드가 잠겨 있었다. ArcAnima 의
  [SnapRef Moss](https://github.com/ArcAnima/SnapRef) 노드(`custom_nodes/snapref_moss`, 4.0 이상)와
  `models/snapref_moss` 의 가중치를 쓴다. 노드와 가중치는 팩에 들어 있지 않다.
  - 그림 칸은 Anima 와 같이 쓴다: 같은 캐릭터 최대 3장, 2인이면 한 사람에 한 장, 그림체 최대 3장(Mix 는 2장, 2인 Mix 는 1장).
  - 모드: 캐릭터만(기본), 캐릭터+그림체, 그림체만, Mix. 모드 이름을 항상 노드에 적어 보낸다. 노드의 `Auto` 는 v4 파일을
    그림체로 읽어서 인물이 사라진다.
  - 세기·비중·충실도·그림체 비율은 Anima 와 따로 저장하고 눈금도 다르다(직선, 1 = 학습값). 그림이 한 장이면 비중 칸은 없고
    세기만 듣는다. 파일을 고르지 않으면 목록 맨 앞(가장 새 버전, FP8 보다 원본 먼저)을 쓴다.
  - 배경: 자동은 캐릭터 그림에서 인물만 읽는다. 투명 PNG 는 투명한 곳을 뺀다. 그 밖의 그림은 SnapRef Moss 가 isnetis 로 배경을
    빼는데, 모델 파일(약 170MB)이 없으면 처음 쓸 때 Hugging Face 에서 받는다. `그대로` 면 받지 않고 배경까지 읽는다.
  - 2인은 Anima 처럼 인원 태그와 각자의 설명을 프롬프트 앞에 넣는다. 좌우 위치는 고정되지 않는다.
  - fp32 stream 과 같이 쓸 수 있다. SnapRef Moss 만 이어 붙이면 stream 의 fp32 잠재와 bf16 어텐션이 부딪혀
    `Expected query, key, and value to have the same dtype` 로 멈춘다. `studio_moss_reference.guard_moss_read` 가
    SnapRef Moss 의 계산만 모델의 dtype 으로 돌리고 stream 은 fp32 그대로 둔다. 노드 원본은 고치지 않는다.
  - 앱의 MOSS 레퍼런스 생성도 두 노드를 바로 이어서 같은 오류로 멈췄다. 새 노드 `AIStudioMossReferenceStream` 을 SnapRef Moss
    뒤에 넣어 고쳤다(FP32 Stream 과 레퍼런스를 같이 쓸 때만). 직접 만든 워크플로에도 쓸 수 있다.
  - 레이어 스킵과 표준 SLG 도 같이 쓸 수 있다.
  - 노드: `AIStudioAnimaReference` 의 `method` 에 `snapref_moss`, 뒤쪽 선택 입력에 `mask_1`~`mask_3`, `background`,
    `style_share` 가 붙었다. 그래프의 같은 노드를 쓰므로 전에 열어 둔 워크플로에서도 된다(투명도 연결은 실행할 때 넣는다).
  - 그림체나 2인에 필요한 부분이 없는 파일(v1 등), 모드가 없는 옛 노드, 비중이 모두 0 인 경우는 한국어로 알리고 멈춘다.

## 1.31.0 changes

- **MOSS 레이어 스킵: 22 / 24 / 26 고르기, 표준 SLG** (스튜디오 모델 · 샘플링 카드의 새 "레이어 스킵" 줄, MOSS 를 골랐을 때만 보임).
  기본값은 전과 같은 네거티브 스킵 22 라서 손대지 않으면 그림이 바뀌지 않는다.
  - 22, 24, 26 버튼은 아무 조합이나 된다. 켜진 버튼이 실제로 빠지는 블록이고, 마지막 하나를 끄면 레이어 스킵이 꺼진다. 이 버튼이
    스위치를 겸하므로 스텝 줄에 있던 `스킵 22`(1.20.0)는 없앴다. 저장한 켬/끔은 그대로 읽는다.
  - 방식은 둘 중 하나다. OpenMOSS 안내서가 두 방식을 따로 적고, 네거티브 스킵과 22번을 권한다.
    - **네거티브 스킵**(기본): 네거티브 패스에서만 블록을 뺀다. 시간이 늘지 않는다.
    - **표준 SLG**: 네거티브는 블록을 다 돌리고, 블록을 뺀 포지티브를 한 번 더 돌려 `(포지티브 - 블록 뺀 포지티브) × 세기` 를 CFG 결과에
      더한다. 기본은 안내서의 세기 3, 구간 0.01~1.0. 구간 안의 스텝은 모델을 세 번 돌려 약 1.5배 걸린다. CFG 1 에서도 작동한다.
      안내서는 표준 SLG 의 블록 번호를 적지 않아서, 네거티브 스킵과 같은 블록 선택을 쓴다.
  - X/Y/Z 축 세 개(MOSS 전용, 다른 모델에서는 격자를 만들지 않고 이유를 말한다):
    - `[MOSS] 레이어 스킵`: `끔, 22, 24, 26, 22+24, 22+26, 24+26, 22+24+26` 중에서 고른다. 방식과 세기는 패널 값을 쓴다.
    - `[MOSS] 스킵 방식`: `네거티브 스킵, 표준 SLG`. 레이어 스킵이 꺼져 있어도 켜고 그린다(레이어 스킵 축의 `끔` 칸은 그대로 끔).
    - `[MOSS] SLG 세기`: 숫자. 그 칸은 표준 SLG 로 그린다(스킵 방식 축을 같이 쓰면 그 축을 따른다).
  - 노드: `AIStudioMossStream` 에 선택 입력 `skip_layers`("22"), `slg_mode`(uncond), `slg_scale`, `slg_start`, `slg_end` 가 뒤에
    붙었다. 다섯 입력은 `layer_skip` 이 켜져 있어야 작동한다(노드 기본값은 끔, 스튜디오 패널은 스위치대로 써 넣는다). 저장한
    워크플로는 그대로 열리고 전과 같이 돈다. 모델에 없는 블록 번호는 오류로 멈춘다.
  - 표준 SLG 는 코어 `SkipLayerGuidanceDiT(single_layers=..., rescaling_scale=0)` 와 같은 결과다. 구간은 샘플링할 때의 Shift 로
    계산한다(스튜디오 그래프에서 이 노드가 Shift 노드보다 앞에 있어서). 코어 코드는 복사하지 않았다.
  - MOSS Spectrum: 표준 SLG 의 추가 패스를 따로 예측한다. 포지티브와 같은 표시를 달고 들어오므로, 구분하지 않으면 예측 스텝에서
    세기가 0 이 된다. 코어 `SkipLayerGuidanceDiT` 를 직접 연결한 그래프에는 이 표시가 없다.
  - 저장 정보: 네거티브 스킵은 `MOSS layer skip: 22`(여럿이면 `"22, 24"`), 표준 SLG 는 `MOSS SLG layers`, `MOSS SLG scale`,
    `MOSS SLG range`. 설정 가져오기가 되돌린다.

## 1.30.1 changes

- 스튜디오에서 MOSS **fp32 stream**(`AIStudioMossStream`)과 SageAttention(`--use-sage-attention`)·Flash 를 같이 쓸 때 콘솔에 반복되던
  `Error running sage attention: Input tensors must be in dtype of torch.float16 or torch.bfloat16` 줄이 나오지 않는다
  (50스텝 한 장에 200줄이었다). 스트림은 텍스트 임베더의 블록 두 개를 fp32 로 돌리는데 Sage·Flash 는 fp32 를 받지
  않아서, ComfyUI 가 오류를 적고 그 블록만 PyTorch 어텐션으로 다시 계산했다. 이제 `AIStudioMossStream` 이 그 두 블록을
  처음부터 PyTorch 로 보낸다. 계산하는 함수가 같아 그림은 그대로이고, 이미지 블록은 원래 어텐션을 쓴다.
  - 스튜디오의 어텐션 칸에서 Sage·Flash 를 고른 경우(`AIStudioAttention`)와 NegPiP 를 켠 경우도 같다.
  - ComfyUI 를 다른 어텐션(PyTorch, Comfy Kitchen 등)으로 켰으면 아무것도 바꾸지 않는다.
  - ComfyUI-MOSS-Toolkit 의 `MOSSStreamFP32` 를 바로 쓰는 그래프(앱의 MOSS 워크플로 포함)는 그대로라 Sage 로 켜면 줄이
    남는다. 그림에는 영향이 없다.

## 1.30.0 changes

- **LoRA 스텝 구간** (스튜디오 LoRA Mix 카드의 "스텝 구간 (순차 적용)" 옵션, 기본 끔). LoRA마다 메인 샘플러 스텝의
  구간(시작~끝 %)을 정해, 한 번의 샘플링 안에서 LoRA를 순서대로 넣고 뺀다. 앞쪽은 구도·형태, 뒤쪽은 질감·디테일에
  듣는다. 프리셋은 전 구간(0~100), 앞쪽 · 형태(0~40), 중간(30~70), 뒤쪽 · 질감(60~100), 직접 입력. 카드는 구간 띠와
  구간별 실제 세기를 미리 보여 준다. 끝이 시작보다 크지 않은 구간은 빨갛게 표시되고 그 LoRA는 적용되지 않는다.
  - 태그로는 `<lora:이름:세기:st=0-40>`. 프롬프트에 직접 적어도 되고, mix 그룹 밖의 LoRA에도 쓸 수 있다.
    잘못 적은 `st=` 는 그 태그를 짚어 거절한다.
  - 경계 스텝은 `floor(스텝 × % / 100 + 0.5)`. 구간 a~b 의 LoRA는 그 사이 스텝에서만 켜진다 (32스텝의 0~40 = 1~13스텝).
    스텝이 적어 한 스텝도 못 받는 구간은 카드에 "스텝 없음"으로 나온다.
  - mix 그룹의 상한(L2/L1, fit)은 구간마다 그 구간에 켜진 LoRA끼리 다시 계산한다. ||ΔW|| 크기 맞춤과 프롬프트 강조는
    전체 기준으로 한 번만 계산한다. 그래서 다른 LoRA가 빠져도 남은 LoRA의 세기는 상한이 움직일 때만 바뀐다.
  - LoRA의 텍스트 인코더 쪽은 구간과 상관없이 전체 세기로 한 번만 들어간다 (프롬프트는 한 번만 인코딩한다).
  - Hires·SAM3·후처리·인페인트 패스는 끝(100 %)까지 가는 LoRA 구성으로 샘플링한다. LoRA 제어 노드가 없는 예전
    그래프에서는 메인 샘플러만 구간을 따르고 뒤 패스는 모든 LoRA를 쓴다.
  - LoRA 카드의 Base 먼저 % 와 겹치면 Base 먼저가 우선한다 (그 스텝은 LoRA 없이 돈다).
  - 구간이 바뀔 때마다 ComfyUI가 LoRA를 다시 합치므로 경계 하나에 몇 초씩 더 걸리고, 다단계 샘플러(DPM++ 2M 등)는
    경계에서 이전 스텝 기록 없이 다시 시작한다. SPEED·Spectrum, 그리고 구간을 자를 수 없는 샘플러와는 같이 쓸 수
    없다(실행 전에 거절). 요청한 스텝 수와 다른 수의 스텝을 만드는 스케줄러(일부 스텝 수의 `ddim_uniform` 등)도
    경계가 어긋나므로 실행 전에 거절한다. 마스크가 있는 잠재(인페인트)는 자르지 않고 끝 구성 그대로 샘플링한다.
    구간이 달라도 LoRA 구성이 같은 이웃 구간(세기 0, 없는 파일 등)은 자르지 않고 이어서 돈다.
  - Routed LoRA 파일의 `st=` 는 무시한다(경고). mix 그룹에 든 routed 파일은 구간별 상한 계산에서 크기는 세되,
    세기는 전체 기준 값 그대로 끝까지 간다 (다른 LoRA가 빠진 구간에서도 올라가지 않는다; 상한을 넘지는 않는다).
  - 동작: `AIStudioLoraStack` 이 모든 LoRA를 전체 세기로 올리면서 구간 계획을
    `model_options["ai_studio_lora_steps"]` 에 남기고, `AIStudioLoraControl` (DoRA 묶음·교차 어텐션 제외 뒤) 이 구간별
    패치 목록을 만들어 MODEL 은 끝 구간 구성으로 내보낸다. `ForgeNeoKSamplerCNS` 는 구간마다 ComfyUI 샘플링을 한 번씩
    돌리되 시그마 전체를 주고 샘플러 함수만 자른다(Base 먼저와 같은 방식: 노이즈 샘플러·스텝 오프셋·미리보기는 한 번의
    실행처럼 이어진다). `AIStudioLoraStack` 을 두 개 이어도 앞 스택의 구간이 유지되고 (둘 다 `AIStudioLoraControl` 앞에
    있을 때. 그 노드 뒤에 구간이 있는 스택을 또 두면 거절한다), 스택 뒤의
    `AIStudioRoutedLora` 가 패치를 목록 앞에 넣어도 구간이 따라간다. 스택 뒤에서 LoRA 패치 목록이 줄어들었으면 구간을
    적용하지 않고 오류로 알린다 (다른 노드가 목록 앞에 끼워 넣은 항목까지는 알아채지 못한다).
  - PNG 정보의 "LoRA mix" 에 `steps 0-40% a 0.5+b 0.4 | 40-100% a 0.5` 형태로 구간별 세기가 남는다.
- **모듈 인식 블록 역할** (LoRA Mix 카드의 블록 역할 목록에 ★ 표시; 2026-12-20 설치본에 먼저 들어가 있던 수정을
  저장소로 옮김). `frame_attn` 골격·얼굴(초중반 Attn), `skin_mlp` 반실사 피부(중후반 MLP), `hatch_late` 사선 해칭
  (47 % 후반 + Attn), `hatch_attn` 사선 해칭(고정 Attn). 블록 번호뿐 아니라 블록 안의 self-attention / MLP /
  cross-attention 을 다른 비율로 싣는다 (`lora_block_roles.module_role_ratio`, 28/40/52 블록 배치에 맞춰 보간).
  - `hatch_late` 는 그 LoRA를 메인 샘플러의 앞 47 % 스텝에서 뺀다 (스택이 그 LoRA를 맨 뒤에 올리고 Base 먼저와 같은
    분리를 그 LoRA의 패치에만 건다). LoRA 카드의 Base 먼저 % 가 켜져 있으면 그쪽이 우선한다 (그 LoRA도 Base 먼저 %
    에서 들어온다). Base 먼저와 같은 제약을 받는다: SPEED·Spectrum, 자를 수 없는 샘플러와는 같이 못 쓰고(역할 이름으로
    거절), 마스크가 있는 잠재는 나누지 않는다. `hatch_late` LoRA는 한 LoRA 스택에 모아야 한다(두 스택에 나누면 거절).
  - `hatch_late` 와 스텝 구간(`st=`)은 한 MODEL 에서 같이 쓸 수 없다: 스택이 아무것도 올리기 전에 거절하고, 카드와
    X/Y/Z 도 미리 알린다 (세기 0 이거나 파일이 없는 태그는 세지 않는다). 같은 블록 비율을 구간으로 쓰려면 `hatch_attn` 역할에 `st=47-100` 을 준다 (경계 스텝 계산은
    같고, mix 상한만 구간별로 계산된다).
- X/Y/Z 축 **[LoRA Mix] 스텝 구간**: 칸마다 구간을 바꿔 비교한다. `all`, `묵밥=0-40`, `묵밥=0-40+illus=60-100`,
  `#3=60-100`, 순서대로 `0-100:0-100:0-40`. 적지 않은 LoRA는 카드의 구간 그대로다. 다른 LoRA Mix 축과 같이 써도
  구간이 있는 LoRA의 비중·블록이 칸마다 맞게 바뀐다. (앱의 X/Y/Z 에는 아직 없다.)

## 1.29.0 changes

- Anima 레퍼런스에서 [SnapRef V3](https://github.com/ArcAnima/SnapRef)를 지원한다.
  공식 노드와 [가중치](https://huggingface.co/0ppxnhximxr/snapref-v3)는 별도 설치한다.
  파일 선택을 비워 두면 V3 원본을 우선 사용한다. 기존 V2를 선택한 워크플로는 2인 그림을 이전처럼 붙인다.
- V3에서 **2인**은 인물별 사진을 한 장씩 따로 읽는다. 프롬프트에는 인원 태그와 장면을 적는다.
  사진이 한 장이면 다른 인물은 글로 설명한다. 좌우 배치는 고정되지 않는다.
- **그림체만**은 캐릭터 설정을 보관하고 그림체 그림만 사용한다. **Mix**는 캐릭터와 별도 그림체를 함께 읽는다.
  팩의 세 입력에는 캐릭터 한 장과 그림체 최대 두 장, 또는 캐릭터 두 장과 그림체 한 장을 넣는다.
  Mix에서는 캐릭터 세기와 그림체 세기, 충실도를 조절한다.

## 1.28.0 changes

- 스튜디오 패널 확장기능 묶음의 카메라 카드 바로 아래에 **Routed LoRA** 카드를 더했다(`routed_view.js`). 기본은 꺼짐이라
  이전 패널·워크플로는 그대로 돈다. routed 파일을 여러 개 넣고(최대 8), 파일마다 켜기·세기·작가 줄(켜기·세기)·고급(공통
  자동/수동)을, 카드에서 넘치면 자동으로 줄이기(상한 0.1~2, 기본 1)/쓴 그대로를 고른다. 프롬프트에 트리거를 적지 않아도 된다.
  - 계산(`studio_routed.py` ↔ `routed_plan.js`, golden `routed_plan`·`routed_normalize`·`effective_prompt` 로 숫자까지 묶음):
    작가 세기는 `routed_lokr_weights.resolve_weights` 규칙(파일 안 L2 ≤ 상한, 공통 자동 = min(1, 작가 합)), 파일끼리는
    (세기 × 공통 배율) L2 합이 상한을 넘으면 비율대로 상한까지 줄인다(상한 1 이면 고정 1 이던 때와 같은 수). append 파일은 부모 칸을 대신하고(부모 작가 설정은 트리거로
    옮김), 같은 부모의 형제 append 파일은 뒤 파일 공통 0(근사 안내). 두 쪽 모두 `x * x` 와 왼쪽부터 더하기만 써서
    파이썬 3.11·3.13 과 JS 가 같은 수를 낸다.
  - 카드는 최종 계수를 `<lora:파일:S:rc=1:sh=a:mf=m:eK=c…>` 태그로 싣고, `AIStudioLoraStack` 은 다시 계산하지 않고
    `routed_lokr_nodes.apply_card` 로 그대로 적용한다. 카드에 켠 런(에폭 무관)과 그 부모 런의 LoRA 줄·직접 쓴 태그는
    실행 프롬프트에서 빠진다(줄은 그대로라 카드를 끄면 이전 동작). `rc` 없는 태그는 1.23.1 규칙 그대로.
  - 묶은 파일(`strip_trigger: false`)의 켠 작가 트리거는 실행 프롬프트 맨 앞에 넣고 다른 파일이 지우지 않는다.
  - 파일 정보 라우트 `/loras/routed`(헤더만: 트리거·라벨·`strip_trigger`·부모 런), LoRA 창의 routed 파일은
    "작가 칸에 넣기" 대신 "Routed 카드에 넣기". PNG 기록에 `Routed` 키, 다시 뽑기·X/Y/Z 칸은 카드 끔(태그가 이미 프롬프트에 있음).
  - X/Y/Z 축 **[Routed] 작가**(`xyz_routed.py`): 값 하나가 한 칸, `ena` · `ena+oro9` · `ena:0.5` · `없음` 처럼 켤 작가와 세기를
    적는다(라벨이나 트리거, 대소문자 무시; 세기를 안 적으면 카드의 세기, 카드에서 꺼져 있던 작가는 1; 적지 않은 작가는 끔).
    그 칸의 작가가 없는 파일은 그 칸에서 꺼서 다른 파일의 공통이 섞이지 않는다(`없음` 은 모든 파일을 공통만으로). 부모와
    append 파일을 같이 켜면 부모 작가는 append 파일에서, 같은 부모의 형제 append 는 카드 순서상 앞 파일에서 찾는다.
    이 축이 있으면 칸들은 카드를 켠 채 칸마다 작가만 바꿔 돌고(상한·공통·크기는 카드가 칸마다 다시 계산; 다른 축은 카드
    태그 없는 프롬프트를 본다), 없으면 이전처럼 카드 태그를 한 번 굽는다. 카드가 꺼졌거나, 켠 파일에 없는 작가, 서로 무관한 두
    파일에 있는 작가, 두 축에 쓴 경우, LoRA 축으로 카드의 파일을 바꾸려는 경우는 계획을 거부한다.
- routed 파일이 `strip_trigger: false` 이면(학습기 `tools/routed_lokr_pack.py` 로 따로 구운 LoRA 들을 묶은 파일 —
  각 LoRA 는 캡션에 트리거를 넣고 학습됐다) 트리거를 지우지 않는다: 포지티브(이전부터)뿐 아니라 이제 네거티브와
  하이레스 덮어쓰기·SAM3 프롬프트에서도 그대로 둔다(`_SEEN_TRIGGERS` 에 넣지 않음). `strip_trigger: true`(학습기로
  학습한 routed 파일 전부)는 이전과 같다.
- routed 로더의 DoRA 크기 하한(1.25.0 의 `MIN_MAGNITUDE = 1e-6`)을 없앴다. 학습기(`_rebuild_routed_lokr`)·LyCORIS 는
  하한이 없고, DoRA 학습은 adaLN modulation 행의 크기를 실제로 음수로 남긴다(그 행은 부호가 뒤집힌 채 학습됨).
  하한은 그 행들을 거의 0 으로 바꿔, 7작가 routed e10 이 학습과 전체 0.2~0.34%·최악 층 6~10% 어긋났다. 이제 트리거
  하나는 학습기 식과 1e-10 수준으로 같다. NaN/Inf 크기는 망가진 파일로 보고 거부한다(`module_plan`). 학습된 크기가
  모두 양수여도 `shared_mode=manual` 에서 `shared_strength` 를 1 보다 크게 또는 트리거 합보다 작게 주면 크기가
  외삽돼 음수가 될 수 있다(그 행은 뒤집힘, 학습기 export 의 외삽과 같은 규칙).

## 1.27.0 changes

- 스튜디오 패널 확장기능 묶음의 레퍼런스 카드 바로 아래에 **카메라** 카드를 더했다(`camera_view.js`, 입체 위젯
  `camera_widget.js`). 한 장마다 원하는 각도를 정확히 잡는 용도다. 기본은 꺼짐이라 이전 패널·워크플로는 그대로 돈다.
  - 위젯: 바닥 원 위의 캐릭터와 카메라. 캐릭터의 **정면**이 바닥의 큰 화살표("정면")·얼굴(눈·코)·가슴 표시로 보이고, 보는
    방향에서 등이 보이면 얼굴 대신 뒤통수 색이 된다. 왼쪽 드래그 = 방위·높이, 휠 = 거리, Shift+휠 = 롤, 오른쪽 드래그 = 보는
    방향만(저장 안 함), "시점 초기화". 포인터·휠은 ComfyUI 캔버스로 새지 않는다.
  - 프리셋 8개(정면·왼쪽·오른쪽·뒤·위에서·아래에서·클로즈업·전신), X 방위·Y 높이·Z 거리·롤 슬라이더와 숫자 칸(-1..1),
    접힌 "가중치"(방위·높이·거리 0.1..10, "가중치 없이" = 괄호 없이 태그만), 넣는 곳 앞/뒤, 태그 미리보기와 실제 프롬프트 한 줄.
- 태그(`studio_camera.py` ↔ `camera_plan.js`, golden `camera_tags`·`camera_normalize` 로 글자까지 묶음): bsk Anima 카메라 LoRA
  (`anima_npu_lora_bsk_co-00001160`, 권장 강도 0.8)가 학습한 형식 `(from front:4.04), (high angle:1.50), (from above:1.50),`
  에 맞춰 규칙을 새로 썼다(AGPL 카메라 노드 코드는 가져오지 않음). 방위는 앞·뒤·왼쪽·오른쪽 비율로 가중치를 나누고(정수리·발밑
  가까이선 줄임), 높이·거리는 구간 단어, |롤| ≥ 0.15 면 `dutch angle`. 0.2 아래 가중치는 뺀다. 프롬프트에 이미 있는 단어는
  다시 넣지 않는다.
- 카메라 LoRA: 카드 안에 따로 켬/끔(끄면 태그만), 파일·강도. 처음 켤 때 목록에서 `bsk`·`camera` 이름 파일을 고른다. 태그는
  목록 LoRA 태그 뒤에 붙고, 프롬프트나 켠 목록 LoRA 에 같은 파일이 있으면 넣지 않는다. 목록을 받았는데 파일이 없으면 실행엔
  태그만 들어간다("없음" 표시). 3.8B 체크포인트엔 LoRA 를 넣지 않는다(2.9B 용). LoRA 카드의 Base 먼저 %·교차 어텐션 제외는
  다른 LoRA 처럼 카메라 LoRA 에도 걸리고, 켜져 있으면 카드에 안내가 뜬다.
- Anima 만: MOSS·Krea2 에선 스위치가 막히고 실행에서 꺼진다.
- 안전장치: 같은 시드·갤러리 후처리를 PNG 기록으로 다시 뽑을 땐 카드를 끈다(태그가 이미 프롬프트에 있음; 세션 기록은 자기
  카드를 가져옴). X/Y/Z 는 굳힌 프롬프트에 태그·LoRA 를 한 번 넣고 칸은 카드를 끈 채 돈다. 설정 가져오기도 카드를 끈다.
- 파라미터(infotext)에 스튜디오 키 `Camera` 를 쓴다(카드가 실제로 태그를 넣었을 때만), 예: `Camera: x 0.25 y 0.3 z -0.3 roll 0 w 5/5/5 front lora on`.

## 1.26.0 changes

- `AIStudioLoraStack` 의 `mix=` 묶음에 세 단계를 더했다(`studio_lora_mix.py`). 새 선택 입력은 1.25.0 입력(`mix_norm`,
  `mix_limit`) 뒤에 붙고 기본은 모두 꺼짐이라, 끄면 1.25.0 과 결과가 같다. 켜면 묶음마다 이 순서로 계산한다.
  1. `mix_equalize`(세기 맞추기): 각 LoRA 강도(UNet·TE)에 `기준 / ||dW_i||` 를 곱한다. 기준은 묶음의 `||dW||` 기하평균이라
     묶음 전체 크기는 거의 그대로다. `||dW||` 는 강도 1 에서 모듈별 방향 변화 `dW` 의 프로베니우스 노름을 모두 합친 것
     (alpha/scale 반영, DoRA 크기 변화는 뺌) — `_chains/20261130_f8_check/f8_approx.py` 의 값과 같다(E 5.922, T 5.192,
     N 3.480, 로찬 10.366 을 소수 여섯째 자리까지 다시 냄). LoKr 는 `||w1||·||w2||`, LoRA 는 r×r 그램 행렬로 계산하고
     파일(경로·크기·mtime)마다 캐시한다(`file_delta_norm`). 읽을 수 없는 파일은 1 로 둔다.
  2. `mix_emphasis`(강조 → 비중): 프롬프트의 `(@트리거:w)` 가 그 LoRA 강도에 `w` 를 곱하고, 그 토큰은 가중치 없는 트리거로
     되돌린다(트리거 단어는 남기고 가중치만 LoRA 로 옮겨 두 번 걸리지 않게). 트리거는 태그 옵션 `trigger=@이름`
     (예: `<lora:작가A:te=0:unet=1:mix=style:trigger=@enaa97>`), 없으면 `lora_index.trigger_of`(보드 런 트리거 → 학습 태그 중
     첫 `@` 태그). 이미 스택에 `mix=` 로 올린 LoRA 만 대상이고 트리거로 LoRA 를 불러오지는 않는다. `t`·`(t)` 는 1,
     `(t:0)` 은 그 LoRA 를 0 으로. 쉼표로 나뉜 단어면 어느 줄이든, `|||` 옆이어도 읽고, `\(`·`(` 표기는 같은 트리거로 본다.
  3. 상한(`mix_norm`/`mix_limit`, 1.25.0). `mix_fit`(항상 상한에 맞춤)을 켜면 상한보다 작은 묶음도 `상한/크기` 로 키워서,
     강조가 언제나 비중으로만 작동한다(예: 둘이 0.3 씩이면 l2 에서 각 0.707).
  - 4명 각 1, A 만 `(@A:1.3)`: l2 상한 1 에서 A 0.50→0.60, 나머지 0.50→0.46 / l1 에서 A 0.25→0.30, 나머지 0.25→0.23.
  - routed 파일은 `mix=` 를 붙여도 상한만 같이 받고 세기 맞추기·강조는 받지 않는다(자기 트리거 가중치를 쓴다).
- 각 LoRA 의 쓴 강도 → 최종 강도와 단계별 배율을 콘솔에 한 줄씩 남기고, `AIStudioSaveForge` 가 infotext 에 `LoRA mix` 로
  적는다(예: `style: 작가A 1->0.600 (emphasis @A x1.3, cap x0.462); ...`). 새 단계가 켜졌거나 상한이 강도를 바꿨을 때만
  적는다. 저장 노드는 같은 실행의 API 프롬프트에서 자기 이미지가 거쳐 온 스택만 찾아, 그 위젯 값으로 스택이 남긴 줄을
  꺼낸다(스택 노드가 캐시돼도 맞음). 갤러리 후처리처럼 스택을 거치지 않은 저장, 프롬프트가 다른 노드에서 연결돼 오는
  스택에는 적지 않는다. 저장 노드는 숨은 입력 `unique_id` 를 새로 받는다.
- `studio_lora_tags.cap_mix_groups(..., fit=)`.

## 1.25.0 changes

- `AIStudioRoutedLora`: 트리거 가중치를 그 작가 전문가의 세기로 쓴다 — `@A` = 학습 그대로, `(@A:0.5)` = 그 작가 LoRA 를
  0.5 로 쓴 것과 같음. 새 선택 입력 셋(옛 위젯 뒤에 붙여 저장된 워크플로의 위젯 순서는 그대로):
  - `norm_mode` (`l2` 기본 / `l1` / `off`) + `norm_limit` (기본 1, 0.05~4): 상한이다. 쓴 가중치의 L2 노름 `sqrt(sum w^2)`
    (또는 합 `sum w`)이 `norm_limit` 이하면 쓴 그대로, 넘으면 비율을 지키며 줄인다(키우지는 않음). 상한 1 에서
    `(@A:1.5), @B` 는 l2 `0.83 / 0.55`, l1 `0.6 / 0.4`; 넷을 다 1로 쓰면 l2 각 0.5, l1 각 0.25; 혼자 쓴 `(@A:1.5)` 도
    1.0 으로 깎인다(1.5 로 쓰려면 상한을 올리거나 `off`). 강조 지수(`w^p`)는 두지 않았다.
  - `shared_mode` (`auto` 기본 / `fixed_1` / `manual`): 공통 어댑터 배율 a. `auto` = 트리거를 안 쓰면 1(공통만),
    쓴 트리거가 전부 0 이하면 0(LoRA 끔 — 모델을 패치하지 않고 그대로 돌려줌), 그 밖엔 `min(1, sum c)`. `manual` 은
    `shared_strength`. a 는 공통 가지(`a*dW_shared`)와 함께 DoRA 크기도 베이스 쪽으로 옮긴다:
    `m = ||W0||_row + a*(dora_scale - ||W0||_row) + sum c_e/max(1, sum c) * expert_dora_delta[e]` (하한 없음, 1.28.0). 합이 1을
    넘는 섞기(l2·off)에서도 크기는 학습된 전문가 크기들 사이에 머문다. 트리거 하나를 1로 쓰면 예전과 똑같은 식이다.
  - `selection` 출력은 한 줄 요약: `trigger | l2<=1.0 | shared=1.00 | @A:1.50->0.83, @B:1.00->0.55`
    (상한에 걸린 작가는 `쓴 값->실제 값`), 트리거 없음은 `shared only (no trigger)`, 전부 0 이하는 `disabled (all <= 0)`.
  - 트리거 글자는 학습기(`parse_caption_trigger`)처럼 첫 `|||` 앞에서만 지운다 — 생성 프롬프트에 `|||` 를 안 쓰면 전부
    앞부분이라 어디에 쓰든 지워지고, `|||` 를 쓰면 그 뒤는 쓴 그대로 둔다(스택은 1.22.0 대로 어디서나 지움).
- 괄호가 든 트리거(`@na-eun \(ejdbvaaqup08jfy\)`)의 `(트리거:1.2)` 를 읽는다(`routed_lokr_weights.split_trigger_token`:
  `\` 이스케이프를 건너뛰는 괄호 깊이 검사, 가중치는 맨 끝 `:` 뒤의 유한한 숫자). `\(` 와 `(` 는 같은 트리거로 맞춘다.
  `(@A:abc)`·`(@A:nan)` 은 트리거로 읽지 않는다. 파일에 없는 `@단어`(베이스 작가 태그)는 그대로 둔다. 이름 전체가
  괄호인 트리거(`(style)`)는 토큰 전체를 먼저 맞춰 본다. 표기 경고(`unrecognized_triggers`)는 `-`·`.` 를 단어의 일부로
  봐서 `@na` 가 있어도 `@na-eun` 에는 경고하지 않는다. 0 으로 끈 트리거는 `Route.expert` 와 섞기 경고에 넣지 않는다.
- 파일 메타의 구분자가 `|||` 가 아니면 트리거 지우기(노드·스택·부정 프롬프트)도 그 구분자를 쓴다(전에는 늘 `|||`).
  상한 계산은 가장 큰 가중치로 나눈 단위에서 해 터무니없이 큰 값(`1e200`)에도 넘치지 않는다.
- 순수 함수는 `routed_lokr_weights.py`(`cap_weights`, `resolve_weights`, `describe_resolved`)로 떼었고
  `route_prompt(normalize=False)` 가 쓴 가중치를 그대로 준다. `AIStudioLoraStack` 의 `<lora:routed파일:...>` 는 1.23.1
  규칙(가중치를 합 1로 맞춤, `shared=` 는 공통 가지만)을 그대로 쓰고, 프로세스마다 한 번 콘솔에 이 노드를 쓰라고 알린다.
- `AIStudioLoraStack`: 일반 LoRA 도 그림체 묶음에 강도 상한을 건다(12-01, 베이스 모델이 작가 태그 여럿을 섞는 방식처럼).
  - 같이 섞을 LoRA 에 `mix=<묶음>` 을 붙인다. 예: `<lora:작가A:te=0:unet=1:mix=style> <lora:작가B:te=0:unet=0.6:mix=style>`
  - 새 선택 입력 `mix_norm`(l2 = √Σw², l1 = Σw, off = 쓴 그대로, 기본 l2)과 `mix_limit`(기본 1 = LoRA 하나를 1로
    건 크기).
  - 묶음 크기가 상한을 넘을 때만 묶음 전체의 UNet·TE 강도에 `상한/크기` 를 곱한다. 비율은 쓴 그대로 남는다.
  - `mix=` 가 없는 LoRA(디테일·참조 어댑터 등)는 건드리지 않는다. 그래서 기존 프롬프트의 결과는 같다.
  - 묶음이 여럿이면 따로 계산하고, 묶음 이름은 대소문자를 가리지 않는다. 줄인 묶음은 콘솔에 한 줄씩 남긴다.
  - 순수 함수는 `studio_lora_tags.cap_mix_groups` 다. routed 파일도 `mix=` 를 붙이면 그 태그 강도가 같이 계산된다.

## 1.24.0 changes

- `ForgeNeoDoraInferenceMode`: 한 가중치에 LoRA 가 여럿 걸리면 기본으로 순서와 무관하게 합친다(새 선택 입력 `multi_lora`,
  기본 `order-free (each from W0)`). ComfyUI 는 각 패치에 앞 패치의 결과를 넘기므로 DoRA 패치가 `W_prev + dW` 를 다시
  정규화하고, 강도 1 이면 앞 LoRA 의 크기(magnitude)를 자기 것으로 덮는다 — 그래서 결과가 불러온 순서에 따라 달랐다
  (11-29 섞기 실험: 0.5 + 0.5 에서 나중에 불러온 LoRA 가 크기의 절반을 가져감). 이제 fp32 모드(`LyCORIS fp32 (as trained)`,
  `Forge/Comfy fp32`)에서 한 가중치의 LoRA 패치가 둘 이상 이어지고 그중 DoRA 가 있으면 한 묶음으로 바꿔
  `W0 + sum s_f (W_f - W0)` 로 합친다(`merge_group`): 각 LoRA 를 같은 `W0` 에서 따로 합친 뒤 차이만 더함. DoRA 없는 LoRA 는
  `s * a*dW` 로 같이 들어간다. LowVramPatch 의 재구성(`type(v)(v.loaded_keys, weights)`)도 묶음과 그 안의 패치를 그대로
  다시 만든다. 오프셋·function·strength_model 이 붙은 패치, GLoRA, 그 밖의 패치 종류는 묶지 않고 묶음을 끊는다.
  `sequential (Forge/Comfy)` 를 고르면 예전처럼 ComfyUI 순서(앞 결과 위에 차례로)다. 묶음 하나는 층 하나의 fp32 사본을
  최대 넷 쓴다. 실패하면 그 묶음의 LoRA 들을 예전처럼 차례로 합치고 로그에 한 번 남긴다. 노드 로그에 묶인 가중치 수가 나온다.
  이 노드 뒤에 불러온 LoRA 는 여전히 stock 이다.

## 1.23.1 changes

- routed-lokr: 시대·스타일 트리거를 둘 이상 쓰면 오류 대신 전문가를 섞는다(`route_prompt`, `Route.weights`).
  `otera_ka, otera_ku` 는 반반, `(otera_ka:0.7), (otera_ku:0.3)` 처럼 쓰면 그 비율(비중을 합이 1이 되게 맞춤),
  `(otera_ka:0.7)` 같은 비중 표기는 트리거 하나일 때도 읽는다(혼자면 비중은 상대값이라 그대로 그 전문가). 같은 트리거를
  여러 번 쓰면 큰 비중 하나, 비중 0 이하는 빠진다. 섞기는 학습하지 않은 조합이라 로그에 경고를 남긴다. 태그의 `era=`
  는 여전히 트리거보다 우선이고, 비중 붙은 트리거도 프롬프트·부정 프롬프트에서 지운다.
- routed-lokr: 공통 어댑터 강도를 따로 줄 수 있다 — 태그 `<lora:파일:1:shared=0.5>`, 노드 `shared_strength`(기본 1).
  공통 가지만 곱하고 전문가·DoRA 크기는 그대로(`module_plan(shared_scale=)`). 1 이 학습 그대로이고, 다른 값은 routed 파일
  두 개를 겹칠 때 공통이 두 번 들어가는 걸 줄이는 실험용이다.

## 1.23.0 changes

- SnapRef 를 v2s 로 올린 뒤(노드·가중치, cs·char 는 v2a 와 비트 단위로 같음) 스튜디오 레퍼런스 카드에 2인 레퍼런스와 그림체 칸을
  더했다. SnapRef(Anima)일 때만 보인다. 실행 규칙은 `reference_plan.js` 한 곳에 있고(Python 쪽 프롬프트 쌍둥이는
  `studio_reference_pair.py`), 화면은 `reference_pair_view.js`·`reference_style_view.js` 로 나눴다(그림 칸은 `reference_image_box.js`).
- 2인: 방식 줄 아래 `1인 / 2인` 스위치. 2인이면 왼쪽(`image`)·오른쪽(`image_right`) 그림을 나란히 한 장의 레퍼런스로 붙인다
  (SnapRef 공식 두 캐릭터 방식: `image`·`image_2` + `multi_layout="stitch"`, 비중 1). 한쪽만 있으면 한 장으로 돌리고 알린다
  (프롬프트엔 두 사람 설명이 그대로 들어감: 다른 한 명은 글로 그림). 워크플로에 두 번째 그림 노드가 없으면 저장된 2인도 1인으로 돈다.
  칸마다 한 줄 설명과 여자/남자/기타, `좌우 바꾸기`(그림·설명·성별을 같이 바꿈), `그림의 인원 태그(2girls 등)를 프롬프트에 넣기`.
  실행하는 프롬프트 맨 앞에 인원 태그(`2girls`·`1boy, 1girl`·`1girl, 1other` 등, 남·여·기타 순, 프롬프트에 없는 부분만:
  `1girl` 이 있으면 `1boy` 만. 쉼표·줄바꿈으로 나눈 태그, `(2girls:1.2)` 같은 가중치 괄호도 알아봄)와
  `the girl on the left is ...`, `the boy on the right is ...`(기타는 person)가 붙고 infotext 에도 남는다. 프롬프트의 `solo` 는
  지우지 않고 카드가 지우라고 안내한다. X/Y/Z 는 이 말을 바탕 프롬프트에 한 번 굽고 칸마다 다시 붙이지 않는다(Prompt S/R 이
  옛 말을 되살리지 않음). 세로로 긴 캔버스면 `공식 권장: 가로로 긴 크기` 안내. 1인의 첫 그림 칸에도 × 가 있어 비우면 그림체 칸이 풀린다.
- 그림체 (v2s): 그림 최대 3장(앞 칸이 차면 다음 칸이 열림), 그림마다 세기 0~2. 캐릭터 그림이 하나도 없을 때만 SnapRef
  `style` 모드로 돈다(캐릭터+그림체 섞기는 학습되지 않아 지원하지 않음: 캐릭터 그림이 있으면 칸이 회색으로 잠김). 고른 파일 이름에
  v2s 가 없으면 목록의 가장 새 v2s 파일로 돌리고 카드가 알린다. v2s 파일이 없으면 실행을 막는다. 작은 그림도 같은 넓이로 키워서
  넣는다(`snapref_style.py`, `참조 픽셀` 넓이, 변은 16의 배수, lanczos). 그림이 한 장이어도 그 세기를 SnapRef 에 보낸다.
  세기가 모두 0 이면 실행을 막는다(카드 안내 + 노드 한국어 오류).
- 상태 키(`reference`): `characters`(one/two), `image_right`, `pair`(left_text·right_text·left_kind·right_kind·count_tag),
  `style_image_1`~`3`, `style_weight_1`~`3`. 옛 상태는 기본값을 받는다. 골든 `default_state`·`effective_prompt` 를 다시 만들었다.
- `AIStudioAnimaReference`: `mode` 목록 맨 뒤에 `style`(저장된 워크플로 값 유지). 그림체 모드에선 그림 크기를 맞춘 뒤 SnapRef 를
  부르고, 쓰는 파일의 헤더 메타데이터(`anima_ref_kv` 의 `modes`)에 그 모드가 없거나 SnapRef 메타데이터가 없으면 한국어 오류로
  v2s 파일이 필요하다고 알린다. cs·char 는 SnapRef 의 `check_mode` 처럼 검사하지 않는다(어느 파일이든 돈다).
- JS `withDefaults` 도 Python 처럼 레퍼런스 키를 정리한다: 모르는 키는 버리고, 그림 이름은 문자열만, `style_weight_*` 는 0~2,
  `snapref.mode` 는 cs/char 만(저장된 `style` 이 캐릭터 그림을 그림체 모드로 돌리지 않음). 골든 `reference_normalize` 가 양쪽을 묶는다.

## 1.22.0 changes

- routed-lokr 원본 파일을 굽지 않고 그대로 쓴다(`routed_lokr.py`, `routed_lokr_nodes.py`). 파일 하나에 공통 어댑터와 시대별
  전문가가 들어 있는 학습 결과(`ss_saved_format = routed-lokr-native`)를 `AIStudioLoraStack` 이 알아보고, 프롬프트에 쓴
  트리거 단어(예: `otera_ki`)로 전문가를 골라 공통 + 그 전문가를 적용한다. 트리거는 학습 때처럼 인코딩 전에 프롬프트에서
  지운다(`|||` 앞, 쉼표·줄바꿈으로 나뉜 정확한 단어만). 트리거가 없으면 공통 어댑터만, 서로 다른 트리거 둘은 오류.
- 시대 사이 위치: `<lora:이름:1:era=1.5>` 처럼 태그에 `era=` 를 쓰면 이웃한 두 시대 전문가를 섞는다(스타일 전문가 sketch 는 섞지 않음).
  태그의 `era=` 가 프롬프트 트리거보다 우선이고 트리거 단어는 그래도 지운다. `LoraTag.options` 가 `te`·`unet` 밖의 `key=value` 를 담는다.
- 계산은 학습기의 무손실 bake(`routed_lokr_export.py --mode bake-point --format diff --formula lycoris`)와 같은 fp32 식:
  `V = W0 + dW_shared + Σ c·dW_expert`, `W' = V · (dora_scale + Σ c·expert_dora_delta) / (‖V‖_행 + eps)`, 강도 `s` 는
  `W0 + s·(W' − W0)`. ComfyUI `WeightAdapterBase` 로 넣어 일반·lowvram·dynamic VRAM 로딩 모두 같은 식을 쓴다(시대마다 10 GiB 굽기 불필요).
  골든 `tests/fixtures/routed_lokr_golden.json` 은 학습기 함수로 만든 값이다.
- `AIStudioRoutedLora` 노드: 스튜디오 밖 그래프용(MODEL → MODEL, 모드: 텍스트 트리거 / 공통만 / 전문가 번호 / 시대 위치).
- routed 패치는 키마다 패치 목록 맨 앞에 둔다: 앞뒤에 다른 LoRA 가 있어도 DoRA 가 베이스 가중치로 정규화하고, 다른 LoRA 는
  그 위에 더해진다(bake 와 같은 결과). 모델 블록 수가 파일과 다르면(2.9B 파일을 52블록 3.8B 에) 오류.
- 한 스택의 routed 파일들은 태그를 지우기 전 프롬프트로 전문가를 고르고(같은 트리거를 쓰는 두 파일도 각각 라우팅) 트리거는
  부정 프롬프트에서도 지운다. 하이레스 덮어쓰기·SAM3 프롬프트도 인코딩 전에 이 프로세스가 적용한 routed 파일의 트리거를 지운다.
  `(otera_ki:1.1)`·대문자·BREAK 처럼 라우팅이 못 읽는 표기는 경고를 남긴다.
- 기본 `ForgeNeoAnimaLoraLoader`(앱 컴파일러 경로)에 routed 파일이 오면 패치 0개로 조용히 넘어가지 않고 안내 오류를 낸다.
  XYZ LoRA 축이 열 강도를 바꿔도 태그의 `era=` 는 남긴다. routed 파일 캐시는 프로세스에 하나(최대 2개)이고 `/free` 때 비운다.

## 1.21.1 changes

- LoRA 선택 창: D:\LoRA 맨 위에 모델 폴더(ANIMA·MOSS·SDXL·KREA2·_unsorted, 11-16)가 생긴 뒤, 모델 폴더를 알고리즘으로,
  알고리즘 폴더를 묶음으로, 묶음 폴더를 런으로 읽어 한 묶음의 런이 카드 하나로 합쳐지고 에폭이 런 수만큼 겹쳐 보이던 문제를 고쳤다.
  첫 폴더가 알려진 모델 폴더(ANIMA·MOSS·SDXL·KREA2·_unsorted, 대소문자 무관)이거나, 알고리즘 폴더
  (LoKr·LoRA·LoHa·LoCon·DoRA·TSM·Full)가 아닌 첫 폴더 다음에 알고리즘 폴더가 오면 첫 폴더를 모델 폴더로 본다(새 알고리즘
  폴더나 손으로 옮기다 공백·BOM 이 붙은 폴더도 런이 섞이지 않게).
  런 키는 `모델/알고리즘/묶음/런`(옛 구조는 그대로 `알고리즘/묶음/런`)이고 목록 항목에 `model` 이 생겼다. Python
  `lora_index.parse_lora_path` 와 JS `lora_names.parseLoraPath` 를 같이 고쳤고 골든 표에 새 구조·특수 공백 14줄을 더했다
  (특수 공백 줄은 `groupLabel`·`recipe` 도 양쪽에서 비교). 실제 D:\LoRA 1,040개 기준 카드 42개(에폭 겹침 22개) → 149개(겹침 0).
  런 이름이 다시 맞으면서 보드의 트리거·별·샘플 연결도 되살아났다(트리거 있는 항목 880 → 914).
- 학습 샘플 폴더: 매니페스트에서 런의 마지막 줄이 없는 폴더(11-16 relocate 줄의 옛 D:\LoRA 경로)를 가리켜도 앞 줄이 가리키는
  학습 폴더를 찾는다(`lora_samples.run_dirs`, 줄을 최신 것부터 보고 있는 폴더만).
- 폴더 트리: 모델 폴더가 있는 런은 머리가 `모델 · 알고리즘`(예: "ANIMA · LoKr", 키 `ANIMA/lokr`)이고 작가 묶음은 그 아래
  (키 `ANIMA/lokr/@enaa97`)에 온다. 모델 폴더가 없는 옛 구조는 그대로 `알고리즘`·`알고리즘/묶음`. 머리는 모델, 알고리즘 순.
  알고리즘은 헤더의 것이 아니라 항목 경로의 알고리즘 폴더(`parseLoraPath` 의 `algo`, 키에서는 소문자)라, 헤더가 `lora_anima`
  인 ANIMA\LoRA 런 18개도 "ANIMA · lora_anima" 머리로 갈라지지 않고 "ANIMA · LoRA" 에 함께 온다(카드 뱃지는 헤더 알고리즘 그대로).
  트리와 폴더 거르기(`visibleRuns`)가 런마다 한 번 정한 자리(`lora_browser_state.treePlace` → `folderKeys`)를 같이 읽어서,
  한 머리에 섞여 있던 LoKr/@enaa97 의 ANIMA 런 18개와 MOSS 런 5개가 따로 나온다.
- 모델 계열: 모델 폴더로도 계열을 정한다(`lora_index.model_folder_family` = JS `lora_names.familyOfModelFolder`, 골든 표
  `modelFamily` 16줄): MOSS→`moss`, KREA2→`krea2`, SDXL→`sdxl`, ANIMA→`anima`(크기 모름), _unsorted 는 그대로 계열 모름.
  MOSS·KREA2·SDXL 폴더는 사용자가 직접 나눈 것이라 헤더의 기반 모델·런 이름의 크기보다 먼저 정하고, ANIMA 폴더와 모델 폴더가
  없는 런은 전처럼 헤더 → 크기(2.9b·3.8b) → 폴더 순(`lora_index.lora_family`). 헤더 기반 모델의 "animagine"(Animagine XL, SDXL
  모델)은 더는 Anima(2.9B)로 세지 않는다. 거르기(`familyVisible`)는 Anima 체크포인트(2.9B·3.8B·Base)에서 `anima` 는 보이고
  MOSS·Krea2·SDXL 은 숨기며, MOSS 체크포인트에서는 MOSS 와 계열 모름만 보인다("모든 모델"을 켜면 다 보임). 목록 위 줄도
  "2.9B + Anima + 계열 모름" 처럼 보이는 계열을 적는다. 실제 D:\LoRA 149런 기준 계열
  모름 45 → 1(_unsorted), MOSS 체크포인트에서 보이는 런 50 → 6, 2.9B 에서 84 → 64(KREA2·SDXL 20개가 빠짐; 폴더 우선 뒤에도 같다).
- 검색: 모델 폴더 이름은 검색 대상에서 뺐다("anima" 가 ANIMA 폴더의 런 전부에 걸리던 것, 이제 이름에 anima 가 든 42개만).
  알고리즘 폴더·`_downloaded`·묶음·런·파일 이름·트리거는 전과 같다(`lora_names.matchesQuery`).
- 카드 이름: 둘 이상의 카드가 같은 이름으로 보이면(대소문자·`_`/공백 차이는 같은 것으로 봄) 카드마다 짧은 구분 꼬리를 붙인다.
  다른 카드에 없는 런 이름 토큰 중 첫 것(snapref_v1a__40b·__52b → "40b"·"52b", @taesol9743 → "2.9b"·"3.8b"), 그게 없으면 다른
  모델 폴더에 같은 이름이 있을 때 모델 폴더 이름("ANIMA"·"MOSS"); 다른 런 이름에 토큰 하나만 덜한 런은 꼬리 없이 남는다. 토큰은
  `_` 와 공백으로 나눈다(공백이 든 런 이름이 통째로 꼬리가 되지 않게). 그래도 이름이 똑같이 남는 카드(셋 이상: ANIMA·ANIMA·MOSS
  의 "x" 등)는 묶음 이름, 그다음 런 이름, 끝으로 런 키에서 다른 폴더를 — 그 카드들끼리 다를 때만 — 더 붙여 같은 이름이 남지
  않는다. 꼬리는 색인 전체로 한 번 정하고(`lora_browser_state.labelSuffixes`, 걸러도 안 바뀜), 이름이 "…" 로 잘려도 보이게 따로 그린다.
  `shortLoraName`·골든 라벨·패널 줄 이름은 그대로. 실제 D:\LoRA 기준 같은 이름으로 보이던 카드 18개(7묶음) → 0개.

## 1.21.0 changes

스튜디오의 화면과 그 뒤의 라우트·목록·플래너 검사가 바뀌었다. 노드, 그래프, 패널 상태 키는 그대로라 저장해 둔 워크플로와 예제 `AI Studio Anima.json` 을 다시 만들
필요가 없다(빌더 출력이 1.20.0 과 바이트 단위로 같다: 노드 65개·링크 132개).

### 프롬프트 프리셋 (1.21.0)

- 프롬프트 카드 여덟 칸(네거티브 포함)의 **이름을 누르면** 그 칸의 프리셋 목록이 이름 아래에 뜬다. 줄을 누르면 칸을 그 프리셋으로
  바꾸고, 줄 끝의 `+` 는 칸의 글 뒤에 `, ` 로 붙인다. 바꾼 직후 목록을 다시 열면 "되돌리기" 가 있다. `+ 지금 내용 저장` 은 칸의
  글을 `내 <칸> N` 이름으로 저장한다. 이름을 다시 누르거나 Esc, 바깥을 누르면 닫히고 포커스는 이름으로 돌아온다. ↑/↓ 로 줄을 옮긴다.
- 목록의 `프리셋 관리…` 는 큰 창을 연다. 칸마다 탭, 프리셋마다 카드(바꾸기 / + 붙이기)가 있고, 오른쪽 칸에서 이름과 내용을 고치고
  (Ctrl+S), 순서를 바꾸고(↑ 위로 / ↓ 아래로), 지우고, 칸을 비운다. 검색은 이름과 내용을 같이 본다(Ctrl+F). 마지막 변경은 아래 줄의
  "되돌리기" 로 되돌린다. "넣으면 닫기" 를 켜면 한 번 넣고 창이 닫힌다(켠 상태는 기억한다). 고치던 것이 있으면 닫기 전에 한 번 묻는다.
- **이름 아래 작은 글**: 칸의 글이 어떤 프리셋과 같으면 그 프리셋 이름, 프리셋에 없는 글이면 `저장 안 됨`, 빈 칸이면 아무것도 없다.
  비교는 양 끝의 쉼표·공백·줄바꿈을 뺀 글로 한다(합친 프롬프트가 버리는 부분). 글자를 칠 때마다 바로 바뀌고 패널은 다시 그리지
  않는다. 프리셋을 아직 읽지 않았거나 읽지 못했으면 아무 표시도 하지 않는다. 긴 이름은 … 으로 줄고 마우스를 올리면 전부 보인다.
  꺼진 칸은 전처럼 줄이 흐려지고 이름이 회색 취소선이며, 아래 글도 회색이 된다.
- 저장하는 곳: ComfyUI 의 `user/default/ai_studio/` 폴더에 `prompt_presets.json` 파일 하나(`studio_presets.py`). 워크플로와 그림에는 들어가지
  않는다. 처음에는 비어 있다(기본 프리셋 없음). 변경 하나마다 파일을 읽고 고쳐서 통째로 바꿔 쓴다(임시 파일 → `os.replace`). 그래서
  브라우저 탭 둘이 서로의 변경을 잃지 않는다. 읽지 못하는 파일(깨진 JSON, 더 새 버전)은 처음 덮어쓰기 전에
  `prompt_presets.json.bak` 으로 남긴다. 한도: 이름 60자, 내용 20000자, 칸마다 200개.
- 라우트(`preset_routes.py`, `/aistudio/studio` 아래): `GET /presets` → `{doc, limits, broken}`, `POST /presets` 는 변경 하나
  `{op: "add" | "update" | "delete" | "move" | "use" | "insert" | "prefs", ...}` → `{doc, limits}`(`add` 는 `id` 도).
- 웹 파일(`web/ai_studio`): `preset_api.js`(라우트와 스토어), `preset_logic.js`(순수 규칙. Python 쪽과 `preset_logic_golden.json` 으로
  묶임), `preset_quick.js`(이름 아래 목록), `preset_window.js`·`preset_window_view.js`(창), `preset_dom.js`, `preset_tools.js`(묶음),
  `preset_panel.js`(패널 배선), `preset.css`.
- 패널 쪽: `studio_main.js` 가 `createPresetTools(route)` 를 한 번 만들고 `preset_panel.js` `wirePresets` 로 패널에 두 훅을 준다.
  `ctx.boxLabel(key, anchorEl)` 은 이름 아래에 목록을 열고, `ctx.boxPreset(key, text)` 는 칸의 글과 같은 프리셋(없으면 null, 아직 못
  읽었으면 undefined)을 답한다. 스토어가 바뀌면 `PanelView.refreshBoxMarks()` 가 이름 아래 글만 다시 채운다. 훅을 주지 않은 패널은
  전과 같다(이름은 글자, 아래 글 없음).
- 칸 이름 글자는 `studio_logic.js` `BOX_LABELS` 한 곳에만 있다. 패널과 프리셋(`PRESET_LABELS`)이 같은 표를 쓴다.
- 처음 여는 목록이 스타일시트보다 먼저 그려져 창 맨 위에 뜨는 일이 없게, 패널이 만들어질 때 `preset.css` 를 미리 부르고 그래도
  늦으면 도착했을 때 자리를 다시 잡는다.

### XYZ 값 블록 (1.21.0)

- **목록에서 고르는 축**(Sampler, Schedule type, Checkpoint name, VAE, 스위치 축 등)의 값 칸이 블록이다(`xyz_chips.js`,
  `xyz_chips.css`). 고른 값이 순서대로 놓이고 블록의 ✕ 로 뺀다. 아래 검색 칸을 누르면 아직 넣지 않은 값의 목록이 뜬다(글자를 치면
  좁혀지고 ↑/↓, Enter, Esc. 빈 칸에서 ⌫ 는 마지막 블록을 뺀다). `전부 넣기` 는 목록 순서대로 전부, `모두 지우기` 는 전부 뺀다.
  순서는 블록을 끌거나 ✕ 에서 Alt+←/→ 로 바꾼다. 목록에 없는 값은 주황색 ⚠ 블록이다(플래너의 오류는 전처럼 패널 아래에 나온다).
- **Prompt S/R 과 Prompt order 는 글 블록**이다(`xyz_blocks.js`, `xyz_blocks.css`). 값마다 고칠 수 있는 블록이 하나씩 있다.
  - Prompt S/R: 첫 블록이 `찾을 글`, 나머지가 `바꿀 글` 이다. Prompt order 는 `조각 1`, `조각 2` … 다.
  - 블록 안의 쉼표, 따옴표, 공백, 줄바꿈은 전부 그 값의 일부다. 그래서 `blue hair, long hair` 를 `red hair, short hair` 로 바꾸듯
    여러 태그를 한 번에 바꿔 볼 수 있다.
  - `+ 블록` 은 끝에 빈 블록을 더한다. 블록 안에서 Enter 는 그 블록 바로 뒤에 새 블록을 연다(Shift+Enter 는 줄바꿈, Ctrl+Enter 는
    전처럼 생성). ✕ 로 빼고, ↑ ↓ 버튼이나 글 안에서 Alt+↑/↓ 로 순서를 바꾼다. 첫 블록을 빼면 다음 블록이 `찾을 글` 이 된다.
  - 빈 `바꿀 글` 은 찾은 글을 지우는 칸이다. 값 칸이 비어 있으면 빈 `찾을 글` 블록 하나가 보이고, 글을 쓰기 전에는 아무것도 저장하지
    않는다.
  - 상자는 전의 글 칸 높이에서 시작해 블록 수만큼 자라다가 300px 에서 안쪽이 스크롤된다. `+ 블록` 은 목록 위에 있어서 눌러도 자리가
    움직이지 않는다.
- **값 글이 원본이다.** 블록은 축의 값 글(`axes[i].text`)을 보여 줄 뿐이고, 고치면 한 줄에 한 값으로 다시 쓴다(쉼표·따옴표·줄바꿈·
  빈 값은 CSV 따옴표로 감싼다: `"blue hair, long hair"`). 플래너(`xyz_values.split_values`), `parameters` 의 `X Values`, 저장한
  워크플로와 옛 워크플로가 전과 똑같이 읽는다. 손으로, 또는 Forge 처럼 한 줄에 `"a, b", "c, d"` 라고 쓴 값 칸도 같은 블록으로 보인다.
  JS(`splitValues`·`csvField`·`stripValue`)와 Python(`split_values`)은 `js_tests/fixtures/xyz_values_golden.json` 한 표로 묶여 있다
  (`xyz_values_golden.json` 에 여러 태그 값 줄을 더했다).
- `직접 입력` 스위치는 블록 대신 값 글을 그대로 고치게 한다. 목록 축과 글 블록 축에 있고, 다시 누르면 그 글이 블록으로 돌아온다.
- 따옴표로 감싼 여러 태그 값은 전에도 플래너가 한 값으로 읽었다(Forge 와 같은 CSV 규칙). 안 됐던 것은 화면이다. 글 칸은 쉼표마다
  값을 나눴고 따옴표를 쓰면 된다는 말이 어디에도 없었다. 파서는 고치지 않았다.
- 새 검사 하나: Prompt S/R 의 첫 값(찾을 글)이 비어 있으면 격자를 만들지 않고 알린다
  (`Prompt S/R: the first value (the text to search for) is empty`). Forge 는 이때 모든 글자 사이에 바꿀 글을 끼워 넣는다.
- 스크롤과 포커스: 블록을 고치는 동안에는 패널을 다시 그리지 않아서 포커스와 스크롤이 그대로다. 스위치나 축 종류를 바꿔 패널을 다시
  그릴 때는 `studio_dom.js` `keepScroll` 이 `data-scroll` 키가 같은 상자(XYZ 열, 축마다의 값 칸)를 있던 자리로 되돌린다. 워크플로를
  열거나 설정 가져오기를 하면 내용이 바뀐 것이므로 열의 위치만 지킨다.
- 글 블록 목록은 손댄 블록을 따라간다. Enter 로 연 블록, Alt+↑/↓ 나 ↑ ↓ 로 옮긴 블록, ✕ 뒤에 포커스가 간 블록, 치는 동안 줄이
  늘어난 블록이 목록(300px)의 보이는 곳 밖이면 목록 안쪽만 그 블록이 다 보일 만큼 움직인다. 이미 보이면 움직이지 않는다. 포커스는
  스크롤 없이 주고(`preventScroll`) `scrollIntoView` 는 쓰지 않으므로 XYZ 열과 캔버스는 그대로다.
- LoRA 선택 창의 스크롤 두 가지(1.21.0):
  - 상세 칸은 같은 런을 다시 그릴 때 제자리에 있다.
  - 카드 목록은 카드를 눌러도 위로 밀리지 않는다. 목록이 줄을 직접 놓기 때문에 브라우저의 스크롤 앵커링이 카드를 누를 때마다
    목록을 몇 줄씩 올렸다. 목록 상자에서 앵커링을 껐다(`overflow-anchor: none`, `lora_browser_grid.js`).
  - `최근 사용`(폴더와 정렬)에서는 창이 열려 있는 동안 카드 순서가 바뀌지 않는다. 방금 추가한 LoRA 가 맨 앞으로 튀어 가면 누르던 카드가
    자리를 옮기기 때문에, 창을 열 때의 순서(`recentShown`, `lora_browser_state.js`)로 보여 준다. 저장하는 최근 목록은 전처럼 바로
    바뀌고, 창을 다시 열면 새 순서로 보인다.

### 샘플러·스케줄러 목록 순서 (1.21.0)

- ComfyUI 는 팩이 등록한 이름을 목록 끝에 붙여서 `karras` 와 `karras_dynamic`, `beta`·`beta57`·`beta_1_1` 이 멀리 떨어진다.
  `studio_choices_order.py` `group_similar` 가 첫 낱말이 같은 이름을 한 줄로 모은다(그 안에서는 다음 낱말로 다시 모으고, 짧은 이름이
  앞: `euler_dy` 가 `euler_dy_cfg_pp` 앞).
- 이름을 옮기기만 한다. 바꾸거나 더하거나 빼지 않으므로 저장한 패널·워크플로의 값은 그대로 듣는다. `GET /choices` 의 `samplers`,
  `schedulers` 가 이 순서로 오고, 패널의 고르는 칸과 XYZ 블록의 목록이 같이 따른다.

### 패널 안의 캔버스 단축키 (1.21.0)

- 제어판, XYZ 패널, EXIF 패널 안의 버튼·스위치·고르는 칸에 포커스가 있을 때 누른 Delete, Backspace, `.`, P, Alt+C, Ctrl+B, Ctrl+M,
  Ctrl+A, Ctrl+Shift+V, Alt+=/+/- 는 ComfyUI 로 나가지 않는다(`studio_dom.js` `guardCanvasKeys`, 패널의 맨 바깥 요소에 한 번).
  ComfyUI 는 눌린 요소가 캔버스 안에 있고 글 칸이 아니면 이 단축키를 선택된 노드에 실행한다. 패널을 누르면 그 노드가 선택되므로,
  막지 않으면 Delete 가 패널 노드를 통째로 지운다.
- 1.21.0 에서 포커스가 그런 자리에 남는 일이 늘어서 넣었다. 프리셋 목록이나 창을 닫으면 포커스가 칸의 이름으로 돌아오고, XYZ 의
  `직접 입력` 은 누른 뒤에도 포커스를 가진다. 전부터 있던 버튼과 고르는 칸(마우스로 누른 뒤)도 같이 막힌다.
- 키를 삼키지는 않는다. 나가는 길만 막으므로 고르는 칸에서 글자를 눌러 항목으로 가는 것 같은 브라우저 동작은 그대로다. 글 칸
  (프롬프트 칸, 숫자 칸, 글 블록)은 제 키를 전부 가진다. 어디서나 듣는 ComfyUI 단축키(Ctrl+Enter 등)는 그대로 지나간다.
- 결과 노드는 같은 일을 `result_view.js` 가 한다(아래 "갤러리 키보드"). 키 목록은 두 파일이 같다(frontend 1.58 의 캔버스 단축키).

### 갤러리 키보드 (1.21.0)

- 결과 노드를 한 번 누른 뒤(포커스가 노드 안에 있을 때) ←/→ 가 이전/다음 그림, Home/End 가 처음/끝 그림을 고른다. 끝에서는 멈춘다
  (돌아가지 않음). 썸네일을 누른 것과 똑같이 그림, EXIF 패널, 갤러리 버튼이 따라간다. 글자를 치는 칸 안에서는 그 칸의 키다.
- 고른 썸네일은 띠 가운데로 미끄러져 온다(양 끝에서는 멈춤, "동작 줄이기" 설정이면 바로 이동). 띠의 `scrollLeft` 만 바꾸고
  `scrollIntoView` 는 쓰지 않는다.
- 키 리스너는 노드 자신의 요소에만 있다(document·window 에는 없음). 그래서 캔버스나 다른 패널에서 누른 키는 갤러리에 닿지 않는다.
  확대 창이 열려 있는 동안에는 확대 창의 키가 먼저다.
- 노드 안에 포커스가 있을 때 Delete, Backspace 같은 캔버스 단축키는 노드 밖으로 나가지 않는다. ComfyUI 는 눌린 요소가 캔버스 안에
  있으면 그 단축키를 실행하는데 노드의 DOM 위젯이 그 안이라, 막지 않으면 Delete 가 결과 노드를 갤러리째 지운다. 어디서나 듣는
  ComfyUI 단축키(Ctrl+Enter 등)는 그대로 지나간다.
- 포커스 표시는 `result_gallery.css` 가 맡는다(고른 썸네일의 테두리).
- 확대 창(그림을 눌러 여는 큰 보기)에서 ←/→ 나 옆 버튼으로 넘긴 그림이 갤러리의 선택이 된다(`ResultView.follow`, 확대 창의
  `onShow`). 그래서 창을 닫으면 보던 그림이 골라져 있고 EXIF 패널과 갤러리 버튼도 그 그림을 본다. 그림은 자리가 아니라 파일
  (`type/subfolder/filename`)로 찾는다. 그 사이 갤러리에서 빠진 그림이면 선택은 그대로 둔다. 창을 여는 것만으로는 바뀌지 않는다.

## 1.20.0 changes

모델 · 샘플링 카드의 스텝 줄, 스텝 칸 바로 왼쪽에 스위치 세 개가 생겼다(켜짐 = 초록, 꺼짐 = 회색, 마우스를 올리면 설명).

- **스킵 22** (`moss_layer_skip`, 기본 켬, MOSS 를 골랐을 때만 보임): MOSS-Image 공식 샘플링의 레이어 스킵. 네거티브(uncond)
  패스에서만 22번 블록을 건너뛰고, 전 구간에 건다. 코어 `SkipLayerGuidanceDiTSimple(double_layers="", single_layers="22",
  start_percent=0, end_percent=1)` 과 같은 동작이다. 메인·Hires·인페인트 디테일러·SAM3·XYZ 칸·갤러리 후처리처럼 MOSS 모델로
  샘플링하는 모든 패스에 걸린다. CFG 1 이면 ComfyUI 가 네거티브를 안 돌려서 차이가 없다.
  - **바뀌는 점:** 1.19.0 까지 스튜디오의 MOSS 는 레이어 스킵 없이 그렸다. 스위치가 없던 저장 패널·워크플로도 켬으로 읽으므로,
    같은 시드라도 MOSS 그림이 전과 달라진다(일부러 공식 값에 맞춤). 전과 같은 그림은 스위치를 끄면 나온다. Anima·Krea2 는 그대로다.
  - 구현: 코어 노드를 쓰지 않고 `studio_model_nodes.moss_layer_skip` 이 22번 블록에 block replace
    (`patches_replace["dit"][("single_block", 22)]`)를 건다. 코어 노드는 `sampler_calc_cond_batch_function` 한 자리를 차지해서
    가이던스 묶음(ADG·PAG)과 부딪치기 때문이다. 포지티브와 네거티브가 한 배치로 돌 때는 블록을 그대로 돌린 뒤 네거티브 줄만 블록에
    들어오기 전 값으로 되돌린다(블록은 줄마다 따로 계산하므로 건너뛴 것과 같다). 블록을 샘플 하나씩 돌리는 DiT(`moss-image`
    로더, MOSS-Toolkit 의 레퍼런스 패스)는 `sigmas` 로 배치 크기를 알아내 몇 번째 샘플인지 세고 네거티브 샘플에서만 건너뛴다.
    어느 줄이 네거티브인지 알 수 없는 호출은 조용히 스킵 없이 돌리지 않고 오류로 멈춘다. 코어 코드는 복사하지 않았다. `model_options` 에
    실리므로 NegPiP, fp32 stream, CFG 스케줄, LoRA Base 먼저(Base 모델 사본), MOSS Spectrum 과 같이 쓸 수 있다.
  - 노드: `AIStudioMossStream` 에 선택 입력 `stream`(기본 켬) 과 `layer_skip`(기본 끔) 이 `model` 뒤에 붙었다. 그래프 모양·링크는
    그대로라 저장해 둔 워크플로를 다시 만들 필요가 없다(패널이 실행할 때 두 값을 써 넣는다). ComfyUI-MOSS-Toolkit 이 없어도
    레이어 스킵은 된다. MOSS 노드(`moss_stream` 역할)가 없는 아주 옛 워크플로에서는 회색이고 이유를 말한다.
  - 저장 정보: MOSS 그림이고 켰을 때만 `parameters` 에 `MOSS layer skip: 22` 가 남는다.
- **선행 / 후행** (`prompt_prefix_on`, `prompt_suffix_on`, 기본 켬, 모든 모델): 선행 고정·후행 고정 칸을 프롬프트에 넣을지. 끄면
  칸의 글은 그대로 두고 합친 프롬프트에서만 뺀다(프롬프트 카드의 그 칸이 흐려진다). 합친 프롬프트를 쓰는 곳 전부가 따른다:
  실행, XYZ 칸, 와일드카드, LoRA 태그·가중치 검사, `parameters` 의 프롬프트. 둘 다 켜져 있으면 전과 글자 하나 다르지 않다.
- 설정 가져오기: 스튜디오 그림은 세 스위치를 `workflow` 의 패널 상태에서 그대로 되돌린다. 패널 상태에 스위치가 없으면(1.20.0 전에
  저장한 그림, 또는 1.20.0 에서 패널을 한 번도 건드리지 않고 만든 그림) 워크플로를 열 때와 똑같이 셋 다 켬이다. 그래서 1.19.0
  까지의 MOSS 그림은 스킵 없이 만들었어도 켬으로 들어온다(위 "바뀌는 점"과 같은 규칙. 그때 그림을 그대로 다시 만들려면 끈다).
  `parameters` 만 있는 MOSS 그림은 `MOSS layer skip` 이 있으면 켬, 없으면 끔.
- 스텝 줄 스위치는 키보드로 눌러도(Space/Enter) 다시 그려진 뒤 포커스를 그대로 가진다.
- 예제 워크플로 `AI Studio Anima.json`: 노드 65개·링크 132개 그대로, MOSS 노드에 위젯 두 개가 보이는 것만 다르다.

### 프롬프트 카드: 칸마다 켬/끔, 포지티브·네거티브 색 (1.20.0)

프롬프트 카드의 여덟 칸(선행 고정, 인물 수, 캐릭터, 작품, 작가, 프롬프트, 후행 고정, 네거티브) 이름 왼쪽에 작은 스위치가 하나씩 있다.

- 끄면 칸의 글은 그대로 두고(꺼진 채로 고칠 수도 있다) 실행에서만 뺀다. 그 줄은 흐려지고 이름이 회색 취소선이 된다. 스위치에
  마우스를 올리면 "프롬프트에 넣기/빼기" 설명이 뜬다.
- 상태 키: `prompt_prefix_on`, `prompt_char_count_on`, `prompt_character_on`, `prompt_copyright_on`, `prompt_artist_on`, `prompt_on`,
  `prompt_suffix_on`, `negative_on`. 모두 기본 켬이고 불리언만 받는다(`studio_state.BOX_SWITCHES`, JS 쌍둥이 `studio_logic.js`).
  선행 고정·후행 고정은 스텝 줄의 `선행`·`후행` 과 같은 값이라 어느 쪽을 눌러도 둘 다 바뀐다.
- **네거티브 끔 = 빈 네거티브로 실행.** 메인, i2i, 인페인트 디테일러, Hires, SAM3 가 모두 같은 네거티브 조건을 받아 쓰므로 전부
  따른다. Hires·SAM3·Refine·타일의 자체 프롬프트/네거티브 칸은 별개 설정이라 그대로다.
- 합친 프롬프트·네거티브를 쓰는 곳 전부가 따른다: 실행, 갤러리 후처리, XYZ 칸, 와일드카드, LoRA 태그 검사, 가중치·NegPiP 알림,
  `parameters`.
  - XYZ: 칸 상태에는 실제로 쓰는 글만 들어간다(꺼진 칸은 빠지고, 꺼진 네거티브는 빈 글). 그래서 Prompt S/R 과 LoRA 축은 꺼진
    칸에만 있는 말을 찾지 못하고(없다고 알림), 꺼진 칸의 `<lora:...>` 는 파일 검사를 하지 않는다.
  - 와일드카드: 꺼진 칸·꺼진 네거티브는 뽑지 않고 글자 그대로 남는다.
  - `parameters`: 프롬프트와 `Negative prompt` 는 실제로 쓴 글이다. 네거티브를 끄면 `Negative prompt` 줄이 없다.
- 예전 패널·워크플로·그림에는 스위치가 없고, 없으면 전부 켬으로 읽는다. 그래서 프롬프트와 네거티브는 전과 글자 하나 다르지 않다.
- 설정 가져오기: 스튜디오 그림은 `workflow` 의 패널 상태에서 스위치와 칸의 글을 그대로 되돌린다(스위치가 없으면 켬).
  `parameters` 만 있는 그림은 프롬프트와 네거티브가 켜진 채로 들어온다(그 그림에 실제로 쓴 글이므로). 나머지 칸은 비워지고 그
  스위치는 패널 그대로다.
- 갤러리 후처리: 기록에 스위치가 없으면(전의 그림, `parameters` 로 읽은 그림) 패널의 스위치와 상관없이 전부 켬으로 돌린다.
- 색: 포지티브 일곱 칸의 이름은 초록(`--ais-pos` `#7ddf9f`, 카드 배경 `#2b2b2b` 대비 8.7:1), 네거티브는 붉은 주황(`--ais-neg`
  `#ff9585`, 6.7:1)이고 칸 테두리도 같은 색으로 옅게 물든다. 꺼진 칸은 회색(`--ais-box-off` `#9a9a9a`, 5.0:1)이 색을 덮는다.
- 키보드: 스위치는 `role="switch"` 버튼이라 Tab 으로 가서 Space/Enter 로 누른다. 눌러서 패널이 다시 그려져도 포커스가 남는다.
- 칸 이름은 스위치와 다른 요소다: `.ais-box-label[data-section="<칸 키>"]`. 패널에 `ctx.boxLabel(key, anchorEl)` 을 주면 이름이
  버튼이 되어 누를 때 그 함수를 부른다(프리셋 목록을 붙일 자리). 주지 않으면 이름은 글자일 뿐이다.
  - 이름은 칸마다 요소 하나를 패널이 살아 있는 동안 계속 쓴다(다시 그려도 같은 요소). 그래서 그 아래에 연 프리셋 목록은
    프리셋을 넣거나 되돌려 패널이 다시 그려져도 제자리에 있고, 닫히면 포커스가 그 이름으로 돌아오며, 이름을 다시 누르면 닫힌다.
  - 그 요소에는 상태에 따라 바뀌는 것을 넣지 않는다. 꺼짐 표시는 줄(`.ais-row.ais-off`)의 클래스가 한다.
- 레퍼런스 카드의 "트리거 넣기"(Krea2 QuadView): 실행에 들어가는 프롬프트에 트리거가 없을 때만 프롬프트 칸 맨 앞에 넣는다.
  프롬프트 칸이 꺼져 있으면 켠다(꺼진 칸에 넣으면 실행에 안 들어가고, 누를 때마다 또 들어갔다). 칸에 이미 있으면 켜기만 한다.

## 1.19.0 changes

LoRA 선택 창. "+ LoRA" 버튼, LoRA 줄의 이름, XYZ 의 "+ 비교할 LoRA" 로 열린다.

- 위쪽에 검색, 왼쪽에 작가 폴더 트리, 가운데에 런 카드, 오른쪽 상세 칸에 에폭 칩과 학습 샘플 미리보기가 있다. 트리거는 "작가 칸에 넣기"
  로 프롬프트의 작가 칸에 바로 넣는다. 즐겨찾기/최근 목록이 있고, 모델 계열(2.9B 등)에 맞지 않는 런은 거른다("모든 모델"로 다시 보임).
- 카드마다 "+ 추가" 가 있고, 창 아래 "이번에 추가" 줄에 방금 넣은 것이 칩으로 쌓인다(칩의 ✕ 로 뺌). "추가하면 닫기" 를 켜면 한 번
  추가하고 바로 닫힌다(켠 상태는 기억한다). 세기는 −/+ 로 조절한다.
- 미리보기 순서: 갤러리의 "LoRA 미리보기로" 로 직접 지정한 그림 → 학습 샘플 → 보드 띠 → 출력 그림 EXIF.
- 줄에는 짧은 이름을 보여 주고, 저장값(워크플로·parameters)은 전과 같이 파일 이름 그대로다.
- 색인·미리보기 캐시는 ComfyUI 의 user 폴더에 둔다.

## 1.18.0 changes

SnapRef v2a stable (`0ppxnhximxr/snapref-v2a`, 11-09: `snapref_v2a.safetensors`, an optional `snapref_v2a_fp8.safetensors`,
and the node in `comfyui/snapref/`, which replaces the preview node in `custom_nodes/snapref`).

- The released node fits a 28-block adapter onto Anima 2.9B's 40 blocks by itself (the 12 inserted blocks run without it), so
  on 2.9B `AIStudioAnimaReference` now hands SnapRef the original file; `reference_layout.py` still writes the `<name>__52b`
  copy for 3.8B, which the node does not fit, and both copies for Ref Adapter, whose node fits nothing.
  `studio_model_nodes._snapref_native_layouts()` reads that from the installed node (`_INSERTED_29B`), so an older node keeps
  getting the `<name>__40b` copy as before. The original 28 blocks land on the same positions either way; only the inserted
  blocks differ (our copy filled them with the block before).
- A third picture of the same character: role `reference_image_3` (a LoadImage next to `reference_image_2`), node inputs
  `image_3` and `weight_3`; the panel opens its box once the second picture is in.
- `multi_layout` (`separate` / `stitch`, panel row 여러 장): several pictures encoded one by one, or side by side in one picture
  (as Image Stitch; the per-picture weights do not apply then and the panel hides them). `use_batch` stays out: the panel
  feeds each picture through its own node.
- The new inputs sit after the old ones, so a saved workflow keeps its widget values; a workflow from before this version
  shows two picture boxes. They need the v2a node; an older node names itself as too old when one is set.

## 1.17.0 changes

Four ways to keep what the prompt asks for when a LoRA is on (`studio_adherence.py` holds the rules,
`studio_adherence_nodes.py` the nodes). All are off by default, all go into the PNG's `parameters`, and each has an X/Y/Z axis
for a before/after grid.

- LoRA card, **Base 먼저**: the main sampler's first N % of steps run without the LoRAs (below 100 % the last step always keeps
  them). `AIStudioLoraControl` (role `lora_ctl`, after the LoRA nodes) notes which patch entries the LoRAs added, against the
  MODEL before them (`sched`), and leaves the split under `model_options["ai_studio_lora_schedule"]`. `ForgeNeoKSamplerCNS` then
  runs two ComfyUI sampling runs, the base MODEL's and the LoRA MODEL's, so ComfyUI loads and patches each the usual way, but
  both get the whole schedule: only the innermost sampler function is cut (`split_sampler_functions`). The second run takes the
  first run's latent at the cut, its noise sampler (one seeded stream, or one Brownian tree over the whole schedule) and the
  step offset `sam_extra_step_offset` (Dy samplers), so Detail Daemon, DAVE, S², CNS, CFG 스케줄, 단어 주목 and the preview see
  one run. Hires, SAM3, post and inpaint passes keep the LoRAs, and so does a LoRA's text encoder part. Refused with SPEED,
  Spectrum and the samplers SPEED cannot cut either (Restart, UniPC, DPM fast/adaptive); a masked latent is sampled in one run.
- LoRA card, **교차 어텐션 제외**: the same node drops the LoRA entries of Anima's text path, the DiT's `cross_attn` layers and the
  whole LLM adapter (with `+변조` also `adaln_modulation_cross_attn`), in every pass. MOSS and Krea2 have no such layers: the pick
  is greyed there.
- Extension **CFG 스케줄** (`AIStudioCFGSchedule`, role `ext_cfg_schedule`): a `PREDICT_NOISE` wrapper sets the guider's CFG per
  step, from `start_cfg` at the first step to the panel's CFG at `end_percent` (코사인 / 선형 / 계단); everything downstream (APG,
  Skimmed CFG, Optimal Scale) sees it as the run's CFG.
- Extension **단어 주목** (`AIStudioWordEmphasis`, role `ext_emphasis`, Anima): the listed words' T5 tokens get `multiplier` times
  their cross-attention weight between `start_percent` and `end_percent` of the steps. An `extra_conds` object patch writes each
  positive cond's logit offsets (zeros for the negative, so both still batch), an `APPLY_MODEL` wrapper passes them on inside the
  window, an `attn2_patch` marks each cross-attention call (Cosmos runs it for those only) and an `optimized_attention_override`
  runs the marked calls through PyTorch SDPA with the offsets as an additive mask (other calls go to the attention pick as
  before). Prompt weights `(word:1.2)` scale the token's value instead. Not on 3.8B (its connector builds the context from
  other tokens); with no words the node is bypassed.
- CFG 스케줄 and 단어 주목 sit between SPEED and the sampler, so only the main pass (or the inpaint detailer in its place) has
  them. Their % counts steps of the run's schedule (`step_progress`; a re-published SPEED list is followed to the run's own).
- A setting that cannot act on the run (Base 먼저 on inpaint, 교차 어텐션 off Anima, 단어 주목 on 3.8B or without words) is
  greyed or named in a notice, left out of `parameters`, and an X/Y/Z axis of it is refused.
- Older workflows lack the three nodes: the LoRA card greys its settings out and the extensions say so; open
  `AI Studio Anima.json` again.

## 1.16.0 changes

Opening another workflow no longer costs the settings: 설정 가져오기 on the EXIF panel brings them back from any image.

- A studio image keeps the panel and the X/Y/Z panel of its run in ComfyUI's `workflow` text, and `studio_settings.js` puts
  them back as they were: prompt boxes, wildcards, the seed box, extensions. An X/Y/Z cell gives the plot's base, not the cell.
  The tab and the i2i image stay, since they are where the work is.
- Any other image has its infotext: `POST /infotext/parse` (`studio_infotext_read.py`, the reverse of `build_infotext`) reads the
  prompts, sampling, size, Hires, inpaint and attention keys, and the rest of the panel stays. The seed is not taken.
- A file or sampler this ComfyUI lacks keeps the panel's pick and is named in a notice.
- The gallery keeps its scroll when a thumbnail is picked; new images bring it back to its start.

## 1.15.0 changes

Five additions to the studio, all saved in the panel state and all off by default.

- Attention: a row on the model card picks the backend without restarting ComfyUI. `AIStudioAttention` sets it on the MODEL
  after DoRA, so every pass runs it and a change redoes no LoRA. `launch` passes the MODEL through. `/choices?kind=attentions`
  lists what this ComfyUI has and names what it was started with. "Forge처럼" 어텐션 now works and means PyTorch.
- Inpaint: `AIStudioInpaintDetailer`, a `ForgeNeoSAM3Detailer` in the `inpaint_detailer` role, runs every inpaint from the mask
  editor's MASK. "마스크만" is Forge's Only masked: it crops around the mask, draws at the tab's size and pastes the result into the
  picture, which keeps its size. "전체" resizes the picture to the tab's size first. Both start from the original pixels by default
  (마스크 내용) and keep every pixel outside the mask; before, an inpaint went through `VAEEncodeForInpaint`, which greys the masked
  pixels, so a denoise below 1 started from grey. The role is bypassed unless it runs; `inpaint_switch` (a lazy `AIStudioSwitch`)
  then takes its image in place of the main pass, so the main sampler does not run. `mask_blur`, `batch_size` and `tell_empty_mask`
  are that node's alone: Refine and tile take their widgets as named arguments, an inherited input would stop them.
- X/Y/Z: `EXT_AXES` in `xyz_axes.py` is one axis per setting of the extension table, grouped by extension in the axis list
  (`studio_ext.js` lists them the same way, the golden `ext_axes` pins both). A value also turns on what the setting needs, and
  an extension the family cannot run refuses the plan. Prompts, paths and file lists have no axis, and a text setting takes one
  value per line (`lines`), since its commas belong to it. `[Attention] Backend` is an axis too. An axis whose columns all build
  one prompt is named in a notice.
- Wildcards: `studio_wildcards.py` draws `__name__`, `~/name/~` and `__name:n__` by the app's rules, and `{a|b}`, `{2::a|b}`
  by Dynamic Prompts'. `POST /wildcards/expand` gives a run one state per image, each drawn from its own seed; the file list is
  `<ComfyUI>/wildcards` plus `wildcards:` entries of `extra_model_paths.yaml`. The prompts' `Template` and `Negative Template` go
  into `parameters`. `__` in a prompt box lists the names.
- NegPiP on MOSS: `CLIPNegPip` patches MOSS as well, so the switch opens there. MOSS has its own switch, `moss_negpip`, off by
  default, because its tokenizer then reads every parenthesis as a weight. Krea2 stays greyed: no pack patches it.

## 1.14.0 changes

The X/Y/Z plot has a LoRA axis (`xyz_lora.py`, `web/ai_studio/xyz_lora_view.js`), which takes a block of rows instead of a
value box. The first row names the `<lora:...>` tag to look for, exactly, so other LoRAs of the prompt stay as they are. Every
row gives a column, or one column per epoch: from the row's file to a given number, or to the run's last file, the one
without a number. A row can set its strength and a new trigger, which replaces the 찾을 말 text, goes behind the prompt tag
holding that text, or to the front of the prompt when the box is empty; `-` removes the text. Extra-network tags are left
out of that search: a trigger is usually also the start of the LoRA's file name. The last file's epoch number is the
`ss_epoch` of its header, else one saving interval after the others. A problem comes back in the plan's `errors` and no cell
is made: an epoch before the row's file or past the run, a tag, text or file that is not there, a name a tag cannot hold,
two axes on one tag, a trigger that changes the prompt's tags, or a finished cell that loads a column's file more often
than the prompt loaded the base (a name loads once with its last strength, and a second spelling loads the file again). The
plan's `lora_preview` lists the columns for the panel. The axis costs 0.5, so a grid changes its LoRA less often than its
steps or CFG. `/xyz/plan` no longer opens every model file on each call: `studio_choices.py` scans again only when a file
changed. `resolve_lora_name` also finds a file whose stem ends in an extension or a space, and knows `.sft`, `.pt2`, `.pkl`.

The prompt card has the app's sections, each box with its name: 선행 고정, 인물 수, 캐릭터, 작품, 작가, 프롬프트, 후행 고정
(`PROMPT_SECTIONS` in `studio_state.py`). `assembled_prompt` (twin `assembledPrompt` in `studio_logic.js`) joins them in that
order as the app joins its sections, empty ones skipped; with only the main box the prompt stays exactly as written. X/Y/Z
cells carry the joined text with empty boxes, so an axis sees all of it, and a record read from a PNG's `parameters` does
not take the panel's boxes.

## 1.13.0 changes

The studio's post-processing cards now hold Forge's settings. `studio_post_schema.py` is one table of the Hires, upscale and
SAM3 fields (key, label, range, node input); `studio_state.py` adds and clamps them, `tools/build_studio_post_schema.py`
writes the table as `web/ai_studio/post_schema.js`, and `tests/test_studio_post_schema.py` checks that every named input
exists on its node.

- SAM3: a caret on the 후처리 card unfolds seven sections in the shape of the extension rows (`web/ai_studio/post_view.js`):
  찾기, 마스크, 얼굴, 인페인트, 샘플링, ControlNet, 실행. Mask only moves the row after the detailer to the mask node's image
  output (its overlay, or with the new `plain_overlay` the picture itself), so nothing draws and a gallery run loads no model;
  Refine and tile stay out. The panel now writes
  `target_width` / `target_height` (Forge's `p.width/p.height`): an "only masked" crop is drawn at the generation size instead of
  at crop size. `ForgeNeoSAM3Detailer` and `ForgeNeoSAM3Refine` gain the optional `target_image_size`: a gallery pass and Refine
  are an img2img at the input image's size in Forge, which only the node knows. `/choices` gains `controlnets` and
  `face_models` (absolute paths, Forge's `models/adetailer` included).
- SAM3 runs in bf16 by default, as Forge does on CUDA; `auto` on a machine without CUDA falls back to fp32.
- A `.safetensors` SAM3 file in the Hugging Face transformers layout (`detector_model.*`) is left out of the list and refused:
  Easy SAM3 loads with `strict=False`, so it ran on random weights, found nothing and finished in a blink. An empty mask now
  sends `aistudio.sam3_empty`, and the studio says so.
- `ForgeNeoHiresFix`: the optional `tile_size`, `tile_overlap` and `size_step` (Forge's Resolution Step; 0 = one latent cell, and
  halves now round up as in Forge, so a size can differ by a cell from 1.12.0), `latent:nearest`, `latent:bilinear antialiased`, `latent:bicubic antialiased`, `Lanczos` and `Nearest`. One size box alone
  keeps the aspect. The panel adds the pass's own CFG, Shift, scheduler, size, VAE, prompt and negative, steps 0 = the main steps,
  and shows the size the run ends at.
- `AIStudioUpscaleImage`: the optional `resize_mode` (Scale by / Scale to), `max_side_length`, `width`, `height`, `crop`,
  `model_name_2`, `upscaler_2_visibility`, `color_correction`, `tile_size` and `tile_overlap`; `Lanczos` and `Nearest` need no model
  file. Picking an upscaler sets the factor in its name, as Forge does. Colour correction needs opencv-python, which ComfyUI does
  not ship; the node says so before it upscales.
- `studio_upscale.py` holds both nodes' upscaling: the model runs again until the picture reaches the target (4 passes at most),
  then Lanczos, to a multiple of 8. Core's `ImageUpscaleWithModel` hard-codes its tiles, so `model_pass` repeats that node with
  them as arguments; an older ComfyUI without `upscale_model.patcher` still goes through the core node.
- The panel: the prompt, model, LoRA and 후처리 cards and the extension groups stack one per line, so a long LoRA name fits. 시드
  gains ♻ (the seed of the image picked in the gallery, as in Forge) and 랜덤; only -1 draws a seed. SAM3's prompt box takes two
  lines and states sam-extra's grammar (`,` merges into one mask, `/` is a pass of its own). Forge처럼 now starts off; a saved
  panel keeps its own switch.
- `parameters` gains Forge's keys for all of this (`Hires CFG Scale`, `Hires resize`, `Postprocess upscaler`, `SAM3 Enable`, the
  `SAM3 Use ...` switches, ...), and latent upscalers carry Forge's names (`Latent (bicubic)`).
- A ControlNet preprocessor without a threshold input now ignores the thresholds, as Forge's do, instead of stopping the run.

## 1.12.0 changes

Three additions to the studio's result side, all from Forge:

- 갤러리 자동 비우기 (a pill under the gallery buttons, saved in the result view's `view` widget, off by default): a
  generation's images replace the gallery, once per run, when the first of them arrive. A stopped or failed run leaves the
  last images in place, the 업스케일 / Hires / SAM3 buttons keep the other images, the XYZ 격자 tab keeps its grid. No file is
  deleted.
- 걸린 시간 in the result header (Forge's Time taken): from the 생성 click to the run's last image, for one image or a whole
  X/Y/Z plot. The `running: false` event of `run_controller.js` carries it as `elapsed` (ms; null when no image was made).
- `AIStudioExifView`, a fourth UI node right of the X/Y/Z panel (Forge's PNG Info): the gallery's picked image, or a file
  dropped on the panel or opened with its button, and the text that file carries. `web/ai_studio/studio_exif.js` reads PNG
  text chunks and the EXIF block of JPEG, WebP and PNG files (`UserComment` with Forge's `UNICODE` prefix, `Comment`, the
  text tags of IFD 0). Files are read in the browser and never uploaded. An older workflow gets the panel by adding the node
  by hand or opening `example_workflows/AI Studio Anima.json` again.
- SnapRef v2a previews (`snapref_v2a_pre1`, `snapref_v2a_pre2`, from `0ppxnhximxr`; the stable release came in 1.18.0) work like
  v1a in the panel's file list and get the same block-layout copies. The panel adds 충실도 (`fidelity`, shown with SnapRef's guidance off, which the node
  ignores otherwise), a second picture of the same character (role `reference_image_2`, node input `image_2`) and each
  picture's weight (`weight_1`, `weight_2`). These need the SnapRef node published with v2a; an older node still runs
  everything else and names itself as too old when one of them is set. A workflow from before this version shows one
  picture box.

## 1.11.0 changes

The studio now runs three model families on one workflow, picked by the checkpoint's file name: `moss` -> MOSS-Image,
`krea` -> Krea2, anything else -> Anima. Models load through core `UNETLoader` / `CLIPLoader` (`type` follows the family).

- Changing family keeps the old family's TE, VAE, sampler, scheduler, steps, CFG and Shift in `family_memory` and brings
  back the new family's, or its defaults (MOSS: euler, sgm_uniform, 50 steps, CFG 3, Shift 5; Krea2: euler, simple,
  Shift 1.15, Raw 20 steps CFG 3, Turbo 8 steps CFG 1).
- The extensions that reach into Anima's blocks are greyed out on the other families; X/Y/Z refuses to mix families in one
  grid. NegPiP stayed Anima-only here until 1.15.0.
- `AIStudioMossStream`: MOSS-Image's fp32 residual stream, from the separate
  [ComfyUI-MOSS-Toolkit](https://github.com/sorryhyun/ComfyUI-MOSS-Toolkit) pack (Apache-2.0, not bundled). On
  SageAttention or Flash its fp32 text blocks attend through PyTorch (1.30.1).
- `AIStudioTextEncoderLoader`: core `CLIPLoader`, plus MOSS text encoders saved with bare key prefixes, which core's
  detection reads as an empty SD1 CLIP.
- `AIStudioAnimaReference`: character / style reference, either SnapRef (`SnapRef` node from
  `0ppxnhximxr/snapref-v1a`) or [ComfyUI-Anima-Ref-Adapter](https://github.com/ElectronGirl/ComfyUI-Anima-Ref-Adapter)
  (Apache-2.0). Their weights are non-commercial and never bundled. They were trained on Anima base (28 blocks);
  `reference_layout.py` remaps a file along the block lineage plain LoRAs use for 2.9B / 3.8B and saves the copy once next
  to the original (`<name>__40b`, `<name>__52b`). SnapRef refuses PAG, and a Ref Adapter v2 file runs without DAVE, SLG and SEG.
- `AIStudioKrea2Reference`: an edit LoRA (`krea2_identity_edit_v2`, `krea2_general_edit_v2`, `QuadView_krea2_v1`, ...)
  through [comfyui-krea2edit](https://github.com/lbouaraba/comfyui-krea2edit) (Apache-2.0, not bundled).
- `ForgeNeoModelSamplingShift` keeps a flux-type predictor (Krea2 has no timestep multiplier).
- MOSS LoRAs from other trainers are converted through ComfyUI-MOSS-Toolkit's `lora_compat` when it is installed; a MOSS
  LoRA that patches nothing stops the run. The panel's size step is 16 on MOSS (16x latents).

## 1.10.0 changes

The Anima studio: a Forge-WebUI-like Anima generation screen inside ComfyUI (t2i, i2i, inpaint, Hires fix, upscale,
SAM3 detailer and a Forge-style X/Y/Z plot), opened from `example_workflows/AI Studio Anima.json` (ComfyUI lists it
under the pack's example workflows). Everything is for custom workflows only: the app compiler emits none of it.

- NegPiP: the studio runs `ForgeNeoNegPip` after the LoRAs (a switch on the prompt card). It needs the separate
  [ComfyUI-ppm](https://github.com/pamparamm/ComfyUI-ppm) node pack (`CLIPNegPip`, AGPL-3.0, not bundled); without it
  the switch is greyed out.
- Extensions: the workflow's "④ 확장" row and its neighbours hold the pack's guidance suite, Optimal Scale, Skimmed CFG,
  Detail Daemon, SPEED, ER SDE values, LoRA block weight, VAE 2x, VAE DeGrid, PiD, SAM3 Refine and SAM3 tile repair in
  the app compiler's order, bypassed until switched on. Detail Daemon has one node per pass and SPEED one per main pass,
  as the compiler adds them. SAM3 Refine replaces the SAM3 detailer when on (the app's post run swaps them the same
  way), and tile repair takes Refine's applied mask. The panel's "확장기능" group is drawn from the table:
  `web/ai_studio/ext_schema.json` (what Python reads) and its `ext_schema.js` twin (what
  the JS imports) are generated from the app's specs by `tools/build_studio_ext_schema.py`. ADetailer, character
  reference and Colorcraft (its chain is compiled by the app's `core/colorcraft.py`) are not part of the studio.
- New nodes `AIStudioLoraStack`, `AIStudioSaveForge`, `AIStudioUpscaleImage`, `AIStudioPromptEncode`, `AIStudioSwitch`
  and the three UI nodes `AIStudioPanel`, `AIStudioResultView`, `AIStudioXYZView` (see "Custom ComfyUI workflows
  only"). The UI nodes have no outputs and are never run.
- `ForgeNeoKSamplerCNS` and `ForgeNeoHiresFix` take the optional `forge_noise` input (default off, so saved graphs and
  the compiler are unchanged). What the "Forge-like" switches match and what they do not: `studio_forge_parity.md`.
- Web extension `web/ai_studio` (ComfyUI serves it through the pack's `WEB_DIRECTORY`): the panel, result/gallery and
  X/Y/Z views, the run controller (the panel state is written into the engine nodes when ComfyUI builds the prompt, so
  the 생성 button and Ctrl+Enter both use it; 정지 interrupts and removes this tab's queued prompts) and the gallery
  buttons. The installer now also copies and fingerprints `.js`, `.css`, `.ttf` and `.csv` files (a change refreshes the
  install; only `.py`/`.json`/`.safetensors` changes ask for a ComfyUI restart). The repo-only `js_tests/` folder (the
  node:test files and their golden fixture) is never installed.
- HTTP routes under `/aistudio/studio` (`studio_routes.py`, JSON, mounted when ComfyUI's server exists):
  `GET /choices` (picker lists by `kind`; `sam3` lists the SAM3 checkpoints, also `sam3.1_multiplex_fp16.safetensors`,
  as `{value, label}`), `POST /xyz/plan` (the X/Y/Z cells for the panel state and axes; a planner rejection is
  `200` with `errors` and no cells), `POST /xyz/grid` (draws the grid and Z sub-grids into `output/AIStudio/xyz`),
  `GET /tags?q=&limit=` (prompt tag autocomplete: `{items: [{name, category, count, alias?, ko?, near?, about?}]}`, `limit` 1..30),
  `POST /open_output` (opens the output folder, Windows only) and `POST /to_input` (copies an output/temp/input image
  into the input folder, never overwriting), `POST /unload` (pack 1.40.0+: models out of VRAM). Images are named only by
  `{filename, subfolder, type}` inside ComfyUI's output, temp or input folder.
- Prompt tag autocomplete (`web/ai_studio/studio_autocomplete.js`, `studio_tags.py`): the prompt and negative boxes suggest
  Danbooru tags as you type (name, alias or Korean word; Tab/Enter accept only while the popup is open) and, after
  `<lora:`, the panel's LoRA files. The list is `tags/danbooru_tags.csv` (tags used 20+ times, generated by
  `tools/build_studio_tag_list.py` from the app's tag tables; read once, on the first request). Korean phrases are also
  searched by meaning when `models/tag_search` is there (`studio_tag_meaning.py`, see "1.38.0 changes").
- X/Y/Z plot written from a behavior description of Forge Neo's script (`xyz_axes.py`, `xyz_values.py`, `xyz_plan.py`,
  `xyz_grid_draw.py`; none of Forge's AGPL-3.0 code): the legend uses `fonts/Roboto-Regular.ttf` (Apache-2.0,
  `THIRD_PARTY_NOTICES.md`).
- SAM3: a requested precision is kept for files whose name says `fp16` (Easy SAM3 forced fp16 for
  `sam3.1_multiplex_fp16.safetensors`).
- The example workflow is generated by `tools/build_anima_studio_workflow.py` (the node roles come from
  `web/ai_studio/studio_roles.js`); edit the builder and regenerate rather than editing the JSON by hand.

## 1.9.0 changes

New `ForgeNeoMossSpectrum` ("Forge Neo MOSS Spectrum (Spectrum-KSampler)", MODEL -> MODEL, custom workflows only):
the Spectrum feature forecasting of the "KSampler (Spectrum for MOSS)" node of
[sorryhyun/ComfyUI-Spectrum-KSampler](https://github.com/sorryhyun/ComfyUI-Spectrum-KSampler) at `ff25e70` (MIT)
for MOSS-Image models from the `moss-image` loader. The app compiler does not emit it.

- After a warmup, most steps skip the DiT's blocks: the image tokens entering `final_norm_video` are forecast per
  conditioning branch from the steps that ran (Chebyshev degree 3 ridge 0.1 over the step index, blended with a
  first-order Taylor step, w 0.3) and only MOSS-Image's own head runs (time embedding, head modulation, final norm,
  final linear; restated from the moss-image node, Apache-2.0). The schedule is upstream's: warmup 6, the last 3
  steps actual, a window from 2.0 growing by `flex_window` after each actual step. At 50 steps `flex_window`
  0.25 / 0.5 (default) / 1.0 run the model on 22 / 19 / 16 steps.
- Inputs: `enabled` (default on), `flex_window` (0-2, step 0.05), `warmup_steps`, `tail_actual_steps`; advanced
  `window_size`, `blend_w`, `cheby_degree`, `ridge_lambda` with upstream's defaults. No steps input: the step
  count is the sampler's sigma list (`len(sample_sigmas) - 1`) and the step index is the sampler's sigma looked
  up on it (the sigma Detail Daemon noted before scaling it, when Detail Daemon runs). A call whose sigma is not on
  the list (second-order midpoints) or lies behind the current step (restart) runs the model and changes nothing;
  the one exception is the run's first sigma when the sampler moves it just below the list's first (ComfyUI's SDE
  and exponential samplers on a flow model, e.g. `dpmpp_2m_sde`, `er_sde`, the flow ODE entries): it is step 0, as
  upstream counts it. A branch records one observation per step: Heun's corrector at the next step's sigma begins
  that step, and the step's own call then runs the model without a second one (two at one step would blow up the
  Taylor step). A branch is forecast only once it has `cheby_degree` + 2 observations (5 by default): a negative
  that starts mid-run runs the model until then.
  Upstream's flow shift, uncond block skip and `torch.compile` are not part of the node: use `ModelSamplingSD3`
  and `SkipLayerGuidanceDiTSimple` (its separate cond and uncond calls get their own forecasters).
- Every sampling run of the patched MODEL starts fresh (a Hires pass, a SAM3 or ADetailer detailer pass), and
  when it ends every forecast tensor is released (upstream keeps them on the MODEL until the next run). The
  capture hook exists only during a forward that runs the model. One console line per run:
  `[MOSS Spectrum] 19/50 steps ran the model, 31 forecast (…)`.
- Hooks: an `APPLY_MODEL` and an `OUTER_SAMPLE` wrapper (key `ai_studio_forge_parity.moss_spectrum`) that chain
  with other nodes' wrappers; `model_function_wrapper`, post-CFG and sampler wrappers are untouched. The pack's
  Anima SPEED steps aside on a MODEL with it, and Euler (SMEA) Dy (CFG++) runs without its sub-steps, as both do
  for ComfyUI Spectrum. They find this node by its own wrappers only: other wrappers whose name says "spectrum"
  (upstream's Anima modulation guidance, DCW) leave SPEED and Dy on.
- A MODEL that is not MOSS-Image is returned unchanged with one warning.

New `ForgeNeoDoraInferenceMode` ("Forge Neo DoRA Inference Mode (sam-extra)", MODEL -> MODEL, custom workflows
only): the "DoRA 추론 방식" (DoRA Inference Mode) of the sam-extra Forge extension (v0.34.0) for the DoRA patches
already on a MODEL. Its fp32 merge builds on sam-extra's own code (`decompose`, `_can_return_fp32`, `_is_oom`):
sam-extra (GPL-3.0-only) parts written by the same author (UR-al), licensed to this pack under the MIT License by that
author (`THIRD_PARTY_NOTICES.md` "DoRA inference mode (pack 1.9.0)"). The app compiler does not emit it.

- Why: ComfyUI merges a LoRA/LoCon, LoHa, LoKr or GLoRA file that carries `dora_scale` with `weight_decompose`. On
  the output axis (`dora_scale` [out, 1], LyCORIS' default) it divides by the norm of the original weight `||W0||`,
  where LyCORIS trained with `||W0 + dW||`, and it computes in fp16 (full load on most GPUs) or the model's
  bf16/fp16 (dynamic VRAM, lowvram) with that dtype's eps. On the input axis (`[1, in]`) the formula is the same and
  only the precision differs.
- `mode`, sam-extra's four in its order: `LyCORIS fp32 (as trained)` (default): LyCORIS' `apply_weight_decompose`
  operation for operation in fp32 — `(W0 + dW) * r`, `r = m / (||W0 + dW|| + eps)` per row (output axis) or per
  column (input axis) with LyCORIS' `vector_norm` and fp32 eps, then its `1 * (r - 1) + 1` (which rounds when `r` is
  outside [0.5, 2]) — so at strength 1 the LyCORIS training merge bit for bit (checked on CPU against LyCORIS 3.2's
  `get_merged_weight` for LoCon and LoKr and its training forward for LoHa and LoKr), rounded once to the stored
  dtype. It starts from the `W0` ComfyUI hands the patch: on ComfyUI's GPU full-load path that is its copy in
  `lora_compute_dtype` (fp16 on most GPUs), lossless for fp16 and fp8 checkpoints and practically for bf16 ones (only
  values below fp16's normal range lose bits), while an fp32-stored weight keeps fp16's rounding of `W0` (so does
  ComfyUI's stock merge). `Forge/Comfy fp32`: ComfyUI's formula (`||W0||` on the output axis) in fp32, sam-extra's
  operations; `Forge/Comfy (stock)`: ComfyUI's own merge (also undoes an earlier mode of this node on the same
  MODEL); `DoRA off (no magnitude)`: `dora_scale` ignored, merged like the same file without it (`W0 + s*dW`, the
  magnitude learned in training is lost). `enabled` off returns the MODEL unchanged.
- Strength (the LoRA loader's) blends the fp32 modes as Forge and sam-extra do: `W0 + s*(W_dora - W0)`, so 0 is the
  MODEL without the LoRA. LyCORIS' own multiplier (all of `dW`, only the magnitude scaled) is not followed. `dW` is
  computed in fp32 by ComfyUI's own adapter code whatever dtype ComfyUI merges in (on Forge's lowvram path sam-extra
  receives it in the storage dtype).
- How: the node clones the MODEL and replaces only the clone's DoRA adapters with subclasses of their ComfyUI classes
  that carry the mode (a class attribute, so the adapters LowVramPatch rebuilds keep it), and gives the clone a new
  `patches_uuid` (ComfyUI merges again and dynamic VRAM drops its cached weights). No ComfyUI function is patched. Put
  the node after the LoRA loaders: LoRAs loaded after it, other MODELs and the CLIP's patches (text-encoder DoRA;
  sam-extra's Forge hook is global and covers them) merge the stock way. Its MODEL input is `model` and its ID has no
  "lora", so the app keeps it in an Anima custom workflow's model chain.
- ComfyUI's full-load path gets the fp32 result and rounds it once (`stochastic_rounding`, a plain cast for
  fp16/bf16); offset patches (fused qkv) and LowVramPatch are written in place in the weight's dtype. LowVramPatch
  merges per forward unless dynamic VRAM keeps the result. Besides the weight the fp32 merge holds at most two fp32
  copies of the layer (ComfyUI's adapter hands `dW` over before it would add it, and the merge is written into it):
  as many as ComfyUI's stock full-load merge, twice its LowVramPatch merge in bf16/fp16. A failure merges that patch
  the stock way; an OOM empties the cache first, also one that ComfyUI's adapter logs and swallows while building
  `dW` (it then hands no delta over). OFT/BOFT (as in sam-extra) and a LoRA with `reshape_weight` stay stock;
  bypass LoRA loaders and hook LoRAs (`CreateHookLora`) are not MODEL patches and are not affected. The sam-extra
  accordion's inserted-block policy (Anima block up-conversion) is not part of the node; the pack's Anima loaders
  copy blocks as they are.
- Console: one line when the node runs, `[DoRA mode] LyCORIS fp32 (as trained): 240 DoRA patches merge with ...
  (LoKr 240)` (ComfyUI caches the node, so a re-queued prompt does not repeat it). The clone also carries an
  `OUTER_SAMPLE` wrapper (key `ai_studio_forge_parity.dora_infer_mode`) that gives each sampling run of that MODEL a
  fresh account, as sam-extra counts per generation, and ends it with `... 240 DoRA patches merged this run` (plus
  the merge count when LowVramPatch merges per forward) and, if any, `... 3 merges fell back to the stock way this
  run - first cause: ...`. A fallback is also logged when it happens, once per kind per run. A run that merges
  nothing (the weights stayed loaded) prints nothing. A MODEL without DoRA patches is returned unchanged with one
  warning.

## 1.8.0 changes

SAM3 "search inside faces only" (face crop) of the sam-extra Forge extension (v0.34.0, with the crop growth of
v0.34.1 as fixed before its release, sam-extra commit b815f68) in `ForgeNeoSAM3Mask`. The code is sam-extra's own: sam-extra (GPL-3.0-only) parts written by the
same author (UR-al), licensed to this pack under the MIT License by that author (`LICENSES/sam-extra-MIT.txt`,
`THIRD_PARTY_NOTICES.md` "SAM3 face crop (pack 1.8.0)"). The pack never imports the extension; the installed
extension is the test oracle on CPU (`tests/test_comfy_sam3_face_crop.py`).

- New optional inputs `face_crop` (default off), `face_crop_model` (default `face_yolov8n.pt`) and
  `face_crop_confidence` (default 0.3, 0–1) — the extension's three SAM3 Mask settings. Off (or left out) is the
  node's run without them, unchanged.
- On: an ultralytics YOLO box model finds the faces (`sam3_face_detect.py`: the extension's call
  `YOLO(file)(image, conf=…, device=…)`, `"cpu"` when SAM3 runs on the CPU, otherwise ultralytics' current CUDA
  device; nothing is downloaded). Each face box is widened (20 % sides and bottom, 40 % top), made square and pushed
  inside the image, and SAM3 runs only in those crops, every Detect token and then the Exclude tokens in the crop
  widened by Outline + Dilation. Pieces are pasted back at image coordinates and each gets an owner face (pieces cut
  at a crop edge are grouped with their continuation in a neighbouring crop). A token whose own pieces reach an
  inner crop edge (hair) runs again on a crop grown toward that side, at most twice per face and token. Of a grown
  crop only the pieces that overlap the earlier result are used (a piece that only came into view there, such as
  another person's hair, is dropped with its box and score); a grown crop that keeps nothing keeps the earlier
  result, and two faces grown to the same crop ask SAM3 once. Individual gives one mask per group and face (left
  to right), Combined
  their union; Convex Hull, Outline, Dilation, the hand-drawn mask and Exclude follow in the extension's order
  (`sam3_face_crop.py`, `sam3_face_crop_run.py`). Without a face in any image SAM3 is not loaded and the mask is
  empty, like a run that found nothing. SAM3's object masks come from Easy SAM3's `obj_masks` output, each cut to
  its box like the extension's `_clean_split_masks`. Like the extension, SAM3's image backbone runs once per crop:
  the node hands Easy SAM3 a processor that encodes a crop once and gives every token a copy of that state (Easy SAM3
  alone encodes the image twice per prompt); with Outline + Dilation 0 a grown face's Exclude is searched on its
  last grown crop while that crop is encoded.
- A missing face detector (model file not found, ultralytics not importable, a name ultralytics would download)
  does not fail the prompt: as the extension saves the image without SAM3 (`SAM3 Error: FaceDetectorUnavailable`),
  the node returns empty masks (not the hand-drawn one either), report status `face_detector_unavailable` with the
  reason in `error`, and does not load SAM3.
- The model is an absolute path (the app sends its Forge `models/adetailer` file, like the SAM3 checkpoint) or a
  file name found in ComfyUI's `ultralytics_bbox`/`ultralytics` folders (Impact Subpack), `models/ultralytics/bbox`,
  `models/ultralytics` or `models/adetailer`.
- ultralytics is not a ComfyUI dependency. The informational `face_crop_detector` COMBO publishes whether this
  ComfyUI can import it (`ultralytics` or `(ultralytics not installed)`; nothing sets it). The app reads it from
  `/object_info`: its SAM3 card refuses to switch face crop on without it, and the compiler refuses a face-crop graph
  for a pack before 1.8.0 or a ComfyUI without ultralytics, with the reason. The app sends the three inputs only
  for a request with face crop on, so other graphs are byte-identical to 1.7.0's.
- The report JSON gains `face_crop` (the extension's artifact meta: model, confidence, faces with box, score,
  crop and the grown crops) and `face_crop_status` (its console line), a list per image for a batch; the overlay
  draws the face crops (orange, 2 px with the face score) and grown crops (1 px) before the SAM3 boxes. The
  console shows the extension's `[-] SAM3: face crop …` lines.
- An IMAGE batch runs per image with that image's faces; Individual pass k holds every image's k-th mask (empty
  where an image has fewer).
- `invert` is decided per batch row (every node path): an image that found nothing, or a zero row that only pads an
  image with fewer Individual masks, stays empty instead of becoming a full-frame mask (Forge inverts per image and
  has no empty pass). One image is unchanged.

## 1.7.0 changes

Four features of the sam-extra Forge extension on ComfyUI: Extra Schedulers, Extra Samplers and
Anima SPEED (sam-extra v0.33.0), Colorcraft (sam-extra v0.32.1). Much of the code is sam-extra's
own: sam-extra (GPL-3.0-only) parts written by the same author (UR-al), licensed to this pack
under the MIT License by that author (`LICENSES/sam-extra-MIT.txt`). The rest is the pack's own
or comes from permissive upstreams; `THIRD_PARTY_NOTICES.md` names the reused functions and the
upstreams. The pack never imports the extension. The installed extension is the test oracle the
pack is compared with, bit for bit on CPU.
The app installs the pack before its next ComfyUI generation and restarts a ComfyUI it started
itself; restart a ComfyUI you started yourself.

- **Extra Schedulers** (sam-extra v0.33.0 "Extra Schedulers (sam-extra)"): the nine schedulers sam-extra adds
  to Forge's "Schedule type" list are registered in ComfyUI's KSampler scheduler table under their Forge
  names — `cosine`, `cosine_exponential`, `phi`, `laplace`, `karras_dynamic`, `custom`,
  `react_cosinusoidal_dynsf`, `flow_cosmos_rho7`, `flow_cosmos_dynamic` — so the app's base,
  Hires, ADetailer (Impact FaceDetailer), SAM3 and custom-workflow samplers all build the schedule Forge
  builds for the same steps and sigma range (`extra_schedulers.py`, pure part `extra_schedulers_math.py`).
  A name another node pack (or a future ComfyUI) already provides is never replaced: it is skipped, logged
  once and left out of the pack's `owned_names`, and the app refuses a graph that needs it.
- New `ForgeNeoExtraSchedulers` (MODEL -> MODEL; inputs `custom_mode`, `custom_expression`,
  `custom_sigmas`, `laplace_mu`, `laplace_beta`, `flow_cosmos_rho`, `flow_cosmos_sigma_max`,
  `flow_cosmos_sigma_min` = the extension's block of eight values (v0.33.0 appended the last three; an
  older five-value block gives them their defaults), plus the informational `owned_names` COMBO): the
  values `laplace`, `custom`, `flow_cosmos_rho7` and `flow_cosmos_dynamic` use (the last two share the
  three Flow Cosmos values), carried on a private copy of the MODEL's
  `model_sampling` (a scheduler handler receives nothing else). Every later sampler of that MODEL — the
  pack's nodes, stock `KSampler`/`KSamplerAdvanced`, `BasicScheduler`, Impact's module-level
  `calculate_sigmas` — sees them; the pack's flow shift keeps them (every Hires pass with Shift > 0) and a
  Hires checkpoint/UNET override gets them too. A ModelSampling* node placed *after* it drops them: the
  app inserts the node after its own flow shift.
- Bit-for-bit with the installed extension on CPU (`tests/test_comfy_extra_schedulers_parity.py`: settings
  coercion, a 219-text expression corpus with the same messages, sigma lists with Forge's interpolation,
  every float32 schedule over n x sigma ranges x mu/beta x rho grids, Flow Cosmos rho7 and Flow Cosmos
  Dynamic on flow and eps/v models over a ρ x σ̃ grid incl. values past the node's ranges (same errors and
  texts); real-ComfyUI tier
  `tests/test_comfy_extra_schedulers_runtime.py`). A schedule that cannot be used stops the run with the
  extension's English message (ComfyUI shows it as the sampler node's error), like Forge.
- **Extra Samplers** (sam-extra v0.33.0 "Extra Samplers"): twelve of the 18 samplers sam-extra adds to Forge's
  sampler list are registered in ComfyUI's KSampler sampler list under sam-extra's own names (its first aliases) —
  `er_sde_reverse_time`, `er_sde_ode`, `er_sde_tunable`, `dpmpp_4m_sde`, `euler_dy_cfg_pp`, `euler_smea_dy_cfg_pp`,
  `euler_dy`, `euler_smea_dy`, `dpmpp_2m_flow_ode`, `dpmpp_2m_heun_flow_ode`, `dpmpp_3m_flow_ode`, `restart_flow`
  — and a thirteenth, `ipndm_v_fixed`, is sam-extra 0.33.1's IPNDM_V (next item), so the app's base, Hires,
  ADetailer (Impact FaceDetailer), SAM3 and custom-workflow samplers find them by name
  (`extra_samplers_register.py`). The other five are ComfyUI's own (`dpmpp_2m_sde_heun`, `uni_pc_bh2`,
  `cfgpp_ud10_ab` from ComfyUI v0.35.0, `ipndm`, `deis`): the app only maps the Forge label. A name another
  node pack already provides is never replaced (e.g. Koishi-Star's own node registers `euler_dy`/`euler_smea_dy` with
  its always-churn rule): it is skipped, logged once and left out of the pack's `owned_names`, and the app refuses a
  graph that needs it. `dpmpp_4m_sde` and `dpmpp_3m_flow_ode` join `KSampler.DISCARD_PENULTIMATE_SIGMA_SAMPLERS`
  (Forge's option of those entries). Impact's FaceDetailer (ADetailer, the SAM3 restore-face pass) builds its sigmas
  with its own discard list, so for those two the pack hands it `scheduler_func_opt`
  (`extra_samplers_register.impact_scheduler_func`): the same sigmas as KSampler's (one step more, the penultimate
  dropped), as Forge discards on the ADetailer pass too.
- **IPNDM_V fix** (`ipndm_v_fixed`, `extra_samplers_ipndm.py`): ComfyUI's `ipndm_v` and sam-extra's IPNDM_V up to
  0.33.0 carry an upstream (zju-pi) typo in the fourth-order weight — `h_{n-1}/h_{n-2}` where the third divided
  difference needs `h_{n-2}/h_{n-3}` — so the weights do not sum to 1 where the step ratio changes: about -174 at
  step 15 (0-based) of Anima's Linear Quadratic 28-step list, and the image turns to green noise. sam-extra 0.33.1
  fixes that one factor — a consistency fix, not a cure for Linear Quadratic: with it the image is no longer green
  noise but still burnt and smeared on Forge and on ComfyUI (2026-10-05 GPU check). That list's step size jumps
  ×3.71, ×2.46, ×1.59 after 14 tiny steps, and any step-size-aware fourth-order extrapolation weights the old
  derivatives up to about 155 there (the exact variable-step Adams–Bashforth weights reach 117) — a sampler ×
  scheduler combination. Use IPNDM_V with Simple (Normal is coherent but grainy), or IPNDM, which is fine on Linear
  Quadratic. The pack never replaces ComfyUI's core `ipndm_v`, so it registers the fixed sampler as
  `ipndm_v_fixed` and the app sends Forge's "IPNDM_V" there (the label and the core name fold to the same key, so
  the app's passes never run the core one). Two other upstream inaccuracies are kept on purpose (`temp1`'s
  parenthesisation, the sign of `temp2`'s second term — the weights still sum to 1). The result equals sam-extra
  0.33.1's IPNDM_V bit for bit on every list. Where the step ratio is constant (equal steps, geometric lists) its
  weights are ComfyUI's `ipndm_v` ones in exact arithmetic, and the latents ComfyUI's bit for bit only when the step
  sizes are exact in binary (power-of-two equal steps, halving or doubling lists); float32/float64 linspace or
  geometric schedules differ at rounding level.
- New `ForgeNeoExtraSamplerSettings` (MODEL -> MODEL; inputs `max_stage`, `eta`, `noise_window`, `noise_start`,
  `noise_end` = the extension's block, plus the informational `owned_names` COMBO): the ER SDE values, carried in
  the MODEL's `model_options`, so every later sampler of that MODEL uses them; a Hires checkpoint/UNET override keeps
  them. Without the node the samplers run the extension's defaults (3, 1.0, off, 0.2, 0.8).
- Same latents as the installed extension on CPU for the same inputs (`tests/test_comfy_extra_samplers_parity.py`:
  ER SDE trio incl. the noise window, DPM++ 4M SDE, Euler (SMEA) Dy (CFG++), the DPM++ flow ODE trio, Restart (flow)
  — bit for bit on Forge's k-diffusion module; registration and node: `tests/test_comfy_extra_samplers_pack.py`;
  on ComfyUI's real k-diffusion and sampler tables on CPU, incl. `er_sde_reverse_time`/`er_sde_tunable` == ComfyUI's
  own `SamplerER_SDE` sampler and ComfyUI's `cfgpp_ud10_ab`, `ipndm`, `deis`, `dpmpp_2m_sde_heun` ==
  sam-extra's entries (`uni_pc_bh2`: the same algorithm, not claimed bit-equal), `ipndm_v_fixed` == sam-extra
  0.33.1's IPNDM_V (Linear Quadratic and random lists) and == ComfyUI's `ipndm_v` on constant-ratio lists whose
  steps are exact in binary (within rounding on ComfyUI's float `exponential` list):
  `tests/test_comfy_extra_samplers_runtime.py`). Images still differ from Forge's for the same seed: the two hosts
  draw their noise differently (ComfyUI's seeded generator / Brownian tree vs Forge's per-image streams).
- **Anima SPEED** (sam-extra v0.33.0 "Anima SPEED", Spectral Progressive Diffusion, arXiv 2605.18736):
  the early, noise-dominated steps of a pass run on a DCT-truncated coarse latent grid; at a
  transition sigma the coarse spectrum is embedded in the full grid, the new frequencies are filled
  with sigma-scaled noise and the state is rescaled by kappa. Computation modules (no torch at
  import; the MIT upstreams howardhx/speed, aoleg/ComfyUI-SPEED and
  sorryhyun/ComfyUI-Spectrum-KSampler with sam-extra's code on them, under the author's MIT
  grant — see THIRD_PARTY_NOTICES.md):
  - `speed_schedule.py` — presets (anima, flux, flux2, krea-2, krea-2-raw, z-image, wan21, custom),
    transition sigmas (delta tolerance, adaptive delta, neo_shift divisor, manual), the two plans
    (`transition`: official/aoleg, only the hand-off sigma is patched; `respace`: sorryhyun, the rest
    of the schedule is re-spaced) and the refusals (`PlanError` skip/invalid, incl. custom A <= 0 and
    non-finite A/beta as settings errors, as in sam-extra 0.32.1; a zero denominator such as `1/0` in
    the scales / manual sigmas text is a settings error too, as in sam-extra 0.33.0).
  - `speed_spectral.py` — torch-only spectral maths in float64 on the latent's device (float32 on
    MPS): cached orthonormal DCT-II basis, DCT downscale (T_Phi), amplitude-keeping resize, the DCT /
    FFT (official ca7801c9 normalization, no `/sqrt(2)`) / one-level Haar noise expansions,
    kappa / aligned time (Eq. 5/6), sorryhyun's respace arithmetic and even snap.
  - `speed_runner.py` — the segmented run around any k-diffusion `sample_*`: DCT-truncated start
    (img2img/hires starts flow-rescaled with per-seed top-up noise, sam-extra's default), coarse
    segments, expansion per image seed (numpy `default_rng(seed + (k + 1) * 10000)` for
    `transition`, `torch.Generator(seed + 10000)` for `respace` — a batch image equals the same seed
    alone), the patched schedule published after each hand-off and restored afterwards, coarse noise
    samplers from the host, the step offset for samplers that name `sam_extra_step_offset` (read
    through CNS's `_forge_neo_base`), and the status summary.
  Every plan, refusal message, transform, run output, published schedule and status equals the
  installed extension's (`tests/test_comfy_speed_parity.py`, CPU, exact).
  - `speed_nodes.py` — node **`ForgeNeoAnimaSpeed`** (MODEL -> MODEL; explicit inputs `enabled`, `mode`,
    `threshold`, `preset`, `scales`, `delta`, `sigma_divisor`, `manual_sigmas`, `adaptive`, `transform`,
    `spectrum_A`, `spectrum_beta`, `seed` (-1 = image seeds), `pass_label` (base / img2img / hires),
    `image_seed` (the generation seed), `img2img_rescale`). Settings are read with sam-extra's rules and
    messages; invalid settings leave the MODEL unchanged with an `[AnimaSPEED] … invalid settings` console
    line. The node registers a SAMPLER_SAMPLE wrapper placed ahead of Detail Daemon and behind a CNS wrapper
    already on the MODEL (the guidance suite's, which a stock KSampler/KSamplerAdvanced never re-asserts; the
    pack's sampler nodes re-assert their own): runtime order CNS -> SPEED -> Detail Daemon -> sampler on every
    sampler node.
  - Per sampling run (KSAMPLER only; UniPC / DPM fast / adaptive are skipped) the wrapper checks, like
    sam-extra: a 1-D sigma list, a 4-D/5-D latent, a flow-matching (`CONST`) model, sigma_max <= 1, no
    inpainting mask, no reference latents / `c_concat` / ControlNet / Anima ControlNet-LLLite, no ComfyUI
    Spectrum, and (ComfyUI only) no area/mask conds or several packed latents. Otherwise it plans and runs
    SPEED; a SPEED failure samples the pass again without it; an interrupt goes through. Status lines
    (`[AnimaSPEED] base: …`) use sam-extra's wording; nothing is written into the image.
  - Sampler noise stays one stream across the size changes: a sampler that takes a `noise_sampler` gets
    one generator for the run, made like ComfyUI's default one (`extra_args` seed, CPU `+1`); Brownian
    SDE samplers get a per-image tree per coarse stage (`seed + (stage + 1) * 1_000_003`) and a plain-run
    tree for the full-size tail (its range raised to an aligned hand-off sigma above the pass's range).
  - The patched schedule is published as `transformer_options["sample_sigmas"]` (tagged as re-published)
    while the run lasts. Detail Daemon follows it: inside SPEED it looks each sigma up in the published
    copy (sam-extra's Detail Daemon reads Forge's current `sampling_sigmas`), so the aligned hand-off sigma
    gets its own step's schedule value; the copied Detail Daemon node code is unchanged.
  - A Hires checkpoint/UNET override keeps the pass's SPEED patch (`hires_carry`).
  - `anima_lllite.apply_lllite` marks its MODEL (`model_options["forge_neo_lllite"]`) so SPEED steps aside.
  - The legacy `speed_*` inputs of `ForgeNeoKSamplerCNS` (the external sorryhyun SpectrumSPDKSampler
    provider) are unrelated and unchanged.
- **Colorcraft** (sam-extra v0.32.1 "Colorcraft", muerrilla/ComfyUI-Colorcraft's sampling-time colour grading):
  node **`ForgeNeoColorcraft`** (MODEL -> MODEL; inputs `model`, `vae`, `settings_json`, `contract` [v1],
  `pre_dd_sigma`, default on). Exposure, tone compression, contrast, clarity/sharpness, temperature/tint,
  vibrance/saturation, chroma contrast, Chroma Plus, colour shift — as up to ten scheduled modifiers, optionally
  masked by latent-space masks and their combinations — applied to the CFG-combined prediction at every step.
  - `vendor/comfyui_colorcraft/` — the MIT upstream's `lib_colorcraft/` vector, mask, colour and schedule
    functions and the krea2/zimage basis vectors, unchanged (`UPSTREAM.md`); `vendor/comfyui_colorcraft_fork/` —
    the Flux2 basis vectors of the aoleg fork. The vector files are `.safetensors`, now part of the pack
    fingerprint: a vectors-only change also asks for a ComfyUI restart.
  - `colorcraft_basis.py` (families: `Wan21` -> krea2 — Anima, Krea 2, Qwen-Image, Wan 2.1; `Flux` -> zimage;
    `Flux2` -> flux2, 128 channels, 16x VAE; anything else — SD 1.5/SDXL — has no basis: only Contrast and
    Color Shift apply) and `colorcraft_engine.py` (upstream's modifier loop, statement for statement, with the
    sam-extra hook's three substitutions: anchors encoded before sampling, the family's VAE factor, schedule
    values worked out first). Every result equals the installed extension's engine bit for bit on CPU
    (`tests/test_comfy_colorcraft_parity.py`).
  - `colorcraft_host.py` — sam-extra's host rules in ComfyUI terms: the colour anchors are VAE-encoded with the
    pass's VAE when the node runs (flat 512x512 image, model-space lift with the encode's rank, float32; cached
    across prompts per VAE and weight patches, 32 entries); the schedules are built on each sampling run's own
    sigma list (the denoise tail on img2img/Hires) and looked up by the evaluation's sigma — with Detail Daemon,
    by the sampler's own sigma it noted (`pre_dd_sigma`); Anima SPEED's re-published list is followed; Euler
    (SMEA) Dy CFG++ sub-steps pass through; fp16/bf16 graded in fp32; a non-finite result or an error passes
    the prediction through (one console line). The post-CFG function goes last, after Optimal Scale, the
    guidance suite, Skimmed CFG and Detail Daemon (Forge's order). One console line per run, the extension's
    status line character for character: `[AI Studio Colorcraft] base: krea2 (Wan21); mods I+II; 30 evals, 28 edited`.
    When the lookup used Detail Daemon's noted sigma, a second line carries what Forge records as its own
    infotext key: `[AI Studio Colorcraft] base pass: SAM Extra Colorcraft pre-DD sigma: True (x16)`.
  - A Hires checkpoint/UNET override keeps the hires pass's Colorcraft (`hires_carry`), prepared again for the
    override model's latent format and with its VAE. A Hires VAE-only override prepares it again with that VAE
    on the pass's own model (`hires_carry.apply_vae_change`), as Forge, which reloads the model with the new VAE
    for the Hires pass, encodes the anchors with it. Detailer passes (ADetailer/SAM3) are never graded.
- Shared ground for the four sam-extra ports (`guidance_common.py`, `compat.py`, `hires_carry.py`):
  - sam-extra's coordination names, one definition each: `SUBSTEP_MARKER` (`sam_extra_substep`, Euler
    (SMEA) Dy CFG++'s extra evaluations, read by `is_extra_sampler_substep`), `STEP_OFFSET_KWARG`
    (`sam_extra_step_offset`, passed only to a sampler that names it — `declares_keyword`),
    `REPUBLISHED_FROM` (`mark_republished`/`republished_from`, SPEED's re-published sigma list). Values
    pinned to the installed extension (`tests/test_comfy_pack_foundation.py`); the code is the pack's own.
  - `compat.register_names` registers sampler/scheduler names in ComfyUI's tables without ever replacing
    another provider's entry (logged once, not published); nodes report what the pack owns through the
    optional `owned_names` COMBO (`(none)` when nothing), which the app reads from `/object_info`.
  - CNS's sampler function carries `_forge_neo_base` (the function it wraps), so SPEED can see whether
    the real `sample_*` declares the step-offset keyword. `compat.make_first` orders SAMPLER_SAMPLE
    wrappers (CNS stays outermost: it re-asserts itself at the pack's sampler nodes, and the SPEED node keeps a
    CNS already on the MODEL ahead of its own wrapper).
- `ForgeNeoHiresFix`: after a checkpoint/UNET override (and its flow shift) the pack features re-apply
  their MODEL patches to the override model (`hires_carry.apply`, in registration order; a failing
  carry fails the pass). Detail Daemon and the guidance suite still do not reach an override model.
  With only the VAE overridden, the features registered with `uses_vae` (Colorcraft) prepare their patch
  again with that VAE (`hires_carry.apply_vae_change`, Shift 0 or not).
- The pack's flow shift (`ForgeNeoModelSamplingShift`, `ForgeNeoHiresFix` with Shift > 0, Anima Tile &
  Repair) keeps the values features carry on `model_sampling` (registered attribute names) — before
  1.7.0 nothing carried any; with Extra Schedulers it keeps μ/β/custom and the Flow Cosmos values on every
  Hires pass.
- `ForgeNeoKSamplerCNS` marks its clone `transformer_options["ai_studio_dy_substeps_off"]` when ComfyUI
  Spectrum or the legacy SPEED provider (`speed_enabled`) samples: Euler (SMEA) Dy CFG++ then runs
  without sub-steps (sam-extra's Spectrum rule). The pack's own SPEED node never sets it.

## 1.6.0 changes

The detail guidance of the sam-extra Forge extension v0.30.0, with its equations, defaults, clamps
and order (`tests/test_comfy_detail_parity.py` runs the pack and the installed extension on the same
tensors on CPU). Much of the code is sam-extra's, licensed to this pack under MIT by the author
(`THIRD_PARTY_NOTICES.md`):

- `ForgeNeoAnimaGuidanceSuite` reads the new suite keys:
  - **S²-Guidance** (`guid_slg_mode` "Stochastic (S²)", `guid_s2_*`, `guid_s2_seed`): SLG's weak row
    skips a fresh random draw of blocks at every evaluation, `random.Random("s2:<seed>:<pass>:<draw>")`
    as in the extension, with omega as SLG's scale and the S² window as a step fraction
    (`guidance_s2.py`).
  - **Adaptive SMC** (`guid_smc_mode` "Adaptive sign", `guid_smc_adaptive_alpha`/`_lambda`): the SMC
    step of the CFG stage becomes the adaptive sign controller (`guidance_dcw._smc_adaptive_error`).
  - **TSR, Momentum Guidance, HiGS, HiFlow** (`guid_tsr_*`, `guid_mg_*`, `guid_higs_*`,
    `guid_hiflow_*`): one post-CFG function after PAG/SEG/SLG and before DCW, HiFlow -> MG -> HiGS
    -> TSR (`guidance_detail.py`). HiFlow records the base pass's final x0 (a function after DCW) and
    aligns the Hires.fix pass with it.
- `ForgeNeoKSamplerCNS`/`ForgeNeoHiresFix` tag their runs `base`/`hires` (transformer_options
  `forge_neo_pass`) on a MODEL the suite marked for S² or HiFlow; any other MODEL is sampled as is.
  An untagged run is a base run (a custom workflow's own sampler before the app's `ForgeNeoHiresFix`),
  so HiFlow also works there; the app turns HiFlow on for txt2img Hires.fix generations only.
- New `ForgeNeoAnimaOptimalScale`: the extension's experimental "Anima Optimal Scale" (CFG-Zero*'s
  optimized scale without zero-init) with its skip rules.
- The suite's `settings_json` hides the new keys from the input-contract check, so the app refuses a
  graph that turns one of them on when ComfyUI's `/object_info` has no `ForgeNeoAnimaOptimalScale`
  (a 1.5.0 pack would ignore them silently).
- Host differences: HiFlow cannot align a Hires.fix pass that loads another checkpoint (that MODEL has
  no suite); a second-order sampler's corrector evaluation is placed in the S² window by its sigma.

## 1.5.0 changes

- New `ForgeNeoAnimaVAEDeGrid`: the sam-extra Forge extension's "Anima VAE DeGrid
  (NAFNet)" step as a ComfyUI node (see "Anima VAE DeGrid"). It is a local
  implementation checked against numbers produced by the extension itself
  (`tests/test_comfy_degrid_origin.py`). Some of its functions are sam-extra's code, licensed to
  this pack under MIT by the author (see `THIRD_PARTY_NOTICES.md`).
- The pack registers a `degrid` model folder (`ComfyUI/models/degrid`, merged into
  an existing `degrid` entry from `extra_model_paths.yaml` or another pack).
- Packs before 1.5.0 do not have the node; the app then leaves DeGrid out of the
  graph with a notice instead of failing the generation.

## 1.4.2 changes

- SAM3 on OpenCV 5.0: the IMAGE from `VAEDecode` is a `movedim(1, -1)` view whose strides survive
  the mask blend, and OpenCV 5.0 refuses such a non-C-contiguous array as a drawing target
  (`cv2.rectangle`: "Layout of the output array img is incompatible with cv::Mat"), so every
  in-generation `ForgeNeoSAM3Mask` failed while drawing its preview boxes. The preview, the convex
  hull (`fillPoly` into a `zeros_like` copy of a transposed mask had the same problem), the
  edge-aware outline, dilation and the relight blur now hand OpenCV C-contiguous arrays. Results
  are unchanged for contiguous inputs.
- DAVE / SLG block wrappers: ComfyUI leaves a finished run's object patches applied, so reading
  `blocks[i].forward` wrapped the previous run's wrapper and results depended on the run history
  (a previous DAVE with a different tau or pre-DD setting kept running inside the new one). The
  wrapped `forward` now comes from `ModelPatcher.get_model_object`, i.e. the original block
  method, or an upstream DAVE/SLG node's patch in the same graph, which is chained like every
  ComfyUI object patch.

## 1.4.1 changes

- DAVE + Detail Daemon: Detail Daemon hands the model a scaled sigma, which is on no schedule, so
  the original DAVE gate (off schedule = step 0 = on) ran DAVE on every step and the image fell
  apart — the two original nodes chained do the same. Detail Daemon now notes the sampler's own
  sigma (`transformer_options["ai_studio_pre_dd_sigmas"]`) and DAVE judges its steps by it. Toggle:
  `ForgeNeoAnimaDAVE.pre_dd_sigma` / suite setting `guid_dave_pre_dd` (default on; off = the
  originals' behaviour). Runs without Detail Daemon are unchanged.

## 1.3.0 changes

- SAM3 Detailer/Refine "only masked" now follows Forge `inpaint_full_res`:
  the padded mask crop is widened to the processing aspect ratio
  (`expand_crop_region`) and sampled at the processing size
  (`target_width`/`target_height`, or the custom size), then scaled back into
  the crop. `0` keeps the old crop-size sampling for saved workflows.
- IMAGE/MASK normalisation only rescales integer tensors; float bicubic
  overshoot (values slightly above 1.0) is clamped instead of divided by 255.
- A loaded SAM3 bundle is kept in CPU RAM between runs (`unload_after`) and
  moved back to the device instead of being re-read from disk. The
  `ForgeNeoSAM3Mask` input `cache_model=False` loads per run and frees the
  kept copy; the app sets it from its "keep SAM3 in RAM" setting (like Forge's
  `sam3_unload_keep_in_ram`), and `unload_after=False` always keeps the
  bundle on its device. ComfyUI's "unload all models" (`/free`, which the
  app's unload-after-generation sends, OOM recovery, `--disable-smart-memory`)
  also releases the kept bundle. A failed move back to the device drops the
  half-moved bundle instead of caching it.
- Standalone SAM3/Refine sample "only masked" at the input image size, like
  Forge's standalone img2img (the app pins `target_width`/`target_height`).
- App compiler (same release): graphs honour `save_images` — `SaveImage` only
  for `save_images=True` (main generation), core `PreviewImage` (temp output)
  for everything else, so post-processing, chat and hand-repair results no
  longer accumulate in ComfyUI/output. Input uploads are named by content
  hash (`input_<sha256[:32]>`, `krea2_source_…`, `krea2_reference_…`) with
  `overwrite=false`, so re-processing the same image reuses one input file.
- The H3 conditioning cache keeps the diffusion model loaded on a cache hit,
  persists model digests across restarts, and serves its HTTP routes off the
  event loop.

## 1.1.2 compatibility fixes

- Inpaint masks use the source image's crop/contain geometry.
- PAG blends the selected self-attention output toward each token's value
  after normalization, and runs only during the weak prediction.
- Semantic v2 cached conditionings own their runtime records; changing the
  positive prompt no longer expires a cached negative after 64 registrations.
  Discarded conditionings release their records without disabling Comfy's cache.
- The app compiler resolves full model/LoRA/TE/VAE paths before filename
  fallbacks, rejects ambiguous names, and honors learned-upscaler factors.
- Standalone detail operations retain model/semantic settings. Custom workflows
  retain separate negative encoders, and bundled samplers/encoders are recognised
  by the workflow picker.

The pinned files under `vendor/` are unchanged. The cache-lifetime adapter is
local integration code in `anima38_cache.py`. Restart a running Comfy backend
after the updated pack is installed.

## Node groups

- Generation: native checkpoint/split-model loading support, ANIMA-aware LoRA
  loading and block weight, latent input, CNS sampling, hires fix, Anima VAE
  2x, character reference, ADetailer, and metadata-aware image saving. Forge's
  `ER SDE` label maps to Comfy's native `er_sde`; `Beta57 (RES4LYF)` is
  registered as the exact beta schedule with alpha 0.5 and beta 0.7 rather
  than being approximated by Comfy's stock 0.6/0.6 `beta` schedule. Flow-shift
  patching preserves the loaded model's timestep multiplier (1.0 for Anima)
  instead of resetting it to SD3's 1000-unit scale.
- Guidance: NegPiP, DAVE, modulation guidance, Skim CFG, PAG/SEG/SLG (and S²),
  APG/CWM/SMC (unit-L2 or adaptive)/DCW/RDC, adaptive guidance, the detail stages
  (TSR, Momentum Guidance, HiGS, HiFlow), Optimal Scale and Detail Daemon compatibility.
  `ForgeNeoAnimaDetailDaemon` (pack 1.4.0+) behaves exactly like the
  original "Detail Daemon Sampler" node of
  [`Jonseed/ComfyUI-Detail-Daemon`](https://github.com/Jonseed/ComfyUI-Detail-Daemon)
  at `3394e44`, whose schedule, sigma lookup and sampler wrapper it copies
  unchanged (MIT, `LICENSES/ComfyUI-Detail-Daemon-MIT.txt`; the schedule
  function is Jonseed's port of muerrilla's `make_schedule`, MIT,
  `LICENSES/sd-webui-detail-daemon-MIT.txt`). As a MODEL patch
  it wraps every sampling run of the patched model (a `SAMPLER_SAMPLE`
  wrapper) in that node's sampler: each model call's sigma is looked up in the
  sampler's sigma list, interpolated between neighbours, and scaled by
  `max(1e-06, 1 - schedule * 0.1 * cfg)`. `settings_json` carries the node's
  values under `dd_amount`, `dd_start`, `dd_end`, `dd_bias`, `dd_exponent`,
  `dd_start_offset`, `dd_end_offset`, `dd_fade` and `dd_smooth` (missing keys
  use the node's defaults, values outside its ranges are refused); presets and
  the older `dd_amount_scale`/`dd_schedule`/`dd_multiplier`/`dd_cfg_couple`
  keys are ignored. `cfg_scale_override` is the node's own input (0 = the
  sampler's CFG). The app compiler gives the patched model to the passes
  Forge runs it on with muerrilla's script and with the sam-extra extension:
  the chosen main pass (base, or hires with Hires Pass), ADetailer when that
  pass was the last main pass, and SAM3 detailer passes without Hires Pass
  (with the SAM3 pass's own CFG and sampler); standalone post-processing gets
  none. Packs before 1.4.0 read the same settings 10 times
  stronger; their node lacks `cfg_scale_override`, so the app refuses them
  before queueing.
- SAM3: text/manual mask composition, mask-only output, sequential inpaint,
  independent-result Refine, Comfy masked-region repair, ControlNet hand-off,
  face restore, overlays, artifacts, and search inside faces only (face crop,
  pack 1.8.0+; needs ultralytics in ComfyUI's Python).
- Anima 3.8B: Qwen3.5 4B loading, progressive-cross v1 conditioning,
  bundled Semantic Connector v2 loading and timestep-aware conditioning. The
  28/40/52-block LoRA adapter is shared by normal, model-only Character
  Reference, and block-weight paths. ANIMA block weighting uses one value per
  active DiT block (28, 40, or 52), with an optional leading base value for
  non-block model and text-encoder keys; other architectures retain Inspire
  Pack's native vector behavior.

## Optional provider nodes

The pack resolves installed ComfyUI providers at execution time. A feature that
needs a provider fails with an explicit node/dependency message instead of being
silently ignored. Depending on the enabled options, providers include Easy SAM3,
Impact Pack/Subpack, ControlNet auxiliary preprocessors, Spectrum, Inspire Pack,
and CLIPNegPip.

SAM3 model weights and all other model/LoRA files are deliberately excluded.
They continue to come from the model directories configured in AI Studio.

The SAM3 behavior is ported from the user's Forge extension
`forge_sam3_extension` (0.21.x lineage). Some Forge-only hook mechanics are
translated to ComfyUI model/conditioning patches; the node report JSON records
fallbacks or semantic adaptations made at runtime.

Forge's vendored Anima/PiD/LLLite Tile Repair stack is not presented as the
same feature: `SAM3 Region Repair (Comfy)` handles the portable masked-region
subset, while Forge-only Tile Repair settings fail with an explicit dependency
message instead of silently running a different pipeline.

## Anima VAE DeGrid (pack 1.5.0+)

`ForgeNeoAnimaVAEDeGrid` removes the Qwen/Wan VAE grid pattern with a
DraconicDragon NAFNet-VAE-DeGrid model, the way the sam-extra Forge script
"Anima VAE DeGrid (NAFNet)" does it (extension commit `395854b`):

- The model's raw forward output is a residual that is added to the image:
  `Full` = `x + s·δ`, `Dark Pixels Mainly` = `x + s·max(δ, 0)`,
  `Bright Pixels Mainly` = `x + s·min(δ, 0)`, then one clamp to [0, 1].
  Strength 0-1.5 (0 = recorded but nothing runs, like Forge).
- Tiles of `tile` pixels (default 512; 1-127 become 128; 0 = one piece) with a
  32-pixel linear-ramp overlap — the same positions and weights as ComfyUI's
  `tiled_scale` and the extension's port of it. Each tile is reflect-padded to the
  model's multiple (16) and cropped back. Out of memory halves the tile down to
  128 (tile 0 starts at half the long side); the report gives the tile used.
- `forge_quantize` (default on) floors the incoming IMAGE to 8-bit levels like
  Forge's `uint8(255·x)` before the model and rounds the result to 8-bit levels
  like the extension's saved PNG, so ComfyUI's savers write the same bytes as
  Forge (checked bit for bit on CPU with the v1.1 model).
- Residual guard: an output that follows the input like an image (a denoise or
  deblur NAFNet) is refused with `not a DeGrid residual model: …`; a residual
  whose mean exceeds 100/255 is skipped with `output blew up: …`; a missing file
  gives `model not found: <name>`. Skips and any other error keep that image as
  it was and are reported — never fatal. A user cancel still cancels.
- Models: NAFNet files (all spandrel NAFNet detection keys; safetensors headers
  and zip `data.pkl` key names are read without `torch.load`; legacy pickles are
  skipped) directly in `upscale_models` (Forge `models/ESRGAN`) and `degrid`.
  `auto` = the highest `modelspec.version`, then folder, then name. A file name in
  both folders gets its folder as prefix. Reports name models like Forge's
  infotext (stem; `ESRGAN/<stem>` or `DeGrid/<stem>` on a clash).
- `device` auto/cpu, `precision` fp32/fp16 (fp16 = autocast on CUDA with fp32
  weights; a tile that overflows is redone in fp32; CPU always fp32),
  `keep_loaded` (default off: unloaded after the batch). The app sends the
  extension defaults auto/fp32/off; the Forge settings `sam3_degrid_device`,
  `sam3_degrid_gpu_precision` and `sam3_degrid_keep_loaded` do not apply to
  ComfyUI. On a GPU the model goes through ComfyUI's `load_models_gpu`; ComfyUI's
  unload-all (`/free`) also drops the cached model.
- Outputs: the IMAGE and `report_json`; the same per-image reports are in the
  node's UI output `ai_studio_degrid`: `status` (ok/skipped/off), `model`,
  `mode` (label), `strength`, `tile` (used), `precision` (`fp32`,
  `fp16-autocast`, `-` when nothing ran), `error`.

## Extra Schedulers (pack 1.7.0+)

| Scheduler | Schedule (p = i/(n-1); n sigmas + final 0, float32) |
|---|---|
| `cosine` | σmin + ½(σmax − σmin)(1 − cos(π(1 − √p))) |
| `cosine_exponential` | (1 − p)·Cosine + p·Exponential (k-diffusion `get_sigmas_exponential`) |
| `phi` | σmin + (σmax − σmin)(1 − p)^(φ²) — the idea of Extraltodeus's Golden Scheduler |
| `laplace` | ComfyUI's `get_sigmas_laplace` with `laplace_mu`/`laplace_beta` (Hang et al., arXiv:2407.03297); where its clamp repeats a sigma (a flow model's σmax 1 with mu 0), the same curve over the part inside [σmin, σmax] |
| `karras_dynamic` | the Karras/EDM ramp (arXiv:2206.00364) with a per-step ρᵢ = 7 + 2cos(2πi/n) |
| `react_cosinusoidal_dynsf` | σmax·((σmin + (σmax − σmin)·cos(πp/2)) / σmax)^(2.15·p) — React Cosinusoidal DynSF, yoinked-h's published formula (reForge's label); a σ-range formula that keeps many steps at high σ (Anima shift 3, 28 steps: 17 above σ 0.5); no values |
| `flow_cosmos_rho7` | Flow Cosmos rho7 (sam-extra's label; the name stays whatever ρ is). **Flow model** (ComfyUI `CONST`, e.g. Anima): the Karras ρ ramp over a VE-equivalent noise range σ̃, s = (σ̃max^(1/ρ) + p(σ̃min^(1/ρ) − σ̃max^(1/ρ)))^ρ, mapped to flow time t = s/(1 + s) — from σ̃max/(1 + σ̃max) to σ̃min/(1 + σ̃min), whatever the MODEL's sigma range. The defaults `flow_cosmos_rho` 7, `flow_cosmos_sigma_max` 80, `flow_cosmos_sigma_min` 0.002 are Cosmos-Predict2's schedule, a list from 80/81 ≈ 0.988 to ≈ 0.002 — the same numbers as the custom expression `(80**(1/7)+x*(0.002**(1/7)-80**(1/7)))**7/(1+(80**(1/7)+x*(0.002**(1/7)-80**(1/7)))**7)` (with other values: that expression with them in place of 7, 80 and 0.002). **Any other model** (SD/SDXL eps/v): ComfyUI's own `get_sigmas_karras` with `flow_cosmos_rho` on the MODEL's sigma range (with ρ 7 its `karras` schedule); σ̃ is not used there; one console line per process. Name and idea: KeithZ117/Comfyui-anima-sampler (credit only) |
| `flow_cosmos_dynamic` | Flow Cosmos Dynamic (sam-extra's label; sam-extra's own composition of Karras Dynamic and Flow Cosmos rho7, not from another project). **Flow model**: Karras Dynamic's ramp with its per-step exponent ρᵢ = ρ + 2cos(2πi/n), written σ̃max((1 − p) + p(σ̃min/σ̃max)^(1/ρᵢ))^ρᵢ (exactly σ̃min at p = 1), over Flow Cosmos rho7's σ̃ range and mapped to flow time t = s/(1 + s); the same three values (`flow_cosmos_rho`, `flow_cosmos_sigma_max`, `flow_cosmos_sigma_min`; defaults ρ 7 on σ̃ 0.002–80), no values of its own; the MODEL's sigma range is not used. It meets Flow Cosmos rho7's list (same values) where cos(2πi/n) = 0 — the first and last step and, when 4 divides n, n/4 and 3n/4 — and lies below it in the first and last quarter, above it in the middle half. **Any other model**: Karras Dynamic itself (bit for bit `karras_dynamic`) with `flow_cosmos_rho` on the MODEL's sigma range; σ̃ is not used there; one console line per process |
| `custom` | `custom_expression` (variables m, M, n, s, x; constants phi, pi, e; + − * / ** and 20 math functions; checked against a whitelist, never run as Python) or `custom_sigmas` (a list; 1.0 … 0.0 is scaled between σmax and σmin, log-linear interpolation = ComfyUI's `loglinear_interp`) |

- A schedule with the same sigma twice before the final 0 is refused (a zero-length step makes multistep
  samplers divide by zero); Karras Dynamic must fall at every step. React Cosinusoidal DynSF reaches that
  limit near σmax from about 448 steps on an Anima range (434 on SDXL's); Flow Cosmos rho7 on a flow model
  only from 1,119,764 steps with the default values, Flow Cosmos Dynamic from 1,277,194. Flow Cosmos rho7 also
  stops on a sigma before the final 0 that is not a usable float32 (0, a subnormal, NaN — only values past the
  node's ranges, or an eps/v MODEL with a tiny sigma_min, get there) and on an overflow of its maths, with the
  extension's texts; Flow Cosmos Dynamic does so on a flow model only (on an eps/v MODEL it is Karras Dynamic,
  which has no such rule).
- ComfyUI has no Forge "rho"/"sigma min/max" settings: Karras Dynamic uses ρ 7 (the two Flow Cosmos schedulers
  never read Forge's rho: they have their own), and every scheduler but the Flow Cosmos ones on a flow model the
  MODEL's own sigma range.
- Flow Cosmos rho7's values (sam-extra v0.33.0): `flow_cosmos_rho` 1–15 (step 0.1, default 7),
  `flow_cosmos_sigma_max` 1–1000 (step 0.1, default 80), `flow_cosmos_sigma_min` 0.0001–1 (step 0.0001,
  default 0.002) — sam-extra's slider ranges; σ̃ is the VE-equivalent noise level. Without
  `ForgeNeoExtraSchedulers` (or with an older five-value block) the defaults apply, which give exactly the
  list of before. Like Laplace's μ/β, a value that is not a finite number becomes the default and one outside
  its range is clamped (the node coerces; ComfyUI itself refuses a widget value outside min/max). ρ must be
  finite and above 0, and on a flow model 0 < σ̃ min < σ̃ max, both finite — only σ̃ min = σ̃ max = 1 passes the
  ranges and still stops the run with the extension's message; an eps/v model does not use σ̃ and runs.
  Scaling both σ̃ ends by k is the flow time shift k (t' = k·t/(1 + (k − 1)·t) ⇔ σ̃' = k·σ̃), so Anima's shift 3
  on the default list corresponds to σ̃ 0.006–240 — a fact of the maths, not a quality claim. A narrow σ̃ range
  reaches the flat-step limit much sooner (σ̃ 0.9999–1: from 841 steps).
- Flow Cosmos Dynamic reads the same three values. Like Karras Dynamic it needs ρ above 2 (the node allows
  1–15: ρ ≤ 2 stops the run with the extension's text, on every model) and a list that falls at every step:
  below ρ ≈ 4 it rises mid-run for some step counts (σ̃ 0.002–80, also ×k: every ρ up to 3.8 for some n ≤ 300,
  from 3.9 none), which stops the run like Karras Dynamic; on a flow model a flat step is refused first (its
  text names ρ and σ̃). With the defaults Anima's 28 steps put 18 above 0.5 and 5 below 0.05 (Flow Cosmos
  rho7: 17 and 5). Its quality on Anima is unverified (no A/B). The console line on a model that is not a flow
  model is sam-extra's, separate from Flow Cosmos rho7's and with the ρ of that first run:
  `[Extra Schedulers] Flow Cosmos Dynamic: not a flow model - using Karras Dynamic rho 7 on the model's own sigma range`.
- Flow Cosmos rho7 is a Karras ramp seen in flow time, so many steps stay near t = 1 (Anima, 28 steps: 17
  above 0.5, 5 below 0.05). Its quality on Anima is unverified beyond one 2-seed A/B on Forge with the
  defaults; that A/B is an observation, not a claim, and other values are unverified. The console line on a
  model that is not a flow model is sam-extra's, with the ρ of that first run:
  `[Extra Schedulers] Flow Cosmos rho7: not a flow model - using Karras rho 7 on the model's own sigma range`.
  ComfyUI's Cosmos-Predict2 sampling (`COSMOS_RFLOW`, EDM σ 0.002–80) is not `CONST` and takes that branch:
  the same EDM ramp in that model's own σ units, which it maps to t = σ/(σ + 1) itself (the flow list up to
  float32 rounding).
- `AISTUDIO_XSCHED_DEBUG=1` in ComfyUI's environment logs every schedule a handler builds.

## Extra Samplers (pack 1.7.0+)

| ComfyUI name | Forge label (sam-extra) | What runs on ComfyUI |
|---|---|---|
| `er_sde_reverse_time` | ER SDE (Reverse-time) | ComfyUI's `sample_er_sde` with h(λ) = λ^(η+1) (η = 0 → the ODE); optional noise window |
| `er_sde_ode` | ER SDE (ODE) | ComfyUI's `sample_er_sde` with h(λ) = λ, no noise |
| `er_sde_tunable` | ER SDE (Tunable) | ComfyUI's `sample_er_sde` with h(λ) = λ(e^(λ^0.3)+10)^η — ComfyUI's `er_sde` at η 1 without a window; optional noise window |
| `dpmpp_4m_sde` | DPM++ 4M SDE | Clybius' 4M SDE (BSD-3-Clause), momentum 0, half-log-SNR flow handling; Brownian-tree noise; penultimate sigma discarded |
| `euler_dy_cfg_pp` / `euler_smea_dy_cfg_pp` | Euler Dy CFG++ / Euler SMEA Dy CFG++ | Koishi-Star's Dy/SMEA sub-steps (Apache-2.0) with the CFG++ update; CFG 1–2 recommended |
| `euler_dy` / `euler_smea_dy` | Euler Dy / Euler SMEA Dy | the same sub-steps with plain Euler steps; churn only with `s_churn` > 0 (`min` rule) |
| `dpmpp_2m_flow_ode` / `dpmpp_2m_heun_flow_ode` / `dpmpp_3m_flow_ode` | DPM++ 2M (flow ODE) / DPM++ 2M Heun (flow ODE) / DPM++ 3M (flow ODE) | ComfyUI's own `dpmpp_2m_sde` (midpoint / Heun correction) and `dpmpp_3m_sde` at η 0: DPM-Solver++ for the model's probability-flow ODE in its half-log-SNR λ; no noise is ever drawn (no `eta`, no noise sampler); `dpmpp_3m_flow_ode` discards the penultimate sigma like Forge's "DPM++ 3M SDE" (ComfyUI's own `dpmpp_3m_sde` does not) |
| `ipndm_v_fixed` | IPNDM_V | zju-pi's variable-step iPNDM (Apache-2.0) with the fourth-order weight fixed as in sam-extra 0.33.1 (ComfyUI's core `ipndm_v` keeps the upstream typo); one model call per step, orders 1–4 (default 4). Not usable with Linear Quadratic (green noise before the fix, a burnt image after it) — use Simple, or `ipndm` |
| `restart_flow` | Restart (flow) | Restart sampling (Xu et al., arXiv:2306.14878) on the scheduler's own grid: Heun steps; from 20 steps, after the step that reaches s = σ/α ≈ 0.1 it jumps back to s ≈ 2 (σ ≈ 0.09 → 0.67 on a flow model) with the model's exact forward transition and re-walks those steps, once (twice from 36 steps) — about 1.4× Heun's model calls at 28 steps; fewer than 20 steps = plain Heun |

- ER SDE values (`ForgeNeoExtraSamplerSettings`): `max_stage` 1–3 (solver order, all three ER SDE samplers), `eta`
  0–10 (Reverse-time and Tunable), `noise_window` with `noise_start`/`noise_end` 0–1 (sampling progress, default
  0.2–0.8): only the steps whose target σ lies in `[percent_to_sigma(end), percent_to_sigma(start)]` add SDE noise,
  the others are ODE steps that draw nothing; `start ≥ end` = no noise at all. ComfyUI's own `er_sde` ignores them.
- Euler (SMEA) Dy: the Dy step evaluates the (odd row, odd column) pixels — a half-resolution latent — at steps 2
  and 3; SMEA adds a ×1.25 evaluation at step 0 (more VRAM) and the half-resolution one at step 1. The evaluations
  carry `transformer_options["sam_extra_substep"]` so the pack's guidance keeps its step state; an inpainting mask,
  latent and noise follow each evaluation's size. The sub-steps are skipped (plain (CFG++) Euler steps, logged once)
  under ComfyUI Spectrum / the legacy SPEED provider of `ForgeNeoKSamplerCNS`, a Spectrum model-function wrapper,
  concat conditioning (inpainting / fill models, Wan I2V) and area/mask conditioning.
- ComfyUI has no Forge "Sampler parameters": η (ancestral), sigma noise and churn run at Forge's defaults (1, 1, 0).

## Anima ControlNet-LLLite (pack 1.4.0+)

Anima ControlNet-LLLite weights (kohya sd-scripts v2 format, safetensors keys
`lllite_conditioning1.*`, e.g. Tile & Repair from civitai 2708551) are applied
by the unmodified node of
[`kohya-ss/ComfyUI-Anima-LLLite`](https://github.com/kohya-ss/ComfyUI-Anima-LLLite)
at `b7495bd` (`vendor/comfyui_anima_lllite/`, Apache-2.0,
`LICENSES/ComfyUI-Anima-LLLite-Apache-2.0.txt`). The weights are read from
ComfyUI's `controlnet` folder, as that node does.

- `ForgeNeoAnimaTileRepair` runs the Tile & Repair pipeline of kohya
  sd-scripts `anima_minimal_inference_control_net_lllite.py` (which the Forge
  extension's Tile-Repair panel runs too): the output keeps the source aspect
  ratio (short side = `short_side`, each side rounded down to a multiple of 32,
  at least 256), the control image is resized to that size with PIL bicubic
  like the script, sampling starts from pure noise (denoise 1.0), and the
  result is VAE-decoded. Sampling follows the script's `generate_body`: the
  initial latent is its bf16 draw from a CPU `torch.Generator` seeded with
  `seed` (not Comfy's fp32 `prepare_noise`), the σ list is its shifted
  linspace (`get_timesteps_sigmas`: `steps + 1` points of `linspace(1, 0)`
  under `flow_shift`, not a Comfy scheduler, whose 1000-entry table drifts
  from it when 1000 is not a multiple of `steps`), and each step is Comfy
  `euler` with CFG `cfg`. The defaults are the script's: 50 steps, flow shift
  5.0, CFG 3.5 and an empty negative. `strength`, `start_percent`,
  `end_percent` and `preserve_wrapper` are the original node's inputs with its
  ranges. Only 3-channel (RGB) LLLite files are listed; 4-channel inpaint
  LLLites need a mask.
- `ForgeNeoSAM3Detailer`/`ForgeNeoSAM3Refine`: when the ControlNet model is an
  Anima LLLite (read from its header), it is applied per pass as that node's
  MODEL patch instead of going to `ControlNetLoader`, which cannot read it.
  The pass image is the control image and the pass mask is passed only to
  4-channel (inpaint) weights. Tile & Repair LLLites always get preprocessor
  `None`, other Anima LLLites never an `inpaint_*` one (the report records
  the override). Under `None`, `threshold_a`/`threshold_b` left from an
  earlier preprocessor are ignored like Forge's `None` preprocessor does
  (reported as `thresholds_ignored`). The kohya node uses only the first
  frame of its control image and mask, so an image batch is patched and
  sampled one image at a time (`lllite_per_image`), each with its own
  control image and `batch_index`, like Forge running SAM3 per image.
  `control_mode` does not apply to an LLLite (Forge's built-in LLLite
  patcher has none either).

## Anima 3.8B provenance

The Anima 3.8B Comfy runtime is pinned from
`GumGum10/comfyui-anima-3-8B` commit
`381c13af328b958febf86c155d2f4b007cd0f55b`. Model, text-encoder, adapter,
LoRA, and VAE weights are not bundled; they are resolved from the model paths
configured in AI Studio. The exact copied-file boundary and upstream hashes
are recorded in `vendor/comfyui_anima_3_8b/UPSTREAM.md`.

The runtime code is MIT-licensed and the unmodified Qwen3.5 tokenizer assets
are Apache-2.0. Full license texts and attribution are included under
`LICENSES/` and `THIRD_PARTY_NOTICES.md`.

The 28-to-40 LoRA block lineage is derived from Anima-2.9B's published
`expand_manifest.json`; the 40-to-52 lineage is derived from the Anima 3.8B
checkpoint metadata. The node pack stores only those integer layout facts and
locally derives expansion, contraction, and composed mappings in every
direction. See `THIRD_PARTY_NOTICES.md` for the pinned metadata provenance.
