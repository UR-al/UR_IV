// node:test for the UI nodes' height (pack 1.41.0, web/ai_studio/studio_heights.js). Run: cd frontend && npm run test:pack
import assert from "node:assert/strict";
import { test } from "node:test";

import { clearBelow, uiHeight } from "../web/ai_studio/studio_heights.js";

test("the nodes take the window's height, never less than the workflow was laid out for", () => {
  assert.deepEqual([1290, 1080, 700, 2100, undefined].map(uiHeight), [1149, 960, 960, 1400, 960]);
});

const at = (y, height = 100, x = 0) => ({ pos: [x, y], size: [300, height] });

test("what lies under the nodes moves down as one, once; the rest stays", () => {
  const uis = [at(22, 1149), at(22, 1149, 806)];
  const beside = at(300, 100, 2600);
  const [group, node, far] = [at(1040, 500), at(1120), at(3000)];
  const way = clearBelow(uis, [beside, node, group, far]);
  assert.equal(way, 22 + 1149 + 40 - 1040);
  assert.deepEqual([beside, group, node, far].map(({ pos }) => pos[1]), [300, 1040 + way, 1120 + way, 3000 + way]);
  assert.equal(clearBelow(uis, [beside, node, group, far]), 0); // a saved workflow is not moved again
});

test("nodes of the old height, or nothing under them: nothing moves", () => {
  const group = at(1040);
  assert.equal(clearBelow([at(22, 960)], [group]), 0);
  assert.equal(clearBelow([at(22, 1149)], []), 0);
  assert.equal(clearBelow([], [group]), 0);
  assert.equal(group.pos[1], 1040);
});
