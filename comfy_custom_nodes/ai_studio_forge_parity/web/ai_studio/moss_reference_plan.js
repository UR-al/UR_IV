// Anima studio: what MOSS-Image's reference run feeds (pack 1.32.0, ArcAnima's SnapRef Moss). Pure ES module: nothing runs
// at import. The Python side is studio_moss_reference.py; the pictures are the card's, shared with Anima's SnapRef
// (reference_plan.js), the settings are MOSS's own (`reference.moss`): the numbers are linear here, 1 = as trained.
import { STYLE_SLOTS, isMix, stylePictures, styleOnly } from "./reference_plan.js";

export const MOSS_REFERENCE_METHOD = "snapref_moss"; // AIStudioAnimaReference's method on MOSS
export const MOSS_REFERENCE_MODES = Object.freeze(["char", "cs", "style_only", "mix"]);
export const MOSS_BACKGROUNDS = Object.freeze(["auto", "remove", "keep"]);
export const MOSS_REFERENCE_DEFAULT = Object.freeze({ file: "", mode: "char", strength: 1.0, fidelity: 1.0, weight_1: 1.0, weight_2: 1.0, weight_3: 1.0,
  style_share: 0.5, background: "auto" });

/** The slots whose character pictures get a weight box: none for a lone picture, which has 세기. */
export function weightedCharacters(reference) {
  if (styleOnly(reference, "moss")) return [];
  const { image, image_2: second, image_3: third, image_right: right } = reference;
  const pictures = reference.characters === "two" ? [image, right] : isMix(reference, "moss") ? [image] : [image, second, third];
  const slots = STYLE_SLOTS.filter((slot) => pictures[slot - 1]);
  return slots.length > 1 ? slots : [];
}

/** What the three picture roles get: `{image, weight}` per slot. In Mix the art styles come after the character(s). */
function pictureSlots(reference) {
  if (styleOnly(reference, "moss")) return stylePictures(reference);
  const weighted = weightedCharacters(reference);
  const character = (image, slot) => ({ image, weight: weighted.includes(slot) ? reference.moss[`weight_${slot}`] : 1.0 });
  const style = (slot) => ({ image: reference[`style_image_${slot}`], weight: reference[`style_weight_${slot}`] });
  const { image, image_2: second, image_3: third, image_right: right } = reference;
  const mix = isMix(reference, "moss");
  if (reference.characters === "two") {
    return [character(image || right, 1), character(image && right, 2), ...(mix ? [style(1)] : [])];
  }
  return [character(image, 1), ...(mix ? [style(1), style(2)] : [character(second, 2), character(third, 3)])];
}

/** The MOSS twin of reference_plan.snaprefPlan, in the same shape. `file` "" = the node takes the newest adapter. */
export function mossReferencePlan(reference) {
  const { file, mode, strength, fidelity, style_share, background } = reference.moss;
  const slots = pictureSlots(reference);
  const onlyStyle = styleOnly(reference, "moss");
  const two = reference.characters === "two" && !onlyStyle;
  const inputs = { method: MOSS_REFERENCE_METHOD, file, mode: onlyStyle ? "style" : mode, strength, fidelity, style_share, background, two_characters: two };
  for (const slot of STYLE_SLOTS) inputs[`weight_${slot}`] = slots[slot - 1]?.weight ?? 1.0;
  const { image, image_right: right } = reference;
  return {
    path: onlyStyle ? "style" : mode === "mix" ? "mix" : "character",
    images: STYLE_SLOTS.map((slot) => slots[slot - 1]?.image || ""),
    inputs,
    file,
    fileSwapped: false,
    hasWeight: slots.some((slot) => slot.image && slot.weight > 0),
    emptySide: !two || (image && right) ? "" : image ? "right" : "left",
  };
}

/**
 * Gives the reference node `id` of an API prompt the transparency of its pictures: each LoadImage's MASK (output 1) beside
 * its IMAGE. Written here, not in the graph, so a workflow saved before 1.32.0 has it too.
 */
export function linkReferenceMasks(prompt, id) {
  const inputs = prompt[String(id)]?.inputs;
  if (inputs?.method !== MOSS_REFERENCE_METHOD) return;
  for (const slot of STYLE_SLOTS) {
    const link = inputs[slot === 1 ? "image" : `image_${slot}`];
    if (Array.isArray(link) && prompt[String(link[0])]?.class_type === "LoadImage") inputs[`mask_${slot}`] = [link[0], 1];
  }
}
