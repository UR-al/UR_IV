// Anima studio: the JSON part of the "배치 박스" card (pack 1.36.0): the JSON a run sends, to copy or save, and a box to paste or
// open one from elsewhere (a JSON builder, another node, a chat's answer) and put it into the card.
// Pure ES module: nothing runs at import (ComfyUI also loads this file as an extension).
import { draftJson, jsonText, layoutJson, readLayoutJson } from "./moss_layout_json.js";
import { h, pill } from "./studio_dom.js";
import { assembledPrompt, generationSize } from "./studio_logic.js";

const HINT = "다른 빌더나 챗봇이 만든 MOSS JSON 을 붙여 넣거나, .json 파일을 여기에 끌어 놓기";
const OWN = "지금 카드가 보내는 JSON. 고치거나 다른 JSON 을 붙여 넣을 수 있음";
const PROMPT_TITLE = "JSON 의 summary.caption 을 프롬프트 칸에 넣음 (선행·캐릭터·후행 같은 다른 칸은 그대로)";
const SAVE_TITLE = "크기까지 적힌 공식 초안 형식으로 저장. 다시 열면 크기가 달라도 자리가 맞음";

function saveText(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const link = h("a", { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function told(read, state) {
  const { width, height } = generationSize(state);
  const other = read.size && (read.size.width !== width || read.size.height !== height);
  return [`박스 ${read.layout.boxes.length}개`, read.size && `${read.size.width}x${read.size.height}${other ? ` (지금 ${width}x${height})` : ""}`,
    read.caption && "프롬프트 있음", ...read.notes].filter(Boolean).join(" · ");
}

/** What the card had before a JSON went in, to take it back. */
const kept = (s) => ({ layout: s.moss_layout, prompt: s.prompt, width: s.width, height: s.height });

/**
 * `live()`: the state as it is now; `memory`: the card's own memory (`json`: open, the pasted text, the switches);
 * `view`: `set(write, rerender)`, `rerender()`. Returns `{node, refresh}`; `refresh()` after an edit that draws nothing again.
 */
export function jsonPart(live, view, memory) {
  const mine = (memory.json ||= { open: false, pasted: null, prompt: false, size: false, said: "", before: null });
  const toggle = h("button", { type: "button", class: "ais-mini", "aria-expanded": mine.open ? "true" : "false", title: "이 배치를 MOSS JSON 으로 보고, 복사하고, 불러오기", onClick: () => {
    mine.open = !mine.open;
    view.rerender();
  } }, mine.open ? "JSON 닫기" : "JSON 열기");
  if (!mine.open) return { node: h("div", { class: "ais-lay-json" }, h("div", { class: "ais-lay-line" }, toggle)), refresh() {} };

  const caption = () => assembledPrompt(live());
  const own = () => jsonText(layoutJson(caption(), live().moss_layout, generationSize(live())));
  let read = null;
  const said = h("div", { class: "ais-note ais-lay-json-said", role: "status" });
  const area = h("textarea", { class: "ais-f ais-lay-json-text", rows: 9, spellcheck: "false", "aria-label": "MOSS JSON", placeholder: HINT, "data-focus-key": "moss-layout-json",
    "data-scroll": "moss-layout-json", onInput: () => show(area.value) });

  const put = h("button", { type: "button", class: "ais-mini", title: "박스와 그림 전체 설정을 이 JSON 의 것으로 바꿈", onClick: () => {
    const { layout, caption: words, size } = read;
    const before = kept(live());
    view.set((s) => {
      s.moss_layout = { ...layout, on: true };
      const same = words === readLayoutJson(own(), generationSize(s)).caption; // the card's own: its words are in several boxes
      if (mine.prompt && words && !same) s.prompt = words;
      if (mine.size && size && s.tab !== "i2i") Object.assign(s, size);
      Object.assign(mine, { before, pasted: null, said: ["넣음", ...read.notes].join(" · ") });
      memory.selected = -1;
    }, true);
  } }, "카드에 넣기");
  const back = mine.before && h("button", { type: "button", class: "ais-mini", title: "JSON 을 넣기 전의 박스·프롬프트·크기로", onClick: () => {
    const { layout, ...rest } = mine.before;
    view.set((s) => {
      Object.assign(s, { ...rest, moss_layout: layout });
      Object.assign(mine, { before: null, said: "넣기 전으로 되돌림" });
      memory.selected = -1;
    }, true);
  } }, "넣기 전으로");

  /** `text`: what was pasted; null for the card's own JSON. */
  function show(text) {
    mine.pasted = text;
    read = null;
    if (text === null) {
      area.value = own();
      said.textContent = mine.said || OWN;
    } else if (!text.trim()) said.textContent = HINT;
    else {
      try {
        read = readLayoutJson(text, generationSize(live()));
        said.textContent = told(read, live());
      } catch (error) {
        said.textContent = error.message;
      }
    }
    put.disabled = !read;
    said.classList.toggle("ais-lay-warn", Boolean(text?.trim()) && (!read || read.notes.length > 0));
  }

  const open = async (file) => {
    if (!file) return;
    const text = await file.text();
    area.value = text;
    show(text);
  };
  const chooser = h("input", { type: "file", accept: ".json,.txt,application/json", hidden: true, onChange: (event) => {
    open(event.target.files?.[0]);
    event.target.value = ""; // the same file can be opened again
  } });
  // ComfyUI opens a dropped .json as a workflow.
  area.addEventListener("dragover", (event) => { event.preventDefault(); event.stopPropagation(); });
  area.addEventListener("drop", (event) => {
    const file = event.dataTransfer?.files?.[0];
    if (!file) return; // dragged words go into the box as anywhere
    event.preventDefault();
    event.stopPropagation();
    open(file);
  });

  const copy = h("button", { type: "button", class: "ais-mini", title: "이 칸의 JSON 을 한 줄로 복사. 다른 노드의 프롬프트에 그대로 넣을 수 있음", onClick: async () => {
    let text = area.value;
    try {
      text = JSON.stringify(JSON.parse(text));
    } catch {
      // not whole yet: copied as it is
    }
    try {
      await globalThis.navigator.clipboard.writeText(text);
      copy.textContent = "복사됨";
    } catch {
      area.select(); // no clipboard on a plain http page of another PC
      copy.textContent = "Ctrl+C 로 복사";
    }
    setTimeout(() => { copy.textContent = "복사"; }, 1500);
  } }, "복사");
  const save = h("button", { type: "button", class: "ais-mini", title: SAVE_TITLE, onClick: () => {
    const size = generationSize(live());
    saveText(`moss_layout_${size.width}x${size.height}.json`, jsonText(draftJson(caption(), live().moss_layout, size)));
  } }, "저장");
  const choice = (key, text, title) => pill(mine[key], () => { mine[key] = !mine[key]; view.rerender(); }, { on: text, off: text, title });
  const node = h("div", { class: "ais-lay-json" },
    h("div", { class: "ais-lay-line" }, toggle, copy, save, h("button", { type: "button", class: "ais-mini", onClick: () => chooser.click() }, "파일 열기"), chooser,
      mine.pasted !== null && h("button", { type: "button", class: "ais-mini", title: "붙여 넣은 것을 버리고 카드의 JSON 을 다시 보기", onClick: () => { mine.said = ""; mine.pasted = null; view.rerender(); } }, "카드 것 보기")),
    area, said,
    h("div", { class: "ais-lay-line" }, put, choice("prompt", "프롬프트도", PROMPT_TITLE), live().tab === "i2i" ? null : choice("size", "크기도", "JSON 에 크기가 적혀 있으면 생성 크기도 맞춤"), back));
  if (mine.pasted !== null) area.value = mine.pasted;
  show(mine.pasted);
  return { node, refresh: () => show(mine.pasted) };
}
