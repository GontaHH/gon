// 添削画面（講評・Good Point / Development Point・スクリプト上の添削表示・録音プレーヤー）。
import { Check, Flame, Pause, Play } from "lucide-react";
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { findPhraseRange, scriptWords } from "../lib/align";
import { phraseContext } from "../lib/utils";
import { PhraseCompare } from "./review";

/** 指摘の本文。AI のトレーナーコメントがなければ（古い記録）観察・行動から組み立てる。 */
export function correctionComment(item) {
  if (item.comment) return item.comment;
  const guide = item.pronunciationGuide;
  if (item.type === `GOOD`)
    return guide?.heardKatakana
      ? `${item.observation} [${guide.heardKatakana}]のように発話できていらっしゃいました。`
      : item.observation;
  if (guide?.heardKatakana && guide?.katakana)
    return `[${guide.heardKatakana}]のように発話されていました。音源を正確に捉え[${guide.katakana}]のように意識して発話してみましょう。`;
  return [item.observation, item.action].filter(Boolean).join(` `);
}

export function KindBadge({ type }) {
  return type === `GOOD` ? (
    <span className="kind-badge is-good">
      <Check aria-hidden="true" /> Good
    </span>
  ) : (
    <span className="kind-badge is-development">
      <Flame aria-hidden="true" /> Development
    </span>
  );
}

export function CorrectionItem({ item, script, compareProps }) {
  const context = phraseContext(script, item.targetText);
  const kana = item.pronunciationGuide?.katakana?.trim();
  return (
    <article className={`correction-entry ${item.type === `GOOD` ? `is-good` : `is-development`}`}>
      <div className="correction-entry-badges">
        <KindBadge type={item.type} />
        {item.type === `GOOD` && item.status === `improved` && (
          <span className="improved-badge">改善されていました！</span>
        )}
        {item.type === `IMPROVE` && item.status === `continued` && (
          <span className="continued-badge">継続課題</span>
        )}
      </div>
      <p className="correction-entry-phrase" lang="en-US">
        - {context.before && <>{context.before} </>}[{context.target}]
        {kana && (
          <span className="phrase-kana" lang="ja">
            {kana}
          </span>
        )}
        {context.after && (/^[.,!?;:]/.test(context.after) ? context.after : ` ${context.after}`)}
      </p>
      <p className="correction-entry-comment">{correctionComment(item)}</p>
      <PhraseCompare phrase={item.targetText} {...compareProps} />
    </article>
  );
}

export function CorrectionSection({ kind, items, script, compareProps }) {
  const [open, setOpen] = useState(true);
  const good = kind === `GOOD`;
  return (
    <section className={`correction-section ${good ? `is-good` : `is-development`}`}>
      <button
        type="button"
        className="correction-section-head"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span>{good ? `Good Point` : `Development Point`}</span>
        <span className={`correction-caret ${open ? `is-open` : ``}`} aria-hidden="true" />
      </button>
      {open &&
        items.map((item) => (
          <CorrectionItem key={item.id} item={item} script={script} compareProps={compareProps} />
        ))}
    </section>
  );
}

