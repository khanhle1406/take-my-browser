import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import http from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildAxState, formatAriaSnapshot } from "../src/ax-tree.js";
import { BridgeBrowser } from "../src/bridge-browser.js";
import { DirectCdpDriver } from "../src/drivers/direct-cdp-driver.js";
import { hitTestFunctionDeclaration } from "../src/locators.js";
import { BrowserScriptSession } from "../src/script-runner.js";
import { createStandaloneServer } from "../src/server.js";

function encodeWsText(text) {
  const payload = Buffer.from(text, "utf8");
  if (payload.length < 126) {
    return Buffer.concat([Buffer.from([0x81, payload.length]), payload]);
  }
  const header = Buffer.alloc(4);
  header[0] = 0x81;
  header[1] = 126;
  header.writeUInt16BE(payload.length, 2);
  return Buffer.concat([header, payload]);
}

function startMockWsServer(onMessage) {
  const server = http.createServer();
  const sockets = new Set();
  server.on("upgrade", (req, socket) => {
    const key = req.headers["sec-websocket-key"];
    const accept = createHash("sha1")
      .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest("base64");
    socket.write([
      "HTTP/1.1 101 Switching Protocols",
      "Upgrade: websocket",
      "Connection: Upgrade",
      `Sec-WebSocket-Accept: ${accept}`,
      "",
      "",
    ].join("\r\n"));
    sockets.add(socket);
    let buf = Buffer.alloc(0);
    socket.on("data", (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 2) {
        const masked = (buf[1] & 0x80) !== 0;
        let len = buf[1] & 0x7f;
        let offset = 2;
        if (len === 126) {
          if (buf.length < 4) return;
          len = buf.readUInt16BE(2);
          offset = 4;
        }
        const need = offset + (masked ? 4 : 0) + len;
        if (buf.length < need) return;
        const maskKey = masked ? buf.subarray(offset, offset + 4) : null;
        offset += masked ? 4 : 0;
        const body = Buffer.from(buf.subarray(offset, offset + len));
        if (masked && maskKey) {
          for (let i = 0; i < body.length; i++) body[i] ^= maskKey[i % 4];
        }
        buf = buf.subarray(need);
        onMessage(JSON.parse(body.toString("utf8")), (obj) => socket.write(encodeWsText(JSON.stringify(obj))));
      }
    });
    socket.on("close", () => sockets.delete(socket));
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({
        wsUrl: `ws://127.0.0.1:${port}`,
        close: async () => {
          for (const s of sockets) s.destroy();
          await new Promise((r) => server.close(r));
        },
      });
    });
  });
}

