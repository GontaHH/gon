// スクリプトと「AIが聞き取った内容」を単語単位で突き合わせる。
// サーバー（Netlify Functions）と画面の両方から使う。ブラウザ専用 API は使わないこと。

const ONES = [
  "zero",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "eleven",
  "twelve",
  "thirteen",
  "fourteen",
  "fifteen",
  "sixteen",
  "seventeen",
  "eighteen",
  "nineteen",
];
const TENS = [
  "",
  "",
  "twenty",
  "thirty",
  "forty",
  "fifty",
  "sixty",
  "seventy",
  "eighty",
  "ninety",
];

function numberToWords(n) {
  if (!Number.isFinite(n) || n < 0 || n > 9999) return [String(n)];
  if (n < 20) return [ONES[n]];
  if (n < 100)
    return n % 10 ? [TENS[Math.floor(n / 10)], ONES[n % 10]] : [TENS[n / 10]];
  if (n < 1000) {
    const rest = n % 100;
    return [
      ONES[Math.floor(n / 100)],
      "hundred",
      ...(rest ? numberToWords(rest) : []),
    ];
  }
  const rest = n % 1000;
  return [
    ...numberToWords(Math.floor(n / 1000)),
    "thousand",
    ...(rest ? numberToWords(rest) : []),
  ];
}

/** 比較用に正規化した単語（小文字・記号除去）。 */
export function normalizeToken(text) {
  return String(text)
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[^a-z0-9']/g, "")
    .replace(/^'+|'+$/g, "");
}

/** 聞き取り結果の 1 語を比較単位に分ける（数字は英単語に、ハイフンは分割）。 */
function expandHeardToken(raw) {
  const text = String(raw).toLowerCase().replace(/[’‘]/g, "'");
  const time = text.match(/^(\d{1,2}):(\d{2})/);
  if (time) {
    const minutes = Number(time[2]);
    return [
      ...numberToWords(Number(time[1])),
      ...(minutes ? numberToWords(minutes) : []),
    ];
  }
  const parts = text
    .split(/[-–—/]/)
    .map(normalizeToken)
    .filter(Boolean);
  return parts.flatMap((part) =>
    /^\d+$/.test(part) ? numberToWords(Number(part)) : [part],
  );
}

/** スクリプトを表示用の単語に分ける（空白区切り。画面の既存処理と同じ）。 */
export function scriptWords(script) {
  return String(script).match(/\S+/g) ?? [];
}

function levenshtein(a, b) {
  if (a === b) return 0;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const tmp = prev[j];
      prev[j] = Math.min(
        prev[j] + 1,
        prev[j - 1] + 1,
        diag + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      diag = tmp;
    }
  }
  return prev[b.length];
}

function similarity(a, b) {
  if (!a || !b) return 0;
  return 1 - levenshtein(a, b) / Math.max(a.length, b.length);
}

const MATCH = 3;
const NEAR = 1;
const MISMATCH = -1;
const GAP = -1;

/**
 * スクリプトと聞き取り結果を突き合わせる。
 * @param {string} script お手本の英文
 * @param {Array<{word:string,start?:number,end?:number}>|string} heard 聞き取り結果（単語とタイムスタンプ、または文字列）
 * @returns {{words: Array<{text:string,status:'ok'|'unclear'|'missing',heard:string,start:number|null,end:number|null}>, rate:number, counts:{ok:number,unclear:number,missing:number}, extraCount:number}}
 */
