import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { LOCATOR_RUNTIME_VERSION, locatorExpression, locatorRuntimeInstallExpression } from "../src/locators.js";
import { BrowserScriptSession } from "../src/script-runner.js";
import { createStandaloneServer } from "../src/server.js";
import { runBrowserAgent } from "../src/agent/browser-agent.js";
import { buildErrorTaxonomy, classifyToolError, renderCazeMarkdown, scoreCazeRun } from "../bench/arena/caze-scorer.mjs";
import { CAZE_TASK_IDS, startCazeFixtures } from "../bench/arena/caze-fixtures.mjs";

function makeLocatorDomContext({ vw = 1280, vh = 800, hitFn } = {}) {
  const win = {
    innerWidth: vw,
    innerHeight: vh,
    getComputedStyle: (el) => ({
      display: el._style?.display ?? "block",
      visibility: el._style?.visibility ?? "visible",
      opacity: el._style?.opacity ?? "1",
      position: el._style?.position ?? "static",
      cursor: el._style?.cursor ?? "auto",
    }),
  };
  const doc = {
    nodeType: 9,
    documentElement: null,
    body: null,
    _all: [],
    querySelectorAll(css) {
      return this._all.filter((el) => el._matches(css));
    },
    getElementById(id) {
      return this._all.find((el) => el.id === id) || null;
    },
    elementFromPoint: (x, y) => (hitFn ? hitFn(x, y) : null),
  };
  doc.defaultView = win;
  const ctx = {
    document: doc,
    window: win,
    CSS: { escape: (s) => String(s) },
    HTMLInputElement: function HTMLInputElement() {},
    HTMLButtonElement: function HTMLButtonElement() {},
    HTMLSelectElement: function HTMLSelectElement() {},
    HTMLTextAreaElement: function HTMLTextAreaElement() {},
    getComputedStyle: win.getComputedStyle,
  };
  return { ctx, doc, win };
}

function makeEl(doc, { tag = "button", id = "", role = "", ariaLabel = "", text = "", cls = "", box = { x: 100, y: 100, w: 80, h: 32 }, style = {}, parent = null } = {}) {
  const el = {
    nodeType: 1,
    tagName: tag.toUpperCase(),
    id,
    className: cls,
    innerText: text,
    textContent: text,
    children: [],
    parentElement: parent,
    parentNode: parent,
    ownerDocument: doc,
    _style: style,
    _attrs: {
      ...(role ? { role } : {}),
      ...(ariaLabel ? { "aria-label": ariaLabel } : {}),
    },
    _box: { ...box },
    getAttribute(k) { return this._attrs[k] ?? null; },
    hasAttribute(k) { return Object.prototype.hasOwnProperty.call(this._attrs, k); },
    getBoundingClientRect() {
      return { left: this._box.x, top: this._box.y, width: this._box.w, height: this._box.h, right: this._box.x + this._box.w, bottom: this._box.y + this._box.h };
    },
    getRootNode() { return doc; },
    scrollIntoView() {},
    matches(sel) { return this._matches(sel); },
    _matches(sel) {
      return sel.split(",").some((part) => {
        const s = part.trim();
        if (s === tag) return true;
        if (s === `[role="${this._attrs.role}"]`) return true;
        if (s === "[aria-label]" && this._attrs["aria-label"]) return true;
        if (s === `:disabled`) return Boolean(this.disabled);
        return false;
      });
    },
    closest(sel) {
      const parts = sel.split(",").map((x) => x.trim());
      for (let cur = this; cur; cur = cur.parentElement) {
        if (parts.some((p) => (p === `[role="${cur._attrs?.role}"]`) || (p.startsWith(".") && String(cur.className || "").includes(p.slice(1))))) {
          return cur;
        }
      }
      return null;
    },
    contains(other) {
      for (let cur = other; cur; cur = cur.parentNode) {
        if (cur === this) return true;
      }
      return false;
    },
  };
  doc._all.push(el);
  return el;
}

