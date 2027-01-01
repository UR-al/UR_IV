// Anima studio: the prompt list at the top of the prompt card: a line a prompt (its switch, name and where it stands), and the box
// that takes an LLM's answer. With one prompt only the head shows. prompt_list.js has the rows, prompt_line.js the run.
// Pure ES module: nothing runs at import (ComfyUI also loads this file as an extension).
import { splitAnswer } from "./prompt_answer.js";
import { addRow, clearDone, cutRow, hasWords, isDone, pickRow, pickedRow, putBack, putFound, rowName, rowsToDraw } from "./prompt_list.js";
import { leftText, spanText } from "./run_times.js";
import { h, setChildren } from "./studio_dom.js";

const ADD_TITLE = "빈 줄을 하나 더함. 인물 수는 지금 줄의 것을 가져옴";
const PASTE_TITLE = "LLM 이 쓴 프롬프트를 한 번에 목록으로. 복사해 둔 답이 있으면 바로 읽음";
const CLEAR_TITLE = "다 뽑은 줄(✓)을 목록에서 뺌. 그림은 그대로";
const DRAFT_TITLE = "다음에 생성을 누르면 뽑음. 지금 도는 목록에 넣으려면 뒤에 넣기를 누르거나 왼쪽 스위치를 켜기";
const LIST_TITLE = "켜진 줄을 위에서부터 차례로 뽑음. 줄마다 인물 수·캐릭터·프롬프트만 따로고, 나머지 칸과 설정은 차례가 온 때의 것을 씀";

const mini = (text, onClick, props = {}) => h("button", { type: "button", class: "ais-mini", ...props, onClick }, text);
const put = (element, text) => { if (element.textContent !== text) element.textContent = text; };

/** The list's elements are made once and changed in place: a box left by a press on one of them saves its edit in the middle of that press. */
export class PromptListView {
  /**
   * `view`: `state()` the panel's live state, `edit(mutate)` (the list or the boxes change: saved, and the panel drawn), `line` (the
   * PromptLine), `running()`, `cost()` ({count, seconds, plot} of one prompt; null parts are not known), `skip()`, `write()` (the
   * caret into the prompt box), optional `readClipboard()` -> Promise<text>.
   */
  constructor(view) {
    this.view = view;
    this.cut = null; // what 되돌리기 brings back
    this.cell = null; // {index, total} of the plot being drawn
    this.left = null; // seconds until all of it is done
    this.paste = null; // the open answer box
    this.parts = new Map(); // row id -> its elements
    const button = (key, text, title, onClick, extra = "") => mini(text, onClick, { class: `ais-mini ${extra}`, title, "data-focus-key": `plist-${key}` });
    this.nameEl = h("strong", { title: LIST_TITLE }, "프롬프트 목록");
    this.sumEl = h("span", { class: "ais-plist-sum", title: LIST_TITLE });
    this.undoEl = button("undo", "되돌리기", "방금 뺀 줄을 다시 넣음", () => {
      const { cut } = this;
      this.edit((state) => putBack(state, cut));
    });
    this.clearEl = button("clear", "끝난 줄 비우기", CLEAR_TITLE, () => this.takeOut(clearDone));
    this.addEl = button("add", "+ 추가", ADD_TITLE, () => {
      this.edit(addRow);
      this.view.write();
    });
    this.pasteEl = button("paste", "LLM 답 붙여넣기", PASTE_TITLE, () => this.togglePaste(), "ais-plist-llm");
    this.headEl = h("div", { class: "ais-plist-head" });
    this.rowsEl = h("div", { class: "ais-plist-rows" });
    this.element = h("div", { class: "ais-plist" });
  }

  get rows() {
    return this.view.state().prompt_list.rows;
  }

  /** The pictures a press of 생성 draws now, null while the plot is not planned. */
  pictures() {
    const count = this.view.cost()?.count ?? null;
    return count === null ? null : count * rowsToDraw(this.view.state()).length;
  }

