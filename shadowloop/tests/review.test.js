import { test } from "node:test";
import assert from "node:assert/strict";
import { buildReview } from "../src/lib/review.js";

const script = "That he would step back from the day-to-day.";
const words = script
  .split(" ")
  .map((w, i) => ({ word: w, start: i * 0.3, end: i * 0.3 + 0.2 }));

test("書き込みの読みは、語句の最初の語に範囲の終わりと一緒に入る", () => {
  const review = buildReview(script, {
    words,
    wordMarks: [
      { targetText: "That he", issue: "unclear", note: "弱形に", katakana: " ダリ " },
    ],
  });
  assert.deepEqual(review.words[0].notes, [
    { issue: "unclear", note: "弱形に", targetText: "That he", end: 1, katakana: "ダリ" },
  ]);
});

test("読みのない古い書き込みでも壊れない", () => {
  const review = buildReview(script, {
    words,
    wordMarks: [{ targetText: "step back", issue: "stress", note: "強く" }],
  });
  assert.equal(review.words[3].notes[0].katakana, "");
  assert.equal(review.words[3].notes[0].end, 4);
});
