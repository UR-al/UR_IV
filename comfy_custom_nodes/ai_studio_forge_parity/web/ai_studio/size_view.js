// Anima studio: the size row under the prompt card: 1MP / 1.5MP / 2MP, a ratio, the two sides, ⇅ and 장수. It is the size of the next
// run: the i2i tab's own while that tab is picked.
// Pure ES module: nothing runs at import (ComfyUI also loads this file as an extension).
import { SIZE_RATIOS, SIZE_TIERS, ratioSize, sizeMark, tierSize } from "./size_presets.js";
import { h, numberBox } from "./studio_dom.js";

/** `set(mutate)`: saves without drawing the panel. Answers the row and `refresh(state)`, which follows a size changed elsewhere. */
export function sizeRow(s, { set, step }) {
  const i2i = s.tab === "i2i";
  const owner = (state) => (i2i ? state.i2i : state);
  const put = (size) => set((state) => { Object.assign(owner(state), size); });
  const size = () => ({ width: owner(s).width, height: owner(s).height });
  const button = (text, note, title, onClick) =>
    h("button", { type: "button", class: "ais-size", title, "data-focus-key": `size-${text}`, onClick }, h("b", {}, text), note ? h("span", {}, note) : null);
  const tiers = SIZE_TIERS.map(({ name, side }) => button(name, `${side}×${side}`, `${side}×${side} 정사각형`, () => put(tierSize(name))));
  const ratios = SIZE_RATIOS.map(({ name }) => button(name, "", `긴 변은 그대로 두고 ${name} 로 (가로 그림은 가로로)`, () => put(ratioSize(size(), name, step))));
  const side = (key, label) => numberBox(owner(s)[key], (value) => put({ [key]: value }), { min: 64, max: 4096, step, width: 56, label });
  const boxes = { width: side("width", "가로"), height: side("height", "세로") };
  const turn = h("button", { type: "button", class: "ais-mini", title: "가로 세로 바꾸기", "aria-label": "가로 세로 바꾸기", "data-focus-key": "size-turn",
    onClick: () => put({ width: size().height, height: size().width }) }, "⇅");
  const batch = numberBox(s.batch, (value) => set((state) => { state.batch = value; }), { min: 1, max: 16, step: 1, width: 40, label: "장수" });

  function refresh(state) {
    const now = owner(state);
    const mark = sizeMark(now, step);
    const light = (element, on) => {
      element.classList.toggle("on", on);
      element.setAttribute("aria-pressed", on ? "true" : "false");
    };
    SIZE_TIERS.forEach(({ name }, index) => light(tiers[index], name === mark.tier));
    SIZE_RATIOS.forEach(({ name }, index) => light(ratios[index], name === mark.ratio));
    for (const [key, box] of Object.entries(boxes)) if (Number(box.value) !== now[key]) box.value = String(now[key]);
  }
  refresh(s);

  const element = h("div", { class: "ais-node ais-sizes" }, h("strong", {}, i2i ? "크기 · i2i" : "크기"),
    h("span", { class: "ais-size-group" }, tiers), h("span", { class: "ais-size-group" }, ratios),
    h("span", { class: "ais-size-sides" }, boxes.width, "×", boxes.height, turn),
    h("label", {}, "장수", batch));
  return { element, refresh };
}
