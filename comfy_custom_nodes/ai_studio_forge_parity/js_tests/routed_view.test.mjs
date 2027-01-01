// node:test for the "Routed LoRA" card (web/ai_studio/routed_view.js, pack 1.28.0) and its place in the panel, with the shared
// fake document. The numbers are routed_plan.js's (pinned to Python by the golden cases); this file checks what the card
// draws and writes. Run: cd frontend && npm run test:pack
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

import { flush, installFakeDom } from "./fake_dom.mjs";
import { extMemory } from "../web/ai_studio/ext_view.js";
import { PanelView } from "../web/ai_studio/panel_view.js";
import { INCLUDED_NOTE, NOT_ROUTED_NOTE, SAME_FILE_NOTE, SIBLING_NOTE, addRoutedFile, parentNote } from "../web/ai_studio/routed_plan.js";
import { MISSING_NOTE, addRoutedPick, renderRouted, routedBlock } from "../web/ai_studio/routed_view.js";
import { effectivePrompt, withDefaults } from "../web/ai_studio/studio_logic.js";

beforeEach(() => installFakeDom());

const TRIGGERS7 = ["@enaa97", "@taesol9743", "@oro9", "@na-eun (ejdbvaaqup08jfy)", "@uyouu19", "@uramorimorimori", "@mimummom"];
const LABELS7 = ["ena", "taesol", "oro9", "naeun", "illus", "fructua", "mimu"];
const DIR = "ANIMA/routed/multi7/";
// /loras/routed answers by file stem (the card's names), as the panel's fetchRouted hands them back
const MULTI7 = { name: `${DIR}multi7-000015.safetensors`, run: "multi7", triggers: TRIGGERS7, labels: LABELS7, axis: "artist", strip_trigger: true, separator: ", ", num_experts: 7, parents: [] };
const MULTI7_12 = { ...MULTI7, name: `${DIR}multi7-000012.safetensors` };
const CHILD = { ...MULTI7, name: "ANIMA/routed/bj/multi7_bjunbae-000010.safetensors", run: "multi7_bjunbae", triggers: [...TRIGGERS7, "@bjunbae"], labels: [...LABELS7, "bj"], num_experts: 8, parents: ["multi7"] };
const BJ = { ...MULTI7, name: "ANIMA/routed/bj/bj-000010.safetensors", run: "bj", triggers: ["@bjunbae"], labels: ["bj"], num_experts: 1 };
const METAS = { "multi7-000015": MULTI7, "multi7-000012": MULTI7_12, "multi7_bjunbae-000010": CHILD, "bj-000010": BJ };
const LIST = [...Object.values(METAS).map((meta) => meta.name), "style_a.safetensors"];

/** A card slot as the card keeps it (addRoutedFile of the route answer), with `extra` on top. */
const slot = (stem, extra = {}) => ({ ...addRoutedFile(undefined, stem, METAS[stem]).routed.files[0], ...extra });

/**
 * The card alone: `set` mutates one state and records each call's rerender flag; `fetchRouted` answers from `metas` (an
 * Error is thrown, a missing name throws the route's 404 text); `pickRouted` keeps the window's callbacks in `picker`.
 */
function cardView({ state = {}, loras = LIST, family = "anima", metas = METAS, ...extra } = {}) {
  const s = withDefaults({ prompt: "1girl", unet: "anima-2.9b.safetensors", ...state });
  const sets = [];
  const fetched = [];
  const picker = {};
  const memory = extMemory();
  const view = {
    set: (mutate, rerender) => { mutate(s); sets.push(Boolean(rerender)); },
    family, memory, rerender: () => {}, loras,
    fetchRouted: async (name) => {
      fetched.push(name);
      const meta = metas[name];
      if (meta instanceof Error) throw meta;
      if (!meta) throw new Error("unknown LoRA");
      return structuredClone(meta);
    },
    pickRouted: (onPick, onUnpick) => Object.assign(picker, { onPick, onUnpick }),
    ...extra,
  };
  return { s, sets, view, memory, fetched, picker, draw: () => renderRouted(s, view) };
}

