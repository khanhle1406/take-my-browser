import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { buildAxState, formatAriaSnapshot, mergeFrameAriaSnapshots } from "../src/ax-tree.js";
import { BridgeBrowser } from "../src/bridge-browser.js";
import { LOCATOR_RUNTIME_VERSION, locatorRuntimeInstallExpression } from "../src/locators.js";
import { BrowserScriptSession } from "../src/script-runner.js";
import { createStandaloneServer } from "../src/server.js";

test("BrowserScriptSession handles cross-realm RegExp and Error objects inside VM", async () => {
  const seenSelectors = [];
  const waitUrls = [];
  const navUrls = [];
  const session = new BrowserScriptSession();
  const mockBrowser = {
    activeTabId: 1,
    tabs: new Map([[1, { id: 1, url: "https://app.example/home", title: "Home" }]]),
    async listTabs() {
      return [{ id: 1, url: "https://app.example/home", title: "Home", active: true }];
    },
    async locatorClick(selector) {
      seenSelectors.push(selector);
      return { tab_id: "1", ok: true };
    },
    async waitFor({ url }) {
      waitUrls.push(url);
      return { tab_id: "1", ok: true, matched: "url" };
    },
    async expectNavigation(action, { url }) {
      await action();
      navUrls.push(url);
      return { tab_id: "1", ok: true };
    },
    drainNotifications() {
      return [];
    },
  };

  const run = await session.run(mockBrowser, `
    log(new Error("vm-boom"));
    await page.getByRole("button", { name: /Remove star/i }).click();
    await page.getByText(/Submit Order/i).click();
    await page.getByLabel(/Work Email/i).click();
    await page.locator("css=.card").filter({ hasText: /Keep/i, hasNotText: /Skip/i }).click();
    await page.waitFor({ url: /\\/done$/ });
    await page.expectNavigation(() => page.getByText("Go").click(), { url: /\\/next$/ });
  `);

  assert.deepEqual(run.logs, ["vm-boom"]);
  assert.deepEqual(seenSelectors, [
    'role=button[name=/Remove star/i]',
    'text=/Submit Order/i',
    'label=/Work Email/i',
    'css=.card >> has-text=/Keep/i >> has-not-text=/Skip/i',
    'text="Go"[exact=false]',
  ]);
  assert.equal(waitUrls[0]?.source, "\\/done$");
  assert.equal(navUrls[0]?.source, "\\/next$");
});

