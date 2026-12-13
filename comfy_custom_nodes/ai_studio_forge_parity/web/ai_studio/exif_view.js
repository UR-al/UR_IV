// Anima studio: the EXIF panel next to XYZ 비교 (Forge's PNG Info): the gallery's picked image, or a file dropped on the
// panel or opened with its button, and the text that file carries.
// When an image carries A1111/Forge `parameters` infotext, renders structured visual cards (XYZ cell badge, automatic
// diff against the previous or pinned image, LoRA / Mix / Routed table, 2-column core settings, clean prompts) with a
// one-click 요약/원문 toggle. Nothing here is saved with the workflow.
// Pure ES module: nothing runs at import (ComfyUI also loads this file as an extension).
import { diffInfotext, parseInfotext } from "./exif_format.js";
import { guardCanvasKeys, h, pill } from "./studio_dom.js";
import { INFOTEXT_KEYS, readImageInfo } from "./studio_exif.js";
import { imageSettings } from "./studio_settings.js";

const FOLD_CHARS = 2000; // longer text (ComfyUI's prompt and workflow JSON) starts folded; the infotext never does
const MAX_SHOWN = 1024 * 1024; // a textarea takes seconds to lay out past a few MB and stops answering near 100 MB
const MESSAGES = Object.freeze({
  empty: "이미지를 여기에 놓거나 갤러리에서 고르기",
  noInfo: "이 이미지엔 생성 정보가 없음",
  noFormat: "PNG · JPEG · WebP 만 읽음",
  failed: "이미지를 읽지 못함",
});
const PULL_TITLE = "이 이미지를 만들 때의 제어판과 XYZ 설정을 그대로 되돌림 (탭과 i2i 이미지는 지금 그대로). Forge 이미지는 생성 정보에 적힌 것만";
const PULL_NONE = "가져올 생성 정보가 있는 이미지를 고르기";

const keepFromComfy = (event) => {
  event.preventDefault();
  event.stopPropagation(); // ComfyUI's document listener would open the file as a workflow
};

function copyText(text, button) {
  if (!text) return;
  globalThis.navigator?.clipboard?.writeText?.(text).catch(() => {});
  if (!button) return;
  const prev = button.textContent;
  button.textContent = "복사됨";
  setTimeout(() => { button.textContent = prev; }, 1000);
}

export class ExifView {
  /**
   * `ctx`: `imageUrl(ref)`, `readImage(ref)` (the file's bytes as an ArrayBuffer, null when the server has none),
   * `pullSettings(settings)` (settings: studio_settings.imageSettings).
   */
  constructor(widget, ctx) {
    this.ctx = ctx;
    this.shown = null; // {name, url, info, record, parsed}; info: null while reading, `{failed: true}` when that failed
    this.previous = null; // {name, parsed} of the previously viewed structured image
    this.pinned = null; // {name, parsed} when the user pins a baseline image for multi-cell XYZ comparison
    this.rawMode = false; // false = 요약 카드 보기, true = 원문 텍스트 보기
    this.bigImage = false; // compact thumbnail by default (gallery stage already shows it big); click expands
    this.reading = 0; // only the newest read may draw
    this.fileUrl = ""; // the object URL of a dropped or opened file
    this.element = guardCanvasKeys(h("div", { // Delete on a focused button must not delete this node
      class: "ais-root ais-exif",
      onDragover: keepFromComfy,
      onDrop: (event) => {
        keepFromComfy(event);
        const file = event.dataTransfer?.files?.[0];
        if (file) this.openFile(file);
      },
    }));
    this.picker = h("input", {
      type: "file",
      accept: "image/png,image/jpeg,image/webp",
      hidden: true,
      onChange: (event) => {
        const file = event.target.files?.[0];
        event.target.value = ""; // the same file can be opened again
        if (file) this.openFile(file);
      },
    });
    this.render();
  }

  onStudioEvent(type, payload) {
    if (type === "selected") this.showImage(payload.image, payload.record || null);
  }

  dispose() {
    this.reading += 1;
    this.setFileUrl("");
  }

  setFileUrl(url) {
    if (this.fileUrl) URL.revokeObjectURL(this.fileUrl);
    this.fileUrl = url;
  }

  showImage(ref, record = null) {
    this.setFileUrl("");
    if (!ref) {
      this.reading += 1;
      this.shown = null;
      this.render();
      return;
    }
    this.show(ref.filename, this.ctx.imageUrl(ref), () => this.ctx.readImage(ref), record);
  }

