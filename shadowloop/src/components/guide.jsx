// 正しい発音・音のしくみ・意識すること（語句ごとに固定）の表示。振り返りと練習画面で使う。
import { SOUND_FEATURE_LABELS } from "../lib/labels";

export function SoundGuide({ guide }) {
  return (
    <dl className="sound-guide">
      <dt>正しい発音</dt>
      <dd className="sound-guide-kana">［{guide.katakana}］</dd>
      <dt>音のしくみ</dt>
      <dd>
        <ul>
          {guide.sounds.map((sound, index) => (
            <li key={index}>
              <b>{SOUND_FEATURE_LABELS[sound.feature]}</b>
              {sound.text}
            </li>
          ))}
        </ul>
      </dd>
      <dt>意識すること</dt>
      <dd>{guide.focus}</dd>
    </dl>
  );
}

/** 今回の録音の結果。正しい発音の説明とは分けて、最後に一言だけ出す。 */
export function resultLine(item) {
  if (item.type === `GOOD`)
    return `今回はそのように発音できていらっしゃいました。${item.status === `improved` ? `改善ポイントクリアです。` : ``}`;
  return item.finding ? `今回の録音：${item.finding}` : ``;
}

/** 添削1件の本文。固定の発音がない語句（用意のない教材）は、観察だけを出す。 */
export function GuideBody({ item }) {
  if (!item.guide) return <p className="correction-entry-comment">{item.observation}</p>;
  const result = resultLine(item);
  return (
    <>
      <SoundGuide guide={item.guide} />
      {result && (
        <p className={`sound-guide-result ${item.type === `GOOD` ? `is-good` : `is-development`}`}>{result}</p>
      )}
    </>
  );
}