  summary() {
    if (this.view.running()) return this.left === null ? "" : leftText(this.left);
    const { count = null, seconds = null, plot = false } = this.view.cost() || {};
    const prompts = rowsToDraw(this.view.state()).length;
    const each = count === null ? "" : plot ? `격자 ${count}장` : count > 1 || this.rows.length === 1 ? `${count}장` : "";
    const time = seconds === null || !prompts ? "" : `약 ${spanText(seconds * prompts)}`;
    return [[this.rows.length > 1 && `${prompts}개`, each].filter(Boolean).join(" × "), time].filter(Boolean).join(" · ");
  }

  /** A change of the list by the user; only ✕ and 끝난 줄 비우기 can be taken back. */
  edit(mutate) {
    this.cut = null;
    this.view.edit(mutate);
    this.showPicked();
  }

  takeOut(cut) {
    let taken = null;
    this.view.edit((state) => { taken = cut(state); });
    this.cut = taken;
    if (taken) this.view.line.leave(taken.cut.map(({ row }) => row));
    this.draw();
  }

  draw() {
    const { rows } = this;
    const many = rows.length > 1;
    put(this.sumEl, this.summary());
    this.pasteEl.setAttribute("aria-expanded", this.paste ? "true" : "false");
    setChildren(this.headEl, [this.nameEl, this.sumEl, this.cut && this.undoEl, many && rows.some(isDone) && this.clearEl, this.addEl, this.pasteEl]);
    this.parts = new Map(rows.map(({ id }) => [id, this.parts.get(id) || this.makeRow(id)]));
    rows.forEach((row, index) => this.drawRow(row, index + 1, this.parts.get(row.id)));
    setChildren(this.rowsEl, rows.map(({ id }) => this.parts.get(id).element));
    setChildren(this.element, [this.headEl, this.paste?.element, many && this.rowsEl]);
  }

  /** Scrolls the list's own box to the picked row (scrollIntoView would move the panel and the canvas too). */
  showPicked() {
    const { element } = this.parts.get(pickedRow(this.view.state()).id);
    const { rowsEl } = this;
    const end = element.offsetTop + element.offsetHeight;
    if (element.offsetTop < rowsEl.scrollTop) rowsEl.scrollTop = element.offsetTop;
    else if (end > rowsEl.scrollTop + rowsEl.clientHeight) rowsEl.scrollTop = end - rowsEl.clientHeight;
  }

  isDrawn(id) {
    return id === this.view.line.running?.id;
  }

  /** Whether a row's switch is on. One that is being written is on for the next 생성, not for the run that goes on. */
  isOn(row) {
    return row.on || (row.draft && !this.view.running());
  }

  /** Where a row stands: [words, look, mouse-over]. */
  stateOf(row) {
    if (this.isDrawn(row.id)) return [`뽑는 중${this.cell ? ` ${this.cell.index} / ${this.cell.total}` : ""}`, "now"];
    if (row.error) return ["못 뽑음", "fail", row.error];
    if (!hasWords(row)) return ["쓰는 중", "off"];
    if (this.isOn(row)) return ["대기", "wait"];
    if (row.made) return [`✓ ${row.made}장`, "done"];
    return row.draft ? ["쓰는 중", "off", DRAFT_TITLE] : ["꺼짐", "off"];
  }

  /** The switch: off, the row is left out; on, it is drawn, again when it was. The one being drawn is skipped. */
  flip(id) {
    if (this.isDrawn(id)) return this.view.skip();
    return this.edit((state) => {
      const row = state.prompt_list.rows.find((one) => one.id === id);
      const on = !this.isOn(row);
      Object.assign(row, { on, draft: false, error: "" }, on ? { made: 0 } : {});
    });
  }

  makeRow(id) {
    const key = (name) => ({ "data-focus-key": `plist-${name}-${id}` });
    const parts = {
      flip: h("button", { type: "button", role: "switch", ...key("switch"), onClick: () => this.flip(id) }),
      no: h("b", { class: "ais-plist-no" }),
      name: h("span", { class: "ais-plist-name" }),
      people: h("span", { class: "ais-plist-people" }),
      words: h("span", { class: "ais-plist-words" }),
      state: h("span"),
      cut: mini("✕", () => this.takeOut((state) => cutRow(state, id)), { title: "목록에서 빼기", ...key("cut") }),
      skip: mini("건너뛰기", () => this.view.skip(), { title: "이 프롬프트는 그만 뽑고 다음 줄로", ...key("skip") }),
      element: h("div"),
    };
    parts.pick = h("button", { type: "button", class: "ais-plist-pick", ...key("pick"), onClick: () => this.edit((state) => pickRow(state, id)) },
      parts.no, parts.name, parts.people, parts.words);
    return parts;
  }

