// 全課題の「正しい発音」を作り、src/data/pronunciation.js に書き出す（開発時に1回だけ動かす）。
//
//   node scripts/build-pronunciation.mjs
//
// 画面とサーバーは書き出し済みのデータだけを使うので、採点のたびに読みが変わることはない。
// 課題の英文を変えた・増やしたときは、足りない語を pronunciation-lexicon.json に足して作り直す。
//
// 手順: 英文を語句に分ける → 各語を発音記号（ARPAbet）にする → 語と語の間の音声変化を当てる → カタカナにする
// 発音記号は CMU 発音辞書（The CMU Pronouncing Dictionary, Carnegie Mellon University）をもとにしている。

import { readFileSync, writeFileSync } from "node:fs";
import { THEMES } from "../src/data/themes.js";
import { FRAGMENTS, KANA_OVERRIDES } from "./pronunciation-overrides.mjs";

const LEXICON = JSON.parse(
  readFileSync(new URL("./pronunciation-lexicon.json", import.meta.url), "utf8"),
);

const clean = (text) =>
  text
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[^a-z0-9']/g, "")
    .replace(/^'+|'+$/g, "");
const isVowel = (p) => /\d$/.test(p ?? "");
const stressOf = (p) => Number(p.at(-1));
const base = (p) => p.replace(/\d$/, "");

// ------------------------------------------------------------ 弱形（機能語）

const WEAK = {
  a: "AH0",
  an: "AH0 N",
  the: "DH AH0",
  to: "T AH0",
  and: "AH0 N",
  of: "AH0 V",
  for: "F ER0",
  from: "F R AH0 M",
  at: "AH0 T",
  as: "AH0 Z",
  can: "K AH0 N",
  that: "DH AH0 T",
  than: "DH AH0 N",
  but: "B AH0 T",
  have: "HH AH0 V",
  has: "HH AH0 Z",
  was: "W AH0 Z",
  were: "W ER0",
  are: "ER0",
  you: "Y UW0",
  your: "Y ER0",
  them: "DH AH0 M",
  us: "AH0 S",
  some: "S AH0 M",
  would: "W UH0 D",
  could: "K UH0 D",
  should: "SH UH0 D",
};
/** 弱くはならないが、カタカナで伸ばさない語 */
const LIGHT = { we: "W IY0", be: "B IY0", they: "DH EY0", do: "D UW0", "our": "AA0 R", or: "AO0 R", who: "HH UW0", me: "M IY0", he: "HH IY0", she: "SH IY0" };

/** 弱形にするか。文の終わり・指示語の that・本動詞の have などは強いまま。 */
function isWeak(words, i) {
  const word = words[i];
  const prev = words[i - 1];
  const next = words[i + 1];
  if (!(word.key in WEAK)) return false;
  if (word.stop || !next) return false;
  if (word.key === "that") {
    if (!prev || prev.stop) return false;
    if (["if", "from", "reaches", "is"].includes(prev.key) && !["the", "price"].includes(next.key)) return false;
  }
  if (["have", "has"].includes(word.key))
    return /(ed|en)$|^(spent|left|you)$/.test(next.key) || next.key === "already";
  if (["could", "are", "was"].includes(word.key) && (!prev || prev.stop)) return false;
  return true;
}

// ------------------------------------------------------------ 語句に分ける

const STARTERS = new Set(
  `to with from for in on at by through under into against before after because if when while that which who how what
   whether than rather but and as where without around across between among within during about until once unless
   away beyond instead or`.split(/\s+/),
);
const NO_END = new Set(
  `a an the to of and for with our your their my its that which who if when while before is are was were will would can could
   may might should must not from by at in on or but as than we i they you it this each every some any one no because whether
   what how without under into against have has be been do does through rather until both two these those how more most
   where after first very`.split(/\s+/),
);

/** 1文を、意味のまとまりに分ける。手で決めた区切りがある所はそれを使い、残りは自動で分ける。 */
function splitSentence(words) {
  const fits = (parts, at) =>
    parts.flat().every((text, k) => words[at + k]?.text.replace(/[.?!]$/, "") === text.replace(/[.?!]$/, ""));
  const sizes = [];
  let from = 0;
  for (let i = 0; i < words.length; ) {
    const parts = FRAGMENTS.find((fragment) => fits(fragment, i));
    if (!parts) {
      i += 1;
      continue;
    }
    if (i > from) sizes.push(...autoSplit(words.slice(from, i)));
    sizes.push(...parts.map((part) => part.length));
    i += parts.flat().length;
    from = i;
  }
  if (from < words.length) sizes.push(...autoSplit(words.slice(from)));
  return sizes;
}

/** 自動の区切り（おおむね3〜5語）。語数の並びを返す。 */
function autoSplit(words) {
  const lengthCost = [0, 5, 1.2, 0, 0, 0.4, 1.6, 4, 9];
  const breakCost = (i) => {
    // i 番目の語の直後で切るときの重み
    if (i === words.length - 1) return 0;
    const word = words[i];
    const next = words[i + 1].subs[0].key;
    let cost = 1;
    if (/[,;:]$/.test(word.text)) return -4;
    if (NO_END.has(word.subs.at(-1).key)) cost += 5;
    if (STARTERS.has(next)) cost -= 2;
    if (next === "of") cost += 1.5;
    return cost;
  };
  const best = [{ cost: 0, sizes: [] }];
  for (let end = 1; end <= words.length; end += 1) {
    for (let size = 1; size <= Math.min(8, end); size += 1) {
      const before = best[end - size];
      if (!before) continue;
      const cost = before.cost + lengthCost[size] + breakCost(end - 1);
      if (!best[end] || cost < best[end].cost - 1e-9) best[end] = { cost, sizes: [...before.sizes, size] };
    }
  }
  return best[words.length].sizes;
}

function parseWords(script) {
  return script.match(/\S+/g).map((text) => {
    const parts = text.split("-");
    const subs = parts.map((part, i) => ({
      key: clean(part),
      label: part.replace(/[.,?!;:]+$/, ""),
      stop: i === parts.length - 1 && /[.,?!;:]$/.test(part),
    }));
    return { text, subs };
  });
}

// ------------------------------------------------------------ 音声変化

const STOPS = new Set(["T", "D", "K", "G", "P", "B"]);
/** 口の形が同じで、続くと1回しか言わない子音の組 */
const PLACE = { T: "td", D: "td", S: "sz", Z: "sz", TH: "th", DH: "th" };
const SPELL = {
  K: "k", G: "g", T: "t", D: "d", P: "p", B: "b", S: "s", Z: "z", F: "f", V: "v", TH: "th", DH: "th",
  SH: "sh", ZH: "j", CH: "ch", JH: "j", M: "m", N: "n", NG: "ng", L: "l", R: "r", HH: "h", W: "w", Y: "y",
};
const FUSE = { T: "CH", D: "JH", S: "SH", Z: "ZH" };

/** re- + design のように、語の切れ目がはっきりしていてフラップにならない語 */
const NO_FLAP = new Set(["redesign", "redesigning"]);

/** 語句の音（発音記号）と、起きている音声変化を求める。 */
function connect(subs, context) {
  const words = subs.map((sub, i) => {
    const weak = isWeak(context.all, context.offset + i);
    const next = subs[i + 1];
    let phones = weak ? WEAK[sub.key] : (next && LIGHT[sub.key]) || LEXICON[sub.key];
    if (!phones) throw new Error(`発音がありません: ${sub.key}（pronunciation-lexicon.json に足してください）`);
    phones = phones.split(" ").flatMap((p, k, list) => (/^ER/.test(p) && isVowel(list[k + 1]) ? [p, "R"] : [p]));
    const nextFirst = next && (LEXICON[next.key] ?? "").split(" ")[0];
    if (weak && next && isVowel(nextFirst)) {
      if (sub.key === "the") phones = ["DH", "IY0"];
      if (sub.key === "to") phones = ["T", "UW0"];
    }
    return { ...sub, weak, phones };
  });
  const sounds = [];
  const add = (type, ...rest) => sounds.push([type, ...rest]);

  words.forEach((word, i) => {
    // 語の中のフラップ（data, city など）
    const p = word.phones;
    let flapped = NO_FLAP.has(word.key);
    if (flapped) return;
    for (let k = 1; k < p.length - 1; k += 1) {
      if (!["T", "D"].includes(p[k])) continue;
      if (!(isVowel(p[k - 1]) || p[k - 1] === "R") || !isVowel(p[k + 1]) || stressOf(p[k + 1]) !== 0) continue;
      if (p[k + 1] === "AH0" && p[k + 2] === "N") continue;
      const letter = SPELL[p[k]];
      p[k] = "DX";
      if (!flapped) add("flapIn", i, letter);
      flapped = true;
    }
  });

  words.forEach((word, i) => {
    if (!word.weak) return;
    const next = words[i + 1];
    if (word.key === "the" && isVowel(next.phones[0])) add("theV", i);
    else add("weak", i);
  });

  for (let i = 0; i < words.length - 1; i += 1) {
    const a = words[i];
    const b = words[i + 1];
    if (a.stop) continue;
    const last = a.phones.at(-1);
    const prev = a.phones.at(-2);
    const first = b.phones[0];
    if (isVowel(first)) {
      if (isVowel(last)) {
        const v = base(last);
        if (v === "ER") {
          b.inserted = true;
          b.phones.unshift("R");
          b.linked = true;
          add("linkR", i);
        } else if (["IY", "EY", "AY", "OY"].includes(v)) {
          if (a.key !== "the") add("glideY", i);
          b.linked = a.key !== "the";
          if (b.linked) {
            b.inserted = true;
            b.phones.unshift("Y'");
          }
        } else if (["UW", "OW", "AW"].includes(v)) {
          b.inserted = true;
          b.phones.unshift("W'");
          b.linked = true;
          add("glideW", i);
        }
        continue;
      }
      a.phones.pop();
      b.linked = true;
      if (["T", "D"].includes(last) && (isVowel(prev) || prev === "R")) {
        b.inserted = true;
        b.phones.unshift("DX");
        add("flap", i, SPELL[last], prev === "R" ? "r" : "");
      } else if (last === "NG") {
        a.phones.push("NG");
        add("linkNg", i);
      } else {
        b.inserted = true;
        b.phones.unshift(last);
        add(last === "R" ? "linkR" : "link", i, SPELL[last]);
      }
      continue;
    }
    if (isVowel(last)) continue;
    // 子音 + 子音
    if (FUSE[last] && first === "Y" && ["you", "your", "yet", "year"].includes(b.key)) {
      a.phones.pop();
      b.phones[0] = FUSE[last];
      b.linked = true;
      add("fuse", i, SPELL[last]);
      continue;
    }
    const same = (last === first || (PLACE[last] && PLACE[last] === PLACE[first])) && last !== "R" && !(last === "S" && prev === "T");
    const hiss = ["S", "Z"].includes(last) && first === "SH";
    const dental = ["T", "D"].includes(last) && first === "DH";
    if (same || hiss || dental) {
      a.phones.pop();
      if (STOPS.has(last) && isVowel(prev) && !/^(IY|UW|EY|AY|OW|AW|OY|ER|AO)/.test(prev)) a.phones.push("Q");
      b.linked = true;
      add(last === first ? "same" : "near", i, SPELL[last], SPELL[first]);
      continue;
    }
    if (["T", "D"].includes(last) && first !== "HH") {
      a.phones.pop();
      if (isVowel(prev) || prev === "R") {
        a.phones.push("Q");
        add("hold", i, SPELL[last], SPELL[first]);
      } else {
        add("drop", i, SPELL[last], SPELL[prev], SPELL[first]);
      }
      continue;
    }
    if (last === "N" && ["P", "B", "M"].includes(first)) add("nasal", i, SPELL[first]);
  }

  // 手がかりが少ない語句だけ、弱い手がかりを足す
  if (sounds.length < 2) {
    words.forEach((word, i) => {
      const next = words[i + 1];
      const last = word.phones.at(-1);
      if (!next || word.stop || isVowel(next.phones[0])) return;
      if (last === "NG") add("ing", i);
      else if (["K", "P", "B", "G"].includes(last)) add("hold", i, SPELL[last], SPELL[next.phones[0]]);
    });
  }
  if (sounds.length < 2) {
    const dark = words.findIndex((w) => w.phones.at(-1) === "L");
    if (dark >= 0) add("darkL", dark);
  }
  return { words, sounds };
}

// ------------------------------------------------------------ カタカナ

const ROW = {
  "": "アイウエオ", K: "カキクケコ", G: "ガギグゲゴ", S: "サ,スィ,ス,セ,ソ", Z: "ザ,ズィ,ズ,ゼ,ゾ", SH: "シャ,シ,シュ,シェ,ショ",
  ZH: "ジャ,ジ,ジュ,ジェ,ジョ", CH: "チャ,チ,チュ,チェ,チョ", JH: "ジャ,ジ,ジュ,ジェ,ジョ", T: "タ,ティ,トゥ,テ,ト", D: "ダ,ディ,ドゥ,デ,ド",
  TH: "サ,スィ,ス,セ,ソ", DH: "ダ,ディ,ドゥ,デ,ド", N: "ナニヌネノ", HH: "ハヒフヘホ", F: "ファ,フィ,フ,フェ,フォ", V: "ヴァ,ヴィ,ヴ,ヴェ,ヴォ",
  B: "バビブベボ", P: "パピプペポ", M: "マミムメモ", Y: "ヤ,イ,ユ,イェ,ヨ", "Y'": "ヤ,イ,ユ,イェ,ヨ", R: "ラリルレロ", L: "ラリルレロ", DX: "ラリルレロ",
  W: "ワ,ウィ,ウ,ウェ,ウォ", "W'": "ワ,ウィ,ウ,ウェ,ウォ", KW: "クワ,クウィ,クウ,クウェ,クウォ",
};
const row = (c) => (ROW[c].includes(",") ? ROW[c].split(",") : [...ROW[c]]);
const VOWEL = {
  AA: [0, ""], AE: [0, ""], AH: [0, ""], AO: [4, "ー"], AW: [0, "ウ"], AY: [0, "イ"], EH: [3, ""], ER: [0, "ー"], EY: [3, "イ"],
  IH: [1, ""], IY: [1, "ー"], OW: [4, "ウ"], OY: [4, "イ"], UH: [2, ""], UW: [2, "ー"],
};
const YU = { K: "キュ", G: "ギュ", P: "ピュ", B: "ビュ", M: "ミュ", N: "ニュ", HH: "ヒュ", F: "フュ", V: "ヴュ", L: "リュ", T: "テュ", D: "デュ", S: "スュ", R: "リュ", DX: "リュ" };
const YA = { K: "キャ", G: "ギャ" };
const CODA = {
  K: "ク", G: "グ", S: "ス", Z: "ズ", SH: "シュ", ZH: "ジュ", CH: "チ", JH: "ジ", T: "ト", D: "ド", TH: "ス", DH: "ズ", N: "ン", HH: "", F: "フ",
  V: "ヴ", B: "ブ", P: "プ", M: "ム", Y: "イ", R: "ー", L: "ゥ", NG: "ン", W: "ウ", Q: "ッ", DX: "ル",
};

function toKana(words) {
  const flat = words.flatMap((word, w) =>
    word.phones.map((p, k) => ({ p, w, first: k === 0, last: k === word.phones.length - 1, moved: k === 0 && word.linked })),
  );
  const out = words.map(() => "");
  let shortBefore = false; // 直前が短い母音か（促音「ッ」を入れる条件）
  for (let i = 0; i < flat.length; i += 1) {
    const { p, w } = flat[i];
    const at = (n) => flat[i + n]?.p;
    const put = (text) => (out[w] += text);
    if (!isVowel(p)) {
      const next = at(1);
      const inWord = flat[i + 1]?.w === w;
      if (isVowel(next) && inWord && p !== "NG") continue; // 次の母音とまとめて書く
      if (next === "Y" && isVowel(at(2)) && YU[p] && flat[i + 1].w === w) continue;
      if (p === "Y" && isVowel(next)) continue;
      const endOfWord = flat[i].last;
      // hides a → ハイザ、elements are → エラマンサー（次の語に移った s / z の前の t / d は言わない）
      if (endOfWord && ["T", "D"].includes(p) && ["S", "Z"].includes(next) && flat[i + 1].moved) continue;
      if (p === "M" && inWord && ["P", "B"].includes(next)) put("ン");
      else if (p === "T" && next === "S" && flat[i + 1].w === w) {
        put(shortBefore ? "ッツ" : "ツ");
        i += 1;
      } else if (p === "D" && next === "Z" && flat[i + 1].w === w) {
        put("ズ");
        i += 1;
      } else if (["T", "D"].includes(p) && ["R", "W"].includes(next)) put(p === "T" ? "トゥ" : "ドゥ");
      else if (inWord && shortBefore && ["T", "D"].includes(p)) put(`ッ${CODA[p]}`);
      else if (endOfWord && shortBefore && ["T", "D", "K", "P", "G", "CH", "SH"].includes(p)) put(`ッ${CODA[p]}`);
      else put(CODA[p]);
      shortBefore = false;
      continue;
    }
    // 母音：直前の子音とまとめる
    const before = flat[i - 1];
    let onset = "";
    let yu = false;
    if (before && before.w === w && !isVowel(before.p) && !["Q", "NG"].includes(before.p)) {
      onset = before.p;
      if (onset === "Y") {
        const c = flat[i - 2];
        if (c && !isVowel(c.p) && c.w === w && YU[c.p]) {
          onset = c.p;
          yu = true;
        }
      }
    }
    const v = base(p);
    const s = stressOf(p);
    const sameWord = before?.w === w && !before.moved;
    const n1 = at(1);
    const n2 = at(2);
    const nInWord = flat[i + 1]?.w === w;
    const n2InWord = flat[i + 2]?.w === flat[i + 1]?.w;
    const codaNext = n1 && !isVowel(n1) && !(n2InWord && (isVowel(n2) || (n2 === "Y" && isVowel(at(3)))));
    const kana = row(onset);
    shortBefore = false;
    // 弱い母音 + n / l
    const opensWord = before?.first && !words[w].weak;
    const syllabic = !isVowel(n2) || (n2 === "AH0" && at(3) === "L");
    if (p === "AH0" && onset && sameWord && !opensWord && syllabic && nInWord && n1 === "N" && !["M", "N", "L", "R", "W", "Y", "DX", "DH", "HH"].includes(onset)) {
      put(kana[2]);
      continue;
    }
    if (p === "AH0" && n1 === "L" && nInWord && codaNext && (onset === "" || sameWord)) {
      put(`${kana[4]}ー`);
      i += 1;
      continue;
    }
    if (yu) {
      const [col, tail] = VOWEL[v];
      const head = YU[onset];
      if (col === 2) put(head + (isVowel(n1) ? "" : tail));
      else put(head.replace("ュ", "ャュェョ"[[0, 0, 1, 2, 3][col]] ?? "ュ") + tail);
      if (v === "UH" && n1 === "R") {
        if (codaNext) i += 1;
        if (codaNext) put("ァ");
      }
      shortBefore = v === "UH";
      continue;
    }
    let [col, tail] = VOWEL[v];
    let head = kana[col];
    if (v === "AE" && YA[onset] && sameWord) head = YA[onset];
    if (v === "ER") {
      const more = flat[i + 1];
      if (n1 === "R" && isVowel(n2)) tail = "";
      else if (s === 0 && more && more.w === w && isVowel(n2) && flat[i + 2].w === w) tail = "";
    } else if (n1 === "R" && codaNext) {
      i += 1;
      tail = { AA: "ー", AO: "ー", EH: "ァ", IH: "ァ", UH: "ァ", UW: "ァ", IY: "ァ" }[v] ?? `${tail}ァ`;
    } else if (v === "AO") {
      tail = ["S", "F", "TH", "NG", "G", "R", "N"].includes(n1) || !codaNext ? "" : "ー";
      if (!n1 || (n1 === "L" && codaNext)) tail = "ー";
    } else if (v === "OW" && n1 === "L" && codaNext) tail = "ー";
    else if (v === "IY" && s !== 1) tail = "";
    else if (v === "UW" && s === 0 && (words[w].weak || words[w].key in LIGHT || words[w].key === "into" || isVowel(n1))) tail = "";
    put(head + tail);
    shortBefore = tail === "";
  }
  return out;
}

function joinKana(words, parts) {
  return parts
    .map((kana, i) => {
      if (i === 0) return kana;
      const gap = words[i].linked || !kana || !parts[i - 1] ? "" : " ";
      return gap + kana;
    })
    .join("")
    .trim();
}

// ------------------------------------------------------------ 組み立て

const LIGHT_WORDS = new Set([
  ...Object.keys(WEAK), ...Object.keys(LIGHT),
  ..."i it its this these those is in on by with if will may might must not my their she he which when while what how who been does did one two each any no so into through under rather without before after because whether where more most let both there then now".split(" "),
]);

/** いちばん強く言う語（語句の最後の内容語）。 */
function coreWord(subs) {
  const content = subs.filter((s) => !LIGHT_WORDS.has(s.key));
  return (content.at(-1) ?? subs.at(-1)).label;
}

function buildPhrase(subs, context) {
  const { words, sounds } = connect(subs.map((s) => ({ ...s })), context);
  const parts = toKana(words);
  const kana = joinKana(words, parts);
  // 弱形の語だけは、前後の音とまざっていない単独の読みを残す
  const alone = (i) => {
    const phones = words[i].key === "to" && words[i].phones.at(-1) === "UW0" ? ["T", "UW0"] : WEAK[words[i].key].split(" ");
    if (["T", "D"].includes(phones.at(-1))) phones.splice(-1, 1, "Q");
    return toKana([{ ...words[i], linked: false, phones }])[0];
  };
  // 2語だけを取り出した読み（前の語から移ってきた音は除く）
  const pair = (i, j) => {
    const slice = words.slice(i, j + 1).map((w, k) =>
      k ? w : { ...w, linked: false, phones: w.inserted ? w.phones.slice(1) : w.phones },
    );
    return joinKana(slice, toKana(slice));
  };
  const two = new Set(["flap", "link", "linkR", "linkNg", "glideY", "glideW", "fuse", "same", "near", "hold", "drop", "nasal", "theV"]);
  // you が前の語とまざって別の音になる所（could you など）は、弱形の説明を重ねない
  const fused = new Set(sounds.filter(([type]) => type === "fuse").map(([, i]) => i + 1));
  const packed = sounds.filter(([type, i]) => type !== "weak" || !fused.has(i)).map(([type, i, ...rest]) => {
    const j = two.has(type) ? i + 1 : i;
    const labels = words.slice(i, j + 1).map((w) => w.label);
    return [type, type === "weak" ? alone(i) : pair(i, j), labels, ...rest];
  });
  return { kana, sounds: packed, core: coreWord(subs) };
}

export function buildAll(themes = THEMES) {
  const phrases = {};
  const cuts = {};
  for (const theme of themes) {
    const words = parseWords(theme.script);
    const all = words.flatMap((w) => w.subs);
    const sizes = [];
    let start = 0;
    let offset = 0;
    words.forEach((word, i) => {
      if (!/[.?!]$/.test(word.text)) return;
      sizes.push(...splitSentence(words.slice(start, i + 1)));
      start = i + 1;
    });
    if (start !== words.length) throw new Error(`文が閉じていません: ${theme.id}`);
    let at = 0;
    for (const size of sizes) {
      const slice = words.slice(at, at + size);
      const text = slice.map((w) => w.text).join(" ").replace(/[.,?!;:]+$/, "");
      const subs = slice.flatMap((w) => w.subs);
      const built = buildPhrase(subs, { all, offset });
      const fixed = KANA_OVERRIDES[text];
      if (fixed) built.kana = fixed;
      const seen = phrases[text];
      if (seen && JSON.stringify(seen) !== JSON.stringify(built)) {
        // 同じ語句の読みは、どの課題でも1つにそろえる（先に出たもの）
        if (process.argv.includes("--verbose")) console.warn(`2通り: ${text} | ${seen.kana} | ${built.kana}`);
      } else phrases[text] = built;
      at += size;
      offset += subs.length;
    }
    cuts[theme.id] = sizes;
  }
  return { phrases, cuts };
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").at(-1))) {
  const { phrases, cuts } = buildAll();
  const lines = [
    "// 自動生成（scripts/build-pronunciation.mjs）。手で直さないこと。",
    "// 全課題の英文を語句に分け、語句ごとの正しい発音と音声変化を1つに決めて保存したもの。",
    "// 発音記号のもと: The CMU Pronouncing Dictionary (Carnegie Mellon University)",
    "",
    "/** 語句 → [カタカナ, いちばん強く言う語, 音声変化の一覧] */",
    "export const PHRASES = {",
    ...Object.entries(phrases).map(
      ([text, p]) => `  ${JSON.stringify(text)}: ${JSON.stringify([p.kana, p.core, p.sounds])},`,
    ),
    "};",
    "",
    "/** 課題ごとの、語句の区切り（語数） */",
    "export const PHRASE_CUTS = {",
    ...Object.entries(cuts).map(([id, sizes]) => `  ${JSON.stringify(id)}: ${JSON.stringify(sizes)},`),
    "};",
    "",
  ];
  writeFileSync(new URL("../src/data/pronunciation.js", import.meta.url), lines.join("\n"));
  console.log(`${Object.keys(cuts).length} 課題 / ${Object.keys(phrases).length} 語句`);
}
