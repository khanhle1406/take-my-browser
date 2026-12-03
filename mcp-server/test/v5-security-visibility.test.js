import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import {
  classifyBlockingExtensionError,
  getDeniedCdpMessage,
  isExposedUrl,
} from "../src/cdp-policy.js";
import {
  somOverlayInstallExpression,
  somOverlayRemoveExpression,
  sourceInspectFunctionDeclaration,
} from "../src/source-inspector.js";
import { BridgeBrowser } from "../src/bridge-browser.js";
import { BrowserScriptSession } from "../src/script-runner.js";
import { buildAxDiff } from "../src/ax-tree.js";

function eventEmitter() {
  const listeners = new Set();
  return {
    addListener(fn) { listeners.add(fn); },
    removeListener(fn) { listeners.delete(fn); },
    async emit(...args) {
      for (const fn of [...listeners]) await fn(...args);
    },
  };
}

function createRpcBridge({ tabs = [], cdpHandler }) {
  const calls = [];
  const request = async (method, params = {}) => {
    calls.push({ method, params });
    if (method === "getInfo") {
      return {
        type: "extension",
        family: "chrome",
        name: "TestBridge",
        version: "1",
        apiSupportOverrides: {
          "Bridge.executeCdpBatch": true,
          "Bridge.attachFocusAndPage": true,
          "Bridge.isolatedWorld": true,
          "Bridge.visibilityGuard": true,
        },
      };
    }
    if (method === "getTabs") return tabs;
    if (method === "attach" || method === "markTab" || method === "watchDownloads" || method === "unwatchDownloads" || method === "turnEnded") {
      return {};
    }
    if (method === "executeCdp") {
      return await cdpHandler(params.method, params.commandParams ?? {}, params.target);
    }
    if (method === "executeCdpBatch") {
      const results = [];
      for (const cmd of params.commands ?? []) {
        try {
          results.push(await cdpHandler(cmd.method, cmd.commandParams ?? {}, params.target));
        } catch (err) {
          if (cmd.ignoreError) results.push({ error: err.message });
          else throw err;
        }
      }
      return { results };
    }
    return {};
  };
  return { request, calls };
}

test("cdp-policy blocks dangerous and storage CDP methods and filters exposed URLs", () => {
  assert.match(getDeniedCdpMessage("Network.getAllCookies") || "", /blocks|STORAGE_CDP/i);
  assert.match(getDeniedCdpMessage("Storage.getCookies") || "", /blocks|STORAGE_CDP/i);
  assert.match(getDeniedCdpMessage("IndexedDB.requestData") || "", /blocks|STORAGE_CDP/i);
  assert.match(getDeniedCdpMessage("DOMStorage.getDOMStorageItems") || "", /blocks|STORAGE_CDP/i);
  assert.match(getDeniedCdpMessage("Target.createBrowserContext") || "", /blocks|STORAGE_CDP/i);
  assert.match(getDeniedCdpMessage("Target.attachToBrowserTarget") || "", /blocks|STORAGE_CDP/i);
  assert.equal(getDeniedCdpMessage("Network.getCookies", { allowStorage: true }), null);
  assert.equal(getDeniedCdpMessage("Storage.getCookies", { allowStorage: true }), null);
  assert.equal(getDeniedCdpMessage("Page.captureScreenshot"), null);

  assert.equal(isExposedUrl("https://example.com/app"), true);
  assert.equal(isExposedUrl("about:blank"), true);
  assert.equal(isExposedUrl("chrome://settings"), false);
  assert.equal(isExposedUrl("chrome-extension://abcdef/popup.html"), false);
  assert.equal(isExposedUrl("edge://flags"), false);
  assert.equal(isExposedUrl("file:///etc/passwd"), false);
  assert.equal(isExposedUrl("file:///etc/passwd", { fileAccess: true }), true);
  assert.equal(isExposedUrl("https://chromewebstore.google.com/detail/xyz"), false);

  assert.match(
    classifyBlockingExtensionError("Cannot access chrome-extension://nngceckbapebfimnlniiiahkandclblb") || "",
    /Bitwarden|chrome-extension/i,
  );
});