test("BridgeBrowser.drag uses Input.dispatchDragEvent when Input.dragIntercepted fires and falls back on canvas", async () => {
  const cdpCalls = [];
  let browserRef = null;
  const mockDragData = { items: [{ mimeType: "text/plain", data: "Critical" }], dragOperationsMask: 1 };

  const browser = new BridgeBrowser({
    request: async (method, params = {}) => {
      if (method === "getTabs") return [{ id: 1, url: "https://app.local/drag", title: "Drag" }];
      if (method === "attach") return null;
      if (method === "executeCdp") {
        cdpCalls.push({ method: params.method, params: params.commandParams });
        if (params.method === "Input.dispatchMouseEvent" && params.commandParams?.type === "mouseMoved" && params.commandParams?.buttons === 1) {
          browserRef?.handleCdpEvent({
            source: { tabId: 1 },
            method: "Input.dragIntercepted",
            params: { data: mockDragData },
          });
        }
        return {};
      }
      if (method === "executeCdpBatch") {
        for (const cmd of params.commands || []) {
          cdpCalls.push({ method: cmd.method, params: cmd.commandParams });
          if (cmd.method === "Input.dispatchMouseEvent" && cmd.commandParams?.type === "mouseMoved" && cmd.commandParams?.buttons === 1) {
            browserRef?.handleCdpEvent({
              source: { tabId: 1 },
              method: "Input.dragIntercepted",
              params: { data: mockDragData },
            });
          }
        }
        return { results: (params.commands || []).map(() => ({})) };
      }
      return {};
    },
    close: async () => {},
    info: { type: "cdp-direct", apiSupportOverrides: { "Bridge.cdpBatch": true } },
  });
  browserRef = browser;

  // Html5 draggable path
  await browser.drag({ tabId: 1, fromX: 20, fromY: 20, toX: 200, toY: 200, steps: 4 });
  assert.ok(cdpCalls.some((c) => c.method === "Input.setInterceptDrags" && c.params.enabled === true));
  assert.ok(cdpCalls.some((c) => c.method === "Input.dispatchDragEvent" && c.params.type === "dragEnter"));
  assert.ok(cdpCalls.some((c) => c.method === "Input.dispatchDragEvent" && c.params.type === "dragOver"));
  assert.ok(cdpCalls.some((c) => c.method === "Input.dispatchDragEvent" && c.params.type === "drop"));
  assert.ok(cdpCalls.some((c) => c.method === "Input.setInterceptDrags" && c.params.enabled === false));

  // Non-draggable canvas pointer fallback (no Input.dragIntercepted emitted)
  const canvasCalls = [];
  const canvasBrowser = new BridgeBrowser({
    request: async (method, params = {}) => {
      if (method === "getTabs") return [{ id: 1, url: "https://app.local/canvas", title: "Canvas" }];
      if (method === "attach") return null;
      if (method === "executeCdp") {
        canvasCalls.push({ method: params.method, params: params.commandParams });
        return {};
      }
      if (method === "executeCdpBatch") {
        for (const cmd of params.commands || []) {
          canvasCalls.push({ method: cmd.method, params: cmd.commandParams });
        }
        return { results: (params.commands || []).map(() => ({})) };
      }
      return {};
    },
    close: async () => {},
    info: { type: "cdp-direct", capabilities: { batch: true } },
  });
  await canvasBrowser.drag({ tabId: 1, fromX: 10, fromY: 10, toX: 300, toY: 150, steps: 6 });
  assert.equal(canvasCalls.some((c) => c.method === "Input.dispatchDragEvent"), false);
  const movedCount = canvasCalls.filter((c) => c.method === "Input.dispatchMouseEvent" && c.params.type === "mouseMoved" && c.params.buttons === 1).length;
  assert.equal(movedCount, 6);
  assert.ok(canvasCalls.some((c) => c.method === "Input.dispatchMouseEvent" && c.params.type === "mouseReleased"));
});

test("ax-tree collapses >5 structurally identical flex/generic grid rows while keeping headers and small groups", () => {
  const mkGridTree = (rowCount) => {
    const nodes = [
      { nodeId: "root", role: { value: "RootWebArea" }, name: { value: "Grid" }, childIds: ["h1", "filters", "grid"] },
      { nodeId: "h1", parentId: "root", role: { value: "heading" }, name: { value: "Enterprise Grid" }, backendDOMNodeId: 2 },
      { nodeId: "filters", parentId: "root", role: { value: "generic" }, childIds: ["cb1"] },
      { nodeId: "cb1", parentId: "filters", role: { value: "checkbox" }, name: { value: "Failed only" }, backendDOMNodeId: 3 },
      { nodeId: "grid", parentId: "root", role: { value: "generic" }, childIds: [] },
    ];
    for (let i = 0; i < rowCount; i++) {
      const rid = `row-${i}`;
      nodes[4].childIds.push(rid);
      nodes.push({
        nodeId: rid,
        parentId: "grid",
        role: { value: "none" },
        ignored: true,
        childIds: [`c1-${i}`, `c2-${i}`, `btn-${i}`],
      });
      nodes.push(
        { nodeId: `c1-${i}`, parentId: rid, role: { value: "generic" }, childIds: [`t1-${i}`] },
        { nodeId: `t1-${i}`, parentId: `c1-${i}`, role: { value: "StaticText" }, name: { value: `INC-${i}` } },
        { nodeId: `c2-${i}`, parentId: rid, role: { value: "generic" }, childIds: [`t2-${i}`] },
        { nodeId: `t2-${i}`, parentId: `c2-${i}`, role: { value: "StaticText" }, name: { value: "failed" } },
        { nodeId: `btn-${i}`, parentId: rid, role: { value: "button" }, name: { value: `Inspect INC-${i}` }, backendDOMNodeId: 100 + i },
      );
    }
    return nodes;
  };

  // <= 12 rows stay expanded (avoid collapsing visible 6-12 item app lists)
  const small = buildAxState(mkGridTree(12), { mode: "compact" });
  assert.equal(small.lines.some((l) => l.includes("omitted")), false);
  assert.ok(small.lines.some((l) => l.includes('button "Inspect INC-11"')));

  // 250 repeated rows collapse cleanly to first 3 + marker + last 1, keeping header & checkbox
  const large = buildAxState(mkGridTree(250), { mode: "compact" });
  const joined = large.lines.join("\n");
  assert.match(joined, /heading "Enterprise Grid"/);
  assert.match(joined, /checkbox "Failed only"/);
  assert.match(joined, /Inspect INC-0/);
  assert.match(joined, /Inspect INC-2/);
  assert.match(joined, /\(\+246 similar items omitted\)/);
  assert.match(joined, /Inspect INC-249/);
  assert.doesNotMatch(joined, /Inspect INC-120/);

  const largeAria = formatAriaSnapshot(mkGridTree(250), { mode: "compact" });
  assert.match(largeAria.text, /\(\+246 similar items omitted\)/);
  assert.match(largeAria.text, /Inspect INC-249/);
});

