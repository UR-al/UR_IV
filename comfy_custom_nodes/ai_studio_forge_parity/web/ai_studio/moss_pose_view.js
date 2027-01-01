// Anima studio: the "구도 제어" card (MOSS-Image only; pack 1.35.0, depth and outlines 1.36.0) in the 확장기능 group: the picture,
// what the control LoRA gets of it (skeleton, depth, outlines), how strictly it is followed and for how many of the steps.
// Pure ES module: nothing runs at import (ComfyUI also loads this file as an extension).
import { extLine, flip } from "./ext_view.js";
import { middleEllipsis, shortLoraName } from "./lora_names.js";
import { CONTROL_KINDS, POSE_STRENGTH_MAX, missingControlLora, poseLora, sameSkeleton } from "./moss_pose_plan.js";
import { imageBox } from "./reference_image_box.js";
import { nodeInstalled } from "./reference_view.js";
import { h, numberBox, optionItems, pill, row, select } from "./studio_dom.js";
import { generationSize, inpaintByDetailer } from "./studio_logic.js";

const CARD_KEY = "moss_pose";
const BLOCKED = "불가: 구도 제어 카드는 MOSS-Image 에서만 됨";
const KINDS = {
  pose: {
    node: "DWPreprocessor",
    draw: "사람이 있는 그림에서 뼈대를 뽑음 (DWPose)",
    title: "관절·손·얼굴 방향만 따라감. 체형·옷·배경은 프롬프트대로",
    ready: "검은 바탕에 색 선으로 된 OpenPose·DWPose 그림을 그대로 씀",
    note: "프롬프트에는 인물·옷·배경을 적기. 자세는 뼈대가 정함",
    firstTime: "DWPose 모델이 없으면 처음에 약 350MB 를 받음",
  },
  depth: {
    node: "DepthAnythingV2Preprocessor",
    draw: "넣은 그림에서 깊이를 뽑음 (Depth Anything V2)",
    title: "입체감과 앞뒤를 따라감. 원근이 센 구도나 겹친 두 사람에. 체형·옷 실루엣도 따라옴",
    ready: "가까울수록 흰 흑백 깊이 그림을 그대로 씀",
    note: "원본과 너무 같거나 어두우면 거는 구간을 40~60% 로 줄이기",
    firstTime: "Depth Anything V2 모델이 없으면 처음에 약 1.3GB 를 받음 (비상업용 라이선스)",
  },
  canny: {
    node: "CannyEdgePreprocessor",
    draw: "넣은 그림에서 윤곽선을 뽑음 (Canny)",
    title: "윤곽선을 그대로 따라감. 같은 그림을 다른 그림체로 바꿀 때. 머리·옷 선도 따라옴",
    ready: "검은 바탕에 흰 선 그림을 그대로 씀",
    note: "잡선이 많으면 문턱값을 올리기. 머리·옷을 바꾸려면 거는 구간을 줄이기",
    firstTime: "",
  },
};
const NO_AUX = "사진에서 뽑을 comfyui_controlnet_aux 가 설치돼 있지 않음. 이미 뽑아 둔 그림은 그대로 쓸 수 있음";
const WITH_REFERENCE = "레퍼런스와 같이 못 씀: SnapRef 가 다른 참고 그림을 받지 않음. 하나를 끄기";
const NOT_SFT = "구도 LoRA 는 MOSS-Image-SFT 로 학습됨. 지금 체크포인트는 이름으로 보아 SFT 가 아님: 약하게 들을 수 있음";
const INPAINT = "인페인트에서는 메인 샘플러를 안 써서 듣지 않음";
const NOTE = "Hires·SAM3 에는 걸리지 않음";
const NAME_MAX = 40;
const END_TITLE = "앞쪽 몇 % 의 스텝에만 걸지. 줄이면 큰 구도만 잡고 나머지는 프롬프트대로 그림. 100 = 끝까지";

export const mossPoseBlock = (family) => (family === "moss" ? "" : BLOCKED);

function status(state, view) {
  const pose = state.moss_pose;
  if (!pose.on || mossPoseBlock(view.family)) return "구도 제어";
  const { label } = CONTROL_KINDS[pose.kind];
  if (!pose.image) return `구도 · ${label} · 그림 없음`;
  return poseLora(pose, view.loras) ? `구도 · ${label} · 세기 ${pose.strength}${pose.end < 100 ? ` · 앞 ${pose.end}%` : ""}` : `구도 · ${label} · LoRA 없음`;
}

function loraItems(loras, pose) {
  const found = poseLora({ ...pose, file: "" }, loras);
  const items = (loras || []).map((entry) => ({ value: String(entry), label: middleEllipsis(shortLoraName(String(entry)), NAME_MAX) }));
  return optionItems(items, pose.file, { empty: found ? `자동: ${middleEllipsis(shortLoraName(found), NAME_MAX)}` : "자동 (못 찾음)" });
}

function warnings(state, view) {
  const pose = state.moss_pose;
  return [
    state.reference.on && WITH_REFERENCE,
    inpaintByDetailer(state) && INPAINT,
    (view.loras || []).length > 0 && !poseLora(pose, view.loras) && missingControlLora(pose),
    pose.source === "photo" && !nodeInstalled(KINDS[pose.kind].node) && NO_AUX,
    state.unet && !/sft/i.test(state.unet) && NOT_SFT,
  ].filter(Boolean);
}

