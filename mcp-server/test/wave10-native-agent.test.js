import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { WebSocketServer } from "ws";

import { buildAxState, formatAriaSnapshot } from "../src/ax-tree.js";
import { asciiKeyDescriptor, BridgeBrowser, parseKeyCombo } from "../src/bridge-browser.js";
import { DirectCdpDriver } from "../src/drivers/direct-cdp-driver.js";
import { LOCATOR_RUNTIME_VERSION, locatorExpression, locatorRuntimeInstallExpression } from "../src/locators.js";
import { BrowserScriptSession } from "../src/script-runner.js";
import { callLlm, warmLlmEndpoint } from "../src/agent/llm-client.js";
import { verifyLocalBrowserFamilies } from "../src/agent/multi-browser-probe.js";
import { runBrowserAgent } from "../src/agent/browser-agent.js";

test("adaptive AX collapsing preserves 24 options & 13 email rows while collapsing 250-row tables", () => {
  const options = Array.from({ length: 24 }, (_, i) => ({
    nodeId: `opt-${i}`,
    parentId: "sel",
    role: { value: "option" },
    name: { value: `Slot ${i}` },
    backendDOMNodeId: 100 + i,
  }));
  const rows = Array.from({ length: 13 }, (_, i) => ({
    nodeId: `row-${i}`,
    parentId: "tbl",
    role: { value: "row" },
    name: { value: `Starred Mail ${i}` },
    backendDOMNodeId: 300 + i,
  }));
  const smallNodes = [
    { nodeId: "root", role: { value: "RootWebArea" }, name: { value: "App" }, backendDOMNodeId: 1, childIds: ["sel", "tbl"] },
    { nodeId: "sel", parentId: "root", role: { value: "listbox" }, backendDOMNodeId: 2, childIds: options.map((o) => o.nodeId) },
    ...options,
    { nodeId: "tbl", parentId: "root", role: { value: "table" }, backendDOMNodeId: 3, childIds: rows.map((r) => r.nodeId) },
    ...rows,
  ];

  const state = buildAxState(smallNodes, { mode: "compact" });
  assert.ok(!state.lines.some((l) => l.includes("omitted")));
  assert.ok(state.lines.some((l) => l.includes('option "Slot 23"')));
  assert.ok(state.lines.some((l) => l.includes('row "Starred Mail 12"')));

  const aria = formatAriaSnapshot(smallNodes, { mode: "compact" });
  assert.doesNotMatch(aria.text, /omitted/);

  const bigRows = Array.from({ length: 250 }, (_, i) => ({
    nodeId: `br-${i}`,
    parentId: "bigtbl",
    role: { value: "row" },
    name: { value: `Incident ${i}` },
    backendDOMNodeId: 1000 + i,
  }));
  const bigNodes = [
    { nodeId: "root", role: { value: "RootWebArea" }, name: { value: "Grid" }, backendDOMNodeId: 1, childIds: ["bigtbl"] },
    { nodeId: "bigtbl", parentId: "root", role: { value: "table" }, backendDOMNodeId: 2, childIds: bigRows.map((r) => r.nodeId) },
    ...bigRows,
  ];
  const bigState = buildAxState(bigNodes, { mode: "compact" });
  assert.ok(bigState.lines.some((l) => l.includes("(+244 similar row items omitted)")));
  assert.ok(bigState.count <= 10);
});

test("selectOption falls back cleanly to custom ARIA listbox popup and setValue echoes value", async () => {
  const clickedIndices = [];
  const evalCalls = [];
  const browser = new BridgeBrowser({
    request: async (method, params = {}) => {
      if (method === "getTabs") return [{ id: 1, url: "https://cal.example/", title: "Cal", active: true }];
      if (method === "attach") return null;
      if (method === "executeCdp") {
        const m = params.method;
        const cp = params.commandParams || {};
        if (m === "DOM.resolveNode") return { object: { objectId: "obj-1" } };
        if (m === "Runtime.callFunctionOn") {
          const decl = String(cp.functionDeclaration || "");
          if (decl.includes("specList")) {
            return { exceptionDetails: { exception: { description: "Error: Target element is not a <select>" } } };
          }
          return { result: { value: { status: "done", value: "2024-09-20" } } };
        }
        if (m === "DOM.getBoxModel") {
          return { model: { border: [10, 10, 110, 10, 110, 40, 10, 40], content: [10, 10, 110, 10, 110, 40, 10, 40] } };
        }
        if (m === "Input.dispatchMouseEvent") {
          clickedIndices.push(cp.type);
          return {};
        }
        if (m === "Runtime.evaluate") {
          evalCalls.push(String(cp.expression || ""));
          return { result: { value: { found: true, matched: true, text: "7:45 PM" } } };
        }
      }
      return {};
    },
    close: async () => {},
  });
  browser.ownedTabs.add(1);
  browser.attached.add(1);
  browser.activeTabId = 1;
  browser.axCache.set(1, new Map([
    ["0", { backendDOMNodeId: 10, role: "combobox", name: "Start Time", frameId: null, sessionId: null, actions: [] }],
    ["1", { backendDOMNodeId: 11, role: "textbox", name: "Date", frameId: null, sessionId: null, actions: [] }],
  ]));

  const setRes = await browser.setValue(1, "2024-09-20", { tabId: 1 });
  assert.equal(setRes.value, "2024-09-20");

  const selRes = await browser.selectOption({ tabId: 1, elementIndex: 0, label: "7:45 PM" });
  assert.equal(selRes.ok, true);
  assert.deepEqual(selRes.selected, ["7:45 PM"]);
  assert.ok(clickedIndices.includes("mousePressed"));
  assert.ok(evalCalls.some((e) => e.includes('[role="option"]')));
});

test("browser.tabs.parallel runs background tabs concurrently without replacing currentTabId", async () => {
  const closed = [];
  const created = [];
  let nextId = 2;
  const session = new BrowserScriptSession();
  const mockBrowser = {
    activeTabId: 1,
    tabs: new Map([[1, { id: 1, url: "https://hub.example/", title: "Hub" }]]),
    async listTabs() {
      return [...mockBrowser.tabs.values()].map((t) => ({ tab_id: String(t.id), ...t }));
    },
    async newTab(url, opts = {}) {
      const id = nextId++;
      created.push({ id, url, activate: opts.activate });
      mockBrowser.tabs.set(id, { id, url, title: `Tab ${id}` });
      return { tab_id: String(id), url };
    },
    async closeTab(tabId) {
      closed.push(Number(tabId));
      mockBrowser.tabs.delete(Number(tabId));
    },
    async url(tabId) {
      return mockBrowser.tabs.get(Number(tabId ?? 1))?.url ?? "https://hub.example/";
    },
    async evaluate(_expr, opts = {}) {
      const tid = typeof opts === "object" ? (opts?.tabId ?? 1) : opts;
      return { value: `val:${tid}` };
    },
    drainNotifications() {
      return [];
    },
  };

  session.currentTabId = 1;
  const run = await session.run(mockBrowser, `
    const out = await browser.tabs.parallel(["https://a.example", "https://b.example"], async (tab, u) => {
      const v = await tab.evaluate("1");
      return { u, v };
    });
    return { out, activeId: browser.tabs.list ? (await page.url()) : null };
  `);

  assert.equal(String(session.currentTabId), "1");
  assert.equal(created.every((c) => c.activate === false), true);
  assert.deepEqual(closed.sort((a, b) => a - b), [2, 3]);
  assert.equal(run.value.out.length, 2);
  assert.equal(run.value.out[0].v, "val:2");
  assert.equal(run.value.out[1].v, "val:3");
});

