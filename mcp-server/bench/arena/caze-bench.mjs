#!/usr/bin/env node
/**
 * CAZE Stress Gauntlet Runner (C01–C08) — Neutral Multi-Way MCP Head-to-Head.
 *
 * Benchmarks `take-my-browser-native`, `take-my-browser` (compact stdio MCP),
 * `@playwright/mcp`, and `chrome-devtools-mcp` identically on the same LLM model
 * against clean isolated Google Chrome and seeded dual-origin C01–C08 scenarios.
 */

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { stableNodePath } from "../../src/config.js";
import { runBrowserAgent } from "../../src/agent/browser-agent.js";
import { runMcpStdioAgent } from "../../src/agent/mcp-stdio-agent.js";
import { warmLlmEndpoint } from "../../src/agent/llm-client.js";
import { CAZE_TASK_IDS, buildCazeTaskPrompt, startCazeFixtures } from "./caze-fixtures.mjs";
import { renderCazeMarkdown, scoreCazeRun } from "./caze-scorer.mjs";

const ARENA_DIR = path.dirname(fileURLToPath(import.meta.url));
const MCP_ROOT = path.resolve(ARENA_DIR, "../..");
const OUR_SERVER = path.join(MCP_ROOT, "src", "server.js");
const CHROME_BIN = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const LOCAL_ARENA_BIN = "/tmp/arena-competitors/node_modules/.bin";

function parseArgs(argv) {
  const opts = {
    targets: ["take-my-browser-native", "take-my-browser", "playwright-mcp", "chrome-devtools-mcp"],
    tasks: [...CAZE_TASK_IDS],
    provider: "river",
    model: "deepseek-ai/DeepSeek-V4.1-Flash-1017",
    reasoning: "low",
    timeoutMs: 45_000,
    seed: Date.now(),
    out: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--targets") opts.targets = argv[++i].split(",").map((s) => s.trim()).filter(Boolean);
    else if (a === "--tasks") opts.tasks = argv[++i].split(",").map((s) => s.trim().toUpperCase()).filter(Boolean);
    else if (a === "--provider") opts.provider = argv[++i];
    else if (a === "--model") opts.model = argv[++i];
    else if (a === "--reasoning") opts.reasoning = argv[++i];
    else if (a === "--timeout-ms") opts.timeoutMs = Math.max(10_000, Number(argv[++i]) || 45_000);
    else if (a === "--seed") opts.seed = Number(argv[++i]) || opts.seed;
    else if (a === "--out") opts.out = argv[++i];
  }
  return opts;
}

async function launchIsolatedChrome() {
  const userDataDir = await mkdtemp(path.join(os.tmpdir(), "caze-chrome-"));
  const proc = spawn(
    CHROME_BIN,
    [
      "--headless=new",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-networking",
      "--remote-debugging-port=0",
      `--user-data-dir=${userDataDir}`,
      "--window-size=1280,800",
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "pipe"] },
  );

  let stderr = "";
  const wsUrl = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Chrome failed to start: ${stderr.slice(0, 300)}`)), 12_000);
    proc.stderr?.on("data", (d) => {
      stderr += d.toString();
      const m = /DevTools listening on (ws:\/\/[^\s]+)/.exec(stderr);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    });
    proc.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`Chrome exited (${code}) before DevTools ready: ${stderr.slice(0, 300)}`));
    });
  });

  const baseUrl = `http://${new URL(wsUrl).host}`;
  return {
    baseUrl,
    async close() {
      if (proc.exitCode === null) {
        proc.kill("SIGKILL");
        await new Promise((r) => {
          const t = setTimeout(r, 1_500);
          proc.once("exit", () => { clearTimeout(t); r(); });
        });
      }
      await rm(userDataDir, { recursive: true, force: true }).catch(() => {});
    },
  };
}