const openCard = (state = {}, extra = {}) => {
  const made = cardView({ state: { ...state, routed: { on: true, ...state.routed } }, ...extra });
  made.memory.open.add("routed");
  return { ...made, card: made.draw() };
};
const fileSlot = (card, name) => card.querySelector(`[data-rt-file="${name}"]`);
const artist = (card, name, trigger) => fileSlot(card, name).all((el) => el.attrs["data-trigger"] === trigger)[0];
const numberIn = (el) => el.byTag("input").find((input) => input.getAttribute("type") === "number");
const typeInto = (box, value) => {
  box.value = String(value);
  box.fire("change", { target: box });
};
const byText = (root, tag, text) => root.byTag(tag).find((element) => element.textContent === text);
const notes = (card) => card.byClass("ais-rt-note").map((el) => el.textContent);

// ---------------------------------------------------------------------------------------------- switch, fill

test("the switch turns the card on and opens it; an empty card fills from the routed LoRA rows (rows stay)", async () => {
  const loras = [
    { on: true, name: "multi7-000015", strength: 0.8 },
    { on: true, name: "style_a", strength: 1 },
    { on: true, name: "bj-000010", strength: 0 }, // R5: stays a LoRA row
  ];
  const { s, memory, draw, fetched } = cardView({ state: { loras }, metas: { ...METAS, style_a: new Error("not a routed LoRA") } });
  const card = draw();
  assert.ok(card.querySelector("[data-ext=routed]"));
  assert.equal(card.querySelector(".ais-rt-body"), null); // closed
  card.byClass("ais-pill")[0].fire("click");
  assert.equal(s.routed.on, true);
  assert.ok(memory.open.has("routed"));
  await flush();
  assert.deepEqual(fetched.sort(), ["multi7-000015", "style_a"]);
  assert.deepEqual(s.routed.files.map((f) => [f.name, f.strength, f.artists, f.on]), [["multi7-000015", 0.8, {}, true]]);
  assert.deepEqual(s.loras.map((row) => row.name), ["multi7-000015", "style_a", "bj-000010"]);
  // off and on again: a card that has files is not filled again
  s.loras.push({ on: true, name: "multi7_bjunbae-000010", strength: 1 });
  draw().byClass("ais-pill")[0].fire("click");
  draw().byClass("ais-pill")[0].fire("click");
  await flush();
  assert.deepEqual(s.routed.files.map((f) => f.name), ["multi7-000015"]);
});

// ---------------------------------------------------------------------------------------------- the open card

test("the open card has a slot per file (switch, name with epoch, strength, ✕) with its artists, and + routed 파일 추가", () => {
  const { card } = openCard({ routed: { files: [slot("multi7-000015", { artists: { "@enaa97": 1 } }), slot("bj-000010")] } });
  const one = fileSlot(card, "multi7-000015");
  assert.ok(one.querySelector(".ais-rt-file-name").textContent.includes("e15"));
  assert.equal(numberIn(one.querySelector(".ais-rt-file-head")).value, "1");
  assert.ok(byText(one, "button", "✕"));
  assert.deepEqual(one.querySelectorAll("[data-trigger]").map((row) => row.getAttribute("data-trigger")), TRIGGERS7);
  const ena = artist(card, "multi7-000015", "@enaa97");
  assert.equal(ena.querySelector(".ais-rt-artist-label").textContent, "ena");
  assert.equal(ena.querySelector(".ais-rt-trigger").textContent, "@enaa97");
  assert.ok(ena.byClass("ais-pill")[0].classList.contains("on"));
  assert.ok(artist(card, "multi7-000015", "@oro9").byClass("ais-pill")[0].classList.contains("off"));
  assert.ok(byText(card, "button", "+ routed 파일 추가"));
});

test("an artist's switch and strength write the slot's artists by trigger; strengths clip to 0..2", () => {
  const { s, card, draw } = openCard({ routed: { files: [slot("multi7-000015")] } });
  artist(card, "multi7-000015", "@oro9").byClass("ais-pill")[0].fire("click");
  assert.deepEqual(s.routed.files[0].artists, { "@oro9": 1 });
  let fresh = draw();
  typeInto(numberIn(artist(fresh, "multi7-000015", "@oro9")), 0.5);
  assert.deepEqual(s.routed.files[0].artists, { "@oro9": 0.5 });
  typeInto(numberIn(artist(fresh, "multi7-000015", "@enaa97")), 5); // an off artist's box switches it on, clipped
  assert.deepEqual(s.routed.files[0].artists, { "@oro9": 0.5, "@enaa97": 2 });
  fresh = draw();
  typeInto(numberIn(artist(fresh, "multi7-000015", "@enaa97")), 0); // 0 = off
  assert.deepEqual(s.routed.files[0].artists, { "@oro9": 0.5 });
  draw();
  artist(draw(), "multi7-000015", "@oro9").byClass("ais-pill")[0].fire("click");
  assert.deepEqual(s.routed.files[0].artists, {});
});

