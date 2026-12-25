// README「画面の分け方」の決まりを確かめる。
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { THEME_BY_ID } from "../src/data/themes.js";
import { savedFeedback, shownComment } from "../src/lib/takes.js";
import { withGuide } from "../src/lib/pronunciation.js";
import { buildReview } from "../src/lib/review.js";

const theme = THEME_BY_ID["meeting-alignment"];
const COMPARE = /前回から|前回より|改善されて|改善できました|継続課題|再現率の推移/;
const items = [
  { id: "a", type: "IMPROVE", targetText: "we need today", finding: "need が聞き取れませんでした。", status: "continued" },
  { id: "b", type: "GOOD", targetText: "the same destination", status: "improved" },
].map((item) => withGuide(theme.script, item));

let vite;
let notes;
let review;
before(async () => {
  vite = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", logLevel: "error" });
  notes = await vite.ssrLoadModule("/src/components/notes.jsx");
  review = await vite.ssrLoadModule("/src/components/review.jsx");
});
after(() => vite?.close());
const html = (component, props) => renderToStaticMarkup(createElement(component, props));

test("練習前のメモ：固定の解説を出し、英文の全体・お手本の再生・前の回との比較は出さない", () => {
  const out = html(notes.PracticeNotes, { takeNo: 1, items, focus: items[0], onStart() {}, onReview() {} });
  for (const text of ["we need today", "正しい発音", "音のしくみ", "意識すること", "前の録音：need が"]) assert.ok(out.includes(text), text);
  assert.ok(!out.includes(theme.script));
  assert.doesNotMatch(out, /<audio|を再生|聴き比べ/);
  assert.doesNotMatch(out, COMPARE);
});

test("振り返りのメモ：以前の版が保存した「改善・継続」の印が残っていても出さない", () => {
  const out = html(notes.NoteGroup, { kind: "GOOD", items: items.slice(1), compareProps: { script: theme.script, review: null, speech: {} } });
  assert.ok(out.includes("今回の録音：お手本どおりに聞き取れました。"));
  assert.doesNotMatch(out, COMPARE);
});

test("単語ごとの記録（英文の全体に印が付く画面）には、お手本の声を出すボタンがない", () => {
  const result = buildReview(theme.script, { transcript: "We may disagree", wordMarks: [], soundMarks: [] });
  assert.doesNotMatch(html(review.MarkedScript, { script: theme.script, review: result, feedback: items }), /お手本/);
  assert.doesNotMatch(html(review.CompareButtons, { phrase: "we need", player: {}, model: false }), /お手本/);
  assert.doesNotMatch(html(review.ReviewSummary, { review: result }), COMPARE);
});

test("前の回と比べる講評は出さない。保存するメモに比較の印を残さない", () => {
  assert.equal(shownComment({ coachComment: "語尾まではっきり聞こえました。", feedback: [] }), "語尾まではっきり聞こえました。");
  for (const coachComment of ["前回より明瞭になりました。", "本日も学習お疲れ様でした", null])
    assert.match(shownComment({ coachComment, feedback: items }), /次にそろえたい語句を1つ/);
  assert.deepEqual(savedFeedback("t", 2, [{ type: "GOOD", targetText: "x", status: "improved" }]), [
    { type: "GOOD", targetText: "x", id: "t-2-good-0" },
  ]);
});

const app = readFileSync(new URL("../src/App.jsx", import.meta.url), "utf8");
const part = (from, to) => app.slice(app.indexOf(from), app.indexOf(to, app.indexOf(from)));

test("お手本が流れる画面（練習・録音）は評価を読まず、評価の画面では再生を始めない", () => {
  const listening = part("renderListening = () => (", "renderRecord = () => (");
  const record = part("renderRecord = () => (", "renderAssessing = () => (");
  for (const screen of [listening, record]) {
    assert.ok(screen.length > 1000);
    assert.doesNotMatch(screen, /latestAttempt|scores|targetText|GuideBody|is-good|is-improve/);
  }
  assert.match(listening, /<p lang="en">\{theme\.script\}<\/p>/);
  assert.doesNotMatch(part("renderFeedback = () => {", "renderProgress = () => {"), /togglePlayback|startPlayback|seekTo/);
  assert.match(app, /showsEvaluation = view === `feedback` \|\| showsPracticeNotes/);
  assert.match(app, /\(t, n\) => \{\s*if \(showsEvaluation\) return;/);
});

test("前の回の内容を採点へ送らない。英文の表示と速度を、評価で変えない", () => {
  assert.doesNotMatch(app, /previousPoints|previousResults|averageImprovement === null/);
  for (const call of app.match(/set(?:ScriptMode|Speed)\([^)]*\)/g)) assert.doesNotMatch(call, /score|review|rate\b|feedback/i, call);
});
