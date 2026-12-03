import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { parse } from "acorn";
import {
  LOCATOR_RUNTIME_VERSION,
  domSnapshotExpression,
  frameOffsetExpression,
  hitTestFunctionDeclaration,
  inspectElementAtPointExpression,
  locatorExpression,
  locatorInvokeExpression,
  locatorResolveNodeExpression,
  locatorRuntimeInstallExpression,
  selectOptionFunctionDeclaration,
  smartSetValueFunctionDeclaration,
  waitForTextExpression,
} from "../src/locators.js";

test("all generated browser expressions and functions parse cleanly as modern JS", () => {
  const expressions = [
    locatorExpression('css=.card >> has-text=Pro >> role=button[name="Buy"] >> first', { mutation: "point" }),
    locatorExpression("css=.row >> has-text=/I certify/i >> role=checkbox[name=/Agree/i]", { mutation: "check" }),
    locatorExpression("css=.row >> has-not-text=Disabled >> has=(css=.badge >> text=Live) >> has-not=(css=.archived)", { mutation: "point" }),
    locatorExpression("role=button >> and=(css=.primary)", { mutation: "point" }),
    locatorExpression("role=button >> or=(role=link)", { mutation: "allTextContents" }),
    locatorExpression("text=/Hello/i", { mutation: "uncheck", crossOriginDirect: true }),
    locatorExpression("css=input[type=radio]", { mutation: "evalAll", evalFn: "(els) => els.map((e) => e.id)" }),
    locatorExpression("css=input[type=radio]", { mutation: "evalAll", evalFn: "async (els, p) => els.map((e) => p + e.id)", evalArg: "id:", hasEvalArg: true, asyncEval: true }),
    locatorExpression("role=textbox >> first", { mutation: "eval", evalFn: "(el) => el.value" }),
    locatorExpression("role=textbox >> first", { mutation: "eval", evalFn: "async (el, suffix) => el.value + suffix", evalArg: "!", hasEvalArg: true, asyncEval: true }),
    locatorExpression("label=Email", { mutation: "fill", value: "ada@example.com", sameOriginFrames: ["iframe#checkout"] }),
    locatorExpression("label=Email", { mutation: "clear" }),
    locatorExpression("label=Email", { mutation: "attr", attrName: "data-id" }),
    locatorExpression("label=Email", { mutation: "inputValue" }),
    locatorExpression("label=Email", { mutation: "textContent" }),
    locatorExpression("label=Email", { mutation: "innerText" }),
    locatorExpression("label=Email", { mutation: "allTextContents" }),
    locatorExpression("label=Email", { mutation: "allInnerTexts" }),
    locatorExpression("label=Email", { mutation: "isVisible" }),
    locatorExpression("label=Email", { mutation: "isEnabled" }),
    locatorExpression("label=Email", { mutation: "isChecked" }),
    locatorExpression("label=Email", { mutation: "focus", force: true }),
    locatorExpression("placeholder=Search", { mutation: "wait", state: "visible" }),
    locatorExpression("testid=plan", { mutation: "select", select: [{ value: "pro" }] }),
    locatorResolveNodeExpression('css=.box >> has=(css=input[type="file"])'),
    locatorExpression("css=#ready", { mutation: "wait", state: "visible", inPageWaitMs: 500 }),
    waitForTextExpression("Ready", { timeoutMs: 500 }),
    inspectElementAtPointExpression(120, 240),
    domSnapshotExpression(12_000),
  ];
  for (const expr of expressions) {
    assert.doesNotThrow(() => parse(expr, { ecmaVersion: "latest" }));
  }

  const functions = [
    hitTestFunctionDeclaration(),
    smartSetValueFunctionDeclaration(),
    selectOptionFunctionDeclaration(),
  ];
  for (const fn of functions) {
    assert.doesNotThrow(() => parse(`(${fn})`, { ecmaVersion: "latest" }));
  }
});

