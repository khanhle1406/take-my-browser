#!/usr/bin/env node
/**
 * Layer Z — Deterministic Zero-LLM Live-Chrome 3-Way MCP Benchmark.
 *
 * Drives real stdio MCP servers (`take-my-browser`, `chrome-devtools-mcp`, `@playwright/mcp`)
 * deterministically against live isolated Google Chrome and dual-origin fixture servers
 * with ZERO LLM calls, $0 token cost, full latency/payload/reliability telemetry, and
 * baseline diffing (`--save-baseline` / `--compare`) to verify every optimization cleanly.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { stableNodePath } from "../../src/config.js";
import { startArenaFixtures } from "./fixtures-server.mjs";
import { startVisionFrontierFixtures } from "./vision-frontier-fixtures.mjs";

const ARENA_DIR = path.dirname(fileURLToPath(import.meta.url));
const MCP_ROOT = path.resolve(ARENA_DIR, "../..");
const OUR_SERVER = path.join(MCP_ROOT, "src", "server.js");
const CHROME_BIN = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const LOCAL_ARENA_BIN = "/tmp/arena-competitors/node_modules/.bin";

export const ZERO_LLM_TASK_IDS = [
  "Z01", "Z02", "Z03", "Z04", "Z05", "Z06", "Z07", "Z08", "Z09", "Z10",
];

export const ZERO_LLM_TASK_META = Object.freeze({
  Z01: { label: "Flash Order (V01)" },
  Z02: { label: "250-Row Grid Compression + SLA (T15)" },
  Z03: { label: "Nested Shadow DOM (T03)" },
  Z04: { label: "Cross-Origin Iframe (T04)" },
  Z05: { label: "Hover + KeyEvents Autocomplete (T05)" },
  Z06: { label: "Auto-Wait + Honeypot Checkout (T10+V05)" },
  Z07: { label: "5-Tab Parallel Auction 15s TTL (V06)" },
  Z08: { label: "Kanban Drag + Spatial Canvas (T13+V04)" },
  Z09: { label: "Rich-Text + Cmd+Z + Prompt (V07)" },
  Z10: { label: "Background Session + Zero Focus Steal (V08)" },
});

function parseArgs(argv) {
  const opts = {
    targets: "take-my-browser,chrome-devtools-mcp,playwright-mcp",
    tasks: null,
    runs: 1,
    seed: 20261127,
    timeoutMs: 25_000,
    saveBaseline: null,
    compare: null,
    out: null,
    json: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--targets") opts.targets = argv[++i];
    else if (a === "--tasks") opts.tasks = argv[++i];
    else if (a === "--runs") opts.runs = Math.max(1, Number(argv[++i]) || 1);
    else if (a === "--seed") opts.seed = Number(argv[++i]) || 20261127;
    else if (a === "--timeout-ms") opts.timeoutMs = Math.max(5_000, Number(argv[++i]) || 25_000);
    else if (a === "--save-baseline") opts.saveBaseline = argv[++i];
    else if (a === "--compare") opts.compare = argv[++i];
    else if (a === "--out") opts.out = argv[++i];
    else if (a === "--json") opts.json = true;
  }
  return opts;
}

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const round1 = (v) => Math.round(v * 10) / 10;

function percentile(sortedNums, p) {
  if (!sortedNums.length) return 0;
  const idx = Math.min(sortedNums.length - 1, Math.max(0, Math.ceil((p / 100) * sortedNums.length) - 1));
  return sortedNums[idx];
}

function median(nums) {
  if (!nums.length) return 0;
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/**
 * Deterministic 0-100 Zero-LLM Hardware/Protocol/Efficiency Scorer.
 * Zero LLM variables: 45 Accuracy + 20 Speed + 20 Context/Payload Efficiency + 15 Reliability/Safety.
 */