  openFile(file) {
    this.setFileUrl(URL.createObjectURL(file));
    this.bigImage = true; // an external file is not on the gallery stage, so start larger
    this.show(file.name, this.fileUrl, () => file.arrayBuffer(), null);
  }

  async show(name, url, read, record = null) {
    if (this.shown?.parsed?.structured && this.shown.name !== name) {
      this.previous = { name: this.shown.name, parsed: this.shown.parsed };
    }
    this.reading += 1;
    const reading = this.reading;
    this.shown = { name, url, info: null, record, parsed: null };
    this.render();
    let info;
    try {
      const buffer = await read();
      info = buffer ? await readImageInfo(buffer) : { failed: true };
    } catch {
      info = { failed: true };
    }
    if (reading !== this.reading) return;
    this.shown.info = info;
    this.shown.settings = info.entries ? imageSettings(info.entries) : null;
    const mainEntry = (info.entries || []).find((entry) => INFOTEXT_KEYS.includes(entry.key));
    this.shown.parsed = mainEntry ? parseInfotext(mainEntry.text) : null;
    this.render();
  }

  // ------------------------------------------------------------------------------------------- drawing

  /** Grey with aria-disabled, as `pill`: the mouse-over title still says why. */
  pullButton() {
    const settings = this.shown?.settings;
    return h("button", {
      type: "button",
      class: `ais-mini ${settings ? "" : "dis"}`,
      title: settings ? PULL_TITLE : PULL_NONE,
      "aria-disabled": settings ? undefined : "true",
      onClick: settings ? () => this.ctx.pullSettings(settings) : undefined,
    }, "설정 가져오기");
  }

  modeSwitch() {
    if (!this.shown?.parsed?.structured) return null;
    return pill(!this.rawMode, () => {
      this.rawMode = !this.rawMode;
      this.render();
    }, {
      on: "요약",
      off: "원문",
      title: this.rawMode ? "클릭하면 카드형 요약 + 바뀐 설정 하이라이트로 보기" : "클릭하면 원본 parameters 텍스트 그대로 보기",
    });
  }

  render() {
    this.element.replaceChildren(
      h("div", { class: "ais-nt" }, h("span", {}, "EXIF"),
        h("span", { class: "ais-head-ctl" },
          this.modeSwitch(),
          this.picker,
          h("button", { type: "button", class: "ais-mini", onClick: () => this.picker.click() }, "파일 열기"),
          this.pullButton())),
      h("div", { class: "ais-exif-body" }, this.shown ? this.details(this.shown) : h("div", { class: "ais-note" }, MESSAGES.empty)),
    );
  }

  details(shown) {
    const { name, url, info, parsed, record } = shown;
    const label = [name, info?.format].filter(Boolean).join(" · ");
    const img = h("img", {
      class: `ais-exif-image ${this.bigImage ? "big" : "compact"}`,
      src: url,
      alt: "",
      title: this.bigImage ? "클릭하면 썸네일 줄이기" : "클릭하면 미리보기 키우기",
      onClick: () => {
        this.bigImage = !this.bigImage;
        this.render();
      },
    });
    const nameEl = h("div", { class: "ais-exif-name" }, label);
    const quick = parsed?.structured
      ? h("div", { class: "ais-exif-quick" },
          [parsed.params.get("Model"), parsed.params.get("Size"), parsed.params.get("Seed") ? `Seed ${parsed.params.get("Seed")}` : ""]
            .filter(Boolean)
            .map((chip) => h("span", { class: "ais-exif-qchip" }, chip)))
      : null;
    const hero = this.bigImage
      ? h("div", { class: "ais-exif-hero-col" }, img, nameEl, quick)
      : h("div", { class: "ais-exif-hero" }, img, h("div", { class: "ais-exif-hero-meta" }, nameEl, quick));
    return [hero, ...this.body(info, parsed, record, name)];
  }

