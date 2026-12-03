import { getDeniedCdpMessage, isExposedUrl } from "../cdp-policy.js";
import { createDriverInfo } from "./driver-interface.js";
import { inpageAxTreeExpression } from "./inpage-ax-serializer.js";

/**
 * Resolve W3C WebDriver BiDi WebSocket endpoint (`ws://...`) for Firefox / Zen / Floorp.
 * @param {{bidiUrl?:string}} [options]
 * @returns {string}
 */
export function resolveBidiWsEndpoint({ bidiUrl } = {}) {
  const url = bidiUrl || process.env.BROWSER_USE_BIDI_URL;
  if (!url) {
    throw new Error(
      "Firefox/Zen WebDriver BiDi endpoint not set. Pass --bidi-url ws://127.0.0.1:9223/session or set BROWSER_USE_BIDI_URL.",
    );
  }
  return url;
}

/**
 * Zero-dependency W3C WebDriver BiDi WebSocket driver for Firefox, Zen, and Floorp.
 * Implements `BridgeClient`-compatible RPC (`getInfo`, `getTabs`, `createTab`, `attach`,
 * `executeCdp`, `executeCdpBatch`, `onEvent`, `close`) backed by BiDi methods + `inpageAxTreeExpression`.
 */
export class BidiDriver {
  /**
   * @param {{wsUrl:string, browser?:string, requestTimeoutMs?:number, allowStorageCdp?:boolean}} options
   */
  constructor({ wsUrl, browser = "firefox", requestTimeoutMs = 30_000, allowStorageCdp = false }) {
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
    this.tabIdToContext = new Map();
    /** @type {Map<string, number>} */
    this.contextToTabId = new Map();
    this.nextTabId = 1;
    this.lastMouse = { x: 0, y: 0 };
  }

  /** @returns {Promise<void>} */
  async connect() {
    const WS = globalThis.WebSocket;
    if (typeof WS !== "function") {
      throw new Error("Node >= 22 global WebSocket is required for BidiDriver");
    }
    this.ws = new WS(this.wsUrl);
    await new Promise((resolve, reject) => {
      const onOpen = () => { cleanup(); resolve(); };
      const onErr = () => { cleanup(); reject(new Error(`Failed to connect WebDriver BiDi at ${this.wsUrl}`)); };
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
        p.reject(new Error("BiDi WebSocket closed"));
      }
      this.pending.clear();
    });

