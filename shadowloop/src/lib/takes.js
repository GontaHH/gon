// 提出1回分の記録（take）を画面に出すときの決まり。
// 評価は、その回の録音だけについて出す。過去の回との比較（上がった・直った・続いている）は作らない。

import { withGuide } from "./pronunciation.js";

/** 以前の版が保存した、前の回との比較を含む講評。画面には出さない（保存した記録は書き換えない）。 */
const COMPARES_TAKES = /前回|前よりも?|お疲れ様/;

/** 振り返りの冒頭に出す文章。 */
export function shownComment(attempt) {
  const comment = attempt?.coachComment;
  if (comment && !COMPARES_TAKES.test(comment)) return comment;
  const next = (attempt?.feedback ?? []).filter((item) => item.type === "IMPROVE").length;
  return next > 0
    ? `よく聞こえた語句と、次にそろえたい語句を${next}つ書き出しました。上から順に、読みとしくみを確かめてください。`
    : `よく聞こえた語句を書き出しました。このまま全体の流れへ広げていきましょう。`;
}

/** 採点結果のメモを、保存する形にする。保存するのは今回の内容だけ。 */
export function savedFeedback(themeId, attemptNo, feedback) {
  return feedback.map((item, index) => {
    const { status: _status, ...rest } = item;
    return { ...rest, id: `${themeId}-${attemptNo}-${item.type.toLowerCase()}-${index}` };
  });
}

/**
 * これまでの回の「そろえる語句」を、新しい回から順に並べる（直前の回は別に出すので含めない）。
 * それぞれの回の記録をそのまま並べるだけで、回どうしを比べたり、数えたりはしない。
 */
export function earlierNotes(script, attempts) {
  return (attempts ?? [])
    .slice(0, -1)
    .map((attempt) => ({
      id: attempt.id,
      no: attempt.attemptNo,
      submittedAt: attempt.submittedAt,
      items: (attempt.feedback ?? [])
        .filter((item) => item.type === "IMPROVE")
        .map((item) => withGuide(script, item)),
    }))
    .reverse();
}
