// Anima studio: the "배치 박스" card (MOSS-Image only; pack 1.34.0) in the 확장기능 group. The picture's shape with the boxes on
// it (draw, pick, move, resize, arrow keys, Delete), the picked box's fields beside it, one button a box under them.
// Pointer events stop at the picture: the ComfyUI canvas under the panel would drag the graph.
// Pure ES module: nothing runs at import (ComfyUI also loads this file as an extension).
import { extLine, flip } from "./ext_view.js";
import { jsonPart } from "./moss_layout_json_view.js";
import { BOX_KINDS, CANVASES, GRID, MAX_BOXES, MAX_COLORS, boxAt, drawnBox, effectiveBoxes, freeBox, handleAt, movedBox, resizedBox, usableBox } from "./moss_layout_plan.js";
import { h, pill, row, select } from "./studio_dom.js";
import { generationSize, inpaintByDetailer } from "./studio_logic.js";

const CARD_KEY = "moss_layout";
const BLOCKED = "불가: 배치 박스는 MOSS-Image 에서만 됨";
const KIND_LABELS = { character: "인물", object: "물체", text: "글자" };
const EXAMPLES = {
  character: "이 자리의 인물 (영어). 예: a muscular man with red hair, black shirt, arms crossed",
  object: "이 자리의 물체·배경 (영어). 예: a large window with rain outside",
  text: "글자 모양 (영어). 예: large white brush lettering",
};
const HINT = "빈 곳 드래그 새 박스 · Shift+드래그 겹쳐 그리기 · 가장자리 드래그 크기 · 방향키 이동 · Delete 지우기";
const NOTE = "프롬프트에는 장면 전체를, 박스에는 그 자리에 올 것을 적기. 숫자가 클수록 앞에 있음";
const TRIAL = "MOSS 의 실험 기능이라 자리가 어긋날 수 있고, 이 형식으로 배우지 않은 LoRA 는 그림체가 약해질 수 있음. X/Y/Z 의 [MOSS] 배치 박스 로 비교";
const MASKED_NOTE = "인페인트 '마스크만' 은 잘라 그리므로 박스 없이 프롬프트만 들어감";
const PICTURE_TITLE = "갤러리에서 고른 그림을 박스 아래에 깔아 자리를 비교 (생성에는 쓰지 않음)";
const COLOR_TITLE = "이 박스의 주된 색. 공식 형식에 있는 항목이지만 효과는 문서에 없음";
const CANVAS_LABELS = { single: "한 장면", multi_panel: "여러 칸 (만화)", collage: "콜라주" };
const SCENE_TITLE = "공식 형식의 summary.meta: 그림의 매체와 장르 (영어, 쉼표). 비우면 안 보냄";
const SCENE_COLOR = "그림 전체의 주된 색 (summary.palette)";
const STAGE = { width: 380, height: 420 };
const REACH = 9; // screen pixels around an edge that take hold of it
const STEP = 10; // an arrow key: 1 % of the picture
const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

export const mossLayoutBlock = (family) => (family === "moss" ? "" : BLOCKED);

const percent = (value) => `${Math.round((value * 100) / GRID)}`;
const place = (box) => `가로 ${percent(box.x0)}~${percent(box.x1)}% · 세로 ${percent(box.y0)}~${percent(box.y1)}%`;
const words = (box) => (box.kind === "text" && box.text ? `"${box.text}"` : box.desc) || "(설명 없음)";
const areaStyle = (box) => `left:${box.x0 / 10}%;top:${box.y0 / 10}%;width:${(box.x1 - box.x0) / 10}%;height:${(box.y1 - box.y0) / 10}%`;

function status(state, family) {
  if (!state.moss_layout.on || mossLayoutBlock(family)) return "배치 박스";
  const count = effectiveBoxes(state.moss_layout, family).length;
  return count ? `배치 박스 · ${count}개` : "배치 박스 · 설명 있는 박스 없음";
}

/** The card's own memory: the picked box, the kind a drag draws, whether the gallery's picture lies under the boxes. */
const memoryOf = (view) => (view.memory.mossLayout ||= { selected: -1, kind: BOX_KINDS[0], under: false, writeWords: false });

