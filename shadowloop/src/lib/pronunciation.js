// お手本の正しい発音（課題ごとに固定）。サーバー（Netlify Functions）と画面の両方から使う。
//
// 読み・音声変化・語句の区切りは src/data/pronunciation.js に全文ぶん保存してあり、
// 採点のたびに作り直さない。AI は「どの語句が言えていたか」だけを判定する。

import { THEMES } from "../data/themes.js";
import { PHRASES, PHRASE_CUTS } from "../data/pronunciation.js";
import { findPhraseRange, normalizeToken, scriptWords } from "./align.js";

/** 音声変化の種類 → 画面の分類 */
const FEATURE = {
  flap: "flap",
  flapIn: "flap",
  link: "linking",
  linkR: "linking",
  linkNg: "linking",
  glideY: "linking",
  glideW: "linking",
  theV: "linking",
  weak: "reduction",
  same: "elision",
  near: "elision",
  hold: "elision",
  drop: "elision",
  ing: "elision",
  fuse: "assimilation",
  nasal: "assimilation",
  darkL: "consonant",
};
const ORDER = ["flap", "linking", "assimilation", "elision", "consonant", "reduction", "rhythm"];

const WORD_CLASS = {
  冠詞: ["a", "an", "the"],
  前置詞: ["to", "of", "for", "from", "at", "as", "than"],
  助動詞: ["can", "have", "has", "would", "could", "should"],
  be動詞: ["was", "were", "are"],
  代名詞: ["you", "your", "them", "us"],
};
const wordClass = (word) =>
  Object.keys(WORD_CLASS).find((key) => WORD_CLASS[key].includes(word.toLowerCase())) ??
  "つなぎの語";

/** 1つの音声変化を「何の音と何の音が続くので、こうなる」の文にする。 */
function explain([type, kana, [a, b], x, y, z]) {
  const says = `［${kana}］`;
  switch (type) {
    case "flap":
      return `${a} の終わりの ${x} が、${y === "r" ? "前の r" : "前の母音"}と ${b} の出だしの母音にはさまれます。はさまれた ${x} は舌先で上の歯ぐきを1回だけ軽くはじく音（フラップ）になるので、ラ行のように聞こえ、${says}とつながります。`;
    case "flapIn":
      return `${a} の中の ${x} は、前の音と後ろの弱い母音にはさまれています。舌先で上の歯ぐきを1回だけ軽くはじく音（フラップ）になるので、ラ行のように聞こえ、${says}と言います。`;
    case "link":
      return `${a} は ${x} の音（子音）で終わり、${b} は母音で始まります。子音のすぐ後に母音が続くので、2つがくっついて1つの音になり、${says}とつながります。`;
    case "linkR":
      return `${a} は r の音で終わり、${b} は母音で始まります。r のすぐ後に母音が続くので、くっついてラ行の音になり、${says}とつながります。`;
    case "linkNg":
      return `${a} は ng の音で終わり、${b} は母音で始まります。g を言い切らず、鼻に抜いたまま次の母音へ進むので、${says}とつながります。`;
    case "glideY":
      return `${a} は「イ」の口で終わる母音、${b} は母音で始まります。母音が続くので、間に軽いヤ行の音が入り、切れずに${says}とつながります。`;
    case "glideW":
      return `${a} は「ウ」の口で終わる母音、${b} は母音で始まります。母音が続くので、間に軽いワ行の音が入り、切れずに${says}とつながります。`;
    case "theV":
      return `${a} の次に、母音で始まる ${b} が続きます。母音の前の ${a} は［ディ］になるので、${says}と続けて言います。`;
    case "same":
      return `${a} の終わりと ${b} の出だしが、同じ ${x} の音です。同じ子音が続くときは1回しか言わないので、前の ${x} は発音せず、${says}になります。`;
    case "near":
      return `${a} の終わりの ${x} と、${b} の出だしの ${y} は、舌の位置がほぼ同じ子音です。同じ位置の子音が続くので、前の ${x} は発音せず、${says}になります。`;
    case "hold":
      return `${a} の終わりの ${x} の次に、${y} の音（子音）が続きます。子音が続くので、${x} は口の形を作って息を止めるだけになり、ほとんど聞こえず${says}になります。`;
    case "drop":
      return `${a} の終わりの ${x} が、前の子音 ${y} と次の子音 ${z} にはさまれます。子音が3つ続くので、真ん中の ${x} は発音しなくなり、${says}になります。`;
    case "ing":
      return `${a} の終わりの ng は、舌の奥を上につけて鼻に抜くだけの音です。次に子音が続くので g は響かせず、${says}と言います。`;
    case "fuse":
      return `${a} の終わりの ${x} の次に、${b} の y の音が続きます。${x} と y がまざって1つの音に変わるので、${says}になります。`;
    case "nasal":
      return `${a} の終わりの n の次に、唇を閉じる ${x} の音が続きます。先に唇を閉じるので、n は m に近い音になり、${says}とつながります。`;
    case "darkL":
      return `${a} の終わりの l は、後ろに母音がないので、舌先をはっきり付けず「ウ」に近く響かせて${says}と言います。`;
    default:
      return "";
  }
}

