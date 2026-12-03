import type { CSSProperties } from "react";
import { PlugsConnected } from "@phosphor-icons/react";
import { CLIENT_LOGOS } from "../data/product";
import { useCursorChoreography } from "../lib/cursorDirector";
import { AgentBrandIcon } from "./AgentBrandIcons";

export function ClientsStrip() {
  const { activeClientIdx } = useCursorChoreography();

  return (
    <section id="clients" className="clients-bar wrap-wide" aria-labelledby="clients-heading">
      <div className="clients-head" data-enter="fade">
        <h2 id="clients-heading" className="clients-title">
          Works with any AI agent.
        </h2>
        <p className="clients-sub">
          Ready for Claude Code, Codex, Cursor — and any client that speaks MCP.
        </p>
      </div>

      <ul className="cells clients-grid" data-enter="scale">
        {CLIENT_LOGOS.map((client, idx) => {
          const isCursorActive = activeClientIdx === idx;
          return (
            <li key={client.id} className="clients-item" style={{ "--enter-i": idx } as CSSProperties}>
              <a
                href={client.url}
                target="_blank"
                rel="noopener noreferrer"
                className="client-cell"
                data-cursor-target={`client-${idx}`}
                data-cursor-anchor="0.5,0.44"
                data-cursor-active={isCursorActive ? "true" : undefined}
                aria-label={client.name}
              >
                <span className="client-icon" aria-hidden="true">
                  <AgentBrandIcon id={client.id} size={28} />
                </span>
                <span className="client-name">{client.name}</span>
              </a>
            </li>
          );
        })}

        <li
          className="clients-item"
          style={{ "--enter-i": CLIENT_LOGOS.length } as CSSProperties}
        >
          <a
            href="#install"
            className="client-cell client-cell--any"
            data-cursor-target={`client-${CLIENT_LOGOS.length}`}
            data-cursor-anchor="0.5,0.44"
            data-cursor-active={activeClientIdx === CLIENT_LOGOS.length ? "true" : undefined}
            aria-label="Any MCP agent — jump to setup"
          >
            <span className="client-icon client-icon--any" aria-hidden="true">
              <PlugsConnected size={22} weight="duotone" />
            </span>
            <span className="client-name">+ Any MCP</span>
          </a>
        </li>
      </ul>
    </section>
  );
}
