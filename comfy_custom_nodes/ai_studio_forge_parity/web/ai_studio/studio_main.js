// Anima studio web extension: draws the four UI nodes (AIStudioPanel / AIStudioResultView / AIStudioXYZView /
// AIStudioExifView) as fixed-size DOM widgets and wires them to ComfyUI — the run controller, the studio routes
// (/aistudio/studio/*), the role-tagged engine nodes (engine room, i2i image, mask editor), the prompt tag autocomplete and
// the queue (생성 button, Ctrl+Enter).
import { app } from "../../../scripts/app.js";
import { api } from "../../../scripts/api.js";
import { ExifView } from "./exif_view.js";
import { loraApi } from "./lora_api.js";
import { openLoraBrowser } from "./lora_browser.js";
import { setImageAsLoraPreview } from "./lora_preview.js";
import { appendTrigger } from "./lora_names.js";
import { PanelView } from "./panel_view.js";
import { wirePresets } from "./preset_panel.js";
import { createPresetTools } from "./preset_tools.js";
import { ResultView } from "./result_view.js";
import { NOTICES, RunController } from "./run_controller.js";
import { createRunTimes } from "./run_times.js";
import { refFromValue } from "./studio_dom.js";
import { engineRoomCollapsed, toggleEngineRoom } from "./studio_engine_room.js";
import { clearBelow, uiHeight } from "./studio_heights.js";
import { unetFamily } from "./studio_logic.js";
import { readPngText } from "./studio_pnginfo.js";
import { ROLE_PROPERTY } from "./studio_roles.js";
import { createUnloader } from "./unload_view.js";
import { XyzView } from "./xyz_view.js";

const ROUTE = "/aistudio/studio";
const CSS_ID = "aistudio-studio-css";
const PANEL = "AIStudioPanel";
const RESULT = "AIStudioResultView";
const XYZ = "AIStudioXYZView";
const EXIF = "AIStudioExifView";
// Node widths of the studio workflow (canvas units); the DOM widget fills the node body (R11: pixel heights, studio_heights.js).
const UI_NODES = {
  [PANEL]: { widget: "state", width: 790, View: PanelView },
  [RESULT]: { widget: "view", width: 680, View: ResultView },
  [XYZ]: { widget: "xyz", width: 400, View: XyzView },
  [EXIF]: { widget: "exif", width: 400, View: ExifView },
};
const BODY_INSET = 16; // node body height - DOM widget height (widget margins)
const MASK_EDITOR_WAIT_MS = 3000;
const RESIZE_WAIT_MS = 200;
const CHOICES_TTL_MS = 60000;

const views = new WeakMap(); // UI node -> its view
const choiceCache = new Map();
const loaded = { families: undefined, upscalers: undefined, loras: undefined };
let controller = null;
let originalGraphToPrompt = null;
let kept = null; // where the prompt list's rows stand in the panel that ComfyUI is about to draw anew

const graph = () => app.rootGraph ?? app.graph;
const viewOf = (comfyClass) => {
  const node = (graph()?.nodes || []).find((item) => item.comfyClass === comfyClass && views.has(item));
  return node ? views.get(node) : null;
};

function roleNodes() {
  const byRole = new Map();
  for (const node of graph()?.nodes || []) {
    const role = node.properties?.[ROLE_PROPERTY];
    if (role && !UI_NODES[node.comfyClass]) byRole.set(role, node);
  }
  return byRole;
}

const roleIds = () => Object.fromEntries([...roleNodes()].map(([role, node]) => [role, String(node.id)]));

function emit(type, payload) {
  for (const comfyClass of Object.keys(UI_NODES)) viewOf(comfyClass)?.onStudioEvent?.(type, payload);
  if (type === "notice" && !viewOf(RESULT)) app.extensionManager?.toast?.add({ severity: "info", summary: "AI Studio", detail: payload.text, life: 6000 });
}

const notice = (text) => emit("notice", { text });

const times = createRunTimes(globalThis.localStorage);

/** What one prompt of the list draws now, `{count, seconds, plot}`: the X/Y/Z plot, else the panel's 장수; null without a panel. */
function cost() {
  const state = viewOf(PANEL)?.state;
  return state ? viewOf(XYZ)?.cost() || { count: state.batch, seconds: times.guess(state), plot: false } : null;
}

async function route(path, body) {
  const init = body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
  const response = await api.fetchApi(ROUTE + path, init);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `${response.status} ${response.statusText}`);
  return data;
}

