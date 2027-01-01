// node:test for structured EXIF formatting, automatic diffing, baseline pinning, and Gallery XYZ cell badges
// (web/ai_studio/exif_format.js, exif_view.js, result_view.js). Run: cd frontend && npm run test:pack
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

import { installFakeDom } from "./fake_dom.mjs";
import { diffInfotext, parseInfotext } from "../web/ai_studio/exif_format.js";
import { ExifView } from "../web/ai_studio/exif_view.js";
import { ResultView } from "../web/ai_studio/result_view.js";

beforeEach(() => installFakeDom());

const ascii = (text) => [...new TextEncoder().encode(text)];
const pngChunk = (type, bytes) => [
  bytes.length >>> 24, (bytes.length >>> 16) & 255, (bytes.length >>> 8) & 255, bytes.length & 255,
  ...ascii(type), ...bytes, 0, 0, 0, 0,
];
const png = (texts = {}) => Uint8Array.from([
  137, 80, 78, 71, 13, 10, 26, 10,
  ...Object.entries(texts).flatMap(([key, text]) => pngChunk("tEXt", [...ascii(key), 0, ...ascii(text)])),
  ...pngChunk("IEND", []),
]).buffer;
const settled = async () => {
  for (let i = 0; i < 20; i++) await new Promise((done) => setImmediate(done));
};

const CELL1 = [
  "1girl, smile, <lora:ANIMA/ena-e18:1:mix=style> <lora:ANIMA/uyouu:1:mix=style>",
  "Negative prompt: lowres, bad hands",
  'Steps: 32, Sampler: EXP Heun 2 x0 SDE, Schedule type: Flow Cosmos Dynamic, CFG scale: 3, Shift: 3, Seed: 100, Size: 832x1216, Model: anima-2.9b, Module 1: qwen_image_vae, Module 2: qwen_3_06b_base, DoRA: "LyCORIS fp32 (as trained)", LoRA mix: "style: ena-e18 1->0.707, uyouu 1->0.707"',
].join("\n");

const CELL2 = [
  "1girl, smile, outdoor, <lora:ANIMA/ena-e18:1.5:mix=style> <lora:ANIMA/uyouu:1:mix=style>",
  "Negative prompt: lowres, bad hands",
  'Steps: 32, Sampler: EXP Heun 2 x0 SDE, Schedule type: Flow Cosmos Dynamic, CFG scale: 3.5, Shift: 3, Seed: 101, Size: 832x1216, Model: anima-2.9b, Module 1: qwen_image_vae, Module 2: qwen_3_06b_base, DoRA: "LyCORIS fp32 (as trained)", LoRA mix: "style: ena-e18 1.5->1.248, uyouu 1->0.832"',
].join("\n");

const CELL3 = CELL2.replace("CFG scale: 3.5", "CFG scale: 4.5").replace("Seed: 101", "Seed: 102");

test("parseInfotext separates LoRA tags from clean prompt and unquotes Forge parameters", () => {
  const p = parseInfotext(CELL1);
  assert.equal(p.structured, true);
  assert.equal(p.cleanPositive, "1girl, smile");
  assert.equal(p.negative, "lowres, bad hands");
  assert.equal(p.loras.length, 2);
  assert.deepEqual([p.loras[0].shortName, p.loras[0].strength, p.loras[0].mix], ["ena-e18", "1", "style"]);
  assert.equal(p.loraMix, "style: ena-e18 1->0.707, uyouu 1->0.707");
  assert.equal(p.params.get("DoRA"), "LyCORIS fp32 (as trained)");
  const modules = p.coreItems.find((it) => it.key === "Modules");
  assert.equal(modules?.value, "qwen_image_vae · qwen_3_06b_base");
});

