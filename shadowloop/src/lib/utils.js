import { countStreak, fromDateKey, groupByDay, listAttempts } from "./studyCalendar.js";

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

/** ホームと学習実績で使う集計。日数の数え方は studyCalendar.js にまとめてある。 */
export const computeStats = (store, today) => {
  const allAttempts = listAttempts(store.progress);
  const days = groupByDay(allAttempts);
  return {
    allAttempts,
    latestAttempt: allAttempts.at(-1) ?? null,
    days,
    streak: countStreak(days, today),
    todayLabel: new Intl.DateTimeFormat(`en-US`, {
      weekday: `long`,
      month: `long`,
      day: `numeric`,
    })
      .format(fromDateKey(today))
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