test("callLlm and runBrowserAgent accumulate usage, TTFA, and execute browser_run tools at $0", async () => {
  const fakeFetch = async (_url, init) => {
    const reqBody = JSON.parse(init.body);
    assert.equal(reqBody.model, "deepseek-ai/DeepSeek-V4.1-Flash-1017");
    return new globalThis.Response(JSON.stringify({
      model: reqBody.model,
      choices: [{
        finish_reason: "tool_calls",
        message: {
          role: "assistant",
          content: "",
          tool_calls: [{
            id: "call_1",
            type: "function",
            function: { name: "browser_run", arguments: JSON.stringify({ code: "return { ok: true };" }) },
          }],
        },
      }],
      usage: { prompt_tokens: 900, completion_tokens: 45, prompt_tokens_details: { cached_tokens: 400 } },
    }), { status: 200, headers: { "content-type": "application/json" } });
  };

  const single = await callLlm({
    apiKey: "test-key",
    messages: [{ role: "user", content: "hi" }],
    fetchImpl: fakeFetch,
  });
  assert.equal(single.toolCalls[0].name, "browser_run");
  assert.equal(single.usage.uncachedInputTokens, 500);

  let turn = 0;
  const fakeBrowser = {
    activeTabId: 1,
    tabs: new Map([[1, { id: 1, url: "https://demo.example/", title: "Demo" }]]),
    async listTabs() { return [{ tab_id: "1", url: "https://demo.example/", title: "Demo", active: true }]; },
    async attach() {},
    async evaluate() { return { value: 123 }; },
    async getState() { return { tab_id: "1", axText: "<ax_state>\n0 heading \"Done\"\n</ax_state>", notifications: [] }; },
    async endTurn() { return { ok: true, closedTabs: [] }; },
    drainNotifications() { return []; },
    async close() {},
  };

  const res = await runBrowserAgent({
    prompt: "Check demo",
    browser: fakeBrowser,
    apiKey: "test-key",
    llmCall: async () => {
      turn += 1;
      if (turn === 1) {
        return {
          content: "",
          toolCalls: [{ id: "t1", name: "browser_run", parsedArgs: { ok: true, value: { code: "return await page.evaluate('123');" } } }],
          usage: { inputTokens: 800, cachedInputTokens: 0, uncachedInputTokens: 800, outputTokens: 30 },
          rawAssistantMessage: { role: "assistant", content: "", tool_calls: [{ id: "t1", type: "function", function: { name: "browser_run", arguments: "{}" } }] },
        };
      }
      return {
        content: "DONE 123",
        toolCalls: [],
        usage: { inputTokens: 950, cachedInputTokens: 600, uncachedInputTokens: 350, outputTokens: 12 },
        rawAssistantMessage: { role: "assistant", content: "DONE 123" },
      };
    },
  });

  assert.equal(res.ok, true);
  assert.equal(res.browserToolCalls, 1);
  assert.equal(res.toolErrors, 0);
  assert.equal(res.usage.inputTokens, 1750);
  assert.equal(res.usage.uncachedInputTokens, 1150);
  assert.equal(res.finalText, "DONE 123");
});

test("BridgeBrowser enriches unnamed icon buttons from SVG data-testid and leaves named controls untouched", async () => {
  const axNodes = [
    { nodeId: "root", role: { value: "RootWebArea" }, name: { value: "Inbox" }, backendDOMNodeId: 1, childIds: ["b1", "b2"] },
    { nodeId: "b1", parentId: "root", role: { value: "button" }, name: { value: "" }, backendDOMNodeId: 21 },
    { nodeId: "b2", parentId: "root", role: { value: "button" }, name: { value: "Refresh" }, backendDOMNodeId: 22 },
  ];
  let resolveCount = 0;
  const browser = new BridgeBrowser({
    request: async (method, params = {}) => {
      if (method === "getTabs") return [{ id: 1, url: "https://mail.example/", title: "Mail", active: true }];
      if (method === "attach") return null;
      if (method === "executeCdp") {
        const m = params.method;
        if (m === "Accessibility.getFullAXTree") return { nodes: axNodes };
        if (m === "Page.getFrameTree") return { frameTree: { frame: { id: "m", url: "https://mail.example/" } } };
        if (m === "DOM.resolveNode") {
          resolveCount += 1;
          return { object: { objectId: "obj-icon-21" } };
        }
        if (m === "Runtime.callFunctionOn") return { result: { value: "Delete" } };
      }
      return {};
    },
    close: async () => {},
  });

  const snap = await browser.ariaSnapshot({ tabId: 1, mode: "interactive", refs: true });
  assert.equal(resolveCount, 1);
  assert.match(snap.text, /- button "Delete" \[ref=\d+\]/);
  assert.match(snap.text, /- button "Refresh" \[ref=\d+\]/);
});

test("page.inspect() combines compact text+refs and DOM structure, and read-only allows logical-or local containers", async () => {
  const { assertReadOnly } = await import("../src/read-only.js");
  assert.doesNotThrow(() => assertReadOnly(`(() => {
    const b = {};
    for (let i = 0; i < 4; i++) {
      const k = "c" + (i % 2);
      b[k] = b[k] || { n: 0, sx: 0 };
      b[k].n++;
      b[k].sx += i;
    }
    return b;
  })()`));

  const session = new BrowserScriptSession();
  const mockBrowser = {
    activeTabId: 1,
    tabs: new Map([[1, { id: 1, url: "https://demo.example/", title: "Demo" }]]),
    async listTabs() { return [{ tab_id: "1", url: "https://demo.example/", title: "Demo", active: true }]; },
    async ariaSnapshot() { return { tab_id: "1", text: '- heading "Demo"\n- button "Go" [ref=1]' }; },
    async evaluate() {
      return {
        value: {
          url: "https://demo.example/",
          title: "Demo",
          canvases: [{ id: "c", x: 10, y: 20, width: 400, height: 300 }],
          scrollables: [{ selector: "#feed", tag: "div", scrollHeight: 1600, clientHeight: 400, scrollTop: 0 }],
        },
      };
    },
    drainNotifications() { return []; },
  };
  session.currentTabId = "1";
  const run = await session.run(mockBrowser, "return await page.inspect();");
  assert.equal(run.value.tab_id, "1");
  assert.equal(run.value.canvases.length, 1);
  assert.equal(run.value.scrollables[0].selector, "#feed");
  assert.equal("links" in run.value, false);
  assert.equal("controls" in run.value, false);
  assert.equal("iframes" in run.value, false);
  assert.match(run.value.aria, /button "Go" \[ref=1\]/);
});