test("isolated-world suggestCandidates activates on not_found and surfaces visible fallback controls", async () => {
  let suggestedExpr = null;
  let suggestedContextId = null;

  const browser = new BridgeBrowser({
    request: async (method, params = {}) => {
      if (method === "getTabs") return [{ id: 1, url: "https://shop.example/", title: "Shop" }];
      if (method === "attach") return null;
      if (method === "executeCdp") {
        const m = params.method;
        const cp = params.commandParams || {};
        if (m === "Page.enable" || m === "Runtime.enable") return {};
        if (m === "Page.getFrameTree") return { frameTree: { frame: { id: "f-main", url: "https://shop.example/" } } };
        if (m === "Page.createIsolatedWorld") return { executionContextId: 77 };
        if (m === "Runtime.evaluate") {
          const expr = String(cp.expression || "");
          if (expr.includes("globalThis.__buRt && globalThis.__buRt.v ===")) {
            return { result: { value: { installed: true, v: LOCATOR_RUNTIME_VERSION } } };
          }
          if (expr.includes("__buRt.run(")) {
            return { result: { value: { error: 'Locator did not match any element: role=button[name="Go to Cart"][exact=false]', code: "not_found", retryable: true } } };
          }
          if (expr.includes("suggestCandidates")) {
            suggestedExpr = expr;
            suggestedContextId = cp.contextId ?? null;
            return { result: { value: ['role=button[name="1"]', 'role=button[name="Checkout $7.99"]'] } };
          }
        }
      }
      return {};
    },
    close: async () => {},
  });
  browser.supportsIsolatedWorld = true;

  await assert.rejects(
    () => browser.locatorClick('role=button[name="Go to Cart"][exact=false]', { tabId: 1, timeoutMs: 25 }),
    (err) => {
      assert.match(err.message, /Closest visible matches: role=button\[name="1"\], role=button\[name="Checkout \$7\.99"\]/);
      return true;
    },
  );
  assert.equal(suggestedContextId, 77);
  assert.match(String(suggestedExpr), /suggestCandidates/);

  const mkEl = ({ tagName, role, text, top = 20, id = "" }) => ({
    nodeType: 1,
    tagName,
    id,
    innerText: text,
    textContent: text,
    labels: [],
    parentElement: null,
    getAttribute(attr) {
      if (attr === "role") return role ?? null;
      return null;
    },
    hasAttribute(attr) {
      return attr === "role" && Boolean(role);
    },
    getBoundingClientRect() {
      return { left: 10, top, width: 80, height: 32, right: 90, bottom: top + 32 };
    },
  });
  const btns = [
    mkEl({ tagName: "BUTTON", text: "1", top: 16 }),
    mkEl({ tagName: "BUTTON", text: "Checkout $7.99", top: 64 }),
  ];
  const sandbox = {
    window: { innerWidth: 1280, innerHeight: 800, getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1", position: "static" }) },
    document: {
      documentElement: {},
      body: {},
      createTreeWalker: () => ({ nextNode: () => null }),
      querySelectorAll: () => btns,
      getElementById: () => null,
    },
    NodeFilter: { SHOW_ELEMENT: 1 },
    CSS: { escape: (s) => s },
    getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1", position: "static" }),
    MutationObserver: undefined,
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(locatorRuntimeInstallExpression(), sandbox);
  const cands = sandbox.__buRt.suggestCandidates('role=button[name="Go to Cart"][exact=false]', 6);
  assert.deepEqual([...cands], ['role=button[name="1"]', 'role=button[name="Checkout $7.99"]']);
});

test("page.snapshot() emits synchronized [ref=N] annotations runnable via page.click(N) and page.fill(N, val)", async () => {
  const clickedBackendIds = [];
  const filledValues = [];
  const axNodes = [
    { nodeId: "1", role: { value: "RootWebArea" }, name: { value: "App" }, backendDOMNodeId: 1, childIds: ["2", "3", "4"] },
    { nodeId: "2", parentId: "1", role: { value: "StaticText" }, name: { value: "Readonly copy" }, backendDOMNodeId: 20 },
    { nodeId: "3", parentId: "1", role: { value: "textbox" }, name: { value: "Email" }, value: { value: "" }, backendDOMNodeId: 30 },
    { nodeId: "4", parentId: "1", role: { value: "button" }, backendDOMNodeId: 40 },
  ];

  const browser = new BridgeBrowser({
    request: async (method, params = {}) => {
      if (method === "getTabs") return [{ id: 1, url: "https://app.example/", title: "App" }];
      if (method === "attach") return null;
      if (method === "executeCdp") {
        const m = params.method;
        const cp = params.commandParams || {};
        if (m === "Accessibility.getFullAXTree") return { nodes: axNodes };
        if (m === "Page.getFrameTree") return { frameTree: { frame: { id: "main", url: "https://app.example/" } } };
        if (m === "DOM.resolveNode") return { object: { objectId: `obj:${cp.backendNodeId}` } };
        if (m === "DOM.getBoxModel") return { model: { content: [10, 10, 50, 10, 50, 40, 10, 40] } };
        if (m === "Runtime.callFunctionOn") {
          const id = Number(String(cp.objectId || "").split(":")[1]);
          if (String(cp.functionDeclaration || "").includes("hitsTarget")) {
            return { result: { value: { hitsTarget: true, point: { x: 25, y: 25 } } } };
          }
          if (Array.isArray(cp.arguments) && cp.arguments.length > 0) {
            filledValues.push({ id, value: cp.arguments[0].value });
            return { result: { value: { status: "ok" } } };
          }
        }
        if (m === "Input.dispatchMouseEvent" && cp.type === "mousePressed") {
          clickedBackendIds.push(40);
        }
      }
      return {};
    },
    close: async () => {},
  });

  const session = new BrowserScriptSession();
  const res = await session.run(browser, `
    const snap = await page.snapshot();
    const lines = snap.split("\\n");
    const emailRef = lines.find((l) => l.includes('textbox "Email"')).match(/\\[ref=(\\d+)\\]/)[1];
    const iconBtnRef = lines.find((l) => l.includes('- button [ref=')).match(/\\[ref=(\\d+)\\]/)[1];
    await page.fill("ref=" + emailRef, "ada@example.com");
    await page.click(Number(iconBtnRef));
    return { snap, emailRef, iconBtnRef };
  `);

  assert.equal(res.inspectedState, true);
  assert.doesNotMatch(res.value.snap, /Readonly copy/);
  assert.match(res.value.snap, /textbox "Email" \[ref=\d+\]/);
  assert.match(res.value.snap, /- button \[ref=\d+\]/);
  assert.deepEqual(filledValues, [{ id: 30, value: "ada@example.com" }]);
  assert.deepEqual(clickedBackendIds, [40]);
});

test("browser_run suppresses redundant post-script <ax_state> after page.snapshot() and caps unbaselined auto-attach at 400 lines", async (t) => {
  const bigNodes = [
    {
      nodeId: "root",
      role: { value: "RootWebArea" },
      name: { value: "Catalog" },
      backendDOMNodeId: 1,
      childIds: Array.from({ length: 500 }, (_, i) => `h-${i}`),
    },
    ...Array.from({ length: 500 }, (_, i) => ({
      nodeId: `h-${i}`,
      parentId: "root",
      role: { value: "heading" },
      name: { value: `Section Heading ${i}` },
      backendDOMNodeId: 100 + i,
    })),
  ];

  const browser = new BridgeBrowser({
    request: async (method, params = {}) => {
      if (method === "getTabs") return [{ id: 1, url: "https://shop.example/", title: "Shop" }];
      if (method === "attach") return null;
      if (method === "executeCdp") {
        if (params.method === "Accessibility.getFullAXTree") return { nodes: bigNodes };
        if (params.method === "Page.getFrameTree") return { frameTree: { frame: { id: "m", url: "https://shop.example/" } } };
      }
      return {};
    },
    close: async () => {},
  });
  const server = createStandaloneServer({ profile: "compact", getBrowser: async () => browser, resetBrowser: async () => {} });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "c-wave6", version: "1.0.0" });
  await Promise.all([server.connect(st), client.connect(ct)]);
  t.after(async () => { await client.close(); await server.close(); });

  // 1. Auto-attached unbaselined state caps at 400 lines instead of dumping 1500 lines.
  const firstRun = await client.callTool({
    name: "browser_run",
    arguments: { code: `log(await browser.listTabs());` },
  });
  const firstText = firstRun.content[0].text;
  assert.match(firstText, /\.\.\.\(truncated\)/);
  const firstAxLines = firstText.split("<ax_state>")[1].split("</ax_state>")[0].trim().split("\n");
  assert.equal(firstAxLines.length, 401);

  // 2. When the script calls page.snapshot(), redundant auto <ax_state> is suppressed.
  const secondRun = await client.callTool({
    name: "browser_run",
    arguments: { code: `log(await page.snapshot());` },
  });
  assert.doesNotMatch(secondRun.content[0].text, /<ax_state>/);
});