test("Wave 12: locators v10 tiebreaks exact accessible name when exact=false and keeps strict multiple on identical duplicates", () => {
  assert.equal(LOCATOR_RUNTIME_VERSION, 12);
  let nextHit = null;
  const { ctx, doc } = makeLocatorDomContext({ hitFn: (x, y) => nextHit(x, y) });
  const btn1 = makeEl(doc, { id: "b1", text: "Next month", box: { x: 20, y: 20, w: 90, h: 30 } });
  const btn2 = makeEl(doc, { id: "b2", text: "Next", box: { x: 150, y: 20, w: 60, h: 30 } });
  nextHit = (x) => (x < 120 ? btn1 : btn2);

  vm.runInNewContext(locatorRuntimeInstallExpression(), ctx);
  const res = vm.runInNewContext(
    locatorExpression('role=button[name="next"][exact=false]', { mutation: "point" }),
    ctx,
  );
  assert.equal(res.x, 180);
  assert.equal(res.y, 35);

  // Add another exact "Next" button -> must preserve strict "multiple" error!
  const btn3 = makeEl(doc, { id: "b3", text: "Next", box: { x: 260, y: 20, w: 60, h: 30 } });
  nextHit = (x) => (x < 120 ? btn1 : (x < 240 ? btn2 : btn3));
  const multiRes = vm.runInNewContext(
    locatorExpression('role=button[name="next"][exact=false]', { mutation: "point" }),
    ctx,
  );
  assert.equal(multiRes.code, "multiple");
});

test("Wave 12: locators v10 auto-repositions around transient toast/sticky blockers and surfaces modal dismiss hints", () => {
  let toastActive = true;
  let scrollCalled = 0;
  let currentHit;
  const { ctx, doc } = makeLocatorDomContext({ hitFn: (x, y) => currentHit(x, y) });
  const toast = makeEl(doc, { tag: "div", role: "alert", cls: "MuiSnackbar-root", box: { x: 50, y: 740, w: 300, h: 50 } });
  const cta = makeEl(doc, { id: "approve", text: "Approve", box: { x: 80, y: 750, w: 100, h: 32 } });
  cta.scrollIntoView = () => {
    scrollCalled += 1;
    cta._box = { x: 80, y: 380, w: 100, h: 32 };
    toastActive = false;
  };
  currentHit = (_x, y) => (toastActive && y >= 735 ? toast : cta);

  vm.runInNewContext(locatorRuntimeInstallExpression(), ctx);
  const res = vm.runInNewContext(
    locatorExpression('role=button[name="Approve"][exact=false]', { mutation: "point" }),
    ctx,
  );
  assert.equal(scrollCalled, 1);
  assert.equal(res.y, 396);

  // Modal cover gives dismiss hint
  const dialog = makeEl(doc, { tag: "div", role: "dialog", cls: "MuiDialog-root", box: { x: 0, y: 0, w: 500, h: 500 } });
  const blocker = makeEl(doc, { tag: "div", cls: "MuiPickersCalendarHeader-root", box: { x: 0, y: 0, w: 400, h: 400 }, parent: dialog });
  const coveredBtn = makeEl(doc, { id: "rep", text: "Repeat", box: { x: 100, y: 100, w: 80, h: 30 } });
  currentHit = () => blocker;
  void coveredBtn;
  const covRes = vm.runInNewContext(
    locatorExpression('role=button[name="Repeat"][exact=false]', { mutation: "point" }),
    ctx,
  );
  assert.equal(covRes.code, "covered");
  assert.match(covRes.error, /dismiss covering overlay via Escape or close control/);
});

