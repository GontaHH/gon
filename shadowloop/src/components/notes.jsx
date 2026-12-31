// 振り返りの部品：語句ごとのメモ、練習の前に読むメモ、自分の録音のプレーヤー。
// お手本の音声（保存した課題の音声）は、ここにある部品からは流さない（README「画面の分け方」）。
import { ArrowRight, Pause, Play, Target } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { scriptWords } from "../lib/align";
import { scriptPhrases } from "../lib/pronunciation";
import { shownComment } from "../lib/takes";
import { formatDateTime } from "../lib/utils";
import { GuideBody, SoundGuide, resultLine } from "./guide";
import { PhraseCompare } from "./review";

const GROUPS = {
  GOOD: {
    title: `しっかり聞こえた語句`,
    lead: `この言い方のまま、前後の語句へつなげます。`,
  },
  IMPROVE: {
    title: `次の1回でそろえる語句`,
    lead: `読みとしくみを確かめてから、口に出してみます。`,
  },
};

/** 語句1つ分のメモ：英語 → 正しい発音・音のしくみ・意識すること → 録音の結果。 */
export function NoteCard({ item, no, when, compareProps }) {
  return (
    <article className="note-card">
      <h3 className="note-phrase" lang="en-US">
        <span className="note-no" aria-hidden="true">
          {no}
        </span>
        {item.targetText}
      </h3>
      <GuideBody item={item} when={when} />
      {compareProps && <PhraseCompare phrase={item.targetText} {...compareProps} />}
    </article>
  );
}

export function NoteGroup({ kind, items, when, compareProps }) {
  const group = GROUPS[kind];
  return (
    <section className={`note-group ${kind === `GOOD` ? `is-heard` : `is-next`}`}>
      <header>
        <h2>{group.title}</h2>
        {items.length > 0 && <p>{group.lead}</p>}
      </header>
      {items.map((item, index) => (
        <NoteCard
          key={item.id}
          item={item}
          no={index + 1}
          when={when}
          compareProps={compareProps}
        />
      ))}
      {items.length === 0 && (
        <p className="note-empty">
          {kind === `IMPROVE`
            ? `この録音では、はっきり直したい語句は見つかりませんでした。`
            : `この録音では、該当する語句がありませんでした。`}
        </p>
      )}
    </section>
  );
}

/** 振り返りの冒頭のまとめ。 */
export function TakeSummary({ attempt }) {
  return (
    <section className="take-summary">
      <small>この録音のまとめ</small>
      <p>{shownComment(attempt)}</p>
    </section>
  );
}

/** これまでの回のメモ。回ごとに、その回でそろえる語句だけを並べる。回どうしは比べない。 */
export function EarlierNotes({ rounds }) {
  return (
    <section className="earlier-notes">
      <header>
        <h2>これまでの回のメモ</h2>
        <p>それぞれの録音で、そろえる語句に出たものです。</p>
      </header>
      {rounds.map((round, index) => (
        <details key={round.id} className="earlier-round" open={index < 3}>
          <summary>
            <strong>{round.no}回目</strong>
            {!Number.isNaN(Date.parse(round.submittedAt)) && (
              <time dateTime={round.submittedAt}>{formatDateTime(round.submittedAt)}</time>
            )}
          </summary>
          {round.items.length === 0 ? (
            <p className="note-empty">
              この録音では、はっきり直したい語句は見つかりませんでした。
            </p>
          ) : (
            <ul>
              {round.items.map((item) => (
                <li key={item.id}>
                  <strong lang="en-US">{item.targetText}</strong>
                  {item.guide && <span lang="ja">{item.guide.katakana}</span>}
                  {resultLine(item, `この録音`) && <p>{resultLine(item, `この録音`)}</p>}
                  {item.guide ? (
                    <details className="earlier-guide">
                      <summary>音のしくみを見る</summary>
                      <SoundGuide guide={item.guide} kana={false} />
                    </details>
                  ) : (
                    item.observation && <p>{item.observation}</p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </details>
      ))}
    </section>
  );
}

/**
 * 例文の全文と、正しい発音のカタカナ。課題ごとに固定で、録音の結果は使わない。
 * どの語句も同じ見た目にし、印や色で一部の語句を目立たせない（README「画面の分け方」）。
 */
export function ScriptReading({ script }) {
  const words = scriptWords(script);
  const phrases = scriptPhrases(script);
  if (!phrases.length) return null;
  return (
    <section className="script-reading">
      <header>
        <h2>例文の読み</h2>
        <p>全文を、下の読みを見ながらゆっくり声に出します。</p>
      </header>
      <p className="script-reading-text">
        {phrases.map((phrase) => (
          <span key={phrase.id} className="script-reading-phrase">
            <span lang="en-US">{words.slice(phrase.start, phrase.end + 1).join(` `)}</span>
            <small lang="ja">{phrase.katakana}</small>
          </span>
        ))}
      </p>
    </section>
  );
}

/**
 * 2回目以降の練習で、お手本を聴く前に読むメモ。
 * お手本の再生は出さない。読み終えたら、評価も読みも付かない練習画面へ進む。
 */
export function PracticeNotes({ takeNo, focus, items, earlier = [], script, onStart, onReview }) {
  const improves = items.filter((item) => item.type === `IMPROVE`).slice(0, 3);
  const goods = items.filter((item) => item.type === `GOOD`).slice(0, 3);
  return (
    <main className="practice-notes">
      <header className="practice-notes-head">
        <p className="eyebrow">前の録音のメモ</p>
        <h1>お手本の前に、メモを読む</h1>
        <p>
          {takeNo}
          回目の録音のメモです。ここで読みとしくみを確かめ、次の画面では音だけに集中します。
        </p>
      </header>
      {focus && (
        <section className="practice-next-focus">
          <Target />
          <div>
            <small>いちばん意識すること</small>
            <strong lang="en-US">{focus.targetText}</strong>
            {focus.guide ? <SoundGuide guide={focus.guide} /> : <p>{focus.tip}</p>}
          </div>
        </section>
      )}
      {improves.length > 0 && (
        <NoteGroup kind="IMPROVE" items={improves} when="前の録音" />
      )}
      {goods.length > 0 && (
        <details className="practice-notes-more">
          <summary>しっかり聞こえた語句も見る（{goods.length}）</summary>
          <NoteGroup kind="GOOD" items={goods} when="前の録音" />
        </details>
      )}
      {earlier.length > 0 && <EarlierNotes rounds={earlier} />}
      <ScriptReading script={script} />
      <div className="practice-notes-actions">
        <button type="button" className="practice-notes-start" onClick={onStart}>
          お手本を聴く画面へ <ArrowRight />
        </button>
        <button type="button" className="practice-notes-link" onClick={onReview}>
          振り返りの画面をひらく
        </button>
      </div>
    </main>
  );
}

const clock = (seconds) => {
  const s = Math.max(0, Math.round(seconds || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, `0`)}`;
};

/** 自分の録音のプレーヤー（振り返りの下部）。 */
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
