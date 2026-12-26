// Anima studio: the "Routed LoRA" card (pack 1.28.0), right after 카메라 in the 확장기능 group, one extension-shaped row.
// Routed files (one file = a shared adapter + an expert per artist) go in by slot: the file's switch, name with epoch,
// strength and ✕; its artists (switch, label, trigger, strength); a folded 고급 (the shared strength). Under the slots:
// "+ routed 파일 추가", the card's folded 고급 (넘치면), the notes and "실제 적용" (= the `Routed` infotext of a run).
// The numbers and the card's edits are routed_plan.js; this file draws, fetches each file's /loras/routed answer once a
// panel session (`memory.routedMeta`) and writes. Anima only. Pure ES module: nothing runs at import.
import { extLine, flip } from "./ext_view.js";
import { listedStem, rowFace } from "./lora_rows.js";
import {
  INCLUDED_NOTE, LIMIT_MIN, MAX_FILES, NOT_ROUTED_NOTE, addRoutedFile, loraStem, cardRunsFor, fillFromRows, formatG, normalizeRouted, pyStrip,
  refreshMeta, routedPlan, routedSummary, runOf,
} from "./routed_plan.js";
import { h, numberBox, pill, select } from "./studio_dom.js";
import { assembledPrompt, fileStem } from "./studio_logic.js";

const CARD_KEY = "routed";
const ADV_KEY = "routed/adv";
const BLOCKED = "불가: MOSS·Krea2 에서는 Routed LoRA 카드를 못 씀 (Anima 전용)";
export const MISSING_NOTE = "파일이 없어요";
const READ_FAILED = "routed 정보를 못 읽었어요. 다시 해 보세요";
const MAX = 2; // file, artist and shared strengths: 0..2 (the spec; the LoRA rows' -10..10 does not apply)
const ARTISTS_SHOWN = 8; // more than this: the rest fold under one line
const CAP_ITEMS = [{ value: "auto", label: "자동으로 줄이기" }, { value: "off", label: "쓴 그대로" }];
const SHARED_ITEMS = [{ value: "auto", label: "자동" }, { value: "manual", label: "수동" }];
const CAP_TITLE = "자동: 한 파일 안 작가 세기의 L2 합이 상한을 넘거나, 켠 파일들의 실제 세기 L2 합이 상한을 넘으면 비율대로 상한까지 줄임. 쓴 그대로: 줄이지 않음";
const LIMIT_TITLE = "자동으로 줄이기의 상한 (0.1~2, 기본 1): 한 파일 안 작가 세기 L2 합과 켠 파일들의 실제 세기 L2 합을 이 값까지 줄임";
const SHARED_TITLE = "자동: 공통 = min(1, 작가 세기 합), 작가를 안 켜면 공통만 1. 수동: 공통 세기를 직접";
// the route's error texts (lora_routes.handle_routed): 404 and the two 422s; any other failure is tried again later
const ROUTE_MISSING = /unknown LoRA/;
const ROUTE_REFUSED = /not a routed LoRA|broken routing table/;

const clamp = (value) => Math.max(0, Math.min(MAX, Number(value)));
const round2 = (value) => Math.round(value * 100) / 100;

/** Why the card cannot run on `family` ("" = it can). */
export const routedBlock = (family) => (family === "anima" ? "" : BLOCKED);

const metaMemory = (memory) => (memory.routedMeta ||= new Map()); // stem -> {status: pending|ok|missing|not_routed, meta?}

/**
 * Why the card file `name` (a stem) runs off ("" = it can run): the loaded LoRA list lacks it (a list not read yet checks
 * nothing), or its /loras/routed answer said unknown / not routed. PanelView.getState switches it off for the run.
 */
export function routedFileBlock(name, entries, memory) {
  const status = memory?.routedMeta?.get(name)?.status;
  if (status === "missing" || ((entries || []).length > 0 && !listedStem(entries, name))) return MISSING_NOTE;
  return status === "not_routed" ? NOT_ROUTED_NOTE : "";
}