test("locatorExpression executes filters, combinators, eval args, and structured hit-test errors in DOM VM", async () => {
  function makeEl(tag, opts = {}) {
    return {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      id: opts.id || "",
      innerText: opts.text ?? "",
      textContent: opts.text ?? "",
      value: opts.value ?? "",
      readOnly: Boolean(opts.readOnly),
      children: [],
      childNodes: [],
      labels: [],
      shadowRoot: null,
      ownerDocument: null,
      getAttribute(k) { return opts.attrs?.[k] ?? null; },
      hasAttribute(k) { return Boolean(opts.attrs && k in opts.attrs); },
      matches(sel) { return sel === ":disabled" ? Boolean(opts.disabled) : false; },
      closest() { return null; },
      contains(other) {
        if (other === this) return true;
        return this.children.some((c) => c.contains(other));
      },
      scrollIntoView() {},
      focus() {},
      dispatchEvent() {},
      getBoundingClientRect() { return opts.rect ?? { left: 10, top: 10, right: 110, bottom: 50, x: 10, y: 10, width: 100, height: 40 }; },
      querySelectorAll(css) {
        const out = [];
        const walk = (n) => {
          for (const c of n.children) {
            if ((css === ".row" && c.attrs?.class?.includes("row")) ||
                (css === ".badge" && c.attrs?.class?.includes("badge")) ||
                (css === "button" && c.tagName === "BUTTON") ||
                (css === "input" && c.tagName === "INPUT") ||
                (css === ".primary" && c.attrs?.class?.includes("primary")) ||
                (css === "#covered" && c.id === "covered") ||
                (css === "#missing" && false)) {
              out.push(c);
            }
            walk(c);
          }
        };
        walk(this);
        return out;
      },
      getRootNode() { return this.ownerDocument; },
      parentNode: null,
      attrs: opts.attrs,
    };
  }

  class HTMLInputElement {}
  class HTMLButtonElement {}
  class HTMLTextAreaElement {}
  class HTMLSelectElement {}
  class HTMLElement {}
  class ShadowRoot {}
  class InputEvent { constructor(t, init) { this.type = t; Object.assign(this, init); } }
  class Event { constructor(t, init) { this.type = t; Object.assign(this, init); } }

  const badge = makeEl("span", { text: "Live", attrs: { class: "badge" } });
  const btn1 = makeEl("button", { id: "b1", text: "Choose Pro", attrs: { "data-tier": "pro", class: "primary" } });
  const row1 = makeEl("div", { id: "r1", text: "Pro Plan Live", attrs: { class: "row" } });
  row1.children.push(badge, btn1);
  btn1.parentNode = row1;

  const btn2 = makeEl("button", { id: "covered", text: "Covered", attrs: { id: "covered" } });
  const blocker = makeEl("div", { id: "modal" });
  const row2 = makeEl("div", { id: "r2", text: "Archived Row", attrs: { class: "row" } });
  row2.children.push(btn2);
  btn2.parentNode = row2;

  const root = makeEl("body", {});
  root.children.push(row1, row2);
  row1.parentNode = root;
  row2.parentNode = root;
  row2.attrs = { class: "row" };

  let coveredActive = true;
  const doc = {
    body: root,
    documentElement: root,
    children: [root],
    querySelectorAll: (css) => root.querySelectorAll(css),
    elementFromPoint(x, y) {
      if (coveredActive && x >= 10 && y >= 10) return blocker;
      return btn1;
    },
    getElementById() { return null; },
  };
  for (const el of [root, row1, row2, badge, btn1, btn2, blocker]) el.ownerDocument = doc;

  const win = {
    innerWidth: 1280,
    innerHeight: 800,
    getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1" }),
  };
  const ctx = {
    window: win,
    document: doc,
    CSS: { escape: (s) => String(s) },
    HTMLInputElement,
    HTMLButtonElement,
    HTMLTextAreaElement,
    HTMLSelectElement,
    HTMLElement,
    ShadowRoot,
    InputEvent,
    Event,
  };
  const evalExpr = (expr) => vm.runInNewContext(expr, ctx);

  // Filter: has=(...) + has-not-text=... + attribute read
  const attrRes = evalExpr(locatorExpression("css=.row >> has=(css=.badge) >> has-not-text=Archived >> css=button", {
    mutation: "attr",
    attrName: "data-tier",
  }));
  assert.equal(attrRes.value, "pro");

  // Combinators: and=(...) and or=(...), plus allTextContents & isVisible
  const andRes = evalExpr(locatorExpression("css=button >> and=(css=.primary)", { mutation: "allTextContents" }));
  assert.deepEqual([...andRes.values], ["Choose Pro"]);
  const orRes = evalExpr(locatorExpression("css=.primary >> or=(css=#covered)", { mutation: "allTextContents" }));
  assert.deepEqual([...orRes.values], ["Choose Pro", "Covered"]);
  assert.equal(evalExpr(locatorExpression("css=.primary", { mutation: "isVisible" })).value, true);
  assert.equal(evalExpr(locatorExpression("css=#missing", { mutation: "isVisible" })).value, false);

  // Strict multiple match fails as non-retryable
  const multiRes = evalExpr(locatorExpression("css=button", { mutation: "point" }));
  assert.equal(multiRes.code, "multiple");
  assert.equal(multiRes.retryable, false);

  // Missing element fails as retryable
  const missRes = evalExpr(locatorExpression("css=#missing", { mutation: "point" }));
  assert.equal(missRes.code, "not_found");
  assert.equal(missRes.retryable, true);

  // Covered element fails as retryable, while force: true bypasses hit-test
  const covRes = evalExpr(locatorExpression("css=#covered", { mutation: "point" }));
  assert.equal(covRes.code, "covered");
  assert.equal(covRes.retryable, true);

  const forcedRes = evalExpr(locatorExpression("css=#covered", { mutation: "point", force: true }));
  assert.equal(forcedRes.count, 1);
  assert.equal(forcedRes.x, 60);

  // Async evaluate with arg
  const evalRes = await evalExpr(locatorExpression("css=.primary", {
    mutation: "eval",
    evalFn: "async (el, prefix) => prefix + el.id",
    evalArg: "btn:",
    hasEvalArg: true,
    asyncEval: true,
  }));
  assert.equal(evalRes.value, "btn:b1");
});

