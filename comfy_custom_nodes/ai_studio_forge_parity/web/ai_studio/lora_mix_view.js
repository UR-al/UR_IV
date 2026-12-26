// Anima studio: the "LoRA Mix" card, placed right below the LoRA card in 공통 설정.
// Pure ES module (no side effects at import): draws the card and writes `state.lora_mix` through `view.set`.
// The state schema and live preview math live in lora_mix_plan.js.
import { flip } from "./ext_view.js";
import { rowFace } from "./lora_rows.js";
import {
  LORA_MIX_BLOCK_LABELS,
  LORA_MIX_LATE_ROLES,
  LORA_MIX_LIMIT_MAX,
  LORA_MIX_LIMIT_MIN,
  LORA_MIX_LIMIT_PRESETS,
  LORA_MIX_SHARE_MAX,
  LORA_MIX_SHARE_MIN,
  LORA_MIX_STEP_PRESETS,
  loraMixPreview,
  loraMixSegments,
  normalizeLoraMix,
  sanitizeBlockRole,
  stepCut,
} from "./lora_mix_plan.js";
import { cardRunsFor, runOf } from "./routed_plan.js";
import { h, numberBox, pill, row, select } from "./studio_dom.js";
import {
  assembledPrompt, effectiveLoraBase, effectiveNegative, effectivePrompt, inpaintByDetailer, resolveLoraName,
} from "./studio_logic.js";

const CARD_KEY = "lora_mix";
const NORM_ITEMS = [
  { value: "l2", label: "L2 노름 √Σw² (Routed 방식)" },
  { value: "l1", label: "L1 합 Σ|w| (단순 합)" },
  { value: "off", label: "상한 없음 (크기 맞춤·강조만)" },
];
const NORM_TITLE =
  "같은 mix 그룹 LoRA들의 전체 세기 상한 방식. L2 = √(Σw²)(Routed LoRA와 동일), L1 = Σ|w|, 상한 없음 = 상한 축소 생략";
const LIMIT_TITLE =
  "그룹 세기 상한 (0.05~4.0, 기본 1.0). 예: 1.5로 올리면 두 LoRA를 1.0씩 걸어도 L2=1.41 ≤ 1.5라 줄어들지 않음";
const EQUALIZE_TITLE =
  "각 LoRA의 실제 가중치 변화량 ||ΔW||(LoKr 크로네커 곱 ||w1||·||w2||, LoRA r×r Gram 행렬)을 그룹 기하평균에 맞춰 세기 편차를 보정";
const EMPHASIS_TITLE =
  "프롬프트의 (@트리거:1.5) 가중치를 해당 LoRA의 믹스 비중으로 반영하고, 프롬프트 토큰은 평문 트리거로 되돌림";
const FIT_TITLE =
  "그룹 세기 합이 상한보다 작아도 항상 상한까지 채움 (강조 가중치가 순수 비중 조절로만 작동)";
const DORA_TITLE =
  "여러 DoRA LoRA를 같은 원본 가중치 W0에서 각자 합산(order-free)해 로딩 순서 영향과 덮어쓰기를 방지. 끄면 기존 순차 합산(sequential)";
const APPLY_ALL_TITLE =
  "켜면 LoRA 카드의 활성 LoRA에 자동으로 :mix=style을 붙임 (개별 LoRA에서 그룹 변경·제외 가능). 끄면 그룹을 지정한 LoRA만 믹스";
const SHARE_TITLE =
  "믹스 비중 배율 (0~5, 기본 1.0). 위 LoRA 카드의 기본 세기는 건드리지 않고, LoRA Mix가 켜졌을 때만 (기본 세기 × 비중) 비율로 섞음";
const MASTER_TITLE =
  "켜면 LoRA 카드의 LoRA들을 mix 그룹으로 묶어 L2/L1 상한·||ΔW|| 크기 맞춤·DoRA 순서 무관 합산을 적용";
