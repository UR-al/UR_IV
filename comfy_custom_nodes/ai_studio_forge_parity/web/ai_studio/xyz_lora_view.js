// Anima studio: the LoRA axis of the XYZ panel: which `<lora:...>` tag to swap for which LoRAs and epochs, which settings to
// compare with each of them, and the grid that makes. xyz_lora.py reads the block this view edits and makes the columns.
// Pure ES module: nothing runs at import (ComfyUI also loads this file as an extension).
import { EPOCH_TAIL } from "./lora_names.js";
import { rowFace } from "./lora_rows.js";
import { h, optionItems, optionTags, pill, select } from "./studio_dom.js";
import { fileStem, loraTagNames } from "./studio_logic.js";
import {
  LAST, NOW_UNKNOWN, cleanEpochs, cleanSets, emptySets, epochsText, nowReader, ownEpoch, rowsOfPicks, runEpochs, setChips, setEpochs, setsText, shownEpochs, strengthChips,
  toggleEpoch, toggleSet, typeStrengths,
} from "./xyz_lora_sets.js";

const NO_PICK = "[LoRA]";

const emptyRow = (lora = "", epochs = null) => ({ lora, epochs, own: "", trigger: "" });

export const newLoraBlock = (lora = "") => ({ find: "", after: false, rows: [emptyRow(lora)], sets: emptySets(), bare: false, flip: false });

/** A saved row. Before 1.37.0 it had one `strength`, and its epochs as `epoch_mode` ("last", "direct") and `epoch`: those stay until the user picks epochs. */
function cleanRow(raw) {
  const row = raw && typeof raw === "object" ? raw : {};
  const epochs = cleanEpochs(row.epochs);
  const old = epochs ? "" : row.epoch_mode === "last" || (row.epoch_mode === "direct" && Number.isFinite(row.epoch)) ? row.epoch_mode : "";
  return {
    lora: typeof row.lora === "string" ? row.lora : "",
    epochs,
    own: typeof row.own === "string" ? row.own : Number.isFinite(row.strength) ? String(row.strength) : "",
    trigger: typeof row.trigger === "string" ? row.trigger : "",
    ...(old ? { epoch_mode: old, ...(old === "direct" ? { epoch: row.epoch } : {}) } : {}),
  };
}

/** A complete block from a saved (maybe older or broken) one; it always has the base row. */
export function loraWithDefaults(raw) {
  const block = raw && typeof raw === "object" ? raw : {};
  const rows = Array.isArray(block.rows) ? block.rows.map(cleanRow) : [];
  const base = rows[0];
  const sets = cleanSets(block.sets);
  if (base?.own) { // the base row's strength was the one every row without its own took
    if (!block.sets) sets.strength = [Number(base.own)].filter(Number.isFinite);
    base.own = "";
  }
  return {
    find: typeof block.find === "string" ? block.find : "",
    after: block.after === true,
    rows: rows.length ? rows : [emptyRow()],
    sets,
    bare: block.bare === true,
    flip: block.flip === true,
  };
}

/** What the rows after the base can pick: the `/choices?kind=loras` entries, named like the panel's LoRA tags, with the folder when two files share a name. */
export function fileItems(entries) {
  const list = entries || [];
  const key = (entry) => fileStem(entry).toLowerCase(); // a tag finds its file ignoring case
  const counts = new Map();
  for (const entry of list) counts.set(key(entry), (counts.get(key(entry)) || 0) + 1);
  return list.map((entry) => {
    const name = counts.get(key(entry)) > 1 ? entry.replace(/\\/g, "/").replace(/\.[^.]+$/, "") : fileStem(entry);
    return { value: name, label: name };
  });
}

/** The files picked in the LoRA window (stems), a row a run: the empty last row (never the base row) takes the first, the others are added after it. */
export function addPickedRows(block, picks) {
  const names = (picks || []).map((pick) => String(pick?.name ?? "")).filter(Boolean);
  const rows = rowsOfPicks(names);
  const last = block.rows.at(-1);
  if (rows.length && block.rows.length > 1 && !last.lora) {
    const { lora, epochs } = rows.shift();
    last.lora = lora;
    setEpochs(last, epochs);
  }
  for (const { lora, epochs } of rows) block.rows.push(emptyRow(lora, epochs));
  return block;
}

