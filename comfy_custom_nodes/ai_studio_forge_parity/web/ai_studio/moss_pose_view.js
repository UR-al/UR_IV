// Anima studio: the "포즈" card (MOSS-Image only; pack 1.35.0) in the 확장기능 group: the picture, the skeleton DWPose found in
// it, and how strictly the pose LoRA follows it. Pure ES module: nothing runs at import (ComfyUI also loads this file as an
// extension).
import { extLine, flip } from "./ext_view.js";
import { middleEllipsis, shortLoraName } from "./lora_names.js";
import { POSE_STRENGTH_MAX, poseLora, sameSkeleton } from "./moss_pose_plan.js";
import { imageBox } from "./reference_image_box.js";
import { nodeInstalled } from "./reference_view.js";
import { h, numberBox, optionItems, pill, row, select } from "./studio_dom.js";
import { generationSize, inpaintByDetailer } from "./studio_logic.js";

const CARD_KEY = "moss_pose";
const BLOCKED = "불가: 포즈 카드는 MOSS-Image 에서만 됨";
const DWPOSE = "DWPreprocessor";
const NO_DWPOSE = "사진에서 뼈대를 뽑을 comfyui_controlnet_aux 가 설치돼 있지 않음. 뼈대 그림은 그대로 쓸 수 있음";
const NO_LORA = "포즈 LoRA 가 목록에 없음: moss_image_sft_pose_control_lora.safetensors 를 LoRA 폴더에 넣기";
const WITH_REFERENCE = "레퍼런스와 같이 못 씀: SnapRef 가 다른 참고 그림을 받지 않음. 하나를 끄기";
const NOT_SFT = "포즈 LoRA 는 MOSS-Image-SFT 로 학습됨. 지금 체크포인트는 이름으로 보아 SFT 가 아님: 포즈가 약하게 들을 수 있음";
const INPAINT = "인페인트에서는 메인 샘플러를 안 써서 듣지 않음";
const NOTE = "프롬프트에는 인물·옷·배경을 적기. 포즈는 뼈대가 정함. Hires·SAM3 에는 걸리지 않음";
const FIRST_TIME = "처음 뽑을 때 DWPose 모델 약 350MB 를 받음";
const NAME_MAX = 40;

export const mossPoseBlock = (family) => (family === "moss" ? "" : BLOCKED);

function status(state, view) {
  const pose = state.moss_pose;
  if (!pose.on || mossPoseBlock(view.family)) return "포즈";
  if (!pose.image) return "포즈 · 그림 없음";
  return poseLora(pose, view.loras) ? `포즈 · 세기 ${pose.strength}` : "포즈 · LoRA 없음";
}

function loraItems(loras, pose) {
  const found = poseLora({ file: "" }, loras);
  const items = (loras || []).map((entry) => ({ value: String(entry), label: middleEllipsis(shortLoraName(String(entry)), NAME_MAX) }));
  return optionItems(items, pose.file, { empty: found ? `자동: ${middleEllipsis(shortLoraName(found), NAME_MAX)}` : "자동 (못 찾음)" });
}

function warnings(state, view) {
  const pose = state.moss_pose;
  return [
    state.reference.on && WITH_REFERENCE,
    inpaintByDetailer(state) && INPAINT,
    (view.loras || []).length > 0 && !poseLora(pose, view.loras) && NO_LORA,
    pose.source === "photo" && !nodeInstalled(DWPOSE) && NO_DWPOSE,
    state.unet && !/sft/i.test(state.unet) && NOT_SFT,
  ].filter(Boolean);
}

function skeletonBox(state, view) {
  const shown = view.memory.mossPoseSkeleton;
  const current = sameSkeleton(shown, state.moss_pose, generationSize(state));
  return h("div", { class: "ais-pose-skeleton" }, current ? h("img", { class: "ais-i2i-img", src: view.imageUrl?.(shown), alt: "뼈대" }) : h("span", {}, shown ? "설정이 바뀜: 뼈대 보기로 다시" : "뼈대"));
}

