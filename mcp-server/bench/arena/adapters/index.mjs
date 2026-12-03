import { takeMyBrowserAdapter } from "./take-my-browser.mjs";
import { playwriterAdapter } from "./playwriter.mjs";
import { browsermcpAdapter } from "./browsermcp.mjs";
import { chromeDevtoolsMcpAdapter } from "./chrome-devtools-mcp.mjs";
import { playwrightMcpAdapter } from "./playwright-mcp.mjs";
import { agentBrowserAdapter } from "./agent-browser.mjs";

export const ARENA_ADAPTERS = Object.freeze({
  "take-my-browser": takeMyBrowserAdapter,
  playwriter: playwriterAdapter,
  browsermcp: browsermcpAdapter,
  "chrome-devtools-mcp": chromeDevtoolsMcpAdapter,
  "playwright-mcp": playwrightMcpAdapter,
  "agent-browser": agentBrowserAdapter,
});

export const ALL_ADAPTER_IDS = Object.freeze(Object.keys(ARENA_ADAPTERS));

/**
 * Resolve comma-separated target names into registered adapter definitions.
 * @param {string|string[]} [rawTargets]
 */
export function resolveAdapters(rawTargets = "take-my-browser") {
  const list = Array.isArray(rawTargets)
    ? rawTargets
    : String(rawTargets || "take-my-browser").split(",").map((s) => s.trim()).filter(Boolean);
  const resolved = [];
  for (const rawId of list) {
    const id = rawId === "take-my-browser" ? "take-my-browser" : rawId;
    const adapter = ARENA_ADAPTERS[id];
    if (!adapter) {
      throw new Error(`Unknown arena target "${rawId}". Available: ${ALL_ADAPTER_IDS.join(", ")}`);
    }
    resolved.push(adapter);
  }
  return resolved;
}
