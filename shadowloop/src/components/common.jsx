import { Check, Clock3 } from "lucide-react";
import { SCORE_KEYS } from "../lib/labels";

export function BrandMark({ compact: e = !1 }) {
  return (
    <div className="brand-mark" aria-label="Shadow Loop">
      <span className="brand-symbol" aria-hidden="true">
        <span />
        <span />
        <span />
      </span>
      {!e && (
        <span className="brand-copy">
          <strong>SHADOW</strong>
          <em>LOOP</em>
        </span>
      )}
    </div>
  );
}

export function RoundDots({ count: e }) {
  return (
    <div className="round-dots" aria-label={`全4回中${Math.min(e, 4)}回完了`}>
      {[0, 1, 2, 3].map((t) => (
        <span key={t} className={t < e ? `is-done` : t === e ? `is-next` : ``}>
          {t < e ? <Check size={12} /> : t + 1}
        </span>
      ))}
    </div>
  );
}

export function ScoreStrip({ scores: e, previous: t }) {
  return (
    <div className="score-strip">
      {SCORE_KEYS.map(({ key: n, label: r, short: i }) => {
        let a = t ? e[n] - t[n] : 0;
        return (
          <div key={n} className="score-cell">
            <div className="score-cell-top">
              <span>{i}</span>
              {a !== 0 && (
                <small className={a > 0 ? `delta-up` : `delta-down`}>
                  {a > 0 ? `+` : ``}
                  {a}
                </small>
              )}
            </div>
            <strong>{e[n]}</strong>
            <span className="score-label-ja">{r}</span>
          </div>
        );
      })}
    </div>
  );
}

export function ClockIcon() {
  return <Clock3 size={18} />;
}
