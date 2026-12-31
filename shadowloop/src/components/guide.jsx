// 正しい発音・音のしくみ・意識すること（語句ごとに固定）の表示。振り返りと練習画面で使う。
import { SOUND_FEATURE_LABELS } from "../lib/labels";

/** kana={false}：すぐ上に読みを出しているときは、読みをくり返さない。 */
export function SoundGuide({ guide, kana = true }) {
  return (
    <dl className="sound-guide">
      {kana && (
        <>
          <dt>正しい発音</dt>
          <dd className="sound-guide-kana">{guide.katakana}</dd>
        </>
      )}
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

/** その録音の結果。正しい発音の説明とは分けて、最後に一言だけ出す。過去の回とは比べない。 */
export function resultLine(item, when = `今回の録音`) {
  if (item.type === `GOOD`) return `${when}：お手本どおりに聞き取れました。`;
  return item.finding ? `${when}：${item.finding}` : ``;
}

/** メモ1件の本文。固定の発音がない語句（用意のない教材）は、観察だけを出す。 */
export function GuideBody({ item, when }) {
  if (!item.guide) return <p className="note-observation">{item.observation}</p>;
  const result = resultLine(item, when);
  return (
    <>
      <SoundGuide guide={item.guide} />
      {result && <p className="sound-guide-result">{result}</p>}
    </>
  );
}