/** The picture with the boxes. `edit(write, rerender)` changes the live list of boxes. */
function stageOf(view, memory, live, edit) {
  const stage = h("div", { class: "ais-lay-stage", tabindex: "0", role: "group", "aria-label": "배치 박스 그림", "data-focus-key": "moss-layout-stage" });
  let drag = null;

  function draw(extra = null) {
    const { width, height } = generationSize(live());
    const scale = Math.min(STAGE.width / width, STAGE.height / height);
    const picture = memory.under ? view.picture?.() : "";
    stage.style.cssText = `width:${(width * scale).toFixed(1)}px;height:${(height * scale).toFixed(1)}px${picture ? `;background-image:url("${picture}")` : ""}`;
    const { boxes } = live().moss_layout;
    const shown = extra ? [...boxes, extra] : boxes;
    stage.replaceChildren(...shown.map((box, index) => {
      const picked = extra ? box === extra : index === memory.selected;
      return h("div", { class: `ais-lay-box ${box.kind}${picked ? " picked" : ""}${usableBox(box) || box === extra ? "" : " empty"}`, style: areaStyle(box) },
        h("b", {}, String(index + 1)), h("span", {}, box === extra ? "" : words(box)));
    }));
  }

  /** The pointer in grid units; the canvas zoom is in the rectangle's own size. */
  const locate = (event) => {
    const rect = stage.getBoundingClientRect();
    const unit = { x: GRID / (rect.width || 1), y: GRID / (rect.height || 1) };
    return { x: (event.clientX - rect.left) * unit.x, y: (event.clientY - rect.top) * unit.y, near: { x: REACH * unit.x, y: REACH * unit.y } };
  };

  stage.addEventListener("pointerdown", (event) => {
    event.stopPropagation();
    if (event.button !== 0) return;
    event.preventDefault(); // no text selection; the focus is given below
    stage.focus({ preventScroll: true });
    stage.setPointerCapture?.(event.pointerId);
    const at = locate(event);
    const { boxes } = live().moss_layout;
    const before = memory.selected;
    const handle = !event.shiftKey && boxes[before] ? handleAt(boxes[before], at, at.near) : "";
    const index = event.shiftKey ? -1 : handle ? before : boxAt(boxes, at, before);
    memory.selected = index;
    drag = { pointerId: event.pointerId, from: at, handle, index, start: boxes[index], drawn: null, picked: index !== before };
    draw();
  });
  stage.addEventListener("pointermove", (event) => {
    if (!drag || event.pointerId !== drag.pointerId) {
      const picked = live().moss_layout.boxes[memory.selected];
      const at = locate(event);
      const handle = picked ? handleAt(picked, at, at.near) : "";
      const diagonal = { nw: "nwse", se: "nwse", ne: "nesw", sw: "nesw" }[handle];
      stage.style.cursor = handle ? `${diagonal || (handle === "n" || handle === "s" ? "ns" : "ew")}-resize` : boxAt(live().moss_layout.boxes, at, memory.selected) >= 0 ? "move" : "crosshair";
      return;
    }
    event.stopPropagation();
    const at = locate(event);
    if (drag.index < 0) {
      drag.drawn = live().moss_layout.boxes.length < MAX_BOXES ? drawnBox(memory.kind, drag.from, at) : null;
      draw(drag.drawn);
      return;
    }
    const next = drag.handle ? resizedBox(drag.start, drag.handle, at) : movedBox(drag.start, at.x - drag.from.x, at.y - drag.from.y);
    edit((boxes) => { Object.assign(boxes[drag.index], { x0: next.x0, y0: next.y0, x1: next.x1, y1: next.y1 }); });
  });
  const end = (event, keep) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    event.stopPropagation();
    stage.releasePointerCapture?.(event.pointerId);
    const { drawn, picked } = drag;
    drag = null;
    if (drawn && keep) {
      memory.writeWords = true; // the new box wants its words next
      edit((boxes) => { memory.selected = boxes.push(drawn) - 1; }, true);
    } else if (picked) view.rerender(); // the fields of another box
    else draw();
  };
  stage.addEventListener("pointerup", (event) => end(event, true));
  stage.addEventListener("pointercancel", (event) => end(event, false));
  stage.addEventListener("keydown", (event) => {
    const box = live().moss_layout.boxes[memory.selected];
    if (!box) return;
    if (event.key === "Delete" || event.key === "Backspace") removePicked(memory, edit);
    else if (ARROWS[event.key]) {
      const [dx, dy] = ARROWS[event.key];
      edit((boxes) => { boxes[memory.selected] = movedBox(box, dx * STEP, dy * STEP, false); });
    } else return;
    event.preventDefault();
    event.stopPropagation();
  });
  return { stage, draw };
}

function removePicked(memory, edit) {
  const index = memory.selected;
  memory.selected = -1;
  edit((boxes) => { boxes.splice(index, 1); }, true);
}

/** Colour wells for a list of colours; `listIn(layout)` finds the live list. */
function colorWells(colors, edit, listOf, { name, add, title }) {
  const wells = colors.map((color, slot) => h("span", { class: "ais-lay-color" },
    h("input", { type: "color", value: color, "aria-label": `${name} ${slot + 1}`, onInput: (event) => edit((boxes, layout) => { listOf(layout)[slot] = event.target.value.toLowerCase(); }) }),
    h("button", { type: "button", class: "ais-mini", title: "색 빼기", "aria-label": `${name} ${slot + 1} 빼기`, onClick: () => edit((boxes, layout) => { listOf(layout).splice(slot, 1); }, true) }, "✕")));
  return [wells, colors.length < MAX_COLORS ? h("button", { type: "button", class: "ais-mini", title, onClick: () => edit((boxes, layout) => { listOf(layout).push("#ffffff"); }, true) }, add) : null];
}