test("diffInfotext orders meaningful parameter/LoRA/Mix diffs ahead of Seed", () => {
  const d = diffInfotext(parseInfotext(CELL1), parseInfotext(CELL2));
  assert.equal(d.identical, false);
  assert.equal(d.onlySeed, false);
  const keys = d.items.map((it) => it.key);
  assert.equal(keys[0], "LoRA mix");
  assert.ok(keys.includes("lora:ANIMA/ena-e18"));
  assert.ok(keys.includes("CFG scale"));
  assert.ok(keys.includes("Prompt"));
  assert.equal(keys[keys.length - 1], "Seed"); // Seed always last so real XYZ diffs stand out first
});

test("ExifView shows structured cards, XYZ cell info, automatic diff, baseline pin, and 요약/원문 toggle", async () => {
  const files = { "c1.png": CELL1, "c2.png": CELL2, "c3.png": CELL3 };
  const view = new ExifView(null, {
    imageUrl: (img) => `/view/${img.filename}`,
    readImage: async (img) => png({ parameters: files[img.filename] }),
    pullSettings: () => {},
  });

  const xyz1 = { index: 1, total: 3, axes: [{ letter: "X", type: "[LoRA Mix] 상한", value: "1.0", full: "[LoRA Mix] 상한: 1.0" }], text: "[LoRA Mix] 상한: 1.0" };
  const xyz2 = { index: 2, total: 3, axes: [{ letter: "X", type: "[LoRA Mix] 상한", value: "1.5", full: "[LoRA Mix] 상한: 1.5" }], text: "[LoRA Mix] 상한: 1.5" };

  view.onStudioEvent("selected", { image: { filename: "c1.png" }, record: { xyz: xyz1 } });
  await settled();
  assert.ok(view.element.querySelector("[data-exif-xyz]").textContent.includes("1.0"));
  assert.ok(view.element.querySelector("[data-exif-loras]").textContent.includes("ena-e18"));

  // Pin c1 as baseline, then view c2 and c3 -> c3 still compares against pinned c1!
  view.element.byClass("ais-exif-pin")[0].fire("click");
  view.onStudioEvent("selected", { image: { filename: "c2.png" }, record: { xyz: xyz2 } });
  await settled();
  const diff2 = view.element.querySelector("[data-exif-diff]").textContent;
  assert.ok(diff2.includes("기준(c1.png) 대비 바뀐 설정"));
  assert.ok(diff2.includes("3.5"));

  view.onStudioEvent("selected", { image: { filename: "c3.png" }, record: null });
  await settled();
  const diff3 = view.element.querySelector("[data-exif-diff]").textContent;
  assert.ok(diff3.includes("기준(c1.png) 대비 바뀐 설정"));
  assert.ok(diff3.includes("3") && diff3.includes("4.5"));

  // 요약 -> 원문 toggle reveals raw parameters entry cleanly
  const modeBtn = view.element.byClass("ais-pill")[0];
  assert.equal(modeBtn.textContent, "요약");
  modeBtn.fire("click");
  assert.equal(view.element.byClass("ais-pill")[0].textContent, "원문");
  assert.equal(view.element.querySelector("[data-exif-params]"), null);
});

test("ResultView displays XYZ cell caption on the preview stage and #N badges on thumbnails", () => {
  const picks = [];
  const view = new ResultView({ value: "{}" }, {
    imageUrl: (img) => `/view/${img.filename}`,
    action: () => {},
    selected: (image, record) => picks.push([image?.filename, record?.xyz?.index]),
  });
  const xyz = { index: 2, total: 4, axes: [{ letter: "X", type: "CFG Scale", value: "3.5", full: "CFG Scale: 3.5" }], text: "CFG Scale: 3.5" };
  view.onStudioEvent("images", {
    items: [{ image: { filename: "cell2.png", subfolder: "", type: "output" }, record: { seed: 7, xyz } }],
    replace: true,
  });
  assert.ok(view.element.querySelector("[data-stage-xyz]").textContent.includes("CFG Scale: 3.5"));
  assert.equal(view.element.byClass("ais-thumb-xyz")[0].textContent, "#2");
  assert.deepEqual(picks[picks.length - 1], ["cell2.png", 2]);
});
