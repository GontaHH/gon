import { test } from "node:test";
import assert from "node:assert/strict";
import { alignTranscript, findPhraseRange } from "../src/lib/align.js";

const script = "We need a follow-up at nine forty. Let us decide today.";

test("全部言えていれば再現率100%", () => {
  const r = alignTranscript(
    script,
    "We need a follow up at 9:40. Let us decide today.",
  );
  assert.equal(r.rate, 100);
  assert.equal(r.counts.missing, 0);
});

test("抜けた語は missing、違う語は unclear になる", () => {
  const r = alignTranscript(script, [
    { word: "We", start: 0, end: 0.2 },
    { word: "need", start: 0.2, end: 0.5 },
    { word: "follow-up", start: 0.6, end: 1 },
    { word: "at", start: 1, end: 1.1 },
    { word: "nine", start: 1.1, end: 1.3 },
    { word: "fourteen", start: 1.3, end: 1.7 },
    { word: "Let's", start: 2, end: 2.3 },
    { word: "decide", start: 2.3, end: 2.7 },
    { word: "today", start: 2.7, end: 3 },
  ]);
  const byText = Object.fromEntries(r.words.map((w) => [w.text, w]));
  assert.equal(byText["a"].status, "missing");
  assert.equal(byText["forty."].status, "unclear");
  assert.equal(byText["forty."].heard, "fourteen");
  assert.equal(byText["need"].start, 0.2);
  // 抜けた語にも頭出し用の時間が補われる
  assert.ok(byText["a"].start !== null);
  assert.ok(r.rate < 100 && r.rate > 50);
});

test("何も聞き取れなければ全語 missing", () => {
  const r = alignTranscript(script, "");
  assert.equal(r.rate, 0);
  assert.equal(r.counts.missing, r.words.length);
});

test("語句の位置を探せる", () => {
  assert.deepEqual(findPhraseRange(script, "nine forty"), { start: 5, end: 6 });
  assert.equal(findPhraseRange(script, "not here"), null);
});