// pack 1.30.0: per-LoRA step ranges of the main sampler (`<lora:...:st=0-40>`)
const STEPS_TITLE =
  "LoRA마다 메인 샘플러의 스텝 구간(시작~끝 %)을 정해 한 번의 샘플링에서 순차 적용. 앞쪽 = 구도·형태, 뒤쪽 = 질감·디테일. 상한은 구간마다 그 구간에 켜진 LoRA끼리 계산. 끄면 모든 LoRA가 전 구간에 적용";
const STEP_ROW_TITLE =
  "이 LoRA가 적용되는 스텝 구간 (메인 샘플러 스텝의 %). 끝이 시작보다 크지 않으면 이 LoRA는 적용되지 않음";
const STEPS_NOTE = "※ 상한은 구간마다 그 구간에 켜진 LoRA 끼리 따로 계산합니다. 남아 있는 LoRA 의 세기는 상한이 움직일 때만 바뀝니다.";
const STEPS_LATER_NOTE = "※ Hires·SAM3·후처리는 끝(100 %)까지 가는 LoRA 로 샘플링합니다. 구간이 바뀔 때마다 LoRA 를 다시 합쳐 몇 초씩 더 걸립니다.";
const STEPS_NO_CTL_NOTE = "※ 이 그래프에는 LoRA 제어 노드가 없어 Hires·SAM3·후처리는 모든 LoRA 로 샘플링합니다 (새 예제 워크플로에는 있음).";
const STEPS_INPAINT_NOTE = "※ 인페인트는 메인 샘플러를 안 써서 스텝 구간이 듣지 않습니다 (끝까지 가는 LoRA 로 샘플링).";
const STEPS_INPAINT_NO_CTL_NOTE = "※ 인페인트는 메인 샘플러를 안 써서 스텝 구간이 듣지 않고, 이 그래프에는 LoRA 제어 노드가 없어 모든 LoRA 로 샘플링합니다 (새 예제 워크플로에는 있음).";
const STEPS_LATE_ROLE_NOTE = '⚠ 블록 역할 "사선 해칭 (47%후반+Attn)" 은 스텝 구간과 같이 못 씁니다 (실행 시 오류)';
const STEPS_LATE_ROLE_FIX = '— 역할을 "사선 해칭 (고정 Attn)" 으로 바꾸고 구간을 47~100 으로 주면 같은 블록 비율로 뒤쪽에만 들어갑니다.';
const STEP_CUSTOM = "custom";
const stepPresetValue = (start, end) => `${start}-${end}`;
const STEP_PRESET_ITEMS = [
  ...LORA_MIX_STEP_PRESETS.map(([label, start, end]) => ({ value: stepPresetValue(start, end), label })),
  { value: STEP_CUSTOM, label: "직접" },
];
const clampPercent = (value) => Math.max(0, Math.min(100, Math.floor(Number(value) + 0.5)));

const round2 = (value) => Math.round(value * 100) / 100;
const fmt2 = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? n.toFixed(2) : "0.00";
};
const fmtLimit = (value) => {
  const n = round2(Number(value));
  return Number.isInteger(n) ? n.toFixed(1) : String(n);
};
const clampLimit = (value) => Math.max(LORA_MIX_LIMIT_MIN, Math.min(LORA_MIX_LIMIT_MAX, round2(Number(value))));
const clampShare = (value) => Math.max(LORA_MIX_SHARE_MIN, Math.min(LORA_MIX_SHARE_MAX, round2(Number(value))));

function badgeText(mix) {
  if (!mix.on) return "끔";
  const parts = [mix.norm === "off" ? "상한 없음" : `${mix.norm.toUpperCase()} ≤ ${fmtLimit(mix.limit)}`];
  if (mix.equalize) parts.push("||ΔW||");
  if (mix.emphasis) parts.push("강조");
  if (mix.fit && mix.norm !== "off") parts.push("fit");
  if (mix.steps_on) parts.push("스텝 구간");
  return parts.join(" · ");
}

/** "name[role] 0.65" or "name 0.65→0.53" for one member of a preview group. */
function memberText(member, capped, shortOf) {
  const blkTag = member.block ? `[${LORA_MIX_BLOCK_LABELS[member.block] || member.block}]` : "";
  return capped
    ? `${shortOf(member.name)}${blkTag} ${fmt2(member.written)}→${fmt2(member.applied)}`
    : `${shortOf(member.name)}${blkTag} ${fmt2(member.written)}`;
}

