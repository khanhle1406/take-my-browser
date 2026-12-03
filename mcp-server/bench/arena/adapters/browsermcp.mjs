import { probeBinary } from "./probe.mjs";

export const browsermcpAdapter = {
  id: "browsermcp",
  name: "@browsermcp/mcp",
  kind: "mcp",
  command: "npx",
  args: ["-y", "@browsermcp/mcp"],
  browserFamilies: 1,
  async checkAvailable() {
    const p = probeBinary("browsermcp");
    if (p.available) return p;
    return { available: false, detail: "@browsermcp/mcp not installed globally (optional Layer B competitor)" };
  },
  buildMcpConfig() {
    return { command: "npx", args: ["-y", "@browsermcp/mcp"] };
  },
};
