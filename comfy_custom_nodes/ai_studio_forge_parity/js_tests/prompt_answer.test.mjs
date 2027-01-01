// node:test for the reader of an LLM's answer (pack 1.41.0, web/ai_studio/prompt_answer.js), which fills the prompt list.
// Run: cd frontend && npm run test:pack
import assert from "node:assert/strict";
import { test } from "node:test";

import { saysHowMany, splitAnswer } from "../web/ai_studio/prompt_answer.js";

const found = (text) => splitAnswer(text).map(({ title, people, prompt }) => [title, people, prompt]);

test("the Muse answer: a bold numbered title with the 인물 수, then a code block with the prompt alone", () => {
  assert.deepEqual(found([
    "**1. 빗속 네온 거리** (1boy)", "```", "upper body, rain, A man (smiling) under a neon sign.", "```", "",
    "**2. 도서관의 지도** (2boys)", "```text", "full body, map, Two men argue.", "```",
  ].join("\r\n")), [
    ["빗속 네온 거리", "1boy", "upper body, rain, A man (smiling) under a neon sign."],
    ["도서관의 지도", "2boys", "full body, map, Two men argue."],
  ]);
});

test("words around code blocks are no prompts and no titles", () => {
  assert.deepEqual(found("네, 두 개 만들었어요.\n\n### 1. 눈 오는 포장마차 (1boy)\n```\ncowboy shot,\nsnowing\n```\n이건 옆모습입니다.\n\n아래 것도 써 보세요:\n```\nfull body, beach\n```\n\n필요하면 더 만들게요."),
    [["눈 오는 포장마차", "1boy", "cowboy shot, snowing"], ["", "", "full body, beach"]]);
  assert.deepEqual(found("```\njust one\n```"), [["", "", "just one"]]);
  assert.deepEqual(found("**제목만** (1girl)\n```\nnever closed, still read"), [["제목만", "1girl", "never closed, still read"]]);
});

test("the 인물 수 is the bracket that says how many; another bracket is part of the title", () => {
  const of = (line) => found(`${line}\n\`\`\`\nx\n\`\`\``)[0].slice(0, 2);
  assert.deepEqual(of("**3. 링 위의 한 방 (수정본)** (1boy, 1girl)"), ["링 위의 한 방 (수정본)", "1boy, 1girl"]);
  assert.deepEqual(of("**4. 정원 (세로)**"), ["정원 (세로)", ""]);
  assert.deepEqual(of("**5. 둘이서 (2boys)**"), ["둘이서", "2boys"]);
  assert.deepEqual(of("6) 혼자 (1boy, solo)"), ["혼자", "1boy, solo"]);
  assert.deepEqual(of("## 풍경 (no humans)"), ["풍경", "no humans"]);
});

test("without code blocks: a numbered title and the words under it, or every paragraph one prompt", () => {
  assert.deepEqual(found("1. 해변 (1boy)\nfull body, beach\nwaves\n\n2) 산\ncowboy shot, mountain"), [["해변", "1boy", "full body, beach waves"], ["산", "", "cowboy shot, mountain"]]);
  assert.deepEqual(found("upper body, rain\n\nfull body, beach"), [["", "", "upper body, rain"], ["", "", "full body, beach"]]);
  assert.deepEqual(found("one line, only"), [["", "", "one line, only"]]);
  assert.deepEqual(found("  \n\n "), []);
});

test("numbered prompts without titles lose their number, and a bold title may share the prompt's line", () => {
  const long = "upper body, three quarter view, black hair, short hair, yellow eyes, looking at viewer, smirk";
  assert.deepEqual(found(`1. ${long}\n2. ${long}, night`), [["", "", long], ["", "", `${long}, night`]]);
  assert.deepEqual(found("1. **비 오는 거리** (1boy): upper body, rain\n2. **해변**: full body, beach"), [["비 오는 거리", "1boy", "upper body, rain"], ["해변", "", "full body, beach"]]);
  assert.deepEqual(found("1. upper body, rain, night\n2. full body, beach, sunset"), [["", "", "upper body, rain, night"], ["", "", "full body, beach, sunset"]]); // commas: a prompt, not a title
});

