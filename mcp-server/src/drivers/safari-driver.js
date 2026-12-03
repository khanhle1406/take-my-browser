import { spawn } from "node:child_process";
import net from "node:net";
import { getDeniedCdpMessage, isExposedUrl } from "../cdp-policy.js";
import { createDriverInfo } from "./driver-interface.js";
import { inpageAxTreeExpression } from "./inpage-ax-serializer.js";

function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      srv.close(() => resolve(addr.port));
    });
  });
}

/**
 * Zero-dependency W3C WebDriver Classic driver for Apple Safari (`/usr/bin/safaridriver`).
 * Supports connecting to an existing Safari WebDriver endpoint (`safariUrl`) or spawning
 * `/usr/bin/safaridriver --port <ephemeral>` automatically on macOS.
 */
export class SafariDriver {
  /**
   * @param {{baseUrl?:string, allowStorageCdp?:boolean}} [options]
   */
  constructor({ baseUrl, allowStorageCdp = false } = {}) {
    this.baseUrl = (baseUrl || process.env.BROWSER_USE_SAFARI_URL || "").replace(/\/+$/, "");
    this.allowStorageCdp = allowStorageCdp || process.env.BROWSER_USE_ALLOW_STORAGE_CDP === "1";
    this.child = null;
    this.sessionId = null;
    this.closed = false;
    this.eventListeners = new Set();
    /** @type {Map<number, string>} */
    this.tabIdToHandle = new Map();
    /** @type {Map<string, number>} */
    this.handleToTabId = new Map();
    this.nextTabId = 1;
  }