/** The state a run gets from the card when the view has no `runState()` (PanelView.getState does the same). */
function localRunState(state, view) {
  const { routed } = state;
  const files = routed.files.map((f) => (routedFileBlock(f.name, view.loras, view.memory) ? { ...f, on: false } : f));
  return { ...state, routed: { ...routed, on: routed.on && !routedBlock(view.family), files } };
}

const runStateOf = (state, view) => (view.runState ? view.runState() : localRunState(state, view));

/**
 * The /loras/routed answer of the file `name` (a stem; `query` = what the route is asked with, a list entry or the stem),
 * once a panel session: resolves to the meta, or null (its status says why; a failure the route did not explain is
 * forgotten, so a later draw asks again).
 */
function fetchMeta(view, name, query = name) {
  const known = metaMemory(view.memory);
  const had = known.get(name);
  if (had?.status === "ok") return Promise.resolve(had.meta);
  if (had?.promise) return had.promise;
  if (had) return Promise.resolve(null);
  const failed = (text) => {
    if (ROUTE_MISSING.test(text)) known.set(name, { status: "missing" });
    else if (ROUTE_REFUSED.test(text)) known.set(name, { status: "not_routed" });
    else {
      known.delete(name);
      console.warn(`[AI Studio] routed ${name}: ${text}`);
    }
    return null;
  };
  const promise = Promise.resolve().then(() => view.fetchRouted(query)).then((meta) => {
    if (meta && Array.isArray(meta.triggers) && meta.triggers.length) {
      known.set(name, { status: "ok", meta });
      return meta;
    }
    return failed(String(meta?.error || "not a routed LoRA"));
  }, (error) => failed(String(error?.message || error)));
  known.set(name, { status: "pending", promise });
  return promise;
}

/** The note for a file whose meta did not come (`fetchMeta` gave null). */
function failedNote(view, name) {
  const status = metaMemory(view.memory).get(name)?.status;
  return status === "missing" ? MISSING_NOTE : status === "not_routed" ? NOT_ROUTED_NOTE : READ_FAILED;
}

/** Each card file's meta from the route, once a panel session; a changed meta moves the slot's artists by trigger (refreshMeta). */
function refreshMetas(state, view) {
  if (!view.fetchRouted || !(view.loras || []).length) return; // the list not read yet: a stem cannot be told from a gone file
  const known = metaMemory(view.memory);
  for (const file of state.routed.files) {
    if (known.has(file.name) || !listedStem(view.loras, file.name)) continue;
    fetchMeta(view, file.name).then((meta) => {
      // its note; a failure the route did not explain draws nothing (a redraw would ask again at once, and again)
      if (!meta) return known.has(file.name) ? view.rerender() : undefined;
      const now = state.routed.files.find((f) => f.name === file.name);
      if (!now || JSON.stringify(refreshMeta(now, meta)) === JSON.stringify(now)) return;
      view.set((s) => {
        const at = s.routed.files.findIndex((f) => f.name === file.name);
        if (at >= 0) s.routed.files[at] = refreshMeta(s.routed.files[at], meta);
      }, true);
    });
  }
}

/** The slot a file landed in: its own, else the one it is part of (a file appended onto its run). */
function landedSlot(routed, name, meta) {
  const run = typeof meta?.run === "string" && meta.run ? meta.run : runOf(name);
  return routed.files.find((f) => f.name === name) || routed.files.find((f) => f.meta.parents.includes(run)) || null;
}

/**
 * The file `name` (a stem or a list entry; the card keeps the stem, as the LoRA rows do) into the card through its
 * /loras/routed answer and addRoutedFile. The slot it lands in is switched on (12-12 ruling R6: also a slot already in the
 * card), and with `cardOn` the card too. Resolves to the card's note ("" = put in); the note also shows on the card.
 */