test("asciiKeyDescriptor avoids VK_DELETE collision on punctuation and typeText uses Period vk=190", async () => {
  assert.deepEqual(asciiKeyDescriptor("."), { code: "Period", vk: 190, modifiers: 0 });
  assert.deepEqual(asciiKeyDescriptor("@"), { code: "Digit2", vk: 50, modifiers: 8 });
  assert.deepEqual(asciiKeyDescriptor("-"), { code: "Minus", vk: 189, modifiers: 0 });
  assert.deepEqual(asciiKeyDescriptor("/"), { code: "Slash", vk: 191, modifiers: 0 });
  assert.deepEqual(asciiKeyDescriptor("A"), { code: "KeyA", vk: 65, modifiers: 8 });
  assert.deepEqual(asciiKeyDescriptor("a"), { code: "KeyA", vk: 65, modifiers: 0 });
  assert.deepEqual(asciiKeyDescriptor("0"), { code: "Digit0", vk: 48, modifiers: 0 });

  const dispatched = [];
  const browser = new BridgeBrowser({
    request: async (method, params = {}) => {
      if (method === "getTabs") return [{ id: 1, url: "https://dine.example/", title: "Dine", active: true }];
      if (method === "attach") return null;
      if (method === "executeCdp") {
        if (params.method === "Input.dispatchKeyEvent") dispatched.push(params.commandParams);
        return {};
      }
      if (method === "executeCdpBatch") {
        for (const cmd of params.commands || []) {
          if (cmd.method === "Input.dispatchKeyEvent") dispatched.push(cmd.params);
        }
        return {};
      }
      return {};
    },
    close: async () => {},
  });
  browser.ownedTabs.add(1);
  browser.attached.add(1);
  browser.activeTabId = 1;

  await browser.typeText("a.b@c.com", { tabId: 1, keyEvents: true });
  const dotDown = dispatched.find((e) => e.type === "keyDown" && e.key === ".");
  assert.ok(dotDown);
  assert.equal(dotDown.windowsVirtualKeyCode, 190);
  assert.notEqual(dotDown.windowsVirtualKeyCode, 46);
  assert.equal(dotDown.code, "Period");
  const atDown = dispatched.find((e) => e.type === "keyDown" && e.key === "@");
  assert.ok(atDown);
  assert.equal(atDown.windowsVirtualKeyCode, 50);
  assert.equal(atDown.modifiers, 8);
});

test("locators support Playwright :has-text(), :text(), and :text-is() CSS pseudo-classes", () => {
  const buttons = [
    { tagName: "BUTTON", innerText: "Cancel Order", textContent: "Cancel Order", getAttribute: () => null, matches: (s) => s === "button" || s === "*" },
    { tagName: "BUTTON", innerText: "Lock Winning Bid", textContent: "Lock Winning Bid", getAttribute: () => null, matches: (s) => s === "button" || s === "*" },
  ];
  const items = [
    { tagName: "LI", innerText: "UdriverX $18", textContent: "UdriverX $18", getAttribute: () => null, matches: (s) => s === "li" || s === "*" },
    { tagName: "LI", innerText: "UdriverXL $29", textContent: "UdriverXL $29", getAttribute: () => null, matches: (s) => s === "li" || s === "*" },
  ];
  const all = [...buttons, ...items];
  const ctx = {
    CSS: { escape: (s) => String(s) },
    document: {
      nodeType: 9,
      querySelectorAll(sel) {
        if (sel === "button") return buttons;
        if (sel === "li") return items;
        if (sel === "*") return all;
        return [];
      },
    },
    window: {},
    getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1" }),
  };
  ctx.window = ctx;
  ctx.document.documentElement = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 40 }) };
  for (const el of all) {
    el.getBoundingClientRect = () => ({ left: 10, top: 10, width: 100, height: 30, right: 110, bottom: 40 });
    el.shadowRoot = null;
    el.disabled = false;
  }

  vm.runInNewContext(locatorRuntimeInstallExpression(), ctx);
  const runLoc = (sel) => vm.runInNewContext(locatorExpression(sel, { mutation: "eval", evalFn: "(el) => el.innerText" }), ctx);

  assert.equal(runLoc('button:has-text("Lock Winning Bid")').value, "Lock Winning Bid");
  assert.equal(runLoc("li:has-text('UdriverXL')").value, "UdriverXL $29");
  assert.equal(runLoc('button:text("cancel")').value, "Cancel Order");
  assert.equal(runLoc('li:text-is("udriverx $18")').value, "UdriverX $18");
});

test("locator.contentFrame() routes into frameLocator and inspect() surfaces overlays + scrollable sample", async () => {
  const frameClicks = [];
  const session = new BrowserScriptSession();
  const mockBrowser = {
    activeTabId: 1,
    tabs: new Map([[1, { id: 1, url: "https://vault.example/", title: "Vault" }]]),
    async listTabs() { return [{ tab_id: "1", url: "https://vault.example/", title: "Vault", active: true }]; },
    async locatorClick(selector, opts = {}) {
      frameClicks.push({ selector, frame: opts.frame });
      return { tab_id: "1", ok: true };
    },
    async ariaSnapshot() { return { tab_id: "1", text: '- dialog "Create event"\n  - textbox "Add title" [ref=1]' }; },
    async evaluate() {
      return {
        value: {
          url: "https://vault.example/",
          title: "Vault",
          canvases: [{ id: "circuit", x: 35, y: 130, width: 640, height: 360, clusters: [{ rgb: "32,160,64", cx: 120, cy: 200, x0: 100, y0: 180, x1: 140, y1: 220, n: 240 }] }],
          overlays: [{ role: "dialog", text: "Create event", buttons: ["Save"], inputs: [{ selector: "#loc", tag: "input", placeholder: "Add location" }] }],
          scrollables: [{ selector: "#rows", tag: "div", scrollHeight: 5000, clientHeight: 360, scrollTop: 0, sample: "TX-0001\nAPAC" }],
          fields: [{ selector: "#loc", tag: "input", placeholder: "Add location" }],
        },
      };
    },
    drainNotifications() { return []; },
  };
  session.currentTabId = "1";
  const run = await session.run(mockBrowser, `
    const insp = await page.inspect();
    await page.locator("iframe.signer").contentFrame().getByRole("button", { name: "Hold to Confirm" }).click();
    return insp;
  `);

  assert.equal(frameClicks.length, 1);
  assert.equal(frameClicks[0].frame, "iframe.signer");
  assert.equal(frameClicks[0].selector, 'role=button[name="Hold to Confirm"][exact=false]');
  assert.equal(run.value.canvases[0].clusters[0].rgb, "32,160,64");
  assert.equal(run.value.overlays[0].inputs[0].placeholder, "Add location");
  assert.equal(run.value.scrollables[0].sample, "TX-0001\nAPAC");
});

