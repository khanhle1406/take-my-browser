import { probeBinary } from "./probe.mjs";

export const agentBrowserAdapter = {
  id: "agent-browser",
  name: "vercel agent-browser",
  kind: "cli",
  command: "agent-browser",
  args: [],
  browserFamilies: 3,
  async checkAvailable() {
    return probeBinary("agent-browser");
  },
  buildMcpConfig() {
    return { command: "agent-browser", args: [] };
  },
};
