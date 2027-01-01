// Anima studio: how tall the UI nodes are (as tall as the window shows at 100 %), and the room that takes from what lies below them.
// No ComfyUI import: the nodes and groups are LiteGraph objects, so node:test can use plain ones.

const LAID_OUT = 960; // the height the studio workflow was laid out with
const TALLEST = 1400;
const AROUND = 141; // ComfyUI's bars above and below the canvas, and the nodes' own titles
const GAP = 40;

export const uiHeight = (windowHeight) => Math.min(TALLEST, Math.max(LAID_OUT, Math.round(windowHeight || 0) - AROUND));

/**
 * Moves the nodes and groups that lie under the UI nodes (the engine room) out of their way, all by the same distance, which it returns.
 * They stay there when the nodes get shorter again: a saved workflow is moved once.
 */
export function clearBelow(uis, items) {
  const top = Math.min(...uis.map(({ pos }) => pos[1]));
  const bottom = Math.max(...uis.map(({ pos, size }) => pos[1] + size[1]));
  const below = items.filter(({ pos }) => pos[1] >= top + LAID_OUT - GAP);
  const way = bottom + GAP - Math.min(...below.map(({ pos }) => pos[1]));
  if (!(way > 0) || !Number.isFinite(way)) return 0;
  for (const item of below) item.pos = [item.pos[0], item.pos[1] + way];
  return way;
}
