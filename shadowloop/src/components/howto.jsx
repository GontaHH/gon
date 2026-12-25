// 「使い方」：初めての人が順番に読むページ。文章は src/data/howto.js にまとめてある。
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  ChevronRight,
  Lightbulb,
} from "lucide-react";
import { useState } from "react";
import { HOWTO_STEPS, SHOW_DAILY_LIMIT } from "../data/howto";
import { Button } from "./ui/button";

/** お手本のすぐ後ろを自分の声が追いかける図。 */
function ShadowingFigure() {
  const rows = [
    [`お手本`, `is-model`],
    [`自分`, `is-own`],
  ];
  return (
    <div
      className="howto-figure"
      role="img"
      aria-label="お手本が話し始めた少しあとから、自分の声が追いかける図"
    >
      {rows.map(([label, kind]) => (
        <div key={kind} className={`howto-figure-row ${kind}`}>
          <span>{label}</span>
          <div>
            <i />
            <i />
            <i />
          </div>
        </div>
      ))}
      <small>少し遅れて、そのまま続ける</small>
    </div>
  );
}

export function HowToPage({ onStart, startLabel }) {
  const [index, setIndex] = useState(0);
  const step = HOWTO_STEPS[index];
  const isLast = index === HOWTO_STEPS.length - 1;
  const go = (next) => {
    setIndex(next);
    window.scrollTo({ top: 0, behavior: `auto` });
  };
  return (
    <div className="page-stack howto-page">
      <header className="page-heading">
        <h1>使い方</h1>
        <p>1課題の進め方を、5つに分けて説明します。</p>
      </header>
      <nav className="howto-tabs" aria-label="使い方の目次">
        {HOWTO_STEPS.map((item, itemIndex) => (
          <button
            key={item.id}
            type="button"
            className={itemIndex === index ? `is-active` : ``}
            aria-current={itemIndex === index ? `step` : undefined}
            onClick={() => go(itemIndex)}
          >
            <b>{itemIndex + 1}</b>
            <span>{item.tab}</span>
          </button>
        ))}
      </nav>
      <section className="howto-card">
        <h2>{step.title}</h2>
        <p className="howto-lead">{step.lead}</p>
        {step.figure === `shadowing` && <ShadowingFigure />}
        <ol className="howto-items">
          {step.items.map((item, itemIndex) => (
            <li key={item.title}>
              <span className={`howto-no ${item.mark ? `is-wide` : ``}`}>
                {item.mark ?? itemIndex + 1}
              </span>
              <div>
                <strong>{item.title}</strong>
                <p>{item.text}</p>
              </div>
            </li>
          ))}
        </ol>
        {step.tips && (
          <div className="howto-tips">
            <h3>
              <Lightbulb aria-hidden="true" />
              うまくいかないとき
            </h3>
            <dl>
              {step.tips.map((tip) => (
                <div key={tip.title}>
                  <dt>{tip.title}</dt>
                  <dd>{tip.text}</dd>
                </div>
              ))}
            </dl>
          </div>
        )}
        {step.note && <p className="howto-note">{step.note}</p>}
        {SHOW_DAILY_LIMIT && step.limitNote && (
          <p className="howto-note">{step.limitNote}</p>
        )}
      </section>
      <div className="howto-actions">
        {index > 0 && (
          <Button variant="outline" onClick={() => go(index - 1)}>
            <ArrowLeft />
            前へ
          </Button>
        )}
        {isLast ? (
          <Button className="primary-cta" onClick={onStart}>
            {startLabel}
            <ArrowRight />
          </Button>
        ) : (
          <Button className="primary-cta" onClick={() => go(index + 1)}>
            次へ：{HOWTO_STEPS[index + 1].tab}
            <ArrowRight />
          </Button>
        )}
      </div>
    </div>
  );
}

/** ホームの入口。まだ1回も提出していない人に出す。 */
export function HowToEntry({ onOpen }) {
  return (
    <button type="button" className="howto-entry" onClick={onOpen}>
      <span aria-hidden="true">
        <BookOpen />
      </span>
      <div>
        <strong>はじめての方は、使い方から</strong>
        <small>イヤホンの準備から2回目以降の進め方まで</small>
      </div>
      <ChevronRight aria-hidden="true" />
    </button>
  );
}