function buildTargetServerSpec(targetId, chromeBaseUrl, nodeBin) {
  if (targetId === "take-my-browser") {
    return {
      command: nodeBin,
      args: [OUR_SERVER, "--profile", "compact", "--browser", "chrome", "--connect", "cdp", "--cdp-url", chromeBaseUrl],
    };
  }
  if (targetId === "playwright-mcp") {
    const bin = path.join(LOCAL_ARENA_BIN, "playwright-mcp");
    return existsSync(bin)
      ? { command: bin, args: ["--cdp-endpoint", chromeBaseUrl] }
      : { command: "npx", args: ["-y", "@playwright/mcp@latest", "--cdp-endpoint", chromeBaseUrl] };
  }
  if (targetId === "chrome-devtools-mcp") {
    const bin = path.join(LOCAL_ARENA_BIN, "chrome-devtools-mcp");
    return existsSync(bin)
      ? { command: bin, args: ["--browserUrl", chromeBaseUrl] }
      : { command: "npx", args: ["-y", "chrome-devtools-mcp@latest", "--browserUrl", chromeBaseUrl] };
  }
  throw new Error(`Unknown CAZE target: ${targetId}`);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const nodeBin = stableNodePath();
  const fixtures = await startCazeFixtures(opts.seed);
  const scorecards = [];
  const trials = [];

  await warmLlmEndpoint({
    provider: opts.provider,
    model: opts.model,
    reasoningEffort: opts.reasoning,
  }).catch(() => {});

  try {
    for (const targetId of opts.targets) {
      console.log(`\n=== Running CAZE Stress Gauntlet: ${targetId} (${opts.tasks.length} tasks, model=${opts.model}) ===`);
      let passed = 0;
      let wallClockMs = 0;
      let totalCalls = 0;
      let toolErrors = 0;
      let actionsExecuted = 0;
      let stepFailures = 0;
      let multiActionCalls = 0;
      let multiActionSurvived = 0;
      let totalInputTokens = 0;
      let uncachedInputTokens = 0;
      let outputTokens = 0;
      let cheatedShell = 0;
      const errorEvents = [];

      for (const taskId of opts.tasks) {
        fixtures.resetLedger(opts.seed + opts.tasks.indexOf(taskId) * 97);
        const prompt = buildCazeTaskPrompt(taskId, fixtures);
        const chrome = await launchIsolatedChrome();
        let res;
        try {
          if (targetId === "take-my-browser-native") {
            res = await runBrowserAgent({
              prompt,
              cdpUrl: chrome.baseUrl,
              provider: opts.provider,
              model: opts.model,
              reasoningEffort: opts.reasoning,
              preloadStartUrl: true,
              timeoutMs: opts.timeoutMs,
              maxTurns: 12,
            });
          } else {
            const spec = buildTargetServerSpec(targetId, chrome.baseUrl, nodeBin);
            res = await runMcpStdioAgent({
              command: spec.command,
              args: spec.args,
              prompt,
              provider: opts.provider,
              model: opts.model,
              reasoningEffort: opts.reasoning,
              timeoutMs: opts.timeoutMs,
              maxTurns: 36,
            });
          }
        } finally {
          await chrome.close().catch(() => {});
        }

        const verified = fixtures.verifyTask(taskId);
        if (verified.ok) passed += 1;
        wallClockMs += res.durationMs;
        totalCalls += res.browserToolCalls;
        toolErrors += res.toolErrors;
        actionsExecuted += res.actionsExecuted || 0;
        stepFailures += res.stepFailures || 0;
        multiActionCalls += res.multiActionCalls || 0;
        multiActionSurvived += res.multiActionSurvived || 0;
        totalInputTokens += res.usage?.inputTokens || 0;
        uncachedInputTokens += res.usage?.uncachedInputTokens || 0;
        outputTokens += res.usage?.outputTokens || 0;
        cheatedShell += res.cheatedShell || 0;
        for (const ev of res.errorEvents || []) errorEvents.push({ taskId, ...ev });

        const acr = res.browserToolCalls > 0 ? Number(((res.actionsExecuted || 0) / res.browserToolCalls).toFixed(2)) : 0;
        console.log(`  [${targetId} ${taskId}] ${verified.ok ? "PASS" : "FAIL"} wall=${res.durationMs}ms calls=${res.browserToolCalls} act=${res.actionsExecuted || 0} (${acr}x) err=${res.toolErrors} stepFail=${res.stepFailures || 0} timeout=${res.timedOut}`);
        trials.push({
          targetId,
          taskId,
          ok: verified.ok,
          timedOut: res.timedOut,
          durationMs: res.durationMs,
          calls: res.browserToolCalls,
          actionsExecuted: res.actionsExecuted || 0,
          stepFailures: res.stepFailures || 0,
          toolErrors: res.toolErrors,
          multiActionCalls: res.multiActionCalls || 0,
          multiActionSurvived: res.multiActionSurvived || 0,
          usage: res.usage,
          errorEvents: res.errorEvents || [],
        });
      }

      const card = scoreCazeRun({
        id: targetId,
        name: targetId,
        tasksPassed: passed,
        tasksTotal: opts.tasks.length,
        wallClockMs,
        totalCalls,
        toolErrors,
        actionsExecuted,
        stepFailures,
        multiActionCalls,
        multiActionSurvived,
        totalInputTokens,
        uncachedInputTokens,
        outputTokens,
        cheatedShell,
        errorEvents,
      });
      scorecards.push(card);
      console.log(JSON.stringify(card));
    }

    const report = {
      title: "CAZE Stress Gauntlet (C01–C08) Head-to-Head Report",
      generatedAt: new Date().toISOString(),
      suite: "caze-stress",
      model: opts.model,
      tasks: opts.tasks,
      scorecards,
      trials,
    };
    const md = renderCazeMarkdown(report);
    console.log(`\n${md}`);
    if (opts.out) {
      await mkdir(path.dirname(opts.out), { recursive: true });
      await writeFile(opts.out, md, "utf8");
      await writeFile(opts.out.replace(/\.md$/i, ".json"), JSON.stringify(report, null, 2), "utf8");
    }
  } finally {
    await fixtures.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
