import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { createTabHandlers } from "../src/backend-tabs.js";
import { BridgeBrowser } from "../src/bridge-browser.js";
import { createStandaloneServer } from "../src/server.js";
import { assertReadOnly } from "../src/read-only.js";
import {
  LOCATOR_RUNTIME_VERSION,
  locatorExpression,
  locatorResolveNodeExpression,
  locatorRuntimeInstallExpression,
} from "../src/locators.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

function makeEvent() {
  const listeners = new Set();
  return {
    addListener(fn) { listeners.add(fn); },
    removeListener(fn) { listeners.delete(fn); },
    async emit(...args) {
      for (const fn of [...listeners]) await fn(...args);
    },
  };
}

test("Wave 13 P0: background.js retries transient Chrome tab-strip errors, makes closeTab/detach idempotent, and prunes dead tabs in groupTabs", async () => {
  const onMessage = makeEvent();
  const onDisconnect = makeEvent();
  const onRemoved = makeEvent();
  const replies = [];
  const events = [];
  const openTabs = new Map();
  let nextTabId = 10;
  let createTransientLeft = 2;
  let groupTransientLeft = 2;
  let closeTransientLeft = 1;
  let detachCalls = 0;

  const pending = new Map();
  const port = {
    onMessage,
    onDisconnect,
    postMessage(msg) {
      if (msg?.event) {
        events.push(msg);
      } else {
        replies.push(msg);
        const waiter = pending.get(msg?.id);
        if (waiter) {
          pending.delete(msg.id);
          waiter(msg);
        }
      }
    },
    disconnect() {},
  };

  const chrome = {
    runtime: {
      id: "ext-w13",
      connectNative() { return port; },
      onMessage: makeEvent(),
      lastError: null,
    },
    storage: {
      local: {
        async get() { return {}; },
        async set() {},
      },
    },
    action: {
      onClicked: makeEvent(),
      setBadgeText: async () => {},
      setBadgeBackgroundColor: async () => {},
      setTitle: async () => {},
    },
    windows: {
      getLastFocused: async () => ({ id: 1 }),
      onFocusChanged: makeEvent(),
      onRemoved: makeEvent(),
    },
    tabs: {
      onRemoved,
      onCreated: makeEvent(),
      onUpdated: makeEvent(),
      onActivated: makeEvent(),
      create: async (opts) => {
        if (createTransientLeft > 0) {
          createTransientLeft -= 1;
          throw new Error("Tabs cannot be edited right now (user may be dragging a tab).");
        }
        const id = nextTabId++;
        const tab = { id, windowId: opts.windowId ?? 1, url: opts.url ?? "about:blank", title: "Blank", active: false };
        openTabs.set(id, tab);
        return tab;
      },
      get: async (id) => {
        const t = openTabs.get(id);
        if (!t) throw new Error(`No tab with id: ${id}.`);
        return t;
      },
      remove: async (id) => {
        if (closeTransientLeft > 0) {
          closeTransientLeft -= 1;
          throw new Error("Tabs cannot be edited right now (user may be dragging a tab).");
        }
        if (!openTabs.has(id)) throw new Error(`No tab with id: ${id}.`);
        openTabs.delete(id);
      },
      group: async ({ tabIds }) => {
        if (groupTransientLeft > 0) {
          groupTransientLeft -= 1;
          throw new Error("Tabs cannot be edited right now (user may be dragging a tab).");
        }
        return 700 + tabIds.length;
      },
      ungroup: async () => {},
    },
    tabGroups: {
      onRemoved: makeEvent(),
      get: async (id) => ({ id, windowId: 1, title: "Work", color: "blue", collapsed: false }),
      update: async () => {},
      query: async () => [],
    },
    debugger: {
      onEvent: makeEvent(),
      onDetach: makeEvent(),
      attach: async () => {},
      detach: async ({ tabId }) => {
        detachCalls += 1;
        throw new Error(`Debugger is not attached to the tab with id: ${tabId}.`);
      },
      sendCommand: async () => ({}),
    },
  };

  let reqId = 1;
  async function req(msg) {
    const id = reqId++;
    const replyPromise = new Promise((resolve) => pending.set(id, resolve));
    await onMessage.emit({ id, ...msg });
    return await replyPromise;
  }

  let stopped = false;
  const fastSetTimeout = (fn) => {
    if (stopped) return 0;
    const t = globalThis.setTimeout(() => {
      if (!stopped) fn();
    }, 1);
    t.unref?.();
    return t;
  };
  const source = await readFile(new URL("../extension/background.js", import.meta.url), "utf8");
  runInNewContext(source, { chrome, console, Promise, URL, setTimeout: fastSetTimeout, clearTimeout });
  await new Promise((r) => setTimeout(r, 10));

  try {
    // 1. createBlankTab recovers from 2 transient tab-strip drag errors
    const t1 = await req({ method: "createBlankTab" });
    assert.equal(t1.ok, true, JSON.stringify(t1));
    assert.equal(createTransientLeft, 0);
    const t2 = await req({ method: "createBlankTab" });
    assert.equal(t2.ok, true);

    // 2. Simulate user closing t2 -> onTabRemoved emitted and groupTabs with pruneUnowned succeeds for t1
    openTabs.delete(t2.value.id);
    await onRemoved.emit(t2.value.id);
    assert.ok(events.some((e) => e.event === "onTabRemoved" && e.tabId === t2.value.id));

    const grp = await req({
      method: "groupTabs",
      details: { tabIds: [t1.value.id, t2.value.id], title: "Dev", color: "blue", pruneUnowned: true },
    });
    assert.equal(grp.ok, true, JSON.stringify(grp));
    assert.equal(groupTransientLeft, 0);
    assert.deepEqual([...grp.value.prunedTabIds], [t2.value.id]);

    // 3. attach + idempotent detach when debugger already detached
    const att = await req({ method: "attach", tabId: t1.value.id });
    assert.equal(att.ok, true);
    const det = await req({ method: "detach", tabId: t1.value.id });
    assert.equal(det.ok, true, JSON.stringify(det));
    assert.equal(detachCalls, 1);

    // 4. closeTab retries transient error, and second closeTab on already-closed tab is idempotent
    const cl1 = await req({ method: "closeTab", tabId: t1.value.id });
    assert.equal(cl1.ok, true, JSON.stringify(cl1));
    assert.equal(closeTransientLeft, 0);
    const cl2 = await req({ method: "closeTab", tabId: t1.value.id });
    assert.equal(cl2.ok, true, JSON.stringify(cl2));
  } finally {
    stopped = true;
    await onDisconnect.emit();
  }
});