/** `/choices?kind=` JSON, cached for CHOICES_TTL_MS (new LoRA epochs show up without a page reload); `fresh` skips the cache. */
function choices(kind, fresh = false) {
  const cached = choiceCache.get(kind);
  if (fresh || !cached || Date.now() - cached.at > CHOICES_TTL_MS) {
    const request = route(`/choices?kind=${encodeURIComponent(kind)}`)
      .then((data) => {
        if (kind === "unets") loaded.families = data.families || {};
        if (kind === "upscalers") loaded.upscalers = data.items || [];
        if (kind === "loras") loaded.loras = data.items || [];
        return data;
      })
      .catch((error) => {
        choiceCache.delete(kind);
        console.warn(`[AI Studio] choices ${kind}:`, error);
        return { items: [] };
      });
    choiceCache.set(kind, { at: Date.now(), request });
  }
  return choiceCache.get(kind).request;
}

const loraRoutes = loraApi(route, (path) => api.apiURL(ROUTE + path));
// Prompt-box presets: one store for the page; a box's name on the panel opens its quick list, "프리셋 관리…" the window.
const presets = wirePresets(createPresetTools(route), { panel: () => viewOf(PANEL), notice });

/**
 * The LoRA picker window (lora_browser.js) for the panel's LoRA card: `opts` = {mode, current, strength, onPick, onUnpick,
 * onPickMany, routedOnly} pass through; the routes, the panel checkpoint's family, "작가 칸에 넣기" (into 작가) and
 * "Routed 카드에 넣기" (a routed file into the Routed LoRA card, card on; answers the card's note) are added here.
 */
function loraBrowser({ mode, current, strength, onPick, onUnpick, onPickMany, routedOnly } = {}) {
  const panel = viewOf(PANEL);
  const onTrigger = panel ? (text) => panel.set((s) => { s.prompt_artist = appendTrigger(s.prompt_artist, text); }, true) : undefined;
  const onRouted = panel ? (name) => panel.addRouted(name) : undefined;
  const family = unetFamily(panel?.state.unet, loaded.families);
  return openLoraBrowser({ mode, current, strength, onPick, onUnpick, onPickMany, onTrigger, onRouted, routedOnly, family, api: loraRoutes });
}

/** A node class's inputs from `/object_info/<class>` (its COMBO file lists); throws on an HTTP error. */
async function nodeInputs(comfyClass) {
  const response = await api.fetchApi(`/object_info/${encodeURIComponent(comfyClass)}`);
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
  return (await response.json())[comfyClass]?.input ?? {};
}

function imageUrl(ref, thumb = false) {
  const query = new URLSearchParams({ filename: ref.filename, subfolder: ref.subfolder || "", type: ref.type || "output" });
  if (thumb) query.set("preview", "webp;50");
  return api.apiURL(`/view?${query}`);
}

/** The file's bytes, null when the server has no such image. */
async function readImage(ref) {
  const query = new URLSearchParams({ filename: ref.filename, subfolder: ref.subfolder || "", type: ref.type || "output" });
  const response = await api.fetchApi(`/view?${query}`);
  return response.ok ? response.arrayBuffer() : null;
}

async function readParameters(ref) {
  const buffer = await readImage(ref);
  return buffer ? (await readPngText(buffer)).parameters || null : null;
}

// 모델 내리기's switch is a setting of ComfyUI's: it belongs to this PC, not to a workflow or a picture.
const LLM_FIRST = "AIStudio.LlmFirst";
const llmFirst = {
  get: () => Boolean(app.extensionManager?.setting?.get(LLM_FIRST)),
  set: (on) => app.extensionManager.setting.set(LLM_FIRST, on).catch((error) => notice(`설정을 저장하지 못함: ${error.message}`)),
};
const unloader = createUnloader({ route, notice, auto: llmFirst.get, busy: (what, busy) => emit("unload", { what, busy }) });

/** graphToPrompt with the role nodes set to `modes` (R7 bypass) for this one call; the graph keeps its own modes. */
async function basePrompt(modes) {
  const nodes = roleNodes();
  const saved = [];
  for (const [role, mode] of Object.entries(modes)) {
    const node = nodes.get(role);
    if (!node) continue;
    saved.push([node, node.mode]);
    node.mode = mode;
  }
  try {
    return await originalGraphToPrompt.call(app, graph());
  } finally {
    for (const [node, mode] of saved) node.mode = mode;
  }
}