export function alignTranscript(script, heard) {
  const display = scriptWords(script);
  const units = [];
  display.forEach((word, wordIndex) => {
    const parts = word.split(/[-–—]/).map(normalizeToken).filter(Boolean);
    (parts.length
      ? parts
      : [normalizeToken(word) || word.toLowerCase()]
    ).forEach((norm) => units.push({ norm, wordIndex }));
  });

  const heardList = Array.isArray(heard)
    ? heard
    : String(heard ?? "")
        .split(/\s+/)
        .filter(Boolean)
        .map((word) => ({ word }));
  const heardUnits = [];
  heardList.forEach((item) => {
    const start = Number.isFinite(item.start) ? item.start : null;
    const end = Number.isFinite(item.end) ? item.end : null;
    expandHeardToken(item.word).forEach((norm) =>
      heardUnits.push({ norm, raw: item.word, start, end }),
    );
  });

  const n = units.length;
  const m = heardUnits.length;
  const score = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  const move = Array.from({ length: n + 1 }, () => new Uint8Array(m + 1)); // 1=対応 2=スクリプト側のみ 3=聞き取り側のみ
  for (let i = 1; i <= n; i += 1) {
    score[i][0] = i * GAP;
    move[i][0] = 2;
  }
  for (let j = 1; j <= m; j += 1) {
    score[0][j] = j * GAP;
    move[0][j] = 3;
  }
  const pairScore = (a, b) => {
    if (a === b) return MATCH;
    return similarity(a, b) >= 0.6 ? NEAR : MISMATCH;
  };
  for (let i = 1; i <= n; i += 1) {
    for (let j = 1; j <= m; j += 1) {
      const diag =
        score[i - 1][j - 1] +
        pairScore(units[i - 1].norm, heardUnits[j - 1].norm);
      const up = score[i - 1][j] + GAP;
      const left = score[i][j - 1] + GAP;
      if (diag >= up && diag >= left) {
        score[i][j] = diag;
        move[i][j] = 1;
      } else if (up >= left) {
        score[i][j] = up;
        move[i][j] = 2;
      } else {
        score[i][j] = left;
        move[i][j] = 3;
      }
    }
  }

  const unitResult = new Array(n);
  let extraCount = 0;
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    const step = move[i][j];
    if (step === 1) {
      const unit = units[i - 1];
      const h = heardUnits[j - 1];
      const status = unit.norm === h.norm ? "ok" : "unclear";
      unitResult[i - 1] = { status, heard: h.raw, start: h.start, end: h.end };
      i -= 1;
      j -= 1;
    } else if (step === 2) {
      unitResult[i - 1] = {
        status: "missing",
        heard: "",
        start: null,
        end: null,
      };
      i -= 1;
    } else {
      extraCount += 1;
      j -= 1;
    }
  }

  const rank = { ok: 0, unclear: 1, missing: 2 };
  const words = display.map((text) => ({
    text,
    status: "ok",
    heard: "",
    start: null,
    end: null,
    _seen: false,
  }));
  units.forEach((unit, index) => {
    const result = unitResult[index];
    const word = words[unit.wordIndex];
    if (!word._seen || rank[result.status] > rank[word.status])
      word.status = result.status;
    if (result.heard && !word.heard.includes(result.heard))
      word.heard = word.heard ? `${word.heard} ${result.heard}` : result.heard;
    if (result.start !== null)
      word.start =
        word.start === null ? result.start : Math.min(word.start, result.start);
    if (result.end !== null)
      word.end =
        word.end === null ? result.end : Math.max(word.end, result.end);
    word._seen = true;
  });
  words.forEach((word) => delete word._seen);
  fillMissingTimes(words);

  const counts = { ok: 0, unclear: 0, missing: 0 };
  words.forEach((word) => (counts[word.status] += 1));
  const rate = words.length ? Math.round((counts.ok / words.length) * 100) : 0;
  return { words, rate, counts, extraCount };
}

/** 聞き取れなかった語の時間を前後の語から補う（自分の録音の頭出しに使う）。 */
function fillMissingTimes(words) {
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index];
    if (word.start !== null && word.end !== null) continue;
    let before = null;
    for (let k = index - 1; k >= 0; k -= 1)
      if (words[k].end !== null) {
        before = words[k].end;
        break;
      }
    let after = null;
    for (let k = index + 1; k < words.length; k += 1)
      if (words[k].start !== null) {
        after = words[k].start;
        break;
      }
    if (before === null && after === null) continue;
    word.start = before ?? Math.max(0, after - 0.4);
    word.end = after ?? before + 0.4;
    word.estimated = true;
  }
}

/** スクリプト中の語句の位置（単語インデックス）を探す。見つからなければ null。 */
export function findPhraseRange(script, phrase) {
  const words = scriptWords(script).map(normalizeToken);
  const target = String(phrase ?? "")
    .split(/\s+/)
    .map(normalizeToken)
    .filter(Boolean);
  if (!target.length) return null;
  for (let start = 0; start <= words.length - target.length; start += 1) {
    if (target.every((token, offset) => words[start + offset] === token)) {
      return { start, end: start + target.length - 1 };
    }
  }
  return null;
}