/**
 * The look of a row's button: `rowFace` of the list entry the row's name means (a stem, or `folder/stem` for two files that share
 * one), without its epoch: the chips under it show those.
 */
export function rowFaceOf(name, entries) {
  const list = entries || [];
  const path = (entry) => String(entry).replace(/\\/g, "/").replace(/\.[^.]+$/, "");
  const entry = list.find((item) => path(item) === name) ?? list.find((item) => fileStem(String(item)) === name);
  if (entry === undefined) return rowFace(name, list);
  const face = rowFace(fileStem(String(entry)), [entry]);
  return { ...face, text: face.text.replace(EPOCH_TAIL, "") };
}

/** A new file list for the drawn row buttons: their names and "(없음)" marks follow it in place (a redraw would take the focus). */
export function refaceFiles(root, entries) {
  for (const button of root.querySelectorAll(".ais-lb-pick[data-lora]")) {
    const face = rowFaceOf(button.getAttribute("data-lora"), entries);
    button.title = face.title;
    button.classList.toggle("missing", face.missing);
    const text = button.querySelector(".ais-lb-pick-text");
    if (text) text.textContent = face.text;
  }
}

/** A new file list for the drawn drop-downs; a redraw would take the focus from the box being typed in. */
export function refillFiles(root, items) {
  for (const box of root.querySelectorAll(".ais-lx-files")) {
    const { value } = box;
    box.replaceChildren(...optionTags(optionItems(items, value, { empty: NO_PICK })));
    box.value = value;
  }
}

/** What the base row can pick: the LoRAs a run of `state` loads, each with what the prompt has for it (`now`). */
export function baseItems(state) {
  const names = loraTagNames(state);
  const now = names.length ? nowReader(state) : null;
  return names.map((name) => ({ value: name, label: name, now: now(name) }));
}

const textField = (value, onValue, props) =>
  h("input", { type: "text", class: "ais-f", value, ...props, onInput: (event) => onValue(event.target.value) });

const field = (label, value, onValue, placeholder) =>
  h("label", { class: "ais-lx-field" }, label, textField(value, onValue, { placeholder, "aria-label": label }));

const mini = (text, onClick, props) => h("button", { type: "button", class: "ais-mini", ...props, onClick }, text);

const chip = (item, onClick, focusKey) =>
  h("button", { type: "button", class: `ais-lx-chip${item.on ? " on" : ""}${item.now ? " now" : ""}`, title: item.title, "aria-label": item.title,
    "aria-pressed": item.on ? "true" : "false", "data-focus-key": focusKey, onClick }, item.text);

function findLine(view) {
  const choice = (after, text) => pill(view.block.after === after, () => view.change((block) => { block.after = after; }, true),
    { on: text, off: text, title: "다른 LoRA 의 새 트리거를 넣는 방법", focusKey: `lx${view.id}-after-${after}` });
  return h("div", { class: "ais-lx-find" },
    h("label", {}, "찾을 말", textField(view.block.find, (value) => view.change((block) => { block.find = value; }), { placeholder: "트리거나 단어" })),
    choice(false, "바꾸기"), choice(true, "뒤에 넣기"));
}

const lastClicked = new WeakMap(); // row -> the epoch clicked last: Shift+click goes on from there