test("ax-tree collapses repeated items in interactive mode and >8 sibling cards while preserving <=8 nav links", () => {
  const listNodes = [
    { nodeId: "r", role: { value: "RootWebArea" }, childIds: Array.from({ length: 7 }, (_, i) => `opt-${i}`) },
    ...Array.from({ length: 7 }, (_, i) => ({
      nodeId: `opt-${i}`,
      parentId: "r",
      role: { value: "option" },
      name: { value: `Choice ${i}` },
      backendDOMNodeId: 10 + i,
    })),
  ];
  const interactiveSnap = formatAriaSnapshot(listNodes, { mode: "interactive", collapseRepeated: true });
  assert.match(interactiveSnap.text, /\(\+3 similar option items omitted\)/);

  const navNodes = [
    { nodeId: "r", role: { value: "RootWebArea" }, childIds: Array.from({ length: 8 }, (_, i) => `nav-${i}`) },
    ...Array.from({ length: 8 }, (_, i) => ({
      nodeId: `nav-${i}`,
      parentId: "r",
      role: { value: "link" },
      name: { value: `Nav ${i}` },
      backendDOMNodeId: 200 + i,
    })),
  ];
  const navSnap = formatAriaSnapshot(navNodes, { mode: "compact" });
  assert.doesNotMatch(navSnap.text, /omitted/);

  const cardGridNodes = [
    { nodeId: "r", role: { value: "RootWebArea" }, childIds: Array.from({ length: 12 }, (_, i) => `card-${i}`) },
    ...Array.from({ length: 12 }, (_, i) => ({
      nodeId: `card-${i}`,
      parentId: "r",
      role: { value: "link" },
      name: { value: `Restaurant ${i}` },
      backendDOMNodeId: 300 + i,
    })),
  ];
  const gridState = buildAxState(cardGridNodes, { mode: "compact", collapseRepeated: true });
  assert.ok(gridState.lines.some((l) => l.includes("(+7 similar link items omitted)")));

  const gridAria = mergeFrameAriaSnapshots([{ nodes: cardGridNodes, frameId: null }], { mode: "interactive", collapseRepeated: true });
  assert.match(gridAria.text, /\(\+7 similar link items omitted\)/);
});

