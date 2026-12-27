// Anima studio: the model card's "Spectrum" row (MOSS-Image only; pack 1.33.0).
import { normalizeMossSpectrum, spectrumModelSteps } from "./moss_spectrum_plan.js";
import { pill, row, select } from "./studio_dom.js";

const FLEXES = [[0.25, "세밀하게"], [0.5, "보통"], [1, "빠르게"]];
const TITLE = "중간 스텝 일부를 계산하지 않고 앞 스텝들로 예측해서 빨라짐 (터보 LoRA 아님, 모델은 그대로)\n"
  + "구도는 거의 같고 디테일은 다시 그려짐. 시드를 고를 때 켜고, 고른 시드는 꺼서 다시 뽑기";
const FLEX_TITLE = "예측하는 스텝이 많을수록 빠르고 원래 그림과 더 달라짐";

/** `steps`: the panel's, for how many of them run the model. */
export function mossSpectrumRow(s, { blocked, set }) {
  const { on, flex } = normalizeMossSpectrum(s.moss_spectrum);
  const write = (changes) => set((st) => { st.moss_spectrum = normalizeMossSpectrum({ ...st.moss_spectrum, ...changes }); });
  const known = FLEXES.some(([value]) => value === flex) ? FLEXES : [...FLEXES, [flex, `강도 ${flex}`]]; // from an image or an X/Y/Z cell
  const items = known.map(([value, name]) => ({ value: String(value), label: `${name} (${s.steps}스텝 중 ${spectrumModelSteps(s.steps, value)} 계산)` }));
  return row("Spectrum",
    pill(on && !blocked, () => write({ on: !on }), { on: "켬", off: "끔", title: blocked || TITLE, disabled: Boolean(blocked), focusKey: "moss-spectrum" }),
    select(items, String(flex), (value) => write({ flex: Number(value) }), { title: blocked || FLEX_TITLE, disabled: Boolean(blocked), "aria-label": "Spectrum 강도" }));
}