test("a file's switch, strength (0..2) and ✕", () => {
  const { s, card, draw } = openCard({ routed: { files: [slot("multi7-000015"), slot("bj-000010")] } });
  const head = fileSlot(card, "bj-000010").querySelector(".ais-rt-file-head");
  typeInto(numberIn(head), -1);
  assert.equal(s.routed.files[1].strength, 0);
  typeInto(numberIn(head), 3);
  assert.equal(s.routed.files[1].strength, 2);
  assert.equal(numberIn(head).value, "2"); // the box shows what was written
  head.byClass("ais-pill")[0].fire("click");
  assert.equal(s.routed.files[1].on, false);
  byText(fileSlot(draw(), "multi7-000015"), "button", "✕").fire("click");
  assert.deepEqual(s.routed.files.map((f) => f.name), ["bj-000010"]);
});

test("a file's folded 고급 sets its shared strength: 자동, or 수동 with a value", () => {
  const { s, memory, draw } = openCard({ routed: { files: [slot("multi7-000015")] } });
  let card = draw();
  assert.equal(fileSlot(card, "multi7-000015").querySelector("[data-rt-shared]"), null);
  const head = fileSlot(card, "multi7-000015").querySelector(".ais-rt-file-adv");
  assert.match(head.textContent, /공통 자동/);
  head.fire("click");
  assert.ok(memory.open.has("routed/file/multi7-000015"));
  card = draw();
  const pick = fileSlot(card, "multi7-000015").querySelector("[data-rt-shared]").byTag("select")[0];
  pick.value = "manual";
  pick.fire("change", { target: pick });
  assert.equal(s.routed.files[0].shared, 1);
  card = draw();
  typeInto(numberIn(fileSlot(card, "multi7-000015").querySelector("[data-rt-shared]")), 0.4);
  assert.equal(s.routed.files[0].shared, 0.4);
  assert.match(fileSlot(draw(), "multi7-000015").querySelector(".ais-rt-file-adv").textContent, /공통 0.4/);
  const again = fileSlot(draw(), "multi7-000015").querySelector("[data-rt-shared]").byTag("select")[0];
  again.value = "auto";
  again.fire("change", { target: again });
  assert.equal(s.routed.files[0].shared, "auto");
});

test("the card's folded 고급: 넘치면 자동으로 줄이기 or 쓴 그대로", () => {
  const { s, memory, draw } = openCard({ routed: { files: [slot("multi7-000015")] } });
  let card = draw();
  const head = card.querySelector(".ais-rt-adv");
  assert.match(head.textContent, /넘치면 자동으로 줄이기/);
  head.fire("click");
  assert.ok(memory.open.has("routed/adv"));
  card = draw();
  const pick = card.querySelector("[data-rt-cap]").byTag("select")[0];
  pick.value = "off";
  pick.fire("change", { target: pick });
  assert.equal(s.routed.cap, "off");
  assert.match(draw().querySelector(".ais-rt-adv").textContent, /쓴 그대로/);
});

test("the card's 고급: 상한 sets the auto cap (0.1..2, both in a file and across files); 쓴 그대로 hides it", () => {
  const files = [slot("multi7-000015", { artists: { "@enaa97": 1, "@oro9": 1 } })];
  const { s, memory, draw } = openCard({ routed: { files } });
  memory.open.add("routed/adv");
  let card = draw();
  const final = () => card.querySelector(".ais-rt-final").textContent;
  assert.equal(final(), "실제 적용: multi7-000015: ena 0.707, oro9 0.707, shared 1");
  const box = () => numberIn(card.querySelector("[data-rt-limit]"));
  assert.equal(box().value, "1");
  typeInto(box(), 1.5); // no redraw: the line and the head follow in place
  assert.equal(s.routed.limit, 1.5);
  assert.equal(final(), "실제 적용: multi7-000015: ena 1, oro9 1, shared 1");
  assert.match(card.querySelector(".ais-rt-adv").textContent, /자동으로 줄이기 · 상한 1.5/);
  typeInto(box(), 5);
  assert.equal(s.routed.limit, 2);
  assert.equal(box().value, "2");
  typeInto(box(), 0);
  assert.equal(s.routed.limit, 0.1);
  const pick = card.querySelector("[data-rt-cap]").byTag("select")[0];
  pick.value = "off";
  pick.fire("change", { target: pick });
  card = draw();
  assert.equal(card.querySelector("[data-rt-limit]"), null);
  assert.doesNotMatch(card.querySelector(".ais-rt-adv").textContent, /상한/);
});