/** 弱形の語は1つの文にまとめる。 */
function explainWeak(list) {
  const seen = new Map();
  list.forEach(([, kana, [word]]) => seen.set(word.toLowerCase(), { word, kana }));
  const words = [...seen.values()];
  const names = words.map(({ word, kana }) => `${word}［${kana}］`).join("、");
  const kinds = [...new Set(words.map(({ word }) => wordClass(word)))].join("・");
  const and = seen.has("and") ? "and は終わりの d も発音しません。" : "";
  return `${kinds}は意味の中心ではないので、母音をはっきり出さず、弱く短く言います：${names}。${and}`;
}

const FOCUS = {
  flap: "はじく音は、舌を止めずにそのまま次の母音へ進みます。",
  linking: "つながる語の間では息を切らず、1つの単語のように言います。",
  assimilation: "音が変わる所は、次の音の口の形を先に作ります。",
  elision: "発音しない音は、口の形だけ作ってすぐ次の音へ移ります。",
  reduction: "弱い語は口を大きく開けず、強い語の間に短く入れます。",
};

const cache = new Map();

/** 語句1つぶんの、固定の読み・しくみ・意識すること。 */
function phraseGuide(text) {
  if (cache.has(text)) return cache.get(text);
  const [katakana, core, raw] = PHRASES[text];
  const weak = raw.filter(([type]) => type === "weak");
  const sounds = raw
    .filter(([type]) => type !== "weak")
    .map((sound) => ({
      feature: FEATURE[sound[0]],
      targetText: sound[2].join(" "),
      katakana: sound[1],
      text: explain(sound),
    }));
  if (weak.length)
    sounds.push({
      feature: "reduction",
      targetText: weak.map((w) => w[2][0]).join(" / "),
      katakana: weak.map((w) => w[1]).join(" / "),
      text: explainWeak(weak),
    });
  if (!sounds.length)
    sounds.push({
      feature: "rhythm",
      targetText: core,
      katakana,
      text: `この語句には、語と語の間で変わる音はありません。${core} を強く長く、ほかの語を軽く言うと、英語らしいリズムになります。`,
    });
  sounds.sort((p, q) => ORDER.indexOf(p.feature) - ORDER.indexOf(q.feature));
  const features = [...new Set(sounds.map((s) => s.feature))];
  const tips = features.map((f) => FOCUS[f]).filter(Boolean).slice(0, 2);
  const guide = {
    targetText: text,
    katakana,
    core,
    features,
    sounds,
    focus: `いちばん強く言うのは ${core} です。${tips.join("")}`,
  };
  cache.set(text, guide);
  return guide;
}

const scriptIds = new Map(THEMES.map((theme) => [theme.script, theme.id]));
const phraseLists = new Map();

/** 英文全体の語句の一覧（id・語の範囲・固定の発音）。用意のない英文なら空。 */
export function scriptPhrases(script) {
  if (phraseLists.has(script)) return phraseLists.get(script);
  const cuts = PHRASE_CUTS[scriptIds.get(script)];
  const words = scriptWords(script);
  const list = [];
  let start = 0;
  (cuts ?? []).forEach((size, id) => {
    const text = words
      .slice(start, start + size)
      .join(" ")
      .replace(/[.,?!;:]+$/, "");
    if (PHRASES[text]) list.push({ id, start, end: start + size - 1, ...phraseGuide(text) });
    start += size;
  });
  phraseLists.set(script, list);
  return list;
}

/** 語句が含まれる（いちばん重なりの大きい）語句の、固定の発音。見つからなければ null。 */
export function guideFor(script, targetText) {
  const range = findPhraseRange(script, targetText);
  if (!range) return null;
  let best = null;
  let most = 0;
  scriptPhrases(script).forEach((phrase) => {
    const shared = Math.min(range.end, phrase.end) - Math.max(range.start, phrase.start) + 1;
    if (shared > most) {
      best = phrase;
      most = shared;
    }
  });
  return best;
}

/** 語句の中で、その音声変化が起きる語の範囲（英文全体での語の番号）。 */
export function soundRange(script, phrase, sound) {
  const words = scriptWords(script).slice(phrase.start, phrase.end + 1).map(normalizeToken);
  const target = sound.targetText.split(" / ")[0].split(" ").map(normalizeToken);
  for (let i = 0; i + target.length <= words.length; i += 1)
    if (target.every((token, k) => words[i + k] === token))
      return { start: phrase.start + i, end: phrase.start + i + target.length - 1 };
  return { start: phrase.start, end: phrase.end };
}

/**
 * 添削の1件に、固定の発音を付ける。過去の記録も、保存されている AI の読みではなく
 * 固定の語句・読み・解説に置き換わる。用意のない語句はそのまま返す。
 */
export function withGuide(script, item) {
  const guide = item?.targetText ? guideFor(script, item.targetText) : null;
  return guide ? { ...item, targetText: guide.targetText, guide } : item;
}
