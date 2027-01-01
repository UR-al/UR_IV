// Anima studio: what the folded 모델 · 샘플링 card says in one line. No DOM and no side effects (ComfyUI also loads this file as an
// extension).
import { normalizeMossSlg } from "./moss_slg_plan.js";
import { fileStem, modelFamily } from "./studio_logic.js";

export const ATTENTION_LABELS = Object.freeze({ launch: "실행 옵션대로", pytorch: "PyTorch", sage: "Sage", flash: "Flash", comfy_kitchen_int8: "Kitchen" });
const PICKS = Object.freeze([["unet", "unets", "체크포인트"], ["te", "tes", "TE"], ["vae", "vaes", "VAE"]]);

const shortName = (file) => fileStem(file).replace(/^moss[-_ ]image[-_ ]/i, "").replaceAll("_", " ");

/** What MOSS does apart from its usual: the stream is on, a layer skip and Spectrum are not. */
function mossParts(s, { fp16, stream, skip }) {
  const slg = normalizeMossSlg(s.moss_slg);
  return [
    !stream && "fp32 stream 끔",
    fp16 && "FP16 연산",
    skip && s.moss_layer_skip !== false && `${slg.mode === "standard" ? "표준 SLG" : "레이어 스킵"} ${slg.layers.join("+")}`,
    skip && s.moss_spectrum.on && `Spectrum ${s.moss_spectrum.flex}`,
  ];
}

/**
 * `[{text, bad?}]` of a complete state. `lists`: the files there are (`unets`, `tes`, `vaes`; a missing list checks nothing), `fp16`,
 * `stream`, `skip`: whether MOSS's FP16, its stream and its node run here. A pick that is missing comes first, `bad`.
 */
export function modelLine(s, { lists, fp16, stream, skip }) {
  const missing = PICKS.map(([key, kind, label]) => {
    if (!s[key]) return `${label} 고르기`;
    return lists[kind]?.length && !lists[kind].includes(s[key]) ? `${label} 없음: ${fileStem(s[key])}` : "";
  });
  const forge = s.forge_like.master;
  const attention = forge && s.forge_like.attention ? "launch" : s.attention; // as Forge has it: nothing to tell
  const rest = [
    s.unet && !missing[0] && shortName(s.unet),
    ...(modelFamily(s.unet) === "moss" ? mossParts(s, { fp16, stream, skip }) : []),
    attention !== "launch" && `${ATTENTION_LABELS[attention] ?? attention} 어텐션`,
    forge && "Forge처럼",
    s.sampler, `${s.steps}스텝`, `CFG ${s.cfg}`, `Shift ${s.shift}`, s.seed === -1 ? "시드 랜덤" : `시드 ${s.seed}`,
  ];
  return [...missing.filter(Boolean).map((text) => ({ text, bad: true })), ...rest.filter(Boolean).map((text) => ({ text }))];
}