function body(state, view) {
  const pose = state.moss_pose;
  const write = (patch) => view.set((s) => { Object.assign(s.moss_pose, patch); }, true);
  const either = (key, value, text, title) => pill(pose[key] === value, () => write({ [key]: value }), { on: text, off: text, title });
  const ready = pose.source === "skeleton";
  const part = (key, text) => pill(pose[key] && !ready, () => write({ [key]: !pose[key] }), { on: text, off: text, disabled: ready, title: ready ? "뼈대 그림은 그대로 씀" : `${text} 뼈대도 뽑기` });
  const fromGallery = view.galleryPicture && h("button", { type: "button", class: "ais-pill off", title: "갤러리에서 고른 그림의 포즈를 씀", onClick: async () => {
    const name = await view.galleryPicture();
    if (name) write({ image: name });
  } }, "갤러리 그림 쓰기");
  const preview = h("button", { type: "button", class: "ais-pill off", disabled: !pose.image, title: "생성하지 않고 뼈대만 뽑아 보기", onClick: () => view.preview?.() }, "뼈대 보기");
  return h("div", { class: `ais-ext-body ais-pose-body${pose.on ? "" : " ais-pose-idle"}` },
    h("div", { class: "ais-pose-pictures" },
      imageBox(pose, view, { key: "image", node: view.picture, label: "포즈 그림", clear: true, section: CARD_KEY }),
      skeletonBox(state, view)),
    h("div", { class: "ais-pose-fields" },
      h("div", { class: "ais-pose-line" }, fromGallery, preview),
      row("그림", either("source", "photo", "사진·그림", "사람이 있는 그림에서 뼈대를 뽑음 (DWPose)"), either("source", "skeleton", "뼈대 그림", "검은 바탕에 색 선으로 된 OpenPose·DWPose 그림을 그대로 씀")),
      row("뽑을 것", part("hands", "손"), part("face", "얼굴")),
      row("맞춤", either("fit", "contain", "전체 보이게", "비율이 다르면 옆이나 위아래를 비움"), either("fit", "cover", "꽉 채우기", "비율이 다르면 가장자리를 자름")),
      row("세기", numberBox(pose.strength, (value) => write({ strength: Math.min(POSE_STRENGTH_MAX, Math.max(0, value)) }), { min: 0, max: POSE_STRENGTH_MAX, step: 0.05, width: 62, title: "포즈 LoRA 의 세기. 너무 굳어 보이면 0.7 쪽으로" })),
      row("LoRA", select(loraItems(view.loras, pose), pose.file, (value) => write({ file: value }), { "aria-label": "포즈 LoRA" })),
      warnings(state, view).map((text) => h("div", { class: "ais-note ais-pose-warn" }, text)),
      h("div", { class: "ais-note" }, NOTE),
      ready ? null : h("div", { class: "ais-note" }, FIRST_TIME)));
}

/**
 * The card. `view`: `family`, `memory`, `set(write, rerender)`, `rerender()`, `loras` (the LoRA list), `picture` ({url, upload}),
 * `galleryPicture()` (copies the picked gallery image into input/ and answers its name), `preview()` (뼈대 보기), `imageUrl(ref)`.
 */
export function renderMossPose(state, view) {
  const reason = mossPoseBlock(view.family);
  return h("div", { class: "ais-node ais-ext-group ais-pose-card" },
    h("div", { class: "ais-nt" }, h("span", {}, "포즈 (MOSS)")),
    h("div", { class: "ais-nb" }, extLine({
      key: CARD_KEY,
      label: status(state, view),
      on: state.moss_pose.on,
      reason,
      open: view.memory.open.has(CARD_KEY) && !reason,
      toggle: () => view.set((s) => {
        s.moss_pose.on = !s.moss_pose.on;
        if (s.moss_pose.on) view.memory.open.add(CARD_KEY); // what it needs is below the switch
      }, true),
      flipOpen: () => flip(view, CARD_KEY),
      body: () => body(state, view),
    })));
}
