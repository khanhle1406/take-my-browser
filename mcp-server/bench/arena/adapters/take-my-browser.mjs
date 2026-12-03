import path from "node:path";
import { fileURLToPath } from "node:url";

const SERVER_PATH = fileURLToPath(new URL("../../../src/server.js", import.meta.url));
const CLI_PATH = fileURLToPath(new URL("../../../bin/browser-use.js", import.meta.url));

export const takeMyBrowserAdapter = {
  id: "take-my-browser",
  name: "take-my-browser v5.0",
  kind: "mcp",
  command: process.execPath,
  args: [SERVER_PATH],
  serverPath: SERVER_PATH,
  cliPath: CLI_PATH,
  repoRoot: path.dirname(path.dirname(SERVER_PATH)),
  browserFamilies: 3, // Chromium (Extension + Direct CDP), Firefox/Zen (BiDi), Safari (WebDriver)
  async checkAvailable() {
    return { available: true, detail: SERVER_PATH };
  },
  buildMcpConfig({ profile = "compact", browser = "auto", connect = "auto" } = {}) {
    const args = [SERVER_PATH, `--profile=${profile}`];
    if (browser && browser !== "auto") args.push(`--browser=${browser}`);
    if (connect && connect !== "auto") args.push(`--connect=${connect}`);
    return {
      command: process.execPath,
      args,
    };
  },
};