// ---------------------------------------------------------------------------------------------- the lines under it

test("실제 적용 is routedSummary of what a run applies, and follows a strength typed in place", () => {
  const files = [slot("multi7-000015", { artists: { "@enaa97": 1, "@oro9": 0.5 } })];
  const { card } = openCard({ routed: { files } });
  const line = () => card.querySelector(".ais-rt-final").textContent;
  assert.equal(line(), "실제 적용: multi7-000015: ena 0.894, oro9 0.447, shared 1");
  typeInto(numberIn(artist(card, "multi7-000015", "@oro9")), 0.25); // no redraw: the line follows in place
  assert.equal(line(), "실제 적용: multi7-000015: ena 0.97, oro9 0.243, shared 1");
  assert.equal(openCard({ routed: { files: [] } }).card.querySelector(".ais-rt-final").textContent, "실제 적용: 없음");
});

test("a note when the prompt has a trigger the card decides instead (a whole comma token, a strip_trigger file)", () => {
  const files = [slot("multi7-000015", { artists: { "@enaa97": 1 } })];
  const ignored = (state) => openCard({ routed: { files }, ...state }).card.querySelector("[data-rt-ignored]")?.textContent ?? "";
  assert.equal(ignored({ prompt: "@enaa97, 1girl" }), "프롬프트에 쓴 @enaa97 트리거는 카드가 대신 정해서 무시돼요");
  assert.equal(ignored({ prompt: "1girl, (@enaa97:1.2)" }), ""); // not a whole token
  assert.equal(ignored({ prompt: "@oro9, 1girl", prompt_artist: "@enaa97" }), "프롬프트에 쓴 @enaa97, @oro9 트리거는 카드가 대신 정해서 무시돼요");
  const packed = [slot("multi7-000015", { artists: { "@enaa97": 1 }, meta: { ...slot("multi7-000015").meta, strip_trigger: false } })];
  assert.equal(openCard({ routed: { files: packed }, prompt: "@enaa97, 1girl" }).card.querySelector("[data-rt-ignored]"), null);
  const off = [slot("multi7-000015", { on: false })];
  assert.equal(openCard({ routed: { files: off }, prompt: "@enaa97, 1girl" }).card.querySelector("[data-rt-ignored]"), null);
});

test("a file's notes: the approximation of a second sibling, a parent already included, a file that is gone", () => {
  const sibling = { ...CHILD, name: "ANIMA/routed/bj/multi7_other-000010.safetensors", run: "multi7_other" };
  const metas = { ...METAS, "multi7_other-000010": sibling };
  const two = addRoutedFile(addRoutedFile(undefined, "multi7_bjunbae-000010", CHILD).routed, "multi7_other-000010", sibling).routed.files
    .map((f) => ({ ...f, artists: { "@bjunbae": 1 } }));
  let card = openCard({ routed: { files: two } }, { metas, loras: [...LIST, sibling.name] }).card;
  assert.deepEqual(notes(fileSlot(card, "multi7_other-000010")), [SIBLING_NOTE]);
  assert.deepEqual(notes(fileSlot(card, "multi7_bjunbae-000010")), []);
  // an older state with the parent and its append file both in: the parent is part of the child
  card = openCard({ routed: { files: [slot("multi7-000015"), slot("multi7_bjunbae-000010")] } }).card;
  assert.deepEqual(notes(fileSlot(card, "multi7-000015")), [INCLUDED_NOTE]);
  // a file this ComfyUI's list does not have
  card = openCard({ routed: { files: [slot("multi7-000015"), slot("bj-000010")] } }, { loras: [MULTI7.name] }).card;
  assert.deepEqual(notes(fileSlot(card, "bj-000010")), [MISSING_NOTE]);
  assert.ok(fileSlot(card, "bj-000010").querySelector(".ais-rt-file-name").textContent.includes("(없음)"));
});

// ---------------------------------------------------------------------------------------------- adding, the route's meta

