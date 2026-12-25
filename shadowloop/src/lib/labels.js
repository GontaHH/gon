export const SCORE_KEYS = [
  {
    key: `accuracy`,
    label: `発音精度`,
    short: `Accuracy`,
  },
  {
    key: `fluency`,
    label: `流暢さ`,
    short: `Fluency`,
  },
  {
    key: `completeness`,
    label: `完全性`,
    short: `Completeness`,
  },
  {
    key: `prosody`,
    label: `抑揚`,
    short: `Prosody`,
  },
];

export const FOCUS_CATEGORY_LABELS = {
  stress: `強勢`,
  linking: `連結`,
  reduction: `弱形`,
  rhythm: `リズム`,
  segmental: `個別音`,
  completeness: `脱落・挿入`,
};

export const SOUND_FEATURE_LABELS = {
  flap: `フラップ`,
  linking: `音の連結`,
  reduction: `弱形`,
  elision: `音の脱落`,
  assimilation: `音の同化`,
  stress: `強勢`,
  vowel: `母音`,
  consonant: `子音`,
  rhythm: `リズム`,
  intonation: `イントネーション`,
};

export const SOUND_CHECK_STATUS_LABELS = {
  good: `できている`,
  improve: `次にそろえる`,
  uncertain: `判定できず`,
  not_applicable: `該当なし`,
};
