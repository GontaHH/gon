import { THEME_BY_ID } from "../data/themes";
import { FOCUS_CATEGORY_LABELS } from "./labels";

export const normalizePhrase = (e) =>
  e
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ` `)
    .trim();

export const isSamePhrase = (e, t) => {
  let n = normalizePhrase(e),
    r = normalizePhrase(t);
  return n === r || n.includes(r) || r.includes(n);
};

export const phraseContext = (e, t) => {
  let n = e.toLowerCase().indexOf(t.toLowerCase());
  if (n < 0)
    return {
      before: ``,
      target: t,
      after: ``,
    };
  let r = e.slice(0, n).trim().split(/\s+/).filter(Boolean).slice(-3).join(` `),
    i = e.slice(n, n + t.length),
    a = e
      .slice(n + t.length)
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 3)
      .join(` `);
  return {
    before: r,
    target: i || t,
    after: a,
  };
};

export const formatClock = (e) => {
  let t = Math.max(0, Math.round(e));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, `0`)}`;
};

export const encodeWav = (e, t) => {
  let n = new ArrayBuffer(44 + e.length * 2),
    r = new DataView(n),
    i = (e, t) => {
      for (let n = 0; n < t.length; n += 1) r.setUint8(e + n, t.charCodeAt(n));
    };
  (i(0, `RIFF`),
    r.setUint32(4, 36 + e.length * 2, !0),
    i(8, `WAVE`),
    i(12, `fmt `),
    r.setUint32(16, 16, !0),
    r.setUint16(20, 1, !0),
    r.setUint16(22, 1, !0),
    r.setUint32(24, t, !0),
    r.setUint32(28, t * 2, !0),
    r.setUint16(32, 2, !0),
    r.setUint16(34, 16, !0),
    i(36, `data`),
    r.setUint32(40, e.length * 2, !0));
  for (let t = 0; t < e.length; t += 1) {
    let n = Math.max(-1, Math.min(1, e[t]));
    r.setInt16(44 + t * 2, n < 0 ? n * 32768 : n * 32767, !0);
  }
  return n;
};

export const convertToWav16k = async (e) => {
  let t = new AudioContext();
  try {
    let n = await t.decodeAudioData(await e.arrayBuffer()),
      r = 16e3,
      i = Math.max(1, Math.round((n.length * r) / n.sampleRate)),
      a = new Float32Array(i),
      o = Array.from(
        {
          length: n.numberOfChannels,
        },
        (e, t) => n.getChannelData(t),
      );
    for (let e = 0; e < i; e += 1) {
      let t = (e * n.sampleRate) / r,
        i = Math.min(n.length - 1, Math.floor(t)),
        s = Math.min(n.length - 1, i + 1),
        c = t - i,
        l = 0;
      (o.forEach((e) => {
        l += e[i] + (e[s] - e[i]) * c;
      }),
        (a[e] = l / o.length));
    }
    return new Blob([encodeWav(a, r)], {
      type: `audio/wav`,
    });
  } finally {
    await t.close().catch(() => void 0);
  }
};

export const normalizeWord = (e) => e.toLowerCase().replace(/[^a-z0-9'-]/g, ``);

export const getLatestAttempt = (e, t) =>
  (e.progress[t]?.attempts ?? []).at(-1);

export const getThemeStatusLabel = (e, t) => {
  let n = e.progress[t]?.attempts.length ?? 0;
  return e.progress[t]?.mastered ? `修了` : n > 0 ? `${n}/4` : `未着手`;
};

export const averageScore = (e) =>
  (e.accuracy + e.fluency + e.completeness + e.prosody) / 4;

export const startOfDay = (e) => {
  let t = new Date(e);
  return (t.setHours(0, 0, 0, 0), t);
};

export const addDays = (e, t) => {
  let n = new Date(e);
  return (n.setDate(n.getDate() + t), n);
};

export const toDateKey = (e) =>
  [
    e.getFullYear(),
    String(e.getMonth() + 1).padStart(2, `0`),
    String(e.getDate()).padStart(2, `0`),
  ].join(`-`);

export const startOfWeek = (e) => {
  let t = startOfDay(e),
    n = (t.getDay() + 6) % 7;
  return (t.setDate(t.getDate() - n), t);
};

export const categoryScore = (e, t) => {
  switch (t) {
    case `stress`:
      return Math.round((e.scores.accuracy + e.scores.prosody) / 2);
    case `linking`:
    case `reduction`:
    case `rhythm`:
      return Math.round((e.scores.fluency + e.scores.prosody) / 2);
    case `segmental`:
      return e.scores.accuracy;
    case `completeness`:
      return e.scores.completeness;
  }
};

export const computeStats = (e, t = new Date()) => {
  let n = Object.entries(e.progress)
      .flatMap(([e, t]) =>
        t.attempts
          .filter((e) => !e.isDemo)
          .map((t) => ({
            ...t,
            themeId: e,
          })),
      )
      .sort(
        (e, t) =>
          new Date(e.submittedAt).getTime() - new Date(t.submittedAt).getTime(),
      ),
    r = startOfWeek(t),
    i = addDays(r, 7),
    a = addDays(r, -7),
    o = n.filter((e) => {
      let t = new Date(e.submittedAt);
      return t >= r && t < i;
    }),
    s = n.filter((e) => {
      let t = new Date(e.submittedAt);
      return t >= a && t < r;
    }),
    c = new Set(o.map((e) => toDateKey(new Date(e.submittedAt)))).size,
    l = new Set(n.map((e) => toDateKey(new Date(e.submittedAt)))),
    u = startOfDay(t);
  l.has(toDateKey(u)) || (u = addDays(u, -1));
  let d = 0;
  for (; l.has(toDateKey(u));) ((d += 1), (u = addDays(u, -1)));
  let f = Object.values(e.progress).flatMap((e) => {
      let t = e.attempts
        .filter((e) => !e.isDemo)
        .slice()
        .sort((e, t) => e.attemptNo - t.attemptNo);
      return t
        .slice(1)
        .map((e, n) => averageScore(e.scores) - averageScore(t[n].scores));
    }),
    p =
      f.length > 0 ? Math.round(f.reduce((e, t) => e + t, 0) / f.length) : null,
    m = n
      .flatMap((e) => e.feedback)
      .filter((e) => e.status === `improved` || e.status === `resolved`),
    h = new Map();
  m.forEach((e) => {
    h.set(e.category, (h.get(e.category) ?? 0) + 1);
  });
  let g = [...h.entries()]
      .sort((e, t) => t[1] - e[1])
      .map(([e, t]) => [FOCUS_CATEGORY_LABELS[e], t]),
    _ = Object.entries(e.progress).filter(
      ([e, t]) => !!THEME_BY_ID[e] && t.attempts.some((e) => !e.isDemo),
    ),
    v = _.length,
    y = _.filter(
      ([, e]) => e.attempts.filter((e) => !e.isDemo).length >= 4,
    ).length,
    ee = v > 0 ? Math.round((y / v) * 100) : 0,
    te = n.at(-1) ?? null,
    b = _.slice().sort(([, e], [, t]) => {
      let n = Math.max(
        ...e.attempts.map((e) => new Date(e.submittedAt).getTime()),
      );
      return (
        Math.max(...t.attempts.map((e) => new Date(e.submittedAt).getTime())) -
        n
      );
    })[0],
    x = b ? (THEME_BY_ID[b[0]] ?? null) : null,
    S = b
      ? b[1].attempts
          .filter((e) => !e.isDemo)
          .slice()
          .sort((e, t) => e.attemptNo - t.attemptNo)
          .slice(-4)
      : [],
    C = new Map();
  n.forEach((e) => {
    new Set(e.feedback.map((e) => e.category)).forEach((t) => {
      let n = C.get(t) ?? [];
      (n.push(categoryScore(e, t)), C.set(t, n));
    });
  });
  let ne = [
    `stress`,
    `rhythm`,
    `linking`,
    `reduction`,
    `segmental`,
    `completeness`,
  ]
    .filter((e) => C.has(e))
    .map((e) => {
      let t = C.get(e) ?? [],
        n = Math.round(t.reduce((e, t) => e + t, 0) / t.length);
      return {
        category: e,
        label: FOCUS_CATEGORY_LABELS[e],
        value: n,
        status: n >= 80 ? `安定` : n >= 65 ? `改善中` : `重点`,
      };
    })
    .slice(0, 4);
  return {
    allAttempts: n,
    currentWeekAttempts: o,
    previousWeekAttempts: s,
    weeklyStudyDays: c,
    streak: d,
    averageImprovement: p,
    resolvedCount: m.length,
    resolvedBreakdown: g,
    attemptedThemeCount: v,
    completedThemeCount: y,
    completionRate: ee,
    latestAttempt: te,
    trendTheme: x,
    trendAttempts: S,
    focusStats: ne,
    todayLabel: new Intl.DateTimeFormat(`en-US`, {
      weekday: `long`,
      month: `long`,
      day: `numeric`,
      timeZone: `Asia/Tokyo`,
    })
      .format(t)
      .toUpperCase(),
  };
};

export const formatDateTime = (e) =>
  new Intl.DateTimeFormat(`ja-JP`, {
    month: `numeric`,
    day: `numeric`,
    hour: `2-digit`,
    minute: `2-digit`,
  }).format(new Date(e));

export const buildDemoFeedback = (e, t) => {
  let n = e.focus,
    r = (e) => n[e % n.length],
    i = [0, 1, 2].map((n) => {
      let i = r(n);
      return {
        id: `${e.id}-${t}-good-${n}`,
        type: `GOOD`,
        status: t > 1 && n === 0 ? `improved` : `new`,
        targetText: i.phrase,
        category: i.category,
        label: i.label,
        comment:
          n === 0
            ? `${i.label}を捉え、お手本に近い強弱で発話できていらっしゃいました。${t > 1 ? `改善ポイントクリアです。` : ``}`
            : `${i.label}を意識し、句の中心の語を聞き取りやすく発話できていらっしゃいました。`,
        observation:
          n === 0
            ? `お手本に近い強弱で、意味のまとまりが前回より明瞭になりました。`
            : `句の中心となる語が聞き取りやすく、全体の流れを崩さず発話できています。`,
        action: `今の音の形を保ったまま、前後の句と一息でつなげます。`,
        drill: `${i.phrase} をゆっくり2回 → 通常速度で3回`,
      };
    }),
    a = [2, 0, 1].map((n, i) => {
      let a = r(n);
      return {
        id: `${e.id}-${t}-improve-${i}`,
        type: `IMPROVE`,
        status: i === 0 && t > 1 ? `continued` : `new`,
        targetText: a.phrase,
        category: a.category,
        label: a.label,
        comment: `語ごとに区切ったように発話されていました。${a.tip.replace(/。$/, ``)}。この点を意識して発話してみましょう。`,
        observation:
          i === 0
            ? `語ごとの強さが近く、お手本よりリズムが平坦に聞こえます。`
            : `語の境界に短い間が入り、句のまとまりが分かれて聞こえます。`,
        action: a.tip,
        drill: `${a.phrase.split(` `).slice(0, 2).join(` `)}｜${a.phrase} × 3`,
      };
    });
  return [...i, ...a];
};