  /** @returns {Promise<void>} */
  async connect() {
    if (!this.baseUrl) {
      if (process.platform !== "darwin") {
        throw new Error("Safari driver is only supported on macOS");
      }
      const port = await findFreePort();
      this.baseUrl = `http://127.0.0.1:${port}`;
      this.child = spawn("/usr/bin/safaridriver", ["--port", String(port)], { stdio: "ignore" });
      const deadline = Date.now() + 5_000;
      while (Date.now() < deadline) {
        try {
          const readyRes = await fetch(`${this.baseUrl}/status`);
          if (readyRes.ok) break;
        } catch {
          // Wait until safaridriver finishes binding its HTTP port.
        }
        await new Promise((r) => setTimeout(r, 50));
      }
    }

    const res = await this.#wd("POST", "/session", {
      capabilities: { alwaysMatch: { browserName: "safari" } },
    });
    this.sessionId = res?.sessionId;
    if (!this.sessionId) throw new Error("Safari WebDriver failed to create session (enable Safari -> Develop -> Allow Remote Automation)");
    const handles = await this.#wd("GET", `/session/${this.sessionId}/window/handles`);
    for (const h of Array.isArray(handles) ? handles : []) {
      this.#ensureTabId(h);
    }
  }

  /** @param {string} method @param {string} pathname @param {any} [body] */
  async #wd(method, pathname, body) {
    const res = await fetch(`${this.baseUrl}${pathname}`, {
      method,
      headers: body !== undefined ? { "content-type": "application/json" } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || json?.value?.error) {
      throw new Error(json?.value?.message || `Safari WebDriver ${method} ${pathname} failed (${res.status})`);
    }
    return json?.value ?? json;
  }

  #ensureTabId(handle) {
    let tid = this.handleToTabId.get(handle);
    if (!Number.isSafeInteger(tid)) {
      tid = this.nextTabId++;
      this.handleToTabId.set(handle, tid);
      this.tabIdToHandle.set(tid, handle);
    }
    return tid;
  }

  async #switchTab(tabId) {
    const handle = this.tabIdToHandle.get(tabId);
    if (!handle) throw new Error(`Unknown Safari window handle for tab ${tabId}`);
    await this.#wd("POST", `/session/${this.sessionId}/window`, { handle });
  }

  /** @param {(method:string, params:any)=>void} listener */
  onEvent(listener) {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  async #execCdpShim(tabId, cdpMethod, cmdParams = {}) {
    const denied = getDeniedCdpMessage(cdpMethod, { allowStorage: this.allowStorageCdp });
    if (denied) throw new Error(denied);
    await this.#switchTab(tabId);
    const s = `/session/${this.sessionId}`;

    switch (cdpMethod) {
      case "Page.enable":
      case "Page.setLifecycleEventsEnabled":
      case "Runtime.enable":
      case "Accessibility.enable":
      case "DOM.enable":
      case "Network.enable":
      case "Runtime.releaseObject":
        return {};
      case "Page.getFrameTree":
        return { frameTree: { frame: { id: "safari-main", url: "" }, childFrames: [] } };
      case "Page.navigate":
        if (cmdParams.url && !isExposedUrl(cmdParams.url)) throw new Error(`URL blocked by exposure firewall: ${cmdParams.url}`);
        await this.#wd("POST", `${s}/url`, { url: cmdParams.url });
        return { frameId: "safari-main" };
      case "Page.reload":
        await this.#wd("POST", `${s}/refresh`, {});
        return {};
      case "Page.close":
        await this.#wd("DELETE", `${s}/window`);
        return {};
      case "Page.captureScreenshot": {
        const b64 = await this.#wd("GET", `${s}/screenshot`);
        return { data: typeof b64 === "string" ? b64 : "" };
      }
      case "Page.handleJavaScriptDialog":
        if (cmdParams.promptText !== undefined) {
          await this.#wd("POST", `${s}/alert/text`, { text: String(cmdParams.promptText) });
        }
        await this.#wd("POST", `${s}/alert/${cmdParams.accept === false ? "dismiss" : "accept"}`, {});
        return {};
      case "Page.getLayoutMetrics": {
        const m = await this.#wd("POST", `${s}/execute/sync`, {
          script: "return { vw: window.innerWidth, vh: window.innerHeight, px: window.scrollX, py: window.scrollY };",
          args: [],
        });
        return {
          cssVisualViewport: { clientWidth: m.vw || 1280, clientHeight: m.vh || 800, pageX: m.px || 0, pageY: m.py || 0 },
          cssLayoutViewport: { clientWidth: m.vw || 1280, clientHeight: m.vh || 800 },
        };
      }
      case "Accessibility.getFullAXTree":
        return await this.#wd("POST", `${s}/execute/sync`, {
          script: `return (${inpageAxTreeExpression()});`,
          args: [],
        });
      case "Runtime.evaluate": {
        const val = await this.#wd("POST", `${s}/execute/sync`, {
          script: `return (${String(cmdParams.expression || "undefined")});`,
          args: [],
        });
        return { result: { value: val } };
      }
      case "DOM.resolveNode":
        return { object: { objectId: `safari-node:${cmdParams.backendNodeId}` } };
      case "Runtime.callFunctionOn": {
        const oid = String(cmdParams.objectId || "");
        const bid = oid.startsWith("safari-node:") ? Number(oid.slice("safari-node:".length)) : null;
        const argsList = Array.isArray(cmdParams.arguments) ? cmdParams.arguments.map((a) => JSON.stringify(a?.value)).join(",") : "";
        const val = await this.#wd("POST", `${s}/execute/sync`, {
          script: `const el = globalThis.__buAxNodes?.get(${bid}); return (${cmdParams.functionDeclaration}).call(el${argsList ? `, ${argsList}` : ""});`,
          args: [],
        });
        return { result: { value: val } };
      }
      case "DOM.getBoxModel": {
        const quad = await this.#wd("POST", `${s}/execute/sync`, {
          script: `const el = globalThis.__buAxNodes?.get(${Number(cmdParams.backendNodeId)}); if (!el) return null; const r = el.getBoundingClientRect(); return [r.left, r.top, r.right, r.top, r.right, r.bottom, r.left, r.bottom];`,
          args: [],
        });
        return quad ? { model: { border: quad, content: quad } } : {};
      }
      case "Input.dispatchMouseEvent": {
        const x = Math.round(Number(cmdParams.x || 0));
        const y = Math.round(Number(cmdParams.y || 0));
        const pointerActions = [{ type: "pointerMove", duration: 0, x, y }];
        if (cmdParams.type === "mousePressed") pointerActions.push({ type: "pointerDown", button: 0 });
        if (cmdParams.type === "mouseReleased") pointerActions.push({ type: "pointerUp", button: 0 });
        await this.#wd("POST", `${s}/actions`, {
          actions: [{ type: "pointer", id: "mouse", parameters: { pointerType: "mouse" }, actions: pointerActions }],
        });
        return {};
      }
      case "Input.insertText": {
        const actions = [];
        for (const ch of String(cmdParams.text || "")) {
          actions.push({ type: "keyDown", value: ch }, { type: "keyUp", value: ch });
        }
        await this.#wd("POST", `${s}/actions`, { actions: [{ type: "key", id: "kbd", actions }] });
        return {};
      }
      default:
        return {};
    }
  }

  /** @param {string} method @param {Record<string, any>} [params] */
  async request(method, params = {}) {
    switch (method) {
      case "getInfo":
        return createDriverInfo({
          type: "safari-webdriver",
          family: "safari",
          name: "Safari WebDriver",
          batch: true,
        });
      case "getTabs": {
        const handles = await this.#wd("GET", `/session/${this.sessionId}/window/handles`);
        const out = [];
        for (const h of Array.isArray(handles) ? handles : []) {
          const tid = this.#ensureTabId(h);
          out.push({ id: tid, url: "about:blank", title: "Safari Tab", active: out.length === 0, owned: true, origin: "agent" });
        }
        return out;
      }
      case "createTab": {
        const created = await this.#wd("POST", `/session/${this.sessionId}/window/new`, { type: "tab" });
        const tid = this.#ensureTabId(created.handle);
        if (params.url && params.url !== "about:blank") {
          await this.#execCdpShim(tid, "Page.navigate", { url: params.url });
        }
        return { id: tid, url: params.url || "about:blank", title: "", active: false, owned: true, origin: "agent" };
      }
      case "closeTab": {
        const tid = Number(params.tabId);
        await this.#execCdpShim(tid, "Page.close", {}).catch(() => {});
        const handle = this.tabIdToHandle.get(tid);
        this.tabIdToHandle.delete(tid);
        if (handle) this.handleToTabId.delete(handle);
        return null;
      }
      case "navigateTab":
        return await this.#execCdpShim(Number(params.tabId), "Page.navigate", { url: params.url });
      case "attach":
      case "detach":
      case "releaseTab":
      case "markTab":
      case "watchDownloads":
      case "unwatchDownloads":
      case "nameSession":
      case "turnEnded":
      case "setConfig":
        return { ok: true, supported: true };
      case "executeCdp":
        return await this.#execCdpShim(Number(params?.target?.tabId), params?.method, params?.commandParams ?? {});
      case "executeCdpBatch": {
        const tabId = Number(params?.target?.tabId);
        const results = [];
        let lastObjectId = null;
        for (const cmd of params?.commands ?? []) {
          const cmdParams = { ...(cmd.commandParams ?? {}) };
          for (const [k, v] of Object.entries(cmdParams)) {
            if (v === "$prev.object.objectId" || v === "$prev.result.objectId") {
              if (!lastObjectId) throw new Error("CDP batch step missing previous objectId");
              cmdParams[k] = lastObjectId;
            }
          }
          if (cmd.fireAndForget) {
            void this.#execCdpShim(tabId, cmd.method, cmdParams).catch(() => {});
            results.push(null);
            continue;
          }
          const out = await this.#execCdpShim(tabId, cmd.method, cmdParams);
          const nextId = out?.object?.objectId ?? out?.result?.objectId;
          if (typeof nextId === "string" && nextId) lastObjectId = nextId;
          results.push(out);
        }
        return { results };
      }
      default:
        return {};
    }
  }

  close() {
    this.closed = true;
    if (this.sessionId && this.baseUrl) {
      void fetch(`${this.baseUrl}/session/${this.sessionId}`, { method: "DELETE" }).catch(() => {});
    }
    try {
      this.child?.kill();
    } catch {
      // Ignore child cleanup errors.
    }
  }
}