/** What the whole picture is: the summary of the JSON beside the prompt. */
function sceneOf(layout, edit) {
  const items = [{ value: "", label: "구성: 안 적음" }, ...CANVASES.map((value) => ({ value, label: CANVAS_LABELS[value] }))];
  return h("div", { class: "ais-lay-line ais-lay-scene" }, h("span", { class: "ais-lay-name" }, "그림 전체"),
    select(items, layout.canvas, (value) => edit((boxes, live) => { live.canvas = value; }), { "aria-label": "그림 구성", title: "공식 형식의 summary.canvas" }),
    h("input", { type: "text", class: "ais-f ais-lay-meta", value: layout.meta, placeholder: "매체·장르. 예: poster, flat illustration", title: SCENE_TITLE, "aria-label": "매체·장르",
      "data-focus-key": "moss-layout-meta", onInput: (event) => edit((boxes, live) => { live.meta = event.target.value; }) }),
    colorWells(layout.colors, edit, (live) => live.colors, { name: "전체 색", add: "+ 전체 색", title: SCENE_COLOR }));
}

/** The picked box's fields; `refs.place` is its place's text, kept up to date by the card. */
function fieldsOf(box, index, count, view, memory, edit, refs) {
  const typed = (key) => (event) => edit((boxes) => { boxes[index][key] = event.target.value; });
  const area = (key, label, placeholder, rows) =>
    h("textarea", { class: "ais-f ais-lay-text", rows, placeholder, "aria-label": label, value: box[key], "data-focus-key": `moss-layout-${key}`, onInput: typed(key) });
  const letters = box.kind === "text" ? area("text", "그림에 쓸 글자", "그림에 쓸 글자 그대로. 줄바꿈도 됨", 2) : null;
  const description = area("desc", "박스 설명", EXAMPLES[box.kind], 4);
  view.attachText?.(description);
  const kinds = BOX_KINDS.map((kind) => pill(box.kind === kind, () => {
    memory.kind = kind;
    edit((boxes) => { boxes[index].kind = kind; }, true);
  }, { on: KIND_LABELS[kind], off: KIND_LABELS[kind], focusKey: `moss-layout-kind-${kind}` }));
  const colors = colorWells(box.colors, edit, (live) => live.boxes[index].colors, { name: "색", add: "+ 색", title: COLOR_TITLE });
  const swap = (by, label, title) => h("button", { type: "button", class: "ais-mini", title, disabled: index + by < 0 || index + by >= count,
    onClick: () => edit((boxes) => {
      [boxes[index], boxes[index + by]] = [boxes[index + by], boxes[index]];
      memory.selected = index + by;
    }, true) }, label);
  refs.place = h("span", { class: "ais-lay-place" }, place(box));
  if (memory.writeWords) queueMicrotask(() => { if (description.isConnected) (letters || description).focus({ preventScroll: true }); });
  memory.writeWords = false;
  return h("div", { class: "ais-lay-fields" },
    row(`${index + 1}번 박스`, kinds),
    letters, description,
    h("div", { class: "ais-lay-line", title: COLOR_TITLE }, h("span", { class: "ais-lay-name" }, "색"), colors, refs.place),
    h("div", { class: "ais-lay-line" }, swap(-1, "뒤로", "한 칸 뒤로 보내기"), swap(1, "앞으로", "한 칸 앞으로 꺼내기"),
      h("span", { class: "ais-lay-gap" }),
      h("button", { type: "button", class: "ais-mini", title: "이 박스 지우기 (Delete)", onClick: () => removePicked(memory, edit) }, "박스 지우기")));
}

