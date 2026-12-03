import { probeBinary } from "./probe.mjs";

export const chromeDevtoolsMcpAdapter = {
  id: "chrome-devtools-mcp",
  name: "chrome-devtools-mcp",
  kind: "mcp",
  command: "npx",
  args: ["-y", "chrome-devtools-mcp@latest", "--autoConnect"],
  browserFamilies: 1,
  async checkAvailable() {
    const p = probeBinary("chrome-devtools-mcp");
    if (p.available) return p;
    return { available: false, detail: "chrome-devtools-mcp not installed globally (optional Layer B competitor)" };
  },
  buildMcpConfig() {
    return { command: "npx", args: ["-y", "chrome-devtools-mcp@latest", "--autoConnect"] };
  },
};