// ---------------------------------------------------------------------------------------------- the i2i and reference images

function imageWidget(role) {
  return roleNodes().get(role)?.widgets?.find((widget) => widget.name === "image") || null;
}

/** `role`'s LoadImage as the panel's image box uses it. */
const imageNode = (role) => ({
  get: () => String(imageWidget(role)?.value || ""),
  set(value) {
    const widget = imageWidget(role);
    if (!widget) return;
    widget.value = value;
    widget.callback?.(value); // LoadImage loads its preview (node.imgs) from the new value
    graph()?.setDirtyCanvas(true, false);
  },
  url: (value) => imageUrl(refFromValue(value)),
  async upload(file) {
    const body = new FormData();
    body.append("image", file, file.name);
    const response = await api.fetchApi("/upload/image", { method: "POST", body });
    if (!response.ok) {
      notice(`업로드 실패: ${response.status}`);
      return "";
    }
    const data = await response.json();
    const value = data.subfolder ? `${data.subfolder}/${data.name}` : data.name;
    this.set(value);
    return { name: value, ...(await fileImageSize(file)) };
  },
});

const i2i = { ...imageNode("i2i_image"), maskEditor: () => openMaskEditor() };
const reference = imageNode("reference_image");
const reference2 = imageNode("reference_image_2");
const reference3 = imageNode("reference_image_3");
const posePicture = imageNode(""); // the 포즈 card's: no node of the graph holds it (moss_pose_plan.js writes it into the run)

/** `{width, height}` of a picked image file (Forge's send-to size), or `{}` when the browser cannot decode it. */
async function fileImageSize(file) {
  try {
    const bitmap = await createImageBitmap(file);
    const size = { width: bitmap.width, height: bitmap.height };
    bitmap.close?.();
    return size;
  } catch {
    return {};
  }
}

async function openMaskEditor() {
  const node = roleNodes().get("i2i_image");
  if (!node) return notice("i2i 이미지 노드가 없음");
  const until = Date.now() + MASK_EDITOR_WAIT_MS;
  while (!node.imgs?.length && Date.now() < until) await new Promise((done) => setTimeout(done, 100));
  if (!node.imgs?.length) return notice("입력 이미지를 먼저 고르기");
  app.canvas.selectNode(node); // the mask editor opens for the single selected node
  return app.extensionManager.command.execute("Comfy.MaskEditor.OpenMaskEditor");
}

// ---------------------------------------------------------------------------------------------- engine room

const engineRoom = {
  nodes: () => (graph()?.nodes || []).filter((node) => node.properties?.[ROLE_PROPERTY] && !UI_NODES[node.comfyClass]),
  collapsed: () => engineRoomCollapsed(engineRoom.nodes()),
  toggle() {
    const nodes = engineRoom.nodes();
    if (!nodes.length) return;
    toggleEngineRoom(graph().groups || [], nodes, app.canvas?.ctx);
    graph().setDirtyCanvas(true, true);
  },
};

// ---------------------------------------------------------------------------------------------- gallery buttons

async function galleryAction(name, item) {
  try {
    if (name === "folder") {
      await route("/open_output", {});
      return;
    }
    if (!item) return notice("고른 이미지가 없음");
    if (name === "i2i" || name === "inpaint") {
      // a copy in input/ and its size, Forge's "send to" (the i2i run uses the image's size)
      const { name: value, width, height } = await route("/to_input", item.image);
      i2i.set(value);
      viewOf(PANEL)?.showI2i(value, name === "inpaint" ? "inpaint" : "img2img", { width, height });
      if (name === "inpaint") await openMaskEditor();
      return;
    }
    if (name === "seed") {
      // spec §3.2: runs right away on the picked image (its settings and seed, the current post-processing settings)
      const result = await controller.sameSeed(item);
      if (result?.queued) viewOf(PANEL)?.setSeed(result.seed); // the panel keeps that seed too, like Forge's ♻
      return;
    }
    if (name === "lora_preview") {
      await setImageAsLoraPreview(item, { readText: readParameters, entries: async () => (await choices("loras")).items || [], api: loraRoutes, notice });
      return;
    }
    await controller.runPost(name, item);
  } catch (error) {
    notice(String(error?.message || error));
  }
}

const generate = () => controller.generate().catch((error) => notice(String(error?.message || error)));

/** The seed of the image picked in the gallery: its session record, else its PNG `parameters`. */
async function pickedSeed() {
  const item = viewOf(RESULT)?.selectedItem();
  if (!item) return notice(NOTICES.noImage);
  const record = await controller.imageRecord(item);
  return record ? record.seed : notice(NOTICES.noInfo);
}