test("locatorExpression preserves required contract strings for compatibility", () => {
  const clickExpr = locatorExpression('role=button[name="Save"]', { mutation: "point" });
  assert.match(clickExpr, /Locator did not match/);
  const testIdExpr = locatorExpression("testid=email", { mutation: "fill", value: "x" });
  assert.match(testIdExpr, /data-testid/);
  const setValFn = smartSetValueFunctionDeclaration();
  assert.match(setValFn, /dispatchEvent\(new Event\("input"/);
  assert.match(setValFn, /scrollIntoView/);
});

test("in-page MutationObserver waits resolve selector and text in one evaluation", async () => {
  const observers = new Set();
  const notify = () => {
    for (const obs of [...observers]) {
      if (obs.active) obs.callback([], obs);
    }
  };
  class MutationObserver {
    constructor(cb) { this.callback = cb; this.active = false; }
    observe() { this.active = true; observers.add(this); }
    disconnect() { this.active = false; observers.delete(this); }
  }

  let hasBtn = false;
  let bodyText = "Loading...";
  const btn = {
    nodeType: 1,
    tagName: "BUTTON",
    id: "delayed",
    innerText: "Go",
    textContent: "Go",
    children: [],
    childNodes: [],
    labels: [],
    shadowRoot: null,
    getAttribute(k) { return k === "id" ? "delayed" : null; },
    hasAttribute(k) { return k === "id"; },
    matches() { return false; },
    closest() { return null; },
    scrollIntoView() {},
    getBoundingClientRect() { return { left: 0, top: 0, right: 80, bottom: 30, x: 0, y: 0, width: 80, height: 30 }; },
    getRootNode() { return doc; },
  };
  const body = {
    nodeType: 1,
    tagName: "BODY",
    children: [],
    childNodes: [],
    get innerText() { return bodyText; },
    querySelectorAll(css) { return css === "#delayed" && hasBtn ? [btn] : []; },
  };
  const doc = {
    body,
    documentElement: body,
    children: [body],
    querySelectorAll: (css) => body.querySelectorAll(css),
    elementFromPoint: () => btn,
    getElementById: (id) => (id === "delayed" && hasBtn ? btn : null),
  };
  btn.ownerDocument = doc;
  body.ownerDocument = doc;

  const ctx = {
    window: { innerWidth: 1280, innerHeight: 800, getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1" }) },
    document: doc,
    CSS: { escape: (s) => String(s) },
    HTMLInputElement: class {},
    HTMLButtonElement: class {},
    HTMLTextAreaElement: class {},
    HTMLSelectElement: class {},
    HTMLElement: class {},
    ShadowRoot: class {},
    MutationObserver,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    Promise,
  };

  setTimeout(() => {
    hasBtn = true;
    bodyText = "Done loading!";
    notify();
  }, 25);

  const [selWait, txtWait] = await Promise.all([
    vm.runInNewContext(locatorExpression("css=#delayed", { mutation: "wait", state: "visible", inPageWaitMs: 500 }), ctx),
    vm.runInNewContext(waitForTextExpression("Done loading!", { timeoutMs: 500 }), ctx),
  ]);
  assert.equal(selWait.satisfied, true);
  assert.equal(txtWait.matched, true);
});

test("locatorRuntimeInstallExpression installs globalThis.__buRt and locatorInvokeExpression runs in <350B", async () => {
  const doc = {
    body: { nodeType: 1, tagName: "BODY", children: [], childNodes: [] },
    documentElement: null,
    children: [],
    querySelectorAll: () => [],
    elementFromPoint: () => null,
    getElementById: () => null,
  };
  doc.documentElement = doc.body;
  const btn = {
    nodeType: 1,
    tagName: "BUTTON",
    id: "go",
    innerText: "Go",
    textContent: "Go",
    children: [],
    childNodes: [],
    labels: [],
    shadowRoot: null,
    ownerDocument: doc,
    getAttribute: (k) => (k === "id" ? "go" : null),
    hasAttribute: (k) => k === "id",
    matches: () => false,
    closest: () => null,
    scrollIntoView() {},
    focus() {},
    getBoundingClientRect: () => ({ left: 5, top: 5, right: 85, bottom: 35, x: 5, y: 5, width: 80, height: 30 }),
  };
  doc.querySelectorAll = (css) => (css === "#go" || css.includes("button") ? [btn] : []);
  doc.elementFromPoint = () => btn;
  doc.body.children = [btn];

  const vmCtx = vm.createContext({
    document: doc,
    window: { innerWidth: 1280, innerHeight: 800, getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1" }) },
    CSS: { escape: (s) => String(s) },
    HTMLInputElement: class {},
    HTMLButtonElement: class {},
    HTMLTextAreaElement: class {},
    HTMLSelectElement: class {},
    HTMLElement: class {},
    ShadowRoot: class {},
    MutationObserver: class { observe() {} disconnect() {} },
    InputEvent: class { constructor(t) { this.type = t; } },
    Event: class { constructor(t) { this.type = t; } },
  });

  // Before install, invoke returns __buRtMissing cleanly
  const invokeExpr = locatorInvokeExpression("css=#go", { mutation: "point" });
  assert.ok(invokeExpr.length < 350);
  const miss = vm.runInNewContext(invokeExpr, vmCtx);
  assert.equal(miss.__buRtMissing, true);

  // After install, tiny invoke expression resolves element point cleanly
  const installed = vm.runInNewContext(locatorRuntimeInstallExpression(), vmCtx);
  assert.equal(installed.installed, true);
  assert.equal(installed.v, LOCATOR_RUNTIME_VERSION);
  const hit = vm.runInNewContext(invokeExpr, vmCtx);
  assert.equal(hit.count, 1);
  assert.equal(hit.x, 45);
  assert.equal(hit.y, 20);
});

test("tryFillRichEditor supports CKEditor 4 (including async setData + textarea sync), CKEditor 5, TinyMCE, and Quill editors", async () => {
  const calls = [];
  const doc = {
    body: { nodeType: 1, tagName: "BODY", children: [], childNodes: [] },
    documentElement: null,
    children: [],
    querySelectorAll: () => [],
    elementFromPoint: () => null,
    getElementById: () => null,
  };
  doc.documentElement = doc.body;
  const makeRichEl = (id, extra = {}) => ({
    nodeType: 1,
    tagName: extra.tag || "TEXTAREA",
    id,
    name: id,
    value: "",
    children: [],
    childNodes: [],
    labels: [],
    shadowRoot: null,
    ownerDocument: doc,
    isContentEditable: Boolean(extra.contentEditable),
    ckeditorInstance: extra.ck5 || null,
    __quill: extra.quill || null,
    getAttribute: (k) => (k === "id" ? id : null),
    hasAttribute: (k) => k === "id",
    matches: () => false,
    closest: () => null,
    scrollIntoView() {},
    focus() {},
    dispatchEvent() {},
    getBoundingClientRect: () => ({ left: 10, top: 10, right: 200, bottom: 100, x: 10, y: 10, width: 190, height: 90 }),
  });

  const ckeArea = makeRichEl("cke4");
  const ckeAsyncArea = makeRichEl("cke4async");
  const tinyArea = makeRichEl("tiny1");
  const ck5Div = makeRichEl("ck5", {
    tag: "DIV",
    contentEditable: true,
    ck5: { setData: (v) => calls.push(["ck5", v]) },
  });
  const quillDiv = makeRichEl("quill1", {
    tag: "DIV",
    quill: { setText: (v) => calls.push(["quill", v]) },
  });
  doc.querySelectorAll = (css) => {
    if (css === "#cke4") return [ckeArea];
    if (css === "#cke4async") return [ckeAsyncArea];
    if (css === "#tiny1") return [tinyArea];
    if (css === "#ck5") return [ck5Div];
    if (css === "#quill1") return [quillDiv];
    return [];
  };

  let asyncEditorData = "";
  const vmCtx = vm.createContext({
    document: doc,
    window: {
      innerWidth: 1280,
      innerHeight: 800,
      getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1" }),
      CKEDITOR: {
        instances: {
          cke4: {
            name: "cke4",
            element: { $: ckeArea },
            setData: (v) => calls.push(["ck4.setData", v]),
            updateElement: () => calls.push(["ck4.update"]),
          },
          cke4async: {
            name: "cke4async",
            element: { $: ckeAsyncArea },
            once: () => {},
            setData: (v, cb) => {
              setTimeout(() => {
                // Simulate CKEditor 4 encoding + buggy/partial updateElement where textarea still needs sync
                asyncEditorData = `${v}&nbsp;`;
                ckeAsyncArea.value = v;
                cb?.();
              }, 15);
            },
            getData: () => asyncEditorData,
            updateElement: () => { ckeAsyncArea.value = "stale-value"; },
          },
        },
      },
      tinymce: {
        get: (id) => (id === "tiny1" ? { setContent: (v) => calls.push(["tiny.set", v]), save: () => calls.push(["tiny.save"]) } : null),
      },
    },
    CSS: { escape: (s) => String(s) },
    HTMLInputElement: class {},
    HTMLButtonElement: class {},
    HTMLTextAreaElement: class {},
    HTMLSelectElement: class {},
    HTMLElement: class {},
    ShadowRoot: class {},
    MutationObserver: class { observe() {} disconnect() {} },
    InputEvent: class { constructor(t) { this.type = t; } },
    Event: class { constructor(t) { this.type = t; } },
    setTimeout,
    clearTimeout,
    Promise,
  });

  await vm.runInNewContext(locatorExpression("css=#cke4", { mutation: "fill", value: "<p>CK4</p>" }), vmCtx);
  await vm.runInNewContext(locatorExpression("css=#tiny1", { mutation: "fill", value: "<p>Tiny</p>" }), vmCtx);
  await vm.runInNewContext(locatorExpression("css=#ck5", { mutation: "fill", value: "CK5" }), vmCtx);
  await vm.runInNewContext(locatorExpression("css=#quill1", { mutation: "fill", value: "Quill" }), vmCtx);

  assert.deepEqual(calls, [
    ["ck4.setData", "<p>CK4</p>"],
    ["ck4.update"],
    ["tiny.set", "<p>Tiny</p>"],
    ["tiny.save"],
    ["ck5", "CK5"],
    ["quill", "Quill"],
  ]);

  const asyncFillRes = await vm.runInNewContext(
    locatorExpression("css=#cke4async", { mutation: "fill", value: "<p>Tiếng Việt</p>" }),
    vmCtx,
  );
  assert.equal(asyncFillRes.filled, true);
  assert.equal(ckeAsyncArea.value, "<p>Tiếng Việt</p>&nbsp;");
});

test("getByLabel matches only form controls and never matches <label> or nested spans", () => {
  const rect = () => ({ left: 10, top: 10, right: 110, bottom: 40, x: 10, y: 10, width: 100, height: 30 });
  const doc = {
    body: null,
    documentElement: null,
    querySelectorAll: () => [],
    elementFromPoint: () => null,
    getElementById: () => null,
  };
  const makeNode = (tag, props = {}) => {
    const attrs = props.attrs ?? {};
    return {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      id: attrs.id || "",
      children: [],
      childNodes: [],
      labels: [],
      shadowRoot: null,
      ownerDocument: doc,
      parentElement: null,
      isContentEditable: Boolean(props.isContentEditable),
      innerText: props.text ?? "",
      textContent: props.text ?? "",
      getAttribute: (k) => (k in attrs ? attrs[k] : null),
      hasAttribute: (k) => k in attrs,
      matches: () => false,
      closest: function closest(sel) {
        if (sel === "label") return this.tagName === "LABEL" ? this : this.parentElement?.closest("label") ?? null;
        return null;
      },
      getBoundingClientRect: rect,
      ...props,
    };
  };

  // Case 1: <label for="team">Team Name</label><input id="team">
  const teamLabel = makeNode("label", { text: "Team Name", attrs: { for: "team" } });
  const teamInput = makeNode("input", { attrs: { id: "team", type: "text" }, labels: [teamLabel] });

  // Case 2: <label><span>Certify</span><input type="checkbox"></label>
  const wrapLabel = makeNode("label", { text: "Certify" });
  const innerSpan = makeNode("span", { text: "Certify", parentElement: wrapLabel });
  const checkbox = makeNode("input", { attrs: { type: "checkbox" }, parentElement: wrapLabel });
  wrapLabel.children = [innerSpan, checkbox];

  const root = makeNode("form", { children: [teamLabel, teamInput, wrapLabel] });
  doc.body = root;
  doc.documentElement = root;

  const ctx = vm.createContext({
    document: doc,
    window: { innerWidth: 1280, innerHeight: 800, getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1" }) },
    CSS: { escape: (s) => String(s) },
  });

  const teamRes = vm.runInNewContext(locatorExpression('label="Team Name"', { mutation: "attr", attrName: "id" }), ctx);
  assert.equal(teamRes.count, 1);
  assert.equal(teamRes.value, "team");

  const checkRes = vm.runInNewContext(locatorExpression('label="Certify"', { mutation: "attr", attrName: "type" }), ctx);
  assert.equal(checkRes.count, 1);
  assert.equal(checkRes.value, "checkbox");
});

test("locators ignore opacity<0.05, offscreen fixed, and shield-covered honeypots on click while keeping multiple ambiguity on real nodes", () => {
  const makeBtn = (id, style, rectObj) => ({
    nodeType: 1,
    tagName: "BUTTON",
    id,
    children: [],
    childNodes: [],
    disabled: false,
    ownerDocument: null,
    parentElement: null,
    innerText: "Confirm Purchase",
    textContent: "Confirm Purchase",
    _style: { display: "inline-block", visibility: "visible", opacity: "1", position: "static", ...style },
    _rect: { left: 10, top: 10, width: 120, height: 32, right: 130, bottom: 42, ...rectObj },
    getRootNode() { return doc; },
    getAttribute(k) { return k === "id" ? this.id : null; },
    hasAttribute(k) { return k === "id"; },
    contains(el) { return el === this; },
    closest() { return null; },
    scrollIntoView() {},
    click() {},
    getBoundingClientRect() { return this._rect; },
    matches: (sel) => sel === "button" || sel === 'button:has-text("Confirm Purchase")',
  });
  const shield = {
    nodeType: 1,
    tagName: "DIV",
    id: "shield",
    contains: (el) => el === shield,
  };
  const ghost = makeBtn("ghost", { opacity: "0.01" }, { left: 10, top: 10, right: 130, bottom: 42 });
  const offscreen = makeBtn("offscreen", { position: "fixed" }, { left: -9999, top: 10, right: -9879, bottom: 42 });
  const covered = makeBtn("covered", {}, { left: 200, top: 10, right: 320, bottom: 42 });
  const realBtn = makeBtn("real", {}, { left: 400, top: 10, right: 520, bottom: 42 });
  const allBtns = [ghost, offscreen, covered, realBtn];

  const doc = {
    body: { nodeType: 1, tagName: "BODY", children: allBtns, ownerDocument: null },
    documentElement: null,
    querySelectorAll: () => allBtns,
    elementFromPoint: (x, y) => {
      if (x >= 200 && x <= 320 && y >= 10 && y <= 42) return shield;
      if (x >= 400 && x <= 520 && y >= 10 && y <= 42) return realBtn;
      return null;
    },
  };
  doc.documentElement = doc.body;
  for (const b of allBtns) b.ownerDocument = doc;

  const ctx = vm.createContext({
    document: doc,
    window: {
      innerWidth: 1280,
      innerHeight: 800,
      getComputedStyle: (el) => el._style,
    },
    CSS: { escape: (s) => String(s) },
    HTMLInputElement: class {},
    HTMLButtonElement: class {},
    HTMLSelectElement: class {},
    HTMLTextAreaElement: class {},
    ShadowRoot: class {},
  });

  const single = vm.runInNewContext(locatorExpression("button", { mutation: "click" }), ctx);
  assert.equal(single.count, 1);
  assert.ok(single.x >= 400 && single.x <= 520, `expected real button center, got ${single.x}`);

  // When two truly visible & unobstructed buttons match, strict mode still rejects as multiple
  const realBtn2 = makeBtn("real2", {}, { left: 600, top: 10, right: 720, bottom: 42 });
  realBtn2.ownerDocument = doc;
  allBtns.push(realBtn2);
  doc.elementFromPoint = (x) => {
    if (x >= 200 && x <= 320) return shield;
    if (x >= 400 && x <= 520) return realBtn;
    if (x >= 600 && x <= 720) return realBtn2;
    return null;
  };
  const multi = vm.runInNewContext(locatorExpression("button", { mutation: "click" }), ctx);
  assert.equal(multi.code, "multiple");

  // Wave 2 regression: mutation="point" (used by BridgeBrowser.locatorClick) must also filter honeypots
  // while preserving multiple errors when 2 real unobstructed buttons remain.
  const multiPoint = vm.runInNewContext(locatorExpression("button", { mutation: "point" }), ctx);
  assert.equal(multiPoint.code, "multiple");
  allBtns.pop();
  const singlePoint = vm.runInNewContext(locatorExpression("button", { mutation: "point" }), ctx);
  assert.equal(singlePoint.count, 1);
  assert.ok(singlePoint.x >= 400 && singlePoint.x <= 520, `expected real button center for point, got ${singlePoint.x}`);
});

test("locator selectText selects exact substring in contenteditable and input elements", () => {
  const ranges = [];
  const selection = {
    removeAllRanges() { ranges.length = 0; },
    addRange(r) { ranges.push(r); },
  };
  class FakeHTMLInputElement {
    constructor(val) {
      this.nodeType = 1;
      this.tagName = "INPUT";
      this.id = "inp";
      this.value = val;
      this.children = [];
      this.childNodes = [];
      this.selStart = 0;
      this.selEnd = 0;
    }
    getAttribute(k) { return k === "id" ? this.id : null; }
    hasAttribute(k) { return k === "id"; }
    matches() { return false; }
    closest() { return null; }
    scrollIntoView() {}
    focus() {}
    setSelectionRange(s, e) { this.selStart = s; this.selEnd = e; }
    getBoundingClientRect() { return { left: 10, top: 60, right: 210, bottom: 90, x: 10, y: 60, width: 200, height: 30 }; }
  }
  const inp = new FakeHTMLInputElement("hello typo_42 world");
  const t1 = { nodeType: 3, nodeValue: "Fix " };
  const t2 = { nodeType: 3, nodeValue: "typo_99 soon" };
  const ed = {
    nodeType: 1,
    tagName: "DIV",
    id: "ed",
    textContent: "Fix typo_99 soon",
    children: [],
    childNodes: [t1, t2],
    getAttribute: (k) => (k === "id" ? "ed" : null),
    hasAttribute: (k) => k === "id",
    matches: () => false,
    closest: () => null,
    scrollIntoView() {},
    focus() {},
    getBoundingClientRect: () => ({ left: 10, top: 10, right: 300, bottom: 50, x: 10, y: 10, width: 290, height: 40 }),
  };
  const doc = {
    body: { nodeType: 1, tagName: "BODY", children: [ed, inp] },
    documentElement: null,
    querySelectorAll: (css) => (css === "#ed" ? [ed] : (css === "#inp" ? [inp] : [])),
    elementFromPoint: () => ed,
    createTreeWalker: () => {
      const nodes = [t1, t2];
      let idx = -1;
      return { nextNode: () => (++idx < nodes.length ? nodes[idx] : null) };
    },
    createRange: () => ({
      startContainer: null,
      startOffset: 0,
      endContainer: null,
      endOffset: 0,
      setStart(n, o) { this.startContainer = n; this.startOffset = o; },
      setEnd(n, o) { this.endContainer = n; this.endOffset = o; },
      selectNodeContents() {},
    }),
  };
  doc.documentElement = doc.body;
  const win = {
    innerWidth: 1280,
    innerHeight: 800,
    getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1" }),
    getSelection: () => selection,
  };
  doc.defaultView = win;
  ed.ownerDocument = doc;
  inp.ownerDocument = doc;

  const ctx = vm.createContext({
    document: doc,
    window: win,
    CSS: { escape: (s) => String(s) },
    HTMLInputElement: FakeHTMLInputElement,
    HTMLTextAreaElement: class {},
    NodeFilter: { SHOW_TEXT: 4 },
  });

  const edRes = vm.runInNewContext(locatorExpression("css=#ed", { mutation: "selectText", value: "typo_99" }), ctx);
  assert.equal(edRes.selected, "typo_99");
  assert.equal(ranges.length, 1);
  assert.equal(ranges[0].startContainer, t2);
  assert.equal(ranges[0].startOffset, 0);
  assert.equal(ranges[0].endOffset, 7);

  const inpRes = vm.runInNewContext(locatorExpression("css=#inp", { mutation: "selectText", value: "typo_42" }), ctx);
  assert.equal(inpRes.selected, "typo_42");
  assert.equal(inp.selStart, 6);
  assert.equal(inp.selEnd, 13);
});

test("Wave 3 frameOffsetExpression pierces Shadow DOM and preferTrustedInput marks plain text fields", async () => {
  class FakeShadowRoot {}
  const iframeEl = {
    nodeType: 1,
    tagName: "IFRAME",
    clientLeft: 2,
    clientTop: 3,
    contentDocument: null,
    getAttribute: (k) => (k === "title" ? "Vault Signer" : null),
    hasAttribute: (k) => k === "title",
    matches: (s) => s === "iframe",
    scrollIntoView() {},
    getBoundingClientRect: () => ({ left: 120, top: 80, right: 420, bottom: 280, width: 300, height: 200 }),
  };
  const shadowHost = {
    nodeType: 1,
    tagName: "SECURE-BOX",
    shadowRoot: Object.assign(new FakeShadowRoot(), {
      nodeType: 11,
      children: [iframeEl],
      querySelectorAll: (s) => (s === "iframe" ? [iframeEl] : []),
    }),
    getAttribute: () => null,
    hasAttribute: () => false,
    matches: () => false,
  };
  const textIn = {
    nodeType: 1,
    tagName: "INPUT",
    id: "code",
    value: "old",
    focused: false,
    selRange: null,
    children: [],
    childNodes: [],
    getAttribute: (k) => (k === "type" ? "text" : (k === "id" ? "code" : null)),
    hasAttribute: (k) => k === "type" || k === "id",
    matches: () => false,
    closest: () => null,
    scrollIntoView() {},
    focus() { this.focused = true; },
    setSelectionRange(s, e) { this.selRange = [s, e]; },
    getBoundingClientRect: () => ({ left: 20, top: 30, right: 140, bottom: 54, x: 20, y: 30, width: 120, height: 24 }),
  };
  const bodyEl = { nodeType: 1, tagName: "BODY", children: [shadowHost, textIn], childNodes: [shadowHost, textIn] };
  const doc = {
    body: bodyEl,
    documentElement: bodyEl,
    children: [bodyEl],
    querySelectorAll: (s) => (s === "#code" ? [textIn] : []),
    createTreeWalker: (scope) => {
      const nodes = scope === doc ? [shadowHost] : [];
      let idx = -1;
      return { nextNode: () => (++idx < nodes.length ? nodes[idx] : null) };
    },
    elementFromPoint: () => textIn,
  };
  shadowHost.shadowRoot.ownerDocument = doc;
  textIn.ownerDocument = doc;
  const ctx = vm.createContext({
    document: doc,
    window: {
      innerWidth: 1280,
      innerHeight: 800,
      scrollX: 10,
      scrollY: 25,
      getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1" }),
    },
    CSS: { escape: (s) => String(s) },
    ShadowRoot: FakeShadowRoot,
    NodeFilter: { SHOW_ELEMENT: 1 },
    HTMLInputElement: class {},
    HTMLTextAreaElement: class {},
    HTMLSelectElement: class {},
    HTMLButtonElement: class {},
    MutationObserver: class { observe() {} disconnect() {} },
    InputEvent: class { constructor(t) { this.type = t; } },
    Event: class { constructor(t) { this.type = t; } },
  });

  const offset = vm.runInNewContext(frameOffsetExpression(["iframe"]), ctx);
  assert.deepEqual({ ...offset }, { ok: true, x: 122, y: 83, scrollX: 10, scrollY: 25 });

  const fillRes = await vm.runInNewContext(
    locatorExpression("css=#code", { mutation: "fill", value: "654321", preferTrustedInput: true }),
    ctx,
  );
  assert.equal(fillRes.needsTrustedInsert, true);
  assert.equal(fillRes.hadValue, true);
  assert.equal(textIn.focused, true);
  assert.deepEqual(textIn.selRange, [0, 3]);
});

test("Wave 4 hitTestFunctionDeclaration rejects hidden opacity<0.05, offscreen fixed, and detached decoys", () => {
  const fnExpr = `(${hitTestFunctionDeclaration()})`;
  const makeNode = (connected, style, rect) => ({
    nodeType: 1,
    tagName: "BUTTON",
    isConnected: connected,
    _style: { display: "inline-block", visibility: "visible", opacity: "1", position: "static", ...style },
    _rect: { left: 20, top: 20, right: 120, bottom: 50, width: 100, height: 30, ...rect },
    getAttribute: () => null,
    getClientRects() { return [this._rect]; },
    getBoundingClientRect() { return this._rect; },
    closest: () => null,
    getRootNode: () => doc,
    scrollIntoView() {},
  });
  let hitEl = null;
  const doc = {
    elementFromPoint: () => hitEl,
  };
  const win = {
    innerWidth: 1280,
    innerHeight: 800,
    getComputedStyle: (el) => el._style,
  };
  const ElementCtor = class {};
  const makeBound = (node) => {
    Object.setPrototypeOf(node, ElementCtor.prototype);
    node.ownerDocument = { ...doc, defaultView: win };
    return node;
  };
  const ctx = vm.createContext({
    Element: ElementCtor,
    Text: class {},
    ShadowRoot: class {},
    HTMLInputElement: class {},
    HTMLButtonElement: class {},
    HTMLSelectElement: class {},
    HTMLTextAreaElement: class {},
    document: doc,
    window: win,
  });
  const callHit = (node) => vm.runInNewContext(`(${fnExpr}).call(target)`, Object.assign(ctx, { target: node }));

  const detached = makeBound(makeNode(false, {}, {}));
  assert.deepEqual({ ...callHit(detached) }, { unpositioned: true, hitsTarget: false, hitTag: "detached", reason: "detached" });

  const ghost = makeBound(makeNode(true, { opacity: "0.01" }, {}));
  assert.deepEqual({ ...callHit(ghost) }, { hitsTarget: false, hitTag: "hidden", reason: "hidden" });

  const offscreen = makeBound(makeNode(true, { position: "fixed" }, { left: -9999, right: -9899 }));
  const offRes = { ...callHit(offscreen) };
  assert.equal(offRes.hitsTarget, false);
  assert.equal(offRes.reason, "offscreen");

  const realBtn = makeBound(makeNode(true, {}, {}));
  hitEl = realBtn;
  const realRes = { ...callHit(realBtn) };
  assert.equal(realRes.hitsTarget, true);
  assert.deepEqual({ ...realRes.point }, { x: 70, y: 35 });
});

test("Wave 5 scrollTo/scrollBy dispatches scroll events with ratio and __buChurn syncs imminent rebuild ticks", async () => {
  let scrollEvCount = 0;
  const listEl = {
    nodeType: 1,
    tagName: "DIV",
    id: "scroller",
    scrollTop: 0,
    scrollLeft: 0,
    scrollHeight: 3200,
    clientHeight: 360,
    children: [],
    childNodes: [],
    _style: { display: "block", visibility: "visible", opacity: "1" },
    _rect: { left: 10, top: 10, right: 610, bottom: 370, width: 600, height: 360 },
    getAttribute: (k) => (k === "id" ? "scroller" : null),
    hasAttribute: (k) => k === "id",
    matches: (s) => s === "#scroller",
    closest: () => null,
    scrollIntoView() {},
    getBoundingClientRect() { return this._rect; },
    dispatchEvent(ev) { if (ev?.type === "scroll") scrollEvCount += 1; },
  };
  let parentRebuildCount = 0;
  const churnParent = { nodeType: 1, tagName: "DIV", id: "mount" };
  const btn = {
    nodeType: 1,
    tagName: "BUTTON",
    id: "confirm",
    parentElement: churnParent,
    children: [],
    childNodes: [],
    getAttribute: (k) => (k === "id" ? "confirm" : null),
    hasAttribute: (k) => k === "id",
    matches: (s) => s === "#confirm",
    closest: () => null,
    scrollIntoView() {},
    getBoundingClientRect: () => ({ left: 50, top: 60, right: 170, bottom: 92, width: 120, height: 32 }),
  };
  const bodyEl = { nodeType: 1, tagName: "BODY", children: [listEl, btn] };
  const doc = {
    body: bodyEl,
    documentElement: bodyEl,
    querySelectorAll: (s) => (s === "#scroller" ? [listEl] : (s === "#confirm" ? [btn] : [])),
    elementFromPoint: () => btn,
  };
  listEl.ownerDocument = doc;
  btn.ownerDocument = doc;

  let moCallback = null;
  class FakeMO {
    constructor(cb) { moCallback = cb; }
    observe() {}
    disconnect() {}
  }
  const stamps = new WeakMap();
  const tNow = Date.now();
  // Simulate 3 prior periodic rebuilds ~200ms apart with next tick due in ~30ms
  stamps.set(churnParent, [tNow - 570, tNow - 370, tNow - 170]);
  const listeners = new Set();

  const ctx = vm.createContext({
    document: doc,
    window: { innerWidth: 1280, innerHeight: 800, getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1" }) },
    CSS: { escape: (s) => String(s) },
    Event: class { constructor(t) { this.type = t; } },
    MutationObserver: FakeMO,
    HTMLInputElement: class {},
    HTMLButtonElement: class {},
    HTMLSelectElement: class {},
    HTMLTextAreaElement: class {},
    ShadowRoot: class {},
    Promise,
    WeakMap,
    Set,
    setTimeout,
    clearTimeout,
  });

  // 1. scrollTo & scrollBy update scrollTop, emit scroll events, and compute ratio
  const r1 = vm.runInNewContext(locatorExpression("css=#scroller", { mutation: "scrollTo", select: { top: 1420 } }), ctx);
  assert.equal(r1.scrollTop, 1420);
  assert.equal(r1.maxScrollTop, 2840);
  assert.equal(r1.ratio, 0.5);
  assert.equal(scrollEvCount, 1);

  const r2 = vm.runInNewContext(locatorExpression("css=#scroller", { mutation: "scrollBy", select: { deltaY: 1420 } }), ctx);
  assert.equal(r2.scrollTop, 2840);
  assert.equal(r2.ratio, 1);
  assert.equal(scrollEvCount, 2);

  // 2. Installed runtime synchronizes across an imminent periodic rebuild tick when churn is detected
  vm.runInNewContext(locatorRuntimeInstallExpression(), ctx);
  assert.equal(typeof moCallback, "function");
  Object.defineProperty(ctx, "__buChurn", {
    value: { stamps, listeners, obs: { disconnect() {} } },
    configurable: true,
    writable: true,
  });
  setTimeout(() => {
    parentRebuildCount += 1;
    stamps.get(churnParent).push(Date.now());
    for (const fn of [...listeners]) fn(churnParent);
  }, 25);

  const ptPromise = vm.runInNewContext(locatorInvokeExpression("css=#confirm", { mutation: "point" }), ctx);
  assert.equal(typeof ptPromise?.then, "function", "expected Promise while waiting for imminent rebuild tick");
  const ptRes = await ptPromise;
  assert.equal(parentRebuildCount, 1);
  assert.equal(ptRes.count, 1);
  assert.equal(ptRes.x, 110);
});
