import { DEFAULT_THEME_ID } from "../data/themes";

export const STORE_KEY = `shadow-loop-store-v2`;

export const LEGACY_STORE_KEY = `shadow-loop-store-v1`;

export const MAX_RECORDING_SECONDS = 90;

export const SEED_ATTEMPT_IDS = new Set([
  `attempt-seed-1`,
  `attempt-seed-next-steps`,
]);

export const createDefaultStore = () => ({
  onboarded: !1,
  email: ``,
  level: `Intermediate`,
  goal: `海外プロジェクトで使える英語`,
  bookmarks: [DEFAULT_THEME_ID, `consulting-hypothesis`, `meeting-alignment`],
  progress: {},
  settings: {
    speed: 0.9,
    volume: 0.9,
    retentionDays: 90,
    reducedMotion: !1,
  },
});

export const normalizeStore = (e) => {
  let t = createDefaultStore();
  if (!e || typeof e != `object`) return t;
  let n = e,
    r = {};
  return (
    Object.entries(n.progress ?? {}).forEach(([e, t]) => {
      if (!t || !Array.isArray(t.attempts)) return;
      let n = t.attempts
        .filter((e) => e && !e.isDemo && !SEED_ATTEMPT_IDS.has(e.id))
        .slice()
        .sort(
          (e, t) =>
            new Date(e.submittedAt).getTime() -
            new Date(t.submittedAt).getTime(),
        )
        .map((e, t) => ({
          ...e,
          attemptNo: t + 1,
        }));
      if (n.length === 0) return;
      let i = n.at(-1);
      r[e] = {
        attempts: n,
        mastered:
          n.length >= 4 &&
          !!(
            i &&
            i.scores.accuracy >= 80 &&
            i.scores.fluency >= 75 &&
            i.scores.completeness >= 95 &&
            i.scores.prosody >= 70
          ),
      };
    }),
    {
      ...t,
      ...n,
      email: n.email === `demo@example.com` ? `` : (n.email ?? ``),
      bookmarks: Array.isArray(n.bookmarks) ? n.bookmarks : t.bookmarks,
      progress: r,
      settings: {
        ...t.settings,
        ...n.settings,
      },
    }
  );
};