test("Wave 13 P0: backend-tabs handles onTabRemoved, deferred nameSession, and benign cleanup errors without AggregateError", async () => {
  let emitEvent = () => {};
  let nextId = 1;
  const alive = new Set();
  const groupCalls = [];
  const driver = {
    async createBlankTab() {
      const id = nextId++;
      alive.add(id);
      return { id, url: "about:blank", title: "Blank", active: false };
    },
    async readTab(id) {
      return alive.has(id) ? { id, url: "about:blank", title: "Blank", active: false } : null;
    },
    async closeTab(id) {
      if (!alive.has(id)) throw new Error(`No tab with id: ${id}.`);
      alive.delete(id);
    },
    async releaseTab() {},
    async attach() {},
    async detach(id) {
      if (!alive.has(id)) throw new Error(`Debugger is not attached to the tab with id: ${id}.`);
    },
    async execute() { return {}; },
    async executeBatch() { return { results: [] }; },
    async groupTabs(tabIds, opts) {
      groupCalls.push({ tabIds: [...tabIds], opts });
      return { groupId: 91, supported: true };
    },
    onEvent(listener) { emitEvent = listener; },
  };

  const handlers = createTabHandlers(driver, { name: "Test", version: "5.0.2" });
  const ac = new AbortController();
  const notified = [];
  const call = (method, params = {}) => handlers.get(method)(
    { session_id: "s1", turn_id: "t1", ...params },
    ac.signal,
    (m, p) => notified.push({ m, p }),
  );

  const info = await call("getInfo");
  assert.equal(info.apiSupportOverrides["Bridge.attachInspectionDomains"], true);

  // Calling nameSession BEFORE creating any tab succeeds without error
  const preNamed = await call("nameSession", { name: "Launch", color: "blue" });
  assert.equal(preNamed.groupedTabs, 0);
  assert.equal(preNamed.supported, true);

  const tab1 = await call("createTab");
  const tab2 = await call("createTab");
  await call("attach", { tabId: tab1.id });
  await call("attach", { tabId: tab2.id });
  assert.equal(groupCalls.at(-1).opts.pruneUnowned, true);

  // User closes tab2 externally -> backend prunes tab2 via onTabRemoved
  alive.delete(tab2.id);
  emitEvent("onTabRemoved", tab2.id, { tabId: tab2.id });
  assert.ok(notified.some((e) => e.m === "onTabRemoved"));

  // Simulate tab1 also disappearing right before turnEnded -> cleanTabs must NOT throw AggregateError
  alive.delete(tab1.id);
  await assert.doesNotReject(() => call("turnEnded"));
});

