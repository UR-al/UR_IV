// Anima studio: MOSS Spectrum's settings (pack 1.33.0). Pure ES module, the twin of studio_moss_spectrum.py (golden cases:
// moss_spectrum_normalize) and, for the count of steps, of moss_spectrum.planned_actual_steps (moss_spectrum_steps).

export const MOSS_SPECTRUM_FLEX_MAX = 2;
export const MOSS_SPECTRUM_DEFAULT = Object.freeze({ on: false, flex: 0.25 });
const WARMUP = 6; // moss_spectrum.DEFAULTS: the steps that always run the model, first and last
const TAIL = 3;
const FIRST_WINDOW = 2;
const READY_AFTER = 5; // observations a forecast needs

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

function flexOf(value) {
  const given = typeof value === "number" || (typeof value === "string" && value.trim() !== "");
  const read = given ? Number(value) : NaN;
  return Number.isFinite(read) ? Math.min(MOSS_SPECTRUM_FLEX_MAX, Math.max(0, read)) : MOSS_SPECTRUM_DEFAULT.flex;
}

export function normalizeMossSpectrum(value) {
  const raw = isObject(value) ? value : {};
  return { on: typeof raw.on === "boolean" ? raw.on : MOSS_SPECTRUM_DEFAULT.on, flex: flexOf(raw.flex) };
}

/** AIStudioMossStream's inputs. */
export function mossSpectrumInputs(value) {
  const { on, flex } = normalizeMossSpectrum(value);
  return { spectrum: on, spectrum_flex: flex };
}

/** How many of `steps` run the model; the rest are forecast. */
export function spectrumModelSteps(steps, flex) {
  let window = FIRST_WINDOW;
  let forecasts = 0; // in a row
  let run = 0;
  for (let index = 0; index < steps; index += 1) {
    const forecast = index >= WARMUP && index < steps - TAIL && run >= READY_AFTER && (forecasts + 1) % Math.max(1, Math.floor(window)) !== 0;
    if (forecast) {
      forecasts += 1;
      continue;
    }
    run += 1;
    forecasts = 0;
    if (index >= WARMUP) window = Math.round((window + flex) * 1000) / 1000;
  }
  return run;
}
