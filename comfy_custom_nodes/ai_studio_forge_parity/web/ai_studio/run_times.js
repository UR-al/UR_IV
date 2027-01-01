// Anima studio: how long a picture takes on this PC, learned from the runs: what "약 28분" before a press and "약 45분 남음" during
// one are made of. The browser keeps the times (they are this PC's, not a workflow's).
// No DOM and no side effects at import (ComfyUI also loads this file as an extension).
import { generationSize, modelFamily, withDefaults } from "./studio_logic.js";

const STORE_KEY = "aistudio.run_times";
const LAST = 5; // runs of one kind that count: their middle one leaves out a run that loaded the model first
const KINDS = 60;
const PIXEL_POWER = 1.2; // MOSS at 50 steps: 1024×1536 60 s, 1536² 82 s, 1536×2048 133 s, 2048² 186 s

/** What a run's time depends on: `kind` (the model and the stages), `size`, `work` (pixels and steps, for another size's guess). */
function costOf(raw) {
  const s = withDefaults(raw);
  const { width, height } = generationSize(s);
  const kind = [
    s.unet, s.sampler, s.cfg > 1 && "cfg", s.tab === "i2i" && `i2i ${s.i2i.denoise}`, s.moss_spectrum.on && "spectrum",
    s.hires.on && `hires ${s.hires.scale} ${s.hires.steps}`, s.upscale.on && "upscale", s.sam3.on && "sam3",
  ].filter(Boolean).join("|");
  return { family: modelFamily(s.unet), kind, size: `${width}x${height} ${s.steps} ${s.batch}`, work: (width * height) ** PIXEL_POWER * s.steps * s.batch };
}

const isEntry = (entry) => typeof entry?.kind === "string" && typeof entry.size === "string" && entry.work > 0
  && Array.isArray(entry.seconds) && entry.seconds.length > 0 && entry.seconds.every((value) => value > 0);

function middle(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const half = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2;
}

/** `storage`: the browser's localStorage; without one (or a broken one) the times last as long as the page. */
export function createRunTimes(storage) {
  let entries = [];
  try {
    const saved = JSON.parse(storage?.getItem(STORE_KEY) || "[]");
    if (Array.isArray(saved)) entries = saved.filter(isEntry);
  } catch {
    // unreadable: they are learned again
  }

  return {
    /** A run of `state` took `seconds`. */
    add(state, seconds) {
      if (!(seconds > 0)) return;
      const cost = costOf(state);
      const old = entries.find((entry) => entry.kind === cost.kind && entry.size === cost.size);
      entries = [...entries.filter((entry) => entry !== old), { ...cost, seconds: [...(old?.seconds || []), Math.round(seconds * 10) / 10].slice(-LAST) }].slice(-KINDS);
      try {
        storage?.setItem(STORE_KEY, JSON.stringify(entries));
      } catch {
        // a full or closed storage: the page still has them
      }
    },

    /** The seconds a run of `state` will take, null while no picture of its model family was drawn. */
    guess(state) {
      const cost = costOf(state);
      const same = entries.find((entry) => entry.kind === cost.kind && entry.size === cost.size);
      if (same) return middle(same.seconds);
      const far = (entry) => Math.abs(Math.log(entry.work / cost.work));
      const nearest = (list) => list.reduce((best, entry) => (!best || far(entry) < far(best) ? entry : best), null);
      const near = nearest(entries.filter((entry) => entry.kind === cost.kind)) || nearest(entries.filter((entry) => entry.family === cost.family));
      return near && (middle(near.seconds) * cost.work) / near.work;
    },
  };
}

export function spanText(seconds) {
  if (seconds < 59.5) return `${Math.max(1, Math.round(seconds))}초`;
  const minutes = Math.round(seconds / 60);
  const hours = Math.floor(minutes / 60);
  if (!hours) return `${minutes}분`;
  return `${hours}시간${minutes % 60 ? ` ${minutes % 60}분` : ""}`;
}

export function endText(seconds, now = new Date()) {
  const end = new Date(now.getTime() + seconds * 1000);
  const dayOf = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const days = Math.round((dayOf(end) - dayOf(now)) / 86400000);
  const day = days === 0 ? "" : days === 1 ? "내일 " : `${end.getMonth() + 1}월 ${end.getDate()}일 `;
  return `${day}${end.getHours()}:${String(end.getMinutes()).padStart(2, "0")}쯤 끝`;
}

export const leftText = (seconds, now = new Date()) => `약 ${spanText(seconds)} 남음 · ${endText(seconds, now)}`;
