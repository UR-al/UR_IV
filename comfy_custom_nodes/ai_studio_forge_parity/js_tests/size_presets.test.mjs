// node:test for the size presets (pack 1.41.0, web/ai_studio/size_presets.js). Run: cd frontend && npm run test:pack
import assert from "node:assert/strict";
import { test } from "node:test";

import { SIZE_RATIOS, SIZE_TIERS, ratioSize, sizeMark, tierSize } from "../web/ai_studio/size_presets.js";

test("1MP, 1.5MP and 2MP are the squares of 1024, 1536 and 2048", () => {
  assert.deepEqual(SIZE_TIERS.map(({ name }) => [name, tierSize(name)]), [
    ["1MP", { width: 1024, height: 1024 }], ["1.5MP", { width: 1536, height: 1536 }], ["2MP", { width: 2048, height: 2048 }],
  ]);
});

test("a ratio keeps the long side: the sizes in use are one press from their preset", () => {
  const names = SIZE_RATIOS.map(({ name }) => name);
  assert.deepEqual(names, ["3:4", "2:3"]);
  assert.deepEqual(ratioSize({ width: 2048, height: 2048 }, "3:4", 16), { width: 1536, height: 2048 });
  assert.deepEqual(ratioSize({ width: 1536, height: 1536 }, "2:3", 16), { width: 1024, height: 1536 });
  assert.deepEqual(ratioSize({ width: 1536, height: 2048 }, "2:3", 16), { width: 1360, height: 2048 }); // a multiple of the model's step
});

test("a wide size stays wide, a size of its own keeps its long side", () => {
  assert.deepEqual(ratioSize({ width: 2048, height: 1536 }, "2:3", 8), { width: 2048, height: 1368 });
  assert.deepEqual(ratioSize({ width: 1216, height: 1024 }, "3:4", 8), { width: 1216, height: 912 });
});

test("what is lit: the preset of the long side and the ratio, nothing for a size of its own", () => {
  const mark = (width, height, step = 16) => sizeMark({ width, height }, step);
  assert.deepEqual(mark(2048, 2048), { tier: "2MP", ratio: "" });
  assert.deepEqual(mark(1536, 2048), { tier: "2MP", ratio: "3:4" });
  assert.deepEqual(mark(2048, 1536), { tier: "2MP", ratio: "3:4" });
  assert.deepEqual(mark(1360, 2048), { tier: "2MP", ratio: "2:3" });
  assert.deepEqual(mark(1024, 1536), { tier: "1.5MP", ratio: "2:3" });
  assert.deepEqual(mark(1024, 1472), { tier: "", ratio: "" });
  assert.deepEqual(mark(1000, 2048), { tier: "", ratio: "" });
  assert.deepEqual(mark(912, 1216, 8), { tier: "", ratio: "3:4" });
});