test("a prompt that starts with a number of its own stays whole", () => {
  assert.deepEqual(found("1boy, upper body, rain"), [["", "", "1boy, upper body, rain"]]);
  assert.deepEqual(found("2.5d style, upper body"), [["", "", "2.5d style, upper body"]]);
  assert.deepEqual(found("```\n3. not a list, inside a block\n```"), [["", "", "3. not a list, inside a block"]]);
});

// ------------------------------------------------------------------------------------------- other ways to write a list

test("a title with its colon inside the bold: one prompt a line, the title out of the words", () => {
  const two = [["Rainy street", "", "upper body, rain, neon, night"], ["Library", "", "full body, map, table"]];
  assert.deepEqual(found("1. **Rainy street:** upper body, rain, neon, night\n2. **Library:** full body, map, table"), two);
  assert.deepEqual(found("1. **Rainy street:** upper body, rain, neon, night\n\n2. **Library:** full body, map, table"), two);
  assert.deepEqual(found("**Rainy street:** upper body, rain, neon, night\n**Library:** full body, map, table"), two);
  assert.deepEqual(found("**1. 빗속 거리 (1boy):** upper body, rain, neon\n**2. 도서관 (2boys):** full body, map, table"),
    [["빗속 거리", "1boy", "upper body, rain, neon"], ["도서관", "2boys", "full body, map, table"]]);
});

test("프롬프트 1 and Prompt 1 are numbers, not titles", () => {
  assert.deepEqual(found("**Prompt 1:** upper body, rain, neon\n**Prompt 2:** full body, map, table"), [["", "", "upper body, rain, neon"], ["", "", "full body, map, table"]]);
  assert.deepEqual(found("### 프롬프트 1: 빗속 거리 (1boy)\n```txt\nupper body, rain\n```\n\n---\n\n### 프롬프트 2\n```txt\nfull body, beach\n```"),
    [["빗속 거리", "1boy", "upper body, rain"], ["", "", "full body, beach"]]);
});

test("a short numbered line with no words under it is the prompt itself", () => {
  assert.deepEqual(found("1. A man stands in the rain under a neon sign.\n2. A woman reads in a quiet library.\n3. upper body, rain"),
    [["", "", "A man stands in the rain under a neon sign."], ["", "", "A woman reads in a quiet library."], ["", "", "upper body, rain"]]);
  assert.deepEqual(found("1. (1girl:1.2), rain\n2. 해변, full body (sun:1.1)"), [["", "", "(1girl:1.2), rain"], ["", "", "해변, full body (sun:1.1)"]]);
  assert.deepEqual(found("- upper body, rain, neon\n- full body, map, table"), [["", "", "upper body, rain, neon"], ["", "", "full body, map, table"]]);
});

test("other ways to write a number, and a model's thinking in front of its answer", () => {
  const two = [["", "", "upper body, rain, neon"], ["", "", "full body, map, table"]];
  for (const [one, other] of [["(1) ", "(2) "], ["① ", "② "], ["1\uFE0F\u20E3 ", "2\uFE0F\u20E3 "]]) assert.deepEqual(found(`${one}upper body, rain, neon\n${other}full body, map, table`), two, one);
  assert.deepEqual(found("<think>\nTwo prompts, one with rain, one with a map.\n\n1. rain, neon\n2. map, table\n</think>\n\n1. upper body, rain, neon\n2. full body, map, table"), two);
});

test("backticks and bold marks around the words are not words", () => {
  assert.deepEqual(found("1. `upper body, rain, neon`\n2. **비 오는 거리** (1boy): `full body, map`"), [["", "", "upper body, rain, neon"], ["비 오는 거리", "1boy", "full body, map"]]);
  assert.deepEqual(found("**upper body**, rain, neon, night"), [["", "", "upper body, rain, neon, night"]]);
});