test("Wave 12: any= cross-role resolver + page.clickAny, fillForm, waitForUiSettle & runSteps checkpointing + actionCount", async () => {
  const { ctx, doc } = makeLocatorDomContext({
    hitFn: () => null,
  });
  const radioEl = makeEl(doc, { tag: "div", role: "radio", text: "Annual 2026", box: { x: 50, y: 50, w: 90, h: 30 } });
  const gridEl = makeEl(doc, { tag: "div", role: "gridcell", text: "22", box: { x: 180, y: 50, w: 40, h: 30 } });
  const iconEl = makeEl(doc, { tag: "span", ariaLabel: "Edit dispatch timezone", text: "T", box: { x: 250, y: 50, w: 40, h: 30 } });
  ctx.document.elementFromPoint = (x) => (x < 150 ? radioEl : (x < 230 ? gridEl : iconEl));
  vm.runInNewContext(locatorRuntimeInstallExpression(), ctx);

  const any1 = vm.runInNewContext(locatorExpression('any="Annual 2026"[exact=true]', { mutation: "point" }), ctx);
  const any2 = vm.runInNewContext(locatorExpression('any="22"[exact=true]', { mutation: "point" }), ctx);
  const any3 = vm.runInNewContext(locatorExpression('any=/Edit dispatch/i', { mutation: "point" }), ctx);
  assert.equal(any1.x, 95);
  assert.equal(any2.x, 200);
  assert.equal(any3.x, 270);

  // Test compound methods in BrowserScriptSession
  const ops = [];
  const session = new BrowserScriptSession();
  const mockBrowser = {
    activeTabId: 1,
    tabs: new Map([[1, { id: 1, url: "https://app.example/", title: "App" }]]),
    async listTabs() { return [{ tab_id: "1", url: "https://app.example/", title: "App", active: true }]; },
    async locatorFill(sel, val) {
      ops.push({ op: "fill", sel, val });
      if (sel.includes("BadField")) {
        const err = new Error(`Locator did not match any element: ${sel}`);
        err.code = "not_found";
        throw err;
      }
      return { tab_id: "1", ok: true };
    },
    async locatorClickAny(name, opts) {
      ops.push({ op: "clickAny", name: String(name), opts });
      return { tab_id: "1", ok: true };
    },
    async waitForDomQuiet(_id, opts) {
      ops.push({ op: "waitSettle", opts });
      return { tab_id: "1", ok: true, settled: true, elapsedMs: 12 };
    },
    async ariaSnapshot() { return { tab_id: "1", text: '- button "Save" [ref=1]' }; },
    async evaluate() { return { value: { url: "https://app.example/", title: "App", fields: [] } }; },
    drainNotifications() { return []; },
    hasNotifications() { return false; },
  };
  session.currentTabId = "1";

  const out = await session.run(mockBrowser, `
    const f = await page.fillForm({ ".title": "Standup", "BadField": "x" });
    const r = await page.runSteps([
      { action: "fill", target: ".title", value: "Sync" },
      { action: "clickAny", target: "Save" },
      { action: "fill", target: "BadField", value: "oops" },
    ]);
    return { f, r };
  `);

  assert.equal(out.value.f.ok, false);
  assert.deepEqual(out.value.f.filled, [".title"]);
  assert.equal(out.value.r.ok, false);
  assert.equal(out.value.r.failedIndex, 2);
  assert.ok(out.value.r.state?.aria?.includes('button "Save"'));
  assert.equal(out.actionCount, 4); // .title in fillForm + .title + clickAny + inspect on fail
  assert.equal(out.stepFailures, 2);
  assert.ok(ops.some((o) => o.op === "waitSettle"));

  // Check runBrowserAgent telemetry honors actionCount & stepFailures
  const agentRes = await runBrowserAgent({
    prompt: "Run multi-step check.",
    provider: "river",
    browser: mockBrowser,
    apiKey: "k",
    preloadActiveTab: false,
    preloadStartUrl: false,
    maxTurns: 2,
    llmCall: async ({ messages }) => {
      if (messages.some((m) => m?.role === "tool")) {
        return {
          content: "DONE",
          toolCalls: [],
          usage: { inputTokens: 20, cachedInputTokens: 0, uncachedInputTokens: 20, outputTokens: 2 },
          rawAssistantMessage: { role: "assistant", content: "DONE" },
        };
      }
      const tc = {
        id: "c1",
        type: "function",
        function: { name: "browser_run", arguments: JSON.stringify({ code: 'await page.clickAny("Save"); await page.clickAny("Next"); await page.clickAny("Done"); return true;' }) },
      };
      return {
        content: "",
        toolCalls: [{
          id: "c1",
          name: "browser_run",
          parsedArgs: { ok: true, value: { code: 'await page.clickAny("Save"); await page.clickAny("Next"); await page.clickAny("Done"); return true;' } },
        }],
        usage: { inputTokens: 20, cachedInputTokens: 0, uncachedInputTokens: 20, outputTokens: 10 },
        rawAssistantMessage: { role: "assistant", content: "", tool_calls: [tc] },
      };
    },
  });
  assert.equal(agentRes.actionsExecuted, 3);
  assert.equal(agentRes.stepFailures, 0);
  assert.equal(agentRes.multiActionCalls, 1);
  assert.equal(agentRes.multiActionSurvived, 1);
});

