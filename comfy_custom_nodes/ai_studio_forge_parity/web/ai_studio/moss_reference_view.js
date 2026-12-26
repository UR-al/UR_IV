// Anima studio: the "레퍼런스" card's settings on MOSS-Image (pack 1.32.0, SnapRef Moss). Pure ES module: nothing runs at
// import. The picture boxes are the card's own (reference_view.js).
import { MOSS_BACKGROUNDS, MOSS_REFERENCE_MODES, weightedCharacters } from "./moss_reference_plan.js";
import { isMix, styleOnly } from "./reference_plan.js";
import { numberBox, optionItems, select } from "./studio_dom.js";

const MODE_LABELS = Object.freeze({ char: "캐릭터만", cs: "캐릭터+그림체", style_only: "그림체만", mix: "Mix · 캐릭터 + 별도 그림체" });
const BACKGROUND_LABELS = Object.freeze({ auto: "자동 (인물만)", remove: "꼭 제거", keep: "그대로" });
const items = (values, labels) => values.map((value) => ({ value, label: labels[value] }));
const MODE_ITEMS = items(MOSS_REFERENCE_MODES, MODE_LABELS);
const BACKGROUND_ITEMS = items(MOSS_BACKGROUNDS, BACKGROUND_LABELS);
const BACKGROUND_TITLE = "캐릭터 그림에서 읽을 부분. 투명 PNG 는 투명한 곳을 빼고 읽음\n"
  + "자동: 배경을 빼고, 뺄 수 없으면 전체를 읽음\n꼭 제거: 뺄 수 없으면 실행을 멈춤\n그대로: 배경까지 읽음";
const NO_FILE = "[파일 없음: models/snapref_moss 에 받기]";

/** The rows under 인원. `field(label, control)`: the card's row; `view.mossRefs`: the adapter files, the first = the default. */
export function mossReferenceFields(reference, view, field) {
  const values = reference.moss;
  const files = view.mossRefs || [];
  const write = (key, rerender = false) => (value) => view.set((s) => { s.reference.moss[key] = value; }, rerender);
  const number = (key, label, max, title) => field(label, numberBox(values[key], write(key), { width: 62, min: 0, max, step: 0.05, title }));
  const file = values.file || files[0] || "";
  const onlyStyle = styleOnly(reference, "moss");
  return [
    field("파일", select(optionItems(files, file, { empty: files.length ? "[파일]" : NO_FILE }), file, write("file", true))),
    field("모드", select(MODE_ITEMS, values.mode, write("mode", true))),
    number("strength", "세기", 2, "1 = 학습값, 0 = 안 씀"),
    ...weightedCharacters(reference).map((slot) => number(`weight_${slot}`, `비중 ${slot}`, 2, "이 캐릭터 그림이 얼마나 반영되는지. 1 = 학습값, 0 = 안 씀")),
    values.mode === "cs" || isMix(reference, "moss") ? number("style_share", "그림체 비율", 1, "0 = 캐릭터만, 1 = 그림체만. 0.5 부터 시작") : null,
    number("fidelity", "충실도", 1, "1 = 그림대로. 옷을 바꾸려면 새 옷을 프롬프트에 적고 0.5~0.75. 너무 낮으면 얼굴도 달라짐"),
    onlyStyle ? null : field("배경", select(BACKGROUND_ITEMS, values.background, write("background"), { title: BACKGROUND_TITLE })),
  ];
}
