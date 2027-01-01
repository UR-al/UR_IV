// node:test for the result column with a prompt list (pack 1.41.0): which prompt of how many is drawn, the time left, and the
// gallery kept apart by prompt. Run: cd frontend && npm run test:pack
import assert from "node:assert/strict";
import { test } from "node:test";

import { installFakeDom, mount } from "./fake_dom.mjs";
import { ResultView } from "../web/ai_studio/result_view.js";

installFakeDom();

const ref = (filename) => ({ filename, subfolder: "", type: "output" });
const item = (filename, xyz) => ({ image: ref(filename), record: xyz ? { xyz } : null });

function setup(saved = {}) {
  const widget = { value: JSON.stringify(saved) };
  const view = new ResultView(widget, { imageUrl: (image) => `/view/${image.filename}`, action: () => {} });
  mount(view.element);
  const one = (name) => view.element.byClass(name)[0];
  const groups = () => view.element.byClass("ais-group").map((group) => [group.byClass("ais-group-head")[0].text, group.byClass("ais-thumb").map((thumb) => thumb.attrs["aria-label"])]);
  const images = (names, row, replace = false) => view.onStudioEvent("images", { items: names.map((name) => item(name)), replace, ...(row ? { row } : {}) });
  return { view, widget, one, groups, images, thumbs: () => view.element.byClass("ais-thumb").map((thumb) => thumb.attrs["aria-label"]) };
}

const row = (no, name, press = "a") => ({ key: `${press}/${no}`, no, name });
const LINE = { at: 1, rows: [{ no: 1, name: "빗속 거리", state: "done" }, { no: 2, name: "도서관", state: "now" }, { no: 4, name: "링 위", state: "wait" }] };
const tick = (more = {}) => ({ value: 20, max: 50, percent: 40, eta: 100, left: 2700, cell: { index: 4, total: 9, text: "LoRA: K2 끝" }, ...more });

test("a list: which prompt of how many, a bar a prompt, the cell and its step, and when all of it is done", () => {
  const { view, one } = setup();
  view.onStudioEvent("line", LINE);
  view.onStudioEvent("running", { running: true, kind: "xyz" });
  assert.match(one("ais-progress").text, /^프롬프트 2 \/ 3 · 도서관.*준비 중$/);
  view.onStudioEvent("progress", tick());
  assert.match(one("ais-progress").text, /^프롬프트 2 \/ 3 · 도서관약 45분 남음 · .*\d+:\d\d쯤 끝칸 4 \/ 9 · LoRA: K2 끝 · 스텝 20 \/ 50$/);
  const bars = one("ais-progress").byClass("ais-progress-bar");
  assert.deepEqual(bars.map((bar) => [bar.classList.contains("done"), bar.attrs.title, bar.children[0].style.cssText]),
    [[true, "1 빗속 거리", "width:100%"], [false, "2 도서관", "width:38%"], [false, "4 링 위", "width:0%"]]);
  view.onStudioEvent("line", null);
  view.onStudioEvent("running", { running: false, elapsed: 1000 });
  assert.equal(one("ais-progress").hidden, true);
});

test("one prompt: one bar, for the whole plot", () => {
  const { view, one } = setup();
  view.onStudioEvent("running", { running: true, kind: "xyz" });
  view.onStudioEvent("progress", tick({ left: 900 }));
  assert.match(one("ais-progress").text, /^칸 4 \/ 9 · LoRA: K2 끝 · 스텝 20 \/ 50약 15분 남음 · /);
  assert.deepEqual(one("ais-progress").byClass("ais-progress-bar").map((bar) => bar.children[0].style.cssText), ["width:38%"]);
  view.onStudioEvent("progress", tick({ cell: null, left: null }));
  assert.equal(one("ais-progress").text, "스텝 20 / 50");
  assert.equal(one("ais-progress-bar").children[0].style.cssText, "width:40%");
});

