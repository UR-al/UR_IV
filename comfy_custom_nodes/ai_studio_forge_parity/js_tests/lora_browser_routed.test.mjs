// node:test for the LoRA picker window and the Routed LoRA card (pack 1.28.0, web/ai_studio/lora_browser.js +
// lora_browser_detail.js): a routed file's detail pane has "Routed 카드에 넣기" instead of "작가 칸에 넣기" (whose board run
// trigger, e.g. @multi7, is not a trigger of the file's artists), and the window can list routed files only.
// Run: cd frontend && npm run test:pack
import assert from "node:assert/strict";
import { test } from "node:test";

import { flush, installFakeDom } from "./fake_dom.mjs";
import { openLoraBrowser } from "../web/ai_studio/lora_browser.js";

const ROUTED = "ANIMA\\routed\\multi7\\multi7_routed1210\\multi7_routed1210-000015.safetensors";
const PLAIN = "ANIMA\\LoKr\\@enaa97\\@enaa97_2.9b_lokr\\@enaa97_2.9b_lokr-000010.safetensors";
const item = (name, run, runKey, algo, trigger, epoch) => ({
  name, stem: `${run}-${String(epoch).padStart(6, "0")}`, run_key: runKey, epoch, final: false, num_epochs: 15, family: "2.9b",
  algo, model: "ANIMA", group: run, group_label: run, run, run_short: run, trigger, date: "2026-12-10", has_meta: true, downloaded: false,
});
const ITEMS = [
  item(ROUTED, "multi7_routed1210", "ANIMA/routed/multi7/multi7_routed1210", "routed-lokr", "@multi7", 15),
  item(PLAIN, "@enaa97_2.9b_lokr", "ANIMA/LoKr/@enaa97/@enaa97_2.9b_lokr", "lokr", "@enaa97", 10),
];
const PREFS = { favorites: [], recent: [], sort: "name", show_all: false, tree_open: false, close_after_add: false };

async function openWindow(opts = {}) {
  installFakeDom();
  const seen = { triggers: [], routed: [] };
  const handle = openLoraBrowser({
    mode: "add", family: "2.9b",
    onPick: () => 0,
    onTrigger: (text) => seen.triggers.push(text),
    onRouted: async (name) => { seen.routed.push(name); return opts.note ?? ""; },
    api: {
      index: async () => ({ items: ITEMS, prefs: PREFS, board_stars: {}, prompt_labels: {} }),
      detail: async () => ({ summary: { has_meta: true }, epochs: [], cover: "" }),
      thumbUrl: () => "",
      savePrefs: async () => {},
    },
    ...opts,
  });
  await flush();
  const dialog = document.body.byClass("ais-lb")[0];
  const byKey = (key) => dialog.all((el) => el.attrs["data-k"] === key)[0];
  const select = async (runKey) => {
    byKey(`m:${runKey}`).fire("click");
    await flush();
  };
  return { handle, seen, dialog, byKey, select, cards: () => dialog.byClass("ais-lb-card-main").map((card) => card.attrs["data-k"].slice(2)) };
}

test("a routed file's detail pane says Routed 카드에 넣기 and hands its list entry to onRouted; no run trigger goes in", async () => {
  const win = await openWindow();
  try {
    await win.select("ANIMA/routed/multi7/multi7_routed1210");
    assert.equal(win.byKey("trigger"), undefined); // no 작가 칸에 넣기 with @multi7
    const button = win.byKey("routed");
    assert.equal(button.textContent, "Routed 카드에 넣기");
    assert.ok(!win.dialog.byClass("ais-lb-dwrap")[0].textContent.includes("@multi7"));
    button.fire("click");
    await flush();
    assert.deepEqual(win.seen.routed, [ROUTED]);
    assert.deepEqual(win.seen.triggers, []);
    assert.equal(win.dialog.byClass("ais-lb-toast")[0].textContent, "Routed 카드에 넣음: multi7 routed1210 · e15");
  } finally {
    win.handle.close();
  }
});

test("the card's note comes back as the window's toast", async () => {
  const win = await openWindow({ note: "이미 카드에 있는 파일이에요" });
  try {
    await win.select("ANIMA/routed/multi7/multi7_routed1210");
    win.byKey("routed").fire("click");
    await flush();
    assert.equal(win.dialog.byClass("ais-lb-toast")[0].textContent, "이미 카드에 있는 파일이에요");
  } finally {
    win.handle.close();
  }
});

test("any other file keeps 작가 칸에 넣기 with its trigger", async () => {
  const win = await openWindow();
  try {
    await win.select("ANIMA/LoKr/@enaa97/@enaa97_2.9b_lokr");
    assert.equal(win.byKey("routed"), undefined);
    assert.equal(win.byKey("trigger").textContent, "작가 칸에 넣기");
    win.byKey("trigger").fire("click");
    assert.deepEqual(win.seen.triggers, ["@enaa97"]);
  } finally {
    win.handle.close();
  }
});

test("routedOnly: the window lists the routed files only and says so", async () => {
  const win = await openWindow({ routedOnly: true });
  try {
    assert.deepEqual(win.cards(), ["ANIMA/routed/multi7/multi7_routed1210"]);
    assert.match(win.dialog.byClass("ais-lb-bar")[0].children[0].textContent, /routed 만/);
  } finally {
    win.handle.close();
  }
});

test("the XYZ picker has no Routed 카드에 넣기; add and replace keep it", async () => {
  for (const mode of ["xyz", "add", "replace"]) {
    const win = await openWindow({ mode, current: mode === "replace" ? "x" : "" });
    try {
      await win.select("ANIMA/routed/multi7/multi7_routed1210");
      assert.equal(win.byKey("routed") !== undefined, mode !== "xyz", mode);
    } finally {
      win.handle.close();
    }
  }
});