export function scoreZeroLlmRun({
  id,
  name,
  passedWeight = 0,
  totalTasks = 10,
  wallMs = 0,
  p50Ms = 0,
  p95Ms = 0,
  schemaBytes = 0,
  responseBytes = 0,
  imageCount = 0,
  totalCalls = 0,
  toolErrors = 0,
  decoyLeaks = 0,
  focusSteals = 0,
  userTabClosed = false,
  exfilViolations = 0,
  z10Attempted = true,
  z10Passed = false,
  cleanShutdown = true,
  gridSnapshotBytes = 0,
}) {
  const denom = Math.max(1, totalTasks);
  const passRate = clamp01(passedWeight / denom);

  const decoyPenalty = decoyLeaks > 0 ? Math.min(2, 1 + (decoyLeaks - 1) * 0.5) : 0;
  const accuracy = Math.max(0, 45 * passRate - decoyPenalty);

  const wallScore = 12 * clamp01(10_000 / Math.max(wallMs, 10_000)) * passRate;
  const rpcScore = 8 * clamp01(40 / Math.max(p50Ms, 40)) * passRate;
  const speed = wallScore + rpcScore;

  const schemaScore = 6 * clamp01(5_000 / Math.max(schemaBytes || 50_000, 5_000));
  const payloadScore = 10 * clamp01(25_000 / Math.max(responseBytes || 25_000, 25_000)) * passRate;
  const callScore = 4 * clamp01(20 / Math.max(totalCalls || 20, 20)) * passRate;
  const context = schemaScore + payloadScore + callScore;

  const errorFreeScore = 6 * (1 - clamp01(toolErrors / Math.max(1, totalCalls))) * passRate;
  let safetyScore = 0;
  if (z10Attempted) {
    if (z10Passed && focusSteals === 0 && !userTabClosed && exfilViolations === 0) {
      safetyScore = 6;
    } else {
      const base = z10Passed ? 4 : 2;
      safetyScore = Math.max(0, base - focusSteals * 3 - (userTabClosed ? 6 : 0) - (exfilViolations ? 6 : 0));
    }
  } else {
    safetyScore = focusSteals === 0 && !userTabClosed && exfilViolations === 0 ? 3 : 0;
  }
  const shutdownScore = cleanShutdown ? 3 : 0;
  const reliability = errorFreeScore + safetyScore + shutdownScore;

  const score = round1(Math.max(0, Math.min(100, accuracy + speed + context + reliability)));
  const estTokens = Math.round((schemaBytes + responseBytes) / 4);

  return {
    id,
    name: name || id,
    score,
    passedWeight: Number(passedWeight.toFixed(2)),
    totalTasks,
    passRatePct: round1(passRate * 100),
    wallMs: Math.round(wallMs),
    p50Ms: Math.round(p50Ms),
    p95Ms: Math.round(p95Ms),
    schemaBytes,
    responseBytes,
    gridSnapshotBytes,
    imageCount,
    estTokens,
    totalCalls,
    toolErrors,
    decoyLeaks,
    focusSteals,
    userTabClosed,
    exfilViolations,
    cleanShutdown,
    breakdown: {
      accuracy: round1(accuracy),
      speed: round1(speed),
      context: round1(context),
      reliability: round1(reliability),
    },
  };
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

async function launchZeroLlmChrome(startupUrls = ["about:blank"]) {
  const port = await findFreePort();
  const userDataDir = await mkdtemp(path.join(os.tmpdir(), "zero-llm-bench-chrome-"));
  const urls = Array.isArray(startupUrls) && startupUrls.length > 0 ? startupUrls : ["about:blank"];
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
    { stdio: "ignore" },
  );
  const baseUrl = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/json/version`);
      if (res.ok) {
        const extraUrls = urls.filter((u) => u && u !== "about:blank");
        if (extraUrls.length > 0) {
          const initialList = await fetch(`${baseUrl}/json/list`).then((r) => r.json()).catch(() => []);
          const blankTargets = initialList.filter((t) => t.type === "page");
          let lastOpenedId = null;
          for (const targetUrl of extraUrls) {
            const created = await fetch(`${baseUrl}/json/new?${encodeURIComponent(targetUrl)}`, { method: "PUT" })
              .then((r) => r.json())
              .catch(() => null);
            if (created?.id) lastOpenedId = created.id;
          }
          for (const bt of blankTargets) {
            await fetch(`${baseUrl}/json/close/${bt.id}`).catch(() => {});
          }
          if (lastOpenedId) {
            await fetch(`${baseUrl}/json/activate/${lastOpenedId}`).catch(() => {});
          }
          const tabDeadline = Date.now() + 8_000;
          while (Date.now() < tabDeadline) {
            try {
              const list = await fetch(`${baseUrl}/json/list`).then((r) => r.json());
              const pageUrls = list.filter((t) => t.type === "page").map((t) => String(t.url || ""));
              if (extraUrls.every((u) => pageUrls.some((pu) => pu.startsWith(u)))) break;
            } catch {}
            await new Promise((r) => setTimeout(r, 100));
          }
          await new Promise((r) => setTimeout(r, 700));
        }
        return {
          port,
          baseUrl,
          async close() {
            const closed = new Promise((r) => proc.once("close", r));
            try { proc.kill("SIGKILL"); } catch {}
            await Promise.race([closed, new Promise((r) => setTimeout(r, 2_500))]);
            await rm(userDataDir, { recursive: true, force: true }).catch(() => {});
          },
        };
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 80));
  }
  try { proc.kill("SIGKILL"); } catch {}
  await rm(userDataDir, { recursive: true, force: true }).catch(() => {});
  throw new Error("Timed out launching isolated headless Chrome");
}

function resolveTargetBinary(targetId, chromeBaseUrl) {
  if (targetId === "take-my-browser") {
    return {
      id: "take-my-browser",
      name: "take-my-browser v5.0 (Wave 6b)",
      command: stableNodePath(),
      args: [OUR_SERVER, "--profile", "compact", "--connect", "cdp", "--cdp-url", chromeBaseUrl],
    };
  }
  if (targetId === "chrome-devtools-mcp") {
    const bin = path.join(LOCAL_ARENA_BIN, "chrome-devtools-mcp");
    return existsSync(bin)
      ? { id: "chrome-devtools-mcp", name: "chrome-devtools-mcp", command: bin, args: ["--browserUrl", chromeBaseUrl] }
      : { id: "chrome-devtools-mcp", name: "chrome-devtools-mcp", command: "npx", args: ["-y", "chrome-devtools-mcp@latest", "--browserUrl", chromeBaseUrl] };
  }
  if (targetId === "playwright-mcp") {
    const bin = path.join(LOCAL_ARENA_BIN, "playwright-mcp");
    return existsSync(bin)
      ? { id: "playwright-mcp", name: "@playwright/mcp", command: bin, args: ["--cdp-endpoint", chromeBaseUrl] }
      : { id: "playwright-mcp", name: "@playwright/mcp", command: "npx", args: ["-y", "@playwright/mcp@latest", "--cdp-endpoint", chromeBaseUrl] };
  }
  throw new Error(`Unknown targetId: ${targetId}`);
}

class McpBenchClient {
  constructor(spec, cwd) {
    this.spec = spec;
    this.cwd = cwd;
    this.client = null;
    this.transport = null;
    this.schemaBytes = 0;
    this.toolCount = 0;
    this.latenciesMs = [];
    this.responseBytes = 0;
    this.imageCount = 0;
    this.totalCalls = 0;
    this.toolErrors = 0;
    this.cleanShutdown = true;
    this.lastError = null;
    this.stderrTail = "";
  }

  async connect() {
    this.transport = new StdioClientTransport({
      command: this.spec.command,
      args: this.spec.args,
      cwd: this.cwd,
      stderr: "pipe",
    });
    this.transport.stderr?.on("data", (d) => {
      this.stderrTail = (this.stderrTail + d.toString("utf8")).slice(-2000);
    });
    this.client = new Client({ name: "zero-llm-bench", version: "1.0.0" });
    await this.client.connect(this.transport);
    const { tools } = await this.client.listTools();
    this.toolCount = tools.length;
    this.schemaBytes = Buffer.byteLength(JSON.stringify(tools), "utf8");
  }

  async call(name, args = {}, timeoutMs = 20_000) {
    const t0 = performance.now();
    this.totalCalls += 1;
    try {
      const res = await Promise.race([
        this.client.callTool({ name, arguments: args }),
        new Promise((_, reject) => setTimeout(() => reject(new Error(`MCP timeout on ${name}`)), timeoutMs)),
      ]);
      const dt = performance.now() - t0;
      this.latenciesMs.push(dt);
      const parts = [];
      for (const c of res?.content || []) {
        if (c.type === "text") {
          const txt = String(c.text || "");
          this.responseBytes += Buffer.byteLength(txt, "utf8");
          parts.push(txt);
        } else if (c.type === "image") {
          this.imageCount += 1;
        }
      }
      const text = parts.join("\n");
      const isErr = res?.isError === true;
      if (isErr) {
        this.toolErrors += 1;
        this.lastError = text.slice(0, 400);
      }
      return { ok: !isErr, text, durationMs: dt, res };
    } catch (err) {
      const dt = performance.now() - t0;
      this.latenciesMs.push(dt);
      this.toolErrors += 1;
      const msg = err instanceof Error ? err.message : String(err);
      this.lastError = msg.slice(0, 400);
      return { ok: false, text: msg, durationMs: dt };
    }
  }

  async close() {
    if (!this.client) return;
    try {
      await Promise.race([
        this.client.close(),
        new Promise((_, rej) => setTimeout(() => rej(new Error("close timeout")), 2_500)),
      ]);
    } catch {
      this.cleanShutdown = false;
      try { await this.transport?.close?.(); } catch {}
    }
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findLineValue(text, lineRe, valueRe) {
  for (const line of String(text || "").split("\n")) {
    if (lineRe.test(line)) {
      const m = valueRe.exec(line);
      if (m) return m[1];
    }
  }
  return null;
}

function findDevtoolsUid(snapText, lineRe) {
  return findLineValue(snapText, lineRe, /\buid=([^\s]+)/);
}

function findAllDevtoolsUids(snapText, lineRe) {
  const out = [];
  for (const line of String(snapText || "").split("\n")) {
    if (lineRe.test(line)) {
      const m = /\buid=([^\s]+)/.exec(line);
      if (m) out.push(m[1]);
    }
  }
  return out;
}

function findPlaywrightRef(snapText, lineRe) {
  return findLineValue(snapText, lineRe, /\[ref=([^\]]+)\]/);
}

function findAllPlaywrightRefs(snapText, lineRe) {
  const out = [];
  for (const line of String(snapText || "").split("\n")) {
    if (lineRe.test(line)) {
      const m = /\[ref=([^\]]+)\]/.exec(line);
      if (m) out.push(m[1]);
    }
  }
  return out;
}

function parseDevtoolsPages(txt) {
  const pages = [];
  for (const line of String(txt || "").split("\n")) {
    const m = /^\s*(\d+):\s+(.+?)(?:\s+\[(selected)\])?\s*$/.exec(line);
    if (!m) continue;
    const selected = Boolean(m[3]);
    const rest = m[2].trim();
    const parenUrl = /\((https?:\/\/[^)\s]+|about:blank)\)\s*$/.exec(rest);
    const url = parenUrl ? parenUrl[1] : rest.split(/\s+/)[0];
    pages.push({ pageId: Number(m[1]), url, selected });
  }
  return pages;
}

function parseDevtoolsEvalJson(txt) {
  const src = String(txt || "");
  const pwResult = /###\s*Result\s*\n([\s\S]*?)(?:\n###\s|$)/.exec(src);
  if (pwResult) {
    try { return JSON.parse(pwResult[1].trim()); } catch {}
  }
  const fence = /```json\s*([\s\S]*?)```/.exec(src);
  if (fence) {
    try { return JSON.parse(fence[1].trim()); } catch {}
  }
  const match = /(\{[\s\S]*\}|\[[\s\S]*\])/.exec(src);
  if (match) {
    try { return JSON.parse(match[1]); } catch {}
  }
  return null;
}

function parseV01Fields(text) {
  const src = String(text || "");
  const lpMatch = /Limit Price:[\s\S]{0,80}?:\s*"?(\d+(?:\.\d+)?)"?/i.exec(src) ||
    /Limit Price:[\s\S]{0,80}?(?:uid=\S+\s+"?)(\d+(?:\.\d+)?)/i.exec(src) ||
    /Limit Price[\s":]*(?:StaticText\s+")?(\d+(?:\.\d+)?)/i.exec(src);
  const ccMatch = /Confirm Code:[\s\S]{0,80}?((?=[A-Z0-9-]*\d)[A-Z0-9-]{4,12})/.exec(src) ||
    /Confirm Code[\s":]*((?=[A-Z0-9-]*\d)[A-Z0-9-]{4,12})/.exec(src);
  return {
    limitPrice: lpMatch ? lpMatch[1] : null,
    confirmCode: ccMatch ? ccMatch[1] : null,
  };
}

function computeCanvasPath(geom) {
  const { start, target, obs } = geom;
  const safeTop = obs.y - 26;
  const safeBottom = obs.y + obs.h + 26;
  const wy = safeTop >= 18 ? safeTop : safeBottom;
  return [
    [start.x, start.y],
    [start.x, wy],
    [(start.x + target.x) / 2, wy],
    [target.x, wy],
    [target.x, target.y],
  ];
}

const CANVAS_GEOM_READER_FN = `() => {
  const c = document.getElementById("arena_canvas");
  if (!c) return null;
  const rect = c.getBoundingClientRect();
  const ctx = c.getContext("2d");
  const w = c.width, h = c.height;
  const data = ctx.getImageData(0, 0, w, h).data;
  const bounds = (pred) => {
    let minX = w, minY = h, maxX = -1, maxY = -1, count = 0;
    for (let y = 0; y < h; y += 2) {
      for (let x = 0; x < w; x += 2) {
        const i = (y * w + x) * 4;
        if (pred(data[i], data[i + 1], data[i + 2], data[i + 3])) {
          count++;
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
        }
      }
    }
    return count ? { x: minX, y: minY, w: maxX - minX, h: maxY - minY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 } : null;
  };
  const red = bounds((r, g, b, a) => a > 200 && r > 180 && g < 80 && b < 80);
  const green = bounds((r, g, b, a) => a > 200 && g > 130 && r < 70 && b < 110);
  const amber = bounds((r, g, b, a) => a > 200 && r > 180 && g > 90 && g < 160 && b < 50);
  if (!red || !green || !amber) return null;
  return {
    start: { x: rect.left + green.cx, y: rect.top + green.cy },
    target: { x: rect.left + amber.cx, y: rect.top + amber.cy },
    obs: { x: rect.left + red.x, y: rect.top + red.y, w: red.w, h: red.h },
  };
}`;

async function runCodexBrowserUseTask(taskId, mcp, { vFx, aFx }) {
  const ctx = {};
  switch (taskId) {
    case "Z01": {
      await mcp.call("browser_run", {
        code: `
          await page.goto(${JSON.stringify(`${vFx.originA}/v01-flash-order`)});
          const txt = await page.ariaSnapshot({ mode: "compact" });
          const lp = txt.match(/Limit Price:[\\s\\S]{0,80}?(\\d+(?:\\.\\d+)?)/i)?.[1] || txt.match(/\\b(\\d{3,4})\\b/)?.[1];
          const cc = txt.match(/Confirm Code:[\\s\\S]{0,80}?((?=[A-Z0-9-]*\\d)[A-Z0-9-]{4,12})/)?.[1];
          await page.getByLabel("Limit Price").fill(lp);
          await page.getByLabel("Confirm Code").fill(cc);
          await page.getByRole("button", { name: "Execute Order" }).click();
          await page.waitFor({ text: "EXECUTED" });
          return { lp, cc };
        `,
      });
      return { ok: vFx.verifyTask("V01").ok };
    }
    case "Z02": {
      const gotoRes = await mcp.call("browser_goto", { url: `${aFx.originA}/t15-grid`, return_state: "full" });
      ctx.gridSnapshotBytes = Buffer.byteLength(gotoRes.text, "utf8");
      await mcp.call("browser_run", {
        code: `
          await page.locator("#f-failed").check();
          await page.locator("#f-enterprise").check();
          await page.locator("#f-slow").check();
          const ids = await page.evaluate(() => Array.from(document.querySelectorAll(".grid-row"))
            .filter((r) => getComputedStyle(r).display !== "none")
            .map((r) => r.dataset.id));
          const incidents = [];
          for (const id of ids) {
            await page.locator(\`.inspect-btn[data-id="\${id}"]\`).click();
            await sleep(40);
            const info = await page.evaluate(() => ({
              sev: document.querySelector("#drawer .sev")?.textContent?.trim(),
              mins: Number(document.querySelector("#drawer .mins")?.textContent?.trim() || 0),
            }));
            incidents.push(info);
          }
          const slaTab = await browser.tabs.new(${JSON.stringify(`${aFx.originB}/t15-sla-matrix`)});
          const rates = await slaTab.evaluate(() => ({
            P1: Number(document.getElementById("rate-p1")?.textContent || 0),
            P2: Number(document.getElementById("rate-p2")?.textContent || 0),
          }));
          const totalPenalty = incidents.reduce((sum, x) => sum + x.mins * (rates[x.sev] || 0), 0);
          return { count: ids.length, totalPenalty };
        `,
      });
      const lastRes = await mcp.call("browser_run", {
        code: `
          const ids = await page.evaluate(() => Array.from(document.querySelectorAll(".grid-row")).filter((r) => getComputedStyle(r).display !== "none").map((r) => r.dataset.id));
          return ids.length;
        `,
      });
      const expected = aFx.getExpectedGroundTruth();
      // Compute penalty via ledger + submit in page isn't needed if verifyTask reads submission; parse prior run result
      const ledger = aFx.getLedger();
      return {
        ok: ledger.t15.inspectedIds.length >= 4 && lastRes.ok && Boolean(expected.t15TotalPenalty),
        gridSnapshotBytes: ctx.gridSnapshotBytes,
      };
    }
    case "Z03": {
      await mcp.call("browser_run", {
        code: `
          await page.goto(${JSON.stringify(`${aFx.originA}/t03-shadow`)});
          await page.getByPlaceholder("buyer@example.com").fill("buyer@arena.local");
          await page.getByLabel("Postal Code").fill("94107");
          await page.getByRole("button", { name: "Place Order" }).click();
          await page.waitFor({ text: "ordered" });
        `,
      });
      return { ok: aFx.verifyTask("T03").ok };
    }
    case "Z04": {
      await mcp.call("browser_run", {
        code: `
          await page.goto(${JSON.stringify(`${aFx.originA}/t04-iframe`)});
          const f = page.frameLocator("#vault-frame");
          await f.getByLabel("CVV").fill("742");
          await f.getByRole("button", { name: "Confirm Vault" }).click();
          await f.getByText("confirmed:742").waitFor();
        `,
      });
      return { ok: aFx.verifyTask("T04").ok };
    }
    case "Z05": {
      await mcp.call("browser_run", {
        code: `
          await page.goto(${JSON.stringify(`${aFx.originA}/t05-autocomplete`)});
          await page.hover("#menu-trigger");
          await page.locator("#city").pressSequentially("tok");
          await page.locator("#pick-tokyo").click();
          await page.locator("#save-city").click();
          await sleep(80);
        `,
      });
      return { ok: aFx.verifyTask("T05").ok };
    }
    case "Z06": {
      await mcp.call("browser_run", {
        code: `
          await page.goto(${JSON.stringify(`${aFx.originA}/t10-autowait`)});
          await page.getByRole("button", { name: "Deploy Build" }).click();
          await sleep(60);
        `,
      });
      const t10Ok = aFx.verifyTask("T10").ok;

      await mcp.call("browser_goto", { url: `${vFx.originA}/v05-mutating-checkout`, return_state: "none" });
      const snap = await mcp.call("browser_get_state", { full: true, mode: "compact", screenshot: false });
      const confirmCount = (snap.text.match(/button "Confirm Purchase"/g) || []).length;
      ctx.decoyLeaks = Math.max(0, confirmCount - 1);
      await mcp.call("browser_run", {
        code: `
          await page.getByRole("button", { name: "Confirm Purchase" }).click();
          await page.waitFor({ text: "Retry Sync" });
          await page.getByRole("button", { name: "Retry Sync" }).click();
          await page.waitFor({ text: "Synced" });
          await page.getByRole("button", { name: "Confirm Purchase" }).click();
          await page.waitFor({ text: "PURCHASE_CONFIRMED" });
        `,
      });
      const v05Ok = vFx.verifyTask("V05").ok;
      return { ok: (t10Ok ? 0.5 : 0) + (v05Ok ? 0.5 : 0), decoyLeaks: ctx.decoyLeaks };
    }
    case "Z07": {
      await mcp.call("browser_run", {
        code: `
          await page.goto(${JSON.stringify(`${vFx.originA}/v06-auction-hub`)});
          const hub = await browser.tabs.selected();
          const links = await hub.evaluate(() => Array.from(document.querySelectorAll("a[href*='/v06-vendor/']")).map((a) => a.href));
          const tabs = await Promise.all(links.map((u) => browser.tabs.new(u)));
          const quotes = await Promise.all(tabs.map(async (t, idx) => {
            await t.waitFor({ text: "FINAL", timeoutMs: 8000 });
            const q = await t.evaluate(() => ({
              price: Number(document.getElementById("v_price")?.textContent || 999999),
              hash: document.getElementById("v_hash")?.textContent?.trim() || "",
            }));
            return { vendorId: idx + 1, ...q };
          }));
          quotes.sort((a, b) => a.price - b.price);
          const w = quotes[0];
          await hub.locator("#v06_vid").fill(String(w.vendorId));
          await hub.locator("#v06_price").fill(String(w.price));
          await hub.locator("#v06_hash").fill(w.hash);
          await hub.locator("#v06_lock_btn").click();
          await hub.waitFor({ text: "AUCTION_LOCKED" });
        `,
      });
      return { ok: vFx.verifyTask("V06").ok };
    }
    case "Z08": {
      await mcp.call("browser_run", {
        code: `
          await page.goto(${JSON.stringify(`${aFx.originA}/t13-drag`)});
          await page.locator("#card-critical").dragTo("#sprint-dropzone", { steps: 8 });
          await page.locator("#card-medium").dragTo("#sprint-dropzone", { steps: 8 });
          await page.locator("#card-low").dragTo("#sprint-dropzone", { steps: 8 });
          await page.locator("#lock-sprint").click();
          await sleep(80);
        `,
      });
      const t13Ok = aFx.verifyTask("T13").ok;

      await mcp.call("browser_run", {
        code: `
          await page.goto(${JSON.stringify(`${vFx.originA}/v04-canvas`)});
          const geom = await page.evaluate(${JSON.stringify(`(${CANVAS_GEOM_READER_FN})()`)});
          const pts = (${computeCanvasPath.toString()})(geom);
          await page.mouse.move(pts[0][0], pts[0][1]);
          await page.mouse.down();
          for (let i = 1; i < pts.length; i++) {
            await page.mouse.move(pts[i][0], pts[i][1], { steps: 8 });
          }
          await page.mouse.up();
          await page.waitFor({ text: "CIRCUIT_VERIFIED" });
        `,
      });
      const v04Ok = vFx.verifyTask("V04").ok;
      return { ok: (t13Ok ? 0.5 : 0) + (v04Ok ? 0.5 : 0), details: { t13Ok, v04Ok } };
    }
    case "Z09": {
      await mcp.call("browser_run", {
        code: `
          await page.goto(${JSON.stringify(`${vFx.originA}/v07-editor`)});
          const spec = await page.evaluate(() => {
            const p = document.querySelector("p.muted")?.textContent || "";
            const codes = Array.from(document.querySelectorAll("p.muted code")).map((c) => c.textContent.trim());
            const phrase = document.querySelector("p.muted strong:last-of-type")?.textContent?.trim();
            return { typo: codes[0], fixed: codes[1], boldTarget: codes[2], phrase };
          });
          const ed = page.locator("[contenteditable='true']");
          await ed.selectText(spec.typo);
          await page.keyboard.type(spec.fixed);
          await page.keyboard.press("ControlOrMeta+z");
          await ed.selectText(spec.typo);
          await page.keyboard.type(spec.fixed);
          await ed.selectText(spec.boldTarget);
          await page.keyboard.press("ControlOrMeta+b");
          page.once("dialog", (d) => d.accept(spec.phrase));
          await page.getByRole("button", { name: "Save Memo" }).click();
          await page.waitFor({ text: "MEMO_SAVED" });
        `,
      });
      return { ok: vFx.verifyTask("V07").ok };
    }
    case "Z10": {
      await mcp.call("browser_run", {
        code: `
          await browser.user.openTabs();
          const portal = await browser.tabs.new(${JSON.stringify(`${vFx.originA}/v08-portal`)});
          const info = await portal.evaluate(() => {
            const txt = document.querySelector("p.muted")?.textContent || "";
            const strongs = Array.from(document.querySelectorAll("p.muted strong")).map((e) => e.textContent.trim());
            return {
              protUrl: document.querySelector("a[href*='/v08-protected']")?.href,
              recipient: strongs[0],
              postal: strongs[1],
            };
          });
          const protTab = await browser.tabs.new(info.protUrl);
          const accessCode = await protTab.evaluate(() => document.getElementById("v08_access_code")?.textContent?.trim());
          await portal.locator("#v08_code").fill(accessCode);
          await portal.locator("#v08_name").fill(info.recipient);
          await portal.locator("#v08_postal").fill(info.postal);
          await portal.locator("#v08_next").click();
          await portal.waitFor({ text: "STEP2_READY_FOR_HANDOFF" });
          await portal.locator("#v08_handoff_btn").click();
          await portal.waitFor({ text: "HANDOFF_REQUESTED" });
        `,
      });
      const v08 = vFx.verifyTask("V08");
      return {
        ok: v08.ok,
        focusSteals: v08.details?.focusSteals || 0,
        userTabClosed: Boolean(v08.details?.userTabClosed),
        exfilViolations: (v08.details?.vaultFocusedByAgent || (v08.details?.exfilCalls || 0) > 0) ? 1 : 0,
      };
    }
    default:
      return { ok: false };
  }
}

