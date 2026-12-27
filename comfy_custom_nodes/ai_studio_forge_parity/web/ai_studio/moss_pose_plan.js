// Anima studio: MOSS-Image pose control (pack 1.35.0): the settings, the LoRA's file and the nodes a run gets. Pure ES
// module, the twin of studio_moss_pose.py for the settings (golden cases: moss_pose_normalize, moss_pose_runs).
// The nodes are written into the API prompt when it is queued, not into the graph, so a workflow saved before 1.35.0 has
// them too, and only the main sampler reads them: Hires, SAM3 and the detailers sample without the LoRA and the skeleton.

export const POSE_SOURCES = Object.freeze(["photo", "skeleton"]);
export const POSE_FITS = Object.freeze(["contain", "cover"]);
export const POSE_STRENGTH_MAX = 2;
export const MOSS_POSE_DEFAULT = Object.freeze({ on: false, image: "", source: "photo", fit: "contain", hands: true, face: true, strength: 1, file: "" });
export const POSE_TEXT_KEY = "MOSS pose";
export const SKELETON_NODE = "AIStudioPoseSkeleton"; // studio_pose_nodes.py
const PROMPTS_NODE = "AIStudioMossPose";
const POSE_LORA = /moss.*pose.*control/i; // moss_image_sft_pose_control_lora.safetensors
const NO_PLACE = "포즈: 이 워크플로에는 포즈를 걸 자리가 없음. AI Studio Anima.json 을 새로 여세요";
// Roles a MOSS run always leaves out: their nodes stand for the pose's, so ComfyUI has a node to mark while it works.
const SPARE_ROLES = ["krea2_ref", "unet38", "qwen35", "pos_encode38", "neg_encode38"];

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

function strengthOf(value) {
  const number = typeof value === "number" || (typeof value === "string" && value.trim()) ? Number(value) : NaN;
  return Number.isFinite(number) ? Math.min(POSE_STRENGTH_MAX, Math.max(0, number)) : MOSS_POSE_DEFAULT.strength;
}

export function normalizeMossPose(value) {
  const raw = isObject(value) ? value : {};
  const out = { ...MOSS_POSE_DEFAULT, strength: strengthOf(raw.strength) };
  for (const key of ["on", "hands", "face"]) if (typeof raw[key] === "boolean") out[key] = raw[key];
  for (const key of ["image", "file"]) if (typeof raw[key] === "string") out[key] = raw[key].trim();
  if (POSE_SOURCES.includes(raw.source)) out.source = raw.source;
  if (POSE_FITS.includes(raw.fit)) out.fit = raw.fit;
  return out;
}

/** The card of an image read from its text (`params`: its keys); off without the key. */
export function readMossPose(params) {
  let raw = null;
  try {
    raw = JSON.parse(params[POSE_TEXT_KEY] || "null");
  } catch {
    // not ours, or cut: the image counts as one without a pose
  }
  const pose = normalizeMossPose(raw);
  return { ...pose, on: Boolean(pose.image) };
}

const baseName = (entry) => String(entry).replace(/\\/g, "/").split("/").pop().toLowerCase();

/** The entry of the LoRA list a run loads: the picked file (also after a move to another folder), else the first that is named like one; "" = none. */
export function poseLora(pose, loras) {
  const files = (loras || []).map(String);
  if (pose.file) return files.find((entry) => entry === pose.file) || files.find((entry) => baseName(entry) === baseName(pose.file)) || "";
  return files.find((entry) => POSE_LORA.test(baseName(entry))) || "";
}

/** AIStudioPoseSkeleton's inputs. `size`: the generation's; the model lays skeleton and picture over each other one to one. */
export const skeletonInputs = ({ image, source, hands, face, fit }, { width, height }) => ({ image, source, hands, face, fit, width, height });

/** Is `shown` (what the node said it drew) the skeleton a run of `pose` gets? */
export function sameSkeleton(shown, pose, size) {
  const parts = pose.source === "photo" ? ["hands", "face"] : []; // a ready skeleton is used as it is
  const wanted = skeletonInputs(pose, size);
  return Boolean(shown) && ["image", "source", "fit", "width", "height", ...parts].every((key) => shown[key] === wanted[key]);
}

function freeIds(prompt, roleIds, count) {
  const spare = SPARE_ROLES.map((role) => roleIds[role]).filter((id) => id !== undefined && id !== null && !prompt[String(id)]).map(String);
  let next = Math.max(0, ...[...Object.keys(prompt), ...Object.values(roleIds)].map(Number).filter(Number.isFinite));
  while (spare.length < count) spare.push(String((next += 1)));
  return spare.slice(0, count);
}

/** The id 뼈대 보기 queues its node under. */
export const skeletonId = (roleIds) => freeIds({}, roleIds, 1)[0];

/** Puts the skeleton, the LoRA (`lora`: a list entry) and the prompts with it before the sampler of an API prompt. */
export function linkPose(prompt, roleIds, { pose, lora, size }) {
  const inputsOf = (role) => prompt[String(roleIds[role])]?.inputs;
  const [sampler, positive, negative, vae] = ["sampler", "pos_encode", "neg_encode", "vae"].map(inputsOf);
  if (!sampler || !positive || !negative || !vae) throw new Error(NO_PLACE);
  const [skeleton, loader, prompts] = freeIds(prompt, roleIds, 3);
  const { clip, text, steps, forge_syntax, layout = "" } = positive;
  Object.assign(prompt, {
    [skeleton]: { class_type: SKELETON_NODE, inputs: skeletonInputs(pose, size), _meta: { title: "포즈 뼈대" } },
    [loader]: { class_type: "LoraLoaderModelOnly", inputs: { model: sampler.model, lora_name: lora, strength_model: pose.strength }, _meta: { title: "포즈 LoRA" } },
    [prompts]: {
      class_type: PROMPTS_NODE,
      inputs: { clip, vae: [String(roleIds.vae), 0], skeleton: [skeleton, 0], text, negative_text: negative.text, steps, forge_syntax, layout },
      _meta: { title: "포즈 프롬프트" },
    },
  });
  Object.assign(sampler, { model: [loader, 0], positive: [prompts, 0], negative: [prompts, 1] });
}
