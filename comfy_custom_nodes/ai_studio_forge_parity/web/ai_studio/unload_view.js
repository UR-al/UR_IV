// 모델 내리기: the control panel's two buttons that take models out of VRAM, for going from the image model to an LLM and back
// (they do not fit one card together), the switch that takes the LLMs out before every run, and what a press says it did.
// The server does the work: studio_unload.py, `POST /unload`.
import { h, pill } from "./studio_dom.js";

const IMAGE_TITLE = "ComfyUI 의 모델을 VRAM 에서 내림 (LLM 을 쓰기 전에). RAM 에는 남아서 다시 생성하면 금방 올라옴";
const AFTER_TITLE = "지금 생성이 모두 끝나면 이미지 모델을 VRAM 에서 내림. 다시 누르면 취소";
const LLM_TITLE = "Ollama 와 Strata 에 올라온 LLM 을 VRAM 에서 내림 (그림을 뽑기 전에). 답하는 중이면 그 답이 끝난 뒤에 내려감";
const FIRST = "LLM 자동 내리기";
const FIRST_TITLE = "켜면 생성을 시작하기 전에 LLM 을 먼저 내림 (X/Y/Z·같은 시드·Hires·SAM3 도). 답하는 중이면 그 답이 끝날 때까지 기다림";

/**
 * `running`: a run is going; `after`: the image models go when it ends; `busy`: the Set of "image" / "llm" not answered yet;
 * `llmFirst` {get(), set(on)}: the switch (none without it).
 */
export function unloadButtons({ running, after, busy, press, llmFirst }) {
  const button = (what, label, title, pressed) => {
    const waits = busy.has(what);
    return h(
      "button",
      {
        type: "button",
        class: `ais-mini ${pressed ? "on" : ""} ${waits ? "dis" : ""}`,
        title,
        "aria-pressed": pressed === undefined ? undefined : String(pressed),
        "aria-disabled": waits ? "true" : undefined,
        "data-focus-key": `unload-${what}`,
        onClick: waits ? undefined : () => press(what),
      },
      waits ? "내리는 중…" : label,
    );
  };
  return [
    running ? button("image", "끝나면 이미지 모델 내리기", AFTER_TITLE, after) : button("image", "이미지 모델 내리기", IMAGE_TITLE),
    button("llm", "LLM 내리기", LLM_TITLE),
    llmFirst ? pill(llmFirst.get(), () => llmFirst.set(!llmFirst.get()), { on: FIRST, off: FIRST, title: FIRST_TITLE, focusKey: "unload-first" }) : null,
  ];
}

/** What a press did, from the route's answer (`before` / `after`: GB in use on the whole card, null without a CUDA card). */
export function unloadText({ what, before, after, loaded, names = [], later }) {
  const fell = before - after >= 0.1;
  const vram = after === null || after === undefined ? "" : ` · VRAM 사용 ${fell ? `${before} → ` : ""}${after} GB`;
  if (what === "image") {
    if (later) return "지금 만드는 그림이 끝나면 이미지 모델을 내림";
    return `${loaded || fell ? "이미지 모델을 내림" : "내릴 이미지 모델이 없음"}${vram}`;
  }
  if (!names.length) return `올라와 있는 LLM 이 없음 (Ollama, Strata)${vram}`;
  return later ? `지금 쓰는 답이 끝나면 LLM 을 내림: ${names.join(", ")}` : `LLM 을 내림: ${names.join(", ")}${vram}`;
}

const unloadFailure = ({ message }) => (/^40[45] /.test(message) ? "모델 내리기: ComfyUI 를 다시 켜면 쓸 수 있음" : `모델 내리기 실패: ${message}`);

/**
 * Asks the server for the page. `route(path, body)` -> Promise of a studio route's answer (rejects on an HTTP error),
 * `notice(text)`, `auto()`: the switch is on, `busy(what, waits)`: that button waits for its answer, or no more.
 */
export function createUnloader({ route, notice, auto, busy }) {
  let asked = Promise.resolve(); // settles with every answer that is still to come

  function ask(what) {
    busy(what, true);
    const answer = route("/unload", { what }).finally(() => busy(what, false));
    asked = Promise.allSettled([asked, answer]);
    return answer;
  }

  return {
    /** A button was pressed: a notice says what went. Never rejects. */
    press: (what) => ask(what).then(unloadText, unloadFailure).then(notice),

    /**
     * To await before a run's first prompt: an image model loaded beside an LLM gets too little VRAM, so what was pressed is
     * waited for, and with the switch on the LLMs go first, one that is writing an answer when it is done (`stopped()`: the run
     * was given up). Never rejects, the run goes on after a failure. Only that and a wait are told: a notice replaces the run's own.
     */
    async beforeRun(stopped) {
      await asked;
      try {
        for (let told = false; auto() && !stopped(); told = true) {
          const { later, names } = await ask("llm");
          if (!later) return;
          if (!told) notice(`지금 쓰는 답이 끝나면 LLM 을 내리고 생성함: ${names.join(", ")}`);
        }
      } catch (error) {
        notice(unloadFailure(error));
      }
    },
  };
}
