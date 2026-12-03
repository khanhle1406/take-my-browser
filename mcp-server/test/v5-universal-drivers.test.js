import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import http from "node:http";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { buildAxState } from "../src/ax-tree.js";
import { BridgeBrowser } from "../src/bridge-browser.js";
import { BidiDriver } from "../src/drivers/bidi-driver.js";
import { DirectCdpDriver } from "../src/drivers/direct-cdp-driver.js";
import { connectDriver } from "../src/drivers/driver-factory.js";
import { detectInstalledBrowsers } from "../src/drivers/driver-interface.js";
import { inpageAxTreeExpression } from "../src/drivers/inpage-ax-serializer.js";
import { SafariDriver } from "../src/drivers/safari-driver.js";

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
    socket.write(
      [
        "HTTP/1.1 101 Switching Protocols",
        "Upgrade: websocket",
        "Connection: Upgrade",
        `Sec-WebSocket-Accept: ${accept}`,
        "",
        "",
      ].join("\r\n"),
    );
    sockets.add(socket);
    let buf = Buffer.alloc(0);
    socket.on("data", (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 2) {
        const opcode = buf[0] & 0x0f;
        const masked = (buf[1] & 0x80) !== 0;
        let len = buf[1] & 0x7f;
        let offset = 2;
        if (len === 126) {
          if (buf.length < 4) return;
          len = buf.readUInt16BE(2);
          offset = 4;
        } else if (len === 127) {
          if (buf.length < 10) return;
          len = Number(buf.readBigUInt64BE(2));
          offset = 10;
        }
        const maskLen = masked ? 4 : 0;
        if (buf.length < offset + maskLen + len) return;
        const mask = masked ? buf.subarray(offset, offset + 4) : null;
        offset += maskLen;
        const rawPayload = Buffer.from(buf.subarray(offset, offset + len));
        buf = buf.subarray(offset + len);
        if (opcode === 0x8) {
          socket.end();
          return;
        }
        if (mask) {
          for (let i = 0; i < rawPayload.length; i++) {
            rawPayload[i] ^= mask[i % 4];
          }
        }
        if (opcode === 0x1) {
          const parsed = JSON.parse(rawPayload.toString("utf8"));
          onMessage(parsed, (replyObj) => socket.write(encodeWsText(JSON.stringify(replyObj))));
        }
      }
    });
    socket.on("close", () => sockets.delete(socket));
  });

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({
        wsUrl: `ws://127.0.0.1:${port}/devtools/browser/test`,
        async close() {
          for (const s of sockets) s.destroy();
          await new Promise((r) => server.close(r));
        },
      });
    });
  });
}