test("Wave 12: caze-scorer, Wave 11 error taxonomy, caze-fixtures & compact schema <= 4500 B", async () => {
  assert.equal(classifyToolError('Locator did not match any element: role=button[name="2026"][exact=true] | Closest visible matches: role=radio[name="2026"]'), "role_mismatch");
  assert.equal(classifyToolError('Locator element is covered by <div.MuiPaper-root[role=alert]>: Search'), "covered_overlay");
  assert.equal(classifyToolError('Locator matched 2 elements; narrow it: role=button[name="next"]'), "strict_multi_match");
  assert.equal(classifyToolError('TypeError: Cannot read properties of null'), "js_or_schema_error");

  const tax = buildErrorTaxonomy([
    { error: "Locator element is covered by <div[role=alert]>" },
    { error: "Locator matched 2 elements; narrow it" },
  ]);
  assert.equal(tax.covered_overlay, 1);
  assert.equal(tax.strict_multi_match, 1);

  const perfect = scoreCazeRun({
    id: "take-my-browser",
    tasksPassed: 8,
    tasksTotal: 8,
    wallClockMs: 120_000,
    totalCalls: 24,
    toolErrors: 0,
    actionsExecuted: 120,
    stepFailures: 0,
    multiActionCalls: 24,
    multiActionSurvived: 24,
    totalInputTokens: 400_000,
    uncachedInputTokens: 60_000,
  });
  assert.equal(perfect.score, 100);
  assert.equal(perfect.acr, 5);
  assert.equal(perfect.hardErrorPct, 0);

  const md = renderCazeMarkdown({ suite: "quick", tasks: ["C01"], scorecards: [perfect] });
  assert.match(md, /CAZE Leaderboard/);
  assert.match(md, /Root-Cause Error Taxonomy/);

  const fx = await startCazeFixtures(1234);
  try {
    assert.equal(CAZE_TASK_IDS.length, 8);
    const res = await fetch(`${fx.originA}/c01-wizard`);
    assert.equal(res.status, 200);
    assert.equal(fx.verifyTask("C01").ok, false);
  } finally {
    await fx.close();
  }

  // Ensure compact profile schema stays strictly within 4,500 B budget
  const srv = createStandaloneServer({ profile: "compact", getBrowser: async () => ({}), resetBrowser: async () => {} });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "wave12-schema", version: "1.0.0" });
  await Promise.all([srv.connect(st), client.connect(ct)]);
  try {
    const { tools } = await client.listTools();
    const bytes = Buffer.byteLength(JSON.stringify(tools), "utf8");
    assert.ok(bytes <= 4_500, `Compact tools schema bloated to ${bytes} B (> 4500 B)`);
  } finally {
    await client.close();
    await srv.close();
  }
});

test("Wave 12.1: active overlay disambiguation, shadow textarea filter, compat role fallback & toast edge probe", () => {
  let hitFn = () => null;
  const { ctx, doc } = makeLocatorDomContext({ hitFn: (x, y) => hitFn(x, y) });
  vm.runInNewContext(locatorRuntimeInstallExpression(), ctx);

  // (a) Active overlay preference for role=button[name="Next month"] (sidebar vs open [role="dialog"])
  const sidebarNext = makeEl(doc, { tag: "button", text: "Next month", box: { x: 20, y: 20, w: 60, h: 30 } });
  const dialogEl = makeEl(doc, { tag: "div", role: "dialog", box: { x: 200, y: 100, w: 300, h: 300 } });
  const dialogNext = makeEl(doc, { tag: "button", text: "Next month", box: { x: 240, y: 120, w: 60, h: 30 }, parent: dialogEl });
  hitFn = (x, y) => {
    if (x >= 240 && x <= 300 && y >= 120 && y <= 150) return dialogNext;
    if (x >= 20 && x <= 80 && y >= 20 && y <= 50) return sidebarNext;
    return null;
  };
  const nextRes = vm.runInNewContext(locatorExpression('role=button[name="Next month"][exact=true]', { mutation: "point" }), ctx);
  assert.equal(nextRes.count, 1);
  assert.equal(Math.round(nextRes.x), 270);

  // (b) MUI aria-hidden shadow textarea filtered while real textarea kept on point/focus
  const realTa = makeEl(doc, { id: "real-ta", tag: "textarea", box: { x: 20, y: 200, w: 200, h: 40 } });
  realTa.focus = () => { realTa._focused = true; };
  const shadowTa = makeEl(doc, { id: "shadow-ta", tag: "textarea", box: { x: 20, y: 200, w: 200, h: 10 } });
  shadowTa._attrs["aria-hidden"] = "true";
  shadowTa.readOnly = true;
  shadowTa.tabIndex = -1;
  hitFn = () => realTa;
  const focusRes = vm.runInNewContext(locatorExpression("textarea", { mutation: "focus" }), ctx);
  assert.equal(focusRes.count, 1);
  assert.equal(realTa._focused, true);

  // (c) Compatible role fallback: role=button[name="2027"][exact=true] resolves role=radio[name="2027"] on point/click, count remains 0
  const yearRadio = makeEl(doc, { tag: "div", role: "radio", text: "2027", box: { x: 400, y: 200, w: 70, h: 36 } });
  const countZero = vm.runInNewContext(locatorExpression('role=button[name="2027"][exact=true]', { mutation: "count" }), ctx);
  assert.equal(countZero.count, 0);
  hitFn = () => yearRadio;
  const compatClick = vm.runInNewContext(locatorExpression('role=button[name="2027"][exact=true]', { mutation: "point" }), ctx);
  assert.equal(compatClick.count, 1);
  assert.equal(Math.round(compatClick.x), 435);

  // (d) Transient toast edge-point probe clears partial MuiSnackbar cover, still blocks full cover
  const partialBtn = makeEl(doc, { tag: "button", text: "PartialSearch", box: { x: 100, y: 400, w: 120, h: 40 } });
  const snackToast = makeEl(doc, { tag: "div", role: "alert", cls: "MuiPaper-root MuiSnackbar-root", box: { x: 120, y: 400, w: 100, h: 40 } });
  hitFn = (x, y) => {
    if (x >= 120 && x <= 220 && y >= 400 && y <= 440) return snackToast;
    if (x >= 100 && x < 120 && y >= 400 && y <= 440) return partialBtn;
    return null;
  };
  const edgeRes = vm.runInNewContext(locatorExpression('role=button[name="PartialSearch"][exact=true]', { mutation: "point" }), ctx);
  assert.equal(edgeRes.count, 1);
  assert.equal(Math.round(edgeRes.x), 103);
});

