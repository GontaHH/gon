import { test } from "node:test";
import assert from "node:assert/strict";
import {
  phraseEvidence,
  reasonFits,
  vetImprove,
} from "../netlify/functions/analyze-shadowing.mjs";
import { alignTranscript } from "../src/lib/align.js";

const script =
  "We may disagree on the route, but we share the same destination.";
const allHeard = alignTranscript(script, script);
const improve = (targetText, guide, comment) => ({
  type: "IMPROVE",
  targetText,
  comment,
  pronunciationGuide: { features: [], ...guide },
});

test("根拠がない（全部聞き取れていて、録音メモも good）なら改善ポイントにしない", () => {
  const listening = {
    phrases: [
      {
        phrase: "We may disagree",
        status: "good",
        heard: "ウィメイ",
        note: "",
      },
    ],
  };
  const item = improve(
    "We may disagree",
    {
      katakana: "ウィメイディサグリー",
      heardKatakana: "ウィーメイディスアグリー",
      explanation: "弱形のためです。",
    },
    "x",
  );
  assert.equal(vetImprove(item, script, allHeard, listening), null);
});

test("録音メモで issue なら残し、聞こえた音と正しい音が違えば比較もそのまま", () => {
  const listening = {
    phrases: [
      {
        phrase: "disagree on the route",
        status: "issue",
        heard: "ディスアグリー オン",
        note: "",
      },
    ],
  };
  const comment =
    "あなたは[ディスアグリーオン]のように発音しています。そうではなく、正しくは[ディサグリーオン]です。連結が起きるためです。";
  const item = improve(
    "disagree on",
    {
      katakana: "ディサグリーオン",
      heardKatakana: "ディスアグリーオン",
      explanation: "連結が起きるためです。",
    },
    comment,
  );
  const vetted = vetImprove(item, script, allHeard, listening);
  assert.equal(vetted.comment, comment);
  assert.equal(vetted.pronunciationGuide.heardKatakana, "ディスアグリーオン");
});

test("聞こえた音が正しい音と同じ（空白・長音の差だけ）なら、比較を消して「正しくは」から", () => {
  const listening = {
    phrases: [
      {
        phrase: "the same destination",
        status: "issue",
        heard: "ザセイム",
        note: "",
      },
    ],
  };
  const item = improve(
    "the same destination",
    {
      katakana: "ザ セイム デスティネイション",
      heardKatakana: "ザセイム・デスティネイション",
      explanation: "語末の n を鼻に抜くためです。",
    },
    "あなたは[ザセイム・デスティネイション]のように発音しています。そうではなく、正しくは[ザ セイム デスティネイション]です。語末の n を鼻に抜くためです。",
  );
  const vetted = vetImprove(item, script, allHeard, listening);
  assert.equal(vetted.pronunciationGuide.heardKatakana, "");
  assert.equal(
    vetted.comment,
    "正しくは[ザ セイム デスティネイション]です。語末の n を鼻に抜くためです。",
  );
});

test("聞こえた音の材料（録音メモの聞こえた音・別の音に聞こえた語）がなければ比較を消す", () => {
  const heard = alignTranscript(
    script,
    "We may disagree the route but we share the same destination",
  );
  const item = improve(
    "disagree on",
    {
      katakana: "ディサグリーオン",
      heardKatakana: "ディサグリ",
      explanation: "on を弱く短くつなげるためです。",
    },
    "あなたは[ディサグリ]のように発音しています。そうではなく、正しくは[ディサグリーオン]です。on を弱く短くつなげるためです。",
  );
  assert.equal(
    phraseEvidence(script, heard, null, "disagree on").problem,
    true,
    "on が抜けている",
  );
  const vetted = vetImprove(item, script, heard, null);
  assert.equal(
    vetted.comment,
    "正しくは[ディサグリーオン]です。on を弱く短くつなげるためです。",
  );
});

test("英文に条件のない音声変化を理由にした指摘は外す", () => {
  assert.equal(reasonFits("We may", "フラップTが起きるためです。"), false);
  assert.equal(reasonFits("route", "連結が起きるためです。"), false);
  assert.equal(reasonFits("get it", "フラップTと連結が起きるためです。"), true);
  assert.equal(reasonFits("that he", "フラップTになるためです。"), true);
  const listening = {
    phrases: [
      { phrase: "We may", status: "issue", heard: "ウィーメイ", note: "" },
    ],
  };
  const item = improve(
    "We may",
    {
      katakana: "ウィメイ",
      heardKatakana: "ウィーメイ",
      explanation: "フラップTが起きるためです。",
    },
    "",
  );
  assert.equal(vetImprove(item, script, allHeard, listening), null);
});