/** The epochs of a row's run as chips. The box draws itself again when the file list arrives: a redraw of the panel would take the focus. */
function epochBox(row, index, view) {
  const isBase = index === 0;
  const box = h("div", { class: "ais-lx-group ais-lx-epochs", role: "group", "aria-label": `${row.lora || "LoRA"} 에서 비교할 에폭` });
  const change = (mutate) => view.change((block) => mutate(block.rows[index]), true);
  const key = (name) => `lx${view.id}-${index}-${name}`;
  const draw = (entries) => {
    const series = runEpochs(row.lora, entries);
    if (!series.length) {
      const text = !row.lora ? "" : (entries || []).length ? "이 이름의 파일이 없음" : "파일 목록 읽는 중";
      return box.replaceChildren(...(text ? [h("div", { class: "ais-note" }, text)] : []));
    }
    const on = shownEpochs(row, series);
    const now = isBase ? ownEpoch(row, series) : null;
    const chips = series.map((item) => {
      const name = item.key === LAST ? "마지막 파일" : `에폭 ${item.key}`;
      const face = { on: on.includes(item.key), now: item.key === now, text: item.key === LAST ? "끝" : String(item.key), title: item.key === now ? `${name} · 지금 프롬프트에 있음` : name };
      return chip(face, (event) => {
        const from = event?.shiftKey ? lastClicked.get(row) ?? null : null;
        lastClicked.set(row, item.key);
        change((r) => toggleEpoch(r, series, item.key, from));
      }, key(item.key));
    });
    const keys = series.map((item) => item.key);
    return box.replaceChildren(
      h("div", { class: "ais-lx-bar" },
        h("span", { class: `ais-lx-count${on.length ? "" : " zero"}` }, "에폭 ", h("b", {}, String(on.length)), ` / ${series.length}`),
        mini("전부", () => change((r) => setEpochs(r, keys)), { "data-focus-key": key("all") }),
        mini("전부 해제", () => change((r) => setEpochs(r, [])), { "data-focus-key": key("none") }),
        isBase
          ? mini("지금 것만", () => change((r) => setEpochs(r, null)), { "data-focus-key": key("one") })
          : mini("끝만", () => change((r) => setEpochs(r, keys.slice(-1))), { "data-focus-key": key("one") })),
      h("div", { class: "ais-lx-tens" }, chips));
  };
  draw(view.loras);
  view.onFiles?.(draw);
  return box;
}

/** A row after the base: the short name of its file; a click opens the window to swap it for one other file (or epoch). */
function fileButton(row, index, view) {
  const face = rowFaceOf(row.lora, view.loras);
  const pick = () => view.loraBrowser?.({
    mode: "replace",
    current: row.lora,
    strength: null, // the strengths are the axis' own: the window shows no strength controls
    onPick: (picked) => {
      view.change((block) => {
        block.rows[index].lora = String(picked?.name ?? "");
        setEpochs(block.rows[index], null);
      }, true);
      view.refreshFiles();
    },
  });
  return h("button", { type: "button", class: `ais-f ais-grow ais-lb-pick${face.missing ? " missing" : ""}`, title: face.title, "data-lora": row.lora, "aria-label": "바꿀 LoRA", onClick: pick },
    h("span", { class: "ais-lb-pick-text" }, face.text));
}

/** The line of a row: 기준 or its number, the LoRA, its epochs and what it has of its own. `draw(entries)` writes it again in place. */
function rowFold(row, index, open, view) {
  const name = h("span");
  const picks = h("span");
  const draw = (entries) => {
    const face = row.lora ? rowFaceOf(row.lora, entries) : { text: "LoRA 고르기", title: "", missing: true };
    const epochs = epochsText(row, entries);
    name.textContent = face.text;
    name.title = face.title;
    name.className = `ais-lx-name${face.missing ? " missing" : ""}`;
    picks.textContent = [epochs, row.own && `강도 ${row.own}`, row.trigger && "트리거"].filter(Boolean).join(" · ");
    picks.title = picks.textContent;
    picks.className = `ais-lx-picks${["없음", "파일 없음"].includes(epochs) ? " none" : ""}`;
  };
  draw(view.loras);
  view.onFiles?.(draw);
  const element = h("button", { type: "button", class: "ais-fold", "aria-expanded": open ? "true" : "false", "data-focus-key": `lx${view.id}-${index}-fold`, onClick: () => view.toggleRow(index) },
    h("span", { class: "ais-lx-badge" }, index === 0 ? "기준" : String(index + 1)), name, picks, h("span", { class: "ais-fold-mark", "aria-hidden": "true" }, open ? "▴" : "▾"));
  return { element, draw };
}

