// Style reads up to three individually weighted pictures. Mix shares one strength across its style sockets.
import { imageBox } from "./reference_image_box.js";
import { STYLE_SLOTS, hasCharacterPicture, styleOnly } from "./reference_plan.js";
import { h, numberBox } from "./studio_dom.js";
import { PICK_NOTICES } from "./studio_logic.js";

export const STYLE_TITLE = "그림체";
export const STYLE_NOTICES = Object.freeze({
  locked: "별도 그림체를 함께 쓰려면 Mix를, 그림체만 쓰려면 그림체만 모드를 선택하세요.",
  balanced: "작은 그림도 같은 크기로 키워서 씀 (그림 크기 자동 맞춤)",
  mossStyle: "그림체는 배경까지 그림 전체를 읽습니다.",
  mossMix: "그림체는 최대 두 장이며 세기를 따로 정합니다.",
  noFile: PICK_NOTICES.referenceStyleFile,
});
const NODES = ["image", "image2", "image3"]; // the picture roles the slots run in (reference_image, _2, _3)
const ROLES = ["reference_image", "reference_image_2", "reference_image_3"];

const fileName = (entry) => String(entry || "").replace(/\\/g, "/").split("/").pop();
/** Explain an automatic style file choice without claiming an empty pick is incompatible. */
export const swappedFileNotice = (file, picked = "") =>
  (picked ? `고른 파일은 그림체를 못 씀: 이번 실행은 ${fileName(file)}` : `파일을 안 골라서 이번 실행은 ${fileName(file)}`);

/** Slot 1 always; a later slot once the one before holds a picture (or it holds one itself), where the graph has its role. */
function shownSlots(reference, view) {
  return STYLE_SLOTS.filter((slot, index) => (index === 0 || reference[`style_image_${slot - 1}`] || reference[`style_image_${slot}`])
    && (!view.hasRole || view.hasRole(ROLES[index])));
}

function weight(reference, view, slot, locked) {
  const key = `style_weight_${slot}`;
  const write = (value) => view.set((s) => { s.reference[key] = Math.max(0, Math.min(2, value)); }, true);
  return h("div", { class: "ais-ref-weight" },
    h("span", { class: "ais-ref-weight-label" }, "세기"),
    h("input", { type: "range", class: "ais-ref-range", min: "0", max: "2", step: "0.05", value: String(reference[key]), disabled: locked,
      "aria-label": `그림체 ${slot} 세기`, onChange: (event) => write(Number(event.target.value)) }),
    numberBox(reference[key], write, { min: 0, max: 2, step: 0.05, width: 52, disabled: locked, title: "1 = 학습값. 그림 자체의 모습이 너무 들어오면 낮추기" }));
}

/** The block, at the bottom of the picture column. `plan`: snaprefPlan of the reference. */
export function styleBlock(reference, view, plan) {
  const moss = view.family === "moss";
  const mixed = plan?.path === "mix";
  const offset = mixed ? (reference.characters === "two" ? 2 : 1) : 0;
  const locked = !mixed && (moss ? !styleOnly(reference, "moss") : hasCharacterPicture(reference));
  const slots = shownSlots(reference, view).filter((slot) => slot + offset <= NODES.length && (!view.hasRole || view.hasRole(ROLES[slot + offset - 1])))
    .map((slot) => h("div", { class: "ais-ref-style-slot" },
      imageBox(reference, view, { key: `style_image_${slot}`, node: view[NODES[slot + offset - 1]], label: `그림체 ${slot}`, clear: true, inert: locked }),
      !mixed || moss || slot === 1 ? weight(reference, view, slot, locked) : null));
  const fileNote = plan?.path !== "style" || moss ? "" : !plan.file ? STYLE_NOTICES.noFile : plan.fileSwapped ? swappedFileNotice(plan.file, reference.snapref.file) : "";
  const hint = mixed ? (offset === 2 ? "두 캐릭터와 그림체 한 장을 함께 사용합니다." : moss ? STYLE_NOTICES.mossMix : "그림체는 최대 두 장이며 같은 세기가 적용됩니다.")
    : moss ? STYLE_NOTICES.mossStyle : STYLE_NOTICES.balanced;
  const notes = [locked ? STYLE_NOTICES.locked : hint, fileNote].filter(Boolean);
  return h("div", { class: `ais-ref-style${locked ? " dis" : ""}`, "aria-disabled": locked ? "true" : undefined },
    h("div", { class: "ais-ref-style-title" }, STYLE_TITLE), slots, notes.map((text) => h("div", { class: "ais-note" }, text)));
}