test("DirectCdpDriver.executeCdpBatch serializes Input.dispatchKeyEvent and runBrowserAgent defaults river reasoningEffort to low", async (t) => {
  let inflightKeyEvents = 0;
  let maxInflightKeyEvents = 0;
  const wss = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await new Promise((resolve) => wss.once("listening", resolve));

  wss.on("connection", (ws) => {
    ws.on("message", (raw) => {
      const msg = JSON.parse(String(raw));
      if (msg.method === "Target.setDiscoverTargets") return ws.send(JSON.stringify({ id: msg.id, result: {} }));
      if (msg.method === "Target.getTargets") {
        return ws.send(JSON.stringify({ id: msg.id, result: { targetInfos: [{ targetId: "T1", type: "page", url: "https://pipe.local/" }] } }));
      }
      if (msg.method === "Target.attachToTarget") return ws.send(JSON.stringify({ id: msg.id, result: { sessionId: "S1" } }));
      if (msg.method === "Input.dispatchKeyEvent") {
        inflightKeyEvents += 1;
        maxInflightKeyEvents = Math.max(maxInflightKeyEvents, inflightKeyEvents);
        setTimeout(() => {
          inflightKeyEvents -= 1;
          ws.send(JSON.stringify({ id: msg.id, result: {} }));
        }, 10);
        return;
      }
      ws.send(JSON.stringify({ id: msg.id, result: {} }));
    });
  });

  const { port } = wss.address();
  const driver = new DirectCdpDriver({ wsUrl: `ws://127.0.0.1:${port}`, browser: "chrome" });
  t.after(async () => {
    try { await driver.close(); } catch { /* ignore */ }
    for (const client of wss.clients) client.terminate();
    await new Promise((resolve) => wss.close(resolve));
  });
  await driver.connect();
  const tabs = await driver.request("getTabs");
  await driver.request("executeCdpBatch", {
    target: { tabId: tabs[0].id },
    commands: [
      { method: "Input.dispatchKeyEvent", commandParams: { type: "keyDown", key: "a" } },
      { method: "Input.dispatchKeyEvent", commandParams: { type: "keyUp", key: "a" } },
      { method: "Input.dispatchKeyEvent", commandParams: { type: "keyDown", key: "b" } },
      { method: "Input.dispatchKeyEvent", commandParams: { type: "keyUp", key: "b" } },
    ],
  });
  assert.equal(maxInflightKeyEvents, 1);

  let seenReasoning = null;
  const fakeBrowser = {
    activeTabId: 1,
    tabs: new Map([[1, { id: 1, url: "https://demo.example/", title: "Demo" }]]),
    async listTabs() { return [{ tab_id: "1", url: "https://demo.example/", title: "Demo", active: true }]; },
    async attach() {},
    async endTurn() { return { ok: true, closedTabs: [] }; },
    drainNotifications() { return []; },
    async close() {},
  };
  await runBrowserAgent({
    prompt: "noop",
    provider: "river",
    browser: fakeBrowser,
    apiKey: "k",
    llmCall: async (opts) => {
      seenReasoning = opts.reasoningEffort;
      return {
        content: "DONE",
        toolCalls: [],
        usage: { inputTokens: 10, cachedInputTokens: 0, uncachedInputTokens: 10, outputTokens: 2 },
        rawAssistantMessage: { role: "assistant", content: "DONE" },
      };
    },
  });
  assert.equal(seenReasoning, "low");
});

test("locators disambiguate opacity/offscreen/covered decoys from real unobstructed button while keeping strict 2-real ambiguity", () => {
  const styles = new Map();
  const makeBtn = (id, rect, opacity = "1") => {
    const node = {
      nodeType: 1,
      tagName: "BUTTON",
      id,
      innerText: "Confirm Purchase",
      textContent: "Confirm Purchase",
      getAttribute: () => null,
      matches: (s) => s === "button" || s === "*",
      getBoundingClientRect: () => ({ x: rect.left, y: rect.top, ...rect, right: rect.left + rect.width, bottom: rect.top + rect.height }),
      getRootNode: () => ctx.document,
      contains: (n) => n === node,
      closest: () => null,
      scrollIntoView: () => {},
      shadowRoot: null,
      disabled: false,
      ownerDocument: null,
    };
    styles.set(node, { display: "block", visibility: "visible", opacity });
    return node;
  };
  const shield = { nodeType: 1, tagName: "DIV", contains: () => false };
  const ghost = makeBtn("ghost", { left: 10, top: 10, width: 100, height: 30 }, "0.08");
  const offscreen = makeBtn("offscreen", { left: -9999, top: 10, width: 100, height: 30 }, "1");
  const covered = makeBtn("covered", { left: 10, top: 60, width: 100, height: 30 }, "1");
  const real1 = makeBtn("real1", { left: 200, top: 200, width: 120, height: 40 }, "1");
  const nodes = [ghost, offscreen, covered, real1];

  const ctx = {
    CSS: { escape: (s) => String(s) },
    innerWidth: 1280,
    innerHeight: 800,
    document: {
      nodeType: 9,
      documentElement: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 800 }) },
      querySelectorAll(sel) {
        if (sel === "button" || sel === "*") return nodes;
        return [];
      },
      elementFromPoint(x, y) {
        if (x >= 10 && x <= 110 && y >= 60 && y <= 90) return shield;
        if (x >= 200 && x <= 320 && y >= 200 && y <= 240) return real1;
        if (x >= 400 && x <= 520 && y >= 200 && y <= 240) return nodes[4] || null;
        return null;
      },
    },
    window: {},
    getComputedStyle: (el) => styles.get(el) || { display: "block", visibility: "visible", opacity: "1" },
  };
  ctx.window = ctx;
  for (const n of nodes) n.ownerDocument = ctx.document;

  vm.runInNewContext(locatorRuntimeInstallExpression(), ctx);
  const res1 = vm.runInNewContext(locatorExpression('button:has-text("Confirm Purchase")', { mutation: "point" }), ctx);
  assert.equal(res1.count, 1);
  assert.equal(Math.round(res1.x), 260);

  const real2 = makeBtn("real2", { left: 400, top: 200, width: 120, height: 40 }, "1");
  real2.ownerDocument = ctx.document;
  nodes.push(real2);
  const res2 = vm.runInNewContext(locatorExpression('button:has-text("Confirm Purchase")', { mutation: "point" }), ctx);
  assert.match(String(res2.error || ""), /matched 2 elements/);
});