test("+ routed 파일 추가 opens the window on routed files; a pick goes in through its meta, switched on; its ✕ in the tray takes it out", async () => {
  const { s, card, picker, fetched, draw } = openCard({ routed: { files: [slot("multi7-000015", { on: false })] } });
  byText(card, "button", "+ routed 파일 추가").fire("click");
  assert.equal(typeof picker.onPick, "function");
  assert.equal(picker.onPick({ name: "bj-000010", strength: 1 }), 0);
  await flush();
  assert.ok(fetched.includes("bj-000010"));
  assert.deepEqual(s.routed.files.map((f) => [f.name, f.on]), [["multi7-000015", false], ["bj-000010", true]]);
  // the same file again: the card's note, and its slot switched on (12-12 ruling R6)
  s.routed.files[1].on = false;
  picker.onPick({ name: "bj-000010", strength: 1 });
  await flush();
  assert.equal(s.routed.files[1].on, true);
  assert.ok(notes(draw()).includes(SAME_FILE_NOTE));
  assert.equal(picker.onUnpick(0), true);
  assert.deepEqual(s.routed.files.map((f) => f.name), ["multi7-000015"]);
  // a file the route refuses: the card is as it was, with the note
  picker.onPick({ name: "style_a", strength: 1 });
  await flush();
  assert.deepEqual(s.routed.files.map((f) => f.name), ["multi7-000015"]);
  assert.ok(notes(draw()).includes(MISSING_NOTE));
});

test("a picked stem with a dot in it (2.9b) stays whole: the slot is the list file's, with no 파일이 없어요", async () => {
  const dotted = { ...MULTI7, name: `${DIR}multi7_2.9b_routedlokr-000010.safetensors`, run: "multi7_2.9b_routedlokr" };
  const metas = { ...METAS, "multi7_2.9b_routedlokr-000010": dotted };
  const { s, card, picker, draw } = openCard({}, { metas, loras: [...LIST, dotted.name] });
  byText(card, "button", "+ routed 파일 추가").fire("click");
  picker.onPick({ name: "multi7_2.9b_routedlokr-000010", strength: 1 }); // the LoRA window hands the stem
  await flush();
  assert.deepEqual(s.routed.files.map((f) => f.name), ["multi7_2.9b_routedlokr-000010"]);
  assert.ok(!notes(draw()).includes(MISSING_NOTE));
  // a list entry (Routed 카드에 넣기) drops only its LoRA extension
  const other = openCard({}, { metas: { ...metas, [dotted.name]: dotted }, loras: [...LIST, dotted.name] }); // the panel asks with the entry
  await addRoutedPick(other.view, dotted.name);
  assert.deepEqual(other.s.routed.files.map((f) => f.name), ["multi7_2.9b_routedlokr-000010"]);
});

test("adding an append file merges its parent's slot and says so", async () => {
  const { s, card, picker, draw } = openCard({ routed: { files: [slot("multi7-000015", { artists: { "@enaa97": 0.5 } })] } });
  byText(card, "button", "+ routed 파일 추가").fire("click");
  picker.onPick({ name: "multi7_bjunbae-000010", strength: 1 });
  await flush();
  assert.deepEqual(s.routed.files.map((f) => [f.name, f.artists]), [["multi7_bjunbae-000010", { "@enaa97": 0.5 }]]);
  assert.ok(notes(draw()).includes(parentNote(["multi7"])));
});

test("drawing a card fetches each file's meta once a panel session and moves the artists to the file's triggers (Review Focus 1)", async () => {
  const old = slot("multi7-000015", { artists: { "@oro9": 0.5, "@mimummom": 1 } });
  // retrained: the order changed and @mimummom is gone
  const fresh = { ...MULTI7, triggers: ["@oro9", "@enaa97"], labels: ["oro9", "ena"] };
  const { s, draw, fetched } = openCard({ routed: { files: [old] } }, { metas: { "multi7-000015": fresh } });
  await flush();
  assert.deepEqual(s.routed.files[0].meta.triggers, ["@oro9", "@enaa97"]);
  assert.deepEqual(s.routed.files[0].artists, { "@oro9": 0.5 });
  draw();
  draw();
  await flush();
  assert.deepEqual(fetched, ["multi7-000015"]);
  assert.equal(draw().querySelector(".ais-rt-final").textContent, "실제 적용: multi7-000015: oro9 0.5, shared 0.5");
});

