// Anima studio: the prompt list, the prompts 생성 draws one after the other (prompt_answer.js reads an LLM's answer into it).
// A row owns 인물 수, 캐릭터 and 프롬프트; the panel's other boxes and all its settings are every row's. The panel's three boxes are
// the picked row's (`prompt_list.at`): whatever else writes them (presets, autocomplete, 설정 가져오기) writes that row.
// The list is the panel's alone: no run sees it (panel_view.js getState), and studio_state.py does not know it.
// No DOM and no side effects (ComfyUI also loads this file as an extension). The functions change `state`, the panel's state.
// A row is `on` while it waits for its turn, in a run or for the next 생성. `draft`: it is being written, the next 생성 takes it along but
// a run that goes on does not. `made`: the pictures drawn of these words, `error`: why there are none (it is on then, and waits for nobody).
import { saysHowMany } from "./prompt_answer.js";

export const ROW_BOXES = Object.freeze(["prompt_char_count", "prompt_character", "prompt"]);

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const textOf = (value) => (typeof value === "string" ? value : "");
const boxesOf = (source) => Object.fromEntries(ROW_BOXES.map((key) => [key, textOf(source[key])]));
const newRow = (id, boxes, rest = {}) => ({ id, title: "", on: false, draft: false, made: 0, error: "", ...boxesOf(boxes), ...rest });

/** The list of a saved panel (a workflow from before pack 1.41.0 has none): one row at least, the picked one with the boxes of `state`. */
export function readPromptList(raw, state) {
  const saved = (Array.isArray(raw?.rows) ? raw.rows : []).filter(isObject);
  const isId = (value) => Number.isInteger(value) && value > 0;
  let next = Math.max(isId(raw?.next) ? raw.next : 1, ...saved.map((row) => (isId(row.id) ? row.id + 1 : 1)));
  const used = new Set();
  const rows = saved.map((row) => {
    const id = isId(row.id) && !used.has(row.id) ? row.id : next++;
    used.add(id);
    return newRow(id, row, { title: textOf(row.title), on: row.on === true, draft: row.draft === true, made: isId(row.made) ? row.made : 0, error: textOf(row.error) });
  });
  if (!rows.length) rows.push(newRow(next++, state));
  const picked = rows.find((row) => row.id === raw?.at) || rows[0];
  Object.assign(picked, boxesOf(state));
  return { rows, at: picked.id, next, ...(typeof raw?.key === "string" && { key: raw.key }) };
}

export const pickedRow = ({ prompt_list: list }) => list.rows.find((row) => row.id === list.at);

/** Whether a row has words to draw; 인물 수 alone (a new row copies it) is none. */
export const hasWords = (row) => Boolean(row.prompt.trim() || row.prompt_character.trim());

/** What the list calls a row: its title, else the first words of its prompt. */
export const rowName = (row) => textOf(row.title) || (textOf(row.prompt).trim() || textOf(row.prompt_character).trim()).split(",").slice(0, 3).map((part) => part.trim()).filter(Boolean).join(", ") || "새 프롬프트";

export const isDone = (row) => !row.on && row.made > 0;

/** Other words for a row: they are not drawn yet. One that waits goes on waiting; any other one is being written. */
export function rewrite(row, boxes) {
  const on = row.on && !row.error;
  Object.assign(row, boxesOf(boxes), { on, draft: !on, made: 0, error: "" });
}

/** The boxes were written: the picked row has their text. */
export function keepBoxes(state) {
  const row = pickedRow(state);
  if (ROW_BOXES.some((key) => row[key] !== textOf(state[key]))) rewrite(row, state);
}

/** The rows a press of 생성 draws: those that are on and those being written; the picked one, again, when there is none. */
export function rowsToDraw(state) {
  const { rows } = state.prompt_list;
  if (rows.length === 1) return rows; // without words too, as ever
  const asked = rows.filter((row) => (row.on || row.draft) && hasWords(row));
  return asked.length ? asked : [pickedRow(state)].filter(hasWords);
}

/** Another row into the boxes; an id the list does not have changes nothing. */
export function pickRow(state, id) {
  const row = state.prompt_list.rows.find((item) => item.id === id);
  if (!row) return;
  state.prompt_list.at = id;
  Object.assign(state, boxesOf(row));
}

/** "+ 추가": an empty row at the end, picked; the next prompt often has the same 인물 수. */
export function addRow(state) {
  const { prompt_list: list } = state;
  const [first] = list.rows;
  if (list.rows.length === 1 && hasWords(first) && !first.on && !first.made) first.draft = true; // written before there was a list to say so
  const row = newRow(list.next++, { prompt_char_count: state.prompt_char_count }, { draft: true });
  list.rows.push(row);
  pickRow(state, row.id);
}

/** Takes out the rows `goes` says, but never the last one; the row that moved up is picked when the picked one went. Answers what `putBack` needs, null for nothing. */
function takeOut(state, goes) {
  const { prompt_list: list } = state;
  const cut = list.rows.map((row, index) => ({ row, index })).filter(({ row }) => goes(row));
  if (!cut.length || cut.length === list.rows.length) return null;
  const at = list.at;
  const from = list.rows.findIndex((row) => row.id === at);
  const stays = (row) => !goes(row);
  const near = list.rows.slice(from).find(stays) || list.rows.slice(0, from).findLast(stays);
  list.rows = list.rows.filter(stays);
  if (near.id !== at) pickRow(state, near.id);
  return { cut, at: near.id === at ? null : at };
}

/** ✕ on a row. */
export const cutRow = (state, id) => takeOut(state, (row) => row.id === id);

/** 끝난 줄 비우기: the drawn rows that are off. When that is all of them the picked one stays, as a prompt that is not drawn. */
export function clearDone(state) {
  const { prompt_list: list } = state;
  if (list.rows.every(isDone)) pickedRow(state).made = 0;
  return takeOut(state, isDone);
}

/** 되돌리기: what ✕ or 끝난 줄 비우기 took out comes back where it was. */
export function putBack(state, { cut, at }) {
  for (const { row, index } of cut) state.prompt_list.rows.splice(index, 0, row);
  if (at !== null) pickRow(state, at);
}

/** 목록에 넣기: the prompts of an LLM's answer behind the others, waiting, the first one picked. Rows without words make room. */
export function putFound(state, found) {
  const { prompt_list: list } = state;
  const people = state.prompt_char_count;
  const added = found.map((item) => newRow(list.next++, {
    prompt_char_count: item.people || (saysHowMany(item.prompt) ? "" : people),
    prompt: item.prompt,
  }, { title: item.title, on: true }));
  if (!added.length) return;
  if (list.rows.length === 1) list.rows[0].draft = false; // the answer was asked for, not what stood in the boxes alone
  list.rows = [...list.rows.filter(hasWords), ...added];
  pickRow(state, added[0].id);
}