/** A long list starts at its top after a redraw: the picked box's line is scrolled into it. */
function showItem(list, item) {
  if (!item?.isConnected) return;
  const top = item.offsetTop - list.offsetTop;
  if (top + item.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = top + item.offsetHeight - list.clientHeight;
}

function body(state, view, label) {
  const memory = memoryOf(view);
  let latest = state;
  let writing = false;
  const refs = { place: null, list: [] };
  const live = () => latest;
  let picture = null;
  let json = null;

  const refresh = () => {
    picture.draw();
    const { boxes } = latest.moss_layout;
    if (refs.place && boxes[memory.selected]) refs.place.textContent = place(boxes[memory.selected]);
    refs.list.forEach(([button, index]) => { if (boxes[index]) button.querySelector("span").textContent = words(boxes[index]); });
    if (label()) label().textContent = status(latest, view.family);
    json?.refresh();
  };
  const edit = (write, rerender = false) => {
    writing = true;
    try {
      view.set((s) => { write(s.moss_layout.boxes, s.moss_layout); latest = s; }, rerender);
    } finally {
      writing = false;
    }
    if (!rerender) refresh();
  };
  // PanelView.set calls this after an edit elsewhere that does not redraw: the picture takes the new size's shape.
  view.memory.mossLayoutRefresh = () => { if (!writing) refresh(); };

  const { boxes } = state.moss_layout;
  if (memory.selected >= boxes.length) memory.selected = -1; // another state was loaded
  picture = stageOf(view, memory, live, edit);
  const picked = boxes[memory.selected];
  const add = (kind) => h("button", { type: "button", class: "ais-mini", disabled: boxes.length >= MAX_BOXES, onClick: () => {
    memory.kind = kind;
    memory.writeWords = true;
    edit((list) => { memory.selected = list.push(freeBox(kind, list)) - 1; }, true);
  } }, `+ ${KIND_LABELS[kind]}`);
  const under = h("button", { type: "button", class: "ais-mini", title: PICTURE_TITLE, "aria-pressed": memory.under ? "true" : "false", onClick: () => {
    memory.under = !memory.under && Boolean(view.picture?.());
    view.rerender();
  } }, memory.under ? "결과 빼기" : "결과 깔기");
  const items = boxes.map((box, index) => {
    const button = h("button", { type: "button", class: `ais-lay-item ${box.kind}${index === memory.selected ? " picked" : ""}${usableBox(box) ? "" : " empty"}`,
      title: usableBox(box) ? undefined : "설명(글자 박스는 글자)이 없어 빼고 생성함", onClick: () => { memory.selected = index; view.rerender(); } },
    h("b", {}, String(index + 1)), h("span", {}, words(box)));
    refs.list.push([button, index]);
    return button;
  });
  const list = items.length ? h("div", { class: "ais-lay-list" }, items) : null;
  if (picked) queueMicrotask(() => { showItem(list, items[memory.selected]); });
  json = jsonPart(live, { set: (write, rerender) => view.set((s) => { write(s); latest = s; }, rerender), rerender: view.rerender }, memory);
  const masked = inpaintByDetailer(state) && state.i2i.inpaint_area === "masked";
  const out = h("div", { class: `ais-ext-body ais-lay-body${state.moss_layout.on ? "" : " ais-lay-idle"}` },
    h("div", { class: "ais-lay-grid" },
      h("div", { class: "ais-lay-left" }, picture.stage),
      h("div", { class: "ais-lay-right" },
        h("div", { class: "ais-lay-line" }, BOX_KINDS.map(add), h("span", { class: "ais-lay-gap" }), under),
        list,
        picked ? fieldsOf(picked, memory.selected, boxes.length, view, memory, edit, refs)
          : h("div", { class: "ais-note" }, boxes.length ? "고칠 박스를 누르기" : "왼쪽 그림에 드래그하거나 위 단추로 박스를 만들기"),
        h("div", { class: "ais-note" }, NOTE), h("div", { class: "ais-note" }, TRIAL),
        masked ? h("div", { class: "ais-note ais-lay-warn" }, MASKED_NOTE) : null)),
    h("div", { class: "ais-lay-hint" }, HINT),
    sceneOf(state.moss_layout, edit), json.node);
  picture.draw();
  return out;
}

/**
 * The card. `view`: `set(mutate, rerender)`, `family`, `memory` (extMemory(); what is picked is in `memory.mossLayout`),
 * `rerender()`, optional `attachText(box)` (tag autocomplete) and `picture()` (URL of the gallery's picked image, or "").
 * An open card leaves `memory.mossLayoutRefresh()` for edits elsewhere that do not redraw.
 */
export function renderMossLayout(state, view) {
  const reason = mossLayoutBlock(view.family);
  const open = view.memory.open.has(CARD_KEY) && !reason;
  if (!open) view.memory.mossLayoutRefresh = null;
  let node = null;
  const label = () => node?.querySelector(".ais-ext-name") ?? null;
  node = h("div", { class: "ais-node ais-ext-group ais-lay-card" },
    h("div", { class: "ais-nt" }, h("span", {}, "배치 박스 (MOSS)")),
    h("div", { class: "ais-nb" }, extLine({
      key: CARD_KEY,
      label: status(state, view.family),
      on: state.moss_layout.on,
      reason,
      open,
      toggle: () => view.set((s) => {
        s.moss_layout.on = !s.moss_layout.on;
        if (s.moss_layout.on) view.memory.open.add(CARD_KEY); // what it needs is below the switch
      }, true),
      flipOpen: () => flip(view, CARD_KEY),
      body: () => body(state, view, label),
    })));
  return node;
}