test("extension background.js enforces CDP deny-list, URL firewall, silent reattach, and blocking hints", async () => {
  const source = await readFile(new URL("../extension/background.js", import.meta.url), "utf8");
  const onEvent = eventEmitter();
  const onDetach = eventEmitter();
  const onMessage = eventEmitter();
  const onDisconnect = eventEmitter();
  const onClicked = eventEmitter();
  const replies = [];
  const attachCalls = [];
  const cdpCalls = [];
  let failAttachOnce = false;

  const tabs = new Map([
    [1, { id: 1, windowId: 1, groupId: -1, url: "https://example.com", title: "Example", active: false, discarded: false }],
    [2, { id: 2, windowId: 1, groupId: -1, url: "chrome://settings", title: "Settings", active: false, discarded: false }],
    [3, { id: 3, windowId: 1, groupId: -1, url: "https://discarded.example", title: "Discarded", active: false, discarded: true }],
  ]);

  const port = { onMessage, onDisconnect, postMessage: (msg) => replies.push(msg), disconnect() {} };
  const chrome = {
    runtime: { connectNative: () => port, id: "ext-1" },
    tabs: {
      onRemoved: eventEmitter(),
      onCreated: eventEmitter(),
      onActivated: eventEmitter(),
      async create(opts) {
        const t = { id: 9, windowId: 1, groupId: -1, url: opts.url || "about:blank", title: "", active: false };
        tabs.set(9, t);
        return t;
      },
      async query() { return [...tabs.values()]; },
      async get(id) { return tabs.get(id) ?? null; },
      async remove(id) { tabs.delete(id); },
    },
    action: { onClicked, async setBadgeText() {} },
    downloads: { onCreated: eventEmitter(), onChanged: eventEmitter() },
    debugger: {
      onEvent,
      onDetach,
      async attach(target) {
        attachCalls.push(target.tabId);
        if (failAttachOnce) {
          failAttachOnce = false;
          throw new Error("Another debugger (chrome-extension://aeblfdkhhhdcdjpifhhbdiojplfjncoa) is already attached to this tab");
        }
      },
      async detach() {},
      async sendCommand(target, method, params) {
        cdpCalls.push({ tabId: target.tabId, method, params });
        return {};
      },
    },
  };

  runInNewContext(source, { chrome, console });
  await new Promise((r) => setTimeout(r, 10));
  let nextId = 1;
  const sendRpc = async (msg) => {
    const id = nextId++;
    await onMessage.emit({ id, ...msg });
    return replies.find((r) => r.id === id);
  };

  const listed = await sendRpc({ method: "listTabs" });
  assert.equal(listed.ok, true, listed.error);
  const listedUrls = listed.value.map((t) => t.url);
  assert.ok(listedUrls.includes("https://example.com"));
  assert.ok(!listedUrls.includes("chrome://settings"));

  const deniedClaim = await sendRpc({ method: "claimTab", tabId: 2 });
  assert.equal(deniedClaim.ok, false);
  assert.match(deniedClaim.error, /cannot be claimed|internal/i);

  const discardedClaim = await sendRpc({ method: "claimTab", tabId: 3 });
  assert.equal(discardedClaim.ok, false);
  assert.match(discardedClaim.error, /unavailable/i);

  const okClaim = await sendRpc({ method: "claimTab", tabId: 1 });
  assert.equal(okClaim.ok, true, okClaim.error);

  failAttachOnce = true;
  const conflictAttach = await sendRpc({ method: "attach", tabId: 1 });
  assert.equal(conflictAttach.ok, false);
  assert.match(conflictAttach.error, /1Password|chrome-extension/i);

  const okAttach = await sendRpc({ method: "attach", tabId: 1 });
  assert.equal(okAttach.ok, true, okAttach.error);

  const blockedStorage = await sendRpc({
    method: "execute",
    tabId: 1,
    details: { method: "Network.getCookies", params: {} },
  });
  assert.equal(blockedStorage.ok, false);
  assert.match(blockedStorage.error, /blocks|STORAGE_CDP/i);

  const unlock = await sendRpc({
    method: "setConfig",
    details: { allowStorageCdp: true },
  });
  assert.equal(unlock.ok, true);
  assert.equal(unlock.value.allowStorageCdp, true);

  const allowedStorage = await sendRpc({
    method: "execute",
    tabId: 1,
    details: { method: "Network.getCookies", params: {} },
  });
  assert.equal(allowedStorage.ok, true, allowedStorage.error);

  const enablePage = await sendRpc({
    method: "execute",
    tabId: 1,
    details: { method: "Page.enable", params: {} },
  });
  assert.equal(enablePage.ok, true, enablePage.error);

  const beforeReattachCount = attachCalls.length;
  await onDetach.emit({ tabId: 1 }, "unknown_transient_detach");
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(attachCalls.length > beforeReattachCount, true, "expected silent reattach on unexpected detach");
  assert.ok(cdpCalls.some((c) => c.method === "Page.enable"));

  const afterUnexpectedCount = attachCalls.length;
  await onDetach.emit({ tabId: 1 }, "canceled_by_user");
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(attachCalls.length, afterUnexpectedCount, "canceled_by_user must not silently reattach");
});

