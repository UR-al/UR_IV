// Anima studio: one picture box of the "레퍼런스" card (moved out of reference_view.js in pack 1.23.0, which added the
// 2인 and 그림체 boxes). Pure ES module: nothing runs at import.
import { h } from "./studio_dom.js";

/**
 * A picture box of the reference's `key` (e.g. "image", "image_right", "style_image_1"), read and uploaded through `node`
 * (a LoadImage role's {url, upload}); the state keeps the name, which the run writes into its role. `clear` adds a remove
 * button; `inert` shows the picture without picking or removing (a locked section). `section`: the state's part it writes to.
 */
export function imageBox(reference, view, { key, node, label, clear = false, inert = false, section = "reference" }) {
  const value = reference[key]; // not the node's value: a fresh LoadImage holds the first file of input/
  const file = h("input", { type: "file", accept: "image/*", hidden: true, onChange: async (event) => {
    const chosen = event.target.files?.[0];
    if (!chosen) return;
    const uploaded = await node?.upload(chosen);
    if (uploaded?.name) view.set((s) => { s[section][key] = uploaded.name; }, true);
  } });
  const picture = value
    ? h("img", { class: "ais-i2i-img", src: node?.url(value), alt: label })
    : h("span", {}, label);
  const remove = clear && value && !inert
    ? h("button", { type: "button", class: "ais-mini ais-ref-clear", title: "빼기", onClick: (event) => {
      event.stopPropagation();
      view.set((s) => { s[section][key] = ""; }, true);
    } }, "×")
    : null;
  if (inert) return h("div", { class: "ais-i2i-box", "aria-disabled": "true" }, picture);
  return h("div", { class: "ais-i2i-box", title: "눌러서 이미지 고르기", onClick: () => file.click() }, picture, remove, file);
}
