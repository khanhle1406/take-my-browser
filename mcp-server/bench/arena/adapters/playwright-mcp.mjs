import { probeBinary } from "./probe.mjs";

export const playwrightMcpAdapter = {
  id: "playwright-mcp",
  name: "@playwright/mcp",
  kind: "mcp",
  command: "npx",
  args: ["-y", "@playwright/mcp@latest", "--extension"],
  browserFamilies: 3,
  async checkAvailable() {
    const p = probeBinary("playwright-mcp");
    if (p.available) return p;
    return { available: false, detail: "@playwright/mcp not installed globally (optional Layer B competitor)" };
  },
  buildMcpConfig() {
    return { command: "npx", args: ["-y", "@playwright/mcp@latest", "--extension"] };
  },
};