test("BridgeBrowser enforces CDP policy, Visibility Guard, Isolated World, keyEvents, SoM overlay, and sourceLocation", async () => {
  let visibilityState = "hidden";
  let isolatedEvalCount = 0;
  let mainEvalCount = 0;
  const cdpCalls = [];

  const { request } = createRpcBridge({
    tabs: [{ id: 1, url: "https://app.local/", title: "App", active: true }],
    async cdpHandler(method, params) {
      cdpCalls.push({ method, params });
      if (method === "Emulation.setFocusEmulationEnabled") {
        visibilityState = "visible";
        return {};
      }
      if (method === "Page.getFrameTree") {
        return { frameTree: { frame: { id: "frame-1" }, childFrames: [] } };
      }
      if (method === "Page.createIsolatedWorld") {
        return { executionContextId: 77 };
      }
      if (method === "Page.getLayoutMetrics") {
        return { cssVisualViewport: { clientWidth: 1200, clientHeight: 800, pageX: 0, pageY: 0 } };
      }
      if (method === "Page.captureScreenshot") {
        return { data: Buffer.from("fakeimg").toString("base64") };
      }
      if (method === "Runtime.evaluate") {
        if (params.contextId === 77) isolatedEvalCount += 1;
        else mainEvalCount += 1;

        if (params.expression === "document.visibilityState") {
          return { result: { value: visibilityState } };
        }
        if (params.expression === "window.devicePixelRatio") {
          return { result: { value: 1 } };
        }
        if (String(params.expression).includes("__codex_bu_som_overlay__")) {
          return { result: { value: { count: 1 } } };
        }
        if (String(params.expression).includes("getBoundingClientRect")) {
          return { result: { value: [{ index: 0, x: 10, y: 20, width: 100, height: 30 }] } };
        }
        if (String(params.expression).includes("elementFromPoint")) {
          if (String(params.expression).includes("__reactFiber$")) {
            return {
              result: {
                value: {
                  framework: "react",
                  componentName: "CheckoutButton",
                  source: { fileName: "src/CheckoutButton.tsx", lineNumber: 42, columnNumber: 9 },
                  props: { variant: "primary" },
                  hierarchy: [],
                },
              },
            };
          }
          return { result: { value: { x: 10, y: 20, elements: [{ tag: "button", locators: ["role=button[name=\"Pay\"]"] }] } } };
        }
        if (String(params.expression).includes("document.querySelectorAll")) {
          return { result: { value: [] } };
        }
        if (String(params.expression).includes("locatorResolve") || String(params.expression).includes("document")) {
          return { result: { value: { ok: true, count: 1, tag: "button" } } };
        }
        return { result: { value: params.contextId === 77 ? "isolated-ok" : "main-ok" } };
      }
      if (method === "DOM.resolveNode") {
        return { object: { objectId: "obj-source-1" } };
      }
      if (method === "Runtime.callFunctionOn") {
        return {
          result: {
            value: {
              framework: "react",
              componentName: "CheckoutButton",
              source: { fileName: "src/CheckoutButton.tsx", lineNumber: 42, columnNumber: 9 },
              props: { variant: "primary" },
              hierarchy: [],
            },
          },
        };
      }
      return {};
    },
  });

  const info = await request("getInfo");
  const browser = new BridgeBrowser({
    request,
    close: () => {},
    sessionId: "s1",
    turnId: "t1",
    info,
  });
  browser.activeTabId = 1;
  browser.ownedTabs.add(1);
  browser.tabs.set(1, { id: 1, url: "https://app.local/", title: "App", active: true });

  // Screenshot with visibility recovery + SoM labels
  const shot = await browser.screenshot(1, { labels: true });
  assert.equal(shot.tab_id, "1");
  assert.ok(cdpCalls.some((c) => c.method === "Emulation.setFocusEmulationEnabled"));
  assert.ok(cdpCalls.some((c) => c.method === "Runtime.evaluate" && String(c.params.expression).includes("__codex_bu_som_overlay__") && String(c.params.expression).includes("appendChild")));
  assert.ok(cdpCalls.some((c) => c.method === "Runtime.evaluate" && String(c.params.expression).includes("__codex_bu_som_overlay__") && String(c.params.expression).includes("el.remove()")));

  // Isolated world evaluation via evaluate(..., { world: "isolated" })
  const isoRes = await browser.evaluate("1 + 1", { tabId: 1, world: "isolated" });
  assert.equal(isoRes.value, "isolated-ok");
  assert.ok(isolatedEvalCount >= 1);

  // Main world default unchanged
  const beforeMain = mainEvalCount;
  const mainRes = await browser.evaluate("1 + 1", { tabId: 1 });
  assert.equal(mainRes.value, "main-ok");
  assert.equal(mainEvalCount, beforeMain + 1);

  // keyEvents typing dispatches keyDown + keyUp per ASCII character
  await browser.typeText("ab", { tabId: 1, keyEvents: true });
  const keyDowns = cdpCalls.filter((c) => c.method === "Input.dispatchKeyEvent" && c.params.type === "keyDown");
  const keyUps = cdpCalls.filter((c) => c.method === "Input.dispatchKeyEvent" && c.params.type === "keyUp");
  assert.equal(keyDowns.length, 2);
  assert.equal(keyUps.length, 2);
  assert.equal(keyDowns[0].params.key, "a");

  // inspectElement merges source inspector result
  const inspected = await browser.inspectElement(10, 20, { tabId: 1 });
  assert.equal(inspected.source?.framework, "react");
  assert.equal(inspected.source?.componentName, "CheckoutButton");
  assert.equal(inspected.source?.source?.lineNumber, 42);

  // Runner exposure checks for world / keyEvents
  const runner = new BrowserScriptSession();
  const scriptRes = await runner.run(browser, `
    const iso = await page.evaluate(() => 42, { world: "isolated" });
    await page.type("x", { keyEvents: true });
    return { iso };
  `);
  assert.equal(scriptRes.value.iso, "isolated-ok");

  // Source inspector helpers produce valid JS strings
  assert.ok(sourceInspectFunctionDeclaration().includes("__reactFiber$"));
  assert.ok(somOverlayInstallExpression([{ index: 1, x: 5, y: 5 }]).includes("__codex_bu_som_overlay__"));
  assert.ok(somOverlayRemoveExpression().includes("el.remove()"));
});