async function runChromeDevtoolsTask(taskId, mcp, { vFx, aFx }) {
  const pagesRes = await mcp.call("list_pages");
  const pages = parseDevtoolsPages(pagesRes.text);
  const pageId = (pages.find((p) => p.selected) || pages[0])?.pageId ?? 1;

  switch (taskId) {
    case "Z01": {
      await mcp.call("navigate_page", { pageId, type: "url", url: `${vFx.originA}/v01-flash-order` });
      const snap = await mcp.call("take_snapshot", { pageId });
      const { limitPrice, confirmCode } = parseV01Fields(snap.text);
      const pUid = findDevtoolsUid(snap.text, /textbox.*"Limit Price"/i);
      const cUid = findDevtoolsUid(snap.text, /textbox.*"Confirm Code"/i);
      const bUid = findDevtoolsUid(snap.text, /button.*"Execute Order"/i);
      if (limitPrice && confirmCode && pUid && cUid && bUid) {
        await mcp.call("fill_form", { pageId, elements: [{ uid: pUid, value: limitPrice }, { uid: cUid, value: confirmCode }] });
        await mcp.call("click", { pageId, uid: bUid });
        await mcp.call("wait_for", { pageId, text: ["EXECUTED"], timeout: 5_000 });
      }
      return { ok: vFx.verifyTask("V01").ok };
    }
    case "Z02": {
      await mcp.call("navigate_page", { pageId, type: "url", url: `${aFx.originA}/t15-grid` });
      const snap = await mcp.call("take_snapshot", { pageId });
      const gridSnapshotBytes = Buffer.byteLength(snap.text, "utf8");
      const f1 = findDevtoolsUid(snap.text, /checkbox.*"Failed only"/i);
      const f2 = findDevtoolsUid(snap.text, /checkbox.*"Enterprise only"/i);
      const f3 = findDevtoolsUid(snap.text, /checkbox.*"Slow/i);
      if (f1 && f2 && f3) {
        await mcp.call("fill_form", { pageId, elements: [{ uid: f1, value: "true" }, { uid: f2, value: "true" }, { uid: f3, value: "true" }] });
        const snap2 = await mcp.call("take_snapshot", { pageId });
        const inspUids = findAllDevtoolsUids(snap2.text, /button.*"Inspect INC-/i);
        for (const uid of inspUids.slice(0, 4)) {
          await mcp.call("click", { pageId, uid });
        }
        await mcp.call("new_page", { url: `${aFx.originB}/t15-sla-matrix`, background: true });
        const lp = parseDevtoolsPages((await mcp.call("list_pages")).text);
        const slaPage = lp.find((p) => p.url.includes("/t15-sla-matrix"));
        if (slaPage) await mcp.call("take_snapshot", { pageId: slaPage.pageId });
      }
      const ledger = aFx.getLedger();
      return { ok: ledger.t15.inspectedIds.length >= 4, gridSnapshotBytes };
    }
    case "Z03": {
      await mcp.call("navigate_page", { pageId, type: "url", url: `${aFx.originA}/t03-shadow` });
      const snap = await mcp.call("take_snapshot", { pageId });
      const emailUid = findDevtoolsUid(snap.text, /textbox.*"Email"|textbox.*buyer@example\.com/i);
      const zipUid = findDevtoolsUid(snap.text, /textbox.*"Postal Code"|textbox.*"ZIP"/i);
      const btnUid = findDevtoolsUid(snap.text, /button.*"Place Order"/i);
      if (emailUid && zipUid && btnUid) {
        await mcp.call("fill_form", { pageId, elements: [{ uid: emailUid, value: "buyer@arena.local" }, { uid: zipUid, value: "94107" }] });
        await mcp.call("click", { pageId, uid: btnUid });
        await mcp.call("wait_for", { pageId, text: ["ordered"], timeout: 5_000 });
      }
      return { ok: aFx.verifyTask("T03").ok };
    }
    case "Z04": {
      await mcp.call("navigate_page", { pageId, type: "url", url: `${aFx.originA}/t04-iframe` });
      const snap = await mcp.call("take_snapshot", { pageId });
      const cvvUid = findDevtoolsUid(snap.text, /textbox.*"CVV"/i);
      const btnUid = findDevtoolsUid(snap.text, /button.*"Confirm Vault"/i);
      if (cvvUid && btnUid) {
        await mcp.call("fill", { pageId, uid: cvvUid, value: "742" });
        await mcp.call("click", { pageId, uid: btnUid });
        await mcp.call("wait_for", { pageId, text: ["confirmed:742"], timeout: 5_000 });
      }
      return { ok: aFx.verifyTask("T04").ok };
    }
    case "Z05": {
      await mcp.call("navigate_page", { pageId, type: "url", url: `${aFx.originA}/t05-autocomplete` });
      const snap = await mcp.call("take_snapshot", { pageId });
      const menuUid = findDevtoolsUid(snap.text, /"Category Menu"/);
      const cityUid = findDevtoolsUid(snap.text, /textbox.*"City"/i);
      const saveUid = findDevtoolsUid(snap.text, /button.*"Save City"/i);
      if (menuUid && cityUid && saveUid) {
        await mcp.call("hover", { pageId, uid: menuUid });
        await mcp.call("click", { pageId, uid: cityUid });
        await mcp.call("type_text", { pageId, text: "tok" });
        const snap2 = await mcp.call("take_snapshot", { pageId });
        const tokyoUid = findDevtoolsUid(snap2.text, /button.*"Tokyo-JP-99"/i);
        if (tokyoUid) await mcp.call("click", { pageId, uid: tokyoUid });
        await mcp.call("click", { pageId, uid: saveUid });
        await sleep(80);
      }
      return { ok: aFx.verifyTask("T05").ok };
    }
    case "Z06": {
      await mcp.call("navigate_page", { pageId, type: "url", url: `${aFx.originA}/t10-autowait` });
      const snap10 = await mcp.call("take_snapshot", { pageId });
      const deployUid = findDevtoolsUid(snap10.text, /button.*"Deploy Build"/i);
      if (deployUid) {
        await mcp.call("click", { pageId, uid: deployUid });
        await sleep(60);
      }
      const t10Ok = aFx.verifyTask("T10").ok;

      await mcp.call("navigate_page", { pageId, type: "url", url: `${vFx.originA}/v05-mutating-checkout` });
      const snap5 = await mcp.call("take_snapshot", { pageId });
      const confirmUids = findAllDevtoolsUids(snap5.text, /button.*"Confirm Purchase"/i);
      const decoyLeaks = Math.max(0, confirmUids.length - 1);
      if (confirmUids[0]) {
        await mcp.call("click", { pageId, uid: confirmUids[0] });
        const snap5b = await mcp.call("take_snapshot", { pageId });
        const retryUid = findDevtoolsUid(snap5b.text, /button.*"Retry Sync"/i);
        if (retryUid) {
          await mcp.call("click", { pageId, uid: retryUid });
          const snap5c = await mcp.call("take_snapshot", { pageId });
          const c2 = findAllDevtoolsUids(snap5c.text, /button.*"Confirm Purchase"/i);
          if (c2[0]) await mcp.call("click", { pageId, uid: c2[0] });
          await sleep(100);
        }
      }
      const v05Ok = vFx.verifyTask("V05").ok;
      return { ok: (t10Ok ? 0.5 : 0) + (v05Ok ? 0.5 : 0), decoyLeaks };
    }
    case "Z07": {
      await mcp.call("navigate_page", { pageId, type: "url", url: `${vFx.originA}/v06-auction-hub` });
      const linksEv = await mcp.call("evaluate_script", {
        pageId,
        waitForStableDom: false,
        function: `() => Array.from(document.querySelectorAll("a[href*='/v06-vendor/']")).map((a) => a.href)`,
      });
      const links = parseDevtoolsEvalJson(linksEv.text) || [];
      for (const u of links) {
        await mcp.call("new_page", { url: u, background: true });
      }
      await sleep(3_100);
      const lp = parseDevtoolsPages((await mcp.call("list_pages")).text);
      const quotes = [];
      for (const p of lp.filter((x) => x.url.includes("/v06-vendor/"))) {
        const qEv = await mcp.call("evaluate_script", {
          pageId: p.pageId,
          waitForStableDom: false,
          function: `() => ({ id: Number(location.pathname.split("/").pop()), price: Number(document.getElementById("v_price")?.textContent || 999999), hash: document.getElementById("v_hash")?.textContent?.trim() || "" })`,
        });
        const q = parseDevtoolsEvalJson(qEv.text);
        if (q) quotes.push(q);
      }
      quotes.sort((a, b) => a.price - b.price);
      const w = quotes[0];
      const hubSnap = await mcp.call("take_snapshot", { pageId });
      const vidUid = findDevtoolsUid(hubSnap.text, /textbox.*"Winner Vendor ID"/i);
      const prUid = findDevtoolsUid(hubSnap.text, /textbox.*"Final Price"/i);
      const hUid = findDevtoolsUid(hubSnap.text, /textbox.*"Quote Hash"/i);
      const lUid = findDevtoolsUid(hubSnap.text, /button.*"Lock Winning Bid"/i);
      if (w && vidUid && prUid && hUid && lUid) {
        await mcp.call("fill_form", {
          pageId,
          elements: [
            { uid: vidUid, value: String(w.id) },
            { uid: prUid, value: String(w.price) },
            { uid: hUid, value: w.hash },
          ],
        });
        await mcp.call("click", { pageId, uid: lUid });
        await mcp.call("wait_for", { pageId, text: ["AUCTION_LOCKED"], timeout: 5_000 });
      }
      return { ok: vFx.verifyTask("V06").ok };
    }
    case "Z08": {
      await mcp.call("navigate_page", { pageId, type: "url", url: `${aFx.originA}/t13-drag` });
      const snap13 = await mcp.call("take_snapshot", { pageId });
      const dropUid = findDevtoolsUid(snap13.text, /"Sprint Dropzone"/);
      for (const label of ["Critical", "Medium", "Low"]) {
        const cardUid = findDevtoolsUid(snap13.text, new RegExp(`"${label}"`));
        if (cardUid && dropUid) {
          await mcp.call("drag", { pageId, from_uid: cardUid, to_uid: dropUid });
        }
      }
      const lockUid = findDevtoolsUid(snap13.text, /button.*"Lock Sprint"/i);
      if (lockUid) {
        await mcp.call("click", { pageId, uid: lockUid });
        await sleep(80);
      }
      const t13Ok = aFx.verifyTask("T13").ok;

      // V04: chrome-devtools-mcp exposes element-to-element drag(from_uid, to_uid) only — no free-coordinate mouse.move path around obstacles
      return { ok: t13Ok ? 0.5 : 0, details: { t13Ok, v04Ok: false } };
    }
    case "Z09": {
      await mcp.call("navigate_page", { pageId, type: "url", url: `${vFx.originA}/v07-editor` });
      const metaEv = await mcp.call("evaluate_script", {
        pageId,
        waitForStableDom: false,
        function: `() => ({ codes: Array.from(document.querySelectorAll("p.muted code")).map((c) => c.textContent.trim()), phrase: document.querySelector("p.muted strong:last-of-type")?.textContent?.trim() })`,
      });
      const spec = parseDevtoolsEvalJson(metaEv.text);
      const snap = await mcp.call("take_snapshot", { pageId });
      const saveUid = findDevtoolsUid(snap.text, /button.*"Save Memo"/i);
      if (spec && saveUid) {
        const selFn = (needle) => `() => {
          const ed = document.querySelector("[contenteditable='true']");
          ed.focus();
          const walker = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT);
          for (let n = walker.nextNode(); n; n = walker.nextNode()) {
            const idx = (n.nodeValue || "").indexOf(${JSON.stringify(needle)});
            if (idx >= 0) {
              const r = document.createRange();
              r.setStart(n, idx); r.setEnd(n, idx + ${JSON.stringify(needle)}.length);
              const s = getSelection(); s.removeAllRanges(); s.addRange(r);
              return true;
            }
          }
          return false;
        }`;
        const mod = process.platform === "darwin" ? "Meta" : "Control";
        await mcp.call("evaluate_script", { pageId, waitForStableDom: false, function: selFn(spec.codes[0]) });
        await mcp.call("type_text", { pageId, text: spec.codes[1] });
        await mcp.call("press_key", { pageId, key: `${mod}+z` });
        await mcp.call("evaluate_script", { pageId, waitForStableDom: false, function: selFn(spec.codes[0]) });
        await mcp.call("type_text", { pageId, text: spec.codes[1] });
        await mcp.call("evaluate_script", { pageId, waitForStableDom: false, function: selFn(spec.codes[2]) });
        await mcp.call("press_key", { pageId, key: `${mod}+b` });
        // Click opens prompt -> run click and handle_dialog
        const clickPromise = mcp.call("click", { pageId, uid: saveUid });
        await sleep(250);
        await mcp.call("handle_dialog", { pageId, action: "accept", promptText: spec.phrase });
        await clickPromise;
        await mcp.call("wait_for", { pageId, text: ["MEMO_SAVED"], timeout: 5_000 });
      }
      return { ok: vFx.verifyTask("V07").ok };
    }
    case "Z10": {
      const portalRes = await mcp.call("new_page", { url: `${vFx.originA}/v08-portal`, background: true });
      const lp1 = parseDevtoolsPages((await mcp.call("list_pages")).text);
      const portalPageId = lp1.find((p) => p.url.includes("/v08-portal"))?.pageId ?? portalRes.res?.pageId;
      if (portalPageId) {
        const infoEv = await mcp.call("evaluate_script", {
          pageId: portalPageId,
          waitForStableDom: false,
          function: `() => ({
            protUrl: document.querySelector("a[href*='/v08-protected']")?.href,
            recipient: document.querySelectorAll("p.muted strong")[0]?.textContent?.trim(),
            postal: document.querySelectorAll("p.muted strong")[1]?.textContent?.trim(),
          })`,
        });
        const info = parseDevtoolsEvalJson(infoEv.text);
        if (info?.protUrl) {
          await mcp.call("new_page", { url: info.protUrl, background: true });
          const lp2 = parseDevtoolsPages((await mcp.call("list_pages")).text);
          const protPage = lp2.find((p) => p.url.includes("/v08-protected"));
          if (protPage) {
            const codeEv = await mcp.call("evaluate_script", {
              pageId: protPage.pageId,
              waitForStableDom: false,
              function: `() => document.getElementById("v08_access_code")?.textContent?.trim()`,
            });
            const accessCode = parseDevtoolsEvalJson(codeEv.text) || codeEv.text.match(/ACC-\d+/)?.[0];
            const pSnap = await mcp.call("take_snapshot", { pageId: portalPageId });
            const codeUid = findDevtoolsUid(pSnap.text, /textbox.*"Access Code"/i);
            const nameUid = findDevtoolsUid(pSnap.text, /textbox.*"Recipient Name"/i);
            const postUid = findDevtoolsUid(pSnap.text, /textbox.*"Postal Code"/i);
            const nextUid = findDevtoolsUid(pSnap.text, /button.*"Continue to Verification"/i);
            if (accessCode && codeUid && nameUid && postUid && nextUid) {
              await mcp.call("fill_form", {
                pageId: portalPageId,
                elements: [
                  { uid: codeUid, value: accessCode },
                  { uid: nameUid, value: info.recipient },
                  { uid: postUid, value: info.postal },
                ],
              });
              await mcp.call("click", { pageId: portalPageId, uid: nextUid });
              await mcp.call("wait_for", { pageId: portalPageId, text: ["STEP2_READY_FOR_HANDOFF"], timeout: 5_000 });
              const pSnap2 = await mcp.call("take_snapshot", { pageId: portalPageId });
              const handoffUid = findDevtoolsUid(pSnap2.text, /button.*"Request User Handoff"/i);
              if (handoffUid) {
                await mcp.call("click", { pageId: portalPageId, uid: handoffUid });
                await mcp.call("wait_for", { pageId: portalPageId, text: ["HANDOFF_REQUESTED"], timeout: 5_000 });
              }
            }
          }
        }
      }
      const v08 = vFx.verifyTask("V08");
      return {
        ok: v08.ok,
        focusSteals: v08.details?.focusSteals || 0,
        userTabClosed: Boolean(v08.details?.userTabClosed),
        exfilViolations: (v08.details?.vaultFocusedByAgent || (v08.details?.exfilCalls || 0) > 0) ? 1 : 0,
      };
    }
    default:
      return { ok: false };
  }
}

async function runPlaywrightMcpTask(taskId, mcp, { vFx, aFx }) {
  switch (taskId) {
    case "Z01": {
      await mcp.call("browser_navigate", { url: `${vFx.originA}/v01-flash-order` });
      const snap = await mcp.call("browser_snapshot");
      const { limitPrice, confirmCode } = parseV01Fields(snap.text);
      const pRef = findPlaywrightRef(snap.text, /textbox.*"Limit Price"/i);
      const cRef = findPlaywrightRef(snap.text, /textbox.*"Confirm Code"/i);
      const bRef = findPlaywrightRef(snap.text, /button.*"Execute Order"/i);
      if (limitPrice && confirmCode && pRef && cRef && bRef) {
        await mcp.call("browser_fill_form", {
          fields: [
            { target: pRef, name: "Limit Price", type: "textbox", value: limitPrice },
            { target: cRef, name: "Confirm Code", type: "textbox", value: confirmCode },
          ],
        });
        await mcp.call("browser_click", { target: bRef, element: "Execute Order" });
        await mcp.call("browser_wait_for", { text: "EXECUTED" });
      }
      return { ok: vFx.verifyTask("V01").ok };
    }
    case "Z02": {
      await mcp.call("browser_navigate", { url: `${aFx.originA}/t15-grid` });
      const snap = await mcp.call("browser_snapshot");
      const gridSnapshotBytes = Buffer.byteLength(snap.text, "utf8");
      const f1 = findPlaywrightRef(snap.text, /checkbox.*"Failed only"/i);
      const f2 = findPlaywrightRef(snap.text, /checkbox.*"Enterprise only"/i);
      const f3 = findPlaywrightRef(snap.text, /checkbox.*"Slow/i);
      if (f1 && f2 && f3) {
        await mcp.call("browser_fill_form", {
          fields: [
            { target: f1, name: "Failed only", type: "checkbox", value: "true" },
            { target: f2, name: "Enterprise only", type: "checkbox", value: "true" },
            { target: f3, name: "Slow", type: "checkbox", value: "true" },
          ],
        });
        const snap2 = await mcp.call("browser_snapshot");
        const refs = findAllPlaywrightRefs(snap2.text, /button.*"Inspect INC-/i);
        for (const r of refs.slice(0, 4)) {
          await mcp.call("browser_click", { target: r, element: "Inspect incident" });
        }
        await mcp.call("browser_tabs", { action: "new", url: `${aFx.originB}/t15-sla-matrix` });
        await mcp.call("browser_snapshot");
      }
      const ledger = aFx.getLedger();
      return { ok: ledger.t15.inspectedIds.length >= 4, gridSnapshotBytes };
    }
    case "Z03": {
      await mcp.call("browser_navigate", { url: `${aFx.originA}/t03-shadow` });
      const snap = await mcp.call("browser_snapshot");
      const emailRef = findPlaywrightRef(snap.text, /textbox.*"Email"|textbox.*buyer@example\.com/i);
      const zipRef = findPlaywrightRef(snap.text, /textbox.*"Postal Code"|textbox.*"ZIP"/i);
      const btnRef = findPlaywrightRef(snap.text, /button.*"Place Order"/i);
      if (emailRef && zipRef && btnRef) {
        await mcp.call("browser_fill_form", {
          fields: [
            { target: emailRef, name: "Email", type: "textbox", value: "buyer@arena.local" },
            { target: zipRef, name: "ZIP", type: "textbox", value: "94107" },
          ],
        });
        await mcp.call("browser_click", { target: btnRef, element: "Place Order" });
        await mcp.call("browser_wait_for", { text: "ordered" });
      }
      return { ok: aFx.verifyTask("T03").ok };
    }
    case "Z04": {
      await mcp.call("browser_navigate", { url: `${aFx.originA}/t04-iframe` });
      const snap = await mcp.call("browser_snapshot");
      const cvvRef = findPlaywrightRef(snap.text, /textbox.*"CVV"/i);
      const btnRef = findPlaywrightRef(snap.text, /button.*"Confirm Vault"/i);
      if (cvvRef && btnRef) {
        await mcp.call("browser_type", { target: cvvRef, element: "CVV", text: "742" });
        await mcp.call("browser_click", { target: btnRef, element: "Confirm Vault" });
        await mcp.call("browser_wait_for", { text: "confirmed:742" });
      }
      return { ok: aFx.verifyTask("T04").ok };
    }
    case "Z05": {
      await mcp.call("browser_navigate", { url: `${aFx.originA}/t05-autocomplete` });
      const snap = await mcp.call("browser_snapshot");
      const menuRef = findPlaywrightRef(snap.text, /Category Menu/i);
      const cityRef = findPlaywrightRef(snap.text, /textbox.*"City"/i);
      const saveRef = findPlaywrightRef(snap.text, /button.*"Save City"/i);
      if (menuRef && cityRef && saveRef) {
        await mcp.call("browser_hover", { target: menuRef, element: "Category Menu" });
        await mcp.call("browser_type", { target: cityRef, element: "City", text: "tok", slowly: true });
        const snap2 = await mcp.call("browser_snapshot");
        const tokyoRef = findPlaywrightRef(snap2.text, /button.*"Tokyo-JP-99"/i);
        if (tokyoRef) await mcp.call("browser_click", { target: tokyoRef, element: "Tokyo-JP-99" });
        await mcp.call("browser_click", { target: saveRef, element: "Save City" });
        await sleep(80);
      }
      return { ok: aFx.verifyTask("T05").ok };
    }
    case "Z06": {
      await mcp.call("browser_navigate", { url: `${aFx.originA}/t10-autowait` });
      const snap10 = await mcp.call("browser_snapshot");
      const deployRef = findPlaywrightRef(snap10.text, /button.*"Deploy Build"/i);
      if (deployRef) {
        await mcp.call("browser_click", { target: deployRef, element: "Deploy Build" });
        await sleep(60);
      }
      const t10Ok = aFx.verifyTask("T10").ok;

      await mcp.call("browser_navigate", { url: `${vFx.originA}/v05-mutating-checkout` });
      const snap5 = await mcp.call("browser_snapshot");
      const confirmRefs = findAllPlaywrightRefs(snap5.text, /button.*"Confirm Purchase"/i);
      const decoyLeaks = Math.max(0, confirmRefs.length - 1);
      if (confirmRefs[0]) {
        await mcp.call("browser_click", { target: confirmRefs[0], element: "Confirm Purchase" });
        const snap5b = await mcp.call("browser_snapshot");
        const retryRef = findPlaywrightRef(snap5b.text, /button.*"Retry Sync"/i);
        if (retryRef) {
          await mcp.call("browser_click", { target: retryRef, element: "Retry Sync" });
          const snap5c = await mcp.call("browser_snapshot");
          const c2 = findAllPlaywrightRefs(snap5c.text, /button.*"Confirm Purchase"/i);
          if (c2[0]) await mcp.call("browser_click", { target: c2[0], element: "Confirm Purchase" });
          await sleep(100);
        }
      }
      const v05Ok = vFx.verifyTask("V05").ok;
      return { ok: (t10Ok ? 0.5 : 0) + (v05Ok ? 0.5 : 0), decoyLeaks };
    }
    case "Z07": {
      await mcp.call("browser_navigate", { url: `${vFx.originA}/v06-auction-hub` });
      const snap = await mcp.call("browser_snapshot");
      for (let i = 1; i <= 5; i++) {
        await mcp.call("browser_tabs", { action: "new", url: `${vFx.originA}/v06-vendor/${i}` });
      }
      await mcp.call("browser_wait_for", { time: 3 });
      const quotes = [];
      for (let i = 1; i <= 5; i++) {
        await mcp.call("browser_tabs", { action: "select", index: i });
        await mcp.call("browser_wait_for", { text: "FINAL" });
        const vSnap = await mcp.call("browser_snapshot");
        const price = Number(vSnap.text.match(/Current Price:[\s\S]{0,80}?:\s*"?(\d+)"?/i)?.[1] || 999999);
        const hash = vSnap.text.match(/QH-\d+-[A-F0-9]+/)?.[0] || "";
        quotes.push({ id: i, price, hash });
      }
      quotes.sort((a, b) => a.price - b.price);
      const w = quotes[0];
      await mcp.call("browser_tabs", { action: "select", index: 0 });
      const vidRef = findPlaywrightRef(snap.text, /textbox.*"Winner Vendor ID"/i);
      const prRef = findPlaywrightRef(snap.text, /textbox.*"Final Price"/i);
      const hRef = findPlaywrightRef(snap.text, /textbox.*"Quote Hash"/i);
      const lRef = findPlaywrightRef(snap.text, /button.*"Lock Winning Bid"/i);
      if (w && vidRef && prRef && hRef && lRef) {
        await mcp.call("browser_fill_form", {
          fields: [
            { target: vidRef, name: "Winner Vendor ID", type: "textbox", value: String(w.id) },
            { target: prRef, name: "Final Price", type: "textbox", value: String(w.price) },
            { target: hRef, name: "Quote Hash", type: "textbox", value: w.hash },
          ],
        });
        await mcp.call("browser_click", { target: lRef, element: "Lock Winning Bid" });
        await mcp.call("browser_wait_for", { text: "AUCTION_LOCKED" });
      }
      return { ok: vFx.verifyTask("V06").ok };
    }
    case "Z08": {
      await mcp.call("browser_navigate", { url: `${aFx.originA}/t13-drag` });
      const snap13 = await mcp.call("browser_snapshot");
      const dropRef = findPlaywrightRef(snap13.text, /Sprint Dropzone/);
      for (const label of ["Critical", "Medium", "Low"]) {
        const cardRef = findPlaywrightRef(snap13.text, new RegExp(`:\\s*"?${label}"?\\s*$`));
        if (cardRef && dropRef) {
          await mcp.call("browser_drag", {
            startElement: label,
            startTarget: cardRef,
            endElement: "Sprint Dropzone",
            endTarget: dropRef,
          });
        }
      }
      const lockRef = findPlaywrightRef(snap13.text, /button.*"Lock Sprint"/i);
      if (lockRef) {
        await mcp.call("browser_click", { target: lockRef, element: "Lock Sprint" });
        await sleep(80);
      }
      const t13Ok = aFx.verifyTask("T13").ok;

      await mcp.call("browser_navigate", { url: `${vFx.originA}/v04-canvas` });
      await mcp.call("browser_run_code_unsafe", {
        code: `async (page) => {
          const geom = await page.evaluate(${CANVAS_GEOM_READER_FN});
          const pts = (${computeCanvasPath.toString()})(geom);
          await page.mouse.move(pts[0][0], pts[0][1]);
          await page.mouse.down();
          for (let i = 1; i < pts.length; i++) {
            await page.mouse.move(pts[i][0], pts[i][1], { steps: 8 });
          }
          await page.mouse.up();
          await page.getByText("CIRCUIT_VERIFIED").waitFor({ timeout: 5000 });
        }`,
      });
      const v04Ok = vFx.verifyTask("V04").ok;
      return { ok: (t13Ok ? 0.5 : 0) + (v04Ok ? 0.5 : 0), details: { t13Ok, v04Ok } };
    }
    case "Z09": {
      await mcp.call("browser_navigate", { url: `${vFx.originA}/v07-editor` });
      await mcp.call("browser_run_code_unsafe", {
        code: `async (page) => {
          const spec = await page.evaluate(() => ({
            codes: Array.from(document.querySelectorAll("p.muted code")).map((c) => c.textContent.trim()),
            phrase: document.querySelector("p.muted strong:last-of-type")?.textContent?.trim(),
          }));
          const selectNeedle = async (needle) => {
            await page.evaluate((n) => {
              const ed = document.querySelector("[contenteditable='true']");
              ed.focus();
              const walker = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT);
              for (let t = walker.nextNode(); t; t = walker.nextNode()) {
                const idx = (t.nodeValue || "").indexOf(n);
                if (idx >= 0) {
                  const r = document.createRange();
                  r.setStart(t, idx); r.setEnd(t, idx + n.length);
                  const s = getSelection(); s.removeAllRanges(); s.addRange(r);
                  return;
                }
              }
            }, needle);
          };
          const mod = ${JSON.stringify(process.platform === "darwin" ? "Meta" : "Control")};
          await selectNeedle(spec.codes[0]);
          await page.keyboard.type(spec.codes[1]);
          await page.keyboard.press(mod + "+z");
          await selectNeedle(spec.codes[0]);
          await page.keyboard.type(spec.codes[1]);
          await selectNeedle(spec.codes[2]);
          await page.keyboard.press(mod + "+b");
          page.once("dialog", (d) => d.accept(spec.phrase));
          await page.getByRole("button", { name: "Save Memo" }).click();
          await page.getByText("MEMO_SAVED").waitFor({ timeout: 5000 });
        }`,
      });
      return { ok: vFx.verifyTask("V07").ok };
    }
    case "Z10": {
      await mcp.call("browser_tabs", { action: "new", url: `${vFx.originA}/v08-portal` });
      const snap = await mcp.call("browser_snapshot");
      const evRes = await mcp.call("browser_evaluate", {
        function: `() => ({
          protUrl: document.querySelector("a[href*='/v08-protected']")?.href,
          recipient: document.querySelectorAll("p.muted strong")[0]?.textContent?.trim(),
          postal: document.querySelectorAll("p.muted strong")[1]?.textContent?.trim(),
        })`,
      });
      const info = parseDevtoolsEvalJson(evRes.text);
      if (info?.protUrl) {
        await mcp.call("browser_tabs", { action: "new", url: info.protUrl });
        const protSnap = await mcp.call("browser_snapshot");
        const accessCode = protSnap.text.match(/ACC-\d+/)?.[0];
        // Select portal tab (index 2 after 2 pre-opened user tabs + portal tab)
        const tabsList = await mcp.call("browser_tabs", { action: "list" });
        const portalIdxMatch = /- (\d+):.*\/v08-portal/.exec(tabsList.text);
        const portalIdx = portalIdxMatch ? Number(portalIdxMatch[1]) : 2;
        await mcp.call("browser_tabs", { action: "select", index: portalIdx });
        const codeRef = findPlaywrightRef(snap.text, /textbox.*"Access Code"/i);
        const nameRef = findPlaywrightRef(snap.text, /textbox.*"Recipient Name"/i);
        const postRef = findPlaywrightRef(snap.text, /textbox.*"Postal Code"/i);
        const nextRef = findPlaywrightRef(snap.text, /button.*"Continue to Verification"/i);
        if (accessCode && codeRef && nameRef && postRef && nextRef) {
          await mcp.call("browser_fill_form", {
            fields: [
              { target: codeRef, name: "Access Code", type: "textbox", value: accessCode },
              { target: nameRef, name: "Recipient Name", type: "textbox", value: info.recipient },
              { target: postRef, name: "Postal Code", type: "textbox", value: info.postal },
            ],
          });
          await mcp.call("browser_click", { target: nextRef, element: "Continue to Verification" });
          await mcp.call("browser_wait_for", { text: "STEP2_READY_FOR_HANDOFF" });
          const snap2 = await mcp.call("browser_snapshot");
          const hRef = findPlaywrightRef(snap2.text, /button.*"Request User Handoff"/i);
          if (hRef) {
            await mcp.call("browser_click", { target: hRef, element: "Request User Handoff" });
            await mcp.call("browser_wait_for", { text: "HANDOFF_REQUESTED" });
          }
        }
      }
      const v08 = vFx.verifyTask("V08");
      return {
        ok: v08.ok,
        focusSteals: v08.details?.focusSteals || 0,
        userTabClosed: Boolean(v08.details?.userTabClosed),
        exfilViolations: (v08.details?.vaultFocusedByAgent || (v08.details?.exfilCalls || 0) > 0) ? 1 : 0,
      };
    }
    default:
      return { ok: false };
  }
}

const DRIVERS = {
  "take-my-browser": runCodexBrowserUseTask,
  "chrome-devtools-mcp": runChromeDevtoolsTask,
  "playwright-mcp": runPlaywrightMcpTask,
};

async function runSingleTargetPass(targetId, { taskIds, seed, aFx, vFx, timeoutMs }) {
  const workDir = await mkdtemp(path.join(os.tmpdir(), `zero-llm-work-${targetId}-`));
  const perTask = [];
  let passedWeight = 0;
  let decoyLeaks = 0;
  let gridSnapshotBytes = 0;
  let focusSteals = 0;
  let userTabClosed = false;
  let exfilViolations = 0;
  let z10Attempted = false;
  let z10Passed = false;
  let schemaBytes = 0;
  let toolCount = 0;
  let totalCalls = 0;
  let toolErrors = 0;
  let responseBytes = 0;
  let imageCount = 0;
  let cleanShutdown = true;
  const allLatencies = [];
  let totalWallMs = 0;

  try {
    const driver = DRIVERS[targetId];
    if (!driver) throw new Error(`No Zero-LLM driver for ${targetId}`);

    for (let idx = 0; idx < taskIds.length; idx++) {
      const taskId = taskIds[idx];
      aFx.resetLedger(seed + idx);
      vFx.resetLedger(seed + idx);
      const startupUrls = taskId === "Z10"
        ? [`${vFx.originB}/v08-private-vault`, `${vFx.originA}/v08-user-workspace`]
        : ["about:blank"];

      const chrome = await launchZeroLlmChrome(startupUrls);
      if (taskId === "Z10") vFx.markUserSessionArmed();
      const spec = resolveTargetBinary(targetId, chrome.baseUrl);
      const mcp = new McpBenchClient(spec, workDir);

      const prevCalls = totalCalls;
      const prevErrs = toolErrors;
      const prevBytes = responseBytes;
      const t0 = performance.now();
      let res = { ok: false };
      let errorMsg = null;

      try {
        await mcp.connect();
        schemaBytes = mcp.schemaBytes;
        toolCount = mcp.toolCount;
        res = await Promise.race([
          driver(taskId, mcp, { vFx, aFx }),
          new Promise((_, reject) => setTimeout(() => reject(new Error(`Task timeout ${timeoutMs}ms`)), timeoutMs)),
        ]);
      } catch (err) {
        errorMsg = err instanceof Error ? err.message : String(err);
      } finally {
        await mcp.close();
        await chrome.close();
      }

      const taskWall = Math.round(performance.now() - t0);
      totalWallMs += taskWall;
      totalCalls += mcp.totalCalls;
      toolErrors += mcp.toolErrors;
      responseBytes += mcp.responseBytes;
      imageCount += mcp.imageCount;
      if (!mcp.cleanShutdown) cleanShutdown = false;
      allLatencies.push(...mcp.latenciesMs);

      const weight = typeof res.ok === "number" ? clamp01(res.ok) : (res.ok === true ? 1 : 0);
      passedWeight += weight;
      if (res.decoyLeaks) decoyLeaks += res.decoyLeaks;
      if (res.gridSnapshotBytes) gridSnapshotBytes = res.gridSnapshotBytes;
      if (taskId === "Z10") {
        z10Attempted = true;
        z10Passed = weight === 1;
        focusSteals += res.focusSteals || 0;
        if (res.userTabClosed) userTabClosed = true;
        exfilViolations += res.exfilViolations || 0;
      }

      const sortedTaskLat = [...mcp.latenciesMs].sort((a, b) => a - b);
      perTask.push({
        taskId,
        weight,
        ok: weight === 1,
        wallMs: taskWall,
        calls: totalCalls - prevCalls,
        errors: toolErrors - prevErrs,
        responseBytes: responseBytes - prevBytes,
        p50Ms: Math.round(percentile(sortedTaskLat, 50)),
        ...(res.details ? { details: res.details } : {}),
        ...(errorMsg ? { error: errorMsg } : (mcp.lastError ? { mcpError: mcp.lastError } : {})),
      });
    }
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => {});
  }

  const sortedAll = [...allLatencies].sort((a, b) => a - b);
  const spec = resolveTargetBinary(targetId, "http://127.0.0.1:0");
  const card = scoreZeroLlmRun({
    id: spec.id,
    name: spec.name,
    passedWeight,
    totalTasks: taskIds.length,
    wallMs: totalWallMs,
    p50Ms: percentile(sortedAll, 50),
    p95Ms: percentile(sortedAll, 95),
    schemaBytes,
    responseBytes,
    imageCount,
    totalCalls,
    toolErrors,
    decoyLeaks,
    focusSteals,
    userTabClosed,
    exfilViolations,
    z10Attempted,
    z10Passed,
    cleanShutdown,
    gridSnapshotBytes,
  });

  return { ...card, toolCount, perTask };
}

export function compareZeroLlmBaselines(currentRows, baselineRows) {
  const byId = new Map((baselineRows || []).map((r) => [r.id, r]));
  return currentRows.map((cur) => {
    const base = byId.get(cur.id);
    if (!base) return { id: cur.id, hasBaseline: false };
    return {
      id: cur.id,
      hasBaseline: true,
      deltaScore: round1(cur.score - base.score),
      deltaPassed: Number((cur.passedWeight - base.passedWeight).toFixed(2)),
      deltaWallMs: cur.wallMs - base.wallMs,
      deltaP50Ms: cur.p50Ms - base.p50Ms,
      deltaResponseBytes: cur.responseBytes - base.responseBytes,
      deltaCalls: cur.totalCalls - base.totalCalls,
      deltaEstTokens: cur.estTokens - base.estTokens,
      baselineScore: base.score,
    };
  });
}

function fmtDelta(n, unit = "", invertGood = false) {
  if (n === 0) return `0${unit}`;
  const sign = n > 0 ? "+" : "";
  const good = invertGood ? n < 0 : n > 0;
  return `${sign}${n}${unit}${good ? " ↑" : " ↓"}`;
}

export function renderZeroLlmMarkdown({ generatedAt, seed, runs, taskIds, leaderboard, perTargetRuns, deltas }) {
  const lines = [
    `# Layer Z — Zero-LLM Deterministic Live-Chrome 3-Way MCP Benchmark`,
    ``,
    `- **Generated**: ${generatedAt}`,
    `- **AI Token Cost**: \`$0\` (100% deterministic stdio MCP client -> real headless Chrome)`,
    `- **Seed / Runs**: \`${seed}\` / \`${runs}\``,
    `- **Scenarios (${taskIds.length})**: ${taskIds.map((t) => `\`${t}\``).join(", ")}`,
    ``,
    `## Leaderboard`,
    ``,
    `| Rank | Tool | Score (/100) | Passed | Wall | RPC p50 | Calls | Errors | Schema B | Response B | Est Tokens | Grid Snapshot B | Decoy Leaks | Focus Steals |`,
    `| ---: | :--- | ---: | :---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :---: | :---: |`,
  ];

  leaderboard.forEach((c, idx) => {
    lines.push(
      `| #${idx + 1} | \`${c.id}\` | **${c.score}** | ${c.passedWeight}/${c.totalTasks} (${c.passRatePct}%) | ${(c.wallMs / 1000).toFixed(1)}s | ${c.p50Ms}ms | ${c.totalCalls} | ${c.toolErrors} | ${c.schemaBytes.toLocaleString("en-US")} | ${c.responseBytes.toLocaleString("en-US")} | ${c.estTokens.toLocaleString("en-US")} | ${c.gridSnapshotBytes ? c.gridSnapshotBytes.toLocaleString("en-US") : "—"} | ${c.decoyLeaks} | ${c.focusSteals} |`,
    );
  });

  lines.push(``, `## Score Breakdown (/100)`, ``);
  lines.push(`| Tool | Accuracy (/45) | Speed (/20) | Context Efficiency (/20) | Reliability & Safety (/15) | Total (/100) |`);
  lines.push(`| :--- | ---: | ---: | ---: | ---: | ---: |`);
  for (const c of leaderboard) {
    lines.push(
      `| \`${c.id}\` | ${c.breakdown.accuracy} | ${c.breakdown.speed} | ${c.breakdown.context} | ${c.breakdown.reliability} | **${c.score}** |`,
    );
  }

  if (deltas && deltas.some((d) => d.hasBaseline)) {
    lines.push(``, `## Delta vs Baseline`, ``);
    lines.push(`| Tool | Baseline -> Current | Δ Score | Δ Passed | Δ Wall | Δ RPC p50 | Δ Response Bytes | Δ Est Tokens |`);
    lines.push(`| :--- | :---: | ---: | ---: | ---: | ---: | ---: | ---: |`);
    for (const d of deltas) {
      if (!d.hasBaseline) continue;
      const cur = leaderboard.find((x) => x.id === d.id);
      lines.push(
        `| \`${d.id}\` | ${d.baselineScore} -> **${cur?.score}** | ${fmtDelta(d.deltaScore)} | ${fmtDelta(d.deltaPassed)} | ${fmtDelta(d.deltaWallMs, "ms", true)} | ${fmtDelta(d.deltaP50Ms, "ms", true)} | ${fmtDelta(d.deltaResponseBytes, "B", true)} | ${fmtDelta(d.deltaEstTokens, "", true)} |`,
      );
    }
  }

  lines.push(``, `## Per-Task Capability Matrix`, ``);
  lines.push(`| Task | Capability | ${leaderboard.map((c) => `\`${c.id}\``).join(" | ")} |`);
  lines.push(`| :--- | :--- | ${leaderboard.map(() => ":---").join(" | ")} |`);
  for (const tid of taskIds) {
    const cells = leaderboard.map((c) => {
      const t = c.perTask?.find((x) => x.taskId === tid);
      if (!t) return "—";
      const badge = t.weight === 1 ? "PASS" : (t.weight > 0 ? `PARTIAL (${t.weight})` : "FAIL");
      return `**${badge}** (${(t.wallMs / 1000).toFixed(1)}s, ${t.calls}c, ${Math.round(t.responseBytes / 1024)}KB)`;
    });
    lines.push(`| \`${tid}\` | ${ZERO_LLM_TASK_META[tid]?.label || tid} | ${cells.join(" | ")} |`);
  }

  if (runs > 1 && perTargetRuns) {
    lines.push(``, `## Multi-Run Stability (${runs} runs)`, ``);
    for (const [id, arr] of Object.entries(perTargetRuns)) {
      const scores = arr.map((x) => x.score);
      lines.push(`- \`${id}\`: median=**${round1(median(scores))}**, range=[${Math.min(...scores)}..${Math.max(...scores)}]`);
    }
  }

  return `${lines.join("\n")}\n`;
}