test("browser_batch inherits prior interactive mode across turns to preserve unchanged/diff state", async (t) => {
  const nodes = [
    { nodeId: "root", role: { value: "RootWebArea" }, name: { value: "App" }, backendDOMNodeId: 1, childIds: ["b1", "t1"] },
    { nodeId: "b1", parentId: "root", role: { value: "button" }, name: { value: "Submit" }, backendDOMNodeId: 10 },
    { nodeId: "t1", parentId: "root", role: { value: "StaticText" }, name: { value: "Helper copy" }, backendDOMNodeId: 20 },
  ];
  const browser = new BridgeBrowser({
    request: async (method, params = {}) => {
      if (method === "getTabs") return [{ id: 1, url: "https://app.example/", title: "App" }];
      if (method === "attach") return null;
      if (method === "executeCdp") {
        if (params.method === "Accessibility.getFullAXTree") return { nodes };
        if (params.method === "Page.getFrameTree") return { frameTree: { frame: { id: "m", url: "https://app.example/" } } };
      }
      return {};
    },
    close: async () => {},
  });
  const server = createStandaloneServer({ profile: "standard", getBrowser: async () => browser, resetBrowser: async () => {} });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "c-batch-mode", version: "1.0.0" });
  await Promise.all([server.connect(st), client.connect(ct)]);
  t.after(async () => { await client.close(); await server.close(); });

  const initial = await client.callTool({
    name: "browser_get_state",
    arguments: { mode: "interactive", full: true, screenshot: false },
  });
  assert.doesNotMatch(initial.content[0].text, /Helper copy/);

  const batchRes = await client.callTool({
    name: "browser_batch",
    arguments: { steps: [{ action: "wait", timeout_ms: 1 }] },
  });
  const outText = batchRes.content[0].text;
  assert.match(outText, /No accessibility changes since last snapshot/);
  assert.equal(browser.lastAxSnapshots.get(1)?.mode, "interactive");
});