test("ax-tree buildAxDiff falls back to mode full when diff exceeds full size on real pages", () => {
  const prevEntries = Array.from({ length: 24 }, (_, i) => ({
    idx: i,
    key: `btn-${i}`,
    body: `button "Action Button Number ${i} With Descriptive Label"`,
    line: `[${i}] button "Action Button Number ${i} With Descriptive Label"`,
  }));
  const nextEntries = prevEntries.map((e, i) => ({
    idx: i,
    key: e.key,
    body: `button "Updated Primary Action Button Number ${i} Label"`,
    line: `[${i}] button "Updated Primary Action Button Number ${i} Label"`,
  }));
  const diff = buildAxDiff(
    { documentKey: "doc-1", entries: prevEntries },
    { documentKey: "doc-1", entries: nextEntries, lines: nextEntries.map((e) => e.line) },
  );
  assert.equal(diff.mode, "full");
  assert.match(diff.lines.join("\n"), /Updated Primary Action Button/);
});

test("BridgeBrowser routes cross-origin same-process iframes via frame-world Page.createIsolatedWorld", async () => {
  const cdpCalls = [];
  const { request } = createRpcBridge({
    tabs: [{ id: 1, url: "http://127.0.0.1:4001/t04-iframe", title: "Host", active: true }],
    async cdpHandler(method, params) {
      cdpCalls.push({ method, params });
      if (method === "Target.setAutoAttach" || method === "DOM.enable") return {};
      if (method === "DOM.getDocument") {
        return { root: { nodeId: 1, documentURL: "http://127.0.0.1:4001/t04-iframe" } };
      }
      if (method === "DOM.querySelector") {
        return { nodeId: 10 };
      }
      if (method === "DOM.describeNode") {
        return {
          node: {
            frameId: "child-frame-7",
            contentDocument: { nodeId: 20, documentURL: "http://127.0.0.1:4002/t04-frame" },
          },
        };
      }
      if (method === "Page.createIsolatedWorld") {
        return { executionContextId: params.frameId === "child-frame-7" ? 88 : 11 };
      }
      if (method === "Runtime.evaluate") {
        if (String(params.expression).includes("installed")) {
          return { result: { value: { installed: true, v: 4 } } };
        }
        assert.equal(params.contextId, 88);
        return { result: { value: { ok: true, count: 1 } } };
      }
      return {};
    },
  });

  const info = await request("getInfo");
  const browser = new BridgeBrowser({ request, close: () => {}, sessionId: "s-frame", turnId: "t-frame", info });
  browser.activeTabId = 1;
  browser.ownedTabs.add(1);
  browser.tabs.set(1, { id: 1, url: "http://127.0.0.1:4001/t04-iframe", title: "Host", active: true });

  await browser.locatorFill("css=#cvv", "742", { tabId: 1, frame: "iframe#vault-frame" });
  const frameWorldCall = cdpCalls.find((c) => c.method === "Page.createIsolatedWorld" && c.params.frameId === "child-frame-7");
  assert.ok(frameWorldCall, "expected Page.createIsolatedWorld targeting child-frame-7");
});