test("DirectCdpDriver.executeCdpBatch pipelines independent CDP commands in FIFO waves and flushes before $prev", async (t) => {
  const seen = [];
  const wsServer = await startMockWsServer((msg, send) => {
    seen.push(msg.method);
    if (msg.method === "Target.setDiscoverTargets") return send({ id: msg.id, result: {} });
    if (msg.method === "Target.getTargets") {
      return send({ id: msg.id, result: { targetInfos: [{ targetId: "T1", type: "page", url: "https://pipe.local/" }] } });
    }
    if (msg.method === "Target.attachToTarget") return send({ id: msg.id, result: { sessionId: "S1" } });
    if (msg.method === "DOM.resolveNode") return send({ id: msg.id, result: { object: { objectId: "obj-piped-99" } } });
    if (msg.method === "Runtime.callFunctionOn") {
      return send({ id: msg.id, result: { result: { value: { idSeen: msg.params?.objectId } } } });
    }
    return send({ id: msg.id, result: { echo: msg.method } });
  });
  t.after(() => wsServer.close());

  const driver = new DirectCdpDriver({ wsUrl: wsServer.wsUrl, browser: "chrome" });
  await driver.connect();
  t.after(() => driver.close());
  const tabs = await driver.request("getTabs");

  const res = await driver.request("executeCdpBatch", {
    target: { tabId: tabs[0].id },
    commands: [
      { method: "Input.dispatchMouseEvent", commandParams: { type: "mouseMoved", x: 1, y: 1 } },
      { method: "DOM.resolveNode", commandParams: { backendNodeId: 10 } },
      { method: "Runtime.callFunctionOn", commandParams: { objectId: "$prev.object.objectId", functionDeclaration: "function(){}" } },
      { method: "Input.dispatchMouseEvent", commandParams: { type: "mouseReleased", x: 1, y: 1 } },
    ],
  });
  assert.equal(res.results.length, 4);
  assert.equal(res.results[2].result.value.idSeen, "obj-piped-99");
  assert.deepEqual(seen.slice(-4), [
    "Input.dispatchMouseEvent",
    "DOM.resolveNode",
    "Runtime.callFunctionOn",
    "Input.dispatchMouseEvent",
  ]);
});

test("compact profile exposes all 7 tools within <=4500 bytes JSON schema budget and preserves browser_run guidance", async (t) => {
  const server = createStandaloneServer({ profile: "compact", getBrowser: async () => ({}), resetBrowser: async () => {} });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "schema-budget", version: "1.0.0" });
  await Promise.all([server.connect(st), client.connect(ct)]);
  t.after(async () => { await client.close(); await server.close(); });

  const { tools } = await client.listTools();
  assert.equal(tools.length, 7);
  const schemaBytes = Buffer.byteLength(JSON.stringify(tools), "utf8");
  assert.ok(schemaBytes <= 4_500, `Expected compact schema <= 4500B, got ${schemaBytes}B`);
  const runTool = tools.find((x) => x.name === "browser_run");
  assert.ok(runTool);
  for (const token of ["snapshot()", "dragTo", "scrollTo", "once('dialog'", "tabs.new"]) {
    assert.ok(runTool.description.includes(token), `browser_run compact description missing ${token}`);
  }
});