  structuredCards(parsed, record, currentName) {
    const baseline = this.pinned && this.pinned.name !== currentName
      ? { ...this.pinned, isPinned: true }
      : this.previous && this.previous.name !== currentName
        ? { ...this.previous, isPinned: false }
        : null;
    const diff = baseline ? diffInfotext(baseline.parsed, parsed) : null;
    const changedKeys = diff?.changedKeys || new Set();
    const changedLoras = diff?.changedLoras || new Set();
    const isCurrentPinned = this.pinned?.name === currentName;

    const pinBtn = h("button", {
      type: "button",
      class: `ais-exif-pin ${isCurrentPinned ? "on" : ""}`,
      title: isCurrentPinned
        ? "현재 이미지가 비교 기준으로 고정됨 (클릭하면 해제)"
        : "현재 이미지를 비교 기준으로 고정 (다른 XYZ 칸을 클릭할 때 이 이미지와 바뀐 점을 비교)",
      onClick: () => {
        this.pinned = isCurrentPinned ? null : { name: currentName, parsed };
        this.render();
      },
    }, isCurrentPinned ? "📌 기준 고정됨" : "📌 기준 고정");

    const sections = [];

    // 1. XYZ cell card (from live session record or saved Script: X/Y/Z plot params)
    const liveXyz = record?.xyz;
    if (liveXyz?.axes?.length) {
      sections.push(h("div", { class: "ais-exif-card ais-exif-xyz-card", "data-exif-xyz": "" },
        h("div", { class: "ais-exif-card-h" },
          h("span", {}, `XYZ 현재 칸 (${liveXyz.index} / ${liveXyz.total})`),
          pinBtn),
        h("div", { class: "ais-exif-xyz-axes" },
          liveXyz.axes.map((ax) => h("div", { class: "ais-exif-xyz-row" },
            h("span", { class: "ais-exif-xyz-letter" }, ax.letter),
            h("span", { class: "ais-exif-xyz-type" }, ax.type),
            h("strong", { class: "ais-exif-xyz-val" }, ax.value))))));
    } else if (parsed.xyzPlot) {
      sections.push(h("div", { class: "ais-exif-card ais-exif-xyz-card", "data-exif-xyz": "" },
        h("div", { class: "ais-exif-card-h" }, h("span", {}, "XYZ 격자 설정"), pinBtn),
        h("div", { class: "ais-exif-xyz-axes" },
          parsed.xyzPlot.map((ax) => h("div", { class: "ais-exif-xyz-row" },
            h("span", { class: "ais-exif-xyz-letter" }, ax.letter),
            h("span", { class: "ais-exif-xyz-type" }, ax.type),
            h("span", { class: "ais-exif-xyz-val" }, ax.values))))));
    }

    // 2. Automatic Diff card (vs pinned baseline or previous image)
    if (diff) {
      const baseTitle = baseline.isPinned ? `기준(${baseline.name}) 대비 바뀐 설정` : `직전 이미지 대비 바뀐 설정`;
      const body = diff.identical
        ? h("div", { class: "ais-note" }, "모든 생성 설정이 동일합니다")
        : diff.onlySeed
          ? h("div", { class: "ais-exif-diff-list" },
              diff.items.map((it) => h("div", { class: "ais-exif-diff-item seed" },
                h("span", { class: "ais-exif-diff-k" }, "시드만 변경"),
                h("span", { class: "ais-exif-diff-v" }, `${it.before} → `, h("strong", {}, it.after)))))
          : h("div", { class: "ais-exif-diff-list" },
              diff.items.map((it) => h("div", { class: `ais-exif-diff-item${it.isSeed ? " seed" : ""}` },
                h("span", { class: "ais-exif-diff-k" }, it.label),
                h("span", { class: "ais-exif-diff-v" },
                  h("span", { class: "ais-exif-old" }, it.before),
                  " → ",
                  h("strong", { class: "ais-exif-new" }, it.after)))));
      sections.push(h("div", { class: "ais-exif-card ais-exif-diff-card", "data-exif-diff": "" },
        h("div", { class: "ais-exif-card-h" },
          h("span", {}, baseTitle),
          !liveXyz && !parsed.xyzPlot ? pinBtn : null),
        body));
    } else if (!liveXyz && !parsed.xyzPlot) {
      sections.push(h("div", { class: "ais-exif-pin-row" },
        h("span", { class: "ais-note" }, "갤러리에서 다른 이미지를 고르면 바뀐 설정이 자동 표시됩니다"),
        pinBtn));
    }

    // 3. LoRA · LoRA Mix · Routed dedicated block
    if (parsed.loras.length || parsed.loraMix || parsed.routed) {
      sections.push(h("div", { class: "ais-exif-card", "data-exif-loras": "" },
        h("div", { class: "ais-exif-card-h" }, h("span", {}, `LoRA (${parsed.loras.length})`)),
        parsed.loras.length
          ? h("div", { class: "ais-exif-lora-list" }, parsed.loras.map((lora) =>
              h("div", { class: `ais-exif-lora-row${changedLoras.has(lora.name) ? " changed" : ""}` },
                h("span", { class: "ais-exif-lora-name", title: lora.name }, lora.shortName),
                lora.mix ? h("span", { class: "ais-exif-tag mix" }, `mix=${lora.mix}`) : null,
                lora.routed ? h("span", { class: "ais-exif-tag routed" }, "routed") : null,
                h("strong", { class: "ais-exif-lora-w" }, lora.strength))))
          : null,
        parsed.loraMix
          ? h("div", { class: `ais-exif-runtime${changedKeys.has("LoRA mix") ? " changed" : ""}` },
              h("span", { class: "ais-exif-rt-k" }, "LoRA Mix 적용"),
              h("span", { class: "ais-exif-rt-v" }, parsed.loraMix))
          : null,
        parsed.routed
          ? h("div", { class: `ais-exif-runtime${changedKeys.has("Routed") ? " changed" : ""}` },
              h("span", { class: "ais-exif-rt-k" }, "Routed 적용"),
              h("span", { class: "ais-exif-rt-v" }, parsed.routed))
          : null));
    }

    // 4. Core & extra settings 2-column grid
    const allSettings = [...parsed.coreItems, ...parsed.extraItems];
    if (allSettings.length) {
      sections.push(h("div", { class: "ais-exif-card", "data-exif-params": "" },
        h("div", { class: "ais-exif-card-h" }, h("span", {}, "생성 설정")),
        h("div", { class: "ais-exif-kv-grid" }, allSettings.map((item) =>
          h("div", { class: `ais-exif-kv${changedKeys.has(item.key) ? " changed" : ""}` },
            h("span", { class: "ais-exif-k" }, item.label),
            h("span", { class: "ais-exif-v", title: item.value }, item.value))))));
    }

    // 5. Clean Positive & Negative prompt cards with copy button
    if (parsed.cleanPositive) {
      let copyBtn;
      copyBtn = h("button", { type: "button", class: "ais-exif-copy", onClick: () => copyText(parsed.cleanPositive, copyBtn) }, "복사");
      sections.push(h("div", { class: `ais-exif-card${changedKeys.has("Prompt") ? " changed-box" : ""}` },
        h("div", { class: "ais-exif-card-h" }, h("span", {}, "프롬프트"), copyBtn),
        h("div", { class: "ais-exif-prompt" }, parsed.cleanPositive)));
    }
    if (parsed.negative) {
      let copyNeg;
      copyNeg = h("button", { type: "button", class: "ais-exif-copy", onClick: () => copyText(parsed.negative, copyNeg) }, "복사");
      sections.push(h("div", { class: `ais-exif-card${changedKeys.has("Negative") ? " changed-box" : ""}` },
        h("div", { class: "ais-exif-card-h" }, h("span", { class: "ais-exif-neg-title" }, "네거티브"), copyNeg),
        h("div", { class: "ais-exif-prompt neg" }, parsed.negative)));
    }

    return sections;
  }

