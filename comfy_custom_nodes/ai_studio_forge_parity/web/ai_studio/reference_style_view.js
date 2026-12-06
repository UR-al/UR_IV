// Anima studio: the "레퍼런스" card's 그림체 (v2s) block (pack 1.23.0, SnapRef only): up to three art style pictures, each
// with its own 세기. It is used only while no character picture is set (a character + style mix was never trained), so a
// character picture greys it. What a run makes of it is reference_plan.js. Pure ES module: nothing runs at import.
import { imageBox } from "./reference_image_box.js";
import { STYLE_SLOTS, hasCharacterPicture } from "./reference_plan.js";
import { h, numberBox } from "./studio_dom.js";
import { PICK_NOTICES } from "./studio_logic.js";

export const STYLE_TITLE = "그림체 (v2s)";
export const STYLE_NOTICES = Object.freeze({
  locked: "캐릭터 그림이 있으면 그림체 칸은 쓰지 않습니다 — 캐릭터+그림체 모드는 캐릭터 그림의 그림체를 씁니다",
  balanced: "작은 그림도 같은 크기로 키워서 씀 (그림 크기 자동 맞춤)",
  noFile: PICK_NOTICES.referenceStyleFile,
});
const NODES = ["image", "image2", "image3"]; // the picture roles the slots run in (reference_image, _2, _3)
const ROLES = ["reference_image", "reference_image_2", "reference_image_3"];

const fileName = (entry) => String(entry || "").replace(/\\/g, "/").split("/").pop();
/** The style path reads another (v2s) file than the pick: `picked` "" = no file was picked, so none "cannot" do style. */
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
  const locked = hasCharacterPicture(reference);
  const slots = shownSlots(reference, view).map((slot) => h("div", { class: "ais-ref-style-slot" },
    imageBox(reference, view, { key: `style_image_${slot}`, node: view[NODES[slot - 1]], label: `그림체 ${slot}`, clear: true, inert: locked }),
    weight(reference, view, slot, locked)));
  const fileNote = plan?.path !== "style" ? "" : !plan.file ? STYLE_NOTICES.noFile : plan.fileSwapped ? swappedFileNotice(plan.file, reference.snapref.file) : "";
  const notes = [locked ? STYLE_NOTICES.locked : "", STYLE_NOTICES.balanced, fileNote].filter(Boolean);
  return h("div", { class: `ais-ref-style${locked ? " dis" : ""}`, "aria-disabled": locked ? "true" : undefined },
    h("div", { class: "ais-ref-style-title" }, STYLE_TITLE), slots, notes.map((text) => h("div", { class: "ais-note" }, text)));
}
