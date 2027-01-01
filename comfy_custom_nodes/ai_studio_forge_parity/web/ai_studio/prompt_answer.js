// Anima studio: reads the prompts out of an LLM's answer, for the prompt list (prompt_list.js putFound).
// With code blocks in it the prompts are in them, each under the title above it, and the rest is talk. Without one the answer is taken
// apart at its strongest mark: a number, else a heading, a bold title, a bullet, else an empty line.
// No DOM and no side effects (ComfyUI also loads this file as an extension).

const WHO = /^(?:\d+\+?\s*)?(?:boys?|girls?|others?|m[ae]n|wom[ae]n|people)$|^multiple (?:boys|girls|others)$|^no humans$/i;
const partsOf = (text) => text.split(",").map((part) => part.trim()).filter(Boolean);
const isPeople = (text) => partsOf(text).length > 0 && partsOf(text).every((part) => WHO.test(part) || /^solo$/i.test(part));

/** Whether a prompt says itself how many people are in it, `(1boy:1.2)` too: an 인물 수 next to it would say it twice, or another one. */
export const saysHowMany = (prompt) => partsOf(prompt).some((part) => WHO.test(part.replace(/^[([{]+|(?::[\d.]+)?[)\]}]+$/g, "").trim()));

const FENCE = /^(?:`{3,}|~{3,})/;
const RULE = /^(?:-{3,}|\*{3,}|_{3,}|={3,})$/;
// "1. ", "(2) ", "③", and "프롬프트 1:", which is a number too.
const NUMBER = /^(?:\(?\d{1,3}[.)]\s+|[①-⑳]\s*|\d\uFE0F?\u20E3\s*|(?:prompt|scene|option|version|프롬프트|장면|옵션|버전|그림|이미지|컷)\s*#?\d{1,3}(?=\s*(?:[:：.)–—-]|\*\*|\(|$))\s*[:：.)–—-]?\s*)/i;
// "Prompt:" begins the prompt; "Negative prompt:" and an infotext's "Steps:" end it.
const BEGINS = /^(?:[-*•]\s+)?(?:\*\*)?\s*(?:\p{L}[\p{L}'-]*\s+){0,4}(?:positive|prompt|포지티브|긍정|프롬프트)\s*(?:\*\*)?\s*[:：]\s*(?:\*\*)?\s*(.*)$/iu;
const ENDS = /^(?:[-*•]\s+)?(?:\*\*)?\s*(?:negative|네거티브|부정|steps)[^:：,]{0,20}[:：]\s*(?:\*\*)?\s*(.*)$/iu;
const NEGATIVE = /^[#*•\s\d.)-]*(?:common\s+|공통\s*)?(?:negative|네거티브|부정)/i; // the line above a code block
const LABEL = /^(?:positive|prompt|포지티브|긍정|프롬프트)(?:\s*(?:prompt|프롬프트))?$/i; // such a title names nothing
// What is said around the prompts: "Here are two:", "필요하면 더 만들어 드릴게요!"
const TALK = /(?:[:：!?]|(?:요|니다|니까|죠)[.!?~…)]*)$|^(?:here(?:'s| is| are)|sure|certainly|of course|let me know|feel free|if you|i hope|i can|i've|would you|want me)\b|^(?:tips?|notes?|참고|팁|주의|설명)\s*[:：]/i;

const LEVEL = Object.freeze({ number: 4, heading: 3, bold: 2, bullet: 1 });
const TITLE_LIMIT = 60;

const clean = (text) => text.replaceAll("**", "").replaceAll("`", "").replace(/^\*([^*]+)\*$/, "$1").trim();

/**
 * How a line begins a prompt, null when it does not: `{level, sure, title, people, rest, text}`. `sure`: it is a title whatever follows,
 * `rest`: the words behind the title on the same line, `text`: the line without its marks.
 */
function markOf(line) {
  let text = line;
  const take = (pattern) => {
    const [found = ""] = pattern.exec(text) || [];
    text = text.slice(found.length);
    return found !== "";
  };
  const heading = take(/^#{1,6}\s+/);
  const bullet = !heading && take(/^[-*•]\s+/);
  let bold = take(/^\*\*\s*/);
  const number = take(NUMBER);
  if (number && !bold) bold = take(/^\*\*\s*/);
  const label = BEGINS.exec(text) || ENDS.exec(text);
  if (label && !number) return null;
  let level = number ? LEVEL.number : heading ? LEVEL.heading : bullet ? LEVEL.bullet : bold ? LEVEL.bold : 0;
  let [title, people, rest] = [text, "", ""];
  if (label) [title, rest] = ["", BEGINS.exec(text)?.[1] || ""];
  else if (bold) {
    const end = text.indexOf("**");
    const inner = end < 0 ? text : text.slice(0, end);
    const [, bracket = "", colon, behind] = /^\s*(\([^()]*\))?\s*([:：–—-])?\s*(.*)$/.exec(end < 0 ? "" : text.slice(end + 2));
    const counted = bracket !== "" && isPeople(bracket.slice(1, -1));
    if (behind && !colon && !counted && !/[:：]\s*$/.test(inner)) { // a sentence with a bold beginning
      if (level === LEVEL.bold) return null;
      bold = false;
    } else {
      title = `${inner.replace(/\s*[:：]\s*$/, "")}${counted ? "" : ` ${bracket}`}`;
      if (counted) people = bracket.slice(1, -1).trim();
      rest = behind;
    }
  } else if (level && !heading) { // "1. 제목: upper body, rain"
    const named = /^([^,:：()]{1,40}?\s*(?:\([^()]*\))?)\s*[:：]\s+(.+,.+)$/.exec(text);
    if (named) [title, rest] = [named[1], named[2]];
  }
  title = clean(title);
  const inside = people ? null : /^(.*?)\s*\(([^()]*)\)\s*[:：]?$/.exec(title);
  if (inside && isPeople(inside[2])) [title, people] = [inside[1], inside[2].trim()];
  if (!level) { // no mark at all, but "제목 (1boy)" is a title
    if (!people || title.includes(",") || title.length > TITLE_LIMIT) return null;
    level = LEVEL.bold;
  }
  if (LABEL.test(title)) title = "";
  if (!number && !title && !people && !rest) return null;
  return { level, sure: bold || heading || people !== "" || rest !== "", title, people, rest, text: clean(text) };
}

/** Lines -> paragraphs; the first is what stands right under the title, if anything. A label and its words stay together. */
function paragraphsOf(lines) {
  const out = [[]];
  for (const line of lines) {
    const last = out.at(-1).at(-1);
    if (line) out.at(-1).push(line);
    else if (!last || (BEGINS.exec(last) || ENDS.exec(last))?.[1] !== "") out.push([]);
  }
  return out;
}

const isTalk = (paragraph) => TALK.test(paragraph.join(" "));

/** The prompt in some paragraphs: from its label on when it has one, without the negative prompt and an infotext's settings. */
function wordsOf(paragraphs) {
  let out = [];
  let reading = true;
  for (const line of paragraphs.flat()) {
    const begins = ENDS.test(line) ? null : BEGINS.exec(line);
    if (begins) [out, reading] = [[begins[1]], true];
    else if (ENDS.test(line)) reading = false;
    else if (reading) out.push(line);
  }
  return out.map(clean).filter(Boolean).join(" ");
}

/** Tags ("upper body, rain, …") or a sentence. */
const isTags = (text) => partsOf(text).length > 1 && partsOf(text)[0].split(/\s+/).length <= 4;

/** Prompts without titles, a paragraph each; one written the other way than the first (a sentence under the tags) goes on with the one above it. */
function loosePrompts(paragraphs) {
  const out = [];
  for (const words of paragraphs.map((paragraph) => wordsOf([paragraph])).filter(Boolean)) {
    if (!out.length || isTags(words) === isTags(out[0])) out.push(words);
    else out.push(`${out.pop()} ${words}`);
  }
  return out.map((prompt) => ({ title: "", people: "", prompt }));
}

/** The prompts of a text without code blocks. */
function readText(lines) {
  const marks = lines.map((line) => (line ? markOf(line) : null));
  const level = Math.max(0, ...marks.map((mark) => mark?.level ?? 0));
  const items = [{ mark: null, lines: [] }];
  lines.forEach((line, index) => {
    const mark = marks[index];
    if (mark?.level === level) items.push({ mark, lines: [] });
    else if (mark?.level === LEVEL.heading) items.push({ mark: null, lines: [] }); // over a group of numbered ones
    else items.at(-1).lines.push(line);
  });
  const read = items.map(({ mark, lines: under }) => {
    const paragraphs = paragraphsOf(under);
    return { mark, paragraphs, words: mark && wordsOf(paragraphs.filter((paragraph, index) => !index || !isTalk(paragraph))) };
  });
  const bare = read.every(({ mark, words }) => !mark || !(mark.rest || words));
  return read.flatMap(({ mark, paragraphs, words }) => {
    if (!mark) {
      const said = paragraphs.filter((paragraph) => paragraph.length);
      const prompts = said.filter((paragraph) => !isTalk(paragraph) && (!level || partsOf(paragraph.join(" ")).length > 2));
      return loosePrompts(prompts.length || level ? prompts : said);
    }
    const { sure, title, people, rest, text } = mark;
    if (rest || (words && (sure || (text.length < TITLE_LIMIT && partsOf(text).length < 3)))) return [{ title, people, prompt: [clean(rest), words].filter(Boolean).join(" ") }];
    if (!words && !bare && (level === LEVEL.heading || level === LEVEL.bold)) return []; // a heading with nothing under it, where others have their prompt there
    return [{ title: "", people: "", prompt: [text, words].filter(Boolean).join(" ") }];
  });
}

/** `{blocks, outside}`: every code block as `{above, lines}` (`above`: the lines between it and the one before), and all lines that are in none. */
function takeBlocks(lines) {
  const blocks = [];
  const outside = [];
  let above = [];
  let open = null;
  for (const line of lines) {
    if (open) {
      const end = /^(.*?)(?:`{3,}|~{3,})$/.exec(line);
      open.lines.push(end ? end[1].trim() : line);
      if (end) open = null;
    } else if (FENCE.test(line)) {
      const first = line.replace(FENCE, "");
      const end = /^(.*?)(?:`{3,}|~{3,})$/.exec(first); // all of it on one line
      blocks.push({ above, lines: end ? [end[1].trim()] : first.includes(",") ? [first.trim()] : [] }); // else it is the block's language
      above = [];
      open = end ? null : blocks.at(-1);
    } else {
      above.push(line);
      outside.push(line);
    }
  }
  return { blocks, outside };
}

/** The title a code block stands under: the strongest mark above it. A note ("**포인트**: …") is none. */
function titleAbove(above) {
  const marks = above.map((line) => (line ? markOf(line) : null)).filter((mark) => mark && (mark.level === LEVEL.number || (mark.sure && !mark.rest)));
  const level = Math.max(0, ...marks.map((mark) => mark.level));
  return marks.findLast((mark) => mark.level === level) || null;
}

function readBlocks(blocks) {
  let head = null;
  return blocks.flatMap(({ above, lines }) => {
    head = titleAbove(above) || head;
    if (NEGATIVE.test(above.findLast(Boolean) || "")) return []; // the title stays for the block after it
    const title = head;
    head = null;
    if (lines.filter((line) => /^\d{1,3}[.)]\s/.test(line)).length > 1) return readText(lines); // all of them in one block
    const paragraphs = paragraphsOf(lines);
    return title ? [{ title: title.title, people: title.people, prompt: wordsOf(paragraphs) }] : loosePrompts(paragraphs);
  });
}

/** The prompts of an LLM's answer: `[{title, people, prompt}]`, `people` its 인물 수 ("1boy, solo") when the title says it. */
export function splitAnswer(text) {
  const answer = (typeof text === "string" ? text : "").replace(/<think>.*?<\/think>/gis, "");
  const lines = answer.split(/\r?\n/).map((line) => line.replace(/^\s*(?:>\s?)+/, "").trim()).map((line) => (RULE.test(line) ? "" : line));
  const { blocks, outside } = takeBlocks(lines);
  const ofBlocks = readBlocks(blocks).filter((item) => item.prompt);
  const found = ofBlocks.length ? ofBlocks : readText(outside).filter((item) => item.prompt);
  return found.map((item) => ({ ...item, prompt: item.prompt.replace(/^["“]([^"“”]*)["”]$/, "$1") }));
}