  body(info, parsed, record, name) {
    if (!info) return [];
    if (info.failed) return [h("div", { class: "ais-note" }, MESSAGES.failed)];
    if (!info.format) return [h("div", { class: "ais-note" }, MESSAGES.noFormat)];
    if (!info.entries.length) return [h("div", { class: "ais-note" }, MESSAGES.noInfo)];

    const showStructured = Boolean(parsed?.structured && !this.rawMode);
    const structured = showStructured ? this.structuredCards(parsed, record, name) : [];

    const rawBlocks = info.entries.map(({ key, text }) => {
      const cut = text.length > MAX_SHOWN;
      const title = cut ? `${key} (앞부분만)` : key;
      const box = h("textarea", { class: "ais-f ais-exif-text", readOnly: true, value: cut ? text.slice(0, MAX_SHOWN) : text, "aria-label": key });
      if (text.length > FOLD_CHARS && !INFOTEXT_KEYS.includes(key)) {
        return h("details", { class: "ais-exif-fold" }, h("summary", {}, title), box);
      }
      return h("div", {
        class: "ais-exif-entry",
        hidden: showStructured && INFOTEXT_KEYS.includes(key) ? true : undefined,
      }, h("span", { class: "ais-label" }, title), box);
    });

    return [...structured, ...rawBlocks];
  }
}
