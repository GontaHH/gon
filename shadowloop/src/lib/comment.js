// 添削画面に出す指摘の本文。サーバー（Netlify Functions）と画面の両方から使う。

/** カタカナの読みを比べるための形（空白・記号・長音・促音の差は無視し、ひらがなはカタカナに）。 */
export function normalizeKana(text) {
  return String(text ?? "")
    .normalize("NFKC")
    .replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60))
    .replace(/[\s[\]［］「」・･、。,.\-‐ー〜~ッ]/g, "")
    .toLowerCase();
}

/** 「あなたの発音」と「正しい発音」が実質同じか。 */
export function isSameSound(heard, target) {
  const a = normalizeKana(heard);
  return Boolean(a) && a === normalizeKana(target);
}

const LEAD =
  /あなたは\s*\[([^\]]*)\]\s*のように発音しています。\s*そうではなく、?\s*(正しくは\s*\[([^\]]*)\])/;

/**
 * 「あなたは[X]のように発音しています。そうではなく、正しくは[Y]です。」で X と Y が同じなら、
 * 違いのない比較を消して「正しくは[Y]です。」から始める。
 */
export function dropSameSoundLead(comment) {
  const text = String(comment ?? "");
  const match = text.match(LEAD);
  if (!match || !isSameSound(match[1], match[3])) return text;
  return text.replace(LEAD, "$2");
}

const CAN_DO = "今回はそのように発音できていらっしゃいました。";
const CLEARED = "改善ポイントクリアです。";

/**
 * Good Point の本文。2回目以降に「こう言えばいい」を確かめられるよう、
 * 正しい発音 [カタカナ] と「そのように発音できていた」ことを必ず含める。
 */
export function goodComment(comment, katakana) {
  let text = String(comment ?? "").trim();
  const kana = String(katakana ?? "").trim();
  if (kana && !text.includes("[")) text = `正しい発音は[${kana}]です。${text}`;
  if (!/でき(て|まし)/.test(text)) {
    text = text.includes(CLEARED)
      ? text.replace(CLEARED, `${CAN_DO}${CLEARED}`)
      : `${text}${CAN_DO}`;
  }
  return text;
}

/** 指摘の本文。AI のトレーナーコメントがなければ（古い記録）観察・行動から組み立てる。 */
export function correctionComment(item) {
  const guide = item.pronunciationGuide;
  if (item.type === `GOOD`) {
    if (item.comment) return goodComment(item.comment, guide?.katakana);
    if (guide?.katakana)
      return goodComment(
        [item.observation, guide.explanation].filter(Boolean).join(``),
        guide.katakana,
      );
    return guide?.heardKatakana
      ? `${item.observation} [${guide.heardKatakana}]のように発話できていらっしゃいました。`
      : item.observation;
  }
  if (item.comment) return dropSameSoundLead(item.comment);
  // Development：あなたの発音 → 正しい発音 → 理由 の順（同じ音なら比較は出さない）
  if (guide?.katakana) {
    const heard =
      guide.heardKatakana && !isSameSound(guide.heardKatakana, guide.katakana)
        ? guide.heardKatakana
        : "";
    return [
      heard && `あなたは[${heard}]のように発音しています。`,
      heard
        ? `そうではなく、正しくは[${guide.katakana}]です。`
        : `正しくは[${guide.katakana}]です。`,
      guide.explanation,
    ]
      .filter(Boolean)
      .join(``);
  }
  return [item.observation, item.action].filter(Boolean).join(` `);
}