function rowBlock(row, index, view) {
  const isBase = index === 0;
  const open = view.openRow === index;
  const fold = rowFold(row, index, open, view);
  const change = (mutate, rerender) => view.change((block) => mutate(block.rows[index]), rerender);
  const type = (mutate) => {
    change(mutate);
    fold.draw(view.loras);
  };
  const pickBase = (value) => change((r) => {
    r.lora = value;
    setEpochs(r, null);
  }, true);
  const pick = isBase
    ? select(optionItems(view.baseItems, row.lora, { empty: NO_PICK, loaded: true }), row.lora, pickBase,
      { class: "ais-f ais-grow", title: row.lora, "aria-label": "프롬프트에서 찾을 LoRA" })
    : fileButton(row, index, view);
  return h("div", { class: `ais-lx-row${isBase ? " base" : ""}${open ? " open" : ""}` },
    h("div", { class: "ais-lx-head" }, fold.element, isBase ? null : mini("✕", () => view.cutRow(index), { title: "빼기", "aria-label": "이 LoRA 빼기" })),
    !open ? null : h("div", { class: "ais-lx-body" },
      h("div", { class: "ais-lx-find" }, h("span", {}, isBase ? "찾을 LoRA" : "파일"), pick),
      epochBox(row, index, view),
      isBase
        ? findLine(view)
        : h("div", { class: "ais-lx-fields" },
          field("이 LoRA 만 강도", row.own, (value) => type((r) => { r.own = value; }), "아래와 같이"),
          field("새 트리거", row.trigger, (value) => type((r) => { r.trigger = value; }), "비우면 그대로, - 는 지움"))));
}

/** "설정도 같이 비교": every picked epoch runs with every combination of what is on here. */
function setsBox(view) {
  const { sets, bare } = view.block;
  const now = view.baseItems.find((item) => item.value === view.block.rows[0].lora)?.now ?? NOW_UNKNOWN;
  const chips = (name, items) => items.map((item) =>
    chip(item, () => view.change((block) => toggleSet(block.sets, name, item.key, now), true), `lx${view.id}-${name}-${item.key}`));
  const open = view.openSets;
  const head = h("div", { class: "ais-lx-head" },
    h("button", { type: "button", class: "ais-fold", "aria-expanded": open ? "true" : "false", "data-focus-key": `lx${view.id}-sets`, onClick: view.toggleSets },
      h("b", {}, "설정도 같이 비교"), open ? null : h("span", { class: "ais-fold-sum" }, setsText(view.block, now)), h("span", { class: "ais-fold-mark", "aria-hidden": "true" }, open ? "▴" : "▾")),
    open ? mini("처음 값으로", () => view.change((block) => { block.sets = emptySets(); }, true), { "data-focus-key": `lx${view.id}-reset` }) : null);
  if (!open) return h("div", { class: "ais-lx-sets" }, head);
  return h("div", { class: "ais-lx-sets" }, head, h("div", { class: "ais-lx-body" },
    h("div", { class: "ais-lx-group", role: "group", "aria-label": "강도" },
      h("label", { class: "ais-lx-bar" }, h("span", {}, "강도"),
        textField(sets.more, (value) => view.change((block) => typeStrengths(block.sets, value, now)), { placeholder: "더 넣기: 0.85, 1.35", "aria-label": "강도 더 넣기" })),
      h("div", { class: "ais-lx-tens" }, chips("strength", strengthChips(sets, now)))),
    setChips(sets, now).map((line) =>
      h("div", { class: "ais-lx-line", role: "group", "aria-label": line.name }, h("span", { class: "ais-lx-tag" }, line.name), chips(line.key, line.items))),
    h("div", { class: "ais-lx-bar ais-lx-bare" }, h("span", {}, "LoRA 없이도 한 장"),
      pill(bare, () => view.change((block) => { block.bare = !block.bare; }, true), { focusKey: `lx${view.id}-bare` })),
    h("div", { class: "ais-note" }, h("span", { class: "ais-lx-gold" }, "금색 테"), ": 지금 프롬프트의 값 · 에폭은 Shift+클릭으로 구간 켜기")));
}

/**
 * The inside of a LoRA axis. `view`: `id` (the axis' index), `block`, `baseItems`, `loras` (the list entries), `change(mutate(block), rerender)`,
 * `refreshFiles()`, `onFiles(draw(entries))` (called with a list that arrives later), `loraBrowser(opts)` (the picker window; without it
 * "+ 비교할 LoRA" adds an empty row, opened), and the folds: `openRow` (the one row that is unfolded, null for none), `toggleRow(index)`,
 * `cutRow(index)`, `openSets`, `toggleSets()`.
 */
