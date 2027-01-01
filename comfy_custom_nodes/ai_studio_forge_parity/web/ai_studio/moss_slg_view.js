// Anima studio: the model card's "레이어 스킵" row (MOSS-Image only; pack 1.31.0). Its layer buttons are also the switch.
import { MOSS_SKIP_LAYERS, MOSS_SLG_SCALE_MAX, SLG_MODE_LABELS, normalizeMossSlg, toggleSkipLayer } from "./moss_slg_plan.js";
import { h, numberBox, pill, row, select } from "./studio_dom.js";

const MODES = [
  { value: "uncond", label: `${SLG_MODE_LABELS.uncond} (공식 권장)` },
  { value: "standard", label: SLG_MODE_LABELS.standard },
];
const MODE_TITLE =
  "네거티브 스킵: 네거티브 패스에서만 블록을 뺌. 시간은 그대로, CFG 1 에서는 차이 없음\n" +
  "표준 SLG: 블록을 뺀 포지티브를 한 번 더 돌려 그 차이를 더함. 구간 안의 스텝이 약 1.5배 걸림. 네거티브 스킵 대신 쓰는 방식";
const ANY_LAYER = "OpenMOSS 안내: 22, 24, 26 모두 화질에 도움이 될 수 있음";
const LAYER_TITLE = { 22: "OpenMOSS 권장 블록", 24: ANY_LAYER, 26: ANY_LAYER };
const LAYERS_OFF = "켜진 블록만 건너뜀. 모두 끄면 레이어 스킵 없이 그림";

/** The rows: which layers and which way, and standard SLG's numbers when it is the way. */
export function mossSlgRows(s, { blocked, set }) {
  const slg = normalizeMossSlg(s.moss_slg);
  const on = s.moss_layer_skip !== false && !blocked;
  const write = (changes) => set((st) => { st.moss_slg = normalizeMossSlg({ ...st.moss_slg, ...changes }); });
  const press = (layer) => () => set((st) => {
    const next = toggleSkipLayer(st.moss_layer_skip !== false, normalizeMossSlg(st.moss_slg).layers, layer);
    st.moss_layer_skip = next.on;
    st.moss_slg = normalizeMossSlg({ ...st.moss_slg, layers: next.layers });
  });
  const layers = MOSS_SKIP_LAYERS.map((layer) => pill(on && slg.layers.includes(layer), press(layer), {
    on: String(layer), off: String(layer), title: blocked || `${LAYER_TITLE[layer]}\n${LAYERS_OFF}`, disabled: Boolean(blocked), focusKey: `moss-skip-${layer}`,
  }));
  // A number is written without drawing the panel again: the press that leaves the box (생성, the next box) must still
  // find its target. The boxes show what was kept instead: a clamped value, a window turned round.
  const boxes = {};
  const box = (key, max, step, title) => (boxes[key] = numberBox(slg[key], (value) => set((st) => {
    st.moss_slg = normalizeMossSlg({ ...st.moss_slg, [key]: value });
    for (const [name, element] of Object.entries(boxes)) element.value = String(st.moss_slg[name]);
  }, false), { min: 0, max, step, width: 50, title, disabled: Boolean(blocked) }));
  return [
    row("레이어 스킵", h("span", { class: "ais-step-switches" }, layers),
      select(MODES, slg.mode, (mode) => write({ mode }), { title: blocked || MODE_TITLE, disabled: Boolean(blocked), "aria-label": "레이어 스킵 방식" })),
    slg.mode === "standard"
      ? row("표준 SLG", "세기", box("scale", MOSS_SLG_SCALE_MAX, 0.1, "공식 값 3. 0 이면 안 씀"),
        "구간", box("start", 1, 0.01, "시작 (0 = 처음). 공식 값 0.01"), "~", box("end", 1, 0.01, "끝 (1 = 마지막 스텝까지). 공식 값 1"))
      : null,
  ];
}
