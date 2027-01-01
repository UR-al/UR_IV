// Anima studio: the prompt list (prompt_list.js) as the run controller draws it: whose turn it is, what a press of 생성 does while
// something runs, and the marks of the rows that were drawn. Only the run's own row is kept here; everything else is the panel's state.
// No DOM and no side effects (ComfyUI also loads this file as an extension).
import { ROW_BOXES, hasWords, pickedRow, rewrite, rowName, rowsToDraw } from "./prompt_list.js";

const REFUSALS = Object.freeze({
  empty: "프롬프트가 비어 있음",
  waits: "이미 줄 서 있음",
  same: "지금 뽑는 프롬프트와 같음: 글이나 설정을 바꾸면 뒤에 넣을 수 있음",
});

const wordsOf = (row) => Object.fromEntries(ROW_BOXES.map((key) => [key, row[key]]));
const sameWords = (row, words) => ROW_BOXES.every((key) => row[key] === words[key]);

export class PromptLine {
  /**
   * `state()`: the panel's live state (its `prompt_list` is changed here), `changed()`: the list was changed here, `runState(row)`:
   * the complete state a run of that row reads, `settings()`: a text of everything else that run depends on.
   */
  constructor(deps) {
    this.deps = deps;
    this.running = null; // the turn `next` gave, until its row is done
    this.asked = false; // a press during a run that is not the list's: the list starts after it
    this.away = []; // rows that are out of the list and may come back: undo took them out, or brings back what was taken out by hand
  }

  get list() {
    return this.deps.state().prompt_list;
  }

  /** Names one press of 생성; saved with the list, so that the run finds its list again in a panel that was drawn anew. */
  get key() {
    return this.list.key;
  }

  /** 생성 with nothing running: the rows it draws wait from now on. `pressed`: false for a list that a press put behind a run, where the rows that are on are all it asked for. */
  start(pressed) {
    const { list } = this;
    if (pressed) for (const row of rowsToDraw(this.deps.state())) Object.assign(row, { on: true, draft: false });
    for (const row of list.rows) if (row.on) Object.assign(row, { made: 0, error: "" });
    list.key = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    this.asked = false;
    this.deps.changed();
    return list.key;
  }

  /** Whether a row can be drawn: one without words only when it is all there is, as ever. */
  draws(row) {
    return hasWords(row) || this.list.rows.length === 1;
  }

  /** A row that failed is on too, but waits for nobody: it is tried again when it is asked for. */
  waits(row) {
    return row.on && !row.error && this.draws(row);
  }

  /** The rows still to come. */
  waiting() {
    return this.list.rows.map((row, index) => ({ row, no: index + 1, name: rowName(row) })).filter(({ row }) => row.id !== this.running?.id && this.waits(row));
  }

  /** The next row's turn: what its run needs, null when none waits. `many`: it is one of a list, so the views name it. */
  next() {
    this.running = null;
    const [first] = this.waiting();
    if (!first) return null;
    const { row, no, name } = first;
    this.running = { id: row.id, no, name, many: this.list.rows.length > 1, words: wordsOf(row), settings: this.deps.settings(), state: this.deps.runState(row) };
    this.deps.changed();
    return this.running;
  }

  /** The run goes on in a panel that was drawn anew. */
  resume(turn) {
    this.running = turn;
  }

  rowOf(turn) {
    return turn ? [...this.list.rows, ...this.away].find((row) => row.id === turn.id) : null;
  }

  /** `made` pictures of the row being drawn are there; words written meanwhile were not drawn. */
  drawn(made) {
    const row = this.rowOf(this.running);
    if (!row || !sameWords(row, this.running.words)) return;
    row.made = made;
    this.deps.changed();
  }

  /**
   * A row's run is over. `made`: its pictures, `stopped`: it was cut short and waits on, as the rows behind it, `skipped`: by 건너뛰기,
   * `error`: why nothing was drawn (the row stays on and says so). Words written meanwhile are not drawn yet, nor have they failed.
   */
  done(turn, { made = 0, stopped = false, skipped = false, error = "" }) {
    if (this.running?.id === turn.id) this.running = null;
    const row = this.rowOf(turn);
    if (row) {
      const same = sameWords(row, turn.words);
      const failed = same && !stopped && !made && !skipped;
      const on = (stopped || failed) && this.list.rows.length > 1; // alone, nobody asked it to wait
      Object.assign(row, { on, draft: !on && !same, made: same ? made : 0, error: on && failed ? error : "" });
    }
    this.deps.changed();
  }

  /** Why a press during a run would do nothing, "" when it puts the prompt of the boxes behind. */
  refusal() {
    const row = pickedRow(this.deps.state());
    if (!this.draws(row)) return REFUSALS.empty;
    if (row.id === this.running?.id) return sameWords(row, this.running.words) && this.running.settings === this.deps.settings() ? REFUSALS.same : "";
    return this.waits(row) && (this.running || this.asked) ? REFUSALS.waits : "";
  }

  /** 뒤에 넣기: the picked row goes to the end, on. The row being drawn keeps its words; what was made of them since is a new row. */
  behind() {
    const { list } = this;
    const row = pickedRow(this.deps.state());
    const turn = this.running;
    const asked = { on: true, draft: false, made: 0, error: "" };
    if (row.id === turn?.id) {
      const added = { ...row, id: list.next++, title: sameWords(row, turn.words) ? row.title : "", ...asked };
      Object.assign(row, turn.words);
      list.rows.push(added);
      list.at = added.id; // its words are in the boxes already
    } else {
      list.rows = [...list.rows.filter((one) => one !== row), row];
      Object.assign(row, asked);
    }
    if (!turn) this.asked = true;
    this.deps.changed();
  }

  /** These rows were taken out of the list by hand. */
  leave(rows) {
    this.away.unshift(...rows);
  }

  /** Where the rows stand, for the panel that undo or redo draws in place of this one. */
  keep() {
    const { rows, next } = this.list;
    return { key: this.key, asked: this.asked, next, rows: [...rows, ...this.away].map((row) => ({ ...row })) };
  }

  /**
   * Undo and redo bring back older words and settings, not where a row stands: what was drawn since is drawn, and what waits goes on
   * waiting. Words that came back in the place of others are as good as written now; a row that was out of the list comes back as it went.
   * It is saved with the next change only: a change right after an undo would end ComfyUI's redo.
   */
  restore({ key, asked, next, rows }) {
    const { list } = this;
    if (key !== undefined) list.key = key;
    list.next = Math.max(list.next, next);
    this.asked = asked;
    this.away = rows.filter(({ id }) => !list.rows.some((row) => row.id === id));
    for (const row of list.rows) {
      const now = rows.find(({ id }) => id === row.id);
      if (!now) continue;
      const { on, draft, made, error } = now;
      Object.assign(row, { on, draft, made, error });
      if (!sameWords(row, now)) rewrite(row, row);
    }
  }
}