  drawRow(row, no, parts) {
    const picked = row === pickedRow(this.view.state());
    const now = this.isDrawn(row.id);
    const [text, look, why = ""] = this.stateOf(row);
    const set = (element, attributes) => { for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value); };
    parts.element.className = `ais-plist-row${picked ? " picked" : ""}`;
    const on = this.isOn(row);
    parts.flip.className = `ais-box-switch ${on ? "on" : "off"}`;
    set(parts.flip, { "aria-checked": on ? "true" : "false", "aria-label": `${no}번 뽑기`, title: now ? "끄면 이 줄을 건너뜀" : "켜진 줄만 뽑음" });
    set(parts.pick, { "aria-pressed": picked ? "true" : "false", title: row.prompt || "빈 프롬프트" });
    put(parts.no, String(no));
    put(parts.name, rowName(row));
    put(parts.people, row.prompt_char_count);
    put(parts.words, row.title ? row.prompt : "");
    put(parts.state, text);
    parts.state.className = `ais-plist-state ${look}`;
    set(parts.state, { title: why });
    set(parts.cut, { "aria-label": `${no}번 빼기` });
    setChildren(parts.element, [parts.flip, parts.pick, parts.state, now ? parts.skip : parts.cut]);
  }

  /** The run moved on: the row's cell count and the time left. */
  onProgress({ cell, left }) {
    this.cell = cell;
    this.left = left;
    this.draw();
  }

  /** A run began, went on to the next row, or ended. */
  onRun() {
    this.cell = null;
    this.left = null;
    this.draw();
  }

  // ------------------------------------------------------------------------------------------- LLM 답 붙여넣기

  togglePaste() {
    this.paste = this.paste ? null : this.pasteBox();
    this.draw();
    if (!this.paste) return;
    const { box } = this.paste;
    box.focus({ preventScroll: true });
    let typed = false;
    box.addEventListener("input", () => { typed = true; });
    Promise.resolve(this.view.readClipboard?.()).then((text) => {
      if (!text || typed || this.paste?.box !== box) return;
      box.value = text;
      this.readPaste();
    }, () => {}); // not allowed: the box waits for Ctrl+V
  }

  pasteBox() {
    const box = h("textarea", { class: "ais-f", "aria-label": "LLM 답", placeholder: "LLM 답을 통째로 붙여 넣기 (Ctrl+V)", onInput: () => this.readPaste(),
      onKeydown: (event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        this.togglePaste();
      } });
    const found = h("span", { class: "ais-plist-found", role: "status" });
    const put = h("button", { type: "button", class: "ais-plist-put", onClick: () => this.putPaste() }, "목록에 넣기");
    const element = h("div", { class: "ais-plist-answer" }, box, h("div", { class: "ais-plist-line" }, found, mini("취소", () => this.togglePaste()), put));
    this.paste = { element, box, found, put, prompts: [] };
    this.readPaste();
    return this.paste;
  }

  readPaste() {
    const { box, found, put } = this.paste;
    const prompts = splitAnswer(box.value);
    this.paste.prompts = prompts;
    const names = prompts.map((item, index) => `${index + 1} ${rowName(item)}${item.people ? ` (${item.people})` : ""}`);
    found.textContent = prompts.length ? `${prompts.length}개를 찾음: ${names.join(" · ")}` : "아직 찾은 프롬프트가 없음";
    found.title = names.join("\n");
    found.className = `ais-plist-found${prompts.length ? "" : " none"}`;
    put.disabled = !prompts.length;
  }

  putPaste() {
    const { prompts } = this.paste;
    if (!prompts.length) return;
    this.paste = null;
    this.edit((state) => putFound(state, prompts));
  }
}
