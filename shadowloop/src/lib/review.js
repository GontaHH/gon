// 単語ごとの記録を組み立てる。
import { alignTranscript, findPhraseRange, scriptWords } from "./align.js";

export const WORD_STATUS_LABELS = {
  ok: "言えている",
  unclear: "別の音・不明瞭",
  missing: "抜け・聞き取れず",
  prosody: "強勢・リズム",
};

export const WORD_ISSUE_LABELS = {
  unclear: "発音が崩れている",
  missing: "音が抜けている",
  stress: "強勢がずれている",
  rhythm: "リズムが乱れている",
};

/**
 * AI の解析結果から、スクリプトの単語ごとの状態をまとめる。
 * @returns {{words:Array, rate:number, counts:object}}
 */
export function buildReview(script, analysis) {
  const alignment = alignTranscript(
    script,
    analysis.words?.length ? analysis.words : (analysis.transcript ?? ""),
  );
  const words = alignment.words.map((word) => ({
    status: word.status,
    heard: word.heard,
    start: word.start,
    end: word.end,
    notes: [],
  }));

  (analysis.wordMarks ?? []).forEach((mark) => {
    const range = findPhraseRange(script, mark.targetText);
    if (!range) return;
    for (let i = range.start; i <= range.end; i += 1) {
      const word = words[i];
      if (mark.issue === "missing" || mark.issue === "unclear") {
        if (word.status === "ok")
          word.status = mark.issue === "missing" ? "missing" : "unclear";
      } else if (word.status === "ok") {
        word.status = "prosody";
      }
      if (i === range.start && mark.note)
        word.notes.push({
          issue: mark.issue,
          note: mark.note,
          targetText: mark.targetText,
          end: range.end,
        });
    }
  });

  const counts = { ok: 0, unclear: 0, missing: 0, prosody: 0 };
  words.forEach((word) => (counts[word.status] += 1));
  const rate = words.length
    ? Math.round(((counts.ok + counts.prosody) / words.length) * 100)
    : 0;
  // soundMarks は使わない。前の版に戻したときに記録を開けるよう、空で残す
  return { words, rate, counts, soundMarks: [] };
}

/** マイクなしプレビュー用の記録（いくつかの語を崩した架空の結果）。 */
export function buildDemoReview(theme, attemptNo) {
  const display = scriptWords(theme.script);
  const missEvery = Math.max(5, 11 - attemptNo * 2);
  let time = 0.6;
  const words = [];
  display.forEach((word, index) => {
    const length = 0.18 + word.length * 0.035;
    if (index % missEvery === 3) {
      time += length;
      return;
    }
    const heard =
      index % missEvery === 7
        ? word.slice(0, Math.max(2, word.length - 2))
        : word;
    words.push({
      word: heard,
      start: Math.round(time * 100) / 100,
      end: Math.round((time + length) * 100) / 100,
    });
    time += length + 0.05;
  });
  const focus = theme.focus ?? [];
  return buildReview(theme.script, {
    words,
    wordMarks: focus.slice(0, 2).map((item, index) => ({
      targetText: item.phrase.split(" ").slice(0, 2).join(" "),
      issue: index === 0 ? "stress" : "rhythm",
      note: index === 0 ? "中心の語をもう少し強く長く" : "語ごとに切れず一息で",
    })),
  });
}

/** 指定した単語範囲の、自分の録音上の時間（秒）。 */
export function rangeTime(review, start, end) {
  if (!review?.words?.length) return null;
  const slice = review.words.slice(start, end + 1);
  const starts = slice.map((w) => w.start).filter((n) => Number.isFinite(n));
  const ends = slice.map((w) => w.end).filter((n) => Number.isFinite(n));
  if (!starts.length || !ends.length) return null;
  return { start: Math.min(...starts), end: Math.max(...ends) };
}