/** "L2 0.74 ≤ 1.00" / "L2 1.41→1.00 (×0.71)" / "상한 없음" for one preview group. */
function capText(group) {
  if (group.norm === "off") return "상한 없음";
  return group.capped
    ? `${group.norm.toUpperCase()} ${fmt2(group.size)}→${fmt2(group.limit)} (×${fmt2(group.factor)})`
    : `${group.norm.toUpperCase()} ${fmt2(group.size)} ≤ ${fmt2(group.limit)}`;
}

/**
 * The step-range preview (1.30.0): `{ strip: [{ label, grow }], lines: [{ head, body }], empty: [short names], steps }`.
 * One line per segment: "0~40% (1~13스텝) · L2 0.76 ≤ 1.00: ena 0.65, ...". The group is named only when a segment has
 * more than "style"; LoRAs outside every group follow as "그룹 밖: ...".
 */
function segmentPreview(state, lorasList) {
  const steps = Math.max(0, Math.trunc(Number(state.steps) || 0));
  const missing = new Set((state.loras || []).filter((item) => item?.name && fileGone(item.name, lorasList)).map((item) => item.name));
  const plan = loraMixSegments(state.loras, state.lora_mix, { skipNames: skipSet(state), steps, missing });
  const shortOf = (name) => rowFace(name, lorasList).text;
  const lines = plan.segments.map((segment) => {
    const span = `${segment.start}~${segment.end}%`;
    const when = segment.last >= segment.first ? `${segment.first}~${segment.last}스텝` : "스텝 없음";
    const plain = segment.groups.length === 1 && segment.groups[0].group === "style";
    const parts = segment.groups.map((group) => {
      const members = group.members.map((member) => memberText(member, group.capped, shortOf)).join(", ");
      return `${plain ? "" : `${group.group} · `}${capText(group)}: ${members}`;
    });
    if (segment.excluded.length) parts.push(`그룹 밖: ${segment.excluded.map((member) => memberText(member, false, shortOf)).join(", ")}`);
    return { head: `${span} (${when})`, body: parts.length ? ` · ${parts.join(" | ")}` : " · 적용되는 LoRA 없음" };
  });
  return {
    steps,
    strip: plan.segments.map((segment) => ({ label: `${segment.start}~${segment.end}%`, grow: segment.end - segment.start })),
    lines,
    empty: plan.empty.map(shortOf),
  };
}

function skipSet(state) {
  const prompt = assembledPrompt(state);
  const tagged = new Set([...prompt.matchAll(/<lora:([^:>]*)[:>]/g)].map((m) => m[1]));
  const runs = cardRunsFor(state.routed, state.unet);
  const skip = new Set(tagged);
  for (const item of state.loras || []) {
    if (item?.name && runs.has(runOf(item.name))) skip.add(item.name);
  }
  return skip;
}

function previewLines(state, lorasList) {
  const mix = normalizeLoraMix(state.lora_mix);
  if (!mix.on) return { summary: "실제 적용: 꺼짐 (LoRA 카드에 적은 세기 그대로 적용)", notes: [] };
  const preview = loraMixPreview(state.loras, mix, { skipNames: skipSet(state) });
  if (!preview.groups.length) {
    return {
      summary: "실제 적용: 묶인 LoRA 없음 (위 LoRA 카드에서 LoRA를 켜거나 그룹을 지정하세요)",
      notes: [],
    };
  }
  const shortOf = (name) => rowFace(name, lorasList).text;
  const parts = preview.groups.map((g) => {
    const members = g.members.map((m) => memberText(m, g.capped, shortOf)).join(", ");
    if (g.norm === "off") return `${g.group}(상한 없음): ${members}`;
    return `${g.group} · ${capText(g)}: ${members}`;
  });
  const notes = [];
  if (mix.equalize || mix.emphasis) {
    const dynamic = [mix.equalize ? "||ΔW|| 크기 맞춤" : "", mix.emphasis ? "프롬프트 강조 비중" : ""].filter(Boolean).join(" · ");
    notes.push(`※ ${dynamic}은 생성 시 실제 LoRA 파일/프롬프트를 읽어 최종 반영됩니다`);
  }
  return { summary: `실제 적용: ${parts.join(" | ")}`, notes };
}