test("Wave 13 P1: tabs.list defaults to owned tabs, tabs.close works, markHandoff is sync+awaitable, unawaited Promise warns, and multi-tab errors attach failing tab AX state", async () => {
  const closedTabs = [];
  const stateByTab = new Map([
    [1, { url: "https://tab1.example", title: "Tab One", button: "First Tab Button" }],
    [2, { url: "https://tab2.example", title: "Tab Two", button: "Second Tab Button" }],
  ]);
  const ownedSet = new Set([1, 2]);
  const tabsTable = () => [
    ...[...ownedSet].map((id) => ({
      id,
      url: stateByTab.get(id)?.url ?? "about:blank",
      title: stateByTab.get(id)?.title ?? "Blank",
      active: id === 1,
      owned: true,
      origin: "agent",
    })),
    { id: 99, url: "https://mail.google.com/mail/u/0/#inbox", title: "Private Gmail", active: false, owned: false, origin: "user" },
  ];

  const request = async (method, params = {}) => {
    if (method === "getInfo") {
      return {
        type: "extension",
        name: "Mock",
        version: "5.0.2",
        apiSupportOverrides: {
          "Bridge.attachFocusAndPage": true,
          "Bridge.attachInspectionDomains": true,
        },
      };
    }
    if (method === "getTabs") return tabsTable().filter((t) => t.owned);
    if (method === "getUserTabs") return tabsTable();
    if (method === "createTab") {
      const id = ownedSet.has(2) ? 3 : 2;
      ownedSet.add(id);
      stateByTab.set(id, { url: `https://tab${id}.example`, title: `Tab ${id}`, button: `Button ${id}` });
      return { id, url: "about:blank", title: "Blank", active: false };
    }
    if (method === "attach" || method === "detach" || method === "navigateTab" || method === "markTabs" || method === "turnEnded") {
      return { ok: true };
    }
    if (method === "executeCdp") {
      const tabId = params?.target?.tabId ?? params?.tabId;
      const cdpMethod = params?.method;
      const cdpParams = params?.commandParams ?? params?.params;
      const meta = stateByTab.get(tabId) ?? { url: "about:blank", title: "Blank", button: "Btn" };
      if (cdpMethod === "Page.close") {
        closedTabs.push(tabId);
        ownedSet.delete(tabId);
        return {};
      }
      if (cdpMethod === "Accessibility.getFullAXTree") {
        return {
          nodes: [
            { nodeId: "1", role: { value: "RootWebArea" }, name: { value: meta.title }, backendDOMNodeId: 1, childIds: ["2"] },
            { nodeId: "2", parentId: "1", role: { value: "button" }, name: { value: meta.button }, backendDOMNodeId: 20 + tabId },
          ],
        };
      }
      if (cdpMethod === "Page.getFrameTree") {
        return { frameTree: { frame: { id: `f-${tabId}`, url: meta.url }, childFrames: [] } };
      }
      if (cdpMethod === "Runtime.evaluate") {
        const expr = String(cdpParams?.expression || "");
        if (expr === "document.visibilityState") return { result: { value: "visible" } };
        if (expr === "location.href") return { result: { value: meta.url } };
        if (expr === "document.title") return { result: { value: meta.title } };
        if (expr === "document.readyState") return { result: { value: "complete" } };
        if (expr.includes("missing-on-tab2")) {
          return { result: { value: { error: "Locator did not match any element: css=#missing-on-tab2", code: "not_found", retryable: false } } };
        }
        return { result: { value: { title: meta.title, url: meta.url } } };
      }
      return {};
    }
    return {};
  };

  const browser = new BridgeBrowser({
    request,
    close: async () => {},
    sessionId: "s-w13",
    turnId: "t-w13",
    info: {
      type: "extension",
      name: "Mock",
      version: "5.0.2",
      apiSupportOverrides: {
        "BrowserUser.openTabs": true,
        "Bridge.attachFocusAndPage": true,
        "Bridge.attachInspectionDomains": true,
      },
    },
  });
  browser.ownedTabs.add(1);
  browser.ownedTabs.add(2);
  browser.tabs.set(1, { id: 1, url: "https://tab1.example", title: "Tab One", active: true });
  browser.tabs.set(2, { id: 2, url: "https://tab2.example", title: "Tab Two", active: false });
  browser.activeTabId = 1;

  const server = createStandaloneServer({ getBrowser: async () => browser, resetBrowser: async () => {} });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-w13", version: "1.0.0" });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  try {
    // 1. tabs.list defaults to session-owned tabs only; includeUserTabs: true shows Gmail tab 99
    const listRes = await client.callTool({
      name: "browser_run",
      arguments: {
        tab_id: "1",
        end_turn: false,
        return_state: "none",
        code: `
          const defaultList = await browser.tabs.list();
          const allList = await browser.tabs.list({ includeUserTabs: true });
          const syncHandoff = page.markHandoff();
          const asyncHandoff = await page.markDeliverable().catch(() => null);
          return {
            defaultIds: defaultList.map((t) => t.id),
            allIds: allList.map((t) => t.id),
            syncMode: syncHandoff.mode,
            asyncMode: asyncHandoff.mode,
          };
        `,
      },
    });
    assert.notEqual(listRes.isError, true, JSON.stringify(listRes));
    const parsed = JSON.parse(listRes.content[0].text).result;
    assert.deepEqual(parsed.defaultIds, ["1", "2"]);
    assert.deepEqual(parsed.allIds, ["1", "2", "99"]);
    assert.equal(parsed.syncMode, "handoff");
    assert.equal(parsed.asyncMode, "deliverable");

    // 2. Unawaited Promise inside return value emits clear warning without unhandledRejection
    const warnRes = await client.callTool({
      name: "browser_run",
      arguments: {
        return_state: "none",
        code: `return { url: page.url() };`,
      },
    });
    assert.notEqual(warnRes.isError, true, JSON.stringify(warnRes));
    const warnPayload = JSON.parse(warnRes.content[0].text);
    assert.ok(Array.isArray(warnPayload.warnings) && warnPayload.warnings.length === 1);
    assert.match(warnPayload.warnings[0], /unawaited Promise at url/i);

    // 3. Multi-tab error: action fails on tab2 -> attached <ax_state> is from Tab Two, NOT Tab One!
    const errRes = await client.callTool({
      name: "browser_run",
      arguments: {
        return_state: "diff",
        code: `
          const tab2 = await browser.tabs.get("2");
          await tab2.locator("#missing-on-tab2").click({ timeout: 0 });
        `,
      },
    });
    assert.equal(errRes.isError, true);
    const errText = errRes.content[0].text;
    assert.match(errText, /Title: Tab Two/);
    assert.match(errText, /Second Tab Button/);
    assert.doesNotMatch(errText, /First Tab Button/);

    // 4. browser.tabs.close(tab2) closes tab 2 cleanly
    const closeRes = await client.callTool({
      name: "browser_run",
      arguments: {
        return_state: "none",
        code: `
          const tab2 = await browser.tabs.get("2");
          return await browser.tabs.close(tab2);
        `,
      },
    });
    assert.notEqual(closeRes.isError, true, JSON.stringify(closeRes));
    assert.deepEqual(closedTabs, [2]);
  } finally {
    await client.close();
    await server.close();
  }
});

