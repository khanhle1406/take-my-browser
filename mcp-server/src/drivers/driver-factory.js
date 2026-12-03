import { BridgeClient } from "../bridge-client.js";
import { BidiDriver, resolveBidiWsEndpoint } from "./bidi-driver.js";
import { DirectCdpDriver, resolveChromiumWsEndpoint } from "./direct-cdp-driver.js";
import { resolveBrowserFamily } from "./driver-interface.js";
import { SafariDriver } from "./safari-driver.js";

/**
 * Connect to any browser transport using either explicit flags or the universal auto-connect waterfall:
 * Extension Bridge -> Direct CDP (`DevToolsActivePort` / `--cdp-url`) -> WebDriver BiDi (Firefox/Zen) -> Safari WebDriver.
 *
 * When neither `browser` nor `connectMode` opts into another transport (or `connectMode === "extension"`),
 * preserves the exact existing `BridgeClient` error semantics for `bridgeFile`.
 *
 * @param {{
 *   bridgeFile?: string,
 *   browser?: string,
 *   connectMode?: string,
 *   cdpUrl?: string,
 *   bidiUrl?: string,
 *   safariUrl?: string,
 *   requestTimeoutMs?: number,
 *   connectTimeoutMs?: number,
 * }} [options]
 * @returns {Promise<{client:any, transport:string}>}
 */
export async function connectDriver({
  bridgeFile,
  browser = process.env.BROWSER_USE_BROWSER || "auto",
  connectMode = process.env.BROWSER_USE_CONNECT || "extension",
  cdpUrl = process.env.BROWSER_USE_CDP_URL,
  bidiUrl = process.env.BROWSER_USE_BIDI_URL,
  safariUrl = process.env.BROWSER_USE_SAFARI_URL,
  requestTimeoutMs,
  connectTimeoutMs,
} = {}) {
  const family = resolveBrowserFamily(browser);
  const effectiveMode = connectMode === "extension" && (family !== "auto" || cdpUrl || bidiUrl || safariUrl)
    ? (family === "firefox" ? "bidi" : (family === "safari" ? "safari" : (cdpUrl ? "cdp" : "extension")))
    : connectMode;

  if (effectiveMode === "cdp" || (effectiveMode === "auto" && cdpUrl)) {
    const wsUrl = await resolveChromiumWsEndpoint({ browser, cdpUrl });
    const driver = new DirectCdpDriver({ wsUrl, browser, requestTimeoutMs });
    await driver.connect();
    return { client: driver, transport: "cdp" };
  }

  if (effectiveMode === "bidi" || family === "firefox") {
    const wsUrl = resolveBidiWsEndpoint({ bidiUrl });
    const driver = new BidiDriver({ wsUrl, browser, requestTimeoutMs });
    await driver.connect();
    return { client: driver, transport: "bidi" };
  }

  if (effectiveMode === "safari" || family === "safari") {
    const driver = new SafariDriver({ baseUrl: safariUrl });
    await driver.connect();
    return { client: driver, transport: "safari" };
  }

  if (effectiveMode === "auto") {
    const errors = [];
    if (bridgeFile) {
      const bridgeClient = new BridgeClient({ bridgeFile, connectTimeoutMs, requestTimeoutMs });
      try {
        await bridgeClient.connect();
        return { client: bridgeClient, transport: "extension" };
      } catch (err) {
        bridgeClient.close();
        errors.push(`extension: ${err.message}`);
      }
    }
    try {
      const wsUrl = await resolveChromiumWsEndpoint({ browser, cdpUrl });
      const driver = new DirectCdpDriver({ wsUrl, browser, requestTimeoutMs });
      await driver.connect();
      return { client: driver, transport: "cdp" };
    } catch (err) {
      errors.push(`cdp: ${err.message}`);
    }
    if (bidiUrl) {
      try {
        const driver = new BidiDriver({ wsUrl: resolveBidiWsEndpoint({ bidiUrl }), browser, requestTimeoutMs });
        await driver.connect();
        return { client: driver, transport: "bidi" };
      } catch (err) {
        errors.push(`bidi: ${err.message}`);
      }
    }
    if (safariUrl) {
      try {
        const driver = new SafariDriver({ baseUrl: safariUrl });
        await driver.connect();
        return { client: driver, transport: "safari" };
      } catch (err) {
        errors.push(`safari: ${err.message}`);
      }
    }
    throw new Error(`No browser transport succeeded in auto mode (${errors.join("; ")})`);
  }

  const client = new BridgeClient({ bridgeFile, connectTimeoutMs, requestTimeoutMs });
  await client.connect();
  return { client, transport: "extension" };
}