/** The picked gallery image's URL, "" when there is none (the layout card lays it under its boxes). */
function pickedImage() {
  const item = viewOf(RESULT)?.selectedItem();
  return item ? imageUrl(item.image) : "";
}

/** The picked gallery image copied into input/, by name; "" with a notice when there is none. */
async function galleryPicture() {
  const item = viewOf(RESULT)?.selectedItem();
  if (!item) return notice(NOTICES.noImage) || "";
  try {
    return (await route("/to_input", item.image)).name || "";
  } catch (error) {
    return notice(String(error?.message || error)) || "";
  }
}

/** The EXIF panel's 설정 가져오기: `settings` (studio_settings.imageSettings) into the control panel and the XYZ panel. */
async function pullSettings(settings) {
  const panel = viewOf(PANEL);
  if (!panel) return notice(NOTICES.noPanel);
  try {
    const read = settings.infotext ? await route("/infotext/parse", { text: settings.infotext }) : settings;
    if (!read.panel && !read.settings) return notice(NOTICES.noInfo);
    const missing = panel.pullSettings(read);
    if (read.xyz) viewOf(XYZ)?.pullSettings(read.xyz);
    return notice(missing.length ? `${NOTICES.pulled} · ${NOTICES.pulledMissing}: ${missing.join(", ")}` : NOTICES.pulled);
  } catch (error) {
    return notice(String(error?.message || error));
  }
}

function contextFor(comfyClass) {
  if (comfyClass === PANEL) {
    return {
      choices,
      tags: (query, limit) => route(`/tags?q=${encodeURIComponent(query)}&limit=${limit}`).then((data) => data.items || []),
      fetchChoices: nodeInputs,
      generate,
      pickedSeed,
      pickedImage,
      galleryPicture,
      posePicture,
      previewPose: () => controller.previewPose().catch((error) => notice(String(error?.message || error))),
      imageUrl,
      stop: () => controller.stop(),
      skip: () => controller.skip(),
      lineChanged: () => controller.showLine(),
      cost,
      plot: () => {
        const xyz = viewOf(XYZ)?.getXyz();
        return xyz?.on ? JSON.stringify(xyz) : "";
      },
      readClipboard: async () => navigator.clipboard?.readText(),
      unload: unloader.press,
      llmFirst,
      changed: () => emit("state", null),
      engineRoom,
      i2i,
      reference,
      reference2,
      reference3,
      loraBrowser,
      loraRouted: (name) => loraRoutes.routed(name),
      hasRole: (role) => roleNodes().has(role),
      boxLabel: presets.boxLabel,
      boxPreset: presets.boxPreset,
    };
  }
  if (comfyClass === RESULT) return { imageUrl, action: galleryAction, selected: (image, record) => emit("selected", { image, record }) };
  if (comfyClass === EXIF) return { imageUrl, readImage, pullSettings };
  return {
    choices, loraBrowser, plan: (body) => route("/xyz/plan", body), getState: () => viewOf(PANEL)?.getState() || {},
    seconds: times.guess, costChanged: () => emit("cost", null),
  };
}

// ---------------------------------------------------------------------------------------------- ComfyUI hooks

function addStylesheet() {
  if (document.getElementById(CSS_ID)) return;
  const link = document.createElement("link");
  link.id = CSS_ID;
  link.rel = "stylesheet";
  link.href = new URL("./studio.css", import.meta.url).href;
  document.head.append(link);
}

function chain(node, method, after) {
  const before = node[method];
  node[method] = function (...args) {
    const result = before?.apply(this, args);
    after();
    return result;
  };
}

function fixSize(node, spec) {
  node.setSize([spec.width, uiHeight(window.innerHeight)]);
  node.resizable = false;
}

/** The UI nodes as tall as the window; the engine room under them makes room. */
function fitHeights() {
  const { nodes = [], groups = [] } = graph() || {};
  const uis = nodes.filter((node) => views.has(node));
  for (const node of uis) fixSize(node, UI_NODES[node.comfyClass]);
  clearBelow(uis, [...nodes.filter((node) => !views.has(node)), ...groups]);
  graph()?.setDirtyCanvas(true, true);
}

let resizing = 0;
function onResize() {
  clearTimeout(resizing);
  resizing = setTimeout(fitHeights, RESIZE_WAIT_MS);
}