function makeRichDom({ hitFn } = {}) {
  const all = [];
  let doc = null;
  class HTMLElement {
    constructor(tag = "div") {
      this.nodeType = 1;
      this.tagName = tag.toUpperCase();
      this.children = [];
      this.parentNode = null;
      this.parentElement = null;
      this._attrs = new Map();
      this._style = { display: "block", visibility: "visible", opacity: "1", position: "static", zIndex: "auto", pointerEvents: "auto" };
      this._box = { x: 0, y: 0, width: 100, height: 30 };
      this.id = "";
      this.className = "";
      this.innerText = "";
      this.textContent = "";
      this.ownerDocument = doc;
      this.isConnected = true;
      this.clicked = 0;
    }
    getAttribute(k) { return this._attrs.has(k) ? this._attrs.get(k) : null; }
    setAttribute(k, v) {
      this._attrs.set(k, String(v));
      if (k === "id") this.id = String(v);
      if (k === "class") this.className = String(v);
    }
    hasAttribute(k) { return this._attrs.has(k); }
    getBoundingClientRect() {
      const b = this._box;
      return { x: b.x, y: b.y, left: b.x, top: b.y, right: b.x + b.width, bottom: b.y + b.height, width: b.width, height: b.height };
    }
    scrollIntoView() {}
    focus() {}
    click() {
      this.clicked += 1;
      if (this.type === "radio" || this.type === "checkbox") this.checked = true;
    }
    dispatchEvent() {}
    getRootNode() { return doc; }
    contains(other) {
      for (let cur = other; cur; cur = cur.parentNode) {
        if (cur === this) return true;
      }
      return false;
    }
    matches(sel) {
      const parts = sel.split(",").map((s) => s.trim()).filter(Boolean);
      return parts.some((p) => {
        if (p === "*") return true;
        if (p.startsWith("#")) return this.id === p.slice(1);
        if (p.startsWith(".")) return this.className.split(/\s+/).includes(p.slice(1));
        const attrOnly = /^\[([a-zA-Z0-9_-]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]$/.exec(p);
        if (attrOnly) {
          const val = this.getAttribute(attrOnly[1]);
          const expected = attrOnly[2] ?? attrOnly[3] ?? attrOnly[4];
          return expected === undefined ? val !== null : val === expected;
        }
        const tagAttr = /^([a-zA-Z0-9_-]+)\[([a-zA-Z0-9_-]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]$/.exec(p);
        if (tagAttr) {
          if (this.tagName.toLowerCase() !== tagAttr[1].toLowerCase()) return false;
          const val = this.getAttribute(tagAttr[2]);
          const expected = tagAttr[3] ?? tagAttr[4] ?? tagAttr[5];
          return expected === undefined ? val !== null : val === expected;
        }
        return this.tagName.toLowerCase() === p.toLowerCase();
      });
    }
    closest(sel) {
      for (let cur = this; cur && cur.nodeType === 1; cur = cur.parentElement) {
        if (cur.matches(sel)) return cur;
      }
      return null;
    }
    appendChild(child) {
      child.parentNode = this;
      child.parentElement = this;
      this.children.push(child);
      if (!all.includes(child)) all.push(child);
      return child;
    }
    querySelectorAll(sel) {
      return all.filter((el) => el !== this && this.contains(el) && el.matches(sel));
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
  }
  class HTMLInputElement extends HTMLElement {
    constructor(type = "text") {
      super("input");
      this.type = type;
      this.value = "";
      this.checked = false;
      this.labels = [];
      this._attrs.set("type", type);
    }
  }
  class HTMLTextAreaElement extends HTMLElement {
    constructor() { super("textarea"); this.value = ""; }
  }
  class HTMLButtonElement extends HTMLElement {
    constructor() { super("button"); }
  }
  class HTMLSelectElement extends HTMLElement {
    constructor() { super("select"); this.options = []; }
  }
  class Event {
    constructor(type, init = {}) { this.type = type; Object.assign(this, init); }
  }

  const body = new HTMLElement("body");
  const documentElement = new HTMLElement("html");
  body.parentElement = documentElement;
  body.parentNode = documentElement;

  doc = {
    nodeType: 9,
    body,
    documentElement,
    visibilityState: "visible",
    defaultView: null,
    activeElement: body,
    querySelectorAll(sel) { return all.filter((el) => el.matches(sel)); },
    querySelector(sel) { return all.find((el) => el.matches(sel)) ?? null; },
    getElementById(id) { return all.find((el) => el.id === id) ?? null; },
    elementFromPoint(x, y) { return hitFn ? hitFn(x, y) : null; },
  };
  body.ownerDocument = doc;
  documentElement.ownerDocument = doc;

  const win = {
    innerWidth: 1280,
    innerHeight: 800,
    document: doc,
    getComputedStyle(el) { return el._style; },
    HTMLElement,
    HTMLInputElement,
    HTMLTextAreaElement,
    HTMLButtonElement,
    HTMLSelectElement,
    Event,
    CSS: { escape: (s) => String(s).replace(/"/g, '\\"') },
  };
  doc.defaultView = win;

  const ctx = {
    window: win,
    document: doc,
    HTMLElement,
    HTMLInputElement,
    HTMLTextAreaElement,
    HTMLButtonElement,
    HTMLSelectElement,
    Event,
    CSS: win.CSS,
    getComputedStyle: win.getComputedStyle,
  };
  return { ctx, doc, body, HTMLElement, HTMLInputElement, HTMLButtonElement, all };
}

test("Wave 13 P2 & P3: sr-only radio label/force click, contenteditable placeholder, fixed modal overlay, visible-only resolveNode, Tagline primary-label tie-break, and read-only checkValidity", () => {
  assert.equal(LOCATOR_RUNTIME_VERSION, 14);

  // Fix #12: read-only checkValidity allowed, reportValidity blocked
  assert.doesNotThrow(() => assertReadOnly("document.querySelector('form').checkValidity()"));
  assert.throws(() => assertReadOnly("document.querySelector('form').reportValidity()"), /reportValidity/);

  let currentHit = null;
  const { ctx, body, HTMLElement, HTMLInputElement, HTMLButtonElement } = makeRichDom({
    hitFn: (x, y) => (typeof currentHit === "function" ? currentHit(x, y) : currentHit),
  });

  // Fix #9a: sr-only radio (0x0) wrapped in visible <label> resolves to <label> center
  const label = new HTMLElement("label");
  label.textContent = "MCP";
  label.innerText = "MCP";
  label._box = { x: 40, y: 100, width: 180, height: 32 };
  const srRadio = new HTMLInputElement("radio");
  srRadio._box = { x: 40, y: 100, width: 0, height: 0 };
  srRadio.labels = [label];
  label.appendChild(srRadio);
  body.appendChild(label);

  currentHit = label;
  runInNewContext(locatorRuntimeInstallExpression(), ctx);
  const radioRes = runInNewContext(
    locatorExpression('role=radio[name="MCP"]', { mutation: "point" }),
    ctx,
  );
  assert.equal(radioRes.error, undefined, JSON.stringify(radioRes));
  assert.equal(radioRes.x, 130);
  assert.equal(radioRes.y, 116);
  assert.equal(radioRes.visibilityState, "visible");

  // Fix #9b: truly 0x0 radio without visible label + force: true falls back to DOM click
  const orphanRadio = new HTMLInputElement("radio");
  orphanRadio.id = "orphan-radio";
  orphanRadio.setAttribute("aria-label", "Orphan");
  orphanRadio._box = { x: 0, y: 0, width: 0, height: 0 };
  body.appendChild(orphanRadio);
  const forcedRes = runInNewContext(
    locatorExpression("css=#orphan-radio", { mutation: "point", force: true }),
    ctx,
  );
  assert.equal(forcedRes.domClicked, true);
  assert.equal(orphanRadio.clicked, 1);

  // Fix #10a: X DraftJS contenteditable covered by sibling placeholder <span>
  const editorWrap = new HTMLElement("div");
  editorWrap._box = { x: 20, y: 200, width: 400, height: 80 };
  const placeholderSpan = new HTMLElement("span");
  placeholderSpan.textContent = "Add another post";
  placeholderSpan._box = { x: 28, y: 210, width: 160, height: 24 };
  const textbox = new HTMLElement("div");
  textbox.setAttribute("role", "textbox");
  textbox.setAttribute("contenteditable", "true");
  textbox.setAttribute("aria-label", "Post text");
  textbox.isContentEditable = true;
  textbox._box = { x: 20, y: 200, width: 400, height: 80 };
  editorWrap.appendChild(placeholderSpan);
  editorWrap.appendChild(textbox);
  body.appendChild(editorWrap);

  currentHit = placeholderSpan;
  const xRes = runInNewContext(
    locatorExpression('role=textbox[name="Post text"]', { mutation: "point" }),
    ctx,
  );
  assert.equal(xRes.error, undefined, JSON.stringify(xRes));
  assert.equal(xRes.x, 220);

  // Fix #10b: Tailwind fixed inset-0 z-50 modal (without role="dialog") prioritized over background button
  const bgBtn = new HTMLButtonElement();
  bgBtn.id = "bg-sched";
  bgBtn.innerText = "Schedule launch";
  bgBtn.textContent = "Schedule launch";
  bgBtn._box = { x: 50, y: 400, width: 140, height: 36 };
  body.appendChild(bgBtn);

  const modalWrap = new HTMLElement("div");
  modalWrap._style = { display: "block", visibility: "visible", opacity: "1", position: "fixed", zIndex: "50", pointerEvents: "auto" };
  modalWrap._box = { x: 100, y: 100, width: 500, height: 400 };
  const modalBtn = new HTMLButtonElement();
  modalBtn.id = "modal-sched";
  modalBtn.innerText = "Schedule launch";
  modalBtn.textContent = "Schedule launch";
  modalBtn._box = { x: 300, y: 360, width: 140, height: 36 };
  modalWrap.appendChild(modalBtn);
  body.appendChild(modalWrap);

  currentHit = (x, y) => (y < 390 ? modalBtn : modalWrap);
  const phBtnRes = runInNewContext(
    locatorExpression('role=button[name="Schedule launch"]', { mutation: "point" }),
    ctx,
  );
  assert.equal(phBtnRes.error, undefined, JSON.stringify(phBtnRes));
  assert.equal(phBtnRes.x, 370);
  assert.equal(phBtnRes.y, 378);

  // Fix #11a: locatorResolveNodeExpression filters hidden <main> views
  const mainHidden1 = new HTMLElement("main");
  mainHidden1.id = "m1";
  mainHidden1._style = { display: "none", visibility: "hidden", opacity: "0", position: "static", zIndex: "auto", pointerEvents: "auto" };
  mainHidden1._box = { x: 0, y: 0, width: 0, height: 0 };
  const mainVisible = new HTMLElement("main");
  mainVisible.id = "m2";
  mainVisible._box = { x: 0, y: 0, width: 900, height: 600 };
  const mainHidden2 = new HTMLElement("main");
  mainHidden2.id = "m3";
  mainHidden2._style = { display: "none", visibility: "hidden", opacity: "0", position: "static", zIndex: "auto", pointerEvents: "auto" };
  mainHidden2._box = { x: 0, y: 0, width: 0, height: 0 };
  body.appendChild(mainHidden1);
  body.appendChild(mainVisible);
  body.appendChild(mainHidden2);

  const resolvedMain = runInNewContext(locatorResolveNodeExpression("role=main"), ctx);
  assert.equal(resolvedMain.id, "m2");

  // Fix #11b: Product Hunt Tagline regex tie-break ignores helper text on Name input
  const nameLabel = new HTMLElement("label");
  nameLabel.textContent = "Name 15/40 Just the name. No taglines or emoji.";
  nameLabel.innerText = nameLabel.textContent;
  const nameInput = new HTMLInputElement("text");
  nameInput.id = "ph-name";
  nameInput.labels = [nameLabel];
  nameInput._box = { x: 20, y: 500, width: 300, height: 36 };
  nameLabel.appendChild(nameInput);
  body.appendChild(nameLabel);

  const taglineLabel = new HTMLElement("label");
  taglineLabel.textContent = "Tagline 0/60 Concise pitch for your launch";
  taglineLabel.innerText = taglineLabel.textContent;
  const taglineInput = new HTMLInputElement("text");
  taglineInput.id = "ph-tagline";
  taglineInput.labels = [taglineLabel];
  taglineInput._box = { x: 20, y: 560, width: 300, height: 36 };
  taglineLabel.appendChild(taglineInput);
  body.appendChild(taglineLabel);

  const fillRes = runInNewContext(
    locatorExpression("role=textbox[name=/Tagline/i]", { mutation: "fill", value: "Give any AI agent your real Chrome" }),
    ctx,
  );
  assert.equal(fillRes.error, undefined, JSON.stringify(fillRes));
  assert.equal(taglineInput.value, "Give any AI agent your real Chrome");
  assert.equal(nameInput.value, "");

  // Fix #13: data-placeholder & aria-placeholder on contenteditable (LinkedIn / Quill / Notion)
  const liEd = new HTMLElement("div");
  liEd.id = "li-editor";
  liEd.setAttribute("role", "textbox");
  liEd.setAttribute("contenteditable", "true");
  liEd.setAttribute("data-placeholder", "Share your thoughts ...");
  liEd.isContentEditable = true;
  liEd._box = { x: 20, y: 620, width: 400, height: 80 };
  body.appendChild(liEd);

  currentHit = liEd;
  const liByRole = runInNewContext(
    locatorExpression("role=textbox[name=/Share your thoughts/i]", { mutation: "point" }),
    ctx,
  );
  assert.equal(liByRole.error, undefined, JSON.stringify(liByRole));
  assert.equal(liByRole.x, 220);

  const liByPh = runInNewContext(
    locatorExpression('placeholder="Share your thoughts ..."', { mutation: "point" }),
    ctx,
  );
  assert.equal(liByPh.error, undefined, JSON.stringify(liByPh));
  assert.equal(liByPh.x, 220);
});

test("Wave 13.1: content-script.js avoids CSP-violating data: favicon mutation and background.js skips executeScript on loading/restricted tabs", async () => {
  const csSource = await readFile(new URL("../extension/content-script.js", import.meta.url), "utf8");
  assert.match(csSource, /function Et\(e,t\)\{return e==null\|\|t==null\?Rt\(\):Promise\.resolve\(\)\}/);

  const onMessage = makeEvent();
  const onDisconnect = makeEvent();
  const pending = new Map();
  let injectedCount = 0;
  const tabsById = new Map([
    [51, { id: 51, windowId: 1, url: "https://news.ycombinator.com/submit", status: "loading", active: false }],
    [52, { id: 52, windowId: 1, url: "chrome-error://chromewebdata/", status: "complete", active: false }],
  ]);

  const port = {
    onMessage,
    onDisconnect,
    postMessage(msg) {
      const waiter = pending.get(msg?.id);
      if (waiter) {
        pending.delete(msg.id);
        waiter(msg);
      }
    },
    disconnect() {},
  };
  const chrome = {
    runtime: { id: "ext-csp", connectNative: () => port, onMessage: makeEvent(), lastError: null },
    storage: { local: { async get() { return {}; }, async set() {} } },
    action: { onClicked: makeEvent(), setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {}, setTitle: async () => {} },
    windows: { getLastFocused: async () => ({ id: 1 }), onFocusChanged: makeEvent(), onRemoved: makeEvent() },
    tabs: {
      onRemoved: makeEvent(),
      onCreated: makeEvent(),
      onUpdated: makeEvent(),
      onActivated: makeEvent(),
      get: async (id) => tabsById.get(id),
      sendMessage: async () => { throw new Error("no receiver"); },
    },
    scripting: {
      executeScript: async () => {
        injectedCount += 1;
        return [{ result: true }];
      },
    },
    debugger: { onEvent: makeEvent(), onDetach: makeEvent(), attach: async () => {}, detach: async () => {}, sendCommand: async () => ({}) },
  };
  let reqId = 1;
  const req = async (msg) => {
    const id = reqId++;
    const p = new Promise((resolve) => pending.set(id, resolve));
    await onMessage.emit({ id, ...msg });
    return await p;
  };
  let stopped = false;
  const fastTimeout = (fn) => {
    if (stopped) return 0;
    const t = globalThis.setTimeout(() => { if (!stopped) fn(); }, 1);
    t.unref?.();
    return t;
  };

  const bgSource = await readFile(new URL("../extension/background.js", import.meta.url), "utf8");
  runInNewContext(bgSource, { chrome, console, Promise, URL, setTimeout: fastTimeout, clearTimeout });
  await new Promise((r) => setTimeout(r, 10));
  try {
    await req({ method: "claimTab", tabId: 51 });
    await req({ method: "attach", tabId: 51 });
    await req({ method: "claimTab", tabId: 52 }).catch(() => {});
    await new Promise((r) => setTimeout(r, 15));
    // Loading tab 51 must NOT trigger chrome.scripting.executeScript while status === "loading"
    assert.equal(injectedCount, 0);
  } finally {
    stopped = true;
    await onDisconnect.emit();
  }
});
