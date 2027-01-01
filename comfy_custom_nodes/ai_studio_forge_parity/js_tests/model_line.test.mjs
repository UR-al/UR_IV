// node:test for the folded 모델 · 샘플링 card's line (pack 1.41.0, web/ai_studio/model_line.js). Run: cd frontend && npm run test:pack
import assert from "node:assert/strict";
import { test } from "node:test";

import { modelLine } from "../web/ai_studio/model_line.js";
import { withDefaults } from "../web/ai_studio/studio_logic.js";

const MOSS = { unet: "moss_image_base_bf16.safetensors", te: "qwen3.5_9b.safetensors", vae: "moss_image_vae_fp32.safetensors", steps: 50, cfg: 3, shift: 5, sampler: "euler", scheduler: "sgm_uniform", moss_layer_skip: false };
const LISTS = { unets: [MOSS.unet, "sub\\anima-2.9b.safetensors"], tes: [MOSS.te], vaes: [MOSS.vae] };
const line = (state = {}, seen = {}) => modelLine(withDefaults({ ...MOSS, ...state }), { lists: LISTS, fp16: true, stream: true, skip: true, ...seen });
const text = (...args) => line(...args).map((part) => part.text).join(" · ");

test("one line says what the folded card holds: the model, what changes its pictures, the steps and the seed", () => {
  assert.equal(text(), "base bf16 · FP16 연산 · euler · 50스텝 · CFG 3 · Shift 5 · 시드 랜덤");
  assert.equal(text({ seed: 1234, cfg: 3.5, steps: 32 }), "base bf16 · FP16 연산 · euler · 32스텝 · CFG 3.5 · Shift 5 · 시드 1234");
  assert.ok(line().every((part) => !part.bad));
});

test("a switch says itself when it is not as usual", () => {
  assert.match(text({ moss_stream: false }, { fp16: false, stream: false }), /^base bf16 · fp32 stream 끔 · euler/);
  assert.match(text({ moss_layer_skip: true, moss_slg: { layers: [22, 24] } }), /FP16 연산 · 레이어 스킵 22\+24 · euler/);
  assert.match(text({ moss_layer_skip: true, moss_slg: { mode: "standard", layers: [22] } }), /표준 SLG 22 · euler/);
  assert.match(text({ moss_layer_skip: true }, { skip: false }), /FP16 연산 · euler/); // this workflow has no such node
  assert.match(text({ moss_spectrum: { on: true, flex: 0.5 } }), /Spectrum 0\.5 · euler/);
  assert.match(text({ attention: "sage" }), /Sage 어텐션 · euler/);
  assert.match(text({ forge_like: { master: true } }), /Forge처럼 · euler/);
});

test("another family has no MOSS words; a file in a folder goes by its name", () => {
  assert.equal(text({ unet: "sub\\anima-2.9b.safetensors", moss_spectrum: { on: true }, shift: 3 }), "anima-2.9b · euler · 50스텝 · CFG 3 · Shift 3 · 시드 랜덤");
});

test("what is missing comes first, marked: a fold must not hide why a run is refused", () => {
  assert.deepEqual(line({ unet: "" }).slice(0, 1), [{ text: "체크포인트 고르기", bad: true }]);
  assert.deepEqual(line({ unet: "gone.safetensors", vae: "", te: "old.safetensors" }).slice(0, 3), [{ text: "체크포인트 없음: gone", bad: true }, { text: "TE 없음: old", bad: true }, { text: "VAE 고르기", bad: true }]);
  assert.ok(line({}, { lists: {} }).every((part) => !part.bad)); // the lists are not read yet
});