test("Wave 1 Playwright parity: stateful mouse drag/wheel, keyboard.type keyEvents, once dialog, and locator.dragTo", async () => {
  const cdpCalls = [];
  const { request } = createRpcBridge({
    tabs: [{ id: 1, url: "http://127.0.0.1:4001/canvas", title: "Canvas", active: true }],
    async cdpHandler(method, params) {
      cdpCalls.push({ method, params });
      if (method === "Runtime.evaluate") {
        const expr = String(params.expression || "");
        if (expr === "document.visibilityState") return { result: { value: "visible" } };
        if (expr.includes("installed")) return { result: { value: { installed: true, v: 4 } } };
        if (expr.includes("#src")) return { result: { value: { count: 1, box: { x: 10, y: 10, width: 20, height: 20 } } } };
        if (expr.includes("#dst")) return { result: { value: { count: 1, box: { x: 200, y: 200, width: 40, height: 40 } } } };
        return { result: { value: { ok: true, count: 1 } } };
      }
      if (method === "DOM.resolveNode") return { object: { objectId: "obj-1" } };
      if (method === "Runtime.callFunctionOn") {
        const argStr = JSON.stringify(params.arguments || []);
        if (argStr.includes("#src")) return { result: { value: { count: 1, box: { x: 10, y: 10, width: 20, height: 20 } } } };
        if (argStr.includes("#dst")) return { result: { value: { count: 1, box: { x: 200, y: 200, width: 40, height: 40 } } } };
        return { result: { value: { count: 1, ok: true } } };
      }
      return {};
    },
  });

  const info = await request("getInfo");
  const browser = new BridgeBrowser({ request, close: () => {}, sessionId: "s-wave1", turnId: "t-wave1", info });
  browser.activeTabId = 1;
  browser.ownedTabs.add(1);
  browser.tabs.set(1, { id: 1, url: "http://127.0.0.1:4001/canvas", title: "Canvas", active: true });

  const session = new BrowserScriptSession();
  let dialogHandled = false;
  await session.run(browser, `
    await page.mouse.move(10, 20);
    await page.mouse.down();
    await page.mouse.move(100, 120, { steps: 3 });
    await page.mouse.up();
    await page.mouse.wheel(0, 300);
    await page.keyboard.type("ab");
    await page.locator("#src").dragTo(page.locator("#dst"), { steps: 4 });
  `);

  const movedDuringDown = cdpCalls.filter((c) => c.method === "Input.dispatchMouseEvent" && c.params.type === "mouseMoved" && c.params.buttons === 1);
  assert.ok(movedDuringDown.length >= 3, `expected >= 3 mouseMoved events with buttons=1, got ${movedDuringDown.length}`);
  const wheelEvent = cdpCalls.find((c) => c.method === "Input.dispatchMouseEvent" && c.params.type === "mouseWheel");
  assert.equal(wheelEvent?.params?.x, 100);
  assert.equal(wheelEvent?.params?.y, 120);
  assert.equal(wheelEvent?.params?.deltaY, 300);
  const keyDownEvents = cdpCalls.filter((c) => c.method === "Input.dispatchKeyEvent" && c.params.type === "keyDown");
  assert.ok(keyDownEvents.length >= 2, "keyboard.type should dispatch trusted keyDown/keyUp by default");

  // Verify page.once("dialog", ...) auto-accepts prompt without pre-click errors
  const origRun = session.run(browser, `
    globalThis.__dlgSeen = [];
    page.once("dialog", async (d) => {
      globalThis.__dlgSeen.push(d.type() + ":" + d.message());
      await d.accept("OK");
    });
    await sleep(30);
  `);
  await new Promise((r) => setTimeout(r, 10));
  browser.handleCdpEvent({
    source: { tabId: 1 },
    method: "Page.javascriptDialogOpening",
    params: { type: "prompt", message: "Phrase?", defaultPrompt: "" },
  });
  await origRun;
  dialogHandled = cdpCalls.some((c) => c.method === "Page.handleJavaScriptDialog" && c.params.accept === true && c.params.promptText === "OK");
  assert.equal(dialogHandled, true);
});