export function addRoutedPick(view, name, { cardOn = false, cancelled = () => false } = {}) {
  const stem = loraStem(name); // not fileStem: a stem's "2.9b" is no extension
  const known = metaMemory(view.memory);
  const status = known.get(stem)?.status;
  if (status === "missing" || status === "not_routed") known.delete(stem); // added again: the file may be there now
  return fetchMeta(view, stem, name).then((meta) => {
    if (cancelled()) return "";
    if (!meta) {
      view.memory.routedNote = failedNote(view, stem);
      view.rerender();
      return view.memory.routedNote;
    }
    let note = "";
    view.set((s) => {
      const result = addRoutedFile(s.routed, stem, meta);
      note = result.note;
      const landed = landedSlot(result.routed, stem, meta);
      if (landed) {
        Object.assign(landed, landed.name === stem ? refreshMeta(landed, meta) : {}, { on: true });
        if (cardOn) result.routed.on = true;
        s.routed = result.routed;
      }
      view.memory.routedNote = note;
      if (s.routed.on) view.memory.open.add(CARD_KEY);
    }, true);
    return note;
  });
}

/** "+ routed 파일 추가": the LoRA window on routed files; each pick goes in, its tray ✕ takes it out (lora_rows.addSession's indexes). */
function pickFiles(view) {
  const picked = [];
  view.pickRouted?.((pick) => {
    const entry = { name: loraStem(pick?.name), gone: false };
    addRoutedPick(view, pick?.name ?? "", { cancelled: () => entry.gone });
    return picked.push(entry) - 1;
  }, (index) => {
    const [entry] = picked.splice(index, 1);
    if (!entry) return false;
    entry.gone = true;
    view.set((s) => { s.routed.files = s.routed.files.filter((f) => f.name !== entry.name); }, true);
    return true;
  });
}

/** The first switch-on of an empty card: the switched-on routed LoRA rows go in (fillFromRows; the rows stay). */
function fillCard(view, state) {
  const listed = (name) => !(view.loras || []).length || listedStem(view.loras, name);
  const rows = (state.loras || []).filter((row) => row.on && row.name && Number(row.strength) > 0 && listed(row.name));
  if (!rows.length || !view.fetchRouted) return;
  Promise.all(rows.map((row) => fetchMeta(view, row.name))).then((answers) => {
    const metas = new Map(rows.map((row, i) => [row.name, answers[i]]).filter(([, meta]) => meta));
    if (!metas.size || state.routed.files.length || !state.routed.on) return;
    view.set((s) => {
      if (s.routed.on && !s.routed.files.length) s.routed = fillFromRows(s.routed, s.loras, metas);
    }, true);
  });
}

// ---------------------------------------------------------------------------------------------- notes

/** The triggers the user wrote (a whole comma token of the prompt) of switched-on strip_trigger files: the card decides them. */
function ignoredTriggers(run) {
  if (!cardRunsFor(run.routed, run.unet).size) return [];
  const tokens = new Set(assembledPrompt(run).split(",").map(pyStrip));
  const out = [];
  for (const f of normalizeRouted(run.routed).files) {
    if (!f.on || !f.meta.strip_trigger) continue;
    for (const trigger of f.meta.triggers) if (tokens.has(trigger) && !out.includes(trigger)) out.push(trigger);
  }
  return out;
}

const noteLine = (text, extra = {}) => h("div", { class: "ais-note ais-rt-note", ...extra }, text);

function cardNotes(run, view) {
  const ignored = ignoredTriggers(run);
  return [
    view.memory.routedNote ? noteLine(view.memory.routedNote) : null,
    ignored.length ? noteLine(`프롬프트에 쓴 ${ignored.join(", ")} 트리거는 카드가 대신 정해서 무시돼요`, { "data-rt-ignored": "" }) : null,
  ].filter(Boolean);
}

