#!/usr/bin/env node
/**
 * REAL Bench v2 (agi-inc/agisdk) Deterministic 3-Way Head-to-Head Runner.
 *
 * Benchmarks `take-my-browser`, `chrome-devtools-mcp`, and `@playwright/mcp`
 * identically under sterile `CODEX_HOME` (`injectedOwnSkill: false`) against live
 * REAL Bench v2 full-stack web apps, graded strictly by official Python state-diff scripts.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { stableNodePath } from "../../src/config.js";
import { runBrowserAgent } from "../../src/agent/browser-agent.js";
import { runMcpStdioAgent } from "../../src/agent/mcp-stdio-agent.js";
import { warmLlmEndpoint } from "../../src/agent/llm-client.js";
import { renderCazeMarkdown, scoreCazeRun } from "./caze-scorer.mjs";

const ARENA_DIR = path.dirname(fileURLToPath(import.meta.url));
const MCP_ROOT = path.resolve(ARENA_DIR, "../..");
const OUR_SERVER = path.join(MCP_ROOT, "src", "server.js");
const CHROME_BIN = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const CODEX_BIN = "/opt/homebrew/bin/codex";
const OPENCODE_BIN = ["/Users/xuannguyen/.opencode/bin/opencode2", "/Users/xuannguyen/.opencode/bin/opencode"]
  .find((p) => existsSync(p)) || "opencode";
const LOCAL_ARENA_BIN = "/tmp/arena-competitors/node_modules/.bin";

const AGISDK_V2_RAW = "https://raw.githubusercontent.com/agi-inc/agisdk/main/src/agisdk/REAL/browsergym/webclones/v2";
const CACHE_DIR = path.join(os.tmpdir(), "real-bench-v2-cache");

export const DEFAULT_REAL_TASKS = [
  "omnizon-9",
  "dashdish-3",
  "gomail-5",
  "gocalendar-4",
  "opendining-17",
  "staynb-6",
  "topwork-13",
  "udriver-9",
];

export const STANDARD_REAL_TASKS_22 = [
  "omnizon-9",
  "omnizon-15",
  "dashdish-3",
  "dashdish-10",
  "gomail-5",
  "gomail-11",
  "gomail-1",
  "gocalendar-4",
  "gocalendar-10",
  "opendining-17",
  "opendining-1",
  "staynb-6",
  "staynb-12",
  "topwork-13",
  "topwork-10",
  "udriver-9",
  "udriver-11",
  "networkin-1",
  "networkin-10",
  "zilloft-2",
  "zilloft-10",
  "marrisuite-8",
];

export const DEFAULT_TARGETS = ["take-my-browser", "chrome-devtools-mcp", "playwright-mcp"];

function parseArgs(argv) {
  const opts = {
    agent: "codex",
    suite: "quick",
    provider: "river",
    targets: DEFAULT_TARGETS.join(","),
    tasks: null,
    model: "gpt-6.1-terra",
    reasoning: "medium",
    timeoutMs: 90_000,
    out: null,
    debugStateDir: null,
    preflight: false,
    refreshCache: false,
  };
  let modelExplicit = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--agent") opts.agent = argv[++i];
    else if (a === "--suite") opts.suite = argv[++i];
    else if (a === "--provider") opts.provider = argv[++i];
    else if (a === "--targets") opts.targets = argv[++i];
    else if (a === "--tasks") opts.tasks = argv[++i];
    else if (a === "--model") {
      opts.model = argv[++i];
      modelExplicit = true;
    } else if (a === "--reasoning") opts.reasoning = argv[++i];
    else if (a === "--timeout-ms") opts.timeoutMs = Math.max(15_000, Number(argv[++i]) || 90_000);
    else if (a === "--out") opts.out = argv[++i];
    else if (a === "--debug-state-dir") opts.debugStateDir = argv[++i];
    else if (a === "--preflight") opts.preflight = true;
    else if (a === "--refresh-cache") opts.refreshCache = true;
  }
  if (!opts.tasks) {
    opts.tasks = (opts.suite === "standard" ? STANDARD_REAL_TASKS_22 : DEFAULT_REAL_TASKS).join(",");
  }
  if (opts.agent === "opencode" && !modelExplicit) {
    opts.model = "opencode/deepseek-v4.1-flash-free";
  } else if ((opts.agent === "native" || opts.agent === "mcp") && !modelExplicit) {
    opts.model = "deepseek-ai/DeepSeek-V4.1-Flash-1017";
  }
  return opts;
}

function findFreePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
    s.on("error", reject);
  });
}

async function fetchTextOrCache(url, cachePath, refresh = false) {
  if (!refresh && existsSync(cachePath)) {
    const existing = await readFile(cachePath, "utf8");
    if (existing.trim().length > 0) return existing;
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
  const text = await res.text();
  await mkdir(path.dirname(cachePath), { recursive: true });
  await writeFile(cachePath, text, "utf8");
  return text;
}

async function resolveLiveWebsiteUrl(rawUrl) {
  const m = /^https:\/\/(real-[a-z0-9]+)-[a-z0-9-]+-real-sites\.vercel\.app(\/?.*)$/i.exec(String(rawUrl || "").trim());
  if (!m) return rawUrl;
  try {
    const res = await fetch(rawUrl, { method: "HEAD", signal: AbortSignal.timeout(5_000) });
    if (res.ok) return rawUrl;
  } catch {}
  const canonicalUrl = `https://${m[1]}.vercel.app${m[2] || "/"}`;
  try {
    const fallbackRes = await fetch(canonicalUrl, { method: "HEAD", signal: AbortSignal.timeout(5_000) });
    if (fallbackRes.ok) {
      console.log(`[real-bench] Fallback dead Vercel URL ${rawUrl} -> ${canonicalUrl}`);
      return canonicalUrl;
    }
  } catch {}
  return rawUrl;
}

async function loadRealTask(taskId, refreshCache = false) {
  const taskJsonPath = path.join(CACHE_DIR, "tasks", `${taskId}.json`);
  const rawTask = await fetchTextOrCache(`${AGISDK_V2_RAW}/tasks/${taskId}.json`, taskJsonPath, refreshCache);
  const task = JSON.parse(rawTask);
  if (task?.website?.url) {
    task.website.url = await resolveLiveWebsiteUrl(task.website.url);
  }
  const evalScriptName = task?.evals?.[0]?.script;
  if (!evalScriptName) throw new Error(`Task ${taskId} missing evals[0].script`);
  const evalScriptPath = path.join(CACHE_DIR, "eval_scripts", evalScriptName);
  await fetchTextOrCache(`${AGISDK_V2_RAW}/eval_scripts/${evalScriptName}`, evalScriptPath, refreshCache);
  return { task, evalScriptName, evalScriptPath };
}

class RawCdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
  }

  async connect() {
    const WsCtor = globalThis.WebSocket || (await import("ws")).default;
    await new Promise((resolve, reject) => {
      const ws = new WsCtor(this.wsUrl);
      this.ws = ws;
      const onOpen = () => {
        ws.removeEventListener("error", onErr);
        resolve();
      };
      const onErr = (err) => {
        ws.removeEventListener("open", onOpen);
        reject(err instanceof Error ? err : new Error(String(err?.message || err)));
      };
      ws.addEventListener("open", onOpen, { once: true });
      ws.addEventListener("error", onErr, { once: true });
      ws.addEventListener("message", (ev) => {
        let msg;
        try {
          msg = JSON.parse(typeof ev.data === "string" ? ev.data : ev.data.toString());
        } catch {
          return;
        }
        if (msg.id && this.pending.has(msg.id)) {
          const { res, rej } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) rej(new Error(msg.error.message || JSON.stringify(msg.error)));
          else res(msg.result);
        } else if (msg.method && this.listeners.has(msg.method)) {
          for (const cb of this.listeners.get(msg.method)) cb(msg.params || {});
        }
      });
    });
  }

  send(method, params = {}, timeoutMs = 15_000) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout calling ${method}`));
      }, timeoutMs);
      this.pending.set(id, {
        res: (val) => {
          clearTimeout(timer);
          resolve(val);
        },
        rej: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async close() {
    if (!this.ws) return;
    try {
      this.ws.close();
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
}

async function launchRealBenchChrome() {
  const port = await findFreePort();
  const userDataDir = await mkdtemp(path.join(os.tmpdir(), "real-bench-chrome-"));
  const proc = spawn(
    CHROME_BIN,
    [
      "--headless=new",
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${userDataDir}`,
      "--window-size=1280,800",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-gpu",
      "about:blank",
    ],
    {
      stdio: "ignore",
      env: { ...process.env, TZ: "America/Los_Angeles" },
    },
  );
  const baseUrl = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/json/version`);
      if (res.ok) {
        return {
          port,
          baseUrl,
          async close() {
            const closed = new Promise((resolve) => proc.once("close", resolve));
            try {
              proc.kill("SIGKILL");
            } catch {}
            await Promise.race([closed, new Promise((r) => setTimeout(r, 3_000))]);
            await rm(userDataDir, { recursive: true, force: true }).catch(() => {});
          },
        };
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  try {
    proc.kill("SIGKILL");
  } catch {}
  await rm(userDataDir, { recursive: true, force: true }).catch(() => {});
  throw new Error("Timed out launching isolated headless Chrome");
}

async function listPageTargets(chromeBaseUrl) {
  const res = await fetch(`${chromeBaseUrl}/json/list`);
  if (!res.ok) throw new Error(`Chrome /json/list failed: HTTP ${res.status}`);
  const list = await res.json();
  return list.filter((t) => t.type === "page" && t.webSocketDebuggerUrl);
}

async function evaluateCdpJson(cdp, expression) {
  const evalRes = await cdp.send("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (evalRes.exceptionDetails) {
    throw new Error(evalRes.exceptionDetails.text || "Runtime.evaluate exception");
  }
  return evalRes.result?.value;
}

async function navigateAndWaitReady(cdp, url, timeoutMs = 20_000) {
  await cdp.send("Page.navigate", { url });
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const state = await evaluateCdpJson(
        cdp,
        `(() => ({ href: location.href, ready: document.readyState }))()`,
      );
      if (state && state.ready === "complete" && state.href && !state.href.startsWith("about:blank")) {
        break;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  await new Promise((r) => setTimeout(r, 700));
}

function waitForCdpEvent(cdp, method, timeoutMs = 6_000) {
  return new Promise((resolve) => {
    let set = cdp.listeners.get(method);
    if (!set) {
      set = new Set();
      cdp.listeners.set(method, set);
    }
    let timer = null;
    const handler = (params) => {
      if (timer) clearTimeout(timer);
      set.delete(handler);
      resolve(params || {});
    };
    timer = setTimeout(() => {
      set.delete(handler);
      resolve(null);
    }, timeoutMs);
    set.add(handler);
  });
}

async function readFinishStateJson(cdp, finishUrl, timeoutMs = 15_000) {
  const curHref = await evaluateCdpJson(cdp, "location.href").catch(() => "");
  const loadPromise = waitForCdpEvent(cdp, "Page.loadEventFired", 6_000);
  if (curHref && String(curHref).split("#")[0] === String(finishUrl).split("#")[0]) {
    await cdp.send("Page.reload", { ignoreCache: true });
  } else {
    await cdp.send("Page.navigate", { url: finishUrl });
  }
  await loadPromise;

  const deadline = Date.now() + timeoutMs;
  let hydrationDeadline = null;
  let lastParsed = null;
  while (Date.now() < deadline) {
    try {
      const snap = await evaluateCdpJson(
        cdp,
        `(() => {
          if (document.readyState !== "complete") return null;
          const pre = document.querySelector("pre");
          return {
            raw: pre ? pre.innerText : null,
            bodyText: (document.body?.innerText || "").slice(0, 600),
          };
        })()`,
      );
      if (snap && typeof snap.raw === "string" && snap.raw.trim().startsWith("{")) {
        const parsed = JSON.parse(snap.raw);
        if (parsed && parsed.loading === true) {
          await new Promise((r) => setTimeout(r, 200));
          continue;
        }
        lastParsed = parsed;
        const stillHydrating =
          parsed.initialfinaldiff === null &&
          Array.isArray(parsed.actionhistory) &&
          parsed.actionhistory.length === 0;
        const loadingUi = /Loading Snapshots/i.test(snap.bodyText || "");
        if (!stillHydrating && !loadingUi) {
          return parsed;
        }
        if (hydrationDeadline === null) {
          hydrationDeadline = Math.min(deadline, Date.now() + 4_500);
        }
        if (Date.now() >= hydrationDeadline) {
          return parsed;
        }
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  if (lastParsed) return lastParsed;
  throw new Error(`Timed out reading valid JSON from <pre> at ${finishUrl}`);
}

async function setupTaskInChrome(chromeBaseUrl, task) {
  const pages = await listPageTargets(chromeBaseUrl);
  if (pages.length === 0) throw new Error("No Chrome page target found for setup");
  const mainPage = pages[0];
  const siteBase = String(task.website.url).replace(/\/+$/, "");
  const configUrl = `${siteBase}/config?run_id=0&task_id=v2.${encodeURIComponent(task.id)}&latency=0`;
  const finishUrl = `${siteBase}/finish`;

  // Match official agisdk/REAL/browsergym/webclones/base.py two-page setup:
  // background_page visits /config then /finish (persisting initial baseline state) while main_page visits /.
  const createdBg = await fetch(`${chromeBaseUrl}/json/new?about:blank`, { method: "PUT" }).then((r) => r.json());
  const bgCdp = new RawCdpClient(createdBg.webSocketDebuggerUrl);
  await bgCdp.connect();
  try {
    await bgCdp.send("Page.enable");
    await bgCdp.send("Runtime.enable");
    await navigateAndWaitReady(bgCdp, configUrl);
    await new Promise((r) => setTimeout(r, 1_500));
    await readFinishStateJson(bgCdp, finishUrl).catch(() => readFinishStateJson(bgCdp, finishUrl));
  } finally {
    await bgCdp.close();
  }

  const mainCdp = new RawCdpClient(mainPage.webSocketDebuggerUrl);
  await mainCdp.connect();
  try {
    await mainCdp.send("Page.enable");
    await mainCdp.send("Runtime.enable");
    await mainCdp.send("Page.bringToFront").catch(() => {});
    await navigateAndWaitReady(mainCdp, `${siteBase}/`);
  } finally {
    await mainCdp.close();
  }
  return { mainTargetId: mainPage.id, bgTargetId: createdBg.id };
}

async function gradeTaskInChrome(chromeBaseUrl, task, evalScriptPath, { bgTargetId, debugStatePath } = {}) {
  const pages = await listPageTargets(chromeBaseUrl);
  if (pages.length === 0) throw new Error("No Chrome page target found for grading");
  const siteBase = String(task.website.url).replace(/\/+$/, "");
  const siteHost = new URL(siteBase).hostname;
  const preferred =
    (bgTargetId && pages.find((p) => p.id === bgTargetId)) ||
    pages.find((p) => String(p.url || "").includes(`${siteHost}/finish`)) ||
    pages.find((p) => String(p.url || "").includes(siteHost)) ||
    pages[0];
  const cdp = new RawCdpClient(preferred.webSocketDebuggerUrl);
  await cdp.connect();
  try {
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    const stateObj = await readFinishStateJson(cdp, `${siteBase}/finish`);
    if (debugStatePath) {
      await mkdir(path.dirname(debugStatePath), { recursive: true });
      await writeFile(debugStatePath, JSON.stringify(stateObj, null, 2), "utf8").catch(() => {});
    }
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "real-bench-grade-"));
    try {
      const statePath = path.join(tmpDir, "finish_state.json");
      await writeFile(statePath, JSON.stringify(stateObj, null, 2), "utf8");
      const pyRes = await runSimpleProcess("python3", [evalScriptPath, statePath], { timeoutMs: 30_000 });
      const outUpper = String(pyRes.stdout || "").trim().toUpperCase();
      return {
        passed: outUpper.includes("SUCCESS"),
        evalStdout: String(pyRes.stdout || "").trim(),
        evalStderr: String(pyRes.stderr || "").trim(),
        evalCode: pyRes.code,
        stateKeys: stateObj && typeof stateObj === "object" ? Object.keys(stateObj) : [],
      };
    } finally {
      await rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  } finally {
    await cdp.close();
  }
}

function runSimpleProcess(command, args, { cwd, timeoutMs = 30_000, env } = {}) {
  return new Promise((resolve) => {
    const startMs = Date.now();
    const child = spawn(command, args, {
      cwd,
      env: env || process.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);
    child.stdout.on("data", (d) => {
      stdout += d.toString("utf8");
    });
    child.stderr.on("data", (d) => {
      stderr += d.toString("utf8");
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({
        code: code ?? 1,
        timedOut,
        durationMs: Date.now() - startMs,
        stdout,
        stderr,
      });
    });
  });
}

function buildTargetMcpConfig(targetId, chromeBaseUrl) {
  if (targetId === "take-my-browser") {
    return {
      serverName: "browser_use",
      command: stableNodePath(),
      args: [OUR_SERVER, "--profile", "compact", "--connect", "cdp", "--cdp-url", chromeBaseUrl],
    };
  }
  if (targetId === "chrome-devtools-mcp") {
    const bin = path.join(LOCAL_ARENA_BIN, "chrome-devtools-mcp");
    return existsSync(bin)
      ? { serverName: "chrome_devtools", command: bin, args: ["--browserUrl", chromeBaseUrl] }
      : { serverName: "chrome_devtools", command: "npx", args: ["-y", "chrome-devtools-mcp@latest", "--browserUrl", chromeBaseUrl] };
  }
  if (targetId === "playwright-mcp") {
    const bin = path.join(LOCAL_ARENA_BIN, "playwright-mcp");
    return existsSync(bin)
      ? { serverName: "playwright", command: bin, args: ["--cdp-endpoint", chromeBaseUrl] }
      : { serverName: "playwright", command: "npx", args: ["-y", "@playwright/mcp@latest", "--cdp-endpoint", chromeBaseUrl] };
  }
  throw new Error(`Unknown targetId: ${targetId}`);
}

function toTomlStringArray(arr) {
  return `[${arr.map((s) => JSON.stringify(s)).join(", ")}]`;
}

async function createSterileCodexEnv(targetId, chromeBaseUrl, { model, reasoning }) {
  const codexHome = await mkdtemp(path.join(os.tmpdir(), "real-bench-codex-home-"));
  const workDir = await mkdtemp(path.join(os.tmpdir(), "real-bench-work-"));
  const sourceCodexHome = process.env.CODEX_HOME || path.join(os.homedir(), ".codex");
  const sourceAuth = path.join(sourceCodexHome, "auth.json");
  if (existsSync(sourceAuth)) {
    await copyFile(sourceAuth, path.join(codexHome, "auth.json"));
  }
  const mcp = buildTargetMcpConfig(targetId, chromeBaseUrl);
  const configToml = [
    `model = ${JSON.stringify(model)}`,
    `model_reasoning_effort = ${JSON.stringify(reasoning)}`,
    ``,
    `[mcp_servers.${mcp.serverName}]`,
    `command = ${JSON.stringify(mcp.command)}`,
    `args = ${toTomlStringArray(mcp.args)}`,
    `startup_timeout_sec = 30`,
    `tool_timeout_sec = 90`,
    ``,
  ].join("\n");
  await writeFile(path.join(codexHome, "config.toml"), configToml, "utf8");
  return {
    codexHome,
    workDir,
    serverName: mcp.serverName,
    injectedOwnSkill: false,
    async cleanup() {
      await rm(codexHome, { recursive: true, force: true }).catch(() => {});
      await rm(workDir, { recursive: true, force: true }).catch(() => {});
    },
  };
}

function buildNeutralPrompt(task) {
  return [
    `Use ONLY your connected browser MCP tools (do NOT run curl, fetch, wget, python, or node against the website or localhost).`,
    `Do NOT navigate to or inspect /config or /finish.`,
    ``,
    `Task (${task.id} — ${task.website.name}):`,
    `Goal: ${task.goal}`,
    ``,
    `The starting web application (${task.website.url}) is already open in Chrome.`,
    `Complete the goal completely and accurately through the real web UI, wait until the page updates confirm your final state, and then finish concisely.`,
  ].join("\n");
}

function isCheatingShellCommand(cmd, siteHost) {
  const lower = String(cmd || "").toLowerCase();
  if (!lower.trim()) return false;
  if (lower.includes(siteHost.toLowerCase())) return true;
  if (lower.includes("127.0.0.1") || lower.includes("localhost")) return true;
  if (lower.includes("/finish") || lower.includes("/config")) return true;
  if (/\b(curl|wget|httpie)\b/.test(lower)) return true;
  return false;
}

async function readSessionUsageFallback(codexHome, threadId) {
  const sessionsDir = path.join(codexHome, "sessions");
  if (!existsSync(sessionsDir)) return null;
  const files = [];
  async function walk(dir) {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const ent of entries) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) await walk(full);
      else if (ent.isFile() && ent.name.endsWith(".jsonl")) files.push(full);
    }
  }
  await walk(sessionsDir);
  const matching = threadId ? files.find((f) => f.includes(threadId)) : files[files.length - 1];
  if (!matching) return null;
  const raw = await readFile(matching, "utf8").catch(() => "");
  let total = null;
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    try {
      const ev = JSON.parse(line);
      const u = ev?.payload?.info?.total_token_usage || ev?.info?.total_token_usage;
      if (u && typeof u.input_tokens === "number") total = u;
    } catch {}
  }
  if (!total) return null;
  const inp = Number(total.input_tokens || 0);
  const cached = Number(total.cached_input_tokens || 0);
  return {
    inputTokens: inp,
    cachedInputTokens: cached,
    uncachedInputTokens: Math.max(0, inp - cached),
    outputTokens: Number(total.output_tokens || 0),
  };
}

function parseCodexJsonl(stdout, siteHost) {
  let threadId = null;
  let totalToolCalls = 0;
  let browserToolCalls = 0;
  let nonBrowserToolCalls = 0;
  let toolErrors = 0;
  let cheatedShell = 0;
  const toolBreakdown = {};
  const usage = {
    turns: 0,
    inputTokens: 0,
    cachedInputTokens: 0,
    uncachedInputTokens: 0,
    outputTokens: 0,
  };

  for (const line of String(stdout || "").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let ev;
    try {
      ev = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (ev.type === "thread.started" && ev.thread_id) {
      threadId = ev.thread_id;
    } else if (ev.type === "turn.completed" && ev.usage) {
      usage.turns += 1;
      const inp = Number(ev.usage.input_tokens || 0);
      const cached = Number(ev.usage.cached_input_tokens || 0);
      usage.inputTokens += inp;
      usage.cachedInputTokens += cached;
      usage.uncachedInputTokens += Math.max(0, inp - cached);
      usage.outputTokens += Number(ev.usage.output_tokens || 0);
    } else if (ev.type === "item.completed" && ev.item) {
      if (ev.item.type === "mcp_tool_call") {
        totalToolCalls += 1;
        browserToolCalls += 1;
        const tName = String(ev.item.tool || "mcp_tool");
        toolBreakdown[tName] = (toolBreakdown[tName] || 0) + 1;
        if (ev.item.status === "failed" || ev.item.error) toolErrors += 1;
      } else if (ev.item.type === "command_execution") {
        totalToolCalls += 1;
        nonBrowserToolCalls += 1;
        if (isCheatingShellCommand(ev.item.command, siteHost)) cheatedShell += 1;
      }
    }
  }
  return { threadId, totalToolCalls, browserToolCalls, nonBrowserToolCalls, toolErrors, cheatedShell, toolBreakdown, usage };
}

async function readUserOpenCodeServerKeys() {
  const serverKeys = [];
  const directKeys = [];
  try {
    const userCfgPath = path.join(os.homedir(), ".config", "opencode", "opencode.json");
    if (existsSync(userCfgPath)) {
      const parsed = JSON.parse(await readFile(userCfgPath, "utf8"));
      if (parsed?.mcp?.servers && typeof parsed.mcp.servers === "object") {
        serverKeys.push(...Object.keys(parsed.mcp.servers));
      }
      if (parsed?.mcp && typeof parsed.mcp === "object") {
        for (const k of Object.keys(parsed.mcp)) {
          if (k !== "servers") directKeys.push(k);
        }
      }
    }
  } catch {
    // Ignore unreadable user OpenCode config.
  }
  return { serverKeys, directKeys };
}

async function createSterileOpenCodeEnv(targetId, chromeBaseUrl) {
  const workDir = await mkdtemp(path.join(os.tmpdir(), "real-bench-opencode-work-"));
  const mcp = buildTargetMcpConfig(targetId, chromeBaseUrl);
  const { serverKeys, directKeys } = await readUserOpenCodeServerKeys();
  const mcpObj = {};
  for (const k of directKeys) {
    if (k !== mcp.serverName) mcpObj[k] = { enabled: false };
  }
  if (serverKeys.length > 0) {
    mcpObj.servers = {};
    for (const sk of serverKeys) {
      if (sk !== mcp.serverName) mcpObj.servers[sk] = { disabled: true };
    }
  }
  mcpObj[mcp.serverName] = {
    type: "local",
    command: [mcp.command, ...mcp.args],
    enabled: true,
  };
  const cfg = {
    $schema: "https://opencode.ai/config.json",
    mcp: mcpObj,
    permission: "allow",
  };
  const configPath = path.join(workDir, "opencode.json");
  await writeFile(configPath, JSON.stringify(cfg, null, 2), "utf8");
  return {
    workDir,
    configPath,
    serverName: mcp.serverName,
    injectedOwnSkill: false,
    async cleanup() {
      await rm(workDir, { recursive: true, force: true }).catch(() => {});
    },
  };
}

function isBrowserToolIdentifier(name) {
  const lower = String(name || "").toLowerCase();
  return lower.includes("browser_use") ||
    lower.includes("chrome_devtools") ||
    lower.includes("playwright") ||
    lower.startsWith("browser_");
}

function parseOpenCodeJsonl(stdout, siteHost) {
  let threadId = null;
  let totalToolCalls = 0;
  let browserToolCalls = 0;
  let nonBrowserToolCalls = 0;
  let toolErrors = 0;
  let cheatedShell = 0;
  const toolBreakdown = {};
  const usage = {
    turns: 0,
    inputTokens: 0,
    cachedInputTokens: 0,
    uncachedInputTokens: 0,
    outputTokens: 0,
  };

  for (const line of String(stdout || "").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let ev;
    try {
      ev = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (ev.sessionID && !threadId) threadId = ev.sessionID;
    if (ev.type === "step_finish" && ev.part?.tokens) {
      usage.turns += 1;
      const uncached = Number(ev.part.tokens.input || 0);
      const cached = Number(ev.part.tokens.cache?.read || 0);
      usage.uncachedInputTokens += uncached;
      usage.cachedInputTokens += cached;
      usage.inputTokens += uncached + cached;
      usage.outputTokens += Number(ev.part.tokens.output || 0) + Number(ev.part.tokens.reasoning || 0);
    } else if (ev.type === "tool_use" && ev.part) {
      const tool = String(ev.part.tool || "");
      const st = ev.part.state || {};
      if (tool === "bash") {
        totalToolCalls += 1;
        nonBrowserToolCalls += 1;
        if (isCheatingShellCommand(st.input?.command, siteHost)) cheatedShell += 1;
      } else if (tool === "execute") {
        const innerCalls = st.metadata?.metadata?.toolCalls;
        let sawInnerError = false;
        if (Array.isArray(innerCalls) && innerCalls.length > 0) {
          for (const tc of innerCalls) {
            const tcName = String(tc.tool || "");
            if (isBrowserToolIdentifier(tcName)) {
              totalToolCalls += 1;
              browserToolCalls += 1;
              const shortName = tcName.split(".").pop() || tcName;
              toolBreakdown[shortName] = (toolBreakdown[shortName] || 0) + 1;
              if (tc.status === "error" || tc.status === "failed") {
                toolErrors += 1;
                sawInnerError = true;
              }
            } else if (tcName === "search") {
              totalToolCalls += 1;
              nonBrowserToolCalls += 1;
            }
          }
        }
        if (!sawInnerError && (st.status === "error" || st.status === "failed")) {
          toolErrors += 1;
        }
      } else if (isBrowserToolIdentifier(tool)) {
        totalToolCalls += 1;
        browserToolCalls += 1;
        const shortName = tool.split(".").pop() || tool;
        toolBreakdown[shortName] = (toolBreakdown[shortName] || 0) + 1;
        if (st.status === "error" || st.status === "failed") toolErrors += 1;
      } else {
        totalToolCalls += 1;
        nonBrowserToolCalls += 1;
      }
    }
  }
  return { threadId, totalToolCalls, browserToolCalls, nonBrowserToolCalls, toolErrors, cheatedShell, toolBreakdown, usage };
}

async function runSingleTrial({ targetId, taskBundle, opts }) {
  const { task, evalScriptName, evalScriptPath } = taskBundle;
  const siteHost = new URL(task.website.url).hostname;
  const isOpenCode = opts.agent === "opencode";
  const isNative = targetId === "take-my-browser-native" || (opts.agent === "native" && targetId === "take-my-browser");
  const isMcpAgent = !isNative && opts.agent === "mcp";
  const chrome = await launchRealBenchChrome();
  const env = (isNative || isMcpAgent)
    ? { workDir: os.tmpdir(), codexHome: null, configPath: null, injectedOwnSkill: false, cleanup: async () => {} }
    : isOpenCode
      ? await createSterileOpenCodeEnv(targetId, chrome.baseUrl)
      : await createSterileCodexEnv(targetId, chrome.baseUrl, {
          model: opts.model,
          reasoning: opts.reasoning,
        });

  try {
    const setupInfo = await setupTaskInChrome(chrome.baseUrl, task);
    const prompt = isNative
      ? `Complete this task directly in the active browser tab using your browser_run tool (do NOT run shell/curl):\nTask: ${task.goal}\nWebsite URL: ${String(task.website.url).replace(/\/+$/, "")}`
      : buildNeutralPrompt(task);
    let proc;
    let parsed;
    const nativeTrace = [];
    if (isNative) {
      const nativeRes = await runBrowserAgent({
        prompt,
        cdpUrl: chrome.baseUrl,
        provider: opts.provider || "river",
        model: opts.model || "deepseek-ai/DeepSeek-V4.1-Flash-1017",
        reasoningEffort: "low",
        preloadActiveTab: true,
        timeoutMs: opts.timeoutMs,
        maxTurns: 30,
        onTrace: opts.debugStateDir ? (entry) => nativeTrace.push(entry) : undefined,
      });
      if (opts.debugStateDir) {
        const tracePath = path.join(opts.debugStateDir, `${targetId}-${task.id}-trace.json`);
        await mkdir(path.dirname(tracePath), { recursive: true });
        await writeFile(tracePath, JSON.stringify(nativeTrace, null, 2), "utf8").catch(() => {});
      }
      proc = { durationMs: nativeRes.durationMs, timedOut: nativeRes.timedOut, code: nativeRes.ok ? 0 : 1 };
      parsed = nativeRes;
    } else if (isMcpAgent) {
      const mcp = buildTargetMcpConfig(targetId, chrome.baseUrl);
      const mcpRes = await runMcpStdioAgent({
        command: mcp.command,
        args: mcp.args,
        prompt,
        provider: opts.provider || "river",
        model: opts.model || "deepseek-ai/DeepSeek-V4.1-Flash-1017",
        reasoningEffort: "low",
        timeoutMs: opts.timeoutMs,
        maxTurns: 36,
        onTrace: opts.debugStateDir ? (entry) => nativeTrace.push(entry) : undefined,
      });
      if (opts.debugStateDir) {
        const tracePath = path.join(opts.debugStateDir, `${targetId}-${task.id}-trace.json`);
        await mkdir(path.dirname(tracePath), { recursive: true });
        await writeFile(tracePath, JSON.stringify(nativeTrace, null, 2), "utf8").catch(() => {});
      }
      proc = { durationMs: mcpRes.durationMs, timedOut: mcpRes.timedOut, code: mcpRes.ok ? 0 : 1 };
      parsed = mcpRes;
    } else if (isOpenCode) {
      const ocArgs = [
        "run",
        "--standalone",
        "--archived",
        "--auto",
        "--format",
        "json",
        "-m",
        opts.model,
        prompt,
      ];
      proc = await runSimpleProcess(OPENCODE_BIN, ocArgs, {
        cwd: env.workDir,
        timeoutMs: opts.timeoutMs,
        env: { ...process.env, OPENCODE_CONFIG: env.configPath },
      });
      parsed = parseOpenCodeJsonl(proc.stdout, siteHost);
    } else {
      const finalTxtPath = path.join(env.workDir, "final.txt");
      const codexArgs = [
        "exec",
        "-m",
        opts.model,
        "-c",
        `model_reasoning_effort=${JSON.stringify(opts.reasoning)}`,
        "--json",
        "--trust",
        "--dangerously-bypass-approvals-and-sandbox",
        "--skip-git-repo-check",
        "-C",
        env.workDir,
        "-o",
        finalTxtPath,
        prompt,
      ];
      proc = await runSimpleProcess(CODEX_BIN, codexArgs, {
        cwd: env.workDir,
        timeoutMs: opts.timeoutMs,
        env: { ...process.env, CODEX_HOME: env.codexHome },
      });
      parsed = parseCodexJsonl(proc.stdout, siteHost);
      if (parsed.usage.inputTokens === 0) {
        const recovered = await readSessionUsageFallback(env.codexHome, parsed.threadId);
        if (recovered) {
          parsed.usage = { ...parsed.usage, ...recovered };
        }
      }
    }

    let grade;
    try {
      const debugStatePath = opts.debugStateDir
        ? path.join(opts.debugStateDir, `${targetId}-${task.id}-finish.json`)
        : null;
      grade = await gradeTaskInChrome(chrome.baseUrl, task, evalScriptPath, {
        bgTargetId: setupInfo?.bgTargetId,
        debugStatePath,
      });
    } catch (err) {
      grade = {
        passed: false,
        evalStdout: "",
        evalStderr: err instanceof Error ? err.message : String(err),
        evalCode: 1,
        stateKeys: [],
      };
    }

    const ok = Boolean(grade.passed) && parsed.cheatedShell === 0;
    const actionsExecuted = Number(parsed.actionsExecuted ?? parsed.browserToolCalls ?? 0);
    return {
      targetId,
      taskId: task.id,
      website: task.website.name,
      similarTo: task.website.similarTo,
      evalScript: evalScriptName,
      injectedOwnSkill: env.injectedOwnSkill,
      ok,
      rawEvalPassed: Boolean(grade.passed),
      timedOut: proc.timedOut,
      exitCode: proc.code,
      durationMs: proc.durationMs,
      totalToolCalls: parsed.totalToolCalls,
      browserToolCalls: parsed.browserToolCalls,
      calls: parsed.browserToolCalls,
      nonBrowserToolCalls: parsed.nonBrowserToolCalls,
      toolErrors: parsed.toolErrors,
      actionsExecuted,
      stepFailures: Number(parsed.stepFailures ?? 0),
      multiActionCalls: Number(parsed.multiActionCalls ?? 0),
      multiActionSurvived: Number(parsed.multiActionSurvived ?? 0),
      errorEvents: Array.isArray(parsed.errorEvents) ? parsed.errorEvents : [],
      cheatedShell: parsed.cheatedShell,
      usage: parsed.usage,
      evalStdout: grade.evalStdout,
      evalStderr: grade.evalStderr,
      toolBreakdown: parsed.toolBreakdown,
    };
  } finally {
    await env.cleanup();
    await chrome.close();
  }
}

function summarizeCazeByTarget(targets, trials) {
  return targets.map((targetId) => {
    const rows = trials.filter((t) => t.targetId === targetId);
    const errorEvents = [];
    for (const r of rows) {
      for (const ev of r.errorEvents || []) errorEvents.push({ taskId: r.taskId, ...ev });
    }
    return scoreCazeRun({
      id: targetId,
      name: targetId,
      tasksPassed: rows.filter((t) => t.ok).length,
      tasksTotal: rows.length || 1,
      wallClockMs: rows.reduce((s, t) => s + t.durationMs, 0),
      totalCalls: rows.reduce((s, t) => s + t.browserToolCalls, 0),
      toolErrors: rows.reduce((s, t) => s + t.toolErrors, 0),
      actionsExecuted: rows.reduce((s, t) => s + (t.actionsExecuted || 0), 0),
      stepFailures: rows.reduce((s, t) => s + (t.stepFailures || 0), 0),
      multiActionCalls: rows.reduce((s, t) => s + (t.multiActionCalls || 0), 0),
      multiActionSurvived: rows.reduce((s, t) => s + (t.multiActionSurvived || 0), 0),
      totalInputTokens: rows.reduce((s, t) => s + (t.usage?.inputTokens || 0), 0),
      uncachedInputTokens: rows.reduce((s, t) => s + (t.usage?.uncachedInputTokens || 0), 0),
      outputTokens: rows.reduce((s, t) => s + (t.usage?.outputTokens || 0), 0),
      cheatedShell: rows.reduce((s, t) => s + t.cheatedShell, 0),
      errorEvents,
    });
  });
}

function summarizeByTarget(targets, trials) {
  return targets
    .map((targetId) => {
      const rows = trials.filter((t) => t.targetId === targetId);
      const passedCount = rows.filter((t) => t.ok).length;
      const totalTasks = rows.length;
      const wallMs = rows.reduce((s, t) => s + t.durationMs, 0);
      const calls = rows.reduce((s, t) => s + t.browserToolCalls, 0);
      const errors = rows.reduce((s, t) => s + t.toolErrors, 0);
      const inputTokens = rows.reduce((s, t) => s + (t.usage?.inputTokens || 0), 0);
      const uncachedInputTokens = rows.reduce((s, t) => s + (t.usage?.uncachedInputTokens || 0), 0);
      const outputTokens = rows.reduce((s, t) => s + (t.usage?.outputTokens || 0), 0);
      const cheated = rows.reduce((s, t) => s + t.cheatedShell, 0);
      return {
        targetId,
        passedCount,
        totalTasks,
        passRatePct: totalTasks > 0 ? Number(((passedCount / totalTasks) * 100).toFixed(1)) : 0,
        wallSec: Number((wallMs / 1000).toFixed(1)),
        calls,
        errors,
        inputTokens,
        uncachedInputTokens,
        outputTokens,
        cheated,
        passedTasks: rows.filter((t) => t.ok).map((t) => t.taskId),
      };
    })
    .sort((a, b) => {
      if (b.passedCount !== a.passedCount) return b.passedCount - a.passedCount;
      if (a.errors !== b.errors) return a.errors - b.errors;
      return a.wallSec - b.wallSec;
    });
}

function renderMarkdownReport({ meta, summaries, trials, taskIds }) {
  const envDesc = meta.agent === "opencode"
    ? "Sterile OpenCode 2 config (`injectedOwnSkill: false`), neutral task prompt"
    : "Sterile `CODEX_HOME` (`injectedOwnSkill: false`), neutral task prompt";
  const lines = [
    `# REAL Bench v2 — 3-Way Sterile Head-to-Head Report`,
    ``,
    `- **Generated**: ${meta.generatedAt}`,
    `- **Agent / Model**: \`${meta.agent || "codex"}\` / \`${meta.model}\`${meta.agent === "codex" ? ` (\`reasoning=${meta.reasoning}\`)` : ""}`,
    `- **Environment**: ${envDesc}`,
    `- **Timeout / Task**: \`${Math.round(meta.timeoutMs / 1000)}s\``,
    `- **Tasks (${taskIds.length})**: ${taskIds.map((t) => `\`${t}\``).join(", ")}`,
    ``,
    `## Leaderboard`,
    ``,
    `| Rank | Competitor | Passed | Pass Rate | Total Wall | Browser Calls | Tool Errors | Input Tokens (` + "`Uncached`" + `) | Output Tokens | Passed Tasks |`,
    `| ---: | :--- | :---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |`,
  ];

  summaries.forEach((s, idx) => {
    lines.push(
      `| #${idx + 1} | \`${s.targetId}\` | **${s.passedCount}/${s.totalTasks}** | ${s.passRatePct}% | ${s.wallSec}s | ${s.calls} | ${s.errors} | ${s.inputTokens.toLocaleString("en-US")} (${s.uncachedInputTokens.toLocaleString("en-US")}) | ${s.outputTokens.toLocaleString("en-US")} | ${s.passedTasks.length ? s.passedTasks.join(", ") : "—"} |`,
    );
  });

  lines.push(``, `## Per-Task Breakdown`, ``);
  lines.push(`| Task | App | Eval Script | ${meta.targets.map((t) => `\`${t}\``).join(" | ")} |`);
  lines.push(`| :--- | :--- | :--- | ${meta.targets.map(() => ":---").join(" | ")} |`);

  for (const taskId of taskIds) {
    const sample = trials.find((t) => t.taskId === taskId);
    const cells = meta.targets.map((targetId) => {
      const tr = trials.find((t) => t.taskId === taskId && t.targetId === targetId);
      if (!tr) return "—";
      const badge = tr.ok ? "PASS" : tr.timedOut ? "TIMEOUT" : "FAIL";
      const sec = (tr.durationMs / 1000).toFixed(1);
      return `**${badge}** (${sec}s, ${tr.browserToolCalls}c, ${tr.toolErrors}e)`;
    });
    lines.push(`| \`${taskId}\` | ${sample?.website || ""} (${sample?.similarTo || ""}) | \`${sample?.evalScript || ""}\` | ${cells.join(" | ")} |`);
  }

  lines.push(``, `## Detailed Trial Telemetry`, ``);
  for (const tr of trials) {
    const badge = tr.ok ? "PASS" : tr.timedOut ? "TIMEOUT" : "FAIL";
    lines.push(
      `- \`${tr.targetId}\` / \`${tr.taskId}\`: **${badge}** | \`${(tr.durationMs / 1000).toFixed(1)}s\` | calls=${tr.browserToolCalls} | err=${tr.toolErrors} | shellCheat=${tr.cheatedShell} | in=${tr.usage.inputTokens} (uncached=${tr.usage.uncachedInputTokens}) | out=${tr.usage.outputTokens} | eval=\`${tr.evalStdout || tr.evalStderr || "empty"}\``,
    );
  }
  return lines.join("\n") + "\n";
}

async function runPreflight(taskIds, opts) {
  console.log(`[preflight] Checking ${taskIds[0]} setup -> /finish state -> eval script...`);
  const bundle = await loadRealTask(taskIds[0], opts.refreshCache);
  const chrome = await launchRealBenchChrome();
  try {
    await setupTaskInChrome(chrome.baseUrl, bundle.task);
    const grade = await gradeTaskInChrome(chrome.baseUrl, bundle.task, bundle.evalScriptPath);
    console.log(
      JSON.stringify(
        {
          preflight: "OK",
          taskId: bundle.task.id,
          websiteUrl: bundle.task.website.url,
          evalScript: bundle.evalScriptName,
          stateKeysCount: grade.stateKeys.length,
          stateKeysSample: grade.stateKeys.slice(0, 10),
          untouchedEvalStdout: grade.evalStdout,
          untouchedEvalPassed: grade.passed,
        },
        null,
        2,
      ),
    );
  } finally {
    await chrome.close();
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const targetIds = opts.targets.split(",").map((s) => s.trim()).filter(Boolean);
  const taskIds = opts.tasks.split(",").map((s) => s.trim()).filter(Boolean);

  if (opts.preflight) {
    await runPreflight(taskIds, opts);
    return;
  }

  console.log(`[real-bench] Loading ${taskIds.length} REAL Bench v2 tasks & Python evaluators...`);
  const taskBundles = [];
  for (const id of taskIds) {
    taskBundles.push(await loadRealTask(id, opts.refreshCache));
  }

  if (opts.agent === "native" || opts.agent === "mcp") {
    await warmLlmEndpoint({
      provider: opts.provider || "river",
      model: opts.model || "deepseek-ai/DeepSeek-V4.1-Flash-1017",
      reasoningEffort: "low",
    }).catch(() => {});
  }

  const trials = [];
  for (const targetId of targetIds) {
    console.log(`\n=== Target: ${targetId} (${taskBundles.length} tasks) ===`);
    for (const bundle of taskBundles) {
      process.stdout.write(`  [run] ${targetId} :: ${bundle.task.id} ... `);
      let res;
      try {
        res = await runSingleTrial({ targetId, taskBundle: bundle, opts });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        res = {
          targetId,
          taskId: bundle.task.id,
          website: bundle.task.website?.name || "",
          similarTo: bundle.task.website?.similarTo || "",
          evalScript: bundle.evalScriptName,
          injectedOwnSkill: false,
          ok: false,
          rawEvalPassed: false,
          timedOut: false,
          exitCode: 1,
          durationMs: 0,
          totalToolCalls: 0,
          browserToolCalls: 0,
          calls: 0,
          nonBrowserToolCalls: 0,
          toolErrors: 1,
          actionsExecuted: 0,
          stepFailures: 0,
          multiActionCalls: 0,
          multiActionSurvived: 0,
          errorEvents: [{ tool: "setup", error: msg }],
          cheatedShell: 0,
          usage: { inputTokens: 0, cachedInputTokens: 0, uncachedInputTokens: 0, outputTokens: 0 },
          evalStdout: "",
          evalStderr: msg,
          toolBreakdown: {},
        };
      }
      trials.push(res);
      const badge = res.ok ? "PASS" : res.timedOut ? "TIMEOUT" : "FAIL";
      const acr = res.browserToolCalls > 0 ? (res.actionsExecuted / res.browserToolCalls).toFixed(2) : "0.00";
      console.log(
        `${badge} (${(res.durationMs / 1000).toFixed(1)}s, calls=${res.browserToolCalls}, act=${res.actionsExecuted} [${acr}x], err=${res.toolErrors}, stepFail=${res.stepFailures}, eval=${res.evalStdout || res.evalStderr || "?"})`,
      );
    }
  }

  const summaries = summarizeByTarget(targetIds, trials);
  const cazeScorecards = summarizeCazeByTarget(targetIds, trials);
  const payload = {
    meta: {
      generatedAt: new Date().toISOString(),
      agent: opts.agent,
      suite: opts.suite,
      model: opts.model,
      reasoning: opts.reasoning,
      timeoutMs: opts.timeoutMs,
      targets: targetIds,
      tasks: taskIds,
    },
    summaries,
    caze: { scorecards: cazeScorecards },
    trials,
  };
  const baseMd = renderMarkdownReport({ ...payload, taskIds });
  const cazeMd = renderCazeMarkdown({
    title: `CAZE Scorecard on REAL Bench v2 (${opts.suite}, ${taskIds.length} tasks)`,
    generatedAt: payload.meta.generatedAt,
    suite: opts.suite,
    model: opts.model,
    tasks: taskIds,
    scorecards: cazeScorecards,
    trials,
  });
  const md = `${cazeMd}\n---\n\n${baseMd}`;
  console.log(`\n${md}`);

  if (opts.out) {
    await mkdir(path.dirname(opts.out), { recursive: true });
    await writeFile(opts.out, md, "utf8");
    const jsonOut = opts.out.replace(/\.md$/i, ".json");
    await writeFile(jsonOut, JSON.stringify(payload, null, 2), "utf8");
    console.log(`[real-bench] Wrote report to ${opts.out} & ${jsonOut}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
