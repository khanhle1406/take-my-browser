import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { BridgeBrowser } from "../bridge-browser.js";
import { BidiDriver } from "../drivers/bidi-driver.js";
import { SafariDriver } from "../drivers/safari-driver.js";

function findFirefoxBinary() {
  const candidates = [
    "/Applications/Firefox.app/Contents/MacOS/firefox",
    "/Applications/Zen.app/Contents/MacOS/zen",
    "/opt/homebrew/bin/firefox",
    "/usr/local/bin/firefox",
    "/usr/bin/firefox",
  ];
  return candidates.find((p) => existsSync(p)) || null;
}

function getEphemeralPort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function runBidiProbeClicks(driver, probeUrl, timeoutMs) {
  let timer;
  try {
    await Promise.race([
      driver.connect(),
      new Promise((_, rej) => {
        timer = setTimeout(() => rej(new Error("Firefox BiDi probe timed out")), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
  const tabs = await driver.request("getTabs");
  const tabId = tabs?.[0]?.id ?? (await driver.request("createTab", { url: probeUrl })).id;
  await driver.request("navigateTab", { tabId, url: probeUrl });
  await driver.request("executeCdp", {
    target: { tabId },
    method: "Runtime.evaluate",
    commandParams: { expression: "document.getElementById('probe_btn')?.click()" },
  });
  const check = await driver.request("executeCdp", {
    target: { tabId },
    method: "Runtime.evaluate",
    commandParams: { expression: "document.getElementById('probe_btn')?.textContent" },
  });
  return { ok: check?.result?.value === "clicked" };
}

async function probeFirefoxBidi({ probeUrl, bidiUrl, timeoutMs }) {
  const deadline = Date.now() + Math.max(timeoutMs, 10_000);
  if (bidiUrl) {
    const driver = new BidiDriver({ wsUrl: bidiUrl, browser: "firefox", requestTimeoutMs: timeoutMs });
    try {
      return await runBidiProbeClicks(driver, probeUrl, timeoutMs);
    } finally {
      driver.close();
    }
  }
  const binary = findFirefoxBinary();
  if (!binary) {
    return { ok: false, reason: "Firefox/Zen binary not installed" };
  }
  const profileDir = await mkdtemp(path.join(os.tmpdir(), "cbu-ff-probe-"));
  const port = await getEphemeralPort();
  const child = spawn(
    binary,
    ["--headless", "--no-remote", "--profile", profileDir, `--remote-debugging-port=${port}`, "about:blank"],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  let stderr = "";
  child.stderr?.on("data", (chunk) => {
    if (stderr.length < 1_000) stderr += chunk.toString();
  });
  let driver = null;
  const wsUrl = `ws://127.0.0.1:${port}/session`;
  try {
    while (Date.now() < deadline) {
      if (child.exitCode !== null) {
        throw new Error(`Firefox exited early (${child.exitCode}): ${stderr.trim()}`);
      }
      const attempt = new BidiDriver({
        wsUrl,
        browser: "firefox",
        requestTimeoutMs: Math.max(2_000, deadline - Date.now()),
      });
      try {
        const remaining = Math.max(1_000, deadline - Date.now());
        driver = attempt;
        return await runBidiProbeClicks(attempt, probeUrl, remaining);
      } catch {
        attempt.close();
        driver = null;
        await new Promise((r) => setTimeout(r, 120));
      }
    }
    throw new Error(`Firefox BiDi timed out connecting on ${wsUrl}${stderr ? `: ${stderr.trim()}` : ""}`);
  } finally {
    driver?.close();
    if (child.exitCode === null) {
      child.kill("SIGKILL");
      await new Promise((resolve) => {
        const t = setTimeout(resolve, 1_500);
        child.once("exit", () => {
          clearTimeout(t);
          resolve();
        });
      });
    }
    await rm(profileDir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Probe local browser families with a real page load, DOM read, and click interaction
 * to measure genuine `verifiedBrowserFamilies` for Vision Frontier scoring.
 * Never bypasses macOS Remote Automation security settings.
 *
 * @param {{chromiumVerified?:boolean, cdpUrl?:string, includeSafari?:boolean, includeFirefox?:boolean, bidiUrl?:string, timeoutMs?:number}} [options]
 */
export async function verifyLocalBrowserFamilies({
  chromiumVerified = true,
  cdpUrl,
  includeSafari = true,
  includeFirefox = true,
  bidiUrl = process.env.BROWSER_USE_BIDI_URL || "",
  timeoutMs = 8_000,
} = {}) {
  const details = {
    chromium: { ok: Boolean(chromiumVerified) },
    safari: { ok: false, skipped: !includeSafari },
    firefox: { ok: false, skipped: !includeFirefox },
  };

  const server = http.createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><html><head><title>Reach Probe</title></head><body>
      <h1>Browser Reach Probe</h1>
      <button id="probe_btn" onclick="this.textContent='clicked'">Click Me</button>
    </body></html>`);
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const probeUrl = `http://127.0.0.1:${server.address().port}/probe`;

  try {
    if (!chromiumVerified && cdpUrl) {
      let browser = null;
      try {
        browser = await BridgeBrowser.connect({ connectMode: "cdp", cdpUrl });
        const tab = await browser.newTab(probeUrl, { activate: false });
        await browser.locatorClick("css=#probe_btn", { tabId: tab.tab_id, timeoutMs });
        const txt = await browser.evaluate("document.getElementById('probe_btn')?.textContent", tab.tab_id);
        details.chromium = { ok: txt?.value === "clicked" };
        await browser.closeTab(tab.tab_id).catch(() => {});
      } catch (err) {
        details.chromium = { ok: false, reason: err instanceof Error ? err.message : String(err) };
      } finally {
        await browser?.close().catch(() => {});
      }
    }

    if (includeSafari && process.platform === "darwin" && existsSync("/usr/bin/safaridriver")) {
      const driver = new SafariDriver();
      try {
        await Promise.race([
          driver.connect(),
          new Promise((_, rej) => setTimeout(() => rej(new Error("Safari probe timed out")), timeoutMs)),
        ]);
        const tabs = await driver.request("getTabs");
        const tabId = tabs?.[0]?.id ?? 1;
        await driver.request("navigateTab", { tabId, url: probeUrl });
        await driver.request("executeCdp", {
          target: { tabId },
          method: "Runtime.evaluate",
          commandParams: { expression: "document.getElementById('probe_btn')?.click()" },
        });
        const check = await driver.request("executeCdp", {
          target: { tabId },
          method: "Runtime.evaluate",
          commandParams: { expression: "document.getElementById('probe_btn')?.textContent" },
        });
        details.safari = { ok: check?.result?.value === "clicked" };
      } catch (err) {
        details.safari = { ok: false, reason: err instanceof Error ? err.message : String(err) };
      } finally {
        driver.close();
      }
    }

    if (includeFirefox) {
      try {
        details.firefox = await probeFirefoxBidi({ probeUrl, bidiUrl, timeoutMs });
      } catch (err) {
        details.firefox = { ok: false, reason: err instanceof Error ? err.message : String(err) };
      }
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  const verifiedBrowserFamilies = [details.chromium.ok, details.safari.ok, details.firefox.ok].filter(Boolean).length;
  return {
    verifiedBrowserFamilies: Math.max(chromiumVerified ? 1 : 0, verifiedBrowserFamilies),
    details,
  };
}
