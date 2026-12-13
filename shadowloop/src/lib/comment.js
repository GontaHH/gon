// 添削画面に出す指摘の本文。

/** 指摘の本文。AI のトレーナーコメントがなければ（古い記録）観察・行動から組み立てる。 */
export function correctionComment(item) {
  if (item.comment) return item.comment;
  const guide = item.pronunciationGuide;
  if (item.type === `GOOD`)
    return guide?.heardKatakana
      ? `${item.observation} [${guide.heardKatakana}]のように発話できていらっしゃいました。`
      : item.observation;
  // Development：あなたの発音 → 正しい発音 → 理由 の順
  if (guide?.katakana)
    return [
      guide.heardKatakana &&
        `あなたは[${guide.heardKatakana}]のように発音しています。`,
      guide.heardKatakana
        ? `そうではなく、正しくは[${guide.katakana}]です。`
        : `正しくは[${guide.katakana}]です。`,
      guide.explanation,
    ]
      .filter(Boolean)
      .join(``);
  return [item.observation, item.action].filter(Boolean).join(` `);
}