/** The stack skips a tag that matches no LoRA file (an empty list: not read yet, nothing is known to be gone). */
const fileGone = (name, files) => (files || []).length > 0 && resolveLoraName(name, files) === null;

const LORA_TAG = /<lora:([^>]+)>/g;
const WHOLE_RUN = /^0+(?:\.0+)?\s*-\s*100(?:\.0+)?$/;

/** Python's `_finite_float`: `text` as a number, or `fallback` when it is absent, empty or not a finite number. */
function finiteOr(text, fallback) {
  const value = (text ?? "").trim() === "" ? NaN : Number(text);
  return Number.isFinite(value) ? value : fallback;
}

/**
 * The run's LoRA tags (the card's and typed ones) as the stack reads them (studio_lora_tags): `Map(name -> { strength
 * (UNet), named })`, the last tag of a name, the negative prompt's after the positive's.
 */
function runLoraTags(state) {
  const tags = new Map();
  for (const [, args] of [effectivePrompt(state), effectiveNegative(state)].flatMap((text) => [...text.matchAll(LORA_TAG)])) {
    const named = new Map();
    const positional = [];
    for (const part of args.split(":")) {
      const pair = part.split("=");
      if (pair.length === 2) named.set(pair[0].trim(), pair[1].trim());
      else positional.push(part);
    }
    const [name = "", first, second] = positional;
    if (!name.trim()) continue;
    const clip = finiteOr(named.get("te"), first?.includes("@") ? 0 : finiteOr(first, 1));
    tags.set(name.trim(), { strength: finiteOr(named.get("unet"), finiteOr(second, clip)), named });
  }
  return tags;
}

/**
 * The LoRAs the stack would refuse: tags with a late block role (hatch_late) while another tag carries a step range.
 * Like the stack, a tag that loads nothing (strength 0, no file in `files`) is on neither side and `st=0-100` is no range.
 */
function lateRoleClash(state, files) {
  const late = [];
  let ranged = false;
  for (const [name, { strength, named }] of runLoraTags(state)) {
    if (strength === 0 || fileGone(name, files)) continue;
    const steps = named.get("st");
    if (steps && !WHOLE_RUN.test(steps)) ranged = true;
    if (LORA_MIX_LATE_ROLES[sanitizeBlockRole(named.get("blk"))]) late.push(name);
  }
  return ranged ? late : [];
}

/** The warning line of `lateRoleClash`, or nothing. */
function lateRoleNotes(state, files) {
  const late = lateRoleClash(state, files);
  return late.length ? [`${STEPS_LATE_ROLE_NOTE}: ${late.join(", ")} ${STEPS_LATE_ROLE_FIX}`] : [];
}

/** The notes under a step-range preview: what the cap does, what the later passes get, what holds the ranges back. */
function stepNotes(state, view, segments) {
  const notes = [...lateRoleNotes(state, view.loras), STEPS_NOTE];
  if (inpaintByDetailer(state)) notes.push(view.loraCtlMissing ? STEPS_INPAINT_NO_CTL_NOTE : STEPS_INPAINT_NOTE);
  else if (view.loraCtlMissing) notes.push(STEPS_NO_CTL_NOTE);
  else {
    notes.push(STEPS_LATER_NOTE);
    const base = effectiveLoraBase(state);
    if (base > 0 && segments.steps > 0) {
      const split = base >= 100 ? segments.steps : Math.min(stepCut(base, segments.steps), segments.steps - 1);
      if (split > 0) notes.push(`※ LoRA Base 먼저 ${base} % 가 먼저입니다: 처음 ${split}스텝은 구간과 상관없이 LoRA 없이 돕니다.`);
    }
  }
  if (segments.empty.length) notes.push(`※ 구간이 비어 적용되지 않는 LoRA: ${segments.empty.join(", ")} (끝 % 를 시작보다 크게)`);
  return notes;
}