test("the gallery keeps the pictures of each prompt together under its number and name, the newest first", () => {
  const { groups, images, view, thumbs } = setup();
  images(["old.png"]);
  images(["a1.png"], row(1, "빗속 거리"));
  images(["a2.png"], row(1, "빗속 거리"));
  images(["b1.png"], row(2, "도서관"));
  assert.deepEqual(groups(), [["2도서관", ["b1.png"]], ["1빗속 거리", ["a2.png", "a1.png"]], ["", ["old.png"]]]);
  view.element.byClass("ais-thumb")[2].fire("click");
  assert.equal(view.selectedItem().image.filename, "a1.png");
  assert.deepEqual(view.element.byClass("sel").map((thumb) => thumb.attrs["aria-label"]), ["a1.png"]);
  images(["a3.png"], row(1, "빗속 거리", "b")); // the same row of another press
  assert.deepEqual(groups().map(([head, files]) => [head, files.length]), [["1빗속 거리", 1], ["2도서관", 1], ["1빗속 거리", 2], ["", 1]]);
  assert.equal(thumbs()[0], "a3.png");
});

test("pictures of one prompt have no groups: the strip as it was", () => {
  const { images, view } = setup();
  images(["a.png"]);
  images(["b.png"]);
  assert.equal(view.element.byClass("ais-group").length, 0);
  assert.equal(view.element.byClass("ais-gallery")[0].children.length, 2);
});

test("the names are saved with the workflow and go when their last picture does", () => {
  const { images, widget, view } = setup({ auto_clear: true });
  images(["a.png"], row(1, "빗속 거리"));
  images(["b.png"], row(2, "도서관"));
  assert.deepEqual(setup(JSON.parse(widget.value)).groups(), [["2도서관", ["b.png"]], ["1빗속 거리", ["a.png"]]]);
  images(["c.png"], row(3, "링 위", "b"), true); // the next press, with 자동 비우기
  assert.deepEqual(JSON.parse(widget.value).rows, { "b/3": { no: 3, name: "링 위" } });
  images(["d.png"], null, true);
  assert.deepEqual(JSON.parse(widget.value).rows, {});
  assert.deepEqual(view.view.gallery, [ref("d.png")]);
});

test("a broken saved list of names is left out", () => {
  const gallery = [{ ...ref("a.png"), row: "x" }, { ...ref("b.png"), row: "y" }, { ...ref("c.png"), row: 3 }];
  assert.deepEqual(setup({ gallery, rows: { x: { no: 1, name: "하나" }, y: "no" } }).groups(), [["1하나", ["a.png"]], ["", ["b.png", "c.png"]]]);
  assert.deepEqual(setup({ gallery, rows: null }).groups(), []);
});

test("the big picture says which prompt and cell it is", () => {
  const { view, one, images } = setup();
  view.onStudioEvent("images", { items: [item("a.png", { index: 3, total: 9, text: "LoRA: K2 끝", short: "K2" })], row: row(2, "도서관") });
  assert.equal(one("ais-stage-xyz").text, "2도서관칸 3/9LoRA: K2 끝");
  assert.equal(one("ais-thumb-xyz").text, "K2");
  images(["b.png"], row(2, "도서관"));
  assert.equal(one("ais-stage-xyz").text, "2도서관");
  images(["c.png"]);
  assert.equal(one("ais-stage-xyz"), undefined);
});

test("a finished picture picked during a run stays in the big place, until the next one is done or 미리보기 is pressed", () => {
  const { view, one, images } = setup();
  const big = () => one("ais-stage-img").attrs.src;
  const live = () => big().startsWith("blob:");
  const step = () => view.onStudioEvent("preview", { blob: new Blob(["step"]) });
  view.onStudioEvent("running", { running: true, kind: "xyz" });
  images(["a1.png"], row(1, "빗속 거리"));
  images(["a2.png"], row(1, "빗속 거리"));
  step();
  assert.equal(live(), true);
  view.element.byClass("ais-thumb")[1].fire("click");
  assert.equal(big(), "/view/a1.png");
  step();
  assert.equal(big(), "/view/a1.png");
  view.element.byTag("button").find((button) => button.text === "미리보기").fire("click");
  assert.equal(live(), true);
  view.element.byClass("ais-thumb")[1].fire("click");
  images(["a3.png"], row(1, "빗속 거리"));
  step();
  assert.equal(live(), true);
  view.onStudioEvent("running", { running: false, elapsed: 1000 });
  assert.equal(big(), "/view/a3.png");
});

test("a night's line fits: 120 pictures stay in the gallery", () => {
  const { images, thumbs } = setup();
  images(Array.from({ length: 130 }, (_, k) => `${k}.png`), row(1, "하나"));
  assert.equal(thumbs().length, 120);
});
