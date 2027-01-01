// The run controller's stand-ins for the pack's node:test files: a ComfyUI `api` that records queue / cancel / delete / interrupt
// calls and fires websocket events in any order, a graph of every role node, and a controller wired to them.
// Not a test file itself (the runner takes *.test.mjs).
import { readFileSync } from "node:fs";

import { RunController } from "../web/ai_studio/run_controller.js";
import { DEFAULT_STATE, withDefaults } from "../web/ai_studio/studio_logic.js";
import { ROLES } from "../web/ai_studio/studio_roles.js";

export const golden = JSON.parse(readFileSync(new URL("./fixtures/studio_logic_golden.json", import.meta.url), "utf-8"));

export const ROLE_IDS = Object.fromEntries(ROLES.map((role, i) => [role, String(i + 1)]));
export const SAVE = ROLE_IDS.save;
export const POST_SAVE = ROLE_IDS.post_save;

export class FakeApi {
  constructor() {
    this.listeners = new Map();
    this.queued = [];
    this.log = [];
    this.failNext = null;
    this.cancelFails = false;
  }

  addEventListener(name, fn) {
    if (!this.listeners.has(name)) this.listeners.set(name, []);
    this.listeners.get(name).push(fn);
  }

  fire(name, detail) {
    for (const fn of this.listeners.get(name) || []) fn({ detail });
  }

  async queuePrompt(number, data, options) {
    if (this.failNext) {
      const error = this.failNext;
      this.failNext = null;
      throw error;
    }
    const id = `p${this.queued.length}`;
    this.queued.push({ id, number, data, options });
    this.log.push(["queue", id]);
    if (this.onQueue) this.onQueue(id);
    return { prompt_id: id, number: this.queued.length, node_errors: {} };
  }

  async cancelJob(id) {
    this.log.push(["cancel", id]);
    if (this.cancelFails) throw new Error("Failed to cancel job: 404");
  }

  async deleteItem(type, id) {
    this.log.push(["delete", type, id]);
  }

  async interrupt(id) {
    this.log.push(["interrupt", id]);
  }
}

// graphToPrompt stand-in: every role node, bypassed (mode 4) ones omitted like ComfyUI does.
function fakeBasePrompt(calls, workflow = { nodes: [] }) {
  return async (modes) => {
    calls.push(modes);
    const output = {};
    for (const role of ROLES) {
      if (modes[role] === 4) continue;
      output[ROLE_IDS[role]] = { class_type: `Fake_${role}`, inputs: {}, _meta: { title: role } };
    }
    return { output, workflow: structuredClone(workflow) };
  };
}

export const ref = (filename) => ({ filename, subfolder: "AIStudio", type: "output" });

// A 2x2 X/Y plan whose generation order is not the cell order (X loops outermost).
export function plan2x2(stateOf = () => ({})) {
  const cells = [];
  for (let iy = 0; iy < 2; iy++) {
    for (let ix = 0; ix < 2; ix++) {
      const index = ix + iy * 2;
      cells.push({ ix, iy, iz: 0, state: withDefaults({ seed: 100 + index, ...stateOf(index) }) });
    }
  }
  return {
    cells,
    order: [0, 2, 1, 3],
    labels: { x: ["Seed: 100", "Seed: 101"], y: ["Steps: 20", "Steps: 30"], z: [""] },
    fixed: {},
    infotext_extra: { Script: "X/Y/Z plot", "X Type": "Seed", "X Values": "100, 101", "Y Type": "Steps", "Y Values": "20,30" },
    errors: [],
  };
}

// The panel's model picks (missingPicks refuses a run while any is empty).
export const PICKS = { unet: "anima-2.9b.safetensors", te: "qwen_3_06b_base.safetensors", vae: "qwen_image_vae.safetensors" };

export function setup({ plan = plan2x2(), xyz = { on: false }, parameters = null, state = {}, route = null, loras = undefined, extFiles = undefined, reloadLoras = undefined, roleClass = undefined, beforeRun = undefined, now = () => 0, line = undefined, times = undefined, workflow = undefined, getState = undefined } = {}) {
  const api = new FakeApi();
  const emitted = [];
  const routes = [];
  const baseCalls = [];
  const readCalls = [];
  const controller = new RunController({
    api,
    basePrompt: fakeBasePrompt(baseCalls, workflow),
    beforeRun,
    roleIds: () => ROLE_IDS,
    roleClass,
    getState: getState || (() => withDefaults({ ...structuredClone(DEFAULT_STATE), ...PICKS, ...state })),
    getXyz: () => xyz,
    route: async (path, body) => {
      routes.push([path, body]);
      if (route) return route(path, body);
      if (path === "/xyz/plan") return plan;
      if (path === "/xyz/grid") return { grid: ref("xyz_grid_00001.png"), subgrids: [] };
      throw new Error(`unexpected route ${path}`);
    },
    readParameters: async (image) => {
      readCalls.push(image);
      return typeof parameters === "function" ? parameters(image) : parameters;
    },
    families: () => ({}),
    upscalers: () => undefined,
    loras: () => (typeof loras === "function" ? loras() : loras),
    reloadLoras,
    extFiles: () => extFiles,
    emit: (type, payload) => emitted.push([type, payload]),
    now,
    line,
    times,
  });
  return { api, controller, emitted, routes, baseCalls, readCalls };
}

export const XYZ_ON = {
  on: true,
  axes: [{ axis: "seed", text: "100, 101" }, { axis: "steps", text: "20,30" }, { axis: "nothing", text: "" }],
  options: { draw_legend: true, include_images: false, include_sub_grids: false, margin: 0, row_count: 0 },
};

export function finishCell(api, id, filename) {
  api.fire("execution_start", { prompt_id: id });
  api.fire("executed", { prompt_id: id, node: SAVE, display_node: SAVE, output: { images: [ref(filename)] } });
  api.fire("execution_success", { prompt_id: id });
}

export const emittedOf = (emitted, type) => emitted.filter(([kind]) => kind === type).map(([, payload]) => payload);