test("a file the route does not know or refuses gets its note; nothing is fetched while the list is not read", async () => {
  const files = [slot("multi7-000015"), slot("bj-000010")];
  const refused = openCard({ routed: { files } }, { metas: { "multi7-000015": MULTI7, "bj-000010": new Error("not a routed LoRA") } });
  await flush();
  assert.deepEqual(notes(fileSlot(refused.draw(), "bj-000010")), [NOT_ROUTED_NOTE]);
  const gone = openCard({ routed: { files } }, { metas: { "multi7-000015": MULTI7 } });
  await flush();
  assert.deepEqual(notes(fileSlot(gone.draw(), "bj-000010")), [MISSING_NOTE]);
  const unread = openCard({ routed: { files } }, { loras: [] });
  await flush();
  assert.deepEqual(unread.fetched, []);
});

test("MOSS and Krea2 cannot run the card: the switch is greyed with the reason", () => {
  assert.equal(routedBlock("anima"), "");
  for (const family of ["moss", "krea2"]) {
    const { draw, s } = cardView({ family });
    const button = draw().byClass("ais-pill")[0];
    assert.equal(button.getAttribute("aria-disabled"), "true");
    assert.equal(button.getAttribute("title"), routedBlock(family));
    assert.ok(routedBlock(family).startsWith("불가"));
    button.fire("click");
    assert.equal(s.routed.on, false);
  }
});

// -------------------------------------------------------------------------------------------- 패널에서

function panelView(state = {}, loras = LIST, extra = {}) {
  const asked = [];
  const ctx = {
    choices: async (kind) => ({ items: kind === "loras" ? loras : [] }),
    engineRoom: { collapsed: () => true, toggle() {} },
    i2i: { get: () => "", set() {}, url: () => "", upload: async () => ({}), maskEditor() {} },
    hasRole: () => true,
    fetchChoices: async () => ({}),
    loraRouted: async (entry) => {
      asked.push(entry);
      const meta = Object.values(METAS).find((item) => item.name === entry);
      if (!meta) throw new Error("unknown LoRA");
      return structuredClone(meta);
    },
    ...extra,
  };
  const view = new PanelView({ value: JSON.stringify(state) }, ctx);
  return { view, asked };
}

test("the panel shows the Routed LoRA card right after the camera card, inside the 확장기능 group", () => {
  const { view } = panelView({ unet: "anima-2.9b.safetensors" });
  const root = view.element.byClass("ais-ext-root")[0];
  const cards = root.byClass("ais-stack")[0].children.map((child) => child.querySelector?.("[data-ext]")?.getAttribute("data-ext"));
  assert.deepEqual(cards.slice(0, 3), ["reference", "camera", "routed"]);
});

test("getState runs the card off on MOSS, and runs off only the file the list lacks (Review Focus 3)", async () => {
  const routed = { on: true, cap: "auto", files: [slot("multi7-000015"), slot("bj-000010")] };
  assert.equal(panelView({ unet: "moss_image.safetensors", routed }).view.getState().routed.on, false);
  const { view } = panelView({ unet: "anima-2.9b.safetensors", routed }, [MULTI7.name]);
  await flush();
  const run = view.getState();
  assert.deepEqual([run.routed.on, ...run.routed.files.map((f) => f.on)], [true, true, false]);
  assert.ok(effectivePrompt(run).includes("<lora:multi7-000015:1:rc=1"));
  assert.ok(!effectivePrompt(run).includes("<lora:bj-000010"));
  assert.equal(view.state.routed.files[1].on, true); // the card keeps the user's switch
});

test("Routed 카드에 넣기 (a list entry with folders): the card keeps the stem, the card and the slot go on, the run's LoRA rows leave", async () => {
  const state = { unet: "anima-2.9b.safetensors", prompt: "1girl", loras: [{ on: true, name: "multi7-000012", strength: 1 }] };
  const { view, asked } = panelView(state);
  await flush();
  assert.equal(await view.addRouted(MULTI7.name), "");
  assert.deepEqual(asked, [MULTI7.name]);
  assert.deepEqual([view.state.routed.on, view.state.routed.files.map((f) => [f.name, f.on])], [true, [["multi7-000015", true]]]);
  const prompt = effectivePrompt(view.getState());
  assert.equal(prompt, "1girl <lora:multi7-000015:1:rc=1:sh=1:mf=1>");
  assert.deepEqual(view.state.loras.map((row) => row.name), ["multi7-000012"]); // the row stays
  // the same file again while its slot is off: switched on again (R6)
  view.set((s) => { s.routed.files[0].on = false; s.routed.on = false; });
  assert.equal(await view.addRouted(MULTI7.name), SAME_FILE_NOTE);
  assert.deepEqual([view.state.routed.on, view.state.routed.files[0].on], [true, true]);
  assert.equal(asked.length, 1); // the meta was read once
});