    await this.#bidiSend("session.new", { capabilities: {} }).catch(() => {});
    await this.#bidiSend("session.subscribe", {
      events: ["browsingContext.load", "browsingContext.domContentLoaded", "log.entryAdded", "browsingContext.userPromptOpened"],
    }).catch(() => {});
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
      if (msg.type === "error" || msg.error) {
        entry.reject(new Error(msg.message || msg.error || "BiDi command failed"));
      } else {
        entry.resolve(msg.result ?? {});
      }
      return;
    }

    if (msg.type === "event" && typeof msg.method === "string") {
      const ctx = msg.params?.context || msg.params?.source?.context;
      const tabId = ctx ? this.contextToTabId.get(ctx) : undefined;
      if (!Number.isSafeInteger(tabId)) return;
      if (msg.method === "browsingContext.domContentLoaded") {
        this.#emitEvent("onCDPEvent", { source: { tabId }, method: "Page.domContentEventFired", params: {} });
      } else if (msg.method === "browsingContext.load") {
        this.#emitEvent("onCDPEvent", { source: { tabId }, method: "Page.loadEventFired", params: {} });
      } else if (msg.method === "browsingContext.userPromptOpened") {
        this.#emitEvent("onCDPEvent", {
          source: { tabId },
          method: "Page.javascriptDialogOpening",
          params: {
            type: msg.params?.type || "alert",
            message: msg.params?.message || "",
            defaultPrompt: msg.params?.defaultValue || "",
          },
        });
      }
    }
  }

  #emitEvent(method, params) {
    for (const listener of this.eventListeners) {
      try {
        listener(method, params);
      } catch {
        // Ignore listener errors.
      }
    }
  }

  /** @param {string} method @param {Record<string, unknown>} [params] */
  #bidiSend(method, params = {}) {
    if (!this.ws || this.closed || this.ws.readyState !== 1) {
      return Promise.reject(new Error("WebDriver BiDi WebSocket is disconnected"));
    }
    const id = this.nextRpcId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`BiDi timeout waiting for ${method}`));
      }, this.requestTimeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  /** @param {string} contextId @returns {number} */
  #ensureNumericTabId(contextId) {
    let tid = this.contextToTabId.get(contextId);
    if (!Number.isSafeInteger(tid)) {
      tid = this.nextTabId++;
      this.contextToTabId.set(contextId, tid);
      this.tabIdToContext.set(tid, contextId);
    }
    return tid;
  }

  /** @param {unknown} remoteValue */
  #unwrapRemoteValue(remoteValue) {
    if (!remoteValue || typeof remoteValue !== "object") return remoteValue;
    if ("value" in remoteValue) {
      if (remoteValue.type === "array" && Array.isArray(remoteValue.value)) {
        return remoteValue.value.map((v) => this.#unwrapRemoteValue(v));
      }
      if (remoteValue.type === "object" && Array.isArray(remoteValue.value)) {
        const out = {};
        for (const pair of remoteValue.value) {
          if (Array.isArray(pair) && pair.length >= 2) {
            out[String(pair[0])] = this.#unwrapRemoteValue(pair[1]);
          }
        }
        return out;
      }
      return remoteValue.value;
    }
    if (remoteValue.type === "undefined") return undefined;
    if (remoteValue.type === "null") return null;
    return remoteValue;
  }

  /** @param {(method:string, params:any)=>void} listener */
  onEvent(listener) {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  async #execCdpShim(tabId, cdpMethod, cmdParams = {}) {
    const denied = getDeniedCdpMessage(cdpMethod, { allowStorage: this.allowStorageCdp });
    if (denied) throw new Error(denied);
    const context = this.tabIdToContext.get(tabId);
    if (!context) throw new Error(`Unknown BiDi context for tab ${tabId}`);

    switch (cdpMethod) {
      case "Page.enable":
      case "Page.setLifecycleEventsEnabled":
      case "Runtime.enable":
      case "Accessibility.enable":
      case "DOM.enable":
      case "Network.enable":
      case "Emulation.setFocusEmulationEnabled":
      case "Runtime.releaseObject":
        return {};
      case "Page.getFrameTree":
        return { frameTree: { frame: { id: context, url: "" }, childFrames: [] } };
      case "Page.navigate": {
        if (cmdParams.url && !isExposedUrl(cmdParams.url)) throw new Error(`URL blocked by exposure firewall: ${cmdParams.url}`);
        const nav = await this.#bidiSend("browsingContext.navigate", { context, url: cmdParams.url, wait: "interactive" });
        return { frameId: context, loaderId: nav?.navigation || "bidi-nav" };
      }
      case "Page.reload":
        await this.#bidiSend("browsingContext.reload", { context, wait: "interactive" });
        return {};
      case "Page.close":
        await this.#bidiSend("browsingContext.close", { context });
        return {};
      case "Page.captureScreenshot": {
        const shot = await this.#bidiSend("browsingContext.captureScreenshot", { context });
        return { data: shot?.data || "" };
      }
      case "Page.handleJavaScriptDialog":
        await this.#bidiSend("browsingContext.handleUserPrompt", {
          context,
          accept: cmdParams.accept !== false,
          ...(cmdParams.promptText !== undefined ? { userText: String(cmdParams.promptText) } : {}),
        });
        return {};
      case "Page.getLayoutMetrics": {
        const res = await this.#bidiSend("script.evaluate", {
          expression: "({ vw: window.innerWidth, vh: window.innerHeight, px: window.scrollX, py: window.scrollY, cw: document.documentElement.scrollWidth, ch: document.documentElement.scrollHeight })",
          target: { context },
          awaitPromise: false,
        });
        const m = this.#unwrapRemoteValue(res?.result) || { vw: 1280, vh: 800, px: 0, py: 0, cw: 1280, ch: 800 };
        return {
          cssVisualViewport: { clientWidth: m.vw, clientHeight: m.vh, pageX: m.px, pageY: m.py },
          cssLayoutViewport: { clientWidth: m.vw, clientHeight: m.vh },
          cssContentSize: { width: m.cw, height: m.ch },
        };
      }
      case "Accessibility.getFullAXTree": {
        const res = await this.#bidiSend("script.evaluate", {
          expression: inpageAxTreeExpression(),
          target: { context },
          awaitPromise: false,
        });
        return this.#unwrapRemoteValue(res?.result) || { nodes: [] };
      }
      case "Runtime.evaluate": {
        const target = cmdParams.contextId ? { context, sandbox: "take_my_browser_isolated" } : { context };
        const res = await this.#bidiSend("script.evaluate", {
          expression: String(cmdParams.expression || ""),
          target,
          awaitPromise: Boolean(cmdParams.awaitPromise),
          userActivation: Boolean(cmdParams.userGesture),
        });
        if (res?.type === "exception") {
          return { exceptionDetails: { text: res.exceptionDetails?.text || "BiDi script exception" } };
        }
        return { result: { value: this.#unwrapRemoteValue(res?.result) } };
      }
      case "DOM.resolveNode":
        return { object: { objectId: `bidi-node:${cmdParams.backendNodeId}` } };
      case "DOM.focus": {
        await this.#bidiSend("script.evaluate", {
          expression: `(() => { const el = globalThis.__buAxNodes?.get(${Number(cmdParams.backendNodeId)}); if (el && el.focus) el.focus(); return true; })()`,
          target: { context },
          awaitPromise: false,
        });
        return {};
      }
      case "DOM.scrollIntoViewIfNeeded": {
        await this.#bidiSend("script.evaluate", {
          expression: `(() => { const el = globalThis.__buAxNodes?.get(${Number(cmdParams.backendNodeId)}); if (el && el.scrollIntoView) el.scrollIntoView({ block: "center" }); return true; })()`,
          target: { context },
          awaitPromise: false,
        });
        return {};
      }
      case "DOM.getBoxModel": {
        const res = await this.#bidiSend("script.evaluate", {
          expression: `(() => { const el = globalThis.__buAxNodes?.get(${Number(cmdParams.backendNodeId)}); if (!el) return null; const r = el.getBoundingClientRect(); return [r.left, r.top, r.right, r.top, r.right, r.bottom, r.left, r.bottom]; })()`,
          target: { context },
          awaitPromise: false,
        });
        const quad = this.#unwrapRemoteValue(res?.result);
        return quad ? { model: { border: quad, content: quad } } : {};
      }
      case "Runtime.callFunctionOn": {
        const oid = String(cmdParams.objectId || "");
        const bid = oid.startsWith("bidi-node:") ? Number(oid.slice("bidi-node:".length)) : null;
        const argsList = Array.isArray(cmdParams.arguments) ? cmdParams.arguments.map((a) => JSON.stringify(a?.value)).join(",") : "";
        const expr = `(() => { const el = globalThis.__buAxNodes?.get(${bid}); return (${cmdParams.functionDeclaration}).call(el${argsList ? `, ${argsList}` : ""}); })()`;
        const res = await this.#bidiSend("script.evaluate", { expression: expr, target: { context }, awaitPromise: false });
        return { result: { value: this.#unwrapRemoteValue(res?.result) } };
      }
      case "Input.insertText": {
        const text = String(cmdParams.text || "");
        const actions = [];
        for (const ch of text) {
          actions.push({ type: "keyDown", value: ch }, { type: "keyUp", value: ch });
        }
        await this.#bidiSend("input.performActions", {
          context,
          actions: [{ type: "key", id: "kbd", actions }],
        });
        return {};
      }
      case "Input.dispatchMouseEvent": {
        const x = Math.round(Number(cmdParams.x ?? this.lastMouse.x));
        const y = Math.round(Number(cmdParams.y ?? this.lastMouse.y));
        this.lastMouse = { x, y };
        const ptrActions = [];
        if (cmdParams.type === "mouseWheel") {
          await this.#bidiSend("input.performActions", {
            context,
            actions: [{
              type: "wheel",
              id: "wheel",
              actions: [{ type: "scroll", x, y, deltaX: Number(cmdParams.deltaX || 0), deltaY: Number(cmdParams.deltaY || 0) }],
            }],
          });
          return {};
        }
        ptrActions.push({ type: "pointerMove", x, y });
        const btn = cmdParams.button === "right" ? 2 : (cmdParams.button === "middle" ? 1 : 0);
        if (cmdParams.type === "mousePressed") ptrActions.push({ type: "pointerDown", button: btn });
        if (cmdParams.type === "mouseReleased") ptrActions.push({ type: "pointerUp", button: btn });
        await this.#bidiSend("input.performActions", {
          context,
          actions: [{ type: "pointer", id: "mouse", parameters: { pointerType: "mouse" }, actions: ptrActions }],
        });
        return {};
      }
      case "Input.dispatchKeyEvent": {
        const keyVal = cmdParams.text || (cmdParams.key === "Enter" ? "\uE007" : (cmdParams.key === "Tab" ? "\uE004" : (cmdParams.key === "Escape" ? "\uE00C" : String(cmdParams.key || ""))));
        if (!keyVal) return {};
        const actionType = cmdParams.type === "keyUp" ? "keyUp" : "keyDown";
        await this.#bidiSend("input.performActions", {
          context,
          actions: [{ type: "key", id: "kbd", actions: [{ type: actionType, value: keyVal }] }],
        });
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
          type: "bidi",
          family: "firefox",
          name: `WebDriver BiDi (${this.browserName})`,
          batch: true,
          isolatedWorld: false,
          visibilityGuard: false,
        });
      case "getTabs": {
        const tree = await this.#bidiSend("browsingContext.getTree", {});
        const out = [];
        for (const ctx of tree?.contexts ?? []) {
          const url = ctx.url || "about:blank";
          if (!isExposedUrl(url)) continue;
          const tid = this.#ensureNumericTabId(ctx.context);
          out.push({ id: tid, url, title: "", active: out.length === 0, owned: true, origin: "agent" });
        }
        return out;
      }
      case "createTab": {
        const created = await this.#bidiSend("browsingContext.create", { type: "tab", background: true })
          .catch(() => this.#bidiSend("browsingContext.create", { type: "tab" }));
        const tid = this.#ensureNumericTabId(created.context);
        if (params.url && params.url !== "about:blank") {
          await this.#execCdpShim(tid, "Page.navigate", { url: params.url });
        }
        return { id: tid, url: params.url || "about:blank", title: "", active: false, owned: true, origin: "agent" };
      }
      case "closeTab": {
        const tid = Number(params.tabId);
        await this.#execCdpShim(tid, "Page.close", {}).catch(() => {});
        const ctx = this.tabIdToContext.get(tid);
        this.tabIdToContext.delete(tid);
        if (ctx) this.contextToTabId.delete(ctx);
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
          try {
            const out = await this.#execCdpShim(tabId, cmd.method, cmdParams);
            const nextId = out?.object?.objectId ?? out?.result?.objectId;
            if (typeof nextId === "string" && nextId) lastObjectId = nextId;
            results.push(out);
          } catch (err) {
            if (cmd.ignoreError) results.push({ error: err.message });
            else throw err;
          }
        }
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
      // Ignore close errors.
    }
  }
}