test("duplicate interactive decoy check passes allowScroll=false without scrolling below-the-fold buttons and suppresses decoys", async () => {
  const hitFn = new Function(`return (${hitTestFunctionDeclaration()});`)();
  let scrolledCount = 0;
  const origElement = globalThis.Element;
  globalThis.Element = class FakeEl {};
  try {
    const belowFoldBtn = Object.assign(new globalThis.Element(), {
      isConnected: true,
      tagName: "BUTTON",
      ownerDocument: {
        defaultView: {
          innerWidth: 1280,
          innerHeight: 800,
          getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1", position: "static" }),
        },
      },
      getBoundingClientRect: () => ({ left: 100, right: 220, top: 1500, bottom: 1540, width: 120, height: 40 }),
      scrollIntoView: () => { scrolledCount += 1; },
    });
    const nonScrollRes = hitFn.call(belowFoldBtn, false);
    assert.equal(nonScrollRes.hitsTarget, true);
    assert.equal(nonScrollRes.scrolledOut, true);
    assert.equal(scrolledCount, 0);

    const farOffscreenDecoy = Object.assign(new globalThis.Element(), {
      isConnected: true,
      tagName: "BUTTON",
      ownerDocument: belowFoldBtn.ownerDocument,
      getBoundingClientRect: () => ({ left: -9999, right: -9899, top: 10, bottom: 40, width: 100, height: 30 }),
      scrollIntoView: () => { scrolledCount += 1; },
    });
    const offscreenRes = hitFn.call(farOffscreenDecoy, false);
    assert.equal(offscreenRes.hitsTarget, false);
    assert.equal(offscreenRes.reason, "offscreen");
  } finally {
    globalThis.Element = origElement;
  }

  const batchArgsSeen = [];
  const browser = new BridgeBrowser({
    request: async (method, params = {}) => {
      if (method === "getTabs") return [{ id: 1, url: "https://shop.local/", title: "Shop" }];
      if (method === "attach") return null;
      if (method === "executeCdpBatch") {
        const res = [];
        let lastObj = null;
        for (const cmd of params.commands || []) {
          if (cmd.method === "DOM.resolveNode") {
            lastObj = `obj-${cmd.commandParams.backendNodeId}`;
            res.push({ object: { objectId: lastObj } });
          } else if (cmd.method === "Runtime.callFunctionOn") {
            const obj = cmd.commandParams.objectId === "$prev.object.objectId" ? lastObj : cmd.commandParams.objectId;
            batchArgsSeen.push({ obj, allowScroll: cmd.commandParams.arguments?.[0]?.value });
            if (obj === "obj-10") res.push({ result: { value: { hitsTarget: true, scrolledOut: true } } });
            else res.push({ result: { value: { hitsTarget: false, reason: "hidden" } } });
          } else {
            res.push({});
          }
        }
        return { results: res };
      }
      if (method === "executeCdp") {
        if (params.method === "Page.getFrameTree") return { frameTree: { frame: { id: "F1", url: "https://shop.local/" } } };
        if (params.method === "Accessibility.getFullAXTree") {
          return {
            nodes: [
              { nodeId: "root", role: { value: "RootWebArea" }, name: { value: "Shop" }, childIds: ["b1", "b2"] },
              { nodeId: "b1", parentId: "root", role: { value: "button" }, name: { value: "Add to Cart" }, backendDOMNodeId: 10 },
              { nodeId: "b2", parentId: "root", role: { value: "button" }, name: { value: "Add to Cart" }, backendDOMNodeId: 11 },
            ],
          };
        }
        return {};
      }
      return {};
    },
    close: async () => {},
    info: { type: "cdp-direct", apiSupportOverrides: { "Bridge.executeCdpBatch": true } },
  });

  const snap = await browser.ariaSnapshot({ mode: "compact" });
  assert.equal(batchArgsSeen.length, 2);
  assert.ok(batchArgsSeen.every((x) => x.allowScroll === false));
  assert.equal((snap.text.match(/button "Add to Cart"/g) || []).length, 1);
});

