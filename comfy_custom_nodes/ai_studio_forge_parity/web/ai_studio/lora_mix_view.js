// Anima studio: the "LoRA Mix" card, placed right below the LoRA card in 공통 설정.
// Pure ES module (no side effects at import): draws the card and writes `state.lora_mix` through `view.set`.
// The state schema and live preview math live in lora_mix_plan.js.
import { flip } from "./ext_view.js";
import { rowFace } from "./lora_rows.js";
import {
  LORA_MIX_BLOCK_LABELS,
  LORA_MIX_LIMIT_MAX,
  LORA_MIX_LIMIT_MIN,
  LORA_MIX_LIMIT_PRESETS,
  LORA_MIX_SHARE_MAX,
  LORA_MIX_SHARE_MIN,
  loraMixPreview,
  normalizeLoraMix,
} from "./lora_mix_plan.js";
import { cardRunsFor, runOf } from "./routed_plan.js";
import { h, numberBox, pill, row, select } from "./studio_dom.js";
import { assembledPrompt } from "./studio_logic.js";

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
  return parts.join(" · ");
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
    const members = g.members
      .map((m) => {
        const blkTag = m.block ? `[${LORA_MIX_BLOCK_LABELS[m.block] || m.block}]` : "";
        return g.capped
          ? `${shortOf(m.name)}${blkTag} ${fmt2(m.written)}→${fmt2(m.applied)}`
          : `${shortOf(m.name)}${blkTag} ${fmt2(m.written)}`;
      })
      .join(", ");
    if (g.norm === "off") return `${g.group}(상한 없음): ${members}`;
    const head = g.capped
      ? `${g.group} · ${g.norm.toUpperCase()} ${fmt2(g.size)}→${fmt2(g.limit)} (×${fmt2(g.factor)})`
      : `${g.group} · ${g.norm.toUpperCase()} ${fmt2(g.size)} ≤ ${fmt2(g.limit)}`;
    return `${head}: ${members}`;
  });
  const notes = [];
  if (mix.equalize || mix.emphasis) {
    const dynamic = [mix.equalize ? "||ΔW|| 크기 맞춤" : "", mix.emphasis ? "프롬프트 강조 비중" : ""].filter(Boolean).join(" · ");
    notes.push(`※ ${dynamic}은 생성 시 실제 LoRA 파일/프롬프트를 읽어 최종 반영됩니다`);
  }
  return { summary: `실제 적용: ${parts.join(" | ")}`, notes };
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
  const previewEl = h("div", { class: "ais-mix-preview", "data-mix-preview": "" });
  const notesEl = h("div", { class: "ais-mix-notes" });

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
    const { summary, notes } = previewLines(state, view.loras);
    previewEl.textContent = summary;
    notesEl.replaceChildren(...notes.map((line) => h("div", { class: "ais-note" }, line)));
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
    optionPill(mix.order_free_dora, "DoRA 순서 무관 합산", DORA_TITLE, () => write((m) => { m.order_free_dora = !m.order_free_dora; }, true), "order_free_dora"));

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
          return h("div", { class: `ais-mix-lora-row${excluded ? " off" : ""}`, "data-mix-lora": item.name },
            h("span", { class: `ais-mix-lora-name${face.missing ? " missing" : ""}`, title: face.title }, face.text),
            baseEl,
            shareBox,
            blkSelect,
            select(items, current, (value) => write((m) => {
              if (value) m.groups[item.name] = value;
              else delete m.groups[item.name];
            }, true), { "aria-label": `${face.text} 믹스 그룹`, "data-mix-group": item.name, title: "이 LoRA가 속할 mix 그룹 (제외 = 기본 세기 그대로 적용)" }));
        }))
    : null;

  const body = h("div", { class: `ais-nb ais-mix-body${mix.on ? "" : " idle"}` },
    row("정규화 방식", normSelect),
    limitRow,
    options,
    applyAllRow,
    perLora,
    previewEl,
    notesEl);

  refresh();
  return h("div", { class: "ais-node ais-mix-card", "data-lora-mix": "" }, head, body);
}