test("tabApi.inspect() discovers iframes nested inside open Shadow DOM roots", async () => {
  const iframeNode = {
    tagName: "IFRAME",
    id: "vault-signer",
    getAttribute: (name) => ({ title: "Vault Signer", src: "https://signer.example/frame" }[name] ?? null),
    shadowRoot: null,
  };
  const innerShadow = {
    querySelectorAll: (sel) => (sel === "iframe" ? [iframeNode] : [iframeNode]),
  };
  const innerHost = { tagName: "DIV", shadowRoot: innerShadow };
  const outerShadow = {
    querySelectorAll: (sel) => (sel === "*" ? [innerHost] : []),
  };
  const outerHost = { tagName: "VAULT-SHELL", shadowRoot: outerShadow };

  const domCtx = {
    location: { href: "https://vault.example/v03" },
    window: { innerWidth: 1280, innerHeight: 800 },
    document: {
      title: "Command Vault",
      body: { innerText: "Open palette" },
      querySelectorAll: (sel) => (sel === "*" ? [outerHost] : []),
    },
    getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1", overflowY: "visible" }),
  };

  const session = new BrowserScriptSession();
  const mockBrowser = {
    activeTabId: 1,
    tabs: new Map([[1, { id: 1, url: "https://vault.example/v03", title: "Command Vault" }]]),
    async listTabs() { return [{ tab_id: "1", url: "https://vault.example/v03", title: "Command Vault", active: true }]; },
    async ariaSnapshot() { return { tab_id: "1", text: '- document "Command Vault"' }; },
    async evaluate(expr) {
      return { value: vm.runInNewContext(expr, domCtx) };
    },
    drainNotifications() { return []; },
  };
  session.currentTabId = "1";
  const run = await session.run(mockBrowser, "return await page.inspect();");
  assert.equal(run.value.iframes.length, 1);
  assert.equal(run.value.iframes[0].title, "Vault Signer");
  assert.equal(run.value.iframes[0].id, "vault-signer");
});

test("runBrowserAgent({ preloadStartUrl: true }) reuses blank active tab or opens background tab without stealing focus", async () => {
  const gotos = [];
  let seenPromptA = "";
  const browserA = {
    activeTabId: 1,
    tabs: new Map([[1, { id: 1, url: "about:blank", title: "New Tab" }]]),
    async listTabs() { return [{ tab_id: "1", url: "about:blank", title: "New Tab", active: true }]; },
    async attach() {},
    async goto(url, tabId) {
      gotos.push({ url, tabId });
      this.tabs.set(tabId, { id: tabId, url, title: "App" });
      return { url };
    },
    async ariaSnapshot() { return { tab_id: "1", text: '- button "Execute" [ref=1]' }; },
    async evaluate() { return { value: { url: "https://start.example/app", title: "App", fields: [], iframes: [] } }; },
    async endTurn() { return { ok: true, closedTabs: [] }; },
    drainNotifications() { return []; },
    async close() {},
  };
  await runBrowserAgent({
    prompt: "Open https://start.example/app, click Execute.",
    provider: "river",
    browser: browserA,
    apiKey: "k",
    preloadStartUrl: true,
    llmCall: async ({ messages }) => {
      seenPromptA = messages.find((m) => m.role === "user")?.content || "";
      return { content: "DONE", toolCalls: [], usage: { inputTokens: 10, cachedInputTokens: 0, uncachedInputTokens: 10, outputTokens: 2 }, rawAssistantMessage: { role: "assistant", content: "DONE" } };
    },
  });
  assert.deepEqual(gotos, [{ url: "https://start.example/app", tabId: undefined }]);
  assert.equal(browserA.activeTabId, 1);
  assert.match(seenPromptA, /<initial_page_digest>/);
  assert.match(seenPromptA, /https:\/\/start\.example\/app is already open/);

  const newTabs = [];
  let seenPromptB = "";
  const browserB = {
    activeTabId: null,
    tabs: new Map([[99, { id: 99, url: "https://user.example/work", title: "Workspace" }]]),
    async listTabs() { return [{ tab_id: "99", url: "https://user.example/work", title: "Workspace", active: false }]; },
    async newTab(url, opts) {
      newTabs.push({ url, opts });
      this.tabs.set(100, { id: 100, url, title: "Portal" });
      return { tab_id: "100", url, title: "Portal", active: false };
    },
    async ariaSnapshot() { return { tab_id: "100", text: '- button "Continue" [ref=1]' }; },
    async evaluate() { return { value: { url: "https://portal.example/v08", title: "Portal", fields: [], iframes: [] } }; },
    async endTurn() { return { ok: true, closedTabs: [] }; },
    drainNotifications() { return []; },
    async close() {},
  };
  await runBrowserAgent({
    prompt: "Open https://portal.example/v08, then open https://portal.example/v08-protected in background.",
    provider: "river",
    browser: browserB,
    apiKey: "k",
    preloadStartUrl: true,
    llmCall: async ({ messages }) => {
      seenPromptB = messages.find((m) => m.role === "user")?.content || "";
      return { content: "DONE", toolCalls: [], usage: { inputTokens: 10, cachedInputTokens: 0, uncachedInputTokens: 10, outputTokens: 2 }, rawAssistantMessage: { role: "assistant", content: "DONE" } };
    },
  });
  assert.deepEqual(newTabs, [{ url: "https://portal.example/v08", opts: { activate: false } }]);
  assert.equal(browserB.activeTabId, 100);
  assert.match(seenPromptB, /https:\/\/portal\.example\/v08 is already open/);
});

test("runBrowserAgent nudges once when Turn 0 returns empty toolCalls and runs browser_run on Turn 1", async () => {
  let turnCalls = 0;
  let sawNudge = false;
  const fakeBrowser = {
    activeTabId: 1,
    tabs: new Map([[1, { id: 1, url: "https://demo.example/", title: "Demo" }]]),
    async listTabs() { return [{ tab_id: "1", url: "https://demo.example/", title: "Demo", active: true }]; },
    async attach() {},
    async endTurn() { return { ok: true, closedTabs: [] }; },
    drainNotifications() { return []; },
    async close() {},
  };
  const res = await runBrowserAgent({
    prompt: "Click Confirm",
    provider: "river",
    browser: fakeBrowser,
    apiKey: "k",
    maxTurns: 4,
    llmCall: async ({ messages }) => {
      turnCalls += 1;
      if (turnCalls === 1) {
        return { content: "", toolCalls: [], usage: { inputTokens: 10, cachedInputTokens: 0, uncachedInputTokens: 10, outputTokens: 1 }, rawAssistantMessage: { role: "assistant", content: "" } };
      }
      sawNudge = messages.some((m) => m.role === "user" && /You have not called `browser_run` yet/.test(m.content || ""));
      return {
        content: "",
        toolCalls: [{
          id: "tc1",
          name: "browser_run",
          parsedArgs: { ok: true, value: { code: "return 42;", end_turn: true } },
        }],
        usage: { inputTokens: 20, cachedInputTokens: 0, uncachedInputTokens: 20, outputTokens: 5 },
        rawAssistantMessage: { role: "assistant", content: null, tool_calls: [{ id: "tc1", type: "function", function: { name: "browser_run", arguments: '{"code":"return 42;","end_turn":true}' } }] },
      };
    },
  });
  assert.equal(turnCalls, 2);
  assert.equal(sawNudge, true);
  assert.equal(res.browserToolCalls, 1);
  assert.equal(res.toolErrors, 0);
});

