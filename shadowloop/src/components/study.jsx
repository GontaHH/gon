// 学習実績：やった日の印と連続日数（ホームの今週分と、月のカレンダー）。
import { Check, ChevronLeft, ChevronRight, Info, Zap } from "lucide-react";
import { useState } from "react";
import {
  dayStatus,
  fromDateKey,
  monthCells,
  streakMessage,
  weekKeys,
} from "../lib/studyCalendar";

const WEEKDAYS = [`月`, `火`, `水`, `木`, `金`, `土`, `日`];

const STATUS_LABELS = {
  done: `やった`,
  missed: `やっていない`,
  today: `今日（まだ）`,
  none: ``,
};

const dateLabel = (key) => {
  const date = fromDateKey(key);
  return `${date.getMonth() + 1}月${date.getDate()}日`;
};

function DayMark({ status }) {
  return (
    <i className={`study-mark is-${status}`} aria-hidden="true">
      {status === `done` && <Check />}
    </i>
  );
}

function Streak({ days, streak, today }) {
  return (
    <div className="study-streak">
      <span className="study-streak-icon" aria-hidden="true">
        <Zap fill="currentColor" />
      </span>
      <div>
        <strong>
          {streak}
          <small>日連続</small>
        </strong>
        <p>{streakMessage(days, streak, today)}</p>
      </div>
    </div>
  );
}

/** ホーム：連続日数と今週の印。押すとカレンダーを開く。 */
export function StudyWeek({ days, streak, today, onOpen }) {
  return (
    <section className="study-card" aria-label="学習実績">
      <div className="study-week-head">
        <Streak days={days} streak={streak} today={today} />
        <button type="button" className="study-open" onClick={onOpen}>
          カレンダー
          <ChevronRight aria-hidden="true" />
        </button>
      </div>
      <ul className="study-week">
        {weekKeys(today).map((key, index) => {
          const status = dayStatus(days, key, today);
          return (
            <li
              key={key}
              className={key === today ? `is-today` : ``}
              aria-label={`${dateLabel(key)} ${STATUS_LABELS[status]}`}
            >
              <span aria-hidden="true">{WEEKDAYS[index]}</span>
              <DayMark status={status} />
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** 学習実績のページ：月のカレンダー。印のある日を押すと、その日の提出を開ける。 */
export function StudyCalendar({
  days,
  streak,
  today,
  themeTitle,
  onOpenAttempt,
}) {
  const [shown, setShown] = useState(null);
  const [selected, setSelected] = useState(null);
  const month = shown ?? today.slice(0, 7);
  const [year, monthNo] = month.split(`-`).map(Number);
  const firstMonth =
    [...days.keys()].sort()[0]?.slice(0, 7) ?? today.slice(0, 7);
  const move = (count) => {
    const next = new Date(year, monthNo - 1 + count, 1);
    setShown(
      `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, `0`)}`,
    );
    setSelected(null);
  };
  const attempts = (selected && days.get(selected)) || [];

  return (
    <>
      <section className="study-card" aria-label="学習カレンダー">
        <Streak days={days} streak={streak} today={today} />
        <div className="study-month-head">
          <button
            type="button"
            aria-label="前の月"
            disabled={month <= firstMonth}
            onClick={() => move(-1)}
          >
            <ChevronLeft />
          </button>
          <h2 aria-live="polite">
            {year}年{monthNo}月
          </h2>
          <button
            type="button"
            aria-label="次の月"
            disabled={month >= today.slice(0, 7)}
            onClick={() => move(1)}
          >
            <ChevronRight />
          </button>
        </div>
        <div className="study-weekdays" aria-hidden="true">
          {WEEKDAYS.map((label) => (
            <span key={label}>{label}</span>
          ))}
        </div>
        <div className="study-month">
          {monthCells(year, monthNo - 1).map((key, index) => {
            if (!key) return <span key={`blank-${index}`} />;
            const status = dayStatus(days, key, today);
            const count = days.get(key)?.length ?? 0;
            return (
              <button
                key={key}
                type="button"
                className={[
                  `study-day`,
                  key === today ? `is-today` : ``,
                  key === selected ? `is-selected` : ``,
                  key > today ? `is-future` : ``,
                ]
                  .filter(Boolean)
                  .join(` `)}
                disabled={!count}
                aria-pressed={count ? key === selected : undefined}
                aria-label={`${dateLabel(key)} ${STATUS_LABELS[status]}${count ? `（提出${count}回）` : ``}`}
                onClick={() => setSelected(key === selected ? null : key)}
              >
                <span aria-hidden="true">{Number(key.slice(8))}</span>
                <DayMark status={status} />
              </button>
            );
          })}
        </div>
        <ul className="study-legend">
          <li>
            <DayMark status="done" />
            やった
          </li>
          <li>
            <DayMark status="missed" />
            やっていない
          </li>
          <li>
            <DayMark status="today" />
            今日（まだ）
          </li>
        </ul>
        <p className="study-rule">
          録音を提出した日に印がつきます。1日の区切りは、お使いの端末の午前0時です。
          {days.size > 0 && ` 印を押すと、その日の振り返りを開けます。`}
        </p>
        {attempts.length > 0 && (
          <div className="study-attempts">
            <h3>{dateLabel(selected)}の提出</h3>
            {attempts.map((attempt) => (
              <button
                key={attempt.id}
                type="button"
                onClick={() => onOpenAttempt(attempt)}
              >
                <span>
                  <strong>{themeTitle(attempt.themeId)}</strong>
                  <small>{attempt.attemptNo}回目</small>
                </span>
                <ChevronRight aria-hidden="true" />
              </button>
            ))}
          </div>
        )}
      </section>
      <section className="study-storage-note">
        <Info aria-hidden="true" />
        <p>
          <strong>記録はこの端末のブラウザの中だけにあります</strong>
          機種を替えたとき、別のブラウザで開いたとき、ブラウザのデータを消したときは、引き継がれません。Safariでは、このアプリを7日間使わないと自動で消えることがあります。
        </p>
      </section>
    </>
  );
}