test("DirectCdpDriver connects over WS, flattens sessions, enforces firewall/policy, and runs executeCdpBatch", async () => {
  const cdpSeen = [];
  const wsServer = await startMockWsServer((msg, send) => {
    cdpSeen.push(msg);
    if (msg.method === "Target.setDiscoverTargets") return send({ id: msg.id, result: {} });
    if (msg.method === "Target.getTargets") {
      return send({
        id: msg.id,
        result: {
          targetInfos: [
            { targetId: "tgt-1", type: "page", url: "https://shop.local/", title: "Shop", attached: false },
            { targetId: "tgt-2", type: "page", url: "chrome://settings", title: "Settings", attached: false },
          ],
        },
      });
    }
    if (msg.method === "Target.attachToTarget") {
      return send({ id: msg.id, result: { sessionId: msg.params?.targetId === "tgt-bg-2" ? "sess-bg-2" : "sess-1" } });
    }
    if (msg.method === "Target.createTarget") {
      send({ method: "Target.targetCreated", params: { targetInfo: { targetId: "tgt-popup-9", type: "page", url: "https://shop.local/popup", title: "Popup", openerId: "tgt-1" } } });
      return send({ id: msg.id, result: { targetId: "tgt-bg-2" } });
    }
    if (msg.method === "DOM.resolveNode") {
      return send({ id: msg.id, result: { object: { objectId: "obj-direct-1" } } });
    }
    if (msg.method === "Runtime.callFunctionOn") {
      return send({ id: msg.id, result: { result: { value: { ok: true, idPassed: msg.params.objectId } } } });
    }
    if (msg.method === "Page.captureScreenshot") {
      send({ method: "Page.loadEventFired", sessionId: "sess-1", params: { timestamp: 1 } });
      return send({ id: msg.id, result: { data: "YmFzZTY0" } });
    }
    return send({ id: msg.id, result: {} });
  });

  try {
    const { client, transport } = await connectDriver({ connectMode: "cdp", cdpUrl: wsServer.wsUrl, browser: "edge" });
    const receivedEvents = [];
    client.onEvent((method, params) => receivedEvents.push({ method, params }));
    assert.equal(transport, "cdp");
    assert.ok(client instanceof DirectCdpDriver);

    const tabs = await client.request("getTabs");
    assert.equal(tabs.length, 1);
    assert.equal(tabs[0].url, "https://shop.local/");

    await client.request("executeCdp", { target: { tabId: tabs[0].id }, method: "Page.captureScreenshot", commandParams: {} });
    await new Promise((r) => setTimeout(r, 10));
    assert.ok(
      receivedEvents.some((e) => e.method === "onCDPEvent" && e.params?.source?.tabId === tabs[0].id && e.params?.method === "Page.loadEventFired"),
      "expected onCDPEvent wrapped with source.tabId",
    );

    await assert.rejects(
      () => client.request("executeCdp", { target: { tabId: tabs[0].id }, method: "Network.getCookies", commandParams: {} }),
      /blocks|STORAGE_CDP/i,
    );

    await assert.rejects(
      () => client.request("createTab", { url: "chrome://extensions" }),
      /blocked/i,
    );

    const batch = await client.request("executeCdpBatch", {
      target: { tabId: tabs[0].id },
      commands: [
        { method: "DOM.resolveNode", commandParams: { backendNodeId: 5 } },
        { method: "Runtime.callFunctionOn", commandParams: { objectId: "$prev.object.objectId", functionDeclaration: "function(){}" } },
      ],
    });
    assert.equal(batch.results[1].result.value.idPassed, "obj-direct-1");

    await client.request("navigateTab", { tabId: tabs[0].id, url: "https://shop.local/checkout" });
    assert.ok(cdpSeen.some((m) => m.method === "Page.navigate" && m.params?.url === "https://shop.local/checkout"));

    await client.request("createTab", { url: "https://shop.local/bg" });
    const createCall = cdpSeen.find((m) => m.method === "Target.createTarget");
    assert.equal(createCall?.params?.background, true);
    await new Promise((r) => setTimeout(r, 10));
    assert.ok(
      receivedEvents.some((e) => e.method === "onTabCreated" && e.params?.openerTabId === tabs[0].id && e.params?.tab?.url === "https://shop.local/popup"),
      "expected onTabCreated emitted from Target.targetCreated openerId",
    );

    const browser = await BridgeBrowser.connect({ connectMode: "cdp", cdpUrl: wsServer.wsUrl, browser: "brave" });
    const browserTabs = await browser.listTabs();
    assert.equal(browserTabs[0].url, "https://shop.local/");
    await browser.close();
    client.close();
  } finally {
    await wsServer.close();
  }
});

test("BidiDriver translates Firefox/Zen WebDriver BiDi calls and feeds inpage AX serializer into buildAxState", async () => {
  const sampleTree = {
    type: "object",
    value: [
      [
        "nodes",
        {
          type: "array",
          value: [
            {
              type: "object",
              value: [
                ["nodeId", { type: "string", value: "ax-1" }],
                ["role", { type: "object", value: [["value", { type: "string", value: "RootWebArea" }]] }],
                ["name", { type: "object", value: [["value", { type: "string", value: "Zen Demo" }]] }],
                ["backendDOMNodeId", { type: "number", value: 1 }],
                ["childIds", { type: "array", value: [{ type: "string", value: "ax-2" }] }],
              ],
            },
            {
              type: "object",
              value: [
                ["nodeId", { type: "string", value: "ax-2" }],
                ["parentId", { type: "string", value: "ax-1" }],
                ["role", { type: "object", value: [["value", { type: "string", value: "button" }]] }],
                ["name", { type: "object", value: [["value", { type: "string", value: "Launch" }]] }],
                ["backendDOMNodeId", { type: "number", value: 2 }],
                ["childIds", { type: "array", value: [] }],
              ],
            },
          ],
        },
      ],
    ],
  };

  const wsServer = await startMockWsServer((msg, send) => {
    if (msg.method === "browsingContext.getTree") {
      return send({
        id: msg.id,
        type: "success",
        result: { contexts: [{ context: "ctx-1", url: "https://firefox.example/" }] },
      });
    }
    if (msg.method === "browsingContext.navigate") {
      return send({ id: msg.id, type: "success", result: { navigation: "nav-1" } });
    }
    if (msg.method === "browsingContext.captureScreenshot") {
      return send({ id: msg.id, type: "success", result: { data: "cG5n" } });
    }
    if (msg.method === "script.evaluate") {
      if (String(msg.params?.expression).includes("RootWebArea")) {
        return send({ id: msg.id, type: "success", result: { type: "success", result: sampleTree } });
      }
      return send({ id: msg.id, type: "success", result: { type: "success", result: { type: "number", value: 99 } } });
    }
    return send({ id: msg.id, type: "success", result: {} });
  });

  try {
    const { client, transport } = await connectDriver({ browser: "zen", bidiUrl: wsServer.wsUrl });
    assert.equal(transport, "bidi");
    assert.ok(client instanceof BidiDriver);

    const tabs = await client.request("getTabs");
    assert.equal(tabs[0].url, "https://firefox.example/");
    const ax = await client.request("executeCdp", { target: { tabId: tabs[0].id }, method: "Accessibility.getFullAXTree" });
    const state = buildAxState(ax.nodes);
    assert.match(state.lines.join("\n"), /button "Launch"/);

    const evalRes = await client.request("executeCdp", {
      target: { tabId: tabs[0].id },
      method: "Runtime.evaluate",
      commandParams: { expression: "33 * 3" },
    });
    assert.equal(evalRes.result.value, 99);
    const navRes = await client.request("navigateTab", { tabId: tabs[0].id, url: "https://firefox.example/next" });
    assert.equal(navRes.loaderId, "nav-1");
    client.close();
  } finally {
    await wsServer.close();
  }
});