test("Wave 12.2: any= deduplicates nested ancestor/descendant matches, strips zero-width chars, and page.frames() works", async () => {
  let hitFn = () => null;
  const { ctx, doc } = makeLocatorDomContext({ hitFn: (x, y) => hitFn(x, y) });
  vm.runInNewContext(locatorRuntimeInstallExpression(), ctx);

  // (a) Nested div[tabindex=0] -> a -> button all showing "8:00 PM" -> keeps innermost <button>
  const outerSlot = makeEl(doc, { tag: "div", text: "8:00 PM", box: { x: 100, y: 100, w: 90, h: 36 } });
  outerSlot._attrs.tabindex = "0";
  outerSlot._matches = (sel) => sel.split(",").some((p) => p.trim() === '[tabindex]:not([tabindex="-1"])');
  const midLink = makeEl(doc, { tag: "a", text: "8:00 PM", box: { x: 102, y: 102, w: 86, h: 32 }, parent: outerSlot });
  midLink._attrs.href = "#slot";
  midLink._matches = (sel) => sel.split(",").some((p) => p.trim() === "a[href]");
  const innerBtn = makeEl(doc, { tag: "button", text: "8:00 PM", box: { x: 104, y: 104, w: 82, h: 28 }, parent: midLink });
  hitFn = () => innerBtn;

  const slotRes = vm.runInNewContext(locatorExpression('any="8:00 PM"[exact=true]', { mutation: "point" }), ctx);
  assert.equal(slotRes.count, 1);
  assert.equal(Math.round(slotRes.x), 145);

  // (b) Zero-width space stripped from accessible name & text
  const muiSel = makeEl(doc, { tag: "div", role: "combobox", text: "Select an occasion (optional)\u200b", box: { x: 300, y: 100, w: 200, h: 40 } });
  hitFn = () => muiSel;
  const zwRes = vm.runInNewContext(locatorExpression('any="Select an occasion (optional)"[exact=true]', { mutation: "point" }), ctx);
  assert.equal(zwRes.count, 1);
  assert.equal(Math.round(zwRes.x), 400);

  // (c) page.frames() returns array cleanly in BrowserScriptSession
  const sess = new BrowserScriptSession();
  const fakeBrowser = {
    async listTabs() { return [{ id: 1, title: "Main", url: "https://example.com" }]; },
    async ensureActiveTab() { return 1; },
    async evaluate(_tabId, expr) {
      assert.match(expr, /iframe,frame/);
      return [{ name: "", title: "Main", url: "https://example.com", isMain: true }];
    },
    preferredAxMode: () => "compact",
  };
  const run = await sess.run(fakeBrowser, "return await page.frames();");
  assert.equal(Array.isArray(run.value), true);
  assert.equal(run.value[0].isMain, true);
});
