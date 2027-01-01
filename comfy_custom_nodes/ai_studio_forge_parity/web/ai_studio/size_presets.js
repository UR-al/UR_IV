// Anima studio: the size row's presets. A preset is a square, named as it is called here (1MP = 1024, 1.5MP = 1536, 2MP = 2048 a
// side, not its real pixel count); a ratio then makes one side shorter.
// No DOM and no side effects (ComfyUI also loads this file as an extension).

export const SIZE_TIERS = Object.freeze([["1MP", 1024], ["1.5MP", 1536], ["2MP", 2048]].map(([name, side]) => Object.freeze({ name, side })));
export const SIZE_RATIOS = Object.freeze([["3:4", 3 / 4], ["2:3", 2 / 3]].map(([name, value]) => Object.freeze({ name, value })));

const shortSide = (long, value, step) => Math.round((long * value) / step) * step;

export function tierSize(name) {
  const { side } = SIZE_TIERS.find((tier) => tier.name === name);
  return { width: side, height: side };
}

/** `size` in the ratio `name`: its long side stays, a square stands up. `step`: what the model's sides are a multiple of. */
export function ratioSize({ width, height }, name, step) {
  const long = Math.max(width, height);
  const short = shortSide(long, SIZE_RATIOS.find((ratio) => ratio.name === name).value, step);
  return width > height ? { width: long, height: short } : { width: short, height: long };
}

/** The preset and the ratio a size is (`""`: none): what the row lights up. */
export function sizeMark({ width, height }, step) {
  const long = Math.max(width, height);
  const short = Math.min(width, height);
  const ratio = SIZE_RATIOS.find(({ value }) => shortSide(long, value, step) === short)?.name || "";
  const tier = long === short || ratio ? SIZE_TIERS.find(({ side }) => side === long)?.name || "" : "";
  return { tier, ratio };
}