function groupOptions(applyAll) {
  return [
    { value: "", label: applyAll ? "자동 (style)" : "미포함" },
    { value: "style", label: "style" },
    { value: "char", label: "char" },
    { value: "detail", label: "detail" },
    { value: "off", label: "제외" },
  ];
}

function blockRoleOptions() {
  return [
    { value: "", label: "전체 블록" },
    { value: "frame_attn", label: "★ 골격·얼굴 (초중반 Attn)" },
    { value: "skin_mlp", label: "★ 반실사 피부 (중후반 MLP)" },
    { value: "hatch_late", label: "★ 사선 해칭 (47%후반+Attn)" },
    { value: "hatch_attn", label: "★ 사선 해칭 (고정 Attn)" },
    { value: "face", label: "얼굴·구조 (중반)" },
    { value: "surface", label: "표면·광택 (옷·피부)" },
    { value: "micro", label: "미세 해칭 (최후반)" },
    { value: "b1", label: "탐색1: 초입 (0~4)" },
    { value: "b2", label: "탐색2: 구도 (5~12)" },
    { value: "b3", label: "탐색3: 얼굴 (13~22)" },
    { value: "b4", label: "탐색4: 채색 (23~30)" },
    { value: "b5", label: "탐색5: 광택 (31~39)" },
  ];
}

function optionPill(on, label, title, onToggle, testKey) {
  return h("button", {
    type: "button",
    class: `ais-mix-opt ${on ? "on" : "off"}`,
    "aria-pressed": on ? "true" : "false",
    "data-mix-opt": testKey,
    title,
    onClick: onToggle,
  }, label);
}

/**
 * Renders the "LoRA Mix" card right below the LoRA card.
 * `view`: `{ set(mutate, rerender), memory, loras }`.
 * While open, sets `view.memory.loraMixRefresh()` so edits in the LoRA card / prompt boxes refresh the preview in place.
 */
