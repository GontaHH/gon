// 添削画面の部品：再現率サマリー、書き込み入りスクリプト、聴き比べボタン。
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  CircleCheck,
  Ear,
  History,
  Mic,
  Target,
  Volume2,
  X,
} from "lucide-react";
import { findPhraseRange, scriptWords } from "../lib/align";
import { SOUND_CHECK_STATUS_LABELS, SOUND_FEATURE_LABELS } from "../lib/labels";
import {
  SOUND_MARK_SHORT,
  WORD_ISSUE_LABELS,
  WORD_STATUS_LABELS,
  rangeTime,
} from "../lib/review";

/** お手本の語句を読み上げる（ブラウザの音声合成）。 */
export function speakText(text, { rate = 0.9, volume = 0.9 } = {}) {
  if (typeof window === "undefined" || !("speechSynthesis" in window))
    return false;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = "en-US";
  utterance.rate = rate;
  utterance.volume = volume;
  window.speechSynthesis.speak(utterance);
  return true;
}

/** 録音の一部分だけを再生する。 */
export function useSegmentPlayer() {
  const audioRef = useRef(null);
  const stopAtRef = useRef(null);
  const [playingKey, setPlayingKey] = useState(null);

  useEffect(() => {
    const audio = new Audio();
    audio.preload = "auto";
    const onTime = () => {
      if (
        stopAtRef.current !== null &&
        audio.currentTime >= stopAtRef.current
      ) {
        audio.pause();
      }
    };
    const onStop = () => setPlayingKey(null);
    audio.addEventListener("timeupdate", onTime);
    audio.addEventListener("pause", onStop);
    audio.addEventListener("ended", onStop);
    audioRef.current = audio;
    return () => {
      audio.pause();
      audio.removeEventListener("timeupdate", onTime);
      audio.removeEventListener("pause", onStop);
      audio.removeEventListener("ended", onStop);
      audioRef.current = null;
    };
  }, []);

  const play = useCallback((key, url, start, end) => {
    const audio = audioRef.current;
    if (!audio || !url) return;
    window.speechSynthesis?.cancel();
    if (audio.src !== url) audio.src = url;
    const from = Math.max(0, (start ?? 0) - 0.25);
    stopAtRef.current = Number.isFinite(end) ? end + 0.3 : null;
    const begin = () => {
      audio.currentTime = from;
      audio
        .play()
        .then(() => setPlayingKey(key))
        .catch(() => setPlayingKey(null));
    };
    if (audio.readyState >= 1) begin();
    else audio.addEventListener("loadedmetadata", begin, { once: true });
  }, []);

  const stop = useCallback(() => audioRef.current?.pause(), []);
  return { play, stop, playingKey };
}

/** 「お手本」「今回の自分」「前回の自分」を聴き比べるボタン列。 */
export function CompareButtons({
  phrase,
  range,
  review,
  previousReview,
  recordingUrl,
  previousRecordingUrl,
  player,
  speech,
}) {
  const now =
    range && recordingUrl ? rangeTime(review, range.start, range.end) : null;
  const before =
    range && previousRecordingUrl
      ? rangeTime(previousReview, range.start, range.end)
      : null;
  const key = range ? `${range.start}-${range.end}` : phrase;
  return (
    <div className="compare-buttons" role="group" aria-label="聴き比べ">
      <button type="button" onClick={() => speakText(phrase, speech)}>
        <Volume2 />
        お手本
      </button>
      <button
        type="button"
        disabled={!now}
        className={player.playingKey === `now-${key}` ? "is-playing" : ""}
        onClick={() =>
          now && player.play(`now-${key}`, recordingUrl, now.start, now.end)
        }
        title={now ? undefined : "この端末に今回の録音がないため再生できません"}
      >
        <Mic />
        今回の自分
      </button>
      {previousRecordingUrl && (
        <button
          type="button"
          disabled={!before}
          className={player.playingKey === `before-${key}` ? "is-playing" : ""}
          onClick={() =>
            before &&
            player.play(
              `before-${key}`,
              previousRecordingUrl,
              before.start,
              before.end,
            )
          }
        >
          <History />
          前回の自分
        </button>
      )}
    </div>
  );
}

