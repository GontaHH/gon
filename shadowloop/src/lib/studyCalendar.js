// 学習カレンダーの集計。ホームと学習実績の両方がここを使い、数え方を1つにそろえる。
//
// 数え方
// - 録音を提出して採点が終わった日を「やった日」とする（評価画面のプレビューは数えない）
// - 1日の区切りは、使っている端末の時刻の0時
// - 今日まだ提出していなくても、昨日まで続いていれば連続は切れない

export const startOfDay = (date) => {
  const day = new Date(date);
  day.setHours(0, 0, 0, 0);
  return day;
};

export const addDays = (date, count) => {
  const day = new Date(date);
  day.setDate(day.getDate() + count);
  return day;
};

export const toDateKey = (date) =>
  [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, `0`),
    String(date.getDate()).padStart(2, `0`),
  ].join(`-`);

/** `2026-12-25` を、その日の0時（端末の時刻）に戻す。 */
export const fromDateKey = (key) => {
  const [year, month, day] = key.split(`-`).map(Number);
  return new Date(year, month - 1, day);
};

/** 週は月曜はじまり。 */
export const startOfWeek = (date) => {
  const day = startOfDay(date);
  return addDays(day, -((day.getDay() + 6) % 7));
};

/** 全課題の提出を古い順に並べる。 */
export const listAttempts = (progress) =>
  Object.entries(progress ?? {})
    .flatMap(([themeId, entry]) =>
      (entry?.attempts ?? [])
        .filter(
          (attempt) =>
            !attempt.isDemo && !Number.isNaN(Date.parse(attempt.submittedAt)),
        )
        .map((attempt) => ({ ...attempt, themeId })),
    )
    .sort((a, b) => Date.parse(a.submittedAt) - Date.parse(b.submittedAt));

/** 日付ごとの提出。キーがある日が「やった日」。 */
export const groupByDay = (attempts) => {
  const days = new Map();
  attempts.forEach((attempt) => {
    const key = toDateKey(new Date(attempt.submittedAt));
    days.set(key, [...(days.get(key) ?? []), attempt]);
  });
  return days;
};

export const countStreak = (days, todayKey) => {
  let day = fromDateKey(todayKey);
  if (!days.has(todayKey)) day = addDays(day, -1);
  let streak = 0;
  while (days.has(toDateKey(day))) {
    streak += 1;
    day = addDays(day, -1);
  }
  return streak;
};

/**
 * その日の印。
 * done＝やった / missed＝やっていない / today＝今日（まだ） / none＝印なし（はじめる前・これから）
 */
export const dayStatus = (days, key, todayKey) => {
  if (days.has(key)) return `done`;
  if (key === todayKey) return `today`;
  if (key > todayKey) return `none`;
  const first = [...days.keys()].sort()[0];
  return first && key > first ? `missed` : `none`;
};

/** 今週（月〜日）の7日分。 */
export const weekKeys = (todayKey) => {
  const monday = startOfWeek(fromDateKey(todayKey));
  return Array.from({ length: 7 }, (_, index) =>
    toDateKey(addDays(monday, index)),
  );
};

/** 月のカレンダー。月初の前と月末の後ろは null で埋める。 */
export const monthCells = (year, month) => {
  const first = new Date(year, month, 1);
  const lead = (first.getDay() + 6) % 7;
  const count = new Date(year, month + 1, 0).getDate();
  const cells = [
    ...Array(lead).fill(null),
    ...Array.from({ length: count }, (_, index) =>
      toDateKey(new Date(year, month, index + 1)),
    ),
  ];
  while (cells.length % 7) cells.push(null);
  return cells;
};

/** 連続日数の下に出す一言。 */
export const streakMessage = (days, streak, todayKey) => {
  if (days.has(todayKey)) return `今日の分は終わりました。`;
  if (streak > 0) return `今日提出すると、${streak + 1}日連続になります。`;
  return days.size > 0
    ? `今日提出すると、また1日目から始まります。`
    : `録音を1回提出すると、1日目になります。`;
};
