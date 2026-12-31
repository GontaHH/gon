// すべての画面を、記録がある状態・ない状態で実際に組み立てて確かめる（ブラウザは使わない）。
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { HOWTO_STEPS } from "../src/data/howto.js";
import { THEME_BY_ID } from "../src/data/themes.js";
import { buildReview } from "../src/lib/review.js";

const theme = THEME_BY_ID["meeting-alignment"];
let vite;
let App;

// 画面・練習の段階・保存した記録を、テストから決められるようにする
const presets = {
  name: "test-presets",
  enforce: "pre",
  transform(code, id) {
    if (!id.endsWith("/src/App.jsx")) return null;
    const swap = [
      ["useState(createDefaultStore)", "useState(() => ({ ...createDefaultStore(), onboarded: true, ...globalThis.__preset.store }))"],
      ["useState(`home`)", "useState(globalThis.__preset.view)"],
      ["useState(DEFAULT_THEME_ID)", `useState("${theme.id}")`],
      ["useState(`notes`)", "useState(globalThis.__preset.step ?? `notes`)"],
      ["setHydrated] = useState(!1)", "setHydrated] = useState(!0)"],
    ];
    return swap.reduce((text, [from, to]) => {
      assert.ok(text.includes(from), from);
      return text.replace(from, to);
    }, code);
  },
};

before(async () => {
  vite = await createServer({ plugins: [presets], server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", logLevel: "error" });
  App = (await vite.ssrLoadModule("/src/App.jsx")).default;
});
after(() => vite?.close());

const words = theme.script.split(/\s+/).filter((_, i) => i !== 3);
// 以前の版が保存した、比較の印と講評を含む記録
const attempt = (attemptNo) => ({
  id: `attempt-${attemptNo}`,
  attemptNo,
  submittedAt: new Date(Date.now() - (3 - attemptNo) * 86400000).toISOString(),
  duration: 20,
  scores: { accuracy: 81, fluency: 70, completeness: 93, prosody: 66 },
  coachComment: "本日も学習お疲れ様でした✨ 前回より改善されていました！",
  nextFocus: { targetText: "we need today", label: "連結", tip: "-" },
  previousResults: [{ targetText: "the same destination", result: "improved", comment: "直りました" }],
  feedback: [
    { id: "g", type: "GOOD", status: "improved", targetText: "the same destination", category: "linking", label: "連結", observation: "o" },
    { id: "i", type: "IMPROVE", status: "continued", targetText: "we need today", category: "linking", label: "連結", observation: "o", finding: "need が聞き取れませんでした。" },
  ],
  transcript: words.join(" "),
  review: buildReview(theme.script, { transcript: words.join(" "), wordMarks: [] }),
});
const store = { progress: { [theme.id]: { attempts: [attempt(1), attempt(2)], mastered: false } } };
const render = (preset) => {
  globalThis.__preset = { store: {}, ...preset };
  return renderToStaticMarkup(createElement(App));
};
const text = (markup) => markup.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");

const VIEWS = ["home", "themes", "detail", "practice", "record", "assessing", "feedback", "progress", "howto", "settings"];

test("すべての画面が組み立てられ、前の回との比較や前の版の用語が出ない", () => {
  for (const view of VIEWS)
    for (const saved of [{}, store])
      for (const step of ["notes", "listen"]) {
        const out = text(render({ view, step, store: saved }));
        assert.ok(out.length > 40, view);
        assert.doesNotMatch(
          out,
          /改善されて|継続課題|前回から|前回より|直りました|平均改善幅|解決した指摘|Good Point|Development Point|お疲れ様|添削|学習用デモ|端末音声/,
          `${view} ${step}`,
        );
      }
});

test("2回目以降の練習は、メモを読む画面 → 印のない英文の画面の順になる", () => {
  const notes = render({ view: "practice", step: "notes", store });
  assert.match(notes, /前の録音のメモ/);
  assert.match(notes, /お手本を聴く画面へ/);
  assert.ok(!notes.includes("practice-dock"));
  // 2回提出したあとは、1回目のメモと例文の読みも出る
  assert.match(text(notes), /2回目の録音のメモ.*これまでの回のメモ.*1回目.*例文の読み/);
  const listen = render({ view: "practice", step: "listen", store });
  assert.ok(listen.includes(`<p lang="en">${theme.script}</p>`));
  assert.ok(listen.includes("practice-dock") && listen.includes("メモをもう一度読む"));
  assert.doesNotMatch(text(listen), /聞き取れませんでした|音のしくみ|しっかり聞こえた|これまでの回|例文の読み|script-reading/);
  assert.doesNotMatch(listen, /script-reading|earlier-/);
  // 1回目はメモがないので、すぐお手本の画面になる
  assert.ok(render({ view: "practice", step: "notes" }).includes("practice-dock"));
});

test("振り返りの画面に、お手本を通して流す操作がない", () => {
  const out = render({ view: "feedback", store });
  assert.match(text(out), /次の1回でそろえる語句.*しっかり聞こえた語句/);
  assert.doesNotMatch(out, /お手本を再生|practice-dock|区間リピート/);
});

test("使い方に出てくるボタンや欄の名前が、実際の画面にある", () => {
  const screens = VIEWS.filter((view) => view !== "howto")
    .flatMap((view) => ["notes", "listen"].map((step) => text(render({ view, step, store }))))
    .join(" ");
  // 録音中・録音後と、ブラウザの確認画面にだけ出る名前は App.jsx の文字で確かめる
  const later = new Set(["録音を停止", "この音声を提出", "取り直す"]);
  const browser = new Set(["許可"]);
  const names = new Set([...JSON.stringify(HOWTO_STEPS).matchAll(/「([^」]+)」/g)].map((m) => m[1]));
  assert.ok(names.size >= 10);
  for (const name of names) if (!later.has(name) && !browser.has(name)) assert.ok(screens.includes(name), name);
  for (const title of ["しっかり聞こえた語句", "次の1回でそろえる語句"]) assert.ok(screens.includes(title), title);
});