/** スクリプト全文に Good / Development の語句を色付けし、タップでその添削を表示する。 */
export function CorrectionScript({ script, translation, showTranslation, feedback, compareProps }) {
  const tokens = useMemo(() => scriptWords(script), [script]);
  const ranges = useMemo(
    () =>
      feedback
        .map((item) => ({ item, range: findPhraseRange(script, item.targetText) }))
        .filter((entry) => entry.range),
    [feedback, script],
  );
  const [selectedId, setSelectedId] = useState(null);
  const [cardTop, setCardTop] = useState(0);
  const containerRef = useRef(null);
  const selected = ranges.find((entry) => entry.item.id === selectedId) ?? null;

  // 選んだ語句のすぐ下にカードを出す
  useLayoutEffect(() => {
    if (!selected || !containerRef.current) return;
    const marks = containerRef.current.querySelectorAll(`[data-feedback="${selected.item.id}"]`);
    const last = marks[marks.length - 1];
    if (last) setCardTop(last.offsetTop + last.offsetHeight + 6);
  }, [selected]);
  useEffect(() => setSelectedId(null), [script]);

  const itemAt = (index) => ranges.find(({ range }) => range.start <= index && index <= range.end);

  return (
    <section className="correction-script" ref={containerRef}>
      <p className="correction-script-text" lang="en-US">
        {tokens.map((token, index) => {
          const entry = itemAt(index);
          const next = itemAt(index + 1);
          const joinNext = entry && next && entry.item.id === next.item.id;
          if (!entry)
            return (
              <Fragment key={index}>
                {token}{" "}
              </Fragment>
            );
          const isSelected = entry.item.id === selectedId;
          return (
            <Fragment key={index}>
              <mark
                data-feedback={entry.item.id}
                className={`cs-mark ${entry.item.type === `GOOD` ? `is-good` : `is-development`} ${isSelected ? `is-selected` : ``} ${joinNext ? `join-next` : ``}`}
                role="button"
                tabIndex={0}
                onClick={() => setSelectedId(isSelected ? null : entry.item.id)}
                onKeyDown={(event) => {
                  if (event.key === `Enter` || event.key === ` `) {
                    event.preventDefault();
                    setSelectedId(isSelected ? null : entry.item.id);
                  }
                }}
              >
                {token}
                {joinNext ? " " : ""}
              </mark>
              {joinNext ? "" : " "}
            </Fragment>
          );
        })}
      </p>
      {showTranslation && translation && <p className="correction-script-translation">{translation}</p>}
      {!selected && ranges.length > 0 && (
        <p className="correction-script-hint">色の付いた語句をタップすると、添削が表示されます。</p>
      )}
      {selected && (
        <div
          className={`correction-popover ${selected.item.type === `GOOD` ? `is-good` : `is-development`}`}
          style={{ top: cardTop }}
          role="dialog"
          aria-label="添削"
        >
          <button
            type="button"
            className="correction-popover-close"
            aria-label="閉じる"
            onClick={() => setSelectedId(null)}
          >
            ×
          </button>
          <KindBadge type={selected.item.type} />
          <p className="correction-entry-comment">{correctionComment(selected.item)}</p>
          <PhraseCompare phrase={selected.item.targetText} {...compareProps} />
        </div>
      )}
    </section>
  );
}

const clock = (seconds) => {
  const s = Math.max(0, Math.round(seconds || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, `0`)}`;
};

/** 自分の録音のプレーヤー（添削タブの下部）。 */
export function RecordingPlayer({ url, fallbackDuration }) {
  const audioRef = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(fallbackDuration || 0);
  useEffect(() => {
    setPlaying(false);
    setTime(0);
  }, [url]);
  const audio = audioRef.current;
  const total = duration || fallbackDuration || 0;
  return (
    <div className="recording-player">
      <audio
        ref={audioRef}
        src={url ?? undefined}
        preload="metadata"
        playsInline
        onLoadedMetadata={(event) => {
          const d = event.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
        }}
        onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
      />
      <button
        type="button"
        className="recording-player-toggle"
        disabled={!url}
        aria-label={playing ? `一時停止` : `自分の録音を再生`}
        onClick={() => {
          if (!audio) return;
          if (audio.paused) audio.play().catch(() => setPlaying(false));
          else audio.pause();
        }}
      >
        {playing ? <Pause /> : <Play />}
      </button>
      <span className="recording-player-time">{clock(time)}</span>
      <input
        type="range"
        min={0}
        max={total || 1}
        step={0.1}
        value={Math.min(time, total || 1)}
        disabled={!url}
        aria-label="再生位置"
        onChange={(event) => {
          const value = Number(event.target.value);
          setTime(value);
          if (audio) audio.currentTime = value;
        }}
      />
      <span className="recording-player-time">-{clock(total - time)}</span>
    </div>
  );
}