test("Runtime.executionContextCreated caches isolated world and LocatorPreload skips Page.createIsolatedWorld & runtime install", async () => {
  const methodsSeen = [];
  const browser = new BridgeBrowser({
    request: async (method, params = {}) => {
      if (method === "getTabs") return [{ id: 1, url: "https://iso.local/", title: "Iso" }];
      if (method === "attach") return null;
      if (method === "executeCdp") {
        methodsSeen.push({ method: params.method, params: params.commandParams });
        if (params.method === "Runtime.evaluate") {
          return { result: { value: { count: 1, clicked: true } } };
        }
        return {};
      }
      return {};
    },
    close: async () => {},
    info: { type: "cdp-direct", isolatedWorld: true },
  });

  await browser.attach(1);
  assert.ok(methodsSeen.some((m) => m.method === "Page.addScriptToEvaluateOnNewDocument"));
  assert.ok(methodsSeen.some((m) => m.method === "Target.setAutoAttach"));
  browser.handleCdpEvent({
    source: { tabId: 1 },
    method: "Page.frameNavigated",
    params: { frame: { id: "MF1", url: "https://iso.local/next" } },
  });
  browser.handleCdpEvent({
    source: { tabId: 1 },
    method: "Runtime.executionContextCreated",
    params: { context: { id: 77, name: "take_my_browser_isolated", auxData: { isDefault: false, frameId: "MF1" } } },
  });
  methodsSeen.length = 0;

  await browser.locatorClick("#go", { force: true, timeoutMs: 0 });
  assert.equal(methodsSeen.some((m) => m.method === "Page.createIsolatedWorld"), false);
  const evalCall = methodsSeen.find((m) => m.method === "Runtime.evaluate");
  assert.ok(evalCall);
  assert.equal(evalCall.params.contextId, 77);
  assert.match(evalCall.params.expression, /__buRt/);
  assert.doesNotMatch(evalCall.params.expression, /SHARED_DOM_HELPERS|const isVisibleEl/);
});

test("BridgeBrowser.typeText with keyEvents batches ASCII typing into a single #cdpBatch call", async () => {
  const batchPayloads = [];
  const browser = new BridgeBrowser({
    request: async (method, params = {}) => {
      if (method === "getTabs") return [{ id: 1, url: "https://type.local/", title: "Type" }];
      if (method === "attach") return null;
      if (method === "executeCdpBatch") {
        batchPayloads.push(params.commands || []);
        return { results: (params.commands || []).map(() => ({})) };
      }
      return {};
    },
    close: async () => {},
    info: { type: "cdp-direct", apiSupportOverrides: { "Bridge.executeCdpBatch": true } },
  });

  await browser.typeText("tokyo\n", { keyEvents: true });
  assert.equal(batchPayloads.length, 1);
  // 5 ASCII chars * 2 events + 1 newline * 3 events = 13 events in 1 batch
  assert.equal(batchPayloads[0].length, 13);
  assert.equal(batchPayloads[0][0].commandParams.windowsVirtualKeyCode, "T".charCodeAt(0));
});

test("BridgeBrowser raw mouseDown/mouseMove/mouseUp intercepts HTML5 drags cleanly and falls back on canvas", async () => {
  const cdpCalls = [];
  let browserRef = null;
  const mockDragData = { items: [{ mimeType: "text/plain", data: "Critical" }], dragOperationsMask: 1 };

  const makeMockBrowser = (emitDragIntercept) => {
    let ref = null;
    const b = new BridgeBrowser({
      request: async (method, params = {}) => {
        if (method === "getTabs") return [{ id: 1, url: "https://app.local/drag", title: "Drag" }];
        if (method === "attach") return null;
        if (method === "executeCdp") {
          cdpCalls.push({ method: params.method, params: params.commandParams });
          return {};
        }
        if (method === "executeCdpBatch") {
          for (const cmd of params.commands || []) {
            cdpCalls.push({ method: cmd.method, params: cmd.commandParams });
            if (emitDragIntercept && cmd.method === "Input.dispatchMouseEvent" &&
                cmd.commandParams?.type === "mouseMoved" && cmd.commandParams?.buttons === 1) {
              ref?.handleCdpEvent({
                source: { tabId: 1 },
                method: "Input.dragIntercepted",
                params: { data: mockDragData },
              });
            }
          }
          return { results: (params.commands || []).map(() => ({})) };
        }
        return {};
      },
      close: async () => {},
      info: { type: "cdp-direct", apiSupportOverrides: { "Bridge.executeCdpBatch": true } },
    });
    ref = b;
    return b;
  };

  browserRef = makeMockBrowser(true);
  await browserRef.mouseMove(20, 20);
  await browserRef.mouseDown();
  await browserRef.mouseMove(200, 200, { steps: 6 });
  await browserRef.mouseUp();
  assert.ok(cdpCalls.some((c) => c.method === "Input.setInterceptDrags" && c.params.enabled === true));
  assert.ok(cdpCalls.some((c) => c.method === "Input.dispatchDragEvent" && c.params.type === "dragEnter"));
  assert.ok(cdpCalls.some((c) => c.method === "Input.dispatchDragEvent" && c.params.type === "dragOver"));
  assert.ok(cdpCalls.some((c) => c.method === "Input.dispatchDragEvent" && c.params.type === "drop"));
  assert.ok(cdpCalls.some((c) => c.method === "Input.setInterceptDrags" && c.params.enabled === false));

  cdpCalls.length = 0;
  const canvasBrowser = makeMockBrowser(false);
  await canvasBrowser.mouseMove(10, 10);
  await canvasBrowser.mouseDown();
  await canvasBrowser.mouseMove(250, 180, { steps: 6 });
  await canvasBrowser.mouseUp();
  assert.equal(cdpCalls.some((c) => c.method === "Input.dispatchDragEvent"), false);
  const pressedMoves = cdpCalls.filter((c) => c.method === "Input.dispatchMouseEvent" && c.params.type === "mouseMoved" && c.params.buttons === 1);
  assert.equal(pressedMoves.length, 6);
  assert.ok(cdpCalls.some((c) => c.method === "Input.dispatchMouseEvent" && c.params.type === "mouseReleased"));
});