export function loraAxisBody(view) {
  const add = () => {
    view.refreshFiles();
    if (!view.loraBrowser) {
      view.change((block) => { block.rows.push(emptyRow()); });
      return view.toggleRow(view.block.rows.length - 1);
    }
    view.loraBrowser({
      mode: "xyz",
      onPickMany: (picks) => {
        view.change((block) => { addPickedRows(block, picks); }, true);
        view.refreshFiles();
      },
    });
  };
  return [view.block.rows.map((row, index) => rowBlock(row, index, view)), h("button", { type: "button", class: "ais-add", onClick: add }, "+ 비교할 LoRA"), setsBox(view)];
}

const shortRun = (run) => run.replace(/^@/, "").split("_")[0];

/** The picture table of `gridPreview`: the heads of `table.cols` across, those of `table.rows` down, a run's name over its epochs. */
function tableCells(table, cell) {
  const top = (head) => h("div", { class: "ais-lx-top", title: head.text },
    head.parts.length ? head.parts.join("\n") : head.run ? `${shortRun(head.run)} ${head.short}`.trim() : head.text);
  const at = new Map(table.at.map(([down, across], index) => [`${down}/${across}`, index]));
  const cells = [h("div", {}), ...table.cols.map(top)];
  let run = "";
  table.rows.forEach((head, down) => {
    if (head.run && head.run !== run) cells.push(h("div", { class: "ais-lx-run", title: head.run }, head.run));
    run = head.run;
    cells.push(h("div", { class: "ais-lx-side", title: head.text }, head.parts.length ? head.parts.join(" · ") : head.run ? head.short || "파일" : head.text));
    table.cols.forEach((_, across) => {
      const index = at.get(`${down}/${across}`);
      cells.push(index === undefined ? h("div", { class: "ais-lx-cell none" }) : cell(index, String(index + 1)));
    });
  });
  return cells;
}

/**
 * The grid picture one LoRA axis makes: `table` is `plan.lora_table[letter]`, `columns` `plan.lora_preview[letter]`. A strip
 * (`table.flat`: one row or one column of pictures) lists its columns by name.
 */
export function gridPreview({ table, columns, onFlip, letter = "x" }) {
  const cell = (index, text) => {
    const column = columns[index] ?? { label: "", name: "", strength: "", trigger: "" };
    const lines = [column.label, column.name && `파일 ${column.name}`, column.strength && `강도 ${column.strength}`, column.trigger && `트리거 ${column.trigger}`];
    return h("div", { class: "ais-lx-cell", title: lines.filter(Boolean).join("\n") }, text);
  };
  const flip = h("button", { type: "button", class: `ais-mini ais-lx-flip${table.flat ? " dis" : ""}`, "aria-disabled": table.flat ? "true" : undefined,
    title: table.flat ? "에폭과 설정이 둘씩 있어야 표로 그림" : "에폭과 설정의 자리를 바꿈", "data-focus-key": `lx-flip-${letter}`, onClick: table.flat ? undefined : onFlip }, "가로 ↔ 세로");
  const settingsDown = table.rows.some((head) => head.parts.length);
  const width = table.cols.some((head) => head.run) ? 72 : 44; // a run's name needs more room than "0.6"
  const count = table.at.length;
  return h("div", { class: "ais-lx-group" },
    h("div", { class: "ais-lx-bar" }, h("span", {}, "만들어질 격자"), flip, h("span", { class: "ais-f ais-lx-total" }, `${count}장`)),
    h("div", { class: "ais-lx-sum" }, `${table.sum} = ${count}장`),
    h("div", { class: "ais-lx-scroll", "data-scroll": `lora-grid-${letter}` },
      table.flat
        ? h("div", { class: "ais-lx-strip" }, columns.map((column, index) => cell(index, column.label)))
        : h("div", { class: "ais-lx-table", style: `grid-template-columns: ${settingsDown ? 92 : 62}px repeat(${table.cols.length}, minmax(${width}px, 1fr))` }, tableCells(table, cell))));
}
