import { test } from "node:test";
import assert from "node:assert/strict";
import { phraseEvidence } from "../netlify/functions/analyze-shadowing.mjs";
import { alignTranscript } from "../src/lib/align.js";
import { scriptPhrases } from "../src/lib/pronunciation.js";
import { THEME_BY_ID } from "../src/data/themes.js";

const { script } = THEME_BY_ID["meeting-alignment"];
const phrase = (text) => scriptPhrases(script).find((p) => p.targetText === text);
const allHeard = alignTranscript(script, script);

test("全部聞き取れていて録音メモも good なら、改善ポイントの根拠はない", () => {
  const listening = {
    phrases: [{ phrase: "We may disagree", status: "good", heard: "ウィメイ", note: "" }],
  };
  assert.equal(phraseEvidence(script, allHeard, listening, phrase("We may disagree")).problem, false);
});

test("録音メモで issue なら根拠になる", () => {
  const listening = {
    phrases: [{ phrase: "disagree on the route", status: "issue", heard: "ディスアグリー オン", note: "" }],
  };
  const found = phraseEvidence(script, allHeard, listening, phrase("on the route"));
  assert.equal(found.problem, true);
  assert.doesNotMatch(found.finding, /[［[]|ディスアグリー/, "聞こえた音のカタカナは出さない");
});

test("抜けた語・別の語に聞こえた語は、どの語かだけを伝える", () => {
  const heard = alignTranscript(script, script.replace("the route", "route").replace("destination", "destiny"));
  assert.equal(
    phraseEvidence(script, heard, null, phrase("on the route")).finding,
    "the が聞き取れませんでした。",
  );
  assert.equal(
    phraseEvidence(script, heard, null, phrase("the same destination")).finding,
    "destination が別の語に聞こえました。",
  );
});
