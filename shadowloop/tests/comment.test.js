import { test } from "node:test";
import assert from "node:assert/strict";
import { correctionComment } from "../src/lib/comment.js";

test("AI の添削文があればそのまま使う", () => {
  assert.equal(
    correctionComment({ type: "IMPROVE", comment: "そのまま" }),
    "そのまま",
  );
});

test("添削文がない Development は「あなたの発音 → 正しい発音 → 理由」の順に組み立てる", () => {
  const text = correctionComment({
    type: "IMPROVE",
    pronunciationGuide: {
      heardKatakana: "ゲットイット",
      katakana: "ゲリッ",
      explanation: "t が母音にはさまれてフラップTになるためです。",
    },
  });
  assert.equal(
    text,
    "あなたは[ゲットイット]のように発音しています。そうではなく、正しくは[ゲリッ]です。t が母音にはさまれてフラップTになるためです。",
  );
});

test("聞こえた音が分からないときは、正しい発音と理由だけ", () => {
  const text = correctionComment({
    type: "IMPROVE",
    pronunciationGuide: {
      heardKatakana: "",
      katakana: "エン",
      explanation: "and の弱形です。",
    },
  });
  assert.equal(text, "正しくは[エン]です。and の弱形です。");
});
