// Anima studio: MOSS-Image control by a picture's pose, depth or outlines (pack 1.35.0; the setting is still named
// moss_pose): the settings, the LoRA's file and the nodes a run gets. Pure ES module, the twin of studio_moss_pose.py for
// the settings (golden cases: moss_pose_normalize, moss_pose_runs).
// The nodes are written into the API prompt when it is queued, not into the graph, so a workflow saved before 1.35.0 has
// them too, and only the main sampler reads them: Hires, SAM3 and the detailers sample without the LoRA and the picture.

// `lora`: how the kind's control LoRA of thedeoxen/MOSS-Image-*-control-lora is found; `file`: what it is called there.
const kindOf = (name) => Object.freeze({ lora: new RegExp(`moss.*${name}.*control`, "i"), file: `moss_image_sft_${name}_control_lora.safetensors` });
export const CONTROL_KINDS = Object.freeze({
  pose: Object.freeze({ label: "포즈", result: "뼈대", ...kindOf("pose") }),
  depth: Object.freeze({ label: "깊이", result: "깊이", ...kindOf("depth") }),
  canny: Object.freeze({ label: "윤곽선", result: "윤곽선", ...kindOf("canny") }),
});
export const POSE_SOURCES = Object.freeze(["photo", "skeleton"]);
export const POSE_FITS = Object.freeze(["contain", "cover"]);
export const POSE_STRENGTH_MAX = 2;
export const MOSS_POSE_DEFAULT = Object.freeze({
  on: false, kind: "pose", image: "", source: "photo", fit: "contain", hands: true, face: true, low: 100, high: 200, strength: 1, end: 100, file: "",
});
const WHOLE = Object.freeze({ low: [0, 255], high: [0, 255], end: [5, 100] }); // Canny's thresholds, and the percent of the steps
export const POSE_TEXT_KEY = "MOSS pose";
export const SKELETON_NODE = "AIStudioPoseSkeleton"; // studio_pose_nodes.py
const PROMPTS_NODE = "AIStudioMossPose";
const STEPS_NODE = "AIStudioControlSteps"; // studio_control_steps.py
const NO_PLACE = "구도 제어: 이 워크플로에는 포즈·깊이·윤곽선을 걸 자리가 없음. AI Studio Anima.json 을 새로 여세요";
// Roles a MOSS run always leaves out: their nodes stand for the control's, so ComfyUI has a node to mark while it works.
const SPARE_ROLES = ["krea2_ref", "unet38", "qwen35", "pos_encode38", "neg_encode38"];

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

function numberOf(raw, key, low, high) {
  const value = raw[key];
  const number = typeof value === "number" || (typeof value === "string" && value.trim()) ? Number(value) : NaN;
  return Number.isFinite(number) ? Math.min(high, Math.max(low, number)) : MOSS_POSE_DEFAULT[key];
}

export function normalizeMossPose(value) {
  const raw = isObject(value) ? value : {};
  const out = { ...MOSS_POSE_DEFAULT, strength: numberOf(raw, "strength", 0, POSE_STRENGTH_MAX) };
  for (const [key, span] of Object.entries(WHOLE)) out[key] = Math.floor(numberOf(raw, key, ...span) + 0.5);
  if (typeof raw.kind === "string" && Object.hasOwn(CONTROL_KINDS, raw.kind)) out.kind = raw.kind;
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

/** The entry of the LoRA list a run loads: the picked file (also after a move to another folder), else the first named like one of the kind; "" = none. */
export function poseLora(pose, loras) {
  const files = (loras || []).map(String);
  if (pose.file) return files.find((entry) => entry === pose.file) || files.find((entry) => baseName(entry) === baseName(pose.file)) || "";
  return files.find((entry) => CONTROL_KINDS[pose.kind].lora.test(baseName(entry))) || "";
}

export const missingControlLora = ({ kind }) => `${CONTROL_KINDS[kind].label} LoRA 가 목록에 없음: ${CONTROL_KINDS[kind].file} 를 LoRA 폴더에 넣기`;

/** AIStudioPoseSkeleton's inputs. `size`: the generation's; the model lays skeleton and picture over each other one to one. */
export const skeletonInputs = ({ image, kind, source, hands, face, low, high, fit }, { width, height }) => ({ image, kind, source, hands, face, low, high, fit, width, height });

const KIND_PARTS = { pose: ["hands", "face"], depth: [], canny: ["low", "high"] };

/** Is `shown` (what the node said it drew) the control picture a run of `pose` gets? */
export function sameSkeleton(shown, pose, size) {
  const parts = pose.source === "photo" ? KIND_PARTS[pose.kind] : []; // a ready one is used as it is
  const wanted = skeletonInputs(pose, size);
  return Boolean(shown) && ["image", "kind", "source", "fit", "width", "height", ...parts].every((key) => shown[key] === wanted[key]);
}

function freeIds(prompt, roleIds, count) {
  const spare = SPARE_ROLES.map((role) => roleIds[role]).filter((id) => id !== undefined && id !== null && !prompt[String(id)]).map(String);
  let next = Math.max(0, ...[...Object.keys(prompt), ...Object.values(roleIds)].map(Number).filter(Number.isFinite));
  while (spare.length < count) spare.push(String((next += 1)));
  return spare.slice(0, count);
}

/** The id 미리 보기 queues its node under. */
export const skeletonId = (roleIds) => freeIds({}, roleIds, 1)[0];

/** Puts the control picture, the LoRA (`lora`: a list entry) and the prompts with it before the sampler of an API prompt; for the
 * first steps only (`pose.end` below 100), also what the sampler had, which the rest of the steps go on with. */
export function linkPose(prompt, roleIds, { pose, lora, size }) {
  const inputsOf = (role) => prompt[String(roleIds[role])]?.inputs;
  const [sampler, positive, negative, vae] = ["sampler", "pos_encode", "neg_encode", "vae"].map(inputsOf);
  if (!sampler || !positive || !negative || !vae) throw new Error(NO_PLACE);
  const [skeleton, loader, prompts, stepsId] = freeIds(prompt, roleIds, 4);
  const { clip, text, steps, forge_syntax, layout = "" } = positive;
  Object.assign(prompt, {
    [skeleton]: { class_type: SKELETON_NODE, inputs: skeletonInputs(pose, size), _meta: { title: "구도 그림" } },
    [loader]: { class_type: "LoraLoaderModelOnly", inputs: { model: sampler.model, lora_name: lora, strength_model: pose.strength }, _meta: { title: "구도 LoRA" } },
    [prompts]: {
      class_type: PROMPTS_NODE,
      inputs: { clip, vae: [String(roleIds.vae), 0], skeleton: [skeleton, 0], text, negative_text: negative.text, steps, forge_syntax, layout },
      _meta: { title: "구도 프롬프트" },
    },
  });
  if (pose.end < 100) {
    const { model, positive: after_positive, negative: after_negative } = sampler;
    prompt[stepsId] = {
      class_type: STEPS_NODE,
      inputs: { model: [loader, 0], after_model: model, after_positive, after_negative, end_percent: pose.end },
      _meta: { title: "구도 거는 구간" },
    };
  }
  Object.assign(sampler, { model: [pose.end < 100 ? stepsId : loader, 0], positive: [prompts, 0], negative: [prompts, 1] });
}