test("scrollCollect traverses virtualized scroll containers end-to-end and forwards via BrowserScriptSession", async () => {
  const totalRows = 30;
  const rowH = 40;
  const clientHeight = 160;
  const allRows = Array.from({ length: totalRows }, (_, i) => `TX-${String(i).padStart(3, "0")}\nAPAC\n${(i + 1) * 10}`);
  const rowWindow = { children: [] };
  const spacer = { children: [rowWindow] };
  const scroller = {
    nodeType: 1,
    tagName: "DIV",
    id: "scroller",
    scrollTop: 120,
    scrollHeight: totalRows * rowH,
    clientHeight,
    children: [spacer],
    getAttribute: () => null,
    matches: (s) => s === "#scroller" || s === "div" || s === "*",
    querySelectorAll: () => [],
    getBoundingClientRect: () => ({ x: 0, y: 0, left: 0, top: 0, width: 600, height: clientHeight, right: 600, bottom: clientHeight }),
    scrollIntoView: () => {},
    dispatchEvent(ev) {
      if (ev?.type === "scroll") renderWindow();
      return true;
    },
  };
  function renderWindow() {
    const start = Math.floor(scroller.scrollTop / rowH);
    const end = Math.min(totalRows, start + 5);
    rowWindow.children = allRows.slice(start, end).map((txt) => ({ innerText: txt, textContent: txt }));
  }
  renderWindow();

  const ctx = {
    CSS: { escape: (s) => String(s) },
    Event: class MockEvent { constructor(type) { this.type = type; } },
    innerWidth: 1280,
    innerHeight: 800,
    document: {
      nodeType: 9,
      documentElement: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 800 }) },
      querySelectorAll: (sel) => (sel === "#scroller" ? [scroller] : []),
    },
    window: {},
    getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1" }),
  };
  ctx.window = ctx;
  scroller.ownerDocument = ctx.document;

  vm.runInNewContext(locatorRuntimeInstallExpression(), ctx);
  const res = await vm.runInNewContext(locatorExpression("#scroller", { mutation: "scrollCollect", select: { waitMs: 0 } }), ctx);
  assert.equal(res.count, 1);
  assert.equal(res.totalLines, 30);
  assert.equal(res.lines[0], "TX-000 APAC 10");
  assert.equal(res.lines[29], "TX-029 APAC 300");

  const called = [];
  const session = new BrowserScriptSession();
  const mockBrowser = {
    activeTabId: 1,
    tabs: new Map([[1, { id: 1, url: "https://ledger.example/", title: "Ledger" }]]),
    async listTabs() { return [{ tab_id: "1", url: "https://ledger.example/", title: "Ledger", active: true }]; },
    async locatorScrollCollect(selector, opts) {
      called.push({ selector, opts });
      return { tab_id: "1", ok: true, steps: 9, totalLines: 30, lines: res.lines };
    },
    drainNotifications() { return []; },
  };
  session.currentTabId = "1";
  const run = await session.run(mockBrowser, 'return await page.locator("#scroller").scrollCollect({ maxSteps: 100 });');
  assert.equal(called.length, 1);
  assert.equal(called[0].selector, "#scroller");
  assert.equal(called[0].opts.maxSteps, 100);
  assert.equal(run.value.totalLines, 30);
});

test("parseKeyCombo supports standalone modifier keys and runBrowserAgent retries with reasoningEffort=none after length truncation", async () => {
  assert.equal(parseKeyCombo("Shift").windowsVirtualKeyCode, 16);
  assert.equal(parseKeyCombo("Shift").key, "Shift");
  assert.equal(parseKeyCombo("Control").windowsVirtualKeyCode, 17);
  assert.equal(parseKeyCombo("Meta").windowsVirtualKeyCode, 91);

  const seenReasonings = [];
  const fakeBrowser = {
    activeTabId: 1,
    tabs: new Map([[1, { id: 1, url: "https://demo.example/", title: "Demo" }]]),
    async listTabs() { return [{ tab_id: "1", url: "https://demo.example/", title: "Demo", active: true }]; },
    async attach() {},
    async endTurn() { return { ok: true, closedTabs: [] }; },
    drainNotifications() { return []; },
    async close() {},
  };
  const res = await runBrowserAgent({
    prompt: "Click Save",
    provider: "river",
    reasoningEffort: 3,
    browser: fakeBrowser,
    apiKey: "k",
    maxTurns: 4,
    llmCall: async ({ reasoningEffort }) => {
      seenReasonings.push(reasoningEffort);
      if (seenReasonings.length === 1) {
        return {
          content: "",
          toolCalls: [],
          finishReason: "length",
          usage: { inputTokens: 10, cachedInputTokens: 0, uncachedInputTokens: 10, outputTokens: 4096 },
          rawAssistantMessage: { role: "assistant", content: "" },
        };
      }
      return {
        content: "",
        toolCalls: [{
          id: "tc1",
          name: "browser_run",
          parsedArgs: { ok: true, value: { code: "return 7;", end_turn: true } },
        }],
        finishReason: "tool_calls",
        usage: { inputTokens: 20, cachedInputTokens: 0, uncachedInputTokens: 20, outputTokens: 5 },
        rawAssistantMessage: { role: "assistant", content: null, tool_calls: [{ id: "tc1", type: "function", function: { name: "browser_run", arguments: '{"code":"return 7;","end_turn":true}' } }] },
      };
    },
  });
  assert.deepEqual(seenReasonings, [3, "none"]);
  assert.equal(res.browserToolCalls, 1);
  assert.equal(res.toolErrors, 0);
});