/** 再現率（言えた語の割合）と内訳、4回分の推移。 */
export function ReviewSummary({ review, attempts, currentAttemptNo }) {
  const history = attempts
    .filter((attempt) => attempt.review)
    .sort((a, b) => a.attemptNo - b.attemptNo)
    .slice(-4);
  const previous = history
    .filter((attempt) => attempt.attemptNo < currentAttemptNo)
    .at(-1);
  const delta = previous ? review.rate - previous.review.rate : null;
  const total = review.words.length || 1;
  const parts = [
    { key: "ok", count: review.counts.ok + review.counts.prosody },
    { key: "unclear", count: review.counts.unclear },
    { key: "missing", count: review.counts.missing },
  ];
  return (
    <section className="review-summary-card" aria-label="再現率">
      <div className="review-rate">
        <div className="rate-ring" style={{ "--rate": review.rate }}>
          <strong>
            {review.rate}
            <small>%</small>
          </strong>
        </div>
        <div className="rate-copy">
          <small>REPRODUCTION</small>
          <h2>再現率</h2>
          <p>
            全{review.words.length}語のうち、お手本どおりに言えた語の割合です。
            {delta !== null && (
              <span
                className={
                  delta > 0
                    ? "rate-delta up"
                    : delta < 0
                      ? "rate-delta down"
                      : "rate-delta"
                }
              >
                前回から {delta > 0 ? "+" : ""}
                {delta}pt
              </span>
            )}
          </p>
        </div>
      </div>
      <div className="rate-bar" aria-hidden="true">
        {parts.map((part) => (
          <i
            key={part.key}
            className={`seg-${part.key}`}
            style={{ width: `${(part.count / total) * 100}%` }}
          />
        ))}
      </div>
      <ul className="rate-legend">
        <li className="seg-ok">
          言えた <b>{review.counts.ok + review.counts.prosody}</b>
        </li>
        <li className="seg-unclear">
          別の音・不明瞭 <b>{review.counts.unclear}</b>
        </li>
        <li className="seg-missing">
          抜け <b>{review.counts.missing}</b>
        </li>
      </ul>
      {history.length > 1 && (
        <div className="rate-history" aria-label="再現率の推移">
          {history.map((attempt) => (
            <div
              key={attempt.id}
              className={
                attempt.attemptNo === currentAttemptNo ? "is-current" : ""
              }
            >
              <span
                style={{ height: `${Math.max(6, attempt.review.rate)}%` }}
              />
              <small>{attempt.attemptNo}回目</small>
              <b>{attempt.review.rate}%</b>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

const FILTERS = [
  { key: "all", label: "すべて" },
  { key: "words", label: "発音" },
  { key: "sounds", label: "音声変化" },
];

/** トレーナーが書き込んだようなスクリプト。語をタップすると詳細と聴き比べ。 */
export function MarkedScript({
  script,
  translation,
  review,
  feedback,
  previousReview,
  recordingUrl,
  previousRecordingUrl,
  speech,
}) {
  const words = useMemo(() => scriptWords(script), [script]);
  const [filter, setFilter] = useState("all");
  const [selected, setSelected] = useState(null);
  const player = useSegmentPlayer();

  const markAt = useMemo(() => {
    const map = new Map();
    review.soundMarks.forEach((mark) => {
      for (let i = mark.start; i <= mark.end; i += 1) map.set(i, mark);
    });
    return map;
  }, [review.soundMarks]);

  const feedbackRanges = useMemo(
    () =>
      (feedback ?? [])
        .map((item) => ({
          item,
          range: findPhraseRange(script, item.targetText),
        }))
        .filter((entry) => entry.range),
    [feedback, script],
  );

  const selection = useMemo(() => {
    if (selected === null) return null;
    const mark = markAt.get(selected);
    const related = feedbackRanges.filter(
      ({ range }) => range.start <= selected && selected <= range.end,
    );
    let range = mark
      ? { start: mark.start, end: mark.end }
      : { start: selected, end: selected };
    if (!mark && related[0]) range = related[0].range;
    // 1語だけだと聴き比べにくいので、前後を含める
    if (range.start === range.end)
      range = {
        start: Math.max(0, selected - 1),
        end: Math.min(words.length - 1, selected + 1),
      };
    const notes = review.words
      .slice(range.start, range.end + 1)
      .flatMap((word) => word.notes ?? []);
    return {
      range,
      phrase: words
        .slice(range.start, range.end + 1)
        .join(" ")
        .replace(/[.,!?;:]+$/, ""),
      word: review.words[selected],
      wordText: words[selected],
      mark,
      related: related.map((entry) => entry.item),
      notes,
    };
  }, [selected, markAt, feedbackRanges, review.words, words]);

  // 書き込み（wordMarks）の読み。語句の最後の語の後ろに出す
  const kanaAfter = useMemo(() => {
    const map = new Map();
    review.words.forEach((word, index) =>
      (word.notes ?? []).forEach((note) => {
        const kana = note.katakana?.trim();
        if (!kana) return;
        const end = Number.isInteger(note.end)
          ? note.end
          : (findPhraseRange(script, note.targetText)?.end ?? index);
        map.set(end, [...(map.get(end) ?? []), kana]);
      }),
    );
    return map;
  }, [review.words, script]);

  const showWords = filter !== "sounds";
  const showSounds = filter !== "words";

  return (
    <section className="marked-script-card">
      <div className="marked-script-head">
        <div>
          <small>MARKED SCRIPT</small>
          <h3>添削スクリプト</h3>
        </div>
        <div
          className="segmented-control"
          role="group"
          aria-label="書き込みの表示"
        >
          {FILTERS.map((item) => (
            <button
              key={item.key}
              className={filter === item.key ? "is-active" : ""}
              onClick={() => setFilter(item.key)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>
      <ul className="marked-legend">
        {showWords && (
          <>
            <li className="lg-unclear">別の音・不明瞭</li>
            <li className="lg-missing">抜け</li>
            <li className="lg-prosody">強勢・リズム</li>
          </>
        )}
        {showSounds && (
          <>
            <li className="lg-sound-good">音声変化 できた</li>
            <li className="lg-sound-improve">音声変化 要練習</li>
          </>
        )}
      </ul>
      <p className="marked-script" lang="en-US">
        {words.map((text, index) => {
          const word = review.words[index] ?? { status: "ok" };
          const mark = showSounds ? markAt.get(index) : null;
          const linkNext =
            mark && mark.feature === "linking" && index < mark.end;
          const classes = [
            "mw",
            showWords && word.status !== "ok" ? `mw-${word.status}` : "",
            mark ? `sm sm-${mark.status}` : "",
            mark && index === mark.start ? "sm-first" : "",
            mark && index === mark.end ? "sm-last" : "",
            showWords && word.notes?.length ? "has-note" : "",
            selection &&
            index >= selection.range.start &&
            index <= selection.range.end
              ? "is-selected"
              : "",
          ]
            .filter(Boolean)
            .join(" ");
          return (
            <Fragment key={`${text}-${index}`}>
              <span className="mw-wrap">
                <button
                  type="button"
                  className={classes}
                  onClick={() => setSelected(selected === index ? null : index)}
                >
                  {mark && index === mark.start && (
                    <sup
                      className={`sm-tag sm-tag-${mark.feature}`}
                      aria-label={SOUND_FEATURE_LABELS[mark.feature]}
                    >
                      {SOUND_MARK_SHORT[mark.feature]}
                    </sup>
                  )}
                  {text}
                </button>
                {linkNext && (
                  <span className="link-arc" aria-hidden="true">
                    ‿
                  </span>
                )}
                {showWords &&
                  kanaAfter.get(index)?.map((kana, k) => (
                    <span key={k} className="mw-kana" lang="ja">
                      {kana}
                    </span>
                  ))}
              </span>
              {linkNext ? "" : " "}
            </Fragment>
          );
        })}
      </p>
      {!selection && (
        <p className="marked-hint">
          印の付いた語をタップすると、聞こえた音・直し方・聴き比べが表示されます。
        </p>
      )}
      {selection && (
        <article className="mark-detail" aria-live="polite">
          <button
            className="inline-close"
            onClick={() => setSelected(null)}
            aria-label="閉じる"
          >
            <X />
          </button>
          <p className="mark-detail-phrase" lang="en-US">
            {selection.phrase}
          </p>
          <ul className="mark-detail-facts">
            <li className={`fact-${selection.word?.status ?? "ok"}`}>
              <strong>{selection.wordText}</strong>：
              {WORD_STATUS_LABELS[selection.word?.status ?? "ok"]}
              {selection.word?.status === "unclear" && selection.word.heard && (
                <>
                  （<span lang="en-US">“{selection.word.heard}”</span>{" "}
                  と聞こえました）
                </>
              )}
            </li>
            {selection.mark && (
              <li className={`fact-sound-${selection.mark.status}`}>
                <strong>{SOUND_FEATURE_LABELS[selection.mark.feature]}</strong>
                ：
                {SOUND_CHECK_STATUS_LABELS[selection.mark.status] ??
                  selection.mark.status}
                {selection.mark.katakana && (
                  <>　目安「{selection.mark.katakana}」</>
                )}
              </li>
            )}
            {selection.notes.map((note, index) => (
              <li key={index} className="fact-note">
                <strong>{WORD_ISSUE_LABELS[note.issue] ?? "書き込み"}</strong>：
                {note.note}
                {note.katakana?.trim() && (
                  <span className="phrase-kana" lang="ja">
                    {note.katakana.trim()}
                  </span>
                )}
              </li>
            ))}
          </ul>
          {selection.related.map((item) => (
            <div
              key={item.id}
              className={`mark-related ${item.type === "GOOD" ? "good" : "improve"}`}
            >
              {item.type === "GOOD" ? <CircleCheck /> : <Target />}
              <div>
                <strong>{item.label}</strong>
                <p>{item.type === "GOOD" ? item.observation : item.action}</p>
              </div>
            </div>
          ))}
          <CompareButtons
            phrase={selection.phrase}
            range={selection.range}
            review={review}
            previousReview={previousReview}
            recordingUrl={recordingUrl}
            previousRecordingUrl={previousRecordingUrl}
            player={player}
            speech={speech}
          />
        </article>
      )}
      {translation && <p className="script-translation">{translation}</p>}
      {!recordingUrl && (
        <p className="marked-footnote">
          <Ear />
          録音はこの端末のブラウザに保存されます。別の端末や保存期間を過ぎた録音は聴き比べできません。
        </p>
      )}
    </section>
  );
}

/** 語句 1 つ分の聴き比べ（Development Point のカード用）。 */
export function PhraseCompare({ script, phrase, ...rest }) {
  const player = useSegmentPlayer();
  const range = useMemo(
    () => findPhraseRange(script, phrase),
    [script, phrase],
  );
  return (
    <CompareButtons phrase={phrase} range={range} player={player} {...rest} />
  );
}