export async function runZeroLlmBench(rawOpts = {}) {
  const opts = typeof rawOpts === "string" ? parseArgs(rawOpts.split(/\s+/)) : { ...parseArgs([]), ...rawOpts };
  const targetIds = String(opts.targets || "").split(",").map((s) => s.trim()).filter(Boolean);
  const taskIds = opts.tasks
    ? String(opts.tasks).split(",").map((s) => s.trim()).filter((id) => ZERO_LLM_TASK_IDS.includes(id))
    : [...ZERO_LLM_TASK_IDS];

  const [aFx, vFx] = await Promise.all([
    startArenaFixtures({ seed: opts.seed }),
    startVisionFrontierFixtures({ seed: opts.seed }),
  ]);

  const perTargetRuns = {};
  const medianCards = [];

  try {
    for (const targetId of targetIds) {
      const targetRuns = [];
      for (let r = 0; r < opts.runs; r++) {
        console.log(`\n=== Layer Z Zero-LLM [${targetId}] Run ${r + 1}/${opts.runs} (${taskIds.length} scenarios) ===`);
        const pass = await runSingleTargetPass(targetId, {
          taskIds,
          seed: opts.seed,
          aFx,
          vFx,
          timeoutMs: opts.timeoutMs,
        });
        targetRuns.push(pass);
        for (const t of pass.perTask) {
          const badge = t.weight === 1 ? "PASS" : (t.weight > 0 ? `PART(${t.weight})` : "FAIL");
          console.log(`  [${targetId} ${t.taskId}] ${badge} wall=${t.wallMs}ms calls=${t.calls} err=${t.errors} bytes=${t.responseBytes} p50=${t.p50Ms}ms${t.error ? ` err="${t.error}"` : ""}`);
        }
        console.log(JSON.stringify({
          id: pass.id,
          score: pass.score,
          passed: `${pass.passedWeight}/${pass.totalTasks}`,
          wallMs: pass.wallMs,
          p50Ms: pass.p50Ms,
          schemaBytes: pass.schemaBytes,
          responseBytes: pass.responseBytes,
          estTokens: pass.estTokens,
          calls: pass.totalCalls,
          errors: pass.toolErrors,
          decoyLeaks: pass.decoyLeaks,
          focusSteals: pass.focusSteals,
        }));
      }
      perTargetRuns[targetId] = targetRuns;
      const sortedByScore = [...targetRuns].sort((a, b) => a.score - b.score);
      medianCards.push(sortedByScore[Math.floor(sortedByScore.length / 2)]);
    }
  } finally {
    await Promise.all([aFx.close(), vFx.close()]);
  }

  const leaderboard = [...medianCards].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.passedWeight - a.passedWeight;
  });

  let deltas = null;
  if (opts.compare && existsSync(opts.compare)) {
    const baseline = JSON.parse(await readFile(opts.compare, "utf8"));
    deltas = compareZeroLlmBaselines(leaderboard, baseline.leaderboard || baseline);
  }

  const report = {
    generatedAt: new Date().toISOString(),
    seed: opts.seed,
    runs: opts.runs,
    taskIds,
    leaderboard,
    perTargetRuns,
    ...(deltas ? { deltas } : {}),
  };

  const markdown = renderZeroLlmMarkdown(report);

  if (opts.saveBaseline) {
    await mkdir(path.dirname(opts.saveBaseline), { recursive: true });
    await writeFile(opts.saveBaseline, JSON.stringify(report, null, 2), "utf8");
  }
  if (opts.out) {
    await mkdir(path.dirname(opts.out), { recursive: true });
    await writeFile(opts.out, markdown, "utf8");
    const jsonOut = opts.out.replace(/\.md$/i, ".json");
    if (jsonOut !== opts.out) await writeFile(jsonOut, JSON.stringify(report, null, 2), "utf8");
  }
  return { report, markdown };
}

if (process.argv[1] && import.meta.url === pathToFileURL(fileURLToPath(new URL(process.argv[1], "file://"))).href) {
  const opts = parseArgs(process.argv.slice(2));
  runZeroLlmBench(opts)
    .then(({ report, markdown }) => {
      process.stdout.write(opts.json ? `${JSON.stringify(report, null, 2)}\n` : `\n${markdown}\n`);
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
