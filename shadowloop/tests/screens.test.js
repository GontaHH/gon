// README「画面の分け方」の決まりを確かめる。
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { THEME_BY_ID } from "../src/data/themes.js";
import { earlierNotes, savedFeedback, shownComment } from "../src/lib/takes.js";
import { scriptPhrases, withGuide } from "../src/lib/pronunciation.js";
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

test("練習前のメモ：固定の解説を出し、お手本の再生・前の回との比較は出さない", () => {
  const out = html(notes.PracticeNotes, { takeNo: 1, items, focus: items[0], script: theme.script, onStart() {}, onReview() {} });
  for (const text of ["we need today", "正しい発音", "音のしくみ", "意識すること", "前の録音：need が"]) assert.ok(out.includes(text), text);
  assert.doesNotMatch(out, /<audio|を再生|聴き比べ|読み上げ/);
  assert.doesNotMatch(out, COMPARE);
  // 1回しか提出していなければ、これまでの回の欄は出ない
  assert.ok(!out.includes("これまでの回のメモ"));
});

test("これまでの回のメモ：直前より前の全部の回を、新しい順に、回ごとに並べる", () => {
  const take = (attemptNo, feedback) => ({ id: `t${attemptNo}`, attemptNo, submittedAt: `2026-12-2${attemptNo}T10:00:00Z`, feedback, scores: { accuracy: 41 + attemptNo }, review: { rate: 60 + attemptNo } });
  const improve = (targetText, extra) => ({ id: targetText, type: "IMPROVE", targetText, ...extra });
  const rounds = earlierNotes(theme.script, [
    // 古い形の記録：印・AI が書いた読み・区切りの違う語句
    take(1, [improve("we need", { status: "continued", katakana: "［ウィニー］", finding: "need が聞き取れませんでした。" }), { id: "g", type: "GOOD", targetText: "the same destination" }]),
    take(2, [improve("we need today")]),
    take(3, undefined),
    take(4, [improve("the same destination")]),
  ]);
  assert.deepEqual(rounds.map((round) => [round.no, round.items.length]), [[3, 0], [2, 1], [1, 1]]);
  const out = html(notes.EarlierNotes, { rounds });
  assert.ok(out.indexOf("3回目") < out.indexOf("2回目") && out.indexOf("2回目") < out.indexOf("1回目"));
  // 同じ語句が2つの回に出ていても、それぞれの回にそのまま出す。読みは固定のもの
  assert.equal(out.split('<strong lang="en-US">').length - 1, 2);
  assert.ok(out.includes("この録音：need が聞き取れませんでした。"));
  assert.ok(out.includes(rounds[1].items[0].guide.katakana) && !out.includes("ウィニー］"));
  // 比較・集計・点数は出さない
  assert.doesNotMatch(out, COMPARE);
  assert.doesNotMatch(out, /改善|継続|直っ|また|回中|回とも|%|点|4[1-5]|6[1-4]/);
  assert.deepEqual(earlierNotes(theme.script, [take(1, [])]), []);
  assert.deepEqual(earlierNotes(theme.script, undefined), []);
});

test("例文の読み：全部の課題で全文に読みが付き、録音の結果で見た目が変わらない", () => {
  for (const { script } of Object.values(THEME_BY_ID)) {
    const phrases = scriptPhrases(script);
    const out = html(notes.ScriptReading, { script });
    assert.equal(out.split('class="script-reading-phrase"').length - 1, phrases.length);
    const english = [...out.matchAll(/<span lang="en-US">([^<]*)<\/span>/g)].map((m) => m[1]).join(" ");
    assert.equal(english.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&"), script.split(/\s+/).join(" "));
    for (const phrase of phrases) assert.ok(out.includes(`<small lang="ja">${phrase.katakana}</small>`));
  }
  // 例文だけを受け取り、どの語句も同じ組み立て（評価の入る余地がない）
  const reading = (props) => /<section class="script-reading">.*?<\/section>/s.exec(html(notes.PracticeNotes, { takeNo: 1, script: theme.script, onStart() {}, onReview() {}, ...props }))[0];
  assert.equal(reading({ items }), reading({ items: [items[1]], earlier: [{ id: "x", no: 1, submittedAt: "", items }] }));
});

test("振り返りのメモ：以前の版が保存した「改善・継続」の印が残っていても出さない", () => {
  const out = html(notes.NoteGroup, { kind: "GOOD", items: items.slice(1), compareProps: { script: theme.script, review: null, speech: {} } });
  assert.ok(out.includes("今回の録音：お手本どおりに聞き取れました。"));
  assert.doesNotMatch(out, COMPARE);
});

test("単語ごとの記録（英文の全体に印が付く画面）には、お手本の声を出すボタンがない", () => {
  const result = buildReview(theme.script, { transcript: "We may disagree", wordMarks: [] });
  assert.doesNotMatch(html(review.MarkedScript, { script: theme.script, review: result, feedback: items }), /お手本|読み上げ/);
  assert.doesNotMatch(html(review.CompareButtons, { phrase: "we need", player: {}, model: false }), /お手本|読み上げ/);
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
    assert.doesNotMatch(screen, /latestAttempt|scores|targetText|GuideBody|is-good|is-improve|ScriptReading|EarlierNotes|katakana/);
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
