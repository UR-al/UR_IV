// Anima studio: the "레퍼런스" card's 2인 part (pack 1.23.0, SnapRef only; MOSS's too since 1.32.0): the 1인 / 2인 switch, the left and right
// pictures side by side with their descriptions, 좌우 바꾸기 and the count tag box. What a run makes of it is
// reference_plan.js. Pure ES module: nothing runs at import.
import { imageBox } from "./reference_image_box.js";
import { PAIR_KINDS, REFERENCE_CHARACTERS, hasSoloTag, supportsDuo } from "./reference_plan.js";
import { h, pill } from "./studio_dom.js";
import { assembledPrompt, generationSize } from "./studio_logic.js";

const CHARACTER_LABELS = Object.freeze({ one: "1인", two: "2인" });
const KIND_LABELS = Object.freeze({ girl: "여자", boy: "남자", other: "기타" });
const SIDES = Object.freeze([
  { side: "left", key: "image", node: "image", label: "왼쪽 캐릭터", placeholder: "예: a witch girl" },
  { side: "right", key: "image_right", node: "image2", label: "오른쪽 캐릭터", placeholder: "예: a magical girl" },
]);
export const COUNT_TAG_LABEL = "그림의 인원 태그(2girls 등)를 프롬프트에 넣기";
export const SWAP_LABEL = "좌우 바꾸기";
export const PAIR_NOTICES = Object.freeze({
  portrait: "공식 권장: 가로로 긴 크기",
  // one side alone runs as a single picture; the prompt still describes both people (the other one from its words)
  left: "왼쪽 그림이 비어 있음: 오른쪽 한 장으로 실행 (프롬프트엔 두 사람 설명이 그대로 들어감)",
  right: "오른쪽 그림이 비어 있음: 왼쪽 한 장으로 실행 (프롬프트엔 두 사람 설명이 그대로 들어감)",
  solo: "프롬프트에 solo 가 있음: 2인이면 지우기 (공식 예시는 solo 대신 2girls 같은 인원 태그)",
});

/** The 1인 / 2인 pills (the 인원 row under the method row). */
export function characterPills(reference, view) {
  return REFERENCE_CHARACTERS.map((value) => pill(reference.characters === value,
    () => view.set((s) => { s.reference.characters = value; }, true), { on: CHARACTER_LABELS[value], off: CHARACTER_LABELS[value] }));
}

/** Swaps the two sides: the pictures, the descriptions and the kinds. Mutates `state`. */
export function swapSides(state) {
  const { reference } = state;
  const { pair } = reference;
  [reference.image, reference.image_right] = [reference.image_right, reference.image];
  [pair.left_text, pair.right_text] = [pair.right_text, pair.left_text];
  [pair.left_kind, pair.right_kind] = [pair.right_kind, pair.left_kind];
}

function side(reference, view, { side: name, key, node, label, placeholder }) {
  const textKey = `${name}_text`;
  const kindKey = `${name}_kind`;
  const kinds = PAIR_KINDS.map((kind) => pill(reference.pair[kindKey] === kind,
    () => view.set((s) => { s.reference.pair[kindKey] = kind; }, true), { on: KIND_LABELS[kind], off: KIND_LABELS[kind] }));
  return h("div", { class: "ais-ref-side" },
    imageBox(reference, view, { key, node: view[node], label, clear: true }),
    h("input", { class: "ais-f ais-ref-side-text", value: reference.pair[textKey], placeholder, title: `${label} 설명: 프롬프트 맨 앞에 들어감`,
      onChange: (event) => view.set((s) => { s.reference.pair[textKey] = event.target.value; }) }),
    h("div", { class: "ais-ref-kinds" }, kinds));
}

/** The picture column in 2인: left and right boxes, 좌우 바꾸기, the count tag box and the notices. `plan`: snaprefPlan. */
export function pairPictures(state, view, plan) {
  const { reference } = state;
  const size = generationSize(state);
  const moss = view.family === "moss";
  const native = moss || supportsDuo(plan?.file);
  const advice = moss ? "인물별로 한 장씩 사용합니다. 좌우 위치는 고정되지 않으니 인원과 각자의 자리·동작을 프롬프트에 적으세요."
    : native ? "V3 · 인물별로 한 장씩 사용합니다. 좌우 위치는 고정되지 않습니다. 2girls 같은 인원 태그와 장면을 적으세요."
    : plan?.file ? "이전 버전은 두 그림을 나란히 붙입니다. 인물을 따로 참조하려면 V3 파일을 고르세요." : "";
  const notes = [advice, !native && size.height > size.width ? PAIR_NOTICES.portrait : "",
    plan?.emptySide ? (native ? "한 장만 넣은 경우 다른 인물의 특징을 프롬프트에 적으세요." : PAIR_NOTICES[plan.emptySide]) : "",
    hasSoloTag(assembledPrompt(state)) ? PAIR_NOTICES.solo : ""].filter(Boolean);
  return [
    h("div", { class: "ais-ref-pair" }, SIDES.map((entry, index) =>
      side(reference, view, native ? { ...entry, label: `캐릭터 ${index + 1}` } : entry))),
    h("button", { type: "button", class: "ais-add", title: "그림·설명·성별을 서로 바꿈", onClick: () => view.set(swapSides, true) }, SWAP_LABEL),
    h("label", { class: "ais-ref-check" },
      h("input", { type: "checkbox", checked: reference.pair.count_tag,
        onChange: (event) => view.set((s) => { s.reference.pair.count_tag = Boolean(event.target.checked); }, true) }),
      h("span", {}, COUNT_TAG_LABEL)),
    ...notes.map((text) => h("div", { class: "ais-note" }, text)),
  ];
}