/** A slot's notes as a run sees it: gone or not routed, part of another file, the plan's (siblings: approximation). */
function fileNotes(name, run, plans, view) {
  const blocked = routedFileBlock(name, view.loras, view.memory);
  if (blocked) return [noteLine(blocked)];
  const files = normalizeRouted(run.routed).files;
  const file = files.find((f) => f.name === name);
  if (!file?.on) return [];
  const others = files.filter((f) => f !== file && f.on && f.meta.triggers.length);
  if (others.some((f) => f.meta.parents.includes(file.meta.run))) return [noteLine(INCLUDED_NOTE)];
  const note = plans.find((plan) => plan.name === name)?.note;
  return note ? [noteLine(note)] : [];
}

const summaryText = (plans) => `실제 적용: ${routedSummary(plans) || "없음"}`;

function status(routed, plans) {
  if (!routed.on) return "Routed LoRA";
  return plans.length ? `Routed LoRA · ${plans.length}개 적용` : "Routed LoRA · 적용 없음";
}

// ---------------------------------------------------------------------------------------------- the body

const numberText = (value) => formatG(round2(value));

/** A 0..2 strength box; `write(value)` gets the clipped value, which the box then shows (no redraw needed). */
function strengthBox(value, write, title) {
  const box = numberBox(value, (number) => {
    const next = round2(clamp(number));
    box.value = String(next);
    write(next);
  }, { min: 0, max: MAX, step: 0.05, width: 58, title });
  return box;
}

function artistRow(file, k, write) {
  const trigger = file.meta.triggers[k];
  const label = file.meta.labels[k] || trigger;
  const on = Object.hasOwn(file.artists, trigger);
  const value = on ? file.artists[trigger] : 1;
  const set = (next) => {
    write((f) => {
      if (next > 0) f.artists[trigger] = next;
      else delete f.artists[trigger];
    }, next > 0 !== on);
  };
  return h("div", { class: `ais-rt-artist${on ? "" : " off"}`, "data-trigger": trigger },
    pill(on, () => write((f) => {
      if (on) delete f.artists[trigger];
      else f.artists[trigger] = value;
    }, true), { title: on ? "끄기" : "켜기 (학습 때처럼 공통 + 이 작가)" }),
    h("span", { class: "ais-rt-artist-label", title: label }, label),
    h("code", { class: "ais-rt-trigger", title: trigger }, trigger),
    strengthBox(value, set, `${label} 세기 (0~2, 0 = 끔)`));
}

function artistRows(file, view, write) {
  const { triggers } = file.meta;
  if (!triggers.length) return h("div", { class: "ais-note" }, "작가 목록을 아직 못 읽었어요");
  const moreKey = `routed/file/${file.name}/more`;
  const all = triggers.map((_, k) => k);
  const shown = triggers.length <= ARTISTS_SHOWN || view.memory.open.has(moreKey)
    ? all
    : all.filter((k) => k < ARTISTS_SHOWN || Object.hasOwn(file.artists, triggers[k]));
  const hidden = all.filter((k) => !shown.includes(k));
  const rest = hidden.map((k) => file.meta.labels[k] || triggers[k]).join(" · ");
  const fold = triggers.length > ARTISTS_SHOWN
    ? h("button", { type: "button", class: "ais-ext-sec ais-rt-more", onClick: () => flip(view, moreKey) },
      hidden.length ? `▾ 작가 ${hidden.length}명 더: ${rest}` : "▴ 접기")
    : null;
  return h("div", { class: "ais-rt-artists" }, shown.map((k) => artistRow(file, k, write)), fold);
}

