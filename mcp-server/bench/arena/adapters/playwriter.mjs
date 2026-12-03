import { probeBinary } from "./probe.mjs";

export const playwriterAdapter = {
  id: "playwriter",
  name: "playwriter",
  kind: "mcp",
  command: "npx",
  args: ["-y", "playwriter", "mcp"],
  browserFamilies: 1,
  async checkAvailable() {
    const p = probeBinary("playwriter");
    if (p.available) return p;
    return { available: false, detail: "playwriter binary not installed locally (install `npm i -g playwriter` to run Layer B)" };
  },
  buildMcpConfig() {
    return { command: "npx", args: ["-y", "playwriter", "mcp"] };
  },
};