test("a prompt of two paragraphs under a title stays one; the talk before and behind is left out", () => {
  assert.deepEqual(found([
    "Here are two prompts for you:", "", "### 1. 해변 (1boy)", "full body, beach, waves", "", "A man walks along the shore at dusk.", "",
    "### 2. 산 (1girl)", "cowboy shot, mountain", "", "필요하면 더 만들어 드릴게요!",
  ].join("\n")), [["해변", "1boy", "full body, beach, waves A man walks along the shore at dusk."], ["산", "1girl", "cowboy shot, mountain"]]);
  assert.deepEqual(found("두 개 만들었어요.\n\nupper body, rain, neon\n\nfull body, beach, sunset\n\nLet me know if you want more!"), [["", "", "upper body, rain, neon"], ["", "", "full body, beach, sunset"]]);
  assert.deepEqual(found("upper body, rain, neon\n\n1. full body, beach, sunset\n2. cowboy shot, forest, fog").map(([, , prompt]) => prompt),
    ["upper body, rain, neon", "full body, beach, sunset", "cowboy shot, forest, fog"]); // words that look like a prompt are never dropped
});

test("prompts written in Korean are prompts too", () => {
  assert.deepEqual(found("1. 비 오는 거리의 남자\n2. 도서관에서 책 읽는 여자"), [["", "", "비 오는 거리의 남자"], ["", "", "도서관에서 책 읽는 여자"]]);
});

test("the negative prompt of an answer is no prompt to draw", () => {
  assert.deepEqual(found("**1. 비** (1boy)\nPositive:\n```\nupper body, rain\n```\nNegative prompt:\n```\nbad hands\n```\n**2. 해변**\n```\nfull body, beach\n```"),
    [["비", "1boy", "upper body, rain"], ["해변", "", "full body, beach"]]);
  assert.deepEqual(found("1. 비 (1boy)\nPrompt: upper body, rain\nNegative prompt: bad hands,\nlowres\n\n2. 해변\nfull body, beach"), [["비", "1boy", "upper body, rain"], ["해변", "", "full body, beach"]]);
  assert.deepEqual(found("```\nupper body, rain\nNegative prompt: bad hands\nSteps: 50, Sampler: Euler\n```"), [["", "", "upper body, rain"]]);
});

test("code blocks: one on a single line, one with several prompts in it, a note under the title", () => {
  assert.deepEqual(found("**1. 비** (1boy)\n```upper body, rain, neon```\n**2. 해변** (1girl)\n```full body, beach```"), [["비", "1boy", "upper body, rain, neon"], ["해변", "1girl", "full body, beach"]]);
  const three = [["", "", "upper body, rain"], ["", "", "full body, map"], ["", "", "cowboy shot, beach"]];
  assert.deepEqual(found("```\n1. upper body, rain\n2. full body, map\n3. cowboy shot, beach\n```"), three);
  assert.deepEqual(found("```text\nupper body, rain\n\nfull body, map\n\ncowboy shot, beach\n```"), three);
  assert.deepEqual(found("**1. 긴 프롬프트** (1boy)\n```\nupper body, rain\n\nA man waits.\n```"), [["긴 프롬프트", "1boy", "upper body, rain A man waits."]]);
  assert.deepEqual(found("**1. 빗속 거리** (2boys)\n**포인트**: 네온 반사\n```\nupper body, rain\n```"), [["빗속 거리", "2boys", "upper body, rain"]]);
  assert.deepEqual(found("**1. 비, 네온, 우산, 밤** (2boys)\n```\nupper body, rain\n```"), [["비, 네온, 우산, 밤", "2boys", "upper body, rain"]]);
});

test("whether a prompt says how many people are in it, wherever it says so", () => {
  for (const prompt of ["1girl, rain", "masterpiece, best quality, 2boys, rain", "rain, (1boy:1.2), night", "no humans, sea", "multiple boys", "6+girls, stage"]) assert.equal(saysHowMany(prompt), true, prompt);
  for (const prompt of ["solo, rain", "A man stands in the rain.", "boyish smile, rain", ""]) assert.equal(saysHowMany(prompt), false, prompt);
});