function fileAdvanced(file, view, write) {
  const key = `routed/file/${file.name}`;
  const open = view.memory.open.has(key);
  const manual = file.shared !== "auto";
  const head = h("button", { type: "button", class: `ais-ext-sec ais-rt-file-adv${manual ? " lit" : ""}`, "aria-expanded": open ? "true" : "false",
    onClick: () => flip(view, key) }, `${open ? "▴" : "▾"} 고급 · 공통 ${manual ? numberText(file.shared) : "자동"}`);
  if (!open) return head;
  const mode = select(SHARED_ITEMS, manual ? "manual" : "auto", (value) => write((f) => { f.shared = value === "manual" ? 1 : "auto"; }, true),
    { title: SHARED_TITLE, "aria-label": "공통 세기" });
  const box = manual
    ? strengthBox(file.shared, (value) => write((f) => { f.shared = value; }), "공통 세기 (0~2)")
    : null;
  return [head, h("div", { class: "ais-row", "data-rt-shared": "" }, h("span", { class: "ais-label", title: SHARED_TITLE }, "공통"), h("span", { class: "ais-ctl" }, mode, box))];
}

function fileSlot(file, view, write, refs) {
  const face = rowFace(file.name, view.loras);
  const edit = (mutate, rerender) => write((routed) => {
    const live = routed.files.find((f) => f.name === file.name);
    if (live) mutate(live, routed);
  }, rerender);
  const strength = strengthBox(file.strength, (value) => edit((f) => { f.strength = value; }), "파일 세기 (0~2)");
  const notes = h("div", { class: "ais-rt-file-notes" });
  refs.fileNotes.set(file.name, notes);
  return h("div", { class: `ais-rt-file${file.on ? "" : " off"}`, "data-rt-file": file.name },
    h("div", { class: "ais-rt-file-head" },
      pill(file.on, () => edit((f) => { f.on = !f.on; }, true), { title: "끄면 이 파일은 안 걸림" }),
      h("span", { class: `ais-rt-file-name${face.missing ? " missing" : ""}`, title: face.title }, face.text),
      h("span", { class: "ais-label" }, "세기"), strength,
      h("button", { type: "button", class: "ais-mini", title: "빼기", "aria-label": "routed 파일 빼기",
        onClick: () => write((routed) => { routed.files = routed.files.filter((f) => f.name !== file.name); }, true) }, "✕")),
    artistRows(file, view, edit),
    fileAdvanced(file, view, edit),
    notes);
}

/** The folded 고급 head: the cap mode, and the limit when it is not the default 1. */
function capHead(cap, limit, open) {
  const label = CAP_ITEMS.find((item) => item.value === cap)?.label || CAP_ITEMS[0].label;
  const shown = cap === "auto" && limit !== 1 ? ` · 상한 ${numberText(limit)}` : "";
  return `${open ? "▴" : "▾"} 고급 · 넘치면 ${label}${shown}`;
}

/** The 0.1..2 limit box of 자동으로 줄이기; `write(value)` gets the clipped value, which the box then shows. */
function limitBox(value, write) {
  const box = numberBox(value, (number) => {
    const next = Math.max(LIMIT_MIN, round2(Math.min(MAX, Number(number))));
    box.value = String(next);
    write(next);
  }, { min: LIMIT_MIN, max: MAX, step: 0.05, width: 58, title: LIMIT_TITLE });
  return box;
}

function cardAdvanced(routed, view, write) {
  const open = view.memory.open.has(ADV_KEY);
  const head = h("button", { type: "button", class: `ais-ext-sec ais-rt-adv${routed.cap === "off" ? " lit" : ""}`, "aria-expanded": open ? "true" : "false",
    onClick: () => flip(view, ADV_KEY) }, capHead(routed.cap, routed.limit, open));
  if (!open) return head;
  const cap = select(CAP_ITEMS, routed.cap, (value) => write((r) => { r.cap = value === "off" ? "off" : "auto"; }, true), { title: CAP_TITLE, "aria-label": "넘치면" });
  const limit = routed.cap === "auto"
    ? [h("span", { class: "ais-label", title: LIMIT_TITLE }, "상한"), h("span", { "data-rt-limit": "" }, limitBox(routed.limit, (value) => {
      write((r) => { r.limit = value; }); // no redraw: the lines refresh, the head follows here
      head.textContent = capHead("auto", value, true);
    }))]
    : null;
  return [head, h("div", { class: "ais-row", "data-rt-cap": "" }, h("span", { class: "ais-label", title: CAP_TITLE }, "넘치면"), h("span", { class: "ais-ctl" }, cap, limit))];
}

