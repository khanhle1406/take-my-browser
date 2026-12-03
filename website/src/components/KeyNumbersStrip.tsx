import type { CSSProperties } from "react";
import { ArrowUpRight, Check } from "@phosphor-icons/react";
import { KEY_NUMBERS, REPO_URL } from "../data/product";
import { useCursorChoreography } from "../lib/cursorDirector";

export function KeyNumbersStrip() {
  const { activeSpeedIdx } = useCursorChoreography();

  return (
    <section id="speed" className="section wrap-wide" aria-labelledby="speed-title">
      <div className="section-head">
        <h2 id="speed-title" data-enter="">
          Faster. Half the tokens.
        </h2>
        <p className="lede" data-enter="" style={{ "--enter-i": 1 } as CSSProperties}>
          Same AI model · real Chrome · 100/100 benchmark score.
        </p>
      </div>

      <ul className="cells speed-grid" data-enter="scale">
        {KEY_NUMBERS.map((item, idx) => (
          <li
            key={item.id}
            data-cursor-target={`speed-${idx}`}
            data-cursor-anchor="0.82,0.22"
            data-cursor-active={activeSpeedIdx === idx ? "true" : undefined}
            className="speed-cell speed-band__item"
          >
            <div>
              <div className="speed-value mono">{item.value}</div>
              <h3 className="speed-label">{item.label}</h3>
              <p className="speed-detail">{item.detail}</p>
            </div>

            {item.bar && (
              <div className="speed-bars" aria-label={`take-my-browser ${item.bar.oursLabel} versus ${item.bar.baseName} ${item.bar.baseLabel}`}>
                <div className="speed-bar-row">
                  <span className="speed-bar-name speed-bar-name--ours">take-my-browser</span>
                  <div className="speed-bar-track">
                    <span
                      className="speed-bar-fill speed-bar-fill--ours"
                      style={{ width: `${item.bar.oursPct}%` }}
                    />
                  </div>
                  <span className="speed-bar-num speed-bar-num--ours mono">{item.bar.oursLabel}</span>
                </div>

                <div className="speed-bar-row">
                  <span className="speed-bar-name">{item.bar.baseName}</span>
                  <div className="speed-bar-track">
                    <span className="speed-bar-fill speed-bar-fill--base" style={{ width: "100%" }} />
                  </div>
                  <span className="speed-bar-num mono">{item.bar.baseLabel}</span>
                </div>
              </div>
            )}

            {item.pills && (
              <div className="speed-pills">
                {item.pills.map((pill) => (
                  <span key={pill} className="speed-pill">
                    <Check size={12} weight="bold" aria-hidden="true" />
                    <span>{pill}</span>
                  </span>
                ))}
              </div>
            )}
          </li>
        ))}
      </ul>

      <div className="mt-6 flex justify-center" data-enter="fade">
        <a
          href={`${REPO_URL}#why-its-better`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 text-[14px] font-medium text-[var(--text-2)] hover:text-[var(--text)] transition-colors no-underline"
        >
          <span>Full benchmark &amp; methodology on GitHub</span>
          <ArrowUpRight size={15} weight="bold" aria-hidden="true" />
        </a>
      </div>
    </section>
  );
}