test("locatorRuntimeInstallExpression attaches __buChurn to document when documentElement/body are null", () => {
  const observed = [];
  const ctx = {
    WeakMap,
    document: { documentElement: null, body: null },
    MutationObserver: class MockObserver {
      observe(target, opts) { observed.push({ target, opts }); }
      disconnect() {}
    },
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.runInNewContext(locatorRuntimeInstallExpression(), ctx);
  assert.equal(observed.length, 1);
  assert.equal(observed[0].target, ctx.document);
  assert.equal(observed[0].opts.childList, true);
  assert.equal(observed[0].opts.subtree, true);
  assert.ok(ctx.__buChurn);
});

test("runBrowserAgent appends SPA_APP_GUIDANCE only when preloadActiveTab=true and preloadStartUrl=false", async () => {
  const seenSys = [];
  const makeFakeBrowser = () => ({
    activeTabId: 1,
    tabs: new Map([[1, { id: 1, url: "https://spa.example/", title: "SPA" }]]),
    async listTabs() { return [{ tab_id: "1", url: "https://spa.example/", title: "SPA", active: true }]; },
    async attach() {},
    async goto() { return { url: "https://spa.example/" }; },
    async ariaSnapshot() { return { tab_id: "1", text: '- button "Save" [ref=1]' }; },
    async evaluate() { return { value: { url: "https://spa.example/", title: "SPA", fields: [], iframes: [] } }; },
    async endTurn() { return { ok: true, closedTabs: [] }; },
    drainNotifications() { return []; },
    async close() {},
  });
  for (const cfg of [
    { preloadActiveTab: true, preloadStartUrl: false },
    { preloadActiveTab: false, preloadStartUrl: true },
  ]) {
    await runBrowserAgent({
      prompt: "Open https://spa.example/ and save.",
      provider: "river",
      browser: makeFakeBrowser(),
      apiKey: "k",
      maxTurns: 1,
      ...cfg,
      llmCall: async ({ messages }) => {
        seenSys.push(messages.find((m) => m.role === "system")?.content || "");
        return { content: "DONE", toolCalls: [], usage: { inputTokens: 10, cachedInputTokens: 0, uncachedInputTokens: 10, outputTokens: 2 }, rawAssistantMessage: { role: "assistant", content: "DONE" } };
      },
    });
  }
  assert.match(seenSys[0], /Multi-Step Web App \/ SPA Rules:/);
  assert.doesNotMatch(seenSys[1], /Multi-Step Web App \/ SPA Rules:/);
});

test("first/last locators prefer visible matches on interactive actions while preserving query & all-hidden errors", () => {
  const mkEl = (id, label, visible) => ({
    nodeType: 1,
    tagName: "BUTTON",
    id,
    innerText: label,
    textContent: label,
    shadowRoot: null,
    disabled: false,
    _vis: visible,
    getAttribute(k) { return k === "aria-label" ? label : null; },
    hasAttribute(k) { return k === "aria-label"; },
    matches(s) { return s === "button" || s === "*"; },
    scrollIntoView() {},
    getBoundingClientRect() {
      return visible ? { left: 20, top: 20, right: 120, bottom: 50, width: 100, height: 30 } : { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
    },
  });
  const hiddenCopy = mkEl("hid", "Shorts", false);
  const visibleCopy = mkEl("vis", "Shorts", true);
  const alwaysHidden = mkEl("dead", "HiddenOnly", false);
  const all = [hiddenCopy, visibleCopy, alwaysHidden];
  const ctx = {
    CSS: { escape: (s) => String(s) },
    document: {
      nodeType: 9,
      querySelectorAll(sel) { return sel.includes("button") || sel === "*" ? all : []; },
      elementFromPoint() { return visibleCopy; },
    },
    window: {},
    innerWidth: 1280,
    innerHeight: 800,
    getComputedStyle: (el) => ({ display: el._vis ? "block" : "none", visibility: "visible", opacity: "1" }),
  };
  ctx.window = ctx;
  ctx.document.documentElement = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 800 }) };
  for (const el of all) el.ownerDocument = ctx.document;

  vm.runInNewContext(locatorRuntimeInstallExpression(), ctx);

  // Interactive point on >> first skips hiddenCopy and resolves visibleCopy
  const pt = vm.runInNewContext(locatorExpression('role=button[name="Shorts"] >> first', { mutation: "point" }), ctx);
  assert.equal(pt.count, 1);
  assert.equal(pt.x, 70);

  // Non-interactive isVisible preserves raw DOM order (checks hiddenCopy)
  const vis = vm.runInNewContext(locatorExpression('role=button[name="Shorts"] >> first', { mutation: "isVisible" }), ctx);
  assert.equal(vis.value, false);

  // If all matches are hidden, >> first still fails with not_visible
  const errRes = vm.runInNewContext(locatorExpression('role=button[name="HiddenOnly"] >> first', { mutation: "point" }), ctx);
  assert.equal(errRes.code, "not_visible");
});

test("suggestCandidates supports Unicode/scoped selectors and BridgeBrowser surfaces hints on not_visible", async () => {
  const muteBtn = {
    nodeType: 1,
    tagName: "BUTTON",
    id: "mute-real",
    innerText: "",
    textContent: "",
    shadowRoot: null,
    getAttribute(k) { return k === "aria-label" ? "Bật âm thanh phím tắt m" : null; },
    hasAttribute() { return false; },
    getBoundingClientRect: () => ({ left: 40, top: 40, right: 80, bottom: 70, width: 40, height: 30 }),
  };
  const ctx = {
    CSS: { escape: (s) => String(s) },
    document: {
      nodeType: 9,
      querySelectorAll: () => [muteBtn],
    },
    window: {},
    innerWidth: 1280,
    innerHeight: 800,
    getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1" }),
  };
  ctx.window = ctx;
  ctx.document.defaultView = ctx;
  vm.runInNewContext(locatorRuntimeInstallExpression(), ctx);
  const cands = ctx.__buRt.suggestCandidates('#movie_player >> role=button[name=/Bật tiếng/i]', 6);
  assert.ok(cands.some((c) => c.includes("Bật âm thanh phím tắt m")));

  let suggestedOnNotVisible = false;
  const browser = new BridgeBrowser({
    request: async (m, params = {}) => {
      if (m === "getTabs") return [{ id: 1, url: "https://video.example/", title: "Video", active: true }];
      if (m === "attach") return null;
      if (m === "executeCdp") {
        const cdpMethod = params.method;
        const cp = params.commandParams || {};
        if (cdpMethod === "Page.getFrameTree") return { frameTree: { frame: { id: "f1", url: "https://video.example/" } } };
        if (cdpMethod === "Page.createIsolatedWorld") return { executionContextId: 77 };
        if (cdpMethod === "Runtime.evaluate") {
          const expr = String(cp.expression || "");
          if (expr === "document.visibilityState") return { result: { value: "visible" } };
          if (expr.includes("globalThis.__buRt && globalThis.__buRt.v ===")) {
            return { result: { value: { installed: true, v: LOCATOR_RUNTIME_VERSION } } };
          }
          if (expr.includes("suggestCandidates")) {
            suggestedOnNotVisible = true;
            return { result: { value: ['role=button[name="Bật âm thanh phím tắt m"]'] } };
          }
          if (expr.includes("__buRt.run(") || expr.includes('"mutation":"point"')) {
            return { result: { value: { error: "Locator matched a hidden element: role=button[name=/Bật tiếng/i]", code: "not_visible", retryable: true } } };
          }
          return { result: { value: true } };
        }
      }
      return {};
    },
    close: async () => {},
  });
  browser.supportsIsolatedWorld = true;

  await assert.rejects(
    () => browser.locatorClick('#movie_player >> role=button[name=/Bật tiếng/i]', { tabId: 1, timeoutMs: 25 }),
    /Closest visible matches: role=button\[name="Bật âm thanh phím tắt m"\]/,
  );
  assert.equal(suggestedOnNotVisible, true);
});

