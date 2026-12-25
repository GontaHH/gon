import { test } from "node:test";
import assert from "node:assert/strict";
import { THEMES, THEME_BY_ID } from "../src/data/themes.js";
import { PHRASES, PHRASE_CUTS } from "../src/data/pronunciation.js";
import { scriptWords, findPhraseRange } from "../src/lib/align.js";
import { guideFor, scriptPhrases, soundRange, withGuide } from "../src/lib/pronunciation.js";
import { buildAll } from "../scripts/build-pronunciation.mjs";

test("全課題の全文に、固定の発音がすき間なくある", () => {
  for (const theme of THEMES) {
    const phrases = scriptPhrases(theme.script);
    let at = 0;
    for (const p of phrases) {
      assert.equal(p.start, at, `${theme.id}: ${p.targetText}`);
      at = p.end + 1;
      assert.match(p.katakana, /^[ァ-ヴー ]+$/, `${p.targetText}: ${p.katakana}`);
      assert.ok(p.sounds.length >= 1 && p.sounds.every((s) => s.text), p.targetText);
      assert.ok(p.focus.includes(p.core), p.targetText);
    }
    assert.equal(at, scriptWords(theme.script).length, theme.id);
  }
});

test("保存済みの発音は、作り直しても同じになる（英文を変えたのに作り直していない、を見つける）", () => {
  const { phrases, cuts } = buildAll();
  assert.deepEqual(PHRASE_CUTS, cuts);
  assert.deepEqual(
    PHRASES,
    Object.fromEntries(Object.entries(phrases).map(([t, p]) => [t, [p.kana, p.core, p.sounds]])),
  );
});

test("解説は、何の音と何の音が続くのでどうなるかを書き、正しくない言い方を混ぜない", () => {
  const { script } = THEME_BY_ID["travel-asking-help"];
  const text = (phrase, feature) =>
    guideFor(script, phrase).sounds.filter((s) => s.feature === feature).map((s) => s.text).join("");
  assert.match(text("that arrived from Boston", "flap"), /that の終わりの t が、前の母音と arrived の出だしの母音にはさまれます。/);
  assert.match(text("I have already checked", "linking"), /have は v の音（子音）で終わり、already は母音で始まります。/);
  assert.match(text("I may have left my wallet", "elision"), /t が、前の子音 f と次の子音 m にはさまれます。/);
  assert.match(text("Could you help me", "assimilation"), /d と y がまざって/);
  for (const theme of THEMES)
    for (const p of scriptPhrases(theme.script))
      for (const s of p.sounds) assert.doesNotMatch(s.text, /あなた|そうではなく|ではなく|undefined/, p.targetText);
});

test("音声変化の条件が、つづりの上でも合っている", () => {
  for (const theme of THEMES)
    for (const p of scriptPhrases(theme.script))
      for (const s of p.sounds) {
        if (s.feature === "flap") assert.match(s.targetText, /[td]/i, s.targetText);
        if (s.feature === "linking") assert.equal(s.targetText.split(" ").length, 2, s.targetText);
      }
});

test("過去の記録の語句も、毎回同じ固定の語句と読みになる", () => {
  const { script } = THEME_BY_ID["meeting-alignment"];
  const first = withGuide(script, {
    type: "IMPROVE",
    targetText: "disagree on",
    pronunciationGuide: { katakana: "ディサグリーオン" },
  });
  const second = withGuide(script, {
    type: "GOOD",
    targetText: "We may disagree",
    pronunciationGuide: { katakana: "ウィーメイディスアグリー" },
  });
  assert.equal(first.targetText, "We may disagree");
  assert.equal(first.guide.katakana, second.guide.katakana);
  assert.strictEqual(guideFor(script, "disagree").katakana, second.guide.katakana);
});

test("用意のない英文・語句は、そのまま返す", () => {
  const item = { type: "GOOD", targetText: "hola", observation: "o" };
  assert.deepEqual(scriptPhrases("Hola, ¿qué tal?"), []);
  assert.equal(withGuide("Hola, ¿qué tal?", item), item);
  assert.equal(guideFor(THEMES[0].script, "not in script"), null);
});

test("音声変化の印の位置は、必ずその語句の中になる", () => {
  for (const theme of THEMES)
    for (const p of scriptPhrases(theme.script))
      for (const s of p.sounds) {
        const range = soundRange(theme.script, p, s);
        assert.ok(range.start >= p.start && range.end <= p.end, `${theme.id}: ${s.targetText}`);
      }
});

test("同じ課題の中で同じ語句が2回出ても、最初の位置が引ける", () => {
  for (const theme of THEMES)
    for (const p of scriptPhrases(theme.script))
      assert.ok(findPhraseRange(theme.script, p.targetText), `${theme.id}: ${p.targetText}`);
});