test("BrowserScriptSession browser.tabs.new keeps bound page tab active when currentTabId is already set", async () => {
  let nextId = 10;
  const createdTabs = [];
  const urlsSeen = [];
  const browser = new BridgeBrowser({
    request: async (method, params = {}) => {
      if (method === "getTabs") return createdTabs.map((t) => ({ ...t }));
      if (method === "createTab") {
        const tab = { id: ++nextId, url: params.url || "about:blank", title: "" };
        createdTabs.push(tab);
        return tab;
      }
      if (method === "attach") return null;
      if (method === "navigateTab") {
        const t = createdTabs.find((x) => x.id === params.tabId);
        if (t) t.url = params.url;
        return {};
      }
      if (method === "executeCdp") {
        if (params.method === "Runtime.evaluate" && params.commandParams?.expression === "location.href") {
          const cur = createdTabs.at(-1)?.url || "about:blank";
          return { result: { value: cur } };
        }
        if (params.method === "Runtime.evaluate" && params.commandParams?.expression === "document.readyState") {
          return { result: { value: "complete" } };
        }
        return {};
      }
      return {};
    },
    close: async () => {},
  });
  browser.url = async (tabId) => {
    urlsSeen.push(String(tabId));
    return `https://tab-${tabId}.local`;
  };

  const session = new BrowserScriptSession();
  const res = await session.run(browser, `
    const first = await browser.tabs.new("https://hub.local");
    const afterFirst = await page.url();
    const bg = await browser.tabs.new("https://vendor.local");
    const afterBg = await page.url();
    return { firstId: first.id, bgId: bg.id, afterFirst, afterBg };
  `);

  assert.equal(res.value.firstId, "11");
  assert.equal(res.value.bgId, "12");
  assert.equal(res.value.afterFirst, "https://tab-11.local");
  assert.equal(res.value.afterBg, "https://tab-11.local");
  assert.equal(session.currentTabId, "11");
});

test("ax-tree preserves up to 20 repeated generic sibling rows without collapsing while still collapsing 250", () => {
  const mkRows = (count) => {
    const nodes = [
      { nodeId: "root", role: { value: "RootWebArea" }, name: { value: "Inbox" }, childIds: ["list"] },
      { nodeId: "list", parentId: "root", role: { value: "generic" }, childIds: [] },
    ];
    for (let i = 0; i < count; i++) {
      const rid = `r-${i}`;
      nodes[1].childIds.push(rid);
      nodes.push(
        { nodeId: rid, parentId: "list", role: { value: "generic" }, childIds: [`s-${i}`, `b-${i}`] },
        { nodeId: `s-${i}`, parentId: rid, role: { value: "StaticText" }, name: { value: `Mail ${i}` } },
        { nodeId: `b-${i}`, parentId: rid, role: { value: "button" }, name: { value: `Trash ${i}` }, backendDOMNodeId: 200 + i },
      );
    }
    return nodes;
  };

  const twenty = buildAxState(mkRows(20), { mode: "compact" });
  assert.equal(twenty.lines.some((l) => l.includes("omitted")), false);
  assert.ok(twenty.lines.some((l) => l.includes('button "Trash 19"')));

  const twoFifty = buildAxState(mkRows(250), { mode: "compact" });
  assert.match(twoFifty.lines.join("\n"), /\(\+246 similar items omitted\)/);
});