test("SafariDriver drives W3C WebDriver Classic HTTP endpoints and inpageAxTreeExpression compiles cleanly", async () => {
  const seenUrls = [];
  const srv = http.createServer(async (req, res) => {
    const url = req.url || "/";
    seenUrls.push(`${req.method} ${url}`);
    res.writeHead(200, { "content-type": "application/json" });
    if (url === "/session" && req.method === "POST") {
      return res.end(JSON.stringify({ value: { sessionId: "saf-1" } }));
    }
    if (url.endsWith("/window/handles")) {
      return res.end(JSON.stringify({ value: ["win-1"] }));
    }
    if (url.endsWith("/screenshot")) {
      return res.end(JSON.stringify({ value: "c2FmYXJp" }));
    }
    if (url.endsWith("/execute/sync")) {
      return res.end(JSON.stringify({ value: { ok: true, safari: 1 } }));
    }
    return res.end(JSON.stringify({ value: null }));
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const { port } = srv.address();

  try {
    const { client, transport } = await connectDriver({ browser: "safari", safariUrl: `http://127.0.0.1:${port}` });
    assert.equal(transport, "safari");
    assert.ok(client instanceof SafariDriver);
    const tabs = await client.request("getTabs");
    assert.equal(tabs.length, 1);
    const shot = await client.request("executeCdp", { target: { tabId: tabs[0].id }, method: "Page.captureScreenshot" });
    assert.equal(shot.data, "c2FmYXJp");
    await client.request("navigateTab", { tabId: tabs[0].id, url: "https://safari.example/" });
    assert.ok(seenUrls.includes("POST /session/saf-1/url"));
    client.close();
  } finally {
    await new Promise((r) => srv.close(r));
  }

  // Verify inpageAxTreeExpression executes cleanly in a tiny synthetic DOM and produces buildAxState-ready nodes
  const expr = inpageAxTreeExpression();
  const fakeButton = {
    nodeType: 1,
    tagName: "BUTTON",
    childNodes: [{ nodeType: 3, nodeValue: "Continue" }],
    attributes: {},
    getAttribute(k) { return this.attributes[k] ?? null; },
    hasAttribute(k) { return k in this.attributes; },
    closest() { return null; },
    innerText: "Continue",
  };
  const fakeDoc = {
    title: "Test Page",
    activeElement: null,
    documentElement: { tagName: "HTML", childNodes: [] },
    body: { tagName: "BODY", childNodes: [fakeButton] },
    querySelector: () => null,
    getElementById: () => null,
  };
  const sandbox = {
    document: fakeDoc,
    CSS: { escape: (s) => s },
    getComputedStyle: () => ({ display: "block", visibility: "visible" }),
  };
  const extracted = vm.runInNewContext(expr, sandbox);
  assert.ok(Array.isArray(extracted.nodes));
  const formatted = buildAxState(extracted.nodes);
  assert.match(formatted.lines.join("\n"), /button "Continue"/);
});

test("detectInstalledBrowsers and CLI doctor --json expose multi-browser inventory", () => {
  const inv = detectInstalledBrowsers();
  assert.ok(Array.isArray(inv.chromium));
  assert.ok(Array.isArray(inv.firefox));
  assert.ok(Array.isArray(inv.safari));

  const cli = fileURLToPath(new URL("../bin/browser-use.js", import.meta.url));
  const res = spawnSync(process.execPath, [cli, "doctor", "--bridge", path.join("/nonexistent-dir-v5", "bridge.json"), "--json"], {
    encoding: "utf8",
  });
  const parsed = JSON.parse(res.stdout);
  assert.equal(parsed.ready, false);
  assert.ok(Array.isArray(parsed.checks?.browsers?.chromium));
  assert.ok(Array.isArray(parsed.checks?.browsers?.firefox));
  assert.ok(Array.isArray(parsed.checks?.browsers?.safari));
});