test("page.scrollBy, page.scrollTo, and locator.clickIfVisible work cleanly in BrowserScriptSession", async () => {
  const calls = [];
  let clickOutcome = "not_visible";
  const session = new BrowserScriptSession();
  const mockBrowser = {
    activeTabId: 1,
    tabs: new Map([[1, { id: 1, url: "https://yt.example/", title: "YT" }]]),
    async listTabs() { return [{ tab_id: "1", url: "https://yt.example/", title: "YT", active: true }]; },
    async mouseWheel(dx, dy, opts) {
      calls.push({ kind: "wheel", dx, dy, opts });
      return { tab_id: "1", ok: true, deltaX: dx, deltaY: dy };
    },
    async locatorScroll(sel, opts) {
      calls.push({ kind: "locatorScroll", sel, opts });
      return { tab_id: "1", ok: true, scrollTop: opts.top ?? 0 };
    },
    async locatorClick(sel, opts) {
      calls.push({ kind: "locatorClick", sel, opts });
      if (clickOutcome === "ok") return { tab_id: "1", ok: true };
      const err = new Error(`mock ${clickOutcome}`);
      err.code = clickOutcome;
      throw err;
    },
    async endTurn() { return { ok: true, closedTabs: [] }; },
    drainNotifications() { return []; },
    async close() {},
  };

  const out = await session.run(mockBrowser, `
    await page.scrollBy(0, 900);
    await page.scrollTo({ top: 350 });
    const skipped = await page.getByRole("button", { name: "thêm" }).clickIfVisible();
    return { skipped };
  `, { tabId: 1, autoAttach: false });
  assert.equal(out.value.skipped, false);
  assert.deepEqual(calls.slice(0, 2).map((c) => [c.kind, c.dx ?? c.opts?.top, c.dy ?? c.sel]), [
    ["wheel", 0, 900],
    ["locatorScroll", 350, "css=:root"],
  ]);
  assert.equal(calls[1].opts.force, true);
  assert.equal(calls[2].sel, 'role=button[name="thêm"][exact=false] >> first');

  clickOutcome = "ok";
  const out2 = await session.run(mockBrowser, `
    return await page.getByRole("button", { name: "thêm" }).clickIfVisible();
  `, { tabId: 1, autoAttach: false });
  assert.equal(out2.value, true);

  // Forced :root scrollTo succeeds even if html box reports 0x0 and syncs window.scrollTo
  const winScrolls = [];
  const scrollingEl = { scrollTop: 500, scrollLeft: 0, scrollHeight: 2400, clientHeight: 800, dispatchEvent() {} };
  const rootEl = {
    nodeType: 1,
    tagName: "HTML",
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 0, height: 0 }),
  };
  const rCtx = {
    CSS: { escape: (s) => String(s) },
    document: {
      nodeType: 9,
      documentElement: rootEl,
      scrollingElement: scrollingEl,
      querySelectorAll: (sel) => (sel === ":root" ? [rootEl] : []),
    },
    window: {
      scrollY: 500,
      scrollX: 0,
      scrollTo(arg) {
        winScrolls.push(arg);
        scrollingEl.scrollTop = arg.top;
      },
    },
    getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1" }),
  };
  rCtx.document.defaultView = rCtx.window;
  rootEl.ownerDocument = rCtx.document;
  vm.runInNewContext(locatorRuntimeInstallExpression(), rCtx);
  const rootScrollRes = vm.runInNewContext(
    locatorExpression("css=:root", { mutation: "scrollTo", select: { top: 0 }, force: true }),
    rCtx,
  );
  assert.equal(rootScrollRes.scrollTop, 0);
  assert.equal(winScrolls[0].top, 0);
});

test("Wave 11: preloadStartUrl uses direct inspectTabDigest with activate=false, probe respects flags, and warmLlmEndpoint sends HEAD", async () => {
  const newTabCalls = [];
  const ariaCalls = [];
  const evalCalls = [];
  const seenPrompts = [];

  const mockBrowser = {
    activeTabId: null,
    async listTabs() { return []; },
    async newTab(url, opts = {}) {
      newTabCalls.push({ url, opts });
      return { tab_id: "7", url, title: "Target", active: false };
    },
    async ariaSnapshot(opts = {}) {
      ariaCalls.push(opts);
      return { tab_id: "7", text: '- heading "Portal"\n- button "Submit" [ref=1]' };
    },
    async evaluate(expr, opts = {}) {
      evalCalls.push({ expr, opts });
      return { value: { url: "https://portal.example/start", title: "Portal", fields: [] } };
    },
    async endTurn() { return { ok: true, closedTabs: [] }; },
    drainNotifications() { return []; },
    hasNotifications() { return false; },
    async close() {},
  };

  const agentRes = await runBrowserAgent({
    prompt: "Open https://portal.example/start and verify.",
    provider: "river",
    browser: mockBrowser,
    apiKey: "k",
    preloadStartUrl: true,
    maxTurns: 1,
    llmCall: async ({ messages }) => {
      seenPrompts.push(messages[1].content);
      return {
        content: "done",
        toolCalls: [],
        finishReason: "stop",
        usage: { inputTokens: 10, cachedInputTokens: 0, uncachedInputTokens: 10, outputTokens: 2 },
      };
    },
  });

  assert.equal(agentRes.ok, true);
  assert.equal(newTabCalls.length, 1);
  assert.equal(newTabCalls[0].url, "https://portal.example/start");
  assert.equal(newTabCalls[0].opts.activate, false);
  assert.equal(ariaCalls.length, 1);
  assert.equal(ariaCalls[0].tabId, 7);
  assert.equal(evalCalls.length, 1);
  assert.equal(evalCalls[0].opts.tabId, 7);
  assert.match(seenPrompts[0], /<initial_page_digest>/);
  assert.match(seenPrompts[0], /"tab_id":"7"/);

  const probe = await verifyLocalBrowserFamilies({
    chromiumVerified: true,
    includeSafari: false,
    includeFirefox: false,
  });
  assert.equal(probe.verifiedBrowserFamilies, 1);
  assert.equal(probe.details.firefox.skipped, true);

  const headRequests = [];
  const warm = await warmLlmEndpoint({
    probeOnly: true,
    provider: "river",
    baseUrl: "https://mock.river.local/v1",
    fetchImpl: async (url, init) => {
      headRequests.push({ url, method: init?.method });
      return { ok: true, status: 200 };
    },
  });
  assert.equal(warm.ok, true);
  assert.equal(warm.mode, "tls");
  assert.deepEqual(headRequests, [{ url: "https://mock.river.local/v1/models", method: "HEAD" }]);
});