function skeletonBox(state, view) {
  const shown = view.memory.mossPoseSkeleton;
  const { result } = CONTROL_KINDS[state.moss_pose.kind];
  const current = sameSkeleton(shown, state.moss_pose, generationSize(state));
  return h("div", { class: "ais-pose-skeleton" }, current ? h("img", { class: "ais-i2i-img", src: view.imageUrl?.(shown), alt: result }) : h("span", {}, shown ? `설정이 바뀜: ${result} 보기로 다시` : result));
}

function body(state, view) {
  const pose = state.moss_pose;
  const write = (patch) => view.set((s) => { Object.assign(s.moss_pose, patch); }, true);
  const either = (key, value, text, title) => pill(pose[key] === value, () => write({ [key]: value }), { on: text, off: text, title });
  const ready = pose.source === "skeleton";
  const { result } = CONTROL_KINDS[pose.kind];
  const kind = KINDS[pose.kind];
  // Another kind: its own LoRA, and a picture that is a control picture already is of the old one.
  const kinds = Object.entries(CONTROL_KINDS).map(([key, { label }]) => pill(pose.kind === key, () => {
    if (pose.kind !== key) write({ kind: key, file: "", ...(ready ? { image: "" } : {}) });
  }, { on: label, off: label, title: KINDS[key].title }));
  const part = (key, text) => pill(pose[key] && !ready, () => write({ [key]: !pose[key] }), { on: text, off: text, disabled: ready, title: ready ? "뼈대 그림은 그대로 씀" : `${text} 뼈대도 뽑기` });
  const number = (key, label, { min, max, step }, title) => numberBox(pose[key], (value) => write({ [key]: Math.min(max, Math.max(min, value)) }), { min, max, step, width: 62, title, label });
  const whole = (key, label, span, title) => numberBox(pose[key], (value) => write({ [key]: Math.round(Math.min(span.max, Math.max(span.min, value))) }), { ...span, width: 62, title, label });
  const threshold = { min: 0, max: 255, step: 5 };
  const own = {
    pose: () => row("뽑을 것", part("hands", "손"), part("face", "얼굴")),
    depth: () => null,
    canny: () => (ready ? null : row("문턱값", whole("low", "윤곽선 낮은 문턱", threshold, "낮출수록 흐린 선까지 이어짐"), "~", whole("high", "윤곽선 높은 문턱", threshold, "올릴수록 뚜렷한 선만 남음"))),
  }[pose.kind];
  const fromGallery = view.galleryPicture && h("button", { type: "button", class: "ais-pill off", title: "갤러리에서 고른 그림의 구도를 씀", onClick: async () => {
    const name = await view.galleryPicture();
    if (name) write({ image: name });
  } }, "갤러리 그림 쓰기");
  const preview = h("button", { type: "button", class: "ais-pill off", disabled: !pose.image, title: `생성하지 않고 ${result}만 뽑아 보기`, onClick: () => view.preview?.() }, `${result} 보기`);
  return h("div", { class: `ais-ext-body ais-pose-body${pose.on ? "" : " ais-pose-idle"}` },
    h("div", { class: "ais-pose-pictures" },
      imageBox(pose, view, { key: "image", node: view.picture, label: "구도 그림", clear: true, section: CARD_KEY }),
      skeletonBox(state, view)),
    h("div", { class: "ais-pose-fields" },
      h("div", { class: "ais-pose-line" }, fromGallery, preview),
      row("종류", kinds),
      row("그림", either("source", "photo", "사진·그림", kind.draw), either("source", "skeleton", `${result} 그림`, kind.ready)),
      own(),
      row("맞춤", either("fit", "contain", "전체 보이게", "비율이 다르면 옆이나 위아래를 비움"), either("fit", "cover", "꽉 채우기", "비율이 다르면 가장자리를 자름")),
      row("세기", number("strength", "구도 LoRA 세기", { min: 0, max: POSE_STRENGTH_MAX, step: 0.05 }, "구도 LoRA 의 세기. 너무 굳어 보이면 0.7 쪽으로"),
        h("span", { class: "ais-label" }, "거는 구간"), "앞", whole("end", "거는 구간 %", { min: 5, max: 100, step: 5 }, END_TITLE), "%"),
      row("LoRA", select(loraItems(view.loras, pose), pose.file, (value) => write({ file: value }), { "aria-label": "구도 LoRA" })),
      warnings(state, view).map((text) => h("div", { class: "ais-note ais-pose-warn" }, text)),
      h("div", { class: "ais-note" }, `${kind.note}. ${NOTE}`),
      ready || !kind.firstTime ? null : h("div", { class: "ais-note" }, kind.firstTime)));
}

/**
 * The card. `view`: `family`, `memory`, `set(write, rerender)`, `rerender()`, `loras` (the LoRA list), `picture` ({url, upload}),
 * `galleryPicture()` (copies the picked gallery image into input/ and answers its name), `preview()` (뼈대·깊이·윤곽선 보기), `imageUrl(ref)`.
 */
export function renderMossPose(state, view) {
  const reason = mossPoseBlock(view.family);
  return h("div", { class: "ais-node ais-ext-group ais-pose-card" },
    h("div", { class: "ais-nt" }, h("span", {}, "구도 제어 (MOSS)")),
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