test("the card's file fetch goes to the route by the list entry of the card's stem", async () => {
  const routed = { on: true, cap: "auto", files: [slot("bj-000010")] };
  const { view, asked } = panelView({ unet: "anima-2.9b.safetensors", routed });
  await flush();
  await flush();
  assert.deepEqual(asked, [BJ.name]);
  assert.equal(view.getState().routed.files[0].on, true);
});

test("+ routed 파일 추가 in the panel opens the LoRA window in add mode on routed files, without its strength controls", async () => {
  const opened = [];
  const { view } = panelView({ unet: "anima-2.9b.safetensors", routed: { on: true, files: [] } }, LIST, { loraBrowser: (opts) => opened.push(opts) });
  await flush();
  view.extMemory.open.add("routed");
  view.render();
  byText(view.element.querySelector("[data-ext=routed]"), "button", "+ routed 파일 추가").fire("click");
  assert.equal(opened.length, 1);
  assert.deepEqual([opened[0].mode, opened[0].routedOnly, opened[0].strength], ["add", true, null]);
  opened[0].onPick({ name: "bj-000010", strength: 1 });
  await flush();
  assert.deepEqual(view.state.routed.files.map((f) => f.name), ["bj-000010"]);
});

test("the trigger note follows the prompt typed elsewhere in the panel without a redraw", async () => {
  const routed = { on: true, cap: "auto", files: [slot("multi7-000015", { artists: { "@enaa97": 1 } })] };
  const { view } = panelView({ unet: "anima-2.9b.safetensors", prompt: "1girl", routed });
  await flush();
  view.extMemory.open.add("routed");
  view.render();
  const card = () => view.element.querySelector("[data-ext=routed]");
  const before = card();
  assert.equal(before.querySelector("[data-rt-ignored]"), null);
  view.set((s) => { s.prompt = "@enaa97, 1girl"; });
  assert.equal(card(), before);
  assert.equal(card().querySelector("[data-rt-ignored]").textContent, "프롬프트에 쓴 @enaa97 트리거는 카드가 대신 정해서 무시돼요");
});

test("a picked file newer than the panel's list: the list is read again, then the route is asked by its entry", async () => {
  let fresh = 0;
  const opened = [];
  const older = LIST.filter((name) => name !== BJ.name);
  const { view, asked } = panelView({ unet: "anima-2.9b.safetensors", routed: { on: true, files: [] } }, LIST, {
    choices: async (kind, again) => {
      if (kind !== "loras") return { items: [] };
      if (again) fresh += 1;
      return { items: again ? LIST : older };
    },
    loraBrowser: (opts) => opened.push(opts),
  });
  await flush();
  view.extMemory.open.add("routed");
  view.render();
  byText(view.element.querySelector("[data-ext=routed]"), "button", "+ routed 파일 추가").fire("click");
  opened[0].onPick({ name: "bj-000010", strength: 1 });
  await flush();
  await flush();
  assert.equal(fresh, 1);
  assert.deepEqual(asked, [BJ.name]);
  assert.deepEqual(view.getState().routed.files.map((f) => [f.name, f.on]), [["bj-000010", true]]);
});

test("adding a file again forgets its remembered failure: the route is asked again (missing, then not routed, then fine)", async () => {
  const metas = { "multi7-000015": MULTI7 };
  const { s, view, fetched } = cardView({ state: { routed: { on: true } }, metas });
  assert.equal(await addRoutedPick(view, "bj-000010"), MISSING_NOTE);
  metas["bj-000010"] = new Error("not a routed LoRA");
  assert.equal(await addRoutedPick(view, "bj-000010"), NOT_ROUTED_NOTE);
  metas["bj-000010"] = BJ;
  assert.equal(await addRoutedPick(view, "bj-000010"), "");
  assert.deepEqual(fetched, ["bj-000010", "bj-000010", "bj-000010"]);
  assert.deepEqual(s.routed.files.map((f) => [f.name, f.on]), [["bj-000010", true]]);
});