/** R11: no pre-queue hook in frontend 1.57.4 — Ctrl+Enter / Run reach app.queuePrompt and app.graphToPrompt. */
function wrapQueue() {
  originalGraphToPrompt = app.graphToPrompt;
  app.graphToPrompt = async function (target, ...rest) {
    if (viewOf(PANEL) && (target === undefined || target === graph())) {
      try {
        return await controller.panelPrompt(); // the panel state written into the engine nodes
      } catch (error) {
        console.warn("[AI Studio] panel state not applied:", error);
      }
    }
    return originalGraphToPrompt.call(this, target, ...rest);
  };
  const originalQueuePrompt = app.queuePrompt;
  app.queuePrompt = async function (number, batchCount, options) {
    const partial = Array.isArray(options) ? options.length > 0 : Boolean(options?.queueNodeIds?.length);
    if (partial || !viewOf(PANEL)) return originalQueuePrompt.call(this, number, batchCount, options);
    await generate(); // tracked like the 생성 button; X/Y/Z when its panel is on (R17)
    return true;
  };
}

app.registerExtension({
  name: "AIStudio.Studio",
  settings: [{
    id: LLM_FIRST,
    category: ["AI Studio", "모델 내리기", LLM_FIRST],
    name: "생성할 때 LLM 먼저 내리기 (Ollama, Strata)",
    type: "boolean",
    defaultValue: false,
    onChange: () => viewOf(PANEL)?.renderTop(),
  }],

  // init: runs before the node types are registered, so the controller exists before any UI node is created.
  init() {
    addStylesheet();
    controller = new RunController({
      api,
      basePrompt,
      beforeRun: unloader.beforeRun,
      roleIds,
      roleClass: (role) => roleNodes().get(role)?.comfyClass,
      getState: () => {
        const panel = viewOf(PANEL);
        if (!panel) throw new Error(NOTICES.noPanel);
        return panel.getState();
      },
      getXyz: () => viewOf(XYZ)?.getXyz() || { on: false },
      route,
      readParameters,
      families: () => loaded.families,
      upscalers: () => loaded.upscalers,
      loras: () => loaded.loras,
      reloadLoras: () => choices("loras", true),
      extFiles: () => viewOf(PANEL)?.extMemory.lists,
      line: () => viewOf(PANEL)?.line,
      times,
      rowSeconds: () => cost()?.seconds ?? null,
      emit,
    });
    wrapQueue();
    window.addEventListener("resize", onResize);
  },

  // Undo and redo draw the same workflow anew without clearing the canvas first, from a state that may be older than the run that goes on:
  // where the rows stand goes along, or drawn prompts would be drawn again and waiting ones never. Another workflow comes to an empty canvas.
  beforeConfigureGraph() {
    kept = viewOf(PANEL)?.line.keep() || null;
  },

  afterConfigureGraph() {
    fitHeights();
    if (kept) viewOf(PANEL)?.line.restore(kept);
    viewOf(PANEL)?.render(); // the engine-room button and the i2i image depend on nodes configured after the panel
    viewOf(RESULT)?.announce(); // the EXIF panel may be configured after the result view
    controller.attach(); // the views are new: a run may be going on
  },

  nodeCreated(node) {
    const spec = UI_NODES[node.comfyClass];
    if (!spec) return;
    const widget = node.widgets?.find((item) => item.name === spec.widget) || null;
    const view = new spec.View(widget, contextFor(node.comfyClass));
    const height = () => uiHeight(window.innerHeight) - BODY_INSET;
    const dom = node.addDOMWidget(`aistudio_${spec.widget}`, "aistudio_view", view.element, {
      hideOnZoom: false,
      serialize: false, // not an API prompt input
      getValue: () => "",
      setValue: () => {},
      getMinHeight: height,
      getMaxHeight: height,
    });
    dom.serialize = false; // not in widgets_values: the hidden STRING widget holds the saved state
    views.set(node, view);
    if (node.comfyClass === PANEL) presets.load(); // once: the names' marks appear when the presets arrive
    emit("cost", null); // the panel drew itself before it could ask for it
    fixSize(node, spec);
    chain(node, "onConfigure", () => {
      view.load?.(); // widgets_values were just restored into the hidden widget
      fixSize(node, spec);
    });
    chain(node, "onRemoved", () => {
      if (node.comfyClass === PANEL) presets.close(); // the quick list hangs under a name of this panel
      views.delete(node);
      view.dispose?.();
    });
  },
});