export function renderLoraMix(state, view) {
  const mix = normalizeLoraMix(state.lora_mix);
  const open = view.memory.open.has(CARD_KEY);
  if (!open) view.memory.loraMixRefresh = null;

  let badge = null;
  const toggleMaster = () => {
    view.set((s) => {
      s.lora_mix = normalizeLoraMix(s.lora_mix);
      s.lora_mix.on = !s.lora_mix.on;
      if (s.lora_mix.on) view.memory.open.add(CARD_KEY);
    }, true);
  };

  badge = h("span", { class: `ais-mix-badge${mix.on ? " on" : ""}`, "data-mix-badge": "" }, badgeText(mix));
  const caret = h("button", {
    type: "button",
    class: "ais-caret ais-mix-caret",
    "aria-expanded": open ? "true" : "false",
    "aria-label": open ? "LoRA Mix 접기" : "LoRA Mix 펼치기",
    title: open ? "접기" : "펼치기",
    onClick: () => flip(view, CARD_KEY),
  }, open ? "▴" : "▾");
  const head = h("div", { class: "ais-nt ais-mix-head" },
    h("span", { class: "ais-mix-title", onClick: () => flip(view, CARD_KEY) }, "LoRA Mix"),
    h("span", { class: "ais-head-ctl" },
      badge,
      caret,
      pill(mix.on, toggleMaster, { focusKey: "lora-mix-on", title: MASTER_TITLE })));

  if (!open) {
    return h("div", { class: "ais-node ais-mix-card", "data-lora-mix": "" }, head);
  }

  let writing = false;
  let sliderEl = null;
  let numEl = null;
  let presetEls = [];
  const baseStrengthEls = new Map();
  const stepRows = new Map(); // LoRA name -> { row, preset, start, end, fill } (1.30.0 step ranges)
  const previewEl = h("div", { class: "ais-mix-preview", "data-mix-preview": "" });
  const notesEl = h("div", { class: "ais-mix-notes" });
  const stripLabel = h("div", { class: "ais-mix-strip-label" });
  const stripEl = h("div", { class: "ais-mix-strip" });
  const stripWrap = h("div", { class: "ais-mix-strip-wrap", "data-mix-strip": "" }, stripLabel, stripEl);

  const refresh = () => {
    const liveMix = normalizeLoraMix(state.lora_mix);
    if (badge) {
      badge.textContent = badgeText(liveMix);
      badge.className = `ais-mix-badge${liveMix.on ? " on" : ""}`;
    }
    if (sliderEl) sliderEl.value = String(liveMix.limit);
    if (numEl) numEl.value = String(liveMix.limit);
    for (const [val, btn] of presetEls) {
      btn.className = `ais-mix-preset${Math.abs(liveMix.limit - val) < 1e-6 ? " on" : ""}`;
    }
    for (const item of state.loras || []) {
      const el = item?.name ? baseStrengthEls.get(item.name) : null;
      if (el) el.textContent = fmt2(item.strength);
    }
    for (const [name, els] of stepRows) {
      const [start, end] = liveMix.steps[name] || [0, 100];
      const known = STEP_PRESET_ITEMS.some((item) => item.value === stepPresetValue(start, end));
      els.preset.value = known ? stepPresetValue(start, end) : STEP_CUSTOM;
      els.start.value = String(start);
      els.end.value = String(end);
      els.fill.style.left = `${start}%`;
      els.fill.style.width = `${Math.max(0, end - start)}%`;
      els.row.classList.toggle("bad", end <= start);
      els.row.classList.toggle("whole", start === 0 && end === 100);
    }
    const { summary, notes } = previewLines(state, view.loras);
    const ranged = liveMix.on && liveMix.steps_on;
    stripWrap.hidden = !ranged;
    if (!ranged) {
      previewEl.textContent = summary;
      notesEl.replaceChildren(...[...lateRoleNotes(state, view.loras), ...notes].map((line) => h("div", { class: "ais-note" }, line)));
      return;
    }
    const segments = segmentPreview(state, view.loras);
    stripLabel.textContent = `구간별 적용 순서 (${segments.steps}스텝 기준)`;
    stripEl.replaceChildren(...segments.strip.map((item) => {
      const seg = h("div", { class: "ais-mix-seg", title: item.label }, item.label);
      seg.style.flexGrow = String(item.grow);
      return seg;
    }));
    previewEl.replaceChildren(...segments.lines.map((line) =>
      h("div", { class: "ais-mix-seg-line" }, h("span", { class: "ais-mix-seg-head" }, line.head), line.body)));
    notesEl.replaceChildren(...[...stepNotes(state, view, segments), ...notes].map((line) => h("div", { class: "ais-note" }, line)));
  };

  const write = (mutate, rerender = false) => {
    writing = true;
    try {
      view.set((s) => {
        s.lora_mix = normalizeLoraMix(s.lora_mix);
        mutate(s.lora_mix, s);
        state = s;
      }, rerender);
    } finally {
      writing = false;
    }
    if (!rerender) refresh();
  };

  view.memory.loraMixRefresh = () => { if (!writing) refresh(); };

  const normSelect = select(NORM_ITEMS, mix.norm, (value) => write((m) => { m.norm = value; }, true), {
    title: NORM_TITLE,
    "aria-label": "LoRA Mix 정규화 방식",
    "data-mix-norm": "",
  });

  const limitDisabled = mix.norm === "off";
  sliderEl = h("input", {
    type: "range",
    class: "ais-mix-range",
    min: LORA_MIX_LIMIT_MIN,
    max: LORA_MIX_LIMIT_MAX,
    step: 0.05,
    value: String(mix.limit),
    disabled: limitDisabled || undefined,
    title: LIMIT_TITLE,
    "aria-label": "LoRA Mix 상한 슬라이더",
    onInput: (e) => {
      const next = clampLimit(e.target.value);
      write((m) => { m.limit = next; });
    },
  });
  numEl = numberBox(mix.limit, (number) => {
    const next = clampLimit(number);
    numEl.value = String(next);
    write((m) => { m.limit = next; });
  }, { min: LORA_MIX_LIMIT_MIN, max: LORA_MIX_LIMIT_MAX, step: 0.05, width: 56, title: LIMIT_TITLE, disabled: limitDisabled });
  presetEls = LORA_MIX_LIMIT_PRESETS.map((val) => {
    const btn = h("button", {
      type: "button",
      class: `ais-mix-preset${Math.abs(mix.limit - val) < 1e-6 ? " on" : ""}`,
      disabled: limitDisabled || undefined,
      "data-mix-preset": String(val),
      onClick: () => write((m) => { m.limit = val; }),
    }, fmtLimit(val));
    return [val, btn];
  });

  const limitRow = h("div", { class: `ais-mix-limit-wrap${limitDisabled ? " dim" : ""}` },
    row("상한", sliderEl, numEl),
    h("div", { class: "ais-mix-presets" }, presetEls.map(([, btn]) => btn)));

  const options = h("div", { class: "ais-mix-opts" },
    optionPill(mix.equalize, "||ΔW|| 크기 맞춤", EQUALIZE_TITLE, () => write((m) => { m.equalize = !m.equalize; }, true), "equalize"),
    optionPill(mix.emphasis, "프롬프트 강조 → 비중", EMPHASIS_TITLE, () => write((m) => { m.emphasis = !m.emphasis; }, true), "emphasis"),
    optionPill(mix.fit, "항상 상한 맞춤 (fit)", FIT_TITLE, () => write((m) => { m.fit = !m.fit; }, true), "fit"),
    optionPill(mix.order_free_dora, "DoRA 순서 무관 합산", DORA_TITLE, () => write((m) => { m.order_free_dora = !m.order_free_dora; }, true), "order_free_dora"),
    optionPill(mix.steps_on, "스텝 구간 (순차 적용)", STEPS_TITLE, () => write((m) => { m.steps_on = !m.steps_on; }, true), "steps_on"));

  /** Writes one LoRA's range (the whole run = no entry); the card follows in place, the boxes keep the focus. */
  const setRange = (name, change) => write((m) => {
    const [start, end] = change(m.steps[name] || [0, 100]);
    if (start === 0 && end === 100) delete m.steps[name];
    else m.steps[name] = [start, end];
  });
  const stepRow = (item, face) => {
    const [start, end] = mix.steps[item.name] || [0, 100];
    const preset = select(STEP_PRESET_ITEMS, STEP_CUSTOM, (value) => {
      const picked = LORA_MIX_STEP_PRESETS.find(([, a, b]) => stepPresetValue(a, b) === value);
      if (picked) setRange(item.name, () => [picked[1], picked[2]]); // 직접: the boxes are the control
    }, { "aria-label": `${face.text} 스텝 구간 프리셋`, "data-mix-step-preset": item.name, title: STEP_ROW_TITLE });
    const startBox = numberBox(start, (number) => setRange(item.name, ([, to]) => [clampPercent(number), to]),
      { min: 0, max: 100, step: 5, width: 42, title: STEP_ROW_TITLE });
    startBox.setAttribute("data-mix-step-start", item.name);
    startBox.setAttribute("aria-label", `${face.text} 스텝 구간 시작 %`);
    const endBox = numberBox(end, (number) => setRange(item.name, ([from]) => [from, clampPercent(number)]),
      { min: 0, max: 100, step: 5, width: 42, title: STEP_ROW_TITLE });
    endBox.setAttribute("data-mix-step-end", item.name);
    endBox.setAttribute("aria-label", `${face.text} 스텝 구간 끝 %`);
    const fill = h("div", { class: "ais-mix-step-fill", "data-mix-step-fill": item.name });
    const line = h("div", { class: "ais-mix-step-row", "data-mix-steps": item.name },
      h("span", {}, "스텝"), preset, h("div", { class: "ais-mix-step-bar" }, fill), startBox, h("span", { class: "ais-mix-step-sep" }, "~"), endBox, h("span", {}, "%"));
    stepRows.set(item.name, { row: line, preset, start: startBox, end: endBox, fill });
    return line;
  };

  const applyAllRow = row("전체 자동 묶기",
    pill(mix.apply_all, () => write((m) => { m.apply_all = !m.apply_all; }, true), {
      on: "전체 → style",
      off: "개별 지정만",
      title: APPLY_ALL_TITLE,
    }));

  const enabledLoras = (state.loras || []).filter((item) => item && item.on && item.name);
  const perLora = enabledLoras.length
    ? h("div", { class: "ais-mix-loras" },
        h("div", { class: "ais-mix-lora-cols" },
          h("span", {}, "LoRA"),
          h("span", { class: "ais-mix-col-r", title: "위 LoRA 카드에 설정된 기본 세기 (Mix를 꺼도 그대로 유지됨)" }, "기본"),
          h("span", { class: "ais-mix-col-r", title: SHARE_TITLE }, "비중"),
          h("span", { title: "ANIMA DiT 40블록 층별 역할 분리 (얼굴·구조 vs 옷·피부 표면 광택 vs 5구간 탐색)" }, "블록 역할"),
          h("span", {}, "그룹")),
        enabledLoras.map((item) => {
          const face = rowFace(item.name, view.loras);
          const current = mix.groups[item.name] || "";
          const currentBlock = mix.blocks[item.name] || "";
          const excluded = current === "off" || (!mix.apply_all && !current);
          const shareVal = Object.hasOwn(mix.shares, item.name) ? mix.shares[item.name] : 1.0;
          const items = groupOptions(mix.apply_all);
          if (current && !items.some((opt) => opt.value === current)) items.push({ value: current, label: current });
          const blkItems = blockRoleOptions();
          const baseEl = h("span", { class: "ais-mix-lora-w", title: "위 LoRA 스택의 기본 세기" }, fmt2(item.strength));
          baseStrengthEls.set(item.name, baseEl);
          const shareBox = numberBox(shareVal, (number) => {
            const next = clampShare(number);
            shareBox.value = String(next);
            write((m) => {
              if (Math.abs(next - 1.0) < 1e-6) delete m.shares[item.name];
              else m.shares[item.name] = next;
            });
          }, {
            min: LORA_MIX_SHARE_MIN,
            max: LORA_MIX_SHARE_MAX,
            step: 0.05,
            width: 52,
            title: SHARE_TITLE,
            disabled: excluded,
          });
          shareBox.setAttribute("data-mix-share", item.name);
          shareBox.setAttribute("aria-label", `${face.text} 믹스 비중`);
          const blkSelect = select(blkItems, currentBlock, (value) => write((m) => {
            if (value) m.blocks[item.name] = value;
            else delete m.blocks[item.name];
          }), {
            "aria-label": `${face.text} 블록 역할`,
            "data-mix-block": item.name,
            title: "ANIMA 블록 층 분리: 얼굴·구조(5~19번 블록만 ON) ↔ 표면·광택(얼굴 블록 0 보호 + 표면·옷 광택만 ON)",
            disabled: excluded || undefined,
          });
          const main = h("div", { class: `ais-mix-lora-row${excluded ? " off" : ""}`, "data-mix-lora": item.name },
            h("span", { class: `ais-mix-lora-name${face.missing ? " missing" : ""}`, title: face.title }, face.text),
            baseEl,
            shareBox,
            blkSelect,
            select(items, current, (value) => write((m) => {
              if (value) m.groups[item.name] = value;
              else delete m.groups[item.name];
            }, true), { "aria-label": `${face.text} 믹스 그룹`, "data-mix-group": item.name, title: "이 LoRA가 속할 mix 그룹 (제외 = 기본 세기 그대로 적용)" }));
          // the step range is its own line under the row: a LoRA kept out of the cap takes one too
          return mix.steps_on ? h("div", { class: "ais-mix-lora-item" }, main, stepRow(item, face)) : main;
        }))
    : null;

  const body = h("div", { class: `ais-nb ais-mix-body${mix.on ? "" : " idle"}` },
    row("정규화 방식", normSelect),
    limitRow,
    options,
    applyAllRow,
    perLora,
    stripWrap,
    previewEl,
    notesEl);

  refresh();
  return h("div", { class: "ais-node ais-mix-card", "data-lora-mix": "" }, head, body);
}