function body(state, view, label) {
  const refs = { fileNotes: new Map(), notes: null, final: null };
  let writing = false;
  const refresh = () => {
    const run = runStateOf(state, view);
    const plans = routedPlan(run.routed, run.unet);
    refs.final.textContent = summaryText(plans);
    refs.notes.replaceChildren(...cardNotes(run, view));
    for (const [name, element] of refs.fileNotes) element.replaceChildren(...fileNotes(name, run, plans, view));
    if (label()) label().textContent = status(run.routed, plans);
  };
  /** `mutate(liveRouted, liveState)` into the live state; a write that does not redraw refreshes the lines in place. */
  const write = (mutate, rerender = false) => {
    writing = true;
    view.memory.routedNote = ""; // the last add's note is about that add
    try {
      view.set((s) => {
        mutate(s.routed, s);
        state = s;
      }, rerender);
    } finally {
      writing = false;
    }
    if (!rerender) refresh();
  };
  // PanelView.set calls this after an edit elsewhere that does not redraw (the prompt): the notes and the line follow.
  view.memory.routedRefresh = () => { if (!writing) refresh(); };

  const { routed } = state;
  const full = routed.files.length >= MAX_FILES;
  const add = h("button", { type: "button", class: "ais-add", disabled: full || !view.pickRouted, title: full ? `파일은 ${MAX_FILES}개까지예요` : "LoRA 창에서 routed 파일 고르기",
    onClick: () => pickFiles(view) }, "+ routed 파일 추가");
  refs.notes = h("div", { class: "ais-rt-notes" });
  refs.final = h("div", { class: "ais-rt-final" });
  const out = h("div", { class: `ais-ext-body ais-rt-body${routed.on ? "" : " ais-rt-idle"}` },
    routed.files.map((file) => fileSlot(file, view, write, refs)),
    h("div", { class: "ais-rt-foot" }, add, cardAdvanced(routed, view, write)),
    refs.notes, refs.final);
  refresh();
  return out;
}

/**
 * The card. `view`: `set(mutate, rerender)`, `family`, `memory` (extMemory(); the files' route answers live in
 * `memory.routedMeta`), `rerender()`, `loras` (file names), `fetchRouted(name)` -> Promise of the /loras/routed answer (`name`
 * = a card stem or a list entry), `pickRouted(onPick, onUnpick)` (the LoRA window on routed files, add mode) and
 * `runState()` (optional: the state a run gets; PanelView.getState). An open card leaves `memory.routedRefresh()` for edits
 * elsewhere that do not redraw.
 */
export function renderRouted(state, view) {
  const reason = routedBlock(view.family);
  const open = view.memory.open.has(CARD_KEY) && !reason;
  if (!open) view.memory.routedRefresh = null;
  refreshMetas(state, view);
  const toggle = () => {
    let live = state;
    view.set((s) => {
      s.routed.on = !s.routed.on;
      if (s.routed.on) view.memory.open.add(CARD_KEY); // what it needs is below the switch
      live = s;
    }, true);
    if (live.routed.on && !live.routed.files.length) fillCard(view, live);
  };
  const run = runStateOf(state, view);
  let node = null;
  const label = () => node?.querySelector(".ais-ext-name") ?? null;
  node = h("div", { class: "ais-node ais-ext-group ais-rt-card" },
    h("div", { class: "ais-nt" }, h("span", {}, "Routed LoRA")),
    h("div", { class: "ais-nb" }, extLine({
      key: CARD_KEY,
      label: status(run.routed, routedPlan(run.routed, run.unet)),
      on: state.routed.on,
      reason,
      open,
      toggle,
      flipOpen: () => flip(view, CARD_KEY),
      body: () => body(state, view, label),
    })));
  return node;
}
