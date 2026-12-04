import { readFile } from "node:fs/promises";
import { getDeniedCdpMessage, isExposedUrl } from "../cdp-policy.js";
import { createDriverInfo, discoverChromiumUserDataDirs } from "./driver-interface.js";

/**
 * Resolve a Chromium CDP HTTP/WebSocket base URL from explicit `cdpUrl`, `BROWSER_USE_CDP_URL`,
 * or an active `DevToolsActivePort` file across Chrome/Edge/Brave/Arc/Opera/Vivaldi/Comet/Dia.
 * @param {{browser?:string, cdpUrl?:string}} [options]
 * @returns {Promise<string>} WebSocket debugger URL (`ws://...`)
 */
export async function resolveChromiumWsEndpoint({ browser = "auto", cdpUrl } = {}) {
  const explicit = cdpUrl || process.env.BROWSER_USE_CDP_URL;
  if (explicit) {
    if (/^wss?:\/\//i.test(explicit)) return explicit;
    const base = explicit.replace(/\/+$/, "");
    const res = await fetch(`${base}/json/version`);
    if (!res.ok) throw new Error(`CDP HTTP discovery failed at ${base}/json/version (${res.status})`);
    const json = await res.json();
    if (!json?.webSocketDebuggerUrl) throw new Error(`No webSocketDebuggerUrl returned by ${base}/json/version`);
    return json.webSocketDebuggerUrl;
  }

  const dirs = discoverChromiumUserDataDirs();
  const filtered = browser && browser !== "auto" && browser !== "chromium"
    ? dirs.filter((d) => d.id === browser)
    : dirs;

  for (const entry of filtered) {
    for (const portFile of entry.activePortFiles) {
      try {
        const raw = await readFile(portFile, "utf8");
        const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        if (lines.length >= 2 && /^\d+$/.test(lines[0])) {
          return `ws://127.0.0.1:${lines[0]}${lines[1].startsWith("/") ? lines[1] : `/${lines[1]}`}`;
        }
      } catch {
        // Try next port file.
      }
    }
  }

  // Last-resort probe on standard default remote debugging port 9222.
  try {
    const res = await fetch("http://127.0.0.1:9222/json/version", {
      signal: globalThis.AbortSignal?.timeout?.(800),
    });
    if (res.ok) {
      const json = await res.json();
      if (json?.webSocketDebuggerUrl) return json.webSocketDebuggerUrl;
    }
  } catch {
    // Not running on 9222.
  }

  throw new Error(
    "No Chromium DevToolsActivePort or CDP endpoint found. Launch Chrome/Edge/Brave with --remote-debugging-port=9222, enable chrome://inspect remote debugging (Chrome 136+), or pass --cdp-url.",
  );
}

/**
 * Direct Chromium DevTools Protocol WebSocket driver implementing the exact `BridgeClient` RPC contract
 * required by `BridgeBrowser`, without requiring the browser extension or Playwright.
 */
export class DirectCdpDriver {
  /**
   * @param {{wsUrl:string, browser?:string, requestTimeoutMs?:number, allowStorageCdp?:boolean}} options
   */
  constructor({ wsUrl, browser = "chrome", requestTimeoutMs = 30_000, allowStorageCdp = false }) {
    this.wsUrl = wsUrl;
    this.browserName = browser;
    this.requestTimeoutMs = requestTimeoutMs;
    this.allowStorageCdp = allowStorageCdp || process.env.BROWSER_USE_ALLOW_STORAGE_CDP === "1";
    /** @type {WebSocket|null} */
    this.ws = null;
    this.closed = false;
    this.nextRpcId = 1;
    /** @type {Map<number, {resolve:(v:any)=>void, reject:(e:Error)=>void, timer:any}>} */
    this.pending = new Map();
    /** @type {Set<(method:string, params:any)=>void>} */
    this.eventListeners = new Set();
    /** @type {Map<number, string>} */
    this.tabIdToTargetId = new Map();
    /** @type {Map<string, number>} */
    this.targetIdToTabId = new Map();
    /** @type {Map<number, string>} */
    this.tabIdToSessionId = new Map();
    /** @type {Map<string, number>} */
    this.sessionIdToTabId = new Map();
    /** @type {Map<string, number>} */
    this.childSessionToTabId = new Map();
    this.nextTabNumericId = 1;
    this.sessionLabel = null;
  }

  /** @returns {Promise<void>} */
  async connect() {
    const WS = globalThis.WebSocket;
    if (typeof WS !== "function") {
      throw new Error("Node >= 22 global WebSocket is required for DirectCdpDriver");
    }
    this.ws = new WS(this.wsUrl);
    await new Promise((resolve, reject) => {
      const onOpen = () => {
        cleanup();
        resolve();
      };
      const onErr = () => {
        cleanup();
        reject(new Error(`Failed to connect CDP WebSocket at ${this.wsUrl}`));
      };
      const cleanup = () => {
        this.ws?.removeEventListener("open", onOpen);
        this.ws?.removeEventListener("error", onErr);
      };
      this.ws.addEventListener("open", onOpen);
      this.ws.addEventListener("error", onErr);
    });

    this.ws.addEventListener("message", (event) => this.#onMessage(event.data));
    this.ws.addEventListener("close", () => {
      this.closed = true;
      for (const [, p] of this.pending) {
        clearTimeout(p.timer);
        p.reject(new Error("CDP WebSocket closed"));
      }
      this.pending.clear();
    });

    await this.#cdpSend(null, "Target.setDiscoverTargets", { discover: true }).catch(() => {});
  }

  /** @param {string|ArrayBuffer|Buffer} raw */
  #onMessage(raw) {
    let msg;
    try {
      const str = typeof raw === "string" ? raw : Buffer.from(raw).toString("utf8");
      msg = JSON.parse(str);
    } catch {
      return;
    }
    if (Number.isSafeInteger(msg.id)) {
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      this.pending.delete(msg.id);
      clearTimeout(entry.timer);
      if (msg.error) {
        entry.reject(new Error(msg.error.message || `CDP error ${msg.error.code ?? ""}`));
      } else {
        entry.resolve(msg.result ?? {});
      }
      return;
    }

    if (typeof msg.method === "string") {
      if (msg.method === "Target.detachedFromTarget" && msg.params?.sessionId) {
        const detachedId = msg.params.sessionId;
        const childParentTabId = this.childSessionToTabId.get(detachedId);
        if (Number.isSafeInteger(childParentTabId)) {
          this.childSessionToTabId.delete(detachedId);
          this.#emitEvent("onCDPEvent", {
            source: { tabId: childParentTabId },
            method: "Target.detachedFromTarget",
            params: msg.params ?? {},
          });
          return;
        }
        const tid = this.sessionIdToTabId.get(detachedId);
        if (Number.isSafeInteger(tid)) {
          this.sessionIdToTabId.delete(detachedId);
          this.tabIdToSessionId.delete(tid);
          this.#emitEvent("onCDPDetach", { tabId: tid, reason: "target_closed" });
        }
        return;
      }
      if (msg.method === "Target.targetCreated" && msg.params?.targetInfo?.type === "page") {
        const info = msg.params.targetInfo;
        const url = info.url || "about:blank";
        if (isExposedUrl(url)) {
          const tid = this.#ensureNumericTabId(info.targetId);
          if (info.openerId) {
            const openerTabId = this.targetIdToTabId.get(info.openerId);
            if (Number.isSafeInteger(openerTabId)) {
              this.#emitEvent("onTabCreated", {
                tab: { id: tid, url, title: info.title || "", active: false },
                openerTabId,
              });
            }
          }
        }
        return;
      }
      if (msg.sessionId && this.sessionIdToTabId.has(msg.sessionId)) {
        const tabId = this.sessionIdToTabId.get(msg.sessionId);
        if (msg.method === "Target.attachedToTarget" && typeof msg.params?.sessionId === "string") {
          this.childSessionToTabId.set(msg.params.sessionId, tabId);
        }
        this.#emitEvent("onCDPEvent", {
          source: { tabId },
          method: msg.method,
          params: msg.params ?? {},
        });
        return;
      }
      if (msg.sessionId && this.childSessionToTabId.has(msg.sessionId)) {
        const tabId = this.childSessionToTabId.get(msg.sessionId);
        this.#emitEvent("onCDPEvent", {
          source: { tabId, sessionId: msg.sessionId },
          method: msg.method,
          params: msg.params ?? {},
        });
      }
    }
  }

  /** @param {string} method @param {Record<string, any>} params */
  #emitEvent(method, params) {
    for (const listener of this.eventListeners) {
      try {
        listener(method, params);
      } catch {
        // Ignore listener errors.
      }
    }
  }

  /**
   * Send raw JSON-RPC message to the Chromium browser/session WebSocket.
   * @param {string|null} sessionId
   * @param {string} method
   * @param {Record<string, unknown>} [params]
   */
  #cdpSend(sessionId, method, params = {}) {
    if (!this.ws || this.closed || this.ws.readyState !== 1) {
      return Promise.reject(new Error("Direct CDP WebSocket is disconnected"));
    }
    const id = this.nextRpcId++;
    const payload = { id, method, params, ...(sessionId ? { sessionId } : {}) };
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout waiting for ${method}`));
      }, this.requestTimeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify(payload));
    });
  }

  /** @param {string} targetId @returns {number} */
  #ensureNumericTabId(targetId) {
    let tid = this.targetIdToTabId.get(targetId);
    if (!Number.isSafeInteger(tid)) {
      tid = this.nextTabNumericId++;
      this.targetIdToTabId.set(targetId, tid);
      this.tabIdToTargetId.set(tid, targetId);
    }
    return tid;
  }

  /** @param {number} tabId */
  async #ensureAttached(tabId) {
    let sessionId = this.tabIdToSessionId.get(tabId);
    if (sessionId) return sessionId;
    const targetId = this.tabIdToTargetId.get(tabId);
    if (!targetId) throw new Error(`Unknown Direct CDP tab: ${tabId}`);
    const res = await this.#cdpSend(null, "Target.attachToTarget", { targetId, flatten: true });
    sessionId = res?.sessionId;
    if (!sessionId) throw new Error(`Target.attachToTarget returned no sessionId for ${targetId}`);
    this.tabIdToSessionId.set(tabId, sessionId);
    this.sessionIdToTabId.set(sessionId, tabId);
    return sessionId;
  }

  /** @param {(method:string, params:any)=>void} listener */
  onEvent(listener) {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  /** @param {string} method @param {Record<string, any>} [params] */
  async request(method, params = {}) {
    switch (method) {
      case "getInfo":
        return createDriverInfo({
          type: "cdp-direct",
          family: "chromium",
          name: `Direct CDP (${this.browserName})`,
          batch: true,
          isolatedWorld: true,
          visibilityGuard: true,
        });
      case "setConfig":
        if (typeof params.allowStorageCdp === "boolean") {
          this.allowStorageCdp = params.allowStorageCdp;
        }
        return { ok: true, allowStorageCdp: this.allowStorageCdp };
      case "getTabs": {
        const res = await this.#cdpSend(null, "Target.getTargets", {});
        const out = [];
        for (const info of res?.targetInfos ?? []) {
          if (info.type !== "page") continue;
          const url = info.url || "about:blank";
          if (!isExposedUrl(url)) continue;
          const tid = this.#ensureNumericTabId(info.targetId);
          out.push({ id: tid, url, title: info.title || "", active: Boolean(info.attached), owned: true, origin: "agent" });
        }
        return out;
      }
      case "createTab": {
        const initialUrl = params.url || "about:blank";
        if (!isExposedUrl(initialUrl)) throw new Error(`URL blocked by exposure firewall: ${initialUrl}`);
        const created = await this.#cdpSend(null, "Target.createTarget", { url: initialUrl, background: true })
          .catch((err) => (/background|invalid/i.test(String(err?.message))
            ? this.#cdpSend(null, "Target.createTarget", { url: initialUrl })
            : Promise.reject(err)));
        const targetId = created?.targetId;
        const tid = this.#ensureNumericTabId(targetId);
        await this.#ensureAttached(tid);
        return { id: tid, url: initialUrl, title: "", active: false, owned: true, origin: "agent", attached: true };
      }
      case "attach": {
        await this.#ensureAttached(Number(params.tabId));
        return { ok: true };
      }
      case "navigateTab": {
        const navUrl = String(params.url || "about:blank");
        if (!isExposedUrl(navUrl)) throw new Error(`URL blocked by exposure firewall: ${navUrl}`);
        const sid = await this.#ensureAttached(Number(params.tabId));
        return await this.#cdpSend(sid, "Page.navigate", { url: navUrl });
      }
      case "detach":
      case "releaseTab": {
        const tid = Number(params.tabId);
        const sid = this.tabIdToSessionId.get(tid);
        if (sid) {
          await this.#cdpSend(null, "Target.detachFromTarget", { sessionId: sid }).catch(() => {});
          this.tabIdToSessionId.delete(tid);
          this.sessionIdToTabId.delete(sid);
        }
        return { ok: true };
      }
      case "closeTab": {
        const tid = Number(params.tabId);
        const targetId = this.tabIdToTargetId.get(tid);
        if (targetId) {
          await this.#cdpSend(null, "Target.closeTarget", { targetId }).catch(() => {});
          this.tabIdToTargetId.delete(tid);
          this.targetIdToTabId.delete(targetId);
        }
        return null;
      }
      case "markTab":
      case "watchDownloads":
      case "unwatchDownloads":
      case "nameSession":
      case "turnEnded":
        if (method === "nameSession") this.sessionLabel = params.name ?? null;
        return { ok: true, supported: true, ...(this.sessionLabel ? { title: this.sessionLabel } : {}) };
      case "executeCdp": {
        const tabId = Number(params?.target?.tabId);
        const childSession = params?.target?.sessionId;
        const cdpMethod = params?.method;
        const denied = getDeniedCdpMessage(cdpMethod, { allowStorage: this.allowStorageCdp });
        if (denied) throw new Error(denied);
        const sid = childSession || await this.#ensureAttached(tabId);
        return await this.#cdpSend(sid, cdpMethod, params?.commandParams ?? {});
      }
      case "executeCdpBatch": {
        const tabId = Number(params?.target?.tabId);
        const baseSession = params?.target?.sessionId || await this.#ensureAttached(tabId);
        const commands = params?.commands ?? [];
        const results = new Array(commands.length);
        let lastObjectId = null;
        let inFlight = [];

        const flushInFlight = async () => {
          if (inFlight.length === 0) return;
          const settled = await Promise.all(inFlight.map(async (item) => {
            try {
              const out = await this.#cdpSend(item.sid, item.cmd.method, item.cmdParams);
              return { idx: item.idx, ok: true, out };
            } catch (err) {
              if (item.cmd.ignoreError) return { idx: item.idx, ok: true, out: { error: err.message } };
              return { idx: item.idx, ok: false, err };
            }
          }));
          inFlight = [];
          for (const entry of settled) {
            if (!entry.ok) throw entry.err;
            const nextId = entry.out?.object?.objectId ?? entry.out?.result?.objectId;
            if (typeof nextId === "string" && nextId) lastObjectId = nextId;
            results[entry.idx] = entry.out;
          }
        };

        for (let idx = 0; idx < commands.length; idx++) {
          const cmd = commands[idx];
          const denied = getDeniedCdpMessage(cmd.method, { allowStorage: this.allowStorageCdp });
          if (denied) {
            await flushInFlight().catch(() => {});
            throw new Error(denied);
          }
          const rawParams = cmd.commandParams ?? {};
          const needsPrev = Object.values(rawParams).some(
            (v) => v === "$prev.object.objectId" || v === "$prev.result.objectId",
          );
          const mustRunSerially = needsPrev || cmd.method === "Input.dispatchKeyEvent" || cmd.method === "Input.insertText";
          if (mustRunSerially) await flushInFlight();

          const cmdParams = { ...rawParams };
          for (const [k, v] of Object.entries(cmdParams)) {
            if (v === "$prev.object.objectId" || v === "$prev.result.objectId") {
              if (!lastObjectId) throw new Error("CDP batch step missing previous objectId");
              cmdParams[k] = lastObjectId;
            }
          }
          const sid = cmd.sessionId || baseSession;
          if (cmd.fireAndForget) {
            void this.#cdpSend(sid, cmd.method, cmdParams).catch(() => {});
            results[idx] = null;
            continue;
          }
          if (mustRunSerially) {
            try {
              const out = await this.#cdpSend(sid, cmd.method, cmdParams);
              const nextId = out?.object?.objectId ?? out?.result?.objectId;
              if (typeof nextId === "string" && nextId) lastObjectId = nextId;
              results[idx] = out;
            } catch (err) {
              if (cmd.ignoreError) results[idx] = { error: err.message };
              else throw err;
            }
          } else {
            inFlight.push({ idx, sid, cmd, cmdParams });
          }
        }
        await flushInFlight();
        return { results };
      }
      default:
        return {};
    }
  }

  close() {
    this.closed = true;
    try {
      this.ws?.close();
    } catch {
      // Ignore close failure.
    }
  }
}
